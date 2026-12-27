#include "tr_update.h"
#include "tr_json.h"
#include "tr_proc.h"
#include "tr_settings.h"

#include <ctype.h>
#include <openssl/evp.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/stat.h>
#include <unistd.h>

typedef struct {
    int parts[4];
    int count;
    char prerelease[64];
} tr_semver_t;

static inline bool is_ascii_alnum(unsigned char c) {
    return (c >= '0' && c <= '9') || (c >= 'A' && c <= 'Z') || (c >= 'a' && c <= 'z');
}

static inline int update_hex_val(unsigned char c) {
    if (c >= '0' && c <= '9') return (int)(c - '0');
    if (c >= 'a' && c <= 'f') return (int)(c - 'a' + 10);
    if (c >= 'A' && c <= 'F') return (int)(c - 'A' + 10);
    return -1;
}

static bool validate_dot_identifiers(const char *s, size_t len) {
    if (!s || len == 0) return false;
    size_t i = 0;
    while (i < len) {
        size_t start = i;
        while (i < len && s[i] != '.') {
            unsigned char c = (unsigned char)s[i];
            if (!(is_ascii_alnum(c) || c == '-')) return false;
            i++;
        }
        if (i == start) return false;
        if (i < len) {
            i++;
            if (i == len) return false;
        }
    }
    return true;
}

static bool parse_semver_strict(const char *raw, tr_semver_t *out,
                                char *norm_out, size_t norm_cap) {
    if (!raw || !out) return false;
    memset(out, 0, sizeof(*out));
    if (norm_out && norm_cap > 0) norm_out[0] = '\0';

    while (*raw && (*raw == ' ' || *raw == '\t' || *raw == '\r' || *raw == '\n')) {
        raw++;
    }
    if (*raw == 'v' || *raw == 'V') {
        raw++;
    }
    size_t len = strlen(raw);
    while (len > 0 && (raw[len - 1] == ' ' || raw[len - 1] == '\t' ||
                       raw[len - 1] == '\r' || raw[len - 1] == '\n')) {
        len--;
    }
    if (len == 0 || len >= 64) return false;

    size_t core_end = len;
    const char *plus = (const char *)memchr(raw, '+', len);
    if (plus) {
        size_t plus_pos = (size_t)(plus - raw);
        if (!validate_dot_identifiers(raw + plus_pos + 1, len - plus_pos - 1)) return false;
        core_end = plus_pos;
    }

    const char *dash = (const char *)memchr(raw, '-', core_end);
    if (dash) {
        size_t dash_pos = (size_t)(dash - raw);
        size_t pre_len = core_end - dash_pos - 1;
        if (pre_len == 0 || pre_len >= sizeof(out->prerelease) ||
            !validate_dot_identifiers(raw + dash_pos + 1, pre_len)) {
            return false;
        }
        memcpy(out->prerelease, raw + dash_pos + 1, pre_len);
        out->prerelease[pre_len] = '\0';
        core_end = dash_pos;
    }

    if (core_end == 0) return false;

    int part_idx = 0;
    size_t i = 0;
    while (i < core_end) {
        if (part_idx >= 4) return false;
        size_t start = i;
        int val = 0;
        while (i < core_end && raw[i] != '.') {
            if (raw[i] < '0' || raw[i] > '9') return false;
            if (val > 999999) return false;
            val = val * 10 + (raw[i] - '0');
            i++;
        }
        if (i == start) return false;
        out->parts[part_idx++] = val;
        if (i < core_end) {
            i++;
            if (i == core_end) return false;
        }
    }

    if (part_idx < 2) return false;
    out->count = part_idx;

    if (norm_out && norm_cap > 0) {
        size_t copy_len = len < norm_cap - 1 ? len : norm_cap - 1;
        memcpy(norm_out, raw, copy_len);
        norm_out[copy_len] = '\0';
    }
    return true;
}

static bool is_all_digits(const char *s, size_t len) {
    if (len == 0) return false;
    for (size_t i = 0; i < len; ++i) {
        if (s[i] < '0' || s[i] > '9') return false;
    }
    return true;
}

static int compare_numeric_ident(const char *a, size_t alen, const char *b, size_t blen) {
    while (alen > 1 && *a == '0') { a++; alen--; }
    while (blen > 1 && *b == '0') { b++; blen--; }
    if (alen != blen) return alen > blen ? 1 : -1;
    int cmp = memcmp(a, b, alen);
    return cmp > 0 ? 1 : (cmp < 0 ? -1 : 0);
}

