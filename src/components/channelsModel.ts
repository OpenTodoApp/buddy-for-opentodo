export type Kind = "ntfy" | "pushover" | "gotify" | "webhook";

export type Channel = {
  id: string;
  kind: Kind;
  name: string;
  url: string;
  topic: string;
  events: string[];
  includeTitles: boolean;
  enabled: boolean;
  disabledReason: string | null;
  tokenSet: boolean;
  userKeySet: boolean;
  secretSet: boolean;
  lastOkAt: number | null;
  lastError: string | null;
};

/** What the form holds. Secrets are typed in and never filled in from the server. */
export type Draft = {
  id: string | null;
  kind: Kind;
  name: string;
  url: string;
  topic: string;
  token: string;
  userKey: string;
  events: string[];
  includeTitles: boolean;
  enabled: boolean;
  rotateSecret: boolean;
};

export const KINDS: readonly (readonly [Kind, string])[] = [
  ["ntfy", "ntfy"],
  ["pushover", "Pushover"],
  ["gotify", "Gotify"],
  ["webhook", "Signed webhook"],
];

export const EVENTS: readonly (readonly [string, string])[] = [
  ["reminder", "Reminders"],
  ["assigned", "Assigned to you"],
  ["mentioned", "Mentions"],
  ["unblocked", "Unblocked tasks"],
  ["page", "Pages"],
];

/** Which inputs a kind has, so that the form shows only those. */
export function fieldsOf(kind: Kind): { url: boolean; topic: boolean; token: boolean; userKey: boolean } {
  return {
    url: kind !== "pushover",
    topic: kind === "ntfy",
    token: kind === "pushover" || kind === "gotify" || kind === "ntfy",
    userKey: kind === "pushover",
  };
}

export function newDraft(kind: Kind = "ntfy"): Draft {
  return { id: null, kind, name: "", url: "", topic: "", token: "", userKey: "", events: ["reminder"], includeTitles: false, enabled: true, rotateSecret: false };
}

/** An existing channel as a draft: the address and topic come back, secrets stay empty. */
export function draftOf(channel: Channel): Draft {
  return { id: channel.id, kind: channel.kind, name: channel.name, url: channel.url, topic: channel.topic, token: "", userKey: "", events: channel.events, includeTitles: channel.includeTitles, enabled: channel.enabled, rotateSecret: false };
}

/** The host of an address, which is all a list needs to show. */
export function hostOf(url: string): string {
  try {
    return new URL(url).host;
  } catch {
    return "";
  }
}

export function eventsText(events: string[]): string {
  const names = events.map((event) => EVENTS.find(([key]) => key === event)?.[1] ?? event);
  return names.length === 0 ? "No events" : names.join(", ");
}

const REASONS: Record<string, string> = { too_many_failures: "turned off after 20 failed messages in a row" };

/** One line that says whether a channel works. */
export function statusText(channel: Channel): string {
  if (!channel.enabled) return `Off${channel.disabledReason ? `: ${REASONS[channel.disabledReason] ?? channel.disabledReason.replaceAll("_", " ")}` : ""}`;
  if (channel.lastError) return `Last message failed: ${channel.lastError}`;
  return channel.lastOkAt ? "Working" : "On, nothing sent yet";
}

/** Whether a draft can be sent, and what is missing when it cannot. */
export function missing(draft: Draft): string | null {
  if (!draft.name.trim()) return "Give the channel a name.";
  if (draft.events.length === 0) return "Choose at least one event.";
  if (draft.id !== null) return null;
  if (draft.kind === "ntfy" && !draft.topic.trim()) return "ntfy needs a topic.";
  if (draft.kind === "gotify" && (!draft.url.trim() || !draft.token.trim())) return "Gotify needs an address and its application token.";
  if (draft.kind === "pushover" && (!draft.token.trim() || !draft.userKey.trim())) return "Pushover needs its application token and your user key.";
  if (draft.kind === "webhook" && !draft.url.trim()) return "A webhook needs an address.";
  return null;
}
