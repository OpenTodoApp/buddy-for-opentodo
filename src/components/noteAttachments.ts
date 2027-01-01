export const MAX_ATTACHMENTS = 10;
// OpenTodo's default per-file limit; the server enforces its own configured value.
export const MAX_ATTACHMENT_BYTES = 25 * 1024 * 1024;

export const LIMIT_MESSAGE = `Attach up to ${MAX_ATTACHMENTS} non-empty files of at most ${formatBytes(MAX_ATTACHMENT_BYTES)} each.`;

const INLINE_IMAGE_TYPES = new Set(["image/png", "image/jpeg", "image/gif", "image/webp", "image/avif"]);
const PENDING_PREFIX = "local-";
const PENDING_EMBED = /!\[(?:\\.|[^\]\\\n])*\]\(attachment:(local-[A-Za-z0-9_-]+)\)/g;

export function isInlineImage(type: string): boolean {
  return INLINE_IMAGE_TYPES.has(type);
}

/** The files that can be attached, in order, while there is room for them. */
export function fittingFiles<T extends { size: number }>(files: readonly T[], room = MAX_ATTACHMENTS): T[] {
  return files.filter((file) => file.size > 0 && file.size <= MAX_ATTACHMENT_BYTES).slice(0, Math.max(0, room));
}

/** Says which files were not attached, and why, once for each reason. */
export function failureText(failures: readonly { name: string; reason: string }[]): string {
  const byReason = new Map<string, string[]>();
  for (const { name, reason } of failures) byReason.set(reason, [...(byReason.get(reason) ?? []), name]);
  return [...byReason].map(([reason, names]) => {
    const all = names.length > 1 ? `${names.slice(0, -1).join(", ")} and ${names.at(-1)}` : names[0];
    return `${all} ${names.length > 1 ? "were" : "was"} not attached. ${reason}`;
  }).join(" ");
}

/** What a note without a title is called: its first file, without the ending. */
export function titleFromFile(name: string): string {
  return name.replace(/^(.+)\.[^.\s]+$/, "$1").trim().slice(0, 500) || "Attachment";
}

export function pendingAttachmentId(uuid: string): string {
  return `${PENDING_PREFIX}${uuid}`;
}

/** The Markdown OpenTodo uses to show a picture stored with a note. */
export function imageEmbed(name: string, id: string): string {
  const alt = name.replace(/[\r\n]+/g, " ").replace(/[\\[\]]/g, "\\$&");
  return `![${alt}](attachment:${id})`;
}

/** The text with pictures after its last line, and an empty line to write on. */
export function withPictures(text: string, embeds: readonly string[]): string {
  // What is there stays as it is, spaces and empty lines at the end included.
  const gap = text === "" || text.endsWith("\n\n") ? "" : text.endsWith("\n") ? "\n" : "\n\n";
  return `${text}${gap}${embeds.join("\n\n")}\n`;
}

export function referencedAttachmentIds(body: string): Set<string> {
  return new Set([...body.matchAll(PENDING_EMBED)].map((match) => match[1]!));
}

/**
 * The body to send: pictures already uploaded point at their server IDs, and the
 * ones still waiting are left out so the server never holds a broken reference.
 */
export function resolveEmbeds(body: string, uploaded: ReadonlyMap<string, string>): string {
  return body.split("\n").flatMap((line) => {
    let removed = false;
    const next = line.replace(PENDING_EMBED, (embed, id: string) => {
      const serverId = uploaded.get(id);
      if (serverId) return embed.replace(`attachment:${id})`, `attachment:${serverId})`);
      removed = true;
      return "";
    });
    return removed && !next.trim() ? [] : [next];
  }).join("\n");
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}
