//! Browser-style page zoom in the desktop webview, without exposing native IPC to the page.
use std::sync::Mutex;
use tauri::{
    AppHandle, Manager, Wry,
    menu::{Menu, MenuItem, PredefinedMenuItem, Submenu},
};

const LEVELS: &[u16] = &[50, 67, 80, 90, 100, 110, 125, 150, 175, 200, 250, 300];
const DEFAULT: usize = 4;

fn next_level(current: usize, action: &str) -> Option<usize> {
    match action {
        "zoom-in" | "zoom-in-alternate" => Some((current + 1).min(LEVELS.len() - 1)),
        "zoom-out" => Some(current.saturating_sub(1)),
        "zoom-reset" => Some(DEFAULT),
        _ => None,
    }
}

pub fn menu(app: &AppHandle<Wry>) -> tauri::Result<Menu<Wry>> {
    let menu = Menu::default(app)?;
    let view = if let Some(view) = menu.items()?.iter().find_map(|item| {
        let submenu = item.as_submenu()?;
        (submenu.text().ok()?.as_str() == "View").then(|| submenu.clone())
    }) {
        view.append(&PredefinedMenuItem::separator(app)?)?;
        view
    } else {
        let view = Submenu::new(app, "View", true)?;
        menu.append(&view)?;
        view
    };
    view.append_items(&[
        &MenuItem::with_id(app, "zoom-in", "Zoom In", true, Some("CmdOrCtrl+Equal"))?,
        // Accept the shifted plus key as well as the browser convention of unshifted equals.
        &MenuItem::with_id(
            app,
            "zoom-in-alternate",
            "Zoom In (+)",
            true,
            Some("CmdOrCtrl+Shift+Equal"),
        )?,
        &MenuItem::with_id(app, "zoom-out", "Zoom Out", true, Some("CmdOrCtrl+Minus"))?,
        &MenuItem::with_id(app, "zoom-reset", "Actual Size", true, Some("CmdOrCtrl+0"))?,
    ])?;
    Ok(menu)
}

pub struct Zoom(Mutex<usize>);
impl Default for Zoom {
    fn default() -> Self {
        Self(Mutex::new(DEFAULT))
    }
}
impl Zoom {
    pub fn apply(&self, app: &AppHandle<Wry>, action: &str) {
        let mut current = self.0.lock().unwrap();
        let Some(next) = next_level(*current, action) else {
            return;
        };
        if let Some(window) = app.get_webview_window("workspace") {
            match window.set_zoom(f64::from(LEVELS[next]) / 100.0) {
                Ok(()) => *current = next,
                Err(error) => eprintln!("Apple Pi desktop: could not set zoom: {error}"),
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn zoom_steps_are_bounded_reversible_and_reset_to_actual_size() {
        assert_eq!(LEVELS[DEFAULT], 100);
        let larger = next_level(DEFAULT, "zoom-in").unwrap();
        assert_eq!(LEVELS[larger], 110);
        assert_eq!(next_level(DEFAULT, "zoom-in-alternate"), Some(larger));
        assert_eq!(next_level(larger, "zoom-out"), Some(DEFAULT));
        assert_eq!(next_level(0, "zoom-out"), Some(0));
        let largest = LEVELS.len() - 1;
        assert_eq!(next_level(largest, "zoom-in"), Some(largest));
        assert_eq!(next_level(largest, "zoom-reset"), Some(DEFAULT));
        assert_eq!(next_level(DEFAULT, "quit"), None);
    }
}
