import { invoke } from "@tauri-apps/api/core";
import { forwardRef, useCallback, useEffect, useImperativeHandle, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type ReactNode } from "react";
import type { FirstDay } from "./calendarSettings";
import {
  applied, canAdd, cleanTitle, COUNTDOWN, endOf, inPeriod, MAX_OPEN, MAX_TITLE, nearPosition, openIn, pageGroups, reversed, steppedPosition, stripGroups,
  type Objective, type ObjectiveBoard, type ObjectiveChange, type ObjectiveGroup,
} from "./objectivesModel";
import { useSectionDrag } from "./useSectionDrag";

const FULL = "Five is plenty. Finish or drop one first.";
const DONE: Record<ObjectiveChange["action"], string> = {
  add: "Objective added.",
  rename: "Objective renamed.",
  finish: "Objective done.",
  place: "Objective moved.",
  carry: "Objective carried over.",
  drop: "Objective dropped.",
  restore: "Objective brought back.",
};

type Told = {
  /** `undo` takes the change back. */
  onMessage: (text: string, extra?: { failed?: boolean; undo?: ObjectiveChange }) => void;
};

export const changeObjective = (change: ObjectiveChange) => invoke<string>("change_objective", { change, requestKey: crypto.randomUUID() });

/** The objectives of some periods, and one way to change them. */
function useObjectives(periods: readonly string[], stamp: unknown, onMessage: Told["onMessage"]) {
  const [board, setBoard] = useState<ObjectiveBoard | null>(null);
  const [error, setError] = useState("");
  const sequence = useRef(0);
  const writing = useRef(0);
  const queue = useRef<Promise<unknown>>(Promise.resolve());
  const asked = periods.join(",");

  const read = useCallback(async () => {
    const mine = ++sequence.current;
    try {
      const next = await invoke<ObjectiveBoard>("list_objectives", { periods: asked.split(",") });
      // A list read during a write would show what was there before it.
      if (mine !== sequence.current || writing.current > 0) return;
      setBoard(next);
      setError("");
    } catch (reason) {
      if (mine === sequence.current) setError(String(reason));
    }
  }, [asked]);
  useEffect(() => void read(), [read, stamp]);

  const items = board?.items ?? [];

  const latest = useRef(items);
  latest.current = items;

  /** Shows the change at once and writes in order; the read after the last puts back what was refused. */
  const change = (wanted: ObjectiveChange): Promise<string | null> => {
    const before = "id" in wanted ? latest.current.find((item) => item.id === wanted.id) : undefined;
    writing.current++;
    latest.current = applied(latest.current, wanted);
    const shown = latest.current;
    setBoard((current) => current && { ...current, items: shown });
    const written = queue.current.then(async () => {
      let id: string | null = null;
      try {
        id = await changeObjective(wanted);
        const text = wanted.action === "finish" && wanted.doneAt === 0 ? "Objective reopened." : DONE[wanted.action];
        onMessage(text, { undo: reversed(wanted, before, id) ?? undefined });
      } catch (reason) {
        onMessage(String(reason) || "Could not change the objective.", { failed: true });
      }
      writing.current--;
      if (writing.current === 0) await read();
      return id;
    });
    queue.current = written;
    return written;
  };

  return { board, items, error, read, change };
}

type Board = ReturnType<typeof useObjectives>;

