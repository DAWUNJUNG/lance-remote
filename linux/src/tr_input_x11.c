#include "tr_input_x11.h"
#include "capture/tr_capture_x11_virtual.h"

#define XK_KOREAN
#include <X11/Xlib.h>
#include <X11/keysym.h>
#include <X11/extensions/XTest.h>
#include <X11/extensions/Xrandr.h>
#include <dlfcn.h>
#include <math.h>
#include <pthread.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <time.h>
#include <unistd.h>

/* Opened at run time: RHEL 10 and its rebuilds no longer ship libXss. */
static struct {
    Bool (*query_extension)(Display *, int *, int *);
    Status (*query_version)(Display *, int *, int *);
    void (*suspend)(Display *, Bool);
} xss;

static void load_xss(void) {
    void *so = dlopen("libXss.so.1", RTLD_LAZY | RTLD_LOCAL);
    if (!so) return;
    *(void **)&xss.query_extension = dlsym(so, "XScreenSaverQueryExtension");
    *(void **)&xss.query_version = dlsym(so, "XScreenSaverQueryVersion");
    *(void **)&xss.suspend = dlsym(so, "XScreenSaverSuspend");
}

/* Suspend is client-scoped (and released by XCloseDisplay), since 1.1. */
static bool can_suspend_screensaver(Display *display) {
    static pthread_once_t once = PTHREAD_ONCE_INIT;
    int event, error, major, minor;
    pthread_once(&once, load_xss);
    return xss.query_extension && xss.query_version && xss.suspend &&
           xss.query_extension(display, &event, &error) &&
           xss.query_version(display, &major, &minor) &&
           (major > 1 || (major == 1 && minor >= 1));
}

/* How long a character stays on a borrowed keycode after it was typed */
#define TR_X11_SCRATCH_MS 100

struct tr_input_x11 {
    Display *display;
    tr_input_x11_t *next;
    char output[64];
    int screen;
    Window root;
    int origin_x, origin_y, geometry_width, geometry_height;
    uint64_t geometry_checked_ms;
    bool geometry_valid;
    bool keys[256];
    unsigned buttons;
    double wheel_x, wheel_y;
    uint64_t wheel_ms;
    bool magnify_synth_ctrl;
    bool idle_inhibit_supported;
    bool idle_inhibited;
    pthread_t scratch_restore_thread;
    pthread_cond_t scratch_restore_cv;
    bool scratch_restore_started;
    bool scratch_restore_stop;
    bool scratch_dirty;
    unsigned scratch_keycodes[128];
    size_t scratch_keycode_count;
    int scratch_per;
    int64_t scratch_dirty_until_ms;
};

/* Each viewer has a connection of its own, but the server has one keyboard and one mouse for all of them. */
static pthread_mutex_t input_lock = PTHREAD_MUTEX_INITIALIZER;
static tr_input_x11_t *inputs;

static pthread_once_t x11_once = PTHREAD_ONCE_INIT;
static void init_x11(void) { (void)XInitThreads(); }

static uint64_t input_monotonic_ms(void) {
    struct timespec ts;
    clock_gettime(CLOCK_MONOTONIC, &ts);
    return (uint64_t)ts.tv_sec * 1000ULL + (uint64_t)(ts.tv_nsec / 1000000ULL);
}

/* Keep RandR monitor geometry off the per-move hot path. Refresh at most
 * once a second while the display remains connected. */
