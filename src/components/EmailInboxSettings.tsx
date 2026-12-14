import { invoke } from "@tauri-apps/api/core";
import { useState } from "react";
import { allowlistLines, allowlistText, sameList, type Inbox } from "./inboxModel";

/** The secret address that turns a forwarded e-mail into a task in the Inbox. */
export function EmailInboxSettings() {
  const [inbox, setInbox] = useState<Inbox | null>(null);
  const [shown, setShown] = useState(false);
  const [senders, setSenders] = useState("");
  const [confirmRotate, setConfirmRotate] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [note, setNote] = useState("");

  const run = async (command: string, args?: Record<string, unknown>) => {
    setBusy(true);
    setError("");
    setNote("");
    try {
      const next = await invoke<Inbox>(command, args);
      setInbox(next);
      setSenders(allowlistText(next.allowlist));
      return true;
    } catch (reason) {
      setError(typeof reason === "string" ? reason : "Could not reach OpenTodo.");
      return false;
    } finally {
      setBusy(false);
    }
  };

  const hide = () => { setShown(false); setInbox((current) => current && { ...current, address: null }); };
  const lines = allowlistLines(senders);
  const changed = inbox !== null && !sameList(lines, inbox.allowlist);

  return (
    <section className="shortcut-setting inbox-setting" aria-labelledby="inbox-title">
      <div>
        <h2 id="inbox-title">E-mail to task</h2>
        <p>Forward an e-mail to your secret address and it becomes a task in your Inbox. Anyone with the address can add tasks, so keep it private, or list the senders that are allowed.</p>
        {error && <p className="capture-inline-error" role="alert">{error}</p>}
        {note && <p role="status">{note}</p>}
        {inbox && !inbox.available && <p>This server has not turned on e-mail capture.</p>}
        {inbox?.available && (
          <>
            {shown && inbox.address
              ? <p><code className="inbox-address">{inbox.address}</code></p>
              : <p>{inbox.address === null && shown ? "No address yet. Turn capture on to make one." : "The address is hidden."}</p>}
            <label className="channel-check"><input type="checkbox" checked={inbox.enabled} disabled={busy} onChange={(event) => void run("set_email_inbox", { enabled: event.target.checked })} />Accept e-mail</label>
            <label className="inbox-senders">Allowed senders, one per line (empty allows anyone who has the address){inbox.hourlyLimit ? ` — up to ${inbox.hourlyLimit} e-mails an hour` : ""}
              <textarea className="picker-input" rows={3} value={senders} onChange={(event) => setSenders(event.target.value)} />
            </label>
            {confirmRotate && <p role="alert">The current address stops working at once. Make a new one?</p>}
          </>
        )}
      </div>
      <div className="settings-actions">
        {!inbox && <button type="button" disabled={busy} onClick={() => void run("get_email_inbox").then((ok) => ok && setShown(true))}>Show address</button>}
        {inbox?.available && (
          confirmRotate ? (
            <>
              <button type="button" disabled={busy} onClick={() => void run("rotate_email_inbox").then((ok) => { setConfirmRotate(false); if (ok) setShown(true); })}>Make a new address</button>
              <button type="button" onClick={() => setConfirmRotate(false)}>Cancel</button>
            </>
          ) : (
            <>
              {shown ? <button type="button" onClick={hide}>Hide</button> : <button type="button" disabled={busy} onClick={() => void run("get_email_inbox").then((ok) => ok && setShown(true))}>Show address</button>}
              {shown && inbox.address && <button type="button" onClick={() => void navigator.clipboard.writeText(inbox.address ?? "").then(() => setNote("Address copied."))}>Copy</button>}
              {changed && <button type="button" disabled={busy} onClick={() => void run("set_email_inbox", { allowlist: lines }).then((ok) => { if (ok) setNote("Senders saved."); })}>Save senders</button>}
              <button type="button" disabled={busy} onClick={() => setConfirmRotate(true)}>New address…</button>
            </>
          )
        )}
      </div>
    </section>
  );
}
