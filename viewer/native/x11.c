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
    X(unsigned long, XkbKeycodeToKeysym, (void *, unsigned char, int, int));
    X(int, XRefreshKeyboardMapping, (void *));
    X(int, XQueryKeymap, (void *, char *));
    void *dpy = lib ? XOpenDisplay(NULL) : NULL;
    const char *session = getenv("XDG_SESSION_TYPE");
    int usable = dpy && !(session && !strcmp(session, "wayland"));
    printf("trusted %d\n", usable);
    if (!usable) { while (getchar() != EOF) {} return 0; }

    XkbSetDetectableAutoRepeat(dpy, 1, NULL);
    unsigned long root = XDefaultRootWindow(dpy);
    int armed = 0;
    char taken[256] = {0}, buf[256];
    struct pollfd fds[2] = {{.fd = 0, .events = POLLIN}, {.fd = XConnectionNumber(dpy), .events = POLLIN}};
    for (;;) {
        XFlush(dpy);
        if (!XPending(dpy)) poll(fds, 2, -1);
        if (poll(fds, 1, 0) > 0) {
            ssize_t n = read(0, buf, sizeof buf - 1);
            if (n <= 0) return 0; /* closing the connection frees the keyboard */
            buf[n] = 0;
            int want = armed;
            for (char *line = strtok(buf, "\n"); line; line = strtok(NULL, "\n")) {
                if (!strcmp(line, "arm")) want = 1;
                else if (!strcmp(line, "disarm")) want = 0;
            }
            if (want && !armed) {
                /* The click that focused the window may still hold the grab for a moment. */
                for (int i = 0; i < 20 && !armed; i++) {
                    armed = XGrabKeyboard(dpy, root, 0, GrabModeAsync, GrabModeAsync, 0) == GrabSuccess;
                    if (!armed) usleep(25000);
                }
                memset(taken, 0, sizeof taken);
                if (!armed) puts("lost");
                char down[32] = {0};
                if (armed) XQueryKeymap(dpy, down);
                for (size_t i = 0; i < sizeof kModifiers / sizeof *kModifiers; i++) {
                    int n = kModifiers[i], key = n + 8;
                    if (!(down[key / 8] >> key % 8 & 1)) continue;
                    taken[n] = 1; /* its release is told */
                    printf("h %s\n", codeOf(n));
                }
            } else if (!want && armed) {
                XUngrabKeyboard(dpy, 0);
                armed = 0;
            }
        }
        while (XPending(dpy)) {
            XEvent e;
            XNextEvent(dpy, &e);
            if (e.type == MappingNotify) XRefreshKeyboardMapping(&e);
            if (!armed || (e.type != KeyPress && e.type != KeyRelease)) continue;
            int n = (int)e.key.keycode - 8;
            /* Korean keyboards have 한/영 and 한자 where others have the right Alt and Ctrl. */
            unsigned long sym = XkbKeycodeToKeysym(dpy, (unsigned char)e.key.keycode, 0, 0);
            const char *code = sym == 0xFF31 ? "Lang1" : sym == 0xFF34 ? "Lang2" : codeOf(n);
            if (!code) continue;
            unsigned all = ControlMask | Mod1Mask | ShiftMask;
            if (e.type == KeyPress && (e.key.state & all) == all && !strcmp(code, "F12")) {
                XUngrabKeyboard(dpy, 0);
                armed = 0;
                puts("escape");
                continue;
            }
            if (e.type == KeyRelease && !taken[n & 255]) continue; /* pressed before arming */
            taken[n & 255] = e.type == KeyPress;
            printf("k %c %s %d\n", e.type == KeyPress ? 'd' : 'u', code, e.key.state & LockMask ? 1 : 0);
        }
    }
}