static void refresh_geometry_locked(tr_input_x11_t *in) {
    Display *d = in->display;
    in->geometry_valid = false;
    in->geometry_checked_ms = input_monotonic_ms();
    if (!d) return;
    XWindowAttributes attr;
    if (!XGetWindowAttributes(d, in->root, &attr)) return;
    int ox = 0, oy = 0, width = attr.width, height = attr.height;
    int rr_event, rr_error, major = 1, minor = 5;
    if (XRRQueryExtension(d, &rr_event, &rr_error) &&
        XRRQueryVersion(d, &major, &minor) &&
        (major > 1 || (major == 1 && minor >= 5))) {
        /* Match capture's RandR 1.5 monitor names (not connector names). */
        int count = 0;
        XRRMonitorInfo *monitors = XRRGetMonitors(d, in->root, True, &count);
        /* A single RandR monitor is the full X screen for default routing.
         * Use root dimensions to avoid stale synthetic monitor geometry on
         * Xvfb and single-output X servers. */
        if (!in->output[0] && count == 1) {
            width = attr.width;
            height = attr.height;
        }
        int selected = -1;
        for (int i = 0; monitors && i < count; ++i) {
            if (monitors[i].width <= 0 || monitors[i].height <= 0) continue;
            char *name = XGetAtomName(d, monitors[i].name);
            if (in->output[0]) {
                if (name && strcmp(in->output, name) == 0) selected = i;
            } else if (selected < 0 || monitors[i].primary) {
                selected = i;
            }
            if (name) XFree(name);
        }
        if (selected >= 0 && (in->output[0] || count != 1)) {
            ox = monitors[selected].x; oy = monitors[selected].y;
            width = monitors[selected].width; height = monitors[selected].height;
        }
        if (monitors) XRRFreeMonitors(monitors);
    }
    in->origin_x = ox;
    in->origin_y = oy;
    in->geometry_width = width;
    in->geometry_height = height;
    in->geometry_valid = width > 0 && height > 0;
}

static void link_input(tr_input_x11_t *in) {
    pthread_mutex_lock(&input_lock);
    in->next = inputs;
    inputs = in;
    pthread_mutex_unlock(&input_lock);
}

tr_input_x11_t *tr_input_x11_create(const char *output) {
    pthread_once(&x11_once, init_x11);
    /* Xlib connections are private and every operation is serialized. */
    tr_input_x11_t *in = calloc(1, sizeof(*in));
    if (!in) return NULL;
    if (pthread_cond_init(&in->scratch_restore_cv, NULL) != 0) {
        free(in);
        return NULL;
    }
    in->display = tr_x11_open_display(output);
    int event, error, major, minor;
    if (!in->display) {
        if (tr_x11_virtual_id(output)) {
            snprintf(in->output, sizeof(in->output), "%s", output);
            link_input(in);
            return in; /* Inert object; never fall back to the primary desktop. */
        }
        pthread_cond_destroy(&in->scratch_restore_cv);
        free(in);
        return NULL;
    }
    if (!XTestQueryExtension(in->display, &event, &error, &major, &minor)) {
        tr_x11_close_display(in->display);
        pthread_cond_destroy(&in->scratch_restore_cv);
        free(in);
        return NULL;
    }
    in->idle_inhibit_supported = can_suspend_screensaver(in->display);
    in->screen = DefaultScreen(in->display);
    in->root = RootWindow(in->display, in->screen);
    snprintf(in->output, sizeof(in->output), "%s", output ? output : "");
    refresh_geometry_locked(in);
    link_input(in);
    return in;
}

/* A virtual display is a server of its own. */
static bool same_server(const tr_input_x11_t *a, const tr_input_x11_t *b) {
    return a->display && b->display && strcmp(DisplayString(a->display), DisplayString(b->display)) == 0;
}

static bool held_elsewhere_locked(const tr_input_x11_t *in, unsigned key, unsigned button) {
    for (const tr_input_x11_t *other = inputs; other; other = other->next)
        if (other != in && same_server(other, in) && (key ? other->keys[key] : other->buttons & (1u << button)))
            return true;
    return false;
}

/* The server reads its connections in no fixed order: with a second viewer, wait until it has taken these. */
static void flush_locked(tr_input_x11_t *in) {
    if (inputs && inputs->next) XSync(in->display, False);
    else XFlush(in->display);
}

/* Up when the last one lets go. A second one's down goes out: it types, like a key that repeats. */
static void key_locked(tr_input_x11_t *in, unsigned key, bool down) {
    if (key < 8 || key > 255 || (!down && !in->keys[key])) return;
    in->keys[key] = down;
    if (down || !held_elsewhere_locked(in, key, 0))
        XTestFakeKeyEvent(in->display, key, down, CurrentTime);
}

/* One press and one release, however many hold it */
static void button_locked(tr_input_x11_t *in, unsigned button, bool down) {
    if (!down && !(in->buttons & (1u << button))) return;
    if (down) in->buttons |= 1u << button;
    else in->buttons &= ~(1u << button);
    if (!held_elsewhere_locked(in, 0, button))
        XTestFakeButtonEvent(in->display, button, down, CurrentTime);
}

