import { invoke } from "@tauri-apps/api/core";

/** Temporary diagnostics for issue #80: names a step in the log. No content is sent. */
export function diag(message: string): void {
  void invoke("diag_note", { message }).catch(() => undefined);
}
