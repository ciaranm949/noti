# Noti for Chrome privacy policy

Noti for Chrome belongs to Noti, a desktop widget that runs on the same
computer. The extension has no server of its own and the developer receives
no data.

## What the extension reads

From Microsoft Teams pages open in your browser:

- unread counts, and the names of the sections with something new
- whether a call is ringing, and the caller's name

From Outlook on the web pages open in your browser:

- the unread count of the inbox
- today's and tomorrow's meetings: title, start and end time, location, join
  link, and whether each is all day, cancelled or declined. To get them, the
  extension asks Outlook's own calendar service, as the Outlook calendar page
  does, using your signed in session. That request goes to Microsoft, not to
  Noti, and no credentials are copied.

From open Gmail, Slack, Discord, WhatsApp Web and Telegram Web tabs:

- only the unread count shown in the page, never message text, senders or
  contacts

For every supported tab it also notes which tabs are open, so the widget can
show that a tab is closed and bring the right tab forward when you click a
row.

## Where it goes

The extension sends these readings only to the Noti app on the same computer,
at http://127.0.0.1:47821. It sends nothing to any other server. Noti keeps the
latest reading of each service in memory and shows it in the widget. It may
also show a meeting title and location, or a caller's name, in a desktop
notification on your computer, which you can turn off in Noti's settings.

## What is stored

The extension keeps each open tab's latest reading in Chrome's session
storage, which Chrome clears when the browser closes, and removes a tab's
reading when the tab closes. It stores one more value, the Noti version it
last tried to update for, in local storage. It stores nothing else and keeps
no history.

## Permissions

The extension asks for access to the Teams, Outlook, Gmail, Slack, Discord,
WhatsApp Web and Telegram Web sites listed in its manifest, and to the Noti
app on 127.0.0.1, so it can read the counts above. It uses the `tabs`
permission to find those tabs and bring one forward, `alarms` to keep
reporting while Chrome suspends it, and `storage` for the readings above.

Questions: use the support link on the extension's Chrome Web Store page.
