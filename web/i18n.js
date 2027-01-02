export const I18N_VERSION = '722f7f982d63';

/** What each language calls itself. */
export const LANGUAGE_NAMES = {
  en: 'English',
  ko: '한국어',
  ja: '日本語',
  'zh-Hans': '简体中文',
  'zh-Hant': '繁體中文',
  de: 'Deutsch',
  es: 'Español',
  fr: 'Français',
  pt: 'Português',
};
export const SUPPORTED_LOCALES = Object.keys(LANGUAGE_NAMES);

const SUPPORTED_SET = new Set(SUPPORTED_LOCALES);
const STORAGE_PREFIX = 'tailremote.i18n.';
const CHOICE_KEY = 'tailremote.language';

const EN_DICT = {
  "stage.aria": "Remote screen",
  "hud.connecting": "Connecting…",
  "hud.waiting": "Waiting…",
  "hud.loss": "{pct}% loss",
  "net.slowHint": "Slow connection",
  "net.slowHintCheckRelay": "Slow connection · Check relay in Stream",
  "net.switchedH264": "Switched to H.264 for smoother playback.",
  "toast.dismiss": "Dismiss",
  "drop.downloads.title": "Downloads",
  "drop.desktop.title": "Desktop",
  "drop.clipboard.title": "Clipboard",
  "drop.default": "Default",
  "drop.copyToDesktop": "Copy to Desktop",
  "drop.copyToFolder": "Copy to {name}",
  "drop.copyToDownloads": "Copy to Downloads",
  "drop.pasteInto": "Drop to paste into {name}",
  "mouse.controls": "Mouse controls",
  "mouse.left.aria": "Left click or hold to drag",
  "mouse.mid.aria": "Middle click or hold to drag",
  "mouse.right.aria": "Right click or hold to drag",
  "keys.special": "Special keys",
  "keys.hide": "Hide keyboard",
  "conn.connecting": "Connecting to the remote computer…",
  "conn.connectingTo": "Connecting to {name}…",
  "conn.authPrompt": "Enter the access code",
  "conn.authPlaceholder": "Access code",
  "conn.connect": "Connect",
  "conn.badToken": "That code isn’t right. Check it on the remote computer and enter it again.",
  "conn.switchDirection": "Disconnect and switch",
  "conn.cancel": "Cancel",
  "conn.reconnect": "Reconnect",
  "conn.failed": "Couldn’t connect. Check that the remote computer is on and that both devices are on Tailscale or the same network.",
  "ai.copy": "Copy to ask an AI",
  "ai.copied": "Copied · Paste to AI",
  "conn.enableDataSaver": "Enable Data Saver",
  "conn.tryH264": "Switch to H.264",
  "conn.diagIce": "Connecting to the remote computer…",
  "conn.diagNoVideo": "Connected · waiting for video…",
  "conn.diagDecode": "Connected · starting video…",
  "conn.slowPicture": "The connection is slow. The picture is on its way…",
  "conn.oldPicture": "Slow connection: this is an old picture. Clicks and keys already work.",
  "conn.typingLost": "The connection dropped, so some of what you typed may not have arrived. Check the screen.",
  "conn.tooSlow": "The connection is too slow for a picture.",
  "conn.addVirtual": "Add virtual monitor",
  "conn.sameDevice": "This is the computer you are using. Choose another one from the Lance Remote menu.",
  "conn.displayGone": "This monitor is off or unplugged. Choose another monitor.",
  "conn.displayMissing": "This monitor is off or unplugged. It comes back here when it is on again.",
  "conn.needScreenPerm": "On the remote Mac, open System Settings › Privacy & Security and allow screen recording for Lance Remote.",
  "conn.noDisplay": "The remote computer has no monitor that is on. Turn one on or add a virtual monitor.",
  "conn.desktopUnavailable": "Nobody is signed in on the remote computer. Sign in there, then reconnect.",
  "conn.desktopRoot": "Lance Remote runs as root on the remote computer. Sign in there and start it as your regular user.",
  "conn.noWebRTC": "This browser can’t show the remote screen. Open this page in another browser.",
  "conn.directionSwitched": "The remote computer started to control this one, so this connection has ended.",
  "conn.lost": "Connection lost. Check the internet and the remote computer, then reconnect.",
  "unlock.title": "Unlock the remote computer",
  "unlock.password": "Sign-in password of that computer",
  "unlock.submit": "Unlock",
  "unlock.incorrect": "Incorrect password. Try again.",
  "unlock.limited": "Too many attempts. Try again in a minute.",
  "unlock.failed": "Could not unlock. Try again.",
  "unlock.unavailable": "This has to be unlocked at the remote computer itself. Unlock it there, then reconnect.",
  "conn.sessionLocked": "The remote computer is locked. Unlock it there, then reconnect.",
  "conn.reverseControl": "{name} is controlling this computer. Switching ends that connection.",
  "conn.kept": "Existing connection kept.",
  "toolbar.aria": "Toolbar",
  "toolbar.pin": "Pin toolbar",
  "toolbar.pinTitle": "Pin toolbar (keep visible)",
  "toolbar.unpinTitle": "Unpin toolbar (auto-hide)",
  "toolbar.display": "Monitor",
  "toolbar.displayTitle": "Monitor & resolution",
  "toolbar.stream": "Stream",
  "toolbar.streamTitle": "Stream & connection",
  "toolbar.sound": "Sound",
  "toolbar.mute": "Mute remote sound",
  "toolbar.unmute": "Unmute remote sound",
  "toolbar.mouseAria": "Move the pointer like a mouse",
  "touch.mouse": "Slide to move the pointer, tap to click. Hold for a right click.",
  "touch.direct": "Tap where you want to click. Hold for a right click.",
  "toolbar.keys": "Keyboard",
  "bar.mouse": "Trackpad",
  "guide.mode": "How fingers work",
  "guide.trackpad": "Trackpad",
  "guide.title": "Gestures",
  "guide.hidden": "Hidden",
  "guide.small": "Small",
  "guide.large": "Large",
  "guide.slide": "Slide one finger",
  "guide.tap": "Tap",
  "guide.hold": "Hold",
  "guide.twoTap": "Tap with two fingers, or hold",
  "guide.holdSlide": "Hold, then slide",
  "guide.twoSlide": "Slide two fingers",
  "guide.spread": "Spread two fingers",
  "guide.threeUp": "Three fingers up",
  "guide.threeDown": "Three fingers down",
  "guide.threeSide": "Three fingers sideways",
  "guide.threeRight": "Three fingers to the right",
  "guide.fingers": "Every gesture",
  "guide.pointer": "Moves the pointer",
  "guide.click": "Click",
  "guide.clickThere": "Click right there",
  "guide.rightClick": "Right click",
  "guide.drag": "Drag",
  "guide.scroll": "Scroll",
  "guide.zoom": "Zoom the picture",
  "guide.pan": "Move the picture",
  "guide.windows": "Show all windows",
  "guide.desktops": "Change the desktop",
  "guide.likeThere": "As on the phone itself",
  "guide.zoomed": "While the picture is zoomed in, three fingers move it.",
  "bar.touch": "Touch",
  "bar.keyboard": "Keyboard",
  "bar.keys": "Keys",
  "bar.monitor": "Monitor",
  "bar.quality": "Quality",
  "bar.controls": "Controls",
  "bar.fold": "Hide the controls",
  "bar.unfold": "Show the controls",
  "watch.stop": "Control the computer again",
  "watch.button": "View only",
  "watch.title": "View only: nothing you press reaches the computer",
  "watch.on": "View only is on. Nothing you press reaches the computer.",
  "watch.off": "You can control the computer again.",
  "toolbar.fullscreen": "Full screen",
  "toolbar.exitFullscreen": "Exit full screen",
  "toolbar.fullscreenAria": "Toggle full screen",
  "toolbar.showControls": "Show controls",
  "toolbar.remoteInput": "Remote text input",
  "panel.displays": "Monitors",
  "panel.scale": "Scale",
  "panel.fit": "Fit",
  "panel.actual": "1:1",
  "panel.openNewTab": "Open in new tab",
  "panel.openNamedNewTab": "Open {name} in new tab",
  "panel.removeVirtual": "Remove virtual monitor",
  "panel.addVirtualRow": "+ Add virtual monitor",
  "panel.addingVirtualDriver": "Setting up the virtual monitor… If the remote computer asks about a driver, approve it there.",
  "panel.addVirtualTitle": "Create a virtual monitor that fits this screen",
  "panel.streamMode": "Mode",
  "panel.dataSaver": "Data Saver",
  "panel.streamModeDesc": "Sharp image with best smoothness when possible. Data Saver uses less bandwidth.",
  "panel.statsHud": "Stats HUD",
  "panel.off": "Off",
  "panel.on": "On",
  "sas.requiresUnlock": "To send Ctrl+Alt+Del, turn on Remote Unlock in Lance Remote on the remote computer.",
  "panel.advanced": "Advanced & diagnostics",
  "panel.relayFixAction": "Copy AI fix prompt",
  "panel.relayFixCopied": "Copied",
  "panel.relayFixPrompt": "Read https://github.com/DAWUNJUNG/lance-remote/blob/main/SKILL.md and diagnose why Lance Remote on {host} is relayed via {path}{detail}, then help me switch to a direct P2P connection.",
  "mode.retina": "Retina",
  "mode.retinaAria": "Retina scaling",
  "mode.retinaNote": "macOS uses 1× or 2× scaling.",
  "mode.match": "Match my screen",
  "mode.matchSize": "Match my screen ({size})",
  "mode.matchedSize": "Matched ({size})",
  "mode.matchVirtualTitle": "Apply this resolution to the virtual monitor",
  "mode.matchPhysicalTitle": "Change the resolution of the remote Mac’s monitor",
  "mode.restore": "Restore",
  "mode.useVirtual": "Use a virtual monitor",
  "mode.noPhysicalMonitor": "No monitor is connected. Add a virtual monitor to match this screen.",
  "mode.hostResolution": "Remote resolution",
  "transfer.uploadFailed": "Upload failed.",
  "transfer.networkError": "Network error during upload.",
  "transfer.copiedOn": "Copied on {name}",
  "transfer.copy": "Copy",
  "transfer.pasteTo": "Paste to {name}",
  "transfer.paste": "Paste",
  "transfer.downloadLabel": "Download \"{name}\" ({size})",
  "transfer.download": "Download",
  "transfer.fileLeftThere": "“{file}” is on {name}. Copy it there again, choose Download, then drop it here.",
  "transfer.filesLeftThere": "The {count} files are on {name}. Copy them there again, choose Download, then drop them here.",
  "transfer.pictureLeftThere": "What you copied on {name}, such as a picture, can’t be pasted here. Save it as a file there, copy the file, choose Download, then drop it here.",
  "transfer.fileCount": "{count} files",
  "transfer.queueAria": "File transfers",
  "transfer.queueTitle": "Transfers ({active} active)",
  "transfer.queueDone": "Transfers",
  "transfer.collapse": "Collapse",
  "transfer.expand": "Expand",
  "transfer.cancel": "Cancel",
  "transfer.cancelled": "Cancelled",
  "transfer.emptyFolder": "No files found in dropped folder.",
  "transfer.savedToDownloads": "Saved to Downloads",
  "transfer.savedToDesktop": "Saved to Desktop",
  "transfer.copiedToClipboard": "Copied to remote clipboard",
  "transfer.toastSavedDownloads": "Saved to Downloads · {summary}",
  "transfer.toastSavedDesktop": "Saved to Desktop · {summary}",
  "transfer.toastCopiedClipboard": "Copied to remote clipboard · {summary}",
  "transfer.savedToFolder": "Saved to {name}",
  "transfer.toastSavedFolder": "Saved to {name} · {summary}",
  "transfer.toastPastedInto": "Pasted into {name} · {summary}",
  "transfer.toastPasteManual": "Copied to remote clipboard — press {shortcut}",
  "transfer.etaSeconds": "{s}s left",
  "transfer.etaMinutes": "{m}m {s}s left",
  "transfer.folderProgress": "{name}/ ({done}/{total} files)",
  "transfer.multiProgress": "{count} items ({done}/{total} files)",
  "update.buttonAria": "Update the remote computer",
  "update.buttonTitle": "Update Lance Remote on the remote computer ({version})",
  "update.panelTitle": "New Version",
  "update.action": "Update remote computer",
  "update.downloading": "Downloading v{version}… {pct}%",
  "update.verifying": "Verifying update…",
  "update.installing": "Installing & restarting…",
  "update.reconnectingTitle": "Updating the remote computer ({version})…",
  "update.reconnectingSub": "This page reconnects by itself when Lance Remote has restarted there.",
  "update.completedToast": "Remote computer updated ({version})",
  "update.failed": "Couldn’t update. The current version still works. Try again in a moment.",
  "keys.button": "Keys",
  "keys.mode": "Shortcuts",
  "keys.mode.smart": "Translate",
  "keys.mode.swap": "Swap Ctrl/⌘",
  "keys.mode.raw": "As pressed",
  "keys.modeDesc.smart": "Shortcuts you know do the same thing on the other computer. For example, copy is copy everywhere.",
  "keys.modeDesc.swap": "Only Ctrl and ⌘ change places.",
  "keys.modeDesc.raw": "Every key is sent exactly as you press it.",
  "keys.capsHangul": "Caps Lock as Korean/English key",
  "keys.typedText": "Show what I type above the keys",
  "keys.typedHint": "Goes to the computer as you type",
  "combo.hangul": "Korean/English",
  "combo.hanja": "Hanja",
  "combo.esc": "Escape",
  "combo.win": "Start menu",
  "combo.app-switch": "Previous app",
  "combo.show-desktop": "Show desktop",
  "combo.close-window": "Close window",
  "combo.screenshot": "Screenshot",
  "combo.screenshot-area": "Capture area",
  "combo.task-manager": "Task Manager",
  "combo.force-quit": "Force quit",
  "combo.lock": "Lock screen",
  "combo.ctrl-alt-del": "Security options",
  "combo.spotlight": "Spotlight",
  "combo.mission-control": "Mission Control",
  "combo.back": "Back",
  "combo.home": "Home",
  "combo.recents": "Recent apps",
  "combo.notifications": "Notifications",
  "combo.wake": "Turn the screen on",
  "phone.off": "The phone’s screen is off",
  "phone.locked": "The phone is locked",
  "phone.pin": "Enter the phone’s PIN",
  "phone.password": "Enter the phone’s password",
  "phone.padHint": "The lock screen stays black in the picture. What you enter here goes straight to the phone and isn’t kept.",
  "phone.pattern": "It opens with a pattern, which can’t be drawn from here. Unlock it by hand, or switch the phone to a PIN.",
  "phone.sim": "It asks for the SIM card’s PIN. Enter that on the phone itself.",
  "phone.delete": "Delete",
  "phone.enter": "Enter",
  "phone.notPressed": "That didn’t reach the lock screen. Please try again",
  "phone.wrong": "That didn’t open it. Please try again",
  "phone.linkTitle": "This phone lets you in with its link",
  "phone.linkWhere": "On the phone, open Lance Remote, then Settings and “Control this phone”. Scan the QR code there, or open the link from there.",
  "phone.askTitle": "Allow this device on the phone",
  "phone.askWhere": "The phone asks you there once. After that this device connects by itself. You can also scan the QR code on the phone, under Settings, “Control this phone”.",
  "phone.ask": "Ask the phone",
  "phone.askedTitle": "Now allow it on the phone",
  "phone.askedWhere": "Check that the phone shows the number {number} too, then press “Allow” there.",
  "phone.askRefused": "It was not allowed on the phone, or nobody answered.",
  "phone.askLater": "The phone cannot be asked right now. Try again in a minute.",
  "gate.askTitle": "This computer doesn’t know this device yet",
  "gate.askWhere": "It asks only once. Somebody has to say yes at the computer, or on a device that may already connect.",
  "gate.ask": "Ask to connect",
  "gate.askedTitle": "Now allow this device",
  "gate.askedWhere": "Check that the computer also shows the number {number}, then press “Allow” there. On a device that may already connect: Stream, then Devices.",
  "gate.askRefused": "It wasn’t allowed, or nobody answered.",
  "gate.askLater": "You can ask again in a minute.",
  "conn.inUse": "{name} is using this computer",
  "conn.inUseWhere": "Only one device can connect at a time. If you use it here, the other one is disconnected.",
  "devices.title": "Devices",
  "devices.desc": "Only these devices can connect to this computer.",
  "devices.descOff": "Every device in your Tailscale network can connect to this computer.",
  "devices.allow": "Allow",
  "devices.refuse": "Don’t allow",
  "devices.remove": "Remove",
  "devices.removeSure": "Really remove?",
  "devices.here": "This device",
  "devices.new": "New devices",
  "devices.ask": "Ask first",
  "devices.letIn": "Let in",
  "devices.wants": "{name} wants to connect",
  "devices.number": "Number {number}",
  "devices.was.connected": "connected",
  "devices.was.allowed": "allowed",
  "devices.was.refused": "not allowed",
  "devices.was.removed": "removed",
  "phone.slow": "This is a slow preview",
  "phone.share": "Allow screen sharing",
  "phone.byHand": "Please press the button in the picture to allow it",
  "phone.black": "Some screens stay black, such as bank apps and passwords. Android protects them.",
  "phone.buttons": "Outlined buttons can be pressed. Android hides the rest of this screen.",
  "phone.hand": "Press this one on the phone itself",
  "phone.handHint": "Android takes no touch from afar when a permission, an app or Play Protect is to be confirmed.",
  "phone.ended": "This connection was ended on the phone. Reconnect to go on here.",
  "phone.silent": "The phone isn’t allowed to show who is connected. On the phone, allow Lance Remote’s notifications, then reconnect.",
  "split.title": "Split view",
  "split.panes": "{count} screens at once",
  "split.single": "One screen",
  "split.refused": "Lance Remote on the remote computer doesn’t allow split view in a browser. Update it there, or use the Lance Remote Viewer app to see several screens at once.",
  "panel.auto": "Auto",
  "panel.language": "Language",
  "conn.full": "The remote computer can’t take another connection. Try again in a moment, or disconnect the others.",
  "conn.takeOver": "Use it here",
  "conn.takenOver": "Another device connected, so this connection has ended. Reconnect to go on here.",
  "panel.licenses": "Open source licences",
  "panel.zoomHint": "Pinch to zoom, or double-tap, hold and slide up or down.",
  "panel.sendHint": "To send files, drag them onto this screen.",
  "stage.leave": "Press Ctrl+Alt+Shift+M to go to the toolbar.",
  "conn.remote": "remote computer",
  "conn.authWhere": "It is the last 6 characters of the link under LAN / VPN in the Lance Remote window on the remote computer. Scanning the QR code there connects without it.",
  "conn.notChecked": "The remote computer can’t be reached, so this wasn’t checked. Try again in a moment.",
  "conn.troubleHost": "Something is wrong on the remote computer. Still trying. If this goes on, restart Lance Remote there.",
  "conn.troubleNetwork": "The remote computer doesn’t answer. Still trying. Check that it is on and connected.",
  "net.direct": "Direct",
  "net.peerRelay": "Through another device",
  "net.relay": "Through a relay",
  "stats.sender": "Sending side",
  "stats.receiver": "Receiving side",
  "stats.connection": "Connection",
  "stats.dropped": "{count} frames skipped",
  "err.request": "The remote computer couldn’t do that. Try again.",
  "err.response": "The remote computer sent an answer that makes no sense here. Reconnect.",
  "err.sessionClosed": "This connection has ended. Reconnect to go on.",
  "err.inUse": "Another device is using this computer.",
  "err.denied": "This device isn’t allowed to connect. Sign in to Tailscale with the same account, or use the link from the Lance Remote window.",
  "err.accessEnded": "This link no longer works. Get a new one from the Lance Remote window on the remote computer.",
  "err.tailscale": "Tailscale on the remote computer is reconnecting. Try again in a moment.",
  "err.signIn": "Sign in on the remote computer first, then try again.",
  "err.virtual": "The virtual monitor couldn’t be changed. Try again.",
  "err.virtualMissing": "Virtual monitors aren’t set up there yet. Add one in the Lance Remote window on the remote computer first.",
  "err.virtualOff": "Virtual monitors aren’t available on the remote computer.",
  "err.approval": "It was not approved on the remote computer. Try again and approve it there.",
  "err.resolution": "This monitor can’t show that size. Choose another one.",
  "err.sizeFixed": "The size of this monitor can’t be changed from here. A virtual monitor can.",
  "err.onlyDisplay": "This is the only monitor, so it can’t be removed.",
  "err.fileGone": "The file is no longer there. Copy it again on the remote computer.",
  "err.clipboard": "Couldn’t copy between the computers. Copy it again.",
  "err.tooBig": "That is too big to copy this way. Send it as a file.",
  "err.save": "Couldn’t save it there. Check the folder and the free space on the remote computer.",
  "update.none": "This is already the newest version.",
  "update.verify": "The downloaded file isn’t right, so the update was stopped. Nothing was changed. Try again.",
  "update.download": "Couldn’t download the update. Check the internet on the remote computer and try again.",
  "update.manual": "This can’t be updated from here. Download the new version from GitHub on the remote computer.",
  "update.reverted": "The new version didn’t start, so the previous one was put back. You can go on as before.",
  "stats.hardware": "HW",
  "stats.fps": "{n} fps",
  "stats.latency": "{ms} ms RTT",
  "stats.perFrame": "{ms} ms/f",
  "display.virtual": "Virtual monitor",
  "display.builtin": "Built-in monitor",
  "display.number": "Monitor {n}",
};

