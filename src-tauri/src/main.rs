#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

#[cfg(target_os = "macos")]
mod login_path;
#[cfg(target_os = "macos")]
mod notifications;

#[cfg(any(target_os = "linux", target_os = "windows"))]
mod browser_bridge;
#[cfg(any(target_os = "linux", target_os = "windows"))]
mod native_browser;
mod zoom;

use std::{
    ffi::OsString,
    io::{BufRead, BufReader},
    path::PathBuf,
    process::{Child, Command, Stdio},
    sync::{Arc, Mutex, OnceLock, mpsc},
    thread,
    time::{Duration, Instant},
};
use tauri::{
    Manager, RunEvent, Url, WebviewUrl, WebviewWindowBuilder,
    webview::{DownloadEvent, NewWindowResponse},
};

const READY: &str = "APPLE_PI_DESKTOP_URL=";

// Own the child from spawn onwards, including startup failure and normal application exit.
struct Host(Child);
impl Drop for Host {
    fn drop(&mut self) {
        // Closing the pipe requests the host's normal shutdown; also works if the shell crashes.
        drop(self.0.stdin.take());
        let deadline = Instant::now() + Duration::from_secs(15);
        while Instant::now() < deadline {
            match self.0.try_wait() {
                Ok(Some(_)) => return,
                Ok(None) => thread::sleep(Duration::from_millis(50)),
                Err(_) => break,
            }
        }
        let _ = self.0.kill();
        let _ = self.0.wait();
    }
}

fn launch_url(line: &str) -> Option<Url> {
    let text = line.strip_prefix(READY)?;
    let url = Url::parse(text).ok()?;
    let code = url.fragment()?.strip_prefix("code=")?;
    let port = url.port()?;
    // Require the canonical numeric loopback URL and the host's 32-byte base64url launch code.
    if port == 0
        || code.len() != 43
        || !code
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_')
        || text != format!("http://127.0.0.1:{port}/#code={code}")
    {
        return None;
    }
    Some(url)
}

// LaunchServices starts GUI apps via launchd without a terminal. In particular, a
// desktop binary run from a script with redirected stdio still inherits that script's PATH.
#[cfg(target_os = "macos")]
fn desktop_path() -> Option<OsString> {
    use std::io::IsTerminal;
    if unsafe { libc::getppid() } != 1
        || std::io::stdin().is_terminal()
        || std::io::stdout().is_terminal()
        || std::io::stderr().is_terminal()
    {
        return None;
    }
    let (tx, rx) = mpsc::sync_channel(1);
    thread::spawn(move || {
        let _ = tx.send(login_path::discover());
    });
    // Include directory-service lookup and exec in the caller's time budget.
    rx.recv_timeout(login_path::TIMEOUT).ok().flatten()
}

#[cfg(not(target_os = "macos"))]
fn desktop_path() -> Option<OsString> {
    None
}

// Register the child with the app before waiting for readiness. Closing the launch
// window must also stop a host that hasn't yet printed its private handshake.
#[derive(Default)]
struct Lifecycle {
    host: Option<Host>,
    exiting: bool,
}

fn spawn_host(
    binary: PathBuf,
    cwd: PathBuf,
    path: Option<OsString>,
) -> std::io::Result<(Host, mpsc::Receiver<Option<Url>>)> {
    let mut command = Command::new(binary);
    #[cfg(target_os = "windows")]
    {
        use std::os::windows::process::CommandExt;
        command.creation_flags(0x08000000); // CREATE_NO_WINDOW; keep the private pipes.
    }
    if let Some(path) = path {
        command.env("PATH", path);
    }
    let mut host = Host(
        command
            .current_dir(cwd)
            .env("APPLE_PI_DESKTOP", "1")
            .env("PORT", "0")
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::inherit())
            .spawn()?,
    );
    let stdout = host.0.stdout.take().expect("piped stdout");
    let (tx, rx) = mpsc::sync_channel(1);
    thread::spawn(move || {
        let mut tx = Some(tx);
        for line in BufReader::new(stdout).lines().map_while(Result::ok) {
            if line.starts_with(READY) {
                if let Some(tx) = tx.take() {
                    let _ = tx.send(launch_url(&line));
                }
                // Never echo the launch secret, even on invalid or duplicate readiness lines.
            } else {
                eprintln!("{line}");
            }
        }
    });
    Ok((host, rx))
}

