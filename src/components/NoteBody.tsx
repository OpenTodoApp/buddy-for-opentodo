import { Suspense, useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { FormattingBar } from "./FormattingBar";
import { MarkdownEditor } from "./LazyMarkdownEditor";
import type { MarkdownEditorHandle } from "./MarkdownEditor";
import type { NoteReader } from "./noteEmbeds";
import { draftOf, dropDraft, editDraft } from "./noteDrafts";
import { plainPreview, type NoteRow } from "./notesModel";
import type { LinkFinder } from "./slashMenu";
import { usePictures } from "./usePictures";

type Loaded = { id: string; title: string; text: string; version: string | null; locked: string | null };

const READ_AFTER_MS = 120;

/**
 * One note read in place, and written in with a click: the Journal's entry and a project's notes
 * share it, so text is edited, saved, and kept as a draft in a single way.
 */
export function NoteBody({ row, caption, editing, stamp, onEdit, onStop, keep, redraw, onOpenLink, links, readNote, label = "Note" }: {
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
  /** The accessible name of the editor. */
  label?: string;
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
          {editing && writable && <FormattingBar onChoose={(id) => handle.current?.format(id)} />}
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
                  label={label}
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
