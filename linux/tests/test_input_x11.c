/* Run only against a disposable X server (e.g. Xvfb), never the user's desktop. */
#include "tr_input_x11.h"
#define XK_KOREAN
#include <X11/Xlib.h>
#include <X11/keysym.h>
#include <assert.h>
#include <math.h>
#include <pthread.h>
#include <stdio.h>
#include <unistd.h>
#include <sys/wait.h>

static void *type_korean(void *in) {
    tr_input_x11_text(in, "가나다라 가나다라 마바사아 가나 라마");
    return NULL;
}

/* An owner that offers only a MIME text target, not UTF8_STRING. */
static void set_mime_only_text(void) {
    int fds[2];
    assert(pipe(fds) == 0);
    pid_t pid = fork();
    assert(pid >= 0);
    if (pid == 0) {
        assert(dup2(fds[0], STDIN_FILENO) >= 0);
        close(fds[0]); close(fds[1]);
        execlp("xclip", "xclip", "-selection", "clipboard", "-in", "-target",
               "text/plain;charset=utf-8", (char *)NULL);
        _exit(127);
    }
    close(fds[0]);
    assert(write(fds[1], "MIME-only", 9) == 9);
    close(fds[1]);
    int status;
    assert(waitpid(pid, &status, 0) == pid);
    assert(WIFEXITED(status) && WEXITSTATUS(status) == 0);
}

/* Presses of one button that came since the last call */
static int clicks(Display *d, unsigned button) {
    int n = 0;
    XSync(d, False);
    usleep(30000);
    while (XPending(d)) {
        XEvent e;
        XNextEvent(d, &e);
        n += e.type == ButtonPress && e.xbutton.button == button;
    }
    return n;
}