fn may_navigate(url: &Url, ready: Option<&Url>) -> bool {
    match ready {
        Some(host) => url.origin() == host.origin(),
        // WebView2 maps Tauri's packaged protocol onto a virtual hostname.
        None if cfg!(target_os = "windows") => matches!(
            url.as_str(),
            "http://tauri.localhost/" | "http://tauri.localhost/index.html"
        ),
        None => matches!(
            url.as_str(),
            "tauri://localhost/" | "tauri://localhost/index.html"
        ),
    }
}

// Wry suggests a collision-free name in Downloads. Only the workspace creates
// attachment blobs; opaque HTML views and arbitrary URLs are not download sources.
fn may_download(
    url: &Url,
    ready: Option<&Url>,
    path: &std::path::Path,
    downloads: &std::path::Path,
) -> bool {
    url.scheme() == "blob"
        && ready.is_some_and(|host| url.origin() == host.origin())
        && path.parent() == Some(downloads)
        && path.file_name().is_some()
}

// Only hand web links from the running workspace to the external browser. Never
// hand off the private workspace origin or let a popup create another webview.
fn may_open_external(url: &Url, ready: Option<&Url>) -> bool {
    ready.is_some_and(|host| url.origin() != host.origin())
        && matches!(url.scheme(), "http" | "https")
}

#[cfg(any(target_os = "linux", target_os = "macos"))]
fn open_external(url: Url) {
    thread::spawn(move || {
        // Use the system opener, not PATH or a shell. Reap it off the UI thread.
        #[cfg(target_os = "linux")]
        let opener = "/usr/bin/xdg-open";
        #[cfg(target_os = "macos")]
        let opener = "/usr/bin/open";
        let result = Command::new(opener)
            .arg(url.as_str())
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .status();
        if !result.is_ok_and(|status| status.success()) {
            eprintln!("Apple Pi desktop: could not open link in the browser");
        }
    });
}

#[cfg(target_os = "windows")]
fn open_external(url: Url) {
    use windows::{
        Win32::UI::{Shell::ShellExecuteW, WindowsAndMessaging::SW_SHOWNORMAL},
        core::{HSTRING, PCWSTR, w},
    };
    // WebView2 runs on the COM-initialized UI thread. No cmd.exe or interpolated command line.
    let address = HSTRING::from(url.as_str());
    let result = unsafe {
        ShellExecuteW(
            None,
            w!("open"),
            &address,
            PCWSTR::null(),
            PCWSTR::null(),
            SW_SHOWNORMAL,
        )
    };
    if result.0 as isize <= 32 {
        eprintln!("Apple Pi desktop: could not open link in the browser");
    }
}