static void release_locked(tr_input_x11_t *in) {
    if (!in->display) return;
    if (in->magnify_synth_ctrl) {
        key_locked(in, 29 + 8, false);
        in->magnify_synth_ctrl = false;
    }
    for (unsigned key = 8; key < 256; ++key)
        if (in->keys[key]) key_locked(in, key, false);
    for (unsigned button = 1; button <= 9; ++button) button_locked(in, button, false);
    in->wheel_x = in->wheel_y = 0;
    flush_locked(in);
}

void tr_input_x11_release_all(tr_input_x11_t *in) {
    if (!in) return;
    pthread_mutex_lock(&input_lock);
    release_locked(in);
    pthread_mutex_unlock(&input_lock);
}

void tr_input_x11_set_output(tr_input_x11_t *in, const char *output) {
    if (!in) return;
    const char *target = output ? output : "";
    pthread_mutex_lock(&input_lock);
    if (strcmp(in->output, target) != 0) {
        Display *next = tr_x11_open_display(target);
        int event, error, major, minor;
        bool inhibit = in->idle_inhibited;
        release_locked(in);
        if (in->display) {
            if (inhibit) xss.suspend(in->display, False);
            tr_x11_close_display(in->display);
        }
        in->display = NULL;
        in->idle_inhibited = in->idle_inhibit_supported = false;
        in->geometry_valid = false;
        snprintf(in->output, sizeof(in->output), "%s", target);
        if (next && XTestQueryExtension(next, &event, &error, &major, &minor)) {
            in->display = next;
            in->screen = DefaultScreen(next);
            in->root = RootWindow(next, in->screen);
            in->idle_inhibit_supported = can_suspend_screensaver(next);
            in->idle_inhibited = inhibit && in->idle_inhibit_supported;
            if (in->idle_inhibited) xss.suspend(next, True);
            refresh_geometry_locked(in);
            XFlush(next);
        } else if (next) {
            tr_x11_close_display(next);
        }
    }
    pthread_mutex_unlock(&input_lock);
}

void tr_input_x11_set_idle_inhibit(tr_input_x11_t *in, bool active) {
    if (!in) return;
    pthread_mutex_lock(&input_lock);
    if (in->display && in->idle_inhibit_supported && in->idle_inhibited != active) {
        xss.suspend(in->display, active ? True : False);
        XFlush(in->display);
        in->idle_inhibited = active;
    }
    pthread_mutex_unlock(&input_lock);
}

static void restore_scratch_locked(tr_input_x11_t *in) {
    if (in->scratch_dirty && in->display && in->scratch_per > 0) {
        KeySym *zeros = calloc((size_t)in->scratch_per, sizeof(KeySym));
        if (zeros) {
            for (size_t i = 0; i < in->scratch_keycode_count; ++i) {
                XChangeKeyboardMapping(in->display, (int)in->scratch_keycodes[i],
                                       in->scratch_per, zeros, 1);
            }
            XFlush(in->display);
            free(zeros);
        }
    }
    in->scratch_dirty = false;
    in->scratch_keycode_count = 0;
}

static void *scratch_restore_thread_main(void *arg) {
    tr_input_x11_t *in = (tr_input_x11_t *)arg;
    pthread_mutex_lock(&input_lock);
    for (;;) {
        if (in->scratch_restore_stop) break;
        if (!in->scratch_dirty) {
            pthread_cond_wait(&in->scratch_restore_cv, &input_lock);
            continue;
        }
        int64_t now = (int64_t)input_monotonic_ms();
        int64_t wait_ms = in->scratch_dirty_until_ms - now;
        if (wait_ms > 0) {
            struct timespec ts;
            clock_gettime(CLOCK_REALTIME, &ts);
            ts.tv_sec += (time_t)(wait_ms / 1000);
            ts.tv_nsec += (long)((wait_ms % 1000) * 1000000);
            if (ts.tv_nsec >= 1000000000L) {
                ts.tv_sec += 1;
                ts.tv_nsec -= 1000000000L;
            }
            (void)pthread_cond_timedwait(&in->scratch_restore_cv, &input_lock, &ts);
            continue;
        }
        restore_scratch_locked(in);
    }
    pthread_mutex_unlock(&input_lock);
    return NULL;
}

