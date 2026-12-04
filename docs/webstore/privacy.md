# Noti for Chrome privacy policy

Noti for Chrome reads the following from Microsoft Teams and Outlook pages
open in your browser:

- unread counts, and the names of Teams sections with something new
- whether a Teams call is ringing, and the caller's name
- today's meetings in Outlook on the web: title, start and end time,
  location and join link

From open Gmail, Slack, Discord, WhatsApp Web and Telegram Web tabs it reads
only the unread count shown in the page, never message text, senders or
contacts.

It sends this only to the Noti desktop app on the same computer, at
http://127.0.0.1:47821. It does not send anything to any other server, and
the developer receives no data. The Noti app keeps no history of it: each
reading replaces the last one.

The extension stores each open tab's latest reading in Chrome's session
storage, which Chrome clears when it closes.

Questions: use the support link on the extension's Chrome Web Store page.
