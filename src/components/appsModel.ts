export type ConnectedApp = {
  id: string;
  kind: "app" | "ai";
  name: string;
  scope: string | null;
  allWorkspaces: boolean;
  createdAt: number | null;
  lastUsedAt: number | null;
};

/** What an AI app may do, in words. */
export function scopeText(app: ConnectedApp): string {
  if (app.kind !== "ai") return "";
  const what = app.scope === "agent" ? "Can read and change" : app.scope === "read" ? "Can read" : "AI app";
  return app.scope && !app.allWorkspaces ? `${what} some workspaces` : what;
}

/** When an app was last used, or that it never was. */
export function usedText(app: ConnectedApp, now: number = Date.now()): string {
  if (app.lastUsedAt === null) return "Never used";
  const days = Math.floor((now - app.lastUsedAt) / 86_400_000);
  if (days < 1) return "Used today";
  if (days === 1) return "Used yesterday";
  return `Used ${days} days ago`;
}
