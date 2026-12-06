# Noti shell hook for fish: commands that run longer than NOTI_SHELL_MIN
# seconds (default 2) are reported to Noti, which shows builds, tests,
# installs and Python scripts in its Jobs list, by its Jobs settings, then
# turns them done or failed. Run commands such as npm run dev are left out. Add to ~/.config/fish/config.fish:  noti shell-hook fish | source
# NOTI_SHELL_IGNORE lists commands never reported, for example editors.
function _noti_ignored
    set -l list vim nvim vi nano less man top htop btop tmux ssh fzf emacs watch claude codex exit logout
    set -q NOTI_SHELL_IGNORE; and set list (string split ' ' -- $NOTI_SHELL_IGNORE)
    contains -- $argv[1] $list
end

function _noti_preexec --on-event fish_preexec
    set -g _noti_pid
    _noti_ignored (string split ' ' -- $argv[1])[1]; and return
    set -g _noti_title $argv[1]
    set -g _noti_started (date +%s)
    set -q _noti_count; or set -g _noti_count 0
    set -g _noti_count (math $_noti_count + 1)
    set -g _noti_id shell-$fish_pid-$_noti_count
    set -g _noti_flag (set -q TMPDIR; and echo $TMPDIR; or echo /tmp)/noti-shell-(id -u)-$fish_pid
    rm -f $_noti_flag
    set -l wait 2
    set -q NOTI_SHELL_MIN; and set wait $NOTI_SHELL_MIN
    # Once it starts reporting it ignores the prompt's kill, so the finish is
    # never sent before the start.
    sh -c 'sleep "$1" && trap "" TERM && : > "$5" && noti set "$2" --title "$3" --detail "$4" --status working --quiet --source shell --started "$6"' _ $wait $_noti_id $_noti_title $PWD $_noti_flag $_noti_started >/dev/null 2>&1 &
    set -g _noti_pid (jobs --last --pid)
    disown $_noti_pid 2>/dev/null
end

function _noti_postexec --on-event fish_postexec
    set -l code $status
    test -n "$_noti_pid"; or return
    # A report that has started is left to finish, at most a few seconds;
    # one still waiting is stopped.
    test -e $_noti_flag; or kill $_noti_pid >/dev/null 2>&1
    for i in (seq 100)
        kill -0 $_noti_pid 2>/dev/null; or break
        sleep 0.05
    end
    set -g _noti_pid
    test -e $_noti_flag; or return
    rm -f $_noti_flag
    if test $code -eq 0
        noti set $_noti_id --title $_noti_title --status done --source shell --started $_noti_started >/dev/null 2>&1
    else
        noti set $_noti_id --title $_noti_title --status failed --detail "exit code $code" --source shell --started $_noti_started >/dev/null 2>&1
    end
end
