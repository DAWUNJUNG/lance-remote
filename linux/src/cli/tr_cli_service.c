#include "cli/tr_cli.h"
#include "host/tr_update.h"
#include "tr_proc.h"

#include <ctype.h>
#include <dirent.h>
#include <errno.h>
#include <fcntl.h>
#include <grp.h>
#include <limits.h>
#include <pwd.h>
#include <signal.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/file.h>
#include <sys/stat.h>
#include <sys/statvfs.h>
#include <sys/wait.h>
#include <time.h>
#include <unistd.h>

#include "tr_texts.h"

#ifndef TAILREMOTE_VERSION
#define TAILREMOTE_VERSION "2.0.0"
#endif

static const char *const k_service_name = "lance-version-host.service";

static void sleep_ms(int ms) {
    struct timespec ts = { ms / 1000, (long)(ms % 1000) * 1000000L };
    nanosleep(&ts, NULL);
}

static void trim_trailing_ws(char *s) {
    if (!s) return;
    size_t len = strlen(s);
    while (len > 0 && isspace((unsigned char)s[len - 1])) {
        s[--len] = '\0';
    }
}

static bool status_is_ready(const tr_jv_t *status) {
    if (!status) return false;
    const char *url = tr_jv_str(tr_jv_get(status, "url"), "");
    const char *net_err = tr_jv_str(tr_jv_get(status, "networkError"), "");
    if (url[0] || net_err[0]) return true;
    const tr_jv_t *direct = tr_jv_get(status, "direct");
    return tr_jv_bool(tr_jv_get(direct, "enabled"), false);
}

int tr_cli_cmd_start(int argc, char **argv) {
    uint16_t port = tr_cli_host_port();
    for (int i = 0; i < argc; ++i) {
        if (strcmp(argv[i], "--help") == 0 || strcmp(argv[i], "-h") == 0) {
            printf("Usage: lance-version start\n");
            return 0;
        }
        char msg[160];
        snprintf(msg, sizeof(msg), "Unknown option: %s", argv[i]);
        return tr_cli_fail(msg);
    }

    tr_jv_t *existing = tr_cli_fetch_status(port, NULL);
    if (existing) {
        tr_cli_print_status_summary(existing);
        tr_json_free(existing);
        return 0;
    }

    if (!tr_proc_find_in_path("systemctl")) {
        return tr_cli_fail("systemctl is not available. Start the host directly with `lance-version up`.");
    }

    const char *sd_argv[] = { "systemctl", "--user", "start", k_service_name, NULL };
    char *sd_out = NULL;
    int sd_rc = -1;
    int cap_rc = tr_proc_capture(sd_argv, 10000, 4096, true, &sd_out, NULL, &sd_rc);
    if (cap_rc != 0 || sd_rc != 0) {
        trim_trailing_ws(sd_out);
        char msg[384];
        if (sd_out && sd_out[0]) {
            snprintf(msg, sizeof(msg), "Could not start %s: %s", k_service_name, sd_out);
        } else {
            snprintf(msg, sizeof(msg), "Could not start %s.", k_service_name);
        }
        free(sd_out);
        return tr_cli_fail(msg);
    }
    free(sd_out);

    tr_jv_t *last_status = NULL;
    for (int i = 0; i < 60; ++i) {
        tr_jv_t *st = tr_cli_fetch_status(port, NULL);
        if (st) {
            tr_json_free(last_status);
            last_status = st;
            if (status_is_ready(st)) {
                tr_cli_print_status_summary(st);
                tr_json_free(last_status);
                return 0;
            }
        }
        sleep_ms(250);
    }

    if (last_status) {
        tr_cli_print_status_summary(last_status);
        tr_json_free(last_status);
        return 0;
    }

    char msg[128];
    snprintf(msg, sizeof(msg), "Timed out waiting for Lance Version host on 127.0.0.1:%u.", (unsigned)port);
    return tr_cli_fail(msg);
}