static int compare_prerelease(const char *a, const char *b) {
    const char *pa = a;
    const char *pb = b;
    while (*pa && *pb) {
        const char *da = strchr(pa, '.');
        const char *db = strchr(pb, '.');
        size_t alen = da ? (size_t)(da - pa) : strlen(pa);
        size_t blen = db ? (size_t)(db - pb) : strlen(pb);

        bool anum = is_all_digits(pa, alen);
        bool bnum = is_all_digits(pb, blen);
        int cmp = 0;
        if (anum && bnum) {
            cmp = compare_numeric_ident(pa, alen, pb, blen);
        } else if (anum != bnum) {
            cmp = anum ? -1 : 1;
        } else {
            size_t min_len = alen < blen ? alen : blen;
            cmp = memcmp(pa, pb, min_len);
            if (cmp == 0 && alen != blen) {
                cmp = alen > blen ? 1 : -1;
            }
        }
        if (cmp != 0) return cmp > 0 ? 1 : -1;

        pa = da ? (da + 1) : (pa + alen);
        pb = db ? (db + 1) : (pb + blen);
    }
    if (*pa) return 1;
    if (*pb) return -1;
    return 0;
}

static int compare_parsed_semver(const tr_semver_t *r, const tr_semver_t *l) {
    for (int i = 0; i < 4; ++i) {
        if (r->parts[i] != l->parts[i]) {
            return r->parts[i] > l->parts[i] ? 1 : -1;
        }
    }
    bool r_pre = r->prerelease[0] != '\0';
    bool l_pre = l->prerelease[0] != '\0';
    if (!r_pre && !l_pre) return 0;
    if (!r_pre && l_pre) return 1;
    if (r_pre && !l_pre) return -1;
    return compare_prerelease(r->prerelease, l->prerelease);
}

bool tr_update_semver_is_newer(const char *remote, const char *local) {
    tr_semver_t r, l;
    if (!parse_semver_strict(remote, &r, NULL, 0)) return false;
    if (!parse_semver_strict(local, &l, NULL, 0)) return false;
    return compare_parsed_semver(&r, &l) > 0;
}

bool tr_update_is_safe_url(const char *url) {
    if (!url) return false;
    size_t prefix = 0;
    if (strncmp(url, "https://", 8) == 0) {
        prefix = 8;
    } else if (strncmp(url, "http://", 7) == 0) {
        prefix = 7;
    } else {
        return false;
    }
    size_t len = strlen(url);
    if (len <= prefix || len >= 312) return false;

    size_t auth_end = prefix;
    while (auth_end < len && url[auth_end] != '/' &&
           url[auth_end] != '?' && url[auth_end] != '#') {
        auth_end++;
    }
    if (auth_end == prefix || url[prefix] == '-' || url[prefix] == ':') return false;

    size_t colon = auth_end;
    for (size_t i = prefix; i < auth_end; ++i) {
        if (url[i] == '@') return false;
        if (url[i] == ':') {
            if (colon != auth_end) return false;
            colon = i;
        }
    }
    if (colon < auth_end) {
        if (colon + 1 >= auth_end) return false;
        uint32_t port = 0;
        for (size_t i = colon + 1; i < auth_end; ++i) {
            if (url[i] < '0' || url[i] > '9') return false;
            port = port * 10u + (uint32_t)(url[i] - '0');
            if (port > 65535u) return false;
        }
        if (port == 0u) return false;
    }

    for (size_t i = prefix; i < len; ++i) {
        unsigned char c = (unsigned char)url[i];
        if (c <= 0x20 || c >= 0x7F) return false;
        switch (c) {
        case '\'': case '"': case '`': case '$': case ';': case '|':
        case '&':  case '<': case '>': case '(': case ')': case '\\':
        case '{':  case '}': case '*': case '[': case ']':
            return false;
        default:
            break;
        }
        if (c == '%') {
            if (i + 2 >= len) return false;
            int hi = update_hex_val((unsigned char)url[i + 1]);
            int lo = update_hex_val((unsigned char)url[i + 2]);
            if (hi < 0 || lo < 0) return false;
            unsigned int dec = ((unsigned int)hi << 4) | (unsigned int)lo;
            if (dec <= 0x1Fu || dec == 0x7Fu) return false;
        }
    }
    return true;
}

