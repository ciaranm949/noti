#!/bin/sh
# Adds or removes the Chrome policy that makes Chrome install Noti for Chrome
# from the Noti widget on this computer. Runs as root through pkexec or sudo.
#
#   chrome-policy.sh install EXTENSION_ID
#   chrome-policy.sh remove
set -eu

update_url='http://127.0.0.1:47821/chrome/updates.xml'
dirs='/etc/opt/chrome/policies/managed'
if command -v chromium > /dev/null || command -v chromium-browser > /dev/null || [ -d /etc/chromium ]; then
    dirs="$dirs /etc/chromium/policies/managed"
fi

case "${1:-}" in
install)
    id="${2:-}"
    # Chrome extension IDs are 32 letters from a to p.
    if ! printf '%s' "$id" | grep -qE '^[a-p]{32}$'; then
        echo "invalid extension ID: $id" >&2
        exit 2
    fi
    for dir in $dirs; do
        mkdir -p "$dir"
        printf '{\n  "ExtensionInstallForcelist": ["%s;%s"]\n}\n' "$id" "$update_url" > "$dir/noti.json.tmp"
        chmod 644 "$dir/noti.json.tmp"
        mv "$dir/noti.json.tmp" "$dir/noti.json"
    done
    ;;
remove)
    for dir in $dirs; do
        rm -f "$dir/noti.json"
    done
    ;;
*)
    echo "usage: $0 install EXTENSION_ID | remove" >&2
    exit 2
    ;;
esac
