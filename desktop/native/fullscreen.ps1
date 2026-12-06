# Prints the screen the focused window fills, so Noti can step aside for a
# fullscreen video, game or slideshow. One line whenever it changes, checked
# every 500 ms:
#   x y width height   that screen, in physical screen pixels
#   none               the focused window does not fill its screen
# The desktop and the taskbar do not count. It exits when the process given
# as -Parent ends.
param([int]$Parent)

Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
using System.Text;

public static class NotiFullscreen {
    [StructLayout(LayoutKind.Sequential)] public struct RECT { public int Left, Top, Right, Bottom; }
    [StructLayout(LayoutKind.Sequential)] public struct MONITORINFO { public int cbSize; public RECT rcMonitor, rcWork; public uint dwFlags; }
    [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
    [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr hwnd, out uint pid);
    [DllImport("user32.dll")] static extern bool GetWindowRect(IntPtr hwnd, out RECT rect);
    [DllImport("user32.dll")] static extern IntPtr MonitorFromWindow(IntPtr hwnd, uint flags);
    [DllImport("user32.dll")] static extern bool GetMonitorInfo(IntPtr monitor, ref MONITORINFO info);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetClassName(IntPtr hwnd, StringBuilder name, int size);
    [DllImport("user32.dll")] static extern IntPtr SetProcessDpiAwarenessContext(IntPtr value);

    // Physical pixels, the same on every display.
    public static void Init() {
        try { SetProcessDpiAwarenessContext(new IntPtr(-4)); } catch { }
    }

    public static string Read(int self) {
        IntPtr front = GetForegroundWindow();
        if (front == IntPtr.Zero) return "none";
        uint pid;
        GetWindowThreadProcessId(front, out pid);
        if ((int)pid == self) return "none";
        var name = new StringBuilder(64);
        GetClassName(front, name, name.Capacity);
        string cls = name.ToString();
        if (cls == "Progman" || cls == "WorkerW" || cls == "Shell_TrayWnd" || cls == "Shell_SecondaryTrayWnd") return "none";
        RECT r;
        if (!GetWindowRect(front, out r)) return "none";
        var info = new MONITORINFO();
        info.cbSize = Marshal.SizeOf(info);
        // 2: the nearest screen.
        if (!GetMonitorInfo(MonitorFromWindow(front, 2), ref info)) return "none";
        RECT m = info.rcMonitor;
        if (r.Left > m.Left || r.Top > m.Top || r.Right < m.Right || r.Bottom < m.Bottom) return "none";
        return m.Left + " " + m.Top + " " + (m.Right - m.Left) + " " + (m.Bottom - m.Top);
    }
}
'@

[NotiFullscreen]::Init()
$last = ''
$checked = [DateTime]::Now
while ($true) {
    $line = [NotiFullscreen]::Read($Parent)
    if ($line -ne $last) {
        [Console]::Out.WriteLine($line)
        [Console]::Out.Flush()
        $last = $line
    }
    if ($Parent -and ([DateTime]::Now - $checked).TotalSeconds -ge 2) {
        $checked = [DateTime]::Now
        if (-not (Get-Process -Id $Parent -ErrorAction SilentlyContinue)) { exit }
    }
    Start-Sleep -Milliseconds 500
}
