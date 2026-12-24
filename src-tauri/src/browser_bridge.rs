//! Narrow, per-launch IPC for the trusted workspace. Do not enable the global
//! Tauri API or give the external, non-Tauri tab controls any initialization JS.
use base64::{Engine, engine::general_purpose::URL_SAFE_NO_PAD};
#[cfg(any(target_os = "linux", target_os = "windows"))]
use serde_json::Value;
use std::sync::{Arc, OnceLock};
use tauri::{Manager, Url, WebviewWindow, ipc::CapabilityBuilder};

struct Bridge {
    key: String,
    origin: Arc<OnceLock<Url>>,
}

pub fn initialize(app: &tauri::App, origin: Arc<OnceLock<Url>>) -> Result<String, &'static str> {
    let mut bytes = [0; 32];
    getrandom::fill(&mut bytes).map_err(|_| "could not initialize browser bridge")?;
    let key = URL_SAFE_NO_PAD.encode(bytes);
    // The native webview's navigation policy pins the exact loopback port. A
    // separate unguessable key is necessary because engine IPC can attribute a
    // sandboxed child's messages to the *top* URL. Never install it in a frame.
    let script = format!(
        r#"(() => {{
      if (window !== window.top || origin !== location.origin || location.protocol !== 'http:' || location.hostname !== '127.0.0.1') return;
      const key = '{key}';
      const update = install => window.__TAURI_INTERNALS__.invoke('desktop_update', {{key, install}});
      Object.defineProperty(window, 'applePiUpdates', {{value: Object.freeze({{
        check: () => update(false),
        install: () => navigator.userActivation.isActive ? update(true) : Promise.reject('Click to install the update.')
      }})}});
      if (!{browser}) return;
      let seq = 0;
      Object.defineProperty(window, 'applePiBrowser', {{value: Object.freeze({{
        postMessage: message => window.__TAURI_INTERNALS__.invoke('browser_message', {{key, message: {{...message, _seq: ++seq}}}})
      }})}});
    }})();"#,
        browser = cfg!(any(target_os = "linux", target_os = "windows"))
    );
    app.manage(Bridge { key, origin });
    Ok(script)
}

pub fn allow(window: &WebviewWindow, workspace: &Url) -> tauri::Result<()> {
    let capability = CapabilityBuilder::new("workspace-native")
        .local(false)
        .webview("workspace")
        .remote(format!("{}/*", workspace.origin().ascii_serialization()))
        .permission("allow-desktop-update");
    #[cfg(any(target_os = "linux", target_os = "windows"))]
    let capability = capability.permission("allow-browser-message");
    window.add_capability(capability)
}

pub fn workspace(window: &WebviewWindow, key: &str) -> Result<Url, String> {
    let bridge = window.state::<Bridge>();
    let workspace = bridge
        .origin
        .get()
        .filter(|_| window.label() == "workspace" && key == bridge.key)
        .ok_or("Invalid workspace source")?
        .clone();
    Ok(workspace)
}

#[cfg(any(target_os = "linux", target_os = "windows"))]
#[tauri::command]
pub async fn browser_message(
    window: WebviewWindow,
    key: String,
    message: Value,
) -> Result<Value, String> {
    let workspace = workspace(&window, &key)?;
    let (tx, mut rx) = tauri::async_runtime::channel(1);
    let target = window.clone();
    window
        .run_on_main_thread(move || {
            if !target
                .url()
                .is_ok_and(|url| url.origin() == workspace.origin())
            {
                let _ = tx.try_send(Err("Invalid workspace origin".into()));
                return;
            }
            super::native_browser::handle(
                target,
                workspace,
                message,
                Box::new(move |result| {
                    let _ = tx.try_send(result);
                }),
            );
        })
        .map_err(|e| e.to_string())?;
    rx.recv().await.ok_or("Browser unavailable")?
}
