; Removes what Noti added outside its own folder: the noti command's folder
; on the user's Path, and its start at login entry.
!macro customUnInstall
  nsExec::Exec `powershell.exe -NoProfile -NonInteractive -ExecutionPolicy Bypass -Command "$$b = Join-Path $$env:APPDATA 'Noti\bin'; $$p = [Environment]::GetEnvironmentVariable('Path', 'User'); if ($$p) { [Environment]::SetEnvironmentVariable('Path', ((($$p -split ';') | Where-Object { $$_ -and $$_ -ne $$b }) -join ';'), 'User') }; Remove-Item -Recurse -Force $$b -ErrorAction SilentlyContinue"`
  DeleteRegValue HKCU "Software\Microsoft\Windows\CurrentVersion\Run" "Noti"
!macroend