static bool has_url_traversal(const char *url) {
    if (strstr(url, "..") != NULL) return true;
    for (const char *p = url; *p; ++p) {
        if (*p == '%') {
            if (!p[1] || !p[2]) return true;
            int hi = update_hex_val((unsigned char)p[1]);
            int lo = update_hex_val((unsigned char)p[2]);
            if (hi < 0 || lo < 0) return true;
            unsigned int dec = ((unsigned int)hi << 4) | (unsigned int)lo;
            if (dec == '.' || dec == '/' || dec == '\\') return true;
        }
    }
    return false;
}

static bool normalize_sha256_hex(const char *raw, char out[65]) {
    if (!raw || !out) return false;
    size_t len = strlen(raw);
    if (len != 64) return false;
    for (size_t i = 0; i < 64; ++i) {
        int hv = update_hex_val((unsigned char)raw[i]);
        if (hv < 0) return false;
        out[i] = (char)(hv < 10 ? ('0' + hv) : ('a' + (hv - 10)));
    }
    out[64] = '\0';
    return true;
}

static bool decode_b64(const char *b64, unsigned char *out, size_t out_len) {
    unsigned char buf[96];
    size_t len = strlen(b64);
    size_t pad = (3 - out_len % 3) % 3;
    if (len != (out_len + pad) / 3 * 4 || out_len + pad > sizeof(buf)) return false;
    for (size_t i = 0; i < len; ++i) {
        if ((b64[i] == '=') != (i >= len - pad)) return false;
    }
    if (EVP_DecodeBlock(buf, (const unsigned char *)b64, (int)len) != (int)(out_len + pad)) return false;
    memcpy(out, buf, out_len);
    return true;
}

bool tr_update_verify_manifest(const char *json, size_t json_len, const char *public_key_b64) {
    static const char k_key[] = TR_UPDATE_SIGNATURE_KEY;
    const size_t key_len = sizeof(k_key) - 1;
    const size_t suffix_len = key_len + TR_UPDATE_SIGNATURE_B64_LEN + 2;
    if (!json || !public_key_b64) return false;
    while (json_len > 0 && (json[json_len - 1] == '\n' || json[json_len - 1] == '\r')) json_len--;
    if (json_len <= suffix_len) return false;
    const size_t signed_len = json_len - suffix_len;
    const char *suffix = json + signed_len;
    if (memcmp(suffix, k_key, key_len) != 0 || memcmp(json + json_len - 2, "\"}", 2) != 0) return false;

    char sig_b64[TR_UPDATE_SIGNATURE_B64_LEN + 1];
    memcpy(sig_b64, suffix + key_len, TR_UPDATE_SIGNATURE_B64_LEN);
    sig_b64[TR_UPDATE_SIGNATURE_B64_LEN] = '\0';
    unsigned char sig[64], key[32];
    if (!decode_b64(sig_b64, sig, sizeof(sig)) || !decode_b64(public_key_b64, key, sizeof(key))) return false;

    EVP_PKEY *pkey = EVP_PKEY_new_raw_public_key(EVP_PKEY_ED25519, NULL, key, sizeof(key));
    EVP_MD_CTX *ctx = EVP_MD_CTX_new();
    bool ok = pkey && ctx && EVP_DigestVerifyInit(ctx, NULL, NULL, NULL, pkey) == 1 &&
              EVP_DigestVerify(ctx, sig, sizeof(sig), (const unsigned char *)json, signed_len) == 1;
    EVP_MD_CTX_free(ctx);
    EVP_PKEY_free(pkey);
    return ok;
}

static bool is_trusted_pkg_url(const char *url) {
    static const char k_prefix[] = TR_UPDATE_DOWNLOAD_PREFIX;
    return tr_update_is_safe_url(url) && !has_url_traversal(url) && strncmp(url, k_prefix, sizeof(k_prefix) - 1) == 0 &&
           strchr(url, '?') == NULL && strchr(url, '#') == NULL && strchr(url, '%') == NULL;
}

static bool is_deb_platform(const char *platform_key) {
    return platform_key && strncmp(platform_key, "linux-deb-", 10) == 0;
}

static bool is_rpm_platform(const char *platform_key) {
    return platform_key && strncmp(platform_key, "linux-rpm-", 10) == 0;
}

