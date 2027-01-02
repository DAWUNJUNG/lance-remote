#include "tr_host_devices.h"
#include "tr_json.h"
#include "tr_settings.h"

#include <arpa/inet.h>
#include <limits.h>
#include <pthread.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <time.h>

#define MAX_QUESTIONS   8
#define QUESTION_MS     120000ULL
#define MAX_RECENT      16
#define QUIET_MS        60000ULL /* after a no, and between two notifications about one device */
#define PEERS_FRESH_MS  60000ULL /* an address can go to another device */
#define PEERS_RETRY_MS  5000ULL
#define LOG_SHOWN       50
#define CONNECTED_AGAIN_S 600
#define MAX_FILE_BYTES  (1024U * 1024U)

typedef struct {
    int family; /* 0: none */
    unsigned char bytes[16];
} addr_t;

typedef struct {
    char id[TR_DEVICE_ID_CAP];
    char name[TR_DEVICE_NAME_CAP];
    addr_t v4, v6;
    bool online;
} peer_t;

typedef struct {
    char id[TR_DEVICE_ID_CAP];
    char name[TR_DEVICE_NAME_CAP];
    int64_t since;
} device_t;

typedef enum { LOG_CONNECTED, LOG_REFUSED, LOG_ALLOWED, LOG_REMOVED, LOG_WHATS } log_what_t;
static const char *const k_whats[LOG_WHATS] = {"connected", "refused", "allowed", "removed"};

typedef struct {
    int64_t at;
    char id[TR_DEVICE_ID_CAP];
    char name[TR_DEVICE_NAME_CAP];
    log_what_t what;
} log_entry_t;

/* What the file holds */
typedef struct {
    bool on;
    size_t allowed_count;
    device_t allowed[TR_DEVICES_MAX];
    size_t log_count;
    log_entry_t log[TR_DEVICES_LOG_MAX];
} saved_t;

typedef struct {
    char id[33];
    char device[TR_DEVICE_ID_CAP];
    char name[TR_DEVICE_NAME_CAP];
    int number;
    uint64_t asked_ms;
} question_t;

/* A device that was told no, or that a notification was about, within the last minute */
typedef struct {
    char device[TR_DEVICE_ID_CAP];
    char refused_id[33];
    uint64_t refused_ms, notified_ms;
} recent_t;

struct tr_devices {
    pthread_mutex_t mu;
    pthread_cond_t read_done;
    char path[PATH_MAX];
    uint64_t (*now_ms)(void);
    tr_devices_read_fn read;
    void *userdata;

    bool ready; /* false: no file, and no list of peers yet to fill one */
    saved_t saved;

    peer_t *peers;
    size_t peer_count;
    bool have_peers, reading, tried;
    uint64_t peers_ms, tried_ms, readings;

    question_t questions[MAX_QUESTIONS]; /* oldest first */
    size_t question_count;
    recent_t recent[MAX_RECENT];
};

static addr_t parse_addr(const char *text) {
    addr_t a = {0};
    if (inet_pton(AF_INET, text, a.bytes) == 1) a.family = AF_INET;
    else if (inet_pton(AF_INET6, text, a.bytes) == 1) a.family = AF_INET6;
    return a;
}

static bool same_addr(const addr_t *a, const addr_t *b) {
    return a->family && a->family == b->family && memcmp(a->bytes, b->bytes, sizeof(a->bytes)) == 0;
}

/* Length of the UTF-8 character at s and its code point, or 0 when there is none. */
static size_t utf8_char(const unsigned char *s, uint32_t *cp) {
    static const uint32_t least[] = {0, 0, 0x80, 0x800, 0x10000};
    size_t n = s[0] < 0x80 ? 1 : (s[0] & 0xE0) == 0xC0 ? 2 : (s[0] & 0xF0) == 0xE0 ? 3 : (s[0] & 0xF8) == 0xF0 ? 4 : 0;
    if (!n) return 0;
    *cp = n == 1 ? s[0] : s[0] & (0x7FU >> n);
    for (size_t i = 1; i < n; ++i) {
        if ((s[i] & 0xC0) != 0x80) return 0;
        *cp = (*cp << 6) | (s[i] & 0x3FU);
    }
    return *cp < least[n] || *cp > 0x10FFFF || (*cp >= 0xD800 && *cp <= 0xDFFF) ? 0 : n;
}

