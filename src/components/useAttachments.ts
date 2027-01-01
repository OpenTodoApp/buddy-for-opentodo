import { invoke } from "@tauri-apps/api/core";
import { useCallback, useEffect, useRef, useState } from "react";
import { fittingFiles, isInlineImage, LIMIT_MESSAGE, MAX_ATTACHMENTS, pendingAttachmentId } from "./noteAttachments";

export type Attachment = {
  id: string;
  key: string;
  file: File;
  name: string;
  /** A local preview address, for pictures only. */
  url: string | null;
  serverId?: string;
};

type DroppedFile = { id: string; name: string; size: number; type: string };
type DropDetail = { files: DroppedFile[]; rejected: number };

/** A file waiting to be uploaded; its key makes a retry store it once. */
export function waitingFile(file: File): Attachment {
  const key = crypto.randomUUID();
  return { id: pendingAttachmentId(key), key, file, name: file.name || "attachment", url: null };
}

/** Reads the files of a drop, each when it is asked for. None stands for one that could not be read. */
export async function* readEach<T>(event: Event, as: (file: File) => T): AsyncGenerator<T | null> {
  const { files, rejected } = (event as CustomEvent<DropDetail>).detail;
  for (let count = 0; count < rejected; count += 1) yield null;
  for (const { id, name, type } of files) {
    const bytes = await invoke<ArrayBuffer>("read_dropped_file", { id }).catch(() => null);
    yield bytes && as(new File([bytes], name, { type }));
  }
}

/** Reads all files of a drop, and counts the ones that could not be. */
export async function readDropped(event: Event): Promise<{ files: File[]; failed: number }> {
  const files: File[] = [];
  let failed = 0;
  for await (const file of readEach(event, (read) => read)) {
    if (file) files.push(file);
    else failed += 1;
  }
  return { files, failed };
}

type Options = {
  /** Whether this composer receives pasted and dropped files. */
  active: boolean;
  /** How many of the held files currently belong to the draft. */
  count: (attachments: readonly Attachment[]) => number;
  onAdded: (added: Attachment[]) => void;
  onProblem: (message: string) => void;
};

export function useAttachments(options: Options) {
  const [attachments, setAttachments] = useState<Attachment[]>([]);
  const attachmentsRef = useRef(attachments);
  attachmentsRef.current = attachments;
  const optionsRef = useRef(options);
  optionsRef.current = options;

  useEffect(() => () => {
    for (const attachment of attachmentsRef.current) {
      if (attachment.url) URL.revokeObjectURL(attachment.url);
    }
  }, []);

  const addFiles = useCallback((files: readonly File[]) => {
    const { count, onAdded, onProblem } = optionsRef.current;
    const accepted = fittingFiles(files, MAX_ATTACHMENTS - count(attachmentsRef.current));
    const added = accepted.map((file): Attachment => (
      { ...waitingFile(file), url: isInlineImage(file.type) ? URL.createObjectURL(file) : null }
    ));
    if (added.length > 0) {
      attachmentsRef.current = [...attachmentsRef.current, ...added];
      setAttachments(attachmentsRef.current);
      onAdded(added);
    }
    if (accepted.length < files.length) onProblem(LIMIT_MESSAGE);
  }, []);

  const remove = useCallback((id: string) => {
    attachmentsRef.current = attachmentsRef.current.filter((attachment) => attachment.id !== id);
    setAttachments(attachmentsRef.current);
  }, []);

  const clear = useCallback(() => {
    for (const attachment of attachmentsRef.current) {
      if (attachment.url) URL.revokeObjectURL(attachment.url);
    }
    attachmentsRef.current = [];
    setAttachments([]);
  }, []);

  /** Uploads the files that have no server ID yet, one at a time. */
  const upload = useCallback(async (owner: "note" | "task", ownerId: string, list: readonly Attachment[]) => {
    const uploaded: Attachment[] = [];
    const failures: string[] = [];
    for (const attachment of list) {
      if (attachment.serverId) continue;
      try {
        const serverId = await invoke<string>("upload_attachment", new Uint8Array(await attachment.file.arrayBuffer()), {
          headers: {
            "x-owner-kind": owner,
            "x-owner-id": ownerId,
            "x-file-name": encodeURIComponent(attachment.name),
            "x-content-type": attachment.file.type || "application/octet-stream",
            "x-idempotency-key": attachment.key,
          },
        });
        uploaded.push({ ...attachment, serverId });
        setAttachments((current) => current.map((candidate) =>
          candidate.id === attachment.id ? { ...candidate, serverId } : candidate));
      } catch (error) {
        failures.push(`${attachment.name}: ${typeof error === "string" ? error : "upload failed"}`);
      }
    }
    return { uploaded, failures };
  }, []);

  useEffect(() => {
    if (!options.active) return;
    const handlePaste = (event: ClipboardEvent) => {
      const files = [...(event.clipboardData?.files ?? [])];
      if (files.length === 0) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      addFiles(files);
    };
    const handleDrop = (event: Event) => {
      void readDropped(event).then(({ files, failed }) => {
        addFiles(files);
        if (failed > 0) optionsRef.current.onProblem(`Some items were not attached. ${LIMIT_MESSAGE}`);
      });
    };
    window.addEventListener("paste", handlePaste, true);
    window.addEventListener("buddy-for-opentodo-files", handleDrop);
    return () => {
      window.removeEventListener("paste", handlePaste, true);
      window.removeEventListener("buddy-for-opentodo-files", handleDrop);
    };
  }, [addFiles, options.active]);

  return { attachments, setAttachments, addFiles, remove, clear, upload };
}
