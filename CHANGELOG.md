# Changelog

This changelog records user-visible changes. Releases follow [Semantic Versioning](VERSIONING.md).

## [Unreleased]

### Added

**Account**

- **End-to-end encrypted accounts.** Connect as usual, then unlock the account with your encryption passphrase or recovery key. Buddy encrypts and decrypts on your computer, in the format of OpenTodo's own apps (`enc:v2:`, which needs OpenTodo 1.13.0 or newer), and can keep the key in your system's credential manager or ask each time. The server does not read what you type in Quick Add unless you allow it: choose dates with the buttons, or turn that on in Settings. Attaching files and a few other things are not open to other apps on encrypted accounts yet; the [guide](guide/settings-and-privacy.md#end-to-end-encrypted-accounts) lists them ([#87](https://github.com/OpenTodoApp/buddy-for-opentodo/issues/87)).

**Planner**

- **One list of favourites.** Favourites in the Planner's sidebar are now those of your OpenTodo account, in the same order as in the web app. The star, `f`, and the sidebar's menu add and remove them there, so a change shows in both. The ones you had marked in Buddy move to your account. With an older server, or a token limited to some workspaces, they stay on this computer as before. Needs OpenTodo 1.33 or newer on your server ([#304](https://github.com/OpenTodoApp/buddy-for-opentodo/issues/304)).

- **Attach files to a note with a button.** **Attach** is there when you write a new note and when one is open, and files can be pasted too, besides being dropped. Pictures go into the text of a note you can edit. Files of a new note are sent when it is created.

**Desktop**

- **Interface size.** Settings offers Standard, 115%, and 125%, which make the text and controls of every Buddy window larger, on this computer. The windows grow with them, as far as the screen allows ([#326](https://github.com/OpenTodoApp/buddy-for-opentodo/issues/326)).

### Fixed

- **Long descriptions.** The task screen in the Planner now takes the height of the window, and the description grows with its text. One scroll bar moves the whole task, instead of a four-line box that scrolled inside it ([#347](https://github.com/OpenTodoApp/buddy-for-opentodo/issues/347)).
- Quick Add keeps the start time of a line such as "start friday 9am" and the time sector of one such as "this week". The preview showed them, but the task was created without them ([#342](https://github.com/OpenTodoApp/buddy-for-opentodo/issues/342)).
- On Linux, dictating in Quick Add can use the microphone. When there is none, Buddy says so. On Ubuntu 24.04, recording starts but can still end with "Nothing was recorded." ([details](guide/quick-add.md#dictate)).
- On Windows, Buddy starts again after Quick Add is given a shortcut with the Windows key. The tray menu shows no shortcut for such a combination, and nothing needs to be deleted or set again.
- In a long note beside a project's tasks, the formatting bar no longer covers **Open in Notes** and the close button when you scroll.
- In a small window, the Planner's sidebar scrolls instead of cutting its last entries, Notes keeps the note readable beside its calendar, and the calendar's days, subtitle, and key hints are no longer cut off.
- A right click no longer opens a browser's menu with Back, Forward, and Reload. In text fields and on selected text, the menu with Cut, Copy, Paste, and Select All stays.

## [0.13.0] - 2026-12-30

Buddy 0.13.0 brings your objectives, saved views, and Today's focus to the Planner, starts the tray panel with that focus, lets you sign in with your e-mail and password, and gives you more say over how Buddy opens on your desktop.

Thanks to @mcdax, who wrote the tray click setting, Today's focus, the sidebar menu, and two Linux fixes (#301, #302, #303, #316, #318, #323); to @Robubble, who asked for the shortcut and Quick Add position settings (#306, #307); to @teranex, who reported that reminders stayed on screen (#294); and to @simzdk, who keeps testing Buddy on Linux and Wayland.

### Added

**Planner**

- **Objectives.** A new page of the Planner (`g o`) keeps up to five short objectives for this quarter, this week, and next week, and the calendar's **Plan** shows them above the days. Write one after another with **Enter**, check them off, reorder them, and carry over what last week or last quarter left open; every change offers **Undo**. They are the objectives of your OpenTodo account, so the web app shows the same ones. Needs OpenTodo 0.21 or later ([#111](https://github.com/OpenTodoApp/buddy-for-opentodo/issues/111)).
- **Your saved views.** The list views you made in OpenTodo are in the Planner's sidebar, under **Views**. Open one with a click or with `g` **⇧V** and work on its tasks with the same keys as the other lists. The server chooses and sorts the tasks and Buddy shows them under the view's own grouping, so you see what OpenTodo shows. Press `f` to keep a view in Favourites. Needs OpenTodo 1.21.1 or newer on your server ([#84](https://github.com/OpenTodoApp/buddy-for-opentodo/issues/84)).
- **Today's focus.** The tasks you pick for Today's focus in the OpenTodo web app now come first in the Planner's Today and in the tray panel, in the same order and also without a date. You still pick them in the web app ([#315](https://github.com/OpenTodoApp/buddy-for-opentodo/issues/315)).
- **A menu in the sidebar.** Right-click a project or a label, or press **⇧ F10** on it, to rename it, add it to Favourites, or delete it, and archive a project, without opening it first. A saved view offers Favourites. The list you have open stays open unless it is the one that goes away ([#305](https://github.com/OpenTodoApp/buddy-for-opentodo/issues/305)).
- **Archive a section.** **Rename** on a project's section now also offers **Archive**, and an archived one offers **Unarchive**, both with Undo. The tasks in it do not change. Needs OpenTodo 1.24 or later.

**Desktop**

- **Choose where Quick Add opens.** Settings offers where you left it (as before), the center of the screen with the pointer, at the pointer, or the center of the main screen. The floating Planner and Settings open there too. Not available on Wayland, where the desktop places windows ([#307](https://github.com/OpenTodoApp/buddy-for-opentodo/issues/307)).
- **A shortcut to open the Planner.** **⌘⌥P** (macOS) or **Ctrl+Alt+P** opens the Planner from any app, as the tray's Open Planner does, and can be changed in Settings with the other shortcuts. `buddy --planner` does the same where a desktop grants no global shortcuts ([#289](https://github.com/OpenTodoApp/buddy-for-opentodo/issues/289)).
- **Remove a global shortcut.** **Remove** beside each shortcut in Settings leaves that action without one and frees the combination for other apps, with **Undo**. On Windows and Linux, Settings and the tray panel now write shortcuts with the names of those keyboards, such as `Ctrl + Alt + J`, and Settings says that the Windows key can be used ([#306](https://github.com/OpenTodoApp/buddy-for-opentodo/issues/306)).
- **The Planner on a tray click.** **Settings → A click on the tray icon opens** chooses between the tasks, as before, and the Planner.

**Notes**

- **n** on the Notes page starts a new note, the same as **New note**, in the list and in the Journal ([#285](https://github.com/OpenTodoApp/buddy-for-opentodo/issues/285)).

**Account**

- **Sign in with your e-mail and password.** Connect without copying a token: enter your server, e-mail, and password, and your two-factor code if you use one. Buddy creates an API token on your server, keeps only that, and signs out. With a passkey or single sign-on, or on a plain HTTP address, use a token as before ([#159](https://github.com/OpenTodoApp/buddy-for-opentodo/issues/159)).

### Fixed

**Tasks and reminders**

- **A reminder that repeats until the task is done** now does so in Buddy. OpenTodo 1.21.1 and later let a reminder come back every 15 minutes to 4 hours, and Buddy showed it only once. The task screen says how often each reminder repeats, and clicking it lets you choose.
- **A reminder leaves when you deal with it elsewhere.** Complete or delete the task on another device and its reminder card closes in Buddy too, usually within 15 seconds; one you snooze or dismiss elsewhere now closes as quickly ([#294](https://github.com/OpenTodoApp/buddy-for-opentodo/issues/294)).
- **A task for several people shows for each of them.** OpenTodo 1.31 lets a task in a shared project have more than one assignee, and Buddy looked only at the first, so your task could be missing from Today, the calendar, and the tray. Now it is listed for everyone it is assigned to; the task screen names them all, and **Assignee** (⇧ A) adds or takes off one person at a time.
- **Multiple choice custom fields** now show on the task screen with the other custom fields; Buddy left them out before. Pick several options from the list, one after another. Needs OpenTodo 1.31 or later, which has this kind of field.
- A project with no open tasks now shows its groups, with **No section 0**, like one that has tasks, instead of the "Nothing open" message ([#287](https://github.com/OpenTodoApp/buddy-for-opentodo/issues/287)).
- A section archived in OpenTodo no longer stays among a project's sections: it moves with its tasks to a folded **Archived sections** at the end of the list, as in the web app.

**Linux**

- On Linux, a left click on the tray icon opens and closes the task panel, as on macOS and Windows; the menu is on the right click. Before, both opened the menu. A panel that has only the older system tray no longer shows the icon, and the running timer is in the icon's tooltip instead of beside it.
- In the Linux AppImage, **Open OpenTodo** and other links open the browser even if it cannot run with the libraries Buddy brings along. A Flatpak browser on a recent distribution did not start.
- On Linux, Quick Add, Settings, Account and the Planner page no longer leave a transparent margin around the card. A compositor that draws a focus frame behind the window, such as niri, showed it as a coloured border (#80).
- On Linux, a reminder and the tray's task panel have no transparent margin either, and a reminder no longer leaves an empty space below its card (#80).

**Notes and Settings**

- The formatting bar now shows while you write a note beside a project's tasks, and a Journal entry, as it does on the Notes page ([#283](https://github.com/OpenTodoApp/buddy-for-opentodo/issues/283)).
- Settings opened from the tray now closes with one press of Escape instead of going to Quick Add first. Opened from Quick Add or the Planner, it still goes back there, and its back button says which (#80).
- Settings shows the version of your OpenTodo server again. Since OpenTodo 1.21.1 the server tells it only to someone signed in, so Buddy now sends your token with that request, to your own server only.

## [0.12.0] - 2026-12-18

Buddy 0.12.0 is about your notes and about changing your mind: undo a change to many tasks, see what links to a note, start the note of any day, and keep notes inside a project.

Thanks to @simzdk, who keeps testing Buddy on Linux and Wayland.

### Added

- **Linked references in a note.** Under a note, a list shows the notes, tasks, and projects that link to it, each with the line around the link; click one to open it. They are worked out from the notes Buddy reads, nothing more is stored ([#137](https://github.com/OpenTodoApp/buddy-for-opentodo/issues/137)).
- **Undo for a change to several tasks.** After completing, dating, prioritising, filing, or labelling marked tasks, the message offers **Undo** (⌘Z), which puts each task back as it was. A series, a task whose section or time would be lost, and a label a task already had are left as they are, and the message says how many (#133).
- **Create the daily note of a day.** On an empty day in Notes, **Create it and write** (Enter) makes the note with your template, as OpenTodo does, and opens it here. From now on, the Journal and every capture to the note of the day write in that same note, the one OpenTodo and its links use; a day that already has a note named “Daily · date” keeps it. A server older than OpenTodo 1.21 still gets the web page and the older note ([#83](https://github.com/OpenTodoApp/buddy-for-opentodo/issues/83)).
- **n** on the task screen moves to the box for a new comment, in Quick Add and the Planner (#273).
- **Notes inside a project.** A project's page lists its notes as a Notes group above its tasks, with **Add note** that files the new note in the project. A click opens a note beside the list, where you read it and write in it with a click; it saves as you type, and **Open in Notes** goes to the full page.

### Fixed

- A fenced code block in a note is now drawn as one box in a monospace font, with its ``` fences hidden until the cursor is inside it (#275).
- Settings no longer jumps back to Quick Add right after opening from the tray on some Wayland setups: a repeating Escape key event is now ignored instead of going back a page (#80).

### Changed

- Releases and CI build faster and recover from a failed platform without starting over: a version mismatch fails in seconds, platforms build independently, a single platform can be built again by hand, and the Rust build is cached (#271).

## [0.11.0] - 2026-12-15

Buddy 0.11.0 brings more of OpenTodo to your desktop: change many tasks at once, habits you can make and shape, your own fields on a task, a Journal for your days, and a Settings page that covers your notification channels, weekly digest, e-mail to task, calendars, and connected apps.

Thanks to @ollisulopuisto, who wrote the Show in the Dock setting (#236); to @driftywinds, who asked for the portable Windows build (#233); and to @simzdk and @teranex, who tested Buddy on Linux and Wayland.

### Added

**Tasks and the Planner**

- **Change several tasks at once.** In a list, press **x** (or Shift with an arrow, or tick the box that shows on a row) to mark tasks, then complete them, set their date, priority, or project, or add a label from the bar at the bottom. Each task is one request to OpenTodo; the message says how many were changed, and a task that failed stays marked. Esc clears the marks. ([#133](https://github.com/OpenTodoApp/buddy-for-opentodo/issues/133))
- **Delete projects, labels, and sections, and reorder projects.** The edit form of a project, label, or section has **Delete…**, which asks first: a project goes to the OpenTodo Trash and comes back from Buddy's Trash, a section leaves its open tasks under No section, and a label is removed from the lists. Drag a project in the sidebar, or press **Alt ↑ ↓**, to move it among the projects of the same parent. ([#222](https://github.com/OpenTodoApp/buddy-for-opentodo/issues/222))
- **Custom fields on a task.** The task screen shows the custom fields you defined in OpenTodo for its project, such as a client, a cost, a stage, a date, or a checkbox, and edits them one at a time. An empty value clears the field, and OpenTodo's own message appears when it refuses one. Defining the fields themselves stays in OpenTodo. ([#112](https://github.com/OpenTodoApp/buddy-for-opentodo/issues/112))
- **Change a repeating task from a date on.** In the calendar, open a coming date of a repeating task and choose **Change from here on…** to give the series a new time, a new repeat, or both, starting on that date. The dates before stay as they are. The change cannot be moved back from Buddy, and the window says so first. ([#114](https://github.com/OpenTodoApp/buddy-for-opentodo/issues/114))

**Habits**

- **Habits, complete.** Make a habit in Buddy (on days, times a week or month, or an amount a day, with a part of the day, a tiny version, a routine, and a colour), edit it, graduate or resume it, stop tracking it, or delete it. The Habits screen has tiles for today, the last seven days, and your best streak, the habits by part of the day with their last week, and a Graduated group. A habit's page shows its streak, best streak, strength, a month, the days of the week, the past year, your notes, and the last 31 check-ins to correct, with the tiny version and a note. ([#135](https://github.com/OpenTodoApp/buddy-for-opentodo/issues/135))

**Notes**

- **Shelved notes.** A note you shelve in OpenTodo no longer shows in Buddy's Notes list, as on the web, and the **⋯** menu can shelve a note or bring it back, with Undo. A **Shelved** choice in the list's filter shows them, and search still finds them. ([#238](https://github.com/OpenTodoApp/buddy-for-opentodo/issues/238))
- **A Journal for your days.** Beside **List** in Notes, **Journal** shows your daily notes one after another, newest first, with today at the top and the calendar beside it. Move by day with the arrow keys, between notes with **j** and **k**, and press **Enter** to write in a day, which creates its note when it has none. The lines added by the daily note shortcut now show in the calendar too. ([#240](https://github.com/OpenTodoApp/buddy-for-opentodo/issues/240))

**Settings and your account**

- **Calendar subscriptions.** Under **Calendar subscriptions** in Settings, add a calendar from another place (an iCalendar or `webcal://` address), rename or recolour it, turn it on or off, update it now, and remove it. Their events already show in the Planner. ([#141](https://github.com/OpenTodoApp/buddy-for-opentodo/issues/141))
- **Weekly digest.** Under **Weekly digest** in Settings, turn OpenTodo's weekly summary e-mail on or off and choose its day and hour. ([#154](https://github.com/OpenTodoApp/buddy-for-opentodo/issues/154))
- **E-mail to task.** Under **E-mail to task** in Settings, show and copy your secret address for forwarding e-mail into the Inbox, turn capture on or off, list the senders that are allowed, and make a new address. ([#153](https://github.com/OpenTodoApp/buddy-for-opentodo/issues/153))
- **Connected apps.** Under **Connected apps** in Settings, see the apps and AI apps signed in to your account, what an AI app may do and when it was last used, and sign one out. ([#149](https://github.com/OpenTodoApp/buddy-for-opentodo/issues/149))
- **Your name and picture.** Settings shows your name and picture from OpenTodo, with **Save name**, **Add a picture** or **Change picture**, and **Remove picture**. A picture you choose is cropped to a square and made 256 × 256 here, as OpenTodo asks. Your e-mail address is still changed in OpenTodo. ([#161](https://github.com/OpenTodoApp/buddy-for-opentodo/issues/161))
- **Export your data.** **Export your data** in Settings saves OpenTodo's full export of your account as a JSON file in your Downloads folder, after a confirmation that says OpenTodo records each export in your server's security log and that the file is not encrypted. The data goes straight to the file and never passes through the window, and **Show in folder** finds it. ([#119](https://github.com/OpenTodoApp/buddy-for-opentodo/issues/119))
- **Notification channels.** Under **Notification channels** in Settings, add a channel that delivers your OpenTodo notifications to ntfy, Pushover, Gotify, or a signed webhook; choose which events it carries, turn it on or off, send a test, read its last deliveries, and delete it. The server keeps every token and key and never shows one again; a webhook's signing secret is shown once, with a button to copy it. ([#162](https://github.com/OpenTodoApp/buddy-for-opentodo/issues/162))

**On your desktop**

- **A portable Buddy for Windows.** Download `…_x64-portable.zip`, unzip it anywhere, such as a USB drive, and open the program: no installer and no administrator rights. Its settings are kept in a `data` folder beside the program, and **Install and restart** replaces the program in place. Your token stays in each computer's credential store, so enter it again on every computer. ([#234](https://github.com/OpenTodoApp/buddy-for-opentodo/issues/234))
- **Show in the Dock on macOS.** Choose Menu bar only to hide Buddy's Dock icon, which also takes it out of the app switcher. The menu bar icon and the shortcuts still open Buddy, and the choice is kept on this computer.

### Fixed

- **The Inbox lists what OpenTodo lists.** A task with no project but a do-on date, a start date or Someday, or a time sector is planned, so it is no longer in Buddy's Inbox or its count, as in OpenTodo. A repeating task or habit set for a day no longer shows there as something to sort.

### Changed

- The website is now at `buddy.open-todo.app`, and the README and the site's own address point there. The old address keeps redirecting.
- Buddy now lives in the OpenTodoApp organization, at `OpenTodoApp/buddy-for-opentodo`. The website is at `opentodoapp.github.io/buddy-for-opentodo`, and the links in the README, the guide, the issue forms, and the release notes point there. The README and the site describe Buddy as a community app for OpenTodo, hosted in that organization and maintained by @giba0.

## [0.10.3] - 2026-12-13

A fix for Linux desktops.

### Fixed

- **On Linux, Quick Add's window now shrinks to its card** on openbox, AwesomeWM, and sway, where 0.10.2 left it at its full height. ([#226](https://github.com/OpenTodoApp/buddy-for-opentodo/issues/226), [#80](https://github.com/OpenTodoApp/buddy-for-opentodo/issues/80))

## [0.10.2] - 2026-12-12

A way to open Quick Add on desktops without global shortcuts, a window that fits it on Linux, and the move to a new repository address prepared.

### Added

- **A command for Quick Add.** `buddy --quick-add`, `--note`, and `--daily` open Quick Add on a task, a new note, or the note of the day, in the running copy or by starting it. On a Wayland desktop, which grants no global shortcuts, bind a key to one of them in your compositor. ([#224](https://github.com/OpenTodoApp/buddy-for-opentodo/issues/224))

### Changed

- Buddy looks for new versions at the address the repository is moving to, `OpenTodoApp/buddy-for-opentodo`, and at the current one if that does not answer yet, so that version checks and **Install and restart** keep working after the move.

### Fixed

- **Shortcuts that are not in force are said in Settings.** When the system does not accept a global shortcut, Settings says so next to it, and on a Wayland desktop, which grants no global shortcuts, it points to the command that opens Quick Add. ([#225](https://github.com/OpenTodoApp/buddy-for-opentodo/issues/225))
- **On Linux, Quick Add's window is as tall as what it shows**, instead of a transparent window several times taller than its card, so a compositor's focus outline follows the card. ([#226](https://github.com/OpenTodoApp/buddy-for-opentodo/issues/226))

## [0.10.1] - 2026-12-11

Fixes found after 0.10.0, one of them reported on Reddit.

### Fixed

- **Keyboard in the sidebar**: after you Tab to a button in the Planner's sidebar, the arrow keys move to the previous or next one (and sideways among the icons at the foot), instead of moving the list behind it. **Enter** opens the view and hands the arrows back to the list, and **h** returns to the sidebar on the open view. ([#218](https://github.com/OpenTodoApp/buddy-for-opentodo/issues/218))
- A stored global shortcut that equals another action's default no longer leaves two actions on one key at startup: the shortcut you stored is kept, and the other action takes a free one, shown in Settings. ([#212](https://github.com/OpenTodoApp/buddy-for-opentodo/issues/212))
- A task or page asked for from the tray or Settings while the note of the day is open is no longer lost: an empty line gives way to it, and a line with text stays and says to finish or clear it first. ([#213](https://github.com/OpenTodoApp/buddy-for-opentodo/issues/213))
- An entry of the note of the day keeps its blank lines and indentation. ([#214](https://github.com/OpenTodoApp/buddy-for-opentodo/issues/214))

## [0.10.0] - 2026-12-11

The task screen becomes a complete place to work: subtasks, comments with mentions, time, reminders, repeating, assignee, and start date are all there, and lists can be put in your own order. Quick Add captures notes as quickly as tasks, with a shortcut for each and one for a note of the day.

### Added

**On the task screen**

- **Subtasks**: see them with their progress, complete, reopen, open, and add one (**a**). Completing a task completes its open subtasks, as OpenTodo does by default, and **Undo** reopens them. ([#73](https://github.com/OpenTodoApp/buddy-for-opentodo/issues/73))
- **Comments**: read the thread, add a comment, reply, and edit or delete your own. ([#74](https://github.com/OpenTodoApp/buddy-for-opentodo/issues/74))
- **Mentions** in comments: type **@** and a name to name a member of a shared project, who is told by OpenTodo, and comments show the author's name instead of *A teammate*. ([#106](https://github.com/OpenTodoApp/buddy-for-opentodo/issues/106))
- **Reactions** on comments: see who reacted with which of the six reactions, and add or take away yours. ([#105](https://github.com/OpenTodoApp/buddy-for-opentodo/issues/105))
- **Reminders**: see them, add one before the due time or the deadline or at a chosen time, change it, and remove it, with Undo. ([#75](https://github.com/OpenTodoApp/buddy-for-opentodo/issues/75))
- **Repeat** (`r`): choose how a task repeats, such as every weekday or every 2 weeks, or write it in words. OpenTodo reads the words into its own rule, and **Stop repeating** ends it.
- **Assignee** (**⇧ A**): give a task in a shared project to one of its members, or to nobody. Only names are listed, and the row appears only when there is someone to choose.
- **Start date** (**⇧ S**): choose the day a task becomes relevant, and draw it across the days up to its do date or back to one day.
- **Time spent**: the time entries of a task with their total, and a way to correct their start, end, and note, or delete one, with **Undo**. ([#110](https://github.com/OpenTodoApp/buddy-for-opentodo/issues/110))
- **History** (who changed what and when) and **Activity** (who did what, comments included) of a task, read from OpenTodo only when you open them. ([#82](https://github.com/OpenTodoApp/buddy-for-opentodo/issues/82))
- **Delete a task** from the Planner: **⌫** on a list row, or **⌘ ⌫** on the task screen. It goes to the OpenTodo Trash with its subtasks, and **Undo** brings it all back. ([#76](https://github.com/OpenTodoApp/buddy-for-opentodo/issues/76))

**Your own order**

- Reorder tasks in the Inbox, projects, and labels: drag a task above or below another, or press **Alt ↑ / ↓** (with **Shift** for the top or bottom). A line shows where it lands, subtasks move with their parent, and **Undo** puts it back.
- Reorder **sections** (drag the grip beside a heading) and **labels** (drag in the sidebar), or use **Alt ↑ / ↓** on either, with **Undo**.
- Today and Upcoming can follow OpenTodo's manual order: a button at the top right switches between **By date** and **Manual order**, and tasks then move within their group or day like any other list.

**Around the Planner**

- A **Trash** page (**g x**) lists deleted tasks and notes, restores them, deletes one for good, or empties the Trash, after a question.
- **Notifications**: a bell at the foot of the sidebar with the unread count, and a list of what OpenTodo tells you (assigned to you, mentioned). Click one to open its task and mark it read. ([#129](https://github.com/OpenTodoApp/buddy-for-opentodo/issues/129))
- **Activity** of a project (the clock beside its title, or `i`): who did what, comments included, newest first.
- **History** of a note, at the bottom of the note, read from OpenTodo only when you open it. ([#107](https://github.com/OpenTodoApp/buddy-for-opentodo/issues/107))
- **API tokens** in Settings: see what has access to your account and when each token was last used, and revoke the ones you no longer use.
- **Settings** shows whether your OpenTodo server answers, the version it reports, and its response time, with **Check again**. ([#157](https://github.com/OpenTodoApp/buddy-for-opentodo/issues/157))
- **Sign out** in Settings removes the account and its token from this computer. Connecting another account now also removes the earlier one's token.
- **Settings** has a **Buy me a coffee** button that opens the author's page in your browser.

**Quick Add**

- **Dictate** a task: the microphone button or **⌘⇧D** records a phrase of up to a minute, your OpenTodo server turns it into text, and the line is read as if you had typed it.
- **`>a`** adds a line at the end of a note, or of a task's note, without opening it or replacing anything.
- Quick Add's task search can move the task you opened to the Trash, with **Undo**, as the Planner does.
- **A shortcut of its own for notes.** A second global shortcut (Settings, **New note shortcut**; **⌘ ⌥ Space** by default) opens Quick Add straight on a new note: the first line is the title, **Shift Enter** writes the body, and files pasted or dropped are attached. The task shortcut is unchanged.
- **A note for the day.** A fourth global shortcut (Settings, **Daily note shortcut**; **⌘ ⌥ J** by default) opens one line with today's note below it. **Enter** adds the line, with its time, to a note named "Daily · date", creating it on the first entry, and the note below shows everything added so far, so the end of the day is one note to read. `>d` does the same from Quick Add, and a task you were typing becomes the entry. It is an ordinary note in OpenTodo. The separate-note shortcut stays for one note per idea. Paste, drop, or **Attach** files on an entry: they are sent when you press **Enter**, pictures show in the note, other files are attached to it and named in the entry, and the note's files are listed as chips under the text, each with a × that removes it after a confirmation. The files of a note in the Planner have the same ×.
- **Task or note, one key away.** **⌘ ⌥ X** turns the task you are typing into a note, and the note back into a task, keeping the title and the text, so a wrong guess costs nothing. An empty note left open gives way to the task bar the next time you open Quick Add.

**Notes**

- A note can be created, renamed, given a project and labels, and moved to the Trash (with Undo) on the Notes page, and the list filtered by project or label.
- **⌘ K** in the Planner searches tasks, note titles and text, projects, and labels in one place.
- **[[** in a note links tasks, notes, and projects, and a task lists the notes that link to it. A linked note can be shown as a card inside another note.
- A note can be turned into a task, with Undo, and **Settings** chooses how notes open.
- A formatting bar and a **/** menu in notes, and **⌘ B**, **⌘ I**, and **⌘ K** for bold, italic, and links.
- Files dropped on an open note are attached to it, as they already could be on a task and in Quick Add. Each file listed under a note has a **×** that removes it from OpenTodo after you confirm; OpenTodo cannot take that back, and text that mentions the file stays.
- **Notes with the keyboard**: **j** and **k** (or the arrows) move along the list, **Enter** writes in the open note with the cursor after the last line, **Esc** returns to the list, and a footer lists the keys, as the calendar's does.
- A **What's new** tour with a short clip for each highlight of this release.

### Changed

- The user guide is now part of the website, with a menu, an "on this page" list, and previous/next links, instead of a list of files on GitHub.
- Lists show how many of a task's subtasks are done (for example `1/3`) next to its title.
- In the calendar, the arrows now only **choose** a task or event, as they do in a list; **p** picks the selected task up, and then they move it. **Enter** saves, **Esc** puts it down, and **Enter** on a task that is not picked up opens it. **Shift** and **Alt** with an arrow still change the days of a task that spans several.
- The Planner's sidebar follows the web's order: Inbox, Today, Upcoming, Calendar, Anytime, then Habits, Notes, and Trash.

### Fixed

- Completing a task leaves its open subtasks alone when your OpenTodo account is set to keep them, as the web does.
- Tables are drawn while you edit a note, not only in Preview, with the formatting and links of their cells.
- A note is no longer reported as changed elsewhere when only its version changed and its text did not.

### Known limits

- Projects cannot be reordered yet: OpenTodo does not document a position for them. A request is open with the OpenTodo maintainer.
- Deleted projects, sections, and labels are not listed in the Trash, because OpenTodo does not offer a way to list them.
- Linux packages have not been runtime-validated.

## [0.9.0] - 2026-12-08

Notes come to Buddy, and the Planner can have a window of its own.

### Added

- A **Notes** screen (**g e**) that lists your notes, with their pictures and links, and a calendar of daily notes with the week's tasks and events.
- Notes can be edited, with **Edit**, **Split**, and **Preview** views. A note changed elsewhere is never overwritten.
- Drawings with Excalidraw: create one in a note, saved as an attached picture, and edit it again.
- Tables, `==highlight==`, footnotes, and callouts are drawn in notes and task descriptions, and attached pictures are shown in a task's description.
- The Planner can open as an ordinary window that you can minimise, maximise, and leave open (**Settings → Open the Planner as**). It remembers its size and place, and opens when Buddy starts or is opened again.
- A **What's new** screen after an update, with a short clip for each highlight.
- **Report a problem** and **Suggest a feature** in Settings and the tray menu, opening GitHub with the version and system filled in.

### Fixed

- On Windows and Linux, opening Buddy while it is running no longer starts a second copy.
- The lists in Settings can be chosen from when the floating window is over a full-screen app.

### Known limits

- Linux packages have not been runtime-validated.
- A daily note can be opened and edited but not created in Buddy: an empty day opens OpenTodo.
- End-to-end encrypted accounts are not supported.

## [0.8.0] - 2026-12-07

The first version without the `-alpha` suffix. Buddy is still before 1.0.

### Added

- A **Habits** screen (**g h**): today's progress, checking in, logging another amount, and correcting the last 14 days.
- Connect over plain HTTP to a server on your own network (`localhost`, a private address, or a `.local` name), after a warning, as the OpenTodo Android app does. Public addresses still need HTTPS. ([#43](https://github.com/OpenTodoApp/buddy-for-opentodo/issues/43))
- Move a task between the sections of a project or of the Inbox: **⇧ M**, or drag it by its title; **⌘ Z** moves it back. Empty Inbox sections are now listed.
- Create projects and labels, rename them and change their colour, archive a project, and add or rename sections, from the Planner. Deleting and reordering stay in OpenTodo.
- **Favourites** in the Planner's sidebar: open a project or a label and press `f`, or choose the star beside its name. They are kept on this computer and are separate from the favourites of the OpenTodo web app.

### Known limits

- The new features were tried on macOS. They have not been tried on Windows or Linux.
- The in-app update has not yet been tried on a real installation: updating from `0.7.0-alpha.1` to this version is its first use. If it fails, use the download page.
- Habits: up to 40 are listed; clearing a day does not bring back a repeating date that moved on; the screen is not offered under All workspaces.
- There is no sign out yet. To remove the token, delete the credential store entries named in the installation guide, and revoke it in OpenTodo.

## [0.7.0-alpha.1] - 2026-12-07

### Added

- **Install and restart** in Settings updates Buddy in place: it downloads the new version, checks its signature, installs it, and restarts. Nothing is installed until you press it, and turning off version checks turns it off too. Available on macOS, Windows, and the Linux AppImage; other installs keep the download page. The signature is the project's own update key, not an Apple or Microsoft signature, so macOS and Windows still treat the app as unsigned. The first version with this button has to be installed by hand.
- In Month, Plan, and Week, drag either end of a task over several days to change its first or last day. Drag the right end of a task of one day to make it span days; OpenTodo then also defers it until the first day. A task that already has a start date keeps it. **⌘ Z** takes the change back.
- The Planner's Inbox is grouped by your Inbox sections (OpenTodo 1.17), with tasks outside any section first. Create and manage sections in OpenTodo.
- A new version is now marked where you look: a small **Update** mark in the tray panel's footer and a dot on the tray icon, besides the entry in the tray menu. Both go away when the check is turned off.

### Changed

- The Planner, the tray, and Quick Add load with fewer and faster requests: project and label names are kept in memory for up to five minutes, the connection to your server stays open longer, and the calendar asks for the dates of eight repeating tasks at a time. A project renamed elsewhere can take those minutes to show; **Refresh** reads it at once.
- The tray panel is wider (420 instead of 376 points), so that a 12-hour time such as "Updated 7:14 PM" no longer wraps.

### Fixed

- A repeating task you left open reminds you again on its later days, as OpenTodo 1.17 does. A habit you graduated shows no reminder.
- Completing a habit that counts an amount, such as 8 glasses a day, adds its step to today, as OpenTodo does, instead of finishing the whole day. This applies to the Planner, the calendar, the task screen, the tray panel, and **Done** on a reminder.

### Known limits

- The in-app update has not been tried on a real installation: that needs the version after this one. If it fails, use the download page. After an update the system may warn again, and macOS may ask for your Keychain password.
- Dragging has not been tested on Windows and Linux.
- The faster loading has not been measured.
- A habit check-in has no Undo in Buddy.
- Inbox sections and repeating reminders need OpenTodo 1.17 or newer.

## [0.6.0-alpha.1] - 2026-12-06

### Added

- Drag and drop on the calendar. Drag an Inbox task onto the Plan, or onto a day or an hour in Day and Week, where `l` shows the Inbox beside the calendar. Drag a block in Day or Week to another time or day, or into Any time, in steps of 15 minutes, and its bottom edge to change its length. In Month and Plan, drag a task to another day; it keeps its time. Drag a task that spans days and all its days move together, in Month, Plan, and Week. A drop saves at once and **⌘ Z** takes it back; **Esc** cancels a drag. Events of other calendars, deadlines, completed tasks, and a series' own date cannot be dragged. Dragging the ends of a bar and resizing from a block's top edge are not in yet.
- A dark appearance that follows the system's light or dark setting.
- `BUDDY_TIMING=1`, set when you start Buddy, prints how long each request to your server takes. It prints no task text, query, or token.
- A guide section on moving with the mouse, the appearance and clock, the default reminder, and a slow Planner, with pictures of the dark appearance.

### Changed

- Times of day follow the time format chosen in OpenTodo (12-hour or 24-hour), read from your server now and then with the tray's update, not for each time shown. With a server that does not send it yet, or before it is read, they follow the system's clock instead of always showing 24-hour times.
- Quick Add gives a task with a date the default reminder set in OpenTodo's settings, as the OpenTodo apps do, unless the line already sets a relative reminder.
- Times of day are drawn faster, and the account's time format is read from the server at most once every 15 minutes.
- Buddy keeps its connection to your server open and asks for compressed answers, so the Planner and the calendar load faster, most of all on a server that is far from you. Coming back to the window within a minute of the last read no longer reads everything again; the Refresh button does.

### Known limits

- Drag and drop has been tested on macOS only. Please report what you find on Windows and Linux.
- The dark appearance has been tested on macOS and Windows.
- The time format needs a server that sends it, which released OpenTodo servers do not yet. Until then Buddy follows the system's clock, so a computer set to a 12-hour clock now shows 12-hour times.

## [0.5.0-alpha.1] - 2026-12-06

### Added

- Workspaces (`g ⇧W`, `>gh`): with two or more, a switcher at the top of the sidebar, All workspaces for Today, Upcoming, and the calendar, and every list narrowed to the chosen one.
- Anytime (`g n`, `>gn`): open tasks with no date, by project, long projects shortened until asked for.
- An Agenda in the calendar (`g ⇧A`, `>ga`): the coming week as a list, with a line at the present time. The foot of the sidebar names what is under way today or what comes next.
- Projects and labels in the Planner's sidebar, with counts and folding, found with `g /`, `g ⇧P`, or `g l`. Open one to work on its tasks, a project by section and a label by project; `q` adds a task there. `[` hides the sidebar.
- A calendar in the Planner, by day and by week: tasks by their do date and time, read-only events of your other calendars, and the coming dates of repeating tasks. Select, open, complete, and add tasks from the keyboard; move a task with the arrows and save with Enter, with Undo. Open it with `g d`, `g w`, `>gd`, or `>gw`.
- In the calendar, change a task's length with Shift and the up or down arrow, and complete, skip, or move one date of a repeating task, with Undo where the server allows it.
- Settings for the first day of the week and the length of a day, against which planned time is shown.
- A read-only Quarter (`g q`, `>gq`): the three months side by side, with bars for each day, rings for events, a mark on days over their length, and the keyboard to choose and open a day.
- A Plan of the coming 3, 7, 14, or 21 days (`g ⇧C`, `>gc`) with planned time against the length of a day, and planning of Inbox tasks onto those days from the keyboard (`l`), with Undo.
- Tasks over several days on the calendar, from their start date to their do date: bars in Week and Month and a place such as "Day 2 of 3" in Day and Plan. Arrows move all the days; with Shift, the last day; with Shift and Alt (Option), the first.
- Deadlines on the calendar, marked with a diamond on their day; `d` changes the selected one. In Week, overlapping blocks are stacked so their titles stay readable.
- A Month calendar (`g m`, `>gm`), and a view menu (`v`) to hide completed tasks or repeating dates, colour tasks by project, label, or priority, and choose calendars.

### Changed

- **Open OpenTodo** and task links open in the web app installed for your server, when there is one: a Safari web app on macOS, or a Microsoft Edge app on Windows. Otherwise the default browser is used, as before. Settings has a choice to always use the browser. On Windows, an app that is already open gets a second window.
- Windows has been tested by the project owner.

## [0.4.1-alpha.1] - 2026-12-05

### Added

- A notice when a newer Buddy release exists, in the Planner, Settings, and the tray menu. Buddy asks GitHub once a day, sends nothing about you or your tasks, and the check can be turned off. It does not download or install anything.
- A project website published with GitHub Pages.

### Changed

- On Windows and Linux, the floating window, tray panel, and reminder card have a defined edge instead of a shadow.

### Fixed

- On Windows, requests after connecting failed with "builder error": the saved token is now read the way it was stored. A saved account starts working without reconnecting.
- On Windows, an outline and shadow no longer surround the unused area of the floating window.
- The date picker's text field no longer takes the large Quick Add input style, and the picker has clearer spacing and buttons.
- The AppImage file name in the installation guide.

## [0.4.0-alpha.1] - 2026-12-05

The companion is now Buddy for OpenTodo.

### Upgrade notes

- Buddy is installed as a new application with a new identifier, `io.github.giba0.buddy`. Uninstall OpenTodo Desktop, install Buddy, connect your server again, and set your shortcuts and preferences. Nothing is lost on the server.
- Windows and Linux have not been runtime-validated by the project owner. Please report what you find.

### Changed

- New name, **Buddy for OpenTodo**, with its own application icon and menu bar icon. The executable, package, and repository are `buddy-for-opentodo`.

### Added

- The MIT license for the project's own code and documentation. The icons stay under AGPL-3.0.
- A user guide with screenshots and short recordings, a rewritten README, security, support, and conduct documents, and issue and pull request templates.

### Removed

- The archived OpenTodo v1.13.3 source, the unused synchronization and storage crates, and the third-party notices file. The earlier source remains in the `v0.1.0-alpha.9` tag.
- The installers of earlier previews were withdrawn from the releases page. Their tags remain.

## [0.3.0-alpha.1] - 2026-12-04

The companion grows from Quick Add into a keyboard-first desk beside OpenTodo.

### Upgrade notes

- Install over `0.2.0-alpha.1`; the saved account and settings are kept. Settings and account setup are now pages of the floating window instead of separate windows.
- Windows and Linux have not been runtime-validated by the project owner. Please report what you find, with the operating system, desktop environment, and X11 or Wayland.

### Added

- Keyboard-first use with the keys of the OpenTodo web app: `g` then `t`, `u`, `i`, or `s` to go to a view; `j` and `k`, `c`, `1`–`4`, `s`, `d`, `⇧L`, `m`, `y`, `F2`, and `q` on tasks; `?` lists them. Pickers filter as you type and accept written dates, `>gt`, `>gu`, `>gi`, and `>gs` go to a view from Quick Add, and ⌘K or Ctrl+K finds a task. Escape first leaves a text field. In the Planner, `g` keys replace `1`–`3` for the views.
- Account setup and settings moved into the floating window, which grows out of the Quick Add bar and can be dragged. Escape returns from the Planner to the bar.
- A Planner with Today, Upcoming, and Inbox: complete, reschedule, time, and open tasks, or move overdue ones to today. Open it from the tray or with `>p`.
- A reminder card for time reminders that come due while the companion runs, with Done, Start timer, snooze, and Dismiss. It can be turned off in Settings.
- Quick Add commands, opened by typing `>`.
- Task search with `>f`, which fetches tasks on demand, ignores accents, and shows the chosen task inside Quick Add, where its title, description, date, priority, labels, project, and deadline can be changed, files and links added, and the task completed, reopened, or opened in the browser. Completed tasks are hidden unless enabled in Settings.
- A task panel under the tray icon with overdue and today's tasks: complete or time a task with one click, open it in Quick Add, and undo a completion. The update interval is chosen in Settings.
- `>t` starts a timer on a matching task or on a newly added one, search results start it with ⌘T or Ctrl+T, `>s` stops the running timer, and Quick Add shows it while the line is empty.
- A timer that can be started and stopped from the panel or the task screen, shown beside the tray icon while it runs (in the tooltip on Windows).
- A Markdown description for tasks, opened with Shift+Enter.
- Toolbar buttons for date, priority, project, and labels that write the matching Quick Add words.
- Task and note attachments: paste, drop, or choose files; pictures appear inside the note editor.
- A pin that keeps Quick Add open while you use other windows. On macOS and Windows it also stays open while a file is being dragged towards it.
- Note capture with `>n`: a one-line title, an optional Markdown editor with live preview opened with `Shift+Enter`, and projects and labels chosen from suggestions. An unsaved note stays while the companion is running.

### Changed

- Show Quick Add previews shortly after typing pauses instead of at most once every 1.05 seconds, while staying under the server's parse rate limit.
- Redesign Quick Add with tighter spacing, vector icons, and the OpenTodo web default accent and detail colors.
- Show only the platform's own modifier key in the Quick Add shortcut hint and remove the parser note from the footer.

### Fixed

- Keep recognized details on screen while Quick Add waits for a new preview instead of blinking on every keystroke.
- Stop the Quick Add footer corners from protruding past the rounded window edge.
- Show project colors as clean dots in the suggestion list.

## [0.2.0-alpha.1] - 2026-12-04

This is the first preview of the native OpenTodo companion architecture. The previous alpha.9 full-client application remains a separate release and its unsynchronized WebView data is not imported.

### Added

- Native floating Quick Add with a configurable global shortcut and system tray entry.
- Server-backed project and label suggestions, OpenTodo's official Quick Add parser, and task creation through the OpenTodo REST API.
- Operating-system credential storage for the API token and default-browser links to the full OpenTodo workspace and created tasks.
- macOS Apple silicon and Intel, Windows x64, and Linux x64 package builds.

### Changed

- The OpenTodo PWA is the full task workspace. This companion does not bundle or load the OpenTodo web frontend and does not keep a local task database or offline capture queue.
- The archived v1.13.3 frontend remains in the repository with its AGPL-3.0-only notices but is not part of this application's build or release packages.

### Fixed

- Keep Quick Add visually stable while the server parses or creates a task, without an intermediate loading panel or spinner.
- Preserve Quick Add keyboard focus through task submission so Escape can close the capture window after the form clears.

### Upgrade notes

- The companion does not import unsynchronized tasks or browser storage from alpha.9. Confirm earlier changes have reached the OpenTodo server before replacing or removing the old build.
- The companion requires a full-access API token and an internet connection to preview and create tasks. End-to-end encrypted accounts, offline capture, and native reminder delivery are not supported.

### Validation status

- The owner confirmed the macOS Quick Add interaction. Windows and Linux packages are provided for community testing and have not been runtime-validated by the project owner.
- macOS packages use ad-hoc signing and are not notarized. Windows packages are unsigned. The project-wide license for original desktop-shell code has not yet been selected.

## [0.1.0-alpha.9] - 2026-12-03

This preview bundles OpenTodo's web client at v1.13.3 and connects it to the configured OpenTodo server through a local Rust proxy. It also contains desktop-specific changes to support native capture and notifications.

### Added

- Bundle the pinned OpenTodo frontend source and build it with the desktop application.
- Use a server-specific loopback origin for the bundled interface and proxy its API and health requests to the configured HTTPS server.
- Open OpenTodo's native Quick Add composer in a dedicated floating capture window, preserving its natural-language parsing and local-first task creation.
- Forward due reminders through the native notification bridge before rendering the OpenTodo web reminder card.
- Include macOS Apple silicon and Intel, Windows x64, and Linux x64 package builds in the release workflow.

### Fixed

- Configure macOS Quick Add panel operations on the AppKit main thread to avoid the startup crash.
- Serve precompressed frontend assets with the correct response headers.
- Keep the native reminder card suppressed only when the operating system accepts the native notification request; retain the OpenTodo card if native dispatch fails.
- Avoid sending a second browser notification when the native desktop bridge is available.

### Upgrade notes

- This build uses a different, server-specific WebView origin from earlier desktop previews. Users may need to sign in again.
- Unsynchronized local changes from earlier builds are not migrated automatically. Keep the previous application data intact until the server has received all pending changes.

### Validation status

- macOS is the primary runtime validation platform. Native reminder routing was reported working by the project owner; the project did not independently verify every reminder action.
- Windows and Linux package builds are provided for community testing. A successful CI build is not runtime validation.
- macOS packages use ad-hoc signing and are not notarized. Windows packages are unsigned.

## [0.1.0-alpha.3] - 2026-12-03

This preview includes desktop lifecycle and shortcut reliability fixes.

### Fixed

- Allow global shortcuts to be changed repeatedly and restore the previous shortcut if registration or persistence fails.
- Complete the server handoff by focusing the OpenTodo window and destroying the local setup window.
- Destroy the local setup window on startup when a server is already configured.

## [0.1.0-alpha.2] - 2026-12-03

This early preview introduced the desktop shell and native desktop conveniences. It was not a claim of full OpenTodo feature parity.

### Added

- Desktop windows for connecting to an OpenTodo server and using its web client.
- Global Quick Add using OpenTodo's natural-language task entry.
- System tray and configurable global shortcuts for Quick Add and showing the main window.
- Forwarding of OpenTodo notifications to native desktop notifications.
- CI-built packages for macOS Apple silicon and Intel, Windows x64, and Linux x64.

### Known limitations

- macOS was the primary runtime validation platform; Windows and Linux packages had not yet been runtime-validated.
- macOS packages used ad-hoc signing and were not notarized. Windows packages were unsigned.