/* A device picks its own name. Nothing in it may hide or turn around the text beside it. */
static void clean_name(char out[TR_DEVICE_NAME_CAP], const char *raw, const char *id) {
    size_t len = 0, chars = 0;
    for (const unsigned char *s = (const unsigned char *)raw; *s && chars < 64;) {
        uint32_t cp = 0;
        size_t n = utf8_char(s, &cp);
        bool keep = n && cp >= 0x20 && !(cp >= 0x7F && cp <= 0x9F) && cp != 0x61C && cp != 0xFEFF &&
                    !(cp >= 0x200B && cp <= 0x200F) && !(cp >= 0x2028 && cp <= 0x202E) &&
                    !(cp >= 0x2060 && cp <= 0x206F);
        if (keep) {
            memcpy(out + len, s, n);
            len += n;
            ++chars;
        }
        s += n ? n : 1;
    }
    out[len] = '\0';
    if (!len && raw != id) clean_name(out, id, id);
}

/* --- the file ------------------------------------------------------------------------------------ */

static const char *saved_text(const tr_jv_t *obj, const char *key, size_t cap) {
    const char *s = tr_jv_str(tr_jv_get(obj, key), NULL);
    return s && s[0] && strlen(s) < cap ? s : NULL;
}

static bool parse_saved(const tr_jv_t *root, saved_t *out) {
    const tr_jv_t *on = tr_jv_get(root, "on");
    const tr_jv_t *allowed = tr_jv_get(root, "allowed");
    const tr_jv_t *log = tr_jv_get(root, "log");
    size_t devices = tr_jv_len(allowed), entries = tr_jv_len(log);
    if (!tr_jv_is_bool(on) || !tr_jv_is_arr(allowed) || !tr_jv_is_arr(log) ||
        devices > TR_DEVICES_MAX || entries > TR_DEVICES_LOG_MAX) return false;
    out->on = tr_jv_bool(on, true);
    for (size_t i = 0; i < devices; ++i) {
        const tr_jv_t *v = tr_jv_at(allowed, i);
        const char *id = saved_text(v, "id", TR_DEVICE_ID_CAP);
        const char *name = saved_text(v, "name", TR_DEVICE_NAME_CAP);
        if (!id || !name || !tr_jv_is_int(tr_jv_get(v, "since"))) return false;
        device_t *d = &out->allowed[out->allowed_count++];
        snprintf(d->id, sizeof(d->id), "%s", id);
        clean_name(d->name, name, id);
        d->since = tr_jv_i64(tr_jv_get(v, "since"), 0);
    }
    for (size_t i = 0; i < entries; ++i) {
        const tr_jv_t *v = tr_jv_at(log, i);
        const char *id = saved_text(v, "id", TR_DEVICE_ID_CAP);
        const char *name = saved_text(v, "name", TR_DEVICE_NAME_CAP);
        const char *text = tr_jv_str(tr_jv_get(v, "what"), "");
        int what = LOG_WHATS - 1;
        while (what >= 0 && strcmp(text, k_whats[what]) != 0) --what;
        if (!id || !name || what < 0 || !tr_jv_is_int(tr_jv_get(v, "at"))) return false;
        log_entry_t *e = &out->log[out->log_count++];
        snprintf(e->id, sizeof(e->id), "%s", id);
        clean_name(e->name, name, id);
        e->at = tr_jv_i64(tr_jv_get(v, "at"), 0);
        e->what = (log_what_t)what;
    }
    return true;
}

static void write_log_entry(tr_jb_t *jb, const log_entry_t *e) {
    tr_jb_obj_begin(jb);
    tr_jb_kv_int(jb, "at", e->at);
    tr_jb_kv_str(jb, "id", e->id);
    tr_jb_kv_str(jb, "name", e->name);
    tr_jb_kv_str(jb, "what", k_whats[e->what]);
    tr_jb_obj_end(jb);
}