/** The one-line title, counting down near its limit. */
function TitleField({ initial = "", refused = false, label, onSave, onClose }: {
  initial?: string;
  /** The text of a write that failed: it stays until Enter or Escape. */
  refused?: boolean;
  label: string;
  /** `more` when Enter was pressed, so that another can follow. */
  onSave: (title: string, more: boolean) => void;
  onClose: () => void;
}) {
  const [value, setValue] = useState(initial);
  const field = useRef<HTMLInputElement>(null);
  const over = useRef(false);
  useEffect(() => {
    field.current?.focus();
    field.current?.select();
  }, []);
  const finish = (save: boolean, more: boolean) => {
    if (over.current) return;
    const title = cleanTitle(value);
    over.current = true;
    if (save && title && (refused || title !== initial)) onSave(title, more);
    else onClose();
  };
  const left = MAX_TITLE - Array.from(value).length;
  return (
    <span className="objective-field">
      <input
        ref={field}
        value={value}
        aria-label={label}
        placeholder="One line you can finish"
        maxLength={MAX_TITLE}
        onChange={(event) => setValue(event.target.value)}
        onBlur={() => !refused && finish(true, false)}
        onKeyDown={(event) => {
          event.stopPropagation();
          if (event.nativeEvent.isComposing) return;
          if (event.key === "Enter" || event.key === "Escape") {
            event.preventDefault();
            finish(event.key === "Enter", true);
          }
        }}
      />
      {left <= COUNTDOWN && <small aria-live="polite" data-short={left <= 5 || undefined}>{left}<span className="visually-hidden"> characters left</span></small>}
    </span>
  );
}

/** The second key of "g" and a letter belongs to the Planner. */
const inChord = (event: ReactKeyboardEvent) => event.currentTarget.closest("[data-chord]") !== null;

const focusTitle = (id: string) => requestAnimationFrame(() => document.getElementById(`objective-${id}`)?.focus());

function ObjectiveRow({ item, items, group, busyWith, carry, onAsk, onEdit, onChange, drag }: {
  item: Objective;
  items: readonly Objective[];
  group: string;
  busyWith: "edit" | "drop" | null;
  carry?: ObjectiveGroup["carry"];
  onAsk: (id: string | null) => void;
  onEdit: (id: string | null) => void;
  onChange: (change: ObjectiveChange) => void;
  drag: ReturnType<typeof useSectionDrag>;
}) {
  const done = item.doneAt > 0;
  const drop = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (busyWith === "drop") drop.current?.focus();
  }, [busyWith]);
  const back = () => {
    onAsk(null);
    onEdit(null);
    focusTitle(item.id);
  };
  const step = (by: -1 | 1) => {
    const position = steppedPosition(items, item.id, by);
    if (position === null) return;
    onChange({ action: "place", id: item.id, position });
    focusTitle(item.id);
  };
  const dropIt = () => {
    // The keyboard goes on from the row beside the one that leaves.
    const row = drop.current?.closest("li");
    const next = (row?.nextElementSibling ?? row?.previousElementSibling)?.querySelector<HTMLElement>("[data-objective]");
    onAsk(null);
    onChange({ action: "drop", id: item.id });
    if (next) requestAnimationFrame(() => next.focus());
  };
  const near = drag.drag?.near?.id === item.id && nearPosition(items, drag.drag.id, item.id, drag.drag.near.after) !== null ? drag.drag.near : null;
  const full = carry !== undefined && !canAdd(items, carry.period);
  const carryIt = () => {
    if (!carry || full) return;
    onChange({ action: "carry", id: item.id, period: carry.period, position: endOf(items, carry.period) });
    focusTitle(item.id);
  };

  const onKey = (event: ReactKeyboardEvent) => {
    if (event.metaKey || event.ctrlKey || inChord(event)) return;
    if (event.altKey && (event.key === "ArrowUp" || event.key === "ArrowDown")) step(event.key === "ArrowUp" ? -1 : 1);
    else if (event.altKey) return;
    else if (event.key === " " || event.key === "c") onChange({ action: "finish", id: item.id, doneAt: done ? 0 : Date.now() });
    else if (event.key === "Enter" || event.key === "F2") onEdit(item.id);
    else if (event.key === "Delete" || event.key === "Backspace") onAsk(item.id);
    else if (event.key === "m" && carry && !done) carryIt();
    else return;
    event.preventDefault();
    event.stopPropagation();
  };

  if (busyWith === "drop") {
    return (
      <li className="objective-row" onKeyDown={(event) => {
        if (event.key !== "Escape") return;
        event.preventDefault();
        event.stopPropagation();
        back();
      }}>
        <span className="plan-confirm objective-ask" role="group" aria-label={`Drop “${item.title}”?`}>
          <span>Drop “{item.title}”?</span>
          <button type="button" ref={drop} className="plan-confirm-yes" onClick={dropIt}>Drop</button>
          <button type="button" onClick={back}>Keep</button>
        </span>
      </li>
    );
  }
  return (
    <li
      className="objective-row"
      data-done={done || undefined}
      data-objective-row={item.id}
      data-dragged={drag.drag?.id === item.id || undefined}
      data-drop-before={(near && !near.after) || undefined}
      data-drop-after={near?.after || undefined}
    >
      <button
        type="button"
        tabIndex={-1}
        className="tray-check"
        data-priority="4"
        aria-label={`${done ? "Reopen" : "Finish"} ${item.title}`}
        onClick={() => onChange({ action: "finish", id: item.id, doneAt: done ? 0 : Date.now() })}
      >
        <svg viewBox="0 0 20 20" aria-hidden="true"><path d="m5.500 10.300 3 3 6-6.500" /></svg>
      </button>
      {busyWith === "edit" ? (
        <TitleField
          initial={item.title}
          label="Objective"
          onClose={back}
          onSave={(title, more) => {
            onEdit(null);
            onChange({ action: "rename", id: item.id, title });
            if (more) focusTitle(item.id);
          }}
        />
      ) : (
        <button type="button" id={`objective-${item.id}`} className="objective-title" data-objective={group} title={item.title} {...drag.handlers(item.id)} onKeyDown={onKey} onClick={() => onEdit(item.id)}>
          {item.title}
        </button>
      )}
      {busyWith === null && (
        <span className="objective-actions">
          {carry && !done && <button type="button" tabIndex={-1} className="plan-group-action" disabled={full} title={full ? FULL : `${carry.name} (m)`} onClick={carryIt}>{carry.name}</button>}
          <button type="button" tabIndex={-1} className="objective-icon" aria-label={`Drop ${item.title}`} title="Drop (Delete)" onClick={() => onAsk(item.id)}>
            <svg viewBox="0 0 20 20" aria-hidden="true"><path d="m6 6 8 8M14 6l-8 8" /></svg>
          </button>
        </span>
      )}
    </li>
  );
}

