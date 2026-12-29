//! The window under the tray icon that lists the tasks due. It hides as soon as
//! another window takes focus.

use std::{
    sync::Mutex,
    time::{Duration, Instant},
};

use tauri::{
    AppHandle, LogicalSize, Manager, PhysicalPosition, Rect, State, WebviewUrl, WebviewWindow,
    WebviewWindowBuilder,
};

use crate::{desktop, interface_size, planner_window, timer, tray_tasks};

pub const LABEL: &str = "tray-panel";
const WIDTH: f64 = 420.0;
const MIN_HEIGHT: f64 = 140.0;
const MAX_HEIGHT: f64 = 640.0;
const MARGIN: f64 = 4.0;
/// A click on the icon takes focus from the panel before it is reported.
const REOPEN_GUARD: Duration = Duration::from_millis(300);
/// Linux reports a double click as two clicks; the second must not close the
/// panel that the first one opened.
const DOUBLE_CLICK: Duration = Duration::from_millis(500);
const CLICK_SETTING: &str = "tray-click.txt";

#[derive(Default)]
pub struct TrayPanel(Mutex<Placement>);

#[derive(Default)]
struct Placement {
    icon: Option<Area>,
    height: Option<f64>,
    hidden_at: Option<Instant>,
    opened_at: Option<Instant>,
}

#[derive(Clone, Copy, Debug)]
struct Area {
    x: f64,
    y: f64,
    width: f64,
    height: f64,
}

/// Where the icon is. Linux reports only the point that was clicked, and some
/// desktops not even that.
fn icon_area(click: (f64, f64), icon: Area) -> Option<Area> {
    if icon.width > 0.0 && icon.height > 0.0 {
        return Some(icon);
    }
    (click != (0.0, 0.0)).then_some(Area {
        x: click.0,
        y: click.1,
        width: 0.0,
        height: 0.0,
    })
}

/// Centers the panel on the icon, below a top bar or above a bottom one, inside
/// the work area. Without a known icon it takes the top right corner.
fn place(icon: Option<Area>, size: (f64, f64), work: Area) -> (f64, f64) {
    let (width, height) = size;
    let right = (work.x + work.width - width - MARGIN).max(work.x);
    let Some(icon) = icon else {
        return (right, work.y + MARGIN);
    };
    let x = (icon.x + icon.width / 2.0 - width / 2.0).clamp(work.x, right);
    let below = icon.y + icon.height / 2.0 < work.y + work.height / 2.0;
    let y = if below {
        (icon.y + icon.height).max(work.y) + MARGIN
    } else {
        icon.y.min(work.y + work.height) - height - MARGIN
    };
    (x, y)
}

pub fn create(app: &AppHandle) -> Result<(), String> {
    let window = WebviewWindowBuilder::new(app, LABEL, WebviewUrl::App("index.html".into()))
        .title("OpenTodo Tasks")
        .inner_size(
            WIDTH * interface_size::factor(app),
            480.0 * interface_size::factor(app),
        )
        // GTK cannot resize a fixed window; without a frame there is no handle anyway.
        .resizable(cfg!(target_os = "linux"))
        .decorations(false)
        .transparent(true)
        .shadow(false)
        .always_on_top(true)
        .skip_taskbar(true)
        .visible(false)
        .initialization_script("window.__BUDDY_TRAY__ = true;")
        .build()
        .map_err(|_| "Could not create the tray panel")?;
    interface_size::apply(&window);
    #[cfg(target_os = "macos")]
    desktop::configure_floating_panel(&window)?;
    #[cfg(not(target_os = "macos"))]
    let _ = window;
    Ok(())
}

fn arrange(app: &AppHandle, window: &WebviewWindow) {
    let state = app.state::<TrayPanel>();
    let Ok(placement) = state.0.lock() else {
        return;
    };
    let (icon, height) = (placement.icon, placement.height.unwrap_or(480.0));
    drop(placement);
    let monitor = icon
        .and_then(|icon| app.monitor_from_point(icon.x, icon.y).ok().flatten())
        .or_else(|| app.primary_monitor().ok().flatten());
    let zoom = interface_size::factor(app);
    let (width, mut height) = (WIDTH * zoom, height * zoom);
    let Some(monitor) = monitor else {
        let _ = window.set_size(LogicalSize::new(width, height));
        return;
    };
    let scale = monitor.scale_factor();
    let area = monitor.work_area();
    let work = Area {
        x: f64::from(area.position.x),
        y: f64::from(area.position.y),
        width: f64::from(area.size.width),
        height: f64::from(area.size.height),
    };
    height = height.min(work.height / scale - 2.0 * MARGIN);
    let _ = window.set_size(LogicalSize::new(width, height));
    let (x, y) = place(icon, (width * scale, height * scale), work);
    let _ = window.set_position(PhysicalPosition::new(x, y));
}

