// Takes the keyboard with a CGEventTap while armed. See README.md for the protocol.
// Derived from CokacRemote Viewer (AGPL-3.0): KeyMap, KeyRouter and KeyCapture.
import AppKit
import ApplicationServices

/// Virtual key codes (Carbon kVK_*) to KeyboardEvent.code. Keys that are not listed (Fn, media,
/// Mission Control, brightness) stay with this Mac.
let codes: [Int64: String] = [
    0: "KeyA", 1: "KeyS", 2: "KeyD", 3: "KeyF", 4: "KeyH", 5: "KeyG",
    6: "KeyZ", 7: "KeyX", 8: "KeyC", 9: "KeyV", 10: "IntlBackslash", 11: "KeyB",
    12: "KeyQ", 13: "KeyW", 14: "KeyE", 15: "KeyR", 16: "KeyY", 17: "KeyT",
    18: "Digit1", 19: "Digit2", 20: "Digit3", 21: "Digit4", 22: "Digit6", 23: "Digit5",
    24: "Equal", 25: "Digit9", 26: "Digit7", 27: "Minus", 28: "Digit8", 29: "Digit0",
    30: "BracketRight", 31: "KeyO", 32: "KeyU", 33: "BracketLeft", 34: "KeyI", 35: "KeyP",
    36: "Enter", 37: "KeyL", 38: "KeyJ", 39: "Quote", 40: "KeyK", 41: "Semicolon",
    42: "Backslash", 43: "Comma", 44: "Slash", 45: "KeyN", 46: "KeyM", 47: "Period",
    48: "Tab", 49: "Space", 50: "Backquote", 51: "Backspace", 53: "Escape", 54: "MetaRight",
    55: "MetaLeft", 56: "ShiftLeft", 57: "CapsLock", 58: "AltLeft", 59: "ControlLeft", 60: "ShiftRight",
    61: "AltRight", 62: "ControlRight", 64: "F17", 65: "NumpadDecimal", 67: "NumpadMultiply", 69: "NumpadAdd",
    71: "NumLock", 75: "NumpadDivide", 76: "NumpadEnter", 78: "NumpadSubtract", 79: "F18", 80: "F19",
    81: "NumpadEqual", 82: "Numpad0", 83: "Numpad1", 84: "Numpad2", 85: "Numpad3", 86: "Numpad4",
    87: "Numpad5", 88: "Numpad6", 89: "Numpad7", 90: "F20", 91: "Numpad8", 92: "Numpad9",
    93: "IntlYen", 94: "IntlRo", 95: "NumpadComma", 96: "F5", 97: "F6", 98: "F7",
    99: "F3", 100: "F8", 101: "F9", 102: "Lang2", 103: "F11", 104: "Lang1",
    105: "F13", 106: "F16", 107: "F14", 109: "F10", 110: "ContextMenu", 111: "F12",
    113: "F15", 114: "Insert", 115: "Home", 116: "PageUp", 117: "Delete", 118: "F4",
    119: "End", 120: "F2", 121: "PageDown", 122: "F1", 123: "ArrowLeft", 124: "ArrowRight",
    125: "ArrowDown", 126: "ArrowUp",
]
let capsLock: Int64 = 57
let escape: Int64 = 53
let f12: Int64 = 111

/// Modifier key code -> (flag of the pair, own side bit, both side bits). NX_DEVICE*KEYMASK.
let modifiers: [Int64: (CGEventFlags, UInt64, UInt64)] = [
    55: (.maskCommand, 0x0008, 0x0018), 54: (.maskCommand, 0x0010, 0x0018),
    56: (.maskShift, 0x0002, 0x0006), 60: (.maskShift, 0x0004, 0x0006),
    58: (.maskAlternate, 0x0020, 0x0060), 61: (.maskAlternate, 0x0040, 0x0060),
    59: (.maskControl, 0x0001, 0x2001), 62: (.maskControl, 0x2000, 0x2001),
]

func say(_ line: String) {
    // A write to a closed pipe must not leave the keyboard taken.
    (line + "\n").withCString { p in if write(1, p, strlen(p)) < 0 { exit(0) } }
}

final class Capture {
    var armed = false
    /// Keys whose press was taken from this Mac: it must not see their release either.
    private var taken = Set<Int64>()
    private var tap: CFMachPort?
    var inFront: () -> Bool = { true }

    /// True when the event is ours and this Mac must not see it.
    func handle(_ type: CGEventType, _ event: CGEvent) -> Bool {
        let key = event.getIntegerValueField(.keyboardEventKeycode)
        let flags = event.flags
        let caps = flags.contains(.maskAlphaShift) ? 1 : 0
        guard let code = codes[key] else { return false }
        if armed && !inFront() { letGo("lost") }

        let down: Bool
        switch type {
        case .keyDown: down = true
        case .keyUp: down = false
        case .flagsChanged where key == capsLock:
            // One event per press and none for the release: send a whole press.
            guard armed else { return false }
            say("k d CapsLock \(caps)")
            say("k u CapsLock \(caps)")
            return true
        case .flagsChanged:
            guard let (group, own, pair) = modifiers[key] else { return false }
            if !flags.contains(group) { down = false }
            else if flags.rawValue & own != 0 { down = true }
            else if flags.rawValue & pair != 0 { down = false }
            else { down = !taken.contains(key) } // keyboard without side bits
        default: return false
        }

        if !down {
            guard taken.remove(key) != nil else { return false }
            if armed { say("k u \(code) \(caps)") }
            return true
        }
        guard armed else { return taken.contains(key) }
        let chord = flags.contains([.maskControl, .maskAlternate, .maskShift])
        if chord && (key == (flags.contains(.maskCommand) ? escape : f12)) {
            taken.insert(key)
            letGo("escape")
            return true
        }
        taken.insert(key)
        say("k d \(code) \(caps)")
        return true
    }

