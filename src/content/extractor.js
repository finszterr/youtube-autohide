(function (root) {
  'use strict';

  const parser =
    typeof module !== 'undefined' && module.exports
      ? require('../shared/parser.js')
      : root.YTAutoHide;

  const VIDEO_CARD_SELECTOR = [
    'ytd-rich-item-renderer',
    'ytd-grid-video-renderer',
    'ytd-video-renderer',
    'ytd-compact-video-renderer',
    'yt-lockup-view-model'
  ].join(', ');

  const MENU_BUTTON_SELECTOR = [
    '.ytLockupMetadataViewModelMenuButton button',
    'yt-lockup-metadata-view-model button[aria-label*="actions" i]',
    'ytd-menu-renderer button#button',
    'ytd-menu-renderer yt-icon-button button',
    'ytd-menu-renderer button',
    'button[aria-label="More actions"]',
    'button[aria-label="Action menu"]',
    '[class*="MenuButton" i] button'
  ].join(', ');

  const THUMBNAIL_CONTAINER_SELECTOR = [
    'ytd-thumbnail',
    'yt-thumbnail-view-model',
    'a#thumbnail',
    'yt-lockup-view-model > div > a[href*="/watch"]',
    '[class*="ContentImage" i]',
    '[class*="thumbnail" i]'
  ].join(', ');

  const AVATAR_CONTAINER_SELECTOR = [
    'yt-avatar-shape',
    'yt-decorated-avatar-view-model',
    'a#avatar-link',
    'a.ytLockupMetadataViewModelAvatar',
    'a.yt-lockup-metadata-view-model__avatar',
    'a.yt-lockup-metadata-view-model-wiz__avatar'
  ].join(', ');

  function cleanText(el) {
    if (!el) return '';
    return (el.textContent || '')
      .replace(/[\u200B-\u200D\uFEFF]/g, '')
      .replace(/\s+/g, ' ')
      .trim();
  }

  function queryFirst(rootEl, selectors) {
    for (const sel of selectors) {
      const found = rootEl.querySelector(sel);
      if (found) return found;
    }
    return null;
  }

  function queryAll(rootEl, selectors) {
    const results = [];
    const seen = new Set();
    for (const sel of selectors) {
      const nodes = rootEl.querySelectorAll(sel);
      for (const node of nodes) {
        if (!seen.has(node)) {
          seen.add(node);
          results.push(node);
        }
      }
    }
    return results;
  }

  function getSubscriptionsRoot(doc) {
    const visibleBrowse = doc.querySelector('ytd-browse[page-subtype="subscriptions"]:not([hidden])');
    if (visibleBrowse) return visibleBrowse;
    const browse = doc.querySelector('ytd-browse[page-subtype="subscriptions"]');
    if (browse) return browse;
    return doc.querySelector('ytd-page-manager') || doc.body || doc;
  }

  // The visible container of each page type. YouTube keeps earlier pages in the DOM (hidden),
  // so the :not([hidden]) variant comes first.
  const FEED_ROOTS = {
    subscriptions: ['ytd-browse[page-subtype="subscriptions"]:not([hidden])', 'ytd-browse[page-subtype="subscriptions"]'],
    home: ['ytd-browse[page-subtype="home"]:not([hidden])', 'ytd-browse[page-subtype="home"]', 'ytd-browse:not([hidden])'],
    // Channel tabs have used more than one page-subtype; the visible browse page is the fallback.
    channel: [
      'ytd-browse[page-subtype="channels"]:not([hidden])',
      'ytd-browse[page-subtype="channel"]:not([hidden])',
      'ytd-browse:not([hidden])'
    ],
    search: ['ytd-search:not([hidden])', 'ytd-search'],
    watch: ['ytd-watch-flexy:not([hidden]) #related', 'ytd-watch-flexy #related', '#related']
  };

  /**
   * The element holding the video cards of the given page type. Only the Subscriptions page
   * falls back to the whole page; elsewhere nothing is returned until YouTube renders it, so
   * unrelated parts of the page (player, comments) are never scanned.
   */
  function getFeedRoot(doc, pageType = 'subscriptions') {
    if (pageType === 'subscriptions') return getSubscriptionsRoot(doc);
    for (const sel of FEED_ROOTS[pageType] || []) {
      const el = doc.querySelector(sel);
      if (el) return el;
    }
    return null;
  }

  function findVideoCards(doc, pageType = 'subscriptions') {
    const rootEl = getFeedRoot(doc, pageType);
    if (!rootEl) return [];
    const all = Array.from(rootEl.querySelectorAll(VIDEO_CARD_SELECTOR));
    // Keep only top-level visible video cards so nested renderers aren't counted twice.
    return all.filter((el) => {
      if (typeof el.hasAttribute === 'function' && el.hasAttribute('hidden')) return false;
      if (!el.parentElement) return true;
      return !el.parentElement.closest(VIDEO_CARD_SELECTOR);
    });
  }

  function resolveHideTarget(cardEl) {
    if (!cardEl) return null;
    if (cardEl.tagName && cardEl.tagName.toLowerCase() === 'ytd-video-renderer') {
      const section = cardEl.closest('ytd-item-section-renderer');
      if (section) {
        const videoRenderers = section.querySelectorAll('ytd-video-renderer, ytd-grid-video-renderer');
        const hasShelf = section.querySelector('ytd-shelf-renderer, ytd-reel-shelf-renderer');
        if (videoRenderers.length === 1 && !hasShelf) {
          return section;
        }
      }
    }
    return cardEl;
  }

  function looksLikeViewsOrAge(text) {
    return (
      /^[•·|]$/.test(text) ||
      // A bare count such as "38 E", "1.2K" or "3,4 M" (the word "views" is only in the label)
      /^\d+(?:[.,]\d+)?\s*(?:k|m|b|e|ezer|mrd|mio|tsd)?\.?$/i.test(text) ||
      parser.parseViewCount(text) !== null ||
      parser.parseUploadAgeSeconds(text) !== null
    );
  }

  function isInsideThumbnail(el) {
    if (!el || typeof el.closest !== 'function') return false;
    return Boolean(
      el.closest('ytd-thumbnail, yt-thumbnail-view-model, a#thumbnail, [class*="ContentImage" i]')
    );
  }

  function isInsideAvatar(el) {
    if (!el) return false;
    if (typeof el.closest === 'function' && el.closest(AVATAR_CONTAINER_SELECTOR)) {
      return true;
    }
    if (typeof el.querySelector === 'function' && el.querySelector('yt-avatar-shape, yt-decorated-avatar-view-model, img')) {
      return true;
    }
    return false;
  }

  function looksLikeOnlyDuration(text) {
    if (!text) return false;
    const t = text.trim();
    return parser.isLiveIndicator(t) || /^\d+(:\d{1,2}){1,3}$/.test(t) || /^shorts?$/i.test(t);
  }

  function extractTitleAndUrl(cardEl) {
    // 1. High-confidence title link selectors (never inside thumbnail)
    const primaryTitleSelectors = [
      'a#video-title-link',
      'a#video-title',
      'a.ytLockupMetadataViewModelTitle',
      'a.yt-lockup-metadata-view-model__title',
      'a.yt-lockup-metadata-view-model-wiz__title',
      'yt-lockup-metadata-view-model a[href*="/watch"]',
      'yt-lockup-metadata-view-model a[href*="/shorts/"]',
      'yt-lockup-metadata-view-model a[href*="/live/"]',
      'a.shortsLockupViewModelHostEndpoint',
      'h3 a[href*="/watch"]',
      'h3 a[href*="/shorts/"]',
      'h3 a[href*="/live/"]'
    ];

    let url = '';
    let title = '';

    for (const link of queryAll(cardEl, primaryTitleSelectors)) {
      const href = link.getAttribute('href') || '';
      const text =
        cleanText(link) ||
        (link.getAttribute('title') || '').trim() ||
        (link.getAttribute('aria-label') || '').trim();
      if (href && !url) url = href;
      if (text && !looksLikeOnlyDuration(text)) {
        title = text;
        if (href) url = href;
        break;
      }
    }

    // 2. Fallback: scan all video links in card, preferring links outside thumbnail containers
    if (!title || !url) {
      const anyVideoLinks = queryAll(cardEl, [
        'a[href*="/watch?v="]',
        'a[href*="/shorts/"]',
        'a[href*="/live/"]'
      ]);
      for (const link of anyVideoLinks) {
        const href = link.getAttribute('href') || '';
        if (!href) continue;
        if (!url) url = href;
        if (isInsideThumbnail(link)) continue;
        const text =
          cleanText(link) ||
          (link.getAttribute('title') || '').trim() ||
          (link.getAttribute('aria-label') || '').trim();
        if (text && !looksLikeOnlyDuration(text)) {
          title = text;
          url = href;
          break;
        }
      }
    }

    // 3. Fallback for title text in heading/metadata elements (e.g., when <a> wraps <h3> or text is in span)
    if (!title) {
      const titleEl = queryFirst(cardEl, [
        'yt-lockup-metadata-view-model h3',
        '#video-title',
        'h3',
        '.yt-lockup-metadata-view-model__title',
        '.yt-lockup-metadata-view-model-wiz__title',
        '.shortsLockupViewModelHostMetadataTitle span'
      ]);
      const candidate =
        cleanText(titleEl) ||
        (titleEl && titleEl.getAttribute && (titleEl.getAttribute('title') || '').trim()) ||
        '';
      if (candidate && !looksLikeOnlyDuration(candidate)) {
        title = candidate;
      }
    }

    const fullUrl = url
      ? url.startsWith('http')
        ? url
        : `https://www.youtube.com${url.startsWith('/') ? '' : '/'}${url}`
      : '';
    const videoId = parser.extractVideoId(fullUrl || url);

    return { title, url: fullUrl, videoId };
  }

  function extractChannel(cardEl) {
    const channelLinkSelectors = [
      'ytd-channel-name a',
      '#channel-name a',
      '#channel-info a',
      'yt-content-metadata-view-model a',
      '.ytContentMetadataViewModelMetadataRow a',
      '.yt-content-metadata-view-model__metadata-row a',
      '.yt-content-metadata-view-model-wiz__metadata-row a',
      'a[href*="/@"]',
      'a[href*="/channel/"]',
      'a[href*="/c/"]',
      'a[href*="/user/"]'
    ];

    const candidateLinks = queryAll(cardEl, channelLinkSelectors);
    let channelName = '';
    let channelUrl = '';

    // Prefer a link that is NOT an avatar, NOT inside [hidden], and has visible channel name text
    for (const link of candidateLinks) {
      if (typeof link.closest === 'function' && link.closest('[hidden]')) continue;
      const href = link.getAttribute('href') || '';
      if (href && !channelUrl) channelUrl = href;
      if (isInsideAvatar(link)) continue;
      const text = cleanText(link);
      if (text) {
        channelName = text;
        if (href) channelUrl = href;
        break;
      }
    }

    // If no link had text (common when YouTube renders channel name as a plain span next to avatar link),
    // extract text from channel containers / yt-content-metadata-view-model first row.
    if (!channelName) {
      const textCandidates = queryAll(cardEl, [
        'ytd-channel-name #text',
        'ytd-channel-name yt-formatted-string',
        '#channel-name #text',
        'yt-content-metadata-view-model .ytContentMetadataViewModelMetadataRow span.ytAttributedStringHost',
        'yt-content-metadata-view-model .ytContentMetadataViewModelMetadataRow span',
        '.yt-content-metadata-view-model__metadata-row span',
        '.yt-content-metadata-view-model-wiz__metadata-row span',
        'yt-content-metadata-view-model span'
      ]);
      for (const el of textCandidates) {
        if (typeof el.closest === 'function' && el.closest('[hidden]')) continue;
        const txt = cleanText(el);
        // On channel pages the metadata row holds only "12K views • 3 days ago": not a name.
        if (txt && !looksLikeOnlyDuration(txt) && !looksLikeViewsOrAge(txt)) {
          channelName = txt;
          break;
        }
      }
    }

    const fullChannelUrl = channelUrl
      ? channelUrl.startsWith('http')
        ? channelUrl
        : `https://www.youtube.com${channelUrl.startsWith('/') ? '' : '/'}${channelUrl}`
      : '';

    let channelHandle = parser.extractHandleFromUrl(fullChannelUrl);
    if (!channelHandle && channelName.startsWith('@')) {
      channelHandle = channelName;
    }
    if (!channelHandle && typeof location !== 'undefined' && location.pathname) {
      channelHandle = parser.extractHandleFromUrl(location.pathname);
    }

    // Cards on a channel's own page carry no channel; take its name from the page header
    // ("444.hu" for /@negynegynegy), so name-based channel rules match there too.
    if (!channelName && typeof document !== 'undefined' && typeof location !== 'undefined' &&
        parser.getPageType(location.pathname) === 'channel') {
      channelName = getChannelPageName(document);
    }

    return { channelName, channelHandle, channelUrl: fullChannelUrl };
  }

  const CHANNEL_HEADER_NAME_SELECTORS = [
    'ytd-browse:not([hidden]) yt-page-header-view-model h1',
    'ytd-browse:not([hidden]) yt-dynamic-text-view-model h1',
    'ytd-browse:not([hidden]) #page-header h1',
    'ytd-browse:not([hidden]) ytd-c4-tabbed-header-renderer #channel-name #text',
    'yt-page-header-view-model h1',
    'ytd-c4-tabbed-header-renderer #channel-name #text'
  ];

  /** The channel name shown in a channel page's header, or '' if it is not rendered yet. */
  function getChannelPageName(doc) {
    for (const sel of CHANNEL_HEADER_NAME_SELECTORS) {
      const el = doc.querySelector(sel);
      const name = cleanText(el);
      if (name) return name;
    }
    // The tab title ("444.hu - YouTube") as a last resort.
    const title = String(doc.title || '').replace(/\s+-\s+YouTube\s*$/i, '').trim();
    return title && title !== 'YouTube' ? title : '';
  }

  function findShortsShelves(doc, pageType = 'subscriptions') {
    const rootEl = getFeedRoot(doc, pageType);
    if (!rootEl) return [];
    return Array.from(
      rootEl.querySelectorAll('ytd-rich-shelf-renderer[is-shorts], ytd-reel-shelf-renderer')
    );
  }

  function isInsideShortsShelf(cardEl) {
    if (!cardEl || typeof cardEl.closest !== 'function') return false;
    return Boolean(cardEl.closest('ytd-rich-shelf-renderer[is-shorts], ytd-reel-shelf-renderer'));
  }

  function extractWatchedPercent(cardEl) {
    const progressSelectors = [
      'ytd-thumbnail-overlay-resume-playback-renderer #progress',
      'yt-thumbnail-overlay-progress-bar-view-model [style*="width"]',
      '.ytThumbnailOverlayProgressBarViewModelProgressBar',
      '[class*="ProgressBar" i][style*="width"]',
      '#progress[style*="width"]'
    ];
    const bars = queryAll(cardEl, progressSelectors);
    for (const bar of bars) {
      const styleStr =
        (bar.getAttribute && bar.getAttribute('style')) ||
        (bar.style && bar.style.width) ||
        '';
      const match = styleStr.match(/width\s*:\s*(\d+(?:\.\d+)?)\s*%/i) || styleStr.match(/^(\d+(?:\.\d+)?)\s*%$/i);
      if (match) {
        const pct = parseFloat(match[1]);
        if (Number.isFinite(pct) && pct >= 0 && pct <= 100) {
          return pct;
        }
      }
    }
    return null;
  }

  /**
   * Reads the "1.2K views • 3 days ago" metadata line. Each piece is parsed on its own first;
   * the whole line is only used as a fallback, so a channel name with digits is less likely to
   * be mistaken for a view count.
   */
  function extractViewsAndAge(cardEl) {
    const pieces = queryAll(cardEl, [
      'yt-content-metadata-view-model span',
      '.yt-content-metadata-view-model__metadata-text',
      '.ytContentMetadataViewModelMetadataText',
      '#metadata-line span',
      'span.inline-metadata-item',
      // Shorts lockups: only the "1.2K views" subhead, there is no upload time on these cards.
      '.shortsLockupViewModelHostMetadataSubhead span',
      '.shortsLockupViewModelHostOutsideMetadataSubhead span',
      '[class*="MetadataSubhead" i] span',
      'ytd-reel-item-renderer #metadata-line'
    ]);
    const result = { viewCount: null, viewCountText: '', uploadAgeSeconds: null, uploadedText: '' };

    const done = () => result.viewCount !== null && result.uploadAgeSeconds !== null;

    // One text may hold both values ("1.2K views • 3 days ago"), so each part is tried for both.
    const consider = (txt) => {
      if (!txt) return;
      for (const part of txt.split(/\s*[•·|]\s*/)) {
        if (!part) continue;
        if (result.viewCount === null) {
          const views = parser.parseViewCount(part);
          if (views !== null) {
            result.viewCount = views;
            result.viewCountText = part;
          }
        }
        if (result.uploadAgeSeconds === null) {
          const age = parser.findUploadAge(part);
          if (age) {
            result.uploadAgeSeconds = age.seconds;
            result.uploadedText = age.text;
          }
        }
      }
    };

    // Newer layouts show only "38 E" next to a play icon; the full "38 ezer megtekintés" /
    // "38K views" is in the accessible label, so labels are read first.
    for (const el of queryAll(cardEl, [
      'yt-content-metadata-view-model [aria-label]',
      '[class*="ContentMetadataViewModel" i] [aria-label]',
      '[class*="content-metadata-view-model" i] [aria-label]'
    ])) {
      consider(el.getAttribute('aria-label') || '');
      if (done()) return result;
    }

    for (const el of pieces) {
      // Skip wrapper spans whose text spans the whole line; their children are visited too.
      if (el.querySelector && el.querySelector('span')) continue;
      consider(cleanText(el));
      if (done()) return result;
    }

    // Fallback 1: whole metadata rows, whatever element YouTube renders them in.
    const lines = queryAll(cardEl, [
      'yt-content-metadata-view-model',
      '#metadata-line',
      '[class*="metadata-row" i]',
      '[class*="MetadataRow" i]'
    ]);
    for (const line of lines) {
      consider(cleanText(line));
      if (done()) return result;
    }

    // Fallback 2: the accessible label ("<title> by <channel> 1,234 views 3 days ago 10 minutes").
    // Only the upload time is read from it; the title's own digits make view counts unreliable.
    if (result.uploadAgeSeconds === null) {
      for (const el of queryAll(cardEl, ['[aria-label]'])) {
        const age = parser.findUploadAge(el.getAttribute('aria-label') || '');
        if (age) {
          result.uploadAgeSeconds = age.seconds;
          result.uploadedText = age.text;
          break;
        }
      }
    }
    return result;
  }

  const MEMBERS_ONLY_RE =
    /^(members only|csak tagoknak|nur für mitglieder|réservé aux membres|solo para miembros|solo per gli abbonati|tylko dla wspierających)$/i;

  function extractMembersOnly(cardEl) {
    const direct = queryFirst(cardEl, [
      '.badge-style-type-members-only',
      'ytd-badge-supported-renderer .badge-style-type-members-only',
      '[aria-label*="Members only" i]',
      '[aria-label*="Csak tagoknak" i]'
    ]);
    if (direct) return true;

    const badgeEls = queryAll(cardEl, [
      'ytd-badge-supported-renderer',
      'badge-shape',
      'yt-badge-shape',
      '.ytBadgeShapeText',
      '.badge-shape-wiz__text',
      'yt-content-metadata-view-model span'
    ]);
    for (const el of badgeEls) {
      const txt = cleanText(el);
      if (txt && MEMBERS_ONLY_RE.test(txt)) {
        return true;
      }
    }
    return false;
  }

  function extractDurationAndFlags(cardEl, url) {
    const isShort = Boolean(
      (url && url.includes('/shorts/')) ||
        isInsideShortsShelf(cardEl) ||
        cardEl.querySelector('ytm-shorts-lockup-view-model, ytm-shorts-lockup-view-model-v2')
    );

    const badgeSelectors = [
      'ytd-thumbnail-overlay-time-status-renderer #text',
      'ytd-thumbnail-overlay-time-status-renderer span',
      'ytd-thumbnail-overlay-time-status-renderer',
      'yt-thumbnail-overlay-badge-view-model',
      'yt-thumbnail-badge-view-model',
      'badge-shape',
      'yt-badge-shape',
      '.badge-shape-wiz__text',
      '.yt-badge-shape__text',
      '.ytBadgeShapeText',
      '[class*="BadgeShapeText" i]',
      'span.ytd-thumbnail-overlay-time-status-renderer'
    ];

    const badges = queryAll(cardEl, badgeSelectors);
    let durationText = '';
    let durationSeconds = null;
    let isLive = false;
    let isUpcoming = false;

    for (const badge of badges) {
      const txt = cleanText(badge);
      if (!txt) continue;
      if (parser.isUpcomingIndicator && parser.isUpcomingIndicator(txt)) {
        isUpcoming = true;
        if (!durationText) durationText = txt;
        continue;
      }
      if (parser.isStrictLiveIndicator ? parser.isStrictLiveIndicator(txt) : parser.isLiveIndicator(txt)) {
        isLive = true;
        if (!durationText) durationText = txt;
        continue;
      }
      const parsed = parser.parseDurationSeconds(txt);
      if (parsed !== null) {
        durationText = txt;
        durationSeconds = parsed;
        break;
      }
    }

    if (!isUpcoming) {
      const upcomingEl = queryFirst(cardEl, [
        '[overlay-style="UPCOMING"]',
        'ytd-thumbnail-overlay-time-status-renderer[overlay-style="UPCOMING"]'
      ]);
      if (upcomingEl) {
        isUpcoming = true;
        if (!durationText) durationText = 'UPCOMING';
      }
    }

    if (!isUpcoming) {
      const metaRows = queryAll(cardEl, [
        'yt-content-metadata-view-model span',
        '#metadata-line span'
      ]);
      for (const el of metaRows) {
        const txt = cleanText(el);
        if (/^(premieres|scheduled for|élő közvetítés időpontja)/i.test(txt)) {
          isUpcoming = true;
          if (!durationText) durationText = 'UPCOMING';
          break;
        }
      }
    }

    if (!isLive && !isUpcoming) {
      const liveEl = queryFirst(cardEl, [
        '[overlay-style="LIVE"]',
        '.badge-style-type-live-now',
        '.badge-style-type-live-now-alternate',
        'ytd-thumbnail-overlay-time-status-renderer[overlay-style="LIVE"]'
      ]);
      if (liveEl) {
        isLive = true;
        if (!durationText) durationText = 'LIVE';
      }
    }

    if (!durationText && isShort) {
      durationText = 'SHORTS';
    }

    const watchedPercent = extractWatchedPercent(cardEl);
    const isMembersOnly = extractMembersOnly(cardEl);

    return {
      durationText,
      durationSeconds,
      isLive,
      isUpcoming,
      isShort,
      watchedPercent,
      isWatched: watchedPercent !== null && watchedPercent >= 90,
      isMembersOnly
    };
  }

  function extractThumbnail(cardEl, videoId) {
    const img = queryFirst(cardEl, [
      'ytd-thumbnail img#img',
      'yt-thumbnail-view-model img',
      'img#img',
      'img'
    ]);
    const src = img ? img.getAttribute('src') || img.getAttribute('data-thumb') || '' : '';
    if (src && src.startsWith('http')) return src;
    if (videoId) return `https://i.ytimg.com/vi/${videoId}/mqdefault.jpg`;
    return '';
  }

  function extractVideoFromCard(cardEl) {
    if (!cardEl) return null;
    const { title, url, videoId } = extractTitleAndUrl(cardEl);
    if (!videoId || !title) {
      return null;
    }

    const { channelName, channelHandle, channelUrl } = extractChannel(cardEl);
    const {
      durationText,
      durationSeconds,
      isLive,
      isUpcoming,
      isShort,
      watchedPercent,
      isWatched,
      isMembersOnly
    } = extractDurationAndFlags(cardEl, url);
    const { viewCount, viewCountText, uploadAgeSeconds, uploadedText } = extractViewsAndAge(cardEl);
    const thumbnailUrl = extractThumbnail(cardEl, videoId);
    const hideTarget = resolveHideTarget(cardEl);

    return {
      videoId,
      url,
      title,
      channelName,
      channelHandle,
      channelUrl,
      durationText,
      durationSeconds,
      isLive,
      isUpcoming,
      isShort,
      watchedPercent,
      isWatched,
      isMembersOnly,
      viewCount,
      viewCountText,
      uploadAgeSeconds,
      uploadedText,
      thumbnailUrl,
      cardElement: cardEl,
      hideTarget
    };
  }

  // "Hide" in the languages YouTube's interface is most often used in. Matching is exact
  // (case-insensitive), so a longer label such as "Hide channel" never matches by accident.
  // For any other language the menu item is found by its icon, learned from earlier hides.
  const DEFAULT_HIDE_LABELS = [
    'hide',
    'hide video',
    'hide this video',
    'hide from feed',
    'elrejtés',
    'elrejt',
    'videó elrejtése',
    'ausblenden',
    'masquer',
    'ocultar',
    'nascondi',
    'ukryj',
    'verbergen',
    'skryť',
    'skrýt',
    'skjul',
    'dölj',
    'piilota',
    'ascunde',
    'sakrij',
    'skrij',
    'gizle',
    'скрыть',
    'приховати',
    'сакриј',
    'скриване',
    'απόκρυψη',
    'הסתרה',
    'إخفاء',
    'پنهان کردن',
    'छिपाएं',
    'ซ่อน',
    'ẩn',
    'sembunyikan',
    'itago',
    '非表示',
    '숨기기',
    '隐藏',
    '隱藏'
  ];

  // FNV-1a: a short, stable id for an icon's shape.
  function hashString(str) {
    let h = 0x811c9dc5;
    for (let i = 0; i < str.length; i += 1) {
      h ^= str.charCodeAt(i);
      h = Math.imul(h, 0x01000193) >>> 0;
    }
    return h.toString(16).padStart(8, '0');
  }

  /**
   * Identifies a menu item by its icon rather than its text, so the same item is recognised
   * whatever the interface language. Returns '' when the item has no icon (yet).
   */
  function getMenuItemFingerprint(itemEl) {
    if (!itemEl || typeof itemEl.querySelectorAll !== 'function') return '';
    const parts = [];
    for (const shape of itemEl.querySelectorAll('svg path, svg circle, svg rect, svg polygon, svg ellipse')) {
      const tag = String(shape.tagName || '').toLowerCase();
      const geometry = ['d', 'points', 'cx', 'cy', 'r', 'rx', 'ry', 'x', 'y', 'width', 'height']
        .map((name) => shape.getAttribute(name))
        .filter((v) => v !== null && v !== '')
        .join(',');
      if (geometry) parts.push(`${tag}:${geometry.replace(/\s+/g, ' ').trim()}`);
    }
    if (parts.length === 0) {
      // Older menus name the icon in an attribute instead of inlining the SVG.
      const named = itemEl.querySelector('[icon]');
      const name = named && named.getAttribute('icon');
      if (name) parts.push(`icon:${name}`);
    }
    if (parts.length === 0) return '';
    const joined = parts.join('|');
    return `${hashString(joined)}-${joined.length}`;
  }

  function findMenuButton(cardEl) {
    if (!cardEl) return null;
    const selectors = [
      '.ytLockupMetadataViewModelMenuButton button[aria-label]',
      '.ytLockupMetadataViewModelMenuButton button',
      'yt-lockup-metadata-view-model button[aria-label*="actions" i]',
      'ytd-menu-renderer button#button',
      'ytd-menu-renderer yt-icon-button button',
      'ytd-menu-renderer button',
      'button[aria-label="More actions"]',
      'button[aria-label="Action menu"]',
      '[class*="MenuButton" i] button'
    ];
    for (const sel of selectors) {
      const btn = cardEl.querySelector(sel);
      if (btn && (!btn.getAttribute || btn.getAttribute('aria-disabled') !== 'true')) {
        return btn;
      }
    }
    return null;
  }

  function getOpenPopupDropdown(doc) {
    const container = doc.querySelector('ytd-popup-container') || doc.body || doc;
    if (!container) return null;
    const dropdowns = Array.from(container.querySelectorAll('tp-yt-iron-dropdown'));
    for (let i = dropdowns.length - 1; i >= 0; i -= 1) {
      const dd = dropdowns[i];
      if (dd.getAttribute && dd.getAttribute('aria-hidden') === 'true') continue;
      if (dd.style && dd.style.display === 'none') continue;
      return dd;
    }
    // Fallback if YouTube renders yt-sheet-view-model / ytd-menu-popup-renderer directly
    return (
      container.querySelector('yt-sheet-view-model yt-list-view-model') ||
      container.querySelector('ytd-menu-popup-renderer') ||
      null
    );
  }

  const MENU_ITEM_SELECTORS = [
    'yt-list-item-view-model',
    'ytd-menu-service-item-renderer',
    'ytd-menu-navigation-item-renderer',
    'tp-yt-paper-item',
    '[role="menuitem"]'
  ];

  function toClickable(candidate) {
    return candidate.matches && candidate.matches('button, a, [role="menuitem"]')
      ? candidate
      : queryFirst(candidate, ['[role="menuitem"]', 'button', 'a', 'tp-yt-paper-item']) || candidate;
  }

  /** The menu item (outermost element) that contains the given element, if any. */
  function findMenuItemFor(el) {
    if (!el || typeof el.closest !== 'function') return null;
    let item = el.closest(MENU_ITEM_SELECTORS.join(', '));
    while (item && item.parentElement) {
      const outer = item.parentElement.closest(MENU_ITEM_SELECTORS.join(', '));
      if (!outer) break;
      item = outer;
    }
    return item;
  }

  /**
   * Finds YouTube's "Hide" item in the open ⋮ menu: by its text first, then by the icon of an
   * item that hid a video before (learnedIcons), which works in any interface language.
   * An icon is only trusted when exactly one item in the menu has it.
   */
  function findHideMenuItem(doc, customLabelsRaw = '', learnedIcons = []) {
    const dropdown = getOpenPopupDropdown(doc);
    if (!dropdown) return { dropdown: null, item: null, labels: [], fingerprint: '', matchedBy: '' };

    const extra = String(customLabelsRaw || '')
      .split(/[,\n]+/)
      .map((s) => s.trim().toLowerCase())
      .filter(Boolean);
    const allowed = new Set([...DEFAULT_HIDE_LABELS, ...extra]);

    const candidates = queryAll(dropdown, MENU_ITEM_SELECTORS).filter(
      // Never our own injected items.
      (c) => !(typeof c.closest === 'function' && c.closest('[data-ytah-menu]'))
    );
    // Outermost items only: a menu item and the button inside it are one item.
    const topLevel = candidates.filter(
      (c) => !candidates.some((o) => o !== c && typeof o.contains === 'function' && o.contains(c))
    );
    const seenLabels = [];

    for (const candidate of topLevel) {
      const labelEl =
        queryFirst(candidate, [
          '.ytListItemViewModelTitle',
          '.yt-list-item-view-model__title',
          'yt-formatted-string',
          'span.ytAttributedStringHost'
        ]) || candidate;
      const text = cleanText(labelEl).toLowerCase();
      if (!text) continue;
      seenLabels.push(text);
      if (allowed.has(text)) {
        return {
          dropdown,
          item: toClickable(candidate),
          labels: seenLabels,
          fingerprint: getMenuItemFingerprint(candidate),
          matchedBy: 'label'
        };
      }
    }

    const learned = (Array.isArray(learnedIcons) ? learnedIcons : []).filter(Boolean);
    if (learned.length > 0) {
      const prints = topLevel.map((c) => getMenuItemFingerprint(c));
      for (const fp of learned) {
        const hits = prints.reduce((acc, p, i) => (p === fp ? [...acc, i] : acc), []);
        if (hits.length === 1) {
          return {
            dropdown,
            item: toClickable(topLevel[hits[0]]),
            labels: seenLabels,
            fingerprint: fp,
            matchedBy: 'icon'
          };
        }
      }
    }

    return { dropdown, item: null, labels: seenLabels, fingerprint: '', matchedBy: '' };
  }

  const UNDO_LABELS_RE =
    /^(undo|visszavonás|rückgängig|annuler|deshacer|annulla|cofnij|ongedaan maken)$/i;

  function findUndoButton(cardEl) {
    if (!cardEl) return null;
    const candidates = queryAll(cardEl, [
      'ytd-notification-multi-action-renderer button',
      'yt-notification-action-renderer button',
      'button',
      'a[role="button"]',
      'tp-yt-paper-button'
    ]);
    for (const btn of candidates) {
      const txt = cleanText(btn);
      const aria = btn.getAttribute ? (btn.getAttribute('aria-label') || '').trim() : '';
      if (UNDO_LABELS_RE.test(txt) || UNDO_LABELS_RE.test(aria)) {
        return btn;
      }
    }
    // Any language: the button of the "Video hidden" box YouTube puts in place of the card.
    return queryFirst(cardEl, [
      'ytd-notification-multi-action-renderer button',
      'ytd-notification-multi-action-renderer tp-yt-paper-button',
      '[class*="notification-multi-action" i] button',
      '[class*="NotificationMultiAction" i] button'
    ]);
  }

  // ---- Subscriptions list (youtube.com/feed/channels) -----------------------------------------

  const SUBSCRIBED_CHANNEL_SELECTOR = 'ytd-channel-renderer';

  /**
   * Reads the channels listed on youtube.com/feed/channels ("All subscriptions"), as far as
   * they are loaded: [{ name, handle, url }]. The page loads more as it is scrolled.
   */
  function extractSubscribedChannels(doc) {
    const out = [];
    const seen = new Set();
    for (const el of doc.querySelectorAll(SUBSCRIBED_CHANNEL_SELECTOR)) {
      if (el.closest && el.closest('[hidden]')) continue;
      const name =
        cleanText(queryFirst(el, ['#channel-title #text', 'ytd-channel-name #text', '#text.ytd-channel-name', '#channel-title'])) || '';
      const link = queryFirst(el, ['a#main-link', 'a.channel-link', 'a[href^="/@"]', 'a[href*="/channel/"]', 'a[href*="/c/"]', 'a[href*="/user/"]']);
      const href = link ? link.getAttribute('href') || '' : '';
      const url = href ? (href.startsWith('http') ? href : `https://www.youtube.com${href.startsWith('/') ? '' : '/'}${href}`) : '';
      let handle = parser.extractHandleFromUrl(url);
      if (!handle) {
        // Channels opened by ID show their handle in the metadata line ("@name • 1.2M subscribers").
        const meta = cleanText(queryFirst(el, ['#subscribers', '#metadata', '#info'])) || '';
        const m = meta.match(/(^|\s)(@[\w.\-]+)/);
        if (m) handle = m[2];
      }
      if (!name && !handle) continue;
      const key = (handle || url || name).toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      out.push({ name: name || handle, handle, url });
    }
    return out;
  }

  // ---- Self-diagnostics -------------------------------------------------------------------

  const DIAG_MIN_SAMPLE = 3;
  const DIAG_EMPTY_GRACE_MS = 8000;
  // Pages where an empty video list almost certainly means the cards were not recognised.
  const PAGES_NEVER_EMPTY = new Set(['subscriptions', 'home', 'watch']);

  /** Links to videos inside the page's video list, whether or not they were recognised as cards. */
  function countVideoLinks(doc, pageType = 'subscriptions') {
    const rootEl = getFeedRoot(doc, pageType);
    if (!rootEl) return 0;
    return rootEl.querySelectorAll('a[href*="/watch?v="], a[href*="/shorts/"]').length;
  }

  /**
   * Decides from one scan's counts whether reading the page still works. YouTube changes its
   * page markup from time to time; when it does, cards are no longer found or their title and
   * channel come out empty, and without this check filters would silently stop matching.
   *
   * stats: cardCount (cards found), videoLinkCount, checkedCount (cards read),
   * unreadCount (of those, no title or link), channelCheckedCount (non-Short videos read),
   * missingChannelCount (of those, no channel), elapsedMs (since the page opened), pageType.
   */
  function assessExtraction(stats = {}) {
    const n = (v) => (Number.isFinite(v) && v > 0 ? v : 0);
    const cardCount = n(stats.cardCount);
    const videoLinkCount = n(stats.videoLinkCount);
    const checkedCount = n(stats.checkedCount);
    const unreadCount = n(stats.unreadCount);
    const channelCheckedCount = n(stats.channelCheckedCount);
    const missingChannelCount = n(stats.missingChannelCount);
    const issues = [];

    if (cardCount === 0) {
      if (videoLinkCount > 0) {
        issues.push({
          code: 'no-cards',
          short: 'videos not recognised',
          message: `The page shows ${videoLinkCount} video links, but none was recognised as a video card. YouTube has probably changed its page layout.`
        });
      } else if (n(stats.elapsedMs) >= DIAG_EMPTY_GRACE_MS && PAGES_NEVER_EMPTY.has(stats.pageType)) {
        issues.push({
          code: 'no-videos',
          short: 'no videos found',
          message: 'No videos were found on this page. If you can see videos, YouTube has probably changed its page layout.'
        });
      }
    } else {
      if (checkedCount >= DIAG_MIN_SAMPLE && unreadCount * 2 >= checkedCount) {
        issues.push({
          code: 'no-title',
          short: 'titles unreadable',
          message: `The title or link of ${unreadCount} of ${checkedCount} video cards could not be read, so filters skip them. YouTube has probably changed its page layout.`
        });
      }
      if (channelCheckedCount >= DIAG_MIN_SAMPLE && missingChannelCount * 2 >= channelCheckedCount) {
        issues.push({
          code: 'no-channel',
          short: 'channels missing',
          message: `The channel of ${missingChannelCount} of ${channelCheckedCount} videos could not be read, so channel filters miss them. YouTube has probably changed its page layout.`
        });
      }
    }

    return { ok: issues.length === 0, issues };
  }

  const exported = {
    VIDEO_CARD_SELECTOR,
    MENU_BUTTON_SELECTOR,
    THUMBNAIL_CONTAINER_SELECTOR,
    DEFAULT_HIDE_LABELS,
    getSubscriptionsRoot,
    getFeedRoot,
    getChannelPageName,
    findVideoCards,
    findShortsShelves,
    isInsideShortsShelf,
    resolveHideTarget,
    extractVideoFromCard,
    findMenuButton,
    findUndoButton,
    getOpenPopupDropdown,
    getMenuItemFingerprint,
    findMenuItemFor,
    findHideMenuItem,
    countVideoLinks,
    assessExtraction,
    SUBSCRIBED_CHANNEL_SELECTOR,
    extractSubscribedChannels
  };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = exported;
  }
  root.YTAutoHide = Object.assign(root.YTAutoHide || {}, exported);
})(typeof globalThis !== 'undefined' ? globalThis : this);