static bool systemd_service_is_active(void) {
    if (!tr_proc_find_in_path("systemctl")) return false;
    const char *argv[] = { "systemctl", "--user", "is-active", k_service_name, NULL };
    char *out = NULL;
    int rc = -1;
    int cap_rc = tr_proc_capture(argv, 3000, 256, false, &out, NULL, &rc);
    if (cap_rc != 0 || !out) {
        free(out);
        return false;
    }
    trim_trailing_ws(out);
    bool active = (rc == 0) ||
                  strcmp(out, "active") == 0 ||
                  strcmp(out, "activating") == 0 ||
                  strcmp(out, "reloading") == 0;
    free(out);
    return active;
}

static bool pid_matches_tailremote_exe(int pid_num, const struct stat *self_exe_st,
                                       bool has_self_exe) {
    char exe_path[96];
    snprintf(exe_path, sizeof(exe_path), "/proc/%d/exe", pid_num);

    struct stat pid_exe_st;
    if (has_self_exe && stat(exe_path, &pid_exe_st) == 0 &&
        pid_exe_st.st_dev == self_exe_st->st_dev &&
        pid_exe_st.st_ino == self_exe_st->st_ino) {
        return true;
    }

    char link_buf[PATH_MAX];
    ssize_t rlen = readlink(exe_path, link_buf, sizeof(link_buf) - 1);
    if (rlen <= 0) return false;
    link_buf[rlen] = '\0';

    const char *slash = strrchr(link_buf, '/');
    const char *base = slash ? slash + 1 : link_buf;
    return strcmp(base, "lance-version") == 0 ||
           strcmp(base, "lance-version (deleted)") == 0;
}

static bool proc_has_wayland_display(int pid_num) {
    char env_path[96];
    snprintf(env_path, sizeof(env_path), "/proc/%d/environ", pid_num);
    int fd = open(env_path, O_RDONLY | O_CLOEXEC);
    if (fd < 0) return true;

    char buf[4096];
    char entry[32];
    size_t elen = 0;
    bool has_wl = false;

    for (;;) {
        ssize_t n = read(fd, buf, sizeof(buf));
        if (n < 0) {
            if (errno == EINTR) continue;
            has_wl = true;
            break;
        }
        if (n == 0) break;
        for (ssize_t i = 0; i < n; ++i) {
            if (buf[i] == '\0') {
                if (elen >= 17 && strncmp(entry, "WAYLAND_DISPLAY=", 16) == 0) {
                    has_wl = true;
                    break;
                }
                elen = 0;
            } else if (elen < sizeof(entry) - 1) {
                entry[elen++] = buf[i];
            }
        }
        if (has_wl) break;
    }
    if (!has_wl && elen >= 17 && strncmp(entry, "WAYLAND_DISPLAY=", 16) == 0) {
        has_wl = true;
    }
    close(fd);
    return has_wl;
}

static bool match_tailremote_host_cmdline(int pid_num, const char *buf, size_t len,
                                          uint16_t target_port) {
    const char *argv[64];
    size_t argc = 0;
    size_t pos = 0;
    while (pos < len && argc < 64) {
        argv[argc++] = buf + pos;
        const char *nul = (const char *)memchr(buf + pos, '\0', len - pos);
        if (!nul) break;
        pos = (size_t)(nul - buf) + 1;
    }
    if (argc < 1) return false;

    if (argc == 1) {
        return target_port == 7442 && !proc_has_wayland_display(pid_num);
    }

    if (strcmp(argv[1], "up") != 0) return false;

    uint16_t proc_port = 7442;
    for (size_t i = 2; i + 1 < argc; ++i) {
        if (strcmp(argv[i], "--port") == 0) {
            int p = 0;
            if (tr_cli_parse_int_strict(argv[i + 1], &p) && p > 0 && p <= 65535) {
                proc_port = (uint16_t)p;
            }
            ++i;
        }
    }
    return proc_port == target_port;
}

