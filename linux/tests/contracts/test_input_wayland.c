/* What the virtual pointer is asked for. The library's own calls are replaced, no compositor is needed. */
#include "tr_input_wayland_internal.h"

#include <assert.h>
#include <stdarg.h>

static char asked[512];

/* Two viewers: each has a keyboard and a pointer of its own at the compositor. */
static char keyboards[2], pointers[2];

/* "A+29 ": viewer A's keyboard presses 29; "Bm4 ": its modifiers are now 4; "Ab+ ": A's pointer presses a button. */
static bool note_shared(const void *device, uint32_t opcode, va_list ap) {
    char *to = asked + strlen(asked);
    const size_t room = sizeof(asked) - strlen(asked);
    for (int i = 0; i < 2; ++i) {
        if (device == &keyboards[i]) {
            if (opcode == ZWP_VIRTUAL_KEYBOARD_V1_KEY) {
                (void)va_arg(ap, uint32_t);
                const uint32_t key = va_arg(ap, uint32_t);
                snprintf(to, room, "%c%c%u ", 'A' + i, va_arg(ap, uint32_t) ? '+' : '-', key);
            } else if (opcode == ZWP_VIRTUAL_KEYBOARD_V1_MODIFIERS) {
                snprintf(to, room, "%cm%u ", 'A' + i, va_arg(ap, uint32_t));
            }
            return true;
        }
        if (device == &pointers[i] && opcode == ZWLR_VIRTUAL_POINTER_V1_BUTTON) {
            (void)va_arg(ap, uint32_t);
            (void)va_arg(ap, uint32_t);
            snprintf(to, room, "%cb%c ", 'A' + i, va_arg(ap, uint32_t) ? '+' : '-');
            return true;
        }
        if (device == &pointers[i] && opcode == ZWLR_VIRTUAL_POINTER_V1_FRAME) return true;
    }
    return false;
}

static void note(uint32_t opcode, va_list ap) {
    const size_t n = strlen(asked);
    char *to = asked + n;
    const size_t room = sizeof(asked) - n;
    if (opcode == ZWLR_VIRTUAL_POINTER_V1_AXIS_SOURCE) {
        snprintf(to, room, "source %u, ", va_arg(ap, uint32_t));
    } else if (opcode == ZWLR_VIRTUAL_POINTER_V1_FRAME) {
        snprintf(to, room, "frame");
    } else {
        (void)va_arg(ap, uint32_t); /* time */
        const uint32_t first = va_arg(ap, uint32_t);
        if (opcode == ZWLR_VIRTUAL_POINTER_V1_MOTION_ABSOLUTE) {
            const uint32_t y = va_arg(ap, uint32_t), width = va_arg(ap, uint32_t), height = va_arg(ap, uint32_t);
            /* the pixel of a 1920x1080 monitor, as wlroots and Hyprland work it out */
            snprintf(to, room, "pixel %u %u, ", (unsigned)(first / (double)width * 1920),
                     (unsigned)(y / (double)height * 1080));
        } else {
            const double units = wl_fixed_to_double(va_arg(ap, wl_fixed_t));
            const int steps = opcode == ZWLR_VIRTUAL_POINTER_V1_AXIS_DISCRETE ? va_arg(ap, int32_t) : 0;
            snprintf(to, room, "axis %u %.1f steps %d, ", first, units, steps);
        }
    }
}

struct wl_proxy *wl_proxy_marshal_flags(struct wl_proxy *proxy, uint32_t opcode,
                                        const struct wl_interface *interface, uint32_t version, uint32_t flags, ...) {
    (void)interface; (void)version;
    va_list ap;
    va_start(ap, flags);
    if (!note_shared(proxy, opcode, ap)) note(opcode, ap);
    va_end(ap);
    return NULL;
}
uint32_t wl_proxy_get_version(struct wl_proxy *proxy) { (void)proxy; return 1; }
int wl_display_roundtrip(struct wl_display *display) { (void)display; return 0; }
int wl_display_flush(struct wl_display *display) { (void)display; return 0; }
int wl_display_prepare_read(struct wl_display *display) { (void)display; return -1; }
int wl_display_dispatch_pending(struct wl_display *display) { (void)display; return 0; }

