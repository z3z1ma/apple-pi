use std::ffi::c_void;
use tauri::{Url, WebviewWindow};

unsafe extern "C" {
    fn apple_pi_notifications(webview: *mut c_void, port: u16);
}

// Called before navigating to the verified numeric loopback URL. Never pass the launch code.
pub fn install(window: &WebviewWindow, url: &Url) -> tauri::Result<()> {
    let port = url.port().expect("verified loopback port");
    window.with_webview(move |view| {
        // SAFETY: Tauri supplies a live WKWebView on its UI thread. The handler retains it weakly.
        unsafe { apple_pi_notifications(view.inner(), port) };
    })
}
