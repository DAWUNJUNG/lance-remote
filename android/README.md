# Lance Remote for Android

A Kotlin shell around the shared viewer in `web/`. Every remote screen is a WebView on the computer's own
origin; the viewer's files come from the app, only `/api/*` goes to the computer. Android 9 or newer.

From Android 13 on the phone can also be controlled itself (`Phone*.kt`, `Rtc.kt`, `src/main/cpp`); see
[DESIGN.md](../DESIGN.md) and [SECURITY.md](../SECURITY.md).

## Build and test

JDK 17 and the Android SDK with `ndk;29.0.14206865` and `cmake;3.31.6` are enough. The first build downloads
Mbed TLS, whose checksum is pinned.

```sh
./gradlew testControlDebugUnitTest            # keys, addresses, updates, bridge messages
./gradlew connectedControlDebugAndroidTest    # two fake computers (HTTPS + WebRTC) inside the emulator
./gradlew assembleRelease -PappVersion=2.5.101
```

The emulator tests are written for an API 35 `google_apis` image. Debug builds trust a certificate for `localhost` that is generated during the build; release
builds trust the system's certificates only.

## Updates

The app reads `latest.json` from the newest release and offers the `android` entry only if the file carries a
valid Ed25519 signature, the version is higher and the download is under this repository's releases. Before
Android's installer opens, the APK must match the listed SHA-256 and have this app's package name, a higher
version code and the same signing certificate; otherwise it is deleted.

To rehearse an update, build two debug versions that look at a server of your own (`adb reverse` makes it
reachable) and trust a key of your own:

```sh
./gradlew assembleControlDebug -PappVersion=2.5.101 -PtestReleases=https://localhost:8443 -PtestUpdateKey=<base64 key>
```

Release builds ignore both properties. Google Play Protect may ask to scan a build it has not seen before.

## Signing

Release builds read these from the environment or from `android/signing.properties` (not committed). Without
them the APK is signed with the debug key.

| Name | Value |
| --- | --- |
| `TAILREMOTE_KEYSTORE` | path of the keystore, key alias `tailremote` |
| `TAILREMOTE_KEYSTORE_PASSWORD` or `TAILREMOTE_KEYSTORE_PASSWORD_FILE` | the password, or a file that holds it |

In CI the repository secrets are `TAILREMOTE_KEYSTORE_B64` (the keystore in base64) and
`TAILREMOTE_KEYSTORE_PASSWORD`. Keep an offline copy: phones refuse an update signed with another key.

## Notes

- `targetSdk` stays at 36. 37 adds the local-network permission, and whether it covers Tailscale's addresses is
  not documented.
- Android apps cannot ask Tailscale for the device list. The app asks a computer that was already added
  (`/api/peers`), and otherwise takes an address or a QR code. Macs also name the Android devices that are on;
  the app asks each of them itself and shows those that can be controlled.
- `POST /api/ask` lets a device ask the person at the phone for the access code. One question at a time, for two
  minutes at most, and none from the same device for a minute after a no. See `PhoneAsk.kt`.
- Ctrl+Alt+Shift+F12 switches a hardware keyboard between the computer and the phone.

## Credits

[THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md), which the app also shows under Settings. Beyond what is in the
app, the tests use OkHttp MockWebServer (Apache-2.0) and stream-webrtc-android (Apache-2.0, WebRTC BSD).