fn setup(app: &mut tauri::App) -> Result<(), Box<dyn std::error::Error>> {
    let cwd = if let Some(arg) = std::env::args_os().nth(1) {
        PathBuf::from(arg).canonicalize()?
    } else if let Some(path) = rfd::FileDialog::new()
        .set_title("Open Apple Pi workspace")
        .pick_folder()
    {
        path
    } else {
        app.handle().exit(0);
        return Ok(());
    };
    if !cwd.is_dir() {
        return Err("Workspace must be a directory".into());
    }
    let binary = app.path().resolve_external_bin("apple-pi")?;
    let destination = Arc::new(OnceLock::new());
    let allowed = Arc::clone(&destination);
    let external = Arc::clone(&destination);
    let download_origin = Arc::clone(&destination);
    let builder = WebviewWindowBuilder::new(app, "workspace", WebviewUrl::App("index.html".into()));
    #[cfg(any(target_os = "linux", target_os = "windows"))]
    let builder = builder
        .initialization_script(browser_bridge::initialize(app, Arc::clone(&destination))?)
        .on_page_load(|_, payload| {
            // A new document has no tab inventory. Never leave native content
            // covering a reload, even when the replacement UI fails to start.
            if matches!(payload.event(), tauri::webview::PageLoadEvent::Started) {
                native_browser::reset();
            }
        });
    let window = builder
        .title("Apple Pi")
        .inner_size(1280.0, 840.0)
        .incognito(true)
        // Let WebKit deliver rail drags and file drops to the page instead of consuming them as native events.
        .disable_drag_drop_handler()
        .initialization_script_for_all_frames(include_str!("web-links.js"))
        .on_download(move |view, event| match event {
            DownloadEvent::Requested { url, destination } => view
                .path()
                .download_dir()
                .is_ok_and(|dir| may_download(&url, download_origin.get(), destination, &dir)),
            DownloadEvent::Finished { success: false, .. } => {
                eprintln!("Apple Pi desktop: attachment download failed");
                false
            }
            _ => true,
        })
        .on_navigation(move |url| may_navigate(url, allowed.get()))
        .on_new_window(move |url, _| {
            if may_open_external(&url, external.get()) {
                open_external(url);
            }
            NewWindowResponse::Deny
        })
        .build()?;
    app.manage(Mutex::new(Lifecycle::default()));
    let handle = app.handle().clone();
    thread::spawn(move || {
        let state = handle.state::<Mutex<Lifecycle>>();
        let start = || -> Result<(), Box<dyn std::error::Error>> {
            // Neither profiles nor the readiness handshake block the window's event loop.
            let path = desktop_path();
            let ready = {
                let mut life = state.lock().unwrap();
                if life.exiting {
                    return Ok(());
                }
                let (host, rx) = spawn_host(binary, cwd, path)?;
                life.host = Some(host);
                rx
            };
            let url = ready
                .recv_timeout(Duration::from_secs(60))?
                .ok_or("Invalid Apple Pi host readiness URL")?;
            // Store the origin only, never the private launch fragment.
            destination
                .set(Url::parse(&url.origin().ascii_serialization())?)
                .expect("first handshake");
            #[cfg(target_os = "macos")]
            notifications::install(&window, &url)?;
            #[cfg(any(target_os = "linux", target_os = "windows"))]
            browser_bridge::allow(&window, &url)?;
            window.navigate(url)?;
            Ok(())
        };
        if let Err(error) = start() {
            if !state.lock().unwrap().exiting {
                report_failure(&*error);
                handle.exit(1);
            }
            return;
        }
        // Do not leave an authenticated webview on a dead host's now-reusable port.
        loop {
            thread::sleep(Duration::from_millis(100));
            let stopped = match state.lock().unwrap().host.as_mut() {
                None => return,
                Some(host) => !matches!(host.0.try_wait(), Ok(None)),
            };
            if stopped {
                handle.exit(0);
                return;
            }
        }
    });
    Ok(())
}

fn report_failure(error: &dyn std::fmt::Display) {
    eprintln!("Apple Pi desktop: {error}");
    rfd::MessageDialog::new()
        .set_title("Apple Pi could not start")
        .set_description("Check the workspace, sidecar and Pi model credentials. Run from a terminal for diagnostics.")
        .set_level(rfd::MessageLevel::Error)
        .show();
}