void tr_input_x11_destroy(tr_input_x11_t *in) {
    if (!in) return;
    tr_input_x11_release_all(in);
    tr_input_x11_set_idle_inhibit(in, false);
    pthread_mutex_lock(&input_lock);
    tr_input_x11_t **at = &inputs;
    while (*at != in) at = &(*at)->next;
    *at = in->next;
    restore_scratch_locked(in);
    in->scratch_restore_stop = true;
    pthread_cond_broadcast(&in->scratch_restore_cv);
    pthread_mutex_unlock(&input_lock);
    if (in->scratch_restore_started) {
        pthread_join(in->scratch_restore_thread, NULL);
    }
    pthread_cond_destroy(&in->scratch_restore_cv);
    tr_x11_close_display(in->display);
    free(in);
}

void tr_input_x11_move(tr_input_x11_t *in, double x, double y) {
    if (!in) return;
    if (!isfinite(x)) x = 0;
    if (!isfinite(y)) y = 0;
    x = fmin(1, fmax(0, x));
    y = fmin(1, fmax(0, y));
    pthread_mutex_lock(&input_lock);
    Display *d = in->display;
    if (!d) { pthread_mutex_unlock(&input_lock); return; }
    uint64_t now = input_monotonic_ms();
    if (!in->geometry_valid || now - in->geometry_checked_ms >= 1000ULL)
        refresh_geometry_locked(in);
    if (in->geometry_valid) {
        XTestFakeMotionEvent(d, in->screen,
                             in->origin_x + (int)lround(x * (in->geometry_width - 1)),
                             in->origin_y + (int)lround(y * (in->geometry_height - 1)),
                             CurrentTime);
        XFlush(d);
    }
    pthread_mutex_unlock(&input_lock);
}

void tr_input_x11_button(tr_input_x11_t *in, uint32_t button, bool down) {
    static const unsigned map[] = {1, 2, 3, 8, 9};
    if (!in || button >= sizeof(map) / sizeof(map[0])) return;
    pthread_mutex_lock(&input_lock);
    if (!in->display) { pthread_mutex_unlock(&input_lock); return; }
    button_locked(in, map[button], down);
    flush_locked(in);
    pthread_mutex_unlock(&input_lock);
}

static void clicks_locked(tr_input_x11_t *in, double *acc, double clicks,
                          unsigned negative, unsigned positive) {
    *acc += clicks;
    while (fabs(*acc) >= 1) {
        unsigned button = *acc > 0 ? positive : negative;
        XTestFakeButtonEvent(in->display, button, True, CurrentTime);
        XTestFakeButtonEvent(in->display, button, False, CurrentTime);
        *acc += *acc > 0 ? -1 : 1;
    }
}

/* XTest knows whole clicks only, which move most programs about 50 px: fingers on a trackpad get one for 40 px.
 * A Mac sends 4 px for a slow notch, so the first movement after a pause is a click at once. Fingers begin with less. */
static void wheel_locked(tr_input_x11_t *in, double *acc, double delta, bool turn_begins,
                         unsigned negative, unsigned positive) {
    if (!isfinite(delta) || delta == 0) return;
    delta = fmin(10000, fmax(-10000, delta));
    const int notches = tr_wheel_notches(delta);
    double clicks = notches ? notches : delta / 40;
    const bool at_once = turn_begins && fabs(delta) >= 3;
    if (notches || at_once || clicks * *acc < 0) *acc = 0;
    if (at_once && fabs(clicks) < 1) clicks = clicks > 0 ? 1 : -1;
    clicks_locked(in, acc, clicks, negative, positive);
}

void tr_input_x11_wheel(tr_input_x11_t *in, double dx, double dy) {
    if (!in) return;
    pthread_mutex_lock(&input_lock);
    if (!in->display) { pthread_mutex_unlock(&input_lock); return; }
    uint64_t now = input_monotonic_ms();
    bool begins = now - in->wheel_ms >= 150;
    in->wheel_ms = now;
    wheel_locked(in, &in->wheel_y, dy, begins, 4, 5);
    wheel_locked(in, &in->wheel_x, dx, begins, 6, 7);
    XFlush(in->display);
    pthread_mutex_unlock(&input_lock);
}

