//! Trust the official GitHub Releases API over HTTPS. Pin the exact asset digest
//! at check time; neither the renderer nor the response chooses a download URL.
use super::{Offer, Source, version};
use serde_json::Value;
use sha2::{Digest, Sha256};
use std::{
    fs::File,
    io::Read,
    path::Path,
    process::{Command, Stdio},
};

const METADATA: &str = "https://api.github.com/repos/z3z1ma/apple-pi/releases/latest";
const DOWNLOAD: &str = "https://github.com/z3z1ma/apple-pi/releases/download";
const INVALID: &str = "No verified Apple Pi release for this platform.";
const NETWORK: &str = "Could not download the update. Check your connection and try again.";

fn asset() -> Result<&'static str, String> {
    match (std::env::consts::OS, std::env::consts::ARCH) {
        ("macos", "aarch64") => Ok("apple-pi-desktop-macos-arm64.zip"),
        ("macos", "x86_64") => Ok("apple-pi-desktop-macos-x64.zip"),
        ("linux", "x86_64") => Ok("apple-pi-desktop-linux-amd64.deb"),
        ("windows", "x86_64") => Ok("apple-pi-desktop-windows-x64-setup.exe"),
        _ => Err(INVALID.into()),
    }
}

fn curl(url: &str, seconds: &str, bytes: &str) -> Command {
    #[cfg(not(target_os = "windows"))]
    let mut cmd = Command::new("/usr/bin/curl");
    #[cfg(target_os = "windows")]
    let mut cmd = {
        use std::os::windows::process::CommandExt;
        let root = std::env::var_os("SystemRoot").unwrap_or_else(|| r"C:\Windows".into());
        let mut cmd = Command::new(Path::new(&root).join(r"System32\curl.exe"));
        cmd.creation_flags(0x08000000);
        cmd
    };
    cmd.args([
        "-q",
        "--fail",
        "--silent",
        "--location",
        "--proto",
        "=https",
        "--max-redirs",
        "5",
        "--connect-timeout",
        "10",
        "--max-time",
        seconds,
        "--max-filesize",
        bytes,
        "--user-agent",
        "Apple-Pi-Desktop",
        url,
    ])
    .stdin(Stdio::null());
    cmd
}

pub(super) fn fetch(url: &str) -> Result<String, String> {
    let output = curl(url, "20", "2097152").output().map_err(|_| NETWORK)?;
    if !output.status.success() {
        return Err(NETWORK.into());
    }
    String::from_utf8(output.stdout).map_err(|_| INVALID.into())
}

pub(super) fn latest() -> Result<Offer, String> {
    parse(
        &serde_json::from_str(&fetch(METADATA)?).map_err(|_| INVALID)?,
        asset()?,
    )
}

fn parse(release: &Value, name: &str) -> Result<Offer, String> {
    if release["draft"] != false || release["prerelease"] != false {
        return Err(INVALID.into());
    }
    let tag = release["tag_name"]
        .as_str()
        .and_then(|v| v.strip_prefix('v'))
        .ok_or(INVALID)?;
    version(tag)?;
    let digest = release["assets"]
        .as_array()
        .and_then(|list| {
            list.iter()
                .find(|a| a["name"] == name && a["state"] == "uploaded")
        })
        .and_then(|a| a["digest"].as_str())
        .and_then(|d| d.strip_prefix("sha256:"))
        .filter(|d| d.len() == 64 && d.bytes().all(|b| b.is_ascii_hexdigit()))
        .ok_or(INVALID)?;
    Ok(Offer {
        version: tag.into(),
        source: Source::GitHub(digest.to_ascii_lowercase()),
    })
}

pub(super) fn download(
    dir: &Path,
    version: &str,
    digest: &str,
) -> Result<std::path::PathBuf, String> {
    let name = asset()?;
    let file = dir.join(name);
    let status = curl(&format!("{DOWNLOAD}/v{version}/{name}"), "600", "536870912")
        .arg("--output")
        .arg(&file)
        .status()
        .map_err(|_| NETWORK)?;
    if !status.success() {
        return Err(NETWORK.into());
    }
    verify(&file, digest)?;
    Ok(file)
}

fn verify(file: &Path, expected: &str) -> Result<(), String> {
    let mut hash = Sha256::new();
    let mut reader = File::open(file).map_err(|_| NETWORK)?;
    let mut buf = [0; 65536];
    loop {
        let size = reader.read(&mut buf).map_err(|_| NETWORK)?;
        if size == 0 {
            break;
        }
        hash.update(&buf[..size]);
    }
    if hash
        .finalize()
        .iter()
        .map(|b| format!("{b:02x}"))
        .collect::<String>()
        != expected
    {
        return Err("The download failed verification. Nothing was installed.".into());
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn require_stable_exact_asset_and_digest() {
        let mut release = serde_json::json!({"draft":false,"prerelease":false,"tag_name":"v1.10.0","assets":[{"name":"test.zip","state":"uploaded","digest":format!("sha256:{}","a".repeat(64))}]});
        assert_eq!(parse(&release, "test.zip").unwrap().version, "1.10.0");
        assert!(parse(&release, "other.zip").is_err());
        for field in ["draft", "prerelease"] {
            release[field] = true.into();
            assert!(parse(&release, "test.zip").is_err());
            release[field] = false.into();
        }
        release["assets"][0]["digest"] = "sha256:deadbeef".into();
        assert!(parse(&release, "test.zip").is_err());
    }
    #[test]
    fn reject_substituted_bytes() {
        let dir = tempfile::tempdir().unwrap();
        let file = dir.path().join("asset");
        let sha = "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad";
        std::fs::write(&file, "abc").unwrap();
        verify(&file, sha).unwrap();
        std::fs::write(&file, "xyz").unwrap();
        assert!(verify(&file, sha).is_err());
    }
}
