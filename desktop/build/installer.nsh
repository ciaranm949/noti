; Removes what Noti added outside its own folder: its hooks, the noti command's
; folder on the user's Path, its start at login entry, its data and the
; installer's copy. An update runs the old uninstaller too, and must keep them.
!macro customUnInstall
  ${ifNot} ${isUpdated}
  ; Takes Noti's hooks out of the Claude Code and Codex files and the PowerShell
  ; profile, with the app's own Node and cli.js, before the files are removed.
  ; Errors are ignored: an uninstall must go on without it.
  System::Call 'Kernel32::SetEnvironmentVariable(t "ELECTRON_RUN_AS_NODE", t "1")'
  nsExec::Exec `"$INSTDIR\${APP_EXECUTABLE_FILENAME}" "$INSTDIR\resources\app.asar.unpacked\cli.js" uninstall-cleanup`
  Pop $0
  System::Call 'Kernel32::SetEnvironmentVariable(t "ELECTRON_RUN_AS_NODE", p 0)'
  nsExec::Exec `powershell.exe -NoProfile -NonInteractive -ExecutionPolicy Bypass -Command "$$b = Join-Path $$env:APPDATA 'Noti\bin'; $$p = [Environment]::GetEnvironmentVariable('Path', 'User'); if ($$p) { [Environment]::SetEnvironmentVariable('Path', ((($$p -split ';') | Where-Object { $$_ -and $$_ -ne $$b }) -join ';'), 'User') }; Remove-Item -Recurse -Force $$b -ErrorAction SilentlyContinue"`
  DeleteRegValue HKCU "Software\Microsoft\Windows\CurrentVersion\Run" "Noti"
  ; The installer keeps a copy of itself here, 120 MB that nothing else uses.
  RMDir /r "$LOCALAPPDATA\noti-updater"
  ; Noti's settings and data.
  RMDir /r "$APPDATA\Noti"
  ${endIf}
!macroend
