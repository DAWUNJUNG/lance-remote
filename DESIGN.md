# Design: Lance Remote

Unofficial, modified AGPL-3.0 fork of LewisOrton/tailremote (v2.5.1), including the X11 / RPM work of
iamcheyan/tailremotex11. Goal: one remote desktop suite, over Tailscale, where any device can
view and control any computer, several at once, with a keyboard that behaves the way the
viewer's fingers expect.

## Pieces

| Dir | What | Runs on |
|---|---|---|
| `macos/ windows/ linux/` | Host (upstream native hosts) | macOS, Windows, Debian/Ubuntu, RHEL/Fedora, Arch |
| `web/` | THE viewer UI. Single source, used by all viewers | any browser |
| `viewer/` | Desktop viewer app (Electron) | macOS, Windows, Linux (deb, rpm, AppImage) |
| `android/` | Android viewer app (Kotlin + WebView); also a host for the phone itself | Android 9+, as a host 13+ |

**One viewer UI.** `viewer/` and `android/` do not reimplement streaming or input. Each remote
screen is a web view on the host's own origin (`https://host:7443/display/<id>`). The app
intercepts requests for static assets and answers them from its bundled copy of `web/`;
`/api/*` and everything else goes to the host. So every fix in `web/` (key mapping above all)
works against ANY TailRemote host, including unmodified upstream 2.5.x hosts. Never modify the
host protocol in a way that breaks unmodified upstream hosts.

**Tiles are top-level web views, not iframes** (WebContentsView / android WebView), so
X-Frame-Options and third-party storage rules do not apply. Browsers without the app get
same-origin split view only (several displays of one host), so hosts send
`X-Frame-Options: SAMEORIGIN` instead of `DENY`.

**A phone as the host** (`android/…/Phone*.kt`, `web/phone-host.js`) speaks the same protocol as the computers, so
every viewer works with it. An accessibility service takes the input; a small HTTP server answers on port 7444 of the
phone's Tailscale addresses, with Direct mode's access code; `tailrtc`, through JNI, carries picture and input. The
picture comes from MediaProjection or, on the lock screen and before anybody allowed that, from the service's
screenshots (about three a second), both through the same H.264 encoder. What only a phone has goes over the input
channel as text: `phone:{…}` tells the page about the lock, `phone:wake`, `phone:key 7` and the like ask for something.
The page draws the number pad, because Android keeps the lock screen black, and the phone finds the real buttons by
what they are. One viewer at a time. How it is protected is in [SECURITY.md](SECURITY.md).

**Several viewers at once.** Hosts close the sessions of every *other* `clientId` when an offer
carries one, and close nothing when it carries none. Our web viewer omits `clientId`, so phone,
laptop and desktop can watch the same computer together. A host has 8 session slots.

## Bridge between app shell and web viewer

The shell defines `window.trNative` before any page script runs (preload / document-start script):

```ts
interface TrNative {
  kind: 'desktop' | 'android';
  clientPlatform: 'macos' | 'windows' | 'linux' | 'android';
  settings: { keymap: 'smart' | 'swap' | 'raw'; capsHangul: boolean; typedText?: boolean; lang?: string };
  ownsKeyRow?: boolean;                       // shell draws the touch key row, page hides its own
  touch?: boolean;                            // decides whether the page is in touch mode; absent: the page asks the browser
  modifiers?(codes: string[]): void;          // all held modifiers after each change; not called on page load
  settingsChanged?(s: { keymap: string; capsHangul: boolean; typedText: boolean }): void;  // user changed it in the page: shell saves it
  clipboardRead(): Promise<string>;           // text
  clipboardWrite(text: string): Promise<void>;
  state(s: ViewerState): void;                // web -> shell, on every change
  showKeyboard?(): void;                      // the page loaded again while the person typed: bring the keyboard back
  toggleKeys?(): void;                        // with ownsKeyRow: the page's key button opens the shell's own keys
}
interface ViewerState {
  phase: 'connecting' | 'connected' | 'auth' | 'locked' | 'failed';
  hostName?: string; hostPlatform?: 'macos' | 'windows' | 'linux';
  displayId?: string; displays?: { id: string; name: string; width: number; height: number; primary?: boolean }[];
  message?: string;
  healing?: boolean;   // phase is real; the page is still showing the last frame quietly
  watching?: boolean;  // view only: nothing pressed reaches the host
  sound?: boolean;     // the page's own sound button, while connected
}
```

