#pragma once

#include "capture/tr_portal_session.h"
#include "tr_input.h"

#include <stdbool.h>
#include <stdint.h>

#ifdef __cplusplus
extern "C" {
#endif

typedef struct tr_input_portal {
    const tr_portal_input_ops_t *ops;
    void *ctx;
    struct tr_input_portal *next;
    const void *device; /* the portal session: the desktop has one keyboard and one mouse for each */
    uint32_t held_buttons;
    uint64_t pressed_keys[4];
    bool magnify_active;
    bool magnify_synth_ctrl;
} tr_input_portal_t;

/* libinput's unit for a wheel is 15 a notch, and a notch is 100 px from most viewers. */
#define TR_WHEEL_UNITS_PER_PX 0.15
/* Whole notches of a wheel event, or 0 when it is smaller: fingers, a fine wheel, a slow one on a Mac */
static inline int tr_wheel_notches(double px) {
    return (px >= 100 || px <= -100) ? (int)(px / 100 + (px > 0 ? 0.5 : -0.5)) : 0;
}

/* Shift, Ctrl, Alt and Meta, left and right */
static inline bool tr_is_modifier_keycode(uint32_t keycode) {
    return keycode == 42u || keycode == 54u || keycode == 29u || keycode == 97u ||
           keycode == 56u || keycode == 100u || keycode == 125u || keycode == 126u;
}

uint32_t tr_input_portal_dom_button_to_evdev(uint32_t button_index);
void tr_input_portal_norm_to_stream(double norm_x, double norm_y,
                                    uint32_t stream_w, uint32_t stream_h,
                                    double *out_x, double *out_y);
uint32_t tr_input_portal_codepoint_to_keysym(uint32_t cp);

void tr_input_portal_init(tr_input_portal_t *p);
void tr_input_portal_attach(tr_input_portal_t *p, const tr_portal_input_ops_t *ops, void *ctx);
void tr_input_portal_detach(tr_input_portal_t *p);
bool tr_input_portal_is_active(const tr_input_portal_t *p);

void tr_input_portal_mouse_move(tr_input_portal_t *p, double norm_x, double norm_y);
void tr_input_portal_mouse_button(tr_input_portal_t *p, uint32_t button_index, bool down);
void tr_input_portal_mouse_wheel(tr_input_portal_t *p, double dx, double dy);
void tr_input_portal_magnify(tr_input_portal_t *p, tr_magnify_phase_t phase,
                             bool has_pos, double norm_x, double norm_y, double amount);
void tr_input_portal_key(tr_input_portal_t *p, uint32_t evdev_keycode, bool down);
void tr_input_portal_text(tr_input_portal_t *p, const char *utf8_text);
void tr_input_portal_release_all(tr_input_portal_t *p);

#ifdef __cplusplus
}
#endif
