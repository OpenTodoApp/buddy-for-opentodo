import { invoke } from "@tauri-apps/api/core";
import { useState } from "react";
import { draftOf, missing, newDraft, statusText, type Draft, type Subscription } from "./feedsModel";

type Listed = { disabled: boolean; subscriptions: Subscription[] };

/** The calendars from other places that OpenTodo reads and the Planner shows. */
export function CalendarSubscriptions() {
  const [listed, setListed] = useState<Listed | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [key, setKey] = useState("");
  const [confirming, setConfirming] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const load = async () => {
    setError("");
    try {
      setListed(await invoke<Listed>("list_calendar_subscriptions"));
    } catch (reason) {
      setError(typeof reason === "string" ? reason : "Could not read the calendars.");
    }
  };

  const run = async (work: () => Promise<void>, fallback: string) => {
    setBusy(true);
    setError("");
    try {
      await work();
      await load();
    } catch (reason) {
      setError(typeof reason === "string" ? reason : fallback);
    } finally {
      setBusy(false);
    }
  };

  const save = (current: Draft) => run(async () => {
    await invoke("save_calendar_subscription", { draft: current, idempotencyKey: key });
    // The address typed in is dropped as soon as it is sent.
    setDraft(null);
  }, "Could not save the calendar.");

  const open = (next: Draft) => { setKey(crypto.randomUUID()); setError(""); setDraft(next); };
  const set = (patch: Partial<Draft>) => setDraft((current) => current && { ...current, ...patch });
  const problem = draft ? missing(draft) : null;

  return (
    <section className="shortcut-setting feeds-setting" aria-labelledby="feeds-title">
      <div>
        <h2 id="feeds-title">Calendar subscriptions</h2>
        <p>Calendars from other places (an iCalendar address) that OpenTodo reads. Their events appear in the Planner's calendar, read only. Addresses are often private, so Buddy shows only the site.</p>
        {error && <p className="capture-inline-error" role="alert">{error}</p>}
        {listed?.disabled && <p>Calendar subscriptions are switched off on this server. Its owner turns them on in OpenTodo's settings.</p>}
        {listed && !listed.disabled && !draft && (listed.subscriptions.length === 0 ? <p>No calendars yet.</p> : (
          <ul className="token-list">
            {listed.subscriptions.map((feed) => (
              <li key={feed.id}>
                <div>
                  <strong><span className="feed-dot" style={{ background: feed.color }} aria-hidden="true" />{feed.name || feed.host || "Calendar"}</strong>
                  <small>{[feed.name ? feed.host : "", statusText(feed)].filter(Boolean).join(" · ")}</small>
                  {feed.warnings.map((warning) => <small key={warning}>{warning}</small>)}
                </div>
                {confirming === feed.id ? (
                  <span className="settings-actions">
                    <button type="button" className="settings-danger" disabled={busy} onClick={() => void run(async () => { await invoke("delete_calendar_subscription", { id: feed.id }); setConfirming(null); }, "Could not remove the calendar.")}>Remove</button>
                    <button type="button" onClick={() => setConfirming(null)}>Cancel</button>
                  </span>
                ) : (
                  <span className="settings-actions">
                    <button type="button" disabled={busy} onClick={() => void run(async () => { await invoke("refresh_calendar_subscription", { id: feed.id }); }, "Could not update the calendar.")}>Update now</button>
                    <button type="button" disabled={busy} onClick={() => open(draftOf(feed))}>Edit</button>
                    <button type="button" onClick={() => setConfirming(feed.id)}>Remove…</button>
                  </span>
                )}
              </li>
            ))}
          </ul>
        ))}
        {draft && (
          <form className="channel-form" onSubmit={(event) => { event.preventDefault(); if (!problem) void save(draft); }}>
            <label>{draft.id === null ? "Address" : "New address (leave empty to keep the current one)"}
              <input className="picker-input" type="url" maxLength={2048} placeholder="https:// or webcal://" autoComplete="off" value={draft.url} onChange={(event) => set({ url: event.target.value })} />
            </label>
            <label>Name (optional)<input className="picker-input" type="text" maxLength={80} value={draft.name} onChange={(event) => set({ name: event.target.value })} /></label>
            <label>Colour<input type="color" value={draft.color} onChange={(event) => set({ color: event.target.value })} /></label>
            <label className="channel-check"><input type="checkbox" checked={draft.enabled} onChange={(event) => set({ enabled: event.target.checked })} />Show in the calendar</label>
            {problem && <p>{problem}</p>}
            <div className="settings-actions">
              <button type="submit" disabled={busy || problem !== null}>{busy ? "Fetching…" : draft.id === null ? "Add calendar" : "Save"}</button>
              <button type="button" onClick={() => setDraft(null)}>Cancel</button>
            </div>
          </form>
        )}
      </div>
      <div className="settings-actions">
        <button type="button" disabled={busy} onClick={() => void load()}>{listed ? "Refresh" : "Show calendars"}</button>
        {listed && !listed.disabled && !draft && <button type="button" onClick={() => open(newDraft())}>Add a calendar</button>}
      </div>
    </section>
  );
}