The web viewer defines `window.trViewer` once started:

```ts
interface TrViewer {
  nativeKey(e: { type: 'keydown'|'keyup'; code: string; key?: string; repeat?: boolean;
                 shiftKey: boolean; ctrlKey: boolean; altKey: boolean; metaKey: boolean; capsLock?: boolean }): void;
  combo(id: string): void;       // id from the special-key list below
  combos(): { id: string; label: string; hint: string }[];  // that list for this host, in the language of the page
  chord(codes: string[]): void;  // host keys together, not remapped; 1-5 known codes; C/X/V with Ctrl/⌘ syncs the clipboard
  toggleModifier(code: string, lock?: boolean): void;  // hold or release a modifier for the next key or text; lock: until toggled again
  releaseAll(): void;            // shell calls it when a tile loses focus
  focusToolbar(): void;          // opens the toolbar and gives it the keyboard; Esc there gives it back
  selectDisplay(id: string): void;
  setSettings(s: Partial<TrNative['settings']>): void;
  nudge(reason: 'resume' | 'network'): void;  // check now, reconnect at once if dead
  setActive(active: boolean): void;  // default true; false = only the picture, releases keys
  setWatching(on: boolean, quiet?: boolean): void;  // view only; quiet: no message on the picture
  setSound(on: boolean): void;  // presses the sound button of the page
  setMuted(muted: boolean): void;  // transient, does not change the saved sound preference
  state(): ViewerState;
}
```

Members marked `?`, `nudge`, `setActive`, `combos`, `chord`, `toggleModifier`, `focusToolbar` and `setWatching` may be missing on older hosts' own pages: guard for that.
Absent `trNative` = plain browser; everything still works.

Mobile UX benchmark: Orca Mobile (MIT). Short drops heal silently with the last frame kept;
first connects and refusals show at once.

## Keyboard

Physical key codes (`KeyboardEvent.code`) go over the wire; the host's own layout and IME turn
them into text. Mapping lives in `web/input-keymap.js`, a pure module with no DOM access,
unit-tested as `(clientOS, hostOS, mode, event sequence) -> wire events`.

Modes: `smart` (default), `swap` (plain Ctrl/Cmd exchange, as upstream), `raw` (send as is).
Same OS family on both ends (mac-mac, win/linux-win/linux), `smart` = `raw`, except capsHangul.

### smart, macOS viewer -> Windows/Linux host