/** One period: its objectives, a line to add one, and what the period before left open. */
function Group({ group, board }: { group: ObjectiveGroup; board: Board }) {
  const { items } = board;
  const [editing, setEditing] = useState<string | null>(null);
  const [asking, setAsking] = useState<string | null>(null);
  const [adding, setAdding] = useState<{ key: number; refused?: string } | null>(null);
  const [saving, setSaving] = useState<string | null>(null);
  const drag = useSectionDrag((id, _section, near) => {
    const position = near && nearPosition(items, id, near.id, near.after);
    if (position != null) void board.change({ action: "place", id, position });
  }, "objective-row");
  const add = useRef<HTMLButtonElement>(null);
  const shown = inPeriod(items, group.period);
  const left = group.before ? inPeriod(items, group.before.period).filter((item) => item.doneAt === 0) : [];
  const row = (item: Objective, carry: ObjectiveGroup["carry"]) => (
    <ObjectiveRow
      key={item.id}
      item={item}
      items={items}
      group={group.period}
      carry={carry}
      busyWith={editing === item.id ? "edit" : asking === item.id ? "drop" : null}
      onAsk={(id) => { setEditing(null); setAsking(id); }}
      onEdit={(id) => { setAsking(null); setEditing(id); }}
      onChange={(change) => void board.change(change)}
      drag={drag}
    />
  );
  return (
    <section className="objective-group" aria-label={`${group.name}, ${group.dates}`}>
      <h2>{group.name} <small>{group.dates}</small></h2>
      {shown.length > 0 && <ul>{shown.map((item) => row(item, group.carry))}</ul>}
      {saving !== null ? (
        <p className="objective-row objective-saving">{saving}</p>
      ) : adding ? (
        <div className="objective-row objective-new">
          <TitleField
            key={adding.key}
            initial={adding.refused}
            refused={adding.refused !== undefined}
            label={`New objective, ${group.name}`}
            onClose={() => { setAdding(null); requestAnimationFrame(() => add.current?.focus()); }}
            onSave={(title, more) => {
              setAdding(null);
              setSaving(title);
              // Enter goes on to the next one while there is room for it.
              const room = openIn(items, group.period) + 1 < MAX_OPEN;
              void board.change({ action: "add", title, period: group.period }).then((id) => {
                setSaving(null);
                if (!id) setAdding({ key: Date.now(), refused: title });
                else if (more && room) setAdding({ key: Date.now() });
                else if (more) focusTitle(id);
              });
            }}
          />
        </div>
      ) : canAdd(items, group.period) ? (
        <button type="button" ref={add} className="objective-add" data-objective-add={group.period} onClick={() => setAdding({ key: Date.now() })}>
          <svg viewBox="0 0 20 20" aria-hidden="true"><path d="M10 4.500v11M4.500 10h11" /></svg>
          Add an objective
        </button>
      ) : <p className="objective-full">{FULL}</p>}
      {left.length > 0 && (
        <div className="objective-before">
          <h3>{group.before!.name}</h3>
          <ul>{left.map((item) => row(item, { period: group.period, name: `Carry to ${group.name.toLowerCase()}` }))}</ul>
        </div>
      )}
    </section>
  );
}

