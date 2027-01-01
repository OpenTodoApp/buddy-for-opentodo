import { forwardRef, Suspense, useCallback, useEffect, useImperativeHandle, useReducer, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { invoke } from "@tauri-apps/api/core";
import { dayLabel } from "./calendarModel";
import { DailyCalendar } from "./DailyCalendar";
import { Drawing } from "./LazyDrawing";
import { MarkdownEditor } from "./LazyMarkdownEditor";
import type { MarkdownEditorHandle } from "./MarkdownEditor";
import { findNoteLinks } from "./noteLinks";
import { peekNote, readNoteAgain, saveNoteText } from "./noteIo";
import { anyUnsaved, discardFresh, draftOf, dropDraft, dropUnmade, editDraft, filesAccount, isSending, isUnsaved, keepUnmade, keepUnsent, saveDraft, takeUnsent, unmadeNote, unmadeNotes, unsentFiles, unsentNotes, watchDrafts, whileSending } from "./noteDrafts";
import { makeNote, placePictures, sendFiles, type FilesToSend } from "./noteFiles";
import { FormattingBar } from "./FormattingBar";
import { Journal, type JournalHandle } from "./Journal";
import type { CaptureSuggestions } from "./captureSuggestions";
import { NoteFiling } from "./NoteFiling";
import { freshTitle, NewNoteDraft, type FreshNote } from "./NewNoteDraft";
import { NoteListTools } from "./NoteListTools";
import { HistoryList } from "./HistoryList";
import { NoteMenu } from "./NoteMenu";
import { readNoteView } from "./noteSettings";
import { NoteTitle } from "./NoteTitle";
import { dayOf, drawingName, DRAWING_SUFFIX, filterNotes, internalLink, noteFilters, noteGroups, notesShown, plainPreview, withDrawing, type NoteRow } from "./notesModel";
import { NotesWeek, type WeekActions } from "./NotesWeek";
import { MOD_KEY } from "./platform";
import { failureText, fittingFiles, LIMIT_MESSAGE, MAX_ATTACHMENTS } from "./noteAttachments";
import { AttachButton } from "./AttachmentControls";
import { readDropped, readEach, waitingFile } from "./useAttachments";
import { usePictures } from "./usePictures";

export type NotesHandle = {
  /** Whether the key was used. */
  handle: (event: KeyboardEvent) => boolean;
  openInWeb: () => void;
  save: () => void;
  /** An open drawing takes every key. */
  drawing: () => boolean;
};

type Note = { id: string; title: string; text: string; version: string | null; locked: string | null };

type StoredFile = { id: string; name: string; size: number; drawing: boolean };

/** The drawing being edited; `replaces` is the stored one it started from. */
type Sketch = { noteId: string; name: string; saveAs: string; picture: Blob | null; replaces: string | null; key: string };

const MODES = [
  { id: "edit", name: "Edit", key: "e" },
  { id: "split", name: "Split", key: "s" },
  { id: "preview", name: "Preview", key: "p" },
] as const;
type Mode = (typeof MODES)[number]["id"];

type Props = {
  /** Changes whenever the Planner reads again. */
  stamp: unknown;
  projects: ReadonlySet<string>;
  /** The projects and labels of the workspace shown. */
  suggestions: CaptureSuggestions | null;
  /** The workspace shown, or none to show every note. */
  workspace: string | null;
  inDefault: boolean;
  actions: ReactNode;
  alert: ReactNode;
  onMessage: (text: string, failed?: boolean) => void;
  /** The week under the calendar; none where the workspace has no calendar. */
  week: WeekActions | null;
  /** Asks for the tasks of a day's week, or for none. */
  onWeek: (day: string | null) => void;
  pinned: boolean;
  /** Unsaved text holds the window open. */
  onUnsaved: (unsaved: boolean) => void;
  /** A note to show on arrival, asked for from elsewhere. */
  initial: { id: string } | null;
  onOpenTask: (id: string) => void;
  onOpenProject: (id: string) => void;
};

/** Moving through the list quickly does not read every note on the way. */
const READ_AFTER_MS = 150;
const CALENDAR_KEY = "buddy.notesCalendar";
const MODE_KEY = "buddy.noteMode";
const VIEW_KEY = "buddy.notesView";

/** Where files go: an existing note, or the one being named. */
type FileTarget = { note: string } | { draft: string };

const save = saveNoteText;
const readAgain = readNoteAgain;
const peek = peekNote;

/** Where a list, a note, and the calendar do not fit side by side; the same width as in styles.css. */
const NARROW = "(max-width: 1079px)";

function useNarrow(): boolean {
  return useSyncExternalStore((changed) => {
    const media = window.matchMedia(NARROW);
    media.addEventListener("change", changed);
    return () => media.removeEventListener("change", changed);
  }, () => window.matchMedia(NARROW).matches);
}

function localDay(): string {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
}

export const Notes = forwardRef<NotesHandle, Props>(function Notes({ stamp, projects, suggestions, workspace, inDefault, actions, alert, onMessage, week, onWeek, pinned, onUnsaved, initial, onOpenTask, onOpenProject }, ref) {
  const [list, setList] = useState<{ notes: NoteRow[]; more: number } | null>(null);
  const [error, setError] = useState("");
  const [removingFile, setRemovingFile] = useState<string | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [note, setNote] = useState<Note | null>(null);
  const [problem, setProblem] = useState("");
  const editor = useRef<MarkdownEditorHandle | null>(null);
  const preview = useRef<MarkdownEditorHandle | null>(null);
  const [chosenMode, setChosenMode] = useState<Mode>(() => {
    const fixed = readNoteView();
    return MODES.find((item) => item.id === (fixed === "last" ? localStorage.getItem(MODE_KEY) : fixed))?.id ?? "preview";
  });
  /** Whether the next editor takes the keyboard: only after asking to write. */
  const focusEditor = useRef(false);
  const cursorAtEnd = useRef(false);
  const [, redrawDrafts] = useReducer((count: number) => count + 1, 0);
  useEffect(() => watchDrafts(redrawDrafts), []);
  const [files, setFiles] = useState<{ noteId: string; list: StoredFile[] } | null>(null);
  const [sketch, setSketch] = useState<Sketch | null>(null);
  const reading = useRef<HTMLElement>(null);
  const sequence = useRef(0);
  const [calendarKept, setCalendarKept] = useState(() => localStorage.getItem(CALENDAR_KEY) !== "hidden");
  /** On a narrow list the calendar takes the list's place, so it opens only on request. */
  const [calendarAsked, setCalendarAsked] = useState(false);
  const narrow = useNarrow();
  /** A day without a note, asked for in the calendar. */
  const [emptyDay, setEmptyDay] = useState<string | null>(null);
  /** The notes as a list with one open, or as the Journal of days. */
  const [view, setView] = useState<"list" | "journal">(() => (localStorage.getItem(VIEW_KEY) === "journal" ? "journal" : "list"));
  /** The day the Journal's keys act on. */
  const [journalDay, setJournalDay] = useState(localDay);
  const journal = useRef<JournalHandle | null>(null);
  const overList = narrow && view === "list";
  const calendar = overList ? calendarAsked : calendarKept;
  const making = useRef<string | null>(null);

  const read = useCallback(async () => {
    const mine = ++sequence.current;
    try {
      const next = await invoke<{ notes: NoteRow[]; more: number }>("list_notes");
      if (mine !== sequence.current) return;
      setList(next);
      setError("");
    } catch (reason) {
      if (mine === sequence.current) setError(String(reason));
    }
  }, []);
  useEffect(() => void read(), [read, stamp]);

  const [filter, setFilter] = useState("all");
  const projectList = suggestions?.projects ?? [];
  const labelList = suggestions?.labels ?? [];
  /** A note being named, not created yet. */
  const [fresh, setFresh] = useState<FreshNote | null>(null);
  /** The key of the draft on screen, and of the one being created. */
  const drafting = useRef<string | null>(null);
  drafting.current = fresh?.key ?? null;
  // One that could not be created is kept as it is now, for when it is left.
  useEffect(() => {
    if (fresh && unmadeNote(fresh.key)) keepUnmade(fresh, filesAccount());
  }, [fresh]);
  // A new note and its files do not move to another account.
  const account = filesAccount();
  useEffect(() => setFresh(null), [account]);
  /** The notes made here, by the key of their draft, for files still being read when it was created. */
  const made = useRef(new Map<string, Promise<string | null>>());
  /** The note just moved to the Trash, until it is brought back or another action. */
  const [trashed, setTrashed] = useState<{ id: string; title: string; taskId?: string; shelved?: boolean } | null>(null);
  const inWorkspace = list ? notesShown(list.notes, projects, workspace, inDefault) : [];
  const notes = filterNotes(inWorkspace, filter);
  const current = emptyDay || view === "journal" ? null : notes.find((item) => item.id === selected) ?? notes[0] ?? null;
  // The web's daily note carries its day; the note the daily shortcut fills is named after it.
  // Shelved notes are out of the Journal too, as they are out of every list.
  const unshelved = inWorkspace.filter((item) => !item.shelved);
  const daily = new Map((view === "journal" ? unshelved : notes).flatMap((item) => { const found = dayOf(item); return found ? [[found, item.id] as const] : []; }));
  const shownText = note && note.id === current?.id ? draftOf(note.id)?.body ?? note.text : "";
  const pictures = usePictures(shownText);
  /** The notes, tasks, and projects that link to the open note, read when it opens. */
  const [references, setReferences] = useState<{ kind: "note" | "task" | "project"; id: string; title: string; line: string }[]>([]);
  const referencedId = current?.id;
  const openReference = (item: { kind: string; id: string }) => {
    if (item.kind === "task") void invoke("reach_task", { taskId: item.id }).then(() => onOpenTask(item.id)).catch((reason) => onMessage(String(reason), true));
    else if (item.kind === "project") onOpenProject(item.id);
    else select(item.id);
  };
  useEffect(() => {
    setReferences([]);
    if (!referencedId) return;
    let stale = false;
    void invoke<{ kind: "note" | "task" | "project"; id: string; title: string; line: string }[]>("note_references", { noteId: referencedId })
      .then((found) => { if (!stale) setReferences(found); })
      .catch(() => undefined);
    return () => { stale = true; };
  }, [referencedId, stamp]);

  useEffect(() => {
    if (!current) return setNote(null);
    let stale = false;
    const wait = setTimeout(() => {
      void invoke<Note>("read_note", { noteId: current.id })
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
  }, [current?.id, list]);

  /** Saves what was written in a note, and gives what was saved, if anything. */
  const keep = useCallback((id: string) => {
    if (!draftOf(id)) return Promise.resolve(null);
    return saveDraft(id, save, readAgain).then((saved) => {
      if (saved) {
        setNote((open) => (open?.id === id ? { ...open, text: saved.text, version: saved.version } : open));
        setList((all) => all && { ...all, notes: all.notes.map((item) => (item.id === id ? { ...item, excerpt: saved.text.slice(0, 300) } : item)) });
      }
      redrawDrafts();
      return saved;
    });
  }, []);

  // Leaving a note, or the page, saves it.
  useEffect(() => {
    const id = current?.id;
    return id ? () => void keep(id) : undefined;
  }, [current?.id, keep]);

  const readFiles = useCallback(async (noteId: string) => {
    try {
      setFiles({ noteId, list: await invoke<StoredFile[]>("note_attachments", { noteId }) });
    } catch {
      // A server with attachments turned off has none to list.
      setFiles(null);
    }
  }, []);
  useEffect(() => {
    if (!current) return;
    const wait = setTimeout(() => void readFiles(current.id), READ_AFTER_MS);
    return () => clearTimeout(wait);
  }, [current?.id, list === null, readFiles]);

  /** What the steps after an upload find on screen, which may have changed meanwhile. */
  const onScreen = useRef<{ id: string | null; writing: boolean }>({ id: null, writing: false });
  // What is still under way once the page is left finds nothing on screen.
  useEffect(() => () => {
    onScreen.current = { id: null, writing: false };
    drafting.current = null;
  }, []);
  /** One placing after another, so that two uploads to a note do not replace each other's text. */
  const placing = useRef<Promise<unknown>>(Promise.resolve());

  /** Uploads under way, and whether one of them told of a problem. */
  const uploads = useRef({ running: 0, problem: false });

  const attachFiles = (noteId: string, waiting: FilesToSend, limited: boolean, since = filesAccount()) => whileSending(noteId, async () => {
    uploads.current.running += 1;
    try {
      const { attached, problems } = await uploadFiles(noteId, waiting, limited, since);
      if (problems.length > 0) {
        uploads.current.problem = true;
        onMessage(problems.join(" "), true);
      } else if (attached > 0 && !uploads.current.problem) onMessage(attached === 1 ? "File attached." : "Files attached.");
    } finally {
      uploads.current.running -= 1;
      if (uploads.current.running === 0) uploads.current.problem = false;
    }
  });

  const uploadFiles = async (noteId: string, waiting: FilesToSend, limited: boolean, since: number): Promise<{ attached: number; problems: string[] }> => {
    const sent = await sendFiles(waiting, since, ({ file, name, key }, bytes) => invoke<string>("attach_note_file", bytes, {
      headers: {
        "x-note-id": noteId,
        "x-file-name": encodeURIComponent(name),
        "x-content-type": file.type || "application/octet-stream",
        "x-idempotency-key": key,
      },
    }));
    if (!sent) return { attached: 0, problems: [] };
    const { attached, unread, embeds, failures } = sent;
    const problems = limited || unread > 0 ? [`Some files were not attached. ${LIMIT_MESSAGE}`] : [];
    if (failures.length > 0) {
      keepUnsent(noteId, failures, since);
      problems.push(failureText(failures.map(({ file, reason }) => ({ name: file.name, reason }))));
    }
    if (embeds.length > 0) {
      const placed = placing.current.then(() => placePictures(noteId, embeds, {
        writing: () => (onScreen.current.id === noteId && onScreen.current.writing ? editor.current : null),
        keep,
        read: async (id) => {
          const found = await invoke<Note>("read_note", { noteId: id });
          // Reading a note makes its links the ones that open, so the one on screen is read again.
          const shownId = onScreen.current.id;
          if (shownId && shownId !== id) void readAgain(shownId).catch(() => undefined);
          return found;
        },
      }));
      placing.current = placed.catch(() => undefined);
      await placed.then(
        (put) => { if (!put) problems.push("Attached, but not put in the text, because this note cannot be edited here."); },
        (reason) => problems.push(`Attached, but not put in the text. ${String(reason)}`),
      );
    }
    if (attached > 0 && onScreen.current.id === noteId) await readFiles(noteId);
    return { attached, problems };
  };

  const fileTarget: FileTarget | null = fresh ? { draft: fresh.key } : current ? { note: current.id } : null;

  /** Files chosen, pasted, or dropped: they wait with a new note, or go to an existing one. */
  const takeFiles = async (files: readonly File[], failed = 0, target = fileTarget) => {
    if (!target) return;
    // A draft may have become a note, or gone away, while its files were read.
    const noteId = "note" in target ? target.note : await made.current.get(target.draft);
    const draft = !noteId && "draft" in target ? target.draft : null;
    // Left before it could be created, it still takes them.
    const left = draft && drafting.current !== draft ? unmadeNote(draft) : undefined;
    if (draft && drafting.current !== draft && !left) return onMessage("The files were not attached, because the new note was discarded.", true);
    const waiting = fittingFiles(files, MAX_ATTACHMENTS - (draft ? (left ?? fresh)?.files.length ?? 0 : 0)).map(waitingFile);
    const limited = failed > 0 || waiting.length < files.length;
    if (noteId) return void attachFiles(noteId, waiting, limited);
    if (left) keepUnmade({ ...left, files: [...left.files, ...waiting] }, filesAccount());
    else if (waiting.length > 0) setFresh((open) => (open?.key === draft ? { ...open, files: [...open.files, ...waiting] } : open));
    if (limited) onMessage(`Some files were not attached. ${LIMIT_MESSAGE}`, true);
  };
  /** A new note on its way takes no more files, as its Attach button says; those dropped or pasted are told. */
  const refuseFiles = () => {
    if (!fresh || !isSending(fresh.key)) return false;
    onMessage("The note is being created. Attach the files once it is there.", true);
    return true;
  };
  const takeDropped = async (event: Event) => {
    if (!fileTarget || refuseFiles()) return;
    // An existing note gets each file before the next one is read.
    if ("note" in fileTarget) return attachFiles(fileTarget.note, readEach(event, waitingFile), false);
    // Reading takes a moment, and another note may be open by then.
    const { files, failed } = await readDropped(event);
    await takeFilesRef.current.takeFiles(files, failed, fileTarget);
  };
  const takeFilesRef = useRef({ takeFiles, takeDropped, refuseFiles });
  takeFilesRef.current = { takeFiles, takeDropped, refuseFiles };

  const takesFiles = view === "list" && sketch === null && fileTarget !== null;
  useEffect(() => {
    if (!takesFiles) return;
    // A dialog over the note, such as a task, takes its own files.
    const covered = () => document.querySelector("[aria-modal=true]") !== null;
    const pasted = (event: ClipboardEvent) => {
      const files = [...(event.clipboardData?.files ?? [])];
      if (files.length === 0 || covered() || (event.target instanceof Element && event.target.closest("dialog, [role=dialog]"))) return;
      // Text copied from an office program brings a picture of itself along; the text is what was meant.
      if (["text/plain", "text/html"].every((type) => event.clipboardData?.getData(type).trim())) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      if (!takeFilesRef.current.refuseFiles()) void takeFilesRef.current.takeFiles(files);
    };
    const dropped = (event: Event) => {
      if (!covered()) void takeFilesRef.current.takeDropped(event);
    };
    window.addEventListener("paste", pasted, true);
    window.addEventListener("buddy-for-opentodo-files", dropped);
    return () => {
      window.removeEventListener("paste", pasted, true);
      window.removeEventListener("buddy-for-opentodo-files", dropped);
    };
  }, [takesFiles]);

  const unsaved = sketch !== null || Boolean(fresh && freshTitle(fresh)) || (view === "journal" ? anyUnsaved() : current !== null && (isUnsaved(current.id) || isSending(current.id) || unsentFiles(current.id).length > 0));
  useEffect(() => {
    onUnsaved(unsaved);
    void invoke("set_capture_pinned", { pinned: pinned || unsaved }).catch(() => undefined);
  }, [onUnsaved, pinned, unsaved]);
  const pinnedRef = useRef(pinned);
  pinnedRef.current = pinned;
  useEffect(() => () => {
    onUnsaved(false);
    if (!pinnedRef.current) void invoke("set_capture_pinned", { pinned: false }).catch(() => undefined);
  }, [onUnsaved]);

  const weekDay = view === "journal" ? journalDay : emptyDay ?? (current && dayOf(current)) ?? localDay();
  // Moving through daily notes quickly reads one week, not each on the way.
  useEffect(() => {
    const wait = setTimeout(() => onWeek(calendar && week ? weekDay : null), READ_AFTER_MS * 2);
    return () => clearTimeout(wait);
  }, [calendar, weekDay, Boolean(week)]);

  const newNote = () => {
    setTrashed(null);
    setEmptyDay(null);
    // It starts where the filter is looking, so that it stays in the list.
    const id = filter.slice(2);
    setFresh({ title: "", projectId: filter.startsWith("p:") ? id : null, labels: filter.startsWith("l:") ? [id] : [], files: [], key: crypto.randomUUID() });
  };

  /** Back to a new note that could not be created. Its key stays, so that only one is made. */
  const openUnmade = (draft: FreshNote) => {
    setTrashed(null);
    setEmptyDay(null);
    setFresh(draft);
  };

  const createNote = async (draft: FreshNote) => {
    if (isSending(draft.key)) return;
    const since = filesAccount();
    await whileSending(draft.key, () => sendNote(draft, since)).catch((reason) => onMessage(String(reason), true));
  };

  const sendNote = async (draft: FreshNote, since: number) => {
    const title = freshTitle(draft);
    const adding = makeNote(draft, since, () => invoke<string>("add_note", { title, projectId: draft.projectId, labels: draft.labels, idempotencyKey: draft.key }));
    made.current.set(draft.key, adding.catch(() => null));
    const id = await adding;
    await read();
    // It is there even when the list could not be read again, and so are files that still wait.
    setList((all) => (!all || all.notes.some((item) => item.id === id) ? all : {
      ...all,
      notes: [{ id, title, excerpt: "", projectId: draft.projectId, workspaceId: null, labels: draft.labels, createdAt: Date.now(), day: null, shelved: false }, ...all.notes],
    }));
    if (draft.files.length > 0) {
      await attachFiles(id, draft.files, false, since);
      // The list shows the text with its pictures, and the note is read again with them.
      await read();
    }
    // Another note chosen meanwhile stays on screen.
    if (drafting.current !== draft.key) return;
    if (!filterNotes([{ ...draft, id } as unknown as NoteRow], filter).length) setFilter("all");
    select(id);
    if (draft.files.length > 0) {
      void readFiles(id);
      // Writing goes on under the pictures.
      cursorAtEnd.current = true;
    }
    chooseMode("edit", true);
  };

  const rename = (id: string, title: string) => {
    void invoke("rename_note", { noteId: id, title })
      .then(() => {
        setNote((open) => (open?.id === id ? { ...open, title } : open));
        setList((all) => all && { ...all, notes: all.notes.map((item) => (item.id === id ? { ...item, title } : item)) });
      })
      .catch((reason) => onMessage(String(reason), true));
  };

  const fileAs = (id: string, projectId: string | null, labels: string[]) => {
    void invoke("file_note", { noteId: id, projectId, labels })
      .then(() => setList((all) => all && { ...all, notes: all.notes.map((item) => (item.id === id ? { ...item, projectId, labels } : item)) }))
      .catch((reason) => onMessage(String(reason), true));
  };

  /** Takes a note off the list and shows its neighbour, so the reading goes on. */
  const leave = (id: string) => {
    const at = notes.findIndex((item) => item.id === id);
    const next = notes[at + 1] ?? notes[at - 1];
    setList((all) => all && { ...all, notes: all.notes.filter((item) => item.id !== id) });
    if (next) select(next.id);
    else setSelected(null);
  };

  /** Clears a note away, or brings it back. The row stays; only the filters tell. */
  const shelve = async (row: NoteRow, shelved: boolean, undoing = false) => {
    try {
      await invoke("shelve_note", { noteId: row.id, shelved });
      const at = notes.findIndex((item) => item.id === row.id);
      const next = notes[at + 1] ?? notes[at - 1];
      setList((all) => all && { ...all, notes: all.notes.map((item) => (item.id === row.id ? { ...item, shelved } : item)) });
      if (undoing) {
        setTrashed(null);
        setFilter("all");
        select(row.id);
        return;
      }
      if (shelved) setTrashed({ id: row.id, title: row.title, shelved: true });
      else {
        onMessage("Brought back to the Notes list.");
        // The Shelved filter has nothing left to show.
        if (filter === "shelved" && !notes.some((item) => item.shelved && item.id !== row.id)) setFilter("all");
      }
      if (next) select(next.id);
      else setSelected(null);
    } catch (reason) {
      onMessage(String(reason), true);
    }
  };


  /** What would be lost with a note, and has to be settled before it goes. */
  const heldBy = (id: string) => (
    isUnsaved(id) ? "Save or discard the note's text first."
      : isSending(id) ? "Wait until its files are attached."
        : unsentFiles(id).length > 0 ? "Attach or discard its files first." : ""
  );

  const trash = async (row: NoteRow) => {
    await saveDraft(row.id, save, readAgain);
    const held = heldBy(row.id);
    if (held) return onMessage(held, true);
    try {
      await invoke("trash_note", { noteId: row.id });
      dropDraft(row.id);
      setTrashed({ id: row.id, title: row.title });
      leave(row.id);
    } catch (reason) {
      onMessage(String(reason), true);
    }
  };

  const toTask = async (row: NoteRow) => {
    await saveDraft(row.id, save, readAgain);
    const held = heldBy(row.id);
    if (held) return onMessage(held, true);
    try {
      const taskId = crypto.randomUUID();
      await invoke("note_to_task", { noteId: row.id, taskId });
      dropDraft(row.id);
      setTrashed({ id: row.id, title: row.title, taskId });
      leave(row.id);
    } catch (reason) {
      onMessage(String(reason), true);
    }
  };

  const restore = async (id: string, taskId?: string) => {
    try {
      await invoke(taskId ? "undo_note_to_task" : "restore_note", { noteId: id });
      setTrashed(null);
      await read();
      select(id);
    } catch (reason) {
      onMessage(String(reason), true);
    }
  };

  const removeFile = async (noteId: string, attachmentId: string) => {
    try {
      await invoke("remove_note_file", { noteId, attachmentId });
      onMessage("File removed. Text that mentions it stays.");
      await readFiles(noteId);
    } catch (reason) {
      onMessage(String(reason), true);
    }
    setRemovingFile(null);
  };

  const openInWeb = () => {
    if (current) void invoke("open_note_in_pwa", { noteId: current.id }).catch((reason) => onMessage(String(reason), true));
  };

  const select = (id: string) => {
    // A fixed way of opening applies to each note; "as last used" keeps the choice.
    const fixed = readNoteView();
    if (fixed !== "last" && id !== selected) {
      focusEditor.current = false;
      setChosenMode(fixed);
    }
    cursorAtEnd.current = false;
    setFresh(null);
    setEmptyDay(null);
    setSelected(id);
    reading.current?.scrollTo(0, 0);
    document.getElementById(`note-${id}`)?.scrollIntoView({ block: "nearest" });
  };

  const arrived = useRef<object | null>(null);
  useEffect(() => {
    if (!initial || !list || arrived.current === initial) return;
    arrived.current = initial;
    // A filter must not hide what was asked for.
    setFilter("all");
    if (list.notes.some((item) => item.id === initial.id)) select(initial.id);
    else onMessage("That note is not in this list.");
  });

  const chooseDay = (day: string) => {
    if (view === "journal") return setJournalDay(day);
    const id = daily.get(day);
    if (id) select(id);
    else setEmptyDay(day);
  };

  const chooseView = (next: "list" | "journal") => {
    if (next === view) return;
    // Leaving a note saves what was written in it.
    if (current) keep(current.id);
    localStorage.setItem(VIEW_KEY, next);
    setFresh(null);
    setEmptyDay(null);
    if (next === "journal") setJournalDay(localDay());
    setView(next);
  };

  /** Makes the note of a day, the one the daily note shortcut fills, so that both write one note. */
  const createDaily = async (day: string): Promise<string | null> => {
    if (workspace !== null && !inDefault) {
      onMessage("The note of a day is written in your default workspace. Switch to it to write one.", true);
      return null;
    }
    if (making.current === day) return null;
    making.current = day;
    try {
      // OpenTodo's own note of the day; a server before that route gets the note named after it.
      const id = await invoke<string | null>("make_daily_note", { day })
        ?? await invoke<string>("add_note", { title: `Daily · ${day}`, projectId: null, labels: [], idempotencyKey: crypto.randomUUID() });
      await read();
      return id;
    } catch (reason) {
      onMessage(String(reason), true);
      return null;
    } finally {
      making.current = null;
    }
  };

  const toggleCalendar = () => {
    if (overList) return setCalendarAsked(!calendar);
    localStorage.setItem(CALENDAR_KEY, calendar ? "hidden" : "shown");
    setCalendarKept(!calendar);
  };

  /** Makes the note of a day in OpenTodo and opens it here; a server without the route gets the web page. */
  const writeDay = (day: string) => {
    if (making.current === day) return;
    making.current = day;
    invoke<string | null>("make_daily_note", { day })
      .then(async (id) => {
        if (!id) return invoke("open_daily_note", { day });
        await read();
        select(id);
        chooseMode("edit", true);
      })
      .catch((reason) => onMessage(String(reason), true))
      .finally(() => { making.current = null; });
  };

  const openLink = (link: string) => {
    const inside = internalLink(link);
    if (!inside) void invoke("open_note_link", { link }).catch((reason) => onMessage(String(reason), true));
    else if (inside.kind === "task") void invoke("reach_task", { taskId: inside.id }).then(() => onOpenTask(inside.id)).catch((reason) => onMessage(String(reason), true));
    else if (inside.kind === "project") onOpenProject(inside.id);
    else if (notes.some((item) => item.id === inside.id)) {
      chooseView("list");
      select(inside.id);
    } else onMessage("That note is not in this list.");
  };

  const findLinks = (query: string) => findNoteLinks(query, suggestions?.projects ?? [], list?.notes ?? [], selected);

  const chooseMode = (next: Mode, focus = next !== "preview") => {
    focusEditor.current = focus;
    localStorage.setItem(MODE_KEY, next);
    setChosenMode(next);
    if (focus && next === chosenMode) editor.current?.focus();
  };

  // Enter on a note: write in it, with the cursor after the last line. Esc goes back to the list.
  const editNote = () => {
    cursorAtEnd.current = true;
    const mode = chosenMode === "preview" ? "edit" : chosenMode;
    if (mode === chosenMode && editor.current) {
      focusEditor.current = true;
      editor.current.focusEnd();
    } else chooseMode(mode, true);
  };

  const discard = (id: string) => {
    dropDraft(id);
    redrawDrafts();
    void invoke<Note>("read_note", { noteId: id }).then(setNote).catch((reason) => setProblem(String(reason)));
  };

  const openDrawing = async (noteId: string, file: StoredFile | null) => {
    try {
      const picture = file && new Blob([await invoke<ArrayBuffer>("attachment_picture", { attachmentId: file.id })], { type: "image/png" });
      const saveAs = drawingName(new Date());
      setSketch({ noteId, name: file?.name ?? saveAs, saveAs, picture, replaces: file?.id ?? null, key: crypto.randomUUID() });
    } catch (reason) {
      onMessage(String(reason), true);
    }
  };

  /** Stores the drawing, puts it in the text, and only then removes the one it replaces. */
  const storeDrawing = async (open: Sketch, png: Blob) => {
    const { noteId } = open;
    await saveDraft(noteId, save, readAgain);
    const waiting = draftOf(noteId);
    if (waiting) throw `Save the note's text first. ${waiting.problem}`;
    const name = open.saveAs;
    const bytes = new Uint8Array(await png.arrayBuffer());
    const content = Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", bytes)).slice(0, 8), (byte) => byte.toString(16).padStart(2, "0")).join("");
    const attached = await invoke<string>("save_note_drawing", bytes, {
      headers: { "x-note-id": noteId, "x-file-name": encodeURIComponent(name), "x-idempotency-key": `${open.key}-${content}` },
    });
    const fresh = await invoke<Note>("read_note", { noteId });
    const text = withDrawing(fresh.text, name, attached, open.replaces);
    if (text !== fresh.text) {
      if (fresh.locked || !fresh.version) throw `The drawing is attached, but the text could not be changed. ${fresh.locked ?? ""}`;
      const written = await save(noteId, text, fresh.version);
      if (!written.applied) throw "The drawing is attached, but the note changed meanwhile. Save again to put it in the text.";
      setNote({ ...fresh, text, version: written.version });
    }
    // Never remove a file the text still points at.
    if (open.replaces && !text.includes(`attachment:${open.replaces}`)) {
      await invoke("remove_note_drawing", { noteId, attachmentId: open.replaces })
        .catch((reason) => onMessage(`Saved. The previous version stays attached: ${String(reason)}`, true));
    }
    void readFiles(noteId);
  };

  useImperativeHandle(ref, () => ({
    openInWeb,
    drawing: () => sketch !== null,
    save: () => {
      if (current) keep(current.id);
    },
    handle: (event) => {
      // A focused button keeps its own Enter and Space.
      // The row of the open note is no exception: Enter there writes in the note.
      const onOpenRow = event.target instanceof HTMLButtonElement && event.target.id === `note-${current?.id}`;
      // In the Journal, a button keeps Enter only inside the days; the calendar and the switches do not.
      const ownButton = view === "journal" ? event.target instanceof Element && event.target.closest(".notes-journal") !== null : !(event.key === "Enter" && onOpenRow);
      if ((event.key === "Enter" || event.key === " ") && event.target instanceof HTMLButtonElement && ownButton) return false;
      if (event.key === "c") toggleCalendar();
      else if (event.key === "n" && !event.metaKey && !event.ctrlKey && !event.altKey) newNote();
      else if (event.key === "v" && !event.metaKey && !event.ctrlKey) chooseView(view === "list" ? "journal" : "list");
      else if (view === "journal") return journal.current?.handle(event) ?? false;
      else if (event.key === "t") chooseDay(localDay());
      else if (event.key === "Enter" && emptyDay) writeDay(emptyDay);
      else if (event.key === "Enter" && writable && !event.metaKey && !event.ctrlKey && !(event.target instanceof HTMLAnchorElement || event.target instanceof HTMLInputElement || event.target instanceof HTMLTextAreaElement)) editNote();
      else if (current && MODES.some((item) => item.key === event.key)) chooseMode(MODES.find((item) => item.key === event.key)!.id);
      else return move(event);
      return true;
    },
  }));

  const hint = (does: string, ...names: string[]) => (
    <span>{names.map((text) => <kbd key={text}>{text}</kbd>)} {does}</span>
  );

  const move = (event: KeyboardEvent): boolean => {
      if (!current) {
        if (!emptyDay || !notes[0] || !["j", "k", "ArrowDown", "ArrowUp"].includes(event.key)) return false;
        focusEditor.current = false;
        cursorAtEnd.current = false;
        select(notes[0].id);
        return true;
      }
      const down = event.key === "ArrowDown" || event.key === "j";
      if (down || event.key === "ArrowUp" || event.key === "k") {
        // Moving along the list must not pull the cursor into the next note's text.
        focusEditor.current = false;
        cursorAtEnd.current = false;
        select(notes[Math.max(0, Math.min(notes.indexOf(current) + (down ? 1 : -1), notes.length - 1))]!.id);
      } else if (event.key === " ") {
        reading.current?.scrollBy({ top: (event.shiftKey ? -0.8 : 0.8) * reading.current.clientHeight });
      } else return false;
      return true;
  };

  const shown = note && note.id === current?.id ? note : null;
  const draft = shown ? draftOf(shown.id) : undefined;
  const writable = Boolean(shown && !shown.locked && shown.version);
  const mode: Mode = writable || draft ? chosenMode : "preview";
  onScreen.current = { id: fresh || emptyDay ? null : current?.id ?? null, writing: writable && mode !== "preview" && !sketch };
  const attached = files && files.noteId === current?.id ? files.list : [];
  const openPicture = (id: string) => {
    const file = attached.find((item) => item.id === id && item.drawing);
    if (file && shown && writable) void openDrawing(shown.id, file);
  };

  const pane = (kind: "edit" | "preview" | "source", handle: typeof editor) => shown && (
    <Suspense fallback={null}>
      <MarkdownEditor
        key={`${shown.id}:${kind}`}
        handle={handle}
        resolveImage={pictures.resolve}
        pictures={pictures.version}
        onOpenLink={openLink}
        links={findLinks}
        readNote={peek}
        onOpenPicture={openPicture}
        shortcuts={kind !== "preview"}
        actions={kind === "preview" ? [] : [{ name: "Drawing", icon: "drawing", run: () => void openDrawing(shown.id, null) }]}
        value={shownText}
        // Unsaved text is the editor's own; anything else shows what was last read.
        follow={kind === "preview" || !draft}
        source={kind === "source"}
        readOnly={kind === "preview"}
        autoFocus={kind !== "preview" && focusEditor.current}
        cursorAtEnd={cursorAtEnd.current}
        label={kind === "preview" ? "Note preview" : "Note text"}
        onChange={(body) => {
          if (kind === "preview" || !shown.version) return;
          editDraft(shown.id, { text: shown.text, version: shown.version }, body);
          redrawDrafts();
        }}
        onSave={() => keep(shown.id)}
        onEscape={kind === "preview" ? undefined : () => keep(shown.id)}
        onBlur={kind === "preview" ? undefined : () => keep(shown.id)}
      />
    </Suspense>
  );

  return (
    <main className="planner-main notes-main">
      <header className="planner-header" data-tauri-drag-region>
        <div data-tauri-drag-region>
          <h1 data-tauri-drag-region>Notes</h1>
          <p data-tauri-drag-region>{list ? `${notes.length} ${notes.length === 1 ? "note" : "notes"}` : ""}</p>
        </div>
        <div className="notes-views" role="group" aria-label="Show notes as">
          <button type="button" aria-pressed={view === "list"} title="A list with one note open (v)" onClick={(event) => { chooseView("list"); event.currentTarget.blur(); }}>List</button>
          <button type="button" aria-pressed={view === "journal"} title="Your days one after another (v)" onClick={(event) => { chooseView("journal"); event.currentTarget.blur(); }}>Journal</button>
        </div>
        <button type="button" className="notes-calendar-toggle" aria-pressed={calendar} title="Daily notes calendar (c)" onClick={toggleCalendar}>Calendar</button>
        {actions}
      </header>
      {alert}
      {error && <p className="planner-error" role="alert">{error} <button type="button" onClick={() => void read()}>Try again</button></p>}
      {!list ? (!error && <p className="planner-loading">Loading your notes…</p>) : view === "journal" ? (
          <div className="notes-panes" data-view="journal" data-calendar={calendar || undefined}>
            <Journal
              ref={journal}
              rows={unshelved}
              today={localDay()}
              day={journalDay}
              onDay={setJournalDay}
              stamp={stamp}
              onCreate={createDaily}
              keep={keep}
              redraw={redrawDrafts}
              onOpenLink={openLink}
              links={findLinks}
              readNote={peek}
            />
            {calendar && <DailyCalendar today={localDay()} chosen={journalDay} written={new Set(daily.keys())} onChoose={setJournalDay}>
              {week && <NotesWeek day={weekDay} today={localDay()} week={week} />}
            </DailyCalendar>}
          </div>
        ) : (
          <div className="notes-panes" data-calendar={calendar || undefined}>
            <div className="notes-column">
            <NoteListTools
              filter={filter}
              filters={noteFilters(inWorkspace, projectList, labelList, filter)}
              suggestions={suggestions}
              onFilter={setFilter}
              onNew={newNote}
            />
            {trashed && (
              <p className="note-trashed" role="status">
                <span title={trashed.title || "Untitled"}>{trashed.shelved ? "Shelved." : trashed.taskId ? "Turned into a task." : "Moved to the Trash."}</span>
                {trashed.taskId && <button type="button" onClick={() => onOpenTask(trashed.taskId!)}>Open</button>}
                <button type="button" onClick={() => void (trashed.shelved ? shelve({ id: trashed.id, title: trashed.title } as NoteRow, false, true) : restore(trashed.id, trashed.taskId))}>Undo</button>
              </p>
            )}
            {unmadeNotes().filter((item) => item.key !== fresh?.key && !isSending(item.key)).map((item) => (
              <p className="note-trashed" role="alert" key={item.key}>
                <span title={freshTitle(item)}>“{freshTitle(item)}” was not created.</span>
                <button type="button" onClick={() => openUnmade(item)}>Open</button>
                <button type="button" onClick={() => dropUnmade(item.key)}>Discard</button>
              </p>
            ))}
            {unsentNotes().filter((id) => (id === current?.id ? !shown && problem : !list.notes.some((item) => item.id === id))).map((id) => {
              // Deleted elsewhere, such a note cannot be opened to settle its files.
              const reason = id === current?.id ? problem : "The note is no longer in the list.";
              const text = failureText(unsentFiles(id).map(({ file }) => ({ name: file.name, reason })));
              return (
                <p className="note-trashed" role="alert" key={id}>
                  <span title={text}>{text}</span>
                  <button type="button" onClick={() => void takeUnsent(id)}>Discard</button>
                </p>
              );
            })}
            <nav className="notes-list" aria-label="Notes">
              {noteGroups(notes, new Date()).map((group) => (
                <section key={group.name}>
                  <h2>{group.name}</h2>
                  {group.notes.map((item) => (
                    <button type="button" key={item.id} id={`note-${item.id}`} aria-current={item.id === current?.id ? "true" : undefined} onClick={() => select(item.id)}>
                      <strong>{item.title || "Untitled"}</strong>
                      <small>{plainPreview(item.excerpt) || "Empty"}</small>
                    </button>
                  ))}
                </section>
              ))}
              {notes.length === 0 && <p>{filter === "all" ? "No notes yet." : "No notes with this filter."}</p>}
              {list.more > 0 && <p>{list.more} older notes in OpenTodo.</p>}
            </nav>
            </div>
            <article className="notes-reading" ref={reading} aria-label="Note">
              {problem && <p className="planner-error" role="alert">{problem}</p>}
              {fresh && (
                <NewNoteDraft
                  key={fresh.key}
                  draft={fresh}
                  suggestions={suggestions}
                  elsewhere={workspace !== null && !inDefault}
                  busy={isSending(fresh.key)}
                  onFiles={(files) => void takeFiles(files)}
                  onChange={setFresh}
                  onCreate={() => void createNote(fresh)}
                  onDiscard={() => {
                    if (discardFresh(fresh.key)) setFresh(null);
                  }}
                />
              )}
              {emptyDay && !fresh && (
                <div className="tray-empty">
                  <strong>No daily note for {dayLabel(emptyDay, { weekday: "long", month: "long", day: "numeric" })}</strong>
                  <p>It is made with your template, as OpenTodo makes it.</p>
                  <button type="button" onClick={() => writeDay(emptyDay)}>Create it and write (Enter)</button>
                </div>
              )}
              {shown && !emptyDay && !fresh && (
                <>
                  <div className="notes-bar">
                    <div className="notes-modes" role="group" aria-label="View">
                      {MODES.map((item) => (
                        <button type="button" key={item.id} aria-pressed={mode === item.id} title={`${item.name} (${item.key})`} disabled={!writable && !draft && item.id !== "preview"} onClick={() => chooseMode(item.id)}>{item.name}</button>
                      ))}
                    </div>
                    <button type="button" className="notes-draw" disabled={!writable} onClick={() => void openDrawing(shown.id, null)}>New drawing</button>
                    <span role="status" title={unsaved ? `${MOD_KEY}S saves` : undefined}>{unsaved ? "Not saved" : ""}</span>
                  </div>
                  <NoteTitle key={`title:${shown.id}`} value={shown.title} onCommit={(title) => rename(shown.id, title)} />
                  <div className="notes-meta">
                    {current && <NoteFiling note={current} suggestions={suggestions} onChange={(projectId, labels) => fileAs(current.id, projectId, labels)} />}
                    <AttachButton busy={isSending(shown.id)} onFiles={(files) => void takeFiles(files)} />
                    <button type="button" onClick={openInWeb}>Open in OpenTodo ({MOD_KEY}O)</button>
                    {current && <NoteMenu attachments={attached.length} shelved={current.shelved} onShelve={() => void shelve(current, !current.shelved)} onToTask={() => void toTask(current)} onDelete={() => void trash(current)} />}
                  </div>
                  {shown.locked && <p className="search-hint">{shown.locked}</p>}
                  {unsentFiles(shown.id).length > 0 && (
                    <p className="planner-error" role="alert">
                      {failureText(unsentFiles(shown.id).map(({ file, reason }) => ({ name: file.name, reason })))}{" "}
                      <button type="button" disabled={isSending(shown.id)} onClick={() => void attachFiles(shown.id, takeUnsent(shown.id), false)}>Try again</button>{" "}
                      <button type="button" onClick={() => void takeUnsent(shown.id)}>Discard</button>
                    </p>
                  )}
                  {mode !== "preview" && writable && <FormattingBar onChoose={(id) => editor.current?.format(id)} />}
                  {draft?.problem && (
                    <p className="planner-error" role="alert">
                      {draft.problem}{" "}
                      <button type="button" onClick={() => keep(shown.id)}>Try again</button>{" "}
                      <button type="button" onClick={() => void navigator.clipboard.writeText(draft.body)}>Copy my text</button>{" "}
                      <button type="button" onClick={() => discard(shown.id)}>Discard my changes</button>
                    </p>
                  )}
                  {mode === "split" ? (
                    <div className="notes-split">
                      <div className="notes-source">{pane("source", editor)}</div>
                      <div>{pane("preview", preview)}</div>
                    </div>
                  ) : mode === "edit" ? pane("edit", editor)
                    : shownText ? pane("preview", preview) : <p className="notes-meta">This note is empty.</p>}
                  {attached.length > 0 && (
                    <section className="notes-files" aria-label="Attachments">
                      <h3>Attachments {attached.length}</h3>
                      {attached.map((file) => (
                        <div className="notes-file" key={file.id}>
                          <button type="button" onClick={() => (file.drawing && writable ? void openDrawing(shown.id, file) : openInWeb())}>
                            <span>{file.name.endsWith(DRAWING_SUFFIX) ? file.name.slice(0, -DRAWING_SUFFIX.length) : file.name}</span>
                            <small>{file.drawing && writable ? "Edit drawing" : "Open in OpenTodo"} · {Math.max(1, Math.round(file.size / 1024))} KB</small>
                          </button>
                          {removingFile === file.id ? (
                            <span className="notes-file-ask">
                              Remove from OpenTodo?
                              <button type="button" className="notes-file-yes" onClick={() => void removeFile(shown.id, file.id)}>Remove</button>
                              <button type="button" onClick={() => setRemovingFile(null)}>Keep</button>
                            </span>
                          ) : (
                            <button type="button" className="notes-file-x" aria-label={`Remove ${file.name}`} title="Remove from the note" onClick={() => setRemovingFile(file.id)}>×</button>
                          )}
                        </div>
                      ))}
                    </section>
                  )}
                  {current && references.length > 0 && (
                    <section className="notes-references" aria-label="Linked references">
                      <h3>Linked references {references.length}</h3>
                      {references.map((item) => (
                        <button type="button" key={`${item.kind}:${item.id}`} onClick={() => openReference(item)}>
                          <span>{item.kind !== "note" && <em>{item.kind === "task" ? "Task" : "Project"}</em>}{item.title || "Untitled"}</span>
                          {item.line && <small>{item.line}</small>}
                        </button>
                      ))}
                    </section>
                  )}
                  {current && <HistoryList key={`history:${shown.id}`} entity="note" id={shown.id} />}
                </>
              )}
            </article>
            {calendar && <DailyCalendar today={localDay()} chosen={emptyDay ?? (current && dayOf(current)) ?? null} written={new Set(daily.keys())} onChoose={chooseDay}>
              {week && <NotesWeek day={weekDay} today={localDay()} week={week} />}
            </DailyCalendar>}
          </div>
        )}
      {list && (
        <footer className="cal-hints">
          {view === "journal" ? (
            <>
              {hint("Day", "←", "→")}
              {hint("Week", "↑", "↓")}
              {hint("Note", "j", "k")}
              {hint("Write, or create the note", "Enter")}
              {hint("Stop writing", "Esc")}
            </>
          ) : (
            <>
              {hint("Move", "j", "k")}
              {hint("Write", "Enter")}
              {hint("Leave", "Esc")}
              {hint("Mode", "e", "s", "p")}
            </>
          )}
          <span className="cal-space" />
          {hint(view === "journal" ? "List" : "Journal", "v")}
          {hint("New note", "n")}
          {hint("Calendar", "c")}
          {hint("Today", "t")}
          {hint("OpenTodo", MOD_KEY, "O")}
          {hint("All keys", "?")}
        </footer>
      )}
      {sketch && (
        <Suspense fallback={<div className="drawing"><p>Opening the drawing…</p></div>}>
          <Drawing name={sketch.name.slice(0, -DRAWING_SUFFIX.length)} picture={sketch.picture} onSave={(png) => storeDrawing(sketch, png)} onClose={() => setSketch(null)} />
        </Suspense>
      )}
    </main>
  );
});