static bool save_locked(tr_devices_t *d) {
    tr_jb_t jb;
    tr_jb_init(&jb, 4096);
    tr_jb_obj_begin(&jb);
    tr_jb_kv_bool(&jb, "on", d->saved.on);
    tr_jb_kv_arr_begin(&jb, "allowed");
    for (size_t i = 0; i < d->saved.allowed_count; ++i) {
        const device_t *a = &d->saved.allowed[i];
        tr_jb_obj_begin(&jb);
        tr_jb_kv_str(&jb, "id", a->id);
        tr_jb_kv_str(&jb, "name", a->name);
        tr_jb_kv_int(&jb, "since", a->since);
        tr_jb_obj_end(&jb);
    }
    tr_jb_arr_end(&jb);
    tr_jb_kv_arr_begin(&jb, "log");
    for (size_t i = 0; i < d->saved.log_count; ++i) write_log_entry(&jb, &d->saved.log[i]);
    tr_jb_arr_end(&jb);
    tr_jb_obj_end(&jb);
    size_t len = 0;
    char *json = tr_jb_take(&jb, &len);
    bool ok = json && tr_settings_write_atomic_0600(d->path, json, len);
    free(json);
    return ok;
}

tr_devices_t *tr_devices_create(const char *path, uint64_t (*now_ms)(void), tr_devices_read_fn read,
                                void *userdata) {
    tr_devices_t *d = calloc(1, sizeof(*d));
    if (!d) return NULL;
    pthread_mutex_init(&d->mu, NULL);
    pthread_cond_init(&d->read_done, NULL);
    snprintf(d->path, sizeof(d->path), "%s", path);
    d->now_ms = now_ms;
    d->read = read;
    d->userdata = userdata;

    size_t len = 0;
    bool missing = false;
    char *text = tr_settings_read_private(path, MAX_FILE_BYTES, &len, &missing);
    tr_jv_t *root = text ? tr_json_parse(text, len) : NULL;
    d->ready = !missing;
    if (!parse_saved(root, &d->saved)) {
        /* A file that makes no sense lets nobody in. It stays as it is until a person decides something. */
        memset(&d->saved, 0, sizeof(d->saved));
        d->saved.on = true;
    }
    tr_json_free(root);
    free(text);
    return d;
}

void tr_devices_free(tr_devices_t *d) {
    if (!d) return;
    pthread_cond_destroy(&d->read_done);
    pthread_mutex_destroy(&d->mu);
    free(d->peers);
    free(d);
}

/* --- who is who ---------------------------------------------------------------------------------- */

static const peer_t *peer_by_id(const tr_devices_t *d, const char *id) {
    for (size_t i = 0; i < d->peer_count; ++i)
        if (strcmp(d->peers[i].id, id) == 0) return &d->peers[i];
    return NULL;
}

static const peer_t *peer_by_addr(const tr_devices_t *d, const addr_t *addr) {
    for (size_t i = 0; i < d->peer_count; ++i)
        if (same_addr(&d->peers[i].v4, addr) || same_addr(&d->peers[i].v6, addr)) return &d->peers[i];
    return NULL;
}

static device_t *allowed_device(tr_devices_t *d, const char *id) {
    for (size_t i = 0; i < d->saved.allowed_count; ++i)
        if (strcmp(d->saved.allowed[i].id, id) == 0) return &d->saved.allowed[i];
    return NULL;
}

static bool may_locked(tr_devices_t *d, const char *id) {
    return d->ready && (!d->saved.on || (id[0] && allowed_device(d, id)));
}

/* The name of now, or the one it had. */
static const char *name_of(tr_devices_t *d, const char *id) {
    const peer_t *p = peer_by_id(d, id);
    const device_t *a = p ? NULL : allowed_device(d, id);
    return p ? p->name : a ? a->name : id;
}

static void add_allowed(tr_devices_t *d, const char *id, const char *name) {
    device_t *a = &d->saved.allowed[d->saved.allowed_count++];
    snprintf(a->id, sizeof(a->id), "%s", id);
    snprintf(a->name, sizeof(a->name), "%s", name);
    a->since = (int64_t)time(NULL);
}

static void add_log(tr_devices_t *d, log_what_t what, const char *id, const char *name) {
    saved_t *s = &d->saved;
    if (s->log_count == TR_DEVICES_LOG_MAX) memmove(&s->log[0], &s->log[1], --s->log_count * sizeof(s->log[0]));
    log_entry_t *e = &s->log[s->log_count++];
    e->at = (int64_t)time(NULL);
    e->what = what;
    snprintf(e->id, sizeof(e->id), "%s", id);
    snprintf(e->name, sizeof(e->name), "%s", name);
}

