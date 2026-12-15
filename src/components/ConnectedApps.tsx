import { invoke } from "@tauri-apps/api/core";
import { useState } from "react";
import { scopeText, usedText, type ConnectedApp } from "./appsModel";

/** The apps and AI apps signed in to the account, with a way to sign one out. */
export function ConnectedApps() {
  const [apps, setApps] = useState<ConnectedApp[] | null>(null);
  const [confirming, setConfirming] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const load = async () => {
    setBusy(true);
    setError("");
    try {
      setApps(await invoke<ConnectedApp[]>("list_connected_apps"));
    } catch (reason) {
      setError(typeof reason === "string" ? reason : "Could not read the connected apps.");
    } finally {
      setBusy(false);
    }
  };

  const signOut = async (app: ConnectedApp) => {
    setBusy(true);
    setError("");
    try {
      await invoke("sign_out_connected_app", { kind: app.kind, id: app.id });
      setConfirming(null);
      setApps(await invoke<ConnectedApp[]>("list_connected_apps"));
    } catch (reason) {
      setError(typeof reason === "string" ? reason : "Could not sign the app out.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="shortcut-setting apps-setting" aria-labelledby="apps-title">
      <div>
        <h2 id="apps-title">Connected apps</h2>
        <p>The apps and AI apps signed in to your OpenTodo account. Sign one out if you no longer use it; it will need to connect again.</p>
        {error && <p className="capture-inline-error" role="alert">{error}</p>}
        {apps && (apps.length === 0 ? <p>No apps are signed in.</p> : (
          <ul className="token-list">
            {apps.map((app) => (
              <li key={`${app.kind}-${app.id}`}>
                <div>
                  <strong>{app.name}</strong>
                  <small>{[app.kind === "ai" ? "AI app" : "App", scopeText(app) && scopeText(app) !== "AI app" ? scopeText(app) : "", usedText(app)].filter(Boolean).join(" · ")}</small>
                </div>
                {confirming === `${app.kind}-${app.id}` ? (
                  <span className="settings-actions">
                    <button type="button" className="settings-danger" disabled={busy} onClick={() => void signOut(app)}>Sign out</button>
                    <button type="button" onClick={() => setConfirming(null)}>Cancel</button>
                  </span>
                ) : (
                  <button type="button" disabled={busy} onClick={() => setConfirming(`${app.kind}-${app.id}`)}>Sign out…</button>
                )}
              </li>
            ))}
          </ul>
        ))}
      </div>
      <div className="settings-actions">
        <button type="button" disabled={busy} onClick={() => void load()}>{apps ? "Refresh" : "Show apps"}</button>
      </div>
    </section>
  );
}