    func letGo(_ why: String) {
        armed = false
        say(why)
    }

    func arm() {
        guard AXIsProcessTrusted() else { return say("lost") }
        if tap == nil { tap = makeTap() }
        guard let tap else { return say("lost") }
        CGEvent.tapEnable(tap: tap, enable: true)
        armed = true
    }

    func disarm() {
        armed = false
        rest()
    }

    /// Typing meant for other apps must not even pass through here: the tap is only on while
    /// armed, or until the last taken key is let go.
    private func rest() {
        if !armed, taken.isEmpty, let tap { CGEvent.tapEnable(tap: tap, enable: false) }
    }

    private func makeTap() -> CFMachPort? {
        let mask = [CGEventType.keyDown, .keyUp, .flagsChanged].reduce(CGEventMask(0)) { $0 | (1 << $1.rawValue) }
        let me = Unmanaged.passUnretained(self).toOpaque()
        let callback: CGEventTapCallBack = { _, type, event, info in
            let me = Unmanaged<Capture>.fromOpaque(info!).takeUnretainedValue()
            if type == .tapDisabledByTimeout || type == .tapDisabledByUserInput {
                if me.armed, let tap = me.tap { CGEvent.tapEnable(tap: tap, enable: true) }
                return Unmanaged.passUnretained(event)
            }
            defer { me.rest() }
            return me.handle(type, event) ? nil : Unmanaged.passUnretained(event)
        }
        // The HID tap comes before the window server matches ⌘Tab and friends.
        for place in [CGEventTapLocation.cghidEventTap, .cgSessionEventTap] {
            if let port = CGEvent.tapCreate(tap: place, place: .headInsertEventTap, options: .defaultTap,
                                            eventsOfInterest: mask, callback: callback, userInfo: me) {
                CFRunLoopAddSource(CFRunLoopGetMain(), CFMachPortCreateRunLoopSource(nil, port, 0), .commonModes)
                return port
            }
        }
        return nil
    }
}

/// Feeds made-up events through `handle`: no tap, no permission, no real keyboard.
func selfTest() -> Never {
    let c = Capture()
    c.armed = true
    func send(_ type: CGEventType, _ key: Int64, _ flags: UInt64 = 0) {
        let e = CGEvent(keyboardEventSource: nil, virtualKey: CGKeyCode(key), keyDown: type != .keyUp)!
        e.type = type
        e.flags = CGEventFlags(rawValue: flags)
        say(c.handle(type, e) ? "= taken" : "= local")
    }
    let cmd: UInt64 = 0x100008, all: UInt64 = 0x0E0023 // left ⌃⌥⇧
    send(.flagsChanged, 55, cmd); send(.keyDown, 48, cmd); send(.keyUp, 48, cmd); send(.flagsChanged, 55)
    send(.flagsChanged, 57, 0x10000)
    send(.keyUp, 0)          // pressed before arming
    send(.keyDown, 160)      // Mission Control key
    send(.keyDown, 0); send(.keyDown, 111, all); send(.keyUp, 0); send(.keyDown, 1)
    c.armed = true
    c.inFront = { false }
    send(.keyDown, 1)
    exit(0)
}

if CommandLine.arguments.contains("--selftest") { selfTest() }
if CommandLine.arguments.count == 4, CommandLine.arguments[1] == "swap" {
    exit(renamex_np(CommandLine.arguments[2], CommandLine.arguments[3], UInt32(RENAME_SWAP)) == 0 ? 0 : 1)
}

let app = pid_t(CommandLine.arguments.dropFirst().first ?? "") ?? getppid()
let capture = Capture()
capture.inFront = { NSWorkspace.shared.frontmostApplication?.processIdentifier == app }

DispatchQueue.global().async {
    while let line = readLine() {
        DispatchQueue.main.async {
            switch line {
            case "arm": capture.arm()
            case "disarm": capture.disarm()
            case "prompt":
                _ = AXIsProcessTrustedWithOptions(["AXTrustedCheckOptionPrompt": true] as CFDictionary)
            default: break
            }
        }
    }
    exit(0)
}

var trusted = AXIsProcessTrusted()
say("trusted \(trusted ? 1 : 0)")
Timer.scheduledTimer(withTimeInterval: 1.5, repeats: true) { _ in
    if AXIsProcessTrusted() != trusted {
        trusted.toggle()
        say("trusted \(trusted ? 1 : 0)")
    }
}
RunLoop.main.run()