static bool stop_running_up_instances(uint16_t target_port) {
    DIR *dir = opendir("/proc");
    if (!dir) return false;

    pid_t self_pid = getpid();
    uid_t my_uid = geteuid();
    struct stat self_exe_st;
    bool has_self_exe = (stat("/proc/self/exe", &self_exe_st) == 0);
    pid_t pids[32];
    size_t pid_count = 0;

    struct dirent *ent;
    while ((ent = readdir(dir)) != NULL && pid_count < 32) {
        int pid_num = 0;
        if (!tr_cli_parse_int_strict(ent->d_name, &pid_num) || pid_num <= 1) continue;
        pid_t pid = (pid_t)pid_num;
        if (pid == self_pid) continue;

        char pdir[64];
        snprintf(pdir, sizeof(pdir), "/proc/%d", pid_num);
        struct stat st;
        if (stat(pdir, &st) != 0 || st.st_uid != my_uid) continue;

        if (!pid_matches_tailremote_exe(pid_num, &self_exe_st, has_self_exe)) continue;

        char cmd_path[96];
        snprintf(cmd_path, sizeof(cmd_path), "/proc/%d/cmdline", pid_num);
        int fd = open(cmd_path, O_RDONLY | O_CLOEXEC);
        if (fd < 0) continue;

        char buf[4096];
        ssize_t n = read(fd, buf, sizeof(buf) - 1);
        close(fd);
        if (n <= 0) continue;
        buf[n] = '\0';

        if (match_tailremote_host_cmdline(pid_num, buf, (size_t)n, target_port)) {
            if (kill(pid, SIGTERM) == 0) {
                pids[pid_count++] = pid;
            }
        }
    }
    closedir(dir);

    if (pid_count == 0) return false;

    for (int wait_i = 0; wait_i < 100; ++wait_i) {
        bool any_alive = false;
        for (size_t i = 0; i < pid_count; ++i) {
            if (kill(pids[i], 0) == 0 || errno != ESRCH) {
                any_alive = true;
                break;
            }
        }
        if (!any_alive) break;
        sleep_ms(50);
    }
    return true;
}

int tr_cli_cmd_stop(int argc, char **argv) {
    uint16_t port = tr_cli_host_port();
    for (int i = 0; i < argc; ++i) {
        if (strcmp(argv[i], "--help") == 0 || strcmp(argv[i], "-h") == 0) {
            printf("Usage: lance-version stop [--port <N>]\n");
            return 0;
        }
        if (strcmp(argv[i], "--port") == 0) {
            int p = 0;
            if (i + 1 >= argc || !tr_cli_parse_int_strict(argv[++i], &p) || p <= 0 || p > 65535) {
                return tr_cli_fail("Invalid --port value.");
            }
            port = (uint16_t)p;
            continue;
        }
        char msg[160];
        snprintf(msg, sizeof(msg), "Unknown option: %s", argv[i]);
        return tr_cli_fail(msg);
    }

    bool stopped = false;
    if (systemd_service_is_active()) {
        const char *sd_argv[] = { "systemctl", "--user", "stop", k_service_name, NULL };
        char *sd_out = NULL;
        int sd_rc = -1;
        int cap_rc = tr_proc_capture(sd_argv, 10000, 4096, true, &sd_out, NULL, &sd_rc);
        if (cap_rc != 0 || sd_rc != 0) {
            trim_trailing_ws(sd_out);
            char msg[384];
            if (sd_out && sd_out[0]) {
                snprintf(msg, sizeof(msg), "Could not stop %s: %s", k_service_name, sd_out);
            } else {
                snprintf(msg, sizeof(msg), "Could not stop %s.", k_service_name);
            }
            free(sd_out);
            return tr_cli_fail(msg);
        }
        free(sd_out);
        stopped = true;
    }

    if (stop_running_up_instances(port)) {
        stopped = true;
    }

    printf("%s\n", stopped ? "Stopped Lance Version." : "Lance Version is not running.");
    return 0;
}

static int run_shell_command_sync(const char *cmd) {
    pid_t pid = fork();
    if (pid < 0) return -1;
    if (pid == 0) {
        execl("/bin/sh", "sh", "-c", cmd, (char *)NULL);
        _exit(127);
    }
    int status = 0;
    while (waitpid(pid, &status, 0) < 0) {
        if (errno == EINTR) continue;
        return -1;
    }
    if (WIFEXITED(status)) return WEXITSTATUS(status);
    return 1;
}

enum { HOST_IDLE, HOST_BUSY, HOST_ASKS, HOST_SILENT, HOST_NONE, HOST_OTHER };

