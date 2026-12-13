//! The portable build for Windows: a folder that runs without an installer and keeps
//! what Buddy writes next to the program. A file named `portable.txt` beside the
//! executable turns it on. The API token is not part of it: it stays in the
//! credential store of the computer Buddy runs on.

use std::{
    fs,
    path::{Path, PathBuf},
    sync::OnceLock,
};

/// The file whose presence next to the executable makes this copy portable.
const MARKER: &str = "portable.txt";
/// Where a portable copy keeps its files, next to the executable.
const DATA_DIRECTORY: &str = "data";
/// The previous program, kept until the next start because a running program cannot
/// be deleted.
const OLD_SUFFIX: &str = "old";

/// The data folder for a program at `exe`, when a marker sits beside it.
fn data_root_for(exe: &Path) -> Option<PathBuf> {
    let folder = exe.parent()?;
    folder
        .join(MARKER)
        .is_file()
        .then(|| folder.join(DATA_DIRECTORY))
}

/// The folder of a portable copy; none for an installed one and on other systems.
pub fn data_root() -> Option<&'static Path> {
    static ROOT: OnceLock<Option<PathBuf>> = OnceLock::new();
    ROOT.get_or_init(|| {
        if !cfg!(windows) {
            return None;
        }
        data_root_for(&std::env::current_exe().ok()?)
    })
    .as_deref()
}

pub fn is_portable() -> bool {
    data_root().is_some()
}

/// Runs first. A portable copy sends the web view's own storage (the interface's
/// small settings) into its folder too, and clears what an update left behind.
pub fn prepare() {
    let Some(root) = data_root() else {
        return;
    };
    let web_view = root.join("web-view");
    if fs::create_dir_all(&web_view).is_ok() {
        // Read by WebView2 when it starts, before any window is made.
        std::env::set_var("WEBVIEW2_USER_DATA_FOLDER", &web_view);
    }
    if let Ok(exe) = std::env::current_exe() {
        let _ = fs::remove_file(exe.with_extension(OLD_SUFFIX));
    }
}

/// Puts `bytes`, a downloaded program already checked against Buddy's update key,
/// in place of the program at `exe`. Windows lets a running program be renamed but
/// not overwritten, so the old one is moved aside and removed at the next start.
pub fn replace_program(exe: &Path, bytes: &[u8]) -> Result<(), String> {
    if !bytes.starts_with(b"MZ") {
        return Err("The update is not a program.".into());
    }
    let incoming = exe.with_extension("new");
    let aside = exe.with_extension(OLD_SUFFIX);
    fs::write(&incoming, bytes).map_err(|_| "The update could not be saved here.".to_owned())?;
    let _ = fs::remove_file(&aside);
    if fs::rename(exe, &aside).is_err() {
        let _ = fs::remove_file(&incoming);
        return Err("Buddy could not be replaced in this folder.".into());
    }
    if fs::rename(&incoming, exe).is_err() {
        let _ = fs::rename(&aside, exe);
        let _ = fs::remove_file(&incoming);
        return Err("Buddy could not be replaced in this folder.".into());
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn folder(name: &str) -> PathBuf {
        let path =
            std::env::temp_dir().join(format!("buddy-portable-{name}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&path);
        fs::create_dir_all(&path).unwrap();
        path
    }

    #[test]
    fn a_marker_beside_the_program_makes_it_portable() {
        let here = folder("marker");
        let exe = here.join("buddy.exe");
        assert_eq!(data_root_for(&exe), None);
        fs::write(here.join(MARKER), "").unwrap();
        assert_eq!(data_root_for(&exe), Some(here.join("data")));
        fs::remove_dir_all(&here).unwrap();
    }

    #[test]
    fn replaces_the_program_and_keeps_the_old_one_aside() {
        let here = folder("replace");
        let exe = here.join("buddy.exe");
        fs::write(&exe, b"MZ old").unwrap();
        replace_program(&exe, b"MZ new").unwrap();
        assert_eq!(fs::read(&exe).unwrap(), b"MZ new");
        assert_eq!(fs::read(exe.with_extension("old")).unwrap(), b"MZ old");
        assert!(!exe.with_extension("new").exists());
        // A second update replaces the leftover.
        replace_program(&exe, b"MZ newer").unwrap();
        assert_eq!(fs::read(exe.with_extension("old")).unwrap(), b"MZ new");
        fs::remove_dir_all(&here).unwrap();
    }

    #[test]
    fn refuses_something_that_is_not_a_program() {
        let here = folder("refuse");
        let exe = here.join("buddy.exe");
        fs::write(&exe, b"MZ old").unwrap();
        assert!(replace_program(&exe, b"<html>").is_err());
        assert_eq!(fs::read(&exe).unwrap(), b"MZ old");
        fs::remove_dir_all(&here).unwrap();
    }
}
