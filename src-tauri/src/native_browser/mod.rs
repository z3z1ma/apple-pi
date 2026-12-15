//! UI-thread adapter for the desktop tab bar. Only the workspace has a bridge.
//! The child engines are plain browser controls, not Tauri application webviews.
#[cfg(target_os = "linux")]
mod linux;
#[cfg(target_os = "linux")]
use linux::Tab;
#[cfg(target_os = "windows")]
mod windows;
#[cfg(target_os = "windows")]
use windows::Tab;

#[cfg(target_os = "linux")]
use base64::{Engine, engine::general_purpose::STANDARD};
use serde_json::{Value, json};
use std::{
    cell::{Cell, RefCell},
    collections::HashMap,
    path::PathBuf,
    rc::Rc,
};
use tauri::{Manager, Url, WebviewWindow};

type Reply = Box<dyn FnOnce(Result<Value, String>)>;

// Invalidate delayed engine callbacks even if the same tab ID is opened again.
#[derive(Default)]
struct Session {
    closed: Cell<bool>,
    visible: Cell<bool>,
    last_command: Cell<u64>,
    revoked_through: Cell<u64>,
}

impl Session {
    // Async IPC may reach the UI thread out of order. In particular, a queued
    // command must not become valid again after Take back, even on the same tab.
    fn valid(&self, sequence: u64) -> bool {
        !self.closed.get() && sequence > self.revoked_through.get()
    }
}

#[derive(Clone)]
struct Context {
    window: WebviewWindow,
    profile: PathBuf,
    id: String,
    workspace: Url,
    session: Rc<Session>,
}

// Match the Mac adapter: block the host port even through loopback aliases,
// DNS names or a different scheme. Pass canonical URLs to both native engines.
fn destination(raw: &str, workspace: &Url) -> Option<Url> {
    let url = Url::parse(raw).ok()?;
    (matches!(url.scheme(), "http" | "https")
        && url.has_host()
        && url.username().is_empty()
        && url.password().is_none()
        && url.port_or_known_default()? != 0
        && url.port_or_known_default() != workspace.port_or_known_default())
    .then_some(url)
}

impl Context {
    fn allows(&self, raw: &str) -> bool {
        destination(raw, &self.workspace).is_some()
    }
    fn active(&self) -> bool {
        !self.session.closed.get()
    }
    fn visible(&self) -> bool {
        self.active() && self.session.visible.get()
    }
    fn command_guard(&self) -> impl Fn() -> bool + 'static + use<> {
        let session = self.session.clone();
        let sequence = session.last_command.get();
        move || session.valid(sequence)
    }
    fn emit(&self, event: &str, detail: Value) {
        let origin = json!(self.workspace.origin().ascii_serialization());
        let _ = self.window.eval(format!(
            "if (location.origin === {origin}) dispatchEvent(new CustomEvent('apple-pi-browser-{event}',{{detail:{detail}}}));"
        ));
    }
    fn update(&self, mut detail: Value) {
        if self.active() {
            detail["id"] = json!(self.id);
            self.emit("update", detail);
        }
    }
    fn popup(&self, raw: &str) {
        if self.visible()
            && let Some(url) = destination(raw, &self.workspace)
        {
            self.emit("popup", json!({"url":url.as_str()}));
        }
    }
}

#[cfg(target_os = "linux")]
fn png(bytes: &[u8]) -> Result<Value, String> {
    if bytes.len() > 8 * 1024 * 1024 {
        return Err("Snapshot too large. Reduce the pane size.".into());
    }
    Ok(json!({"data":STANDARD.encode(bytes)}))
}

struct Entry {
    ctx: Context,
    // None while WebView2 is creating the control asynchronously.
    tab: Option<Rc<Tab>>,
}

thread_local! {
    static LAST_LAYOUT: Cell<u64> = const { Cell::new(0) };
    static TABS: RefCell<HashMap<String, Entry>> = RefCell::default();
}