/* Asks as `uid`, whose settings hold the key the host wants. HOST_SILENT: it does not answer or this
 * user may not ask; HOST_ASKS: after a restart somebody has to allow the sharing on its own screen.
 * With `version` only: HOST_OTHER if it runs another one. */
static int ask_host(uid_t uid, const char *version) {
    pid_t pid = fork();
    if (pid == 0) {
        if (uid != geteuid()) {
            const struct passwd *pw = getpwuid(uid);
            if (!pw || initgroups(pw->pw_name, pw->pw_gid) != 0 || setgid(pw->pw_gid) != 0 ||
                setuid(uid) != 0 || setenv("HOME", pw->pw_dir, 1) != 0) {
                _exit(HOST_SILENT);
            }
        }
        tr_cli_http_err_t err;
        const tr_jv_t *status = tr_cli_fetch_status(tr_cli_host_port(), &err);
        if (!status) _exit(err == TR_CLI_HTTP_NOT_RUNNING ? HOST_NONE : HOST_SILENT);
        const char *runs = tr_jv_str(tr_jv_get(tr_jv_get(status, "update"), "current"), "");
        if (version && strcmp(runs, version) != 0) _exit(HOST_OTHER);
        if (!version && tr_jv_bool(tr_jv_get(status, "restartAsksConsent"), false)) _exit(HOST_ASKS);
        _exit(tr_jv_i64(tr_jv_get(status, "connections"), 1) > 0 ? HOST_BUSY : HOST_IDLE);
    }
    int status = 0;
    while (pid > 0 && waitpid(pid, &status, 0) < 0 && errno == EINTR) {}
    return pid > 0 && WIFEXITED(status) ? WEXITSTATUS(status) : HOST_SILENT;
}

/* ponytail: one host per machine, on the default port or TAILREMOTE_HOST_PORT */
static int find_host(uid_t *owner, const char *version) {
    int answer = ask_host(*owner = geteuid(), version);
    DIR *dir = answer == HOST_SILENT ? opendir("/run/user") : NULL;
    const struct dirent *entry;
    while (dir && answer == HOST_SILENT && (entry = readdir(dir)) != NULL) {
        int uid;
        if (tr_cli_parse_int_strict(entry->d_name, &uid) && uid > 0) answer = ask_host(*owner = (uid_t)uid, version);
    }
    if (dir) closedir(dir);
    return answer;
}

/* Runs `what`, where $m is the user manager and $s `systemctl` for it, for every user who has one. */
static int for_each_user(const char *what) {
    char cmd[1024];
    snprintf(cmd, sizeof(cmd),
             "for r in /run/user/[0-9]*; do [ -S \"$r/systemd/private\" ] || continue; "
             "m=\"${r##*/}@.host\"; s=\"systemctl --user --machine=$m\"; %s; done", what);
    return run_shell_command_sync(cmd);
}

/* Survives a power cut in the middle of an update: both packages, this program (the new one may not even
 * start), the services that ran, and `pending`. */
#define UPDATE_DIR TR_UPDATE_STATE_DIR "/update"
#define RUNNING_FILE UPDATE_DIR "/running"
#define RESERVE_FILE UPDATE_DIR "/reserve"
#define PENDING_FILE UPDATE_DIR "/pending"
#define UPDATE_SPACE (64 * 1024 * 1024)
#define FINISH_UNIT "lance-version-update-finish.service"

/* Lists the services in one of these states (`a|b`) for restart_hosts. */
static bool a_service_is(const char *states) {
    char cmd[512];
    snprintf(cmd, sizeof(cmd), "for n in lance-version-host lance-version-headless; do "
                               "case $($s is-active $n) in %s) echo \"$m $n\" >>" RUNNING_FILE ";; esac; done", states);
    unlink(RUNNING_FILE);
    for_each_user(cmd);
    return access(RUNNING_FILE, F_OK) == 0;
}

/* Also one that systemd gave up on because its version kept failing. */
static bool a_service_should_run(void) { return a_service_is("active|activating|failed"); }

