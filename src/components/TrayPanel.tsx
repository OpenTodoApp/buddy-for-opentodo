import { invoke } from "@tauri-apps/api/core";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { displayShortcut } from "./platform";
import { IS_LINUX, MOD_KEY } from "./platform";
import { type Running, useTimerClock } from "./RunningTimer";
import { formatDay } from "./TaskProperties";
import { timeText } from "./timeFormat";
import { useTimeFormat } from "./timeFormatSync";

type Row = {
  id: string;
  title: string;
  priority: number;
  /** The day it is for, unless that is today. */
  date: string | null;
  late: boolean;
  time: string | null;
  recurring: boolean;
  project: string | null;
  projectColor: string | null;
};

type PanelData = {
  enabled: boolean;
  connected: boolean;
  locked?: boolean;
  focus: Row[];
  overdue: Row[];
  today: Row[];
  focusTotal: number;
  overdueTotal: number;
  todayTotal: number;
  /** Everything overdue or due today, the focused ones included. */
  dueTotal: number;
  updated: string | null;
  failed: boolean;
  shortcut: string;
  timer: Running | null;
};


type Action =
  | { type: "open" | "complete" | "reopen" | "startTimer" | "stopTimer"; id: string }
  | { type: "refresh" | "planner" | "quickAdd" | "openApp" | "settings" | "hide" | "quit" };

type Toast = { text: string; undo: string | null; failed?: boolean };

const PRIORITY_HUES = ["red", "orange", "blue", "slate"];
/** Long enough to see the check before the row leaves. */
const DONE_MS = 550;
const TOAST_MS = 6000;
/** The vertical padding of .tray-shell, which Linux does not have. */
const SHELL_MARGIN = IS_LINUX ? 0 : 20;

const CHECK = "M5.5 10.5l3 3 6-6.5";

function TimerCard({ timer, onOpen, onStop }: { timer: Running; onOpen: () => void; onStop: () => void }) {
  const time = useTimerClock(timer);
  return (
    <div className="tray-timer">
      <button type="button" className="tray-timer-task" onClick={onOpen}>
        <span className="tray-timer-time">{time.text}{time.left && <small> left</small>}</span>
        <span className="tray-timer-title">{timer.title}</span>
      </button>
      <button type="button" className="tray-timer-stop" aria-label="Stop timer" title="Stop timer" onClick={onStop}>
        <i aria-hidden="true" />
      </button>
    </div>
  );
}

function Icon({ path }: { path: string }) {
  return <svg viewBox="0 0 20 20" aria-hidden="true"><path d={path} /></svg>;
}

/** Every row in the order shown, which the selection counts by. */
function listed(data: PanelData | null): Row[] {
  return data ? [...data.focus, ...data.overdue, ...data.today] : [];
}

