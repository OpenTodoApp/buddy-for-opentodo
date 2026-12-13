import { forwardRef, Suspense, useEffect, useImperativeHandle, useMemo, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { addDays, dayLabel } from "./calendarModel";
import { MarkdownEditor } from "./LazyMarkdownEditor";
import type { MarkdownEditorHandle } from "./MarkdownEditor";
import type { NoteReader } from "./noteEmbeds";
import { draftOf, dropDraft, editDraft } from "./noteDrafts";
import { journalAnchor, journalFlow, nextWritten, plainPreview, type JournalItem, type NoteRow } from "./notesModel";
import type { LinkFinder } from "./slashMenu";
import { usePictures } from "./usePictures";

export type JournalHandle = {
  /** Whether the key was used. */
  handle: (event: KeyboardEvent) => boolean;
};

type Loaded = { id: string; title: string; text: string; version: string | null; locked: string | null };

type Props = {
  rows: NoteRow[];
  today: string;
  /** The day the keys act on. */
  day: string;
  onDay: (day: string) => void;
  /** Changes whenever the list of notes is read again. */
  stamp: unknown;
  /** Makes the note of a day, and gives its id. */
  onCreate: (day: string) => Promise<string | null>;
  /** Saves what was written in a note, and gives what was saved, if anything. */
  keep: (id: string) => Promise<{ text: string; version: string | null } | null>;
  /** Draws again after text was written. */
  redraw: () => void;
  onOpenLink: (link: string) => void;
  links: LinkFinder;
  readNote: NoteReader;
};

/** Days shown before "Older days"; the Journal never lists every note at once. */
const FIRST_ITEMS = 24;
const MORE_ITEMS = 24;
const READ_AFTER_MS = 120;

function ago(day: string, today: string): string {
  if (day === today) return "Today";
  const at = (value: string) => Date.UTC(Number(value.slice(0, 4)), Number(value.slice(5, 7)) - 1, Number(value.slice(8))) / 86_400_000;
  const days = at(today) - at(day);
  if (days === 1) return "Yesterday";
  if (days === -1) return "Tomorrow";
  return days > 1 ? `${days} days ago` : `In ${-days} days`;
}

export const Journal = forwardRef<JournalHandle, Props>(function Journal({ rows, today, day, onDay, stamp, onCreate, keep, redraw, onOpenLink, links, readNote }, ref) {
  const flow = useMemo(() => journalFlow(rows, today), [rows, today]);
  const [shown, setShown] = useState(FIRST_ITEMS);
  /** The note being written in. */
  const [editing, setEditing] = useState<string | null>(null);
  const scroller = useRef<HTMLElement>(null);
  const making = useRef<string | null>(null);

  const write = async (target: string) => {
    const first = flow.find((item): item is Extract<JournalItem, { kind: "day" }> => item.kind === "day" && item.day === target)?.notes[0];
    if (first) return setEditing(first.id);
    if (making.current === target) return;
    making.current = target;
    try {
      const id = await onCreate(target);
      if (id) setEditing(id);
    } finally {
      making.current = null;
    }
  };

  // The chosen day comes into view, and a day further down the page is made part of it.
  const scrolledTo = useRef("");
  useEffect(() => {
    const at = flow.findIndex((item) => (item.kind === "day" ? item.day === day : item.from <= day && day <= item.to));
    if (at >= shown) {
      setShown(at + MORE_ITEMS);
      return;
    }
    // Only a new day scrolls: text written or read again must not pull the page back.
    if (scrolledTo.current === day) return;
    scrolledTo.current = day;
    const id = journalAnchor(flow, day);
    if (id) requestAnimationFrame(() => document.getElementById(id)?.scrollIntoView({ block: "nearest" }));
  }, [day, flow, shown]);

  // Leaving a day leaves its note: what was written is saved.
  const lastEditing = useRef<string | null>(null);
  useEffect(() => {
    if (lastEditing.current && lastEditing.current !== editing) void keep(lastEditing.current);
    lastEditing.current = editing;
  }, [editing, keep]);
  useEffect(() => () => {
    if (lastEditing.current) void keep(lastEditing.current);
  }, [keep]);

  useImperativeHandle(ref, () => ({
    handle: (event) => {
      if (event.metaKey || event.ctrlKey || event.altKey) return false;
      // Notes has already left a button of the days its own Enter and Space.
      const step = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 }[event.key];
      if (event.key === "t") onDay(today);
      else if (step) onDay(addDays(day, step));
      else if (event.key === "j" || event.key === "k") {
        const next = nextWritten(flow, day, event.key === "j");
        if (next) onDay(next);
      } else if (event.key === "Enter") void write(day);
      else if (event.key === " ") scroller.current?.scrollBy({ top: (event.shiftKey ? -0.8 : 0.8) * scroller.current.clientHeight });
      else return false;
      return true;
    },
  }));

  return (
    <section className="notes-reading notes-journal" ref={scroller} aria-label="Journal">
      {flow.slice(0, shown).map((item) => item.kind === "quiet" ? (
        <p key={`quiet-${item.from}`} id={`journal-quiet-${item.from}`} className="journal-quiet" data-chosen={(item.from <= day && day <= item.to) || undefined}>
          <span>
            {item.from <= day && day <= item.to
              ? <><strong>{dayLabel(day, { weekday: "long", month: "long", day: "numeric" })}</strong> has no note. <kbd>Enter</kbd> writes it.</>
              : `${item.count} ${item.count === 1 ? "day" : "days"} without notes`}
          </span>
        </p>
      ) : (
        <section key={item.day} id={`journal-${item.day}`} className="journal-day" data-chosen={item.day === day || undefined} data-today={item.day === today || undefined} aria-label={dayLabel(item.day, { weekday: "long", month: "long", day: "numeric" })}>
          <header>
            <h2>{dayLabel(item.day, { weekday: "long", month: "long", day: "numeric" })}</h2>
            <span>{ago(item.day, today)}</span>
            {item.day === day && editing === null && <small><kbd>Enter</kbd> {item.notes.length ? "Write" : "Create"}</small>}
          </header>
          {item.notes.length === 0 ? (
            <button type="button" className="journal-empty" onClick={() => { onDay(item.day); void write(item.day); }}>
              {item.day === today ? "Write today's note" : "No note yet. Write it"}
            </button>
          ) : item.notes.map((row) => (
            <Entry
              key={row.id}
              row={row}
              caption={item.notes.length > 1 ? (row.day ? "Daily note" : "Added from anywhere") : null}
              editing={editing === row.id}
              stamp={stamp}
              onEdit={() => { onDay(item.day); setEditing(row.id); }}
              onStop={() => setEditing((now) => (now === row.id ? null : now))}
              keep={keep}
              redraw={redraw}
              onOpenLink={onOpenLink}
              links={links}
              readNote={readNote}
            />
          ))}
        </section>
      ))}
      {flow.length > shown && <button type="button" className="journal-more" onClick={() => setShown(shown + MORE_ITEMS)}>Older days</button>}
    </section>
  );
});

