/* Takes the keyboard with a WH_KEYBOARD_LL hook while armed. See README.md for the protocol. */
#define WIN32_LEAN_AND_MEAN
#include <windows.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include "keys.h"

static const struct key kExtended[] = {
    {0x1C, "NumpadEnter"}, {0x1D, "ControlRight"}, {0x35, "NumpadDivide"}, {0x36, "ShiftRight"}, {0x38, "AltRight"},
    {0x47, "Home"}, {0x48, "ArrowUp"}, {0x49, "PageUp"}, {0x4B, "ArrowLeft"}, {0x4D, "ArrowRight"}, {0x4F, "End"},
    {0x50, "ArrowDown"}, {0x51, "PageDown"}, {0x52, "Insert"}, {0x53, "Delete"}, {0x5B, "MetaLeft"}, {0x5C, "MetaRight"},
    {0x5D, "ContextMenu"},
};
static const struct key kOther[] = {
    {0x64, "F13"}, {0x65, "F14"}, {0x66, "F15"}, {0x67, "F16"}, {0x68, "F17"}, {0x69, "F18"}, {0x6A, "F19"}, {0x6B, "F20"},
    {0x70, "KanaMode"}, {0x73, "IntlRo"}, {0x79, "Convert"}, {0x7B, "NonConvert"}, {0x7D, "IntlYen"},
};

enum { LINE = WM_APP, ARM, DISARM };
static DWORD app, hookThread, writer;
static BOOL armed;
static const char *taken[256]; /* keys whose press Windows did not see */
static size_t takenCount;

/* The hook must return at once: a full pipe to a busy app may not stall typing. */
static DWORD WINAPI writeLoop(LPVOID ready) {
    MSG m;
    PeekMessageW(&m, NULL, WM_USER, WM_USER, PM_NOREMOVE);
    SetEvent((HANDLE)ready);
    while (GetMessageW(&m, NULL, 0, 0) > 0) {
        if (m.message != LINE) continue;
        const char *code = (const char *)m.lParam;
        if (m.wParam & 4) printf("%s\n", code);
        else printf("k %c %s %d\n", m.wParam & 1 ? 'd' : 'u', code, m.wParam & 2 ? 1 : 0);
        if (fflush(stdout)) ExitProcess(0);
    }
    return 0;
}
static void sayKey(const char *code, BOOL down, BOOL caps) {
    PostThreadMessageW(writer, LINE, (down ? 1 : 0) | (caps ? 2 : 0), (LPARAM)code);
}
static void say(const char *line) { PostThreadMessageW(writer, LINE, 4, (LPARAM)line); }

static const char *codeOf(const KBDLLHOOKSTRUCT *k) {
    switch (k->vkCode) { /* keys whose scan code is ambiguous or missing */
    case VK_HANGUL: return "Lang1";
    case VK_HANJA: return "Lang2";
    case VK_PAUSE: case VK_CANCEL: return "Pause";
    case VK_NUMLOCK: return "NumLock";
    case VK_SNAPSHOT: return "PrintScreen";
    case VK_LWIN: return "MetaLeft";
    case VK_RWIN: return "MetaRight";
    }
    if (k->vkCode >= VK_BROWSER_BACK && k->vkCode <= VK_LAUNCH_APP2) return NULL; /* media keys stay here */
    if (k->flags & LLKHF_EXTENDED) return FIND(kExtended, (int)k->scanCode);
    const char *code = MAIN(k->scanCode);
    return code ? code : FIND(kOther, (int)k->scanCode);
}
static BOOL isTaken(const char *code, BOOL remove) {
    for (size_t i = 0; i < takenCount; i++) {
        if (strcmp(taken[i], code)) continue;
        if (remove) taken[i] = taken[--takenCount];
        return TRUE;
    }
    return FALSE;
}
static void take(const char *code) {
    if (!isTaken(code, FALSE) && takenCount < 256) taken[takenCount++] = code;
}
static BOOL either(const char *a, const char *b) { return isTaken(a, FALSE) || isTaken(b, FALSE); }

/* TRUE when the event is ours and Windows must not see it. */
static BOOL handle(const KBDLLHOOKSTRUCT *k) {
    if (k->scanCode == 0x21D) return armed; /* the made-up left Ctrl of AltGr */
    const char *code = codeOf(k);
    if (!code) return FALSE;
    BOOL down = !(k->flags & LLKHF_UP);
    BOOL caps = GetKeyState(VK_CAPITAL) & 1;
    if (!down) {
        if (!isTaken(code, TRUE)) return FALSE;
        if (armed) sayKey(code, FALSE, caps);
        return TRUE;
    }
    if (!armed) return isTaken(code, FALSE);
    BOOL chord = either("ControlLeft", "ControlRight") && either("AltLeft", "AltRight") && either("ShiftLeft", "ShiftRight");
    if (chord && !strcmp(code, "F12")) {
        take(code);
        armed = FALSE;
        say("escape");
        return TRUE;
    }
    sayKey(code, TRUE, caps);
    /* The 한/영 and 한자 keys of Korean keyboards (scan F2, F1) never report a release. */
    if (k->scanCode == 0xF2 || k->scanCode == 0xF1) sayKey(code, FALSE, caps);
    else take(code);
    return TRUE;
}

static LRESULT CALLBACK hookProc(int n, WPARAM w, LPARAM l) {
    if (n == HC_ACTION) {
        if (armed) {
            DWORD front = 0;
            GetWindowThreadProcessId(GetForegroundWindow(), &front);
            if (front != app) { armed = FALSE; say("lost"); }
        }
        if (handle((const KBDLLHOOKSTRUCT *)l)) return 1;
    }
    return CallNextHookEx(NULL, n, w, l);
}

static DWORD WINAPI readLoop(LPVOID unused) {
    (void)unused;
    char line[64];
    while (fgets(line, sizeof line, stdin)) {
        if (!strncmp(line, "arm", 3)) PostThreadMessageW(hookThread, ARM, 0, 0);
        else if (!strncmp(line, "disarm", 6)) PostThreadMessageW(hookThread, DISARM, 0, 0);
    }
    ExitProcess(0);
}

int main(int argc, char **argv) {
    app = argc > 1 ? strtoul(argv[1], NULL, 10) : 0;
    hookThread = GetCurrentThreadId();
    MSG m;
    PeekMessageW(&m, NULL, WM_USER, WM_USER, PM_NOREMOVE); /* make the message queue */
    HANDLE ready = CreateEventW(NULL, FALSE, FALSE, NULL);
    CreateThread(NULL, 0, writeLoop, ready, 0, &writer);
    WaitForSingleObject(ready, INFINITE);
    CreateThread(NULL, 0, readLoop, NULL, 0, NULL);
    say("trusted 1");
    HHOOK hook = NULL;
    while (GetMessageW(&m, NULL, 0, 0) > 0) {
        if (m.message == ARM) {
            /* A fresh hook goes first in the chain, and Windows silently drops slow old ones. */
            if (hook) UnhookWindowsHookEx(hook);
            hook = SetWindowsHookExW(WH_KEYBOARD_LL, hookProc, GetModuleHandleW(NULL), 0);
            armed = hook != NULL;
            if (!hook) say("lost");
        } else if (m.message == DISARM) {
            armed = FALSE;
        }
        DispatchMessageW(&m);
    }
    return 0;
}
