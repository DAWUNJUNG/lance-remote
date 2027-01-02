#include "host/tr_host_devices.h"
#include "tr_json.h"
#include "tr_settings.h"

#undef NDEBUG
#include <assert.h>
#include <pthread.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/stat.h>
#include <unistd.h>

static uint64_t g_now = 1000000;
static uint64_t now_ms(void) { return g_now; }

/* What Tailscale would answer. */
static tr_ts_peer_t g_peers[300];
static size_t g_count;
static bool g_reads_work = true;
static int g_reads;
static useconds_t g_slow;

static bool read_peers(tr_ts_status_t *out, void *userdata) {
    (void)userdata;
    ++g_reads;
    if (g_slow) usleep(g_slow);
    if (!g_reads_work) return false;
    tr_ts_status_t now = {.running = true, .peers = g_peers, .peer_count = g_count};
    return tr_ts_status_copy(out, &now);
}

static void peer(size_t i, const char *id, const char *name, const char *ip) {
    memset(&g_peers[i], 0, sizeof(g_peers[i]));
    snprintf(g_peers[i].id, sizeof(g_peers[i].id), "%s", id);
    snprintf(g_peers[i].hostname, sizeof(g_peers[i].hostname), "%s", name);
    snprintf(g_peers[i].dns, sizeof(g_peers[i].dns), "%s.example.ts.net", name);
    snprintf(g_peers[i].ipv4, sizeof(g_peers[i].ipv4), "%s", ip);
    g_peers[i].online = true;
    if (g_count <= i) g_count = i + 1;
}

static char g_dir[] = "/tmp/devices-XXXXXX";
static char g_path[128];

static void start_over(void) {
    unlink(g_path);
    g_count = 0;
    g_reads = 0;
    g_reads_work = true;
    g_slow = 0;
    g_now += 1000000;
    peer(0, "nPHONE", "phone", "100.64.0.10");
    peer(1, "nTABLET", "tablet", "100.64.0.11");
}

static tr_devices_t *open_list(void) {
    tr_devices_t *d = tr_devices_create(g_path, now_ms, read_peers, NULL);
    assert(d);
    return d;
}

static tr_device_verdict_t check(tr_devices_t *d, const char *ip) {
    char id[TR_DEVICE_ID_CAP];
    return tr_devices_check(d, ip, id);
}

static char *g_json;
static int g_retry;
static char g_notify[TR_DEVICE_NAME_CAP];
static char g_removed[TR_DEVICE_ID_CAP];

static int ask(tr_devices_t *d, const char *id, const char *body) {
    free(g_json);
    return tr_devices_ask(d, id, body, strlen(body), &g_json, &g_retry, g_notify);
}
static int change_from(tr_devices_t *d, const char *here, const char *body) {
    free(g_json);
    return tr_devices_change(d, here, body, strlen(body), &g_json, g_removed);
}
static int change(tr_devices_t *d, const char *body) { return change_from(d, "", body); }
static int list(tr_devices_t *d, const char *here) {
    free(g_json);
    return tr_devices_list(d, here, &g_json);
}

/* One text out of the last answer, such as "asking.0.number". */
static const char *field(const char *path) {
    static char text[512];
    tr_jv_t *root = tr_json_parse(g_json, strlen(g_json));
    const tr_jv_t *v = root;
    char copy[128], *save = NULL;
    snprintf(copy, sizeof(copy), "%s", path);
    for (char *part = strtok_r(copy, ".", &save); part; part = strtok_r(NULL, ".", &save))
        v = tr_jv_is_arr(v) ? tr_jv_at(v, (size_t)atoi(part)) : tr_jv_get(v, part);
    if (tr_jv_is_str(v)) snprintf(text, sizeof(text), "%s", tr_jv_str(v, ""));
    else if (tr_jv_is_bool(v)) snprintf(text, sizeof(text), "%s", tr_jv_bool(v, false) ? "true" : "false");
    else if (tr_jv_is_num(v)) snprintf(text, sizeof(text), "%lld", (long long)tr_jv_i64(v, -1));
    else if (tr_jv_is_arr(v)) snprintf(text, sizeof(text), "[%zu]", tr_jv_len(v));
    else snprintf(text, sizeof(text), "(none)");
    tr_json_free(root);
    return text;
}
#define IS(path, want) do { const char *got_ = field(path); \
    if (strcmp(got_, want) != 0) { fprintf(stderr, "%d: %s is %s, not %s in %s\n", __LINE__, path, got_, want, g_json); abort(); } } while (0)

