/* Takes the keyboard with XGrabKeyboard while armed. See README.md for the protocol.
 * libX11 is loaded at run time, so this builds anywhere and simply reports `trusted 0` on a
 * system without X (a Wayland session: only the app's own full screen can take keys there). */
#include <dlfcn.h>
#include <poll.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <unistd.h>
#include "keys.h"

static const struct key kEvdev[] = {
    {89, "IntlRo"}, {92, "Convert"}, {93, "KanaMode"}, {94, "NonConvert"}, {96, "NumpadEnter"}, {97, "ControlRight"},
    {98, "NumpadDivide"}, {99, "PrintScreen"}, {100, "AltRight"}, {102, "Home"}, {103, "ArrowUp"}, {104, "PageUp"},
    {105, "ArrowLeft"}, {106, "ArrowRight"}, {107, "End"}, {108, "ArrowDown"}, {109, "PageDown"}, {110, "Insert"},
    {111, "Delete"}, {117, "NumpadEqual"}, {119, "Pause"}, {121, "NumpadComma"}, {122, "Lang1"}, {123, "Lang2"},
    {124, "IntlYen"}, {125, "MetaLeft"}, {126, "MetaRight"}, {127, "ContextMenu"}, {183, "F13"}, {184, "F14"},
    {185, "F15"}, {186, "F16"}, {187, "F17"}, {188, "F18"}, {189, "F19"}, {190, "F20"},
};

/* The few Xlib names used here, spelled out so that no X headers are needed. */
enum { KeyPress = 2, KeyRelease = 3, MappingNotify = 34, GrabModeAsync = 1, GrabSuccess = 0 };
enum { ShiftMask = 1, LockMask = 2, ControlMask = 4, Mod1Mask = 8 };
typedef struct {
    int type; unsigned long serial; int send_event; void *display; unsigned long window, root, subwindow, time;
    int x, y, x_root, y_root; unsigned int state, keycode; int same_screen;
} XKeyEvent;
typedef union { int type; XKeyEvent key; long pad[24]; } XEvent;

static const char *codeOf(int n) {
    const char *code = MAIN(n);
    return code ? code : FIND(kEvdev, n);
}

/* Shift, Ctrl, Alt and the Windows keys, as evdev numbers */
static const int kModifiers[] = {42, 54, 29, 97, 56, 100, 125, 126};

static void *dpy;
static int (*XQueryKeymap)(void *, char *);
static unsigned long (*XkbKeycodeToKeysym)(void *, unsigned char, int, int);

static int isDown(int key) {
    char down[32] = {0};
    XQueryKeymap(dpy, down);
    return down[key / 8] >> key % 8 & 1;
}
/* Korean keyboards have 한/영 and 한자 where others have the right Alt and Ctrl. */
static const char *nameOf(int key) {
    unsigned long sym = XkbKeycodeToKeysym(dpy, (unsigned char)key, 0, 0);
    return sym == 0xFF31 ? "Lang1" : sym == 0xFF34 ? "Lang2" : codeOf(key - 8);
}

static int isModifier(int key) { /* not the right Alt that is 한/영 */
    for (size_t i = 0; i < sizeof kModifiers / sizeof *kModifiers; i++)
        if (kModifiers[i] + 8 == key) return nameOf(key) == codeOf(key - 8);
    return 0;
}

