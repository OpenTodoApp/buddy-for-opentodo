import { invoke } from "@tauri-apps/api/core";
import type { Reader, Saver } from "./noteDrafts";
import type { NoteReader } from "./noteEmbeds";

/** Writes a note's text, guarded by the version that was read. */
export const saveNoteText: Saver = (noteId, text, version) => invoke("save_note", { noteId, text, version });
export const readNoteAgain: Reader = (noteId) => invoke("read_note", { noteId });
/** A note shown inside another, without becoming the one shown. */
export const peekNote: NoteReader = (noteId) => invoke("peek_note", { noteId });
