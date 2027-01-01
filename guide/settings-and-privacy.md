# Settings and privacy

[User guide](README.md) · Next: [Troubleshooting](troubleshooting.md)

Open Settings with `g s`, `>gs`, or the tray menu.

<img src="images/settings.png" alt="The settings page" width="860">

| Setting | What it does |
| --- | --- |
| **OpenTodo account** | Shows the connected server and whether it answers, with its version; open OpenTodo or change the account |
| **End-to-end encryption** | Only for an [encrypted account](#end-to-end-encrypted-accounts): lock or unlock it, and choose whether the server reads Quick Add lines |
| **New task shortcut** | The global shortcut for Quick Add |
| **New note shortcut** | The global shortcut that opens Quick Add on a new note |
| **Daily note shortcut** | The global shortcut that adds a line to today's note |
| **Open OpenTodo shortcut** | The global shortcut that opens your OpenTodo |
| **Open Planner shortcut** | The global shortcut that opens the Planner |
| **Interface size** | Standard, 115%, or 125%: larger text and controls in every Buddy window |
| **Dictation language** | The language you [dictate](quick-add.md#dictate) in on this computer, or **Automatic** (default) to let the speech service find out |
| **Open OpenTodo in** | The [installed app](#opening-opentodo), if there is one, or your default browser |
| **Week starts on** | Monday or Sunday, for the [calendar](planner.md#calendar) |
| **Length of a day** | The hours planned time is shown against |
| **A click on the tray icon opens** | The [tray panel](timers-reminders-tray.md#tray-panel) with your tasks (default) or the Planner |
| **Tasks in the tray menu** | How often the tray panel updates (1, 5, 15, or 30 minutes), or do not show tasks |
| **Reminders** | Show the reminder card |
| **Running timer** | Show it beside the tray icon, or in its tooltip on Windows and Linux |
| **Show in the Dock** | On macOS, choose **Shown** (default) or **Menu bar only**. Menu bar only hides Buddy from the Dock and Cmd-Tab; reopen the Planner from the menu bar. |
| **Search** | Include completed tasks |
| **New versions** | Check once a day for a newer release, check now, install it, or open its download page |

**Appearance and clock** have no setting here. Buddy follows your system's light or dark appearance, and shows times of day in the 12-hour or 24-hour format chosen in OpenTodo. When your server does not send that choice yet, the clock of your system decides. Buddy reads it when it starts and then at most every 15 minutes, so a change in OpenTodo can take that long to show; restarting Buddy shows it at once.

<img src="images/week-dark.png" alt="The week in the dark appearance" width="860">

<img src="images/quickadd-dark.png" alt="Quick Add in the dark appearance" width="560"> <img src="images/tray-dark.png" alt="The tray panel in the dark appearance" width="180">

To record a shortcut, choose **Change shortcut** and press it. It must include a modifier key other than Shift alone. On Windows the Windows key counts too, though Windows keeps many of its combinations for itself.

To have no shortcut for an action, choose **Remove**. It takes effect at once, frees the combination for other apps, and stays that way after a restart. **Undo** brings it back while Settings is open, and **Set shortcut** records another.

## End-to-end encrypted accounts

When encryption is on for your OpenTodo account, the server keeps your text only in encrypted form. Buddy asks for your **encryption passphrase or recovery key** after you connect, and then encrypts and decrypts on your computer, in the format OpenTodo's own apps use. The passphrase is never sent or stored. Changing an encrypted account from Buddy needs OpenTodo 1.13.0 or newer. Buddy stamps each encrypted text with the time it is written, so keep this computer's clock right.

**Stay unlocked on this computer** keeps the account's key in your system's credential manager, next to the API token, so that Buddy does not ask again. Without it Buddy asks each time it starts. **Lock** in Settings forgets the key at once; signing out does too. Buddy cannot turn encryption on or off or change the passphrase; do that in OpenTodo.

**What the server still sees** is what OpenTodo does not encrypt: dates, times, repeats, priorities, estimates, numbers, what belongs to what, and everything in projects shared with other people, which stays readable for them.

**Dates in Quick Add.** OpenTodo reads a line such as `Call Ana tomorrow 9am` on the server, which an encrypted account should not have to show it. So Buddy keeps the line to itself: `#project` and `@label` still work, words such as `tomorrow` stay in the title, and you choose the date and priority with the buttons beside the line. Only what you choose there is sent to be read. If you prefer typing dates, turn on **Let the server read what I type in Quick Add**, when you unlock or in Settings. The server then sees each line as you type it, without its known projects and labels, before the task is saved encrypted. Words you type for a date in the task screen, or for a repeat, are always read by the server, without the task's text.

**Not available for an encrypted account**, because OpenTodo does not let other apps do it:

- attaching files, pictures, drawings, and links to your own tasks and notes (a link in a line you let the server read goes into the description);
- opening saved views, and creating OpenTodo's own daily note (Buddy uses its note named `Daily · YYYY-MM-DD` instead);
- a note on a day of a habit, and custom fields that are dates, choices, or links;
- dictation, which would let the server hear the recording;
- changing a repeating task from a date on, when it has encrypted custom fields or added lines waiting to be merged.

A new comment shows as edited, because its text is written in a second step. Buddy asks the server whether encryption was turned on in OpenTodo when it starts and every 15 minutes while you use it, and also notices when it reads encrypted text; it then locks itself until you unlock it. What you write between turning encryption on and that moment is not encrypted.

## Opening OpenTodo

**Open OpenTodo** and task links use the web app you installed for your server, when Buddy finds one:

| System | Installed app Buddy recognises |
| --- | --- |
| macOS | A Safari web app (**File → Add to Dock**) |
| Windows | An app installed with Microsoft Edge |
| Linux | None yet; the default browser is used |

Otherwise, or if the app cannot be started, the link opens in your default browser. Apps installed with Chrome or other browsers are not recognised. On Windows, if the app is already open, a second window appears. The way Buddy asks Edge for a particular page is not a documented interface, so an Edge update could make the app open on its home screen; choose **Default browser** if that happens.

To find the app, Buddy reads the web apps in your `Applications` folder on macOS, or the list of installed packages on Windows. Nothing about them leaves your computer.

## New versions

While it runs, Buddy asks GitHub once a day for the latest releases of this project. When there is a newer one, **Update available** appears in the Planner, in Settings, and in the tray menu, a small **Update** mark appears in the tray panel, and a dot marks the tray icon. **Install and restart** in Settings downloads the update, checks its signature, installs it, and restarts Buddy; nothing is installed until you press it. It is offered on macOS, Windows, and the Linux AppImage; with a deb or rpm package, or if it fails, **Download page** opens the release page and you install it yourself. The first version that has this button has to be installed by hand once. Installing and restarting reads one more file from this project's GitHub release, `latest.json`, and the update itself; nothing about you or your tasks is sent.

The request carries no token, server address, or task data. As with any web request, GitHub sees your IP address, and the request names the app (`buddy-for-opentodo`). Clear **Check for new versions** in Settings to turn it off.

## Calendar subscriptions

**Calendar subscriptions** lists the calendars from other places that OpenTodo reads, such as a team or holiday calendar. **Add a calendar** takes its iCalendar address (`https://` or `webcal://`), a name, and a colour; OpenTodo fetches it once before saving, so a wrong address is reported at once. **Update now** fetches again, **Edit** renames or recolours it (type a new address only to replace the current one), and **Remove…** asks first. These addresses are often private, so Buddy shows only the site, never the full address. Up to 10 calendars per account; the server's owner must have the feature on. The events show in the Planner's calendar and cannot be edited there.

## Your profile

**Your profile** shows your name and picture as teammates see them in OpenTodo. Type a new name and press **Enter** or **Save name** (1 to 80 characters). **Add a picture** or **Change picture** opens a file chooser; Buddy crops the image to a centred square and makes it 256 × 256, the size OpenTodo takes, so a very large file is fine. **Remove picture** takes it away. If OpenTodo refuses a change, its message appears under the section. Your e-mail address is changed in OpenTodo, because that needs a signed-in session, which Buddy does not hold.
## Weekly digest

**Weekly digest** turns OpenTodo's summary e-mail on or off and sets the day and hour it arrives. **Show digest** reads the setting from your server. The e-mail itself comes from your server, which must be able to send mail; accounts with end-to-end encryption have no digest, and Buddy says so.
## E-mail to task

**E-mail to task** is a secret address: an e-mail sent to it becomes a task in your Inbox. **Show address** reads it from your server and **Copy** puts it on your clipboard; **Hide** removes it from the window. Anyone who has the address can add tasks, so Buddy hides it until you ask, and you can list the senders that are allowed (empty means anyone with the address). **New address…** makes a new one and the old one stops working at once. The server must have e-mail capture turned on.

## Export your data

**Export your data** saves OpenTodo's full export of your account as one JSON file named `opentodo-export-YYYY-MM-DD.json` in your Downloads folder (a second one the same day gets `(2)`, and none replaces another). It asks first, because OpenTodo records every export in your server's security log and the file is not encrypted: keep it somewhere safe. For an [encrypted account](#end-to-end-encrypted-accounts) your own text in the file stays encrypted. The data goes from your server straight to the file; it never passes through Buddy's window. **Show in folder** opens the folder with the file selected. Attached files themselves stay in OpenTodo. If the export fails or is larger than 512 MB, no file is left behind.

## Notification channels

**Notification channels** sends your OpenTodo notifications to somewhere you already look: **ntfy**, **Pushover**, **Gotify**, or a **signed webhook** that your own service can check. **Show channels** reads them from your server; **Add a channel** asks for what the kind needs (an address and topic for ntfy, an application token and your user key for Pushover, an address and token for Gotify, an address for a webhook), the events to deliver, and whether to include task titles. **Test** sends a message now, **History** lists the last deliveries, **Turn off** and **Turn on** pause a channel, and **Delete…** asks first. OpenTodo turns a channel off after 20 failed messages in a row; turn it on again once it is fixed.

Tokens and keys are sent to your server and nowhere else. Buddy does not keep them, and the server never shows one again, so to replace one you type a new one. A webhook's **signing secret** is shown once, right after you add it (or ask for a new one): copy it then. A server's owner can switch channels off, and then Buddy says so. Each account has up to six channels.
## Connected apps

**Connected apps** lists the apps and AI apps signed in to your OpenTodo account: each with its name, for an AI app whether it can only read or can also change your tasks, and when it was last used. **Sign out…** asks first and ends that app's access, so it must connect again. Buddy never sees an app's token. An API token you made yourself is under **API tokens**.

## API tokens

**Show tokens**, in Settings, lists what has access to your account: each token's name, what it may do (*Full access*, *Read only*, *Assistant*), and when it was last used, with the one this app uses marked *This app*. **Revoke…** and then **Revoke** end another token at once, which also disconnects an AI app that used it. Buddy cannot revoke the token it uses, because that would sign it out: use **Sign out** for that. A token for yourself or another app is created in OpenTodo, which asks you to confirm it is you; signing in to Buddy with your password creates Buddy's own. The list is read only when you ask for it and is not kept.

## Sign out

Under **OpenTodo account**, a line says whether the server answers, which version it reports, and how long it took. Buddy asks your server's health address (`/api/v1/health`) when Settings opens and when you press **Check again**. Your token goes with the request, because OpenTodo tells its version only to someone signed in; no task is sent.

**Sign out…** under **OpenTodo account** removes the token and the account from this computer, after a confirmation. It also forgets the server address, the Favourites kept on this computer, the workspace shown, and the folded and hidden items; preferences such as shortcuts and the week start stay. The token itself keeps working until you revoke it in OpenTodo under **Settings → Integrations → API tokens**.

## What's new

After an update, Buddy shows once what changed, with a short silent clip for each item. It comes with the app, so nothing is downloaded to show it. **Skip** or **Escape** closes it, and **Settings → Help and feedback → What's new** shows it again. A new installation does not show it.

![The What's new screen](images/whatsnew.png)

## What is stored on your computer

| Item | Where |
| --- | --- |
| API token | Your operating system's credential store |
| Password and two-factor code | Not stored; used once to create the token |
| Encryption passphrase or recovery key | Not stored; used once to unlock the account |
| Key of an encrypted account | Your operating system's credential store if you chose **Stay unlocked on this computer**, otherwise in memory only |
| Server address and settings | Small files in the app's configuration folder |
| Calendar choices: last view, hidden calendars, what is shown and its colours, length of the Plan, week start, length of a day | The app's web view storage |
| Workspace choice: the one last shown, or All workspaces | The app's web view storage |
| Sidebar choices, and Favourites that are not in your account (identifiers of projects, labels, and views) | The app's web view storage |
| A random identifier of this installation, sent to your server when you change a favourite | The app's web view storage |
| Tasks, projects, labels, search results, calendar events | In memory only; project and label names for up to five minutes after they are read |
| Unsaved note or text | In memory only; quitting discards it |

There is no task database, offline queue, or copy of your workspace.

## What is sent, and to whom

The companion talks to **your OpenTodo server** using your token, over HTTPS (or plain HTTP if you chose it for a server on your own network, which anyone on that network can read). The project runs no server of its own and adds no analytics. The only other connections go to this project's GitHub releases, to [check for new versions](#new-versions) and, when you ask, to install one; you can turn both off. Links you open go to your default browser.

When you dictate in Quick Add, the recording is sent to your server to be turned into text, and dropped as soon as the words come back. Buddy asks your system for the microphone only then, and listens only between your two presses.

While the [calendar](planner.md#calendar) is open, Buddy reads from your server the tasks, the events of your other calendars, and the coming dates of repeating tasks for the days on screen.

The token is read only by the native part of the app. It is never given back to the window you type in, written to a settings file, put in a URL, or logged. Requests that carry it do not follow redirects.
