//! Narrow, per-launch IPC for the trusted workspace. Do not enable the global
//! Tauri API or give the external, non-Tauri tab controls any initialization JS.
use base64::{Engine, engine::general_purpose::URL_SAFE_NO_PAD};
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
      let seq = 0;
      Object.defineProperty(window, 'applePiBrowser', {{value: Object.freeze({{
        postMessage: message => window.__TAURI_INTERNALS__.invoke('browser_message', {{key, message: {{...message, _seq: ++seq}}}})
      }})}});
    }})();"#
    );
    app.manage(Bridge { key, origin });
    Ok(script)
}

pub fn allow(window: &WebviewWindow, workspace: &Url) -> tauri::Result<()> {
    window.add_capability(
        CapabilityBuilder::new("workspace-browser")
            .local(false)
            .webview("workspace")
            .remote(format!("{}/*", workspace.origin().ascii_serialization()))
            .permission("allow-browser-message"),
    )
}

#[tauri::command]
pub async fn browser_message(
    window: WebviewWindow,
    key: String,
    message: Value,
) -> Result<Value, String> {
    let bridge = window.state::<Bridge>();
    let workspace = bridge
        .origin
        .get()
        .filter(|_| window.label() == "workspace" && key == bridge.key)
        .ok_or("Invalid browser source")?
        .clone();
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
