#ifndef _GNU_SOURCE
#define _GNU_SOURCE
#endif
#include "tr_x11_clipboard_watch.h"

#include "../capture/tr_capture_x11_virtual.h"
#include "tr_input.h"

#include <X11/Xatom.h>
#include <X11/extensions/Xfixes.h>
#include <errno.h>
#include <poll.h>
#include <pthread.h>
#include <stdatomic.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/eventfd.h>
#include <unistd.h>

struct tr_x11_clipboard_watch {
    Display *display;
    char display_id[64];
    int wake_fd;
    pthread_t thread;
    atomic_bool stop;
    Atom clipboard;
    int fixes_event_base;
    tr_x11_clipboard_changed_cb callback;
    tr_x11_clipboard_should_publish_cb should_publish;
    void *userdata;
};

static uint64_t text_hash(const uint8_t *data, size_t len) {
    uint64_t h = 1469598103934665603ULL;
    for (size_t i = 0; i < len; ++i) {
        h ^= data[i];
        h *= 1099511628211ULL;
    }
    return h;
}

static void publish_selection(tr_x11_clipboard_watch_t *watch, char last_mime[128],
                              uint64_t *last_hash, size_t *last_len) {
    if (watch->should_publish && !watch->should_publish(watch->userdata)) return;
    char mime[128];
    snprintf(mime, sizeof(mime), "text/uri-list");
    uint8_t *data = NULL;
    size_t len = 0;
    int read_rc = watch->display_id[0]
        ? tr_clipboard_read_for_display(watch->display_id, mime, sizeof(mime), &data, &len)
        : tr_clipboard_read(mime, sizeof(mime), &data, &len);
    if (read_rc != 0 || !data) {
        free(data);
        return;
    }
    const bool text_mime = strncmp(mime, "text/", 5) == 0 || strcmp(mime, "UTF8_STRING") == 0;
    const bool image_mime = strcmp(mime, "image/png") == 0;
    if ((!text_mime && !image_mime) || len == 0 || len > 16u * 1024u * 1024u) {
        free(data);
        return;
    }
    uint64_t hash = text_hash(data, len);
    if (strcmp(mime, last_mime) != 0 || hash != *last_hash || len != *last_len) {
        snprintf(last_mime, 128, "%s", mime);
        *last_hash = hash;
        *last_len = len;
        watch->callback(mime, data, len, watch->userdata);
    }
    free(data);
}

static void *watch_thread(void *arg) {
    tr_x11_clipboard_watch_t *watch = (tr_x11_clipboard_watch_t *)arg;
    char last_mime[128] = {0};
    uint64_t last_hash = 0;
    size_t last_len = 0;
    const int fd = ConnectionNumber(watch->display);
    while (!atomic_load(&watch->stop)) {
        struct pollfd pfds[2] = {
            { .fd = fd, .events = POLLIN },
            { .fd = watch->wake_fd, .events = POLLIN },
        };
        int rc = poll(pfds, watch->wake_fd >= 0 ? 2 : 1, 500);
        if (rc < 0) {
            if (errno == EINTR) continue;
            break;
        }
        if (rc == 0) continue;
        if (watch->wake_fd >= 0 && (pfds[1].revents & POLLIN)) {
            uint64_t val = 0;
            ssize_t ignored = read(watch->wake_fd, &val, sizeof(val));
            (void)ignored;
            if (atomic_load(&watch->stop)) break;
        }
        if (pfds[0].revents & (POLLERR | POLLHUP | POLLNVAL)) break;
        if (!(pfds[0].revents & POLLIN)) continue;

        while (XPending(watch->display) > 0) {
            XEvent event;
            XNextEvent(watch->display, &event);
            if (event.type != watch->fixes_event_base + XFixesSelectionNotify) continue;
            XFixesSelectionNotifyEvent *selection = (XFixesSelectionNotifyEvent *)&event;
            if (selection->selection != watch->clipboard || selection->owner == None) continue;
            publish_selection(watch, last_mime, &last_hash, &last_len);
        }
    }
    return NULL;
}

tr_x11_clipboard_watch_t *tr_x11_clipboard_watch_start_for_display(
    const char *display_id,
    tr_x11_clipboard_changed_cb callback,
    tr_x11_clipboard_should_publish_cb should_publish,
    void *userdata) {
    if (!callback) return NULL;
    const char *target = (display_id && display_id[0]) ? display_id : NULL;
    Display *display = tr_x11_open_display(target);
    if (!display) return NULL;

    int fixes_error_base = 0;
    int fixes_event_base = 0;
    if (!XFixesQueryExtension(display, &fixes_event_base, &fixes_error_base)) {
        tr_x11_close_display(display);
        return NULL;
    }

    tr_x11_clipboard_watch_t *watch = calloc(1, sizeof(*watch));
    if (!watch) {
        tr_x11_close_display(display);
        return NULL;
    }
    watch->display = display;
    if (target) snprintf(watch->display_id, sizeof(watch->display_id), "%s", target);
    watch->wake_fd = eventfd(0, EFD_NONBLOCK | EFD_CLOEXEC);
    watch->fixes_event_base = fixes_event_base;
    watch->clipboard = XInternAtom(display, "CLIPBOARD", False);
    watch->callback = callback;
    watch->should_publish = should_publish;
    watch->userdata = userdata;
    atomic_init(&watch->stop, false);

    XFixesSelectSelectionInput(display, DefaultRootWindow(display), watch->clipboard,
                               XFixesSetSelectionOwnerNotifyMask);
    XFlush(display);
    if (pthread_create(&watch->thread, NULL, watch_thread, watch) != 0) {
        if (watch->wake_fd >= 0) close(watch->wake_fd);
        tr_x11_close_display(display);
        free(watch);
        return NULL;
    }
    return watch;
}

tr_x11_clipboard_watch_t *tr_x11_clipboard_watch_start(tr_x11_clipboard_changed_cb callback,
                                                       tr_x11_clipboard_should_publish_cb should_publish,
                                                       void *userdata) {
    return tr_x11_clipboard_watch_start_for_display(NULL, callback, should_publish, userdata);
}

void tr_x11_clipboard_watch_stop(tr_x11_clipboard_watch_t *watch) {
    if (!watch) return;
    atomic_store(&watch->stop, true);
    if (watch->wake_fd >= 0) {
        uint64_t one = 1;
        ssize_t ignored = write(watch->wake_fd, &one, sizeof(one));
        (void)ignored;
    }
    pthread_join(watch->thread, NULL);
    if (watch->wake_fd >= 0) close(watch->wake_fd);
    tr_x11_close_display(watch->display);
    free(watch);
}
