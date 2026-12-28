//! Where the floating window appears when it is opened.
//!
//! Positions here are in "desktop units", the ones in which every monitor shares
//! one space: points on macOS, where each screen has its own scale factor, and
//! physical pixels on Windows and Linux.

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Monitor, WebviewWindow};

use crate::help;

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "kebab-case")]
pub enum CapturePosition {
    /// The screen it was last on, where the user left it.
    #[default]
    Last,
    /// The middle of the screen with the pointer.
    PointerCenter,
    /// Under the pointer.
    Pointer,
    /// The middle of the main screen.
    MainCenter,
}

impl CapturePosition {
    pub(crate) fn parse(value: &str) -> Option<Self> {
        match value {
            "last" => Some(Self::Last),
            "pointer-center" => Some(Self::PointerCenter),
            "pointer" => Some(Self::Pointer),
            "main-center" => Some(Self::MainCenter),
            _ => None,
        }
    }

    pub(crate) fn name(self) -> &'static str {
        match self {
            Self::Last => "last",
            Self::PointerCenter => "pointer-center",
            Self::Pointer => "pointer",
            Self::MainCenter => "main-center",
        }
    }

    /// The top center the window should have when it opens, given the one it was
    /// dragged to and where the pointer is. `None` centers it on its screen.
    pub(crate) fn anchor(
        self,
        dragged: Option<(i32, i32)>,
        pointer: Option<(i32, i32)>,
    ) -> Option<(i32, i32)> {
        match self {
            Self::Last => dragged,
            Self::PointerCenter | Self::MainCenter => None,
            Self::Pointer => pointer,
        }
    }
}

#[derive(Serialize)]
pub struct CapturePositionSetting {
    position: CapturePosition,
    /// False on Wayland, where an app cannot place its own windows.
    available: bool,
}

pub(crate) fn setting(position: CapturePosition) -> CapturePositionSetting {
    CapturePositionSetting {
        position,
        available: !help::on_wayland(),
    }
}

/// How many desktop units a logical pixel of a screen with this scale factor takes.
pub(crate) fn units_per_logical(scale: f64) -> f64 {
    if cfg!(target_os = "macos") {
        1.0
    } else {
        scale
    }
}

/// A rectangle as Tauri reports it, scaled by `scale`, in desktop units.
pub(crate) fn desktop_rect(
    position: (i32, i32),
    size: (u32, u32),
    scale: f64,
) -> (i32, i32, i32, i32) {
    let divisor = scale / units_per_logical(scale);
    let units = |value: f64| (value / divisor).round() as i32;
    (
        units(f64::from(position.0)),
        units(f64::from(position.1)),
        units(f64::from(size.0)),
        units(f64::from(size.1)),
    )
}

/// Which of the rectangles holds the point. A screen's right and bottom edges
/// belong to its neighbor.
fn containing(rects: &[(i32, i32, i32, i32)], (x, y): (i32, i32)) -> Option<usize> {
    rects.iter().position(|&(left, top, width, height)| {
        x >= left && x < left + width && y >= top && y < top + height
    })
}

/// The pointer in desktop units, and the screen it is on.
pub(crate) fn pointer(app: &AppHandle) -> Option<((i32, i32), Monitor)> {
    let at = app.cursor_position().ok()?;
    // macOS reports the pointer scaled by the main screen's factor.
    let divisor = if cfg!(target_os = "macos") {
        app.primary_monitor().ok().flatten()?.scale_factor()
    } else {
        1.0
    };
    let at = (
        (at.x / divisor).round() as i32,
        (at.y / divisor).round() as i32,
    );
    let mut monitors = app.available_monitors().ok()?;
    let rects: Vec<_> = monitors
        .iter()
        .map(|monitor| {
            let (position, size) = (monitor.position(), monitor.size());
            desktop_rect(
                (position.x, position.y),
                (size.width, size.height),
                monitor.scale_factor(),
            )
        })
        .collect();
    let found = containing(&rects, at)?;
    Some((at, monitors.swap_remove(found)))
}

/// The window's top center and width in desktop units.
pub(crate) fn top_center(window: &WebviewWindow) -> Option<(i32, i32)> {
    let position = window.outer_position().ok()?;
    let size = window.outer_size().ok()?;
    let (x, y, width, _) = desktop_rect(
        (position.x, position.y),
        (size.width, size.height),
        window.scale_factor().ok()?,
    );
    Some((x + width / 2, y))
}

/// Moves a window to a point in desktop units.
pub(crate) fn move_to(window: &WebviewWindow, (x, y): (i32, i32)) {
    #[cfg(target_os = "macos")]
    let _ = window.set_position(tauri::LogicalPosition::new(x, y));
    #[cfg(not(target_os = "macos"))]
    let _ = window.set_position(tauri::PhysicalPosition::new(x, y));
}

#[cfg(test)]
mod tests {
    use super::*;

    const ALL: [CapturePosition; 4] = [
        CapturePosition::Last,
        CapturePosition::PointerCenter,
        CapturePosition::Pointer,
        CapturePosition::MainCenter,
    ];

    #[test]
    fn keeps_each_choice_under_its_own_name() {
        for position in ALL {
            assert_eq!(CapturePosition::parse(position.name()), Some(position));
        }
        assert_eq!(CapturePosition::parse("elsewhere"), None);
        assert_eq!(CapturePosition::default(), CapturePosition::Last);
    }

    #[test]
    fn only_the_remembered_choice_follows_a_drag() {
        let (dragged, pointer) = (Some((10, 20)), Some((300, 400)));
        assert_eq!(CapturePosition::Last.anchor(dragged, pointer), dragged);
        assert_eq!(CapturePosition::Pointer.anchor(dragged, pointer), pointer);
        assert_eq!(
            CapturePosition::PointerCenter.anchor(dragged, pointer),
            None
        );
        assert_eq!(CapturePosition::MainCenter.anchor(dragged, pointer), None);
    }

    #[test]
    fn finds_the_screen_under_the_pointer() {
        // A second screen to the left of the main one, and lower.
        let screens = [(0, 0, 1440, 900), (-1920, 200, 1920, 1080)];
        assert_eq!(containing(&screens, (700, 450)), Some(0));
        assert_eq!(containing(&screens, (-1, 500)), Some(1));
        assert_eq!(containing(&screens, (0, 500)), Some(0));
        assert_eq!(containing(&screens, (-500, 100)), None);
    }

    #[test]
    fn measures_screens_in_one_space() {
        let rect = desktop_rect((2880, 0), (3840, 2160), 2.0);
        if cfg!(target_os = "macos") {
            assert_eq!(rect, (1440, 0, 1920, 1080));
        } else {
            assert_eq!(rect, (2880, 0, 3840, 2160));
        }
    }
}
