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

  /**
   * After the extension is reloaded or updated, content scripts already injected in open tabs
   * keep running but lose access to chrome.* APIs ("Extension context invalidated").
   */
  function isExtensionContextValid() {
    if (typeof chrome === 'undefined' || !chrome.runtime) return true; // not in an extension (tests)
    try {
      return Boolean(chrome.runtime.id);
    } catch (_) {
      return false;
    }
  }

  function isContextInvalidatedError(err) {
    if (!err) return false;
    if (err.code === 'EXTENSION_CONTEXT_INVALIDATED') return true;
    return /extension context invalidated/i.test(String(err.message || err));
  }

  function contextInvalidatedError() {
    const err = new Error('Extension context invalidated');
    err.code = 'EXTENSION_CONTEXT_INVALIDATED';
    return err;
  }

  async function runStorageOp(area, op) {
    if (!area && !isExtensionContextValid()) throw contextInvalidatedError();
    try {
      return await op(getStorageArea(area));
    } catch (err) {
      if (isContextInvalidatedError(err)) throw contextInvalidatedError();
      throw err;
    }
  }

  async function storageGet(keys, area) {
    return runStorageOp(area, (store) => store.get(keys));
  }

  async function storageSet(obj, area) {
    return runStorageOp(area, (store) => store.set(obj));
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

  async function unwhitelistVideo(videoId, area) {
    const list = await getWhitelist(area);
    if (!videoId || !list.includes(videoId)) return list;
    const next = list.filter((id) => id !== videoId);
    await storageSet({ [STORAGE_KEYS.WHITELIST]: next }, area);
    return next;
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
    isExtensionContextValid,
    isContextInvalidatedError,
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
    unwhitelistVideo,
    clearWhitelist,
    getAllState
  };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = exported;
  }
  root.YTAutoHide = Object.assign(root.YTAutoHide || {}, exported);
})(typeof globalThis !== 'undefined' ? globalThis : this);