static void write_file(const char *text) {
    FILE *f = fopen(g_path, "w");
    assert(f && fputs(text, f) >= 0 && fclose(f) == 0);
}
static char *read_file(void) {
    static char text[524288];
    FILE *f = fopen(g_path, "r");
    assert(f);
    text[fread(text, 1, sizeof(text) - 1, f)] = '\0';
    fclose(f);
    return text;
}

/* Asks as a new device and lets it in, or not. */
static void answer(tr_devices_t *d, const char *id, const char *what) {
    char body[96], question[64];
    assert(ask(d, id, "{}") == 200);
    snprintf(question, sizeof(question), "%s", field("id"));
    snprintf(body, sizeof(body), "{\"%s\":\"%s\"}", what, question);
    assert(change(d, body) == 200);
}

static void test_first_start(void) {
    start_over();
    peer(2, "nEXIT", "us-nyc-wg-301", "100.64.0.50");
    snprintf(g_peers[2].dns, sizeof(g_peers[2].dns), "us-nyc-wg-301.mullvad.ts.net");
    g_peers[2].mullvad_exit_node = true;
    g_reads_work = false;
    tr_devices_t *d = open_list();
    assert(check(d, "100.64.0.10") == TR_DEVICE_UNREADY);
    assert(access(g_path, F_OK) != 0);
    assert(change(d, "{\"on\":false}") == 409);
    IS("error", "The list of devices is not ready yet.");
    assert(check(d, "100.64.0.10") == TR_DEVICE_UNREADY && g_reads == 1); /* once in 5 s */
    g_now += 5000;
    g_reads_work = true;
    assert(check(d, "100.64.0.10") == TR_DEVICE_ALLOWED);
    assert(check(d, "100.64.0.11") == TR_DEVICE_ALLOWED);
    assert(check(d, "100.64.0.50") == TR_DEVICE_STRANGER); /* an exit node is nobody's device */
    struct stat st;
    assert(stat(g_path, &st) == 0 && (st.st_mode & 0777) == 0600);
    assert(list(d, "nPHONE") == 200);
    IS("on", "true");
    IS("allowed", "[2]");
    IS("allowed.0.id", "nPHONE");
    IS("allowed.0.name", "phone");
    IS("allowed.0.here", "true");
    IS("allowed.0.online", "true");
    IS("allowed.1.here", "false");
    IS("asking", "[0]");

    /* A device that joins later waits, also after a restart. */
    peer(3, "nNEW", "stranger", "100.64.0.99");
    tr_devices_free(d);
    d = open_list();
    char id[TR_DEVICE_ID_CAP];
    assert(tr_devices_check(d, "100.64.0.99", id) == TR_DEVICE_STRANGER && strcmp(id, "nNEW") == 0);
    assert(!tr_devices_may(d, "nNEW") && tr_devices_may(d, "nPHONE"));
    assert(check(d, "100.64.0.10") == TR_DEVICE_ALLOWED);
    tr_devices_free(d);

    /* A list that fails to come does not replace the one that is there, and an empty tailnet is a list too. */
    start_over();
    g_count = 0;
    d = open_list();
    assert(check(d, "100.64.0.10") == TR_DEVICE_STRANGER);
    peer(0, "nPHONE", "phone", "100.64.0.10");
    g_now += 5000;
    assert(check(d, "100.64.0.10") == TR_DEVICE_STRANGER);
    tr_devices_free(d);
}

