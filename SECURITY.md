# Security

## Reporting a problem

Please report security problems privately, using GitHub's **Report a vulnerability** button on the Security tab of this repository, and not in a public issue. Include what you did, what happened and which version of Noti you ran. You will get an answer within a week.

## How Noti is protected

- Noti's local server listens on `127.0.0.1` only. It refuses requests whose `Host` is not `127.0.0.1` or `localhost`, so a web page cannot reach it through DNS rebinding, and every write needs an `X-Noti` header that a web page cannot add without permission.
- The Chrome extension's WebSocket accepts only connections from an extension origin.
- Credentials are kept in a file readable only by you and are never put in settings exports.
- An imported settings file cannot change the address a saved credential is sent to.
- Only `http` and `https` links from services and calendars are opened.

## Known limits

- **Any program running as you can talk to Noti.** The local server cannot tell which local program is calling. Another program that takes the port before Noti starts would receive the data Noti's hooks and Chrome extension send.
- **Updates are not signed.** Noti downloads updates from this repository's GitHub releases over HTTPS. The Windows and macOS apps are not code signed yet, and Noti does not check a signature of its own on downloaded updates.
- **Chrome setup on GNOME uses administrator rights.** Installing the Chrome extension through a Chrome policy runs a helper that is stored in your home folder as root, after your approval. Do not approve the prompt if you did not start it. Loading the extension from a folder needs no password.
