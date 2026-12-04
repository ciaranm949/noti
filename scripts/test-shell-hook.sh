#!/bin/sh
# Runs the bash and zsh shell hooks against a fake noti command: a command
# over the threshold is reported working then done or failed, a short one and
# an ignored one are not.
set -eu
root="$(cd "$(dirname "$0")/.." && pwd)"
work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT
mkdir "$work/bin"
printf '#!/bin/sh\necho "$@" >> "%s/log"\n' "$work" > "$work/bin/noti"
chmod +x "$work/bin/noti"
for shell in bash zsh; do
    command -v "$shell" > /dev/null || continue
    rm -f "$work/log"
    flags="--norc"
    [ "$shell" = zsh ] && flags="-f"
    # shellcheck disable=SC2086 # flags is one option, unquoted on purpose
    printf 'source %s/gnome-extension/shell/noti.%s\nsleep 2\nsleep 2; (exit 3)\ntrue\nvim --version > /dev/null\nexit 0\n' "$root" "$shell" |
        PATH="$work/bin:$PATH" NOTI_SHELL_MIN=1 TMPDIR="$work" "$shell" $flags -i > /dev/null 2>&1 || true
    sleep 1.5
    log="$(cat "$work/log")"
    for want in '--title sleep 2 --detail' '--title sleep 2 --status done' '--status failed --detail exit code 3'; do
        case "$log" in *"$want"*) ;; *) echo "$shell hook: missing '$want' in:"; echo "$log"; exit 1 ;; esac
    done
    case "$log" in *"--title true"* | *"--title vim"*) echo "$shell hook reported a short or ignored command:"; echo "$log"; exit 1 ;; esac
done
echo "shell hooks: ok"
