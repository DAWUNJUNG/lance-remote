#pragma once

/* Trust anchor for in-app updates, shared by the Linux and Windows hosts.
 * macOS keeps the same values in UpdaterTypes.swift; tests/release_manifest.test.mjs
 * fails when they drift apart.
 *
 * latest.json ends with exactly  ,"signature":"<88 base64 chars>"}  and the
 * Ed25519 signature covers every byte before that suffix. */
#define TR_UPDATE_PUBLIC_KEY_B64 "fRN5QJKO9UKBT0Q3J4rcqFbVE7h3aYNYtYhpv+EQLGA="
/* The name this repository had up to 2.5.105. GitHub forwards it, and older copies accept no
 * other address, so updates stay under it: never make a new repository with that name. */
#define TR_UPDATE_REPO_URL "https://github.com/DAWUNJUNG/lance-version"
#define TR_UPDATE_MANIFEST_URL TR_UPDATE_REPO_URL "/releases/latest/download/latest.json"
#define TR_UPDATE_DOWNLOAD_PREFIX TR_UPDATE_REPO_URL "/releases/download/"
#define TR_UPDATE_SIGNATURE_KEY ",\"signature\":\""
#define TR_UPDATE_SIGNATURE_B64_LEN 88