static void restart_hosts(void) {
    for_each_user("$s daemon-reload; ! $s is-enabled -q lance-version-host || $s reenable -q lance-version-host");
    run_shell_command_sync("while read -r m n; do for v in reset-failed restart; do "
                           "systemctl --user --machine=\"$m\" $v \"$n\" </dev/null; done; done <" RUNNING_FILE);
}

/* Three seconds in a row: a host that keeps crashing also answers now and then. */
static bool host_answers(const char *version) {
    const time_t end = time(NULL) + 60;
    uid_t owner;
    for (int up = 0; time(NULL) < end;) {
        sleep_ms(1000);
        up = find_host(&owner, version) <= HOST_BUSY ? up + 1 : 0;
        if (up == 3) return true;
    }
    return false;
}

/* An update that has begun: INSTALL may have stopped half way, CHECK waits for the new version to answer,
 * UNDO is on its way back. lance-version-update-finish.service goes on from here. */
typedef struct {
    char old[64], new[64], stage[16];
} pending_t;

static bool read_pending(pending_t *p) {
    FILE *f = fopen(PENDING_FILE, "re");
    const bool ok = f && fscanf(f, "%63s %63s %15s", p->old, p->new, p->stage) == 3;
    if (f) fclose(f);
    return ok;
}

static bool save_pending(pending_t *p, const char *stage) {
    snprintf(p->stage, sizeof(p->stage), "%s", stage);
    FILE *f = fopen(PENDING_FILE ".new", "we");
    if (!f) return false;
    bool ok = fprintf(f, "%s %s %s\n", p->old, p->new, stage) > 0;
    ok = fflush(f) == 0 && ok;
    ok = fclose(f) == 0 && ok;
    sync(); /* the packages as well: they have to be there when this is */
    ok = ok && rename(PENDING_FILE ".new", PENDING_FILE) == 0;
    sync();
    return ok;
}

static void forget_pending(void) {
    unlink(PENDING_FILE);
    run_shell_command_sync("rm -r " UPDATE_DIR "; systemctl disable --quiet " FINISH_UNIT "; "
                           "rm -f /etc/systemd/system/" FINISH_UNIT "; systemctl daemon-reload");
}

static bool run_install(const char *version, bool back) {
    char cmd[1024];
    const bool ok = tr_update_format_install(version, tr_update_platform_key(), UPDATE_DIR, back, cmd, sizeof(cmd)) &&
                    run_shell_command_sync(cmd) == 0;
    sync(); /* rpm leaves that to the kernel: after a power cut its files would be there, but empty */
    return ok;
}

/* The computer started with empty files, and systemd takes an empty unit for a masked one. */
static void start_what_was_empty(void) {
    run_shell_command_sync("systemctl daemon-reload; ! systemctl is-enabled -q lance-version-autoupdate.timer || "
                           "systemctl start lance-version-autoupdate.timer");
    for_each_user("$s daemon-reload; ! $s is-enabled -q lance-version-headless || $s start lance-version-headless; "
                  "! $s is-enabled -q lance-version-host || ! $s show-environment | grep -q DISPLAY= || $s start lance-version-host");
}

static int undo_update(pending_t *p, const char *why) {
    unlink(RESERVE_FILE); /* a full disk may be the reason */
    save_pending(p, "undo");
    bool undone = false;
    for (int i = 0; i < 10 && !undone; ++i) {
        if (i) sleep_ms(10000);
        undone = run_install(p->old, true);
    }
    if (!undone) {
        fprintf(stderr, "Error: Version %s %s and version %s could not be put back yet.\n", p->new, why, p->old);
        return 1;
    }
    uid_t owner;
    const bool service = a_service_should_run();
    if (service && find_host(&owner, p->old) > HOST_BUSY) restart_hosts();
    fprintf(stderr, "Error: Version %s %s, so version %s was put back%s\n", p->new, why, p->old,
            !service || host_answers(p->old) ? "." : ", but it does not answer either.");
    forget_pending();
    return 1;
}

static int accept_update(const pending_t *p) {
    printf("Updated to %s.\n", p->new);
    forget_pending();
    return 0;
}