static bool is_supported_platform(const char *platform_key) {
    static const char *const k_keys[] = {
        "linux-deb-amd64", "linux-deb-arm64", "linux-deb-amd64-compat", "linux-deb-arm64-compat",
        "linux-rpm-x86_64", "linux-rpm-aarch64", "linux-arch-x86_64",
    };
    for (size_t i = 0; platform_key && i < sizeof(k_keys) / sizeof(k_keys[0]); ++i) {
        if (strcmp(platform_key, k_keys[i]) == 0) return true;
    }
    return false;
}

static bool root_has(const char *root_dir, const char *path) {
    char full[512];
    int n = snprintf(full, sizeof(full), "%s%s", root_dir ? root_dir : "", path);
    return n > 0 && (size_t)n < sizeof(full) && access(full, F_OK) == 0;
}

const char *tr_update_platform_key_at(const char *root_dir) {
#if defined(__x86_64__) || defined(__amd64__)
    static const char k_deb[] = "linux-deb-amd64" TR_DEB_SUFFIX, k_rpm[] = "linux-rpm-x86_64";
    if (root_has(root_dir, "/var/lib/pacman/local")) return "linux-arch-x86_64";
#elif defined(__aarch64__) || defined(__arm64__)
    static const char k_deb[] = "linux-deb-arm64" TR_DEB_SUFFIX, k_rpm[] = "linux-rpm-aarch64";
    if (root_has(root_dir, "/var/lib/pacman/local")) return NULL;
#else
    static const char *const k_deb = NULL, *const k_rpm = NULL;
#endif
    if (root_has(root_dir, "/var/lib/dpkg/status")) return k_deb;
    if (root_has(root_dir, "/var/lib/rpm") || root_has(root_dir, "/usr/lib/sysimage/rpm")) return k_rpm;
    return NULL;
}

const char *tr_update_platform_key(void) {
    return tr_update_platform_key_at(NULL);
}

static bool has_lang(const char *norm, const char *code) {
    size_t n = strlen(code);
    return strncmp(norm, code, n) == 0 && (norm[n] == '\0' || norm[n] == '-');
}

static bool has_subtag(const char *norm, const char *tag) {
    size_t n = strlen(tag);
    const char *p = norm;
    while ((p = strchr(p, '-')) != NULL) {
        p++;
        if (strncmp(p, tag, n) == 0 && (p[n] == '\0' || p[n] == '-')) return true;
    }
    return false;
}

const char *tr_update_notes_locale(void) {
    const int chosen = tr_settings_language();
    if (chosen >= 0) return tr_languages[chosen][0];
    static const char *const k_vars[] = { "LC_ALL", "LC_MESSAGES", "LANG" };
    for (size_t i = 0; i < sizeof(k_vars) / sizeof(k_vars[0]); ++i) {
        const char *raw = getenv(k_vars[i]);
        if (!raw || !raw[0]) continue;

        char norm[32];
        size_t len = 0;
        for (const char *p = raw; *p && *p != '.' && *p != '@' && len + 1 < sizeof(norm); ++p) {
            unsigned char c = (unsigned char)*p;
            norm[len++] = (c == '_') ? '-' : (char)tolower(c);
        }
        norm[len] = '\0';
        if (len == 0 || strcmp(norm, "c") == 0 || strcmp(norm, "posix") == 0) continue;

        if (has_lang(norm, "zh")) {
            if (has_subtag(norm, "tw") || has_subtag(norm, "hk") ||
                has_subtag(norm, "mo") || has_subtag(norm, "hant")) {
                return "zh-Hant";
            }
            return "zh-Hans";
        }
        if (has_lang(norm, "ja")) return "ja";
        if (has_lang(norm, "ko")) return "ko";
        if (has_lang(norm, "de")) return "de";
        if (has_lang(norm, "fr")) return "fr";
        if (has_lang(norm, "es")) return "es";
        if (has_lang(norm, "pt")) return "pt";
        return "en";
    }
    return "en";
}

static const char *select_localized_notes(const tr_jv_t *root) {
    const tr_jv_t *i18n = tr_jv_get(root, "notesI18n");
    if (tr_jv_is_obj(i18n)) {
        const char *locale = tr_update_notes_locale();
        const char *localized = tr_jv_str(tr_jv_get(i18n, locale), NULL);
        if (localized && localized[0]) return localized;
        if (strcmp(locale, "en") != 0) {
            const char *en = tr_jv_str(tr_jv_get(i18n, "en"), NULL);
            if (en && en[0]) return en;
        }
    }
    const char *notes = tr_jv_str(tr_jv_get(root, "notes"), NULL);
    return (notes && notes[0]) ? notes : NULL;
}