static void set_peers_locked(tr_devices_t *d, const tr_ts_status_t *ts) {
    peer_t *peers = ts->peer_count ? calloc(ts->peer_count, sizeof(*peers)) : NULL;
    if (ts->peer_count && !peers) return;
    size_t count = 0;
    for (size_t i = 0; i < ts->peer_count; ++i) {
        const tr_ts_peer_t *from = &ts->peers[i];
        if (from->mullvad_exit_node || !from->id[0]) continue;
        peer_t *p = &peers[count++];
        char name[256];
        tr_tailscale_resolve_peer_name("", from->dns, from->hostname, name, sizeof(name));
        snprintf(p->id, sizeof(p->id), "%s", from->id);
        clean_name(p->name, name, p->id);
        p->v4 = parse_addr(from->ipv4);
        p->v6 = parse_addr(from->ipv6);
        p->online = from->online;
    }
    free(d->peers);
    d->peers = peers;
    d->peer_count = count;
    d->have_peers = true;
    d->peers_ms = d->now_ms();
    if (d->ready) return;
    for (size_t i = 0; i < count && d->saved.allowed_count < TR_DEVICES_MAX; ++i)
        add_allowed(d, peers[i].id, peers[i].name);
    d->ready = true;
    (void)save_locked(d); /* if not, the next start asks Tailscale again */
}

void tr_devices_set_peers(tr_devices_t *d, const tr_ts_status_t *ts) {
    if (!d || !ts->running) return;
    pthread_mutex_lock(&d->mu);
    set_peers_locked(d, ts);
    pthread_mutex_unlock(&d->mu);
}

/* One reads, the others wait for what it finds. */
static void read_again_locked(tr_devices_t *d) {
    if (d->reading) {
        uint64_t this_one = d->readings;
        while (d->readings == this_one) pthread_cond_wait(&d->read_done, &d->mu);
        return;
    }
    if (d->tried && d->now_ms() - d->tried_ms < PEERS_RETRY_MS) return;
    d->reading = true;
    pthread_mutex_unlock(&d->mu);
    tr_ts_status_t ts = {0};
    bool ok = d->read(&ts, d->userdata);
    pthread_mutex_lock(&d->mu);
    if (ok) set_peers_locked(d, &ts);
    tr_ts_status_free(&ts);
    d->tried = true;
    d->tried_ms = d->now_ms();
    d->reading = false;
    ++d->readings;
    pthread_cond_broadcast(&d->read_done);
}

tr_device_verdict_t tr_devices_check(tr_devices_t *d, const char *ip, char id[TR_DEVICE_ID_CAP]) {
    id[0] = '\0';
    addr_t addr = parse_addr(ip);
    pthread_mutex_lock(&d->mu);
    const peer_t *p = peer_by_addr(d, &addr);
    bool fresh = d->have_peers && d->now_ms() - d->peers_ms < PEERS_FRESH_MS;
    if (!d->ready || (d->saved.on && (!p || !fresh))) {
        read_again_locked(d);
        p = peer_by_addr(d, &addr);
    }
    if (p) snprintf(id, TR_DEVICE_ID_CAP, "%s", p->id);
    tr_device_verdict_t verdict = !d->ready ? TR_DEVICE_UNREADY : may_locked(d, id) ? TR_DEVICE_ALLOWED : TR_DEVICE_STRANGER;
    pthread_mutex_unlock(&d->mu);
    return verdict;
}

bool tr_devices_may(tr_devices_t *d, const char *id) {
    pthread_mutex_lock(&d->mu);
    bool may = may_locked(d, id);
    pthread_mutex_unlock(&d->mu);
    return may;
}

void tr_devices_connected(tr_devices_t *d, const char *id) {
    if (!id[0]) return;
    pthread_mutex_lock(&d->mu);
    /* A device that loses its connection again and again must not push everything else out of the log. */
    const saved_t *s = &d->saved;
    const log_entry_t *last = s->log_count ? &s->log[s->log_count - 1] : NULL;
    int64_t age = last ? (int64_t)time(NULL) - last->at : 0;
    bool again = last && last->what == LOG_CONNECTED && strcmp(last->id, id) == 0 && age >= 0 && age < CONNECTED_AGAIN_S;
    if (!again) {
        add_log(d, LOG_CONNECTED, id, name_of(d, id));
        (void)save_locked(d);
    }
    pthread_mutex_unlock(&d->mu);
}