| Pressed | Sent |
|---|---|
| ⌘+letter/digit/symbol | Ctrl+same (⌘⇧Z -> Ctrl+Y) |
| ⌃+key | Ctrl+key (terminal ⌃C keeps working) |
| right ⌘ alone, or ⌘ tapped alone | Win/Super tap |
| ⌥+key | Alt+key |
| ⌘Tab, ⌘⇧Tab, ⌘` | Alt+Tab, Alt+Shift+Tab, Alt+Esc (Alt stays down until ⌘ is released) |
| ⌘Q | Alt+F4 |
| ⌘←/→, ⌘↑/↓ | Home/End, Ctrl+Home/End (Shift preserved) |
| ⌥←/→, ⌥⌫, ⌥⌦ | Ctrl+←/→, Ctrl+Backspace, Ctrl+Delete |
| ⌘⌫ | Shift+Home, Backspace |
| ⌘⌥⎋ | Ctrl+Shift+Esc |
| ⌃⌘Q | Win+L |
| ⌘⇧3, ⌘⇧4, ⌘⇧5 | Win+PrintScreen, Win+Shift+S (both on Linux: PrintScreen) |
| ⌘Space, ⌃Space, Lang1/HangulMode, CapsLock if capsHangul | 한/영 (`Lang1`) |

### smart, Windows/Linux viewer -> macOS host

| Pressed | Sent |
|---|---|
| Ctrl+letter/digit/symbol | ⌘+same (Ctrl+Y -> ⌘⇧Z) |
| Win+letter | ⌃+letter (Win+C is terminal ⌃C) |
| Win tapped alone | ⌘Space (Spotlight) |
| Alt+key | ⌥+key |
| Alt+Tab, Alt+Shift+Tab | ⌘Tab, ⌘⇧Tab (⌘ held until Alt is released) |
| Alt+F4 | ⌘Q |
| Ctrl+Tab, Ctrl+Shift+Tab, Ctrl+Space | unchanged |
| Home/End, Ctrl+Home/End | ⌘←/→, ⌘↑/↓ (Shift preserved) |
| Ctrl+←/→, Ctrl+Backspace, Ctrl+Delete | ⌥←/→, ⌥⌫, ⌥⌦ |
| PrintScreen, Win+Shift+S | ⌘⇧3, ⌘⇧4 |
| Win+L | ⌃⌘Q |
| Lang1/HangulMode, right Alt if it reports as Hangul | `HangulMode` |

Invariants, tested: every wire keydown gets exactly one keyup; no modifier is left down after
any sequence, blur or disconnect; auto-repeat keeps working; modifiers used with the mouse
(⌘-click -> Ctrl-click, Ctrl-click -> ⌘-click) follow the same mapping; the sent modifier mask
always equals the wire state.

Special-key ids for `combo`: `app-switch`, `close-window`, `win`, `lock`, `ctrl-alt-del`,
`task-manager`, `screenshot`, `screenshot-area`, `hangul`, `hanja`, `esc`, `show-desktop`,
`spotlight`, `mission-control`. Each resolves per host OS. The web toolbar shows them in a
menu, only those that mean something on the current host.

### System shortcuts

⌘Tab, Alt+Tab, Win, ⌘Space and friends are taken by the local OS before a page sees them. The
desktop viewer captures them while a remote tile has focus and forwards them via `nativeKey`. Every press is an
ordinary down and up, CapsLock too.
Capture must stop the moment the window or tile loses focus, and there is always a local escape:
**Ctrl+Alt+Shift+F12** (also ⌃⌥⇧⌘⎋ on macOS) toggles capture.
**Ctrl+Alt+Shift+M** leads to the bars: the app's, then the page's toolbar (`focusToolbar`; in a plain
browser at once), and Esc back to the screen. The toolbar carries `data-keys-here` while the keyboard
is in it. While a card covers the screen no key goes to the remote.

## Words

One word per thing in every product; Korean in 해요체. A message says what happened and what to do next.
What a host sends in English is translated by the viewer (`localizeError`); the original only goes
into the copied diagnostics.

| Thing | Korean | English | Not |
|---|---|---|---|
| the computer being controlled | 원격 컴퓨터 | remote computer | 호스트, 상대 컴퓨터, 데스크톱 |
| the one in front | 이 컴퓨터, 이 기기 | this computer, this device | |
| six characters at the end of the link | 접속 코드 | access code | 암호, 토큰, 액세스 코드 |
| a screen of the remote computer | 모니터 | monitor | 디스플레이 |
| one made by software | 가상 모니터 | virtual monitor | 가상 디스플레이 |
| a tile of the viewer | 화면 | screen | |
| key mode `smart` | 자동으로 맞추기 | Translate | |
| key mode `swap` | Ctrl과 ⌘ 맞바꾸기 | Swap Ctrl/⌘ | |
| key mode `raw` | 누른 그대로 | As pressed | |

## Identity and updates

Not affiliated with the upstream author; the README says so. Names users see, in every
language: "Lance Remote" (host, Android app), "Lance Remote Viewer" (desktop app); files
`LanceRemote-…`, Linux packages, services and command `lance-remote…`. The ids keep the old name,
because permissions are granted to them: `com.dawunjung.tailremote` (macOS host),
`com.dawunjung.tailremote.viewer`, `com.dawunjung.tailremote.android`. So do
the protocol, headers, storage keys and names inside the source.
Repo: `DAWUNJUNG/lance-remote`. Update manifest:
`https://github.com/DAWUNJUNG/lance-remote/releases/latest/download/latest.json`; downloads only
from `https://github.com/DAWUNJUNG/lance-remote/releases/download/`. No request ever goes to
tailremote.com; locale packs are bundled.

All products read the one signed `latest.json`; format and key in `shared/update_trust.h`. Verify
the Ed25519 signature over the raw bytes before parsing, then URL prefix, strictly newer version
and SHA-256; fail closed. Android and macOS also require the package to carry the running app's
signing certificate. A failed update leaves the old
version running: on a remote computer it may be the only way in.

## Rules

- Never commit real host names, tailnet names, IPs, tokens or personal data.
- Reuse before writing; no new runtime dependency when the platform does it.
- Keep upstream structure so later upstream merges stay possible.
- Commit messages English, conventional commits.
