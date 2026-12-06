# Prints where the text cursor of the focused window is on screen, so Noti
# can step out of the way while you type behind it. One line whenever it
# changes, checked every 100 ms:
#   x y width height   physical screen pixels
#   none               no text cursor, or the app does not say where it is
# It first asks Windows for the caret of the focused window, as classic apps
# such as Notepad and Office set it; then the caret object that Chrome,
# Edge, Electron apps and others offer to screen magnifiers. It exits when
# the process given as -Parent ends.
param([int]$Parent)

Add-Type -ReferencedAssemblies Accessibility -TypeDefinition @'
using System;
using System.Runtime.InteropServices;

public static class NotiCaret {
    [StructLayout(LayoutKind.Sequential)] public struct RECT { public int Left, Top, Right, Bottom; }
    [StructLayout(LayoutKind.Sequential)] public struct POINT { public int X, Y; }
    [StructLayout(LayoutKind.Sequential)] public struct GUITHREADINFO {
        public int cbSize, flags;
        public IntPtr hwndActive, hwndFocus, hwndCapture, hwndMenuOwner, hwndMoveSize, hwndCaret;
        public RECT rcCaret;
    }
    [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
    [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr hwnd, out uint pid);
    [DllImport("user32.dll")] static extern bool GetGUIThreadInfo(uint thread, ref GUITHREADINFO info);
    [DllImport("user32.dll")] static extern bool ClientToScreen(IntPtr hwnd, ref POINT point);
    [DllImport("user32.dll")] static extern IntPtr SetProcessDpiAwarenessContext(IntPtr value);
    [DllImport("oleacc.dll")] static extern int AccessibleObjectFromWindow(IntPtr hwnd, uint id, ref Guid iid, [MarshalAs(UnmanagedType.IUnknown)] out object result);

    const uint OBJID_CARET = 0xFFFFFFF8;
    static Guid IID_IAccessible = new Guid("618736E0-3C3D-11CF-810C-00AA00389B71");

    // Physical pixels, the same on every display.
    public static void Init() {
        try { SetProcessDpiAwarenessContext(new IntPtr(-4)); } catch { }
    }

    public static string Read(int self) {
        IntPtr front = GetForegroundWindow();
        if (front == IntPtr.Zero) return "none";
        uint pid;
        uint thread = GetWindowThreadProcessId(front, out pid);
        if ((int)pid == self) return "none";
        var info = new GUITHREADINFO();
        info.cbSize = Marshal.SizeOf(info);
        if (!GetGUIThreadInfo(thread, ref info)) return "none";
        RECT r = info.rcCaret;
        if (info.hwndCaret != IntPtr.Zero && r.Bottom > r.Top) {
            var p = new POINT { X = r.Left, Y = r.Top };
            if (ClientToScreen(info.hwndCaret, ref p))
                return Line(p.X, p.Y, r.Right - r.Left, r.Bottom - r.Top);
        }
        IntPtr target = info.hwndFocus != IntPtr.Zero ? info.hwndFocus : front;
        try {
            object o;
            if (AccessibleObjectFromWindow(target, OBJID_CARET, ref IID_IAccessible, out o) == 0 && o != null) {
                var acc = (Accessibility.IAccessible)o;
                int x, y, w, h;
                acc.accLocation(out x, out y, out w, out h, 0);
                // A positive height is the proof of a caret; (0, 0) is a valid place for it.
                if (h > 0) return Line(x, y, w, h);
            }
        } catch { }
        return "none";
    }

    static string Line(int x, int y, int w, int h) {
        if (h <= 0 || h > 400) return "none";
        return x + " " + y + " " + Math.Max(w, 1) + " " + h;
    }
}
'@

[NotiCaret]::Init()
$last = ''
$checked = [DateTime]::Now
while ($true) {
    $line = [NotiCaret]::Read($Parent)
    if ($line -ne $last) {
        [Console]::Out.WriteLine($line)
        [Console]::Out.Flush()
        $last = $line
    }
    if ($Parent -and ([DateTime]::Now - $checked).TotalSeconds -ge 2) {
        $checked = [DateTime]::Now
        if (-not (Get-Process -Id $Parent -ErrorAction SilentlyContinue)) { exit }
    }
    Start-Sleep -Milliseconds 100
}
