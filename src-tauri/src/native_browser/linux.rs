//! Untrusted pages are ordinary WebKitGTK widgets, never Wry/Tauri webviews.
use super::{Context, Reply};
use gtk::{glib, prelude::*};
use javascriptcore::ValueExt;
use serde_json::json;
use std::{
    cell::{Cell, OnceCell},
    os::unix::fs::DirBuilderExt,
    path::{Path, PathBuf},
    rc::Rc,
};
use webkit2gtk::{
    AuthenticationRequestExt, CookieManagerExt, CookiePersistentStorage, DownloadExt,
    FileChooserRequestExt, NavigationAction, NavigationPolicyDecision, NavigationPolicyDecisionExt,
    PermissionRequestExt, PolicyDecisionExt, PolicyDecisionType, ResponsePolicyDecision,
    ResponsePolicyDecisionExt, SettingsExt, SnapshotOptions, SnapshotRegion, URIRequestExt,
    URIResponseExt, WebContext, WebContextExt, WebView, WebViewExt, WebsiteDataManager,
};

// One network process / cookie jar for browser tabs, separate from the private
// workspace and retained across closing the last tab. GTK objects are main-thread only.
thread_local! {
    static PROFILE: OnceCell<(PathBuf, WebContext)> = const { OnceCell::new() };
}

fn path_str(path: &Path) -> Result<&str, String> {
    path.to_str()
        .ok_or_else(|| "Invalid browser profile path".into())
}

fn profile(path: &Path) -> Result<WebContext, String> {
    PROFILE.with(|slot| {
        if let Some((root, context)) = slot.get() {
            if root != path {
                return Err("Browser profile changed".into());
            }
            return Ok(context.clone());
        }
        std::fs::DirBuilder::new()
            .recursive(true)
            .mode(0o700)
            .create(path)
            .map_err(|e| e.to_string())?;
        let manager = WebsiteDataManager::builder()
            .base_data_directory(path_str(path)?)
            .base_cache_directory(path_str(&path.join("cache"))?)
            .build();
        let context = WebContext::with_website_data_manager(&manager);
        context.set_sandbox_enabled(true);
        context
            .cookie_manager()
            .ok_or("Missing cookie manager")?
            .set_persistent_storage(
                path_str(&path.join("cookies.sqlite"))?,
                CookiePersistentStorage::Sqlite,
            );
        context.connect_download_started(|_, download| download.cancel());
        slot.set((path.to_owned(), context.clone()))
            .map_err(|_| "Browser already initialized")?;
        Ok(context)
    })
}

// Tauri packs its single WindowContent directly into the default vbox. Wrap it
// once, leaving the menu and any other children outside the overlay.
fn overlay(ctx: &Context) -> Result<gtk::Overlay, String> {
    let parent = ctx.window.default_vbox().map_err(|e| e.to_string())?;
    for child in parent.children() {
        if let Some(overlay) = child.downcast_ref::<gtk::Overlay>()
            && overlay.child().is_some_and(|w| w.is::<WebView>())
        {
            return Ok(overlay.clone());
        }
        if child.is::<WebView>() {
            let overlay = gtk::Overlay::new();
            parent.remove(&child);
            overlay.add(&child);
            parent.pack_start(&overlay, true, true, 0);
            overlay.show();
            return Ok(overlay);
        }
    }
    Err("Workspace webview not found".into())
}

fn popup(ctx: &Context, action: &NavigationAction) {
    if action.is_user_gesture()
        && let Some(uri) = action.request().and_then(|r| r.uri())
    {
        ctx.popup(&uri);
    }
}

