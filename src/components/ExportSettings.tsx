import { invoke } from "@tauri-apps/api/core";
import { useState } from "react";

type Saved = { fileName: string; folder: string };

/** A full export of the account, saved to the Downloads folder after a confirmation. */
export function ExportSettings({ encrypted }: { encrypted: boolean }) {
  const [step, setStep] = useState<"idle" | "confirm" | "saving">("idle");
  const [saved, setSaved] = useState<Saved | null>(null);
  const [error, setError] = useState("");

  const save = async () => {
    setStep("saving");
    setError("");
    setSaved(null);
    try {
      setSaved(await invoke<Saved>("export_data"));
    } catch (reason) {
      setError(typeof reason === "string" ? reason : "Could not save the export.");
    } finally {
      setStep("idle");
    }
  };

  return (
    <section className="shortcut-setting export-setting" aria-labelledby="export-title">
      <div>
        <h2 id="export-title">Export your data</h2>
        <p>Saves OpenTodo's full export of your account as one JSON file in your Downloads folder: tasks, projects, labels, sections, comments, reminders, and time entries. Attached files themselves stay in OpenTodo.</p>
        {step === "confirm" && (
          <p role="alert">
            OpenTodo records each export in your server's security log, {encrypted
              ? "and the file is not encrypted as a whole. Your own text in it stays encrypted, so reading it needs your passphrase; shared projects are readable."
              : "and the file is not encrypted."} Save it?
          </p>
        )}
        {saved && <p role="status">Saved {saved.fileName} in your Downloads folder.</p>}
        {error && <p className="capture-inline-error" role="alert">{error}</p>}
      </div>
      <div className="settings-actions">
        {step === "confirm" ? (
          <>
            <button type="button" onClick={() => void save()}>Save export</button>
            <button type="button" onClick={() => setStep("idle")}>Cancel</button>
          </>
        ) : (
          <>
            <button type="button" disabled={step === "saving"} onClick={() => { setSaved(null); setError(""); setStep("confirm"); }}>
              {step === "saving" ? "Saving…" : "Export…"}
            </button>
            {saved && (
              <button type="button" onClick={() => void invoke("reveal_export").catch((reason) => setError(String(reason)))}>
                Show in folder
              </button>
            )}
          </>
        )}
      </div>
    </section>
  );
}