int main(void) {
    assert(getenv("TAILREMOTE_TEST_X11"));
    assert(tr_input_use_x11());
    Display *d = XOpenDisplay(NULL);
    assert(d);
    Window root = DefaultRootWindow(d);
    Window w = XCreateSimpleWindow(d, root, 0, 0, 640, 480, 0, 0, 0);
    XSelectInput(d, w, KeyPressMask | KeyReleaseMask | ButtonPressMask | ButtonReleaseMask);
    XMapWindow(d, w);
    XSetInputFocus(d, w, RevertToParent, CurrentTime);
    XSync(d, False);
    tr_input_x11_t *in = tr_input_x11_create(NULL);
    assert(in);
    tr_input_x11_move(in, 0.5, 0.5);
    tr_input_x11_key(in, 30, true, TR_MOD_SHIFT); /* physical KeyA */
    tr_input_x11_button(in, 0, true);
    usleep(30000);
    char keys[32];
    XQueryKeymap(d, keys);
    assert(keys[38 / 8] & (1 << (38 % 8)));
    assert(keys[50 / 8] & (1 << (50 % 8)));
    Window rr, child;
    int rx, ry, wx, wy;
    unsigned mask;
    assert(XQueryPointer(d, root, &rr, &child, &rx, &ry, &wx, &wy, &mask));
    assert(rx == 320 && ry == 240 && (mask & Button1Mask));
    tr_input_x11_release_all(in);
    tr_input_x11_wheel(in, 40, -40);
    usleep(30000);
    XQueryKeymap(d, keys);
    assert(!(keys[38 / 8] & (1 << (38 % 8))));
    assert(!(keys[50 / 8] & (1 << (50 % 8))));
    assert(XQueryPointer(d, root, &rr, &child, &rx, &ry, &wx, &wy, &mask));
    assert(!(mask & Button1Mask));
    bool key_press = false, key_release = false, wheel = false;
    while (XPending(d)) {
        XEvent e;
        XNextEvent(d, &e);
        if (e.type == KeyPress && e.xkey.keycode == 38) key_press = true;
        if (e.type == KeyRelease && e.xkey.keycode == 38) key_release = true;
        if (e.type == ButtonPress && e.xbutton.button == 4) wheel = true;
    }
    assert(key_press && key_release && wheel);

    /* One notch is one click, whatever the viewer's system makes of it. */
    static const struct { double px; int events, every_ms, min, max; } turns[] = {
        { 100, 10, 60, 10, 10 },  /* a mouse on Windows */
        { 120, 10, 60, 10, 10 },
        { 4, 5, 250, 5, 5 },      /* a mouse on a Mac, turned slowly */
        { 12.5, 8, 10, 2, 3 },    /* a fine wheel, which looks like fingers */
        { 1, 3, 10, 0, 0 },       /* fingers that only rest on a trackpad */
        { 10, 100, 8, 24, 26 },   /* fingers that move on it: a click for 40 px */
        { 80, 30, 8, 59, 61 },
    };
    for (unsigned t = 0; t < sizeof(turns) / sizeof(turns[0]); ++t) for (int up = 0; up < 2; ++up) {
        usleep(250000);
        (void)clicks(d, 0);
        for (int i = 0; i < turns[t].events; ++i, usleep((unsigned)turns[t].every_ms * 1000))
            tr_input_x11_wheel(in, 0, up ? -turns[t].px : turns[t].px);
        int n = clicks(d, up ? 4 : 5);
        fprintf(stderr, "%g px x %d: %d clicks\n", turns[t].px, turns[t].events, n);
        assert(n >= turns[t].min && n <= turns[t].max);
    }

    /* A flick on a Mac's trackpad: the fingers speed up, then it runs out by itself. */
    for (int up = 0; up < 2; ++up) {
        usleep(250000);
        (void)clicks(d, 0);
        double px = 1, sum = 0;
        for (int i = 0; px >= 1; ++i, px *= i < 12 ? 1.5 : 0.93, usleep(8000)) {
            tr_input_x11_wheel(in, 0, up ? -round(px) : round(px));
            sum += round(px);
        }
        int n = clicks(d, up ? 4 : 5);
        fprintf(stderr, "a flick of %g px: %d clicks\n", sum, n);
        assert(fabs(n - sum / 40) <= 2);
    }

    /* Two viewers: each session releases what it holds itself, and only that. */
    tr_input_x11_t *other = tr_input_x11_create(NULL);
    assert(other);
    tr_input_x11_key(in, 30, true, 0);
    tr_input_x11_button(in, 0, true);
    tr_input_x11_key(other, 48, true, 0); /* KeyB */
    tr_input_x11_button(other, 2, true);
    tr_input_x11_release_all(in);
    usleep(30000);
    XQueryKeymap(d, keys);
    assert(!(keys[38 / 8] & (1 << (38 % 8))));
    assert(keys[56 / 8] & (1 << (56 % 8)));
    assert(XQueryPointer(d, root, &rr, &child, &rx, &ry, &wx, &wy, &mask));
    assert(!(mask & Button1Mask) && (mask & (Button2Mask | Button3Mask)));
    tr_input_x11_destroy(other); /* the viewer vanished */
    usleep(30000);
    XQueryKeymap(d, keys);
    for (unsigned i = 0; i < sizeof(keys); ++i) assert(keys[i] == 0);
    assert(XQueryPointer(d, root, &rr, &child, &rx, &ry, &wx, &wy, &mask));
    assert(!(mask & (Button1Mask | Button2Mask | Button3Mask)));

    /* What two of them hold comes up with the last one, and is pressed once if it is a button. */
    other = tr_input_x11_create(NULL);
    assert(other);
    for (int cut = 0; cut < 2; ++cut) {
        tr_input_x11_key(in, 29, true, TR_MOD_CTRL);
        tr_input_x11_key(other, 29, true, TR_MOD_CTRL);
        if (cut) tr_input_x11_release_all(in);
        else tr_input_x11_key(in, 29, false, 0);
        XSync(d, True);
        tr_input_x11_key(other, 47, true, TR_MOD_CTRL); /* KeyV */
        XEvent v;
        do XWindowEvent(d, w, KeyPressMask, &v); while (v.xkey.keycode != 55);
        assert(v.xkey.state & ControlMask);
        tr_input_x11_key(other, 47, false, TR_MOD_CTRL);
        tr_input_x11_key(in, 29, false, 0); /* not its own any more */
        XQueryKeymap(d, keys);
        assert(keys[37 / 8] & (1 << (37 % 8)));
        tr_input_x11_key(other, 29, false, 0);
        XQueryKeymap(d, keys);
        assert(!(keys[37 / 8] & (1 << (37 % 8))));
    }
    clicks(d, 1);
    tr_input_x11_button(in, 0, true);
    tr_input_x11_button(other, 0, true);
    tr_input_x11_button(in, 0, false);
    assert(clicks(d, 1) == 1);
    assert(XQueryPointer(d, root, &rr, &child, &rx, &ry, &wx, &wy, &mask) && (mask & Button1Mask));
    tr_input_x11_destroy(other);
    assert(XQueryPointer(d, root, &rr, &child, &rx, &ry, &wx, &wy, &mask) && !(mask & Button1Mask));

    /* A Ctrl that the person presses during a pinch stays down when the pinch ends. */
    tr_input_x11_magnify(in, TR_MAGNIFY_BEGIN, false, 0, 0, 0);
    tr_input_x11_magnify(in, TR_MAGNIFY_CHANGE, false, 0, 0, 0.5);
    tr_input_x11_key(in, 29, true, TR_MOD_CTRL);
    tr_input_x11_magnify(in, TR_MAGNIFY_END, false, 0, 0, 0);
    XSync(d, True);
    tr_input_x11_button(in, 0, true);
    tr_input_x11_button(in, 0, false);
    XEvent click;
    do XWindowEvent(d, w, ButtonPressMask, &click); while (click.xbutton.button != 1); /* the pinch's own may still come */
    assert(click.xbutton.state & ControlMask);

    /* So does one that is held while the host pastes dropped files through an input of its own. */
    tr_input_x11_t *host = tr_input_x11_create(NULL);
    assert(host);
    for (int held = 1; held >= 0; --held) {
        tr_input_x11_key(in, 29, held, held ? TR_MOD_CTRL : 0);
        usleep(30000);
        XSync(d, True);
        tr_input_x11_paste(host);
        XEvent v;
        do XWindowEvent(d, w, KeyPressMask, &v); while (v.xkey.keycode == 37);
        assert(v.xkey.keycode == 55 && (v.xkey.state & ControlMask));
        usleep(30000);
        XQueryKeymap(d, keys);
        assert(!(keys[55 / 8] & (1 << (55 % 8))));
        assert(!(keys[37 / 8] & (1 << (37 % 8))) == !held);
    }
    tr_input_x11_destroy(host);
    XSync(d, True);

    /* Korean/English and Hanja keys carry their keysym on a layout that does not bind them. */
    KeySym none = NoSymbol;
    XChangeKeyboardMapping(d, 130, 1, &none, 1);
    XChangeKeyboardMapping(d, 131, 1, &none, 1);
    XSync(d, True);
    tr_input_x11_key(in, 122, true, 0);
    tr_input_x11_key(in, 122, false, 0);
    tr_input_x11_key(in, 123, true, 0);
    tr_input_x11_key(in, 123, false, 0);
    usleep(50000);
    bool hangul = false, hanja = false;
    while (XPending(d)) {
        XEvent e;
        XNextEvent(d, &e);
        if (e.type == MappingNotify) XRefreshKeyboardMapping(&e.xmapping);
        if (e.type == KeyPress && XLookupKeysym(&e.xkey, 0) == XK_Hangul) hangul = true;
        if (e.type == KeyPress && XLookupKeysym(&e.xkey, 0) == XK_Hangul_Hanja) hanja = true;
    }
    assert(hangul && hanja);

    tr_input_x11_text(in, "A b!\n日本");
    usleep(50000);
    int plain_presses = 0, shifted_a = 0, unshifted_b = 0, unicode_seen = 0;
    int unicode_ji = 0;
    unsigned unicode_keycode = 0;
    while (XPending(d)) {
        XEvent e;
        XNextEvent(d, &e);
        if (e.type == MappingNotify) {
            XRefreshKeyboardMapping(&e.xmapping);
        } else if (e.type == KeyPress && e.xkey.keycode != 50 && e.xkey.keycode != 62) {
            ++plain_presses;
            if (e.xkey.keycode == 38 && (e.xkey.state & ShiftMask)) ++shifted_a;
            if (e.xkey.keycode == 56 && !(e.xkey.state & ShiftMask)) ++unshifted_b;
            if (XLookupKeysym(&e.xkey, 0) == (KeySym)0x010065e5) {
                ++unicode_seen;
                unicode_keycode = e.xkey.keycode;
            }
            if (XLookupKeysym(&e.xkey, 0) == (KeySym)0x0100672c) ++unicode_ji;
        }
    }
    assert(plain_presses >= 5);
    assert(shifted_a == 1);
    assert(unshifted_b == 1);
    assert(unicode_seen == 1);
    assert(unicode_ji == 1);
    assert(unicode_keycode != 0);
    usleep(150000);
    int scratch_per = 0;
    KeySym *scratch_map = XGetKeyboardMapping(d, (KeyCode)unicode_keycode, 1, &scratch_per);
    assert(scratch_map != NULL && scratch_per > 0);
    for (int i = 0; i < scratch_per; ++i) assert(scratch_map[i] == NoSymbol);
    XFree(scratch_map);

    /* Fewer free keycodes than different characters: each is used again, and nothing is lost. */
    int min_kc, max_kc, map_per, free_kc = 0;
    XDisplayKeycodes(d, &min_kc, &max_kc);
    KeySym *full = XGetKeyboardMapping(d, (KeyCode)min_kc, max_kc - min_kc + 1, &map_per), filler = XK_F35;
    for (int kc = min_kc; kc <= max_kc; ++kc) {
        bool empty = true;
        for (int i = 0; i < map_per; ++i) empty = empty && full[(kc - min_kc) * map_per + i] == NoSymbol;
        if (empty && ++free_kc > 5) XChangeKeyboardMapping(d, kc, 1, &filler, 1);
    }
    XFree(full);
    XSync(d, True);
    assert(free_kc > 5);
    pthread_t typist;
    assert(pthread_create(&typist, NULL, type_korean, in) == 0);
    static const char typed_want[] = "가나다라 가나다라 마바사아 가나 라마";
    char typed[128] = {0};
    for (int i = 0; i < 1000 && strlen(typed) < strlen(typed_want); ++i) {
        while (XPending(d)) {
            XEvent e;
            XNextEvent(d, &e);
            if (e.type == MappingNotify) XRefreshKeyboardMapping(&e.xmapping);
            if (e.type != KeyPress) continue;
            KeySym sym = XLookupKeysym(&e.xkey, 0);
            unsigned cp = (unsigned)(sym & 0xffffff);
            size_t at = strlen(typed);
            if (sym == XK_space) typed[at] = ' ';
            else snprintf(typed + at, sizeof(typed) - at, "%c%c%c", 0xe0 | cp >> 12, 0x80 | (cp >> 6 & 63), 0x80 | (cp & 63));
        }
        usleep(1000);
    }
    assert(pthread_join(typist, NULL) == 0);
    printf("typed: %s\n", typed);
    assert(strcmp(typed, typed_want) == 0);

    char mime[128] = {0};
    uint8_t *data = NULL;
    size_t len = 0;
    const char *rich_html = "<b>Rich</b>";
    const char *rich_text = "Rich";
    assert(tr_clipboard_write_html(rich_html, strlen(rich_html), rich_text, strlen(rich_text)) == 0);
    usleep(50000);
    mime[0] = '\0';
    data = NULL;
    len = 0;
    assert(tr_clipboard_read(mime, sizeof(mime), &data, &len) == 0);
    assert(len == strlen(rich_text) && memcmp(data, rich_text, len) == 0);
    assert(strcmp(mime, "text/plain;charset=utf-8") == 0);
    free(data);
    snprintf(mime, sizeof(mime), "text/html");
    data = NULL;
    len = 0;
    assert(tr_clipboard_read(mime, sizeof(mime), &data, &len) == 0);
    assert(len == strlen(rich_html) && memcmp(data, rich_html, len) == 0);
    assert(strcmp(mime, "text/html") == 0);
    free(data);

    size_t large_len = 200000;
    char *large_html = malloc(large_len + 8);
    assert(large_html != NULL);
    memcpy(large_html, "<p>", 3);
    memset(large_html + 3, 'L', large_len);
    memcpy(large_html + 3 + large_len, "</p>", 4);
    large_len += 7;
    assert(tr_clipboard_write_html(large_html, large_len, rich_text, strlen(rich_text)) == 0);
    free(large_html);
    usleep(50000);
    /* Programs that ask for it and vanish, at once or in the middle, keep nobody else from pasting. */
    for (int i = 0; i < 20; ++i) {
        Display *gone = XOpenDisplay(NULL);
        assert(gone);
        Window asker = XCreateSimpleWindow(gone, DefaultRootWindow(gone), 0, 0, 1, 1, 0, 0, 0);
        XConvertSelection(gone, XInternAtom(gone, "CLIPBOARD", False), XInternAtom(gone, "text/html", False),
                          XInternAtom(gone, "ASKED", False), asker, CurrentTime);
        XSync(gone, False);
        XEvent e;
        if (i == 19) while (!XCheckTypedEvent(gone, SelectionNotify, &e)) usleep(1000);
        XCloseDisplay(gone);
    }
    usleep(50000);
    snprintf(mime, sizeof(mime), "text/html");
    data = NULL;
    len = 0;
    assert(tr_clipboard_read(mime, sizeof(mime), &data, &len) == 0);
    assert(len == large_len && data[0] == '<' && data[3] == 'L' && data[len - 1] == '>');
    free(data);

    const uint8_t text[] = "Lance Version X11 UTF-8: 日本語\n";
    assert(tr_clipboard_write("text/plain;charset=utf-8", text, sizeof(text) - 1) == 0);
    /* Let xclip acquire ownership. */
    usleep(50000);
    assert(tr_clipboard_read(mime, sizeof(mime), &data, &len) == 0);
    assert(len == sizeof(text) - 1 && memcmp(data, text, len) == 0);
    assert(strcmp(mime, "text/plain;charset=utf-8") == 0);
    free(data);
    set_mime_only_text();
    usleep(50000);
    mime[0] = '\0';
    assert(tr_clipboard_read(mime, sizeof(mime), &data, &len) == 0);
    assert(len == 9 && memcmp(data, "MIME-only", 9) == 0);
    assert(strcmp(mime, "text/plain;charset=utf-8") == 0);
    free(data);
    const uint8_t binary[] = {0, 1, 2, 0xff, 0};
    assert(tr_clipboard_write("image/png", binary, sizeof(binary)) == 0);
    usleep(50000);
    snprintf(mime, sizeof(mime), "image/png");
    assert(tr_clipboard_read(mime, sizeof(mime), &data, &len) == 0);
    assert(len == sizeof(binary) && memcmp(data, binary, len) == 0);
    free(data);
    tr_input_x11_destroy(in);
    XDestroyWindow(d, w);
    XCloseDisplay(d);
    puts("X11 input + clipboard smoke test passed");
    return 0;
}