void tr_input_x11_magnify(tr_input_x11_t *in, tr_magnify_phase_t phase,
                          bool has_pos, double x, double y, double amount) {
    if (!in) return;
    pthread_mutex_lock(&input_lock);
    Display *d = in->display;
    if (!d) { pthread_mutex_unlock(&input_lock); return; }
    if (phase == TR_MAGNIFY_END) {
        if (in->magnify_synth_ctrl) {
            key_locked(in, 29 + 8, false);
            in->magnify_synth_ctrl = false;
            flush_locked(in);
        }
        pthread_mutex_unlock(&input_lock);
        return;
    }
    if (has_pos && isfinite(x) && isfinite(y)) {
        x = fmin(1, fmax(0, x));
        y = fmin(1, fmax(0, y));
        uint64_t now = input_monotonic_ms();
        if (!in->geometry_valid || now - in->geometry_checked_ms >= 1000ULL)
            refresh_geometry_locked(in);
        if (in->geometry_valid) {
            XTestFakeMotionEvent(d, in->screen,
                                 in->origin_x + (int)lround(x * (in->geometry_width - 1)),
                                 in->origin_y + (int)lround(y * (in->geometry_height - 1)),
                                 CurrentTime);
        }
    }
    if (!in->magnify_synth_ctrl && !in->keys[29 + 8] && !in->keys[97 + 8]) {
        key_locked(in, 29 + 8, true);
        in->magnify_synth_ctrl = true;
    }
    if (isfinite(amount) && amount != 0.0) {
        amount = fmin(4.0, fmax(-4.0, amount));
        clicks_locked(in, &in->wheel_y, -amount * 2.5, 4, 5);
    }
    flush_locked(in);
    pthread_mutex_unlock(&input_lock);
}

/* Only the kr layout (and recent xkeyboard-config) binds the Korean/English and Hanja keys. On any
 * other layout an input method would see a key without a keysym, so give the unused key its
 * standard meaning and leave it there. */
static void ensure_korean_keysym_locked(tr_input_x11_t *in, uint32_t evdev) {
    KeySym want = evdev == 122 ? XK_Hangul : evdev == 123 ? XK_Hangul_Hanja : NoSymbol;
    if (want == NoSymbol) return;
    int per = 0;
    KeySym *map = XGetKeyboardMapping(in->display, (KeyCode)(evdev + 8), 1, &per);
    bool unused = map != NULL;
    for (int i = 0; map && i < per; ++i) if (map[i] != NoSymbol) unused = false;
    if (map) XFree(map);
    if (!unused) return;
    XChangeKeyboardMapping(in->display, (int)evdev + 8, 1, &want, 1);
    XSync(in->display, False);
}

void tr_input_x11_key(tr_input_x11_t *in, uint32_t evdev, bool down, uint8_t mods) {
    /* Xorg's evdev keyboard uses the Linux physical keycode plus eight. */
    if (!in || !evdev || evdev > 247) return;
    static const unsigned left[] = {42, 29, 56, 125};
    static const unsigned right[] = {54, 97, 100, 126};
    bool modifier = false;
    for (unsigned i = 0; i < 4; ++i)
        if (evdev == left[i] || evdev == right[i]) modifier = true;
    pthread_mutex_lock(&input_lock);
    if (!in->display) { pthread_mutex_unlock(&input_lock); return; }
    if (down && evdev == 29) in->magnify_synth_ctrl = false; /* now the person's own */
    if (!modifier) {
        for (unsigned i = 0; i < 4; ++i) {
            bool want = (mods & (1u << i)) != 0;
            if (want && !in->keys[left[i] + 8] && !in->keys[right[i] + 8])
                key_locked(in, left[i] + 8, true);
            if (!want) {
                if (in->keys[left[i] + 8]) key_locked(in, left[i] + 8, false);
                if (in->keys[right[i] + 8]) key_locked(in, right[i] + 8, false);
            }
        }
    }
    if (down) ensure_korean_keysym_locked(in, evdev);
    key_locked(in, evdev + 8, down);
    flush_locked(in);
    pthread_mutex_unlock(&input_lock);
}