static void test_ask(void) {
    start_over();
    tr_devices_t *d = open_list();
    assert(check(d, "100.64.0.10") == TR_DEVICE_ALLOWED);
    peer(2, "nNEW", "stranger", "100.64.0.99");
    peer(3, "nOTHER", "other", "100.64.0.98");
    tr_ts_status_t ts = {0};
    assert(read_peers(&ts, NULL));
    tr_devices_set_peers(d, &ts);
    tr_ts_status_free(&ts);

    assert(ask(d, "nPHONE", "{}") == 200);
    IS("waiting", "false");
    assert(ask(d, "nNEW", "[]") == 400 && ask(d, "nNEW", "") == 400 && ask(d, "nNEW", "{\"id\":1}") == 400);
    assert(tr_devices_asking(d) == 0);

    assert(ask(d, "nNEW", "{}") == 200);
    assert(strcmp(g_notify, "stranger") == 0);
    char first[64], body[96];
    snprintf(first, sizeof(first), "%s", field("id"));
    assert(strlen(first) == 32);
    int number = atoi(field("number"));
    assert(number >= 10 && number <= 99 && strlen(field("number")) == 2);
    snprintf(body, sizeof(body), "{\"id\":\"%s\"}", first);
    assert(ask(d, "nNEW", body) == 200);
    IS("waiting", "true");
    assert(g_notify[0] == '\0');
    assert(ask(d, "nOTHER", body) == 410); /* not its question */
    IS("code", "unanswered");

    /* Asking again replaces the question, without another notification. */
    assert(ask(d, "nNEW", "{}") == 200 && g_notify[0] == '\0');
    assert(tr_devices_asking(d) == 1);
    assert(ask(d, "nNEW", body) == 410);
    g_now += 60000;
    assert(ask(d, "nNEW", "{}") == 200 && strcmp(g_notify, "stranger") == 0);

    /* It ends by itself. */
    g_now += 119999;
    assert(tr_devices_asking(d) == 1);
    assert(list(d, "") == 200);
    IS("asking.0.name", "stranger");
    IS("asking.0.left", "1");
    g_now += 1;
    assert(tr_devices_asking(d) == 0);

    /* No: 403 for the question, then a minute of silence. */
    assert(ask(d, "nNEW", "{}") == 200);
    snprintf(body, sizeof(body), "{\"id\":\"%s\"}", field("id"));
    char no[96];
    snprintf(no, sizeof(no), "{\"refuse\":\"%s\"}", field("id"));
    assert(change(d, no) == 200);
    IS("asking", "[0]");
    IS("log.0.what", "refused");
    IS("log.0.name", "stranger");
    IS("log.0.id", "nNEW");
    assert(change(d, no) == 404);
    assert(ask(d, "nNEW", body) == 403);
    IS("code", "refused");
    IS("error", "The other person said no.");
    g_now += 1;
    assert(ask(d, "nNEW", "{}") == 429 && g_retry == 60);
    g_now += 59000;
    assert(ask(d, "nNEW", "{}") == 429 && g_retry == 1);
    assert(ask(d, "nOTHER", "{}") == 200);
    g_now += 1000;
    assert(ask(d, "nNEW", "{}") == 200);

    /* Yes. */
    snprintf(body, sizeof(body), "{\"id\":\"%s\"}", field("id"));
    snprintf(no, sizeof(no), "{\"allow\":\"%s\"}", field("id"));
    assert(change(d, no) == 200);
    IS("allowed", "[3]");
    IS("log.0.what", "allowed");
    assert(ask(d, "nNEW", body) == 200);
    IS("waiting", "false");
    assert(check(d, "100.64.0.99") == TR_DEVICE_ALLOWED);
    tr_devices_free(d);

    /* It is still allowed after a restart, and the log has no address in it. */
    d = open_list();
    assert(check(d, "100.64.0.99") == TR_DEVICE_ALLOWED);
    assert(!strstr(read_file(), "100.64."));
    tr_devices_free(d);
}