// Never hold a registry borrow across an engine call: GTK and COM can both
// re-enter the UI loop synchronously, including when destroying a control.
fn hide_except(id: Option<&str>) {
    let old = TABS.with_borrow(|tabs| {
        tabs.values().find_map(|entry| {
            let ctx = &entry.ctx;
            if Some(ctx.id.as_str()) != id && ctx.session.visible.replace(false) {
                entry.tab.clone()
            } else {
                None
            }
        })
    });
    if let Some(tab) = old {
        tab.hide();
    }
}

pub fn reset() {
    LAST_LAYOUT.set(0);
    let tabs = TABS.with_borrow_mut(std::mem::take);
    for entry in tabs.values() {
        entry.ctx.session.closed.set(true);
    }
}

fn frame(value: &Value) -> Option<[f64; 4]> {
    let [x, y, w, h] = serde_json::from_value::<[f64; 4]>(value.clone()).ok()?;
    // Permit subpixel roundoff, not off-window positioning.
    (x >= 0.0 && y >= 0.0 && w > 0.0 && h > 0.0 && x + w <= 1.000001 && y + h <= 1.000001)
        .then_some([x, y, w, h])
}

fn script(command: &Value) -> String {
    // Parse as data, not object literal syntax (e.g. a __proto__ field).
    let args = json!(command.to_string());
    format!(
        "(function(command){{\n{}\n}})(JSON.parse({args}))",
        include_str!("../browser-actions.js")
    )
}

fn execute(ctx: &Context, tab: &Tab, sequence: u64, command: &Value, reply: Reply) {
    let grant = command["grant"].as_str().filter(|s| !s.is_empty());
    if !ctx.session.valid(sequence) {
        return reply(Err("Tab access ended".into()));
    }
    ctx.session.last_command.set(sequence);
    let valid = ctx.command_guard();
    let finish: Reply = Box::new(move |result| {
        reply(if valid() {
            result
        } else {
            Err("Tab access ended".into())
        });
    });
    let result = match command["action"].as_str() {
        Some("navigate") => command["url"]
            .as_str()
            .and_then(|raw| destination(raw, &ctx.workspace))
            .ok_or_else(|| "Use a web address outside the workspace.".to_owned())
            .and_then(|url| tab.navigate(url.as_str())),
        Some(action @ ("back" | "forward" | "reload" | "stop")) => tab.history(action),
        Some("screenshot") => return tab.screenshot(finish),
        Some(_) if grant.is_some() => return tab.evaluate(&script(command), finish),
        _ => Err("Invalid browser command".into()),
    };
    finish(result.map(|_| json!({})));
}

