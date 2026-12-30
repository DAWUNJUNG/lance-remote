/* Run only inside an isolated xvfb-run fixture; never inject real-desktop input. */
#include "tr_capture.h"
#include "capture/tr_capture_x11_virtual.h"
#include "tr_input_x11.h"
#include <X11/Xatom.h>
#include <X11/Xutil.h>
#include <X11/extensions/Xfixes.h>
#include <assert.h>
#include <dlfcn.h>
#include <math.h>
#include <pthread.h>
#include <signal.h>
#include <stdatomic.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/stat.h>
#include <sys/wait.h>
#include <time.h>
#include <unistd.h>

/* An Xvfb that ends the line with the display number a little later than usual. */
static void check_slow_line_end(void) {
    char dir[] = "/tmp/tr-xvfb-XXXXXX", file[64], fifo[64], path[4096], id[64];
    assert(mkdtemp(dir));
    snprintf(file, sizeof(file), "%s/Xvfb", dir);
    snprintf(fifo, sizeof(fifo), "%s/number", dir);
    const char *before = getenv("PATH");
    snprintf(path, sizeof(path), "%s:%s", dir, before);
    assert(mkfifo(fifo, 0600) == 0);
    FILE *script = fopen(file, "w");
    assert(script);
    fprintf(script, "#!/bin/bash\ntrap '' PIPE\n"
            "{ read -r n <%s; printf %%s \"$n\" >&$2; sleep 0.2; echo >&$2 || kill -9 $$; } 2>/dev/null &\n"
            "PATH='%s' exec Xvfb -displayfd 8 \"${@:3}\" 8>%s\n", fifo, before, fifo);
    assert(fclose(script) == 0 && chmod(file, 0700) == 0);
    char *old_path = strdup(before);
    setenv("PATH", path, 1);
    assert(tr_capture_ensure_headless(800, 600, 30, 1, id, sizeof(id), NULL) == 0);
    usleep(300000);
    assert(waitpid((pid_t)atol(id + strlen("tailremote-xvfb-")), NULL, WNOHANG) == 0); /* still runs */
    assert(tr_capture_remove_headless(id) == 0);
    setenv("PATH", old_path, 1);
    free(old_path);
    unlink(file); unlink(fifo); rmdir(dir);
}

static atomic_int frames;
static char threaded_id[64];
static void *create_from_request_thread(void *unused) {
    (void)unused;
    bool created = false;
    assert(tr_capture_ensure_headless(800, 600, 30, 1, threaded_id, sizeof(threaded_id), &created) == 0);
    assert(created);
    return NULL;
}
static void frame(const tr_frame_t *f, void *unused) {
    (void)unused;
    assert(f->width == 800 && f->height == 600);
    assert(f->shm_data && !f->is_dmabuf);
    atomic_fetch_add(&frames, 1);
}

static bool property_window(Display *d, Window window, const char *name) {
    Atom type;
    int format;
    unsigned long n, after;
    unsigned char *data = NULL;
    assert(XGetWindowProperty(d, window, XInternAtom(d, name, False), 0, 1,
                            False, XA_WINDOW, &type, &format, &n, &after, &data) == Success);
    bool present = n && data;
    if (data) XFree(data);
    return present;
}

/* The first window of the desktop, or None as soon as there is none */
static Window first_client(Display *d, bool wanted) {
    Window found = None;
    for (int i = 0; i < 400; ++i, usleep(20000)) {
        Atom type;
        int format;
        unsigned long n = 0, after;
        unsigned char *data = NULL;
        XGetWindowProperty(d, DefaultRootWindow(d), XInternAtom(d, "_NET_CLIENT_LIST", False), 0, 1, False, XA_WINDOW,
                           &type, &format, &n, &after, &data);
        found = n ? *(Window *)data : None;
        if (data) XFree(data);
        if ((found != None) == wanted) break;
    }
    return found;
}

