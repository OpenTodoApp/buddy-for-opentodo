export type Digest = {
  available: boolean;
  encryption: boolean;
  enabled: boolean;
  weekday: number;
  hour: number;
  timeZone: string;
  nextSendAt: number | null;
  lastOutcome: string | null;
};

/** OpenTodo counts the week from Sunday as 0. */
export const WEEKDAYS: readonly (readonly [string, string])[] = [
  ["0", "Sunday"], ["1", "Monday"], ["2", "Tuesday"], ["3", "Wednesday"], ["4", "Thursday"], ["5", "Friday"], ["6", "Saturday"],
];

export const HOURS: readonly (readonly [string, string])[] = Array.from({ length: 24 }, (_, hour) => [String(hour), `${String(hour).padStart(2, "0")}:00`] as const);

/** One line on why a digest cannot be used, or null when it can. */
export function unavailable(digest: Digest): string | null {
  if (digest.encryption) return "Accounts with end-to-end encryption have no weekly digest.";
  if (!digest.available) return "This server cannot send e-mail, so there is no weekly digest.";
  return null;
}

const OUTCOMES: Record<string, string> = {
  sent: "sent",
  skipped: "skipped, the mail server kept failing",
  encrypted_account: "not sent, the account is encrypted",
  rate_limited: "held back by a rate limit",
};

export function outcomeText(outcome: string | null): string {
  return outcome ? (OUTCOMES[outcome] ?? outcome.replaceAll("_", " ")) : "";
}
