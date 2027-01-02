import { ANSWER_MS, api, readStorage, writeStorage } from './api.js';
import { setAudioOffer } from './codec.js';
import { resolveOfferMaxSize, sameOfferMaxSize, viewerMatchTarget } from './display-mode.js';
import { installDisplaySwitcher } from './display-switcher.js';
import { initLanguage, onLanguageChange, setLocale, t } from './i18n.js';
import { createZoom, createDesktopView } from './zoom.js';
import { installInput } from './input.js';
import { installTransfer } from './transfer.js';
import { TOUCH_KEY, installMobileUI } from './mobile-ui.js';
import { isWatching, setWatching } from './input-sender.js';
import { createKeySettings, installBridge, nativeShell } from './native-bridge.js';
import { installPanels } from './panels.js';
import { $, initOverlay } from './overlay.js';
import { installPhoneHost, isPhoneHost } from './phone-host.js';
import { initSession } from './session.js';
import { isPane, isSplitPage, startSplit } from './split.js';

function measureViewerHz() {
  return new Promise((resolve) => {
    let done = false;
    const finish = (hz) => {
      if (done) return;
      done = true;
      resolve(hz);
    };
    const fallback = setTimeout(() => finish(60), 400);
    const deltas = [];
    let last = 0;
    const step = (now) => {
      if (done) return;
      if (last) deltas.push(now - last);
      last = now;
      if (deltas.length < 14) {
        requestAnimationFrame(step);
        return;
      }
      clearTimeout(fallback);
      deltas.sort((a, b) => a - b);
      const median = deltas[Math.floor(deltas.length / 2)];
      const hz = median > 0 ? 1000 / median : 60;
      finish(hz >= 110 ? 120 : hz >= 82 ? 90 : 60);
    };
    requestAnimationFrame(step);
  });
}

/** View only belongs to the computer, not to one of its monitors. */
const WATCH_KEY = 'tailremote.watch';

const DEFAULTS = {
  dataSaver: false,
  audio: true,
  touch: 'mouse',
  padHidden: false,
  view: 'fit',
  hud: false,
  watch: false,
};

if (isSplitPage()) startSplit();
else startViewer();

