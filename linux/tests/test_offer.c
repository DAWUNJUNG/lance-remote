/* One device at a time: who gets a session, who is refused, and who loses one. */
#include "host/tr_host_internal.h"
#include "util/tr_curl.h"

#undef NDEBUG
#include <assert.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <unistd.h>

static pthread_mutex_t g_mu = PTHREAD_MUTEX_INITIALIZER;
static pthread_cond_t g_cv = PTHREAD_COND_INITIALIZER;
static int g_meet; /* offers that wait for each other while their connection is being made */
static int g_arrived;
static atomic_int g_told; /* sessions that were told that another one replaced them */
static atomic_int g_torn_down;

static _Thread_local int g_status;
static _Thread_local char g_body[512];

int tailhttp_send_json(tailhttp_conn_t *c, int status, const char *json, size_t len, const char *extra) {
    (void)c; (void)extra;
    g_status = status;
    snprintf(g_body, sizeof(g_body), "%.*s", (int)len, json);
    return 0;
}
int tailhttp_send_error(tailhttp_conn_t *c, int status, const char *msg, const char *code, bool auth) {
    (void)c; (void)auth;
    g_status = status;
    snprintf(g_body, sizeof(g_body), "%s|%s", msg, code ? code : "");
    return 0;
}

int tailrtc_handle_offer(tailrtc_t *rtc, const char *sdp, const char *const *ips, size_t n, char *out, size_t cap) {
    (void)rtc; (void)sdp; (void)ips; (void)n;
    pthread_mutex_lock(&g_mu);
    ++g_arrived;
    pthread_cond_broadcast(&g_cv);
    while (g_arrived < g_meet) pthread_cond_wait(&g_cv, &g_mu);
    pthread_mutex_unlock(&g_mu);
    snprintf(out, cap, "answer");
    return 0;
}
int tailrtc_send_datachannel(tailrtc_t *rtc, const char *msg, size_t len) {
    (void)rtc;
    assert(len == 16 && !memcmp(msg, "session-replaced", 16));
    atomic_fetch_add(&g_told, 1);
    return 0;
}
void tailrtc_get_stats(tailrtc_t *rtc, tailrtc_stats_t *out) { (void)rtc; memset(out, 0, sizeof(*out)); }
void tailrtc_set_prefer_h265_main10(tailrtc_t *rtc, int on) { (void)rtc; (void)on; }
void tailrtc_set_preferred_codec(tailrtc_t *rtc, const char *codec) { (void)rtc; (void)codec; }

int tr_capture_list_displays(tr_display_t *out, int max) {
    (void)max;
    memset(out, 0, sizeof(*out));
    snprintf(out->id, sizeof(out->id), "d1");
    return 1;
}
bool tr_encoder_supports_hevc(void) { return false; }
const tr_curl_api_t *tr_curl_get(void) { return NULL; }
size_t tr_curl_write_buf_cb(char *p, size_t s, size_t n, void *u) { (void)p; (void)u; return s * n; }
tr_input_t *tr_input_create_for_display(const char *id) { (void)id; return NULL; }
void tr_stylus_uinput_init(tr_stylus_uinput_t *s) { (void)s; }
void tr_stylus_uinput_set_display(tr_stylus_uinput_t *s, const char *id) { (void)s; (void)id; }
size_t tr_tailscale_local_ipv4s(char out[][64], size_t max) { (void)out; (void)max; return 0; }

bool tr_devices_may(tr_devices_t *d, const char *id) { (void)d; return strcmp(id, "nGONE") != 0; }
void tr_devices_connected(tr_devices_t *d, const char *id) { (void)d; (void)id; }
void tr_devices_name(tr_devices_t *d, const char *id, char name[TR_DEVICE_NAME_CAP]) {
    (void)d;
    snprintf(name, TR_DEVICE_NAME_CAP, "%s", !strcmp(id, "nPHONE") ? "my \"phone\"" : "");
}