void tr_devices_name(tr_devices_t *d, const char *id, char name[TR_DEVICE_NAME_CAP]) {
    pthread_mutex_lock(&d->mu);
    bool known = id[0] && (peer_by_id(d, id) || allowed_device(d, id));
    snprintf(name, TR_DEVICE_NAME_CAP, "%s", known ? name_of(d, id) : "");
    pthread_mutex_unlock(&d->mu);
}

/* --- questions ----------------------------------------------------------------------------------- */

static int answer_error(char **json, int status, const char *message, const char *code) {
    tr_jb_t jb;
    tr_jb_init(&jb, 128);
    tr_jb_obj_begin(&jb);
    tr_jb_kv_str(&jb, "error", message);
    if (code) tr_jb_kv_str(&jb, "code", code);
    tr_jb_obj_end(&jb);
    *json = tr_jb_take(&jb, NULL);
    return status;
}

static void drop_question(tr_devices_t *d, size_t i) {
    --d->question_count;
    memmove(&d->questions[i], &d->questions[i + 1], (d->question_count - i) * sizeof(d->questions[0]));
}

static void drop_old_questions(tr_devices_t *d) {
    while (d->question_count && d->now_ms() - d->questions[0].asked_ms >= QUESTION_MS) drop_question(d, 0);
}

int tr_devices_asking(tr_devices_t *d) {
    pthread_mutex_lock(&d->mu);
    drop_old_questions(d);
    int n = (int)d->question_count;
    pthread_mutex_unlock(&d->mu);
    return n;
}

static bool within_quiet(uint64_t now, uint64_t then) {
    return then && now - then < QUIET_MS;
}

/* The entry of this device; create takes the place of the one that matters least. */
static recent_t *recent_of(tr_devices_t *d, const char *device, bool create) {
    recent_t *oldest = &d->recent[0];
    for (size_t i = 0; i < MAX_RECENT; ++i) {
        recent_t *r = &d->recent[i];
        if (strcmp(r->device, device) == 0) return r;
        uint64_t last = r->refused_ms > r->notified_ms ? r->refused_ms : r->notified_ms;
        if (last < (oldest->refused_ms > oldest->notified_ms ? oldest->refused_ms : oldest->notified_ms)) oldest = r;
    }
    if (!create) return NULL;
    memset(oldest, 0, sizeof(*oldest));
    snprintf(oldest->device, sizeof(oldest->device), "%s", device);
    return oldest;
}

/* Two people asking at once must not show the same number. */
static bool pick_number(const tr_devices_t *d, int *out) {
    for (;;) {
        uint8_t b = 0;
        if (!tr_settings_random_bytes(&b, 1)) return false;
        if (b >= 180) continue; /* else some numbers would come more often */
        int number = 10 + b % 90;
        size_t i = 0;
        while (i < d->question_count && d->questions[i].number != number) ++i;
        if (i < d->question_count) continue;
        *out = number;
        return true;
    }
}

static int ask_locked(tr_devices_t *d, const char *id, const char *question, tr_jb_t *jb, char **json,
                      int *retry_after, char *notify) {
    uint64_t now = d->now_ms();
    drop_old_questions(d);
    if (may_locked(d, id)) {
        tr_jb_kv_bool(jb, "waiting", false);
        return 200;
    }
    recent_t *r = recent_of(d, id, false);
    bool refused = r && within_quiet(now, r->refused_ms);
    size_t own = 0;
    while (own < d->question_count && strcmp(d->questions[own].device, id) != 0) ++own;
    bool open = own < d->question_count;

    if (question) {
        if (open && strcmp(d->questions[own].id, question) == 0) {
            tr_jb_kv_bool(jb, "waiting", true);
            return 200;
        }
        if (refused && strcmp(r->refused_id, question) == 0)
            return answer_error(json, 403, "The other person said no.", "refused");
        return answer_error(json, 410, "Nobody answered.", "unanswered");
    }
    if (refused) {
        *retry_after = (int)((QUIET_MS - (now - r->refused_ms) + 999) / 1000);
        return answer_error(json, 429, "The other person said no. Try again in a minute.", "refused");
    }

    if (open) drop_question(d, own);
    uint8_t raw[16];
    question_t q = {.asked_ms = now};
    if (!tr_settings_random_bytes(raw, sizeof(raw)) || !pick_number(d, &q.number))
        return answer_error(json, 500, "Could not ask. Try again.", NULL);
    for (size_t i = 0; i < sizeof(raw); ++i) snprintf(q.id + 2 * i, 3, "%02x", raw[i]);
    snprintf(q.device, sizeof(q.device), "%s", id);
    snprintf(q.name, sizeof(q.name), "%s", name_of(d, id));
    if (d->question_count == MAX_QUESTIONS) drop_question(d, 0);
    d->questions[d->question_count++] = q;

    r = recent_of(d, id, true);
    if (!within_quiet(now, r->notified_ms)) {
        r->notified_ms = now;
        snprintf(notify, TR_DEVICE_NAME_CAP, "%s", q.name);
    }
    char number[12];
    snprintf(number, sizeof(number), "%d", q.number);
    tr_jb_kv_str(jb, "id", q.id);
    tr_jb_kv_str(jb, "number", number);
    return 200;
}

