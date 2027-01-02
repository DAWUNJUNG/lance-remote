#pragma once

#include "tr_tailscale.h"

#include <stdbool.h>
#include <stddef.h>
#include <stdint.h>

/* New devices wait for a yes: the devices that may use this computer, the open questions and the log.
 * Knows nothing of HTTP or sessions; the caller sends the answers and closes what has to be closed. */

#define TR_DEVICE_ID_CAP   128
#define TR_DEVICE_NAME_CAP 257 /* 64 characters of up to 4 bytes */
#define TR_DEVICES_MAX     256
#define TR_DEVICES_LOG_MAX 200

typedef enum {
    TR_DEVICE_UNREADY, /* no list of peers yet, so nobody can be told apart */
    TR_DEVICE_STRANGER,
    TR_DEVICE_ALLOWED,
} tr_device_verdict_t;

typedef struct tr_devices tr_devices_t;

/* Fills *out with the peers of now. False when that did not work. May take seconds. */
typedef bool (*tr_devices_read_fn)(tr_ts_status_t *out, void *userdata);

tr_devices_t *tr_devices_create(const char *path, uint64_t (*now_ms)(void), tr_devices_read_fn read,
                                void *userdata);
void tr_devices_free(tr_devices_t *d);

/* Every list of peers that was read. The first one fills a missing file: nobody is locked out by the update. */
void tr_devices_set_peers(tr_devices_t *d, const tr_ts_status_t *ts);

/* Who is behind this address? May read the list again, so never call it with a lock held.
 * id is empty for an address that no peer has. */
tr_device_verdict_t tr_devices_check(tr_devices_t *d, const char *ip, char id[TR_DEVICE_ID_CAP]);
/* The same for a device that was checked a moment ago: looks nothing up and never waits for Tailscale. */
bool tr_devices_may(tr_devices_t *d, const char *id);

void tr_devices_connected(tr_devices_t *d, const char *id);
/* As it is called now or was called last; empty when nobody knows it. */
void tr_devices_name(tr_devices_t *d, const char *id, char name[TR_DEVICE_NAME_CAP]);
int tr_devices_asking(tr_devices_t *d);

/* POST /api/ask. Returns the HTTP status and the answer (free it). retry_after: seconds, for 429.
 * notify: the name to show in a notification, or empty. */
int tr_devices_ask(tr_devices_t *d, const char *id, const char *body, size_t len, char **json,
                   int *retry_after, char notify[TR_DEVICE_NAME_CAP]);

/* GET and POST /api/devices. here: the device that asks, or "" for this computer. removed: the device
 * whose sessions have to be closed, also when the status says that saving failed. */
int tr_devices_list(tr_devices_t *d, const char *here, char **json);
int tr_devices_change(tr_devices_t *d, const char *here, const char *body, size_t len, char **json,
                      char removed[TR_DEVICE_ID_CAP]);