void tr_input_x11_paste(tr_input_x11_t *in) {
    const unsigned left = 29 + 8, right = 97 + 8, v = 47 + 8;
    if (!in) return;
    pthread_mutex_lock(&input_lock);
    if (in->display) {
        /* All connections share the server's keys: letting go of Ctrl here would lift the one a session holds. */
        char keys[32];
        XQueryKeymap(in->display, keys);
        bool held = (keys[left / 8] & (1 << (left % 8))) || (keys[right / 8] & (1 << (right % 8)));
        if (!held) key_locked(in, left, true);
        key_locked(in, v, true);
        key_locked(in, v, false);
        if (!held) key_locked(in, left, false);
        flush_locked(in);
    }
    pthread_mutex_unlock(&input_lock);
}

static const char *decode_utf8_next(const char *p, uint32_t *cp_out) {
    const unsigned char *s = (const unsigned char *)p;
    if (s[0] < 0x80u) {
        *cp_out = s[0];
        return p + 1;
    }
    if (s[0] >= 0xc2u && s[0] <= 0xdfu && (s[1] & 0xc0u) == 0x80u) {
        *cp_out = ((uint32_t)(s[0] & 0x1fu) << 6) | (uint32_t)(s[1] & 0x3fu);
        return p + 2;
    }
    if (s[0] >= 0xe0u && s[0] <= 0xefu && (s[1] & 0xc0u) == 0x80u &&
        (s[2] & 0xc0u) == 0x80u) {
        uint32_t cp = ((uint32_t)(s[0] & 0x0fu) << 12) |
                      ((uint32_t)(s[1] & 0x3fu) << 6) |
                      (uint32_t)(s[2] & 0x3fu);
        if (cp >= 0x800u && (cp < 0xd800u || cp > 0xdfffu)) {
            *cp_out = cp;
            return p + 3;
        }
    }
    if (s[0] >= 0xf0u && s[0] <= 0xf4u && (s[1] & 0xc0u) == 0x80u &&
        (s[2] & 0xc0u) == 0x80u && (s[3] & 0xc0u) == 0x80u) {
        uint32_t cp = ((uint32_t)(s[0] & 0x07u) << 18) |
                      ((uint32_t)(s[1] & 0x3fu) << 12) |
                      ((uint32_t)(s[2] & 0x3fu) << 6) |
                      (uint32_t)(s[3] & 0x3fu);
        if (cp >= 0x10000u && cp <= 0x10ffffu) {
            *cp_out = cp;
            return p + 4;
        }
    }
    *cp_out = 0;
    return p + 1;
}

typedef struct {
    KeySym *map;
    int min, max, per;
    unsigned unused[128]; /* keycodes without any keysym */
    size_t unused_count, next;
} x11_keymap_t;

static bool read_keymap(Display *d, x11_keymap_t *km) {
    memset(km, 0, sizeof(*km));
    XDisplayKeycodes(d, &km->min, &km->max);
    if (km->min < 8) km->min = 8;
    if (km->max > 255) km->max = 255;
    if (km->max >= km->min) km->map = XGetKeyboardMapping(d, (KeyCode)km->min, km->max - km->min + 1, &km->per);
    if (!km->map || km->per <= 0) {
        if (km->map) XFree(km->map);
        km->map = NULL;
        return false;
    }
    for (int kc = km->min; kc <= km->max && km->unused_count < 128; ++kc) {
        const KeySym *row = km->map + (size_t)(kc - km->min) * (size_t)km->per;
        bool empty = true;
        for (int i = 0; i < km->per; ++i) {
            if (row[i] != NoSymbol) {
                empty = false;
                break;
            }
        }
        if (empty) km->unused[km->unused_count++] = (unsigned)kc;
    }
    return true;
}

static bool keymap_find_keysym(const KeySym *map, int min_keycode, int max_keycode,
                               int per, KeySym keysym, unsigned *keycode_out,
                               bool *shift_out) {
    for (int kc = min_keycode; kc <= max_keycode; ++kc) {
        const KeySym *row = map + (size_t)(kc - min_keycode) * (size_t)per;
        if (row[0] == keysym) {
            *keycode_out = (unsigned)kc;
            *shift_out = false;
            return true;
        }
        if (per > 1 && row[1] == keysym) {
            *keycode_out = (unsigned)kc;
            *shift_out = true;
            return true;
        }
    }
    return false;
}

