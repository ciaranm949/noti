# Noti shell hook for PowerShell: commands that run longer than NotiShellMin
# seconds (default 10) are reported to the widget's Jobs list as done or
# failed when they finish. PowerShell cannot tell when a command starts, so
# unlike the other shells there is no running state. Add to your profile:
#   noti shell-hook powershell | Out-String | Invoke-Expression
# $global:NotiShellIgnore lists commands never reported, for example editors.
if (-not $global:NotiShellMin) { $global:NotiShellMin = 10 }
if (-not $global:NotiShellIgnore) {
    $global:NotiShellIgnore = @('vim', 'nvim', 'vi', 'nano', 'less', 'man', 'top', 'htop', 'btop', 'tmux', 'ssh', 'fzf', 'emacs', 'watch', 'claude', 'codex', 'exit', 'logout', 'code', 'notepad')
}
if (-not $global:__notiHooked) {
    $global:__notiHooked = $true
    $global:__notiPrompt = $function:prompt
    $global:__notiLastId = -1
    function global:prompt {
        $notiOk = $?
        $notiCode = $global:LASTEXITCODE
        try {
            $notiHistory = Get-History -Count 1
            if ($notiHistory -and $notiHistory.Id -ne $global:__notiLastId) {
                $global:__notiLastId = $notiHistory.Id
                $notiSeconds = ($notiHistory.EndExecutionTime - $notiHistory.StartExecutionTime).TotalSeconds
                $notiFirst = ($notiHistory.CommandLine.Trim() -split '\s+')[0]
                if ($notiSeconds -ge $global:NotiShellMin -and $global:NotiShellIgnore -notcontains $notiFirst) {
                    $notiStatus = if ($notiOk) { 'done' } else { 'failed' }
                    # The command line goes in an environment variable: noti.cmd would
                    # read quotes, & | < > and ^ in an argument as cmd syntax.
                    # The user's own NOTI_TITLE is put back, even if noti fails.
                    $notiSavedTitle = $env:NOTI_TITLE
                    try {
                        $env:NOTI_TITLE = $notiHistory.CommandLine
                        & noti set "shell-$PID-$($notiHistory.Id)" --title NOTI_TITLE_ENV --detail "$PWD" --status $notiStatus 2>&1 | Out-Null
                    } finally {
                        $env:NOTI_TITLE = $notiSavedTitle
                    }
                }
            }
        } catch {
            # Never break the prompt.
        }
        $global:LASTEXITCODE = $notiCode
        if ($global:__notiPrompt) { & $global:__notiPrompt } else { "PS $($PWD.Path)> " }
    }
}
