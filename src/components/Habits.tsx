import { forwardRef, useCallback, useEffect, useImperativeHandle, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { invoke } from "@tauri-apps/api/core";
import { formatDay } from "./TaskProperties";
import { amountText, boardDays, boardTiles, daysText, groupHabits, habitColor, habitStatus, habitsShown, stateName, type Habit, type HabitBoard, type HabitSettings } from "./habitsModel";
import { HabitForm, HabitPage, type Entry } from "./HabitPage";

export type HabitsHandle = {
  /** Whether the key was used. */
  handle: (event: KeyboardEvent) => boolean;
  /** Closes the card of a habit; false when none was open. */
  cancel: () => boolean;
};

type Props = {
  /** Changes whenever the Planner reads again. */
  stamp: unknown;
  projects: ReadonlySet<string>;
  narrowed: boolean;
  inDefault: boolean;
  actions: ReactNode;
  alert: ReactNode;
  onChanged: () => void;
  onMessage: (text: string, failed?: boolean) => void;
};

export const Habits = forwardRef<HabitsHandle, Props>(function Habits({ stamp, projects, narrowed, inDefault, actions, alert, onChanged, onMessage }, ref) {
  const [board, setBoard] = useState<HabitBoard | null>(null);
  const [error, setError] = useState("");
  const [selected, setSelected] = useState<string | null>(null);
  const [opened, setOpened] = useState<string | null>(null);
  const [form, setForm] = useState<{ id: string | null; initial: HabitSettings | null } | null>(null);
  const [busy, setBusy] = useState(false);
  const sequence = useRef(0);

  const read = useCallback(async () => {
    const mine = ++sequence.current;
    try {
      const next = await invoke<HabitBoard>("habit_board");
      if (mine !== sequence.current) return;
      setBoard(next);
      setError("");
    } catch (reason) {
      if (mine === sequence.current) setError(String(reason));
    }
  }, []);
  useEffect(() => void read(), [read, stamp]);

  const habits = board ? habitsShown(board.habits, projects, narrowed, inDefault) : [];
  const current = habits.find((habit) => habit.id === selected) ?? habits[0] ?? null;

  const log = async (habit: Habit, day: string, entry: Entry, said: string, note?: string) => {
    if (busy) return;
    setBusy(true);
    try {
      await invoke("log_habit_day", { habitId: habit.id, day, entry, note: note ?? null });
      onMessage(said);
    } catch (reason) {
      onMessage(String(reason), true);
    }
    await read();
    setBusy(false);
    // Today and the other lists may have changed with it.
    onChanged();
  };

  const checkIn = (habit: Habit) => {
    if (!board) return;
    if (habit.amount !== null) {
      const total = (habit.todayAmount ?? 0) + (habit.step ?? 1);
      void log(habit, board.today, { kind: "add", value: habit.step ?? 1 }, `“${habit.title}”: ${amountText(habit, total)}.`);
    } else if (habitStatus(habit, board.today, formatDay).tone === "done") {
      onMessage("Already done today. Press Enter to correct it.");
    } else void log(habit, board.today, { kind: "done" }, `Checked in “${habit.title}”.`);
  };

  useImperativeHandle(ref, () => ({
    cancel: () => {
      if (form) setForm(null);
      else if (opened !== null) setOpened(null);
      else return false;
      return true;
    },
    handle: (event) => {
      // The open card is used with Tab, Enter, and Escape.
      if (form || opened || !current) return false;
      if (event.key === "n") { setForm({ id: null, initial: null }); return true; }
      const down = event.key === "ArrowDown" || event.key === "j";
      if (down || event.key === "ArrowUp" || event.key === "k") {
        const next = habits[Math.max(0, Math.min(habits.indexOf(current) + (down ? 1 : -1), habits.length - 1))]!;
        setSelected(next.id);
        document.getElementById(`habit-${next.id}`)?.scrollIntoView({ block: "nearest" });
      } else if (event.key === "c") checkIn(current);
      else if (event.key === "t" && current.tiny) void log(current, board!.today, { kind: "tiny" }, `Tiny version of “${current.title}” counted.`);
      else if (event.key === "s" && current.amount === null) void log(current, board!.today, { kind: "skipped" }, `Skipped “${current.title}” today.`);
      else if (event.key === "a" || (event.key === "Enter" && !(event.target instanceof HTMLButtonElement))) setOpened(current.id);
      else return false;
      return true;
    },
  }));

  const tiles = board ? boardTiles(habits, board.today) : null;
  const columns = board ? boardDays(board.today) : [];
  const dayState = (habit: Habit, day: string) => habit.days.find((entry) => entry.date === day)?.state;

  const row = (habit: Habit, board: HabitBoard) => {
    const status = habitStatus(habit, board.today, formatDay);
    return (
      <li key={habit.id} id={`habit-${habit.id}`} className="habit-row" style={{ "--habit": habitColor(habit) } as CSSProperties} data-selected={habit === current || undefined} data-tone={status.tone} data-amount={habit.amount !== null || undefined} onMouseMove={() => { if (selected !== habit.id) setSelected(habit.id); }}>
        <button type="button" className="tray-check" data-priority="4" disabled={busy} aria-label={`Check in ${habit.title}`} title={habit.amount !== null ? `Add ${habit.step} (c)` : "Check in (c)"} onClick={() => checkIn(habit)}>
          <svg viewBox="0 0 20 20" aria-hidden="true"><path d={habit.amount !== null && status.tone !== "done" ? "M10 5.500v9M5.500 10h9" : "M5.5 10.5l3 3 6-6.5"} /></svg>
        </button>
        <button type="button" className="habit-title" title="Open the habit (Enter)" onClick={() => setOpened(habit.id)}>
          <span>{habit.title}</span>
          <small>{[status.text, habit.streak > 1 ? `${habit.streak}-day streak` : ""].filter(Boolean).join(" · ")}</small>
        </button>
        {habit.amount !== null ? <progress max={habit.amount} value={Math.min(habit.todayAmount ?? 0, habit.amount)} aria-label={status.text} />
          : <span className="habit-week" aria-hidden="true">{columns.map((day) => <i key={day} data-state={dayState(habit, day) ?? "none"} title={`${formatDay(day)}: ${stateName(dayState(habit, day) ?? "")}`} />)}</span>}
        {habit.tiny && habit.amount === null && status.tone !== "done" && <button type="button" className="habit-tiny" disabled={busy} title={`Tiny version: ${habit.tiny} (t)`} onClick={() => void log(habit, board.today, { kind: "tiny" }, `Tiny version of “${habit.title}” counted.`)}>Tiny</button>}
      </li>
    );
  };

  if (board && opened) {
    return (
      <main className="planner-main"><div className="planner-content">
        {alert}
        <HabitPage id={opened} today={board.today} busy={busy} log={log} onBack={() => { setOpened(null); void read(); }} onChanged={() => { void read(); onChanged(); }} onMessage={onMessage} onEdit={(initial) => setForm({ id: opened, initial })} />
        {form && <div className="planner-modal" role="dialog" aria-modal="true" aria-label="Edit habit"><div className="capture-card habit-card"><HabitForm id={form.id} initial={form.initial} onCancel={() => setForm(null)} onMessage={onMessage} onSaved={() => { setForm(null); void read(); onChanged(); }} /></div></div>}
      </div></main>
    );
  }

  return (
    <main className="planner-main">
      <div className="planner-content">
        <header className="planner-header" data-tauri-drag-region>
          <div data-tauri-drag-region>
            <h1 data-tauri-drag-region>Habits</h1>
            <p data-tauri-drag-region>{board ? `${habits.length} ${habits.length === 1 ? "habit" : "habits"}` : ""}</p>
          </div>
          <button type="button" className="habit-new" title="New habit (n)" onClick={() => setForm({ id: null, initial: null })}>New habit</button>
          {actions}
        </header>
        {alert}
        {error && <p className="planner-error" role="alert">{error} <button type="button" onClick={() => void read()}>Try again</button></p>}
        {!board ? (!error && <p className="planner-loading">Loading your habits…</p>)
          : habits.length === 0 ? (
            <div className="tray-empty planner-empty">
              <strong>No habits</strong>
              <p>Make one here, or turn a repeating task into a habit.</p>
              <button type="button" onClick={() => setForm({ id: null, initial: null })}>New habit</button>
            </div>
          ) : (
            <>
              {tiles && (
                <div className="habit-tiles">
                  <div><b>{tiles.done}/{tiles.due}</b><span>Today</span></div>
                  <div><b>{tiles.keptOf ? Math.round((tiles.kept / tiles.keptOf) * 100) : 0}%</b><span>Last 7 days</span></div>
                  <div><b>{daysText(tiles.streak)}</b><span>{tiles.streakHabit ? `Best streak: ${tiles.streakHabit}` : "Streak"}</span></div>
                </div>
              )}
              {groupHabits(habits).map((group) => (
                <section key={group.id || "anytime"} aria-label={group.name}>
                  <h3 className="habit-group">{group.name}</h3>
                  <ul className="habit-list">{group.habits.map((habit) => row(habit, board))}</ul>
                </section>
              ))}
            </>
          )}
        {board && board.graduated.length > 0 && (
          <details className="habit-graduated">
            <summary>Graduated ({board.graduated.length})</summary>
            <ul className="habit-list">
              {board.graduated.map((habit) => (
                <li key={habit.id} className="habit-row" style={{ "--habit": habitColor(habit) } as CSSProperties}>
                  <button type="button" className="habit-title" onClick={() => setOpened(habit.id)}><span>{habit.title}</span><small>Best streak {daysText(habit.bestStreak)}</small></button>
                </li>
              ))}
            </ul>
          </details>
        )}
        {board && board.more > 0 && <p className="planner-loading">{board.more} more in OpenTodo.</p>}
      </div>
      {form && !opened && <div className="planner-modal" role="dialog" aria-modal="true" aria-label="New habit"><div className="capture-card habit-card"><HabitForm id={null} initial={null} onCancel={() => setForm(null)} onMessage={onMessage} onSaved={(id) => { setForm(null); onChanged(); void read().then(() => setOpened(id)); }} /></div></div>}
    </main>
  );
});
