//! The webview can request a check or accept the last offer, never supply an
//! artifact, installation path, command, version, or workspace to restart.
#[cfg(target_os = "macos")]
mod brew;
mod github;
#[cfg(not(target_os = "macos"))]
mod installer;
#[cfg(target_os = "macos")]
mod mac;

use serde_json::{Value, json};
use std::{path::PathBuf, sync::Mutex};
use tauri::{Manager, WebviewWindow};
#[cfg(target_os = "macos")]
use {github::fetch, mac::bundle_version};

fn version(text: &str) -> Result<[u32; 3], String> {
    let mut parts = text.split('.');
    let mut result = [0; 3];
    for field in &mut result {
        let part = parts.next().ok_or("Incomplete version")?;
        *field = part.parse().map_err(|_| "Invalid version")?;
        if field.to_string() != part {
            return Err("Invalid version".into());
        }
    }
    if parts.next().is_some() {
        return Err("Invalid version".into());
    }
    Ok(result)
}

enum Source {
    GitHub(String), // SHA-256
    #[cfg(target_os = "macos")]
    Homebrew(PathBuf), // owning brew executable
}
struct Offer {
    version: String,
    source: Source,
}
impl Offer {
    fn describe(&self) -> Value {
        let source = match self.source {
            Source::GitHub(_) => "GitHub",
            #[cfg(target_os = "macos")]
            Source::Homebrew(_) => "Homebrew",
        };
        json!({"version":self.version,"source":source})
    }
}

pub struct Updater {
    workspace: PathBuf,
    #[cfg(not(target_os = "windows"))]
    executable: Option<PathBuf>,
    offer: Mutex<Option<Offer>>,
    #[cfg(target_os = "macos")]
    previous: Mutex<Option<tempfile::TempDir>>,
    restart: std::sync::atomic::AtomicBool,
}
impl Updater {
    pub fn new(workspace: PathBuf) -> Self {
        Self {
            workspace,
            #[cfg(not(target_os = "windows"))]
            executable: std::env::current_exe().ok(),
            offer: Mutex::default(),
            #[cfg(target_os = "macos")]
            previous: Mutex::default(),
            restart: false.into(),
        }
    }
    fn latest(&self) -> Result<Offer, String> {
        #[cfg(target_os = "macos")]
        if let Some(path) = brew::owner(self.app()?)? {
            return Ok(Offer {
                version: brew::latest()?,
                source: Source::Homebrew(path),
            });
        }
        github::latest()
    }
    fn run(&self, install: bool) -> Result<Value, String> {
        let mut pending = self
            .offer
            .try_lock()
            .map_err(|_| "An update check or installation is already running.")?;
        if !install {
            let next = self.latest()?;
            *pending =
                (version(&next.version)? > version(env!("CARGO_PKG_VERSION"))?).then_some(next);
            return Ok(pending.as_ref().map_or(Value::Null, Offer::describe));
        }
        let offer = pending
            .as_ref()
            .ok_or("No update is available. Check again later.")?;
        #[cfg(target_os = "macos")]
        self.install_mac(offer)?;
        #[cfg(not(target_os = "macos"))]
        {
            let Source::GitHub(digest) = &offer.source;
            let mut builder = tempfile::Builder::new();
            #[cfg(target_os = "linux")]
            {
                use std::os::unix::fs::PermissionsExt;
                builder.permissions(std::fs::Permissions::from_mode(0o700));
            }
            let dir = builder
                .prefix("apple-pi-update-")
                .tempdir()
                .map_err(|_| "Could not create a temporary download folder.")?;
            let file = github::download(dir.path(), &offer.version, digest)?;
            installer::install(&file, &self.workspace)?;
            #[cfg(target_os = "windows")]
            let _ = dir.keep(); // the installer takes ownership after we exit
        }
        *pending = None;
        self.restart
            .store(true, std::sync::atomic::Ordering::Release);
        Ok(Value::Null)
    }

    // RunEvent::Exit, only after the sidecar has released the workspace.
    pub fn relaunch(&self) {
        if !self.restart.load(std::sync::atomic::Ordering::Acquire) {
            return;
        }
        #[cfg(target_os = "macos")]
        let started = self.relaunch_mac();
        #[cfg(target_os = "linux")]
        let started = self.executable.as_ref().is_some_and(|exe| {
            std::process::Command::new(exe)
                .arg(&self.workspace)
                .spawn()
                .is_ok()
        });
        #[cfg(not(target_os = "windows"))]
        if !started {
            rfd::MessageDialog::new()
                .set_title("Could not restart Apple Pi")
                .set_description("Open Apple Pi again to resume your workspace.")
                .show();
        }
    }
}

#[tauri::command]
pub async fn desktop_update(
    window: WebviewWindow,
    key: String,
    install: bool,
) -> Result<Value, String> {
    let workspace = super::browser_bridge::workspace(&window, &key)?;
    if !window
        .url()
        .is_ok_and(|url| url.origin() == workspace.origin())
    {
        return Err("Invalid update source".into());
    }
    let handle = window.app_handle().clone();
    let result =
        tauri::async_runtime::spawn_blocking(move || handle.state::<Updater>().run(install))
            .await
            .map_err(|_| "Update interrupted.")??;
    if install {
        window.app_handle().exit(0);
    }
    Ok(result)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn strict_numeric_release_order() {
        assert!(version("0.10.0").unwrap() > version("0.9.99").unwrap());
        for bad in [
            "1.2",
            "1.0.3.4",
            "1.0.03",
            "1.0.+3",
            "1.0.1-alpha",
            "1.0.1/path",
        ] {
            assert!(version(bad).is_err());
        }
    }
    #[test]
    fn cannot_install_without_offer_or_during_another_operation() {
        let updater = Updater::new(PathBuf::new());
        assert!(updater.run(true).is_err());
        let _busy = updater.offer.lock().unwrap();
        assert!(updater.run(true).is_err());
        assert!(updater.run(false).is_err());
    }
}
