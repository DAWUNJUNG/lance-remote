#include "host/tr_host_internal.h"
#include "host/tr_tailscale_proxy_peer.h"
#include "tr_json.h"
#include "tr_settings.h"
#include "tr_wayland_dnd.h"
#include "wol/tr_wol.h"

#undef NDEBUG
#include <arpa/inet.h>
#include <assert.h>
#include <netinet/in.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/socket.h>
#include <unistd.h>

/* One clipboard per display, "" is the one of the desktop */
static struct { char display[64], mime[64], data[256]; } g_clipboards[3] = {
    {.display = ""}, {.display = "tailremote-xvfb-1"}, {.display = "tailremote-xvfb-2"}};

static int clipboard_index(const char *display) {
    for (int i = 0; display && i < 3; ++i)
        if (strcmp(g_clipboards[i].display, display) == 0) return i;
    return display ? -1 : 0;
}
int tr_clipboard_read_for_display(const char *display, char *mime, size_t mime_cap, uint8_t **data, size_t *len) {
    int i = clipboard_index(display);
    if (i < 0) return -1;
    snprintf(mime, mime_cap, "text/plain;charset=utf-8");
    *data = (uint8_t *)strdup(g_clipboards[i].data);
    *len = strlen(g_clipboards[i].data);
    return 0;
}
int tr_clipboard_write_for_display(const char *display, const char *mime, const uint8_t *data, size_t len) {
    int i = clipboard_index(display);
    if (i < 0) return -1;
    snprintf(g_clipboards[i].mime, sizeof(g_clipboards[i].mime), "%s", mime);
    snprintf(g_clipboards[i].data, sizeof(g_clipboards[i].data), "%.*s", (int)len, (const char *)data);
    return 0;
}
int tr_clipboard_write_html_for_display(const char *display, const char *html, size_t html_len,
                                        const char *text, size_t text_len) {
    (void)text; (void)text_len;
    return tr_clipboard_write_for_display(display, "text/html", (const uint8_t *)html, html_len);
}
int tr_clipboard_read(char *mime, size_t mime_cap, uint8_t **data, size_t *len) {
    return tr_clipboard_read_for_display(NULL, mime, mime_cap, data, len);
}
bool tr_clipboard_can_poll(void) { return false; }
int tr_drop_target_probe(double x, double y, const char *display, tr_drop_target_t *out) {
    (void)x; (void)y; (void)display; (void)out;
    return -1;
}
int tr_drop_target_resolve_tracked_window(const char *id, int x, int y, int w, int h, double *nx, double *ny,
                                          char *display, size_t cap) {
    (void)id; (void)x; (void)y; (void)w; (void)h; (void)nx; (void)ny; (void)display; (void)cap;
    return -1;
}
tr_wl_dnd_result_t tr_wayland_dnd_drop(double x, double y, const char *display, const char *uris, size_t len) {
    (void)x; (void)y; (void)display; (void)uris; (void)len;
    return TR_WL_DND_UNAVAILABLE;
}
void tr_input_set_output(tr_input_t *in, const char *display) { (void)in; (void)display; }
void tr_input_mouse_move(tr_input_t *in, double x, double y) { (void)in; (void)x; (void)y; }
void tr_input_paste(tr_input_t *in) { (void)in; }

static bool g_trusted_proxy = true;

bool tr_tailscale_is_trusted_loopback_proxy(const char *peer_ip, uint16_t peer_port,
                                            uint16_t server_port) {
    (void)peer_ip;
    (void)peer_port;
    (void)server_port;
    return g_trusted_proxy;
}

/* Minimal stubs for non-/api/peers host symbols referenced by tr_host_http.c */
static atomic_uint_fast64_t g_clock_ahead_ms;
uint64_t tr_host_now_ms(void) {
    struct timespec ts;
    clock_gettime(CLOCK_MONOTONIC, &ts);
    return (uint64_t)ts.tv_sec * 1000 + (uint64_t)ts.tv_nsec / 1000000 + atomic_load(&g_clock_ahead_ms);
}
static char g_notified[512];
static atomic_int g_notifications;
int tr_omarchy_notify(const char *title, const char *body) {
    assert(!strcmp(title, "A new device is asking"));
    snprintf(g_notified, sizeof(g_notified), "%s", body);
    atomic_fetch_add(&g_notifications, 1);
    return 0;
}
int tr_host_generate_direct_token(char *out, size_t cap) {
    snprintf(out, cap, "A3K9M7");
    return 0;
}
bool tr_host_direct_token_matches(const char *candidate, const char *expected) {
    return candidate && expected && strcmp(candidate, expected) == 0;
}
void tr_host_refresh_idle_inhibit_locked(tr_host_t *host) { (void)host; }
void tr_host_sync_sleep_inhibit(tr_host_t *host) { (void)host; }
void tr_host_sync_direct_mdns(tr_host_t *host) { (void)host; }
bool tr_host_detach_session_locked(tr_host_t *host, tr_session_t *s) {
    for (int i = 0; i < TR_MAX_SESSIONS; ++i)
        if (host->sessions[i] == s) host->sessions[i] = NULL;
    return true;
}
void tr_host_wake_reaper(tr_host_t *host) { (void)host; }
bool tr_host_update_idle_state_locked(tr_host_t *host) { (void)host; return false; }
void tr_host_reap_stale_sessions(tr_host_t *host) { (void)host; }
void tr_host_free_vanished_session(tr_host_t *host) { (void)host; }
void tr_host_teardown_session_resources(tr_session_t *s) { free(s); }
int tr_capture_list_displays_cached(tr_display_t *out, int max_out) { (void)out; (void)max_out; return 0; }
bool tr_host_restart_asks_consent(void) { return false; }
tr_capture_backend_t tr_capture_detect_backend(void) { return TR_CAPTURE_BACKEND_NONE; }
bool tr_capture_display_hdr(const tr_display_t *display) { (void)display; return false; }
bool tr_stylus_uinput_available(void) { return false; }
bool tr_encoder_supports_hdr10(void) { return false; }
bool tr_encoder_supports_hevc(void) { return false; }
bool tr_capture_supports_virtual_display(void) { return false; }
tr_portal_vdisp_caps_t tr_portal_detect_vdisp_caps(void) {
    tr_portal_vdisp_caps_t c = {0};
    return c;
}
bool tr_panel_autostart_is_enabled(void) { return false; }
void tr_host_write_display_json(tr_jb_t *jb, const tr_display_t *d, bool hdr, tr_capture_backend_t backend) {
    (void)jb; (void)d; (void)hdr; (void)backend;
}
void tailrtc_get_stats(tailrtc_t *rtc, tailrtc_stats_t *out) {
    (void)rtc;
    if (out) memset(out, 0, sizeof(*out));
}
const char *tr_update_platform_key(void) { return NULL; }
void tr_host_handle_unlock(tr_host_t *host, tailhttp_conn_t *conn, const tailhttp_req_t *req) {
    (void)host; (void)req;
    tailhttp_send_json(conn, 200, "{}", 2, NULL);
}