fn policies(view: &WebView, ctx: &Context) {
    let policy = ctx.clone();
    view.connect_decide_policy(move |_, decision, kind| {
        let allowed = match kind {
            PolicyDecisionType::NavigationAction | PolicyDecisionType::NewWindowAction => {
                let action = decision
                    .downcast_ref::<NavigationPolicyDecision>()
                    .and_then(|d| d.navigation_action());
                if kind == PolicyDecisionType::NewWindowAction {
                    if let Some(action) = action {
                        popup(&policy, &action);
                    }
                    false
                } else {
                    action
                        .and_then(|a| a.request())
                        .and_then(|r| r.uri())
                        .is_some_and(|uri| policy.allows(&uri))
                }
            }
            // Also check the final URI after server redirects.
            PolicyDecisionType::Response => decision
                .downcast_ref::<ResponsePolicyDecision>()
                .is_some_and(|d| {
                    d.is_mime_type_supported()
                        && (!d.is_main_frame_main_resource()
                            || d.response()
                                .and_then(|r| r.uri())
                                .is_some_and(|uri| policy.allows(&uri)))
                }),
            _ => false,
        };
        if allowed {
            return false;
        }
        decision.ignore();
        true
    });
    let create = ctx.clone();
    view.connect_create(move |_, action| {
        popup(&create, action);
        None
    });
    view.connect_permission_request(|_, request| {
        request.deny();
        true
    });
    view.connect_authenticate(|_, request| {
        request.cancel();
        true
    });
    view.connect_run_file_chooser(|_, request| {
        request.cancel();
        true
    });
    view.drag_dest_unset();
    view.connect_context_menu(|_, _, _, _| true);
    view.connect_script_dialog(|_, _| true);
    if let Some(settings) = WebViewExt::settings(view) {
        settings.set_enable_fullscreen(false);
        settings.set_javascript_can_open_windows_automatically(false);
    }
}

fn observe(view: &WebView, ctx: Context) {
    let update = move |view: &WebView| {
        let Some(uri) = view.uri() else { return };
        if ctx.allows(&uri) {
            ctx.update(json!({
                "url": uri.as_str(), "title": view.title().as_deref().unwrap_or_default(),
                "loading": view.is_loading(), "canGoBack": view.can_go_back(),
                "canGoForward": view.can_go_forward(),
            }));
        }
    };
    view.connect_uri_notify(update.clone());
    view.connect_title_notify(update.clone());
    view.connect_is_loading_notify(update.clone());
    view.connect_load_changed(move |view, _| update(view));
}

// Keep background tabs mapped with a real viewport for DOM commands and
// screenshots. Place them outside the overlay clip, not just at zero opacity:
// GDK may still deliver input to child windows of a pass-through widget.
#[derive(Default)]
struct Layout {
    visible: Cell<bool>,
    frame: Cell<[f64; 4]>,
}

impl Layout {
    fn bounds(&self, width: i32, height: i32) -> gtk::ffi::GtkAllocation {
        let [x, y, w, h] = self.frame.get();
        let px = |v: f64| (v * f64::from(width)).round() as i32;
        let py = |v: f64| (v * f64::from(height)).round() as i32;
        gtk::ffi::GtkAllocation {
            x: if self.visible.get() { px(x) } else { -width },
            y: py(y),
            width: (px(x + w) - px(x)).max(1),
            height: (py(y + h) - py(y)).max(1),
        }
    }
}

// gtk-rs doesn't bind GtkOverlay::get-child-position (out rectangle).
fn position(overlay: &gtk::Overlay, view: &WebView, layout: Rc<Layout>) -> glib::SignalHandlerId {
    type Data = (WebView, Rc<Layout>);
    unsafe extern "C" fn allocate(
        overlay: *mut gtk::ffi::GtkOverlay,
        child: *mut gtk::ffi::GtkWidget,
        out: *mut gtk::ffi::GtkAllocation,
        data: *const Data,
    ) -> glib::ffi::gboolean {
        // SAFETY: GTK owns the signal arguments for the duration of this call;
        // connect_raw owns the boxed Data until this handler is disconnected.
        unsafe {
            let (view, layout) = &*data;
            if child != view.as_ptr().cast() {
                return glib::ffi::GFALSE;
            }
            let width = gtk::ffi::gtk_widget_get_allocated_width(overlay.cast());
            let height = gtk::ffi::gtk_widget_get_allocated_height(overlay.cast());
            out.write(layout.bounds(width, height));
        }
        glib::ffi::GTRUE
    }
    // SAFETY: allocate matches the GTK3 signal ABI, including its user data.
    unsafe {
        glib::signal::connect_raw(
            overlay.as_ptr().cast(),
            c"get-child-position".as_ptr(),
            Some(std::mem::transmute::<*const (), unsafe extern "C" fn()>(
                allocate as *const (),
            )),
            Box::into_raw(Box::new((view.clone(), layout))),
        )
    }
}

pub(super) struct Tab {
    ctx: Context,
    overlay: gtk::Overlay,
    view: WebView,
    layout: Rc<Layout>,
    resize: Option<glib::SignalHandlerId>,
}

impl Tab {
    pub(super) fn create(ctx: Context, url: &str, done: Box<dyn FnOnce(Result<Tab, String>)>) {
        done(Self::new(ctx, url));
    }