/// Sizes the panel again after the interface changed size.
pub(crate) fn refit(app: &AppHandle) {
    if let Some(window) = app.get_webview_window(LABEL) {
        arrange(app, &window);
    }
}

pub fn show(app: &AppHandle) {
    let Some(window) = app.get_webview_window(LABEL) else {
        return;
    };
    tray_tasks::wake_if_stale(app);
    timer::wake(app);
    let handle = app.clone();
    let shown = app.run_on_main_thread(move || {
        arrange(&handle, &window);
        let _ = window.eval("window.dispatchEvent(new Event('buddy-for-opentodo-activate-tray'));");
        if desktop::show_floating_panel(&handle, &window).is_err() {
            eprintln!("Could not show the tray panel");
        }
    });
    if shown.is_err() {
        eprintln!("Could not schedule the tray panel");
    }
}

pub fn hide(app: &AppHandle) {
    let Some(window) = app.get_webview_window(LABEL) else {
        return;
    };
    if !window.is_visible().unwrap_or(false) {
        return;
    }
    if let Ok(mut placement) = app.state::<TrayPanel>().0.lock() {
        placement.hidden_at = Some(Instant::now());
    }
    let _ = window.hide();
}

/// The saved choice: only the exact word opens the Planner, so a missing or
/// damaged file keeps the task panel.
fn chose_planner(saved: Option<&str>) -> bool {
    saved == Some("planner")
}

fn click_opens_planner(app: &AppHandle) -> bool {
    chose_planner(desktop::read_setting(app, CLICK_SETTING).as_deref())
}

#[tauri::command]
pub fn get_tray_click_planner(app: AppHandle, window: WebviewWindow) -> Result<bool, String> {
    desktop::require_capture_window(&window)?;
    Ok(click_opens_planner(&app))
}

#[tauri::command]
pub fn set_tray_click_planner(
    app: AppHandle,
    window: WebviewWindow,
    enabled: bool,
) -> Result<bool, String> {
    desktop::require_capture_window(&window)?;
    let value = if enabled { "planner" } else { "tasks" };
    desktop::write_setting(&app, CLICK_SETTING, value)?;
    Ok(click_opens_planner(&app))
}