static char g_offer_from[TR_DEVICE_ID_CAP];
void tr_host_handle_offer(tr_host_t *h, tailhttp_conn_t *c, const tailhttp_req_t *r, bool d, uint64_t g,
                          const char *device) {
    (void)h; (void)r; (void)d; (void)g;
    snprintf(g_offer_from, sizeof(g_offer_from), "%s", device ? device : "(none)");
    tailhttp_send_error(c, 400, "stub", NULL, false);
}
void tr_host_handle_control_state(tr_host_t *h, tailhttp_conn_t *c, const tailhttp_req_t *r, bool d) {
    (void)h; (void)r; (void)d;
    tailhttp_send_json(c, 200, "{}", 2, NULL);
}
void tr_host_handle_session_routes(tr_host_t *h, tailhttp_conn_t *c, const tailhttp_req_t *r, bool d) {
    (void)h; (void)r; (void)d;
    tailhttp_send_error(c, 404, "stub", NULL, false);
}
void tr_host_handle_displays(tr_host_t *h, tailhttp_conn_t *c, const tailhttp_req_t *r) {
    (void)h; (void)r;
    tailhttp_send_error(c, 404, "stub", NULL, false);
}

typedef struct {
    int status;
    int discovery_complete;
    int retry_after;
    char body[4096];
} http_reply_t;

static http_reply_t send_http(uint16_t port, const char *raw_req) {
    http_reply_t rep;
    memset(&rep, 0, sizeof(rep));

    int fd = socket(AF_INET, SOCK_STREAM, 0);
    assert(fd >= 0);

    struct sockaddr_in addr;
    memset(&addr, 0, sizeof(addr));
    addr.sin_family = AF_INET;
    addr.sin_port = htons(port);
    assert(inet_pton(AF_INET, "127.0.0.1", &addr.sin_addr) == 1);
    assert(connect(fd, (struct sockaddr *)&addr, sizeof(addr)) == 0);

    size_t len = strlen(raw_req);
    size_t off = 0;
    while (off < len) {
        ssize_t n = write(fd, raw_req + off, len - off);
        assert(n > 0);
        off += (size_t)n;
    }

    char buf[8192];
    size_t total = 0;
    while (total + 1 < sizeof(buf)) {
        ssize_t n = read(fd, buf + total, sizeof(buf) - 1 - total);
        if (n <= 0) break;
        total += (size_t)n;
    }
    buf[total] = '\0';
    close(fd);

    rep.discovery_complete = strstr(buf, "X-Discovery-Complete: 1\r\n") ? 1 :
                             strstr(buf, "X-Discovery-Complete: 0\r\n") ? 0 : -1;
    const char *retry = strstr(buf, "Retry-After: ");
    if (retry) rep.retry_after = atoi(retry + 13);
    char *sp = strchr(buf, ' ');
    if (sp) rep.status = atoi(sp + 1);
    char *sep = strstr(buf, "\r\n\r\n");
    if (sep) {
        snprintf(rep.body, sizeof(rep.body), "%s", sep + 4);
    }
    return rep;
}

static http_reply_t clipboard(uint16_t port, const char *viewer, const char *session, const char *body) {
    char req[1024], sid[96] = "";
    if (session) snprintf(sid, sizeof(sid), "X-TailRemote-Session: %s\r\n", session);
    snprintf(req, sizeof(req), "%s /api/clipboard HTTP/1.1\r\nHost: linux.ts.net:7443\r\n"
             "Origin: https://linux.ts.net:7443\r\nX-Forwarded-For: %s\r\n%s"
             "Content-Type: application/json\r\nContent-Length: %zu\r\nConnection: close\r\n\r\n%s",
             body ? "POST" : "GET", viewer, sid, body ? strlen(body) : 0, body ? body : "");
    return send_http(port, req);
}

/* A session reads and writes the clipboard of the virtual desktop it shows, and of no other. */
static void check_clipboard_of_session(tr_host_t *host, uint16_t port) {
    static const char *const owners[] = {"100.64.0.98", "100.64.0.99"};
    for (int i = 0; i < 2; ++i) {
        tr_session_t *s = host->sessions[i] = calloc(1, sizeof(*s));
        assert(s);
        snprintf(s->id, sizeof(s->id), "session-%d", i + 1);
        snprintf(s->owner, sizeof(s->owner), "%s", owners[i]);
        snprintf(s->display_id, sizeof(s->display_id), "tailremote-xvfb-%d", i + 1);
    }
    assert(clipboard(port, owners[0], "session-1", "{\"text\":\"한글 one\"}").status == 200);
    assert(clipboard(port, owners[1], "session-2", "{\"html\":\"<b>two</b>\",\"text\":\"two\"}").status == 200);
    assert(clipboard(port, owners[0], NULL, "{\"text\":\"desktop\"}").status == 200);
    assert(!strcmp(g_clipboards[0].data, "desktop") && !strcmp(g_clipboards[1].data, "한글 one"));
    assert(!strcmp(g_clipboards[2].data, "<b>two</b>") && !strcmp(g_clipboards[2].mime, "text/html"));
    assert(strstr(clipboard(port, owners[0], "session-1", NULL).body, "한글 one"));
    assert(strstr(clipboard(port, owners[0], NULL, NULL).body, "desktop"));
    /* the session of somebody else, and one that has ended */
    http_reply_t foreign = clipboard(port, owners[1], "session-1", NULL);
    assert(foreign.status == 404 && !strstr(foreign.body, "one"));
    assert(clipboard(port, owners[1], "session-1", "{\"text\":\"x\"}").status == 404);
    assert(clipboard(port, owners[0], "session-9", "{\"text\":\"x\"}").status == 404);
    assert(!strcmp(g_clipboards[0].data, "desktop") && !strcmp(g_clipboards[1].data, "한글 one"));
    for (int i = 0; i < 2; ++i) { free(host->sessions[i]); host->sessions[i] = NULL; }
}

static double precise_ms(void) {
    struct timespec ts;
    clock_gettime(CLOCK_MONOTONIC, &ts);
    return (double)ts.tv_sec * 1000 + (double)ts.tv_nsec / 1000000;
}

/* The devices of the tailnet, as Tailscale would list them now. */
static tr_ts_peer_t g_tailnet[4];
static size_t g_tailnet_count;
static bool read_tailnet(tr_ts_status_t *out, void *userdata) {
    (void)userdata;
    tr_ts_status_t now = {.running = true, .peers = g_tailnet, .peer_count = g_tailnet_count};
    return tr_ts_status_copy(out, &now);
}
static void joins_tailnet(size_t i, const char *id, const char *name, const char *ip) {
    memset(&g_tailnet[i], 0, sizeof(g_tailnet[i]));
    snprintf(g_tailnet[i].id, sizeof(g_tailnet[i].id), "%s", id);
    snprintf(g_tailnet[i].hostname, sizeof(g_tailnet[i].hostname), "%s", name);
    snprintf(g_tailnet[i].ipv4, sizeof(g_tailnet[i].ipv4), "%s", ip);
    if (g_tailnet_count <= i) g_tailnet_count = i + 1;
}