/** Moves the focus among the objectives and the lines that add one. */
function walk(root: HTMLElement | null, down: boolean): boolean {
  const stops = [...(root?.querySelectorAll<HTMLElement>("[data-objective], [data-objective-add]") ?? [])];
  if (stops.length === 0) return false;
  const at = stops.indexOf(document.activeElement as HTMLElement);
  const next = stops[at < 0 ? 0 : Math.max(0, Math.min(at + (down ? 1 : -1), stops.length - 1))]!;
  next.focus();
  next.scrollIntoView({ block: "nearest" });
  return true;
}

/** The keys that work while the focus is among the objectives. */
function groupKeys(event: ReactKeyboardEvent<HTMLElement>, root: HTMLElement | null) {
  if (event.metaKey || event.ctrlKey || event.altKey || event.target instanceof HTMLInputElement || inChord(event)) return;
  const down = event.key === "ArrowDown" || event.key === "j";
  if (down || event.key === "ArrowUp" || event.key === "k") walk(root, down);
  else if (event.key === "a") (event.target as HTMLElement).closest(".objective-group")?.querySelector<HTMLElement>("[data-objective-add]")?.click();
  else return;
  event.preventDefault();
  event.stopPropagation();
}

export type ObjectivesHandle = {
  /** Whether the key was used. */
  handle: (event: KeyboardEvent) => boolean;
};

type PageProps = Told & {
  today: string;
  firstDay: FirstDay;
  /** Changes whenever the Planner reads again. */
  stamp: unknown;
  actions: ReactNode;
  alert: ReactNode;
};