/// Opens what the user chose for a click on the tray icon.
pub fn clicked(app: &AppHandle, click: PhysicalPosition<f64>, icon: Rect) {
    if !click_opens_planner(app) {
        toggle(app, click, icon);
        return;
    }
    // The second half of a double click finds the window still being made.
    if planner_window::preferred(app) && !planner_window::exists(app) {
        let state = app.state::<TrayPanel>();
        let Ok(mut placement) = state.0.lock() else {
            return;
        };
        if placement
            .opened_at
            .is_some_and(|at| at.elapsed() < DOUBLE_CLICK)
        {
            return;
        }
        placement.opened_at = Some(Instant::now());
    }
    desktop::show_page(app, desktop::Page::Planner);
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum Action {
    Show,
    Hide,
    Nothing,
}

/// What a click on the icon does, from how long ago the panel opened and hid.
fn action(visible: bool, opened: Option<Duration>, hidden: Option<Duration>) -> Action {
    let within = |since: Option<Duration>, limit| since.is_some_and(|since| since < limit);
    if cfg!(target_os = "linux") && within(opened, DOUBLE_CLICK) {
        // The second click may have taken focus and hidden the panel again.
        return if visible {
            Action::Nothing
        } else {
            Action::Show
        };
    }
    if visible {
        Action::Hide
    } else if within(hidden, REOPEN_GUARD) {
        Action::Nothing
    } else {
        Action::Show
    }
}

/// Opens or closes the panel from a click on the tray icon.
fn toggle(app: &AppHandle, click: PhysicalPosition<f64>, icon: Rect) {
    let position = icon.position.to_physical::<f64>(1.0);
    let size = icon.size.to_physical::<f64>(1.0);
    let visible = app
        .get_webview_window(LABEL)
        .is_some_and(|window| window.is_visible().unwrap_or(false));
    let action = {
        let state = app.state::<TrayPanel>();
        let Ok(mut placement) = state.0.lock() else {
            return;
        };
        let action = action(
            visible,
            placement.opened_at.map(|at| at.elapsed()),
            placement.hidden_at.map(|at| at.elapsed()),
        );
        if action == Action::Show {
            placement.opened_at = Some(Instant::now());
            placement.icon = icon_area(
                (click.x, click.y),
                Area {
                    x: position.x,
                    y: position.y,
                    width: size.width,
                    height: size.height,
                },
            );
        }
        action
    };
    match action {
        Action::Show => show(app),
        Action::Hide => hide(app),
        Action::Nothing => {}
    }
}

pub fn notify(app: &AppHandle) {
    if let Some(window) = app.get_webview_window(LABEL) {
        let _ = window.eval("window.dispatchEvent(new Event('buddy-for-opentodo-tray-updated'));");
    }
}

/// Fits the window to the list the panel has drawn.
#[tauri::command]
pub fn tray_panel_resize(
    app: AppHandle,
    window: WebviewWindow,
    state: State<'_, TrayPanel>,
    height: f64,
) -> Result<(), String> {
    if window.label() != LABEL {
        return Err("Only the tray panel can be resized.".into());
    }
    if !height.is_finite() {
        return Err("The height is invalid.".into());
    }
    state
        .0
        .lock()
        .map_err(|_| "Could not resize the tray panel")?
        .height = Some(height.clamp(MIN_HEIGHT, MAX_HEIGHT));
    arrange(&app, &window);
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::{action, chose_planner, icon_area, place, Action, Area};
    use std::time::Duration;

    const fn ms(millis: u64) -> Option<Duration> {
        Some(Duration::from_millis(millis))
    }

    #[test]
    fn a_click_opens_and_a_later_one_closes() {
        assert_eq!(action(false, None, None), Action::Show);
        assert_eq!(action(true, ms(2000), None), Action::Hide);
        assert_eq!(action(false, ms(9000), ms(2000)), Action::Show);
        // The click that closes the panel took focus from it first.
        assert_eq!(action(false, ms(2000), ms(20)), Action::Nothing);
    }

    #[test]
    #[cfg(target_os = "linux")]
    fn a_double_click_leaves_the_panel_open() {
        assert_eq!(action(true, ms(200), None), Action::Nothing);
        assert_eq!(action(false, ms(200), ms(5)), Action::Show);
    }

    #[test]
    fn only_the_saved_word_opens_the_planner() {
        assert!(chose_planner(Some("planner")));
        assert!(!chose_planner(Some("tasks")));
        assert!(!chose_planner(Some("")));
        assert!(!chose_planner(None));
    }

    #[test]
    fn stays_by_the_icon_and_inside_the_screen() {
        let work = Area {
            x: 0.0,
            y: 25.0,
            width: 1000.0,
            height: 800.0,
        };
        let top = Area {
            x: 960.0,
            y: 0.0,
            width: 30.0,
            height: 25.0,
        };
        assert_eq!(place(Some(top), (376.0, 400.0), work), (620.0, 29.0));
        let bottom = Area {
            x: 500.0,
            y: 830.0,
            width: 20.0,
            height: 20.0,
        };
        assert_eq!(place(Some(bottom), (376.0, 400.0), work), (322.0, 421.0));
        assert_eq!(place(None, (376.0, 400.0), work), (620.0, 29.0));
    }

    #[test]
    fn falls_back_to_the_click_when_the_icon_has_no_area() {
        let none = Area {
            x: 0.0,
            y: 0.0,
            width: 0.0,
            height: 0.0,
        };
        let icon = Area {
            x: 960.0,
            y: 4.0,
            width: 30.0,
            height: 25.0,
        };
        let known = icon_area((970.0, 10.0), icon).unwrap();
        assert_eq!((known.x, known.width), (960.0, 30.0));
        let clicked = icon_area((970.0, 10.0), none).unwrap();
        assert_eq!((clicked.x, clicked.y, clicked.width), (970.0, 10.0, 0.0));
        assert!(icon_area((0.0, 0.0), none).is_none());
    }
}
