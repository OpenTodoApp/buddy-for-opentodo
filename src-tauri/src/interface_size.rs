//! How large the interface is on this computer. The web view is zoomed, so text
//! and controls grow together, and each window grows with its page.

use tauri::{AppHandle, Manager, WebviewWindow};

use crate::{desktop, planner_window, reminders, tray_panel};

const SETTING: &str = "interface-size.txt";
const STANDARD: u16 = 100;
const PERCENTS: [u16; 3] = [STANDARD, 115, 125];

fn offered(percent: u16) -> Option<u16> {
    PERCENTS.contains(&percent).then_some(percent)
}

fn parse(saved: &str) -> Option<u16> {
    saved.trim().parse().ok().and_then(offered)
}

fn percent(app: &AppHandle) -> u16 {
    desktop::read_setting(app, SETTING)
        .and_then(|saved| parse(&saved))
        .unwrap_or(STANDARD)
}

/// What a window's size in the page's own units is multiplied by.
pub(crate) fn factor(app: &AppHandle) -> f64 {
    f64::from(percent(app)) / 100.0
}

fn zoom(window: &WebviewWindow, factor: f64) {
    if window.set_zoom(factor).is_err() {
        eprintln!("Could not change the size of the interface");
    }
}

/// Zooms a window that was just made. At the standard size it is left alone.
pub(crate) fn apply(window: &WebviewWindow) {
    if percent(window.app_handle()) != STANDARD {
        zoom(window, factor(window.app_handle()));
    }
}

#[tauri::command]
pub fn get_interface_size(app: AppHandle, window: WebviewWindow) -> Result<u16, String> {
    desktop::require_capture_window(&window)?;
    Ok(percent(&app))
}

/// Saves the size and applies it to the windows that exist.
#[tauri::command]
pub fn set_interface_size(
    app: AppHandle,
    window: WebviewWindow,
    percent: u16,
) -> Result<u16, String> {
    desktop::require_capture_window(&window)?;
    let percent = offered(percent).ok_or("This size is not offered.")?;
    desktop::write_setting(&app, SETTING, &percent.to_string())?;
    for window in app.webview_windows().values() {
        zoom(window, factor(&app));
    }
    desktop::refit_capture_window(&app);
    planner_window::refit(&app);
    tray_panel::refit(&app);
    reminders::refit(&app);
    Ok(percent)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_only_the_sizes_it_offers() {
        assert_eq!(parse("115\n"), Some(115));
        assert_eq!(parse("125"), Some(125));
        assert_eq!(parse("150"), None);
        assert_eq!(parse("0"), None);
        assert_eq!(parse("large"), None);
    }
}
