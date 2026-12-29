import { invoke } from "@tauri-apps/api/core";
import { useState } from "react";
import type { AccountStatus } from "./accountStatus";

/** What an end-to-end encrypted account asks to be chosen on this computer. */
export function EncryptionSettings({ account, onChanged, onUnlock }: {
  account: AccountStatus;
  onChanged: () => void;
  onUnlock: () => void;
}) {
  const [error, setError] = useState("");

  const run = (command: string, args: Record<string, unknown>, failed: string) => {
    setError("");
    void invoke(command, args)
      .then(onChanged)
      .catch((reason) => setError(typeof reason === "string" ? reason : failed));
  };

  return (
    <section className="shortcut-setting" aria-labelledby="encryption-title">
      <div>
        <h2 id="encryption-title">End-to-end encryption</h2>
        <p>
          {account.locked
            ? "This account is locked. Unlock it with your passphrase or recovery key."
            : "Buddy encrypts what you write before it leaves this computer. Dates, repeats, priorities, and numbers are not encrypted, and shared projects are not either, as in OpenTodo."}
        </p>
        {!account.locked && (
          <label className="settings-check settings-check-long">
            <input
              type="checkbox"
              checked={account.serverReadsLines}
              onChange={(event) => run("set_server_reads_lines", { allowed: event.currentTarget.checked }, "Could not save this choice.")}
            />
            <span>Let the server read what I type in Quick Add, to find dates in it</span>
          </label>
        )}
        {error && <p className="capture-inline-error" role="alert">{error}</p>}
      </div>
      <div className="settings-actions">
        {account.locked
          ? <button type="button" onClick={onUnlock}>Unlock…</button>
          : <button type="button" title="Forgets the key on this computer" onClick={() => run("lock_account", {}, "Could not lock the account.")}>Lock</button>}
      </div>
    </section>
  );
}
