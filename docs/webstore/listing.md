# Chrome Web Store listing: Noti for Chrome

Upload `noti-chrome-extension.zip` from the release (or `make build`, then
`dist/noti-chrome-extension.zip`) in the Chrome Web Store developer
dashboard. Choose **Unlisted** visibility, so only people with the link can
install it.

## Store listing

**Name:** Noti for Chrome

**Summary** (132 characters at most):
Shows Teams, Outlook and chat unread counts, and incoming calls, in the Noti desktop widget.

**Category:** Workflow & Planning

**Language:** English

**Description:**

Noti for Chrome connects Microsoft Teams and Outlook on the web to Noti, a
small widget that floats over your desktop on Windows, macOS and GNOME.

With the extension installed, the Noti widget shows:

- unread Teams chats and activity, with a list of Teams sections that have
  something new, such as Chat, Activity and Calls
- missed calls
- an incoming Teams call, with the caller's name, even when the widget is
  hidden; one click brings the call's tab forward
- unread Outlook mail
- your next meeting from Outlook on the web, with a join link
- unread counts from Gmail, Slack, Discord, WhatsApp Web and Telegram Web
  tabs, read from the page and never message text

The extension needs the Noti desktop app, which runs on the same computer.
It sends what it reads only to that app, at http://127.0.0.1, and never to
any other server.

**Images:** `icon-128.png` is the store icon (copy of
`chrome-extension/icons/noti-128.png`); upload `screenshot-1.png`,
`screenshot-2.png` and `screenshot-3.png` as screenshots and
`promo-small.png` as the small promo tile. Run
`python3 scripts/webstore-images.py` to redraw them.

## Privacy practices

**Single purpose:** Show Teams and Outlook unread counts, calls and the next
meeting in the Noti desktop widget on the same computer.

**Permission justifications:**

- `tabs`: finds the open Teams and Outlook tabs, so the widget knows whether
  each is open, and switches to the Teams tab when the widget's Teams row or
  a ringing call is clicked.
- `alarms`: reports to the widget every 30 seconds, so the widget notices
  when Chrome or a tab has closed.
- `storage`: keeps each tab's latest reading while Chrome suspends the
  extension's service worker.
- Host permissions for Teams and Outlook (teams.microsoft.com,
  teams.cloud.microsoft, teams.live.com, outlook.office.com,
  outlook.office365.com, outlook.live.com, outlook.cloud.microsoft): reads
  unread counts and incoming calls from those pages, and today's meetings
  from Outlook's calendar.
- Host permissions for Gmail, Slack, Discord, WhatsApp Web and Telegram Web
  (mail.google.com, app.slack.com, discord.com, web.whatsapp.com,
  web.telegram.org): reads the unread count shown in each page.
- Host permission for http://127.0.0.1:47821: sends the readings to the Noti
  desktop app on the same computer.

**Remote code:** No, the extension uses no remote code.

**Data usage:** tick **Website content** (unread counts, Teams section names,
the caller's name, meeting titles and times, unread counts). Then tick all three
certifications: data is not sold, not used for unrelated purposes, and not
used for creditworthiness or lending.

**Privacy policy URL:** the public URL of `privacy.md` once the repository is public,
or a public copy of it until then.