int main(void) {
    setvbuf(stdout, NULL, _IOLBF, 0);
    void *lib = dlopen("libX11.so.6", RTLD_NOW);
#define X(ret, name, args) ret (*name) args = lib ? (ret (*) args)dlsym(lib, #name) : NULL
    X(void *, XOpenDisplay, (const char *));
    X(int, XConnectionNumber, (void *));
    X(unsigned long, XDefaultRootWindow, (void *));
    X(int, XGrabKeyboard, (void *, unsigned long, int, int, int, unsigned long));
    X(int, XUngrabKeyboard, (void *, unsigned long));
    X(int, XPending, (void *));
    X(int, XNextEvent, (void *, XEvent *));
    X(int, XFlush, (void *));
    X(int, XkbSetDetectableAutoRepeat, (void *, int, int *));
    X(int, XRefreshKeyboardMapping, (void *));
    XQueryKeymap = lib ? (int (*)(void *, char *))dlsym(lib, "XQueryKeymap") : NULL;
    XkbKeycodeToKeysym = lib ? (unsigned long (*)(void *, unsigned char, int, int))dlsym(lib, "XkbKeycodeToKeysym") : NULL;
    dpy = lib ? XOpenDisplay(NULL) : NULL;
    const char *session = getenv("XDG_SESSION_TYPE");
    int usable = dpy && !(session && !strcmp(session, "wayland"));
    printf("trusted %d\n", usable);
    if (!usable) { while (getchar() != EOF) {} return 0; }

    XkbSetDetectableAutoRepeat(dpy, 1, NULL);
    unsigned long root = XDefaultRootWindow(dpy);
    int armed = 0;
    int chord = 0; /* keycode of the escape chord's F12 while it is still down */
    char taken[256] = {0}, old[256] = {0}, buf[256]; /* told as pressed; down since before it began */
    struct pollfd fds[2] = {{.fd = 0, .events = POLLIN}, {.fd = XConnectionNumber(dpy), .events = POLLIN}};
    for (;;) {
        XFlush(dpy);
        if (!XPending(dpy)) poll(fds, 2, chord ? 50 : -1);
        if (chord && !isDown(chord)) { XUngrabKeyboard(dpy, 0); chord = 0; }
        if (poll(fds, 1, 0) > 0) {
            ssize_t n = read(0, buf, sizeof buf - 1);
            if (n <= 0) return 0; /* closing the connection frees the keyboard */
            buf[n] = 0;
            for (char *line = strtok(buf, "\n"); line; line = strtok(NULL, "\n")) {
                if (!strcmp(line, "disarm")) {
                    if (armed) XUngrabKeyboard(dpy, 0);
                    armed = 0;
                }
                if (armed || strncmp(line, "arm", 3)) continue;
                /* The click that focused the window may still hold the grab for a moment. */
                for (int i = 0; i < 20 && !armed; i++) {
                    armed = XGrabKeyboard(dpy, root, 0, GrabModeAsync, GrabModeAsync, 0) == GrabSuccess;
                    if (!armed) usleep(25000);
                }
                if (!armed) { printf("lost %d\n", atoi(line + 3)); continue; }
                chord = 0;
                memset(taken, 0, sizeof taken);
                char down[32] = {0};
                XQueryKeymap(dpy, down);
                for (int key = 8; key < 256; key++) old[key] = down[key / 8] >> key % 8 & 1;
                for (int key = 8; key < 256; key++) {
                    if (!old[key] || !isModifier(key)) continue;
                    taken[key] = 1; /* its release is told */
                    printf("h %s\n", nameOf(key));
                }
            }
        }
        while (XPending(dpy)) {
            XEvent e;
            XNextEvent(dpy, &e);
            if (e.type == MappingNotify) XRefreshKeyboardMapping(&e);
            if (!armed || (e.type != KeyPress && e.type != KeyRelease)) continue;
            int key = e.key.keycode & 255, press = e.type == KeyPress;
            const char *code = nameOf(key);
            if (!press) old[key] = 0;
            if (!code || old[key]) continue; /* repeats of a key that was down before */
            unsigned all = ControlMask | Mod1Mask | ShiftMask;
            if (press && (e.key.state & all) == all && !strcmp(code, "F12")) {
                /* Free only when F12 is up: its repeats would reach the app as a new chord. */
                chord = key;
                armed = 0;
                puts("escape");
                continue;
            }
            if (!press && !taken[key]) continue; /* pressed before arming */
            /* Modifiers that are really down, for the app: a release may have been lost. */
            for (int held = 8; press && !isModifier(key) && held < 256; held++)
                if (taken[held] && isModifier(held) && isDown(held)) printf("h %s\n", nameOf(held));
            taken[key] = press;
            printf("k %c %s %d\n", press ? 'd' : 'u', code, e.key.state & LockMask ? 1 : 0);
        }
    }
}
