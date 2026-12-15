export type Subscription = {
  id: string;
  name: string;
  color: string;
  enabled: boolean;
  host: string;
  eventCount: number | null;
  lastSuccessAt: number | null;
  lastError: string | null;
  stoppedReason: string | null;
  warnings: string[];
};

export type Draft = { id: string | null; url: string; name: string; color: string; enabled: boolean };

export const DEFAULT_COLOR = "#3b82f6";

export function newDraft(): Draft {
  return { id: null, url: "", name: "", color: DEFAULT_COLOR, enabled: true };
}

/** An existing calendar as a draft. The address is not filled in: only a new one is sent. */
export function draftOf(feed: Subscription): Draft {
  return { id: feed.id, url: "", name: feed.name, color: feed.color, enabled: feed.enabled };
}

const ERRORS: Record<string, string> = {
  timeout: "the calendar took too long to answer",
  too_large: "the calendar is too large",
  invalid_calendar: "the address is not a calendar",
  private_target: "the address is on a private network",
};

/** Why a fetch failed, in words. */
export function errorText(code: string): string {
  const http = /^http_(\d+)$/.exec(code);
  return http ? `the server answered ${http[1]}` : (ERRORS[code] ?? code.replaceAll("_", " "));
}

/** One line on whether a calendar works. */
export function statusText(feed: Subscription): string {
  if (feed.stoppedReason) return `Stopped: ${errorText(feed.stoppedReason)}`;
  if (!feed.enabled) return "Off";
  if (feed.lastError) return `Last update failed: ${errorText(feed.lastError)}`;
  const events = feed.eventCount === null ? "" : `${feed.eventCount} ${feed.eventCount === 1 ? "event" : "events"}`;
  return feed.lastSuccessAt ? ["Up to date", events].filter(Boolean).join(" · ") : "Not fetched yet";
}

/** Whether a draft can be sent, and what is missing when it cannot. */
export function missing(draft: Draft): string | null {
  if (draft.id === null && !draft.url.trim()) return "Enter the calendar's address.";
  return null;
}