const packs = Object.create(null);
const inFlight = new Map();
const listeners = new Set();
let localeOverride = null;
let currentLang = 'en';
let languageListenerBound = false;

function storageKey(lang) {
  return STORAGE_PREFIX + lang + '.' + I18N_VERSION;
}

function validatePack(obj) {
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return null;
  const proto = Object.getPrototypeOf(obj);
  if (proto !== Object.prototype && proto !== null) return null;
  const out = Object.create(null);
  let count = 0;
  for (const [k, v] of Object.entries(obj)) {
    if (typeof v !== 'string') return null;
    if (!Object.prototype.hasOwnProperty.call(EN_DICT, k)) continue;
    out[k] = v;
    count++;
  }
  return count > 0 ? out : null;
}

function readCachedPack(lang) {
  try {
    if (typeof localStorage === 'undefined') return null;
    const key = storageKey(lang);
    const raw = localStorage.getItem(key);
    if (!raw) return null;
    const valid = validatePack(JSON.parse(raw));
    if (!valid) {
      localStorage.removeItem(key);
      return null;
    }
    return valid;
  } catch {
    return null;
  }
}

function writeCachedPack(lang, pack) {
  try {
    if (typeof localStorage === 'undefined') return;
    const prefix = STORAGE_PREFIX + lang + '.';
    const key = storageKey(lang);
    const stale = [];
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (k && k.startsWith(prefix) && k !== key) stale.push(k);
    }
    for (const k of stale) localStorage.removeItem(k);
    localStorage.setItem(key, JSON.stringify(pack));
  } catch {}
}

