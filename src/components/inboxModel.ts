export type Inbox = {
  available: boolean;
  address: string | null;
  enabled: boolean;
  allowlist: string[];
  hourlyLimit: number | null;
};

/** The allowed senders as typed, one per line, without blanks. */
export function allowlistLines(text: string): string[] {
  return text.split(/[\n,;]+/).map((line) => line.trim()).filter(Boolean);
}

export function allowlistText(list: string[]): string {
  return list.join("\n");
}

export function sameList(a: string[], b: string[]): boolean {
  return a.length === b.length && a.every((entry, index) => entry.toLowerCase() === b[index].toLowerCase());
}