/* from: an address in the tailnet, or NULL for this computer with its key. */
static http_reply_t call(tr_host_t *host, uint16_t port, const char *from, const char *method, const char *path,
                         const char *body) {
    char req[2048], who[256], length[64] = "";
    if (from) {
        snprintf(who, sizeof(who), "Host: linux.ts.net:7443\r\nOrigin: https://linux.ts.net:7443\r\n"
                 "X-Forwarded-For: %s\r\n", from);
    } else {
        snprintf(who, sizeof(who), "Host: 127.0.0.1:%u\r\nOrigin: http://127.0.0.1:%u\r\nX-TailRemote-Local: %s\r\n",
                 (unsigned)port, (unsigned)port, host->local_key);
    }
    if (body) snprintf(length, sizeof(length), "Content-Length: %zu\r\n", strlen(body));
    snprintf(req, sizeof(req), "%s %s HTTP/1.1\r\n%s%sConnection: close\r\n\r\n%s", method, path, who, length,
             body ? body : "");
    return send_http(port, req);
}
static const char *text_of(const char *json, const char *key) {
    static char out[128];
    tr_jv_t *root = tr_json_parse(json, strlen(json));
    snprintf(out, sizeof(out), "%s", tr_jv_str(tr_jv_get(root, key), ""));
    tr_json_free(root);
    return out;
}
static tr_session_t *watches(tr_host_t *host, int slot, const char *ip, const char *device) {
    tr_session_t *s = host->sessions[slot] = calloc(1, sizeof(*s));
    assert(s);
    snprintf(s->owner, sizeof(s->owner), "%s", ip);
    snprintf(s->device, sizeof(s->device), "%s", device);
    pthread_mutex_init(&s->media_mu, NULL);
    return s;
}

