import { invoke } from "@tauri-apps/api/core";
import { useState } from "react";
import { Choice } from "./Choice";
import { EVENTS, KINDS, draftOf, eventsText, fieldsOf, hostOf, missing, newDraft, statusText, type Channel, type Draft, type Kind } from "./channelsModel";

type Listed = { disabled: boolean; channels: Channel[] };
type Saved = { channel: Channel; secret: string | null };
type Tested = { delivered: boolean; statusCode: number | null; error: string | null };
type Delivery = { id: string; event: string; status: string; attempts: number; lastStatusCode: number | null; lastError: string | null; createdAt: number | null; deliveredAt: number | null };

const failure = (reason: unknown, fallback: string) => (typeof reason === "string" ? reason : fallback);
const when = (ms: number | null) => (ms === null ? "" : new Date(ms).toLocaleString(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }));

/** The channels that deliver your notifications, read from the server when asked for. */
export function ChannelSettings() {
  const [listed, setListed] = useState<Listed | null>(null);
  const [state, setState] = useState<"idle" | "loading">("idle");
  const [error, setError] = useState("");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [key, setKey] = useState("");
  const [secret, setSecret] = useState<string | null>(null);
  const [confirming, setConfirming] = useState<string | null>(null);
  const [history, setHistory] = useState<{ id: string; items: Delivery[] } | null>(null);

  const load = async () => {
    setState("loading");
    setError("");
    try {
      setListed(await invoke<Listed>("list_channels"));
    } catch (reason) {
      setError(failure(reason, "Could not read the channels."));
    } finally {
      setState("idle");
    }
  };

  const run = async (work: () => Promise<void>, fallback: string) => {
    setBusy(true);
    setError("");
    setNote("");
    try {
      await work();
    } catch (reason) {
      setError(failure(reason, fallback));
    } finally {
      setBusy(false);
    }
  };

  const save = (current: Draft) => run(async () => {
    const saved = await invoke<Saved>("save_channel", { draft: current, idempotencyKey: key });
    // Nothing typed stays in the window; a webhook's secret is shown once.
    setDraft(null);
    setSecret(saved.secret);
    await load();
  }, "Could not save the channel.");

  const test = (channel: Channel) => run(async () => {
    const result = await invoke<Tested>("test_channel", { id: channel.id });
    setNote(result.delivered
      ? `${channel.name}: test message delivered.`
      : `${channel.name}: the test failed${result.statusCode ? ` (HTTP ${result.statusCode})` : ""}${result.error ? `: ${result.error}` : "."}`);
    await load();
  }, "Could not send the test.");

  const remove = (channel: Channel) => run(async () => {
    await invoke("delete_channel", { id: channel.id });
    setConfirming(null);
    await load();
  }, "Could not delete the channel.");

  const toggle = (channel: Channel) => run(async () => {
    await invoke<Saved>("save_channel", { draft: { ...draftOf(channel), enabled: !channel.enabled }, idempotencyKey: key });
    await load();
  }, "Could not change the channel.");

  const showHistory = (channel: Channel) => run(async () => {
    if (history?.id === channel.id) { setHistory(null); return; }
    setHistory({ id: channel.id, items: await invoke<Delivery[]>("channel_deliveries", { id: channel.id }) });
  }, "Could not read the deliveries.");

  const open = (next: Draft) => {
    setKey(crypto.randomUUID());
    setSecret(null);
    setError("");
    setNote("");
    setDraft(next);
  };

  const set = (patch: Partial<Draft>) => setDraft((current) => current && { ...current, ...patch });
  const problem = draft ? missing(draft) : null;
  const has = draft ? fieldsOf(draft.kind) : null;

  return (
    <section className="shortcut-setting channel-setting" aria-labelledby="channels-title">
      <div>
        <h2 id="channels-title">Notification channels</h2>
        <p>Send your OpenTodo notifications to ntfy, Pushover, Gotify, or a signed webhook. The server keeps every token and key and never shows one again.</p>
        {error && <p className="capture-inline-error" role="alert">{error}</p>}
        {note && <p role="status">{note}</p>}
        {secret && (
          <div className="channel-secret" role="status">
            <p>Signing secret of this webhook. OpenTodo shows it only now: copy it before closing.</p>
            <code>{secret}</code>
            <span className="settings-actions">
              <button type="button" onClick={() => void navigator.clipboard.writeText(secret).then(() => setNote("Secret copied."))}>Copy</button>
              <button type="button" onClick={() => { setSecret(null); setNote(""); }}>I have copied it</button>
            </span>
          </div>
        )}
        {listed?.disabled && <p>Channels are switched off on this server. Its owner turns them on in OpenTodo's settings.</p>}
        {listed && !listed.disabled && !draft && (listed.channels.length === 0 ? <p>No channels yet.</p> : (
          <ul className="token-list">
            {listed.channels.map((channel) => (
              <li key={channel.id} data-current={undefined}>
                <div>
                  <strong>{channel.name}</strong>
                  <small>{[KINDS.find(([kind]) => kind === channel.kind)?.[1] ?? channel.kind, hostOf(channel.url) || (channel.topic && `topic ${channel.topic}`), eventsText(channel.events)].filter(Boolean).join(" · ")}</small>
                  <small>{statusText(channel)}</small>
                  {history?.id === channel.id && (
                    <ul className="channel-history">
                      {history.items.length === 0 ? <li>No deliveries yet.</li> : history.items.map((item) => (
                        <li key={item.id}>{when(item.createdAt)} · {item.event} · {item.status}{item.attempts > 1 ? ` after ${item.attempts} tries` : ""}{item.lastError ? ` · ${item.lastError}` : ""}</li>
                      ))}
                    </ul>
                  )}
                </div>
                {confirming === channel.id ? (
                  <span className="settings-actions">
                    <button type="button" className="settings-danger" disabled={busy} onClick={() => void remove(channel)}>Delete</button>
                    <button type="button" onClick={() => setConfirming(null)}>Cancel</button>
                  </span>
                ) : (
                  <span className="settings-actions">
                    <button type="button" disabled={busy} onClick={() => void test(channel)}>Test</button>
                    <button type="button" disabled={busy} onClick={() => void showHistory(channel)}>{history?.id === channel.id ? "Hide history" : "History"}</button>
                    <button type="button" disabled={busy} onClick={() => void toggle(channel)}>{channel.enabled ? "Turn off" : "Turn on"}</button>
                    <button type="button" disabled={busy} onClick={() => open(draftOf(channel))}>Edit</button>
                    <button type="button" onClick={() => setConfirming(channel.id)}>Delete…</button>
                  </span>
                )}
              </li>
            ))}
          </ul>
        ))}
        {draft && has && (
          <form className="channel-form" onSubmit={(event) => { event.preventDefault(); if (!problem) void save(draft); }}>
            {draft.id === null && (
              <div className="channel-field">
                <span id="channel-kind">Kind</span>
                <Choice labelledBy="channel-kind" value={draft.kind} options={KINDS} onChange={(kind: Kind) => set({ kind, url: "", topic: "", token: "", userKey: "" })} />
              </div>
            )}
            <label>Name<input className="picker-input" type="text" maxLength={60} value={draft.name} onChange={(event) => set({ name: event.target.value })} /></label>
            {has.url && <label>Address{draft.kind === "ntfy" ? " (empty for ntfy.sh)" : ""}<input className="picker-input" type="url" maxLength={2048} placeholder="https://" value={draft.url} onChange={(event) => set({ url: event.target.value })} /></label>}
            {has.topic && <label>Topic<input className="picker-input" type="text" maxLength={64} value={draft.topic} onChange={(event) => set({ topic: event.target.value })} /></label>}
            {has.token && (
              <label>
                {draft.kind === "ntfy" ? "Access token (optional)" : "Application token"}{draft.id !== null && channelHas(listed, draft.id, "token") ? " — one is stored; type to replace it" : ""}
                <input className="picker-input" type="password" autoComplete="off" maxLength={500} value={draft.token} onChange={(event) => set({ token: event.target.value })} />
              </label>
            )}
            {has.userKey && (
              <label>
                Your user key{draft.id !== null && channelHas(listed, draft.id, "userKey") ? " — one is stored; type to replace it" : ""}
                <input className="picker-input" type="password" autoComplete="off" maxLength={500} value={draft.userKey} onChange={(event) => set({ userKey: event.target.value })} />
              </label>
            )}
            <fieldset>
              <legend>Deliver</legend>
              {EVENTS.map(([event, label]) => (
                <label key={event} className="channel-check">
                  <input type="checkbox" checked={draft.events.includes(event)} onChange={(change) => set({ events: change.target.checked ? [...draft.events, event] : draft.events.filter((other) => other !== event) })} />
                  {label}
                </label>
              ))}
            </fieldset>
            <label className="channel-check"><input type="checkbox" checked={draft.includeTitles} onChange={(event) => set({ includeTitles: event.target.checked })} />Include task titles in messages</label>
            <label className="channel-check"><input type="checkbox" checked={draft.enabled} onChange={(event) => set({ enabled: event.target.checked })} />On</label>
            {draft.id !== null && draft.kind === "webhook" && (
              <label className="channel-check"><input type="checkbox" checked={draft.rotateSecret} onChange={(event) => set({ rotateSecret: event.target.checked })} />Make a new signing secret</label>
            )}
            {problem && <p>{problem}</p>}
            <div className="settings-actions">
              <button type="submit" disabled={busy || problem !== null}>{draft.id === null ? "Add channel" : "Save"}</button>
              <button type="button" onClick={() => setDraft(null)}>Cancel</button>
            </div>
          </form>
        )}
      </div>
      <div className="settings-actions">
        <button type="button" disabled={state === "loading"} onClick={() => void load()}>
          {state === "loading" ? "Loading…" : listed ? "Refresh" : "Show channels"}
        </button>
        {listed && !listed.disabled && !draft && <button type="button" onClick={() => open(newDraft())}>Add a channel</button>}
      </div>
    </section>
  );
}

/** Whether the server says a token or key is stored for a channel. */
function channelHas(listed: Listed | null, id: string, what: "token" | "userKey"): boolean {
  const channel = listed?.channels.find((item) => item.id === id);
  return what === "token" ? channel?.tokenSet === true : channel?.userKeySet === true;
}
