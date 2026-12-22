export type Page = "planner" | "settings" | "account";

/**
 * Where Settings and Account were opened from, which is where leaving them goes.
 * "direct" is the tray, or anything else outside this window: leaving closes it.
 */
export type SettingsOrigin = "quickAdd" | "planner" | "plannerWindow" | "direct";

/** The origin after moving from one page to another inside the window. */
export function originOnMove(origin: SettingsOrigin, from: Page | null, to: Page | null): SettingsOrigin {
  if (to !== "settings" && to !== "account") return origin;
  if (from === null) return "quickAdd";
  // Between Settings and Account the first origin still holds.
  return from === "planner" ? "planner" : origin;
}

/** The origin when a page is asked for from outside the window. */
export function originOnRequest(fromPlannerWindow: boolean): SettingsOrigin {
  return fromPlannerWindow ? "plannerWindow" : "direct";
}

/** The name on the back button; null when there is nothing to go back to. */
export function backName(origin: SettingsOrigin, account: boolean, connected: boolean): string | null {
  if (account && connected) return "Settings";
  if (origin === "direct") return null;
  return origin === "quickAdd" || account ? "Quick Add" : "Planner";
}
