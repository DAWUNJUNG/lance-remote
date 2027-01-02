import { ANSWER_MS, api } from './api.js';
import { displayModeControls, getDisplayModeVersion, resolveOfferMaxSize, sameOfferMaxSize, viewerMatchTarget, windowsDisplayModes } from './display-mode.js';
import { LANGUAGE_NAMES, chooseLanguage, chosenLanguage, localizeError, onLanguageChange, t } from './i18n.js';
import { LICENSES } from './licenses.js';
import { nativeShell } from './native-bridge.js';
import { renderDevices } from './panel-devices.js';
import { renderKeysPanel } from './panel-keys.js';
import { renderTouchPanel } from './panel-touch.js';
import { isPhoneHost } from './phone-host.js';
import { el, formatNetworkPath, renderStreamPanel, segmentedField } from './panel-stream.js';
import { MAX_PANES, chooseDisplays, isPane, splitUrl } from './split.js';

export { formatNetworkPath };

const $ = (id) => document.getElementById(id);

function formatDisplayMeta(d) {
  const scaleText = Number((d.pixelWidth / d.width).toFixed(2)) + '×';
  return `${d.width} × ${d.height} · ${scaleText}`;
}

function rowIconSvg(d) {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('viewBox', '0 0 16 16');
  svg.setAttribute('width', '14');
  svg.setAttribute('height', '14');
  svg.setAttribute('fill', 'none');
  svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', '1.75');
  svg.setAttribute('stroke-linecap', 'round');
  svg.setAttribute('stroke-linejoin', 'round');
  svg.setAttribute('aria-hidden', 'true');
  const path = document.createElementNS(ns, 'path');
  path.setAttribute('d', d);
  svg.append(path);
  return svg;
}

