import { invoke } from "@tauri-apps/api/core";
import { useEffect, useState, type FormEvent } from "react";

export function ServerConnection({ onConnected }: { onConnected: () => void }) {
  const [serverUrl, setServerUrl] = useState("");
  const [token, setToken] = useState("");
  const [method, setMethod] = useState<"password" | "token">("password");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [code, setCode] = useState("");
  const [needsCode, setNeedsCode] = useState(false);
  const [message, setMessage] = useState("");
  const [connecting, setConnecting] = useState(false);
  const [accepted, setAccepted] = useState(false);
  // Rust decides which addresses may use it; this only asks for the confirmation.
  const plain = /^\s*http:\/\//i.test(serverUrl);

  useEffect(() => {
    void invoke<string | null>("get_saved_server_url")
      .then((savedUrl) => {
        if (savedUrl) setServerUrl(savedUrl);
      })
      .catch(() => setMessage("Could not load the saved server address."));
  }, []);

  const byPassword = method === "password";
  const ready = byPassword
    ? !plain && (needsCode ? Boolean(code.trim()) : Boolean(email.trim() && password))
    : Boolean(token.trim()) && (!plain || accepted);

  async function connect(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (connecting || !ready) return;

    setConnecting(true);
    setMessage(byPassword ? "Signing in…" : "Verifying your API token…");
    try {
      if (!byPassword) {
        await invoke("connect_account", { url: serverUrl, token, allowPlainHttp: plain && accepted });
      } else if (needsCode) {
        await invoke("sign_in_code", { code });
      } else {
        const account = await invoke("sign_in", { url: serverUrl, email, password });
        setPassword("");
        if (!account) {
          setNeedsCode(true);
          setMessage("");
          return;
        }
      }
      setToken("");
      setCode("");
      setMessage("Connected.");
      onConnected();
    } catch (error) {
      setMessage(typeof error === "string" ? error : "Could not connect this OpenTodo account.");
    } finally {
      setConnecting(false);
    }
  }

  function startOver(next: "password" | "token") {
    setMethod(next);
    setNeedsCode(false);
    setPassword("");
    setCode("");
    setToken("");
    setMessage("");
  }

  return (
    <main className="setup-shell">
      <section className="setup-card" aria-labelledby="setup-title">
        <div className="setup-brand">
          <span className="setup-mark" aria-hidden="true">✓</span>
          <span>BUDDY FOR OPENTODO</span>
          <span className="setup-unofficial">UNOFFICIAL</span>
        </div>
        <header className="page-header">
          <h1 id="setup-title">Connect your OpenTodo account</h1>
          <p>Capture and plan tasks from anywhere. The full OpenTodo workspace stays in your browser.</p>
        </header>
        <form className="setup-form" onSubmit={connect}>
          <label htmlFor="server-url">OpenTodo server</label>
          <input
            id="server-url"
            type="url"
            placeholder="https://todo.example.com"
            value={serverUrl}
            onChange={(event) => { setServerUrl(event.currentTarget.value); setAccepted(false); }}
            autoComplete="url"
            spellCheck={false}
            disabled={needsCode}
            required
          />
          {plain && byPassword && (
            <p className="setup-hint">This address is not encrypted, so Buddy does not send a password to it. Use an API token instead.</p>
          )}
          {plain && !byPassword && (
            <label className="setup-plain">
              <input type="checkbox" checked={accepted} onChange={(event) => setAccepted(event.currentTarget.checked)} />
              <span><strong>This address is not encrypted.</strong> Anyone on the same network can read your token, which gives full access to your account. Use it only on a network you trust.</span>
            </label>
          )}
          {byPassword && !needsCode && !plain && (
            <>
              <label htmlFor="email">E-mail</label>
              <input
                id="email"
                type="email"
                value={email}
                onChange={(event) => setEmail(event.currentTarget.value)}
                autoComplete="username"
                spellCheck={false}
                required
              />
              <label htmlFor="password">Password</label>
              <input
                id="password"
                type="password"
                value={password}
                onChange={(event) => setPassword(event.currentTarget.value)}
                autoComplete="current-password"
                required
              />
              <p className="setup-hint">Buddy signs in once, creates an API token on your server, and signs out. Your password is not stored. With a passkey or single sign-on, use an API token.</p>
            </>
          )}
          {byPassword && needsCode && (
            <>
              <label htmlFor="code">Two-factor code</label>
              <input
                id="code"
                value={code}
                onChange={(event) => setCode(event.currentTarget.value)}
                autoComplete="one-time-code"
                spellCheck={false}
                autoFocus
                required
              />
              <p className="setup-hint">Enter the code from your authenticator app, or a recovery code.</p>
            </>
          )}
          {!byPassword && (
            <>
              <label htmlFor="api-token">Full-access API token</label>
              <input
                id="api-token"
                type="password"
                placeholder="ot_…"
                value={token}
                onChange={(event) => setToken(event.currentTarget.value)}
                autoComplete="off"
                spellCheck={false}
                required
              />
              <p className="setup-hint">Create a full-access token in OpenTodo under Settings → Integrations → API tokens. The token is stored in your system credential manager and is never sent to the webview after connection.</p>
            </>
          )}
          <button type="submit" disabled={connecting || !ready}>
            {connecting ? "Connecting…" : byPassword ? (needsCode ? "Verify code" : "Sign in") : "Verify and connect"}
          </button>
          <button type="button" className="setup-switch" disabled={connecting} onClick={() => startOver(needsCode || !byPassword ? "password" : "token")}>
            {needsCode ? "Start over" : byPassword ? "Use an API token instead" : "Sign in with a password instead"}
          </button>
        </form>
        <p className="setup-status" role="status" aria-live="polite">{message}</p>
        <footer className="setup-footer">An independent community project made because we love OpenTodo. Not affiliated with or endorsed by OpenTodo.</footer>
      </section>
    </main>
  );
}