bool tr_update_parse_manifest_for_platform(const char *json, size_t json_len,
                                           const char *current_version,
                                           const char *platform_key,
                                           tr_update_info_t *out) {
    if (!out) return false;
    memset(out, 0, sizeof(*out));
    if (current_version && current_version[0]) {
        snprintf(out->current, sizeof(out->current), "%s", current_version);
    }
    if (!json || json_len == 0) return false;

    tr_jv_t *root = tr_json_parse(json, json_len);
    if (!root || !tr_jv_is_obj(root)) {
        tr_json_free(root);
        return false;
    }

    const tr_jv_t *platforms = tr_jv_get(root, "platforms");
    const tr_jv_t *linux_plat = (tr_jv_is_obj(platforms) && is_supported_platform(platform_key))
                                    ? tr_jv_get(platforms, platform_key)
                                    : NULL;

    const char *raw_ver = NULL;
    if (tr_jv_is_obj(linux_plat)) {
        const char *pv = tr_jv_str(tr_jv_get(linux_plat, "version"), NULL);
        if (pv && pv[0]) raw_ver = pv;
    }
    if (!raw_ver) {
        const char *tv = tr_jv_str(tr_jv_get(root, "version"), NULL);
        if (tv && tv[0]) raw_ver = tv;
    }

    tr_semver_t parsed_ver;
    char norm_ver[64];
    if (!raw_ver || !parse_semver_strict(raw_ver, &parsed_ver, norm_ver, sizeof(norm_ver))) {
        tr_json_free(root);
        return false;
    }

    snprintf(out->latest, sizeof(out->latest), "%s", norm_ver);
    out->available = current_version && tr_update_semver_is_newer(norm_ver, current_version);

    const char *notes = select_localized_notes(root);
    if (notes) {
        snprintf(out->notes, sizeof(out->notes), "%s", notes);
    }

    const char *rel_url = tr_jv_str(tr_jv_get(root, "releaseUrl"), NULL);
    if (rel_url && tr_update_is_safe_url(rel_url)) {
        snprintf(out->release_url, sizeof(out->release_url), "%s", rel_url);
    } else {
        snprintf(out->release_url, sizeof(out->release_url),
                 TR_UPDATE_REPO_URL "/releases/tag/v%s", norm_ver);
    }

    if (tr_jv_is_obj(linux_plat)) {
        const char *pkg = NULL;
        const tr_jv_t *urls = tr_jv_get(linux_plat, "urls");
        if (tr_jv_is_arr(urls) && tr_jv_len(urls) > 0) {
            pkg = tr_jv_str(tr_jv_at(urls, 0), NULL);
        }
        if (!pkg || !pkg[0]) {
            pkg = tr_jv_str(tr_jv_get(linux_plat, "url"), NULL);
        }
        if (pkg && tr_update_is_safe_url(pkg)) {
            snprintf(out->pkg_url, sizeof(out->pkg_url), "%s", pkg);
        }
        const char *sha = tr_jv_str(tr_jv_get(linux_plat, "sha256"), NULL);
        if (sha) {
            (void)normalize_sha256_hex(sha, out->sha256);
        }
    }

    tr_json_free(root);
    return true;
}

bool tr_update_parse_manifest(const char *json, size_t json_len,
                              const char *current_version,
                              tr_update_info_t *out) {
    return tr_update_parse_manifest_for_platform(json, json_len, current_version,
                                                 tr_update_platform_key(), out);
}

static const char *package_ext(const char *platform_key) {
    return is_deb_platform(platform_key) ? "deb" : is_rpm_platform(platform_key) ? "rpm" : "pkg.tar.zst";
}

static bool finish_command(int n, char *out, size_t cap) {
    if (n > 0 && (size_t)n < cap) return true;
    out[0] = '\0';
    return false;
}