// Packs are flat .js files next to this one because every host serves those, old ones included.
// The specifier is computed so that the bundler leaves them as separate files.
function fetchPack(lang) {
  const existing = inFlight.get(lang);
  if (existing) return existing;
  const url = './i18n-' + lang + '.js?v=' + I18N_VERSION;
  const promise = import(url)
    .then((module) => validatePack(module.default), () => null)
    .finally(() => inFlight.delete(lang));
  inFlight.set(lang, promise);
  return promise;
}

function matchSupportedLanguage(raw) {
  if (!raw || typeof raw !== 'string') return null;
  const s = raw.trim();
  if (!s) return null;
  if (SUPPORTED_SET.has(s)) return s;
  const lower = s.toLowerCase();
  if (lower.startsWith('zh')) {
    if (lower.includes('hans')) return 'zh-Hans';
    if (lower.includes('hant') || lower.includes('tw') || lower.includes('hk') || lower.includes('mo')) {
      return 'zh-Hant';
    }
    return 'zh-Hans';
  }
  const base = lower.split(/[-_]/)[0];
  return SUPPORTED_SET.has(base) ? base : null;
}

export function normalizeLanguage(raw) {
  return matchSupportedLanguage(raw) ?? 'en';
}

export function detectBrowserLanguage() {
  if (typeof navigator === 'undefined') return 'en';
  const list = Array.isArray(navigator.languages) && navigator.languages.length
    ? navigator.languages
    : (navigator.language ? [navigator.language] : []);
  for (const raw of list) {
    const matched = matchSupportedLanguage(raw);
    if (matched) return matched;
  }
  return 'en';
}

