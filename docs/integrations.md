# Integrations

Open **Settings…** in the tray menu. Each integration has a page with a short setup guide, masked fields for credentials and a **Test** button, so you never edit a file by hand. **Integrations** lists them in categories with a search, shows which are on, and opens each one's page.

The settings are saved in `~/.config/noti/config.json` (on the desktop app, in the app data folder), as in this example:

```json
{
  "github": {"enabled": true},
  "jenkins": {"url": "http://jenkins.example:8080", "user": "me", "token": "API token", "jobs": ["team/app"]},
  "calendar": {"outlook": true, "ics": ["https://outlook.office365.com/owa/calendar/.../calendar.ics"]},
  "ticktick": {"clientId": "", "clientSecret": ""},
  "appBadges": {"enabled": true, "ignore": ["org.example.App.desktop"]}
}
```

Noti reloads the file when you save it. It is readable only by you, as it can hold tokens.

## Setup

Noti sets up what it can on its own, the first time it runs, wherever nothing needs a decision from you:

- connects Claude Code and Codex when they are installed (your own hooks are left alone, and a backup is kept),
- adds the terminal hook to your shell's startup file (zsh, bash, fish or PowerShell, where it reports commands that took over ten seconds when they finish) inside a marked block, and puts its own `noti` command on the path without a password,
- takes the GitHub token from the GitHub CLI when it is signed in (`gh auth login`), so you do not make one.

It tells you what it did. **Settings, Setup** lists each step with Undo, and a **Set up everything** button for anything you skipped. Steps that need a browser or a password, such as the Chrome extension, stay one click away there.

## System and Reminders

- **System** appears only when something needs a look: a low battery that is not charging, a nearly full disk, or a VPN that was connected and dropped (it fades after 15 minutes, so an intended disconnect does not nag). Nothing to set up; the thresholds are in Settings.
- **Reminders** (Mac only) shows Apple Reminders due today or overdue. macOS asks once to let Noti control Reminders; choose Allow.
- **GitHub Actions:** failed runs from the repositories you pushed to lately appear in the GitHub list, until a newer run of that workflow passes. Switch it off in the GitHub settings.

## Weather

The **Weather** row shows the temperature and a word for the sky, such as "12° Partly cloudy". It sits at the top of the widget by default and moves like any other row. Click it for today's high, low and chance of rain, and a link to the forecast.

Open **Integrations, Weather** in Settings, search for your city, choose the match and pick Celsius or Fahrenheit. The row shows once a place is set, and **Show Weather** hides it again. Noti has no location lookup: you choose the place.

