import { invoke } from "@tauri-apps/api/core";
import { useState } from "react";
import { Choice } from "./Choice";
import { HOURS, WEEKDAYS, outcomeText, unavailable, type Digest } from "./digestModel";

/** The weekly e-mail digest: on or off, and the day and hour OpenTodo sends it. */
export function DigestSettings() {
  const [digest, setDigest] = useState<Digest | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const run = async (command: string, args?: Record<string, unknown>) => {
    setBusy(true);
    setError("");
    try {
      setDigest(await invoke<Digest>(command, args));
    } catch (reason) {
      setError(typeof reason === "string" ? reason : "Could not reach OpenTodo.");
    } finally {
      setBusy(false);
    }
  };

  const change = (patch: Partial<Pick<Digest, "enabled" | "weekday" | "hour">>) => {
    if (!digest) return;
    void run("set_digest", { change: { enabled: digest.enabled, weekday: digest.weekday, hour: digest.hour, ...patch } });
  };

  const why = digest ? unavailable(digest) : null;
  const next = digest?.enabled && digest.nextSendAt ? new Date(digest.nextSendAt).toLocaleString(undefined, { weekday: "long", hour: "numeric", minute: "2-digit" }) : "";

  return (
    <section className="shortcut-setting digest-setting" aria-labelledby="digest-title">
      <div>
        <h2 id="digest-title">Weekly digest</h2>
        <p>OpenTodo e-mails you a summary of last week and what is coming. Choose the day and hour here; the e-mail comes from your server.</p>
        {error && <p className="capture-inline-error" role="alert">{error}</p>}
        {why && <p>{why}</p>}
        {digest && !why && (
          <>
            <label className="channel-check"><input type="checkbox" checked={digest.enabled} disabled={busy} onChange={(event) => change({ enabled: event.target.checked })} />Send me the weekly digest</label>
            <div className="digest-when">
              <span id="digest-day">Day</span>
              <Choice labelledBy="digest-day" value={String(digest.weekday)} options={WEEKDAYS} disabled={busy} onChange={(value) => change({ weekday: Number(value) })} />
              <span id="digest-hour">Hour</span>
              <Choice labelledBy="digest-hour" value={String(digest.hour)} options={HOURS} disabled={busy} onChange={(value) => change({ hour: Number(value) })} />
            </div>
            <p>Time zone: {digest.timeZone || "set by your server"}.{next && ` Next: ${next}.`}{digest.lastOutcome && ` Last: ${outcomeText(digest.lastOutcome)}.`}</p>
          </>
        )}
      </div>
      <div className="settings-actions">
        <button type="button" disabled={busy} onClick={() => void run("get_digest")}>{digest ? "Refresh" : "Show digest"}</button>
      </div>
    </section>
  );
}
