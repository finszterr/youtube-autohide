(function (root) {
  'use strict';

  const YT = root.YTAutoHide;
  if (!YT) return;

  const HIDDEN_CLASS = 'yt-autohide-hidden';
  const PILL_HOST_ID = 'yt-autohide-status-pill';

  let state = {
    settings: { ...YT.DEFAULT_SETTINGS },
    filters: [],
    hiddenIds: new Set(),
    whitelistedIds: new Set()
  };

  let session = createFreshSession();
  let observer = null;
  let scanTimer = null;
  let durationRetryTimer = null;
  let autoScrollTimer = null;
  let autoScrollAttempts = 0;
  let pillDismissed = false;
  let isScanning = false;
  let sessionGeneration = 0;
  let nativeHideQueue = [];
  let isProcessingHideQueue = false;
  let isProgrammaticMenuOpen = false;
  let isInjectingMenu = false;
  let lastUserMenuContext = null;
  let popupObserver = null;
  let popupCleanupTimer = null;

  function createFreshSession() {
    return {
      activeUrl: location.href,
      totalCardsFound: 0,
      inspectedOrder: [],
      inspectedSet: new Set(),
      inspectedSamples: new Map(), // videoId -> debug summary
      hiddenSet: new Set(),
      nativeQueuedSet: new Set(),
      nativeDoneSet: new Set(),
      pendingDurationRetries: new Map(), // videoId -> retryCount
      stoppedAtLimit: false
    };
  }

  function isSubscriptionsPage() {
    return (
      location.pathname === '/feed/subscriptions' ||
      location.pathname.startsWith('/feed/subscriptions/')
    );
  }

  async function loadExtensionState() {
    const loaded = await YT.getAllState();
    state = {
      settings: loaded.settings,
      filters: loaded.filters,
      hiddenIds: new Set((loaded.hiddenVideos || []).map((v) => v.videoId).filter(Boolean)),
      whitelistedIds: new Set(loaded.whitelist || [])
    };
  }

  function hasAnyActiveLengthFilter() {
    return state.filters.some((r) => r && r.enabled && YT.hasActiveLengthRule(r.length));
  }

  function applyVisibility(video, shouldHide, reason) {
    const target = video.hideTarget || video.cardElement;
    if (!target) return;
    if (shouldHide) {
      target.classList.add(HIDDEN_CLASS);
      target.setAttribute('data-ytah-video-id', video.videoId);
      target.setAttribute('data-ytah-reason', reason || '');
    } else {
      target.classList.remove(HIDDEN_CLASS);
      target.removeAttribute('data-ytah-reason');
    }
  }

  function unhideAllDom() {
    const hiddenEls = document.querySelectorAll(`.${HIDDEN_CLASS}`);
    for (const el of hiddenEls) {
      el.classList.remove(HIDDEN_CLASS);
      el.removeAttribute('data-ytah-reason');
    }
  }

  function scheduleScan(delayMs = 180) {
    if (!isSubscriptionsPage()) return;
    if (scanTimer) clearTimeout(scanTimer);
    scanTimer = setTimeout(() => {
      scanTimer = null;
      runScan();
    }, delayMs);
  }

  function scheduleDurationRetry() {
    if (durationRetryTimer) return;
    durationRetryTimer = setTimeout(() => {
      durationRetryTimer = null;
      scheduleScan(50);
    }, 500);
  }

  function maybeAutoScroll() {
    if (autoScrollTimer) {
      clearTimeout(autoScrollTimer);
      autoScrollTimer = null;
    }
    if (
      !isSubscriptionsPage() ||
      !state.settings.enabled ||
      !state.settings.autoScrollToLimit ||
      session.stoppedAtLimit ||
      session.inspectedSet.size >= state.settings.maxVideos ||
      autoScrollAttempts >= 8
    ) {
      return;
    }

    autoScrollTimer = setTimeout(() => {
      autoScrollTimer = null;
      if (session.inspectedSet.size < state.settings.maxVideos && state.settings.enabled) {
        autoScrollAttempts += 1;
        window.scrollBy({ top: Math.max(window.innerHeight * 0.85, 600), behavior: 'smooth' });
      }
    }, 900);
  }

  async function runScan() {
    if (isScanning || !isSubscriptionsPage()) return;
    isScanning = true;
    try {
      if (!state.settings.enabled) {
        unhideAllDom();
        session.hiddenSet.clear();
        updateStatusPill();
        return;
      }

      const cards = YT.findVideoCards(document);
      session.totalCardsFound = cards.length;
      const maxVideos = state.settings.maxVideos;
      const needDurationWait = hasAnyActiveLengthFilter();
      const newlyHiddenRecords = [];
      let needsRetry = false;

      for (const card of cards) {
        const video = YT.extractVideoFromCard(card);
        if (!video) continue;

        const key = video.videoId;
        const alreadyInspected = session.inspectedSet.has(key);

        if (!alreadyInspected && session.inspectedSet.size >= maxVideos) {
          session.stoppedAtLimit = true;
          break;
        }

        // If length filter is active and duration badge hasn't rendered yet, wait briefly once.
        if (
          needDurationWait &&
          video.durationSeconds === null &&
          !video.isLive &&
          !video.isShort
        ) {
          const tries = session.pendingDurationRetries.get(key) || 0;
          if (tries < 2) {
            session.pendingDurationRetries.set(key, tries + 1);
            needsRetry = true;
            continue;
          }
        }

        if (!alreadyInspected) {
          session.inspectedSet.add(key);
          session.inspectedOrder.push(key);
          card.setAttribute('data-ytah-inspected', 'true');
          if (session.inspectedSet.size >= maxVideos) {
            session.stoppedAtLimit = true;
          }
        }

        const decision = YT.evaluateVideo(video, state.filters, {
          whitelistedIds: state.whitelistedIds,
          hiddenIds: state.hiddenIds,
          rehideStored: state.settings.rehideStored
        });

        session.inspectedSamples.set(key, {
          videoId: video.videoId,
          title: video.title,
          channelName: video.channelName,
          channelHandle: video.channelHandle,
          durationText: video.durationText,
          action: decision.action,
          reason: decision.reason || ''
        });

        if (decision.action === 'hide') {
          if (state.settings.hideMode === 'dom') {
            applyVisibility(video, true, decision.reason);
            session.hiddenSet.add(key);

            if (!decision.fromHistory || !state.hiddenIds.has(key)) {
              state.hiddenIds.add(key);
              newlyHiddenRecords.push(buildHiddenRecord(video, decision));
            }
          } else {
            // Native YouTube Hide (click ⋮ -> Hide sequentially)
            if (
              !session.nativeDoneSet.has(key) &&
              !session.nativeQueuedSet.has(key) &&
              card.getAttribute('data-ytah-native-hidden') !== 'true'
            ) {
              session.nativeQueuedSet.add(key);
              nativeHideQueue.push({ video, decision });
            }
          }
        } else if (state.settings.hideMode === 'dom') {
          applyVisibility(video, false);
          session.hiddenSet.delete(key);
        }
      }

      if (newlyHiddenRecords.length > 0) {
        await YT.recordHiddenVideos(newlyHiddenRecords);
      }

      if (nativeHideQueue.length > 0) {
        processNativeHideQueue();
      }

      if (needsRetry) {
        scheduleDurationRetry();
      } else {
        maybeAutoScroll();
      }

      updateStatusPill();
    } catch (err) {
      console.warn('[YouTube AutoHide] Scan error:', err);
    } finally {
      isScanning = false;
    }
  }

  function buildHiddenRecord(video, decision) {
    return {
      videoId: video.videoId,
      url: video.url,
      title: video.title,
      channelName: video.channelName,
      channelHandle: video.channelHandle,
      channelUrl: video.channelUrl,
      durationText: video.durationText,
      durationSeconds: video.durationSeconds,
      isShort: video.isShort,
      isLive: video.isLive,
      thumbnailUrl: video.thumbnailUrl,
      matchedRuleId: decision.rule ? decision.rule.id : 'history',
      matchedRuleName: decision.rule && decision.rule.name ? decision.rule.name : '',
      reason: decision.reason,
      hiddenAt: Date.now()
    };
  }

  function sleep(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  function closeOpenMenu() {
    try {
      const escDown = new KeyboardEvent('keydown', {
        key: 'Escape',
        code: 'Escape',
        keyCode: 27,
        which: 27,
        bubbles: true,
        cancelable: true
      });
      document.dispatchEvent(escDown);
      const dd = YT.getOpenPopupDropdown(document);
      if (dd && document.body) {
        document.body.click();
      }
    } catch (_) {
      // ignore
    }
  }

  async function waitForHideMenuItem(timeoutMs = 1500) {
    const deadline = Date.now() + timeoutMs;
    let lastLabels = [];
    while (Date.now() < deadline) {
      const res = YT.findHideMenuItem(document, state.settings.customHideLabels);
      if (res.labels && res.labels.length > 0) {
        lastLabels = res.labels;
      }
      if (res.item) {
        return { item: res.item, labels: lastLabels };
      }
      await sleep(60);
    }
    return { item: null, labels: lastLabels };
  }

  async function triggerNativeHide(cardEl) {
    const menuBtn = YT.findMenuButton(cardEl);
    if (!menuBtn) {
      return { ok: false, reason: '⋮ menu button not found' };
    }

    isProgrammaticMenuOpen = true;
    lastUserMenuContext = null;
    try {
      const preExisting = YT.getOpenPopupDropdown(document);
      if (preExisting && YT.removeInjectedMenu) {
        YT.removeInjectedMenu(preExisting);
      }

      menuBtn.click();
      const { item, labels } = await waitForHideMenuItem(1500);
      if (!item) {
        closeOpenMenu();
        await sleep(120);
        const seen = labels.length ? ` (menu items: ${labels.join(', ')})` : ' (menu did not open)';
        return { ok: false, reason: `"Hide" option not found${seen}` };
      }

      item.click();
      await sleep(260);
      return { ok: true, reason: '' };
    } finally {
      isProgrammaticMenuOpen = false;
    }
  }

  async function processNativeHideQueue() {
    if (isProcessingHideQueue) return;
    isProcessingHideQueue = true;
    const myGen = sessionGeneration;

    try {
      while (nativeHideQueue.length > 0) {
        if (myGen !== sessionGeneration || !isSubscriptionsPage() || !state.settings.enabled) {
          break;
        }

        const { video, decision } = nativeHideQueue.shift();
        const key = video.videoId;
        session.nativeQueuedSet.delete(key);

        if (
          !video.cardElement ||
          !document.contains(video.cardElement) ||
          session.nativeDoneSet.has(key) ||
          video.cardElement.getAttribute('data-ytah-native-hidden') === 'true'
        ) {
          continue;
        }

        const result = await triggerNativeHide(video.cardElement);
        if (myGen !== sessionGeneration) break;

        if (result.ok) {
          session.nativeDoneSet.add(key);
          session.hiddenSet.add(key);
          video.cardElement.setAttribute('data-ytah-native-hidden', 'true');

          if (state.settings.collapseNativePlaceholder) {
            applyVisibility(video, true, decision.reason);
          }

          if (!decision.fromHistory || !state.hiddenIds.has(key)) {
            state.hiddenIds.add(key);
            await YT.recordHiddenVideos([buildHiddenRecord(video, decision)]);
          }
        } else {
          session.nativeDoneSet.add(key);
          const sample = session.inspectedSamples.get(key);
          if (sample) {
            sample.action = 'keep';
            sample.reason = result.reason;
          }
        }
        updateStatusPill();
      }
    } finally {
      isProcessingHideQueue = false;
    }
  }

  function ensureStatusPill() {
    let host = document.getElementById(PILL_HOST_ID);
    if (host) return host;

    host = document.createElement('div');
    host.id = PILL_HOST_ID;
    host.style.cssText = 'position:fixed;bottom:16px;right:16px;z-index:2147483640;font-family:Roboto,Arial,sans-serif;';
    const shadow = host.attachShadow({ mode: 'open' });

    const styleEl = document.createElement('style');
    styleEl.textContent = `
      .pill {
        display: flex;
        align-items: center;
        gap: 8px;
        background: rgba(20, 20, 24, 0.92);
        color: #f4f4f5;
        border: 1px solid rgba(255, 255, 255, 0.14);
        border-radius: 999px;
        padding: 6px 10px 6px 12px;
        font-size: 12px;
        line-height: 1;
        box-shadow: 0 6px 20px rgba(0, 0, 0, 0.38);
        backdrop-filter: blur(8px);
      }
      .dot {
        width: 8px;
        height: 8px;
        border-radius: 50%;
        background: #ef4444;
        flex-shrink: 0;
      }
      .dot.paused {
        background: #71717a;
      }
      .text {
        white-space: nowrap;
        font-weight: 500;
      }
      button {
        background: rgba(255, 255, 255, 0.1);
        color: #f4f4f5;
        border: none;
        border-radius: 999px;
        padding: 4px 8px;
        font-size: 11px;
        font-weight: 500;
        cursor: pointer;
        transition: background 0.15s ease;
      }
      button:hover {
        background: rgba(255, 255, 255, 0.2);
      }
      .close {
        padding: 3px 6px;
        background: transparent;
        color: #a1a1aa;
      }
      .close:hover {
        color: #ffffff;
        background: rgba(255, 255, 255, 0.12);
      }
    `;

    const pill = document.createElement('div');
    pill.className = 'pill';

    const dot = document.createElement('span');
    dot.className = 'dot';
    dot.id = 'dot';

    const text = document.createElement('span');
    text.className = 'text';
    text.id = 'text';
    text.textContent = 'AutoHide';

    const rescanBtn = document.createElement('button');
    rescanBtn.id = 'rescan';
    rescanBtn.title = 'Reset count and rescan top videos';
    rescanBtn.textContent = 'Rescan';
    rescanBtn.addEventListener('click', () => {
      resetAndRescan();
    });

    const toggleBtn = document.createElement('button');
    toggleBtn.id = 'toggle';
    toggleBtn.textContent = 'Pause';
    toggleBtn.addEventListener('click', async () => {
      const next = await YT.saveSettings({ enabled: !state.settings.enabled });
      state.settings = next;
      if (!next.enabled) {
        unhideAllDom();
        session.hiddenSet.clear();
      } else {
        resetAndRescan();
      }
      updateStatusPill();
    });

    const closeBtn = document.createElement('button');
    closeBtn.className = 'close';
    closeBtn.id = 'close';
    closeBtn.title = 'Hide this widget';
    closeBtn.textContent = '✕';
    closeBtn.addEventListener('click', () => {
      pillDismissed = true;
      host.remove();
    });

    pill.append(dot, text, rescanBtn, toggleBtn, closeBtn);
    shadow.append(styleEl, pill);

    (document.body || document.documentElement).appendChild(host);
    return host;
  }

  function removeStatusPill() {
    const existing = document.getElementById(PILL_HOST_ID);
    if (existing) existing.remove();
  }

  function updateStatusPill() {
    if (!isSubscriptionsPage() || !state.settings.showBanner || pillDismissed) {
      removeStatusPill();
      return;
    }

    const host = ensureStatusPill();
    const shadow = host.shadowRoot;
    const dot = shadow.getElementById('dot');
    const text = shadow.getElementById('text');
    const toggleBtn = shadow.getElementById('toggle');

    if (!state.settings.enabled) {
      dot.classList.add('paused');
      text.textContent = 'AutoHide paused';
      toggleBtn.textContent = 'Resume';
    } else {
      dot.classList.remove('paused');
      const inspected = session.inspectedSet.size;
      const max = state.settings.maxVideos;
      const hidden = session.hiddenSet.size;
      text.textContent = `AutoHide: ${hidden} hidden (${inspected}/${max})`;
      toggleBtn.textContent = 'Pause';
    }
  }

  function resetAndRescan() {
    sessionGeneration += 1;
    nativeHideQueue = [];
    session = createFreshSession();
    autoScrollAttempts = 0;
    pillDismissed = false;
    unhideAllDom();
    scheduleScan(50);
  }

  function startObserver() {
    stopObserver();
    const target = YT.getSubscriptionsRoot(document) || document.body;
    if (!target) return;

    observer = new MutationObserver((mutations) => {
      if (!isSubscriptionsPage()) return;
      for (const m of mutations) {
        if (m.addedNodes && m.addedNodes.length > 0) {
          scheduleScan(180);
          return;
        }
      }
    });

    observer.observe(target, { childList: true, subtree: true });
  }

  function stopObserver() {
    if (observer) {
      observer.disconnect();
      observer = null;
    }
    if (scanTimer) {
      clearTimeout(scanTimer);
      scanTimer = null;
    }
    if (durationRetryTimer) {
      clearTimeout(durationRetryTimer);
      durationRetryTimer = null;
    }
    if (autoScrollTimer) {
      clearTimeout(autoScrollTimer);
      autoScrollTimer = null;
    }
  }

  function anyMenuFeatureEnabled() {
    return (
      state.settings.menuShowCopyTitle !== false ||
      state.settings.menuShowCopyHandle !== false ||
      state.settings.menuShowCreateFilter !== false
    );
  }

  function stopPopupMenuObserver() {
    if (popupCleanupTimer) {
      clearTimeout(popupCleanupTimer);
      popupCleanupTimer = null;
    }
    if (popupObserver) {
      popupObserver.disconnect();
      popupObserver = null;
    }
  }

  function tryInjectUserMenu() {
    if (isProgrammaticMenuOpen || isInjectingMenu || !lastUserMenuContext) return;
    if (Date.now() - lastUserMenuContext.clickedAt > 1500) {
      lastUserMenuContext = null;
      stopPopupMenuObserver();
      return;
    }
    const dropdown = YT.getOpenPopupDropdown(document);
    if (!dropdown) return;

    // Wait until YouTube has populated at least one native menu item before appending ours
    const hasNativeItems = dropdown.querySelector(
      'yt-list-item-view-model, ytd-menu-service-item-renderer, ytd-menu-navigation-item-renderer, [role="menuitem"]:not([data-ytah-item])'
    );
    if (!hasNativeItems) return;

    isInjectingMenu = true;
    try {
      if (!anyMenuFeatureEnabled()) {
        YT.removeInjectedMenu(dropdown);
        return;
      }

      YT.injectCustomMenuItems(dropdown, lastUserMenuContext.video, state.settings, {
        closeMenu: closeOpenMenu,
        onFilterSaved: async () => {
          await loadExtensionState();
          if (isSubscriptionsPage()) {
            resetAndRescan();
          }
        }
      });
    } finally {
      if (popupObserver) {
        popupObserver.takeRecords();
      }
      isInjectingMenu = false;
    }
  }

  function ensurePopupMenuObserver() {
    if (popupObserver) return;
    // Strictly observe ytd-popup-container (never fall back to document.body)
    const container = document.querySelector('ytd-popup-container');
    if (!container) return;

    popupObserver = new MutationObserver(() => {
      if (isProgrammaticMenuOpen || isInjectingMenu) return;
      if (lastUserMenuContext) {
        tryInjectUserMenu();
      }
    });
    popupObserver.observe(container, {
      childList: true,
      subtree: true
    });
  }

  function handleUserMenuTrigger(target) {
    if (isProgrammaticMenuOpen || !target || typeof target.closest !== 'function') return;
    if (!anyMenuFeatureEnabled()) return;
    const menuBtn = target.closest(YT.MENU_BUTTON_SELECTOR);
    if (!menuBtn) return;
    const card = menuBtn.closest(YT.VIDEO_CARD_SELECTOR);
    if (!card) return;

    const video = YT.extractVideoFromCard(card);
    if (!video) return;

    lastUserMenuContext = { video, clickedAt: Date.now() };
    ensurePopupMenuObserver();
    setTimeout(tryInjectUserMenu, 25);
    setTimeout(tryInjectUserMenu, 100);
    if (popupCleanupTimer) clearTimeout(popupCleanupTimer);
    popupCleanupTimer = setTimeout(() => {
      lastUserMenuContext = null;
      stopPopupMenuObserver();
    }, 1500);
  }

  async function handleNavigation() {
    await loadExtensionState();

    if (!isSubscriptionsPage()) {
      sessionGeneration += 1;
      nativeHideQueue = [];
      stopObserver();
      stopPopupMenuObserver();
      removeStatusPill();
      return;
    }

    sessionGeneration += 1;
    nativeHideQueue = [];
    session = createFreshSession();
    autoScrollAttempts = 0;
    pillDismissed = false;
    startObserver();
    scheduleScan(250);
  }

  function getStatusPayload() {
    return {
      isSubscriptionsPage: isSubscriptionsPage(),
      enabled: state.settings.enabled,
      maxVideos: state.settings.maxVideos,
      totalCardsFound: session.totalCardsFound,
      inspectedCount: session.inspectedSet.size,
      hiddenCount: session.hiddenSet.size,
      stoppedAtLimit: session.stoppedAtLimit,
      samples: session.inspectedOrder.map((id) => session.inspectedSamples.get(id)).filter(Boolean)
    };
  }

  // Listen to storage changes so popup edits take effect immediately on open tabs.
  if (typeof chrome !== 'undefined' && chrome.storage && chrome.storage.onChanged) {
    chrome.storage.onChanged.addListener(async (changes, areaName) => {
      if (areaName !== 'local') return;
      await loadExtensionState();
      if (!isSubscriptionsPage()) return;

      if (changes[YT.STORAGE_KEYS.RESCAN_NONCE]) {
        resetAndRescan();
        return;
      }

      if (
        changes[YT.STORAGE_KEYS.SETTINGS] ||
        changes[YT.STORAGE_KEYS.FILTERS] ||
        changes[YT.STORAGE_KEYS.WHITELIST] ||
        changes[YT.STORAGE_KEYS.HIDDEN_VIDEOS]
      ) {
        session.pendingDurationRetries.clear();
        // Re-evaluate inspected videos and allow higher limit if maxVideos increased
        if (session.inspectedSet.size < state.settings.maxVideos) {
          session.stoppedAtLimit = false;
        }
        scheduleScan(60);
      }
    });
  }

  // Listen to popup messages
  if (typeof chrome !== 'undefined' && chrome.runtime && chrome.runtime.onMessage) {
    chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
      if (!msg || !msg.type) return;
      if (msg.type === 'GET_STATUS') {
        sendResponse(getStatusPayload());
        return true;
      }
      if (msg.type === 'RESCAN') {
        loadExtensionState().then(() => {
          resetAndRescan();
          sendResponse({ ok: true });
        });
        return true;
      }
      if (msg.type === 'RESTORE_VIDEO' && msg.videoId) {
        state.whitelistedIds.add(msg.videoId);
        state.hiddenIds.delete(msg.videoId);
        const hiddenEl = document.querySelector(`[data-ytah-video-id="${CSS.escape(msg.videoId)}"]`);
        if (hiddenEl) {
          hiddenEl.classList.remove(HIDDEN_CLASS);
          hiddenEl.removeAttribute('data-ytah-reason');
        }
        session.hiddenSet.delete(msg.videoId);
        updateStatusPill();
        sendResponse({ ok: true });
        return true;
      }
    });
  }

  // Capture user clicks / keyboard activation on any video card's ⋮ menu button
  document.addEventListener(
    'click',
    (e) => {
      handleUserMenuTrigger(e.target);
    },
    true
  );
  document.addEventListener(
    'keydown',
    (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        handleUserMenuTrigger(e.target);
      }
    },
    true
  );

  // YouTube SPA navigation hooks
  window.addEventListener('yt-navigate-finish', () => {
    handleNavigation();
  });
  window.addEventListener('popstate', () => {
    handleNavigation();
  });

  // Initial boot
  handleNavigation();
})(typeof globalThis !== 'undefined' ? globalThis : this);