The data comes from [Open-Meteo](https://open-meteo.com), which is free and needs no key or account. Only the coordinates of the place you choose are sent, and what you type in the search box to find it. Nothing else about you or your computer is sent. Noti refreshes every 15 minutes. The row gets a badge only for thunderstorms, heavy snow, freezing rain, or a chance of rain of 70 percent or more today.

## Microsoft To Do

Tasks due today and overdue, from a personal or work Microsoft account. The Settings page walks you through registering a small app once (about two minutes, and free) and pasting its client ID. After that, **Sign in** shows a short code, opens Microsoft's page and copies the code for you; there is no password in Noti and no secret.

Google Tasks is not included: Google only allows apps in testing to sign in for seven days at a time, and a published app needs Google's review. For Google Calendar use its secret iCal link. Todoist, TickTick, Asana and Microsoft To Do cover tasks.

## Export and import

**Settings, Export and import** saves how the widget looks and which integrations are set up to a file, and loads it again, for example on a new computer. Tokens, client secrets and calendar links are never exported, and an import keeps the credentials already on that computer.

## Layouts, alerts and auto hide

- **Layout** replaces Size. Standard lists every row. Compact is a row of icons. Strip is a slim bar of icons and counts. Dot is one circle, coloured by the most urgent thing and showing the total; click it to open the rows, and click the bar at the top to fold it back. An old Small setting becomes Compact.
- **Auto hide** slides the widget to the nearest side edge, leaving a thin sliver, and brings it back when the pointer touches it. When something new arrives while it is tucked away, that edge glows softly, in red for urgent things.
- **Do not disturb** stops flashes, the edge glow and notifications, from the tray menu, the shortcut or a schedule such as 12:00 to 13:00. Rows still update. A call still shows on the Teams row.
- **Quiet hours** (for example 18:00 to 08:00) show new things on the widget but hold notifications back. On Windows and Mac they arrive silently. GNOME cannot silence a single notification, so they are not shown.
- **Snooze** a row from the tray menu for an hour or until 08:00 tomorrow. It disappears and stops alerting until then.
- **Alerts** for each row on the Rows page: everything new, only urgent things (a call, a blocked agent, a failed build, an overdue task) or nothing.
- **Row order:** drag rows on the Rows page on Windows and Mac, or use the arrows on GNOME.
- **Daily summary:** one notification a day, after the hour you choose, counting what came in.

Do not disturb does not follow TickTick focus sessions yet, because TickTick's open API does not expose the running timer.

## Appearance and rows

Settings also covers how the widget looks and where it sits:

- **Hide when empty** for each row separately, on the Rows page in Settings.
- **Display:** pick the monitor, or drag the widget onto another one and it stays there.
- **Border colour** (normal and click through) and **opacity**.
- The open list's app is underlined, with a heading, so you can tell what it belongs to.
- Teams and Outlook prefer the desktop app when both it and the browser tab are open, and clicking a row brings the existing app or tab forward instead of opening a new one.

## Claude Code and Codex

Each gets one row: running while it works, waiting when it asks for permission, and done when it finishes, until you click the session in its list. Connecting adds hooks to `~/.claude/settings.json` or `~/.codex/hooks.json` that send each event to Noti with `curl`. Your other hooks are kept, the first change keeps a `.noti-backup` copy, and `noti disconnect claude` takes them out again. Codex asks you to approve new hooks the next time it starts. herdr is not needed for these rows.

## The noti command

The installer adds `noti` to `~/.local/bin`. Any script can add a row to the Jobs list:

```sh
noti run build -- make release            # running while make runs, then done or failed
noti set deploy --title "Deploy staging" --status working
noti set deploy --status done --url https://ci.example/deploy/42
noti list
noti clear deploy
```

A finished job notifies you and stays in the list until you click it, or for a day. Statuses are `working`, `waiting`, `done`, `failed` and `idle`. Scripts can also post the same JSON to `http://127.0.0.1:47821/jobs` with the header `X-Noti: 1`.

## Meetings

Noti for Chrome reads today's meetings from Outlook on the web while an Outlook tab is open, with nothing to set up. You can also add calendar links (ICS), for example from Outlook (Settings, Calendar, Shared calendars, Publish a calendar) or Google Calendar (Settings, Integrate calendar, Secret address in iCal format). Repeating meetings, time zones and cancellations are handled. Teams, Zoom, Google Meet and Webex links become the Join button.

## GitHub and Jenkins

The GitHub row uses a personal access token (scopes `repo` and `read:user`), created from the link in Settings, GitHub, and checked every 2 minutes. Toggle your own PRs, drafts and review requests there; turn drafts off to show only open PRs. For Jenkins, set the server URL, your user name and an API token (your Jenkins user page, Configure, API Token), and optionally the jobs to watch as `folder/job` paths. Without jobs, every top level job is watched. Jenkins is checked every minute.

## More services

Each of these has its own page in Settings with a setup guide, masked credentials and a **Test** button. A row shows only once its service is set up.

| Service | What the row shows | Credential |
|---|---|---|
| GitLab | Your merge requests, ones assigned to you and review requests | Access token (`read_api`) |
| Sentry | Unresolved issues | Auth token and organisation |
| Linear | Issues assigned to you | API key |
| Jira Cloud | Issues assigned to you | Site, email and API token |
| Todoist | Tasks due today and overdue | API token |
| Asana | Tasks due today and overdue | Access token and workspace |
| Notion | Not done pages in a database | Integration token and database |
| PagerDuty | Triggered and acknowledged incidents | Read only API key |
| Vercel | The latest deployment of each project | Token |
| Netlify | The state of each site's live deploy | Token |

## Mail and chat tabs

Noti for Chrome also reads the unread count from open Gmail, Slack, Discord, WhatsApp Web and Telegram Web tabs, with nothing to set up. The row appears while the tab is open, and clicking it brings the tab forward. The extension asks for access to those sites when it updates. The desktop apps of the same services show in the Apps row through their badges.

## Terminal commands

Add one line to your shell startup file and any command that runs longer than 10 seconds shows in the Jobs list, then turns done or failed:

```sh
eval "$(noti shell-hook zsh)"    # in ~/.zshrc; use bash in ~/.bashrc
noti shell-hook fish | source    # in ~/.config/fish/config.fish
```

Set `NOTI_SHELL_MIN` to change the 10 seconds, and `NOTI_SHELL_IGNORE` to list commands that are never reported (editors, `ssh` and `less` are skipped by default).

## TickTick

TickTick needs an app registration, once:

1. Go to [developer.ticktick.com](https://developer.ticktick.com), sign in and create an app.
2. Set its redirect URL to `http://127.0.0.1:47821/ticktick/callback`.
3. Enter its client ID and secret in Settings, TickTick.
4. Click **Sign in** on the same page and approve access in the browser.

Noti only asks to read tasks, and checks every 5 minutes.

## App badges

Apps that show a count on their dock icon, such as Slack, Discord, Signal or Telegram, publish it over the same system interface docks use. Noti lists every app with a count above zero. Add an app's `.desktop` name to `ignore` to leave it out.

## Messages, FaceTime and WhatsApp

On a Mac, the **Messages** row shows unread iMessages and texts from the badge on the Messages Dock icon, and **FaceTime** shows missed calls. Incoming FaceTime and iPhone calls take over the FaceTime row with the caller's name, read from the call banner, so keep FaceTime's notifications on as banners or alerts. Both are on by default and need Accessibility, which Noti asks for once.

**WhatsApp** is off until you switch it on in its Settings page. It reads the WhatsApp app (its Dock or taskbar badge, and its incoming call banners or notifications) or WhatsApp Web in Chrome, and an incoming call takes over its row as Teams calls do.

