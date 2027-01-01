import { ApiTokens } from "./ApiTokens";
import { ProfileSettings } from "./ProfileSettings";
import { ChannelSettings } from "./ChannelSettings";
import { ExportSettings } from "./ExportSettings";
import { CalendarSubscriptions } from "./CalendarSubscriptions";
import { DigestSettings } from "./DigestSettings";
import { EmailInboxSettings } from "./EmailInboxSettings";
import { EncryptionSettings } from "./EncryptionSettings";
import { ConnectedApps } from "./ConnectedApps";
import { invoke } from "@tauri-apps/api/core";
import { forgetAccountChoices } from "./signOut";
import { useEffect, useState } from "react";
import type { AccountStatus } from "./accountStatus";
import { Choice } from "./Choice";
import { displayShortcut, IS_LINUX, IS_MAC } from "./platform";
import { showWhatsNew } from "./WhatsNew";
import { DICTATION_LANGUAGES, readDictationLanguage, writeDictationLanguage, type DictationLanguage } from "./dictationSettings";
import { readNoteView, writeNoteView, type NoteView } from "./noteSettings";
import { DAY_HOURS, readDayHours, readFirstDay, writeDayHours, writeFirstDay, type FirstDay } from "./calendarSettings";
import { type UpdateStatus, useUpdateStatus } from "./useUpdateStatus";

type ShortcutTarget = "quick-add" | "new-note" | "daily-note" | "show-main" | "open-planner";
/** Null when the user removed the shortcut. */
type ShortcutMap = Record<ShortcutTarget, string | null>;
type LinkTarget = { prefersApp: boolean; appFound: boolean };

function acceleratorFromEvent(event: KeyboardEvent): string | null {
  if (["Meta", "Super", "Control", "Alt", "Shift"].includes(event.key) || !event.code) return null;
  const modifiers: string[] = [];
  if (event.metaKey) modifiers.push("Super");
  if (event.ctrlKey) modifiers.push("Ctrl");
  if (event.altKey) modifiers.push("Alt");
  if (event.shiftKey) modifiers.push("Shift");
  if (!modifiers.some((modifier) => modifier !== "Shift")) return null;
  return [...modifiers, event.code].join("+");
}

const shortcutCommands: Record<ShortcutTarget, string> = {
  "quick-add": "set_capture_shortcut",
"new-note": "set_note_shortcut",
"daily-note": "set_daily_shortcut",
  "show-main": "set_show_main_shortcut",
  "open-planner": "set_planner_shortcut",
};

type CapturePosition = "last" | "pointer-center" | "pointer" | "main-center";
type CapturePositionSetting = { position: CapturePosition; available: boolean };

