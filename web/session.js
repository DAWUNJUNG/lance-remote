import { codecName, createHevcFallbackTracker, createJitterBufferController, hasMain10HEVC, shouldPreferHdr, setViewerOffer, sortVideoCodecs, supportsEfficientHEVC } from './codec.js';
import { ANSWER_MS, api } from './api.js';
import { resolveOfferMaxSize } from './display-mode.js';
import { t } from './i18n.js';
import { inputSender } from './input.js';
import { decodeHostMessage } from './input-sender.js';
import {
  $, resetRemoteCursor, resolveSlowConnectActions, setTouchCursorShape, syncHdrComposition,
} from './overlay.js';
import { createPresentationWatchdog } from './presentation-watchdog.js';
import { readInboundVideoDiag, summarizeRtcStats } from './rtc-stats.js';

const AUTO_RECONNECT_DELAYS = [250, 500, 1000, 2000, 3500, 5000];
const AUTO_RECONNECT_STEADY_DELAY_MS = 5000;
const AUTO_RECONNECT_MAX_MS = 120000;
const CALM_RECONNECT_MS = 5000;
/** Most drops are over by then; after it the picture turns grey. */
const STALLED_MS = 1500;
// From then on the card says what is wrong while it is still being tried.
const TROUBLE_MS = 3500;
// A new session starts the picture again, so one that is arriving gets time. A screen full of text is
// about 500 kB at 1080p, 800 kB at 1440p and 1.5 MB at 4K: at 60 kbit/s, 70 s, 110 s and 200 s.
const PICTURE_MAX_MS = 180000;
const SLOW_NOTICE_MS = 4000;
// A busy host may need many seconds to start its encoder; a new session would only make it start another.
const FIRST_PACKET_MS = 15000;
// An address that works answers within a second or two, but browsers take half a minute or longer to
// give one up. Every further attempt gets more time, so that a very busy computer gets there too.
const REACH_MS = 10000;
const REACH_MORE_MS = 5000;
// A device that dropped finds a full host still counting its own old session: for 6 s after its last
// sign of life (TAILRTC_VANISHED_MS), with 2.5.x for about 8 s (on Linux longer than anyone waits).
const FULL_TRIES = 6;
const FULL_WAIT_MS = 2000;
/** Parts of a picture came since `before`: bytes, as packets that only probe the link are empty.
    Whole ones that are not decoded are not the link's fault. */
const isArriving = (before, after) => Boolean(before && after) &&
  after.bytesReceived > before.bytesReceived && after.framesReceived === before.framesReceived;
const HIDDEN_RELEASE_MS = 600000;
const ALLOWED_CURSOR_SHAPES = new Set([
  'default', 'none', 'text', 'pointer', 'ew-resize', 'ns-resize', 'nwse-resize',
  'nesw-resize', 'move', 'wait', 'progress', 'crosshair', 'not-allowed', 'grab', 'grabbing',
  'zoom-in', 'zoom-out', 'context-menu', 'copy', 'alias', 'col-resize', 'row-resize',
]);

