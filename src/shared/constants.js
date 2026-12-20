(function (root) {
  'use strict';

  const STORAGE_KEYS = Object.freeze({
    SETTINGS: 'ytah_settings',
    FILTERS: 'ytah_filters',
    HIDDEN_VIDEOS: 'ytah_hidden_videos',
    WHITELIST: 'ytah_whitelist',
    // Title, channel and time added for whitelisted video IDs, shown in the whitelist editor.
    WHITELIST_META: 'ytah_whitelist_meta',
    RUNTIME_STATUS: 'ytah_runtime_status',
    RESCAN_NONCE: 'ytah_rescan_nonce',
    RULE_STATS: 'ytah_rule_stats',
    // Icon fingerprints of YouTube's "Hide" menu item, learned from confirmed hides.
    HIDE_ICONS: 'ytah_hide_icons',
    // The user's subscribed channels, read from youtube.com/feed/channels for the channel picker.
    SUBSCRIPTIONS: 'ytah_subscriptions'
  });

  // Hidden-video history is capped so each write stays fast; the oldest entries drop first.
  const HISTORY_LIMIT_MIN = 100;
  const HISTORY_LIMIT_MAX = 50000;

  // Pages the extension can work on. Only Subscriptions is on by default.
  const PAGE_TYPES = Object.freeze([
    { id: 'subscriptions', label: 'Subscriptions' },
    { id: 'home', label: 'Home' },
    { id: 'search', label: 'Search results' },
    { id: 'watch', label: 'Watch page (related videos)' },
    { id: 'channel', label: 'Channel pages' }
  ]);

  const DEFAULT_PAGES = Object.freeze({
    subscriptions: true,
    home: false,
    search: false,
    watch: false,
    channel: false
  });

  const DEFAULT_SETTINGS = Object.freeze({
    enabled: true,
    maxVideos: 30,
    rehideStored: true,
    showBanner: true,
    autoScrollToLimit: false,
    // Past the limit, keep checking the videos the user scrolls to on Subscriptions.
    rescanOnScroll: true,
    hideMode: 'native', // 'native' (click ⋮ -> Hide) | 'dom' (CSS hide only)
    collapseNativePlaceholder: false,
    customHideLabels: '',
    dryRunMode: false,
    hideShortsShelf: false,
    menuShowCopyTitle: true,
    menuShowCopyHandle: true,
    menuShowCreateFilter: true,
    historyLimit: 5000,
    pages: DEFAULT_PAGES,
    // Number of videos hidden on the current page, shown on the toolbar icon.
    showBadgeCount: false,
    // Named rule sets such as "Work" and "Free time": [{ id, name }]. A rule tied to profiles
    // (rule.profiles) only runs while one of them is active; '' means no profile is active.
    profiles: [],
    activeProfile: ''
  });

  function generateId(prefix = 'rule') {
    const rand = Math.random().toString(36).slice(2, 8);
    return `${prefix}_${Date.now().toString(36)}_${rand}`;
  }

  function createDefaultRule(overrides = {}) {
    return {
      id: overrides.id || generateId('rule'),
      name: overrides.name || '',
      action: overrides.action === 'keep' ? 'keep' : 'hide',
      enabled: overrides.enabled !== undefined ? Boolean(overrides.enabled) : true,
      createdAt: overrides.createdAt || Date.now(),
      // Pages this rule applies on; empty means every page enabled in Settings.
      pages: Array.isArray(overrides.pages)
        ? overrides.pages.filter((p) => PAGE_TYPES.some((t) => t.id === p))
        : [],
      // Profiles this rule belongs to; empty means it runs whatever profile is active.
      profiles: Array.isArray(overrides.profiles)
        ? overrides.profiles.filter((p) => typeof p === 'string' && p)
        : [],
      channel: {
        mode: 'any',
        values: [],
        ...(overrides.channel || {})
      },
      titleConditions: Array.isArray(overrides.titleConditions)
        ? overrides.titleConditions.map((c) => ({
            mode: c.mode || 'contains',
            value: c.value || '',
            caseSensitive: Boolean(c.caseSensitive)
          }))
        : [],
      length: {
        mode: 'any',
        minSeconds: null,
        maxSeconds: null,
        includeShorts: false,
        ...(overrides.length || {})
      },
      status: normalizeStatus(overrides.status),
      age: {
        mode: 'any', // 'any' | 'newer' | 'older'
        amount: null,
        unit: 'days', // 'hours' | 'days' | 'weeks' | 'months'
        ...(overrides.age || {})
      },
      views: {
        mode: 'any', // 'any' | 'lt' | 'gt'
        value: null,
        ...(overrides.views || {})
      },
      // When enabled, the rule only applies on the chosen days (0 = Sunday) between start and end.
      schedule: {
        enabled: false,
        days: [],
        start: '09:00',
        end: '17:00',
        ...(overrides.schedule || {})
      }
    };
  }

  function normalizeStatus(status) {
    const merged = {
      watched: 'any', // 'any' | 'watched_gte' | 'watched_lt' | 'watched_any' | 'unwatched'
      watchedPercent: 90,
      membersOnly: 'any',
      upcoming: 'any',
      ...(status || {})
    };
    // Rules saved before the threshold existed used a fixed 90%.
    if (merged.watched === 'watched_90') {
      merged.watched = 'watched_gte';
      merged.watchedPercent = 90;
    }
    const pct = Number(merged.watchedPercent);
    merged.watchedPercent = Number.isFinite(pct) ? Math.min(100, Math.max(0, pct)) : 90;
    return merged;
  }

  const AGE_UNIT_SECONDS = Object.freeze({
    hours: 3600,
    days: 86400,
    weeks: 7 * 86400,
    months: 30 * 86400
  });

  const exported = {
    STORAGE_KEYS,
    DEFAULT_SETTINGS,
    PAGE_TYPES,
    DEFAULT_PAGES,
    HISTORY_LIMIT_MIN,
    HISTORY_LIMIT_MAX,
    AGE_UNIT_SECONDS,
    generateId,
    createDefaultRule,
    normalizeStatus
  };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = exported;
  }
  root.YTAutoHide = Object.assign(root.YTAutoHide || {}, exported);
})(typeof globalThis !== 'undefined' ? globalThis : this);
