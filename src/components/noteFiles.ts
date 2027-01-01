import type { MarkdownEditorHandle } from "./MarkdownEditor";
import type { FreshNote } from "./NewNoteDraft";
import { imageEmbed, isInlineImage, withPictures } from "./noteAttachments.ts";
import { draftOf, dropUnmade, editDraft, filesAccount, keepUnmade, type UnsentFile } from "./noteDrafts.ts";
import type { Attachment } from "./useAttachments";

/** Creates a note. One that could not be created is kept with its files, for another try. */
export async function makeNote(draft: FreshNote, since: number, add: () => Promise<string>): Promise<string> {
  try {
    const id = await add();
    dropUnmade(draft.key);
    return id;
  } catch (reason) {
    keepUnmade(draft, since);
    throw reason;
  }
}

/** Files to attach. None stands for one that could not be read. */
export type FilesToSend = Iterable<Attachment | null> | AsyncIterable<Attachment | null>;

export type SentFiles = {
  attached: number;
  unread: number;
  /** The pictures among them, for the text. */
  embeds: string[];
  failures: UnsentFile[];
};

/**
 * Uploads files one after another, and reads each only when its turn comes, so that they are
 * not all in memory. Gives nothing once the account is another one: the rest must not go there.
 */
export async function sendFiles(files: FilesToSend, since: number, upload: (item: Attachment, bytes: Uint8Array) => Promise<string>): Promise<SentFiles | null> {
  const sent: SentFiles = { attached: 0, unread: 0, embeds: [], failures: [] };
  for await (const item of files) {
    if (!item) {
      sent.unread += 1;
      continue;
    }
    try {
      const bytes = new Uint8Array(await item.file.arrayBuffer());
      if (since !== filesAccount()) return null;
      const id = await upload(item, bytes);
      sent.attached += 1;
      if (isInlineImage(item.file.type)) sent.embeds.push(imageEmbed(item.name, id));
    } catch (reason) {
      sent.failures.push({ file: item, reason: String(reason) });
    }
  }
  return since === filesAccount() ? sent : null;
}

type Placing = {
  /** The editor, while the note is being written in. */
  writing: () => Pick<MarkdownEditorHandle, "placeLine"> | null;
  /** Saves what was written in the note. */
  keep: (noteId: string) => Promise<unknown>;
  read: (noteId: string) => Promise<{ text: string; version: string | null; locked: string | null }>;
};

/** Puts pictures in a note's text: at the cursor while it is written in, otherwise after the last line. False where the text cannot be edited. */
export async function placePictures(noteId: string, embeds: readonly string[], { writing, keep, read }: Placing): Promise<boolean> {
  for (;;) {
    const open = writing();
    if (open) {
      for (const embed of embeds) open.placeLine(embed);
      break;
    }
    await keep(noteId);
    const waiting = draftOf(noteId);
    if (waiting?.problem) throw waiting.problem;
    if (waiting) continue;
    const found = await read(noteId);
    // Writing may have begun while the note was read.
    if (draftOf(noteId) || writing()) continue;
    // A note that cannot be edited here still lists its files.
    if (found.locked || !found.version) return false;
    // As a draft, it waits its turn with what is typed from here on.
    editDraft(noteId, { text: found.text, version: found.version }, withPictures(found.text, embeds));
    break;
  }
  await keep(noteId);
  const left = draftOf(noteId);
  if (left?.problem) throw left.problem;
  return true;
}
