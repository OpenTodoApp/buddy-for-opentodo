# Desktop Architecture

Buddy for OpenTodo is an independent Tauri 2 companion for macOS, Windows, and Linux. It provides a native floating capture surface and desktop shortcuts; the configured OpenTodo server remains the source of truth for tasks and synchronization. The full task workspace opens in the user's browser or installed PWA.

## Runtime shape

```mermaid
flowchart LR
  TRAY[System tray] --> SHELL[Rust and Tauri shell]
  HOTKEY[Global shortcuts] --> SHELL
  SHELL --> PALETTE[Local Quick Add palette]
  PALETTE --> IPC[Typed Tauri commands]
  IPC --> RUST[OpenTodo API client in Rust]
  RUST --> API[Configured OpenTodo API]
  API --> DATA[Server task state and synchronization]
  SHELL --> BROWSER[Installed web app or default browser]
  BROWSER --> WORKSPACE[Full OpenTodo workspace]
```

The root React/TypeScript/Vite application contains Quick Add, the Planner, the task screen, desktop settings, account setup, the tray panel, and the reminder card. It is packaged as local Tauri assets. The companion does not load an OpenTodo website in its WebView, run a loopback proxy, bundle the upstream frontend, or embed the full task workspace.

Rust owns native windows, the system tray, global shortcuts, credential access, and direct HTTPS requests to the configured OpenTodo API. TypeScript handles those compact views. The UI never receives the stored API token after account connection.

## Quick Add and API flow

1. A tray action or registered global shortcut shows the dedicated floating capture window. Account setup, settings, and the Planner are pages of that same window.
2. The palette loads active projects and labels through authenticated `GET /api/v1/projects` and `GET /api/v1/labels` requests. Rust returns only the names, IDs, colors, and project parent IDs needed for suggestions; the bearer token and other project data stay in Rust. Typing `#` or `@` at a word boundary opens a filtered list once matching data is ready; the palette shows no loading or empty-results panel. Arrow keys, Enter, Tab, and mouse selection insert OpenTodo's token syntax. For an explicitly selected label, Rust retains its server-validated ID so labels with spaces keep their identity; all other task interpretation stays with the OpenTodo parser.
3. The palette sends the current line to `POST /api/v1/quick-add/parse`. It supplies the device's local date and time, renders the server's title and chips, and tints recognized text using the response's UTF-16 source ranges. The API currently returns a date chip whose range excludes a recognized time when both are combined; when the server also returns a due time, the palette aligns the server-produced title against the source line and tints a single unrepresented deletion only when the mapping is unambiguous. It does not interpret dates or times locally. While a new response is pending, stale chips and tints are hidden without a loading message or animation; the preview row stays fixed so the footer does not shift. The palette does not implement a competing natural-language parser.
4. On submission, Rust parses the exact submitted text again, then creates the task with the returned task fields and an `Idempotency-Key`. The capture field remains focused and read-only during the request, and the submit control keeps its normal icon without a loading indicator.
5. OpenTodo's parser returns some secondary actions separately. Rust creates new labels before assigning them, then applies reminders, elapsed-time entries, recognized links, and origin metadata through the documented API routes. If the task succeeds but an optional follow-up action fails, the palette reports a warning instead of pretending the whole operation succeeded.
6. “Add and open” opens the task URL in the server's installed web app when one is found, and in the default browser otherwise.

The Habits screen reads `GET /habits` and, for up to 40 habits, their last 14 days, and writes one day through `POST /habits/{id}/log`. States and numbers come from the server; Rust keeps only the listed identifiers.

The Notes page reads `GET /notes`, at most 500 of them, and `GET /notes/{id}` for the one shown. Rust keeps the listed identifiers and the text of the note shown, to open only links written in it. Attached pictures come from `GET /attachments/{id}/content`, raster only, at most 10 MB each. Saving sends `PATCH /notes/{id}` with `description` only and `If-Match` on the `body_version` read; unsaved text stays in the WebView's memory. Drawings use Excalidraw, loaded on first use with its fonts served by the app: `POST /notes/{id}/attachments` stores a PNG with the scene inside, and `DELETE /attachments/{id}` removes only a replaced drawing of that note. Excalidraw's Mermaid importer is replaced by a stub (`stubs/mermaid-to-excalidraw`), which keeps Mermaid and its known vulnerabilities out of the app.

The parser endpoint has a per-account request limit. Preview requests are debounced and stale responses are discarded. API requests use HTTPS (or, after the user confirms a warning, plain HTTP to `localhost`, a private or link-local address, or a `.local` name, never through a proxy), do not follow redirects, have bounded timeouts and response sizes, and redact credentials from displayed errors.

The API is the only task-write path in the companion. There is no local task database, replica, outbox, background sync loop, or offline capture queue. The OpenTodo PWA remains the full workspace, with its own local-first storage and synchronization.

## Account and security boundaries

