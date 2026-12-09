# Chrome Web Store listing: Noti for Chrome

Upload `noti-chrome-extension.zip` from the release (or run `make build` and
use `dist/noti-chrome-extension.zip`) in the Chrome Web Store developer
dashboard. The images in this folder come from `make media`
(`scripts/capture-media.sh`), which draws them from sample data.

## Store listing

**Name:** Noti for Chrome

**Short description** (132 characters at most, this one is 108):

Shows Teams, Outlook and chat unread counts, and calls in the Noti desktop widget on this computer.

**Category:** Productivity (Workflow & Planning is the alternative if the dashboard offers it under Productivity).

**Language:** English

**Detailed description:**

Noti for Chrome connects the web apps you keep open in Chrome to Noti, a small
widget that floats above your windows on Windows, macOS and Linux.

With the extension, the Noti widget shows:

- unread Teams chats and activity, and a list of the Teams sections that have
  something new, such as Chat, Activity and Calls
- incoming Teams and WhatsApp Web calls, with the caller's name, even when the
  widget is hidden; one click brings the call's tab forward
- missed calls
- unread Outlook mail
- unread counts from Gmail, Slack, Discord, WhatsApp Web and Telegram Web tabs

The extension reads the unread count shown in each page. It never reads
message text, senders or contacts.

Noti for Chrome needs the free Noti app, which runs on the same computer. The
extension sends what it reads only to that app, at 127.0.0.1, and never to any
other server. Without Chrome, Noti can still read the Teams and Outlook
desktop apps.

Get the Noti app at https://ciaranm949.github.io/noti/ (open source, MIT licence).

**Website:** https://ciaranm949.github.io/noti/

**Support:** https://github.com/ciaranm949/noti/issues

**Privacy policy URL:** https://ciaranm949.github.io/noti/privacy.html

## Images

| File | Use |
|---|---|
| `icon-128.png` | Store icon, 128x128 (a copy of `chrome-extension/icons/noti-128.png`) |
| `screenshot-1.png` | Screenshot: unread counts from Teams, Outlook and Gmail (1280x800) |
| `screenshot-2.png` | Screenshot: an incoming Teams call from Jordan Lee (1280x800) |
| `screenshot-3.png` | Screenshot: the Teams sections that have something new (1280x800) |
| `screenshot-4.png` | Screenshot: the next meeting (1280x800) |
| `screenshot-5.png` | Screenshot: how the extension fits in, and that nothing leaves the computer (1280x800) |
| `promo-small.png` | Small promo tile (440x280) |

All names, counts and meetings in the images are sample data.

## Privacy practices

**Single purpose:** Show the unread counts, incoming calls
of Teams, Outlook and other web chat and mail apps in the Noti desktop widget
on the same computer.

**Permission justifications:**

- `tabs`: finds the open Teams, Outlook, Gmail, Slack, Discord, WhatsApp Web
  and Telegram Web tabs, so the widget knows whether each is open, and
  switches to the right tab when you click a row in the widget or a ringing
  call. It reads the address of those tabs only, to match them against the
  sites above.
- `alarms`: wakes the extension every 30 seconds to report to the widget, so
  the widget notices when Chrome or a tab has closed. Chrome suspends the
  extension's service worker between events, so a timer in the code would not
  run.
- `storage`: keeps each open tab's latest reading in session storage while
  Chrome suspends the service worker, and one value in local storage (the Noti
  version it last tried to update for, so it does not reload repeatedly).
- `scripting`: runs the extension's own packaged scripts in the pages it
  supports. When the extension is installed or updated it runs its reading
  scripts in tabs already open on the supported sites (Teams, Outlook, Gmail,
  Slack, Discord, WhatsApp Web, Telegram Web), so the widget works without
  reloading them. It also registers the packaged media script for a site only
  after the user clicks the toolbar button and grants access to that site, so
  the widget can show what is playing there. Only files in the package are run.
- Optional host permissions `http://*/*` and `https://*/*`: off by default.
  Noti asks for one site at a time, only when the user clicks the toolbar
  button on that site, so the widget can show its Media Session (what is
  playing). Nothing is read from a site the user has not approved.
- Host permissions `https://teams.microsoft.com/*`, `https://teams.cloud.microsoft/*`,
  `https://teams.live.com/*`: a script on these Microsoft Teams pages reads the
  unread counts, the names of the sections with something new, and whether a
  call is ringing and who is calling.
- Host permissions `https://outlook.office.com/*`, `https://outlook.office365.com/*`,
  `https://outlook.live.com/*`, `https://outlook.cloud.microsoft/*`: a script on
  these Outlook pages reads the inbox's unread count.
- Host permission `https://mail.google.com/*`: a script on Gmail reads the unread
  count shown in the page.
- Host permission `https://app.slack.com/*`: reads the unread count shown in Slack.
- Host permission `https://discord.com/*`: reads the unread count shown in Discord.
- Host permission `https://web.whatsapp.com/*`: reads the unread count shown in
  WhatsApp Web, and whether a call is ringing and who is calling.
- Host permission `https://web.telegram.org/*`: reads the unread count shown in
  Telegram Web.
- Host permission `http://127.0.0.1:47821/*`: sends the readings to the Noti app
  on the same computer, and receives its commands (such as bringing a tab
  forward) over a local WebSocket. Nothing goes to any other server.

**Remote code:** No. All code is in the package; the extension loads and runs
no code from a server.

**Data usage:**

- What is collected and handled: *Website content*, meaning the unread counts
  shown by the supported sites, the names of Teams sections with something
  new, and the names of callers on Teams and WhatsApp Web calls. Nothing else: no personal
  communications (message text), no authentication information, no browsing
  history, no location, no financial or health data.
- Where it goes: only to the Noti app on the same computer, at 127.0.0.1.
  Nothing is sent to any server, and the developer receives no data.
- Certifications to tick: the data is not sold to third parties, not used or
  transferred for purposes unrelated to the extension's single purpose, and
  not used or transferred to determine creditworthiness or for lending.
