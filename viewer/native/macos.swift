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
    var times = 0 // the number that came with the last `arm`
    /// Keys whose press was taken from this Mac: it must not see their release either.
    private var taken = Set<Int64>()
    /// Modifiers this Mac already knew to be down when we began: it sees their release too.
    private var before = Set<Int64>()
    private var tap: CFMachPort?
    var inFront: () -> Bool = { true }

    /// True when the event is ours and this Mac must not see it.
    func handle(_ type: CGEventType, _ event: CGEvent) -> Bool {
        let key = event.getIntegerValueField(.keyboardEventKeycode)
        let flags = event.flags
        let caps = flags.contains(.maskAlphaShift) ? 1 : 0
        guard let code = codes[key] else { return false }
        if armed && !inFront() { letGo("lost \(times)") }
        // Releases nobody saw: the tap was off, or a password field had the keyboard. Events made by
        // programs say nothing about the real keys.
        if event.getIntegerValueField(.eventSourceUnixProcessID) == 0 {
            for held in taken.union(before) where held != key {
                guard let (group, own, pair) = modifiers[held] else { continue }
                if flags.contains(group), flags.rawValue & own != 0 || flags.rawValue & pair == 0 { continue }
                taken.remove(held)
                before.remove(held)
                if armed { say("k u \(codes[held]!) \(caps)") }
            }
        }

        // A key that nobody let go: a repeat says so itself, any other press means that a release was missed.
        let again = type == .keyDown && event.getIntegerValueField(.keyboardEventAutorepeat) != 0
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
            if before.remove(key) != nil {
                if armed { say("k u \(code) \(caps)") }
                return false
            }
            guard taken.remove(key) != nil else { return false }
            if armed { say("k u \(code) \(caps)") }
            return true
        }
        if again && !taken.contains(key) { return false } // pressed before we began
        guard armed else {
            if !again { taken.remove(key) }
            return again
        }
        let chord = flags.contains([.maskControl, .maskAlternate, .maskShift])
        if chord && (key == (flags.contains(.maskCommand) ? escape : f12)) {
            taken.insert(key)
            if !again { letGo("escape") }
            return true
        }
        if type == .keyDown {
            // Also modifiers whose press was missed.
            for (held, (group, own, _)) in modifiers where flags.contains(group) && flags.rawValue & own != 0 && !taken.contains(held) {
                before.insert(held)
            }
            sayHeld()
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
        guard AXIsProcessTrusted() else { return say("lost \(times)") }
        if let tap {
            CGEvent.tapEnable(tap: tap, enable: true)
            if !CGEvent.tapIsEnabled(tap: tap) { drop() }
        }
        if tap == nil { tap = makeTap() }
        guard tap != nil else { return say("lost \(times)") }
        if !armed { begin { CGEventSource.keyState(.hidSystemState, key: CGKeyCode($0)) } }
    }

    func begin(_ isDown: (Int64) -> Bool) {
        armed = true
        before = Set(modifiers.keys.filter { !taken.contains($0) && isDown($0) })
        sayHeld()
    }

    private func sayHeld() {
        for key in taken.union(before).sorted(by: >) where modifiers[key] != nil { say("h \(codes[key]!)") }
    }

    /// The tap was off for a moment. What was let go meanwhile is not known: the remote computer
    /// must not keep it pressed.
    func missed(_ caps: Int) {
        guard armed else { return }
        for key in taken.sorted() { say("k u \(codes[key]!) \(caps)") }
        sayHeld()
    }

    /// Without the permission the tap is dead, and stays so when the permission comes back.
    func drop() {
        if armed { letGo("lost \(times)") }
        if let tap { CFMachPortInvalidate(tap) }
        tap = nil
        taken = []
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
                if let tap = me.tap, me.armed || !me.taken.isEmpty { CGEvent.tapEnable(tap: tap, enable: true) }
                me.missed(CGEventSource.flagsState(.hidSystemState).contains(.maskAlphaShift) ? 1 : 0)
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
    func send(_ type: CGEventType, _ key: Int64, _ flags: UInt64 = 0, again: Bool = false) {
        let e = CGEvent(keyboardEventSource: nil, virtualKey: CGKeyCode(key), keyDown: type != .keyUp)!
        e.type = type
        e.flags = CGEventFlags(rawValue: flags)
        e.setIntegerValueField(.eventSourceUnixProcessID, value: 0) // as from a real keyboard
        e.setIntegerValueField(.keyboardEventAutorepeat, value: again ? 1 : 0)
        say(c.handle(type, e) ? "= taken" : "= local")
    }
    let cmd: UInt64 = 0x100008, all: UInt64 = 0x0E0023 // left ⌃⌥⇧
    send(.flagsChanged, 55, cmd); send(.keyDown, 48, cmd); send(.keyUp, 48, cmd); send(.flagsChanged, 55)
    send(.flagsChanged, 57, 0x10000)
    send(.keyUp, 0)          // pressed before arming
    send(.keyDown, 160)      // Mission Control key
    send(.keyDown, 0); send(.keyDown, 111, all); send(.keyUp, 0); send(.keyDown, 1)
    send(.keyUp, 111); send(.keyUp, 1)
    // Held when it begins: Shift, and ⌘ taken before. ⌘ is let go unseen.
    c.armed = true
    send(.flagsChanged, 55, cmd)
    c.armed = false
    c.begin { $0 == 56 }
    send(.keyDown, 0, 0x12000A); send(.flagsChanged, 56, cmd); send(.keyDown, 1)
    // The tap was off for a moment.
    let ctrl: UInt64 = 0x40001
    send(.flagsChanged, 59, ctrl)
    c.missed(0)
    send(.keyDown, 0, ctrl); send(.flagsChanged, 59)
    c.inFront = { false }
    send(.keyDown, 1, again: true)
    // Not armed: a key that is held, then new presses of keys whose release was never seen.
    send(.keyDown, 1, again: true); send(.keyDown, 1); send(.keyUp, 1)
    c.inFront = { true }
    c.armed = true
    send(.flagsChanged, 59, ctrl)
    c.armed = false
    send(.flagsChanged, 59, ctrl); send(.flagsChanged, 59)
    // F12 held since before we began repeats; then a modifier that nobody told of.
    c.begin { _ in false }
    send(.keyDown, 111, all, again: true); send(.keyDown, 0, 0x20002)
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
            case _ where line.hasPrefix("arm "):
                capture.times = Int(line.dropFirst(4)) ?? 0
                capture.arm()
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
        if !trusted { capture.drop() }
        say("trusted \(trusted ? 1 : 0)")
    }
}
RunLoop.main.run()