/** What the person chose on this page: a supported language, or '' to follow the system. */
export function chosenLanguage() {
  try {
    const chosen = localStorage.getItem(CHOICE_KEY);
    return SUPPORTED_SET.has(chosen) ? chosen : '';
  } catch {
    return '';
  }
}

export function chooseLanguage(lang) {
  try {
    localStorage.setItem(CHOICE_KEY, lang);
  } catch {}
  return setLocale(lang);
}

localeOverride = chosenLanguage() || null;
currentLang = localeOverride || detectBrowserLanguage();
if (currentLang !== 'en') {
  const cached = readCachedPack(currentLang);
  if (cached) packs[currentLang] = cached;
}

export function t(key, vars) {
  const table = packs[currentLang];
  let text = (table && table[key]) ?? (Object.prototype.hasOwnProperty.call(EN_DICT, key) ? EN_DICT[key] : key);
  if (vars) {
    for (const [k, v] of Object.entries(vars)) {
      text = text.replaceAll('{' + k + '}', String(v));
    }
  }
  return text;
}

const appliedText = new WeakMap();
const appliedTitle = new WeakMap();
const appliedPlaceholder = new WeakMap();
const appliedAria = new WeakMap();

export function applyDomI18n(root = document) {
  for (const el of root.querySelectorAll('[data-i18n]')) {
    if (appliedText.has(el) && el.textContent !== appliedText.get(el)) continue;
    const next = t(el.dataset.i18n);
    el.textContent = next;
    appliedText.set(el, next);
  }
  for (const el of root.querySelectorAll('[data-i18n-title]')) {
    if (appliedTitle.has(el) && el.title !== appliedTitle.get(el)) continue;
    const next = t(el.dataset.i18nTitle);
    el.title = next;
    appliedTitle.set(el, next);
  }
  for (const el of root.querySelectorAll('[data-i18n-placeholder]')) {
    if (appliedPlaceholder.has(el) && el.placeholder !== appliedPlaceholder.get(el)) continue;
    const next = t(el.dataset.i18nPlaceholder);
    el.placeholder = next;
    appliedPlaceholder.set(el, next);
  }
  for (const el of root.querySelectorAll('[data-i18n-aria]')) {
    const cur = typeof el.getAttribute === 'function' ? el.getAttribute('aria-label') : undefined;
    if (appliedAria.has(el) && cur !== undefined && cur !== appliedAria.get(el)) continue;
    const next = t(el.dataset.i18nAria);
    el.setAttribute('aria-label', next);
    appliedAria.set(el, next);
  }
}