static void x11_tap_key_locked(tr_input_x11_t *in, unsigned keycode, bool shift) {
    const unsigned shift_keycode = 50; /* evdev LeftShift 42 + 8 */
    if (shift) key_locked(in, shift_keycode, true);
    key_locked(in, keycode, true);
    key_locked(in, keycode, false);
    if (shift) key_locked(in, shift_keycode, false);
}

void tr_input_x11_text(tr_input_x11_t *in, const char *utf8_text) {
    if (!in || !utf8_text || !utf8_text[0]) return;
    pthread_mutex_lock(&input_lock);
    Display *d = in->display;
    if (!d) {
        pthread_mutex_unlock(&input_lock);
        return;
    }

    x11_keymap_t km;
    if (!read_keymap(d, &km)) {
        pthread_mutex_unlock(&input_lock);
        return;
    }

    bool held[256] = {0};
    for (unsigned k = 8; k < 256; ++k) {
        if (in->keys[k]) {
            held[k] = true;
            key_locked(in, k, false);
        }
    }

    unsigned lost = 0;
    const char *p = utf8_text;
    while (*p) {
        uint32_t cp = 0;
        const char *next = decode_utf8_next(p, &cp);
        if (cp == '\r') {
            if (*next == '\n') next++;
            p = next;
            x11_tap_key_locked(in, 36, false); /* Return */
            continue;
        }
        if (cp == '\n') {
            p = next;
            x11_tap_key_locked(in, 36, false);
            continue;
        }
        if (cp == '\t') {
            p = next;
            x11_tap_key_locked(in, 23, false); /* Tab */
            continue;
        }
        if (cp == '\b') {
            p = next;
            x11_tap_key_locked(in, 22, false); /* BackSpace */
            continue;
        }
        p = next;
        if (cp < 0x20u || cp == 0x7fu) continue;

        KeySym keysym = ((cp >= 0x20u && cp <= 0x7eu) ||
                         (cp >= 0xa0u && cp <= 0xffu))
                            ? (KeySym)cp : (KeySym)(0x01000000u | cp);
        unsigned keycode = 0;
        bool shift = false;
        if (keymap_find_keysym(km.map, km.min, km.max, km.per, keysym,
                               &keycode, &shift)) {
            x11_tap_key_locked(in, keycode, shift);
            continue;
        }
        if (in->scratch_dirty && (km.next >= km.unused_count ||
                                  in->scratch_keycode_count >= sizeof(in->scratch_keycodes) /
                                                                   sizeof(in->scratch_keycodes[0]))) {
            /* All are taken. Programs look a key up only when they handle it, so let them finish. */
            XFlush(d);
            usleep(TR_X11_SCRATCH_MS * 1000);
            restore_scratch_locked(in);
            XFree(km.map);
            if (!read_keymap(d, &km)) break;
        }
        if (km.next >= km.unused_count) {
            ++lost;
            continue;
        }
        unsigned scratch = km.unused[km.next++];
        KeySym *row = km.map + (size_t)((int)scratch - km.min) * (size_t)km.per;
        row[0] = keysym; /* found above when the character comes again */
        XChangeKeyboardMapping(d, (int)scratch, km.per, row, 1);
        in->scratch_dirty = true;
        in->scratch_keycodes[in->scratch_keycode_count++] = scratch;
        in->scratch_per = km.per;
        x11_tap_key_locked(in, scratch, false);
    }
    if (lost) fprintf(stderr, "[input] %u characters not typed: this keyboard layout leaves no keycode free\n", lost);

    for (unsigned k = 8; k < 256; ++k) {
        if (held[k]) key_locked(in, k, true);
    }
    flush_locked(in);
    if (km.map) XFree(km.map);
    if (in->scratch_dirty) {
        in->scratch_dirty_until_ms = (int64_t)input_monotonic_ms() + TR_X11_SCRATCH_MS;
        if (in->scratch_restore_started) {
            pthread_cond_broadcast(&in->scratch_restore_cv);
        } else if (pthread_create(&in->scratch_restore_thread, NULL,
                                  scratch_restore_thread_main, in) == 0) {
            in->scratch_restore_started = true;
        } else {
            restore_scratch_locked(in);
        }
    }
    pthread_mutex_unlock(&input_lock);
}
