# Testing

What has been tested, and how. A feature that has only run in automated tests with sample data has not been seen working against the real service.

**Key:** **Auto** runs in CI on every change. **Real** was checked by hand on real hardware or a real service. **Not yet** has not been tested.

## Automated, on every change

- Unit tests for the shared logic (`node --test core/test/*.test.js`).
- A headless GNOME Shell 46 test of the extension: rows, lists, layouts, auto hide, alerts, settings, endpoints and screenshots.
- The desktop app's self test on Windows, macOS and Linux (in a headless GNOME session): the same checks against sample data.
- The built Linux package's `noti` command.

## By platform

| Area | GNOME extension | Linux app | Windows | macOS |
|---|---|---|---|---|
| Widget, layouts, themes, auto hide | Auto | Auto (native Wayland) | Auto and Real: auto hide, quit with auto hide on | Auto and Real: auto hide, shortcuts, quit |
| Tray menu, settings window | Auto | Auto | Auto and Real | Auto and Real |
| Integrations page: categories and search | Auto: the page opens and integration pages open on top with a back button. Search not driven by the test | Auto | Auto | Auto: cards, category buttons, search, empty result, card to page and back |
| Rows count only what is new; seen items stay listed | Auto: count, list opened, kept, new item, failed again | Auto | Auto | Auto |
| System tray layout: rows under the icon, blinking, opens for calls | Auto: opens under the icon, closes, opens for a call. Blinking and the real icon click not checked | Auto: opens under the icon, closes, opens for a call, blinks. Real click not yet | Auto, as Windows; Real: built and installed, click not yet tried | Auto, as Windows |
| Tray menu keeps to essentials; sign in and installs from Settings | Auto: menu items, Settings request to the shell. Sign in buttons not clicked by the test | Auto | Auto | Auto |
| `noti` command, jobs, shell hook | Auto | Auto and Real (AppImage, zsh) | Command: Real. PowerShell hook: scripts are off by default, so Noti leaves it out; not yet seen with scripts allowed | Real |
| Claude Code and Codex hooks | Auto | Auto and Real: Codex connected on first run | Auto | Auto and Real: connected on first run, sessions shown |
| Welcome window and tour | Auto: headless GNOME Shell 46, opens by itself on first run, tour taken with real clicks, panel fits on screen beside the widget. Not yet seen on a real GNOME desktop | Real (0.5.11, Cinnamon): what was set up, every tour step tried with real clicks and shortcuts, real rows back after it; app menu entry added | Auto | Auto |
| Install, update and uninstall | Real | First run of a downloaded AppImage: Real. Update and uninstall: not yet | Real: 0.5.5 installed, updated from the tray to 0.5.6, 0.5.7 and 0.5.8, uninstalled (0.5.8) | Install: Real (Gatekeeper was off). Update: Real, 0.5.5 to 0.5.6, and a broken download leaves the app as it was. Uninstall: not yet |
| Teams and Outlook desktop apps | Not available | Not available | Real: detected as running; counts not yet seen | Not yet |
| Teams and Outlook in Chrome | Not yet | Not yet | Not yet | Not yet |
| Mail and chat tabs in Chrome | Not yet | Not yet | Not yet | Not yet |
| GitHub, Jenkins and other services | Sample data only | Sample data only | GitHub: Real, pull requests through the GitHub CLI's sign in. Others: sample data only | Sample data only |
| Microsoft To Do sign in | Error path checked against Microsoft | Same | Same | Same |
| Apple Reminders | Not available | Not available | Not available | Permission prompt and denial: Real. Allowed: not yet |
| Start at login | Not applicable | Auto | Real | Login item added: Real. Not yet seen at a login |
| Real KDE, XFCE, Cinnamon or Sway sessions | Not applicable | Cinnamon on Linux Mint 22.3: widget, welcome window and shortcuts Real (0.5.11); tray menu not yet checked. KDE, XFCE and Sway: not yet | Not applicable | Not applicable |

## Before a public release

Each of these needs a person with the real system or account:

1. Install, run, update and remove on a real Mac, Apple silicon and Intel.
2. Run the Linux app on KDE Plasma, XFCE and a Wayland compositor, with and without XWayland.
3. Teams and Outlook, desktop and Chrome, with a real signed in account: counts, a ringing call, and meetings.
4. Gmail, Slack, Discord, WhatsApp Web and Telegram Web tabs in Chrome.
5. Each service's page in Settings with a real token: GitHub, Jenkins, GitLab, Sentry, Jira, Linear, Todoist, Asana, Notion, PagerDuty, Vercel and Netlify.
6. Microsoft To Do and TickTick sign in with real accounts.
7. Claude Code and Codex connected and running real sessions.