static int undo_silent_version(pending_t *p) {
    unlink(RESERVE_FILE);
    tr_update_set_failed(p->new);
    return undo_update(p, "did not start");
}

/* Not one that cannot even tell its version: that may be the broken new one. */
static bool another_version_is_installed(const pending_t *p) {
    char cmd[256];
    snprintf(cmd, sizeof(cmd), "v=$(timeout 10 /usr/bin/lance-version --version) && case \"$v\" in 'lance-version %s '*) false ;; esac", p->new);
    return run_shell_command_sync(cmd) == 0;
}

/* Goes on where an update was cut short, or checks a version that was installed while no host ran.
 * Still pending afterwards: it has to wait until a host runs or a viewer has gone. */
static void settle_update(pending_t *p) {
    uid_t owner;
    if (strcmp(p->stage, "install") == 0) {
        run_install(p->new, false); /* what it depends on */
        if (!run_install(p->new, true)) {
            undo_update(p, "could not be installed");
            start_what_was_empty();
            return;
        }
        save_pending(p, "check");
        start_what_was_empty();
    }
    if (strcmp(p->stage, "undo") == 0) {
        if (run_install(p->old, true)) start_what_was_empty();
        undo_update(p, "was not usable");
        return;
    }
    if (another_version_is_installed(p)) {
        forget_pending();
        return;
    }
    const int host = find_host(&owner, NULL), runs = find_host(&owner, p->new);
    const bool service = a_service_should_run();
    if (service && runs == HOST_OTHER && (host == HOST_BUSY || host == HOST_ASKS)) return;
    bool good = service ? runs != HOST_OTHER && host_answers(p->new) : runs <= HOST_BUSY;
    if (service && !good) {
        restart_hosts();
        good = host_answers(p->new);
    }
    if (good) accept_update(p);
    else if (a_service_should_run()) undo_silent_version(p); /* not merely logged out meanwhile */
}

/* -1 while another update runs. Ends with the process. */
static int lock_updates(void) {
    mkdir(TR_UPDATE_STATE_DIR, 0755);
    const int fd = open(TR_UPDATE_STATE_DIR "/update.lock", O_RDWR | O_CREAT | O_CLOEXEC, 0600);
    if (fd >= 0 && flock(fd, LOCK_EX | LOCK_NB) == 0) return fd;
    if (fd >= 0) close(fd);
    return -1;
}

/* lance-version-update-finish.service, enabled as long as an update is pending */
static int finish_update(void) {
    for (;; sleep_ms(30000)) {
        const int lock = lock_updates();
        if (lock < 0) continue;
        pending_t p;
        if (!read_pending(&p)) return 0;
        settle_update(&p);
        fflush(stdout);
        close(lock);
    }
}

/* Room for the new version now and, kept in a file, for the old one later. */
static bool reserve_space(void) {
    struct statvfs usr;
    const int fd = open(RESERVE_FILE, O_WRONLY | O_CREAT | O_CLOEXEC, 0600);
    const bool ok = fd >= 0 && posix_fallocate(fd, 0, UPDATE_SPACE) == 0 && statvfs("/usr", &usr) == 0 &&
                    (unsigned long long)usr.f_bavail * usr.f_frsize >= UPDATE_SPACE;
    if (fd >= 0) close(fd);
    return ok;
}

/* Runs as root in a system service: the restart ends everything that runs below the host, a terminal
 * that was opened there included. The host may be the only way into this computer, so the running
 * version comes back when the new one does not answer. */
