//! Raw WebView2 on the workspace STA. The site has its own HWND, environment
//! and data directory. It never becomes a Tauri webview or receives IPC scripts.
use super::{Context, Reply};
use ::windows::{
    Win32::{
        Foundation::{HWND, RECT},
        UI::WindowsAndMessaging::*,
    },
    core::{BOOL, HSTRING, Interface, PCWSTR, PWSTR, Result as WinResult, w},
};
use serde_json::{Value, json};
use std::result::Result;
use std::{
    cell::{Cell, RefCell},
    rc::Rc,
};
use webview2_com::{Microsoft::Web::WebView2::Win32::*, *};

type Done<T> = Box<dyn FnOnce(Result<T, String>)>;

// WebView2 can fail either synchronously or via the completion handler. Don't
// pump a nested Windows message loop while waiting for asynchronous callbacks.
fn start<T: 'static>(done: Done<T>, begin: impl FnOnce(Done<T>) -> WinResult<()>) {
    let pending = Rc::new(Cell::new(Some(done)));
    let callback = pending.clone();
    let result = begin(Box::new(move |result| {
        if let Some(done) = callback.take() {
            done(result);
        }
    }));
    if let Err(error) = result
        && let Some(done) = pending.take()
    {
        done(Err(error.to_string()));
    }
}

struct Child(HWND);
impl Drop for Child {
    fn drop(&mut self) {
        unsafe {
            let _ = DestroyWindow(self.0);
        }
    }
}

struct Controller(ICoreWebView2Controller);
impl Drop for Controller {
    fn drop(&mut self) {
        unsafe {
            let _ = self.0.Close();
        }
    }
}

pub(super) struct Tab {
    controller: Controller,
    view: ICoreWebView2,
    child: Child,
    ctx: Context,
    world: World,
    _events: ICoreWebView2DevToolsProtocolEventReceiver,
}

impl Tab {
    pub(super) fn create(ctx: Context, url: &str, done: Done<Tab>) {
        let profile = HSTRING::from(ctx.profile.as_os_str());
        let url = url.to_owned();
        start(done, |done| unsafe {
            let handler = CreateCoreWebView2EnvironmentCompletedHandler::create(Box::new(
                move |status, env| {
                    match status
                        .map_err(|e| e.to_string())
                        .and_then(|_| env.ok_or("Missing WebView2 environment".into()))
                    {
                        Err(e) => done(Err(e)),
                        Ok(env) => Self::attach(ctx, url, env, done),
                    }
                    Ok(())
                },
            ));
            CreateCoreWebView2EnvironmentWithOptions(PCWSTR::null(), &profile, None, &handler)
        });
    }

    fn attach(ctx: Context, url: String, env: ICoreWebView2Environment, done: Done<Tab>) {
        if !ctx.active() {
            return done(Err("Tab closed".into()));
        }
        let parent = match ctx.window.hwnd() {
            Ok(parent) => parent,
            Err(e) => return done(Err(e.to_string())),
        };
        start(done, |done| unsafe {
            // Keep a real viewport even for tabs created in the background.
            let child = Child(CreateWindowExW(
                Default::default(),
                w!("STATIC"),
                PCWSTR::null(),
                WS_CHILD | WS_CLIPCHILDREN | WS_CLIPSIBLINGS,
                0,
                0,
                1280,
                800,
                Some(parent),
                None,
                None,
                None,
            )?);
            let hwnd = child.0;
            let handler = CreateCoreWebView2ControllerCompletedHandler::create(Box::new(
                move |status, controller| {
                    let result = status
                        .map_err(|e| e.to_string())
                        .and_then(|_| controller.ok_or("Missing WebView2 controller".into()))
                        .and_then(|c| {
                            Self::configure(ctx, child, Controller(c)).map_err(|e| e.to_string())
                        });
                    match result {
                        Err(e) => done(Err(e)),
                        Ok(tab) => tab.initialize(url, done),
                    }
                    Ok(())
                },
            ));
            env.CreateCoreWebView2Controller(hwnd, &handler)
        });
    }