/* Paints while the capture waits for the cursor, so that its reply brings the damage event along. */
static Display *painter;
static Window painted;
static atomic_llong painted_us, seen_us;
static long long now_us(void) {
    struct timespec ts;
    clock_gettime(CLOCK_MONOTONIC, &ts);
    return ts.tv_sec * 1000000ll + ts.tv_nsec / 1000;
}
XFixesCursorImage *XFixesGetCursorImage(Display *d) {
    static XFixesCursorImage *(*real)(Display *);
    static unsigned long colour;
    if (!real) *(void **)&real = dlsym(RTLD_NEXT, "XFixesGetCursorImage");
    if (painter && !atomic_load(&painted_us)) {
        XSetWindowBackground(painter, painted, colour += 0x203040);
        XClearWindow(painter, painted);
        XSync(painter, False);
        atomic_store(&painted_us, now_us());
    }
    return real(d);
}
static void latency_frame(const tr_frame_t *f, void *unused) {
    (void)f; (void)unused;
    if (atomic_load(&painted_us) && !atomic_load(&seen_us)) atomic_store(&seen_us, now_us());
}
static void check_frame_latency(const char *id) {
    Display *d = tr_x11_open_display(id);
    painted = XCreateSimpleWindow(d, DefaultRootWindow(d), 10, 10, 100, 100, 0, 0, 0);
    XMapRaised(d, painted);
    XSync(d, False);
    tr_capture_t *capture = tr_capture_create(id, 30, latency_frame, NULL);
    assert(capture);
    tr_capture_set_show_cursor(capture, false);
    assert(tr_capture_start(capture) == 0);
    usleep(500000);
    painter = d;
    long long best = 1000000;
    for (int i = 0; i < 10; ++i) {
        atomic_store(&seen_us, 0);
        atomic_store(&painted_us, 0);
        for (int j = 0; j < 1000 && !atomic_load(&seen_us); ++j) usleep(1000);
        assert(atomic_load(&seen_us));
        long long us = atomic_load(&seen_us) - atomic_load(&painted_us);
        if (us < best) best = us;
    }
    painter = NULL;
    tr_capture_destroy(capture);
    XDestroyWindow(d, painted);
    tr_x11_close_display(d);
    printf("changed picture sent after %lld us\n", best);
    assert(best < 25000); /* not only with the next look at the cursor, 50 ms later */
}

static void check_main_unchanged(Display *main, int w, int h, int x, int y) {
    XWindowAttributes attr;
    assert(XGetWindowAttributes(main, DefaultRootWindow(main), &attr));
    assert(attr.width == w && attr.height == h);
    Window root, child;
    int rx, ry, wx, wy;
    unsigned mask;
    assert(XQueryPointer(main, DefaultRootWindow(main), &root, &child, &rx, &ry, &wx, &wy, &mask));
    assert(rx == x && ry == y);
}