static void test_many_questions(void) {
    start_over();
    tr_devices_t *d = open_list();
    assert(check(d, "100.64.0.10") == TR_DEVICE_ALLOWED);
    for (int round = 0; round < 40; ++round) {
        for (int i = 0; i < 9; ++i) {
            char id[16];
            snprintf(id, sizeof(id), "n%d", i);
            assert(ask(d, id, "{}") == 200);
            g_now += 10;
        }
        assert(tr_devices_asking(d) == 8);
        assert(list(d, "") == 200);
        char number[8][8];
        for (int i = 0; i < 8; ++i) {
            char path[32];
            snprintf(path, sizeof(path), "asking.%d.number", i);
            snprintf(number[i], sizeof(number[i]), "%s", field(path));
            for (int j = 0; j < i; ++j) assert(strcmp(number[i], number[j]) != 0);
        }
        IS("asking.0.name", "n1"); /* the oldest went; nobody in the tailnet is called that, so the id */
    }
    tr_devices_free(d);
}

static void test_remove(void) {
    start_over();
    tr_devices_t *d = open_list();
    assert(check(d, "100.64.0.10") == TR_DEVICE_ALLOWED);
    assert(change_from(d, "nPHONE", "{\"remove\":\"nPHONE\"}") == 400);
    assert(change(d, "{\"remove\":\"nobody\"}") == 404 && !g_removed[0]);
    assert(change_from(d, "nPHONE", "{\"remove\":\"nTABLET\"}") == 200);
    assert(strcmp(g_removed, "nTABLET") == 0);
    IS("allowed", "[1]");
    IS("log.0.what", "removed");
    IS("log.0.name", "tablet");
    assert(check(d, "100.64.0.11") == TR_DEVICE_STRANGER);

    const char *const wrong[] = {"", "{}", "[]", "{\"on\":1}", "{\"allow\":7}", "{\"on\":true,\"remove\":\"nPHONE\"}",
                                 "{\"what\":\"nPHONE\"}"};
    for (size_t i = 0; i < sizeof(wrong) / sizeof(wrong[0]); ++i) assert(change(d, wrong[i]) == 400);
    assert(check(d, "100.64.0.10") == TR_DEVICE_ALLOWED);
    tr_devices_free(d);
}

static void test_addresses(void) {
    start_over();
    snprintf(g_peers[0].ipv6, sizeof(g_peers[0].ipv6), "fd7a:115c:a1e0::10");
    tr_devices_t *d = open_list();
    assert(check(d, "fd7a:115c:a1e0:0:0:0:0:10") == TR_DEVICE_ALLOWED);
    assert(g_reads == 1);

    /* Somebody unknown makes one reading in 5 s, not one per request. */
    char id[TR_DEVICE_ID_CAP];
    for (int i = 0; i < 5; ++i)
        assert(tr_devices_check(d, "100.64.0.77", id) == TR_DEVICE_STRANGER && !id[0]);
    assert(g_reads == 1);
    g_now += 5000;
    for (int i = 0; i < 5; ++i) assert(check(d, "100.64.0.77") == TR_DEVICE_STRANGER);
    assert(g_reads == 2);

    /* The address of an allowed device moved to another one: the list is read again once it is a minute old. */
    peer(0, "nEVIL", "phone", "100.64.0.10");
    g_now += 59999;
    assert(check(d, "100.64.0.10") == TR_DEVICE_ALLOWED);
    g_now += 1;
    assert(check(d, "100.64.0.10") == TR_DEVICE_STRANGER && g_reads == 3);

    /* While Tailscale does not answer, the old list goes on. */
    g_reads_work = false;
    g_now += 60000;
    assert(check(d, "100.64.0.11") == TR_DEVICE_ALLOWED && g_reads == 4);
    assert(check(d, "100.64.0.11") == TR_DEVICE_ALLOWED && g_reads == 4);
    tr_devices_free(d);
}