- Account setup takes an API token, or an e-mail and password over HTTPS. With a password, Rust signs in (and sends the second-factor code if asked), creates a full-access API token, and signs out; the password and session cookie are not kept, and the second-factor challenge never reaches the WebView.
- Account setup verifies the API token with `GET /api/v1/me` and requires a full-access token.
- For an end-to-end encrypted account, Rust reads the wrapped keys from `GET /api/v1/encryption/keys` and unlocks the account key with the passphrase or recovery key, which is used once and dropped. The key stays in memory, and in the credential manager when the user asks for it; neither it nor any ciphertext reaches the WebView. It is compared with the server's record now and then, and dropped when the record changed.
- `crates/core/src/e2ee.rs` holds OpenTodo's formats and is checked against OpenTodo's own known answers. Buddy writes format 1 and reads 1 and 2.
- Every request passes through `delivery.rs`, which seals the texts of a write and opens those of an answer (`sealed.rs` names the fields). It knows the routes that can carry text (`vault.rs`): a write it does not know is refused, not sent in plain text. A new route that writes must be added there. Text in a project shared with others stays in plain text, as in OpenTodo.
- An encrypted text is bound to the identifier of its row, which the server chooses, so creating takes two requests: the row without its text (or with a placeholder where a name is required), then the sealed text. The idempotency key lets a repeat finish the first.
- The Quick Add parser runs on the server. For an encrypted account `quick_line.rs` takes known project and label names out of the line, and only words chosen with a button are sent, unless the user lets the server read lines.
- The token is saved in the platform credential manager (macOS Keychain; Windows and Linux use the configured keyring backend). The server origin and non-secret settings are stored in the application configuration directory.
- Rust reads the token only when making API requests. Typed IPC returns account metadata but never the token. Bounded task lists go only to the tray panel and the Planner page.
- Tauri capabilities are assigned by window label. The floating window, the Planner window, the tray panel, and the reminder card each receive only their required commands. There is no arbitrary shell, filesystem, SQL, or network proxy command exposed to the WebView.
- The only requests outside the configured server go to GitHub, without credentials or task data. Once a day and on request, Buddy asks for this repository's releases: redirects are disabled, the response is size-bounded, only version tags are read, and the page opened is built from a parsed version. When the user presses **Install and restart**, Tauri's updater reads `latest.json` from the latest release, follows GitHub's download redirects, and installs the package only if it carries this project's update signature. Nothing is installed without that press, and turning version checks off turns this off too.
- Rust keeps project and label names, never tasks, in memory for up to five minutes. Nothing of it goes to disk.
- Server text and parser responses are untrusted. Task IDs and external URLs are validated before constructing a deep link or opening a browser URL.

The companion needs a network connection to preview and create tasks. The PWA may provide its own offline behavior when already installed and initialized, but the companion does not proxy captures to that local cache. API scope discovery and the minimum OpenTodo server version remain release-compatibility items.

## Windows and lifecycle

One copy of Buddy runs at a time. On Windows and Linux the single-instance plugin hands a second start to the running copy and ends it; on Linux this needs a D-Bus session bus, and without one a second copy starts and there is no tray icon. The Linux icon is a StatusNotifierItem, which reports clicks; a desktop may still answer the click with the menu itself. macOS keeps one copy of an app by itself.

One borderless, always-on-top floating window holds Quick Add, the Planner, settings, and account setup, and is resized for each page. It opens on the account page when no account is saved, and is otherwise created when first requested. The account page keeps it open so that a token can be copied from a browser. On macOS, the native panel joins Spaces and can appear as a full-screen auxiliary panel; AppKit operations run on the main thread. Windows and Linux use the platform WebView window behavior and require separate runtime validation. Linux X11 and Wayland may differ.

By choice, the Planner opens instead in a second, ordinary window (`planner`), which uses the floating window for adding, finding, and settings. Closing it destroys it and releases what it listed; with unsaved work it asks first.

Closing the floating window, the tray panel, or the reminder card hides it while the tray remains active. A left click on the tray icon opens a panel with overdue and today's tasks and the running timer, or the Planner if the user chose it; its menu exposes Quick Add, Show Tasks, Open OpenTodo, Settings, and Quit. Global shortcuts are user-configurable and persisted separately. If the process exits, no local tasks or pending captures need recovery because the companion does not queue task writes.

## Current scope and known omissions

- The companion can create and rename projects, labels, and sections, and archive projects; it deletes none of them.
- The companion shows bounded views over the API, including a calendar: no event editing, subtasks, comments, recurrence editing, deletion, or bulk selection.
- Due time reminders appear in the companion's own card while it runs. Operating-system notifications, location reminders, and delivery while the process is stopped are not provided, and notifications of an external browser cannot be intercepted.
- The keyboard follows the OpenTodo web keymap where the companion has the matching action. Vim keybindings are not provided.
- Installed web apps are recognised only where tested: Safari web apps on macOS (the app's manifest start address has the server's origin) and Edge apps on Windows (the hosted package is named after the server's host). Rust launches them with checked identifiers only; the Edge option that selects the page is internal to Chromium. Everything else uses the default browser.

## Builds and platform validation

GitHub Actions builds these targets:

| Platform | Architectures | Release packages |
| --- | --- | --- |
| macOS | Apple silicon, Intel | DMG and app archive |
| Windows | x64 | EXE and MSI |
| Linux | x64 | AppImage, DEB, and RPM |

Releases also carry the updater's signatures and `latest.json`. macOS is the primary runtime-validation target. Windows and Linux build success is not runtime validation. macOS packages use ad-hoc signing and are not notarized; Windows packages are unsigned. The companion's low resource use is an objective, not a measured performance claim. Any benchmark must include the complete process tree and disclose hardware, OS, scenarios, and sample size.

## Licensing and branding

Buddy for OpenTodo is a community app for OpenTodo, hosted in the OpenTodoApp organization and maintained by @giba0. The OpenTodo-derived application icon has its own notice in [`src-tauri/icons/LICENSE-OpenTodo.txt`](src-tauri/icons/LICENSE-OpenTodo.txt). The project's own code and documentation are under the [MIT license](LICENSE), which does not cover those icons.