#define ASKED(want) do { \
    if (strcmp(asked, want)) { fprintf(stderr, "line %d: %s\n  not: %s\n", __LINE__, asked, want); return 1; } \
    asked[0] = '\0'; \
} while (0)

static int test_two_viewers(void) {
    static struct tr_input v[2];
    static char display;
    struct tr_input *a = &v[0], *b = &v[1];
    for (int i = 0; i < 2; ++i) {
        v[i].display = (struct wl_display *)&display;
        v[i].vkbd = (struct zwp_virtual_keyboard_v1 *)&keyboards[i];
        v[i].vptr = (struct zwlr_virtual_pointer_v1 *)&pointers[i];
    }
    a->next = b;
    tr_inputs = a;

    /* The programs see the modifiers of the keyboard that spoke last, so both say what either holds. */
    for (int cut = 0; cut < 2; ++cut) {
        tr_input_key(a, "ControlLeft", true, TR_MOD_CTRL);
        ASKED("A+29 Am4 Bm4 ");
        tr_input_key(b, "ControlLeft", true, TR_MOD_CTRL);
        ASKED("Bm4 ");
        if (cut) tr_input_release_all(a);
        else tr_input_key(a, "ControlLeft", false, 0);
        ASKED(cut ? "" : "Am4 ");
        tr_input_key(b, "KeyV", true, TR_MOD_CTRL);
        tr_input_key(b, "KeyV", false, TR_MOD_CTRL);
        ASKED("B+47 B-47 ");
        /* It comes up on the keyboard it went down on. */
        tr_input_key(b, "ControlLeft", false, 0);
        ASKED("A-29 Bm0 Am0 ");
        tr_input_key(a, "ControlLeft", false, 0); /* not its own any more */
        ASKED("Am0 ");
    }
    /* A letter that another one holds is typed all the same, and comes up with the last one. */
    tr_input_key(a, "KeyX", true, 0);
    tr_input_key(b, "KeyX", true, 0);
    ASKED("A+45 A-45 B+45 ");
    tr_input_key(b, "KeyX", false, 0);
    ASKED("");
    tr_input_key(a, "KeyX", false, 0);
    ASKED("B-45 ");
    /* A drag is one press and one release. */
    tr_input_mouse_button(a, 0, true);
    tr_input_mouse_button(b, 0, true);
    tr_input_mouse_button(a, 0, false);
    ASKED("Ab+ ");
    tr_input_mouse_button(b, 0, false);
    ASKED("Ab- ");
    tr_inputs = NULL;
    puts("Wayland two-viewer tests passed");
    return 0;
}

int test_input_wayland(void) {
    static struct tr_input in;
    static char display, pointer;
    in.display = (struct wl_display *)&display;
    in.vptr = (struct zwlr_virtual_pointer_v1 *)&pointer;
    tr_inputs = &in;

    /* The last pixel is the monitor's own, not the first one of its neighbour. */
    tr_input_mouse_move(&in, 1, 1);
    ASKED("pixel 1919 1079, frame");
    tr_input_mouse_move(&in, 0, 0);
    ASKED("pixel 0 0, frame");
    tr_input_mouse_move(&in, 960.0 / 1919, 540.0 / 1079);
    ASKED("pixel 960 540, frame");

    /* One notch is 15 units and a step, from every viewer that says 100 or 120 px. */
    tr_input_mouse_wheel(&in, 0, 100);
    ASKED("axis 0 15.0 steps 1, source 0, frame");
    tr_input_mouse_wheel(&in, 0, -120);
    ASKED("axis 0 -15.0 steps -1, source 0, frame");
    tr_input_mouse_wheel(&in, 300, 0);
    ASKED("axis 1 45.0 steps 3, source 0, frame");
    /* Fingers move it smoothly, however fast. */
    tr_input_mouse_wheel(&in, -10, 20);
    ASKED("axis 0 6.0 steps 0, source 2, axis 1 -3.0 steps 0, source 2, frame");
    tr_input_mouse_wheel(&in, 0, 150);
    ASKED("axis 0 45.0 steps 0, source 2, frame");
    puts("Wayland pointer tests passed");
    return test_two_viewers();
}