    fn configure(ctx: Context, child: Child, controller: Controller) -> WinResult<Self> {
        unsafe {
            controller.0.SetBounds(RECT {
                right: 1280,
                bottom: 800,
                ..Default::default()
            })?;
            // Hide the host HWND, not the renderer: background tabs still need
            // to render for screenshots, without occluding the workspace.
            controller.0.SetIsVisible(true)?;
            controller
                .0
                .cast::<ICoreWebView2Controller4>()?
                .SetAllowExternalDrop(false)?;
            let view = controller.0.CoreWebView2()?;
            let settings = view.Settings()?;
            settings.SetIsWebMessageEnabled(false)?;
            settings.SetAreHostObjectsAllowed(false)?;
            settings.SetAreDevToolsEnabled(false)?;
            settings.SetAreDefaultScriptDialogsEnabled(false)?;
            settings
                .cast::<ICoreWebView2Settings3>()?
                .SetAreBrowserAcceleratorKeysEnabled(false)?;
            settings.SetAreDefaultContextMenusEnabled(false)?;
            let settings = settings.cast::<ICoreWebView2Settings4>()?;
            settings.SetIsPasswordAutosaveEnabled(false)?;
            settings.SetIsGeneralAutofillEnabled(false)?;
            subscribe(&view, &ctx)?;
            let world = World::default();
            let events = track_world(&view, world.clone())?;
            Ok(Self {
                controller,
                child,
                view,
                ctx,
                world,
                _events: events,
            })
        }
    }

    // Complete setup before navigating, including for a background tab. In
    // particular, a site must not be able to present a native file picker.
    fn initialize(self, url: String, done: Done<Tab>) {
        let view = self.view.clone();
        cdp(
            &view,
            "Page.setInterceptFileChooserDialog",
            json!({"enabled":true,"cancel":true}),
            Box::new(move |result| {
                done(result.and_then(|_| {
                    if !self.ctx.active() {
                        return Err("Tab closed".into());
                    }
                    if url != "about:blank" {
                        self.navigate(&url)?;
                    }
                    Ok(self)
                }));
            }),
        );
    }

    pub(super) fn show(&self, [x, y, width, height]: [f64; 4]) -> Result<(), String> {
        let parent = self.ctx.window.hwnd().map_err(|e| e.to_string())?;
        unsafe {
            let mut area = RECT::default();
            GetClientRect(parent, &mut area).map_err(|e| e.to_string())?;
            let px = |v: f64| (v * area.right as f64).round() as i32;
            let py = |v: f64| (v * area.bottom as f64).round() as i32;
            let w = px(x + width) - px(x);
            let h = py(y + height) - py(y);
            SetWindowPos(
                self.child.0,
                Some(HWND_TOP),
                px(x),
                py(y),
                w,
                h,
                SWP_NOACTIVATE | SWP_SHOWWINDOW,
            )
            .and_then(|_| {
                self.controller.0.SetBounds(RECT {
                    right: w,
                    bottom: h,
                    ..Default::default()
                })
            })
            .and_then(|_| self.controller.0.NotifyParentWindowPositionChanged())
            .map_err(|e| e.to_string())
        }
    }

    pub(super) fn hide(&self) {
        unsafe {
            let _ = ShowWindow(self.child.0, SW_HIDE);
        }
    }

    pub(super) fn navigate(&self, url: &str) -> Result<(), String> {
        if !self.ctx.allows(url) {
            return Err("Use a web address outside the workspace.".into());
        }
        unsafe { self.view.Navigate(&HSTRING::from(url)) }.map_err(|e| e.to_string())
    }

    pub(super) fn history(&self, action: &str) -> Result<(), String> {
        unsafe {
            match action {
                "back" => self.view.GoBack(),
                "forward" => self.view.GoForward(),
                "reload" => self.view.Reload(),
                "stop" => self.view.Stop(),
                _ => return Err("Unknown navigation action".into()),
            }
        }
        .map_err(|e| e.to_string())
    }

    pub(super) fn screenshot(&self, reply: Reply) {
        cdp(
            &self.view,
            "Page.captureScreenshot",
            json!({"format":"png", "captureBeyondViewport":false}),
            Box::new(move |result| {
                reply(result.and_then(|image| {
                    let data = image["data"].as_str().ok_or("Snapshot unavailable")?;
                    // CDP already returns base64; don't decode and encode it again.
                    let padding = data.len() - data.trim_end_matches('=').len();
                    if (data.len() / 4 * 3).saturating_sub(padding) > 8 * 1024 * 1024 {
                        return Err("Snapshot too large. Reduce the pane size.".into());
                    }
                    Ok(image)
                }));
            }),
        );
    }