export function initSession({
  touchViewer,
  getHost,
  getDisplay,
  getPrefs,
  getOfferFps,
  refreshSound,
  scheduleHide,
  onFirstFrame,
  onDisplayChange,
  onDisplayRefused,
  onHostText,
  onSessionReady,
  onHealing,
  getInput,
  getTransfer,
  getOverlay,
  overlay,
}) {
  const ov = () => overlay || getOverlay?.();
  const video = $('screen');
  const stage = $('stage');
  const panel = $('panel');
  let current = null;
  let lastIceState = 'none';
  let lastConnState = 'none';
  let lastRtcStats = null;
  let version = 0;
  let connectOverlayTimer;
  let autoReconnectTimer = null;
  let disconnectTimer = null;
  let autoReconnectAttempts = 0;
  let autoReconnectStartedAt = 0;
  let unreached = 0;
  /** The last answer to an offer was a failure of the host, not silence. */
  let refused = false;
  let fullTriesLeft = 0;
  let pendingReconnect = false;
  let suppressAutoReconnect = false;
  let startupRecoveryAttempts = 0;
  let hevcAutoFallback = false;
  let silenced = false;
  // Hosts cannot tell the screens that are open here from those of others: a take-over ends them all.
  const others = typeof BroadcastChannel === 'function' ? new BroadcastChannel('tailremote-take-over') : null;
  let ownTakeOverAt = -Infinity;
  if (others) others.onmessage = () => { ownTakeOverAt = performance.now(); };
  const hevcTracker = createHevcFallbackTracker();
  let foregroundWatchdog = null;
  let hiddenTimer = 0;
  let probing = null;
  let healing = false;
  let pauseResumeTimer = null;
  let pauseResumeAttempts = 0;
  const recordRtcStats = (stats, pc = current?.pc) => {
    const summary = summarizeRtcStats(stats);
    if (summary && (!current || current.pc === pc)) lastRtcStats = summary;
    return summary;
  };
  const snapshotRtcStats = async (pc = current?.pc, timeoutMs = 250) => {
    if (!pc || pc.connectionState === 'closed') return lastRtcStats;
    let timer;
    try {
      const stats = await Promise.race([
        pc.getStats(),
        new Promise((resolve) => { timer = setTimeout(() => resolve(null), timeoutMs); }),
      ]);
      return (stats ? recordRtcStats(stats, pc) : null) || lastRtcStats;
    } catch {
      return lastRtcStats;
    } finally {
      clearTimeout(timer);
    }
  };
  const readSessionVideoDiag = (pc) => readInboundVideoDiag(pc, recordRtcStats);

  const clearConnectOverlay = () => clearTimeout(connectOverlayTimer);
  const setSuppressAutoReconnect = (value) => { suppressAutoReconnect = value; };
  const resetStartupRecovery = () => {
    startupRecoveryAttempts = 0;
    hevcTracker.reset();
  };
  const resetHevcAutoFallback = () => {
    hevcAutoFallback = false;
    hevcTracker.reset();
  };

  function clearAutoReconnect(resetAttempts = false) {
    clearTimeout(autoReconnectTimer);
    autoReconnectTimer = null;
    clearTimeout(disconnectTimer);
    disconnectTimer = null;
    pendingReconnect = false;
    if (resetAttempts) {
      unreached = 0;
      autoReconnectAttempts = 0;
      autoReconnectStartedAt = 0;
    }
  }

  // A working picture that drops stays on screen while it is repaired; only an outage longer than
  // CALM_RECONNECT_MS is announced. A first connection and a refusal are always shown at once.
  function heal() {
    if (healing || !$('connection').hidden || !keepPicture()) return;
    healing = true;
    startCalm();
    onHealing?.();
  }
  // The poster goes when playing starts, but the video can be black or empty for a moment longer. This lies over it.
  const lastPicture = $('lastPicture');
  function followVideo() {
    if (lastPicture.hidden) return;
    const { width, height, transform } = video.style;
    Object.assign(lastPicture.style, { width, height, transform });
    lastPicture.className = video.className;
  }
  new MutationObserver(followVideo).observe(video, { attributes: true, attributeFilter: ['style', 'class'] });
  video.addEventListener('emptied', () => {
    if (!video.poster) return;
    lastPicture.style.background = `center / contain no-repeat url(${video.poster})`;
    lastPicture.hidden = false;
    followVideo();
    const uncover = () => setTimeout(() => {
      if (video.videoWidth) lastPicture.hidden = true;
    }, 200);
    if (video.requestVideoFrameCallback) video.requestVideoFrameCallback(uncover);
    else video.addEventListener('playing', uncover, { once: true });
  });
  /** The last picture stands in until the next one comes; false when there never was one. */
  function keepPicture() {
    if (!video.srcObject || !video.videoWidth) return Boolean(video.poster);
    const frame = Object.assign(document.createElement('canvas'), { width: video.videoWidth, height: video.videoHeight });
    frame.getContext('2d').drawImage(video, 0, 0);
    // Synchronous: the picture turns black the moment its peer closes.
    video.poster = frame.toDataURL('image/jpeg', 0.9);
    return true;
  }
  function showConnecting() {
    const name = getHost()?.name;
    ov()?.showConnection(name ? t('conn.connectingTo', { name }) : t('conn.connecting'));
    const text = trouble();
    if (!text) {
      // Drawn a moment too early: the explanation and the button still have to come.
      if (autoReconnectStartedAt) {
        connectOverlayTimer = setTimeout(() => {
          if (!$('connection').hidden && !$('connection').classList.contains('failed') && $('authForm').hidden && $('unlockForm').hidden) showConnecting();
        }, TROUBLE_MS - (Date.now() - autoReconnectStartedAt) + 50);
      }
      return;
    }
    $('connectionSub').textContent = text;
    $('connectionSub').hidden = $('reconnect').hidden = false;
  }
  function trouble() {
    if (!autoReconnectStartedAt || Date.now() - autoReconnectStartedAt < TROUBLE_MS) return '';
    return t(refused ? 'conn.troubleHost' : 'conn.troubleNetwork');
  }
  let stalledTimer = 0;
  function startCalm() {
    clearTimeout(connectOverlayTimer);
    clearTimeout(stalledTimer);
    if (document.visibilityState !== 'visible') return;
    stalledTimer = setTimeout(() => video.classList.add('stalled'), STALLED_MS);
    connectOverlayTimer = setTimeout(() => {
      showConnecting();
    }, CALM_RECONNECT_MS);
  }
  /** After a return over a slow link: what is on the screen is old, but the session works. */
  let oldNote = '';
  function markOld(on) {
    if (video.classList.contains('old') === on) return;
    video.classList.toggle('old', on);
    if (on) {
      oldNote = t('conn.oldPicture');
      getTransfer?.()?.showToast(oldNote, { actionLabel: t('conn.reconnect'), onAction: () => $('reconnect').click() });
    } else if ($('transferToastText').textContent === oldNote) getTransfer?.()?.hideToast();
  }
  function healed() {
    markOld(false);
    clearTimeout(stalledTimer);
    video.classList.remove('stalled');
    clearTimeout(connectOverlayTimer);
    video.removeAttribute('poster');
    if (!healing) return;
    healing = false;
    onHealing?.();
  }

  function scheduleAutoReconnect(fallbackMessage, fullWaitMs = 0) {
    if (ov()?.hostUpdating || suppressAutoReconnect || !getDisplay()) return false;
    clearTimeout(autoReconnectTimer);
    autoReconnectTimer = null;
    clearTimeout(disconnectTimer);
    disconnectTimer = null;
    heal();
    if (!fullWaitMs) fullTriesLeft = FULL_TRIES;
    if (document.visibilityState !== 'visible') {
      pendingReconnect = true;
      return true;
    }
    const now = Date.now();
    if (!autoReconnectStartedAt) autoReconnectStartedAt = now;
    const delay = fullWaitMs || (autoReconnectAttempts < AUTO_RECONNECT_DELAYS.length
      ? AUTO_RECONNECT_DELAYS[autoReconnectAttempts]
      : AUTO_RECONNECT_STEADY_DELAY_MS);
    if (autoReconnectAttempts > 0 && (now - autoReconnectStartedAt) + delay > AUTO_RECONNECT_MAX_MS) {
      clearAutoReconnect(true);
      ov()?.showConnection(t('conn.lost'), true, {
        context: 'Web Viewer reconnect',
        error: fallbackMessage || 'Auto-reconnect exhausted',
      });
      return false;
    }
    autoReconnectAttempts++;
    if (!healing) showConnecting();
    autoReconnectTimer = setTimeout(() => {
      autoReconnectTimer = null;
      if (!ov()?.hostUpdating && !suppressAutoReconnect && getDisplay()) connect();
    }, delay);
    return true;
  }

  function clearFirstFrameWatchdog(session, resetAttempts = false) {
    if (session?.firstFrameTimer) {
      clearTimeout(session.firstFrameTimer);
      session.firstFrameTimer = null;
    }
    if (resetAttempts) {
      startupRecoveryAttempts = 0;
      hevcTracker.reset();
    }
  }

  /** Tells the host which sessions are over, until it has answered: offline that takes until the next
      connection, and meanwhile the host may hold down keys that were let go here. */
  const ended = new Set();
  let ending = null;
  function endSessions(keepalive = false) {
    ending?.abort();
    ending = new AbortController();
    for (const id of ended) {
      fetch('/api/sessions/' + encodeURIComponent(id), { method: 'DELETE', keepalive, signal: ending.signal })
        .then((response) => { if (response.status < 500) ended.delete(id); }, () => {});
    }
  }
  function retire(session, { pageExit = false, deleteRemote = true } = {}) {
    if (!session) return endSessions(pageExit);
    const id = session.id;
    session.id = null;
    clearTimeout(session.reachTimer);
    session.stopInputRecovery?.();
    session.stopJb?.();
    session.stopPresentationWatchdog?.();
    clearFirstFrameWatchdog(session, false);
    session.sendInput?.cancelPending?.();
    if (session === current) {
      syncHdrComposition(null);
      ov()?.resetHud();
      clearTimeout(pauseResumeTimer);
      pauseResumeTimer = null;
      pauseResumeAttempts = 0;
      getInput().linkDown();
      getTransfer?.()?.resetSession?.();
      onHostText?.(null);
    }
    session.pc.close();
    if (healing && session === current) video.srcObject = null;
    if (deleteRemote && id) ended.add(id);
    endSessions(pageExit);
  }
  function stopSession({ deleteRemote = true } = {}) {
    ov()?.clearSlowConnect();
    clearAutoReconnect(true);
    fullTriesLeft = 0;
    clearFirstFrameWatchdog(current, true);
    clearTimeout(foregroundWatchdog);
    foregroundWatchdog = null;
    probing = null;
    clearTimeout(pauseResumeTimer);
    pauseResumeTimer = null;
    pauseResumeAttempts = 0;
    ++version;
    healed();
    retire(current, { deleteRemote });
    current = null;
    resetRemoteCursor();
    video.srcObject = null;
    lastPicture.hidden = true;
    $('sound').disabled = true;
  }
  const retireOnPageHide = () => {
    ++version;
    retire(current, { pageExit: true });
    current = null;
    resetRemoteCursor();
  };

  const viewerHdr = window.matchMedia?.('(dynamic-range: high)');
  const localCodecs = typeof RTCRtpReceiver !== 'undefined'
    ? RTCRtpReceiver.getCapabilities?.('video')?.codecs || [] : [];
  let main10 = hasMain10HEVC(localCodecs);
  function videoPreferences() {
    const prefs = getPrefs();
    const display = getDisplay();
    const host = getHost();
    if (!prefs || !display || !host) return null;
    const effectiveCodec = hevcAutoFallback && prefs.codec === 'auto' ? 'H264' : prefs.codec;
    const preferHdr = shouldPreferHdr(prefs.dataSaver, display, host.codecs,
      effectiveCodec, viewerHdr?.matches, main10);
    return { effectiveCodec, preferHdr };
  }

  function hdrChanged() {
    if (!current) return false;
    const next = videoPreferences();
    return next !== null && current.preferHdr !== next.preferHdr;
  }

  function onHdrChange() {
    if (ov()?.hostUpdating || suppressAutoReconnect || !hdrChanged()) return;
    if (document.visibilityState !== 'visible') {
      pendingReconnect = true;
      return;
    }
    connect();
  }
  if (viewerHdr?.addEventListener) viewerHdr.addEventListener('change', onHdrChange);
  else viewerHdr?.addListener?.(onHdrChange);

  /** `asked`: somebody wants it now; everything in here only keeps going what was asked for before. */
  let usedElsewhere = false; // by another device, not by too many windows of this one
  async function connect(switchDirection = false, takeOver = false, asked = false) {
    suppressAutoReconnect = false;
    clearAutoReconnect(false);
    const generation = ++version;
    // Someone was told that it failed: they must see that it is being tried again.
    if ($('connection').classList.contains('failed')) healed();
    heal();
    retire(current);
    current = null;
    lastRtcStats = null;
    resetRemoteCursor();
    if (!healing) video.srcObject = null;
    $('sound').disabled = true;
    const host = getHost();
    const display = getDisplay();
    const prefs = getPrefs();
    if (!host || !display || !prefs) return;
    if (typeof window.RTCPeerConnection !== 'function') {
      suppressAutoReconnect = true;
      clearAutoReconnect(true);
      ov()?.showConnection(t('conn.noWebRTC'), true, {
        context: 'WebRTC support',
        error: 'RTCPeerConnection unavailable',
      });
      return;
    }
    if (healing) {
      // Announced by startCalm if it takes long.
    } else if (ov()?.completedUpdateVersion) {
      ov().showConnection(t('update.reconnectingTitle', { version: ov().completedUpdateVersion }));
      $('connectionSub').textContent = t('update.reconnectingSub');
      $('connectionSub').hidden = false;
    } else {
      showConnecting();
    }
    try {
      const preferences = videoPreferences();
      if (!preferences) return;
      const { effectiveCodec, preferHdr } = preferences;
      const pc = new RTCPeerConnection({ iceServers: [] });
      const channel = pc.createDataChannel('input');
      channel.binaryType = 'arraybuffer';
      let inputFailed = false;
      const mouseChannel = pc.createDataChannel('mouse', { ordered: false, maxRetransmits: 0 });
      const session = {
        pc,
        isInputHealthy: () => !inputFailed && channel.readyState === 'open',
        sendInput: inputSender(channel, mouseChannel),
        sendRaw: (text) => {
          if (channel.readyState !== 'open') return false;
          channel.send(text);
          return true;
        },
        audio: prefs.audio,
        preferHdr,
        id: null,
        trouble: trouble(),
        offerMaxSize: null,
      };
      current = session;
      const recoverInput = () => {
        if (current !== session) return;
        inputFailed = true;
        snapshotRtcStats(pc);
        scheduleAutoReconnect(t('conn.lost'));
      };
      channel.onclose = channel.onerror = recoverInput;
      channel.addEventListener('open', () => {
        session.openedAt = performance.now();
        if (current === session) getInput().linkUp();
      });
      session.stopInputRecovery = () => { channel.onclose = channel.onerror = null; };
      ov()?.startSlowConnectDiag(session);
      const onDisplayConfigChanged = onDisplayChange(session);
      const directionSwitched = (reason = t('conn.directionSwitched')) => {
        if (current !== session) return;
        suppressAutoReconnect = true;
        stopSession({ deleteRemote: false });
        ov()?.showConnection(reason, true);
      };
      channel.onmessage = async ({ data }) => {
        if (session !== current) return;
        if (data instanceof ArrayBuffer || ArrayBuffer.isView(data)) {
          const msg = decodeHostMessage(data);
          if (!msg || current !== session) return;
          if (msg.type === 'host-update-state') {
            ov()?.receiveHostUpdate(msg.update);
            return;
          }
          if (msg.type === 'sas-result') {
            if (msg.ok === false) getTransfer?.()?.showToast(t('sas.requiresUnlock'), 5000);
            return;
          }
          if (msg.type === 'cursor-embedded') {
            stage.classList.toggle('cursor-embedded', !!msg.embedded);
            return;
          }
          if (msg.type === 'cursor-shape' && typeof msg.cursor === 'string') {
            const valid = ALLOWED_CURSOR_SHAPES.has(msg.cursor);
            const nextCursor = valid ? msg.cursor : 'default';
            stage.style.cursor = valid ? msg.cursor : '';
            setTouchCursorShape(nextCursor);
            return;
          }
          await getTransfer().handleRemoteMessage(msg);
          return;
        }
        if (onHostText?.(data)) return;
        if (data === 'display-configuration-changed') {
          await onDisplayConfigChanged();
          return;
        }
        if (data === 'session-locked') { stopSession(); ov()?.showLocked(); return; }
        if (data === 'session-replaced' && performance.now() - ownTakeOverAt < 30000 && scheduleAutoReconnect()) return;
        if (data === 'session-ended') { directionSwitched(t('phone.ended')); return; }
        if (data === 'direction-switched' || data === 'session-replaced') directionSwitched(data === 'session-replaced' ? t('conn.takenOver') : t('conn.directionSwitched'));
      };
      const stream = new MediaStream();
      let firstFrameReady = false;
      const isStreamReady = () => video.srcObject === stream && video.videoWidth > 0 && video.readyState >= 2;
      const markFirstFrameReady = () => {
        if (firstFrameReady) return;
        firstFrameReady = true;
        clearFirstFrameWatchdog(session, true);
        const acknowledge = () => session.sendRaw('video-ready');
        if (channel.readyState === 'open') acknowledge();
        else channel.addEventListener('open', acknowledge, { once: true });
      };
      session.onFirstFrame = () => {
        if (video.srcObject === stream && video.videoWidth > 0) markFirstFrameReady();
      };
      const scheduleFirstFrameWatchdog = () => {
        if (firstFrameReady || session.firstFrameTimer || current !== session ||
            document.visibilityState !== 'visible' || ov()?.hostUpdating || suppressAutoReconnect) return;
        session.firstFrameTimer = setTimeout(async () => {
          session.firstFrameTimer = null;
          if (current !== session || firstFrameReady || document.visibilityState !== 'visible' || ov()?.hostUpdating || suppressAutoReconnect) return;
          if (isStreamReady()) {
            markFirstFrameReady();
            ensureVideoPlaying();
            return;
          }
          let diagBefore = await readSessionVideoDiag(pc);
          if (current !== session || firstFrameReady || document.visibilityState !== 'visible' || ov()?.hostUpdating || suppressAutoReconnect) return;
          // The first picture is on its way: another one behind it would only double the wait.
          const comingIn = Boolean(diagBefore?.bytesReceived && !diagBefore.framesReceived);
          let keyframeRequested = !comingIn && (!diagBefore || !diagBefore.framesDecoded) &&
            Boolean(session.sendRaw('request-keyframe'));
          if (!comingIn && !keyframeRequested && (!diagBefore || !diagBefore.framesDecoded) && channel.readyState !== 'open') {
            channel.addEventListener('open', () => {
              if (current === session && !firstFrameReady) session.sendRaw('request-keyframe');
            }, { once: true });
          }
          ensureVideoPlaying();
          const retryWaitMs = 2500 + startupRecoveryAttempts * 2000;
          const giveUpAt = performance.now() + PICTURE_MAX_MS;
          const packetsBy = performance.now() + FIRST_PACKET_MS;
          const look = (last) => { session.firstFrameTimer = setTimeout(async () => {
            session.firstFrameTimer = null;
            if (current !== session || firstFrameReady || document.visibilityState !== 'visible' || ov()?.hostUpdating || suppressAutoReconnect) return;
            if (isStreamReady()) {
              markFirstFrameReady();
              ensureVideoPlaying();
              return;
            }
            const diagAfter = await readSessionVideoDiag(pc);
            if (current !== session || firstFrameReady || document.visibilityState !== 'visible' || ov()?.hostUpdating || suppressAutoReconnect) return;
            if (!diagAfter?.bytesReceived && performance.now() < packetsBy) return look(diagAfter);
            session.slowPicture = isArriving(last, diagAfter);
            if (session.slowPicture) {
              if (performance.now() < giveUpAt) return look(diagAfter);
            } else if (diagAfter?.framesReceived && !last?.framesReceived) {
              // It has only just come in whole: from here on it counts as one that cannot be decoded.
              diagBefore = diagAfter;
              keyframeRequested ||= Boolean(session.sendRaw('request-keyframe'));
              return look(diagAfter);
            }
            const hostCodecs = Array.isArray(getHost()?.codecs) ? getHost().codecs : [];
            const hostSupportsH264 = hostCodecs.length === 0 || hostCodecs.includes('H264');
            if (hevcTracker.record({
              diagBefore,
              diagAfter,
              keyframeRequested,
              codecPref: getPrefs()?.codec,
              hostSupportsH264,
              alreadyFellBack: hevcAutoFallback,
              streamReady: isStreamReady(),
            })) {
              hevcAutoFallback = true;
              hevcTracker.reset();
              startupRecoveryAttempts = 0;
              clearAutoReconnect(false);
              const transfer = getTransfer?.();
              if (transfer && !transfer.hasActionToast?.()) {
                transfer.showToast(t('net.switchedH264'), 6000);
              }
              connect();
              return;
            }
            if (!diagAfter || !diagAfter.framesDecoded || !isStreamReady()) {
              const tooSlow = session.slowPicture;
              if (startupRecoveryAttempts < 2 && !tooSlow) {
                startupRecoveryAttempts++;
                clearAutoReconnect(false);
                connect();
              } else {
                stopSession();
                ov()?.showConnection(t(tooSlow ? 'conn.tooSlow' : 'conn.lost'), true, {
                  context: 'WebRTC video stream',
                  error: 'No video frames decoded after recovery retries',
                });
                const prefsNow = getPrefs();
                if (prefsNow) {
                  const actions = resolveSlowConnectActions({
                    ice: 'connected',
                    pkts: diagAfter?.packetsReceived || 0,
                    decoded: diagAfter?.framesDecoded ?? 0,
                    codecMime: diagAfter?.codec || '',
                    codecPref: prefsNow.codec,
                    dataSaver: prefsNow.dataSaver,
                    canH264: hostSupportsH264,
                  });
                  $('dataSaverButton').hidden = !actions.showDataSaver;
                  $('fallbackH264Button').hidden = !actions.showFallbackH264;
                }
              }
            } else {
              ensureVideoPlaying();
            }
          }, retryWaitMs); };
          look(diagBefore);
        }, 1500);
      };
      session.armFirstFrameWatchdog = scheduleFirstFrameWatchdog;
      video.onloadeddata = () => {
        if (current !== session || video.srcObject !== stream || !video.videoWidth) return;
        healed();
        video.onloadeddata = null;
        markFirstFrameReady();
      };
      let autoplayBlocked = false;
      const ensureVideoPlaying = () => {
        if (current !== session || video.srcObject !== stream) return;
        video.muted = autoplayBlocked || !getPrefs()?.audio;
        refreshSound();
        video.play().catch(() => {
          if (current === session && !video.muted) {
            autoplayBlocked = true;
            video.muted = true;
            refreshSound();
            video.play().catch(() => {});
          }
        });
      };
      session.resumeVideo = ensureVideoPlaying;
      session.applyAudio = () => {
        autoplayBlocked = false;
        ensureVideoPlaying();
        refreshSound();
      };
      session.tryAutoUnmute = () => {
        if (!autoplayBlocked || current !== session || !getPrefs()?.audio || !video.muted || !video.srcObject) return;
        autoplayBlocked = false;
        video.muted = false;
        refreshSound();
        video.play().catch(() => {
          if (current === session) {
            autoplayBlocked = true;
            video.muted = true;
            refreshSound();
          }
        });
      };
      const jb = createJitterBufferController(pc, () => current === session);
      session.stopJb = jb.stop;
      const presentationWatchdog = createPresentationWatchdog({
        video,
        isSessionActive: () => current === session && session.pc?.connectionState === 'connected',
        isSuppressed: () => Boolean(ov()?.hostUpdating || suppressAutoReconnect),
        readDiag: () => readSessionVideoDiag(pc),
        onResumeVideo: () => session.resumeVideo?.(),
        onRequestKeyframe: () => session.sendRaw('request-keyframe'),
        onReconnect: () => {
          clearAutoReconnect(true);
          connect();
        },
      });
      session.stopPresentationWatchdog = presentationWatchdog.stop;
      session.resetPresentationWatchdog = presentationWatchdog.reset;
      session.onPresentationPause = presentationWatchdog.onPause;
      session.onPresentationPlaying = presentationWatchdog.onPlaying;
      pc.ontrack = ({ track, receiver }) => {
        if (current !== session) return;
        stream.addTrack(track);
        if (track.kind === 'audio') track.enabled = !silenced;
        if (track.kind === 'video') {
          jb.setReceiver(receiver);
          syncHdrComposition(session);
          video.srcObject = stream;
          ensureVideoPlaying();
          track.onunmute = () => {
            if (current === session && video.paused) ensureVideoPlaying();
          };
        }
      };
      pc.oniceconnectionstatechange = () => {
        if (current !== session) return;
        lastIceState = pc.iceConnectionState || 'none';
        if (lastIceState === 'failed' || lastIceState === 'disconnected') snapshotRtcStats(pc);
      };
      pc.onconnectionstatechange = () => {
        if (current !== session) return;
        lastConnState = pc.connectionState || 'none';
        syncHdrComposition(session);
        lastIceState = pc.iceConnectionState || lastIceState;
        if (pc.connectionState === 'disconnected' || pc.connectionState === 'failed') ov()?.resetHud();
        if (pc.connectionState === 'connected') {
          if (channel.readyState === 'open') getInput().linkUp();
          clearAutoReconnect(true);
          fullTriesLeft = FULL_TRIES;
          endSessions();
          if (session.shown) healed();
          if (!video.srcObject && stream.getVideoTracks().length > 0) video.srcObject = stream;
          ensureVideoPlaying();
          scheduleFirstFrameWatchdog();
          scheduleHide();
          jb.start();
          presentationWatchdog.start();
        } else if (pc.connectionState === 'disconnected') {
          jb.stop();
          presentationWatchdog.stop();
          snapshotRtcStats(pc);
          getInput().linkDown(false);
          if (ov()?.hostUpdating) return;
          heal();
          clearTimeout(disconnectTimer);
          disconnectTimer = setTimeout(() => {
            if (ov()?.hostUpdating || current !== session || pc.connectionState !== 'disconnected') return;
            scheduleAutoReconnect(t('conn.lost'));
          }, 1500);
        } else if (pc.connectionState === 'failed') {
          jb.stop();
          presentationWatchdog.stop();
          snapshotRtcStats(pc);
          if (ov()?.hostUpdating) return;
          if (!scheduleAutoReconnect(t('conn.lost'))) {
            video.pause();
            video.srcObject = null;
            ov()?.showConnection(t('conn.lost'), true, {
              context: 'WebRTC session',
              error: `PeerConnection failed (ice=${pc.iceConnectionState || 'unknown'})`,
            });
          }
        }
      };
      const transceiver = pc.addTransceiver('video', { direction: 'recvonly' });
      const streamGeometry = {
        pixelWidth: Math.max(2, Math.floor(Math.round(display.pixelWidth) / 2) * 2),
        pixelHeight: Math.max(2, Math.floor(Math.round(display.pixelHeight) / 2) * 2),
      };
      const requestFps = prefs.fps;
      const offerFps = getOfferFps();
      let autoHEVC = !preferHdr && effectiveCodec === 'auto' &&
        await supportsEfficientHEVC(host.codecs, localCodecs, streamGeometry, requestFps);
      const preferred = codecName(preferHdr ? 'H265' : (effectiveCodec === 'auto' ? (autoHEVC ? 'H265' : 'H264') : effectiveCodec));
      if (localCodecs.length && transceiver.setCodecPreferences) {
        transceiver.setCodecPreferences(sortVideoCodecs(localCodecs, preferred, autoHEVC, preferHdr));
      }
      if (prefs.audio) pc.addTransceiver('audio', { direction: 'recvonly' });
      const offerMeta = await setViewerOffer(pc, streamGeometry, offerFps, effectiveCodec, preferHdr, requestFps);
      // The browser connects to the private UDP candidate in the host answer.
      if (generation !== version) return;
      session.preferHdr = Boolean(offerMeta.hdr);
      if (preferHdr && !session.preferHdr) {
        main10 = false;
        autoHEVC = effectiveCodec === 'auto' &&
          await supportsEfficientHEVC(host.codecs, localCodecs, streamGeometry, requestFps);
        if (generation !== version) return;
      }
      const request = {
        sdp: pc.localDescription.sdp,
        displayID: display.id,
        fps: requestFps,
        audio: prefs.audio,
        showCursor: false,
      };
      if (prefs.dataSaver) request.maxBitrateMbps = 3;
      if (prefs.codec !== 'auto') request.codec = prefs.codec;
      if (offerMeta.hdr && !prefs.dataSaver) {
        request.hdr = true;
        if (prefs.codec === 'auto') request.preferredCodec = 'H265';
      } else if (autoHEVC) request.preferredCodec = 'H265';
      else if (hevcAutoFallback && prefs.codec === 'auto') request.preferredCodec = 'H264';
      if (offerMeta?.hevcLevel) request.hevcLevel = offerMeta.hevcLevel;
      if (switchDirection) request.switchDirection = true;
      if (!asked) request.again = true; // a phone whose person ended it then stays closed
      // Hosts close every session of another clientId for an offer that carries one; ordinary offers have none.
      if (takeOver) {
        if (usedElsewhere) request.takeOver = true;
        else {
          request.clientId = 'takeover-' + Math.random().toString(36).slice(2);
          others?.postMessage('');
        }
        usedElsewhere = false;
      }
      const maxSize = resolveOfferMaxSize(touchViewer, streamGeometry, prefs);
      if (maxSize) {
        request.maxWidth = maxSize.maxWidth;
        request.maxHeight = maxSize.maxHeight;
      }
      session.offerMaxSize = maxSize ? { maxWidth: maxSize.maxWidth, maxHeight: maxSize.maxHeight } : null;
      session.fps = request.fps;
      const answer = await api('/api/offer', 'POST', request, { signal: AbortSignal.timeout(ANSWER_MS) });
      refused = false;
      session.id = answer.sessionID;
      if (generation !== version) {
        retire(session);
        return;
      }
      await pc.setRemoteDescription({ type: 'answer', sdp: answer.sdp });
      if (generation !== version) return;
      session.reachTimer = setTimeout(() => {
        if (current !== session || !['new', 'connecting'].includes(pc.connectionState) ||
            ['connected', 'completed'].includes(pc.iceConnectionState)) return;
        unreached++;
        scheduleAutoReconnect(t('conn.lost'));
      }, REACH_MS + unreached * REACH_MORE_MS);
      onSessionReady?.();
      $('sound').disabled = false;
      ensureVideoPlaying();
    } catch (error) {
      if (generation !== version) return;
      retire(current);
      current = null;
      refused = error.status >= 500;
      resetRemoteCursor();
      if (error.status === 401 || error.authRequired) {
        suppressAutoReconnect = true;
        clearAutoReconnect(true);
        ov()?.showAuth('', false, error.code);
      } else if (error.code === 'session-locked') {
        suppressAutoReconnect = true;
        clearAutoReconnect(true);
        ov()?.showLocked();
      } else if (error.code === 'reverse-control') {
        suppressAutoReconnect = true;
        clearAutoReconnect(true);
        ov()?.showConnection(t('conn.reverseControl', { name: host.name }), true);
        $('reconnect').hidden = $('addVirtualButton').hidden = true;
        $('switchDirection').hidden = $('keepDirection').hidden = false;
      } else if (error.code === 'in-use') {
        suppressAutoReconnect = true;
        clearAutoReconnect(true);
        usedElsewhere = true;
        ov()?.showConnection(error.by ? t('conn.inUse', { name: error.by }) : t('err.inUse'), true);
        $('connectionSub').textContent = t('conn.inUseWhere');
        $('reconnect').hidden = true;
        $('connectionSub').hidden = $('takeOver').hidden = false;
      } else if (error.status === 429) {
        if (fullTriesLeft > 0 && scheduleAutoReconnect(error.message, FULL_WAIT_MS)) {
          fullTriesLeft--;
          return;
        }
        suppressAutoReconnect = true;
        clearAutoReconnect(true);
        ov()?.showConnection(t('conn.full'), true);
        $('takeOver').hidden = false;
      } else if (error.status && error.status >= 400 && error.status < 500) {
        if (error.status === 404 && await onDisplayRefused?.()) return;
        if (generation !== version) return;
        suppressAutoReconnect = true;
        clearAutoReconnect(true);
        ov()?.showConnection(error.message, true, {
          context: 'WebRTC signaling',
          error: error.detail || error.message || `HTTP ${error.status}`,
        });
      } else if (!scheduleAutoReconnect(error.detail || error.message)) {
        ov()?.showConnection(t('conn.failed'), true, {
          context: 'WebRTC signaling',
          error: error.detail || error.message || String(error),
        });
      }
    }
  }

  const unlockAutoplayAudio = () => {
    current?.tryAutoUnmute?.();
    if (current?.pc?.connectionState === 'connected' && video.paused && video.srcObject) {
      clearTimeout(pauseResumeTimer);
      pauseResumeAttempts = 0;
      current.resumeVideo?.();
    }
  };
  stage.addEventListener('pointerdown', unlockAutoplayAudio, { capture: true, passive: true });
  stage.addEventListener('touchstart', unlockAutoplayAudio, { capture: true, passive: true });
  window.addEventListener('keydown', unlockAutoplayAudio, { capture: true, passive: true });
  video.addEventListener('pause', () => {
    const session = current;
    session?.onPresentationPause?.();
    clearTimeout(pauseResumeTimer);
    if (!session || session.pc?.connectionState !== 'connected' || document.visibilityState !== 'visible' || !video.srcObject || ov()?.hostUpdating || suppressAutoReconnect || pauseResumeAttempts >= 2) return;
    pauseResumeTimer = setTimeout(() => {
      if (current !== session || session.pc?.connectionState !== 'connected' || document.visibilityState !== 'visible' || !video.paused || !video.srcObject || ov()?.hostUpdating || suppressAutoReconnect) return;
      pauseResumeAttempts++;
      session.resumeVideo?.();
    }, 250);
  });

  video.onplaying = () => {
    clearTimeout(pauseResumeTimer);
    if (pauseResumeAttempts > 0) {
      pauseResumeTimer = setTimeout(() => {
        if (!video.paused) pauseResumeAttempts = 0;
      }, 2000);
    }
    if (ov()?.hostUpdating) return;
    current?.onFirstFrame?.();
    current?.onPresentationPlaying?.();
    if (current?.isInputHealthy()) clearAutoReconnect(true);
    const updatedVersion = ov()?.completedUpdateVersion ?? null;
    if (updatedVersion !== null) {
      getTransfer().showToast(t('update.completedToast', { version: updatedVersion }), 5000);
      ov()?.clearCompletedUpdateVersion();
    }
    if (current) current.shown = true;
    ov()?.clearSlowConnect();
    $('connection').hidden = true;
    healed();
    refreshSound();
    if (!panel.open) stage.focus({ preventScroll: true });
    onFirstFrame();
  };

  /** Asks a session that says it is connected for a new frame, and replaces it if none comes. */
  function probe(session) {
    if (probing === session) return;
    probing = session;
    markOld(false);
    session.sendRaw('request-keyframe');
    clearTimeout(foregroundWatchdog);
    const isOver = () => {
      if (current === session && document.visibilityState === 'visible') return false;
      if (probing === session) probing = null;
      return true;
    };
    readSessionVideoDiag(session.pc).then((before) => {
      if (before?.framesDecoded == null || current !== session) {
        if (probing === session) probing = null;
        return;
      }
      const start = performance.now();
      const look = (last, looksLeft) => {
        foregroundWatchdog = setTimeout(async () => {
          if (isOver()) return;
          const after = await readSessionVideoDiag(session.pc);
          if (isOver()) return;
          const stuck = after?.framesDecoded != null && after.framesDecoded <= before.framesDecoded;
          const arriving = stuck && isArriving(last, after);
          const waited = performance.now() - start;
          if (!stuck) markOld(false);
          else if (arriving && waited > SLOW_NOTICE_MS) markOld(true);
          if (stuck && (arriving ? waited < PICTURE_MAX_MS : looksLeft && after.bytesReceived > last.bytesReceived)) {
            return look(after, looksLeft - !arriving);
          }
          probing = null;
          if (!stuck || ov()?.hostUpdating || suppressAutoReconnect) return;
          markOld(false);
          clearAutoReconnect(true);
          connect();
        }, 1200);
      };
      look(before, 3);
    });
  }

  const recoverConnection = (event) => {
    if (event?.type === 'visibilitychange') {
      current?.resetPresentationWatchdog?.();
      // Time in the background does not use up the calm.
      if (healing && $('connection').hidden) startCalm();
    }
    if (document.visibilityState !== 'visible' || ov()?.hostUpdating || suppressAutoReconnect || !getDisplay()) return;
    const state = current?.pc?.connectionState;
    if (pendingReconnect || !current || state === 'disconnected' || state === 'failed' || state === 'closed') {
      clearAutoReconnect(true);
      connect();
      return;
    }
    if (state === 'connected') {
      current.armFirstFrameWatchdog?.();
    }
    if (state === 'connected' && video.srcObject) {
      const session = current;
      clearTimeout(pauseResumeTimer);
      pauseResumeAttempts = 0;
      const playVideo = () => session.resumeVideo?.();
      const askForPicture = () => { if (session.shown) probe(session); };
      if (event?.type === 'visibilitychange') {
        if (touchViewer) {
          const activeStream = video.srcObject;
          keepPicture();
          video.srcObject = null;
          requestAnimationFrame(() => {
            if (current !== session || document.visibilityState !== 'visible') return;
            if (!video.srcObject) video.srcObject = activeStream;
            playVideo();
            // Sooner, a still desktop's only picture could come while there is no video to show it.
            askForPicture();
          });
          return;
        } else if (video.paused) {
          playVideo();
        }
      } else if (video.paused) {
        playVideo();
      }
      askForPicture();
    }
  };
  document.addEventListener('visibilitychange', recoverConnection);

  /** A forgotten tab gives its place on the host back, unless someone is listening to it. */
  const heardIn = async (pc) => {
    if (!pc || video.muted || silenced) return 0;
    let energy = 0;
    for (const r of (await pc.getStats()).values()) if (r.type === 'inbound-rtp' && r.kind === 'audio') energy += r.totalAudioEnergy || 0;
    return energy;
  };
  async function watchHidden() {
    clearTimeout(hiddenTimer);
    if (document.visibilityState === 'visible') return;
    const session = current;
    const before = await heardIn(session?.pc);
    hiddenTimer = setTimeout(async () => {
      const after = await heardIn(current?.pc);
      if (document.visibilityState === 'visible') return;
      if (current !== session || after > before) return watchHidden();
      if (!session) return;
      clearAutoReconnect(true);
      ++version;
      heal();
      retire(session);
      current = null;
      resetRemoteCursor();
      pendingReconnect = true;
    }, HIDDEN_RELEASE_MS);
  }
  document.addEventListener('visibilitychange', watchHidden);
  window.addEventListener('online', recoverConnection);

  // Mutes this view without touching the saved sound preference or the autoplay logic.
  function setSilenced(value) {
    silenced = value;
    for (const track of video.srcObject?.getAudioTracks?.() || []) track.enabled = !silenced;
  }

  return {
    get current() { return current; },
    get healing() { return healing; },
    recoverConnection,
    setSilenced,
    getConnStates: () => ({ ice: lastIceState, conn: lastConnState }),
    getRtcStats: () => lastRtcStats,
    snapshotRtcStats,
    recordRtcStats,
    readInboundVideoDiag: readSessionVideoDiag,
    clearConnectOverlay,
    setSuppressAutoReconnect,
    resetStartupRecovery,
    resetHevcAutoFallback,
    hdrChanged,
    onHdrChange,
    stopSession,
    connect: (switchDirection, takeOver) => connect(switchDirection, takeOver, true),
    retireOnPageHide,
  };
}
