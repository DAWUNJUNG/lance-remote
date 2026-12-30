#include "host/tr_host_internal.h"

#undef NDEBUG
#include <assert.h>
#include <limits.h>

static bool x11, token, saves_token, accepts;
static int asked, released, waited;
static tr_capture_backend_t backend = TR_CAPTURE_BACKEND_PORTAL;
static tr_portal_session_t *const session = (tr_portal_session_t *)&asked;

bool tr_capture_is_x11(void) { return x11; }
tr_capture_backend_t tr_capture_detect_backend(void) { return backend; }
bool tr_portal_token_load(char *out, size_t cap) { (void)out; (void)cap; return token; }
int tr_capture_list_displays(tr_display_t *out, int max) { (void)out; (void)max; return 0; }
tr_portal_session_t *tr_portal_physical_acquire(bool cursor, const tr_display_t *o, int n, tr_portal_startup_t *s) {
    (void)cursor; (void)o; (void)n;
    ++asked;
    waited = s->start_timeout_ms;
    if (accepts && saves_token) token = true;
    return accepts ? session : NULL;
}
void tr_portal_physical_release(tr_portal_session_t *ps) { assert(ps == session); ++released; }
void tr_portal_session_unref(tr_portal_session_t *ps) { assert(ps == session); }

int main(void) {
    static tr_host_t host;
    x11 = true; tr_host_ask_portal_consent(&host); assert(asked == 0 && !tr_host_restart_asks_consent()); x11 = false;
    backend = TR_CAPTURE_BACKEND_WLR; tr_host_ask_portal_consent(&host); assert(asked == 0);
    backend = TR_CAPTURE_BACKEND_PORTAL;
    token = true; tr_host_ask_portal_consent(&host); assert(asked == 0 && !tr_host_restart_asks_consent()); token = false;
    assert(tr_host_restart_asks_consent());

    tr_host_ask_portal_consent(&host); /* declined */
    assert(asked == 1 && released == 0 && waited == INT_MAX);
    accepts = true;
    tr_host_ask_portal_consent(&host); /* no token to restore: the session is kept */
    assert(asked == 2 && released == 0);
    saves_token = true;
    tr_host_ask_portal_consent(&host);
    assert(asked == 3 && released == 1);
    return 0;
}