int main(int argc, char **argv) {
    assert(argc == 2 && strcmp(argv[1], "--fixture") == 0);
    setenv("TAILREMOTE_BACKEND", "x11", 1);
    assert(XInitThreads());
    Display *main = XOpenDisplay(NULL);
    assert(main);
    int w = DisplayWidth(main, DefaultScreen(main)), h = DisplayHeight(main, DefaultScreen(main));
    Window root, child;
    int x, y, wx, wy;
    unsigned mask;
    assert(XQueryPointer(main, DefaultRootWindow(main), &root, &child, &x, &y, &wx, &wy, &mask));
    int main_x = x, main_y = y;
    assert(tr_capture_x11_virtual_available());
    char id[64], resized[64], same[64];
    assert(tr_capture_ensure_headless(0, 600, 30, 1, id, sizeof(id), NULL) == -1);
    assert(tr_capture_ensure_headless(800, 600, 30, NAN, id, sizeof(id), NULL) == -1);
    assert(tr_capture_ensure_headless(800, 600, 30, 1, id, 1, NULL) == -1);
    pthread_t request_thread;
    assert(pthread_create(&request_thread, NULL, create_from_request_thread, NULL) == 0);
    assert(pthread_join(request_thread, NULL) == 0);
    snprintf(id, sizeof(id), "%s", threaded_id);
    /* HTTP request threads are short-lived. Their exit must not kill the server. */
    usleep(100000);
    Display *after_request = tr_x11_open_display(id);
    assert(after_request);
    XSync(after_request, False);
    tr_x11_close_display(after_request);
    assert(tr_x11_virtual_id(id));
    bool recreated = true;
    assert(tr_capture_ensure_headless(800, 600, 30, 1, same, sizeof(same), &recreated) == 0);
    assert(!recreated && strcmp(id, same) == 0);

    tr_display_t displays[16];
    int n = tr_capture_list_displays(displays, 16), found = 0;
    for (int i = 0; i < n; ++i) if (strcmp(displays[i].id, id) == 0) {
        assert(displays[i].headless && displays[i].width == 800 && displays[i].height == 600);
        ++found;
    }
    assert(found == 1);
    assert(tr_x11_open_display("tailremote-xvfb-unowned") == NULL);
    tr_input_x11_t *invalid_input = tr_input_x11_create("tailremote-xvfb-unowned");
    assert(invalid_input); /* A non-NULL inert object prevents host-input fallback. */
    tr_input_x11_move(invalid_input, 0, 0);
    tr_input_x11_button(invalid_input, 0, true);
    tr_input_x11_key(invalid_input, 30, true, 0);
    tr_input_x11_wheel(invalid_input, 0, 40);
    tr_input_x11_release_all(invalid_input);
    tr_input_x11_destroy(invalid_input);
    check_main_unchanged(main, w, h, main_x, main_y);
    assert(tr_capture_remove_headless(displays[0].id) == -1);
    Display *d = tr_x11_open_display(id);
    assert(d);
    char virtual_name[32], auth_file[160];
    assert(tr_x11_display_environment(d, virtual_name, sizeof(virtual_name), auth_file, sizeof(auth_file)) == 0);
    struct stat auth_stat;
    assert(stat(auth_file, &auth_stat) == 0 && (auth_stat.st_mode & 0777) == 0600);
    assert(auth_stat.st_uid == getuid());
    char directory[160];
    snprintf(directory, sizeof(directory), "%s", auth_file);
    *strrchr(directory, '/') = '\0';
    assert(stat(directory, &auth_stat) == 0 && (auth_stat.st_mode & 0777) == 0700);
    const char *mime_type = "text/plain;charset=utf-8";
    assert(tr_clipboard_write(mime_type, (const uint8_t *)"fixture-main", 12) == 0);
    assert(tr_clipboard_write_for_display(id, mime_type, (const uint8_t *)"virtual-only", 12) == 0);
    char mime[128] = {0};
    uint8_t *clip = NULL;
    size_t clip_len = 0;
    assert(tr_clipboard_read_for_display(id, mime, sizeof(mime), &clip, &clip_len) == 0);
    assert(clip_len == 12 && !memcmp(clip, "virtual-only", 12));
    free(clip);
    assert(tr_clipboard_read(mime, sizeof(mime), &clip, &clip_len) == 0);
    assert(clip_len == 12 && !memcmp(clip, "fixture-main", 12));
    free(clip);
    assert(tr_clipboard_write_html_for_display(id, "<i>Virtual</i>", 14, "Virtual", 7) == 0);
    usleep(30000);
    mime[0] = '\0';
    clip = NULL;
    clip_len = 0;
    assert(tr_clipboard_read_for_display(id, mime, sizeof(mime), &clip, &clip_len) == 0);
    assert(clip_len == 7 && !memcmp(clip, "Virtual", 7));
    free(clip);
    snprintf(mime, sizeof(mime), "text/html");
    clip = NULL;
    clip_len = 0;
    assert(tr_clipboard_read_for_display(id, mime, sizeof(mime), &clip, &clip_len) == 0);
    assert(clip_len == 14 && !memcmp(clip, "<i>Virtual</i>", 14));
    free(clip);
    assert(tr_clipboard_read(mime, sizeof(mime), &clip, &clip_len) == 0);
    assert(clip_len == 12 && !memcmp(clip, "fixture-main", 12));
    free(clip);
    assert(tr_clipboard_write_for_display("tailremote-xvfb-unowned", mime_type,
                                         (const uint8_t *)"forbidden", 9) == -1);
    assert(tr_clipboard_read(mime, sizeof(mime), &clip, &clip_len) == 0);
    assert(clip_len == 12 && !memcmp(clip, "fixture-main", 12));
    free(clip);
    int number = atoi(DisplayString(d) + 1);
    /* The automatic number allocator must not collide with the fixture. */
    assert(strcmp(DisplayString(d), DisplayString(main)) != 0);
    for (int i = 0; i < 400 && !property_window(d, DefaultRootWindow(d), "_NET_SUPPORTING_WM_CHECK"); ++i)
        usleep(20000);
    assert(property_window(d, DefaultRootWindow(d), "_NET_SUPPORTING_WM_CHECK"));
    for (int i = 0; i < 400 && !property_window(d, DefaultRootWindow(d), "_NET_CLIENT_LIST"); ++i)
        usleep(20000);
    assert(property_window(d, DefaultRootWindow(d), "_NET_CLIENT_LIST"));
    unsigned count = 0;
    Window *children = NULL;
    assert(XQueryTree(d, DefaultRootWindow(d), &root, &child, &children, &count));
    assert(count > 0); /* WM and a usable xterm, not a blank framebuffer. */
    if (children) XFree(children);

    /* A new client with no cookie must not be allowed onto the virtual server. */
    pid_t unauthorized = fork();
    assert(unauthorized >= 0);
    if (!unauthorized) {
        char name[32];
        snprintf(name, sizeof(name), ":%d", number);
        setenv("XAUTHORITY", "/dev/null", 1);
        XSetAuthorization(NULL, 0, NULL, 0);
        Display *forbidden = XOpenDisplay(name);
        if (forbidden) XCloseDisplay(forbidden);
        _exit(forbidden ? 1 : 0);
    }
    int status;
    assert(waitpid(unauthorized, &status, 0) == unauthorized && WIFEXITED(status) && WEXITSTATUS(status) == 0);

    tr_capture_t *capture = tr_capture_create(id, 15, frame, NULL);
    assert(capture && tr_capture_start(capture) == 0);
    tr_input_x11_t *input = tr_input_x11_create(id);
    assert(input);
    tr_input_x11_move(input, .25, .75);
    XSync(d, False);
    assert(XQueryPointer(d, DefaultRootWindow(d), &root, &child, &wx, &wy, &x, &y, &mask));
    assert(abs(wx - 200) <= 1 && abs(wy - 449) <= 1);
    tr_input_x11_button(input, 0, true);
    tr_input_x11_release_all(input);
    Window probe = XCreateSimpleWindow(d, root, 10, 10, 100, 100, 0, 0, 0);
    XMapRaised(d, probe);
    XSync(d, False);
    for (int i = 0; i < 100 && atomic_load(&frames) < 3; ++i) {
        if (i % 5 == 0) {
            XSetWindowBackground(d, probe, 0x102030UL + (unsigned long)i * 0x010203UL);
            XClearWindow(d, probe);
            XSync(d, False);
        }
        usleep(20000);
    }
    assert(atomic_load(&frames) >= 3);
    XDestroyWindow(d, probe);
    XSync(d, False);
    /* An error nobody waits for: another program closed its window. */
    XMoveWindow(d, 0x1ffffff0, 1, 1);
    XSync(d, False);
    /* Live clients must survive an accidental delete/resize request. */
    assert(tr_capture_remove_headless(id) == -1);
    assert(tr_capture_ensure_headless(1024, 768, 30, 1, resized, sizeof(resized), NULL) == -1);
    tr_input_x11_set_output(input, displays[0].id);
    tr_input_x11_set_output(input, "tailremote-xvfb-unowned");
    tr_input_x11_move(input, 0, 0);
    tr_input_x11_button(input, 0, true);
    tr_input_x11_key(input, 30, true, 0);
    tr_input_x11_wheel(input, 0, 40);
    check_main_unchanged(main, w, h, main_x, main_y);
    tr_input_x11_set_output(input, id);
    tr_input_x11_destroy(input);
    tr_capture_destroy(capture);
    tr_x11_close_display(d);
    check_main_unchanged(main, w, h, main_x, main_y);

    assert(tr_capture_ensure_headless(1024, 768, 30, 1, resized, sizeof(resized), NULL) == 0);
    assert(strcmp(id, resized) != 0);
    assert(access(auth_file, F_OK) != 0 && access(directory, F_OK) != 0);
    assert(tr_x11_open_display(id) == NULL);
    assert(tr_capture_remove_headless(id) == -1);
    d = tr_x11_open_display(resized);
    assert(d && DisplayWidth(d, DefaultScreen(d)) == 1024 && DisplayHeight(d, DefaultScreen(d)) == 768);
    tr_x11_close_display(d);
    assert(tr_capture_remove_headless(resized) == 0);
    assert(tr_capture_remove_headless(resized) == -1);
    assert(tr_x11_virtual_list(displays, 16) == 0);
    /* Its only terminal closed, the X server killed: the desktop stays usable. */
    assert(tr_capture_ensure_headless(800, 600, 30, 1, id, sizeof(id), NULL) == 0);
    d = tr_x11_open_display(id);
    assert(d);
    XKillClient(d, first_client(d, true));
    assert(first_client(d, false) == None && first_client(d, true) != None);
    check_frame_latency(id);
    assert(kill((pid_t)atol(id + strlen("tailremote-xvfb-")), SIGKILL) == 0);
    usleep(100000);
    Display *again = tr_x11_open_display(id);
    assert(again && first_client(again, true) != None);
    assert(tr_x11_virtual_list(displays, 16) == 1 && strcmp(displays[0].id, id) == 0);
    tr_x11_close_display(d);
    assert(tr_capture_remove_headless(id) == -1); /* only the new connection counts */
    tr_x11_close_display(again);
    assert(tr_capture_remove_headless(id) == 0);
    /* Process exit must reap its owned children even without an explicit delete. */
    int pipefd[2];
    assert(pipe(pipefd) == 0);
    pid_t exiting = fork();
    assert(exiting >= 0);
    if (!exiting) {
        close(pipefd[0]);
        char child_id[64];
        assert(tr_capture_ensure_headless(800, 600, 30, 1, child_id, sizeof(child_id), NULL) == 0);
        Display *owned = tr_x11_open_display(child_id);
        assert(owned);
        int display_number = atoi(DisplayString(owned) + 1);
        tr_x11_close_display(owned);
        assert(write(pipefd[1], &display_number, sizeof(display_number)) == sizeof(display_number));
        close(pipefd[1]);
        exit(0);
    }
    close(pipefd[1]);
    int exited_display = -1;
    assert(read(pipefd[0], &exited_display, sizeof(exited_display)) == sizeof(exited_display));
    close(pipefd[0]);
    assert(waitpid(exiting, &status, 0) == exiting && WIFEXITED(status) && WEXITSTATUS(status) == 0);
    char socket_path[64];
    snprintf(socket_path, sizeof(socket_path), "/tmp/.X11-unix/X%d", exited_display);
    assert(access(socket_path, F_OK) != 0);
    check_main_unchanged(main, w, h, main_x, main_y);
    XCloseDisplay(main);
    /* No X server at all, as before anybody logs in: the virtual desktop is the only display. */
    unsetenv("DISPLAY");
    assert(tr_capture_list_displays(displays, 16) <= 0);
    assert(tr_capture_ensure_headless(800, 600, 30, 1, id, sizeof(id), NULL) == 0);
    assert(tr_capture_list_displays(displays, 16) == 1 && strcmp(displays[0].id, id) == 0);
    assert(tr_capture_remove_headless(id) == 0);
    check_slow_line_end();
    puts("test_virtual_x11: create/list/auth/WM/capture/input/clipboard/busy/resize/delete/isolation passed");
}
