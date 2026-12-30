/* PC scan codes (set 1) 1..88 to KeyboardEvent.code. Linux evdev uses the same numbers here. */
#include <stddef.h>
static const char *const kMain[89] = {
    NULL, "Escape", "Digit1", "Digit2", "Digit3", "Digit4", "Digit5", "Digit6", "Digit7", "Digit8", "Digit9", "Digit0",
    "Minus", "Equal", "Backspace", "Tab", "KeyQ", "KeyW", "KeyE", "KeyR", "KeyT", "KeyY", "KeyU", "KeyI", "KeyO", "KeyP",
    "BracketLeft", "BracketRight", "Enter", "ControlLeft", "KeyA", "KeyS", "KeyD", "KeyF", "KeyG", "KeyH", "KeyJ", "KeyK",
    "KeyL", "Semicolon", "Quote", "Backquote", "ShiftLeft", "Backslash", "KeyZ", "KeyX", "KeyC", "KeyV", "KeyB", "KeyN",
    "KeyM", "Comma", "Period", "Slash", "ShiftRight", "NumpadMultiply", "AltLeft", "Space", "CapsLock",
    "F1", "F2", "F3", "F4", "F5", "F6", "F7", "F8", "F9", "F10", "NumLock", "ScrollLock",
    "Numpad7", "Numpad8", "Numpad9", "NumpadSubtract", "Numpad4", "Numpad5", "Numpad6", "NumpadAdd",
    "Numpad1", "Numpad2", "Numpad3", "Numpad0", "NumpadDecimal", NULL, NULL, "IntlBackslash", "F11", "F12",
};
struct key { int n; const char *code; };
static const char *find(const struct key *t, size_t count, int n) {
    for (size_t i = 0; i < count; i++) if (t[i].n == n) return t[i].code;
    return NULL;
}
#define FIND(table, n) find(table, sizeof(table) / sizeof(*(table)), n)
#define MAIN(n) ((n) > 0 && (n) < 89 ? kMain[n] : NULL)