    pub(super) fn evaluate(&self, script: &str, reply: Reply) {
        let valid = self.ctx.command_guard();
        let view = self.view.clone();
        let world = self.world.clone();
        let ctx = self.ctx.clone();
        let script = script.to_owned();
        cdp(
            &self.view,
            "Page.getFrameTree",
            json!({}),
            then(reply, move |tree, reply| {
                let frame = &tree["frameTree"]["frame"];
                if !valid() || !frame["url"].as_str().is_some_and(|url| ctx.allows(url)) {
                    return reply(Err("Navigate to a web page first.".into()));
                }
                let params = json!({"frameId":frame["id"], "worldName":WORLD});
                cdp(
                    &view.clone(),
                    "Page.createIsolatedWorld",
                    params,
                    then(reply, move |result, reply| {
                        let Some((id, unique)) = world.borrow().clone() else {
                            return reply(Err(
                                "Isolated context unavailable. Inspect the page again.".into(),
                            ));
                        };
                        if !valid() || Some(id) != result["executionContextId"].as_i64() {
                            return reply(Err("The tab changed. Inspect the page again.".into()));
                        }
                        let params = json!({"uniqueContextId":unique, "expression":script, "returnByValue":true, "awaitPromise":true});
                        cdp(
                            &view,
                            "Runtime.evaluate",
                            params,
                            then(reply, |mut result, reply| {
                                let value = result["result"]["value"].take();
                                if value.is_object() {
                                    reply(Ok(value));
                                } else {
                                    reply(Err("WebView2 could not complete this action. Inspect the page again.".into()));
                                }
                            }),
                        );
                    }),
                );
            }),
        );
    }
}

fn then(reply: Reply, next: impl FnOnce(Value, Reply) + 'static) -> Reply {
    Box::new(move |result| match result {
        Ok(value) => next(value, reply),
        Err(e) => reply(Err(e)),
    })
}

// Only fixed methods and the bundled command expression are sent to CDP.
// This in-process API doesn't open a debugging socket or enable DevTools UI.
fn cdp(view: &ICoreWebView2, method: &str, params: Value, reply: Reply) {
    start(reply, |done| unsafe {
        let handler =
            CallDevToolsProtocolMethodCompletedHandler::create(Box::new(move |status, text| {
                done(
                    status
                        .map_err(|e| e.to_string())
                        .and_then(|_| serde_json::from_str(&text).map_err(|e| e.to_string())),
                );
                Ok(())
            }));
        view.CallDevToolsProtocolMethod(
            &HSTRING::from(method),
            &HSTRING::from(params.to_string()),
            &handler,
        )
    });
}

// Numeric execution context IDs can be reused after a renderer process swap.
// Use the globally unique ID instead, and never fall back to the page world.
const WORLD: &str = "apple-pi-browser-actions";
type World = Rc<RefCell<Option<(i64, String)>>>;
fn track_world(
    view: &ICoreWebView2,
    world: World,
) -> WinResult<ICoreWebView2DevToolsProtocolEventReceiver> {
    unsafe {
        let receiver =
            view.GetDevToolsProtocolEventReceiver(w!("Runtime.executionContextCreated"))?;
        let handler =
            DevToolsProtocolEventReceivedEventHandler::create(Box::new(move |_, args| {
                let Some(args) = args else {
                    return Ok(());
                };
                let mut raw = PWSTR::null();
                args.ParameterObjectAsJson(&mut raw)?;
                if let Ok(event) = serde_json::from_str::<Value>(&take_pwstr(raw)) {
                    let context = &event["context"];
                    if context["name"] == WORLD
                        && context["auxData"]["type"] == "isolated"
                        && let (Some(id), Some(unique)) =
                            (context["id"].as_i64(), context["uniqueId"].as_str())
                    {
                        world.replace(Some((id, unique.to_owned())));
                    }
                }
                Ok(())
            }));
        receiver.add_DevToolsProtocolEventReceived(&handler, &mut 0)?;
        cdp(view, "Runtime.enable", json!({}), Box::new(|_| {}));
        Ok(receiver)
    }
}

