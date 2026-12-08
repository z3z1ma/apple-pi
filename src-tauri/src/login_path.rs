//! A best-effort, bounded macOS login-shell PATH probe.
use std::{
    env,
    ffi::{CStr, OsStr, OsString},
    io::{self, Read},
    os::{
        fd::AsRawFd,
        unix::{
            ffi::{OsStrExt, OsStringExt},
            process::CommandExt,
        },
    },
    path::{Path, PathBuf},
    process::{Child, Command, Stdio},
    thread,
    time::{Duration, Instant},
};

pub(super) const TIMEOUT: Duration = Duration::from_secs(3);
const MAX_OUTPUT: usize = 256 * 1024;
const MAX_PATH: usize = 64 * 1024;
const BEGIN: &[u8] = b"\0APPLE_PI_PATH_BEGIN\0";
const END: &[u8] = b"\0APPLE_PI_PATH_END\0";
// Absolute macOS system utilities; no lookup in the shell's newly constructed PATH.
// printenv (not shell expansion) also handles fish's PATH list and exported values.
const SCRIPT: &str = "/usr/bin/printf '\\000APPLE_PI_PATH_BEGIN\\000' && /usr/bin/printenv PATH && /usr/bin/printf '\\000APPLE_PI_PATH_END\\000'";

pub(super) fn discover() -> Option<OsString> {
    let shell = env::var_os("SHELL")
        .map(PathBuf::from)
        .filter(|p| p.is_absolute())
        .or_else(account_shell)?;
    probe(login_command(&shell)?, TIMEOUT)
}

fn login_command(shell: &Path) -> Option<Command> {
    let mut login_name = OsString::from("-");
    login_name.push(shell.file_name()?);
    // A leading '-' in argv[0] is the login convention, including for csh,
    // which does not accept -lc. No file or command comes from the workspace.
    let mut command = Command::new(shell);
    command.arg0(login_name).args(["-c", SCRIPT]);
    Some(command)
}

fn account_shell() -> Option<PathBuf> {
    // getpwuid_r owns no static passwd storage and respects directory services.
    // Bound the buffer; if the record doesn't fit, keep the inherited PATH.
    let mut buf = vec![0u8; 64 * 1024];
    let mut passwd = std::mem::MaybeUninit::<libc::passwd>::uninit();
    let mut result = std::ptr::null_mut();
    let rc = unsafe {
        libc::getpwuid_r(
            libc::getuid(),
            passwd.as_mut_ptr(),
            buf.as_mut_ptr().cast(),
            buf.len(),
            &mut result,
        )
    };
    if rc != 0 || result.is_null() {
        return None;
    }
    let passwd = unsafe { passwd.assume_init() };
    if passwd.pw_shell.is_null() {
        return None;
    }
    let shell = PathBuf::from(OsStr::from_bytes(
        unsafe { CStr::from_ptr(passwd.pw_shell) }.to_bytes(),
    ));
    shell.is_absolute().then_some(shell)
}

fn framed_path(output: &[u8]) -> Option<OsString> {
    fn unique_position(haystack: &[u8], needle: &[u8]) -> Option<usize> {
        let mut positions = haystack
            .windows(needle.len())
            .enumerate()
            .filter_map(|(i, bytes)| (bytes == needle).then_some(i));
        let first = positions.next()?;
        positions.next().is_none().then_some(first)
    }
    let start = unique_position(output, BEGIN)? + BEGIN.len();
    let end = unique_position(output, END)?;
    let bytes = output.get(start..end)?.strip_suffix(b"\n")?;
    if bytes.is_empty() || bytes.len() > MAX_PATH || bytes.contains(&0) {
        return None;
    }
    // Relative/empty entries are interpreted in the host's workspace rather
    // than the probe cwd, potentially running untrusted workspace executables.
    if bytes
        .split(|b| *b == b':')
        .any(|p| !Path::new(OsStr::from_bytes(p)).is_absolute())
    {
        return None;
    }
    Some(OsString::from_vec(bytes.to_vec()))
}

// Keep the child unreaped while signalling its process group so the pid cannot
// be reused. waitid(WNOWAIT) observes termination without consuming its status.
fn exited(pid: libc::pid_t) -> io::Result<bool> {
    let mut info: libc::siginfo_t = unsafe { std::mem::zeroed() };
    if unsafe {
        libc::waitid(
            libc::P_PID,
            pid as libc::id_t,
            &mut info,
            libc::WEXITED | libc::WNOHANG | libc::WNOWAIT,
        )
    } != 0
    {
        return Err(io::Error::last_os_error());
    }
    Ok(unsafe { info.si_pid() } != 0)
}

fn finish(mut child: Child) {
    // setsid created a private session/process group with the child's pid.
    unsafe {
        libc::kill(-(child.id() as libc::pid_t), libc::SIGKILL);
    }
    // Never make the caller block on reaping (e.g. an uninterruptible child).
    if !matches!(child.try_wait(), Ok(Some(_))) {
        thread::spawn(move || {
            let _ = child.wait();
        });
    }
}