export function DesktopPreferences({ onChangeAccount, onSignedOut }: { onChangeAccount: () => void; onSignedOut: () => void }) {
  const modifierHint = IS_MAC ? "Command, Control, or Option" : IS_LINUX ? "Ctrl or Alt" : "Ctrl, Alt, or the Windows key";
  const [shortcuts, setShortcuts] = useState<ShortcutMap>({ "quick-add": "Loading…", "new-note": "Loading…", "daily-note": "Loading…", "show-main": "Loading…", "open-planner": "Loading…" });
  const [account, setAccount] = useState<AccountStatus | null>(null);
  /** Which shortcuts the system accepted; null until known. */
  const [availability, setAvailability] = useState<{ wayland: boolean; inactive: ShortcutTarget[] } | null>(null);
  const readAvailability = () => {
    invoke<{ wayland: boolean; inactive: ShortcutTarget[] }>("shortcut_availability").then(setAvailability).catch(() => undefined);
  };
  const [recording, setRecording] = useState<ShortcutTarget | null>(null);
  /** What was removed here, so that Undo can put it back. */
  const [removed, setRemoved] = useState<Partial<ShortcutMap>>({});
  const [message, setMessage] = useState("");
  const [saving, setSaving] = useState(false);
  const [leaving, setLeaving] = useState(false);
  /** What the server's health answer said; null while it is being asked. */
  const [server, setServer] = useState<{ status: string | null; version: string | null; milliseconds: number } | "unreachable" | null>(null);
  const checkServer = () => {
    setServer(null);
    invoke<{ status: string | null; version: string | null; milliseconds: number }>("server_status")
      .then(setServer)
      .catch(() => setServer("unreachable"));
  };
  const connected = account !== null;
  const usable = account !== null && !account.locked;
  const readAccount = () => {
    invoke<AccountStatus | null>("get_account_status").then(setAccount).catch(() => undefined);
  };
  useEffect(() => {
    if (connected) checkServer();
  }, [connected]);

  const signOut = () => {
    setSaving(true);
    void invoke("sign_out")
      .then(() => {
        forgetAccountChoices(localStorage);
        onSignedOut();
      })
      .catch((error) => setMessage(typeof error === "string" ? error : "Could not sign out."))
      .finally(() => setSaving(false));
  };
  // Null until the saved choice is known.
  const [showCompleted, setShowCompleted] = useState<boolean | null>(null);

  useEffect(() => {
    void Promise.all([
      invoke<string | null>("get_capture_shortcut"),
      invoke<string | null>("get_show_main_shortcut"),
      invoke<string | null>("get_note_shortcut"),
      invoke<string | null>("get_daily_shortcut"),
      invoke<string | null>("get_planner_shortcut"),
      invoke<AccountStatus | null>("get_account_status"),
    ])
      .then(([quickAdd, showMain, newNote, dailyNote, openPlanner, currentAccount]) => {
        setShortcuts({ "quick-add": quickAdd, "new-note": newNote, "daily-note": dailyNote, "show-main": showMain, "open-planner": openPlanner });
        setAccount(currentAccount);
      })
      .catch(() => setMessage("Could not load the saved desktop settings."));
    readAvailability();
  }, []);

  // Minutes between updates of the tray tasks; zero hides them.
  const [trayRefresh, setTrayRefresh] = useState<number | null>(null);

  const [timerInTray, setTimerInTray] = useState<boolean | null>(null);

  const [remindersOn, setRemindersOn] = useState<boolean | null>(null);

  useEffect(() => {
    void invoke<boolean>("get_reminders_enabled")
      .then(setRemindersOn)
      .catch(() => setMessage("Could not load the reminder setting."));
  }, []);

  function changeReminders(show: boolean) {
    void invoke<boolean>("set_reminders_enabled", { show })
      .then((saved) => {
        setRemindersOn(saved);
        setMessage("Reminder setting saved.");
      })
      .catch((error: unknown) => setMessage(typeof error === "string" ? error : "Could not save the reminder setting."));
  }

  useEffect(() => {
    void invoke<boolean>("get_timer_in_tray")
      .then(setTimerInTray)
      .catch(() => setMessage("Could not load the timer setting."));
  }, []);

  function changeTimerInTray(show: boolean) {
    void invoke<boolean>("set_timer_in_tray", { show })
      .then((saved) => {
        setTimerInTray(saved);
        setMessage("Timer setting saved.");
      })
      .catch((error: unknown) => setMessage(typeof error === "string" ? error : "Could not save the timer setting."));
  }

  useEffect(() => {
    void invoke<number>("get_tray_refresh")
      .then(setTrayRefresh)
      .catch(() => setMessage("Could not load the tray setting."));
  }, []);

  function changeTrayRefresh(minutes: number) {
    void invoke<number>("set_tray_refresh", { minutes })
      .then((saved) => {
        setTrayRefresh(saved);
        setMessage("Tray setting saved.");
      })
      .catch((error: unknown) => setMessage(typeof error === "string" ? error : "Could not save the tray setting."));
  }

  useEffect(() => {
    void invoke<boolean>("get_search_completed")
      .then(setShowCompleted)
      .catch(() => setMessage("Could not load the search setting."));
  }, []);

  function changeShowCompleted(show: boolean) {
    void invoke<boolean>("set_search_completed", { show })
      .then((saved) => {
        setShowCompleted(saved);
        setMessage("Search setting saved.");
      })
      .catch((error: unknown) => setMessage(typeof error === "string" ? error : "Could not save the search setting."));
  }

  const [linkTarget, setLinkTarget] = useState<LinkTarget | null>(null);

  useEffect(() => {
    void invoke<LinkTarget>("get_link_target")
      .then(setLinkTarget)
      .catch(() => setMessage("Could not load the link setting."));
  }, []);

  function changeLinkTarget(prefersApp: boolean) {
    void invoke<LinkTarget>("set_link_target", { prefersApp })
      .then((saved) => {
        setLinkTarget(saved);
        setMessage("Link setting saved.");
      })
      .catch((error: unknown) => setMessage(typeof error === "string" ? error : "Could not save the link setting."));
  }

  const [clickOpensPlanner, setClickOpensPlanner] = useState<boolean | null>(null);

  useEffect(() => {
    void invoke<boolean>("get_tray_click_planner")
      .then(setClickOpensPlanner)
      .catch(() => setMessage("Could not load the tray icon setting."));
  }, []);

  function changeClickOpensPlanner(enabled: boolean) {
    void invoke<boolean>("set_tray_click_planner", { enabled })
      .then((saved) => {
        setClickOpensPlanner(saved);
        setMessage("Tray icon setting saved.");
      })
      .catch((error: unknown) => setMessage(typeof error === "string" ? error : "Could not save the tray icon setting."));
  }

  const [plannerWindow, setPlannerWindow] = useState<boolean | null>(null);

  useEffect(() => {
    void invoke<boolean>("get_planner_window")
      .then(setPlannerWindow)
      .catch(() => setMessage("Could not load the Planner setting."));
  }, []);

  function changePlannerWindow(enabled: boolean) {
    void invoke<boolean>("set_planner_window", { enabled })
      .then((saved) => {
        setPlannerWindow(saved);
        setMessage("Planner setting saved.");
      })
      .catch((error: unknown) => setMessage(typeof error === "string" ? error : "Could not save the Planner setting."));
  }

  const [interfaceSize, setInterfaceSize] = useState<number | null>(null);

  useEffect(() => {
    void invoke<number>("get_interface_size")
      .then(setInterfaceSize)
      .catch(() => setMessage("Could not load the interface size."));
  }, []);

  function changeInterfaceSize(percent: number) {
    void invoke<number>("set_interface_size", { percent })
      .then((saved) => {
        setInterfaceSize(saved);
        setMessage("Interface size saved.");
      })
      .catch((error: unknown) => setMessage(typeof error === "string" ? error : "Could not save the interface size."));
  }

  const [capturePosition, setCapturePosition] = useState<CapturePositionSetting | null>(null);

  useEffect(() => {
    void invoke<CapturePositionSetting>("get_capture_position")
      .then(setCapturePosition)
      .catch(() => setMessage("Could not load where Quick Add opens."));
  }, []);

  function changeCapturePosition(position: CapturePosition) {
    void invoke<CapturePositionSetting>("set_capture_position", { position })
      .then((saved) => {
        setCapturePosition(saved);
        setMessage("Quick Add position saved.");
      })
      .catch((error: unknown) => setMessage(typeof error === "string" ? error : "Could not save where Quick Add opens."));
  }

  const isMac = navigator.platform.includes("Mac");
  const [showInDock, setShowInDock] = useState<boolean | null>(null);

  useEffect(() => {
    if (!isMac) return;
    void invoke<boolean>("get_hide_dock_icon")
      .then((hidden) => setShowInDock(!hidden))
      .catch(() => setMessage("Could not load the Dock setting."));
  }, [isMac]);

  function changeShowInDock(enabled: boolean) {
    void invoke<boolean>("set_hide_dock_icon", { hide: !enabled })
      .then((hidden) => {
        setShowInDock(!hidden);
        setMessage("Dock setting saved.");
      })
      .catch((error: unknown) => setMessage(typeof error === "string" ? error : "Could not save the Dock setting."));
  }

  const [firstDay, setFirstDay] = useState(readFirstDay);
  const [dictationLanguage, setDictationLanguage] = useState(readDictationLanguage);
  const changeDictationLanguage = (language: DictationLanguage) => {
    writeDictationLanguage(language);
    setDictationLanguage(language);
  };
  const [noteView, setNoteView] = useState(readNoteView);
  const changeNoteView = (view: NoteView) => {
    writeNoteView(view);
    setNoteView(view);
  };
  const [dayHours, setDayHours] = useState(readDayHours);

  function changeFirstDay(day: FirstDay) {
    writeFirstDay(day);
    setFirstDay(day);
    setMessage("Calendar setting saved.");
  }

  function changeDayHours(hours: number) {
    writeDayHours(hours);
    setDayHours(hours);
    setMessage("Calendar setting saved.");
  }

  const [update, setUpdate] = useUpdateStatus();
  const [checking, setChecking] = useState(false);
  const [installing, setInstalling] = useState(false);

  function installUpdate() {
    setInstalling(true);
    setMessage("Downloading and installing. Buddy restarts when it is done…");
    // On success the app restarts, so there is no answer to wait for.
    void invoke("install_update").catch((error: unknown) => {
      setInstalling(false);
      setMessage(typeof error === "string" ? error : "The update could not be installed. Use the download page.");
    });
  }

  function openHelp(topic: "problem" | "idea" | "guide" | "support") {
    void invoke("open_help", { topic }).catch(() => setMessage("Could not open the browser."));
  }

  function askForUpdate(command: "set_update_check" | "check_for_update", args?: { enabled: boolean }) {
    setChecking(true);
    setMessage("Checking for a new version…");
    void invoke<UpdateStatus>(command, args)
      .then((status) => {
        setUpdate(status);
        if (!status.enabled) setMessage("Version checks are off.");
        else setMessage(status.available ? `Buddy ${status.available} is available.` : "No newer version found.");
      })
      .catch((error: unknown) => setMessage(typeof error === "string" ? error : "Could not check for a new version."))
      .finally(() => setChecking(false));
  }

  useEffect(() => {
    if (!recording || saving) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      event.preventDefault();
      event.stopPropagation();
      if (event.key === "Escape") {
        setRecording(null);
        setMessage("Shortcut change cancelled.");
        return;
      }
      const accelerator = acceleratorFromEvent(event);
      if (!accelerator) {
        setMessage(`Use at least one of ${modifierHint} with a key.`);
        return;
      }
      setSaving(true);
      setMessage("Checking shortcut availability…");
      void invoke<string | null>(shortcutCommands[recording], { shortcut: accelerator })
        .then((saved) => {
          setShortcuts((current) => ({ ...current, [recording]: saved }));
          setRecording(null);
          setMessage("Global shortcut updated.");
          readAvailability();
        })
        .catch((error: unknown) => {
          setMessage(typeof error === "string" ? error : "Could not register this shortcut.");
        })
        .finally(() => setSaving(false));
    };
    window.addEventListener("keydown", handleKeyDown, true);
    return () => window.removeEventListener("keydown", handleKeyDown, true);
  }, [recording, saving, modifierHint]);

  /** Removes a shortcut, or puts back the one that was removed. */
  function writeShortcut(target: ShortcutTarget, shortcut: string | null) {
    if (saving) return;
    const before = shortcuts[target];
    setRecording(null);
    setSaving(true);
    void invoke<string | null>(shortcutCommands[target], { shortcut })
      .then((saved) => {
        setShortcuts((current) => ({ ...current, [target]: saved }));
        setRemoved((current) => ({ ...current, [target]: saved ? null : before }));
        setMessage(saved ? "Global shortcut restored." : "Global shortcut removed.");
        readAvailability();
      })
      .catch((error: unknown) => setMessage(typeof error === "string" ? error : "Could not change this shortcut."))
      .finally(() => setSaving(false));
  }

  const shortcutWarning = (target: ShortcutTarget) => {
    if (!availability) return null;
    const flag = target === "quick-add" ? "--quick-add" : target === "new-note" ? "--note" : target === "daily-note" ? "--daily" : target === "open-planner" ? "--planner" : null;
    if (availability.wayland) {
      return (
        <p className="shortcut-note" role="note">
          {flag
            ? <>Wayland does not let apps grab keys. Bind a key in your compositor to <code>buddy {flag}</code>.</>
            : "Wayland does not let apps grab keys, so this may not work."}
        </p>
      );
    }
    if (availability.inactive.includes(target)) {
      return <p className="shortcut-warning" role="note">The system did not accept this shortcut, so it is not active. Choose another one.</p>;
    }
    return null;
  };

  const renderShortcut = (target: ShortcutTarget, title: string, description: string) => (
    <section className="shortcut-setting" aria-labelledby={`${target}-shortcut-title`}>
      <div>
        <h2 id={`${target}-shortcut-title`}>{title}</h2>
        <p>{description}</p>
        {shortcutWarning(target)}
      </div>
      <div className="shortcut-control">
        <kbd>{recording === target ? "Press a shortcut…" : (shortcuts[target] === null ? "None" : displayShortcut(shortcuts[target]))}</kbd>
        <button
          type="button"
          onClick={() => {
            setRecording(target);
            setMessage("Press your new shortcut. Press Escape to cancel.");
          }}
          disabled={saving || shortcuts[target] === "Loading…"}
          aria-pressed={recording === target}
        >
          {saving && recording === target ? "Saving…" : recording === target ? "Listening…" : shortcuts[target] === null ? "Set shortcut" : "Change shortcut"}
        </button>
        {(shortcuts[target] !== null || removed[target]) && (
          <button
            type="button"
            aria-label={shortcuts[target] === null ? `Undo removing: ${title}` : `Remove: ${title}`}
            onClick={() => writeShortcut(target, shortcuts[target] === null ? removed[target] ?? null : null)}
            // Not disabled while saving, which would drop the keyboard focus.
            aria-disabled={saving}
            disabled={shortcuts[target] === "Loading…"}
          >
            {shortcuts[target] === null ? "Undo" : "Remove"}
          </button>
        )}
      </div>
    </section>
  );

  return (
    <main className="preferences-shell">
      <section className="preferences-card" aria-labelledby="preferences-title">
        <header className="preferences-header">
          <div>
            <p className="preferences-eyebrow">BUDDY FOR OPENTODO</p>
            <h1 id="preferences-title">Settings</h1>
          </div>
        </header>

        <section className="account-setting" aria-labelledby="account-title">
          <div>
            <h2 id="account-title">OpenTodo account</h2>
            <p>{account ? account.serverOrigin : "No account is connected."}</p>
            {account && <span className="account-scope">API access: {account.scope}</span>}
            {account && (
              <p className="account-server" role="status">
                {server === null ? "Checking the server…"
                  : server === "unreachable" ? "The server did not answer."
                    : `Server ${server.status === "ok" || server.status === null ? "answers" : `says: ${server.status}`}${server.version ? ` · OpenTodo ${server.version.replace(/^v/, "")}` : ""} · ${server.milliseconds} ms`}
                {" "}
                <button type="button" className="account-check" onClick={checkServer}>Check again</button>
              </p>
            )}
            {leaving && <p role="alert">Remove this account and its token from this computer? The token stays valid until you revoke it in OpenTodo.</p>}
          </div>
          {leaving ? (
            <div className="settings-actions">
              <button type="button" className="settings-danger" disabled={saving} onClick={signOut}>Sign out</button>
              <button type="button" disabled={saving} onClick={() => setLeaving(false)}>Cancel</button>
            </div>
          ) : (
            <div className="settings-actions">
              <button type="button" onClick={() => void invoke("open_configured_pwa")}>Open OpenTodo</button>
              {!account?.locked && <button type="button" onClick={onChangeAccount}>{account ? "Change account" : "Connect account"}</button>}
              {account && <button type="button" onClick={() => setLeaving(true)}>Sign out…</button>}
            </div>
          )}
        </section>

        {account?.encrypted && <EncryptionSettings account={account} onChanged={readAccount} onUnlock={onChangeAccount} />}

        {usable && <ProfileSettings />}

        {usable && <ApiTokens />}

        {usable && <CalendarSubscriptions />}
        {usable && <ChannelSettings />}
        {usable && <DigestSettings />}
        {usable && <EmailInboxSettings />}
        {usable && <ConnectedApps />}

        {usable && <ExportSettings encrypted={account.encrypted} />}

        {renderShortcut("quick-add", "New task shortcut", "Open the floating task capture palette from any app. The OpenTodo server parses the task as you type.")}
        {renderShortcut("new-note", "New note shortcut", "Open a new note from any app. The first line is the title; paste or drop files to attach them.")}
        {renderShortcut("daily-note", "Daily note shortcut", "Add a line to today's note from any app. Each press adds an entry with its time to a note named Daily · date, so the day ends in one place.")}
        {renderShortcut("show-main", "Open OpenTodo shortcut", "Open your OpenTodo from any app.")}
        {renderShortcut("open-planner", "Open Planner shortcut", "Open the Planner from any app, as the tray's Open Planner does.")}

        <section className="shortcut-setting" aria-labelledby="size-setting-title">
          <div>
            <h2 id="size-setting-title">Interface size</h2>
            <p>Larger text and controls, in every Buddy window on this computer.</p>
          </div>
          <Choice
            labelledBy="size-setting-title"
            value={interfaceSize ?? 100}
            options={[[100, "Standard"], [115, "Large (115%)"], [125, "Larger (125%)"]]}
            disabled={interfaceSize === null}
            onChange={changeInterfaceSize}
          />
        </section>

        <section className="shortcut-setting" aria-labelledby="position-setting-title">
          <div>
            <h2 id="position-setting-title">Quick Add opens</h2>
            <p>{capturePosition?.available === false ? "On Wayland the desktop places windows, so apps cannot choose." : "Also where the floating Planner and Settings appear."}</p>
          </div>
          <Choice
            labelledBy="position-setting-title"
            value={capturePosition?.position ?? "last"}
            options={[["last", "Where you left it"], ["pointer-center", "Center of the pointer's screen"], ["pointer", "At the pointer"], ["main-center", "Center of the main screen"]]}
            disabled={!capturePosition?.available}
            onChange={changeCapturePosition}
          />
        </section>

        {!account?.encrypted && (
          <section className="shortcut-setting" aria-labelledby="dictation-setting-title">
            <div>
              <h2 id="dictation-setting-title">Dictation language</h2>
              <p>The language you dictate in on this computer. Choosing it can make dictation faster and more accurate. Your OpenTodo server may send the recording to a speech service.</p>
            </div>
            <Choice
              labelledBy="dictation-setting-title"
              value={dictationLanguage}
              options={[["auto", "Automatic"], ...DICTATION_LANGUAGES]}
              onChange={changeDictationLanguage}
            />
          </section>
        )}

        <section className="shortcut-setting" aria-labelledby="link-setting-title">
          <div>
            <h2 id="link-setting-title">Open OpenTodo in</h2>
            <p>{linkTarget === null ? "Looking for an installed app…" : linkTarget.appFound ? "An installed app for your server was found." : "No installed app for your server was found, so the browser is used."}</p>
          </div>
          <Choice
            labelledBy="link-setting-title"
            value={linkTarget?.prefersApp === false ? "browser" : "app"}
            options={[["app", "Installed app, if any"], ["browser", "Default browser"]]}
            disabled={linkTarget === null}
            onChange={(value) => changeLinkTarget(value === "app")}
          />
        </section>

        <section className="shortcut-setting" aria-labelledby="planner-setting-title">
          <div>
            <h2 id="planner-setting-title">Open the Planner as</h2>
            <p>{plannerWindow ? "A window you can minimise, maximise, and leave open beside other programs." : "A floating panel that closes when you move on."}</p>
          </div>
          <Choice
            labelledBy="planner-setting-title"
            value={plannerWindow ? "window" : "panel"}
            options={[["panel", "Floating panel"], ["window", "Window"]]}
            disabled={plannerWindow === null}
            onChange={(value) => changePlannerWindow(value === "window")}
          />
        </section>

        {isMac && (
          <section className="shortcut-setting" aria-labelledby="dock-setting-title">
            <div>
              <h2 id="dock-setting-title">Show in the Dock</h2>
              <p>Hide Buddy from the Dock and ⌘Tab; it stays in the menu bar. macOS only.</p>
            </div>
            <Choice
              labelledBy="dock-setting-title"
              value={showInDock === false ? "hide" : "show"}
              options={[["show", "Shown"], ["hide", "Menu bar only"]]}
              disabled={showInDock === null}
              onChange={(value) => changeShowInDock(value === "show")}
            />
          </section>
        )}

        <section className="shortcut-setting" aria-labelledby="note-view-setting-title">
          <div>
            <h2 id="note-view-setting-title">Notes open in</h2>
            <p>How a note is shown when you open it on this computer.</p>
          </div>
          <Choice labelledBy="note-view-setting-title" value={noteView} options={[["last", "As last used"], ["edit", "Edit"], ["split", "Split"], ["preview", "Preview"]]} onChange={changeNoteView} />
        </section>

        <section className="shortcut-setting" aria-labelledby="week-setting-title">
          <div>
            <h2 id="week-setting-title">Week starts on</h2>
            <p>The first day of the Week calendar on this computer.</p>
          </div>
          <Choice labelledBy="week-setting-title" value={firstDay} options={[[1, "Monday"], [0, "Sunday"]]} onChange={changeFirstDay} />
        </section>

        <section className="shortcut-setting" aria-labelledby="day-setting-title">
          <div>
            <h2 id="day-setting-title">Length of a day</h2>
            <p>The calendar shows planned time against it.</p>
          </div>
          <Choice labelledBy="day-setting-title" value={dayHours} options={DAY_HOURS.map((hours) => [hours, `${hours} hours`] as const)} onChange={changeDayHours} />
        </section>

        <section className="shortcut-setting" aria-labelledby="tray-click-setting-title">
          <div>
            <h2 id="tray-click-setting-title">A click on the tray icon opens</h2>
            <p>Right-click the icon for both. Some Linux desktops always show the menu.</p>
          </div>
          <Choice
            labelledBy="tray-click-setting-title"
            value={clickOpensPlanner ? "planner" : "tasks"}
            options={[["tasks", "Tasks"], ["planner", "Planner"]]}
            disabled={clickOpensPlanner === null}
            onChange={(value) => changeClickOpensPlanner(value === "planner")}
          />
        </section>

        <section className="shortcut-setting" aria-labelledby="tray-setting-title">
          <div>
            <h2 id="tray-setting-title">Tasks in the tray menu</h2>
            <p>Shows overdue and today's tasks. Choose how often they are updated.</p>
          </div>
          <Choice
            labelledBy="tray-setting-title"
            value={trayRefresh ?? 5}
            options={[[0, "Do not show"], [1, "Update every minute"], [5, "Update every 5 minutes"], [15, "Update every 15 minutes"], [30, "Update every 30 minutes"]]}
            disabled={trayRefresh === null}
            onChange={changeTrayRefresh}
          />
        </section>

        <section className="shortcut-setting" aria-labelledby="reminder-setting-title">
          <div>
            <h2 id="reminder-setting-title">Reminders</h2>
            <p>Shows a card when a reminder comes due while Buddy is running. If OpenTodo in your browser also notifies you, you will hear of it twice.</p>
          </div>
          <label className="settings-check">
            <input
              type="checkbox"
              checked={remindersOn ?? true}
              disabled={remindersOn === null}
              onChange={(event) => changeReminders(event.currentTarget.checked)}
            />
            Show reminders on this computer
          </label>
        </section>

        <section className="shortcut-setting" aria-labelledby="timer-setting-title">
          <div>
            <h2 id="timer-setting-title">Running timer</h2>
            <p>Shows the timed task beside the tray icon. Windows and Linux show it in the icon's tooltip.</p>
          </div>
          <label className="settings-check">
            <input
              type="checkbox"
              checked={timerInTray ?? true}
              disabled={timerInTray === null}
              onChange={(event) => changeTimerInTray(event.currentTarget.checked)}
            />
            Show beside the icon
          </label>
        </section>

        <section className="shortcut-setting" aria-labelledby="search-setting-title">
          <div>
            <h2 id="search-setting-title">Search</h2>
            <p>Task search shows open tasks. Completed ones can be included.</p>
          </div>
          <label className="settings-check">
            <input
              type="checkbox"
              checked={showCompleted ?? false}
              disabled={showCompleted === null}
              onChange={(event) => changeShowCompleted(event.currentTarget.checked)}
            />
            Show completed tasks
          </label>
        </section>

        <section className="shortcut-setting" aria-labelledby="update-setting-title">
          <div>
            <h2 id="update-setting-title">New versions</h2>
            <p>You have Buddy {update?.current ?? "…"}. Once a day Buddy asks GitHub whether a newer release exists, without sending your token, server, or tasks.</p>
          </div>
          <div className="update-control">
            <label className="settings-check">
              <input
                type="checkbox"
                checked={update?.enabled ?? true}
                disabled={!update || checking}
                onChange={(event) => askForUpdate("set_update_check", { enabled: event.currentTarget.checked })}
              />
              Check for new versions
            </label>
            <div className="settings-actions">
              {update?.available ? (
                <>
                  {update.canInstall && (
                    <button type="button" disabled={installing} onClick={installUpdate}>{installing ? "Installing…" : `Install ${update.available} and restart`}</button>
                  )}
                  <button type="button" disabled={installing} onClick={() => void invoke("open_update_page").catch(() => setMessage("Could not open the download page."))}>{update.canInstall ? "Download page" : `Download ${update.available}`}</button>
                </>
              ) : (
                <button type="button" disabled={!update?.enabled || checking} onClick={() => askForUpdate("check_for_update")}>Check now</button>
              )}
            </div>
          </div>
        </section>

        <section className="shortcut-setting" aria-labelledby="help-setting-title">
          <div>
            <h2 id="help-setting-title">Help and feedback</h2>
            <p>Opens GitHub in your browser. A report starts with the Buddy version and your system filled in; you see everything before sending it.</p>
          </div>
          <div className="settings-actions help-actions">
            <button type="button" onClick={() => openHelp("problem")}>Report a problem</button>
            <button type="button" onClick={() => openHelp("idea")}>Suggest a feature</button>
            <button type="button" onClick={() => openHelp("guide")}>User guide</button>
            <button type="button" onClick={showWhatsNew}>What's new</button>
          </div>
        </section>

        <section className="shortcut-setting" aria-labelledby="support-setting-title">
          <div>
            <h2 id="support-setting-title">Support Buddy</h2>
            <p>Buddy is free and open source. If it helps your day, you can buy me a coffee. This supports Buddy's author, not OpenTodo.</p>
          </div>
          <div className="settings-actions">
            <button type="button" onClick={() => openHelp("support")}>Buy me a coffee</button>
          </div>
        </section>

        <p className="preferences-status" role="status" aria-live="polite">{message}</p>
        <footer className="preferences-footer">Shortcuts must include {modifierHint}. {IS_MAC || IS_LINUX ? "Conflicting system shortcuts cannot be registered." : "Windows keeps many Windows key combinations for itself, and those cannot be used."} Buddy needs an internet connection to preview and add tasks.</footer>
      </section>
    </main>
  );
}
