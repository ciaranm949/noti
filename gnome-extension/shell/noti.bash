# Noti shell hook for bash: commands that run longer than NOTI_SHELL_MIN
# seconds (default 2) are reported to Noti, which shows builds, tests,
# installs and Python scripts in its Jobs list, by its Jobs settings, then
# turns them done or failed. Run commands such as npm run dev are left out. Add to ~/.bashrc:  eval "$(noti shell-hook bash)"
# NOTI_SHELL_IGNORE lists commands never reported, for example editors.
_noti_ignored() {
    case " ${NOTI_SHELL_IGNORE:-vim nvim vi nano less man top htop btop tmux ssh fzf emacs watch claude codex exit logout} " in
        *" $1 "*) return 0 ;;
    esac
    return 1
}

_noti_preexec() {
    _noti_pid=
    _noti_ignored "${1%% *}" && return
    _noti_title="$1"
    _noti_started=${EPOCHSECONDS:-$(date +%s)}
    _noti_count=$((${_noti_count:-0} + 1))
    _noti_id="shell-$$-$_noti_count"
    _noti_flag="${TMPDIR:-/tmp}/noti-shell-$UID-$$"
    rm -f "$_noti_flag"
    # Once it starts reporting it ignores the prompt's kill, so the finish is
    # never sent before the start.
    ( sleep "${NOTI_SHELL_MIN:-2}" && trap '' TERM && : > "$_noti_flag" &&
      noti set "$_noti_id" --title "$_noti_title" --detail "$PWD" --status working --quiet --source shell --started "$_noti_started" ) > /dev/null 2>&1 &
    _noti_pid=$!
    disown "$_noti_pid" 2> /dev/null
}

_noti_precmd() {
    local code=$1
    _noti_ready=1
    [[ -n "${_noti_pid:-}" ]] || return
    # A report that has started is left to finish, at most a few seconds;
    # one still waiting is stopped.
    [[ -e "$_noti_flag" ]] || kill "$_noti_pid" > /dev/null 2>&1
    local tries=0
    while kill -0 "$_noti_pid" 2> /dev/null && (( tries++ < 100 )); do sleep 0.05; done
    _noti_pid=
    [[ -e "$_noti_flag" ]] || return
    rm -f "$_noti_flag"
    if [[ $code -eq 0 ]]; then
        noti set "$_noti_id" --title "$_noti_title" --status done --source shell --started "$_noti_started" > /dev/null 2>&1
    else
        noti set "$_noti_id" --title "$_noti_title" --status failed --detail "exit code $code" --source shell --started "$_noti_started" > /dev/null 2>&1
    fi
}

# bash has no preexec, so the DEBUG trap stands in: it fires before each
# command, and the first one after the prompt is the one typed. A DEBUG trap
# someone else set is left alone, and then only the finish is missed.
_noti_debug() {
    [[ -n "${COMP_LINE:-}" || -z "${_noti_ready:-}" ]] && return
    [[ "$BASH_COMMAND" == _noti_precmd* ]] && return
    _noti_ready=
    _noti_preexec "$(HISTTIMEFORMAT='' history 1 | sed 's/^ *[0-9]* *//')"
}

if [[ -z "$(trap -p DEBUG)" ]]; then
    trap '_noti_debug' DEBUG
fi
# The status of the last command is read first, before anything else runs.
PROMPT_COMMAND="_noti_precmd \$?${PROMPT_COMMAND:+;$PROMPT_COMMAND}"
