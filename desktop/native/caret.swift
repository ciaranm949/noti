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

func rect(_ value: CFTypeRef?) -> CGRect? {
    guard let value, CFGetTypeID(value) == AXValueGetTypeID() else { return nil }
    var r = CGRect.zero
    guard AXValueGetValue(value as! AXValue, .cgRect, &r) else { return nil }
    // A text cursor is one line high; anything else is a block of text or nothing.
    // A misbehaving app may answer with NaN or huge numbers, which Int() cannot take.
    guard [r.origin.x, r.origin.y, r.width, r.height].allSatisfy({ $0.isFinite && abs($0) < 1e7 }) else { return nil }
    return r.height > 0 && r.height < 200 && (r.origin.x != 0 || r.origin.y != 0) ? r : nil
}

func parameterized(_ element: AXUIElement, _ name: String, _ argument: CFTypeRef) -> CFTypeRef? {
    var value: CFTypeRef?
    return AXUIElementCopyParameterizedAttributeValue(element, name as CFString, argument, &value) == .success ? value : nil
}

// Only a field you can type in counts, not a selection in a web page.
let textRoles: Set<String> = ["AXTextField", "AXTextArea", "AXComboBox", "AXSearchField"]
func editable(_ element: AXUIElement) -> Bool {
    if let role = attribute(element, kAXRoleAttribute) as? String, textRoles.contains(role) {
        return true
    }
    // Chrome and Safari mark an element inside a rich text editor, such as
    // Gmail's or Outlook's message, with the editor it belongs to.
    if attribute(element, "AXEditableAncestor") != nil {
        return true
    }
    var settable: DarwinBoolean = false
    return AXUIElementIsAttributeSettable(element, kAXValueAttribute as CFString, &settable) == .success && settable.boolValue
}

// Code editors built on Electron switch to their screen reader mode when an
// app asks for their accessibility tree, so they are never asked. If their
// tree is already on, for example for a screen reader, it is still read.
let neverAsk: [String] = ["com.microsoft.VSCode", "com.microsoft.VSCodeInsiders", "com.vscodium", "com.todesktop.", "com.exafunction.windsurf"]

// Chrome, and apps built on Electron such as Teams and Slack, only describe
// their text fields to Accessibility when asked to. Asked once per app.
var asked = Set<pid_t>()

// Noti's own process, given as the first argument. Typing in Noti's own
// windows is not behind the widget. (getpid() would be this helper.)
let noti: pid_t = CommandLine.arguments.count > 1 ? pid_t(CommandLine.arguments[1]) ?? -1 : -1

func caret() -> CGRect? {
    guard let front = NSWorkspace.shared.frontmostApplication else { return nil }
    let pid = front.processIdentifier
    guard pid != noti else { return nil }
    let app = AXUIElementCreateApplication(pid)
    if !asked.contains(pid) {
        asked.insert(pid)
        let id = front.bundleIdentifier ?? ""
        if !neverAsk.contains(where: { id.hasPrefix($0) }) {
            AXUIElementSetAttributeValue(app, "AXManualAccessibility" as CFString, kCFBooleanTrue)
        }
    }
    guard let focused = attribute(app, kAXFocusedUIElementAttribute) else { return nil }
    let element = focused as! AXUIElement
    guard editable(element) else { return nil }
    // The plain way: the bounds of the selection, collapsed to where typing goes.
    if let value = attribute(element, kAXSelectedTextRangeAttribute) {
        var range = CFRange()
        if AXValueGetValue(value as! AXValue, .cfRange, &range) {
            var end = CFRange(location: range.location + range.length, length: 0)
            if let at = AXValueCreate(.cfRange, &end), let r = rect(parameterized(element, kAXBoundsForRangeParameterizedAttribute, at)) {
                return r
            }
        }
    }
    // Chrome and Safari answer for web text through text markers.
    if let markers = attribute(element, "AXSelectedTextMarkerRange"), let r = rect(parameterized(element, "AXBoundsForTextMarkerRange", markers)) {
        return r
    }
    // Last, a one line field: its own frame is close enough, unless it is so
    // wide that the cursor could be anywhere along it, as in an address bar.
    if let r = rect(attribute(element, "AXFrame")), r.height < 60, r.width < 300 {
        return r
    }
    return nil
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