export function getLanguage() {
  return currentLang;
}

export function onLanguageChange(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

function notifyListeners(lang) {
  for (const fn of listeners) {
    try { fn(lang); } catch {}
  }
}

function applyDom(lang) {
  if (typeof document !== 'undefined') {
    document.documentElement.lang = lang;
    applyDomI18n(document);
  }
}

function applyTargetLanguage(next) {
  const prev = currentLang;
  currentLang = next;
  if (next === 'en') {
    applyDom('en');
    if (prev !== 'en') notifyListeners('en');
    return Promise.resolve(true);
  }
  if (!packs[next]) {
    const cached = readCachedPack(next);
    if (cached) packs[next] = cached;
  }
  if (packs[next]) {
    applyDom(next);
    if (prev !== next) notifyListeners(next);
    return Promise.resolve(true);
  }
  applyDom('en');
  if (prev !== next) notifyListeners(next);
  return fetchPack(next).then((pack) => {
    if (!pack) return false;
    packs[next] = pack;
    writeCachedPack(next, pack);
    if (currentLang !== next) return false;
    applyDom(next);
    notifyListeners(next);
    return true;
  });
}

export function setLocale(lang) {
  if (lang === null || lang === undefined || lang === '') {
    localeOverride = null;
    return applyTargetLanguage(detectBrowserLanguage());
  }
  localeOverride = normalizeLanguage(lang);
  return applyTargetLanguage(localeOverride);
}

export function initLanguage() {
  const apply = () => applyTargetLanguage(localeOverride || detectBrowserLanguage());
  const pending = apply();
  if (!languageListenerBound && typeof window !== 'undefined') {
    languageListenerBound = true;
    window.addEventListener('languagechange', () => {
      if (!localeOverride) apply();
    });
    // The other screens that are open.
    window.addEventListener('storage', ({ key }) => {
      if (key === CHOICE_KEY) setLocale(chosenLanguage());
    });
  }
  return pending;
}

// What the hosts send, in the order to try; they only speak English.
const HOST_SENTENCES = [
  [/^This device is not allowed yet/, 'gate.askTitle'],
  [/^(The other person said no|Nobody answered)/, 'gate.askRefused'],
  [/virtual displays? (?:is disabled|unavailable)|windows on arm/i, 'err.virtualOff'],
  [/display mode changes are (?:only|not)/i, 'err.sizeFixed'],
  [/virtual display (?:not found|is unavailable)/i, 'conn.displayGone'],
  [/administrator (?:approval|privileges)/i, 'err.approval'],
  [/only active display/i, 'err.onlyDisplay'],
  [/driver is not installed/i, 'err.virtualMissing'],
  [/virtual display|\bdriver\b/i, 'err.virtual'],
  [/could not identify physical monitor/i, 'mode.noPhysicalMonitor'],
  [/configure displays|display mode|that resolution|original mode|display (?:size|dimensions)/i, 'err.resolution'],
  [/^(?:the selected |this )?display (?:is )?(?:not found|unavailable|disconnected|no longer available)|could not switch display/i, 'conn.displayGone'],
  [/session (?:is )?closed|host shutting down/i, 'err.sessionClosed'],
  [/already controlling|is controlling this one|another device is using/i, 'err.inUse'],
  [/host is locked/i, 'conn.sessionLocked'],
  [/session limit reached/i, 'conn.full'],
  [/too many (?:failed )?attempts/i, 'unlock.limited'],
  [/invalid access token|incorrect passcode/i, 'conn.badToken'],
  [/access has expired|token revoked|direct network is disabled/i, 'err.accessEnded'],
  [/authentication required|enter the passcode/i, 'conn.authPrompt'],
  [/tailscale (?:is reconnecting|ip address|address unavailable)/i, 'err.tailscale'],
  [/access denied|(?:access|connection) required|unknown host|open this action from|another tailnet device/i, 'err.denied'],
  [/this is your own/i, 'conn.sameDevice'],
  [/clipboard .*exceeds|(?:payload|body) too large/i, 'err.tooBig'],
  [/no valid (?:clipboard )?files|file is no longer available/i, 'err.fileGone'],
  [/active user session unavailable|session user/i, 'err.signIn'],
  [/clipboard/i, 'err.clipboard'],
  [/destination|could not save files|temporary upload file|^file upload failed|out of space|no space left|permission to save/i, 'err.save'],
  [/upload failed/i, 'transfer.uploadFailed'],
  [/no update available|is not newer than/i, 'update.none'],
  [/update cancelled/i, 'transfer.cancelled'],
  [/previous version was put back/i, 'update.reverted'],
  [/automatic updates are|cannot update|write permission|could not open a terminal/i, 'update.manual'],
  [/\bsha-?256\b|\b[0-9a-f]{64}\b|signature|\bsigned\b(?! in)|certificate|team id/i, 'update.verify'],
  [/download|update server|network request failed|^connection failed/i, 'update.download'],
  [/^update failed/i, 'update.failed'],
];

const HOST_DISPLAY_NAMES = [
  [/^(?:(?:lance (?:remote|version)|tailremote) )?virtual (?:display|desktop)\b|^(?:lance (?:remote|version)|tailremote) display$|^virtual-1$/i, 'display.virtual'],
  [/^built-in (?:retina )?display$/i, 'display.builtin'],
  [/^(?:shared )?display ?(\d+)$/i, 'display.number'],
  [/^display$/i, 'toolbar.display'],
];

/** The names a host makes up itself; the maker's name of a monitor stays as it is. */
export function localizeDisplayName(name) {
  for (const [pattern, key] of HOST_DISPLAY_NAMES) {
    const found = pattern.exec(name);
    if (found) return t(key, { n: found[1] });
  }
  return name;
}

/** A host's answer in the person's language; callers keep the original for the diagnostic copy.
    `general` is for one that says nothing we know. */
export function localizeError(raw, code, status, general = status ? 'err.request' : 'transfer.uploadFailed') {
  if (code?.startsWith?.('unlock-')) {
    const key = code.slice(7);
    return t('unlock.' + (['incorrect', 'limited', 'unavailable'].includes(key) ? key : 'failed'));
  }
  if (code === 'no-physical-monitor') return t('mode.noPhysicalMonitor');
  if (code === 'vdd-not-installed') return t('err.virtualMissing');
  if (code === 'reverse-control' || code === 'in-use') return t('err.inUse');
  if (code === 'refused') return t(status === 429 ? 'gate.askLater' : 'gate.askRefused');
  if (code === 'unanswered') return t('gate.askRefused');
  if (code === 'device') return t('gate.askTitle');
  if (code === 'session-locked') return t('conn.sessionLocked');
  if (code === 'session-ended') return t('phone.ended');
  if (code === 'ask-refused') return t('phone.askRefused');
  if (code === 'ask-later') return t('phone.askLater');
  if (code === 'phone-silent') return t('phone.silent');
  const msg = typeof raw === 'string' ? raw.trim() : '';
  const cleaned = msg.replace(/\s*\(\s*(?:-?\d+|0x[0-9a-f]+)\s*\)/gi, '').replace(/\s+\./g, '.').trim();
  const known = HOST_SENTENCES.find(([pattern]) => pattern.test(msg));
  if (known) return t(known[1]);
  if (
    !cleaned || currentLang !== 'en' || /\b0x[0-9a-f]{4,}\b/i.test(cleaned) ||
    /\b(?:http|status)(?:\s+(?:status|code))*\s*[:=]?\s*\d{3}\b/i.test(msg) ||
    /\b(?:coregraphics|cgerror|kcgerror|osstatus|hresult|nserror|nscocoaerrordomain|errno|webrtc|ice|sdp|hevc|h26[45]|decoder|decode|gpu|domexception|typeerror|invalidstateerror|operationerror|notallowederror|networkerror)\b/i.test(msg)
  ) return t(general);
  return cleaned;
}
