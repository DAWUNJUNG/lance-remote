#include "cli/tr_cli.h"

#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <strings.h>
#include <time.h>

#include "tr_texts.h"

#define DEVICES_USAGE "Usage: lance-remote devices [allow <number> | refuse <number> | remove <name or id> | on | off]"

/* GET without a body. NULL when it did not work; that has been said then. */
static tr_jv_t *devices_call(const char *body) {
    int status = 0;
    char *resp = NULL;
    size_t len = 0;
    /* The host may be asking Tailscale for its devices right now. */
    tr_cli_http_err_t err = tr_cli_local_http(tr_cli_host_port(), body ? "POST" : "GET", "/api/devices", body, 10000,
                                              &status, &resp, &len);
    tr_jv_t *root = err == TR_CLI_HTTP_OK && status == 200 ? tr_json_parse(resp, len) : NULL;
    if (!tr_jv_is_obj(root)) {
        char text[256] = "";
        tr_cli_extract_error(resp, len, text, sizeof(text));
        tr_cli_fail(err == TR_CLI_HTTP_NOT_RUNNING ? "Lance Remote is not running. Run `lance-remote start`."
                    : text[0] ? text : "Could not read the list of devices.");
        tr_json_free(root);
        root = NULL;
    }
    free(resp);
    return root;
}

static const char *text_of(const tr_jv_t *entry, const char *key) {
    return tr_jv_str(tr_jv_get(entry, key), "?");
}

/* Names go past the translation: `remove` wants to hear them as they are. */
static void print_devices(const tr_jv_t *root) {
    printf(tr_jv_bool(tr_jv_get(root, "on"), true) ? "New devices: wait for a yes\n" : "New devices: connect without asking\n");

    const tr_jv_t *asking = tr_jv_get(root, "asking");
    if (tr_jv_len(asking) > 0) printf("Asking:\n");
    for (size_t i = 0; i < tr_jv_len(asking); ++i) {
        const tr_jv_t *q = tr_jv_at(asking, i);
        printf("  - %s: ", text_of(q, "number"));
        fputs(text_of(q, "name"), stdout);
        fputs("\n", stdout);
    }

    const tr_jv_t *allowed = tr_jv_get(root, "allowed");
    printf(tr_jv_len(allowed) > 0 ? "Allowed:\n" : "Allowed: none\n");
    for (size_t i = 0; i < tr_jv_len(allowed); ++i) {
        const tr_jv_t *a = tr_jv_at(allowed, i);
        fputs("  - ", stdout);
        fputs(text_of(a, "name"), stdout);
        fputs(" (", stdout);
        printf(tr_jv_bool(tr_jv_get(a, "online"), false) ? "online" : "offline");
        printf(", ID %s)\n", text_of(a, "id"));
    }

    const tr_jv_t *log = tr_jv_get(root, "log");
    if (tr_jv_len(log) > 0) printf("Last entries:\n");
    for (size_t i = 0; i < tr_jv_len(log) && i < 10; ++i) {
        const tr_jv_t *e = tr_jv_at(log, i);
        time_t at = (time_t)tr_jv_i64(tr_jv_get(e, "at"), 0);
        struct tm tm;
        char when[32] = "?";
        if (localtime_r(&at, &tm)) strftime(when, sizeof(when), "%Y-%m-%d %H:%M", &tm);
        printf("  - %s, ", when);
        printf("%s", text_of(e, "what"));
        fputs(", ", stdout);
        fputs(text_of(e, "name"), stdout);
        fputs("\n", stdout);
    }
}

/* The id of the one entry that a person means. */
static const char *find_entry(const tr_jv_t *list, const char *key, const char *text, size_t *count) {
    const char *id = NULL;
    *count = 0;
    for (size_t i = 0; i < tr_jv_len(list); ++i) {
        const tr_jv_t *e = tr_jv_at(list, i);
        const char *own = tr_jv_str(tr_jv_get(e, "id"), "");
        if (strcmp(own, text) == 0) {
            *count = 1;
            return own;
        }
        if (strcasecmp(tr_jv_str(tr_jv_get(e, key), ""), text) == 0) {
            id = own;
            ++*count;
        }
    }
    return id;
}

int tr_cli_cmd_devices(int argc, char **argv) {
    const char *action = argc > 0 ? argv[0] : "";
    if (strcmp(action, "--help") == 0 || strcmp(action, "-h") == 0) {
        printf(DEVICES_USAGE "\n");
        return 0;
    }
    const bool on = strcmp(action, "on") == 0, off = strcmp(action, "off") == 0;
    const bool answer = strcmp(action, "allow") == 0 || strcmp(action, "refuse") == 0;
    const bool by_name = answer || strcmp(action, "remove") == 0;
    if (argc != (by_name ? 2 : action[0] ? 1 : 0) || (action[0] && !by_name && !on && !off))
        return tr_cli_fail(DEVICES_USAGE);

    tr_jv_t *root = NULL;
    tr_jb_t jb;
    tr_jb_init(&jb, 128);
    tr_jb_obj_begin(&jb);
    if (by_name) {
        root = devices_call(NULL);
        size_t count = 0;
        const char *id = find_entry(tr_jv_get(root, answer ? "asking" : "allowed"), answer ? "number" : "name", argv[1], &count);
        if (root && count == 1) tr_jb_kv_str(&jb, action, id);
        if (!root || count != 1) {
            char none[96];
            snprintf(none, sizeof(none), "Nobody is asking with the number %s.", argv[1]);
            if (root) tr_cli_fail(answer ? none : count ? "More than one device has this name. Use its ID." : "This device is not in the list.");
            tr_json_free(root);
            free(tr_jb_take(&jb, NULL));
            return 1;
        }
        tr_json_free(root);
    } else {
        tr_jb_kv_bool(&jb, "on", on);
    }
    tr_jb_obj_end(&jb);
    char *body = tr_jb_take(&jb, NULL);
    if (!body) return tr_cli_fail("Out of memory.");
    root = devices_call(action[0] ? body : NULL);
    free(body);
    if (!root) return 1;
    print_devices(root);
    tr_json_free(root);
    return 0;
}