/* The address comes in the path of these requests. */
void tr_host_get_caller_ip(const tr_host_t *h, const tailhttp_req_t *r, bool d, char *out, size_t cap) {
    (void)h; (void)d;
    snprintf(out, cap, "%s", r->path);
}
bool tr_host_is_local_request(const tr_host_t *h, const tailhttp_req_t *r, bool d) { (void)h; (void)r; (void)d; return false; }
uint64_t tr_host_now_ms(void) { return 1; }
bool tr_host_parse_bitrate_limit(const tr_jv_t *b, uint32_t *out) { (void)b; (void)out; return true; }
bool tr_host_parse_valid_fps(const tr_jv_t *v, int *out) { (void)v; (void)out; return true; }
bool tr_host_generate_random_hex(char *out, size_t bytes) { memset(out, 'a', bytes * 2); out[bytes * 2] = '\0'; return true; }
void tr_host_reap_stale_sessions(tr_host_t *h) { (void)h; }
void tr_host_free_vanished_session(tr_host_t *h) { (void)h; }
void tr_host_refresh_idle_inhibit_locked(tr_host_t *h) { (void)h; }
bool tr_host_update_idle_state_locked(tr_host_t *h) { (void)h; return false; }
void tr_host_wake_reaper(tr_host_t *h) { (void)h; }
void tr_host_sync_sleep_inhibit(tr_host_t *h) { (void)h; }
void tr_host_focus_start(tr_session_t *s) { (void)s; }
tailrtc_t *tr_host_create_rtc(tr_session_t *s) { return (tailrtc_t *)(void *)s; }
void *tr_host_start_media(void *s) { return s; }
bool tr_host_detach_session_locked(tr_host_t *h, tr_session_t *s) {
    for (int i = 0; i < TR_MAX_SESSIONS; ++i)
        if (h->sessions[i] == s) h->sessions[i] = NULL;
    return true;
}
void tr_host_teardown_session_resources(tr_session_t *s) {
    if (s->startup_started) pthread_join(s->startup_thread, NULL);
    free(s);
    atomic_fetch_add(&g_torn_down, 1);
}

static tr_host_t *g_host;

typedef struct {
    const char *ip, *device, *extra;
    int status;
    char body[512];
} offer_t;

/* device: NULL for Direct */
static void *send_offer(void *arg) {
    offer_t *o = arg;
    char json[256];
    snprintf(json, sizeof(json), "{\"sdp\":\"x\",\"displayID\":\"d1\"%s}", o->extra);
    tailhttp_req_t req = {0};
    snprintf(req.path, sizeof(req.path), "%s", o->ip);
    req.body = json;
    req.body_len = strlen(json);
    tr_host_handle_offer(g_host, NULL, &req, !o->device, 0, o->device);
    o->status = g_status;
    snprintf(o->body, sizeof(o->body), "%s", g_body);
    return NULL;
}
static int offer(const char *ip, const char *device, const char *extra) {
    offer_t o = { .ip = ip, .device = device, .extra = extra };
    send_offer(&o);
    return o.status;
}
static int sessions_of(const char *ip) {
    int n = 0;
    for (int i = 0; i < TR_MAX_SESSIONS; ++i) n += g_host->sessions[i] && !strcmp(g_host->sessions[i]->owner, ip);
    return n;
}
static void start_over(void) {
    for (int i = 0; i < TR_MAX_SESSIONS; ++i) {
        if (g_host->sessions[i]) tr_host_teardown_session_resources(g_host->sessions[i]);
        g_host->sessions[i] = NULL;
        assert(!g_host->pending_offers_list[i].active);
    }
    assert(g_host->pending_offers == 0);
    g_meet = g_arrived = 0;
    g_told = g_torn_down = 0;
}

static const char PHONE[] = "100.64.0.1", PHONE6[] = "fd7a:115c:a1e0::1", DESK[] = "100.64.0.2";

static void test_one_at_a_time(void) {
    static const char busy[] = "{\"error\":\"Another device is using this computer.\",\"code\":\"in-use\",\"by\":\"my \\\"phone\\\"\"}";
    assert(offer(PHONE, "nPHONE", "") == 200);
    assert(offer(PHONE, "nPHONE", "") == 200);  /* a second monitor */
    assert(offer(PHONE6, "nPHONE", "") == 200); /* the same one by its other address */
    assert(offer(DESK, "nDESK", "") == 409 && !strcmp(g_body, busy));
    assert(g_arrived == 3); /* refused before a connection was made */

    /* The page cannot pretend to be the other device, and only a real yes is one. */
    static const char *const no[] = {",\"clientId\":\"a\"", ",\"takeOver\":\"true\"", ",\"takeOver\":1", ",\"takeOver\":false",
                                     ",\"takeOver\":null", ",\"takeOver\":[true]", ",\"takeover\":true"};
    for (size_t i = 0; i < sizeof(no) / sizeof(no[0]); ++i) assert(offer(DESK, "nDESK", no[i]) == 409);
    assert(sessions_of(PHONE) == 2 && sessions_of(PHONE6) == 1 && g_told == 0 && g_torn_down == 0);
    assert(offer(DESK, "nGONE", ",\"takeOver\":true") == 401 && g_told == 0); /* not allowed any more: takes nothing */

    assert(offer(DESK, "nDESK", ",\"takeOver\":true") == 200);
    assert(sessions_of(DESK) == 1 && sessions_of(PHONE) + sessions_of(PHONE6) == 0 && g_told == 3);
    assert(offer(PHONE, "nPHONE", "") == 409 && !strstr(g_body, "\"by\"")); /* nobody knows its name */
    start_over();
}

