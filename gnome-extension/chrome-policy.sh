#!/bin/sh
# Removes the Chrome policy that older versions of Noti added to install
# Noti for Chrome from the widget. Noti for Chrome now comes from the Chrome
# Web Store. Runs as root through pkexec or sudo.
#
#   chrome-policy.sh remove
set -eu

case "${1:-}" in
remove)
    rm -f /etc/opt/chrome/policies/managed/noti.json /etc/chromium/policies/managed/noti.json
    ;;
*)
    echo "usage: $0 remove" >&2
    exit 2
    ;;
esac