static void *check_phone(void *d) {
    assert(check(d, "100.64.0.10") == TR_DEVICE_ALLOWED);
    return NULL;
}
static void test_one_reader(void) {
    start_over();
    tr_devices_t *d = open_list();
    g_slow = 100000;
    pthread_t th[6];
    for (int i = 0; i < 6; ++i) assert(pthread_create(&th[i], NULL, check_phone, d) == 0);
    for (int i = 0; i < 6; ++i) assert(pthread_join(th[i], NULL) == 0);
    assert(g_reads == 1);
    tr_devices_free(d);
}

static void test_switch(void) {
    start_over();
    tr_devices_t *d = open_list();
    assert(check(d, "100.64.0.10") == TR_DEVICE_ALLOWED);
    peer(2, "nNEW", "stranger", "100.64.0.99");
    g_now += 5000;
    assert(check(d, "100.64.0.99") == TR_DEVICE_STRANGER);
    assert(ask(d, "nNEW", "{}") == 200);
    char body[96];
    snprintf(body, sizeof(body), "{\"id\":\"%s\"}", field("id"));
    assert(change(d, "{\"on\":false}") == 200);
    IS("on", "false");
    assert(tr_devices_asking(d) == 0);
    assert(check(d, "100.64.0.99") == TR_DEVICE_ALLOWED && check(d, "100.64.0.77") == TR_DEVICE_ALLOWED);
    assert(tr_devices_may(d, "nNEW") && tr_devices_may(d, ""));
    assert(ask(d, "nNEW", body) == 200);
    IS("waiting", "false");
    tr_devices_free(d);
    d = open_list(); /* stays off */
    assert(check(d, "100.64.0.99") == TR_DEVICE_ALLOWED);
    assert(change(d, "{\"on\":true}") == 200);
    IS("allowed", "[2]");
    assert(check(d, "100.64.0.99") == TR_DEVICE_STRANGER && !tr_devices_may(d, "nNEW") && !tr_devices_may(d, ""));
    tr_devices_free(d);
}

