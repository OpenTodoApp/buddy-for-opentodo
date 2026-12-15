import { invoke } from "@tauri-apps/api/core";
import { useEffect, useRef, useState } from "react";
import { NoteBody } from "./NoteBody";
import { isUnsaved } from "./noteDrafts";
import type { NoteReader } from "./noteEmbeds";
import { plainPreview, type NoteRow } from "./notesModel";
import type { LinkFinder } from "./slashMenu";
import { MOD_KEY } from "./platform";

const FOLD_KEY = "buddy.projectNotesFolded";

function Icon({ path }: { path: string }) {
  return <svg viewBox="0 0 20 20" aria-hidden="true"><path d={path} /></svg>;
}

const NOTE = "M5 3h7l3 3v11H5zM12 3v3h3M7 9h6M7 12h6";

function when(createdAt: number): string {
  return createdAt ? new Date(createdAt).toLocaleDateString("en", { month: "short", day: "numeric" }) : "";
}

/** The notes of a project, as a group above its tasks: a click opens one beside the list. */
export function ProjectNotes({ rows, openId, onOpen, projectId, onAdded, onMessage }: {
  rows: NoteRow[] | null;
  openId: string | null;
  onOpen: (id: string, writing?: boolean) => void;
  projectId: string;
  /** A note was made: read the list again. */
  onAdded: () => Promise<void>;
  onMessage: (text: string, failed?: boolean) => void;
}) {
  const [folded, setFolded] = useState(() => localStorage.getItem(FOLD_KEY) === "1");
  const [naming, setNaming] = useState<string | null>(null);
  const [making, setMaking] = useState(false);
  const field = useRef<HTMLInputElement>(null);
  useEffect(() => { if (naming !== null) field.current?.focus(); }, [naming]);

  if (!rows) return null;

  const toggle = () => {
    localStorage.setItem(FOLD_KEY, folded ? "0" : "1");
    setFolded(!folded);
  };

  const create = async () => {
    const title = (naming ?? "").trim();
    if (!title || making) return;
    setMaking(true);
    try {
      const id = await invoke<string>("add_note", { title, projectId, labels: [], idempotencyKey: crypto.randomUUID() });
      setNaming(null);
      await onAdded();
      onOpen(id, true);
    } catch (reason) {
      onMessage(typeof reason === "string" ? reason : "Could not make the note.", true);
    } finally {
      setMaking(false);
    }
  };

  return (
    <section className="plan-group project-notes" aria-label="Notes of this project">
      <div className="plan-group-header">
        <button type="button" className="plan-group-toggle" aria-expanded={!folded} onClick={toggle}>
          <Icon path="M7.500 5.500 12 10l-4.500 4.500" />
          <span>Notes</span>
          <b>{rows.length}</b>
        </button>
        <button type="button" className="plan-group-action" onClick={() => { setFolded(false); setNaming(naming === null ? "" : null); }}>Add note</button>
      </div>
      {naming !== null && (
        <form className="project-note-new" onSubmit={(event) => { event.preventDefault(); void create(); }}>
          <input
            ref={field}
            value={naming}
            placeholder="Name the note"
            aria-label="Note title"
            maxLength={200}
            disabled={making}
            onChange={(event) => setNaming(event.target.value)}
            onKeyDown={(event) => { if (event.key === "Escape") { event.stopPropagation(); setNaming(null); } }}
          />
          <button type="submit" disabled={!naming.trim() || making}>Add</button>
        </form>
      )}
      {!folded && rows.length > 0 && (
        <ul className="project-note-list">
          {rows.map((row) => (
            <li key={row.id}>
              <button type="button" aria-current={openId === row.id || undefined} onClick={() => onOpen(row.id)}>
                <Icon path={NOTE} />
                <strong>{row.title || "Untitled"}</strong>
                <small>{plainPreview(row.excerpt)}</small>
                <time>{when(row.createdAt)}</time>
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

/** One note of the project, read beside the list and written in with a click. */
export function ProjectNotePanel({ row, writing, stamp, keep, redraw, onClose, onOpenInNotes, onOpenLink, links, readNote }: {
  row: NoteRow;
  /** Starts with the cursor in the text, as for a note that was just made. */
  writing: boolean;
  stamp: unknown;
  keep: (id: string) => Promise<{ text: string; version: string | null } | null>;
  redraw: () => void;
  onClose: () => void;
  onOpenInNotes: () => void;
  onOpenLink: (link: string) => void;
  links: LinkFinder;
  readNote: NoteReader;
}) {
  const [editing, setEditing] = useState(writing);
  useEffect(() => setEditing(writing), [row.id, writing]);

  // Leaving a note saves it.
  useEffect(() => () => void keep(row.id), [row.id, keep]);

  return (
    <aside
      className="project-note-pane"
      aria-label={row.title || "Note"}
      onKeyDown={(event) => {
        if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
          event.preventDefault();
          onOpenInNotes();
        } else if (event.key === "Escape" && !editing) {
          event.stopPropagation();
          onClose();
        }
      }}
    >
      <div className="project-note-bar">
        <span>{isUnsaved(row.id) ? "Saving…" : editing ? "Saved as you type" : "Click the text to write"}</span>
        <button type="button" onClick={onOpenInNotes} title={`Open in Notes (${MOD_KEY} ↵)`}>Open in Notes <kbd>{MOD_KEY}↵</kbd></button>
        <button type="button" className="project-note-close" aria-label="Close the note" onClick={onClose}>×</button>
      </div>
      <h2>{row.title || "Untitled"}</h2>
      <NoteBody
        key={row.id}
        label="Project note"
        row={row}
        caption={null}
        editing={editing}
        stamp={stamp}
        onEdit={() => setEditing(true)}
        onStop={() => setEditing(false)}
        keep={keep}
        redraw={redraw}
        onOpenLink={onOpenLink}
        links={links}
        readNote={readNote}
      />
    </aside>
  );
}
