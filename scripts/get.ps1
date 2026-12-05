<#
Installs Noti on Windows from the latest GitHub release.

  irm https://ciaranm949.github.io/noti/install.ps1 | iex

To pass options, save the script and run it:

  .\install.ps1 -Version v0.5.16
  .\install.ps1 -DryRun

It downloads Noti-<version>-win-x64.exe, checks it against SHA256SUMS, and runs
the installer silently. The installer is per user, so it does not need
administrator rights.
#>
param(
    [string]$Version = '',
    [switch]$DryRun
)

$ErrorActionPreference = 'Stop'
$repo = 'ciaranm949/noti'
$api = 'https://api.github.com/repos/' + $repo + '/releases'

function Say($text) { Write-Host ('==> ' + $text) }

# Windows PowerShell 5.1 may not offer TLS 1.2 by default.
try { [Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12 } catch { }

if ([Environment]::OSVersion.Platform -ne 'Win32NT') {
    throw 'This script is for Windows. On macOS or Linux run: curl -fsSL https://ciaranm949.github.io/noti/install.sh | sh'
}
if (-not [Environment]::Is64BitOperatingSystem) {
    throw 'Noti is built for 64-bit Windows only.'
}

if ($Version -ne '' -and -not $Version.StartsWith('v')) { $Version = 'v' + $Version }
if ($Version -ne '') { $url = $api + '/tags/' + $Version } else { $url = $api + '/latest' }

Say ('Looking up the release (' + $url + ')')
try {
    $release = Invoke-RestMethod -Uri $url -UseBasicParsing -Headers @{ 'User-Agent' = 'noti-installer' }
} catch {
    throw ('Could not read the release from GitHub: ' + $_.Exception.Message + '. Possible causes: no network, the version does not exist, or the repository has no published release. Releases: https://github.com/' + $repo + '/releases')
}

$tag = $release.tag_name
$exe = $release.assets | Where-Object { $_.name -like 'Noti-*-win-x64.exe' } | Select-Object -First 1
if (-not $exe) {
    throw ('Release ' + $tag + ' has no Windows installer. See https://github.com/' + $repo + '/releases/tag/' + $tag)
}
$sums = $release.assets | Where-Object { $_.name -eq 'SHA256SUMS' } | Select-Object -First 1
Say ('Release ' + $tag + ', file ' + $exe.name)

if ($DryRun) {
    Say ('Would download ' + $exe.browser_download_url)
    if ($sums) { Say 'Would verify it against SHA256SUMS' } else { Say 'This release has no SHA256SUMS, so there would be no verification' }
    Say ('Would run ' + $exe.name + ' /S (installs for your user, then starts Noti)')
    return
}

$dir = Join-Path ([IO.Path]::GetTempPath()) ('noti-install-' + [Guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $dir | Out-Null
try {
    $file = Join-Path $dir $exe.name
    Say ('Downloading ' + $exe.name)
    $ProgressPreference = 'SilentlyContinue'
    Invoke-WebRequest -Uri $exe.browser_download_url -OutFile $file -UseBasicParsing -Headers @{ 'User-Agent' = 'noti-installer' }

    if ($sums) {
        $text = (Invoke-WebRequest -Uri $sums.browser_download_url -UseBasicParsing -Headers @{ 'User-Agent' = 'noti-installer' }).Content
        if ($text -is [byte[]]) { $text = [Text.Encoding]::UTF8.GetString($text) }
        $want = $null
        foreach ($line in ($text -split "`n")) {
            $parts = ($line.Trim() -split '\s+', 2)
            if ($parts.Count -eq 2 -and $parts[1].TrimStart('*') -eq $exe.name) { $want = $parts[0]; break }
        }
        if (-not $want) { throw ($exe.name + ' is not listed in SHA256SUMS. Nothing was installed.') }
        $got = (Get-FileHash -Algorithm SHA256 -Path $file).Hash
        if ($got -ne $want.ToUpper()) {
            throw ('Checksum mismatch for ' + $exe.name + ' (expected ' + $want + ', got ' + $got + '). Nothing was installed.')
        }
        Say 'Checksum OK'
    } else {
        Write-Warning 'This release has no SHA256SUMS, so the download was not verified.'
    }

    # The app is not signed yet, so SmartScreen may warn when you run the file by hand.
    # A file downloaded here carries no web mark, so it does not.
    Say 'Running the installer (for your user, no administrator rights)'
    $p = Start-Process -FilePath $file -ArgumentList '/S' -Wait -PassThru
    if ($p.ExitCode -ne 0) { throw ('The installer exited with code ' + $p.ExitCode) }
    Say ('Installed Noti ' + $tag + '. It starts by itself and at login. Remove it in Settings > Apps.')
} finally {
    Remove-Item -Recurse -Force $dir -ErrorAction SilentlyContinue
}
