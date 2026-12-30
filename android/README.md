# TailRemote Viewer for Android

A Kotlin shell around the shared viewer in `web/`. Every remote screen is a WebView on the computer's own
origin; the viewer's files come from the app, only `/api/*` goes to the computer. Android 9 or newer.

## Build and test

JDK 17 and the Android SDK are enough.

```sh
./gradlew testDebugUnitTest            # keys, addresses, updates, bridge messages
./gradlew connectedDebugAndroidTest    # two fake computers (HTTPS + WebRTC) inside the emulator
./gradlew assembleRelease -PappVersion=2.5.101
```

The emulator tests are written for an API 35 `google_apis` image. Debug builds trust a certificate for `localhost` that is generated during the build; release
builds trust the system's certificates only.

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
  (`/api/peers`), and otherwise takes an address or a QR code.
- Ctrl+Alt+Shift+F12 switches a hardware keyboard between the computer and the phone.

## Credits

Key handling borrows ideas from [TailDesk Mobile](https://github.com/akari-sora/taildesk-mobile) (AGPL-3.0).
The app contains AndroidX and Material Components, Kotlin, and ZXing with zxing-android-embedded (all
Apache-2.0). The tests use OkHttp MockWebServer (Apache-2.0) and stream-webrtc-android (Apache-2.0, WebRTC BSD).
