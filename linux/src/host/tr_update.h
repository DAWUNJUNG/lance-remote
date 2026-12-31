#pragma once

#include "update_trust.h"

#include <stdatomic.h>
#include <stdbool.h>
#include <stddef.h>
#include <stdint.h>

/* The compat .deb is built on Ubuntu 22.04 without libei; its users must keep getting that build. */
#ifdef TR_DEB_COMPAT
#define TR_DEB_SUFFIX "-compat"
#else
#define TR_DEB_SUFFIX ""
#endif

#ifdef __cplusplus
extern "C" {
#endif

#define TR_UPDATE_DEFAULT_URL TR_UPDATE_MANIFEST_URL
#define TR_UPDATE_STATE_DIR "/var/lib/lance-version"

typedef struct {
    bool available;
    char current[64];
    char latest[64];
    char notes[512];
    char release_url[320];
    char pkg_url[320];
    char sha256[65];
} tr_update_info_t;

/* Strict semver comparison: returns true iff remote and local are valid semver and remote > local. */
bool tr_update_semver_is_newer(const char *remote, const char *local);

/* Return true if url is a safe http(s) URL without whitespace or shell metacharacters. */
bool tr_update_is_safe_url(const char *url);

/* "ko", "en" and so on, from LC_ALL, LC_MESSAGES or LANG. */
const char *tr_update_notes_locale(void);

/* Return the manifest platform key for the current Linux distribution and architecture, or NULL if unsupported. */
const char *tr_update_platform_key(void);

/* Same as tr_update_platform_key(), inspecting package databases under root_dir (NULL/"" for "/"). */
const char *tr_update_platform_key_at(const char *root_dir);

/* True only when json carries a valid Ed25519 signature made with public_key_b64. */
bool tr_update_verify_manifest(const char *json, size_t json_len, const char *public_key_b64);

/*
 * Parse a latest.json manifest and compare against current_version.
 * Returns true if JSON is a valid manifest with a valid semver version (setting out->available
 * accordingly), or false on malformed JSON or missing/invalid version.
 */
bool tr_update_parse_manifest(const char *json, size_t json_len,
                              const char *current_version,
                              tr_update_info_t *out);

bool tr_update_parse_manifest_for_platform(const char *json, size_t json_len,
                                           const char *current_version,
                                           const char *platform_key,
                                           tr_update_info_t *out);

/* Command for root that downloads the package into dir and checks it. Fails unless pkg_url is one of
 * our release downloads and sha256 is present: there is no unverified fallback. */
bool tr_update_format_download(const char *version, const char *pkg_url, const char *sha256,
                               const char *platform_key, const char *dir, char *out, size_t cap);

/* Command for root that installs that package without questions. `back`: over a newer version or itself. */
bool tr_update_format_install(const char *version, const char *platform_key, const char *dir, bool back,
                              char *out, size_t cap);

/* Build argv[] for a known terminal launcher; returns false if term is unrecognized. */
bool tr_update_build_terminal_argv(const char *term, const char *cmd, const char *script,
                                   const char *argv_out[8]);

/* Launch a native terminal running `lance-version update`. Returns false if unsupported or no terminal is available. */
bool tr_update_launch_terminal(const char *latest_version, const char *pkg_url,
                               const char *sha256);

bool tr_update_launch_terminal_for_platform(const char *latest_version, const char *pkg_url,
                                            const char *sha256, const char *platform_key);

/* Fetch, authenticate and parse the update manifest. TAILREMOTE_UPDATE_URL points at another
 * manifest, and only then TAILREMOTE_UPDATE_PUBKEY replaces the built-in key. */
bool tr_update_fetch(const char *current_version, const atomic_bool *stop_flag,
                     tr_update_info_t *out);
/* The signed manifest of one release: where its package is, for going back to it. */
bool tr_update_fetch_release(const char *version, tr_update_info_t *out);
/* A version that was installed but did not answer, so that nobody has to find out twice. */
bool tr_update_failed_before(const char *version);
void tr_update_set_failed(const char *version);
/* Worker-thread manifest refresh with cached release retention on fetch failure. */
bool tr_update_refresh_if_stale(const char *current_version, const atomic_bool *stop_flag,
                                 tr_update_info_t *cached, uint64_t *last_checked_ms,
                                 uint64_t now_ms, uint64_t min_interval_ms);

#ifdef __cplusplus
}
#endif
