(function (root) {
  'use strict';

  const YT = root.YTAutoHide;
  if (!YT) return;

  const HIDDEN_CLASS = 'yt-autohide-hidden';
  const PREVIEW_CLASS = 'yt-autohide-preview-match';
  const PREVIEW_BADGE_CLASS = 'yt-autohide-preview-badge';
  const PILL_HOST_ID = 'yt-autohide-status-pill';
  // Auto-scroll stops after this many scrolls in a row that load no new videos (end of feed),
  // or after the hard cap, whichever comes first.
  const AUTO_SCROLL_MAX_IDLE = 4;
  const AUTO_SCROLL_MAX_TOTAL = 80;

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
  // Where the page was before auto-scroll started, so it can return there when it is done.
  let autoScrollOrigin = null;
  let autoScrollTotal = 0;
  let autoScrollLastCardCount = 0;
  let autoScrollDone = false; // finished for this page visit; not restarted by late-loading videos
  let userScrolledDuringAuto = false;
  let pillDismissed = false;
  let isScanning = false;
  let sessionGeneration = 0;
  let nativeHideQueue = [];
  let isProcessingHideQueue = false;
  let isProgrammaticMenuOpen = false;
  let isInjectingMenu = false;
  let lastUserMenuContext = null;
  let lastMenuCard = null; // the card whose ⋮ menu the user opened last, for learning Hide's icon
  let diagnosticsTimer = null;
  let lastBadgeKey = null; // what the toolbar badge shows now, so it is only updated on change
  let popupObserver = null;
  let popupCleanupTimer = null;
  let retired = false;

  // Shorts cards carry no channel name; it is looked up once per Short and cached.
  const channelLookup =
    YT.createChannelLookup && typeof chrome !== 'undefined' && chrome.storage && chrome.storage.local
      ? YT.createChannelLookup({ storage: chrome.storage.local })
      : null;
  if (channelLookup) channelLookup.load();

  /**
   * Returns false (and shuts this script down) once the extension was reloaded/updated while
   * this tab stayed open. The freshly injected copy takes over after the page is refreshed.
   */
  function isAlive() {
    if (retired) return false;
    if (YT.isExtensionContextValid && !YT.isExtensionContextValid()) {
      retire();
      return false;
    }
    return true;
  }

  function retire() {
    if (retired) return;
    retired = true;
    sessionGeneration += 1;
    nativeHideQueue = [];
    try {
      stopObserver();
      stopPopupMenuObserver();
      const pill = document.getElementById(PILL_HOST_ID);
      if (pill) pill.remove();
    } catch (_) {
      // ignore
    }
  }

  window.addEventListener('unhandledrejection', (e) => {
    if (YT.isContextInvalidatedError && YT.isContextInvalidatedError(e.reason)) {
      e.preventDefault();
      retire();
    }
  });

  function createFreshSession() {
    return {
      activeUrl: location.href,
      totalCardsFound: 0,
      inspectedOrder: [],
      inspectedSet: new Set(),
      inspectedSamples: new Map(), // videoId -> debug summary
      hiddenSet: new Set(),
      previewMatchSet: new Set(),
      nativeQueuedSet: new Set(),
      nativeDoneSet: new Set(),
      pendingDurationRetries: new Map(), // videoId -> retryCount
      stoppedAtLimit: false,
      userScrolled: false, // the user scrolled on this page visit (not our auto-scroll)
      lastError: '',
      startedAt: Date.now(),
      diagnostics: null // { ok, issues, stats } from the last scan: can the page still be read?
    };
  }

  function currentPageType() {
    return YT.getPageType(location.pathname);
  }

  function isSubscriptionsPage() {
    return currentPageType() === 'subscriptions';
  }

  /** The current page is one the user turned on in Settings → Pages. */
  function isActivePage() {
    const type = currentPageType();
    return Boolean(type && state.settings.pages && state.settings.pages[type]);
  }

  // The "Max videos to inspect" limit is about the Subscriptions page, where hiding goes through
  // YouTube's menu one video at a time. Other pages hide in the page only, which is cheap, so
  // they are checked as far as the user scrolls (with a safety cap).
  const OTHER_PAGES_LIMIT = 1000;
  function currentLimit() {
    return isSubscriptionsPage() ? state.settings.maxVideos : OTHER_PAGES_LIMIT;
  }

  async function loadExtensionState() {
    if (!isAlive()) throw new Error('Extension context invalidated');
    const [loaded, hideIcons] = await Promise.all([
      YT.getAllState(),
      YT.getHideIcons ? YT.getHideIcons() : Promise.resolve([])
    ]);
    state = {
      settings: loaded.settings,
      filters: loaded.filters,
      hiddenIds: new Set((loaded.hiddenVideos || []).map((v) => v.videoId).filter(Boolean)),
      whitelistedIds: new Set(loaded.whitelist || []),
      hideIcons
    };
  }

  /** Remembers the icon of YouTube's Hide item, so it is found in any interface language. */
  async function learnHideIcon(fingerprint) {
    if (!fingerprint || !YT.rememberHideIcon) return;
    if ((state.hideIcons || [])[0] === fingerprint) return;
    try {
      state.hideIcons = await YT.rememberHideIcon(fingerprint);
    } catch (_) {
      // best effort
    }
  }

  async function unlearnHideIcon(fingerprint) {
    if (!fingerprint || !YT.forgetHideIcon) return;
    try {
      state.hideIcons = await YT.forgetHideIcon(fingerprint);
    } catch (_) {
      // best effort
    }
  }

  function hasAnyActiveChannelFilter() {
    return state.filters.some((r) => r && r.enabled && YT.hasActiveChannelRule(r.channel));
  }

  /**
   * Fills in a Short's channel from the cache. Returns true when the scan should wait for a
   * lookup first: with a channel rule active, deciding without the channel could hide a Short
   * that an "Always keep" channel rule protects, and YouTube's own Hide cannot be undone.
   */
  function resolveShortChannel(video) {
    if (!channelLookup || !video.isShort || video.channelName) return false;
    const cached = channelLookup.getCached(video.videoId);
    if (cached) {
      video.channelName = cached.channelName;
      video.channelHandle = cached.channelHandle;
      video.channelUrl = cached.channelUrl;
      return false;
    }
    if (!hasAnyActiveChannelFilter() || channelLookup.hasFailed(video.videoId)) return false;
    if (!channelLookup.isPending(video.videoId)) {
      channelLookup.lookup(video.videoId).then(() => {
        if (isAlive()) scheduleScan(60);
      });
    }
    return true;
  }

  function hasAnyActiveLengthFilter() {
    return state.filters.some((r) => r && r.enabled && YT.hasActiveLengthRule(r.length));
  }

  function applyVisibility(video, shouldHide, reason, hideMethod = 'dom') {
    const target = video.hideTarget || video.cardElement;
    if (!target) return;
    if (shouldHide) {
      target.classList.add(HIDDEN_CLASS);
      target.setAttribute('data-ytah-video-id', video.videoId);
      target.setAttribute('data-ytah-reason', reason || '');
      target.setAttribute('data-ytah-hide-method', hideMethod);
    } else {
      target.classList.remove(HIDDEN_CLASS);
      target.removeAttribute('data-ytah-reason');
    }
  }

  function isCardNativeHiddenFor(cardEl, videoId) {
    return (
      Boolean(cardEl) &&
      cardEl.getAttribute('data-ytah-native-hidden') === 'true' &&
      cardEl.getAttribute('data-ytah-video-id') === videoId
    );
  }

  function applyShortsShelfVisibility() {
    if (!YT.findShortsShelves) return;
    const shelves = YT.findShortsShelves(document, currentPageType());
    const shouldHide =
      state.settings.enabled && !state.settings.dryRunMode && Boolean(state.settings.hideShortsShelf);
    for (const shelf of shelves) {
      if (shouldHide) {
        shelf.classList.add(HIDDEN_CLASS);
        shelf.setAttribute('data-ytah-shorts-shelf', 'true');
      } else {
        shelf.classList.remove(HIDDEN_CLASS);
        shelf.removeAttribute('data-ytah-shorts-shelf');
      }
    }
  }

  function unhideAllDom() {
    const hiddenEls = document.querySelectorAll(`.${HIDDEN_CLASS}`);
    for (const el of hiddenEls) {
      el.classList.remove(HIDDEN_CLASS);
      el.removeAttribute('data-ytah-reason');
    }
  }

  function applyPreviewMarker(video, shouldPreview, reason) {
    const target = video.cardElement || video.hideTarget;
    if (!target) return;
    const existingBadge = target.querySelector('[data-ytah-preview="true"]');
    if (shouldPreview) {
      target.classList.add(PREVIEW_CLASS);
      const label = `Would hide: ${reason || 'Matched filter'}`;
      if (existingBadge) {
        if (existingBadge.textContent !== label) {
          existingBadge.textContent = label;
          existingBadge.title = label;
        }
      } else {
        const badge = document.createElement('div');
        badge.className = PREVIEW_BADGE_CLASS;
        badge.setAttribute('data-ytah-preview', 'true');
        badge.textContent = label;
        badge.title = label;
        target.appendChild(badge);
      }
    } else {
      target.classList.remove(PREVIEW_CLASS);
      if (existingBadge) existingBadge.remove();
    }
  }

  function clearAllPreviewMarkers() {
    const marked = document.querySelectorAll(`.${PREVIEW_CLASS}`);
    for (const el of marked) {
      el.classList.remove(PREVIEW_CLASS);
    }
    const badges = document.querySelectorAll('[data-ytah-preview="true"]');
    for (const b of badges) {
      b.remove();
    }
  }

  function scheduleScan(delayMs = 180) {
    if (!isAlive() || !isActivePage()) return;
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

  /**
   * Called when auto-scroll stops: scrolls back to where the user was before it started,
   * unless they scrolled themselves in the meantime.
   */
  function finishAutoScroll() {
    autoScrollDone = true;
    if (autoScrollOrigin === null) {
      hideAutoScrollIndicator();
      return;
    }
    const origin = autoScrollOrigin;
    autoScrollOrigin = null;
    if (userScrolledDuringAuto || !isSubscriptionsPage()) {
      hideAutoScrollIndicator();
      return;
    }
    showAutoScrollIndicator('Scrolling back to where you were…');
    window.scrollTo({ top: origin, behavior: 'smooth' });
    hideAutoScrollIndicator(900);
  }

  const SCROLL_INDICATOR_ID = 'ytah-autoscroll-indicator';
  let scrollIndicatorHideTimer = null;

  /** Small centered overlay telling the user the page is scrolling because of AutoHide. */
  function showAutoScrollIndicator(message) {
    if (scrollIndicatorHideTimer) {
      clearTimeout(scrollIndicatorHideTimer);
      scrollIndicatorHideTimer = null;
    }
    let host = document.getElementById(SCROLL_INDICATOR_ID);
    if (!host) {
      host = document.createElement('div');
      host.id = SCROLL_INDICATOR_ID;
      host.style.cssText =
        'position:fixed;top:50%;left:50%;transform:translate(-50%,-50%);z-index:2147483641;' +
        'pointer-events:none;font-family:Roboto,Arial,sans-serif;';
      const shadow = host.attachShadow({ mode: 'open' });
      const styleEl = document.createElement('style');
      styleEl.textContent = `
        .box {
          display: flex;
          align-items: center;
          gap: 10px;
          background: rgba(20, 20, 24, 0.88);
          color: #f4f4f5;
          border: 1px solid rgba(255, 255, 255, 0.14);
          border-radius: 999px;
          padding: 10px 16px;
          font-size: 13px;
          font-weight: 500;
          line-height: 1;
          white-space: nowrap;
          box-shadow: 0 8px 28px rgba(0, 0, 0, 0.45);
          backdrop-filter: blur(8px);
          opacity: 0;
          transition: opacity 0.2s ease;
        }
        .box.visible { opacity: 1; }
        .spinner {
          width: 14px;
          height: 14px;
          border-radius: 50%;
          border: 2px solid rgba(255, 255, 255, 0.25);
          border-top-color: #ef4444;
          animation: spin 0.8s linear infinite;
          flex-shrink: 0;
        }
        @keyframes spin { to { transform: rotate(360deg); } }
      `;
      const box = document.createElement('div');
      box.className = 'box';
      const spinner = document.createElement('span');
      spinner.className = 'spinner';
      const text = document.createElement('span');
      text.id = 'text';
      box.append(spinner, text);
      shadow.append(styleEl, box);
      (document.body || document.documentElement).appendChild(host);
      requestAnimationFrame(() => box.classList.add('visible'));
    }
    host.shadowRoot.getElementById('text').textContent = message;
  }

  function hideAutoScrollIndicator(delay = 0) {
    if (scrollIndicatorHideTimer) clearTimeout(scrollIndicatorHideTimer);
    scrollIndicatorHideTimer = setTimeout(() => {
      scrollIndicatorHideTimer = null;
      const host = document.getElementById(SCROLL_INDICATOR_ID);
      if (host) host.remove();
    }, delay);
  }

  function maybeAutoScroll() {
    if (autoScrollTimer) {
      clearTimeout(autoScrollTimer);
      autoScrollTimer = null;
    }
    if (autoScrollDone) return;
    // New videos arrived since the last scroll: the feed is still growing.
    if (session.totalCardsFound > autoScrollLastCardCount) {
      autoScrollLastCardCount = session.totalCardsFound;
      autoScrollAttempts = 0;
    }
    if (
      !isSubscriptionsPage() ||
      !state.settings.enabled ||
      !state.settings.autoScrollToLimit ||
      session.stoppedAtLimit ||
      session.inspectedSet.size >= state.settings.maxVideos ||
      autoScrollAttempts >= AUTO_SCROLL_MAX_IDLE ||
      autoScrollTotal >= AUTO_SCROLL_MAX_TOTAL
    ) {
      // Give YouTube a moment to finish hiding, then go back up.
      if (autoScrollOrigin !== null) {
        autoScrollDone = true;
        setTimeout(finishAutoScroll, 600);
      }
      return;
    }

    autoScrollTimer = setTimeout(() => {
      autoScrollTimer = null;
      if (session.inspectedSet.size < state.settings.maxVideos && state.settings.enabled) {
        if (autoScrollOrigin === null) {
          autoScrollOrigin = window.scrollY;
          userScrolledDuringAuto = false;
        }
        autoScrollAttempts += 1;
        autoScrollTotal += 1;
        showAutoScrollIndicator(
          `AutoHide: loading more videos… (${session.inspectedSet.size}/${state.settings.maxVideos})`
        );
        window.scrollBy({ top: Math.max(window.innerHeight * 0.85, 600), behavior: 'smooth' });
        // Re-check even when the scroll loaded nothing new, so the loop never stalls midway.
        setTimeout(() => scheduleScan(50), 1500);
      }
    }, 900);
  }

  /**
   * "Rescan when scrolling": once the user scrolls on Subscriptions, videos past the limit are
   * checked too, as far as they have scrolled (the viewport plus a little look-ahead).
   */
  function rescanOnScrollActive() {
    return Boolean(
      isSubscriptionsPage() && state.settings.rescanOnScroll !== false && session.userScrolled
    );
  }

  function isCardNearViewport(card) {
    const rect = card.getBoundingClientRect();
    if (rect.width === 0 && rect.height === 0) return false;
    return rect.top < window.innerHeight * 1.5;
  }

  let rescanOnScrollTimer = null;
  function maybeRescanOnScroll() {
    if (!session.stoppedAtLimit || !rescanOnScrollActive() || rescanOnScrollTimer) return;
    rescanOnScrollTimer = setTimeout(() => {
      rescanOnScrollTimer = null;
      scheduleScan(50);
    }, 250);
  }

  // Scrolling by the user (not our own scrollBy) cancels the return trip.
  const markUserScroll = () => {
    if (autoScrollOrigin !== null) userScrolledDuringAuto = true;
    session.userScrolled = true;
    maybeRescanOnScroll();
  };
  // Also catches dragging the scrollbar, which sends no wheel or key events.
  window.addEventListener('scroll', () => {
    if (session.userScrolled) maybeRescanOnScroll();
  }, { passive: true });
  window.addEventListener('wheel', markUserScroll, { passive: true });
  window.addEventListener('touchmove', markUserScroll, { passive: true });
  window.addEventListener('keydown', (e) => {
    const t = e.target;
    // Arrows and Space typed into the search box (or any text field) do not scroll the page.
    if (t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName || ''))) return;
    if (['PageDown', 'PageUp', 'ArrowDown', 'ArrowUp', 'Home', 'End', ' '].includes(e.key)) markUserScroll();
  });

  async function runScan() {
    if (isScanning || !isAlive() || !isActivePage()) return;
    isScanning = true;
    try {
      if (!state.settings.enabled) {
        unhideAllDom();
        clearAllPreviewMarkers();
        applyShortsShelfVisibility();
        session.hiddenSet.clear();
        session.previewMatchSet.clear();
        session.diagnostics = null;
        updateStatusPill();
        return;
      }

      applyShortsShelfVisibility();

      const isDryRun = Boolean(state.settings.dryRunMode);
      if (isDryRun) {
        unhideAllDom();
        nativeHideQueue = [];
        session.nativeQueuedSet.clear();
      } else {
        clearAllPreviewMarkers();
        session.previewMatchSet.clear();
      }

      const pageType = currentPageType();
      const cards = YT.findVideoCards(document, pageType);
      session.totalCardsFound = cards.length;
      const maxVideos = currentLimit();
      const extendOnScroll = rescanOnScrollActive();
      const needDurationWait = hasAnyActiveLengthFilter();
      const newlyHiddenRecords = [];
      const temporaryHits = [];
      let needsRetry = false;
      const diag = { checkedCount: 0, unreadCount: 0, channelCheckedCount: 0, missingChannelCount: 0 };

      for (const card of cards) {
        if (state.settings.hideShortsShelf && YT.isInsideShortsShelf && YT.isInsideShortsShelf(card)) {
          continue;
        }
        const video = YT.extractVideoFromCard(card);
        diag.checkedCount += 1;
        if (!video) {
          diag.unreadCount += 1;
          continue;
        }
        // Shorts cards carry no channel by design; it is looked up separately.
        if (!video.isShort) {
          diag.channelCheckedCount += 1;
          if (!video.channelName && !video.channelHandle) diag.missingChannelCount += 1;
        }

        const key = video.videoId;
        const alreadyInspected = session.inspectedSet.has(key);

        if (!alreadyInspected && session.inspectedSet.size >= maxVideos) {
          session.stoppedAtLimit = true;
          // Cards come in page order, so the first one below the scrolled area ends the scan.
          if (!extendOnScroll || !isCardNearViewport(card)) break;
        }

        if (resolveShortChannel(video)) continue;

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
          // The history belongs to the Subscriptions page; other pages only follow the rules.
          rehideStored: state.settings.rehideStored && pageType === 'subscriptions',
          pageType,
          profile: state.settings.activeProfile || ''
        });

        session.inspectedSamples.set(key, {
          videoId: video.videoId,
          title: video.title,
          channelName: video.channelName,
          channelHandle: video.channelHandle,
          channelUrl: video.channelUrl,
          durationText: video.durationText,
          durationSeconds: video.durationSeconds,
          isShort: video.isShort,
          isLive: video.isLive,
          isUpcoming: video.isUpcoming,
          watchedPercent: video.watchedPercent,
          isWatched: video.isWatched,
          isMembersOnly: video.isMembersOnly,
          viewCount: video.viewCount,
          viewCountText: video.viewCountText,
          uploadAgeSeconds: video.uploadAgeSeconds,
          uploadedText: video.uploadedText,
          action: decision.action,
          keptByRule: Boolean(decision.keptByRule),
          reason: decision.reason || ''
        });

        if (isDryRun) {
          if (decision.action === 'hide') {
            applyPreviewMarker(video, true, decision.reason);
            session.previewMatchSet.add(key);
          } else {
            applyPreviewMarker(video, false);
            session.previewMatchSet.delete(key);
          }
          continue;
        }

        // Hidden in the page only, and kept out of the history:
        // - on pages other than Subscriptions, where YouTube's menu offers "Not interested"
        //   (which would train recommendations) instead of Hide, and where a page-limited rule
        //   must not spill over to Subscriptions through the history;
        // - for scheduled rules, so the video comes back when the time window ends;
        // - for rules tied to a profile, so the video comes back when the profile is switched.
        const isTemporaryHide =
          decision.action === 'hide' &&
          !decision.fromHistory &&
          decision.rule &&
          (pageType !== 'subscriptions' ||
            (YT.hasActiveSchedule && YT.hasActiveSchedule(decision.rule.schedule)) ||
            (Array.isArray(decision.rule.profiles) && decision.rule.profiles.length > 0));

        if (isTemporaryHide) {
          applyVisibility(video, true, decision.reason, 'dom');
          session.hiddenSet.add(key);
          temporaryHits.push({ ruleId: decision.rule.id, videoId: key, at: Date.now() });
        } else if (decision.action === 'hide') {
          if (state.settings.hideMode === 'dom') {
            applyVisibility(video, true, decision.reason, 'dom');
            session.hiddenSet.add(key);

            if (!decision.fromHistory || !state.hiddenIds.has(key)) {
              state.hiddenIds.add(key);
              newlyHiddenRecords.push(buildHiddenRecord(video, decision, 'dom'));
            }
          } else {
            // Native YouTube Hide (click ⋮ -> Hide sequentially)
            if (
              !session.nativeDoneSet.has(key) &&
              !session.nativeQueuedSet.has(key) &&
              !isCardNativeHiddenFor(card, key)
            ) {
              session.nativeQueuedSet.add(key);
              nativeHideQueue.push({ video, decision });
            }
          }
        } else if (
          state.settings.hideMode === 'dom' ||
          (video.hideTarget || video.cardElement)?.getAttribute('data-ytah-hide-method') === 'dom'
        ) {
          // Also undo the in-page fallback used when YouTube's own Hide failed.
          applyVisibility(video, false);
          session.hiddenSet.delete(key);
          session.nativeDoneSet.delete(key);
        }
      }

      updateDiagnostics(pageType, cards.length, diag);

      if (newlyHiddenRecords.length > 0) {
        await YT.recordHiddenVideos(newlyHiddenRecords);
      }
      if (temporaryHits.length > 0 && YT.recordRuleHits) {
        await YT.recordRuleHits(temporaryHits);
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
      if (YT.isContextInvalidatedError && YT.isContextInvalidatedError(err)) {
        retire();
      } else {
        console.warn('[AutoHide for YouTube] Scan error:', err);
      }
    } finally {
      isScanning = false;
    }
  }

  function updateDiagnostics(pageType, cardCount, counts) {
    if (!YT.assessExtraction) return;
    const stats = {
      pageType,
      cardCount,
      videoLinkCount: cardCount === 0 && YT.countVideoLinks ? YT.countVideoLinks(document, pageType) : 0,
      elapsedMs: Date.now() - session.startedAt,
      ...counts
    };
    const result = YT.assessExtraction(stats);
    const prev = session.diagnostics;
    session.diagnostics = { ...result, stats };
    if (!result.ok && (!prev || prev.ok)) {
      console.warn(
        '[AutoHide for YouTube] Reading the page looks broken:',
        result.issues.map((i) => i.message).join(' '),
        stats
      );
    }
  }

  /** An empty page triggers no scan by itself, so check once more after the grace period. */
  function scheduleDiagnosticsCheck() {
    if (diagnosticsTimer) clearTimeout(diagnosticsTimer);
    const gen = sessionGeneration;
    diagnosticsTimer = setTimeout(() => {
      diagnosticsTimer = null;
      if (gen === sessionGeneration) scheduleScan(0);
    }, 8500);
  }

  function buildHiddenRecord(video, decision, hideMethod = 'native') {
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
      isUpcoming: Boolean(video.isUpcoming),
      isMembersOnly: Boolean(video.isMembersOnly),
      watchedPercent: video.watchedPercent ?? null,
      hideMethod,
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
    // Firefox: the synthetic Escape and outside click do not always reach YouTube's overlay
    // handling, so check again shortly and close the dropdown directly if it is still open.
    setTimeout(forceCloseOpenMenu, 120);
  }

  /**
   * Closes a still-open ⋮ dropdown through YouTube's own close(). Content scripts cannot see
   * page-defined element methods; Firefox exposes them through wrappedJSObject, Chrome does
   * not need this (its synthetic events already close the menu).
   */
  function forceCloseOpenMenu() {
    try {
      const open = YT.getOpenPopupDropdown(document);
      if (!open) return false;
      const dropdown = (open.closest && open.closest('tp-yt-iron-dropdown')) || open;
      const pageEl = dropdown.wrappedJSObject;
      if (pageEl && typeof pageEl.close === 'function') {
        pageEl.close();
        return true;
      }
    } catch (_) {
      // ignore
    }
    return false;
  }

  /** YouTube normally closes the menu after Hide; make sure it does not linger (Firefox). */
  async function closeMenuLeftOpen() {
    await sleep(100);
    if (!YT.getOpenPopupDropdown(document)) return;
    closeOpenMenu();
    await sleep(200);
    forceCloseOpenMenu();
  }

  async function waitForHideMenuItem(timeoutMs = 1500) {
    const deadline = Date.now() + timeoutMs;
    let lastLabels = [];
    while (Date.now() < deadline) {
      const res = YT.findHideMenuItem(document, state.settings.customHideLabels, state.hideIcons || []);
      if (res.labels && res.labels.length > 0) {
        lastLabels = res.labels;
      }
      if (res.item) {
        return { item: res.item, labels: lastLabels, fingerprint: res.fingerprint || '', matchedBy: res.matchedBy || '' };
      }
      await sleep(60);
    }
    return { item: null, labels: lastLabels, fingerprint: '', matchedBy: '' };
  }

  async function triggerNativeHide(cardEl) {
    const menuBtn = YT.findMenuButton(cardEl);
    if (!menuBtn) {
      return { ok: false, reason: '⋮ menu button not found' };
    }

    isProgrammaticMenuOpen = true;
    lastUserMenuContext = null;
    try {
      let lastReason = '';
      // Two attempts: the first can fail when a menu (e.g. the one used to create the filter)
      // is still open, because clicking ⋮ then just toggles it closed.
      for (let attempt = 0; attempt < 2; attempt += 1) {
        const preExisting = YT.getOpenPopupDropdown(document);
        if (preExisting) {
          if (YT.removeInjectedMenu) YT.removeInjectedMenu(preExisting);
          closeOpenMenu();
          await sleep(200);
        }

        menuBtn.click();
        const { item, labels, fingerprint, matchedBy } = await waitForHideMenuItem(1500);
        if (item) {
          item.click();
          // Confirm YouTube really hid it: the card is replaced/removed or shows an Undo button.
          const deadline = Date.now() + 1500;
          while (Date.now() < deadline) {
            await sleep(150);
            if (!document.contains(cardEl) || (YT.findUndoButton && YT.findUndoButton(cardEl))) {
              learnHideIcon(fingerprint);
              await closeMenuLeftOpen();
              return { ok: true, reason: '' };
            }
          }
          // An icon learned earlier no longer leads to Hide: stop trusting it.
          if (matchedBy === 'icon') unlearnHideIcon(fingerprint);
          await closeMenuLeftOpen();
          return { ok: false, reason: 'YouTube did not confirm the Hide click' };
        }

        closeOpenMenu();
        await sleep(200);
        const seen = labels.length ? ` (menu items: ${labels.join(', ')})` : ' (menu did not open)';
        lastReason = labels.length
          ? `"Hide" option not found${seen}. Hide one video by hand with ⋮ → Hide and AutoHide will recognise the option from then on`
          : `"Hide" option not found${seen}`;
      }
      return { ok: false, reason: lastReason };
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
          isCardNativeHiddenFor(video.cardElement, key)
        ) {
          continue;
        }

        const result = await triggerNativeHide(video.cardElement);
        if (myGen !== sessionGeneration) break;

        if (result.ok) {
          session.nativeDoneSet.add(key);
          session.hiddenSet.add(key);
          video.cardElement.setAttribute('data-ytah-native-hidden', 'true');
          video.cardElement.setAttribute('data-ytah-video-id', key);
          video.cardElement.setAttribute('data-ytah-hide-method', 'native');

          if (state.settings.collapseNativePlaceholder) {
            applyVisibility(video, true, decision.reason, 'native');
          }

          if (!decision.fromHistory || !state.hiddenIds.has(key)) {
            state.hiddenIds.add(key);
            await YT.recordHiddenVideos([buildHiddenRecord(video, decision, 'native')]);
          }
        } else {
          // YouTube's own Hide could not be triggered: hide the card in the page instead,
          // so a matching video never stays visible.
          session.nativeDoneSet.add(key);
          session.hiddenSet.add(key);
          session.lastError = result.reason;
          applyVisibility(video, true, decision.reason, 'dom');
          const sample = session.inspectedSamples.get(key);
          if (sample) {
            sample.reason = `${decision.reason} (hidden in page only: ${result.reason})`;
          }
          if (!decision.fromHistory || !state.hiddenIds.has(key)) {
            state.hiddenIds.add(key);
            await YT.recordHiddenVideos([buildHiddenRecord(video, decision, 'dom')]);
          }
          if (YT.showToast) {
            YT.showToast(`AutoHide: ${result.reason} — hid the video in the page instead`);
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
      .dot.preview {
        background: #f59e0b;
      }
      .dot.warn {
        background: #fb923c;
        box-shadow: 0 0 0 3px rgba(251, 146, 60, 0.3);
      }
      .warn-text {
        color: #fdba74;
        white-space: nowrap;
        font-weight: 600;
        cursor: help;
      }
      .warn-text:empty {
        display: none;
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

    // Shown when the page could not be read properly (see assessExtraction).
    const warnText = document.createElement('span');
    warnText.className = 'warn-text';
    warnText.id = 'warn';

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

    pill.append(dot, text, warnText, rescanBtn, toggleBtn, closeBtn);
    shadow.append(styleEl, pill);

    (document.body || document.documentElement).appendChild(host);
    return host;
  }

  function removeStatusPill() {
    const existing = document.getElementById(PILL_HOST_ID);
    if (existing) existing.remove();
  }

  /** Reports this page's hidden count for the toolbar icon badge (Settings → badge). */
  function updateBadge() {
    const show = state.settings.showBadgeCount && state.settings.enabled && isActivePage();
    const preview = Boolean(state.settings.dryRunMode);
    const count = show ? (preview ? session.previewMatchSet.size : session.hiddenSet.size) : 0;
    const key = `${count}|${preview ? 1 : 0}`;
    if (key === lastBadgeKey) return;
    lastBadgeKey = key;
    try {
      const sent = chrome.runtime.sendMessage({ type: 'YTAH_BADGE', count, preview });
      if (sent && typeof sent.catch === 'function') sent.catch(() => {});
    } catch (_) {
      // The extension was reloaded; the new copy takes over after a page refresh.
    }
  }

  function activeProfileName() {
    const id = state.settings.activeProfile;
    const profile = id && (state.settings.profiles || []).find((p) => p.id === id);
    return profile ? profile.name : '';
  }

  function updateStatusPill() {
    updateBadge();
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
      dot.classList.remove('preview');
      text.textContent = 'AutoHide paused';
      toggleBtn.textContent = 'Resume';
    } else if (state.settings.dryRunMode) {
      dot.classList.remove('paused');
      dot.classList.add('preview');
      const inspected = session.inspectedSet.size;
      const max = state.settings.maxVideos;
      const previewCount = session.previewMatchSet.size;
      text.textContent = `Preview: ${previewCount} would hide (${inspected}/${max})`;
      toggleBtn.textContent = 'Pause';
    } else {
      dot.classList.remove('paused', 'preview');
      const inspected = session.inspectedSet.size;
      const max = state.settings.maxVideos;
      const hidden = session.hiddenSet.size;
      text.textContent = `AutoHide: ${hidden} hidden (${inspected}/${max})`;
      toggleBtn.textContent = 'Pause';
    }
    const profileName = activeProfileName();
    if (profileName && state.settings.enabled) {
      text.textContent = text.textContent.replace(/^(AutoHide|Preview)/, `$1 · ${profileName}`);
    }

    const warnText = shadow.getElementById('warn');
    const diag = state.settings.enabled ? session.diagnostics : null;
    if (!warnText) return;
    if (diag && !diag.ok && diag.issues.length > 0) {
      dot.classList.add('warn');
      warnText.textContent = `⚠ ${diag.issues[0].short}`;
      warnText.title = diag.issues.map((i) => i.message).join('\n');
    } else {
      dot.classList.remove('warn');
      warnText.textContent = '';
      warnText.title = '';
    }
  }

  function resetAndRescan() {
    sessionGeneration += 1;
    nativeHideQueue = [];
    session = createFreshSession();
    autoScrollAttempts = 0;
    autoScrollTotal = 0;
    autoScrollLastCardCount = 0;
    autoScrollDone = false;
    pillDismissed = false;
    unhideAllDom();
    clearAllPreviewMarkers();
    scheduleScan(50);
    scheduleDiagnosticsCheck();
  }

  let observerRetryTimer = null;

  function startObserver(attempt = 0) {
    stopObserver();
    const pageType = currentPageType();
    const target = YT.getFeedRoot(document, pageType) || (pageType === 'subscriptions' ? document.body : null);
    if (!target) {
      // Search results and related videos render a moment after navigation; wait for them
      // instead of watching the whole page (the player alone changes constantly).
      if (attempt < 20) observerRetryTimer = setTimeout(() => startObserver(attempt + 1), 500);
      return;
    }
    if (attempt > 0) scheduleScan(50);

    observer = new MutationObserver((mutations) => {
      if (!isActivePage()) return;
      for (const m of mutations) {
        if (!m.addedNodes || m.addedNodes.length === 0) continue;
        for (const node of m.addedNodes) {
          if (
            node &&
            node.getAttribute &&
            node.getAttribute('data-ytah-preview') === 'true'
          ) {
            continue;
          }
          scheduleScan(180);
          return;
        }
      }
    });

    observer.observe(target, { childList: true, subtree: true });
  }

  function stopObserver() {
    if (observerRetryTimer) {
      clearTimeout(observerRetryTimer);
      observerRetryTimer = null;
    }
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
    hideAutoScrollIndicator();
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
        getSamples: () =>
          session.inspectedOrder.map((id) => session.inspectedSamples.get(id)).filter(Boolean),
        onFilterSaved: async () => {
          await loadExtensionState();
          if (isActivePage()) {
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

  /**
   * When the user picks an item from a card's ⋮ menu on Subscriptions and YouTube then hides
   * the card, that item is Hide: its icon is remembered, so automatic hiding finds the item
   * in any interface language without a custom label.
   */
  function maybeLearnFromMenuClick(target) {
    const ctx = lastMenuCard;
    if (!ctx || Date.now() - ctx.at > 15000) return;
    if (!isSubscriptionsPage() || !YT.findMenuItemFor || !YT.getMenuItemFingerprint) return;
    if (target.closest('[data-ytah-menu]')) return;
    const dropdown = YT.getOpenPopupDropdown(document);
    if (!dropdown || !dropdown.contains(target)) return;
    const item = YT.findMenuItemFor(target);
    if (!item) return;
    lastMenuCard = null;
    const fingerprint = YT.getMenuItemFingerprint(item);
    if (!fingerprint) return;
    const url = location.href;
    const deadline = Date.now() + 2500;
    const check = () => {
      if (!isAlive() || location.href !== url) return;
      if (!document.contains(ctx.card) || (YT.findUndoButton && YT.findUndoButton(ctx.card))) {
        learnHideIcon(fingerprint);
        return;
      }
      if (Date.now() < deadline) setTimeout(check, 200);
    };
    setTimeout(check, 200);
  }

  function handleUserMenuTrigger(target) {
    if (isProgrammaticMenuOpen || !target || typeof target.closest !== 'function') return;
    if (!isAlive()) return;
    const menuBtn = target.closest(YT.MENU_BUTTON_SELECTOR);
    if (!menuBtn) {
      maybeLearnFromMenuClick(target);
      return;
    }
    const card = menuBtn.closest(YT.VIDEO_CARD_SELECTOR);
    if (!card) return;
    lastMenuCard = { card, at: Date.now() };
    if (!anyMenuFeatureEnabled()) return;

    const video = YT.extractVideoFromCard(card);
    if (!video) return;

    if (channelLookup && video.isShort && !video.channelName) {
      const fill = (info) => {
        if (!info || video.channelName) return;
        video.channelName = info.channelName;
        video.channelHandle = info.channelHandle;
        video.channelUrl = info.channelUrl;
      };
      const cached = channelLookup.getCached(video.videoId);
      if (cached) fill(cached);
      else channelLookup.lookup(video.videoId).then(fill); // best effort; the menu may open first
    }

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

  let pageSessionActive = false;

  async function handleNavigation() {
    await loadExtensionState();
    pageSessionActive = isActivePage();

    if (!pageSessionActive) {
      sessionGeneration += 1;
      nativeHideQueue = [];
      stopObserver();
      stopPopupMenuObserver();
      removeStatusPill();
      updateBadge();
      return;
    }

    sessionGeneration += 1;
    nativeHideQueue = [];
    session = createFreshSession();
    autoScrollAttempts = 0;
    autoScrollTotal = 0;
    autoScrollLastCardCount = 0;
    autoScrollDone = false;
    autoScrollOrigin = null;
    pillDismissed = false;
    startObserver();
    scheduleScan(250);
    scheduleDiagnosticsCheck();
  }

  function getStatusPayload() {
    return {
      isSubscriptionsPage: isSubscriptionsPage(),
      pageType: currentPageType(),
      isActivePage: isActivePage(),
      enabled: state.settings.enabled,
      dryRunMode: Boolean(state.settings.dryRunMode),
      activeProfile: state.settings.activeProfile || '',
      maxVideos: currentLimit(),
      totalCardsFound: session.totalCardsFound,
      inspectedCount: session.inspectedSet.size,
      hiddenCount: session.hiddenSet.size,
      previewCount: session.previewMatchSet.size,
      stoppedAtLimit: session.stoppedAtLimit,
      lastError: session.lastError || '',
      diagnostics: session.diagnostics,
      samples: session.inspectedOrder.map((id) => session.inspectedSamples.get(id)).filter(Boolean)
    };
  }

  // Listen to storage changes so popup edits take effect immediately on open tabs.
  if (typeof chrome !== 'undefined' && chrome.storage && chrome.storage.onChanged) {
    chrome.storage.onChanged.addListener(async (changes, areaName) => {
      if ((areaName !== 'local' && areaName !== 'sync') || !isAlive()) return;
      await loadExtensionState();

      // This page was just switched on or off in Settings → Pages.
      if (isActivePage() !== pageSessionActive) {
        if (!isActivePage()) {
          unhideAllDom();
          clearAllPreviewMarkers();
        }
        handleNavigation();
        return;
      }
      if (!isActivePage()) return;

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
        if (session.inspectedSet.size < currentLimit()) {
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
        let nativeRestored = false;
        let foundInDom = false;
        const hiddenEls = document.querySelectorAll(
          `[data-ytah-video-id="${CSS.escape(msg.videoId)}"]`
        );
        for (const hiddenEl of hiddenEls) {
          foundInDom = true;
          const wasNative =
            hiddenEl.getAttribute('data-ytah-hide-method') === 'native' ||
            hiddenEl.getAttribute('data-ytah-native-hidden') === 'true';
          hiddenEl.classList.remove(HIDDEN_CLASS);
          hiddenEl.removeAttribute('data-ytah-reason');
          hiddenEl.removeAttribute('data-ytah-native-hidden');
          hiddenEl.removeAttribute('data-ytah-hide-method');
          if (wasNative && YT.findUndoButton) {
            const undoBtn = YT.findUndoButton(hiddenEl);
            if (undoBtn) {
              undoBtn.click();
              nativeRestored = true;
            }
          }
        }
        session.nativeDoneSet.delete(msg.videoId);
        session.hiddenSet.delete(msg.videoId);
        updateStatusPill();
        sendResponse({ ok: true, foundInDom, nativeRestored });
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
    if (isAlive()) handleNavigation();
  });
  window.addEventListener('popstate', () => {
    if (isAlive()) handleNavigation();
  });

  // Rules with a schedule switch on and off by themselves: re-check every 30 s and rescan when
  // one of them crosses its start or end time.
  let lastScheduleSignature = null;
  function scheduleSignature() {
    const now = new Date();
    return (state.filters || [])
      .filter((r) => r && r.enabled && YT.hasActiveSchedule && YT.hasActiveSchedule(r.schedule))
      .map((r) => `${r.id}:${YT.isScheduleActive(r.schedule, now) ? 1 : 0}`)
      .join('|');
  }
  const scheduleTimer = setInterval(() => {
    if (!isAlive()) {
      clearInterval(scheduleTimer);
      return;
    }
    const sig = scheduleSignature();
    if (sig === lastScheduleSignature) return;
    const isFirstCheck = lastScheduleSignature === null;
    lastScheduleSignature = sig;
    if (isFirstCheck || !isActivePage()) return;
    session.pendingDurationRetries.clear();
    if (session.inspectedSet.size < currentLimit()) {
      session.stoppedAtLimit = false;
    }
    scheduleScan(60);
  }, 30000);

  // Initial boot
  handleNavigation();
})(typeof globalThis !== 'undefined' ? globalThis : this);
