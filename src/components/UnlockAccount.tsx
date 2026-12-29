import { invoke } from "@tauri-apps/api/core";
import { useState, type FormEvent } from "react";
import type { AccountStatus } from "./accountStatus";

/** Asks for the passphrase or recovery key of an end-to-end encrypted account. */
export function UnlockAccount({ account, onUnlocked, onOther }: {
  account: AccountStatus;
  onUnlocked: () => void;
  /** Connects a different account instead. */
  onOther: () => void;
}) {
  const [secret, setSecret] = useState("");
  const [remember, setRemember] = useState(true);
  const [serverReadsLines, setServerReadsLines] = useState(account.serverReadsLines);
  const [message, setMessage] = useState("");
  const [unlocking, setUnlocking] = useState(false);

  async function unlock(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (unlocking || !secret) return;
    setUnlocking(true);
    setMessage("Unlocking…");
    try {
      await invoke("unlock_account", { secret, remember, serverReadsLines });
      setSecret("");
      onUnlocked();
    } catch (error) {
      setMessage(typeof error === "string" ? error : "Could not unlock the account.");
    } finally {
      setUnlocking(false);
    }
  }

  return (
    <main className="setup-shell">
      <section className="setup-card" aria-labelledby="unlock-title">
        <div className="setup-brand">
          <span className="setup-mark" aria-hidden="true">✓</span>
          <span>BUDDY FOR OPENTODO</span>
          <span className="setup-unofficial">UNOFFICIAL</span>
        </div>
        <header className="page-header">
          <h1 id="unlock-title">Unlock your account</h1>
          <p>{account.serverOrigin} keeps this account end-to-end encrypted. Buddy needs your passphrase or recovery key to read and write it.</p>
        </header>
        <form className="setup-form" onSubmit={unlock}>
          <label htmlFor="encryption-secret">Encryption passphrase or recovery key</label>
          <input
            id="encryption-secret"
            type="password"
            value={secret}
            onChange={(event) => setSecret(event.currentTarget.value)}
            autoComplete="off"
            spellCheck={false}
            maxLength={1024}
            autoFocus
            required
          />
          <p className="setup-hint">It is used on this computer only and is not stored. This is not the password you sign in with.</p>
          <label className="setup-plain">
            <input type="checkbox" checked={remember} onChange={(event) => setRemember(event.currentTarget.checked)} />
            <span><strong>Stay unlocked on this computer.</strong> Keeps the account's key in your system credential manager. Otherwise Buddy asks again each time it starts.</span>
          </label>
          <label className="setup-plain">
            <input type="checkbox" checked={serverReadsLines} onChange={(event) => setServerReadsLines(event.currentTarget.checked)} />
            <span><strong>Let the server read what I type in Quick Add.</strong> OpenTodo reads dates such as “tomorrow 9am” on the server, which then sees the line, without its projects and labels, before it is encrypted. Without this, choose dates with the buttons.</span>
          </label>
          <button type="submit" disabled={unlocking || !secret}>{unlocking ? "Unlocking…" : "Unlock"}</button>
          <button type="button" className="setup-switch" disabled={unlocking} onClick={onOther}>Connect another account</button>
        </form>
        <p className="setup-status" role="status" aria-live="polite">{message}</p>
      </section>
    </main>
  );
}
