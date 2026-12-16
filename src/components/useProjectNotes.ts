import { invoke } from "@tauri-apps/api/core";
import { useCallback, useEffect, useRef, useState } from "react";
import { draftOf, saveDraft } from "./noteDrafts";
import { readNoteAgain, saveNoteText } from "./noteIo";
import { projectNotes, type NoteRow } from "./notesModel";

/**
 * The notes filed in one project, read when the project is opened and held in memory only.
 * `stamp` changes whenever the Planner reads again.
 */
export function useProjectNotes(projectId: string | null, stamp: unknown) {
  const [rows, setRows] = useState<NoteRow[] | null>(null);
  const [error, setError] = useState("");
  const latest = useRef(0);

  const read = useCallback(async () => {
    if (!projectId) {
      setRows(null);
      return;
    }
    const mine = ++latest.current;
    try {
      const all = await invoke<{ notes: NoteRow[] }>("list_notes");
      if (mine !== latest.current) return;
      setRows(projectNotes(all.notes, projectId));
      setError("");
    } catch (reason) {
      if (mine === latest.current) setError(typeof reason === "string" ? reason : "Could not read the notes.");
    }
  }, [projectId]);

  // Another project starts empty, so notes of the one left are never shown under it.
  useEffect(() => setRows(null), [projectId]);
  useEffect(() => void read(), [read, stamp]);

  /** Saves what was written in a note, and gives what was saved, if anything. */
  const keep = useCallback((id: string) => {
    if (!draftOf(id)) return Promise.resolve(null);
    return saveDraft(id, saveNoteText, readNoteAgain).then((saved) => {
      if (saved) setRows((all) => all && all.map((row) => (row.id === id ? { ...row, excerpt: saved.text.slice(0, 300) } : row)));
      return saved;
    });
  }, []);

  return { rows, error, reload: read, keep };
}