/** The Objectives page of the Planner. */
export const Objectives = forwardRef<ObjectivesHandle, PageProps>(function Objectives({ today, firstDay, stamp, actions, alert, onMessage }, ref) {
  const groups = useMemo(() => pageGroups(today, firstDay), [today, firstDay]);
  const periods = groups.flatMap((group) => (group.before ? [group.period, group.before.period] : [group.period]));
  const board = useObjectives(periods, stamp, onMessage);
  const root = useRef<HTMLDivElement>(null);
  const now = groups.map((group) => group.period);
  const current = board.items.filter((item) => now.includes(item.period));

  useImperativeHandle(ref, () => ({
    handle: (event) => {
      const down = event.key === "ArrowDown" || event.key === "j";
      if (down || event.key === "ArrowUp" || event.key === "k") return walk(root.current, down);
      if (event.key !== "a") return false;
      const button = root.current?.querySelector<HTMLElement>(`[data-objective-add="${groups[1]!.period}"]`);
      button?.click();
      return Boolean(button);
    },
  }));

  return (
    <main className="planner-main">
      <div className="planner-content">
        <header className="planner-header" data-tauri-drag-region>
          <div data-tauri-drag-region>
            <h1 data-tauri-drag-region>Objectives</h1>
            <p data-tauri-drag-region>{current.length > 0 ? `${current.filter((item) => item.doneAt > 0).length} of ${current.length} done` : ""}</p>
          </div>
          {actions}
        </header>
        {alert}
        {board.error && <p className="planner-error" role="alert">{board.error} <button type="button" onClick={() => void board.read()}>Try again</button></p>}
        {!board.board ? (!board.error && <p className="planner-loading">Loading your objectives…</p>)
          : !board.board.supported ? (
            <div className="tray-empty planner-empty">
              <strong>This server has no objectives yet</strong>
              <p>Update OpenTodo to set a few for the week and the quarter.</p>
            </div>
          ) : (
            <div className="objective-page" ref={root} onKeyDown={(event) => groupKeys(event, root.current)}>
              {groups.map((group) => <Group key={group.period} group={group} board={board} />)}
            </div>
          )}
      </div>
    </main>
  );
});

const TASK_KEYS = new Set(["c", "y", "s", "d", "m", "L", "M", "K", "u", "p", "x", "1", "2", "3", "4", "F2", "Delete", "Backspace"]);

const CLOSED_KEY = "buddy.objectivesClosed";

/** The objectives above the Plan, which can be folded to one line. */
export const ObjectivesStrip = forwardRef<{ focus: () => boolean }, Told & { today: string; planStart: string; firstDay: FirstDay; stamp: unknown }>(
  function ObjectivesStrip({ today, planStart, firstDay, stamp, onMessage }, ref) {
    const groups = useMemo(() => stripGroups(today, planStart, firstDay), [today, planStart, firstDay]);
    const board = useObjectives(groups.map((group) => group.period), stamp, onMessage);
    const [closed, setClosed] = useState(() => localStorage.getItem(CLOSED_KEY) === "true");
    const root = useRef<HTMLElement>(null);
    const toggle = useRef<HTMLButtonElement>(null);
    useImperativeHandle(ref, () => ({
      focus: () => {
        if (!closed && walk(root.current, true)) return true;
        toggle.current?.focus();
        return toggle.current !== null;
      },
    }));
    // The Plan does not depend on them: a server without objectives shows nothing here.
    if (!board.board?.supported) return null;
    const summary = groups.map((group) => `${group.short}: ${openIn(board.items, group.period)} open`).join(" · ");
    return (
      <section
        ref={root}
        className="objective-strip"
        aria-label="Objectives"
        onKeyDown={(event) => {
          if (event.key === "Escape" && !inChord(event)) {
            // Back to the calendar.
            event.preventDefault();
            event.stopPropagation();
            (document.activeElement as HTMLElement | null)?.blur();
          } else {
            groupKeys(event, root.current);
            // The focus is here, so these must not change the task selected in the Plan.
            if (!event.metaKey && !event.ctrlKey && TASK_KEYS.has(event.key) && !inChord(event)) event.stopPropagation();
          }
        }}
      >
        <button
          type="button"
          ref={toggle}
          className="plan-group-toggle"
          aria-expanded={!closed}
          onClick={() => {
            localStorage.setItem(CLOSED_KEY, String(!closed));
            setClosed(!closed);
          }}
        >
          <svg viewBox="0 0 20 20" aria-hidden="true"><path d="M8 5.500 12.500 10 8 14.500" /></svg>
          <span>Objectives</span>
          {closed && <small>{summary}</small>}
        </button>
        {!closed && <div className="objective-columns">{groups.map((group) => <Group key={group.period} group={group} board={board} />)}</div>}
      </section>
    );
  },
);