int tr_devices_ask(tr_devices_t *d, const char *id, const char *body, size_t len, char **json,
                   int *retry_after, char notify[TR_DEVICE_NAME_CAP]) {
    *json = NULL;
    *retry_after = 0;
    notify[0] = '\0';
    tr_jv_t *root = tr_json_parse(body ? body : "", len);
    const tr_jv_t *question = tr_jv_get(root, "id");
    if (!tr_jv_is_obj(root) || (question && !tr_jv_is_str(question))) {
        tr_json_free(root);
        return answer_error(json, 400, "Invalid request.", NULL);
    }
    tr_jb_t jb;
    tr_jb_init(&jb, 128);
    tr_jb_obj_begin(&jb);
    pthread_mutex_lock(&d->mu);
    int status = ask_locked(d, id, tr_jv_str(question, NULL), &jb, json, retry_after, notify);
    pthread_mutex_unlock(&d->mu);
    tr_json_free(root);
    tr_jb_obj_end(&jb);
    if (status == 200) *json = tr_jb_take(&jb, NULL);
    else tr_jb_free(&jb);
    return status;
}

/* --- the list and its changes --------------------------------------------------------------------- */

static char *list_locked(tr_devices_t *d, const char *here) {
    drop_old_questions(d);
    uint64_t now = d->now_ms();
    tr_jb_t jb;
    tr_jb_init(&jb, 4096);
    tr_jb_obj_begin(&jb);
    tr_jb_kv_bool(&jb, "on", d->saved.on);
    tr_jb_kv_arr_begin(&jb, "allowed");
    for (size_t i = 0; i < d->saved.allowed_count; ++i) {
        const device_t *a = &d->saved.allowed[i];
        const peer_t *p = peer_by_id(d, a->id);
        tr_jb_obj_begin(&jb);
        tr_jb_kv_str(&jb, "id", a->id);
        tr_jb_kv_str(&jb, "name", p ? p->name : a->name);
        tr_jb_kv_int(&jb, "since", a->since);
        tr_jb_kv_bool(&jb, "online", p && p->online);
        tr_jb_kv_bool(&jb, "here", strcmp(a->id, here) == 0);
        tr_jb_obj_end(&jb);
    }
    tr_jb_arr_end(&jb);
    tr_jb_kv_arr_begin(&jb, "asking");
    for (size_t i = 0; i < d->question_count; ++i) {
        const question_t *q = &d->questions[i];
        char number[12];
        snprintf(number, sizeof(number), "%d", q->number);
        tr_jb_obj_begin(&jb);
        tr_jb_kv_str(&jb, "id", q->id);
        tr_jb_kv_str(&jb, "name", q->name);
        tr_jb_kv_str(&jb, "number", number);
        tr_jb_kv_int(&jb, "left", (int64_t)((QUESTION_MS - (now - q->asked_ms) + 999) / 1000));
        tr_jb_obj_end(&jb);
    }
    tr_jb_arr_end(&jb);
    tr_jb_kv_arr_begin(&jb, "log");
    for (size_t i = 0; i < d->saved.log_count && i < LOG_SHOWN; ++i)
        write_log_entry(&jb, &d->saved.log[d->saved.log_count - 1 - i]);
    tr_jb_arr_end(&jb);
    tr_jb_obj_end(&jb);
    return tr_jb_take(&jb, NULL);
}

