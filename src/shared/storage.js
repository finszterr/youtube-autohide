(function (root) {
  'use strict';

  const constants =
    typeof module !== 'undefined' && module.exports
      ? require('./constants.js')
      : root.YTAutoHide;

  const { STORAGE_KEYS, DEFAULT_SETTINGS } = constants;

  function getStorageArea(customArea) {
    if (customArea) return customArea;
    if (typeof chrome !== 'undefined' && chrome.storage && chrome.storage.local) {
      return chrome.storage.local;
    }
    throw new Error('chrome.storage.local is not available');
  }

  async function storageGet(keys, area) {
    const store = getStorageArea(area);
    return store.get(keys);
  }

  async function storageSet(obj, area) {
    const store = getStorageArea(area);
    return store.set(obj);
  }

  async function getSettings(area) {
    const res = await storageGet([STORAGE_KEYS.SETTINGS], area);
    const saved = res[STORAGE_KEYS.SETTINGS] || {};
    const merged = { ...DEFAULT_SETTINGS, ...saved };
    const maxNum = parseInt(merged.maxVideos, 10);
    merged.maxVideos = Number.isFinite(maxNum) && maxNum >= 1 ? Math.min(maxNum, 1000) : DEFAULT_SETTINGS.maxVideos;
    return merged;
  }

  async function saveSettings(partial, area) {
    const current = await getSettings(area);
    const next = { ...current, ...partial };
    const maxNum = parseInt(next.maxVideos, 10);
    next.maxVideos = Number.isFinite(maxNum) && maxNum >= 1 ? Math.min(maxNum, 1000) : DEFAULT_SETTINGS.maxVideos;
    await storageSet({ [STORAGE_KEYS.SETTINGS]: next }, area);
    return next;
  }

  async function getFilters(area) {
    const res = await storageGet([STORAGE_KEYS.FILTERS], area);
    const list = res[STORAGE_KEYS.FILTERS];
    return Array.isArray(list) ? list : [];
  }

  async function saveFilters(filters, area) {
    const clean = Array.isArray(filters) ? filters : [];
    await storageSet({ [STORAGE_KEYS.FILTERS]: clean }, area);
    return clean;
  }

  async function getHiddenVideos(area) {
    const res = await storageGet([STORAGE_KEYS.HIDDEN_VIDEOS], area);
    const list = res[STORAGE_KEYS.HIDDEN_VIDEOS];
    return Array.isArray(list) ? list : [];
  }

  async function recordHiddenVideos(newRecords, area) {
    if (!Array.isArray(newRecords) || newRecords.length === 0) {
      return getHiddenVideos(area);
    }
    const existing = await getHiddenVideos(area);
    const map = new Map();
    for (const item of existing) {
      if (item && item.videoId) {
        map.set(item.videoId, item);
      }
    }
    for (const rec of newRecords) {
      if (!rec || !rec.videoId) continue;
      const prev = map.get(rec.videoId);
      map.set(rec.videoId, {
        ...(prev || {}),
        ...rec,
        hiddenAt: rec.hiddenAt || Date.now()
      });
    }
    const merged = Array.from(map.values()).sort((a, b) => (b.hiddenAt || 0) - (a.hiddenAt || 0));
    await storageSet({ [STORAGE_KEYS.HIDDEN_VIDEOS]: merged }, area);
    return merged;
  }

  async function removeHiddenVideo(videoId, area) {
    const existing = await getHiddenVideos(area);
    const next = existing.filter((item) => item.videoId !== videoId);
    await storageSet({ [STORAGE_KEYS.HIDDEN_VIDEOS]: next }, area);
    return next;
  }

  async function clearHiddenVideos(area) {
    await storageSet({ [STORAGE_KEYS.HIDDEN_VIDEOS]: [] }, area);
    return [];
  }

  async function getWhitelist(area) {
    const res = await storageGet([STORAGE_KEYS.WHITELIST], area);
    const list = res[STORAGE_KEYS.WHITELIST];
    return Array.isArray(list) ? list : [];
  }

  async function whitelistVideo(videoId, area) {
    if (!videoId) return getWhitelist(area);
    const list = await getWhitelist(area);
    if (!list.includes(videoId)) {
      const next = [videoId, ...list];
      await storageSet({ [STORAGE_KEYS.WHITELIST]: next }, area);
      return next;
    }
    return list;
  }

  async function clearWhitelist(area) {
    await storageSet({ [STORAGE_KEYS.WHITELIST]: [] }, area);
    return [];
  }

  async function getAllState(area) {
    const [settings, filters, hiddenVideos, whitelist] = await Promise.all([
      getSettings(area),
      getFilters(area),
      getHiddenVideos(area),
      getWhitelist(area)
    ]);
    return { settings, filters, hiddenVideos, whitelist };
  }

  const exported = {
    getSettings,
    saveSettings,
    getFilters,
    saveFilters,
    getHiddenVideos,
    recordHiddenVideos,
    removeHiddenVideo,
    clearHiddenVideos,
    getWhitelist,
    whitelistVideo,
    clearWhitelist,
    getAllState
  };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = exported;
  }
  root.YTAutoHide = Object.assign(root.YTAutoHide || {}, exported);
})(typeof globalThis !== 'undefined' ? globalThis : this);
