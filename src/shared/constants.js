(function (root) {
  'use strict';

  const STORAGE_KEYS = Object.freeze({
    SETTINGS: 'ytah_settings',
    FILTERS: 'ytah_filters',
    HIDDEN_VIDEOS: 'ytah_hidden_videos',
    WHITELIST: 'ytah_whitelist',
    RUNTIME_STATUS: 'ytah_runtime_status',
    RESCAN_NONCE: 'ytah_rescan_nonce',
    RULE_STATS: 'ytah_rule_stats'
  });

  // Hidden-video history is capped so each write stays fast; the oldest entries drop first.
  const HISTORY_LIMIT_MIN = 100;
  const HISTORY_LIMIT_MAX = 50000;

  const DEFAULT_SETTINGS = Object.freeze({
    enabled: true,
    maxVideos: 30,
    rehideStored: true,
    showBanner: true,
    autoScrollToLimit: false,
    hideMode: 'native', // 'native' (click ⋮ -> Hide) | 'dom' (CSS hide only)
    collapseNativePlaceholder: false,
    customHideLabels: '',
    dryRunMode: false,
    hideShortsShelf: false,
    menuShowCopyTitle: true,
    menuShowCopyHandle: true,
    menuShowCreateFilter: true,
    historyLimit: 5000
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
      status: {
        watched: 'any',
        membersOnly: 'any',
        upcoming: 'any',
        ...(overrides.status || {})
      }
    };
  }

  const exported = {
    STORAGE_KEYS,
    DEFAULT_SETTINGS,
    HISTORY_LIMIT_MIN,
    HISTORY_LIMIT_MAX,
    generateId,
    createDefaultRule
  };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = exported;
  }
  root.YTAutoHide = Object.assign(root.YTAutoHide || {}, exported);
})(typeof globalThis !== 'undefined' ? globalThis : this);