export function installPanels({
  panel,
  toolbar,
  zoom,
  touchViewer,
  input,
  getHost,
  setHost,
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
  connect,
  hdrChanged,
  onHdrChange,
  load,
  refreshBadges,
  refreshHud,
  subscribeRtcStats,
  getLatestRtcStats,
  scheduleHide,
  clearHideTimer,
  onHostUpdate,
  showToast,
  restoreStageFocus,
}) {
  const content = $('panelContent');
  let activeTrigger = null;
  let movedAt = -Infinity;
  let moved = null;
  let closedRect = null;
  let closingTap = false;
  let disposeStream = null;
  let streamUpdates = Promise.resolve();
  let disposeModes = () => {};
  let syncDataSaverUi = null;
  let syncOpenDisplayPanel = null;
  let creatingVirtualDisplay = false;

  let update = null;
  const updateButton = $('updateButton');
  const busyUpdate = () => ['downloading', 'verifying', 'installing'].includes(update?.state);

  function refreshUpdate(next) {
    update = next;
    const state = update?.state || 'available';
    updateButton.hidden = !update || !(update.available || ['available', 'downloading', 'verifying', 'installing', 'error'].includes(state));
    updateButton.dataset.state = state;
    const pct = Math.round(Math.min(1, Math.max(0, Number(update?.progress) || 0)) * 100);
    updateButton.style.setProperty('--update-progress', state === 'downloading' ? pct : 30);
    updateButton.title = t('update.buttonTitle', { version: update?.available || '' });
    if (panel.open && activeTrigger === updateButton) {
      if (update) renderUpdate();
      else closePanel();
    }
  }

  function renderUpdate() {
    if (!update) return;
    content.replaceChildren();
    const card = el('div', null, 'updateCard');
    const header = el('div', null, 'updateHeader');
    header.append(el('span', t('update.panelTitle'), 'updateTitle'),
      el('span', update.available ? `v${update.available}` : '', 'updateVersion'));
    card.append(header);
    if (update.notes) card.append(el('div', update.notes, 'updateNotes'));
    if (busyUpdate()) {
      const wrap = el('div', null, 'updateProgressWrap');
      const track = el('div', null, 'updateProgressTrack');
      const fill = el('div', null, 'updateProgressFill');
      const pct = Math.round(Math.min(1, Math.max(0, Number(update.progress) || 0)) * 100);
      if (update.state === 'downloading') fill.style.transform = `scaleX(${pct / 100})`;
      else fill.classList.add('indeterminate');
      track.append(fill);
      wrap.append(track, el('div', t('update.' + update.state, { version: update.available, pct }), 'updateStatus'));
      card.append(wrap);
    }
    if (update.state === 'error') card.append(el('div', localizeError(update.error, undefined, undefined, 'update.failed'), 'updateError'));
    if (!busyUpdate()) {
      const button = el('button', t('update.action'), 'updatePrimary');
      button.onclick = async () => {
        button.disabled = true;
        try {
          const result = await api('/api/update/install', 'POST');
          onHostUpdate(result.update);
          if (result?.ok && result.update?.state === 'available') closePanel();
        } catch (error) {
          onHostUpdate({ ...update, state: 'error', error: error.detail || error.message });
        }
      };
      card.append(button);
    }
    content.append(card);
  }

  updateButton.onclick = () => {
    if (update && openPanel(t('update.panelTitle'), updateButton)) renderUpdate();
  };

  function closePanel() {
    if (!panel.open) return;
    closedRect = panel.getBoundingClientRect();
    moved = null;
    movedAt = performance.now();
    panel.close();
    delete panel.dataset.kind;
    disposeModes();
    syncDataSaverUi = null;
    syncOpenDisplayPanel = null;
    disposeStream?.();
    disposeStream = null;
    activeTrigger?.setAttribute('aria-expanded', 'false');
    // close() gives the focus back to the button that opened the panel, and its event comes a moment
    // later. A key typed until then would press that button instead of reaching the remote.
    restoreStageFocus?.(toolbar.contains(activeTrigger) ? toolbar : activeTrigger);
    activeTrigger = null;
    scheduleHide();
  }

  function openPanel(title, trigger, kind = '') {
    if (!getPrefs() || !getDisplay()) return false;
    if (panel.open && activeTrigger === trigger) {
      closePanel();
      return false;
    }
    if (activeTrigger) activeTrigger.setAttribute('aria-expanded', 'false');
    disposeStream?.();
    disposeStream = null;
    input.releaseAll();
    disposeModes();
    syncDataSaverUi = null;
    syncOpenDisplayPanel = null;
    content.replaceChildren();
    if (kind) panel.dataset.kind = kind;
    else delete panel.dataset.kind;
    panel.setAttribute('aria-label', title);
    activeTrigger = trigger || null;
    if (activeTrigger) activeTrigger.setAttribute('aria-expanded', 'true');
    if (!panel.open) {
      panel.show();
      moved = null;
      movedAt = performance.now();
    }
    clearHideTimer();
    return true;
  }

  // The second half of a double tap must not pick a row that just appeared under the finger, nor
  // reach the remote through a panel that just closed.
  const SECOND_TAP_MS = 400;
  let secondTap = false;
  // Something else that just moved under the finger, like the keys of the phone keyboard: a second tap on that spot was for the first.
  const SAME_SPOT = 40;
  function guardSecondTap({ screenX, screenY }) {
    moved = { screenX, screenY };
    movedAt = performance.now();
  }
  // By when the finger came down: a busy phone hears of it later.
  const settling = (event) => event.timeStamp - movedAt < SECOND_TAP_MS;
  const onPanel = ({ target, clientX: x, clientY: y, screenX, screenY }) => moved
    ? Math.hypot(screenX - moved.screenX, screenY - moved.screenY) < SAME_SPOT
    : (panel.open
    ? panel.contains(target) || activeTrigger?.contains(target)
    : x >= closedRect.left && x <= closedRect.right && y >= closedRect.top && y <= closedRect.bottom);
  // The mouse events a browser makes of a tap do not say so themselves.
  let pressedBy = '';
  const isSecondTap = (event) => (event.pointerType ?? pressedBy) === 'touch' && settling(event) && onPanel(event);
  const swallow = (event) => {
    event.stopImmediatePropagation();
    if (event.cancelable) event.preventDefault();
  };
  window.addEventListener('pointerdown', (event) => {
    pressedBy = event.pointerType;
    secondTap = isSecondTap(event);
    if (secondTap) swallow(event);
  }, true);
  window.addEventListener('touchstart', (event) => {
    // Also the very tap outside that closed the panel: it was not meant for the remote.
    if (secondTap || closingTap) swallow(event);
    closingTap = false;
  }, { capture: true, passive: false });
  // The second finger can come down before the click of the first is told.
  window.addEventListener('mousedown', (event) => { if (isSecondTap(event)) swallow(event); }, true);
  window.addEventListener('click', (event) => {
    if (!secondTap && !isSecondTap(event)) return;
    secondTap = false;
    swallow(event);
  }, true);

  document.addEventListener('pointerdown', (e) => {
    if (!panel.open) return;
    if (panel.contains(e.target) || toolbar.contains(e.target) || activeTrigger?.contains(e.target)) return;
    if (panel.querySelector('details[open]:not(.licenses)')) return;
    closePanel();
    closingTap = e.pointerType === 'touch' && $('stage').contains(e.target);
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && panel.open) {
      e.preventDefault();
      closePanel();
    }
  });

  async function openDisplayPanel(trigger = $('displayButton')) {
    if (!openPanel(t('toolbar.display'), trigger, 'display')) return;
    const listBox = el('div', null, 'displaySection');
    const hostSnapshot = getHost();
    // An app shows the name on its tab.
    if (!nativeShell() && hostSnapshot?.name) content.append(el('p', hostSnapshot.name, 'panelHost'));
    content.append(listBox);

    const clearDisplayError = () => listBox.querySelectorAll('.displayError').forEach((n) => n.remove());
    const showDisplayError = (msg) => {
      clearDisplayError();
      listBox.append(el('p', msg, 'sub displayError'));
    };

    const renderDisplayList = (hostData) => {
      const nodes = [];
      const activeDisplay = getDisplay();
      for (const d of hostData.displays || []) {
        const isCurrent = d.id === activeDisplay?.id;
        const row = el('div', null, 'displayRow' + (isCurrent ? ' active' : ''));
        const main = el('button', null, 'displayRowMain');
        main.type = 'button';
        main.disabled = isCurrent;
        if (isCurrent) main.setAttribute('aria-current', 'true');
        const info = el('span', null, 'rowInfo');
        info.append(
          el('span', d.name, 'rowTitle'),
          el('span', formatDisplayMeta(d), 'rowMeta'),
        );
        main.append(info);
        main.onclick = () => {
          if (d.id === getDisplay()?.id) return;
          closePanel();
          selectDisplay(d, true);
        };

        const actions = el('div', null, 'displayRowActions');
        if (d.isVirtual) {
          const remove = el('button', null, 'rowIconBtn danger');
          remove.type = 'button';
          remove.title = t('panel.removeVirtual');
          remove.setAttribute('aria-label', t('panel.removeVirtual'));
          remove.append(rowIconSvg('M4.5 4.5l7 7M11.5 4.5l-7 7'));
          remove.onclick = async () => {
            clearDisplayError();
            remove.disabled = true;
            const removalGeneration = getSelectionGeneration();
            try {
              await api('/api/displays/' + encodeURIComponent(d.id), 'DELETE');
              if (!isSelectionCurrent(removalGeneration)) return;
              closePanel();
              if (getDisplay()?.id === d.id) {
                const refreshed = await api('/api/status');
                if (!isSelectionCurrent(removalGeneration)) return;
                setHost(refreshed);
                const fallback = refreshed.displays.find((item) => item.primary) || refreshed.displays[0];
                if (fallback) await selectDisplay(fallback, true);
                else {
                  history.replaceState(null, '', '/');
                  await load();
                }
              }
            } catch (error) {
              remove.disabled = false;
              showDisplayError(error.message);
            }
          };
          actions.append(remove);
        }

        const link = el('a', null, 'rowIconBtn');
        // The mark tells an app, which has tabs of its own, that this is not the same screen showing another monitor.
        link.href = '/display/' + encodeURIComponent(d.id) + (nativeShell()?.touch ? '#tab' : '');
        link.target = '_blank';
        link.rel = 'noopener';
        link.title = t('panel.openNewTab');
        link.setAttribute('aria-label', t('panel.openNamedNewTab', { name: d.name }));
        link.append(rowIconSvg('M5.5 4.5h6v6M11.5 4.5l-7 7'));
        actions.append(link);
        row.append(main, actions);
        nodes.push(row);
      }

      if (hostData.virtualDisplays !== false && !(hostData.displays || []).some((d) => d.isVirtual)) {
        const independent = hostData.virtualDisplayKind === 'independent-desktop';
        const add = el('button', t(independent ? 'panel.addIndependentRow' : 'panel.addVirtualRow'), 'addVirtualRow');
        add.type = 'button';
        add.title = t(independent ? 'panel.addIndependentTitle' : 'panel.addVirtualTitle');
        add.disabled = creatingVirtualDisplay;
        add.onclick = async () => {
          if (creatingVirtualDisplay) return;
          clearDisplayError();
          creatingVirtualDisplay = true;
          add.disabled = true;
          const creationGeneration = beginSelection();
          closePanel();
          const driverHintTimer =
            hostData.platform === 'windows' && showToast
              ? setTimeout(() => {
                  if (isSelectionCurrent(creationGeneration)) showToast(t('panel.addingVirtualDriver'), 8000);
                }, 1000)
              : null;
          try {
            const created = await api('/api/displays', 'POST', viewerMatchTarget(hostData.platform, { virtual: true }));
            if (!isSelectionCurrent(creationGeneration)) return;
            await selectDisplay(created, true, creationGeneration);
          } catch (error) {
            if (!isSelectionCurrent(creationGeneration)) return;
            if (showToast) showToast(error.message, 5000);
            else showDisplayError(error.message);
          } finally {
            creatingVirtualDisplay = false;
            if (driverHintTimer) clearTimeout(driverHintTimer);
            const activeAdd = content.querySelector('.addVirtualRow');
            if (activeAdd) activeAdd.disabled = false;
          }
        };
        nodes.push(add);
      }
      listBox.replaceChildren(...nodes);
    };

    // Render cached displays immediately on open.
    renderDisplayList(hostSnapshot);

    const showModes =
      hostSnapshot.displayModes !== false &&
      (hostSnapshot.platform !== 'linux' || Boolean(getDisplay()?.isVirtual));
    renderSplitChoice(hostSnapshot);
    let modeHost = null;
    const geometryChanged = (a, b) =>
      !a || !b || a.width !== b.width || a.height !== b.height || a.pixelWidth !== b.pixelWidth || a.pixelHeight !== b.pixelHeight;
    const renderModeControls = (hostData) => {
      if (!modeHost || !showModes) return;
      disposeModes();
      modeHost.replaceChildren();
      const generation = getSelectionGeneration();
      const modeChanged = (updated, applied) => {
        const prevDisplay = getDisplay();
        if (!isSelectionCurrent(generation) || prevDisplay?.id !== updated.id) return;
        const resized = geometryChanged(prevDisplay, updated);
        const currentHost = getHost();
        if (currentHost?.displays) {
          setHost({
            ...currentHost,
            displays: currentHost.displays.map((d) => (d.id === updated.id ? updated : d)),
          });
        }
        setDisplay(updated);
        refreshBadges();
        if (!touchViewer && getPrefs() && (applied || resized)) zoom.setViewMode(getPrefs().view);
        if (listBox.isConnected) {
          const activeMeta = listBox.querySelector('.displayRow.active .rowMeta');
          if (activeMeta) activeMeta.textContent = formatDisplayMeta(updated);
        } else if (applied) {
          syncOpenDisplayPanel?.(updated);
        }
        if (!applied) return onHdrChange();
        const connState = getCurrent()?.pc?.connectionState;
        if (hdrChanged() || updated.reconnectRequired || !getCurrent()?.id || connState === 'failed' || connState === 'disconnected' || connState === 'closed') return connect();
      };
      if (hostData.platform === 'windows') {
        disposeModes = windowsDisplayModes(modeHost, getDisplay(), modeChanged, () => getCurrent()?.id);
      } else {
        disposeModes = displayModeControls(modeHost, getDisplay().id, modeChanged, hostData);
      }
    };
    syncOpenDisplayPanel = (updated) => {
      if (!listBox.isConnected || getDisplay()?.id !== updated.id) return;
      const activeMeta = listBox.querySelector('.displayRow.active .rowMeta');
      if (activeMeta) activeMeta.textContent = formatDisplayMeta(updated);
      if (!modeHost?.querySelector('fieldset:disabled')) renderModeControls(getHost());
    };
    if (!touchViewer || showModes) {
      content.append(el('div', null, 'panelDivider'));

      const controlsBox = el('div', null, 'controlsSection');
      content.append(controlsBox);
      if (!touchViewer) {
        segmentedField(
          controlsBox,
          t('panel.scale'),
          [
            ['fit', t('panel.fit')],
            ['actual', t('panel.actual')],
          ],
          zoom.viewMode,
          (mode) => {
            const prefs = getPrefs();
            if (!prefs || (prefs.view === mode && zoom.viewMode === mode)) return;
            prefs.view = mode;
            save();
            zoom.setViewMode(mode);
            const size = resolveOfferMaxSize(touchViewer, getDisplay(), prefs);
            if (!sameOfferMaxSize(getCurrent()?.offerMaxSize, size)) updateLiveMode();
          },
        );
      }
      if (showModes) {
        modeHost = el('div', null, 'modeHost');
        controlsBox.append(modeHost);
        renderModeControls(hostSnapshot);
      }
    }
    // Right on the picture of another phone two fingers zoom what that phone shows.
    if (!(touchViewer && isPhoneHost(getHost()) && getPrefs()?.touch === 'direct')) content.append(el('p', t(touchViewer ? 'panel.zoomHint' : 'panel.sendHint'), 'sub'));
    const generation = getSelectionGeneration();
    const listSignature = (h) =>
      JSON.stringify([
        h.virtualDisplays !== false,
        h.virtualDisplayKind,
        (h.displays || []).map((d) => [d.id, d.name, d.width, d.height, d.pixelWidth, d.pixelHeight, Boolean(d.isVirtual), Boolean(d.canRestore)]),
      ]);
    const initialSignature = listSignature(hostSnapshot);

    const statusVersion = getDisplayModeVersion();
    let latestHost;
    try {
      latestHost = await api('/api/status');
      if (!isSelectionCurrent(generation) || !listBox.isConnected) return;
      if (statusVersion !== getDisplayModeVersion() || modeHost?.querySelector('fieldset:disabled')) return;
      setHost(latestHost);
    } catch (error) {
      if (listBox.isConnected) listBox.append(el('p', error.message, 'sub'));
      return;
    }
    const prevDisplay = getDisplay();
    if (!prevDisplay) return;
    const latestDisplay = (latestHost.displays || []).find((d) => d.id === prevDisplay.id);
    const resized = Boolean(latestDisplay && geometryChanged(prevDisplay, latestDisplay));
    const displayChanged =
      resized ||
      (latestDisplay &&
        (Boolean(latestDisplay.hdr) !== Boolean(prevDisplay.hdr) ||
          Boolean(latestDisplay.canRestore) !== Boolean(prevDisplay.canRestore) ||
          Boolean(latestDisplay.isVirtual) !== Boolean(prevDisplay.isVirtual)));
    if (displayChanged) {
      setDisplay(latestDisplay);
      onHdrChange();
      refreshBadges();
      if (!touchViewer && resized && getPrefs()) zoom.setViewMode(getPrefs().view);
    }
    if (listSignature(latestHost) !== initialSignature) {
      renderDisplayList(latestHost);
    }
    if (displayChanged) {
      renderModeControls(latestHost);
    }
  }
  /** Only in a plain browser: the apps have their own tiles. */
  function renderSplitChoice(hostData) {
    const most = Math.min(MAX_PANES, hostData.displays?.length || 0);
    if (most < 2 || window.trNative) return;
    const open = (count) => {
      const id = getDisplay()?.id;
      window.top.location.href = count === 1
        ? '/display/' + encodeURIComponent(id)
        : splitUrl(count, chooseDisplays(hostData.displays, [id], count));
    };
    const current = isPane() ? window.top.document.getElementById('split')?.dataset.count : '1';
    const choices = Array.from({ length: most }, (_, i) => [String(i + 1), String(i + 1)]);
    const row = segmentedField(content, t('split.title'), choices, current, (value) => {
      if (value !== current) open(Number(value));
    });
    row.classList.add('splitChoice');
    row.querySelectorAll('button').forEach((button, i) => {
      const label = i ? t('split.panes', { count: i + 1 }) : t('split.single');
      button.title = label;
      button.setAttribute('aria-label', label);
    });
  }

  $('keysButton').onclick = () => {
    // An app that draws the key row has its own place for all of them.
    const shell = nativeShell();
    if (shell?.ownsKeyRow && shell.toggleKeys) return shell.toggleKeys();
    if (!openPanel(t('keys.special'), $('keysButton'), 'keys')) return;
    renderKeysPanel({ content, hostOS: getHost()?.platform, keySettings, input, closePanel });
  };
  function openTouchPanel(settings) {
    if (openPanel(t('guide.mode'), $('mouseButton'), 'touch')) renderTouchPanel({ content, hostOS: getHost()?.platform, ...settings });
  }
  $('displayButton').onclick = () => openDisplayPanel($('displayButton'));

  function updateLiveStream(payload, onSuccess) {
    const session = getCurrent();
    streamUpdates = streamUpdates.then(async () => {
      if (getCurrent() !== session) return;
      await applyLiveStream(payload, onSuccess);
    });
  }

  async function applyLiveStream(payload, onSuccess) {
    const current = getCurrent();
    if (current?.id) {
      try {
        const sizeChanged = payload.updateMaxSize &&
          ((current.offerMaxSize?.maxWidth ?? 0) !== payload.maxWidth ||
           (current.offerMaxSize?.maxHeight ?? 0) !== payload.maxHeight);
        const res = await api('/api/sessions/' + encodeURIComponent(current.id) + '/stream', 'POST', payload);
        if (!sizeChanged || res?.maxSizeApplied === true) {
          if (getCurrent() === current) onSuccess?.(current);
          return;
        }
      } catch {
      }
    }
    if (current !== getCurrent()) return;
    connect();
  }

  function setDataSaver(enabled) {
    const currentPrefs = getPrefs();
    if (!currentPrefs) return;
    currentPrefs.dataSaver = Boolean(enabled);
    const mode = streamMode(currentPrefs);
    currentPrefs.fps = mode.fps;
    save();
    refreshBadges();
    syncDataSaverUi?.(currentPrefs.dataSaver);
    if (hdrChanged()) return connect();
    updateLiveMode();
  }

  function updateLiveMode() {
    const mode = streamMode(getPrefs());
    const nextMaxSize = resolveOfferMaxSize(touchViewer, getDisplay(), getPrefs());
    updateLiveStream({
      fps: mode.fps,
      updateBitrate: true,
      maxBitrateMbps: mode.maxBitrateMbps,
      updateMaxSize: true,
      maxWidth: nextMaxSize?.maxWidth ?? 0,
      maxHeight: nextMaxSize?.maxHeight ?? 0,
    }, (session) => {
      session.offerMaxSize = nextMaxSize;
      session.fps = mode.fps;
    });
  }

  function languageField() {
    const row = el('label', null, 'field');
    const select = el('select');
    select.append(new Option(t('panel.auto'), ''));
    for (const [lang, name] of Object.entries(LANGUAGE_NAMES)) {
      const option = new Option(name, lang);
      option.lang = lang;
      select.append(option);
    }
    select.value = chosenLanguage();
    select.onchange = () => chooseLanguage(select.value);
    row.append(el('span', t('panel.language')), select);
    return row;
  }

  $('qualityButton').onclick = () => {
    if (!openPanel(t('toolbar.stream'), $('qualityButton'))) return;
    const streamPanel = renderStreamPanel({
      panel,
      content,
      getHost,
      getPrefs,
      getCurrent,
      save,
      setDataSaver,
      refreshHud,
      subscribeRtcStats,
      getLatestRtcStats,
    });
    syncDataSaverUi = streamPanel.syncDataSaverUi;
    const stopDevices = isPhoneHost(getHost()) ? null : renderDevices(content);
    disposeStream = () => { streamPanel.dispose(); stopDevices?.(); };
    // An app that shows this page has said which language to use.
    if (!nativeShell()?.settings?.lang) content.append(languageField());
    const licenses = el('details', null, 'licenses');
    const text = el('pre', LICENSES);
    text.tabIndex = 0;
    licenses.append(el('summary', t('panel.licenses')), text);
    licenses.ontoggle = () => { if (licenses.open) licenses.scrollIntoView({ block: 'nearest' }); };
    content.append(licenses);
  };

  return { guardSecondTap, closePanel, openDisplayPanel, openTouchPanel, refreshUpdate, setDataSaver };
}