export function TrayPanel() {
  useTimeFormat();
  const cardRef = useRef<HTMLDivElement>(null);
  const [data, setData] = useState<PanelData | null>(null);
  const dataRef = useRef(data);
  // Rows being completed, then rows just completed that are still on screen.
  const [busy, setBusy] = useState<ReadonlySet<string>>(new Set());
  const [done, setDone] = useState<ReadonlySet<string>>(new Set());
  const doneRef = useRef(done);
  doneRef.current = done;
  // Completed here since the list was last read.
  const completedRef = useRef(new Set<string>());
  const [selected, setSelected] = useState(-1);
  const [toast, setToast] = useState<Toast | null>(null);

  const [update, setUpdate] = useState<string | null>(null);
  const readUpdate = useCallback(() => {
    void invoke<{ available: string | null }>("get_update_status")
      .then((status) => setUpdate(status.available))
      .catch(() => setUpdate(null));
  }, []);

  const load = useCallback(() => {
    // A row that is leaving keeps its place until its check has been seen.
    if (doneRef.current.size > 0) return;
    readUpdate();
    void invoke<PanelData>("tray_panel_data")
      .then((next) => {
        // The selection follows its task, and passes to the next one only when
        // the task was completed here.
        const before = listed(dataRef.current);
        const completed = completedRef.current;
        completedRef.current = new Set();
        dataRef.current = next;
        setData(next);
        setSelected((index) => {
          const id = before[index]?.id;
          if (id === undefined) return index;
          const moved = listed(next).findIndex((row) => row.id === id);
          return moved < 0 && completed.has(id) ? index : moved;
        });
      })
      .catch(() => setToast({ text: "Could not read your tasks.", undo: null, failed: true }));
  }, [readUpdate]);

  const run = useCallback((action: Action) => {
    return invoke<{ message: string | null; undo: string | null }>("tray_panel_action", { action });
  }, []);

  const perform = useCallback((action: Action) => {
    void run(action).catch((reason: unknown) =>
      setToast({ text: typeof reason === "string" ? reason : "That did not work.", undo: null, failed: true }));
  }, [run]);

  const complete = useCallback(async (id: string) => {
    if (busy.has(id) || doneRef.current.has(id)) return;
    setBusy((current) => new Set(current).add(id));
    doneRef.current = new Set(doneRef.current).add(id);
    setDone(doneRef.current);
    try {
      const result = await run({ type: "complete", id });
      completedRef.current.add(id);
      if (result.message) setToast({ text: result.message, undo: result.undo });
      await new Promise((resolve) => window.setTimeout(resolve, DONE_MS));
    } catch (reason) {
      setToast({ text: typeof reason === "string" ? reason : "Could not complete the task.", undo: null, failed: true });
    } finally {
      doneRef.current = new Set([...doneRef.current].filter((candidate) => candidate !== id));
      setDone(doneRef.current);
      setBusy((current) => new Set([...current].filter((candidate) => candidate !== id)));
      load();
    }
  }, [busy, load, run]);

  useEffect(() => {
    document.documentElement.classList.add("capture-mode");
    document.body.classList.add("capture-mode");
    const activate = () => {
      setSelected(-1);
      load();
    };
    activate();
    window.addEventListener("buddy-for-opentodo-activate-tray", activate);
    window.addEventListener("buddy-for-opentodo-tray-updated", load);
    return () => {
      window.removeEventListener("buddy-for-opentodo-activate-tray", activate);
      window.removeEventListener("buddy-for-opentodo-tray-updated", load);
    };
  }, [load]);

  useEffect(() => {
    if (!toast) return;
    const timer = window.setTimeout(() => setToast(null), TOAST_MS);
    return () => window.clearTimeout(timer);
  }, [toast]);

  // The window follows the height of the list.
  useLayoutEffect(() => {
    const card = cardRef.current;
    if (!card) return;
    const report = () => void invoke("tray_panel_resize", { height: card.offsetHeight + SHELL_MARGIN }).catch(() => undefined);
    report();
    const observer = new ResizeObserver(report);
    observer.observe(card);
    return () => observer.disconnect();
  }, []);

  const rows = listed(data);

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      const command = event.metaKey || event.ctrlKey;
      const row = rows[selected];
      if (event.key === "Escape") perform({ type: "hide" });
      else if (event.key === "ArrowDown" || (!command && event.key === "j")) setSelected(Math.min(selected + 1, rows.length - 1));
      else if (event.key === "ArrowUp" || (!command && event.key === "k")) setSelected(Math.max(selected - 1, 0));
      else if (event.key === "Enter" && row && !(event.target instanceof HTMLButtonElement)) perform({ type: "open", id: row.id });
      else if ((command ? event.key.toLowerCase() === "d" : event.key === "c") && row) void complete(row.id);
      else if ((command ? event.key.toLowerCase() === "t" : event.key === "y") && row) perform({ type: data?.timer?.taskId === row.id ? "stopTimer" : "startTimer", id: row.id });
      else if (command ? event.key.toLowerCase() === "n" : event.key === "q") perform({ type: "quickAdd" });
      else if (command && event.key === ",") perform({ type: "settings" });
      else return;
      event.preventDefault();
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [complete, data, perform, rows, selected]);

  useEffect(() => {
    document.getElementById(`tray-row-${selected}`)?.scrollIntoView({ block: "nearest" });
  }, [selected]);

  const due = data?.dueTotal ?? 0;

  const renderGroup = (name: string, tasks: Row[], count: number, offset: number, overdue = false) => tasks.length > 0 && (
    <section className="tray-group" aria-label={name}>
      <h2 data-overdue={overdue || undefined}>{name}<span>{count}</span></h2>
      <ul>
        {tasks.map((task, index) => (
          <li
            key={task.id}
            id={`tray-row-${offset + index}`}
            className="tray-row"
            data-selected={offset + index === selected || undefined}
            data-done={done.has(task.id) || undefined}
            data-timed={data?.timer?.taskId === task.id || undefined}
            onMouseMove={() => setSelected(offset + index)}
          >
            <button
              type="button"
              className="tray-check"
              data-hue={PRIORITY_HUES[task.priority - 1]}
              data-priority={task.priority}
              aria-label={`Complete ${task.title}`}
              title="Complete"
              disabled={busy.has(task.id)}
              onClick={() => void complete(task.id)}
            >
              <Icon path={CHECK} />
            </button>
            <button type="button" className="tray-task" onClick={() => perform({ type: "open", id: task.id })}>
              <span className="tray-title">{task.title}</span>
              <span className="tray-meta">
                {task.date ? <em data-overdue={task.late || undefined}>{formatDay(task.date)}</em> : task.time && <em>{timeText(task.time)}</em>}
                {task.recurring && <span aria-label="Repeats">↻</span>}
                {task.project && (
                  <span className="tray-project">
                    <i aria-hidden="true" style={task.projectColor?.startsWith("#") ? { background: task.projectColor } : undefined} />
                    <span>{task.project}</span>
                  </span>
                )}
              </span>
            </button>
            <button
              type="button"
              className="tray-icon-button tray-play"
              aria-label={data?.timer?.taskId === task.id ? `Stop the timer on ${task.title}` : `Start a timer on ${task.title}`}
              title={data?.timer?.taskId === task.id ? "Stop timer" : "Start timer (y)"}
              onClick={() => perform({ type: data?.timer?.taskId === task.id ? "stopTimer" : "startTimer", id: task.id })}
            >
              <Icon path={data?.timer?.taskId === task.id ? "M6.500 6.500h7v7h-7z" : "M7.500 5.500 14 10l-6.500 4.500Z"} />
            </button>
          </li>
        ))}
      </ul>
      {count > tasks.length && (
        <button type="button" className="tray-more" onClick={() => perform({ type: "openApp" })}>{count - tasks.length} more in OpenTodo</button>
      )}
    </section>
  );

  const empty = !data ? { title: "Loading…", text: "" }
    : data.locked ? { title: "Account locked", text: "Unlock it in Settings to see your tasks." }
    : !data.connected ? { title: "Not connected", text: "Connect your OpenTodo account in Settings." }
    : !data.enabled ? { title: "Task list is off", text: "Turn it on in Settings." }
    : rows.length > 0 ? null
    : data.updated ? { title: "All clear", text: "Nothing overdue and nothing left for today." }
    : data.failed ? { title: "Could not load your tasks", text: "Check your connection and try again." }
    : { title: "Loading…", text: "" };

  return (
    <div className="tray-shell" onMouseDown={(event) => { if (event.target === event.currentTarget) perform({ type: "hide" }); }}>
      <div className="tray-card" ref={cardRef}>
        <header className="tray-header">
          <div>
            <h1>{new Date().toLocaleDateString("en", { weekday: "long", month: "short", day: "numeric" })}</h1>
            <p>{due === 0 ? "No tasks due" : `${due} ${due === 1 ? "task" : "tasks"} due`}</p>
          </div>
          <button type="button" className="tray-icon-button" aria-label="Refresh tasks" title="Refresh" onClick={() => perform({ type: "refresh" })}>
            <Icon path="M15.5 8A6 6 0 1 0 16 11M15.800 4v4.200h-4.200" />
          </button>
        </header>

        {data?.timer && (
          <TimerCard
            timer={data.timer}
            onOpen={() => perform({ type: "open", id: data.timer!.taskId })}
            onStop={() => perform({ type: "stopTimer", id: data.timer!.taskId })}
          />
        )}

        <button type="button" className="tray-add" onClick={() => perform({ type: "quickAdd" })}>
          <Icon path="M10 4v12M4 10h12" />
          <span>Add a task…</span>
          {data?.shortcut && <kbd>{displayShortcut(data.shortcut)}</kbd>}
        </button>

        <div className="tray-list">
          {empty ? (
            <div className="tray-empty">
              {data?.updated && rows.length === 0 && data.enabled && <span className="tray-empty-mark"><Icon path={CHECK} /></span>}
              <strong>{empty.title}</strong>
              {empty.text && <p>{empty.text}</p>}
            </div>
          ) : data && (
            <>
              {renderGroup("Today's focus", data.focus, data.focusTotal, 0)}
              {renderGroup("Overdue", data.overdue, data.overdueTotal, data.focus.length, true)}
              {renderGroup("Today", data.today, data.todayTotal, data.focus.length + data.overdue.length)}
            </>
          )}
        </div>

        {toast && (
          <div className="tray-toast" role="status" data-failed={toast.failed || undefined}>
            <span>{toast.text}</span>
            {toast.undo && (
              <button type="button" onClick={() => { const id = toast.undo!; setToast(null); perform({ type: "reopen", id }); }}>Undo</button>
            )}
          </div>
        )}

        <footer className="tray-footer">
          <button type="button" onClick={() => perform({ type: "planner" })}>Planner</button>
          <button type="button" onClick={() => perform({ type: "openApp" })}>Open OpenTodo</button>
          {update && (
            <button type="button" className="tray-update" title={`Buddy ${update} is available. Open the download page.`} onClick={() => void invoke("open_update_page").catch(() => setToast({ text: "Could not open the download page.", undo: null, failed: true }))}>
              <i aria-hidden="true" />Update
            </button>
          )}
          <span className="tray-updated" data-failed={data?.failed || undefined}>
            {data?.updated ? (data.failed ? `Offline · ${timeText(data.updated)}` : `Updated ${timeText(data.updated)}`) : ""}
          </span>
          <button type="button" className="tray-icon-button" aria-label="Settings" title={`Settings (${MOD_KEY},)`} onClick={() => perform({ type: "settings" })}>
            <Icon path="M3.500 6h6M14 6h2.500M3.500 14h2.500M10.500 14h6M11.800 4a2 2 0 1 0 0 4 2 2 0 0 0 0-4ZM8.200 12a2 2 0 1 0 0 4 2 2 0 0 0 0-4Z" />
          </button>
          <button type="button" className="tray-icon-button" aria-label="Quit Buddy" title="Quit" onClick={() => perform({ type: "quit" })}>
            <Icon path="M10 3v7M6.200 5.600a6 6 0 1 0 7.600 0" />
          </button>
        </footer>
      </div>
    </div>
  );
}
