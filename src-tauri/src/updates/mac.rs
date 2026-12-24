use super::{Offer, Source, Updater, brew, github};
use std::{
    ffi::CString,
    os::unix::{ffi::OsStrExt, fs::PermissionsExt},
    path::Path,
    process::Command,
};

const INVALID: &str = "Could not verify the Apple Pi app bundle.";
const WRITABLE: &str =
    "Apple Pi can’t replace this copy. Move it to a writable Applications folder and try again.";

pub(super) fn bundle_version(app: &Path) -> Result<String, String> {
    let output = Command::new("/usr/bin/plutil")
        .args(["-extract", "CFBundleShortVersionString", "raw", "-o", "-"])
        .arg(app.join("Contents/Info.plist"))
        .output()
        .map_err(|_| INVALID)?;
    if !output.status.success() {
        return Err(INVALID.into());
    }
    Ok(String::from_utf8(output.stdout)
        .map_err(|_| INVALID)?
        .trim()
        .to_owned())
}

// Never silently replace a Developer ID installation with an ad-hoc build or
// change the signing team. For ad-hoc releases authenticity rests on GitHub.
fn requirement(app: &Path) -> Result<String, String> {
    let output = Command::new("/usr/bin/codesign")
        .arg("-dv")
        .arg(app)
        .output()
        .map_err(|_| INVALID)?;
    if !output.status.success() {
        return Err(INVALID.into());
    }
    let info = String::from_utf8_lossy(&output.stderr);
    let id = r#"identifier "com.apple-pi.desktop""#;
    match info.lines().find_map(|l| l.strip_prefix("TeamIdentifier=")) {
        Some("not set") if info.lines().any(|l| l == "Signature=adhoc") => Ok(id.into()),
        Some(team) if team.len() == 10 && team.bytes().all(|b| b.is_ascii_alphanumeric()) => {
            Ok(format!(
                r#"{id} and anchor apple generic and certificate leaf[subject.OU] = "{team}" and certificate leaf[field.1.2.840.113635.100.6.1.13] exists"#
            ))
        }
        _ => Err(INVALID.into()),
    }
}

fn unpack(zip: &Path, staged: &Path, version: &str, requirement: &str) -> Result<(), String> {
    let status = Command::new("/usr/bin/ditto")
        .args(["-x", "-k"])
        .arg(zip)
        .arg(staged.parent().ok_or(INVALID)?)
        .status()
        .map_err(|_| INVALID)?;
    if !status.success()
        || staged.is_symlink()
        || bundle_version(staged)? != version
        || !staged.join("Contents/MacOS/apple-pi").is_file()
        || !staged.join("Contents/MacOS/apple-pi-desktop").is_file()
    {
        return Err(INVALID.into());
    }
    let status = Command::new("/usr/bin/codesign")
        .args(["--verify", "--deep", "--strict"])
        .arg(format!("-R={requirement}"))
        .arg(staged)
        .status()
        .map_err(|_| INVALID)?;
    if !status.success() {
        return Err(INVALID.into());
    }
    Ok(())
}

fn swap(app: &Path, staged: &Path) -> Result<(), String> {
    let from = CString::new(app.as_os_str().as_bytes()).map_err(|_| INVALID)?;
    let to = CString::new(staged.as_os_str().as_bytes()).map_err(|_| INVALID)?;
    // SAFETY: both paths are live NUL-terminated strings. RENAME_SWAP is atomic:
    // failure leaves the running copy in place, success puts it in our TempDir.
    if unsafe { libc::renamex_np(from.as_ptr(), to.as_ptr(), libc::RENAME_SWAP) } != 0 {
        return Err(WRITABLE.into());
    }
    Ok(())
}

impl Updater {
    pub(super) fn app(&self) -> Result<&Path, String> {
        let exe = self.executable.as_deref().ok_or(INVALID)?;
        exe.ancestors()
            .nth(3)
            .filter(|app| {
                app.extension().is_some_and(|ext| ext == "app")
                    && exe.ends_with("Contents/MacOS/apple-pi-desktop")
            })
            .ok_or_else(|| INVALID.into())
    }
    pub(super) fn install_mac(&self, offer: &Offer) -> Result<(), String> {
        let app = self.app()?;
        let unchanged = || -> Result<(), String> {
            if bundle_version(app)? != env!("CARGO_PKG_VERSION") {
                return Err("Apple Pi changed on disk. Reopen the app before updating.".into());
            }
            Ok(())
        };
        unchanged()?;
        match &offer.source {
            Source::Homebrew(path) => brew::install(path, app, &offer.version),
            Source::GitHub(digest) => {
                let requirement = requirement(app)?;
                let dir = tempfile::Builder::new()
                    .permissions(std::fs::Permissions::from_mode(0o700))
                    .prefix(".apple-pi-update-")
                    .tempdir_in(app.parent().ok_or(WRITABLE)?)
                    .map_err(|_| WRITABLE)?;
                let zip = github::download(dir.path(), &offer.version, digest)?;
                let staged = dir.path().join("Apple Pi.app");
                unpack(&zip, &staged, &offer.version, &requirement)?;
                unchanged()?;
                if brew::owner(app)?.is_some() {
                    return Err("Homebrew now manages this copy. Reopen Apple Pi.".into());
                }
                let mut previous = self.previous.lock().unwrap();
                swap(app, &staged)?;
                *previous = Some(dir);
                Ok(())
            }
        }
    }
    // Keep the old app until Launch Services accepts the replacement. An
    // accepted launch is not a health check; never roll back a Homebrew app.
    pub(super) fn relaunch_mac(&self) -> bool {
        let Ok(app) = self.app() else { return false };
        let previous = self.previous.lock().unwrap().take();
        let launch = || {
            Command::new("/usr/bin/open")
                .arg("-n")
                .arg(app)
                .arg("--args")
                .arg(&self.workspace)
                .status()
                .is_ok_and(|s| s.success())
        };
        if launch() {
            return true;
        }
        if let Some(dir) = previous {
            if swap(app, &dir.path().join("Apple Pi.app")).is_err() {
                // Preserve the backup if the filesystem won't restore it.
                let _ = dir.keep();
                return false;
            }
            rfd::MessageDialog::new()
                .set_title("Apple Pi update failed")
                .set_description("macOS could not open the update. Restored the previous version.")
                .show();
            return launch();
        }
        false
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;
    #[test]
    fn swap_is_all_or_nothing() {
        let root = tempfile::tempdir().unwrap();
        let current = root.path().join("Apple Pi.app");
        let staged = root.path().join("staged.app");
        fs::create_dir(&current).unwrap();
        fs::write(current.join("old"), []).unwrap();
        assert!(swap(&current, &staged).is_err());
        assert!(current.join("old").exists());
        fs::create_dir(&staged).unwrap();
        fs::write(staged.join("new"), []).unwrap();
        swap(&current, &staged).unwrap();
        assert!(current.join("new").exists());
        assert!(staged.join("old").exists());
    }
    #[test]
    #[ignore = "Downloads the public stable release into a temporary directory; never launches it"]
    fn verify_published_bundle() {
        let offer = github::latest().unwrap();
        let Source::GitHub(digest) = offer.source else {
            unreachable!()
        };
        let dir = tempfile::tempdir().unwrap();
        let zip = github::download(dir.path(), &offer.version, &digest).unwrap();
        let app = dir.path().join("Apple Pi.app");
        unpack(
            &zip,
            &app,
            &offer.version,
            r#"identifier "com.apple-pi.desktop""#,
        )
        .unwrap();
        assert!(requirement(&app).unwrap().contains("com.apple-pi.desktop"));
    }
}
