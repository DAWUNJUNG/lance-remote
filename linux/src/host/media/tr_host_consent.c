#include "../tr_host_internal.h"

#include <limits.h>

/* Nobody can answer the dialog of a restarted host from afar. */
bool tr_host_restart_asks_consent(void) {
    char token[512];
    return !tr_capture_is_x11() && tr_capture_detect_backend() == TR_CAPTURE_BACKEND_PORTAL &&
           !tr_portal_token_load(token, sizeof(token));
}

/* GNOME and KDE ask on their own screen before they share it. Ask when the host starts, while somebody
 * is at the machine, and leave the dialog up until it is answered: a viewer without a picture reconnects
 * every few seconds, and each attempt would close the dialog and open a new one. Viewers that connect
 * meanwhile wait for the answer. */
void *tr_host_ask_portal_consent(void *userdata) {
    tr_host_t *host = userdata;
    char token[512];
    if (!tr_host_restart_asks_consent()) return NULL;
    tr_display_t outputs[16];
    int count = tr_capture_list_displays(outputs, 16);
    tr_portal_startup_t startup = {.cancel = &host->update_stop, .start_timeout_ms = INT_MAX};
    tr_portal_session_t *ps = tr_portal_physical_acquire(false, outputs, count, &startup);
    /* Version 1 of the portal (RHEL 9, Ubuntu 22.04) gives no token to restore the answer from, so the
     * session itself is the answer: keep it until the host exits, or the next viewer asks again. */
    if (!ps || !tr_portal_token_load(token, sizeof(token))) return NULL;
    tr_portal_physical_release(ps);
    tr_portal_session_unref(ps);
    return NULL;
}