/* A device that joins the tailnet later gets the page and its question, and nothing else until somebody says yes. */
static void check_new_devices(tr_host_t *host, uint16_t port, uint16_t direct_port) {
    static const char old[] = "100.64.0.99", fresh[] = "100.64.0.77", nobody[] = "100.64.0.66";
    static const char not_allowed[] = "{\"error\":\"This device is not allowed yet.\",\"code\":\"device\",\"authRequired\":true}";
#define CALL(...) call(host, port, __VA_ARGS__)
#define AFTER(ms) atomic_fetch_add(&g_clock_ahead_ms, ms)
    joins_tailnet(2, "nNEW", "new <b>phone", fresh);
    AFTER(6000);

    static const struct { const char *method, *path; } closed[] = {
        {"GET", "/api/status"}, {"POST", "/api/offer"}, {"POST", "/api/files/upload"}, {"GET", "/api/files/download?id=1"},
        {"GET", "/api/clipboard"}, {"POST", "/api/clipboard"}, {"GET", "/api/displays"}, {"POST", "/api/displays"},
        {"DELETE", "/api/displays/1"}, {"GET", "/api/sessions/1/stats"}, {"DELETE", "/api/sessions/1"},
        {"POST", "/api/update/install"}, {"GET", "/api/peers"}, {"GET", "/api/devices"}, {"POST", "/api/devices"},
        {"GET", "/api/control-state"}, {"POST", "/api/control-state"}, {"POST", "/api/unlock"}, {"POST", "/api/wake"},
        {"POST", "/api/drop-target"}, {"POST", "/api/direct"}, {"HEAD", "/api/status"}, {"GET", "/api/ask"},
        {"GET", "/api/whatever"}, {"POST", "/index.html"}, {"POST", "/api/device"},
    };
    for (size_t i = 0; i < sizeof(closed) / sizeof(closed[0]); ++i) {
        http_reply_t r = CALL(fresh, closed[i].method, closed[i].path, "{\"on\":false}");
        if (r.status != 401) fprintf(stderr, "%s %s: %d\n", closed[i].method, closed[i].path, r.status);
        assert(r.status == 401 && (closed[i].method[0] == 'H' || !strcmp(r.body, not_allowed)));
        assert(CALL(nobody, closed[i].method, closed[i].path, "{}").status == 401);
    }
    /* Refused before the body: only the head of it is ever sent here. */
    double start = precise_ms();
    assert(send_http(port, "POST /api/files/upload HTTP/1.1\r\nHost: linux.ts.net:7443\r\nX-Forwarded-For: 100.64.0.77\r\n"
                           "Origin: https://linux.ts.net:7443\r\nContent-Length: 999999999\r\n\r\nabc").status == 401);
    assert(send_http(port, "POST /api/ask HTTP/1.1\r\nHost: linux.ts.net:7443\r\nX-Forwarded-For: 100.64.0.77\r\n"
                           "Origin: https://linux.ts.net:7443\r\nContent-Length: 257\r\n\r\n{").status == 413);
    assert(send_http(port, "POST /api/ask HTTP/1.1\r\nHost: linux.ts.net:7443\r\nX-Forwarded-For: 100.64.0.77\r\n"
                           "Origin: https://linux.ts.net:7443\r\nTransfer-Encoding: chunked\r\n\r\n").status == 413);
    assert(precise_ms() - start < 1000);
    /* ... and today's checks come first. */
    assert(send_http(port, "POST /api/ask HTTP/1.1\r\nHost: linux.ts.net:7443\r\nX-Forwarded-For: 100.64.0.77\r\n"
                           "Origin: https://other.example\r\nContent-Length: 2\r\nConnection: close\r\n\r\n{}").status == 403);

    /* The page, without the state of this computer in it */
    static const char *const pages[] = {"/", "/index.html", "/display/1"};
    for (int i = 0; i < 3; ++i) {
        http_reply_t r = CALL(fresh, "GET", pages[i], NULL);
        assert(r.status == 200 && strstr(r.body, "app.js") && !strstr(r.body, "__trInitialStatus"));
        r = CALL(nobody, "GET", pages[i], NULL);
        assert(r.status == 200 && !strstr(r.body, "__trInitialStatus"));
        assert(strstr(CALL(old, "GET", pages[i], NULL).body, "__trInitialStatus"));
    }
    http_reply_t r = CALL(fresh, "GET", "/api/device", NULL);
    assert(r.status == 200 && !strcmp(text_of(r.body, "name"), "Omarchy-Test") && text_of(r.body, "deviceId")[0]);
    assert(!strstr(r.body, "\"lan\"") && !strstr(r.body, "viewing"));
    assert(strstr(CALL(old, "GET", "/api/device", NULL).body, "viewing"));
    assert(CALL(nobody, "GET", "/api/device", NULL).status == 200 && CALL(nobody, "POST", "/api/ask", "{}").status == 401);

    /* Ask, and a no */
    char id[64], body[128], number[8];
    assert(strstr(CALL(NULL, "GET", "/api/status", NULL).body, "\"asking\":0"));
    r = CALL(fresh, "POST", "/api/ask", "{}");
    assert(r.status == 200 && strlen(text_of(r.body, "number")) == 2);
    snprintf(id, sizeof(id), "%s", text_of(r.body, "id"));
    for (int i = 0; i < 100 && !atomic_load(&g_notifications); ++i) usleep(1000); /* it comes after the answer */
    assert(atomic_load(&g_notifications) == 1);
    assert(!strcmp(g_notified, "new  b phone wants to use this computer. Answer in the Lance Remote window."));
    assert(strstr(CALL(NULL, "GET", "/api/status", NULL).body, "\"asking\":1"));
    assert(strstr(CALL(old, "GET", "/api/status", NULL).body, "\"asking\":1"));
    assert(!strstr(CALL("100.64.0.10", "GET", "/api/status", NULL).body, "asking")); /* any account on this computer */
    assert(CALL("100.64.0.10", "POST", "/api/ask", "{}").status == 403);
    assert(!strcmp(CALL(old, "POST", "/api/ask", "{}").body, "{\"waiting\":false}"));
    assert(!strcmp(CALL(NULL, "POST", "/api/ask", "{}").body, "{\"waiting\":false}"));
    snprintf(body, sizeof(body), "{\"id\":\"%s\"}", id);
    assert(!strcmp(CALL(fresh, "POST", "/api/ask", body).body, "{\"waiting\":true}"));
    snprintf(body, sizeof(body), "{\"refuse\":\"%s\"}", id);
    assert(CALL(old, "POST", "/api/devices", body).status == 200);
    snprintf(body, sizeof(body), "{\"id\":\"%s\"}", id);
    r = CALL(fresh, "POST", "/api/ask", body);
    assert(r.status == 403 && !strcmp(text_of(r.body, "code"), "refused"));
    r = CALL(fresh, "POST", "/api/ask", "{}");
    assert(r.status == 429 && r.retry_after > 50 && r.retry_after <= 60);
    AFTER(60000);

    /* A question that nobody answered, then a yes */
    r = CALL(fresh, "POST", "/api/ask", "{}");
    snprintf(body, sizeof(body), "{\"id\":\"%s\"}", text_of(r.body, "id"));
    AFTER(120000);
    r = CALL(fresh, "POST", "/api/ask", body);
    assert(r.status == 410 && !strcmp(text_of(r.body, "code"), "unanswered"));
    r = CALL(fresh, "POST", "/api/ask", "{}");
    snprintf(number, sizeof(number), "%s", text_of(r.body, "number"));
    snprintf(body, sizeof(body), "{\"allow\":\"%s\"}", text_of(r.body, "id"));
    char shown[32];
    snprintf(shown, sizeof(shown), "\"number\":\"%s\"", number);
    assert(strstr(CALL(NULL, "GET", "/api/devices", NULL).body, shown));
    r = CALL(NULL, "POST", "/api/devices", body);
    assert(r.status == 200 && strstr(r.body, "\"asking\":[]"));
    assert(CALL(fresh, "GET", "/api/status", NULL).status == 200);
    assert(strstr(CALL(fresh, "GET", "/", NULL).body, "__trInitialStatus"));
    assert(CALL(fresh, "POST", "/api/offer", "{}").status == 400 && !strcmp(g_offer_from, "nNEW"));
    assert(strstr(CALL(fresh, "GET", "/api/devices", NULL).body, "\"here\":true"));

    /* Removing it ends what it watches, and nothing else. */
    watches(host, 0, fresh, "nNEW");
    watches(host, 1, old, "nOLD");
    watches(host, 2, "100.64.0.50", "")->direct = true;
    watches(host, 3, "127.0.0.1", "");
    assert(CALL(fresh, "POST", "/api/devices", "{\"remove\":\"nNEW\"}").status == 400 && host->sessions[0]);
    assert(CALL(old, "POST", "/api/devices", "{\"remove\":\"nNEW\"}").status == 200);
    assert(!host->sessions[0] && host->sessions[1] && host->sessions[2] && host->sessions[3]);
    assert(CALL(fresh, "GET", "/api/status", NULL).status == 401);

    /* Off: as it always was. On again: only who is in the list. */
    assert(CALL(NULL, "POST", "/api/devices", "{\"on\":false}").status == 200);
    assert(CALL(fresh, "GET", "/api/status", NULL).status == 200 && CALL(nobody, "GET", "/api/status", NULL).status == 200);
    watches(host, 0, fresh, "nNEW");
    watches(host, 4, nobody, "");
    assert(CALL(NULL, "POST", "/api/devices", "{\"on\":true}").status == 200);
    assert(!host->sessions[0] && !host->sessions[4] && host->sessions[1] && host->sessions[2] && host->sessions[3]);
    assert(CALL(fresh, "GET", "/api/status", NULL).status == 401);
    for (int i = 1; i < 4; ++i) { free(host->sessions[i]); host->sessions[i] = NULL; }

    /* Another device with the address of an allowed one */
    joins_tailnet(1, "nEVIL", "old", old);
    AFTER(60000);
    assert(CALL(old, "GET", "/api/status", NULL).status == 401);
    joins_tailnet(1, "nOLD", "old", old);
    AFTER(60000);
    assert(CALL(old, "GET", "/api/status", NULL).status == 200);

    /* Direct has its own token and no say here. */
    char req[512];
    static const char *const paths[] = {"GET /api/devices", "POST /api/devices", "POST /api/ask"};
    for (int i = 0; i < 3; ++i) {
        snprintf(req, sizeof(req), "%s HTTP/1.1\r\nHost: 127.0.0.1:%u\r\nOrigin: http://127.0.0.1:%u\r\nCookie: tr_auth=%s\r\n"
                 "Content-Length: 12\r\nConnection: close\r\n\r\n{\"on\":false}", paths[i], (unsigned)direct_port,
                 (unsigned)direct_port, host->direct_token);
        assert(send_http(direct_port, req).status == 403);
    }
    snprintf(req, sizeof(req), "GET /api/status HTTP/1.1\r\nHost: 127.0.0.1:%u\r\nCookie: tr_auth=%s\r\nConnection: close\r\n\r\n",
             (unsigned)direct_port, host->direct_token);
    r = send_http(direct_port, req);
    assert(r.status == 200 && !strstr(r.body, "\"asking\""));
    snprintf(req, sizeof(req), "POST /api/auth HTTP/1.1\r\nHost: 127.0.0.1:%u\r\nOrigin: http://127.0.0.1:%u\r\n"
             "Content-Length: 18\r\nConnection: close\r\n\r\n{\"token\":\"A3K9M7\"}", (unsigned)direct_port, (unsigned)direct_port);
    assert(send_http(direct_port, req).status == 200);
#undef CALL
#undef AFTER
}

