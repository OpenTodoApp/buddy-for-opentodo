//! Opens web addresses in the default browser.

/// Opens `url` in the default browser.
pub fn open(url: &str) -> Result<(), ()> {
    #[cfg(target_os = "linux")]
    if let Some(root) = std::env::var_os("APPDIR").filter(|root| !root.is_empty()) {
        return appimage::open(url, root.as_ref());
    }
    tauri_plugin_opener::open_url(url, None::<&str>).map_err(|_| ())
}

/// An AppImage points the library and data paths of its own process at the files
/// it brings along. A browser that inherits them loads those instead of the
/// system's and may not start, so it gets an environment without them.
#[cfg(target_os = "linux")]
mod appimage {
    use std::{
        env,
        ffi::{OsStr, OsString},
        os::unix::process::CommandExt,
        path::Path,
        process::{Child, Command, Stdio},
        sync::mpsc,
        thread,
        time::{Duration, Instant},
    };

    /// Set by the AppImage's launcher to values that are not paths inside it.
    const OWN: [&str; 6] = [
        "APPDIR",
        "APPIMAGE",
        "ARGV0",
        "OWD",
        "GTK_THEME",
        "PYTHONDONTWRITEBYTECODE",
    ];
    /// A launcher that cannot open the address fails within this time.
    const EARLY_FAILURE: Duration = Duration::from_millis(250);
    const POLL: Duration = Duration::from_millis(10);

    pub fn open(url: &str, root: &Path) -> Result<(), ()> {
        let changes: Vec<_> = env::vars_os()
            .filter_map(|(name, value)| Some((change(&name, &value, root)?, name)))
            .collect();
        let mut commands = open::commands(url);
        for command in &mut commands {
            for (value, name) in &changes {
                match value {
                    Some(value) => command.env(name, value),
                    None => command.env_remove(name),
                };
            }
        }
        launch(commands)
    }

    /// Starts the first launcher that works, as the opener does outside an
    /// AppImage: one that is missing or fails at once makes room for the next,
    /// and one that keeps running has taken the address.
    fn launch(commands: Vec<Command>) -> Result<(), ()> {
        for mut command in commands {
            // Made first: without a thread to wait for it, no launcher starts.
            let (sender, receiver) = mpsc::channel::<Child>();
            thread::Builder::new()
                .name("browser-launcher".into())
                .spawn(move || {
                    if let Ok(mut child) = receiver.recv() {
                        let _ = child.wait();
                    }
                })
                .map_err(|_| ())?;
            let spawned = command
                .stdin(Stdio::null())
                .stdout(Stdio::null())
                .stderr(Stdio::null())
                .process_group(0)
                .spawn();
            let Ok(mut child) = spawned else {
                continue;
            };
            let started = Instant::now();
            loop {
                match child.try_wait() {
                    Ok(Some(status)) if status.success() => return Ok(()),
                    Ok(Some(_)) => break,
                    Ok(None) if started.elapsed() < EARLY_FAILURE => thread::sleep(POLL),
                    _ => {
                        let _ = sender.send(child);
                        return Ok(());
                    }
                }
            }
        }
        Err(())
    }

    /// What a variable becomes outside the AppImage mounted at `root`: `None`
    /// keeps it, `Some(None)` removes it.
    fn change(name: &OsStr, value: &OsStr, root: &Path) -> Option<Option<OsString>> {
        if OWN.iter().any(|own| name == *own) {
            return Some(None);
        }
        if !env::split_paths(value).any(|path| path.starts_with(root)) {
            return None;
        }
        // An empty entry would mean the current directory.
        let kept: Vec<_> = env::split_paths(value)
            .filter(|path| !path.starts_with(root) && !path.as_os_str().is_empty())
            .collect();
        Some(env::join_paths(kept).ok().filter(|value| !value.is_empty()))
    }

    #[cfg(test)]
    mod tests {
        use super::*;

        fn sh(script: &str) -> Command {
            let mut command = Command::new("/bin/sh");
            command.args(["-c", script]);
            command
        }

        #[test]
        fn tries_the_next_launcher_only_after_a_failure() {
            let missing = || Command::new("/nonexistent/launcher");
            assert!(launch(vec![missing(), sh("exit 3"), sh("exit 0")]).is_ok());
            assert!(launch(vec![missing(), sh("exit 3")]).is_err());

            let marker = env::temp_dir().join(format!("buddy-launch-{}", std::process::id()));
            let second = || sh(&format!("touch '{}'", marker.display()));
            assert!(launch(vec![sh("exit 0"), second()]).is_ok());
            assert!(launch(vec![sh("sleep 1; exit 1"), second()]).is_ok());
            assert!(!marker.exists());
        }

        fn outside(name: &str, value: &str) -> Option<Option<String>> {
            change(
                name.as_ref(),
                value.as_ref(),
                Path::new("/tmp/.mount_Buddy"),
            )
            .map(|value| value.map(|value| value.into_string().unwrap()))
        }

        #[test]
        fn a_browser_does_not_inherit_the_paths_of_the_appimage() {
            assert_eq!(
                outside(
                    "LD_LIBRARY_PATH",
                    "/tmp/.mount_Buddy/usr/lib/:/tmp/.mount_Buddy/lib64/:"
                ),
                Some(None)
            );
            assert_eq!(
                outside(
                    "XDG_DATA_DIRS",
                    "/tmp/.mount_Buddy//usr/share:/usr/local/share:/usr/share"
                ),
                Some(Some("/usr/local/share:/usr/share".into()))
            );
            assert_eq!(outside("APPDIR", "/tmp/.mount_Buddy"), Some(None));
            assert_eq!(outside("GTK_THEME", "Adwaita:dark"), Some(None));
        }

        #[test]
        fn the_rest_of_the_environment_stays() {
            assert_eq!(outside("LD_LIBRARY_PATH", "/opt/lib:"), None);
            assert_eq!(outside("LD_LIBRARY_PATH", "/tmp/.mount_Buddy2/lib"), None);
            assert_eq!(
                outside("DBUS_SESSION_BUS_ADDRESS", "unix:path=/run/user/1000/bus"),
                None
            );
        }
    }
}