fn probe(mut command: Command, timeout: Duration) -> Option<OsString> {
    command
        .current_dir("/")
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::null());
    // Detach from the caller's process group and controlling terminal, allowing
    // group cancellation and preventing ordinary terminal reads by profiles.
    unsafe {
        command.pre_exec(|| {
            if libc::setsid() < 0 {
                Err(io::Error::last_os_error())
            } else {
                Ok(())
            }
        });
    }
    let deadline = Instant::now() + timeout;
    let mut child = command.spawn().ok()?;
    let mut group_killed = false;
    let result = (|| {
        let mut stdout = child.stdout.take()?;
        let fd = stdout.as_raw_fd();
        let flags = unsafe { libc::fcntl(fd, libc::F_GETFL) };
        if flags < 0 || unsafe { libc::fcntl(fd, libc::F_SETFL, flags | libc::O_NONBLOCK) } < 0 {
            return None;
        }
        let mut output = Vec::new();
        let mut buf = [0u8; 8192];
        let mut eof = false;
        while Instant::now() < deadline {
            if !eof {
                match stdout.read(&mut buf) {
                    Ok(0) => eof = true,
                    Ok(n) => {
                        if output.len() + n > MAX_OUTPUT {
                            return None;
                        }
                        output.extend_from_slice(&buf[..n]);
                        continue;
                    }
                    Err(e)
                        if e.kind() == io::ErrorKind::WouldBlock
                            || e.kind() == io::ErrorKind::Interrupted => {}
                    Err(_) => return None,
                }
            }
            if eof && exited(child.id() as libc::pid_t).ok()? {
                // Reap only AFTER group cancellation (even if the shell has
                // closed stdout, it may leave background children running).
                unsafe {
                    libc::kill(-(child.id() as libc::pid_t), libc::SIGKILL);
                }
                group_killed = true;
                return child
                    .try_wait()
                    .ok()??
                    .success()
                    .then(|| framed_path(&output))
                    .flatten();
            }
            thread::sleep(Duration::from_millis(10));
        }
        None
    })();
    // A successfully reaped child no longer reserves its pid. Avoid signalling
    // its old process group again. All other branches retain the child status.
    if !group_killed {
        finish(child);
    } else if !matches!(child.try_wait(), Ok(Some(_))) {
        thread::spawn(move || {
            let _ = child.wait();
        });
    }
    result
}

#[cfg(test)]
mod tests {
    use super::*;

    fn command(script: &str) -> Command {
        let mut cmd = Command::new("/bin/sh");
        cmd.args(["-c", script]).env("PATH", "/usr/bin:/bin");
        cmd
    }

    #[test]
    fn captures_only_exported_path_amid_chatter() {
        let mut cmd = command(&format!(
            "echo hello; echo secret >&2; PATH='/a path:/bin'; export PATH; {SCRIPT}; echo goodbye"
        ));
        cmd.env("UNRELATED_SECRET", "do not import");
        assert_eq!(probe(cmd, TIMEOUT), Some("/a path:/bin".into()));
    }

    #[test]
    fn login_not_interactive_reads_zprofile() {
        use std::fs;
        let home = env::temp_dir().join(format!("apple-pi-zprofile-{}", std::process::id()));
        fs::create_dir(&home).unwrap();
        fs::write(home.join(".zprofile"), "export PATH='/custom tools:/bin'\n").unwrap();
        fs::write(home.join(".zshrc"), "export PATH=/interactive-only\n").unwrap();
        let mut cmd = login_command(Path::new("/bin/zsh")).unwrap();
        cmd.env_clear()
            .env("HOME", &home)
            .env("ZDOTDIR", &home)
            .env("PATH", "/bin:/usr/bin");
        let result = probe(cmd, TIMEOUT);
        fs::remove_dir_all(&home).unwrap();
        assert_eq!(result, Some("/custom tools:/bin".into()));
    }

    #[test]
    fn parses_exact_bytes_and_rejects_bad_frames() {
        let frame = |path: &[u8]| [b"chatter\n", BEGIN, path, b"\n", END, b"more chatter"].concat();
        let valid = b"/a\xff:/b\n";
        assert_eq!(
            framed_path(&frame(valid)),
            Some(OsString::from_vec(valid.to_vec()))
        );
        for invalid in [
            b"".as_slice(),
            b"relative:/bin",
            b"/bin:",
            b"/a\0b",
            &vec![b'x'; MAX_PATH + 1],
        ] {
            assert_eq!(framed_path(&frame(invalid)), None);
        }
        assert_eq!(framed_path(BEGIN), None);
        assert_eq!(
            framed_path(&[frame(b"/bin"), frame(b"/bin")].concat()),
            None
        );
    }

    #[test]
    fn rejects_failure_even_with_valid_frame() {
        assert_eq!(probe(command(&format!("{SCRIPT}; exit 7")), TIMEOUT), None);
    }

    #[test]
    fn bounds_output_and_time_even_with_inherited_pipe() {
        let timeout = Duration::from_millis(300);
        for script in [
            "while :; do echo 123456789; done",
            "sleep 30",
            "sleep 30 & exit 0",
            "exec 1>&-; sleep 30",
        ] {
            let start = Instant::now();
            assert_eq!(probe(command(script), timeout), None, "{script}");
            assert!(start.elapsed() < Duration::from_secs(2), "{script}");
        }
    }

    #[test]
    fn runs_outside_workspace_without_stdin() {
        assert!(
            probe(
                command(&format!("test \"$PWD\" = / && ! read -r line && {SCRIPT}")),
                TIMEOUT,
            )
            .is_some()
        );
    }
}
