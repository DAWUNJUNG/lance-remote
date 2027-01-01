import { api } from './api.js';
import { canWriteClipboard, copyTextViaExecCommand, extractClipboardData, noteLeftThere, readClipboardPayload, readLeftThere, writeClipboardText } from './clipboard-data.js';
import { t } from './i18n.js';
import { formatBytes, uploadPastedFiles } from './transfer-queue.js';

export { extractClipboardData };

const CLIPBOARD_POST_TIMEOUT_MS = 5000;
const CLIPBOARD_GET_TIMEOUT_MS = 10000;
const PASTE_UPLOAD_STALL_TIMEOUT_MS = 10000;
const HANDOVER_MS = 3000;

function linkAbort(parentSignal, timeoutMs = 0) {
  const controller = new AbortController();
  let timedOut = false;
  let timer = null;
  const onParentAbort = () => controller.abort(parentSignal.reason);
  if (parentSignal) {
    if (parentSignal.aborted) controller.abort(parentSignal.reason);
    else parentSignal.addEventListener('abort', onParentAbort, { once: true });
  }
  if (timeoutMs > 0 && !controller.signal.aborted) {
    timer = setTimeout(() => { timedOut = true; controller.abort('timeout'); }, timeoutMs);
  }
  return {
    controller,
    isTimedOut: () => timedOut,
    cleanup() {
      if (timer) { clearTimeout(timer); timer = null; }
      if (parentSignal) parentSignal.removeEventListener('abort', onParentAbort);
    },
  };
}