function Entry({ row, caption, editing, stamp, onEdit, onStop, keep, redraw, onOpenLink, links, readNote }: {
  row: NoteRow;
  caption: string | null;
  editing: boolean;
  stamp: unknown;
  onEdit: () => void;
  onStop: () => void;
  keep: (id: string) => Promise<{ text: string; version: string | null } | null>;
  redraw: () => void;
  onOpenLink: (link: string) => void;
  links: LinkFinder;
  readNote: NoteReader;
}) {
  const [note, setNote] = useState<Loaded | null>(null);
  const [problem, setProblem] = useState("");
  const handle = useRef<MarkdownEditorHandle | null>(null);

  useEffect(() => {
    let stale = false;
    const wait = setTimeout(() => {
      void invoke<Loaded>("read_note", { noteId: row.id })
        .then((found) => {
          if (stale) return;
          setNote(found);
          setProblem("");
        })
        .catch((reason) => { if (!stale) setProblem(String(reason)); });
    }, READ_AFTER_MS);
    return () => {
      stale = true;
      clearTimeout(wait);
    };
  }, [row.id, stamp]);

  const reload = () => void invoke<Loaded>("read_note", { noteId: row.id }).then(setNote).catch((reason) => setProblem(String(reason)));
  // What was saved is the note now: its version guards the next write.
  const saveNow = () => void keep(row.id).then((saved) => {
    if (!saved) return;
    if (saved.version) setNote((open) => open && { ...open, text: saved.text, version: saved.version });
    else reload();
  });
  // Writing starts from the note as it is now: the daily note shortcut may have added lines.
  const begun = useRef(false);
  useEffect(() => {
    if (editing && !begun.current && !draftOf(row.id)) reload();
    begun.current = editing;
  }, [editing]);

  const draft = draftOf(row.id);
  const text = draft?.body ?? note?.text ?? "";
  const pictures = usePictures(text);
  const writable = Boolean(note && !note.locked && note.version);

  return (
    <div className="journal-entry" data-editing={editing || undefined}>
      {caption && <small className="journal-caption">{caption}</small>}
      {problem && <p className="planner-error" role="alert">{problem}</p>}
      {!note ? (
        !problem && <p className="journal-loading">{plainPreview(row.excerpt) || "Opening…"}</p>
      ) : (
        <>
          {note.locked && <p className="search-hint">{note.locked}</p>}
          {!text.trim() && !editing ? (
            <button type="button" className="journal-empty" disabled={!writable} onClick={onEdit}>This note is empty. Write in it</button>
          ) : (
            // A click on text that is only read starts writing, as the keys do.
            <div onClick={(event) => { if (!editing && writable && !(event.target as HTMLElement).closest("a, button")) onEdit(); }}>
              <Suspense fallback={<p className="journal-loading">{plainPreview(row.excerpt)}</p>}>
                <MarkdownEditor
                  key={`${row.id}:${editing ? "edit" : "read"}`}
                  handle={handle}
                  resolveImage={pictures.resolve}
                  pictures={pictures.version}
                  onOpenLink={onOpenLink}
                  links={links}
                  readNote={readNote}
                  shortcuts={editing}
                  value={text}
                  follow={!draft}
                  readOnly={!editing || !writable}
                  autoFocus={editing}
                  cursorAtEnd
                  label="Journal entry"
                  onChange={(body) => {
                    if (!editing || !note.version) return;
                    editDraft(row.id, { text: note.text, version: note.version }, body);
                    redraw();
                  }}
                  onSave={saveNow}
                  onEscape={() => { saveNow(); onStop(); }}
                  onBlur={saveNow}
                />
              </Suspense>
            </div>
          )}
          {draft?.problem && (
            <p className="planner-error" role="alert">
              {draft.problem}{" "}
              <button type="button" onClick={saveNow}>Try again</button>{" "}
              <button type="button" onClick={() => void navigator.clipboard.writeText(draft.body)}>Copy my text</button>{" "}
              <button type="button" onClick={() => { dropDraft(row.id); redraw(); reload(); }}>Discard my changes</button>
            </p>
          )}
        </>
      )}
    </div>
  );
}