pub fn handle(window: WebviewWindow, workspace: Url, message: Value, reply: Reply) {
    let action = message["action"].as_str().unwrap_or_default();
    let Some(sequence) = message["_seq"].as_u64().filter(|n| *n > 0) else {
        return reply(Err("Invalid message sequence".into()));
    };
    if matches!(action, "show" | "hide") {
        if sequence <= LAST_LAYOUT.get() {
            return reply(Ok(Value::Null));
        }
        LAST_LAYOUT.set(sequence);
    }
    match action {
        "reset" => {
            reset();
            return reply(Ok(Value::Null));
        }
        "hide" => {
            hide_except(None);
            return reply(Ok(Value::Null));
        }
        _ => {}
    }
    let id = message["id"].as_str().unwrap_or_default();
    if id.is_empty()
        || id.len() > 128
        || !id
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'-' | b'_'))
    {
        return reply(Err("Invalid tab identifier".into()));
    }
    if action == "close" {
        if let Some(entry) = TABS.with_borrow_mut(|tabs| tabs.remove(id)) {
            entry.ctx.session.closed.set(true);
        }
        return reply(Ok(Value::Null));
    }
    if action == "create" {
        let raw = message["url"].as_str().unwrap_or_default();
        let url = if raw == "about:blank" {
            raw.to_owned()
        } else if let Some(url) = destination(raw, &workspace) {
            url.into()
        } else {
            return reply(Err("Use a web address outside the workspace.".into()));
        };
        let Ok(root) = window.path().app_local_data_dir() else {
            return reply(Err("No desktop browser profile directory".into()));
        };
        let ctx = Context {
            window,
            workspace,
            id: id.to_owned(),
            profile: root.join("browser-profile"),
            session: Rc::default(),
        };
        let inserted = TABS.with_borrow_mut(|tabs| {
            if tabs.contains_key(id) {
                return false;
            }
            tabs.insert(
                id.to_owned(),
                Entry {
                    ctx: ctx.clone(),
                    tab: None,
                },
            );
            true
        });
        if !inserted {
            return reply(Err("Tab already exists".into()));
        }
        return Tab::create(
            ctx.clone(),
            &url,
            Box::new(move |result| {
                if !ctx.active() {
                    return reply(Err("Tab closed".into()));
                }
                match result {
                    Ok(tab) => {
                        TABS.with_borrow_mut(|tabs| {
                            tabs.get_mut(&ctx.id).unwrap().tab = Some(Rc::new(tab))
                        });
                        reply(Ok(Value::Null));
                    }
                    Err(error) => {
                        ctx.session.closed.set(true);
                        TABS.with_borrow_mut(|tabs| tabs.remove(&ctx.id));
                        reply(Err(error));
                    }
                }
            }),
        );
    }
    let Some((ctx, tab)) = TABS.with_borrow(|tabs| {
        let entry = tabs.get(id)?;
        Some((entry.ctx.clone(), entry.tab.clone()?))
    }) else {
        return reply(Err("Tab unavailable".into()));
    };
    match action {
        "show" => {
            let Some(frame) = frame(&message["frame"]) else {
                return reply(Err("Invalid tab bounds".into()));
            };
            hide_except(Some(id));
            let result = tab.show(frame);
            ctx.session.visible.set(result.is_ok());
            if result.is_err() {
                tab.hide();
            }
            reply(result.map(|_| Value::Null));
        }
        "execute" => execute(&ctx, &tab, sequence, &message["command"], reply),
        "revoke" => {
            let cutoff = &ctx.session.revoked_through;
            cutoff.set(cutoff.get().max(sequence));
            reply(Ok(Value::Null));
        }
        _ => reply(Err("Unknown tab request".into())),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn tabs_cannot_navigate_to_workspace_aliases_or_privileged_schemes() {
        let workspace = Url::parse("http://127.0.0.1:4251/").unwrap();
        for raw in ["https://example.org/", "http://localhost:3000/"] {
            assert!(destination(raw, &workspace).is_some());
        }
        for raw in [
            "http://localhost:4251/",
            "http://127.1:4251/",
            "https://other:4251/",
            "file:///tmp/x",
            "javascript:alert(1)",
            "tauri://localhost",
            "https://me@site/",
            "http://localhost:0/",
        ] {
            assert!(destination(raw, &workspace).is_none(), "{raw}");
        }
    }
    #[test]
    fn delayed_commands_cannot_cross_a_revoke_or_close() {
        let session = Session::default();
        assert!(session.valid(1));
        session.revoked_through.set(2);
        assert!(!session.valid(1));
        assert!(session.valid(3));
        session.closed.set(true);
        assert!(!session.valid(3));
    }
    #[test]
    fn child_bounds_must_be_inside_workspace() {
        assert!(frame(&json!([0.2, 0.1, 0.8, 0.9])).is_some());
        for bad in [
            json!([0, 0, 0, 1]),
            json!([0.5, 0, 1, 1]),
            json!([-1, 0, 1, 1]),
            json!([1, 2, 3]),
        ] {
            assert!(frame(&bad).is_none());
        }
    }
}