static void test_addresses(void) {
    /* Without a device in the tailnet the address decides; Direct is never the same as the tailnet. */
    assert(offer(PHONE, "", "") == 200 && offer(PHONE, "nPHONE", "") == 200);
    assert(offer(DESK, "", "") == 409);
    assert(offer(PHONE, NULL, "") == 409);
    start_over();
    assert(offer("100.64.0.5", NULL, "") == 200 && offer("100.64.0.5", NULL, "") == 200);
    assert(offer("100.64.0.6", NULL, "") == 409 && !strstr(g_body, "\"by\""));
    assert(offer("100.64.0.6", NULL, ",\"takeOver\":true") == 200 && sessions_of("100.64.0.5") == 0);
    start_over();

    /* Every place is taken by another device: still that answer, and taking over still works. */
    for (int i = 0; i < TR_MAX_SESSIONS; ++i) assert(offer(PHONE, "nPHONE", "") == 200);
    assert(offer(PHONE, "nPHONE", "") == 429 && offer(DESK, "nDESK", "") == 409);
    assert(offer(DESK, "nDESK", ",\"takeOver\":true") == 200 && g_told == TR_MAX_SESSIONS);
    start_over();

    /* As before: a new page of the same device replaces its old one. */
    assert(offer(PHONE, "nPHONE", ",\"clientId\":\"a\"") == 200 && offer(PHONE, "nPHONE", ",\"clientId\":\"a\"") == 200);
    assert(offer(PHONE, "nPHONE", ",\"clientId\":\"b\"") == 200 && sessions_of(PHONE) == 1 && g_told == 2);
    start_over();
}

/* Both found the computer free and are making their connection now. */
static void race(const char *extra_a, const char *extra_b, int lost) {
    offer_t both[] = { { .ip = PHONE, .device = "nPHONE", .extra = extra_a }, { .ip = DESK, .device = "nDESK", .extra = extra_b } };
    pthread_t threads[2];
    g_meet = 2;
    for (int i = 0; i < 2; ++i) assert(pthread_create(&threads[i], NULL, send_offer, &both[i]) == 0);
    for (int i = 0; i < 2; ++i) pthread_join(threads[i], NULL);
    for (int i = 0; i < 2; ++i) {
        if (both[i].status == 200) continue;
        assert(both[i].status == 409 && strstr(both[i].body, "\"code\":\"in-use\""));
        --lost;
    }
    assert(lost == 0 && sessions_of(PHONE) + sessions_of(DESK) == 1);
    assert(g_torn_down == 1); /* the one that lost, before or after it was there */
    start_over();
}

int main(void) {
    alarm(20);
    g_host = calloc(1, sizeof(*g_host));
    assert(g_host);
    pthread_mutex_init(&g_host->mu, NULL);
    pthread_mutex_init(&g_host->vdisp_mu, NULL);
    g_host->cfg.direct_mode = true; /* so that Direct offers need no second server */
    g_host->devices = (tr_devices_t *)(void *)g_host; /* only handed on to the functions above */
    test_one_at_a_time();
    test_addresses();
    for (int i = 0; i < 50; ++i) {
        race("", "", 1);
        race(",\"clientId\":\"a\"", ",\"clientId\":\"b\"", 1);
        race(",\"takeOver\":true", ",\"takeOver\":true", 0);
        race(",\"clientId\":\"a\",\"takeOver\":true", ",\"clientId\":\"b\",\"takeOver\":true", 0);
    }
    free(g_host);
    puts("test_offer: PASS");
    return 0;
}