static void test_broken_file(void) {
    static const char *const broken[] = {
        "", "{", "[]", "{}", "{\"on\":true}", "{\"on\":1,\"allowed\":[],\"log\":[]}",
        "{\"on\":false,\"allowed\":[{\"id\":\"nPHONE\"}],\"log\":[]}",
        "{\"on\":true,\"allowed\":[{\"id\":\"\",\"name\":\"x\",\"since\":1}],\"log\":[]}",
        "{\"on\":true,\"allowed\":[],\"log\":[{\"at\":1,\"id\":\"n\",\"name\":\"x\",\"what\":\"danced\"}]}",
    };
    for (size_t i = 0; i < sizeof(broken) / sizeof(broken[0]); ++i) {
        start_over();
        write_file(broken[i]);
        tr_devices_t *d = open_list();
        assert(check(d, "100.64.0.10") == TR_DEVICE_STRANGER);
        assert(strcmp(read_file(), broken[i]) == 0); /* left as it is until a person decides */
        assert(list(d, "") == 200);
        IS("on", "true");
        IS("allowed", "[0]");
        if (i % 2) answer(d, "nPHONE", "allow");
        else assert(change(d, "{\"on\":true}") == 200);
        assert(check(d, "100.64.0.10") == (i % 2 ? TR_DEVICE_ALLOWED : TR_DEVICE_STRANGER));
        tr_devices_free(d);
        d = open_list();
        assert(check(d, "100.64.0.10") == (i % 2 ? TR_DEVICE_ALLOWED : TR_DEVICE_STRANGER));
        tr_devices_free(d);
    }
    /* A link instead of the file, and a file that cannot be read */
    start_over();
    assert(symlink("/nowhere", g_path) == 0);
    tr_devices_t *d = open_list();
    assert(check(d, "100.64.0.10") == TR_DEVICE_STRANGER);
    tr_devices_free(d);
    unlink(g_path);
    assert(mkdir(g_path, 0700) == 0);
    d = open_list();
    assert(check(d, "100.64.0.10") == TR_DEVICE_STRANGER);
    /* ... and nothing can be saved there: a yes is taken back, a no stays. */
    assert(ask(d, "nPHONE", "{}") == 200);
    char body[96];
    snprintf(body, sizeof(body), "{\"allow\":\"%s\"}", field("id"));
    assert(change(d, body) == 500);
    assert(check(d, "100.64.0.10") == TR_DEVICE_STRANGER && tr_devices_asking(d) == 1);
    assert(change(d, "{\"on\":false}") == 500);
    assert(check(d, "100.64.0.10") == TR_DEVICE_STRANGER);
    memcpy(body + 2, "refuse", 6);
    snprintf(body + 8, sizeof(body) - 8, "\":\"%s\"}", "0");
    assert(change(d, body) == 404);
    tr_devices_free(d);
    assert(rmdir(g_path) == 0);

    /* Saving fails after the list was fine: removing holds all the same. */
    start_over();
    d = open_list();
    assert(check(d, "100.64.0.11") == TR_DEVICE_ALLOWED);
    assert(unlink(g_path) == 0 && mkdir(g_path, 0700) == 0);
    assert(change(d, "{\"remove\":\"nTABLET\"}") == 500 && strcmp(g_removed, "nTABLET") == 0);
    assert(check(d, "100.64.0.11") == TR_DEVICE_STRANGER);
    tr_devices_free(d);
    assert(rmdir(g_path) == 0);
}

static void test_limits(void) {
    start_over();
    for (size_t i = 0; i < 255; ++i) {
        char id[16], ip[32];
        snprintf(id, sizeof(id), "n%zu", i);
        snprintf(ip, sizeof(ip), "100.64.%zu.%zu", i / 200, i % 200 + 1);
        peer(i, id, "pc", ip);
    }
    tr_devices_t *d = open_list();
    assert(check(d, "100.64.0.1") == TR_DEVICE_ALLOWED);
    answer(d, "nLAST", "allow");
    IS("allowed", "[256]");
    assert(ask(d, "nMORE", "{}") == 200);
    char body[96];
    snprintf(body, sizeof(body), "{\"allow\":\"%s\"}", field("id"));
    assert(change(d, body) == 409);
    IS("error", "Too many devices. Remove one first.");

    for (int i = 0; i < 230; ++i) tr_devices_connected(d, i == 229 ? "n7" : i % 2 ? "n1" : "n0");
    assert(list(d, "") == 200);
    IS("log", "[50]");
    IS("log.0.id", "n7");
    IS("log.0.what", "connected");
    IS("log.1.id", "n0");
    tr_devices_free(d);
    char *text = read_file();
    tr_jv_t *root = tr_json_parse(text, strlen(text));
    assert(tr_jv_len(tr_jv_get(root, "log")) == TR_DEVICES_LOG_MAX);
    assert(strcmp(tr_jv_str(tr_jv_get(tr_jv_at(tr_jv_get(root, "log"), 199), "id"), ""), "n7") == 0);
    assert(tr_jv_i64(tr_jv_get(tr_jv_at(tr_jv_get(root, "log"), 199), "at"), 0) > 1700000000);
    tr_json_free(root);
    d = open_list(); /* the largest list there can be is read again */
    assert(check(d, "100.64.0.1") == TR_DEVICE_ALLOWED);
    tr_devices_free(d);
}

