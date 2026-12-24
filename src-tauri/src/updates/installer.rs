use std::{
    path::Path,
    process::{Command, Stdio},
};

#[cfg(target_os = "linux")]
pub(super) fn install(file: &Path, _workspace: &Path) -> Result<(), String> {
    if !file.is_absolute() {
        return Err("Expected an absolute path to the downloaded package.".into());
    }
    // Only the package manager runs as root. Never fall back to a terminal
    // password prompt, or approve removals to satisfy a dependency conflict.
    let status = Command::new("/usr/bin/pkexec")
        .args([
            "--disable-internal-agent",
            "/usr/bin/apt-get",
            "--yes",
            "--no-remove",
            "install",
        ])
        .arg(file)
        .stdin(Stdio::null())
        .status()
        .map_err(|e| format!("Could not start pkexec: {e}"))?;
    match status.code() {
        Some(0) => Ok(()),
        Some(126) => Err("Update authorization was cancelled.".into()),
        Some(127) => {
            Err("Update not authorized. Check your desktop's polkit authentication agent.".into())
        }
        _ => Err(format!(
            "Package installation failed ({status}). Check apt and try again."
        )),
    }
}

#[cfg(target_os = "windows")]
pub(super) fn install(file: &Path, workspace: &Path) -> Result<(), String> {
    use std::{
        env,
        ffi::OsString,
        io::{BufRead, BufReader},
        os::windows::process::CommandExt,
    };

    // Tauri's passive NSIS installer can forcibly close running instances.
    // Have the helper acquire our process handle *before* requesting exit;
    // it must wait for both the sidecar shutdown and the desktop image unlock.
    // Relaunch ourselves instead of passing a path through NSIS /R /ARGS.
    const HANDOFF: &str = r#"
$ErrorActionPreference = 'Stop'
$owner = [Diagnostics.Process]::GetProcessById([int]$env:APPLE_PI_OWNER)
$null = $owner.Handle
$name = $owner.ProcessName
if ([Diagnostics.Process]::GetProcessesByName($name).Length -ne 1) {
    [Console]::WriteLine('busy')
    exit 1
}
$file = $env:APPLE_PI_INSTALLER
$app = $env:APPLE_PI_DESKTOP
$arg = $env:APPLE_PI_WORKSPACE_ARG
$env:APPLE_PI_OWNER = $env:APPLE_PI_INSTALLER = $env:APPLE_PI_DESKTOP = $env:APPLE_PI_WORKSPACE_ARG = $null
[Console]::WriteLine('ready')
$owner.WaitForExit()
try {
    # If another workspace opened during shutdown, reopen without updating.
    if ([Diagnostics.Process]::GetProcessesByName($name).Length -eq 0) {
        $setup = [Diagnostics.Process]::Start($file, '/P /UPDATE')
        $setup.WaitForExit()
        if ($setup.ExitCode -ne 0) { throw 'Installer failed' }
    }
    $null = [Diagnostics.Process]::Start($app, $arg)
} catch {
    Add-Type -AssemblyName System.Windows.Forms
    $null = [Windows.Forms.MessageBox]::Show('Could not finish the update. Reopen Apple Pi or run the latest installer from GitHub.', 'Apple Pi')
} finally {
    [IO.File]::Delete($file)
    [IO.Directory]::Delete([IO.Path]::GetDirectoryName($file))
}
"#;
    // A canonical Windows directory cannot contain a quote. Double the
    // trailing backslash of a drive root before the closing quote.
    let mut arg = OsString::from("\"");
    arg.push(workspace);
    if arg.as_encoded_bytes().ends_with(b"\\") {
        arg.push("\\");
    }
    arg.push("\"");
    let system = env::var_os("SystemRoot").ok_or("Windows system directory not found.")?;
    let powershell = Path::new(&system).join(r"System32\WindowsPowerShell\v1.0\powershell.exe");
    let mut helper = Command::new(powershell)
        .current_dir(system)
        .creation_flags(0x08000000) // CREATE_NO_WINDOW
        .args(["-NoProfile", "-NonInteractive", "-Command", HANDOFF])
        .env("APPLE_PI_OWNER", std::process::id().to_string())
        .env("APPLE_PI_INSTALLER", file)
        .env(
            "APPLE_PI_DESKTOP",
            env::current_exe().map_err(|e| e.to_string())?,
        )
        .env("APPLE_PI_WORKSPACE_ARG", arg)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .spawn()
        .map_err(|e| format!("Could not start the update helper: {e}"))?;
    let mut response = String::new();
    let mut output = BufReader::new(helper.stdout.take().unwrap());
    if output.read_line(&mut response).is_ok() && response.trim() == "ready" {
        return Ok(());
    }
    let _ = helper.kill();
    let _ = helper.wait();
    match response.trim() {
        "busy" => Err("Close other Apple Pi windows before updating.".into()),
        _ => Err("Could not prepare the update with Windows PowerShell.".into()),
    }
}
