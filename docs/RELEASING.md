# Releasing

One action makes a release. Every product gets the same version and is described by one signed `latest.json`, which all installed copies read.

1. Pick the version: `MAJOR.MINOR.PATCH`, where `PATCH` is the upstream patch number times 100 plus the number of this fork's release. Based on upstream 2.5.1: `2.5.101`, `2.5.102`; after merging upstream 2.5.2: `2.5.201`.
2. Run the **Release** workflow (`release.yml`) with that version. By default that is a rehearsal: it builds, tests, signs and checks everything, and leaves the files as the artifact `release-files`. Turn `publish` on to release; that reaches every installed copy.

```sh
gh workflow run release.yml -f version=2.5.101 -f publish=false                          # rehearsal
gh workflow run release.yml -f version=2.5.101 -f publish=true -f notes="What changed" -f notes_i18n="$(cat notes.json)"   # release
```

Before a release, look for known weaknesses: [CodeQL](https://codeql.github.com/) over each language (`security-extended` queries), [OSV-Scanner](https://google.github.io/osv-scanner/) over the repository and the Gradle dependencies, [Semgrep](https://semgrep.dev/) over the code, [gitleaks](https://github.com/gitleaks/gitleaks) over the history, [zizmor](https://docs.zizmor.sh/) over the workflows, and a newer Mbed TLS 3.6.

The workflow stamps the version into every package, signs the manifest, checks its own output with the public key that the hosts contain, uploads everything to a draft, checks the uploaded files again and only then publishes. It fails, and publishes nothing, when a package, a checksum or a signature is missing.

If it fails after creating the draft, delete the draft before the next attempt: `gh release delete v2.5.101 --yes`. A published version is never replaced; release a higher one instead. Installed copies read `releases/latest/download/latest.json`, so drafts and pre-releases do not reach them.

Keep the release before the newest one. A Linux computer updates by itself only if it can also go back: it takes the package of the version it runs from that version's release, and does nothing when it is gone. Older ones may be deleted.

## Keys

`UPDATE_SIGNING_KEY` is a secret of the environment `release`, which only `main` and `v*` tags may use; on other branches the update tests skip themselves. The other two are repository secrets. The originals are kept outside this repository, readable only by the owner, and need an offline copy.

| Secret | Purpose | If it is lost | If somebody else has it |
| --- | --- | --- | --- |
| `UPDATE_SIGNING_KEY` | Ed25519 key that signs `latest.json` | Installed hosts and viewers refuse every later release: people must install the next one by hand | They still cannot publish in this repository. Replace the key and ask people to install by hand |
| `MACOS_SIGNING_P12`, `MACOS_SIGNING_PASSWORD` | Self-signed certificate of the Mac apps | Installed Mac apps refuse the update; after a manual installation macOS asks for the permissions again | As above, for the Mac apps |
| `TAILREMOTE_KEYSTORE_B64`, `TAILREMOTE_KEYSTORE_PASSWORD` | Android signing key | Android refuses the update: uninstall and install again | As above, for Android |

A new key means changing the public half in the source: `shared/update_trust.h` and `macos/Sources/TailRemote/UpdaterTypes.swift` for the manifest (the viewers have their own copy), `signingRequirement` in `macos/Sources/TailRemote/UpdaterInstall.swift` for the Mac certificate.

## How an update is trusted

- `latest.json` ends with `,"signature":"<base64>"}` and a newline. The signature covers every byte before that suffix and is checked before the JSON is read.
- Hosts then require a strictly newer version, an address below this repository's releases and the SHA-256 of the package. Anything else leaves the installed version alone.
- The Mac app also requires our certificate, because macOS ties the Screen Recording and Accessibility permissions to it. An ad-hoc signature would lose them with every update; `tests/macos/signing_identity_check.sh` shows the difference.
- Android requires the certificate of the running app.

`scripts/generate-latest-json.mjs` makes and checks the file; `tests/release_manifest.test.mjs` covers it. The update itself is tested from packages with an older version: `tests/windows/update_check.ps1` and `tests/macos/update_check.sh` in the workflows, `tests/linux/vm/vm.sh ubuntu update` (and `rocky`) in local VMs.

## The helper of Remote Unlock (macOS)

Without an Apple certificate macOS ties a background helper to its exact bytes. With every other helper the person has to be asked again sooner or later. So all versions carry the same two files, `macos/Packaging/UnlockHelper/LanceVersionUnlock-<arch>`: the program itself, started with `--daemon`, as built from the commit in `SOURCE` next to them. Make new ones only for a fault in the helper or a change to what goes over its socket, and say in the notes that Remote Unlock must be allowed again:

1. Delete the two files, commit, and run `build-macos.yml`. A build without them makes its own.
2. Take `Contents/MacOS/LanceVersionUnlock` out of the apps in both artifacts, put them back under the old names, and write that commit into `SOURCE`.

## With an Apple certificate

A `Developer ID Application` certificate would also remove Gatekeeper's warning at the first installation:

```sh
xcrun notarytool store-credentials lance-remote --apple-id <your-apple-id> --team-id <YOUR_TEAM_ID> --password <app-specific-password>
NOTARY_PROFILE=lance-remote ./macos/release.sh
```

It is another certificate, so `signingRequirement` must change with it.

## Notes for the first release

Put this into the notes of the first release, as well as what changed:

> **Windows and Linux: Direct mode is off after a switch from the upstream TailRemote.** Upstream turns Direct mode (LAN / VPN, plain HTTP on port 7444) on by itself when Tailscale is missing and saves that, in the settings both builds use. This build keeps it off until you turn it on here, and the “LAN / VPN” card of the panel says so. If you reach the computer only through Direct mode, turn it on again after the switch, on the computer itself or with `lance-remote direct on`, before you rely on it from outside.