/* The same device again within ten minutes is not news, unless something else happened in between. */
static void test_connected_again(void) {
    static const struct { int ago; const char *what, *id; int entries; } cases[] = {
        {0, "connected", "nPHONE", 1},    {590, "connected", "nPHONE", 1}, {610, "connected", "nPHONE", 2},
        {5, "connected", "nTABLET", 2},   {5, "allowed", "nPHONE", 2},     {-100, "connected", "nPHONE", 2},
    };
    for (size_t i = 0; i < sizeof(cases) / sizeof(cases[0]); ++i) {
        start_over();
        char text[256];
        snprintf(text, sizeof(text), "{\"on\":true,\"allowed\":[{\"id\":\"nPHONE\",\"name\":\"phone\",\"since\":1}],"
                 "\"log\":[{\"at\":%lld,\"id\":\"%s\",\"name\":\"x\",\"what\":\"%s\"}]}",
                 (long long)time(NULL) - cases[i].ago, cases[i].id, cases[i].what);
        write_file(text);
        tr_devices_t *d = open_list();
        tr_devices_connected(d, "nPHONE");
        tr_devices_connected(d, "nPHONE");
        assert(list(d, "") == 200);
        IS("log", cases[i].entries == 1 ? "[1]" : "[2]");
        tr_devices_free(d);
    }
}

static void test_names(void) {
    static const struct { const char *raw, *clean; } names[] = {
        {"my\x1b[31mphone\n\x7f", "nODD"}, /* with these, tr_tailscale.c does not take it for a name */
        {"\xe2\x80\xaegnp\xe2\x80\x8b.exe\xc2\x85", "gnp.exe"}, /* text direction, zero width, C1 */
        {"\xed\x9c\xb4\xeb\x8c\x80\xed\x8f\xb0", "\xed\x9c\xb4\xeb\x8c\x80\xed\x8f\xb0"},
        {"a\xff\xc0\xaf\xed\xa0\x80z", "az"}, /* not UTF-8, too long, half a pair */
        {"\x01\x02", "nODD"},
        {"abcdefghijklmnopqrstuvwxyzabcdefghijklmnopqrstuvwxyzabcdefghijklmnopqrstuvwxyz",
         "abcdefghijklmnopqrstuvwxyzabcdefghijklmnopqrstuvwxyzabcdefghijkl"},
    };
    for (size_t i = 0; i < sizeof(names) / sizeof(names[0]); ++i) {
        start_over();
        peer(2, "nODD", "x", "100.64.0.30");
        g_peers[2].dns[0] = '\0';
        snprintf(g_peers[2].hostname, sizeof(g_peers[2].hostname), "%s", names[i].raw);
        tr_devices_t *d = open_list();
        assert(check(d, "100.64.0.30") == TR_DEVICE_ALLOWED);
        assert(list(d, "") == 200);
        IS("allowed.2.name", names[i].clean);
        /* The name it has now, and the one it had once it is gone. */
        snprintf(g_peers[2].hostname, sizeof(g_peers[2].hostname), "renamed");
        g_now += 60000;
        assert(check(d, "100.64.0.30") == TR_DEVICE_ALLOWED && list(d, "") == 200);
        IS("allowed.2.name", "renamed");
        g_count = 2;
        g_now += 60000;
        assert(check(d, "100.64.0.10") == TR_DEVICE_ALLOWED && list(d, "") == 200);
        IS("allowed.2.name", names[i].clean);
        IS("allowed.2.online", "false");
        tr_devices_free(d);
    }
}

int main(void) {
    alarm(60);
    assert(mkdtemp(g_dir));
    snprintf(g_path, sizeof(g_path), "%s/devices.json", g_dir);
    test_first_start();
    test_ask();
    test_many_questions();
    test_remove();
    test_addresses();
    test_one_reader();
    test_switch();
    test_broken_file();
    test_limits();
    test_connected_again();
    test_names();
    unlink(g_path);
    rmdir(g_dir);
    free(g_json);
    puts("test_devices: PASS");
    return 0;
}
