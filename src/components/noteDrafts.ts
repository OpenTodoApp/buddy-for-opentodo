import type { FreshNote } from "./NewNoteDraft";
import type { Attachment } from "./useAttachments";

/** Note text not saved yet. In memory only, and kept when the page is left. */
export type Saved = { text: string; version: string | null };
export type Saver = (id: string, text: string, version: string) => Promise<{ applied: boolean; version: string | null }>;

/** The note as the server holds it now. */
export type Reader = (id: string) => Promise<Saved>;

export type NoteDraft = {
  body: string;
  /** The saved text the body started from, and the version that guards replacing it. */
  base: string;
  version: string;
  /** Why the last attempt to save failed. */
  problem: string;
  queue: Promise<Saved | null>;
};

export const CHANGED_ELSEWHERE = "This note changed elsewhere, so your text was not saved. Copy it, then discard it to see the other version.";

const drafts = new Map<string, NoteDraft>();

const listeners = new Set<() => void>();
const watcher = (): void => { for (const listener of listeners) listener(); };
/** Tells the listener when unsaved text or files may have appeared or gone. Gives what stops it. */
export const watchDrafts = (listener: () => void): (() => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};
/** Whether any note, shown or not, holds unsaved text or files that were not sent. */
export const anyUnsaved = (): boolean => [...drafts.keys()].some(isUnsaved) || sending.size > 0 || unsent.size > 0 || unmade.size > 0;

export const draftOf = (id: string): NoteDraft | undefined => drafts.get(id);
export const dropDraft = (id: string): void => {
  drafts.delete(id);
  watcher();
};
export const isUnsaved = (id: string): boolean => {
  const draft = drafts.get(id);
  return draft !== undefined && draft.body !== draft.base;
};

export function editDraft(id: string, note: { text: string; version: string }, body: string): void {
  const draft = drafts.get(id);
  if (draft) draft.body = body;
  else if (body !== note.text) drafts.set(id, { body, base: note.text, version: note.version, problem: "", queue: Promise.resolve(null) });
  watcher();
}

/** Writes what is unsaved, one write after another. Resolves to what was saved, if anything. */
export function saveDraft(id: string, save: Saver, read: Reader): Promise<Saved | null> {
  const draft = drafts.get(id);
  if (!draft) return Promise.resolve(null);
  draft.queue = draft.queue.then(async () => {
    if (drafts.get(id) !== draft) return null;
    const sent = draft.body;
    if (sent === draft.base) {
      drafts.delete(id);
      return null;
    }
    try {
      let result = await save(id, sent, draft.version);
      if (!result.applied) {
        // The version can change while the text does not. Only a different text is someone's work.
        const now = await read(id);
        if (now.text === sent) result = { applied: true, version: now.version };
        else if (now.text === draft.base && now.version) result = await save(id, sent, now.version);
      }
      if (!result.applied) {
        draft.problem = CHANGED_ELSEWHERE;
        return null;
      }
      draft.problem = "";
      draft.base = sent;
      // Without a new version nothing more can be replaced until the note is read again.
      if (result.version) draft.version = result.version;
      if (draft.body === sent || !result.version) drafts.delete(id);
      return { text: sent, version: result.version };
    } catch (reason) {
      draft.problem = String(reason);
      return null;
    }
  }).then((saved) => {
    watcher();
    return saved;
  });
  return draft.queue;
}

/** A file that could not be attached, kept with its key for another try. */
export type UnsentFile = { file: Attachment; reason: string };

/** Files that could not be attached, by note, and new notes that could not be created, by key. */
const unsent = new Map<string, UnsentFile[]>();
const unmade = new Map<string, FreshNote>();
/** What is being sent: notes by ID, and drafts by key. */
const sending = new Map<string, number>();
/** Goes up when the account goes, so that no file is sent to, or shown with, another one. */
let account = 0;

export const filesAccount = (): number => account;
export function forgetFiles(): void {
  account += 1;
  unsent.clear();
  unmade.clear();
  watcher();
}

export const isSending = (key: string): boolean => sending.has(key);
/** Counts as unsaved until the work is done, whichever page is shown. */
export async function whileSending<T>(key: string, work: () => Promise<T>): Promise<T> {
  sending.set(key, (sending.get(key) ?? 0) + 1);
  watcher();
  try {
    return await work();
  } finally {
    const left = sending.get(key)! - 1;
    if (left > 0) sending.set(key, left);
    else sending.delete(key);
    watcher();
  }
}

/** The notes with files that were not sent. */
export const unsentNotes = (): string[] => [...unsent.keys()];
export const unsentFiles = (noteId: string): readonly UnsentFile[] => unsent.get(noteId) ?? [];
export function keepUnsent(noteId: string, files: readonly UnsentFile[], since: number): void {
  if (since !== account || files.length === 0) return;
  unsent.set(noteId, [...unsentFiles(noteId), ...files]);
  watcher();
}
/** Hands the files over, to be sent again or dropped. */
export function takeUnsent(noteId: string): Attachment[] {
  const files = unsentFiles(noteId).map((item) => item.file);
  unsent.delete(noteId);
  watcher();
  return files;
}

export const unmadeNotes = (): FreshNote[] => [...unmade.values()];
export const unmadeNote = (key: string): FreshNote | undefined => unmade.get(key);
export function keepUnmade(draft: FreshNote, since: number): void {
  if (since !== account) return;
  unmade.set(draft.key, draft);
  watcher();
}
export function dropUnmade(key: string): void {
  unmade.delete(key);
  watcher();
}
/** Gives up a new note. False while it is being created, which cannot be taken back. */
export function discardFresh(key: string): boolean {
  if (isSending(key)) return false;
  dropUnmade(key);
  return true;
}
