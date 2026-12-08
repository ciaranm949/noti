param([string]$PlayerId, [string]$Command)

$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false)
Add-Type -AssemblyName System.Runtime.WindowsRuntime
$managerType = [Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager, Windows.Media.Control, ContentType=WindowsRuntime]
$propertiesType = [Windows.Media.Control.GlobalSystemMediaTransportControlsSessionMediaProperties, Windows.Media.Control, ContentType=WindowsRuntime]
$streamType = [Windows.Storage.Streams.IRandomAccessStreamWithContentType, Windows.Storage.Streams, ContentType=WindowsRuntime]
$asTask = [System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object {
    $_.Name -eq 'AsTask' -and $_.IsGenericMethod -and $_.GetParameters().Length -eq 1 -and
    $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation`1'
} | Select-Object -First 1

# A call that never completes, such as on a computer with no interactive
# session, must not hang the poll.
function Await-WinRT($Operation, [type]$ResultType) {
    $task = $asTask.MakeGenericMethod($ResultType).Invoke($null, @($Operation))
    if (-not $task.Wait(4000)) { throw 'the media session call timed out' }
    $task.GetAwaiter().GetResult()
}

# Without a session manager there are no players to read or control.
try {
    $manager = Await-WinRT ($managerType::RequestAsync()) $managerType
} catch {
    '[]'
    exit 0
}
$current = $manager.GetCurrentSession()
$sessions = $manager.GetSessions()
$seen = @{}
$players = @(
    foreach ($session in $sessions) {
        $appId = $session.SourceAppUserModelId
        $seen[$appId] = 1 + $seen[$appId]
        $id = "smtc:$($seen[$appId]):$appId"
        if ($Command) {
            if ($id -ne $PlayerId) { continue }
            switch ($Command) {
                Previous { $null = Await-WinRT ($session.TrySkipPreviousAsync()) ([bool]) }
                PlayPause { $null = Await-WinRT ($session.TryTogglePlayPauseAsync()) ([bool]) }
                Next { $null = Await-WinRT ($session.TrySkipNextAsync()) ([bool]) }
            }
            break
        }
        try {
            $info = $session.GetPlaybackInfo()
            $playing = $info.PlaybackStatus -eq 'Playing'
            if (!$playing -and $info.PlaybackStatus -ne 'Paused') { continue }
            $props = Await-WinRT ($session.TryGetMediaPropertiesAsync()) $propertiesType
            $timeline = $session.GetTimelineProperties()
            $position = ($timeline.Position - $timeline.StartTime).TotalSeconds
            $rate = if ($info.PlaybackRate -gt 0) { $info.PlaybackRate } else { 1 }
            if ($playing -and $timeline.LastUpdatedTime.Year -gt 2000) {
                $position += [Math]::Max(0, ([DateTimeOffset]::UtcNow - $timeline.LastUpdatedTime).TotalSeconds) * $rate
            }
            $duration = ($timeline.EndTime - $timeline.StartTime).TotalSeconds
            if ($duration -le 0) { $duration = $null }
            $commands = @(
                if ($info.Controls.IsPreviousEnabled) { 'Previous' }
                if ($info.Controls.IsPlayPauseToggleEnabled) { 'PlayPause' }
                if ($info.Controls.IsNextEnabled) { 'Next' }
            )
            $art = $null
            if ($props.Thumbnail) {
                try {
                    $randomStream = Await-WinRT ($props.Thumbnail.OpenReadAsync()) $streamType
                    try {
                        if ($randomStream.Size -le 1048576) {
                            $stream = [System.IO.WindowsRuntimeStreamExtensions]::AsStreamForRead($randomStream)
                            try {
                                $memory = [System.IO.MemoryStream]::new()
                                $stream.CopyTo($memory)
                                $art = [Convert]::ToBase64String($memory.ToArray())
                            } finally { $stream.Dispose() }
                        }
                    } finally { $randomStream.Dispose() }
                } catch { }
            }
            $activity = $null
            if ($current -and $appId -eq $current.SourceAppUserModelId) {
                $activity = [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds()
            }
            @{
                id = $id; title = $props.Title; artist = $props.Artist; playing = $playing
                position = $position; duration = $duration; rate = $rate; commands = $commands; artData = $art
                activeAt = $activity
            }
        } catch {
            # A session can disappear while its metadata is being read.
        }
    }
)
ConvertTo-Json -InputObject $players -Depth 4 -Compress