static int install_update(const tr_update_info_t *next, bool unattended) {
    char get[1024];
    pending_t p;
    int rc = 1;
    uid_t owner;
    const bool unchecked = read_pending(&p); /* the running version: then the one before it is the way back */
    if (!unchecked) {
        run_shell_command_sync("rm -rf '" UPDATE_DIR "'");
        snprintf(p.old, sizeof(p.old), "%s", TAILREMOTE_VERSION);
        if (mkdir(UPDATE_DIR, 0700) != 0) return tr_cli_fail("Could not create a folder for the download.");
    }
    const int host = find_host(&owner, NULL);
    if (unattended && (host == HOST_BUSY || host == HOST_SILENT || (host == HOST_NONE && a_service_is("active|activating")))) {
        printf("A viewer is connected or the host does not answer. Trying again later.\n");
        rc = 0;
        goto done;
    }
    if (unattended && host == HOST_ASKS) {
        tr_cli_fail("After a restart this desktop asks on its own screen before it is shared again. Not updating by itself. "
                    "Run `lance-version update` while somebody is at this computer.");
        goto done;
    }
    if (unattended && tr_update_failed_before(next->latest)) {
        printf("Version %s did not start last time. Not installing it again by itself.\n", next->latest);
        rc = 0;
        goto done;
    }
    if (!reserve_space()) {
        tr_cli_fail("Not enough free space: an update needs 128 MB, so that it can also be undone. Nothing was changed.");
        goto done;
    }
    const char *platform = tr_update_platform_key();
    tr_update_info_t old;
    const bool back = unchecked ||
        (tr_update_fetch_release(p.old, &old) &&
         tr_update_format_download(old.latest, old.pkg_url, old.sha256, platform, UPDATE_DIR, get, sizeof(get)) &&
         run_shell_command_sync(get) == 0);
    if (!back && unattended) {
        tr_cli_fail("The package of the running version is not available, so a broken update could not be undone. Not updating by itself.");
        goto done;
    }
    if (!tr_update_format_download(next->latest, next->pkg_url, next->sha256, platform, UPDATE_DIR, get, sizeof(get)) ||
        run_shell_command_sync(get) != 0) {
        tr_cli_fail("The download failed.");
        goto done;
    }
    if (unattended && find_host(&owner, NULL) != host) {
        printf("Somebody connected meanwhile. Trying again later.\n");
        rc = 0;
        goto done;
    }
    snprintf(p.new, sizeof(p.new), "%s", next->latest);
    snprintf(get, sizeof(get), "cp /proc/%d/exe " UPDATE_DIR "/lance-version", (int)getpid());
    if (back && ((!unchecked && run_shell_command_sync(get) != 0) || !save_pending(&p, "install") ||
                 /* a copy, because the package's own file is replaced as well */
                 run_shell_command_sync("cp /usr/lib/systemd/system/" FINISH_UNIT " /etc/systemd/system/ && "
                                        "systemctl daemon-reload && systemctl enable --now --quiet " FINISH_UNIT " && sync") != 0)) {
        tr_cli_fail("Could not prepare the way back. Nothing was changed.");
        if (!unchecked) forget_pending();
        goto done;
    }
    if (!run_install(p.new, false)) {
        if (back) return undo_update(&p, "could not be installed");
        tr_cli_fail("The installation failed.");
        goto done;
    }
    if (back) save_pending(&p, "check");
    while (unattended && ask_host(owner, NULL) == HOST_BUSY) sleep_ms(5000);
    const bool service = a_service_should_run();
    if (service) restart_hosts();
    if (!service && back) {
        printf("Updated to %s. No host service runs now, so it is checked at the next start.\n", p.new);
        return 0;
    }
    if (!service || host > HOST_ASKS || host_answers(p.new)) return accept_update(&p);
    if (back) return undo_silent_version(&p);
    tr_update_set_failed(p.new);
    fprintf(stderr, "Error: Version %s does not answer and version %s could not be put back.\n", p.new, p.old);
done:
    if (!read_pending(&p)) run_shell_command_sync("rm -r " UPDATE_DIR);
    return rc;
}