int tr_devices_list(tr_devices_t *d, const char *here, char **json) {
    pthread_mutex_lock(&d->mu);
    *json = list_locked(d, here);
    pthread_mutex_unlock(&d->mu);
    return *json ? 200 : 500;
}

static int change_locked(tr_devices_t *d, const char *here, const char *what, const tr_jv_t *val, char **json,
                         char *removed) {
    static const char not_saved[] = "Could not save the list of devices.";
    const char *text = tr_jv_str(val, "");
    drop_old_questions(d);

    if (strcmp(what, "on") == 0) {
        if (!d->ready) return answer_error(json, 409, "The list of devices is not ready yet.", NULL);
        bool before = d->saved.on;
        d->saved.on = tr_jv_bool(val, true);
        if (!save_locked(d)) {
            if (!d->saved.on) d->saved.on = before; /* letting everybody in did not work */
            return answer_error(json, 500, not_saved, NULL);
        }
        if (!d->saved.on) d->question_count = 0; /* nobody has to ask any more */
        return 200;
    }

    if (strcmp(what, "remove") == 0) {
        const device_t *a = allowed_device(d, text);
        if (!a) return answer_error(json, 404, "This device is not in the list.", NULL);
        if (strcmp(text, here) == 0) return answer_error(json, 400, "A device cannot remove itself.", NULL);
        snprintf(removed, TR_DEVICE_ID_CAP, "%s", a->id);
        add_log(d, LOG_REMOVED, removed, name_of(d, removed));
        saved_t *s = &d->saved;
        size_t kept = 0;
        for (size_t i = 0; i < s->allowed_count; ++i)
            if (strcmp(s->allowed[i].id, removed) != 0) s->allowed[kept++] = s->allowed[i];
        s->allowed_count = kept;
        return save_locked(d) ? 200 : answer_error(json, 500, not_saved, NULL);
    }

    size_t i = 0;
    while (i < d->question_count && strcmp(d->questions[i].id, text) != 0) ++i;
    if (i == d->question_count) return answer_error(json, 404, "This question is over.", NULL);
    const question_t q = d->questions[i];

    if (strcmp(what, "refuse") == 0) {
        recent_t *r = recent_of(d, q.device, true);
        r->refused_ms = d->now_ms();
        snprintf(r->refused_id, sizeof(r->refused_id), "%s", q.id);
        drop_question(d, i);
        add_log(d, LOG_REFUSED, q.device, q.name);
        return save_locked(d) ? 200 : answer_error(json, 500, not_saved, NULL);
    }

    if (d->saved.allowed_count == TR_DEVICES_MAX)
        return answer_error(json, 409, "Too many devices. Remove one first.", NULL);
    saved_t *before = malloc(sizeof(*before));
    if (!before) return answer_error(json, 500, not_saved, NULL);
    *before = d->saved;
    add_allowed(d, q.device, q.name);
    add_log(d, LOG_ALLOWED, q.device, q.name);
    bool ok = save_locked(d);
    if (ok) drop_question(d, i);
    else d->saved = *before;
    free(before);
    return ok ? 200 : answer_error(json, 500, not_saved, NULL);
}

int tr_devices_change(tr_devices_t *d, const char *here, const char *body, size_t len, char **json,
                      char removed[TR_DEVICE_ID_CAP]) {
    *json = NULL;
    removed[0] = '\0';
    tr_jv_t *root = tr_json_parse(body ? body : "", len);
    const char *what = tr_jv_is_obj(root) && root->u.obj.count == 1 ? root->u.obj.pairs[0].key : "";
    const tr_jv_t *val = tr_jv_get(root, what);
    bool known = strcmp(what, "on") == 0 ? tr_jv_is_bool(val)
               : (strcmp(what, "allow") == 0 || strcmp(what, "refuse") == 0 || strcmp(what, "remove") == 0) && tr_jv_is_str(val);
    int status = 400;
    if (!known) {
        answer_error(json, 400, "Invalid request.", NULL);
    } else {
        pthread_mutex_lock(&d->mu);
        status = change_locked(d, here, what, val, json, removed);
        if (status == 200) *json = list_locked(d, here);
        pthread_mutex_unlock(&d->mu);
    }
    tr_json_free(root);
    return status;
}