export function installClipboard({
  getCurrent,
  getDisplay,
  getHostName,
  showTransferToast,
  hideTransferToast,
  showClipboardSurface,
  restoreStageFocus,
}) {
  let lastLocalSig = null;
  let remoteOwnsClipboard = false;
  let leftSinceRemoteOwnership = false;
  let remoteClipboardVersion = 0;
  let localSnapshot = Promise.resolve();
  let clipboardGetInFlight = null;
  let clipboardGetDirty = false;
  let clipboardGetAbort = null;
  let clipboardPostAbort = null;
  let clipboardPostChain = Promise.resolve();
  let clipboardPostInFlight = 0;
  let clipboardPostSessionKey = null;
  let inFlightPostSig = null;
  let inFlightPostEchoConsumed = false;
  const pendingEchoes = [];
  let pendingRemoteAfterPost = false;
  let pendingRemoteAfterPostSessionKey = null;
  let pendingRemoteAfterPostVersion = 0;
  let clipboardWriteInFlight = null;
  let clipboardWriteTimer = null;
  let pendingClipboardWrite = null;
  let lastSessionKey = null;
  let clipboardToastActive = false;
  let pasteHintShown = false;

  // Other screens of this computer that are open here share its clipboard: what one of them knows holds for all.
  const others = typeof BroadcastChannel === 'function' ? new BroadcastChannel('tailremote-clipboard') : null;
  let knownAt = -Infinity;
  let toldAt = -Infinity;
  let toastWait = null;
  const hasFocus = () => !document.hidden && (typeof document.hasFocus !== 'function' || document.hasFocus());
  /** Virtual desktops on X11 have a clipboard of their own. */
  const desktop = () => {
    const id = String(getDisplay?.()?.id || '');
    return id.startsWith('tailremote-xvfb-') ? id : '';
  };
  const tellOthers = (news = {}) => others?.postMessage({ ...news, desktop: desktop() });

  /** With `sig` on the clipboard here there is nothing to send: it is there already, or older than what is there. */
  function setKnown(sig) {
    lastLocalSig = sig;
    knownAt = performance.now();
  }

  if (others) others.onmessage = ({ data }) => {
    if (data.desktop !== desktop()) return;
    toldAt = performance.now();
    clearTimeout(toastWait);
    if (data.sent) {
      remoteClipboardVersion++;
      cancelPendingClipboardWrite();
      clearActiveClipboardToast();
      abortClipboardGet();
      remoteOwnsClipboard = false;
    }
    if (data.sig !== undefined) setKnown(data.sig);
  };

  /** What a host hands over as the screen opens was copied some time before: nothing to tell. */
  const handedOver = () => performance.now() - (getCurrent()?.openedAt ?? -Infinity) < HANDOVER_MS;

  /** One message for a copy, not one per screen: on the one in use, or on any when none is. */
  function showOnce(show) {
    clearTimeout(toastWait);
    if (handedOver()) return;
    if (hasFocus()) {
      tellOthers();
      show();
    } else if (performance.now() - toldAt > 2000) {
      const tell = () => { tellOthers(); show(); };
      toastWait = setTimeout(() => {
        // A browser wakes all tabs in the background at the same moment: only one of them gets the lock.
        if (!navigator.locks) return tell();
        navigator.locks.request('tailremote-copied' + desktop(), { ifAvailable: true }, (lock) => {
          if (!lock) return;
          tell();
          return new Promise((resolve) => setTimeout(resolve, 1500));
        });
      }, 500 + Math.random() * 500);
    }
  }

  function clearActiveClipboardToast(restoreFocus = false) {
    clearTimeout(toastWait);
    if (!clipboardToastActive) return;
    clipboardToastActive = false;
    hideTransferToast({ restoreFocus });
  }

  function isPostInFlightFor(sessKey) {
    return clipboardPostInFlight > 0 && clipboardPostSessionKey === sessKey;
  }

  function prunePendingEchoes(now = performance.now()) {
    for (let i = pendingEchoes.length - 1; i >= 0; i--) {
      if (pendingEchoes[i].expiresAt <= now) pendingEchoes.splice(i, 1);
    }
  }

  function clearPendingEchoes() {
    pendingEchoes.length = 0;
  }

  function expectPostEcho(sig) {
    if (!sig) return;
    const now = performance.now();
    prunePendingEchoes(now);
    pendingEchoes.push({ sig, expiresAt: now + 500 });
    if (pendingEchoes.length > 16) pendingEchoes.shift();
  }

  function consumeExpectedEcho(sig, sessKey) {
    if (isPostInFlightFor(sessKey) && !inFlightPostEchoConsumed && sig === inFlightPostSig) {
      inFlightPostEchoConsumed = true;
      return true;
    }
    const now = performance.now();
    prunePendingEchoes(now);
    const idx = pendingEchoes.findIndex((entry) => entry.sig === sig);
    if (idx !== -1) {
      pendingEchoes.splice(idx, 1);
      return true;
    }
    return false;
  }

  function cancelPendingClipboardWrite() {
    if (clipboardWriteTimer) {
      clearTimeout(clipboardWriteTimer);
      clipboardWriteTimer = null;
    }
    pendingClipboardWrite = null;
  }

  function drainClipboardWrites() {
    if (clipboardWriteInFlight) return clipboardWriteInFlight;
    const run = (async () => {
      while (pendingClipboardWrite && !clipboardWriteTimer) {
        const next = pendingClipboardWrite;
        pendingClipboardWrite = null;
        await applyRemoteClipboardText(next.text, next.version, next.sessKey, Boolean(next.fromUserGesture));
      }
    })();
    clipboardWriteInFlight = run;
    run.finally(() => {
      if (clipboardWriteInFlight === run) {
        clipboardWriteInFlight = null;
        if (pendingClipboardWrite && !clipboardWriteTimer) {
          void drainClipboardWrites();
        }
      }
    });
    return run;
  }

  async function flushPendingClipboardWrite(sessKey) {
    if (clipboardWriteTimer) {
      clearTimeout(clipboardWriteTimer);
      clipboardWriteTimer = null;
    }
    if (
      pendingClipboardWrite &&
      (pendingClipboardWrite.sessKey !== sessKey || pendingClipboardWrite.version !== remoteClipboardVersion)
    ) {
      pendingClipboardWrite = null;
    }
    if (clipboardWriteInFlight || pendingClipboardWrite) {
      await drainClipboardWrites();
    }
  }

  function sessionKey(sess) {
    if (!sess) return null;
    return sess.id !== undefined ? sess.id : sess;
  }

  /** Tells the host whose desktop is meant: virtual ones on Linux have a clipboard each. */
  function sessionHeaders() {
    const id = getCurrent?.()?.id;
    return id ? { 'X-TailRemote-Session': id } : {};
  }

  function abortClipboardGet() {
    clipboardGetDirty = false;
    try { clipboardGetAbort?.abort(); } catch {}
  }

  function claimRemoteOwnership({ announced = false } = {}) {
    cancelPendingClipboardWrite();
    clearActiveClipboardToast(true);
    if (announced) clearPendingEchoes();
    pendingRemoteAfterPost = false;
    pendingRemoteAfterPostSessionKey = null;
    abortClipboardGet();
    snapshotLocalForRemoteOwnership(++remoteClipboardVersion, announced);
  }

  function resetClipboardState(nextKey = null) {
    lastSessionKey = nextKey;
    remoteClipboardVersion++;
    remoteOwnsClipboard = false;
    leftSinceRemoteOwnership = false;
    cancelPendingClipboardWrite();
    clearPendingEchoes();
    inFlightPostEchoConsumed = false;
    pendingRemoteAfterPost = false;
    pendingRemoteAfterPostSessionKey = null;
    pasteHintShown = false;
    clearActiveClipboardToast();
    abortClipboardGet();
    try { clipboardPostAbort?.abort(); } catch {}
  }

  function activeSessionKey() {
    const key = sessionKey(typeof getCurrent === 'function' ? getCurrent() : null);
    if (key !== lastSessionKey) {
      resetClipboardState(key);
    }
    return key;
  }

  function resetSession() {
    resetClipboardState(null);
  }

  window.addEventListener('blur', () => {
    pasteHintShown = false;
    if (remoteOwnsClipboard) leftSinceRemoteOwnership = true;
  });
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) {
      pasteHintShown = false;
      if (remoteOwnsClipboard) leftSinceRemoteOwnership = true;
    }
  });

  const textSig = (text) => `text:${text.length}:${text}`;
  const htmlSig = (html, text) => `html:${html.length}:${html}|${text.length}:${text}`;
  const filesSig = (files) => 'files:' + files.map((f) => `${f.name}:${f.size}:${f.lastModified}`).join('|');

  async function imageSig(blob, type) {
    const head = new Uint8Array(await blob.slice(0, 64).arrayBuffer());
    const tail = new Uint8Array(await blob.slice(Math.max(0, blob.size - 64)).arrayBuffer());
    let hex = '';
    for (const b of head) hex += b.toString(16).padStart(2, '0');
    hex += ':';
    for (const b of tail) hex += b.toString(16).padStart(2, '0');
    return `image:${type}:${blob.size}:${hex}`;
  }

  async function readLocalClipboard() {
    const payload = await readClipboardPayload(navigator.clipboard);
    if (!payload) return null;
    if (payload.kind === 'files') {
      const [file] = payload.files;
      return { kind: 'files', files: payload.files, sig: await imageSig(file, file.type) };
    }
    if (payload.kind === 'html') {
      return { kind: 'html', html: payload.html, text: payload.text, sig: htmlSig(payload.html, payload.text) };
    }
    if (payload.kind === 'text') {
      return { kind: 'text', text: payload.text, sig: textSig(payload.text) };
    }
    if (payload.kind === 'left-there') return { ...payload, sig: `left-there:${payload.id}` };
    return { kind: 'empty', sig: '' };
  }

  async function fetchClipboardJson(method = 'GET', body, { signal, timeoutMs = 0 } = {}) {
    const { controller, isTimedOut, cleanup } = linkAbort(signal, timeoutMs);
    const makeAbortErr = () => (isTimedOut()
      ? Object.assign(new Error(t('transfer.networkError')), { timedOut: true })
      : Object.assign(new Error(t('transfer.cancelled')), { name: 'AbortError', aborted: true }));
    if (controller.signal.aborted) {
      cleanup();
      throw makeAbortErr();
    }
    let onAbort;
    const abortPromise = new Promise((_, reject) => {
      onAbort = () => reject(makeAbortErr());
      controller.signal.addEventListener('abort', onAbort, { once: true });
    });
    try {
      return await Promise.race([
        api('/api/clipboard', method, body, { signal: controller.signal, headers: sessionHeaders() }),
        abortPromise,
      ]);
    } catch (err) {
      if (isTimedOut() && !err?.timedOut) throw makeAbortErr();
      throw err;
    } finally {
      controller.signal.removeEventListener('abort', onAbort);
      cleanup();
    }
  }

  async function commitDroppedFiles(files, autoPaste, stageInteractionSeq) {
    const payload = { files };
    const commitSess = activeSessionKey();
    const sameSession = Boolean(
      commitSess && autoPaste?.sessionKey && commitSess === autoPaste.sessionKey,
    );
    const interacted = Boolean(
      autoPaste && stageInteractionSeq !== autoPaste.interactionSeq,
    );
    const windowTrack = autoPaste?.windowTrack || null;
    if (autoPaste && sameSession && (!interacted || windowTrack)) {
      payload.paste = true;
      payload.x = autoPaste.x;
      payload.y = autoPaste.y;
      if (autoPaste.display) payload.display = autoPaste.display;
      if (windowTrack) {
        payload.windowId = windowTrack.windowId;
        payload.relX = windowTrack.relX;
        payload.relY = windowTrack.relY;
        payload.winW = windowTrack.winW;
        payload.winH = windowTrack.winH;
        payload.interacted = interacted;
      }
    }
    const commitVersion = ++remoteClipboardVersion;
    cancelPendingClipboardWrite();
    pendingRemoteAfterPost = false;
    pendingRemoteAfterPostSessionKey = null;
    abortClipboardGet();
    const commitRes = await api('/api/clipboard', 'POST', payload, { headers: sessionHeaders() });
    const landed = Boolean(commitRes?.pasted || commitRes?.dropped || commitRes?.pending);
    if (commitSess && activeSessionKey() === commitSess && commitVersion === remoteClipboardVersion) {
      if (landed) {
        remoteOwnsClipboard = false;
        leftSinceRemoteOwnership = false;
        setKnown(null);
        tellOthers({ sig: null, sent: true });
      } else {
        // The person is told to paste the files.
        snapshotLocalForRemoteOwnership(commitVersion);
        leftSinceRemoteOwnership = false;
      }
    }
    return landed;
  }

  async function syncClipboardBeforePaste(pastedPayload, { force = false, signal, keepAlive } = {}) {
    const sessKey = activeSessionKey();
    if (!sessKey || signal?.aborted) return false;
    if (typeof pastedPayload?.then === 'function') {
      pastedPayload = await pastedPayload;
      if (signal?.aborted || activeSessionKey() !== sessKey) return false;
      if (pastedPayload?.cancelled) return false;
    }
    await localSnapshot;
    if (signal?.aborted || activeSessionKey() !== sessKey) return false;
    if (!force && remoteOwnsClipboard && !leftSinceRemoteOwnership) {
      await flushPendingClipboardWrite(sessKey);
      if (signal?.aborted || activeSessionKey() !== sessKey) return false;
      return true;
    }
    cancelPendingClipboardWrite();
    let local;
    if (pastedPayload !== undefined) {
      if (pastedPayload?.kind === 'files' && pastedPayload.files?.length > 0) {
        const { files } = pastedPayload;
        const sig =
          files.length === 1 && files[0].type?.startsWith('image/')
            ? await imageSig(files[0], files[0].type)
            : filesSig(files);
        local = { kind: 'files', files, sig };
      } else if (pastedPayload?.kind === 'html' && pastedPayload.html) {
        const text = pastedPayload.text || '';
        local = { kind: 'html', html: pastedPayload.html, text, sig: htmlSig(pastedPayload.html, text) };
      } else if (pastedPayload?.kind === 'text' && pastedPayload.text) {
        local = { kind: 'text', text: pastedPayload.text, sig: textSig(pastedPayload.text) };
      } else {
        local = await readLeftThere() || { kind: 'empty', sig: '' };
      }
    } else {
      local = await readLocalClipboard();
    }
    if (signal?.aborted || activeSessionKey() !== sessKey) return false;
    if (local === null) {
      if (!pasteHintShown && showClipboardSurface) {
        pasteHintShown = true;
        clipboardToastActive = true;
        const label = t('transfer.pasteTo', { name: getHostName() });
        showTransferToast(label, {
          actionLabel: t('transfer.paste'),
          onAction: () => {
            if (activeSessionKey() !== sessKey) {
              clearActiveClipboardToast();
              return;
            }
            clipboardToastActive = true;
            showClipboardSurface({
              mode: 'paste',
              label,
              placeholder: t('transfer.paste'),
              onPaste: async (dt) => {
                clipboardToastActive = false;
                hideTransferToast();
                restoreStageFocus?.();
                if (activeSessionKey() !== sessKey) return;
                const payload = extractClipboardData(dt);
                if (payload.kind === 'empty') return;
                const ok = await syncClipboardBeforePaste(payload, { force: true });
                if (ok && activeSessionKey() === sessKey) {
                  showTransferToast(t('transfer.copiedToClipboard'), { autoHideMs: 2500 });
                }
              },
              onClose: () => {
                clipboardToastActive = false;
                restoreStageFocus?.();
              },
            });
          },
          autoHideMs: 8000,
        });
      }
      return true;
    }
    if (local.kind === 'empty') return true;
    if (local.kind === 'left-there') {
      if (local.from === location.origin + desktop()) return true;
      // What is on the clipboard over there is something older. Better nothing than that.
      showTransferToast(!local.file ? t('transfer.pictureLeftThere', { name: local.name })
        : local.count > 1 ? t('transfer.filesLeftThere', { name: local.name, count: local.count })
          : t('transfer.fileLeftThere', { name: local.name, file: local.file }), { autoHideMs: 12000 });
      return false;
    }
    if (!force && remoteOwnsClipboard && !leftSinceRemoteOwnership) return true;
    if (!force && lastLocalSig !== null && local.sig === lastLocalSig) return true;

    const runPost = async () => {
      if (signal?.aborted || activeSessionKey() !== sessKey) return false;
      await localSnapshot;
      if (clipboardWriteInFlight) {
        try { await clipboardWriteInFlight; } catch {}
      }
      if (signal?.aborted || activeSessionKey() !== sessKey) return false;
      if (!force && remoteOwnsClipboard && !leftSinceRemoteOwnership) return true;
      if (!force && lastLocalSig !== null && local.sig === lastLocalSig) return true;

      const postVersion = ++remoteClipboardVersion;
      cancelPendingClipboardWrite();
      pendingRemoteAfterPost = false;
      pendingRemoteAfterPostSessionKey = null;
      abortClipboardGet();
      const postLink = linkAbort(signal);
      const postCtrl = postLink.controller;
      clipboardPostAbort = postCtrl;
      inFlightPostSig = local.sig;
      inFlightPostEchoConsumed = false;
      clipboardPostSessionKey = sessKey;
      clipboardPostInFlight++;
      try {
        if (local.kind === 'files') {
          await uploadPastedFiles(local.files, { signal: postCtrl.signal, timeoutMs: PASTE_UPLOAD_STALL_TIMEOUT_MS, keepAlive, headers: sessionHeaders() });
        } else if (local.kind === 'html') {
          await fetchClipboardJson('POST', { html: local.html, text: local.text }, { signal: postCtrl.signal, timeoutMs: CLIPBOARD_POST_TIMEOUT_MS });
        } else if (local.kind === 'text') {
          await fetchClipboardJson('POST', { text: local.text }, { signal: postCtrl.signal, timeoutMs: CLIPBOARD_POST_TIMEOUT_MS });
        }
        if (signal?.aborted || postCtrl.signal.aborted || activeSessionKey() !== sessKey) return false;
        if (postVersion === remoteClipboardVersion) {
          remoteOwnsClipboard = false;
          leftSinceRemoteOwnership = false;
          setKnown(local.sig);
          tellOthers({ sig: local.sig, sent: true });
          if (!inFlightPostEchoConsumed) expectPostEcho(local.sig);
        }
        return true;
      } catch (err) {
        const silentCancel = !err?.timedOut && (err?.aborted || err?.name === 'AbortError' || signal?.aborted || postCtrl.signal.aborted);
        if (!silentCancel && activeSessionKey() === sessKey) {
          showTransferToast(err.message, { autoHideMs: 4000 });
        }
        return false;
      } finally {
        postLink.cleanup();
        if (clipboardPostAbort === postCtrl) clipboardPostAbort = null;
        if (inFlightPostSig === local.sig) {
          inFlightPostSig = null;
          inFlightPostEchoConsumed = false;
        }
        clipboardPostInFlight--;
        if (clipboardPostInFlight === 0) {
          clipboardPostSessionKey = null;
          if (pendingRemoteAfterPost) {
            const targetSess = pendingRemoteAfterPostSessionKey;
            const targetVersion = pendingRemoteAfterPostVersion;
            pendingRemoteAfterPost = false;
            pendingRemoteAfterPostSessionKey = null;
            if (targetSess && activeSessionKey() === targetSess && targetVersion === remoteClipboardVersion) {
              void scheduleClipboardGet(targetSess);
            }
          }
        }
      }
    };

    const next = clipboardPostChain.then(runPost, runPost);
    clipboardPostChain = next.then(() => {}, () => {});
    return next;
  }

  function snapshotLocalForRemoteOwnership(version, announced = true) {
    remoteOwnsClipboard = true;
    leftSinceRemoteOwnership = Boolean(document.hidden || (typeof document.hasFocus === 'function' && !document.hasFocus()));
    localSnapshot = (async () => {
      const local = await readLocalClipboard();
      if (version !== remoteClipboardVersion) return;
      if (local && local.kind !== 'empty') {
        setKnown(local.sig);
        // Keys that may copy are no news yet.
        if (announced) tellOthers({ sig: local.sig });
      } else if (!local && !hasFocus() && performance.now() - knownAt > 3000) {
        // Someone else's copy: what was sent before it is not there any more.
        lastLocalSig = null;
      }
    })();
  }

  /** A paste into another computer must not bring something older, without a word. */
  function leaveNote(files = []) {
    const version = remoteClipboardVersion;
    localSnapshot = localSnapshot.then(async () => {
      if (version !== remoteClipboardVersion || !hasFocus()) return;
      const id = Array.from(crypto.getRandomValues(new Uint32Array(4))).join('-');
      const note = { id, from: location.origin + desktop(), name: getHostName(), file: files[0]?.name || '', count: files.length };
      if (!await noteLeftThere(note)) return;
      setKnown(`left-there:${id}`);
      tellOthers({ sig: lastLocalSig });
    });
  }

  function scheduleRemoteClipboardWrite(text, version, sessKey) {
    cancelPendingClipboardWrite();
    const cur = activeSessionKey();
    if (!cur || (sessKey && cur !== sessKey)) return;
    if (version !== remoteClipboardVersion || typeof text !== 'string') return;
    if (isPostInFlightFor(cur)) return;
    const sig = textSig(text);
    if (consumeExpectedEcho(sig, cur)) return;
    clearPendingEchoes();
    remoteOwnsClipboard = true;
    leftSinceRemoteOwnership = Boolean(document.hidden || (typeof document.hasFocus === 'function' && !document.hasFocus()));
    pendingClipboardWrite = { text, version, sessKey: cur };
    clipboardWriteTimer = setTimeout(() => {
      clipboardWriteTimer = null;
      if (activeSessionKey() !== cur) {
        pendingClipboardWrite = null;
        return;
      }
      void drainClipboardWrites();
    }, 25);
  }

  async function applyRemoteClipboardText(text, version, sessKey, fromUserGesture = false) {
    const cur = activeSessionKey();
    if (!cur || (sessKey && cur !== sessKey)) return;
    if (version !== remoteClipboardVersion || typeof text !== 'string') return;
    if (isPostInFlightFor(cur)) return;
    const sig = textSig(text);
    const label = t('transfer.copiedOn', { name: getHostName() });
    const markCopied = () => {
      remoteOwnsClipboard = false;
      leftSinceRemoteOwnership = false;
      setKnown(sig);
      tellOthers({ sig });
    };
    const openCopySurface = () => {
      if (!showClipboardSurface || !text) return;
      clipboardToastActive = true;
      showClipboardSurface({
        mode: 'copy',
        label,
        text,
        onCopied: () => {
          if (activeSessionKey() === cur && version === remoteClipboardVersion) {
            markCopied();
          }
          clipboardToastActive = false;
          hideTransferToast();
          restoreStageFocus?.();
        },
        onClose: () => {
          clipboardToastActive = false;
          restoreStageFocus?.();
        },
      });
    };
    const showCopyToast = () => {
      if (!text) return;
      clipboardToastActive = true;
      showTransferToast(label, {
        actionLabel: t('transfer.copy'),
        onAction: () => {
          if (activeSessionKey() !== cur || version !== remoteClipboardVersion) {
            clearActiveClipboardToast();
            return;
          }
          cancelPendingClipboardWrite();
          if (!canWriteClipboard()) {
            if (copyTextViaExecCommand(text)) {
              markCopied();
              clipboardToastActive = false;
              hideTransferToast();
              restoreStageFocus?.();
            } else {
              openCopySurface();
            }
            return;
          }
          pendingClipboardWrite = { text, version, sessKey: cur, fromUserGesture: true };
          void drainClipboardWrites();
        },
        autoHideMs: 8000,
      });
    };
    if (
      !canWriteClipboard() ||
      (!fromUserGesture && (document.hidden || (typeof document.hasFocus === 'function' && !document.hasFocus())))
    ) {
      snapshotLocalForRemoteOwnership(version);
      showOnce(showCopyToast);
      return;
    }
    try {
      await writeClipboardText(text);
      if (activeSessionKey() === cur && version === remoteClipboardVersion) {
        markCopied();
        if (fromUserGesture) {
          clipboardToastActive = false;
          hideTransferToast();
          restoreStageFocus?.();
        } else if (text && !handedOver()) {
          showTransferToast(label, { autoHideMs: 2000 });
        }
      }
    } catch {
      if (activeSessionKey() !== cur || version !== remoteClipboardVersion) return;
      snapshotLocalForRemoteOwnership(version);
      if (fromUserGesture) {
        openCopySurface();
      } else {
        showOnce(showCopyToast);
      }
    }
  }

  function scheduleClipboardGet(sessKey) {
    const cur = sessKey || activeSessionKey();
    if (!cur) return Promise.resolve();
    if (clipboardGetInFlight) {
      clipboardGetDirty = true;
      return clipboardGetInFlight;
    }
    const run = (async () => {
      while (true) {
        if (activeSessionKey() !== cur) break;
        clipboardGetDirty = false;
        const version = remoteClipboardVersion;
        const controller = new AbortController();
        clipboardGetAbort = controller;
        let data;
        try {
          data = await fetchClipboardJson('GET', undefined, { signal: controller.signal, timeoutMs: CLIPBOARD_GET_TIMEOUT_MS });
        } catch (err) {
          if (err?.name !== 'AbortError' && activeSessionKey() === cur && version === remoteClipboardVersion) {
            showTransferToast(err.message, { autoHideMs: 4000 });
          }
          if (!clipboardGetDirty || activeSessionKey() !== cur) break;
          continue;
        } finally {
          if (clipboardGetAbort === controller) clipboardGetAbort = null;
        }
        if (activeSessionKey() !== cur) break;
        if (clipboardGetDirty) continue;
        if (version === remoteClipboardVersion && typeof data?.text === 'string') {
          scheduleRemoteClipboardWrite(data.text, version, cur);
        }
        if (!clipboardGetDirty) break;
      }
    })();
    clipboardGetInFlight = run;
    run.finally(() => {
      if (clipboardGetInFlight === run) {
        clipboardGetInFlight = null;
        if (clipboardGetDirty && activeSessionKey()) {
          void scheduleClipboardGet();
        }
      }
    });
    return run;
  }

  async function handleRemoteMessage(msg) {
    const sessKey = activeSessionKey();
    if (!sessKey) return;
    if (msg.type === 'clipboard-rich') {
      claimRemoteOwnership({ announced: true });
      leaveNote();
      return;
    }
    if (msg.type === 'clipboard-text') {
      if (isPostInFlightFor(sessKey)) {
        if (typeof msg.text !== 'string' || !consumeExpectedEcho(textSig(msg.text), sessKey)) {
          pendingRemoteAfterPost = true;
          pendingRemoteAfterPostSessionKey = sessKey;
          pendingRemoteAfterPostVersion = remoteClipboardVersion;
        }
        return;
      }
      cancelPendingClipboardWrite();
      clearActiveClipboardToast(true);
      const version = ++remoteClipboardVersion;
      if (msg.fetch === true && typeof msg.text !== 'string') {
        await scheduleClipboardGet(sessKey);
        return;
      }
      abortClipboardGet();
      scheduleRemoteClipboardWrite(msg.text, version, sessKey);
      return;
    }
    if (msg.type === 'clipboard-file') {
      claimRemoteOwnership({ announced: true });
      const rawFiles = Array.isArray(msg.files) && msg.files.length > 0 ? msg.files : [msg];
      const files = rawFiles
        .filter((f) => f && typeof f.token === 'string' && f.token && typeof f.name === 'string' && f.name)
        .slice(0, 32);
      leaveNote(files);
      if (!files.length) return;
      const totalSize = files.reduce((sum, f) => sum + (Number(f.size) || 0), 0);
      const label = files.length === 1
        ? t('transfer.downloadLabel', { name: files[0].name, size: formatBytes(files[0].size) })
        : `${t('transfer.download')} · ${t('transfer.fileCount', { count: files.length })} (${formatBytes(totalSize)})`;
      const offer = {
        actionLabel: t('transfer.download'),
        onAction: () => {
          clipboardToastActive = false;
          hideTransferToast();
          if (activeSessionKey() !== sessKey) return;
          for (const file of files) {
            const link = document.createElement('a');
            link.href = '/api/files/download?token=' + encodeURIComponent(file.token);
            link.download = file.name;
            document.body.append(link);
            link.click();
            link.remove();
          }
        },
        autoHideMs: 60000,
      };
      showOnce(() => {
        clipboardToastActive = true;
        showTransferToast(label, offer);
      });
    }
  }

  function noteRemoteClipboardAction() {
    if (!activeSessionKey()) return;
    getCurrent().openedAt = -Infinity;
    claimRemoteOwnership();
  }

  return { activeSessionKey, resetSession, commitDroppedFiles, syncClipboardBeforePaste, noteRemoteClipboardAction, handleRemoteMessage };
}