fn main() {
    let zoom = zoom::Zoom::default();
    let builder = tauri::Builder::default();
    #[cfg(any(target_os = "linux", target_os = "windows"))]
    let builder = builder
        .invoke_handler(tauri::generate_handler![browser_bridge::browser_message])
        .on_window_event(|window, event| {
            if window.label() == "workspace"
                && matches!(event, tauri::WindowEvent::CloseRequested { .. })
            {
                native_browser::reset();
            }
        });
    let result = builder
        .menu(zoom::menu)
        .on_menu_event(move |app, event| zoom.apply(app, event.id().as_ref()))
        .setup(|app| {
            // Tauri panics on setup errors, so report them and request a regular exit instead.
            if let Err(error) = setup(app) {
                report_failure(&error);
                app.handle().exit(1);
            }
            Ok(())
        })
        .build(tauri::generate_context!());
    match result {
        Ok(app) => app.run(|app, event| {
            #[cfg(any(target_os = "linux", target_os = "windows"))]
            if matches!(event, RunEvent::ExitRequested { .. }) {
                native_browser::reset();
            }
            if let RunEvent::Exit = event
                && let Some(state) = app.try_state::<Mutex<Lifecycle>>()
            {
                let mut life = state.lock().unwrap();
                life.exiting = true;
                let host = life.host.take();
                drop(life);
                drop(host);
            }
        }),
        Err(error) => {
            report_failure(&error);
            std::process::exit(1);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn navigation_changes_from_packaged_page_to_verified_origin_only() {
        let host = Url::parse("http://127.0.0.1:4242/").unwrap();
        let loading = Url::parse(if cfg!(target_os = "windows") {
            "http://tauri.localhost/index.html"
        } else {
            "tauri://localhost/index.html"
        })
        .unwrap();
        for path in ["/other", "/index.html?untrusted", "/index.html#untrusted"] {
            assert!(!may_navigate(&loading.join(path).unwrap(), None));
        }
        assert!(may_navigate(&loading, None));
        assert!(!may_navigate(&host, None));
        assert!(!may_navigate(&loading, Some(&host)));
        assert!(may_navigate(&host.join("tasks").unwrap(), Some(&host)));
        for other in ["http://127.0.0.1:4243/", "https://example.invalid/"] {
            assert!(!may_navigate(&Url::parse(other).unwrap(), Some(&host)));
        }
    }

    #[test]
    fn only_workspace_blobs_can_download_into_downloads() {
        let host = Url::parse("http://127.0.0.1:4242/").unwrap();
        let blob = Url::parse("blob:http://127.0.0.1:4242/id").unwrap();
        let dir = PathBuf::from("/Downloads");
        let file = dir.join("report (1).txt");
        assert!(may_download(&blob, Some(&host), &file, &dir));
        assert!(!may_download(&blob, None, &file, &dir));
        for url in [
            "blob:null/id",
            "blob:http://127.0.0.1:4243/id",
            host.as_str(),
        ] {
            assert!(!may_download(
                &Url::parse(url).unwrap(),
                Some(&host),
                &file,
                &dir
            ));
        }
        for name in ["../elsewhere", "/tmp/other", ".."] {
            assert!(!may_download(&blob, Some(&host), &dir.join(name), &dir));
        }
    }

    #[test]
    fn external_links_only_open_web_urls_outside_the_ready_origin() {
        let host = Url::parse("http://127.0.0.1:4242/").unwrap();
        for link in [
            "https://example.invalid/path?x=1&y=2#section",
            "http://example.invalid/",
            "http://127.0.0.1:4243/",
        ] {
            let url = Url::parse(link).unwrap();
            assert!(!may_open_external(&url, None));
            assert!(may_open_external(&url, Some(&host)));
            assert!(!may_navigate(&url, Some(&host)));
        }
        for link in [
            "http://127.0.0.1:4242/#code=private",
            "http://127.0.0.1:4242/tasks",
            "file:///tmp/example",
            "javascript:alert(1)",
            "data:text/html,test",
            "mailto:test@example.invalid",
            "tauri://localhost/",
            "about:blank",
        ] {
            assert!(!may_open_external(&Url::parse(link).unwrap(), Some(&host)));
        }
    }

    #[test]
    fn only_accepts_exact_loopback_launch_url() {
        let code = "a".repeat(43);
        let valid = format!("{READY}http://127.0.0.1:12345/#code={code}");
        assert!(launch_url(&valid).is_some());
        for bad in [
            valid.replace("127.0.0.1", "localhost"),
            valid.replace("http:", "https:"),
            valid.replace("12345", "0"),
            valid.replace("12345", "80"),
            valid.replace("127.0.0.1", "user@127.0.0.1"),
            valid.replace("/#", "/api#"),
            valid.replace("/#", "/?a=1#"),
            valid.replace("code=", "token="),
            valid.replace(&code, "short"),
        ] {
            assert!(launch_url(&bad).is_none());
        }
    }
}