    fn new(ctx: Context, url: &str) -> Result<Self, String> {
        let view = WebView::with_context(&profile(&ctx.profile)?);
        let overlay = overlay(&ctx)?;
        policies(&view, &ctx);
        observe(&view, ctx.clone());
        let layout = Rc::new(Layout::default());
        layout.frame.set([0.0, 0.0, 1.0, 1.0]);
        let resize = position(&overlay, &view, layout.clone());
        overlay.add_overlay(&view);
        let tab = Self {
            ctx,
            overlay,
            view,
            layout,
            resize: Some(resize),
        };
        tab.hide();
        tab.view.show();
        if url != "about:blank" {
            tab.navigate(url)?;
        }
        Ok(tab)
    }

    pub(super) fn show(&self, frame: [f64; 4]) -> Result<(), String> {
        self.layout.frame.set(frame);
        self.layout.visible.set(true);
        self.overlay.queue_resize();
        self.view.set_sensitive(true);
        Ok(())
    }

    pub(super) fn hide(&self) {
        self.view.set_sensitive(false);
        self.layout.visible.set(false);
        self.overlay.queue_resize();
    }

    pub(super) fn navigate(&self, url: &str) -> Result<(), String> {
        if !self.ctx.allows(url) {
            return Err("Blocked navigation".into());
        }
        self.view.load_uri(url);
        Ok(())
    }

    pub(super) fn history(&self, action: &str) -> Result<(), String> {
        match action {
            "back" => self.view.go_back(),
            "forward" => self.view.go_forward(),
            "reload" => self.view.reload(),
            "stop" => self.view.stop_loading(),
            _ => return Err("Invalid history action".into()),
        }
        Ok(())
    }

    pub(super) fn screenshot(&self, reply: Reply) {
        let ctx = self.ctx.clone();
        self.view.snapshot(
            SnapshotRegion::Visible,
            SnapshotOptions::empty(),
            None::<&gtk::gio::Cancellable>,
            move |result| {
                if !ctx.active() {
                    return reply(Err("Tab closed".into()));
                }
                reply(result.map_err(|e| e.to_string()).and_then(|surface| {
                    let mut bytes = Vec::new();
                    surface
                        .write_to_png(&mut bytes)
                        .map_err(|e| e.to_string())?;
                    super::png(&bytes)
                }));
            },
        );
    }

    pub(super) fn evaluate(&self, script: &str, reply: Reply) {
        let ctx = self.ctx.clone();
        if !self.view.uri().is_some_and(|uri| ctx.allows(&uri)) {
            return reply(Err("Navigate to a web page first.".into()));
        }
        self.view.evaluate_javascript(
            script,
            Some("apple-pi-browser"),
            None,
            None::<&gtk::gio::Cancellable>,
            move |result| {
                if !ctx.active() {
                    return reply(Err("Tab closed".into()));
                }
                reply(result.map_err(|e| e.to_string()).and_then(|value| {
                    let json = value.to_json(0).ok_or("Invalid browser result")?;
                    serde_json::from_str(&json).map_err(|e| e.to_string())
                }));
            },
        );
    }
}

impl Drop for Tab {
    fn drop(&mut self) {
        if let Some(id) = self.resize.take() {
            self.overlay.disconnect(id);
        }
        self.view.stop_loading();
        self.overlay.remove(&self.view);
    }
}

#[cfg(test)]
mod tests {
    use super::Layout;

    #[test]
    fn hidden_tabs_keep_a_viewport_outside_the_workspace() {
        let layout = Layout::default();
        layout.frame.set([0.0, 0.0, 1.0, 1.0]);
        let initial = layout.bounds(1200, 800);
        assert_eq!((initial.width, initial.height), (1200, 800));
        assert!(initial.x + initial.width <= 0);

        layout.visible.set(true);
        layout.frame.set([0.25, 0.1, 0.75, 0.8]);
        let shown = layout.bounds(1200, 800);
        assert_eq!(
            (shown.x, shown.y, shown.width, shown.height),
            (300, 80, 900, 640)
        );
        let resized = layout.bounds(901, 700);
        assert_eq!(resized.x + resized.width, 901);
        layout.visible.set(false);
        let hidden = layout.bounds(901, 700);
        assert!(hidden.x + hidden.width <= 0);
        assert_eq!(
            (hidden.width, hidden.height),
            (resized.width, resized.height)
        );
    }
}