fn subscribe(view: &ICoreWebView2, ctx: &Context) -> WinResult<()> {
    // Event handlers live until Close(). Capture only the workspace context,
    // never a strong reference back to the site webview or controller.
    unsafe {
        let policy = ctx.clone();
        view.add_NavigationStarting(
            &NavigationStartingEventHandler::create(Box::new(move |_, args| {
                if let Some(args) = args {
                    let mut uri = PWSTR::null();
                    if args.Uri(&mut uri).is_err() || !policy.allows(&take_pwstr(uri)) {
                        return args.SetCancel(true);
                    }
                    policy.update(json!({"loading":true}));
                }
                Ok(())
            })),
            &mut 0,
        )?;
        let policy = ctx.clone();
        view.add_FrameNavigationStarting(
            &NavigationStartingEventHandler::create(Box::new(move |_, args| {
                if let Some(args) = args {
                    let mut uri = PWSTR::null();
                    let _ = args.Uri(&mut uri);
                    let url = take_pwstr(uri);
                    if !matches!(url.as_str(), "about:blank" | "about:srcdoc")
                        && !policy.allows(&url)
                    {
                        return args.SetCancel(true);
                    }
                }
                Ok(())
            })),
            &mut 0,
        )?;
        view.add_PermissionRequested(
            &PermissionRequestedEventHandler::create(Box::new(|_, args| {
                if let Some(args) = args {
                    args.SetState(COREWEBVIEW2_PERMISSION_STATE_DENY)?;
                }
                Ok(())
            })),
            &mut 0,
        )?;
        view.cast::<ICoreWebView2_10>()?
            .add_BasicAuthenticationRequested(
                &BasicAuthenticationRequestedEventHandler::create(Box::new(|_, args| {
                    if let Some(args) = args {
                        args.SetCancel(true)?;
                    }
                    Ok(())
                })),
                &mut 0,
            )?;
        view.cast::<ICoreWebView2_5>()?
            .add_ClientCertificateRequested(
                &ClientCertificateRequestedEventHandler::create(Box::new(|_, args| {
                    if let Some(args) = args {
                        args.SetCancel(true)?;
                        args.SetHandled(true)?;
                    }
                    Ok(())
                })),
                &mut 0,
            )?;
        view.cast::<ICoreWebView2_18>()?
            .add_LaunchingExternalUriScheme(
                &LaunchingExternalUriSchemeEventHandler::create(Box::new(|_, args| {
                    if let Some(args) = args {
                        args.SetCancel(true)?;
                    }
                    Ok(())
                })),
                &mut 0,
            )?;
        view.cast::<ICoreWebView2_4>()?.add_DownloadStarting(
            &DownloadStartingEventHandler::create(Box::new(|_, args| {
                if let Some(args) = args {
                    args.SetCancel(true)?;
                    args.SetHandled(true)?;
                }
                Ok(())
            })),
            &mut 0,
        )?;
        let policy = ctx.clone();
        view.add_NewWindowRequested(
            &NewWindowRequestedEventHandler::create(Box::new(move |_, args| {
                if let Some(args) = args {
                    args.SetHandled(true)?;
                    let mut user = BOOL::default();
                    args.IsUserInitiated(&mut user)?;
                    if user.as_bool() {
                        let mut uri = PWSTR::null();
                        args.Uri(&mut uri)?;
                        let url = take_pwstr(uri);
                        if policy.allows(&url) {
                            policy.popup(&url);
                        }
                    }
                }
                Ok(())
            })),
            &mut 0,
        )?;
        let title = ctx.clone();
        view.add_DocumentTitleChanged(
            &DocumentTitleChangedEventHandler::create(Box::new(move |sender, _| {
                if let Some(view) = sender {
                    let mut raw = PWSTR::null();
                    view.DocumentTitle(&mut raw)?;
                    title.update(json!({"title":take_pwstr(raw)}));
                }
                Ok(())
            })),
            &mut 0,
        )?;
        let source = ctx.clone();
        view.add_SourceChanged(
            &SourceChangedEventHandler::create(Box::new(move |sender, _| {
                if let Some(view) = sender {
                    let mut raw = PWSTR::null();
                    view.Source(&mut raw)?;
                    source.update(json!({"url":take_pwstr(raw)}));
                }
                Ok(())
            })),
            &mut 0,
        )?;
        let history = ctx.clone();
        view.add_HistoryChanged(
            &HistoryChangedEventHandler::create(Box::new(move |sender, _| {
                if let Some(view) = sender {
                    let (mut back, mut forward) = (BOOL::default(), BOOL::default());
                    view.CanGoBack(&mut back)?;
                    view.CanGoForward(&mut forward)?;
                    history.update(
                        json!({"canGoBack":back.as_bool(),"canGoForward":forward.as_bool()}),
                    );
                }
                Ok(())
            })),
            &mut 0,
        )?;
        let loading = ctx.clone();
        view.add_NavigationCompleted(
            &NavigationCompletedEventHandler::create(Box::new(move |_, _| {
                loading.update(json!({"loading":false}));
                Ok(())
            })),
            &mut 0,
        )?;
        Ok(())
    }
}