export function initConnectionAuth({ showConnection, getHost, load }) {
  const authForm = $('authForm');
  const connection = $('connection');
  const syncAuthViewport = () => {
    const vv = window.visualViewport;
    if (!vv || connection.hidden || (authForm.hidden && $('unlockForm').hidden)) {
      connection.style.removeProperty('--auth-lift');
      return;
    }
    const card = connection.querySelector('.connectionCard').getBoundingClientRect();
    const currentLift = parseFloat(connection.style.getPropertyValue('--auth-lift')) || 0;
    const top = vv.offsetTop + Math.max(8, (vv.height - card.height) / 2);
    const lift = top - card.top + currentLift;
    connection.style.setProperty('--auth-lift', lift + 'px');
  };
  window.addEventListener('resize', syncAuthViewport);
  window.visualViewport?.addEventListener('resize', syncAuthViewport);
  window.visualViewport?.addEventListener('scroll', syncAuthViewport);
  new MutationObserver(syncAuthViewport).observe(connection, {
    attributes: true, attributeFilter: ['hidden'], subtree: true,
  });
  const authCells = [...authForm.querySelectorAll('.authCode input')];
  let authPending = false;
  let authComposing = false;
  let legacyToken = '';
  const authReady = () => authForm.classList.toggle('pending', authPending);
  const canSubmitAuth = () => !authPending && (Boolean(legacyToken) || authCells.every(cell => cell.value));
  const editAuth = () => {
    legacyToken = '';
    authForm.classList.remove('invalid');
    $('authError').hidden = true;
    for (const cell of authCells) cell.removeAttribute('aria-invalid');
  };
  const fillAuth = (text, index) => {
    editAuth();
    const raw = text.trim();
    if (/^[a-f0-9]{7,}$/i.test(raw)) legacyToken = raw;
    const code = raw.replace(/[\s-]/g, '').toUpperCase().replace(/[^A-Z0-9]/g, '');
    if (code.length >= 6) index = 0;
    const chars = code.slice(0, 6 - index);
    for (let i = 0; i < chars.length; i++) authCells[index + i].value = chars[i];
    if (!chars.length) authCells[index].value = '';
    authCells[Math.min(index + chars.length, 5)].focus();
    authReady();
    if (canSubmitAuth()) authForm.requestSubmit();
  };
  authCells.forEach((cell, index) => {
    cell.onfocus = () => cell.select();
    cell.addEventListener('compositionstart', () => { authComposing = true; });
    cell.addEventListener('compositionend', () => { authComposing = false; fillAuth(cell.value, index); });
    cell.oninput = event => {
      if (!authComposing && !event.isComposing) fillAuth(event.data || cell.value, index);
    };
    cell.onpaste = event => {
      event.preventDefault();
      fillAuth(event.clipboardData.getData('text'), index);
    };
    cell.onkeydown = event => {
      if (authComposing || event.isComposing || event.keyCode === 229) return;
      if (event.key === 'Backspace') {
        event.preventDefault();
        editAuth();
        const target = cell.value ? index : Math.max(index - 1, 0);
        authCells[target].value = '';
        authCells[target].focus();
        authReady();
      } else if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
        event.preventDefault();
        authCells[Math.max(0, Math.min(5, index + (event.key === 'ArrowLeft' ? -1 : 1)))].focus();
      }
    };
  });
  // A phone asks the person who holds it, a computer whoever sits there or uses it already. Only on a press: a page left
  // open must not ask by itself.
  let asking = 0;
  const onPhone = () => location.port === '7444'; // only a phone is reached on this port
  const askText = (key, params) => t((onPhone() ? 'phone.' : 'gate.') + key, params);
  const showAsk = (problem = '') => {
    asking++;
    showConnection(problem || askText('askTitle'), Boolean(problem));
    $('connectionSub').textContent = askText('askWhere');
    $('connectionSub').hidden = false;
    $('reconnect').hidden = true;
    $('askPhone').textContent = askText('ask');
    $('askPhone').hidden = false;
  };
  $('askPhone').onclick = async () => {
    const mine = ++asking;
    const ask = (body) => api('/api/ask', 'POST', body, { signal: AbortSignal.timeout(ANSWER_MS) });
    const waits = () => mine === asking && !$('connection').hidden;
    $('askPhone').hidden = true;
    try {
      const { id, number } = await ask({});
      if (!waits()) return;
      showConnection(askText('askedTitle'));
      $('connectionSub').textContent = askText('askedWhere', { number });
      $('connectionSub').hidden = false;
      while ((await ask({ id })).waiting) {
        await new Promise((resolve) => setTimeout(resolve, 1500));
        if (!waits()) return;
      }
      if (!waits()) return;
      showConnection(t('conn.connecting'));
      await load();
    } catch (error) {
      if (!waits()) return;
      if (!error.authRequired || !onPhone()) return showAsk(error.code === 'device' ? '' : problemOf(error));
      // An older version on the phone knows only its link.
      showConnection(t('phone.linkTitle'), true);
      $('connectionSub').textContent = t('phone.linkWhere');
      $('connectionSub').hidden = false;
    }
  };
  // `problem` is said under the boxes; they turn red only for a code that is wrong.
  const showAuth = (problem = '', invalid = false, code = '') => {
    if (onPhone() || code === 'device') return showAsk();
    showConnection(t('conn.authPrompt'));
    $('connectionSub').textContent = t('conn.authWhere');
    $('connectionSub').hidden = false;
    authForm.reset();
    legacyToken = '';
    authForm.hidden = false;
    $('authError').textContent = problem;
    $('authError').hidden = !problem;
    authForm.classList.toggle('invalid', invalid);
    for (const cell of authCells) cell.setAttribute('aria-invalid', String(invalid));
    authReady();
    setTimeout(() => authCells[0].focus(), 0);
  };
  onLanguageChange(() => {
    if (!$('askPhone').hidden) showAsk();
    if (!authForm.hidden) {
      $('connectionTitle').textContent = t('conn.authPrompt');
      $('connectionSub').textContent = t('conn.authWhere');
    }
    if (!$('unlockForm').hidden) $('connectionTitle').textContent = t('unlock.title');
  });
  /** Without a status nobody answered. */
  const problemOf = (error) => (error.status ? error.message : t('conn.notChecked'));
  authForm.onsubmit = async (event) => {
    event.preventDefault();
    if (authPending || (!legacyToken && !authCells.every(cell => cell.value))) return;
    const token = legacyToken || authCells.map(cell => cell.value).join('');
    authPending = true;
    authReady();
    try {
      await api('/api/auth', 'POST', { token }, { signal: AbortSignal.timeout(ANSWER_MS) });
      authForm.reset();
      legacyToken = '';
      showConnection(t('conn.connecting'));
      await load();
    } catch (error) {
      showAuth(problemOf(error), error.status === 401, error.code);
    } finally {
      authPending = false;
      authReady();
    }
  };

  const unlockForm = $('unlockForm');
  const unlockInput = $('unlockInput');
  const showLocked = (canUnlock = getHost()?.canUnlock) => {
    if (!canUnlock) { showConnection(t('conn.sessionLocked'), true); return; }
    showConnection(t('unlock.title'));
    unlockForm.classList.remove('invalid');
    unlockInput.removeAttribute('aria-invalid');
    $('unlockError').hidden = true;
    $('unlockSubmit').disabled = false;
    unlockForm.hidden = false;
    setTimeout(() => unlockInput.focus(), 0);
  };
  unlockInput.oninput = () => {
    unlockForm.classList.remove('invalid');
    unlockInput.removeAttribute('aria-invalid');
    $('unlockError').hidden = true;
  };
  unlockForm.onsubmit = async event => {
    event.preventDefault();
    if ($('unlockSubmit').disabled) return;
    const password = unlockInput.value;
    unlockInput.value = '';
    if (!password) return;
    $('unlockSubmit').disabled = true;
    $('unlockError').hidden = true;
    try {
      await api('/api/unlock', 'POST', { password }, { signal: AbortSignal.timeout(ANSWER_MS) });
      showConnection(t('conn.connecting'));
      await load();
    } catch (error) {
      if (error.authRequired) showAuth('', false, error.code);
      else {
        const wrong = error.status === 401;
        unlockForm.classList.remove('invalid');
        void unlockForm.offsetWidth;
        unlockForm.classList.toggle('invalid', wrong);
        unlockInput.setAttribute('aria-invalid', String(wrong));
        $('unlockError').textContent = problemOf(error);
        $('unlockError').hidden = false;
        unlockInput.focus();
      }
    } finally {
      $('unlockSubmit').disabled = false;
    }
  };
  return { showAuth, showLocked };
}
