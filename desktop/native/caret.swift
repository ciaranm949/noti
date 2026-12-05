// Prints where the text cursor of the focused app is on screen, so Noti can
// step out of the way while you type behind it. It is read through
// Accessibility, which Noti already has. A line is printed whenever it
// changes, checked every 100 ms:
//   x y width height   screen points, top left origin, as Electron uses
//   none               no text cursor, or the app does not say where it is
// It exits when Noti closes its input.
import AppKit
import ApplicationServices

func attribute(_ element: AXUIElement, _ name: String) -> CFTypeRef? {
    var value: CFTypeRef?
    return AXUIElementCopyAttributeValue(element, name as CFString, &value) == .success ? value : nil
}

// Chrome, and apps built on Electron such as Teams, Slack and VS Code, only
// describe their text fields to Accessibility when asked to. Asked once per app.
var asked = Set<pid_t>()

func caret() -> CGRect? {
    guard let pid = NSWorkspace.shared.frontmostApplication?.processIdentifier, pid != getpid() else { return nil }
    let app = AXUIElementCreateApplication(pid)
    if !asked.contains(pid) {
        asked.insert(pid)
        AXUIElementSetAttributeValue(app, "AXManualAccessibility" as CFString, kCFBooleanTrue)
    }
    guard let focused = attribute(app, kAXFocusedUIElementAttribute) else { return nil }
    let element = focused as! AXUIElement
    guard let range = attribute(element, kAXSelectedTextRangeAttribute) else { return nil }
    var bounds: CFTypeRef?
    guard AXUIElementCopyParameterizedAttributeValue(element, kAXBoundsForRangeParameterizedAttribute as CFString, range, &bounds) == .success,
          let value = bounds else { return nil }
    var rect = CGRect.zero
    guard AXValueGetValue(value as! AXValue, .cgRect, &rect), rect.height > 0, rect.height < 400 else { return nil }
    return rect
}

FileHandle.standardInput.readabilityHandler = { handle in
    if handle.availableData.isEmpty {
        exit(0)
    }
}
setvbuf(stdout, nil, _IOLBF, 0)
var last = ""
// A timer on the main run loop, so NSWorkspace keeps the frontmost app current.
Timer.scheduledTimer(withTimeInterval: 0.1, repeats: true) { _ in
    var line = "none"
    if let r = caret() {
        line = "\(Int(r.origin.x)) \(Int(r.origin.y)) \(Int(max(r.width, 1))) \(Int(r.height))"
    }
    if line != last {
        print(line)
        last = line
    }
}
RunLoop.main.run()