bool tr_update_format_download(const char *version, const char *pkg_url, const char *sha256,
                               const char *platform_key, const char *dir, char *out, size_t cap) {
    if (!out || cap == 0) return false;
    out[0] = '\0';
    tr_semver_t parsed;
    char norm_ver[64], sha_norm[65];
    if (!is_supported_platform(platform_key) || !version ||
        !parse_semver_strict(version, &parsed, norm_ver, sizeof(norm_ver)) || !pkg_url ||
        !is_trusted_pkg_url(pkg_url) || !sha256 || !normalize_sha256_hex(sha256, sha_norm)) {
        return false;
    }
    return finish_command(snprintf(out, cap, "f='%s/lance-remote-%s.%s'; curl -fsSL -o \"$f\" '%s' && "
                                   "printf '%%s  %%s\\n' '%s' \"$f\" | sha256sum -c -",
                                   dir, norm_ver, package_ext(platform_key), pkg_url, sha_norm), out, cap);
}

bool tr_update_format_install(const char *version, const char *platform_key, const char *dir, bool back,
                              char *out, size_t cap) {
    if (!out || cap == 0) return false;
    out[0] = '\0';
    tr_semver_t parsed;
    char norm_ver[64];
    if (!is_supported_platform(platform_key) || !version ||
        !parse_semver_strict(version, &parsed, norm_ver, sizeof(norm_ver))) {
        return false;
    }
    /* The system's own automatic updates may hold the package lock; dnf and rpm wait by themselves.
     * apt does nothing at all after a power cut during any installation until dpkg has finished that one. */
    const char *install = "pacman -U --noconfirm";
#define APT_INSTALL "export DEBIAN_FRONTEND=noninteractive; dpkg --force-confold --configure -a; " \
                    "apt-get -o DPkg::Lock::Timeout=300 -o Dpkg::Options::=--force-confold install -y"
    if (is_deb_platform(platform_key)) {
        install = back ? APT_INSTALL " --allow-downgrades --reinstall" : APT_INSTALL;
    } else if (is_rpm_platform(platform_key)) {
        /* rpm keeps a changed configuration file, also one that a power cut left empty, but restores a missing one */
        install = back ? "find /etc/xdg/autostart/lance-remote-host.desktop -empty -delete; rpm -U --oldpackage --replacepkgs"
                       : "dnf install -y";
    }
    return finish_command(snprintf(out, cap, "%s '%s/lance-remote-%s.%s'", install, dir, norm_ver,
                                   package_ext(platform_key)), out, cap);
}

bool tr_update_build_terminal_argv(const char *term, const char *cmd, const char *script,
                                   const char *argv_out[8]) {
    if (!term || !term[0] || !cmd || !cmd[0] || !script || !script[0] || !argv_out) {
        return false;
    }
    int argc = 0;
    if (strcmp(term, "omarchy-launch-floating-terminal-with-presentation") == 0) {
        argv_out[argc++] = term;
        argv_out[argc++] = cmd;
        argv_out[argc] = NULL;
        return true;
    }
    if (strcmp(term, "xdg-terminal-exec") == 0 || strcmp(term, "foot") == 0) {
        argv_out[argc++] = term;
    } else if (strcmp(term, "ghostty") == 0 || strcmp(term, "alacritty") == 0 ||
               strcmp(term, "konsole") == 0 || strcmp(term, "xterm") == 0) {
        argv_out[argc++] = term;
        argv_out[argc++] = "-e";
    } else if (strcmp(term, "kitty") == 0 || strcmp(term, "gnome-terminal") == 0) {
        argv_out[argc++] = term;
        argv_out[argc++] = "--";
    } else if (strcmp(term, "wezterm") == 0) {
        argv_out[argc++] = term;
        argv_out[argc++] = "start";
        argv_out[argc++] = "--";
    } else if (strcmp(term, "xfce4-terminal") == 0) {
        argv_out[argc++] = term;
        argv_out[argc++] = "-x";
    } else {
        return false;
    }
    argv_out[argc++] = "bash";
    argv_out[argc++] = "-c";
    argv_out[argc++] = script;
    argv_out[argc] = NULL;
    return true;
}