static void assert_peer_row_json(const char *body) {
    tr_jv_t *arr = tr_json_parse(body, strlen(body));
    assert(tr_jv_is_arr(arr));
    assert(tr_jv_len(arr) == 2);
    const tr_jv_t *legacy = tr_jv_at(arr, 0);
    const tr_jv_t *row = tr_jv_at(arr, 1);
    if (strcmp(tr_jv_str(tr_jv_get(row, "id"), ""), "peer-1") != 0) {
        const tr_jv_t *tmp = row;
        row = legacy;
        legacy = tmp;
    }
    assert(tr_jv_is_obj(row));
    assert(strcmp(tr_jv_str(tr_jv_get(row, "id"), ""), "peer-1") == 0);
    assert(strcmp(tr_jv_str(tr_jv_get(row, "deviceId"), ""), "0123456789abcdef0123456789abcdef") == 0);
    assert(strcmp(tr_jv_str(tr_jv_get(row, "name"), ""), "Studio") == 0);
    assert(strcmp(tr_jv_str(tr_jv_get(row, "dns"), ""), "studio.ts.net") == 0);
    assert(strcmp(tr_jv_str(tr_jv_get(row, "os"), ""), "macOS") == 0);
    assert(strcmp(tr_jv_str(tr_jv_get(row, "url"), ""), "https://studio.ts.net:7443") == 0);
    assert(strcmp(tr_jv_str(tr_jv_get(row, "deviceType"), ""), "desktop") == 0);
    assert(tr_jv_bool(tr_jv_get(row, "available"), true) == false);
    assert(tr_jv_bool(tr_jv_get(row, "canWake"), false) == true);
    assert(tr_jv_bool(tr_jv_get(row, "viewing"), true) == false);

    assert(tr_jv_is_obj(legacy));
    assert(strcmp(tr_jv_str(tr_jv_get(legacy, "id"), ""), "peer-legacy") == 0);
    assert(tr_jv_get(legacy, "deviceId") == NULL);
    tr_json_free(arr);
}

static atomic_int probe_count;
static void *slow_tls_peer(void *arg) {
    int listener = *(int *)arg;
    for (;;) {
        int fd = accept(listener, NULL, NULL);
        if (fd < 0) break;
        atomic_fetch_add(&probe_count, 1);
        usleep(300000);
        close(fd);
    }
    return NULL;
}
typedef struct { uint16_t port; const char *request; const char *last_seen; } peer_call_t;
static void *concurrent_peers(void *arg) {
    peer_call_t *call = arg;
    http_reply_t reply = send_http(call->port, call->request);
    assert(reply.status == 200);
    assert_peer_row_json(reply.body);
    tr_jv_t *json = tr_json_parse(reply.body, strlen(reply.body));
    const tr_jv_t *r0 = tr_jv_at(json, 0);
    const tr_jv_t *r1 = tr_jv_at(json, 1);
    const tr_jv_t *studio = strcmp(tr_jv_str(tr_jv_get(r0, "id"), ""), "peer-1") == 0 ? r0 : r1;
    assert(strcmp(tr_jv_str(tr_jv_get(studio, "lastSeen"), ""), call->last_seen) == 0);
    tr_json_free(json);
    return NULL;
}