function startViewer() {
  const shellLang = nativeShell()?.settings?.lang;
  if (shellLang) setLocale(shellLang);
  const language = initLanguage();
  const codecQuery = new URLSearchParams(location.search).get('codec')?.toLowerCase();
  const debugCodec = codecQuery === 'h264' ? 'H264' : codecQuery === 'h265' ? 'H265' : 'auto';
  document.body.classList.add('view-mode');
  const video = $('screen');
  // A touchscreen that also takes a pen calls itself a fine pointer, but nothing can hover over it.
  const touchViewer = nativeShell()?.touch ?? (
    matchMedia('(pointer: coarse)').matches ||
    (navigator.maxTouchPoints > 0 && (matchMedia('(hover: none)').matches ||
      (matchMedia('(max-width: 1024px)').matches && !matchMedia('(pointer: fine)').matches))));
  const phoneViewer = touchViewer && Math.min(screen.width, screen.height) < 600;
  document.body.classList.toggle('touch-mode', touchViewer);
  document.body.classList.toggle('in-app', nativeShell()?.ownsKeyRow === true);
  document.body.classList.toggle('pane', isPane());
  $('viewer').hidden = false;
  const stage = $('stage');
  // Panes load at different speeds; only the one the user is in may take the keyboard. And a phone's keyboard
  // closes when its field loses the focus: nothing but the person may do that.
  const { focus } = stage;
  stage.focus = (options) => {
    if (!input?.isSoftKeyboardOpen() && (!isPane() || document.hasFocus())) focus.call(stage, options);
  };
  const toolbar = $('toolbar');
  const panel = $('panel');
  let host, display, prefs, input, panels, transfer, displaySwitcher, session, overlay, bridge;
  let hideTimer;
  let viewerHz = 60;
  let viewerHzPending = true;
  let selectionGeneration = 0;
  let watchChoice;

  const getHost = () => host;
  const getDisplay = () => display;
  const syncCursorBaked = () => {
    stage.classList.toggle('cursor-baked', !touchViewer && Boolean(display?.cursorBaked));
  };
  const setDisplay = (next) => {
    display = next;
    syncCursorBaked();
    displaySwitcher?.refresh();
    bridge?.notify();
  };
  const getPrefs = () => prefs;
  const keySettings = createKeySettings();
  const getCurrent = () => session?.current;
  const beginSelection = () => ++selectionGeneration;
  const getSelectionGeneration = () => selectionGeneration;
  const isSelectionCurrent = (generation) => generation === selectionGeneration;

  function hostRefreshTier() {
    const rawHost = Number(display?.refreshRate) || 60;
    return rawHost >= 110 ? 120 : rawHost >= 82 ? 90 : 60;
  }
  function streamMode(p = prefs) {
    const dataSaver = Boolean(p?.dataSaver);
    return {
      fps: dataSaver ? 30 : Math.min(hostRefreshTier(), viewerHz),
      maxBitrateMbps: dataSaver ? 3 : null,
    };
  }

  function applyViewerFps() {
    const cur = getCurrent();
    if (!cur?.id || !prefs || cur.fps === prefs.fps) return;
    cur.fps = prefs.fps;
    const mode = streamMode(prefs);
    api('/api/sessions/' + encodeURIComponent(cur.id) + '/stream', 'POST', {
      fps: mode.fps,
      updateBitrate: true,
      maxBitrateMbps: mode.maxBitrateMbps,
    }).catch(() => {});
  }

  measureViewerHz().then((hz) => {
    viewerHz = hz;
    viewerHzPending = false;
    if (display && prefs) {
      prefs.fps = streamMode(prefs).fps;
      refreshBadges();
      applyViewerFps();
    }
  });

  const prefKey = () => 'tailremote.display.' + display.id;
  function save() {
    if (!display || !prefs) return;
    writeStorage('localStorage', prefKey(), JSON.stringify(Object.fromEntries(Object.entries(prefs).filter(([key]) => key !== 'codec'))));
  }
  const setLabel = (id, text) => {
    const el = $(id);
    const label = el.querySelector('.btnLabel');
    if (label) label.textContent = text;
    else el.textContent = text;
  };

  function refreshBadges() {
    if (!display || !prefs) return;
    const isWin = host?.platform === 'windows';
    const target = viewerMatchTarget(host?.platform, { virtual: isWin && Boolean(display.isVirtual) });
    const curW = isWin ? (display.pixelWidth || display.width) : display.width;
    const curH = isWin ? (display.pixelHeight || display.height) : display.height;
    const mismatch = !phoneViewer && (curW !== target.width || curH !== target.height);
    $('displayMismatchDot').hidden = !mismatch;
    setLabel('qualityButton', t('bar.quality') + ': ' + (prefs.dataSaver ? t('panel.dataSaver') : t('panel.auto')));
    $('qualityButton').title = t('toolbar.streamTitle');
    bridge?.notify();
  }

  function restoreStageFocus(expectedEl) {
    if (panel.open || !$('connection').hidden) return;
    const active = document.activeElement;
    if (
      !active ||
      active === document.body ||
      active === document.documentElement ||
      (expectedEl && (active === expectedEl || expectedEl.contains?.(active)))
    ) {
      stage.focus({ preventScroll: true });
    }
  }

  function refreshSound() {
    if (!prefs) return;
    const active = prefs.audio && !video.muted;
    setLabel('sound', t('toolbar.sound'));
    // Its state is told by aria-pressed: a name that turns around as well would say the opposite.
    $('sound').setAttribute('aria-label', t('toolbar.sound'));
    $('sound').setAttribute('aria-pressed', String(active));
    $('sound').title = active ? t('toolbar.mute') : t('toolbar.unmute');
    bridge?.notify();
  }

  $('sound').onclick = async () => {
    const activeSession = getCurrent();
    if (!prefs || !activeSession?.id) return;
    const enable = !(prefs.audio && !video.muted);
    prefs.audio = enable;
    save();
    video.muted = !enable;
    refreshSound();
    const sound = $('sound');
    restoreStageFocus(sound);
    if (!enable) return;
    sound.title = t('toolbar.sound');
    const playing = video.play().then(() => null, (error) => error);
    try {
      if (!activeSession.audio) {
        sound.disabled = true;
        activeSession.pc.addTransceiver('audio', { direction: 'recvonly' });
        await setAudioOffer(activeSession.pc);
        const answer = await api('/api/sessions/' + encodeURIComponent(activeSession.id) + '/audio', 'POST', {
          sdp: activeSession.pc.localDescription.sdp,
        });
        if (getCurrent() !== activeSession) return;
        await activeSession.pc.setRemoteDescription({ type: 'answer', sdp: answer.sdp });
        activeSession.audio = true;
      }
      const playbackError = await playing;
      if (playbackError) throw playbackError;
    } catch (error) {
      if (getCurrent() !== activeSession) return;
      video.muted = true;
      prefs.audio = false;
      save();
      refreshSound();
      sound.title = t('toolbar.unmute');
    } finally {
      if (getCurrent() === activeSession) sound.disabled = false;
    }
  };

  // Hide the toolbar fullscreen toggle in macOS standalone --app= windows; keep it on Windows.
  const isMacClient = /Mac/i.test(navigator.platform || navigator.userAgent) && !/iPhone|iPad|iPod/i.test(navigator.userAgent);
  const isMacStandalone = () =>
    isMacClient &&
    window.matchMedia('(display-mode: standalone), (display-mode: minimal-ui), (display-mode: window-controls-overlay)').matches;
  const isOsFullscreen = () =>
    !document.fullscreenElement &&
    (window.matchMedia('(display-mode: fullscreen)').matches ||
      (window.innerWidth >= screen.width - 2 && window.innerHeight >= screen.availHeight - 2));
  const syncFullscreenButton = () => {
    const active = Boolean(document.fullscreenElement);
    const hideFull = !document.fullscreenEnabled || isMacStandalone() || (!active && isOsFullscreen());
    setLabel('full', active ? t('toolbar.exitFullscreen') : t('toolbar.fullscreen'));
    $('full').dataset.fullscreen = String(active);
    $('full').hidden = hideFull;
    const prev = $('full').previousElementSibling;
    if (prev?.classList.contains('divider')) prev.hidden = hideFull;
  };
  document.addEventListener('fullscreenchange', () => {
    const active = Boolean(document.fullscreenElement);
    syncFullscreenButton();
    refreshBadges();
    if (active) navigator.keyboard?.lock?.()?.catch?.(() => {});
    else {
      navigator.keyboard?.unlock?.();
      input?.releaseAll?.();
    }
  });
  const onViewportChange = () => {
    syncFullscreenButton();
    refreshBadges();
  };
  window.addEventListener('resize', onViewportChange);
  screen?.orientation?.addEventListener?.('change', onViewportChange);
  syncFullscreenButton();
  $('full').onclick = async () => {
    stage.focus({ preventScroll: true });
    if (document.fullscreenElement) await document.exitFullscreen();
    else if (!isMacStandalone() && !isOsFullscreen()) await $('viewer').requestFullscreen();
    stage.focus({ preventScroll: true });
  };

  let hasPlayedFirstFrame = false;
  let initialHideUntil = 0;
  let toolbarPinned = readStorage('localStorage', 'tailremote.pinBar') === '1';
  function refreshPin() {
    const btn = $('pinBarButton');
    btn.setAttribute('aria-pressed', String(toolbarPinned));
    btn.title = toolbarPinned ? t('toolbar.unpinTitle') : t('toolbar.pinTitle');
    if (toolbarPinned) {
      clearTimeout(hideTimer);
      toolbar.classList.remove('collapsed');
      $('revealBar').classList.remove('visible');
    } else {
      scheduleHide();
    }
  }
  $('pinBarButton').onclick = () => {
    toolbarPinned = !toolbarPinned;
    writeStorage('localStorage', 'tailremote.pinBar', toolbarPinned ? '1' : '0');
    refreshPin();
    restoreStageFocus($('pinBarButton'));
  };
  function reveal(delay = 2400) {
    toolbar.classList.remove('collapsed');
    $('revealBar').classList.remove('visible');
    scheduleHide(delay);
  }
  /** For the keyboard: marked, so that an app that captures the keys leaves them to the toolbar meanwhile. */
  function focusToolbar() {
    reveal();
    toolbar.dataset.keysHere = '';
    // In an app on a phone everything is in the bar at the bottom.
    [...toolbar.querySelectorAll('button'), ...$('touchBar').querySelectorAll('button')].find((button) => button.offsetWidth && !button.disabled)?.focus();
  }
  function collapse() {
    clearTimeout(hideTimer);
    if (!hasPlayedFirstFrame || toolbarPinned || panel.open || !$('connection').hidden) return;
    toolbar.classList.add('collapsed');
    $('revealBar').classList.add('visible');
  }
  function scheduleHide(delay = 2400) {
    clearTimeout(hideTimer);
    if (!hasPlayedFirstFrame || toolbarPinned || panel.open || !$('connection').hidden) return;
    const baseMs = typeof delay === 'number' ? delay : 2400;
    const waitMs = Math.max(baseMs, initialHideUntil - performance.now());
    hideTimer = setTimeout(() => {
      if (toolbarPinned || toolbar.matches(':focus-within') || panel.open) return;
      collapse();
    }, waitMs);
  }
  refreshPin();

  /** What a host that is there has against this device; otherwise that it could not be reached. */
  const refusal = (error) => (error.status >= 400 && error.status < 500 ? error.message : t('conn.failed'));

  function showNoDisplay(status) {
    const message = status.desktopSessionUnavailable
      ? t(status.runningAsRoot ? 'conn.desktopRoot' : 'conn.desktopUnavailable')
      : t('conn.noDisplay');
    overlay.showConnection(message, true);
    $('addVirtualButton').hidden = status.virtualDisplays === false;
  }

  /** Several screens stand side by side in the desktop app: each stays with its own monitor. */
  // A pane waits for its own monitor: another one is next to it already.
  const keepsDisplay = () => nativeShell()?.kind === 'desktop' || isPane();

  function showMissing(displays) {
    overlay.showConnection(t('conn.displayMissing'), true);
    $('otherDisplays').hidden = false;
    $('otherDisplays').replaceChildren(...displays.map((next, i) => {
      const button = document.createElement('button');
      button.type = 'button';
      button.textContent = next.name || `${i + 1}`;
      button.onclick = () => selectDisplay(next, false);
      return button;
    }));
  }

  /** The monitor in use may have been unplugged. True if it was: then another one, or a word about it, is shown. */
  async function leaveMissing(status) {
    if (status.displays.some((d) => d.id === display?.id)) return false;
    const fallback = keepsDisplay() ? null : status.displays.find((d) => d.primary) || status.displays[0];
    if (fallback) {
      history.replaceState(null, '', '/display/' + encodeURIComponent(fallback.id) + location.search);
      await selectDisplay(fallback, false, beginSelection(), false);
      return true;
    }
    panels?.closePanel();
    session.stopSession();
    display = null;
    syncCursorBaked();
    displaySwitcher?.refresh();
    prefs = null;
    session.setSuppressAutoReconnect(true);
    if (status.displays.length) showMissing(status.displays);
    else showNoDisplay(status);
    return true;
  }

  async function load() {
    const generation = beginSelection();
    panels?.closePanel();
    session.stopSession();
    display = null;
    syncCursorBaked();
    displaySwitcher?.refresh();
    prefs = null;
    session.setSuppressAutoReconnect(true);
    try {
      const status = await api('/api/status', 'GET', undefined, { signal: AbortSignal.timeout(ANSWER_MS) });
      if (!isSelectionCurrent(generation)) return;
      host = status;
      if (overlay.completedUpdateVersion && status.update?.current !== overlay.completedUpdateVersion) {
        overlay.clearCompletedUpdateVersion();
      }
      overlay.receiveHostUpdate(host.update);
      if (overlay.hostUpdating) return;
      if (host.sessionLocked) { overlay.showLocked(); return; }
      if (host.sameDevice) {
        overlay.showConnection(t('conn.sameDevice'), true);
        $('reconnect').hidden = true;
        return;
      }
      const routeID =
        location.pathname.split('/')[1] === 'display'
          ? decodeURIComponent(location.pathname.split('/')[2] || '')
          : null;
      const id = routeID ?? readStorage('localStorage', 'tailremote.lastDisplay');
      let next = host.displays.find((d) => d.id === id);
      const fellBackFromRoute = Boolean(routeID && !next);
      // 'main' is what the app asks for while it does not know the monitors yet.
      if (fellBackFromRoute && routeID !== 'main' && keepsDisplay() && host.displays.length) return showMissing(host.displays);
      next ??= host.displays.find((d) => d.primary) || host.displays[0];
      if (!host.screenRecording && host.platform === 'macos')
        throw new Error(t('conn.needScreenPerm'));
      if (!next) {
        showNoDisplay(host);
        return;
      }
      if (fellBackFromRoute) {
        history.replaceState(null, '', '/display/' + encodeURIComponent(next.id) + location.search);
      }
      await selectDisplay(next, false, generation);
    } catch (error) {
      if (!isSelectionCurrent(generation)) return;
      if (error.status === 401 || error.authRequired) {
        overlay.showAuth('', false, error.code);
        return;
      }
      const isPrereq = error.message === t('conn.needScreenPerm') || error.message === t('conn.displayGone');
      if (isPrereq) overlay.showConnection(error.message, true);
      else overlay.showConnection(refusal(error), true, { context: 'Web Viewer status', error: error.detail || error.message || String(error) });
    }
  }

  async function selectDisplay(next, push, generation = beginSelection(), matchViewer = true) {
    if (!isSelectionCurrent(generation)) return;
    if (next.isVirtual && matchViewer && !phoneViewer) {
      const isWin = host.platform === 'windows';
      const target = viewerMatchTarget(host.platform, { virtual: true });
      const curW = isWin ? (next.pixelWidth || next.width) : next.width;
      const curH = isWin ? (next.pixelHeight || next.height) : next.height;
      const curHiDPI = !isWin && (next.pixelWidth || next.width) > next.width;
      if (curW !== target.width || curH !== target.height || curHiDPI !== target.hiDPI) {
        try {
          next = await api('/api/displays/' + encodeURIComponent(next.id) + '/mode', 'POST', target);
        } catch {
          // Keep current virtual mode if the host cannot apply this geometry.
        }
      }
    }
    if (!isSelectionCurrent(generation)) return;
    const prevSession = getCurrent();
    const prevCodec = prefs?.codec;
    display = next;
    syncCursorBaked();
    let saved = {};
    try {
      const parsed = JSON.parse(readStorage('localStorage', prefKey()) || '{}');
      if (parsed && typeof parsed === 'object') saved = parsed;
    } catch {}
    prefs = Object.fromEntries(Object.entries(DEFAULTS).map(([key, value]) => [key, saved[key] ?? value]));
    // An app asks for it screen by screen; either way another monitor does not end it.
    prefs.watch = watchChoice ?? (nativeShell() ? prefs.watch : readStorage('localStorage', WATCH_KEY) === '1');
    // On a phone's screen a finger is a finger, unless the person chose otherwise.
    prefs.touch = readStorage('localStorage', TOUCH_KEY) ?? (isPhoneHost(host) ? 'direct' : prefs.touch);
    if (saved.dataSaver === undefined) {
      const oldBitrate = String(saved.maxBitrate ?? '');
      prefs.dataSaver = oldBitrate === '1' || oldBitrate === '6' || (typeof saved.fps === 'number' && saved.fps <= 30);
    } else {
      prefs.dataSaver = Boolean(prefs.dataSaver);
    }
    prefs.codec = debugCodec;
    prefs.fps = streamMode(prefs).fps;
    const hostCodecs = Array.isArray(host.codecs) ? host.codecs : [];
    if (prefs.codec !== 'auto' && !hostCodecs.includes(prefs.codec)) prefs.codec = 'auto';
    save();
    if (!isPane()) writeStorage('localStorage', 'tailremote.lastDisplay', display.id);
    const path = '/display/' + encodeURIComponent(display.id) + location.search;
    if (push) history.pushState(null, '', path);
    else if (location.pathname !== path) history.replaceState(null, '', path);
    document.title =
      host.displays.length > 1
        ? host.name + ' · ' + display.name + ' · Lance Remote'
        : host.name + ' · Lance Remote';
    if (!touchViewer) zoom.setViewMode(prefs.view);
    setLabel('displayButton', display.name);
    $('displayButton').title = t('toolbar.displayTitle');
    displaySwitcher?.refresh();
    refreshBadges();
    setWatch(prefs.watch);
    refreshSound();
    overlay.resetWeakNetworkDetector();
    overlay.refreshHud();
    if (
      prevSession?.id &&
      getCurrent() === prevSession &&
      prevSession.pc?.connectionState === 'connected' &&
      !overlay.hostUpdating &&
      prevCodec === prefs.codec &&
      !session.hdrChanged() &&
      !(prefs.audio && !prevSession.audio) &&
      sameOfferMaxSize(prevSession.offerMaxSize, resolveOfferMaxSize(touchViewer, display, prefs))
    ) {
      try {
        while (prevSession.switching) {
          await prevSession.switching;
          if (!isSelectionCurrent(generation) || getCurrent() !== prevSession) return;
        }
        const mode = streamMode(prefs);
        const switchReq = api('/api/sessions/' + encodeURIComponent(prevSession.id) + '/display', 'POST', {
          displayId: display.id,
          fps: mode.fps,
          maxBitrateMbps: mode.maxBitrateMbps,
          updateBitrate: true,
          showCursor: touchViewer && prefs.touch === 'touch',
        });
        prevSession.switching = switchReq.catch(() => {});
        try {
          await switchReq;
        } finally {
          if (prevSession.switching) prevSession.switching = null;
        }
        if (!isSelectionCurrent(generation) || getCurrent() !== prevSession) return;
        overlay.refreshHud();
        prevSession.applyAudio?.();
        prevSession.sendRaw?.('request-keyframe');
        return;
      } catch {
        if (!isSelectionCurrent(generation)) return;
      }
    }
    session.stopSession();
    await session.connect();
  }

  function createDisplayConfigHandler(activeSession) {
    return async function refresh() {
      if (getCurrent() !== activeSession) return;
      const gen = selectionGeneration;
      try {
        const status = await api('/api/status');
        if (getCurrent() !== activeSession || !isSelectionCurrent(gen)) return;
        host = status;
        const next = display ? status.displays.find((d) => d.id === display.id) : null;
        if (next) await selectDisplay(next, false, beginSelection(), false);
        else await leaveMissing(status);
      } catch (err) {
        if (getCurrent() === activeSession && isSelectionCurrent(gen)) {
          // The picture still runs: one unanswered question is no reason to cover it.
          if ((!err.status || err.status >= 500) && activeSession.pc?.connectionState === 'connected') return void setTimeout(refresh, 3000);
          overlay.showConnection(t('conn.failed'), true, { context: 'Display refresh', error: err.detail || err.message || String(err) });
        }
      }
    };
  }

  session = initSession({
    getOfferFps: () => Math.min(hostRefreshTier(), viewerHzPending ? 120 : viewerHz),
    touchViewer,
    getHost,
    getDisplay,
    getPrefs,
    refreshSound,
    scheduleHide,
    onFirstFrame: () => {
      if (!hasPlayedFirstFrame) input.resumeTyping?.();
      if (!hasPlayedFirstFrame) {
        hasPlayedFirstFrame = true;
        // Said once per computer.
        if (touchViewer && !isWatching() && (!isPane() || document.hasFocus()) && !readStorage('localStorage', 'tailremote.touchHint')) {
          writeStorage('localStorage', 'tailremote.touchHint', '1');
          transfer.showToast(t(prefs?.touch === 'direct' ? 'touch.direct' : 'touch.mouse'), 8000);
        }
        initialHideUntil = performance.now() + 2800;
        reveal(2800);
      } else {
        scheduleHide();
      }
    },
    onDisplayChange: createDisplayConfigHandler,
    onHostText: (text) => phone?.hear(text),
    onDisplayRefused: async () => {
      const gen = selectionGeneration;
      const status = await api('/api/status').catch(() => null);
      if (!status?.displays || !isSelectionCurrent(gen)) return false;
      host = status;
      return leaveMissing(status);
    },
    onSessionReady: applyViewerFps,
    onHealing: () => bridge?.notify(),
    getInput: () => input,
    getTransfer: () => transfer,
    getOverlay: () => overlay,
  });
  overlay = initOverlay({
    getHost,
    getPrefs,
    getPanels: () => panels,
    getTransfer: () => transfer,
    session,
    reveal,
    load,
  });

  $('revealBar').onclick = (e) => {
    reveal();
    if (e?.detail > 0) restoreStageFocus($('revealBar'));
  };
  $('switchDirection').onclick = () => session.connect(true);
  $('takeOver').onclick = () => session.connect(false, true);
  $('keepDirection').onclick = () => overlay.showConnection(t('conn.kept'), true);
  $('reconnect').onclick = () => {
    if (typeof window.RTCPeerConnection === 'function') overlay.showConnection(host?.name ? t('conn.connectingTo', { name: host.name }) : t('conn.connecting'));
    load();
  };
  $('dataSaverButton').onclick = () => {
    if (overlay.hostUpdating || !display || !prefs) return;
    session.resetStartupRecovery();
    prefs.dataSaver = true;
    prefs.fps = streamMode(prefs).fps;
    save();
    refreshBadges();
    session.connect();
  };
  $('fallbackH264Button').onclick = () => {
    if (overlay.hostUpdating || !display || !prefs) return;
    session.resetStartupRecovery();
    session.resetHevcAutoFallback();
    prefs.codec = 'H264';
    save();
    refreshBadges();
    session.connect();
  };
  $('addVirtualButton').onclick = async () => {
    const button = $('addVirtualButton');
    button.disabled = true;
    const generation = beginSelection();
    try {
      const created = await api('/api/displays', 'POST', viewerMatchTarget(host?.platform, { virtual: true }));
      await selectDisplay(created, true, generation);
    } catch (error) {
      if (!isSelectionCurrent(generation)) return;
      if (error.code === 'vdd-not-installed') overlay.showConnection(error.message, true);
      else overlay.showConnection(error.status ? error.message : t('conn.failed'), true, { context: 'Add virtual display', error: error.detail || error.message || String(error) });
      button.hidden = false;
    } finally {
      button.disabled = false;
    }
  };
  toolbar.onpointerenter = () => clearTimeout(hideTimer);
  toolbar.onpointerleave = () => scheduleHide();
  for (const bar of [toolbar, $('touchBar')]) bar.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && !panel.open) {
      e.preventDefault();
      stage.focus({ preventScroll: true });
      collapse();
    }
  });
  const keysElsewhere = (event) => {
    if (event.type === 'pointerdown' || !event.target.closest?.('#toolbar, #touchBar, #panel')) delete toolbar.dataset.keysHere;
  };
  document.addEventListener('focusin', keysElsewhere);
  document.addEventListener('pointerdown', keysElsewhere, true);
  // Whoever presses Tab may be looking for the toolbar; said once per browser.
  stage.addEventListener('keydown', (event) => {
    if (event.key !== 'Tab' || event.altKey || event.ctrlKey || event.metaKey || nativeShell() || readStorage('localStorage', 'tailremote.leaveHint')) return;
    writeStorage('localStorage', 'tailremote.leaveHint', '1');
    transfer.showToast(t('stage.leave'), 8000);
  });
  stage.addEventListener('pointerdown', () => {
    if (!toolbar.classList.contains('collapsed') && !panel.open) collapse();
  });

  const zoom = touchViewer ? createZoom(stage, video) : createDesktopView(stage, video, $('desktopExtent'), getDisplay);
  transfer = installTransfer({
    stage,
    zoom,
    getCurrent,
    getDisplay,
    getHostName: () => host?.name || t('conn.remote'),
    restoreStageFocus,
  });
  input = installInput({
    zoom,
    touchViewer,
    stage,
    touchCursor: $('touchCursor'),
    softKeyboard: $('softKeyboard'),
    mode: () => (prefs?.touch !== 'direct' ? 'mouse' : isPhoneHost(host) ? 'finger' : 'direct'),
    getHost,
    getKeySettings: keySettings.get,
    onLeave: focusToolbar,
    send: (data) => getCurrent()?.sendInput(data) ?? false,
    cancelPending: () => getCurrent()?.sendInput.cancelPending?.(),
    onBeforePaste: transfer.syncClipboardBeforePaste,
    onRemoteClipboardAction: transfer.noteRemoteClipboardAction,
    onTypingLost: () => transfer.showToast(t('conn.typingLost'), 8000),
  });
  const phone = installPhoneHost({
    typing: $('softKeyboard'),
    parent: $('viewer'),
    video,
    send: (words) => getCurrent()?.sendRaw(words),
    showToast: transfer.showToast,
  });
  panels = installPanels({
    panel,
    toolbar,
    zoom,
    touchViewer,
    input,
    getHost,
    setHost: (next) => {
      host = next;
      displaySwitcher?.refresh();
    },
    getDisplay,
    setDisplay,
    getPrefs,
    keySettings,
    getCurrent,
    save,
    streamMode,
    selectDisplay,
    beginSelection,
    getSelectionGeneration,
    isSelectionCurrent,
    connect: session.connect,
    hdrChanged: session.hdrChanged,
    onHdrChange: session.onHdrChange,
    load,
    refreshBadges,
    refreshHud: overlay.refreshHud,
    subscribeRtcStats: overlay.subscribeRtcStats,
    getLatestRtcStats: overlay.getLatestRtcStats,
    scheduleHide,
    clearHideTimer: () => clearTimeout(hideTimer),
    onHostUpdate: overlay.receiveHostUpdate,
    showToast: (msg, ms) => transfer.showToast(msg, ms),
    restoreStageFocus,
  });
  displaySwitcher = installDisplaySwitcher({
    toolbar,
    container: $('displaySwitcher'),
    items: $('displaySwitcherItems'),
    moreButton: $('displayMoreButton'),
    getHost,
    getDisplay,
    phoneViewer,
    onSelectDisplay: (nextDisplay) => selectDisplay(nextDisplay, true),
    onOpenPanel: (trigger) => panels.openDisplayPanel(trigger),
    onClosePanel: () => panels.closePanel(),
    restoreStageFocus,
    getMoreLabel: () => t('toolbar.displayTitle'),
  });
  const { refreshTouchMode, closeKeyboard } = installMobileUI({
    touchViewer,
    zoom,
    input,
    getHost,
    getPrefs,
    save,
    closePanel: panels.closePanel,
    restoreStageFocus,
    tell: transfer.showToast,
    keySettings,
    guardSecondTap: panels.guardSecondTap,
    openTouchPanel: panels.openTouchPanel,
  });

  /** For someone who only keeps an eye on the screen: a slip of the hand changes nothing there. */
  const watchButton = $('watchButton');
  function setWatch(on, quiet) {
    const prefs = getPrefs();
    if (!prefs) return;
    if (on) {
      input.releaseAll();
      closeKeyboard();
    }
    setWatching(on);
    watchChoice = on;
    if (prefs.watch !== on) {
      prefs.watch = on;
      save();
      if (!nativeShell()) writeStorage('localStorage', WATCH_KEY, on ? '1' : '');
      if (!quiet) transfer.showToast(t(on ? 'watch.on' : 'watch.off'), 5000);
    }
    $('watchBadge').hidden = !on || touchViewer || Boolean(nativeShell());
    watchButton.setAttribute('aria-pressed', String(on));
    document.body.classList.toggle('watching', on);
    // For a finger the way back is always in view.
    if (touchViewer) on ? $('touchBar').append(watchButton) : $('updateButton').before(watchButton);
    refreshTouchMode();
    bridge?.notify();
  }
  watchButton.onclick = () => setWatch(!getPrefs()?.watch);
  $('watchBadge').onclick = () => setWatch(false);
  // The other panes and windows of this computer.
  window.addEventListener('storage', ({ key, newValue }) => {
    if (key === WATCH_KEY && !nativeShell() && prefs) setWatch(newValue === '1');
  });
  // Nobody should wonder why the computer does not answer.
  const sayWatching = (event) => {
    if (!isWatching() || !$('connection').hidden || (event.type === 'keydown' && (event.key.length > 1 || event.ctrlKey || event.metaKey))) return;
    transfer.showToast(t('watch.on'), { autoHideMs: 5000, actionLabel: t('watch.stop'), onAction: () => setWatch(false) });
  };
  stage.addEventListener('pointerup', sayWatching);
  stage.addEventListener('keydown', sayWatching);

  let reloading = null;
  bridge = installBridge({
    getHost,
    getDisplay,
    getCurrent,
    input,
    keySettings,
    selectDisplay: (next) => selectDisplay(next, false),
    setSilenced: session.setSilenced,
    isHealing: () => session.healing,
    focusToolbar,
    setWatch,
    isWatching: () => Boolean(getPrefs()?.watch),
    isSounding: () => Boolean(prefs?.audio && !video.muted),
    // One of several panes: only the one in use has controls on its picture.
    setActive(active) {
      if (document.body.classList.toggle('idlePane', !active)) {
        panels.closePanel();
        closeKeyboard();
        input.releaseAll();
      }
    },
    // A refusal that needs the person (sign-in, locked, direction) is left alone; repeated calls share one check.
    nudge,
  });
  function nudge(reason) {
    // The app saw that the monitor is gone; not every host tells its sessions.
    if (reason === 'displays') { if (getCurrent()) createDisplayConfigHandler(getCurrent())(); }
    else if (display) session.recoverConnection({ type: reason });
    else if (gaveUp()) reloading ||= load().finally(() => { reloading = null; });
  }
  const gaveUp = () => $('connection').classList.contains('failed') && !$('connection').hidden && !$('reconnect').hidden;
  // Given up, a page left open still notices when the computer is back. The desktop app asks for all its screens at once.
  if (nativeShell()?.kind !== 'desktop') {
    let fullChecks = 0;
    setInterval(async () => {
      if (document.visibilityState !== 'visible' || !gaveUp()) return;
      const there = await api('/api/status', 'GET', undefined, { signal: AbortSignal.timeout(6000) }).then(() => true, (e) => Boolean(e.status));
      if (!there || !gaveUp()) return;
      // All places were taken: ask again once a minute, without pushing anybody out.
      if ($('takeOver').hidden) nudge('back');
      else if (++fullChecks % 4 === 0) session.connect();
    }, 15000);
  }

  window.addEventListener('popstate', load);
  window.addEventListener('pagehide', () => {
    beginSelection();
    session.retireOnPageHide();
  });
  window.addEventListener('pageshow', (event) => {
    if (event.persisted) load();
  });
  onLanguageChange(() => {
    if (display) {
      setLabel('displayButton', display.name);
      $('displayButton').title = t('toolbar.displayTitle');
    }
    displaySwitcher?.refresh();
    refreshBadges();
    if (prefs) refreshSound();
    refreshPin();
    refreshTouchMode();
    const activeFS = Boolean(document.fullscreenElement);
    setLabel('full', activeFS ? t('toolbar.exitFullscreen') : t('toolbar.fullscreen'));
    if (panel.open) panels.closePanel();
  });
  // What the connection card says is not translated again later.
  Promise.race([language, new Promise((resolve) => setTimeout(resolve, 3000))]).then(() => {
    // Not before: its first texts would be English.
    $('viewer').classList.remove('booting');
    load();
  });
}