bool tr_update_launch_terminal_for_platform(const char *latest_version, const char *pkg_url,
                                            const char *sha256, const char *platform_key) {
    char check[1024];
    if (!tr_update_format_download(latest_version, pkg_url, sha256, platform_key, "", check, sizeof(check))) {
        return false;
    }
    static const char cmd[] = "lance-remote update";
    static const char script[] = "lance-remote update || { echo ''; read -rp 'Press Enter to close...'; }";

    static const char *const k_terms[] = {
        "omarchy-launch-floating-terminal-with-presentation",
        "xdg-terminal-exec",
        "ghostty",
        "alacritty",
        "kitty",
        "foot",
        "wezterm",
        "gnome-terminal",
        "konsole",
        "xfce4-terminal",
        "xterm",
        NULL
    };
    for (size_t i = 0; k_terms[i]; ++i) {
        if (!tr_proc_find_in_path(k_terms[i])) continue;
        const char *argv[8];
        if (!tr_update_build_terminal_argv(k_terms[i], cmd, script, argv)) continue;
        if (tr_proc_spawn_detached_check(argv, NULL, 250) == 0) {
            return true;
        }
    }
    return false;
}

bool tr_update_launch_terminal(const char *latest_version, const char *pkg_url,
                               const char *sha256) {
    return tr_update_launch_terminal_for_platform(latest_version, pkg_url, sha256,
                                                  tr_update_platform_key());
}

static bool fetch_manifest(const char *url, const char *current_version, const atomic_bool *stop_flag,
                           tr_update_info_t *out) {
    if (!out || !current_version || !current_version[0]) return false;
    if (stop_flag && atomic_load(stop_flag)) return false;

    const char *test_url = getenv("TAILREMOTE_UPDATE_URL");
    const char *key = test_url && test_url[0] ? getenv("TAILREMOTE_UPDATE_PUBKEY") : NULL;
    if (!key || !key[0]) key = TR_UPDATE_PUBLIC_KEY_B64;
    if (!tr_update_is_safe_url(url)) return false;

    char ua[96];
    snprintf(ua, sizeof(ua), "TailRemote-Updater/%s", current_version);

    const char *argv[] = {
        "curl",
        "-fsSL",
        "--max-time", "8",
        "--connect-timeout", "5",
        "-H", "Accept: application/json",
        "-H", "Cache-Control: no-cache",
        "-A", ua,
        "--", url,
        NULL
    };

    char *body = NULL;
    size_t body_len = 0;
    int exit_code = -1;
    if (tr_proc_capture_cancellable(argv, 10000, 256 * 1024, false, stop_flag,
                                    &body, &body_len, &exit_code) != 0) {
        free(body);
        return false;
    }
    if (exit_code != 0 || !body || body_len == 0) {
        free(body);
        return false;
    }

    bool ok = tr_update_verify_manifest(body, body_len, key) &&
              tr_update_parse_manifest(body, body_len, current_version, out);
    free(body);
    return ok;
}

bool tr_update_fetch(const char *current_version, const atomic_bool *stop_flag,
                     tr_update_info_t *out) {
    const char *url = getenv("TAILREMOTE_UPDATE_URL");
    return fetch_manifest(url && url[0] ? url : TR_UPDATE_DEFAULT_URL, current_version, stop_flag, out);
}

bool tr_update_fetch_release(const char *version, tr_update_info_t *out) {
    char url[256];
    snprintf(url, sizeof(url), TR_UPDATE_DOWNLOAD_PREFIX "v%s/latest.json", version);
    return fetch_manifest(url, version, NULL, out) && strcmp(out->latest, version) == 0;
}

#define FAILED_UPDATE_FILE TR_UPDATE_STATE_DIR "/failed-update"

bool tr_update_failed_before(const char *version) {
    char failed[64] = "";
    FILE *f = fopen(FAILED_UPDATE_FILE, "re");
    if (!f) return false;
    bool read = fgets(failed, sizeof(failed), f) != NULL;
    fclose(f);
    return read && strcmp(failed, version) == 0;
}

void tr_update_set_failed(const char *version) {
    mkdir(TR_UPDATE_STATE_DIR, 0755);
    FILE *f = fopen(FAILED_UPDATE_FILE, "we");
    if (!f) return;
    fputs(version, f);
    fclose(f);
}

bool tr_update_refresh_if_stale(const char *current_version, const atomic_bool *stop_flag,
                                 tr_update_info_t *cached, uint64_t *last_checked_ms,
                                 uint64_t now_ms, uint64_t min_interval_ms) {
    if (*last_checked_ms && now_ms - *last_checked_ms < min_interval_ms) return true;
    *last_checked_ms = now_ms;
    tr_update_info_t latest;
    if (!tr_update_fetch(current_version, stop_flag, &latest)) return false;
    *cached = latest;
    return true;
}