int tr_cli_cmd_update(int argc, char **argv) {
    bool check_only = false, unattended = false, as_root = false;
    for (int i = 0; i < argc; ++i) {
        if (strcmp(argv[i], "--help") == 0 || strcmp(argv[i], "-h") == 0) {
            printf("Usage: lance-version update [--check]\n");
            return 0;
        }
        if (strcmp(argv[i], "--check") == 0) {
            check_only = true;
            continue;
        }
        if (strcmp(argv[i], "--unattended") == 0 || strcmp(argv[i], "--install") == 0) {
            as_root = true;
            unattended = argv[i][2] == 'u';
            continue;
        }
        if (strcmp(argv[i], "--finish") == 0 && geteuid() == 0) return finish_update();
        char msg[160];
        snprintf(msg, sizeof(msg), "Unknown option: %s", argv[i]);
        return tr_cli_fail(msg);
    }
    if (as_root && geteuid() != 0) return tr_cli_fail("Only for system services. Use: lance-version update");
    if (as_root) {
        if (lock_updates() < 0) return tr_cli_fail("Another update is running.");
        pending_t p;
        if (read_pending(&p)) {
            settle_update(&p);
            if (!read_pending(&p)) { /* this program may have been replaced */
                fflush(stdout);
                execl("/usr/bin/lance-version", "lance-version", "update", unattended ? "--unattended" : "--install", (char *)NULL);
                return 1;
            }
        }
    }

    tr_update_info_t info;
    if (!tr_update_fetch(TAILREMOTE_VERSION, NULL, &info)) {
        return tr_cli_fail("Could not check for updates.");
    }

    if (!info.available || !info.latest[0]) {
        printf("Up to date (%s).\n", info.current[0] ? info.current : TAILREMOTE_VERSION);
        return 0;
    }

    char cmd[1024], self[PATH_MAX];
    bool has_cmd = tr_update_format_download(info.latest, info.pkg_url, info.sha256, tr_update_platform_key(),
                                             "", cmd, sizeof(cmd));

    if (check_only) {
        printf("Current:  %s\n", info.current[0] ? info.current : TAILREMOTE_VERSION);
        printf("Latest:   %s\n", info.latest);
        if (info.release_url[0]) {
            printf("Release:  %s\n", info.release_url);
        }
        if (has_cmd) {
            printf("Command:  lance-version update\n");
        } else {
            printf("Note:     Automatic updates are not available on this distribution. Download the latest release from GitHub.\n");
        }
        return 0;
    }

    if (!has_cmd) {
        char msg[512];
        snprintf(msg, sizeof(msg),
                 "Automatic updates are not available on this distribution. Download v%s from %s",
                 info.latest,
                 info.release_url[0] ? info.release_url
                                     : "https://github.com/DAWUNJUNG/lance-version/releases");
        return tr_cli_fail(msg);
    }

    printf("Updating %s -> %s...\n",
           info.current[0] ? info.current : TAILREMOTE_VERSION,
           info.latest);
    if (as_root) {
        fflush(stdout);
        return install_update(&info, unattended);
    }

    tr_update_info_t old;
    if (!tr_update_fetch_release(TAILREMOTE_VERSION, &old))
        printf("Note: the package of version %s is not available. If the update does not start, it cannot be undone.\n", TAILREMOTE_VERSION);
    if (ask_host(geteuid(), NULL) == HOST_ASKS)
        printf("Note: this desktop then asks on its own screen before it is shared again. Go on only if somebody is there to allow it.\n");
    printf("The host restarts at the end, which closes the connections to it for a moment.\n");
    fflush(stdout);
    ssize_t n = readlink("/proc/self/exe", self, sizeof(self) - 1);
    if (n <= 0) return tr_cli_fail("Could not find the program.");
    self[n] = '\0';
    setenv("SELF", self, 1);
    int rc = run_shell_command_sync(
        "sudo sh -c 'systemd-run --quiet --wait --collect --unit=lance-version-update \"$@\"; r=$?; "
        "journalctl -q -o cat --no-pager -n 2 _SYSTEMD_UNIT=lance-version-update.service; exit $r' sh "
        "${TAILREMOTE_UPDATE_URL:+\"--setenv=TAILREMOTE_UPDATE_URL=$TAILREMOTE_UPDATE_URL\"} "
        "${TAILREMOTE_UPDATE_PUBKEY:+\"--setenv=TAILREMOTE_UPDATE_PUBKEY=$TAILREMOTE_UPDATE_PUBKEY\"} "
        "${TAILREMOTE_HOST_PORT:+\"--setenv=TAILREMOTE_HOST_PORT=$TAILREMOTE_HOST_PORT\"} "
        "-- \"$SELF\" update --install");
    if (rc != 0) {
        fprintf(stderr, "Error: The update failed. Details: sudo journalctl -u lance-version-update\n");
        return 1;
    }
    return 0;
}