int main(void) {
    alarm(20);
    char tmpl[] = "/tmp/tr-peers-auth-XXXXXX";
    char *dir = mkdtemp(tmpl);
    assert(dir != NULL);
    char settings_path[512];
    snprintf(settings_path, sizeof(settings_path), "%s/settings.json", dir);
    assert(setenv("TAILREMOTE_SETTINGS_PATH", settings_path, 1) == 0);

    tr_wol_cached_peer_t cached[2];
    memset(cached, 0, sizeof(cached));
    snprintf(cached[0].id, sizeof(cached[0].id), "peer-1");
    snprintf(cached[0].device_id, sizeof(cached[0].device_id), "0123456789abcdef0123456789abcdef");
    snprintf(cached[0].dns, sizeof(cached[0].dns), "studio.ts.net");
    snprintf(cached[0].name, sizeof(cached[0].name), "Studio");
    snprintf(cached[0].host_name, sizeof(cached[0].host_name), "Studio");
    snprintf(cached[0].device_type, sizeof(cached[0].device_type), "desktop");
    tr_lan_iface_t cached_lan[2];
    memset(cached_lan, 0, sizeof(cached_lan));
    cached[0].lans = &cached_lan[0];
    cached[0].lan_count = 1;
    snprintf(cached[0].lans[0].mac, sizeof(cached[0].lans[0].mac), "aa:bb:cc:dd:ee:ff");
    snprintf(cached[0].lans[0].broadcast, sizeof(cached[0].lans[0].broadcast), "192.168.1.255");
    snprintf(cached[0].lans[0].subnet, sizeof(cached[0].lans[0].subnet), "192.168.1.0/24");

    snprintf(cached[1].id, sizeof(cached[1].id), "peer-legacy");
    snprintf(cached[1].dns, sizeof(cached[1].dns), "legacy.ts.net");
    snprintf(cached[1].name, sizeof(cached[1].name), "Legacy");
    snprintf(cached[1].host_name, sizeof(cached[1].host_name), "Legacy");
    snprintf(cached[1].device_type, sizeof(cached[1].device_type), "desktop");
    cached[1].lans = &cached_lan[1];
    cached[1].lan_count = 1;
    snprintf(cached[1].lans[0].mac, sizeof(cached[1].lans[0].mac), "aa:bb:cc:dd:ee:11");
    snprintf(cached[1].lans[0].broadcast, sizeof(cached[1].lans[0].broadcast), "192.168.1.255");
    snprintf(cached[1].lans[0].subnet, sizeof(cached[1].lans[0].subnet), "192.168.1.0/24");
    assert(tr_wol_cache_merge_and_save(cached, 2));

    tr_host_t *host = (tr_host_t *)calloc(1, sizeof(*host));
    assert(host != NULL);
    pthread_mutex_init(&host->mu, NULL);
    pthread_mutex_init(&host->direct_ctrl_mu, NULL);
    pthread_mutex_init(&host->reaper_mu, NULL);
    pthread_cond_init(&host->reaper_cv, NULL);
    snprintf(host->hostname, sizeof(host->hostname), "Omarchy-Test");
    snprintf(host->local_key, sizeof(host->local_key),
             "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef");
    snprintf(host->direct_token, sizeof(host->direct_token), "A3K9M7");
    host->ts.running = true;
    snprintf(host->ts.url, sizeof(host->ts.url), "https://linux.ts.net:7443");
    snprintf(host->ts.ipv4, sizeof(host->ts.ipv4), "100.64.0.10");
    snprintf(host->ts.ipv6, sizeof(host->ts.ipv6), "fd7a:115c:a1e0::10");
    host->ts.peers = calloc(601, sizeof(*host->ts.peers));
    assert(host->ts.peers != NULL);
    host->ts.peer_count = 601;
    for (size_t i = 0; i < host->ts.peer_count; ++i) {
        host->ts.peers[i].online = true;
        host->ts.peers[i].mullvad_exit_node = true;
        snprintf(host->ts.peers[i].os, sizeof(host->ts.peers[i].os), "linux");
        snprintf(host->ts.peers[i].dns, sizeof(host->ts.peers[i].dns), "exit%zu.mullvad.ts.net", i);
    }
    host->ts.peers[253].mullvad_exit_node = false;
    snprintf(host->ts.peers[253].id, sizeof(host->ts.peers[253].id), "peer-legacy");
    snprintf(host->ts.peers[253].hostname, sizeof(host->ts.peers[253].hostname), "Legacy");
    snprintf(host->ts.peers[253].dns, sizeof(host->ts.peers[253].dns), "legacy.ts.net");
    snprintf(host->ts.peers[253].os, sizeof(host->ts.peers[253].os), "linux");
    host->ts.peers[253].online = false;

    host->ts.peers[254].mullvad_exit_node = false;
    host->ts.peers[255].mullvad_exit_node = false;
    host->ts.peers[580].mullvad_exit_node = false;
    snprintf(host->ts.peers[580].os, sizeof(host->ts.peers[580].os), "ios");
    snprintf(host->ts.peers[254].id, sizeof(host->ts.peers[254].id), "peer-1");
    snprintf(host->ts.peers[254].hostname, sizeof(host->ts.peers[254].hostname), "Studio");
    snprintf(host->ts.peers[254].dns, sizeof(host->ts.peers[254].dns), "studio.ts.net");
    snprintf(host->ts.peers[254].os, sizeof(host->ts.peers[254].os), "macOS");
    host->ts.peers[254].online = false;

    int slow = socket(AF_INET, SOCK_STREAM, 0);
    assert(slow >= 0);
    int reuse = 1;
    setsockopt(slow, SOL_SOCKET, SO_REUSEADDR, &reuse, sizeof(reuse));
    struct sockaddr_in slow_addr = {.sin_family = AF_INET, .sin_port = htons(7443)};
    slow_addr.sin_addr.s_addr = htonl(INADDR_LOOPBACK);
    assert(bind(slow, (struct sockaddr *)&slow_addr, sizeof(slow_addr)) == 0);
    assert(listen(slow, 16) == 0);
    pthread_t slow_thread;
    assert(pthread_create(&slow_thread, NULL, slow_tls_peer, &slow) == 0);
    snprintf(host->ts.peers[255].id, sizeof(host->ts.peers[255].id), "slow-peer");
    snprintf(host->ts.peers[255].dns, sizeof(host->ts.peers[255].dns), "127.0.0.1");
    snprintf(host->ts.peers[255].os, sizeof(host->ts.peers[255].os), "linux");
    host->ts.peers[255].online = true;

    char devices_path[512], index_path[512];
    assert(tr_settings_devices_path(devices_path, sizeof(devices_path)));
    joins_tailnet(0, "nOTHER", "other", "100.64.0.98");
    joins_tailnet(1, "nOLD", "old", "100.64.0.99");
    host->devices = tr_devices_create(devices_path, tr_host_now_ms, read_tailnet, NULL);
    assert(host->devices);
    snprintf(host->web_dir, sizeof(host->web_dir), "%s", dir);
    snprintf(index_path, sizeof(index_path), "%s/index.html", dir);
    FILE *page = fopen(index_path, "w");
    assert(page && fputs("<html><script src=\"/app.js\"></script></html>", page) >= 0 && fclose(page) == 0);

    host->transfer = tr_transfer_create();
    assert(host->transfer != NULL);
    assert(tr_host_start_http(host) == 0);
    uint16_t main_port = tailhttp_port(host->http);
    assert(main_port > 0);

    host->direct_http = tr_host_start_direct_listener(host, 0);
    assert(host->direct_http != NULL);
    uint16_t direct_port = tailhttp_port(host->direct_http);
    assert(direct_port > 0);

    char req[1024];

    /* 1. Local panel request -> 200 */
    snprintf(req, sizeof(req),
             "GET /api/peers HTTP/1.1\r\n"
             "Host: 127.0.0.1:%u\r\n"
             "X-TailRemote-Local: %s\r\n"
             "Connection: close\r\n\r\n",
             (unsigned)main_port, host->local_key);
    snprintf(host->ts.peers[254].last_seen, sizeof(host->ts.peers[254].last_seen), "first");
    peer_call_t first = {main_port, req, "first"};
    peer_call_t call = {main_port, req, "second"};
    pthread_t callers[8];
    double cold_start = precise_ms();
    assert(pthread_create(&callers[0], NULL, concurrent_peers, &first) == 0);
    while (atomic_load(&probe_count) == 0) usleep(1000);
    pthread_mutex_lock(&host->mu);
    snprintf(host->ts.peers[254].last_seen, sizeof(host->ts.peers[254].last_seen), "second");
    pthread_mutex_unlock(&host->mu);
    for (size_t i = 1; i < 8; ++i)
        assert(pthread_create(&callers[i], NULL, concurrent_peers, &call) == 0);
    for (size_t i = 0; i < 8; ++i) pthread_join(callers[i], NULL);
    double cold_ms = precise_ms() - cold_start;
    assert(cold_ms >= 250);
    assert(atomic_load(&probe_count) == 1);
    double warm_start = precise_ms();
    http_reply_t r = send_http(main_port, req);
    assert(r.status == 200);
    assert(r.discovery_complete == 1);
    assert_peer_row_json(r.body);

    double warm_ms = precise_ms() - warm_start;
    assert(warm_ms < 100); /* answers without waiting for the sweep, which takes 300 ms */
    assert(atomic_load(&probe_count) == 1);
    char manual[1024];
    snprintf(manual, sizeof(manual), "GET /api/peers?refresh=1 HTTP/1.1\r\n"
        "Host: 127.0.0.1:%u\r\nX-TailRemote-Local: %s\r\nConnection: close\r\n\r\n",
        (unsigned)main_port, host->local_key);
    warm_start = precise_ms();
    assert(send_http(main_port, manual).status == 200);
    assert(precise_ms() - warm_start < 100);
    for (size_t i = 0; i < 8; ++i) assert(send_http(main_port, manual).status == 200);
    usleep(400000);
    assert(atomic_load(&probe_count) == 2);
    usleep(5100000);
    warm_start = precise_ms();
    assert(send_http(main_port, req).status == 200);
    assert(precise_ms() - warm_start < 100);
    usleep(400000);
    assert(atomic_load(&probe_count) == 3);
    printf("peer cache: cold=%.3f ms warm=%.3f ms, 8 cold callers=1 sweep, manual/stale refresh=1 sweep each\n",
           cold_ms, warm_ms);

    /* ?all=1 names phones and computers without Lance Remote as well, but no iPhone and no rented exit node. */
    pthread_mutex_lock(&host->mu);
    tr_ts_peer_t *phone = &host->ts.peers[581];
    phone->mullvad_exit_node = false;
    snprintf(phone->id, sizeof(phone->id), "phone");
    snprintf(phone->hostname, sizeof(phone->hostname), "Pocket");
    snprintf(phone->dns, sizeof(phone->dns), "pocket.ts.net");
    snprintf(phone->os, sizeof(phone->os), "android");
    pthread_mutex_unlock(&host->mu);
    snprintf(manual, sizeof(manual), "GET /api/peers?all=1 HTTP/1.1\r\n"
        "Host: 127.0.0.1:%u\r\nX-TailRemote-Local: %s\r\nConnection: close\r\n\r\n",
        (unsigned)main_port, host->local_key);
    r = send_http(main_port, manual);
    assert(r.status == 200);
    tr_jv_t *every = tr_json_parse(r.body, strlen(r.body));
    bool saw_phone = false;
    for (size_t i = 0; i < tr_jv_len(every); ++i) {
        const tr_jv_t *row = tr_jv_at(every, i);
        assert(strstr(tr_jv_str(tr_jv_get(row, "dns"), ""), "mullvad") == NULL);
        assert(strcmp(tr_jv_str(tr_jv_get(row, "os"), ""), "ios") != 0);
        if (strcmp(tr_jv_str(tr_jv_get(row, "id"), ""), "phone") != 0) continue;
        saw_phone = strcmp(tr_jv_str(tr_jv_get(row, "url"), ""), "http://pocket.ts.net:7444") == 0 &&
                    tr_jv_bool(tr_jv_get(row, "online"), false) && !tr_jv_bool(tr_jv_get(row, "available"), true);
    }
    assert(saw_phone);
    tr_json_free(every);
    r = send_http(main_port, req);
    assert(strstr(r.body, "pocket") == NULL);

    /* 1b. /api/status and /api/device return matching persistent deviceId (and omit in --direct) */
    {
        char dev_req[512], st_req[512];
        snprintf(dev_req, sizeof(dev_req),
                 "GET /api/device HTTP/1.1\r\nHost: 127.0.0.1:%u\r\n"
                 "X-TailRemote-Local: %s\r\nConnection: close\r\n\r\n",
                 (unsigned)main_port, host->local_key);
        snprintf(st_req, sizeof(st_req),
                 "GET /api/status HTTP/1.1\r\nHost: 127.0.0.1:%u\r\n"
                 "X-TailRemote-Local: %s\r\nConnection: close\r\n\r\n",
                 (unsigned)main_port, host->local_key);
        http_reply_t dev_rep = send_http(main_port, dev_req);
        http_reply_t st_rep = send_http(main_port, st_req);
        assert(dev_rep.status == 200 && st_rep.status == 200);
        tr_jv_t *dev_jv = tr_json_parse(dev_rep.body, strlen(dev_rep.body));
        tr_jv_t *st_jv = tr_json_parse(st_rep.body, strlen(st_rep.body));
        const char *did_dev = tr_jv_str(tr_jv_get(dev_jv, "deviceId"), "");
        const char *did_st = tr_jv_str(tr_jv_get(st_jv, "deviceId"), "");
        assert(tr_settings_is_valid_device_id(did_dev));
        assert(strcmp(did_dev, did_st) == 0);
        tr_json_free(dev_jv);
        tr_json_free(st_jv);

        char ephem_settings[512];
        snprintf(ephem_settings, sizeof(ephem_settings), "%s/ephemeral-settings.json", dir);
        snprintf(dev_req, sizeof(dev_req),
                 "GET /api/device HTTP/1.1\r\nHost: 127.0.0.1:%u\r\n"
                 "Cookie: tr_auth=%s\r\nConnection: close\r\n\r\n",
                 (unsigned)main_port, host->direct_token);
        snprintf(st_req, sizeof(st_req),
                 "GET /api/status HTTP/1.1\r\nHost: 127.0.0.1:%u\r\n"
                 "Cookie: tr_auth=%s\r\nConnection: close\r\n\r\n",
                 (unsigned)main_port, host->direct_token);
        assert(setenv("TAILREMOTE_SETTINGS_PATH", ephem_settings, 1) == 0);
        host->cfg.direct_mode = true;
        dev_rep = send_http(main_port, dev_req);
        st_rep = send_http(main_port, st_req);
        host->cfg.direct_mode = false;
        assert(setenv("TAILREMOTE_SETTINGS_PATH", settings_path, 1) == 0);
        assert(dev_rep.status == 200 && st_rep.status == 200);
        dev_jv = tr_json_parse(dev_rep.body, strlen(dev_rep.body));
        st_jv = tr_json_parse(st_rep.body, strlen(st_rep.body));
        assert(tr_jv_get(dev_jv, "deviceId") == NULL);
        assert(tr_jv_get(st_jv, "deviceId") == NULL);
        assert(access(ephem_settings, F_OK) != 0);
        tr_json_free(dev_jv);
        tr_json_free(st_jv);
    }

    /* 2. Tailscale-authenticated remote request -> 200 */
    snprintf(req, sizeof(req),
             "GET /api/peers HTTP/1.1\r\n"
             "Host: linux.ts.net:7443\r\n"
             "X-Forwarded-For: 100.64.0.99\r\n"
             "Connection: close\r\n\r\n");
    r = send_http(main_port, req);
    assert(r.status == 200);
    assert_peer_row_json(r.body);

    snprintf(req, sizeof(req), "POST /api/unlock HTTP/1.1\r\n"
             "Host: 127.0.0.1:%u\r\nOrigin: http://127.0.0.1:%u\r\n"
             "Content-Length: 2\r\nConnection: close\r\n\r\n{}",
             (unsigned)direct_port, (unsigned)direct_port);
    assert(send_http(direct_port, req).status == 401);
    snprintf(req, sizeof(req), "POST /api/unlock HTTP/1.1\r\n"
             "Host: 127.0.0.1:%u\r\nOrigin: https://other.example\r\n"
             "Cookie: tr_auth=%s\r\nContent-Length: 2\r\nConnection: close\r\n\r\n{}",
             (unsigned)direct_port, host->direct_token);
    assert(send_http(direct_port, req).status == 403);
    snprintf(req, sizeof(req), "POST /api/unlock HTTP/1.1\r\n"
             "Host: 127.0.0.1:%u\r\nOrigin: http://127.0.0.1:%u\r\n"
             "Cookie: tr_auth=%s\r\nContent-Length: 2\r\nConnection: close\r\n\r\n{}",
             (unsigned)direct_port, (unsigned)direct_port, host->direct_token);
    assert(send_http(direct_port, req).status == 403); /* a password never travels over plain HTTP */

    /* Another account of this computer through its own tailnet address: it may look, and controls nothing. */
    static const struct { const char *method, *path, *from; int status; } own[] = {
        {"GET", "/api/status", "100.64.0.10", 200},    {"GET", "/api/peers", "fd7a:115c:a1e0::10", 200},
        {"GET", "/api/clipboard", "100.64.0.10", 403}, {"POST", "/api/offer", "100.64.0.10", 403},
        {"POST", "/api/unlock", "fd7a:115c:a1e0:0::10", 403}, {"POST", "/api/files/upload", "100.64.0.10", 403},
    };
    for (size_t i = 0; i < sizeof(own) / sizeof(own[0]); ++i) {
        snprintf(req, sizeof(req), "%s %s HTTP/1.1\r\nHost: linux.ts.net:7443\r\nX-Forwarded-For: %s\r\n"
                 "Origin: https://linux.ts.net:7443\r\nContent-Length: 2\r\nConnection: close\r\n\r\n{}",
                 own[i].method, own[i].path, own[i].from);
        assert(send_http(main_port, req).status == own[i].status);
    }

    check_clipboard_of_session(host, main_port);
    check_new_devices(host, main_port, direct_port);

    /* 3. Direct Network authenticated remote request -> 403 */
    snprintf(req, sizeof(req),
             "GET /api/peers HTTP/1.1\r\n"
             "Host: 127.0.0.1:%u\r\n"
             "Cookie: tr_auth=%s\r\n"
             "Connection: close\r\n\r\n",
             (unsigned)direct_port, host->direct_token);
    r = send_http(direct_port, req);
    assert(r.status == 403);

    /* 4. Direct Network unauthenticated remote request -> 401 */
    snprintf(req, sizeof(req),
             "GET /api/peers HTTP/1.1\r\n"
             "Host: 127.0.0.1:%u\r\n"
             "Connection: close\r\n\r\n",
             (unsigned)direct_port);
    r = send_http(direct_port, req);
    assert(r.status == 401);

    /* 5. Unauthenticated / untrusted remote requests on main listener -> 403 */
    snprintf(req, sizeof(req),
             "GET /api/peers HTTP/1.1\r\n"
             "Host: linux.ts.net:7443\r\n"
             "Connection: close\r\n\r\n");
    assert(send_http(main_port, req).status == 403);

    snprintf(req, sizeof(req),
             "GET /api/peers HTTP/1.1\r\n"
             "Host: other.ts.net:7443\r\n"
             "X-Forwarded-For: 100.64.0.99\r\n"
             "Connection: close\r\n\r\n");
    assert(send_http(main_port, req).status == 403);

    snprintf(req, sizeof(req),
             "GET /api/peers HTTP/1.1\r\n"
             "Host: linux.ts.net:7443\r\n"
             "X-Forwarded-For: 192.168.1.50\r\n"
             "Connection: close\r\n\r\n");
    assert(send_http(main_port, req).status == 403);

    snprintf(req, sizeof(req),
             "GET /api/peers HTTP/1.1\r\n"
             "Host: linux.ts.net:7443\r\n"
             "X-Forwarded-For: 100.64.0.99\r\n"
             "Tailscale-Funnel-Request: ?1\r\n"
             "Connection: close\r\n\r\n");
    assert(send_http(main_port, req).status == 403);

    g_trusted_proxy = false;
    snprintf(req, sizeof(req),
             "GET /api/peers HTTP/1.1\r\n"
             "Host: linux.ts.net:7443\r\n"
             "X-Forwarded-For: 100.64.0.99\r\n"
             "Connection: close\r\n\r\n");
    assert(send_http(main_port, req).status == 403);
    g_trusted_proxy = true;

    /* 6. Local-only admin route remains 403 for Tailscale remote viewer */
    snprintf(req, sizeof(req),
             "POST /api/direct HTTP/1.1\r\n"
             "Host: linux.ts.net:7443\r\n"
             "X-Forwarded-For: 100.64.0.99\r\n"
             "Origin: https://linux.ts.net:7443\r\n"
             "Content-Type: application/json\r\n"
             "Content-Length: 17\r\n"
             "Connection: close\r\n\r\n"
             "{\"enabled\":false}");
    assert(send_http(main_port, req).status == 403);

    tr_host_peers_stop(host);
    for (size_t i = 0; i < host->ts.peer_count; ++i) {
        if (i == 253 || i == 254) continue;
        tr_ts_peer_t *peer = &host->ts.peers[i];
        peer->mullvad_exit_node = false;
        snprintf(peer->os, sizeof(peer->os), "linux");
        snprintf(peer->dns, sizeof(peer->dns), "127.0.0.1");
    }
    double large_start = precise_ms();
    r = send_http(main_port, manual);
    double large_ms = precise_ms() - large_start;
    assert(r.status == 200);
    assert_peer_row_json(r.body);
    assert(r.discovery_complete == 0);
    assert(large_ms < 1000);
    peer_call_t pending = {main_port, manual, "second"};
    pthread_t pending_thread;
    assert(pthread_create(&pending_thread, NULL, concurrent_peers, &pending) == 0);
    usleep(20000);
    uint64_t stop_start = tr_host_now_ms();
    pthread_mutex_lock(&host->mu);
    host->stopping = true;
    pthread_mutex_unlock(&host->mu);
    tr_host_peers_cancel(host);
    tailhttp_stop(host->direct_http);
    tailhttp_destroy(host->direct_http);
    tailhttp_stop(host->http);
    tailhttp_destroy(host->http);
    tr_host_peers_stop(host);
    pthread_join(pending_thread, NULL);
    uint64_t stop_ms = tr_host_now_ms() - stop_start;
    assert(stop_ms < 250);
    printf("large sweep: first response=%.3f ms, in-flight request and probe shutdown=%llu ms\n",
           large_ms, (unsigned long long)stop_ms);
    pthread_cond_destroy(&host->reaper_cv);
    pthread_mutex_destroy(&host->reaper_mu);
    pthread_mutex_destroy(&host->direct_ctrl_mu);
    pthread_mutex_destroy(&host->mu);
    tr_ts_status_free(&host->ts);
    tr_transfer_destroy(host->transfer);
    tr_devices_free(host->devices);
    free(host);
    shutdown(slow, SHUT_RDWR);
    close(slow);
    pthread_join(slow_thread, NULL);

    char wol_path[512];
    snprintf(wol_path, sizeof(wol_path), "%s/wol-cache.json", dir);
    (void)unlink(wol_path);
    (void)unlink(devices_path);
    (void)unlink(index_path);
    (void)unlink(settings_path);
    (void)rmdir(dir);
    unsetenv("TAILREMOTE_SETTINGS_PATH");

    printf("test_peers_auth: PASS\n");
    return 0;
}
