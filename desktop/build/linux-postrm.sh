#!/bin/bash
# Runs after the Noti package is removed. The first part is electron-builder's
# own: it takes away the command link and the AppArmor profile the package added.

if type update-alternatives >/dev/null 2>&1; then
    update-alternatives --remove '${executable}' '/opt/${sanitizedProductName}/${executable}'
else
    rm -f '/usr/bin/${executable}'
fi

APPARMOR_PROFILE_DEST='/etc/apparmor.d/${executable}'

if [ -f "$APPARMOR_PROFILE_DEST" ]; then
  if apparmor_status --enabled > /dev/null 2>&1; then
    if ! { [ -x '/usr/bin/ischroot' ] && /usr/bin/ischroot; } && hash apparmor_parser 2>/dev/null; then
      apparmor_parser --remove "$APPARMOR_PROFILE_DEST" || true
    fi
  fi
  rm -f "$APPARMOR_PROFILE_DEST"
fi

# On remove or purge, and not on an upgrade, take away a link to this
# package's own program in /usr/local/bin, and only a link. Anything else
# there belongs to someone else. Files in a user's home, such as the
# autostart entry and the Claude Code and Codex hooks, are not touched: a
# script run as root cannot clean them safely. "Remove Noti from this
# computer" in Noti's Settings does that.
case "$1" in
    remove|purge)
        link='/usr/local/bin/${executable}'
        if [ -L "$link" ]; then
            case "$(readlink "$link")" in
                '/opt/${sanitizedProductName}/'*|'/usr/bin/${executable}') rm -f "$link" ;;
            esac
        fi
        ;;
esac
exit 0
