(function (root) {
  'use strict';

  const constants =
    typeof module !== 'undefined' && module.exports
      ? require('./constants.js')
      : root.YTAutoHide;

  const { STORAGE_KEYS, DEFAULT_SETTINGS, HISTORY_LIMIT_MIN, HISTORY_LIMIT_MAX } = constants;

  /**
   * Settings and filter rules live in chrome.storage.sync so they follow the user across
   * browser profiles signed in to the same account (Chrome or Firefox). Everything else (history, whitelist,
   * per-rule stats) is too large or too write-heavy for sync and stays in local.
   */
  const SYNCED_KEYS = new Set([STORAGE_KEYS.SETTINGS, STORAGE_KEYS.FILTERS]);

  // chrome.storage.sync allows 8192 bytes per item (key + JSON value); keep a safety margin.
  const SYNC_ITEM_BYTE_BUDGET = 7600;
  const SYNC_CHUNK_START_CHARS = 6000;
  const CHUNK_MARKER = '__ytahChunks';

  // Set once a sync write fails (usually quota), so this page stops retrying on every read.
  let syncWriteBroken = false;

  function chunkKey(key, index) {
    return `${key}__${index}`;
  }

  /**
   * `customArea` is either one storage area used for every key (tests, old callers) or
   * `{ local, sync }`. Without it the real chrome.storage areas are used.
   */
  function resolveAreas(customArea) {
    if (customArea) {
      if (typeof customArea.get === 'function') return { local: customArea, sync: null };
      if (!customArea.local) throw new Error('A local storage area is required');
      return { local: customArea.local, sync: customArea.sync || null };
    }
    if (typeof chrome !== 'undefined' && chrome.storage && chrome.storage.local) {
      return { local: chrome.storage.local, sync: chrome.storage.sync || null };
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
      return await op(resolveAreas(area));
    } catch (err) {
      if (isContextInvalidatedError(err)) throw contextInvalidatedError();
      throw err;
    }
  }

  function utf8Length(str) {
    return new TextEncoder().encode(str).length;
  }

  /** Split a JSON string into pieces that each fit one sync item under `key`. */
  function splitForSync(json, key) {
    const pieces = [];
    let pos = 0;
    while (pos < json.length) {
      let size = Math.min(SYNC_CHUNK_START_CHARS, json.length - pos);
      for (;;) {
        // Never cut a surrogate pair in half: a lone surrogate may not survive storage.
        const last = json.charCodeAt(pos + size - 1);
        if (size > 1 && last >= 0xd800 && last <= 0xdbff) size -= 1;
        const piece = json.slice(pos, pos + size);
        const bytes = utf8Length(chunkKey(key, pieces.length)) + utf8Length(JSON.stringify(piece));
        if (bytes <= SYNC_ITEM_BYTE_BUDGET || size <= 1) {
          pieces.push(piece);
          pos += size;
          break;
        }
        size = Math.max(1, Math.floor((size * SYNC_ITEM_BYTE_BUDGET) / bytes) - 16);
      }
    }
    return pieces;
  }

  /** Returns `{ found, value }` for a chunked key stored in sync. */
  async function readSynced(sync, key) {
    const res = await sync.get([key]);
    const meta = res[key];
    if (!meta || typeof meta !== 'object' || !Number.isInteger(meta[CHUNK_MARKER])) {
      return { found: false };
    }
    const count = meta[CHUNK_MARKER];
    if (count === 0) return { found: true, value: meta.empty };
    const keys = Array.from({ length: count }, (_, i) => chunkKey(key, i));
    const parts = await sync.get(keys);
    if (keys.some((k) => typeof parts[k] !== 'string')) {
      // A write from another device is still arriving; treat it as missing for now.
      return { found: false };
    }
    try {
      return { found: true, value: JSON.parse(keys.map((k) => parts[k]).join('')) };
    } catch (_) {
      return { found: false };
    }
  }

  async function writeSynced(sync, key, value) {
    const json = JSON.stringify(value === undefined ? null : value);
    const pieces = splitForSync(json, key);
    const prev = await sync.get([key]);
    const prevCount =
      prev[key] && Number.isInteger(prev[key][CHUNK_MARKER]) ? prev[key][CHUNK_MARKER] : 0;

    const payload = {};
    pieces.forEach((piece, i) => {
      payload[chunkKey(key, i)] = piece;
    });
    // The meta item changes on every write, so onChanged listeners can watch just `key`.
    payload[key] = { [CHUNK_MARKER]: pieces.length, updatedAt: Date.now() };
    await sync.set(payload);

    if (prevCount > pieces.length && typeof sync.remove === 'function') {
      const stale = [];
      for (let i = pieces.length; i < prevCount; i++) stale.push(chunkKey(key, i));
      await sync.remove(stale);
    }
  }

  async function removeKeys(store, keys) {
    if (keys.length > 0 && typeof store.remove === 'function') await store.remove(keys);
  }

  async function storageGet(keys, area) {
    return runStorageOp(area, async ({ local, sync }) => {
      const list = Array.isArray(keys) ? keys : [keys];
      const syncKeys = sync ? list.filter((k) => SYNCED_KEYS.has(k)) : [];
      const localKeys = list.filter((k) => !syncKeys.includes(k));
      const out = localKeys.length > 0 ? await local.get(localKeys) : {};

      for (const key of syncKeys) {
        const synced = await readSynced(sync, key);
        if (synced.found) {
          out[key] = synced.value;
          continue;
        }
        // Not in sync yet: data saved by an older version, or sync was over quota.
        const legacy = await local.get([key]);
        if (!(key in legacy)) continue;
        out[key] = legacy[key];
        if (!syncWriteBroken) {
          try {
            await writeSynced(sync, key, legacy[key]);
            await removeKeys(local, [key]);
          } catch (_) {
            syncWriteBroken = true;
          }
        }
      }
      return out;
    });
  }

  async function storageSet(obj, area) {
    return runStorageOp(area, async ({ local, sync }) => {
      const localPart = {};
      for (const [key, value] of Object.entries(obj)) {
        if (!sync || !SYNCED_KEYS.has(key)) {
          localPart[key] = value;
          continue;
        }
        try {
          await writeSynced(sync, key, value);
          await removeKeys(local, [key]);
        } catch (err) {
          if (isContextInvalidatedError(err)) throw err;
          // Over the sync quota (or sync unavailable): keep the data on this device instead,
          // and drop the sync copy so reads fall back to the local one.
          syncWriteBroken = true;
          localPart[key] = value;
          try {
            await removeKeys(sync, [key]);
          } catch (_) {
            // ignore: a stale sync copy only matters if this device later regains quota
          }
        }
      }
      if (Object.keys(localPart).length > 0) await local.set(localPart);
    });
  }

  function clampHistoryLimit(raw) {
    const num = parseInt(raw, 10);
    if (!Number.isFinite(num)) return DEFAULT_SETTINGS.historyLimit;
    return Math.min(HISTORY_LIMIT_MAX, Math.max(HISTORY_LIMIT_MIN, num));
  }

  function normalizeSettings(raw) {
    const merged = { ...DEFAULT_SETTINGS, ...(raw || {}) };
    const maxNum = parseInt(merged.maxVideos, 10);
    merged.maxVideos = Number.isFinite(maxNum) && maxNum >= 1 ? Math.min(maxNum, 1000) : DEFAULT_SETTINGS.maxVideos;
    merged.historyLimit = clampHistoryLimit(merged.historyLimit);
    const savedPages = raw && raw.pages && typeof raw.pages === 'object' ? raw.pages : {};
    merged.pages = { ...DEFAULT_SETTINGS.pages };
    for (const key of Object.keys(merged.pages)) {
      if (key in savedPages) merged.pages[key] = Boolean(savedPages[key]);
    }
    merged.showBadgeCount = Boolean(merged.showBadgeCount);
    merged.profiles = normalizeProfiles(merged.profiles);
    merged.activeProfile = merged.profiles.some((p) => p.id === merged.activeProfile) ? merged.activeProfile : '';
    return merged;
  }

  function normalizeProfiles(raw) {
    if (!Array.isArray(raw)) return [];
    const seen = new Set();
    const out = [];
    for (const p of raw) {
      const id = p && typeof p.id === 'string' ? p.id : '';
      const name = p && typeof p.name === 'string' ? p.name.trim().slice(0, 40) : '';
      if (!id || !name || seen.has(id)) continue;
      seen.add(id);
      out.push({ id, name });
    }
    return out.slice(0, 12);
  }

  async function getSettings(area) {
    const res = await storageGet([STORAGE_KEYS.SETTINGS], area);
    return normalizeSettings(res[STORAGE_KEYS.SETTINGS]);
  }

  async function saveSettings(partial, area) {
    const current = await getSettings(area);
    const next = normalizeSettings({ ...current, ...partial });
    await storageSet({ [STORAGE_KEYS.SETTINGS]: next }, area);
    if (next.historyLimit < current.historyLimit) {
      await trimHiddenVideos(next.historyLimit, area);
    }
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

  async function trimHiddenVideos(limit, area) {
    const existing = await getHiddenVideos(area);
    if (existing.length <= limit) return existing;
    const next = existing.slice(0, limit); // list is kept newest-first
    await storageSet({ [STORAGE_KEYS.HIDDEN_VIDEOS]: next }, area);
    return next;
  }

  async function getRuleStats(area) {
    const res = await storageGet([STORAGE_KEYS.RULE_STATS], area);
    const stats = res[STORAGE_KEYS.RULE_STATS];
    return stats && typeof stats === 'object' && !Array.isArray(stats) ? stats : {};
  }

  async function removeRuleStats(ruleId, area) {
    const stats = await getRuleStats(area);
    if (!ruleId || !(ruleId in stats)) return stats;
    const next = { ...stats };
    delete next[ruleId];
    await storageSet({ [STORAGE_KEYS.RULE_STATS]: next }, area);
    return next;
  }

  const RULE_HIT_MEMORY = 500;

  /**
   * Counts hides that are not stored in the history (scheduled rules hide only for a while).
   * Each rule remembers its last few hundred video IDs so a page reload does not count a
   * video twice.
   */
  async function recordRuleHits(hits, area) {
    if (!Array.isArray(hits) || hits.length === 0) return getRuleStats(area);
    const stats = await getRuleStats(area);
    const next = { ...stats };
    let changed = false;
    for (const hit of hits) {
      if (!hit || !hit.ruleId || !hit.videoId) continue;
      const cur = next[hit.ruleId] || { count: 0, lastHitAt: 0 };
      const seen = Array.isArray(cur.seen) ? cur.seen : [];
      if (seen.includes(hit.videoId)) continue;
      next[hit.ruleId] = {
        ...cur,
        count: (cur.count || 0) + 1,
        lastHitAt: Math.max(cur.lastHitAt || 0, hit.at || Date.now()),
        seen: [hit.videoId, ...seen].slice(0, RULE_HIT_MEMORY)
      };
      changed = true;
    }
    if (changed) await storageSet({ [STORAGE_KEYS.RULE_STATS]: next }, area);
    return next;
  }

  async function clearRuleStats(area) {
    await storageSet({ [STORAGE_KEYS.RULE_STATS]: {} }, area);
    return {};
  }

  /**
   * Adds hidden videos to the history (newest first, capped at settings.historyLimit) and
   * counts each video that is new to the history against the rule that hid it.
   */
  async function recordHiddenVideos(newRecords, area) {
    if (!Array.isArray(newRecords) || newRecords.length === 0) {
      return getHiddenVideos(area);
    }
    const [existing, settings, stats] = await Promise.all([
      getHiddenVideos(area),
      getSettings(area),
      getRuleStats(area)
    ]);
    const map = new Map();
    for (const item of existing) {
      if (item && item.videoId) {
        map.set(item.videoId, item);
      }
    }

    const nextStats = { ...stats };
    let statsChanged = false;
    for (const rec of newRecords) {
      if (!rec || !rec.videoId) continue;
      const prev = map.get(rec.videoId);
      const hiddenAt = rec.hiddenAt || Date.now();
      map.set(rec.videoId, {
        ...(prev || {}),
        ...rec,
        hiddenAt
      });

      const ruleId = rec.matchedRuleId;
      if (!prev && ruleId && ruleId !== 'history') {
        const cur = nextStats[ruleId] || { count: 0, lastHitAt: 0 };
        nextStats[ruleId] = {
          count: (cur.count || 0) + 1,
          lastHitAt: Math.max(cur.lastHitAt || 0, hiddenAt)
        };
        statsChanged = true;
      }
    }

    const merged = Array.from(map.values())
      .sort((a, b) => (b.hiddenAt || 0) - (a.hiddenAt || 0))
      .slice(0, settings.historyLimit);

    const update = { [STORAGE_KEYS.HIDDEN_VIDEOS]: merged };
    if (statsChanged) update[STORAGE_KEYS.RULE_STATS] = nextStats;
    await storageSet(update, area);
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

  async function getWhitelistMeta(area) {
    const res = await storageGet([STORAGE_KEYS.WHITELIST_META], area);
    const meta = res[STORAGE_KEYS.WHITELIST_META];
    return meta && typeof meta === 'object' && !Array.isArray(meta) ? meta : {};
  }

  const VIDEO_ID_RE = /^[A-Za-z0-9_-]{11}$/;

  function isVideoId(value) {
    return typeof value === 'string' && VIDEO_ID_RE.test(value);
  }

  /**
   * Finds YouTube video IDs in free text: bare 11-character IDs and watch, youtu.be, shorts,
   * live and embed links, separated by spaces, commas or new lines. Duplicates are dropped.
   */
  function parseVideoIds(text) {
    const ids = [];
    const invalid = [];
    for (const raw of String(text || '').split(/[\s,;]+/)) {
      const token = raw.trim();
      if (!token) continue;
      let id = '';
      if (isVideoId(token)) {
        id = token;
      } else {
        try {
          const url = new URL(/^[a-z]+:\/\//i.test(token) ? token : `https://${token}`);
          const host = url.hostname.replace(/^(www\.|m\.|music\.)/, '');
          if (host === 'youtu.be') {
            id = url.pathname.split('/')[1] || '';
          } else if (host === 'youtube.com' || host === 'youtube-nocookie.com') {
            const v = url.searchParams.get('v');
            const m = url.pathname.match(/^\/(?:shorts|live|embed|v)\/([^/?#]+)/);
            id = v || (m ? m[1] : '');
          }
        } catch (_) {
          id = '';
        }
      }
      if (isVideoId(id)) {
        if (!ids.includes(id)) ids.push(id);
      } else {
        invalid.push(token);
      }
    }
    return { ids, invalid };
  }

  function cleanMeta(entry, now) {
    const out = { addedAt: now };
    if (entry.title) out.title = String(entry.title).slice(0, 300);
    if (entry.channelName) out.channelName = String(entry.channelName).slice(0, 200);
    return out;
  }

  /**
   * Adds videos to the whitelist (filters never hide them). Accepts a video ID, an object
   * `{ videoId, title, channelName }` or an array of either. Returns the new ID list, newest first.
   */
  async function whitelistVideo(entries, area) {
    const items = (Array.isArray(entries) ? entries : [entries])
      .map((e) => (typeof e === 'string' ? { videoId: e } : e || {}))
      .filter((e) => e.videoId);
    const list = await getWhitelist(area);
    if (items.length === 0) return list;
    const meta = await getWhitelistMeta(area);
    const now = Date.now();
    const added = [];
    let metaChanged = false;
    for (const item of items) {
      const known = meta[item.videoId];
      if (!list.includes(item.videoId) && !added.includes(item.videoId)) {
        added.push(item.videoId);
        meta[item.videoId] = cleanMeta(item, now);
        metaChanged = true;
      } else if (known && !known.title && item.title) {
        meta[item.videoId] = { ...cleanMeta(item, now), addedAt: known.addedAt || now };
        metaChanged = true;
      }
    }
    const next = added.length ? [...added, ...list] : list;
    const write = {};
    if (added.length) write[STORAGE_KEYS.WHITELIST] = next;
    if (metaChanged) write[STORAGE_KEYS.WHITELIST_META] = meta;
    if (Object.keys(write).length) await storageSet(write, area);
    return next;
  }

  /** Whitelisted videos with whatever is known about them, in list order (newest first). */
  async function getWhitelistEntries(area) {
    const [list, meta] = await Promise.all([getWhitelist(area), getWhitelistMeta(area)]);
    return list.map((videoId) => ({ videoId, ...(meta[videoId] || {}) }));
  }

  async function unwhitelistVideo(videoIds, area) {
    const remove = new Set((Array.isArray(videoIds) ? videoIds : [videoIds]).filter(Boolean));
    const list = await getWhitelist(area);
    if (!list.some((id) => remove.has(id))) return list;
    const next = list.filter((id) => !remove.has(id));
    const meta = await getWhitelistMeta(area);
    for (const id of remove) delete meta[id];
    await storageSet({ [STORAGE_KEYS.WHITELIST]: next, [STORAGE_KEYS.WHITELIST_META]: meta }, area);
    return next;
  }

  async function clearWhitelist(area) {
    await storageSet({ [STORAGE_KEYS.WHITELIST]: [], [STORAGE_KEYS.WHITELIST_META]: {} }, area);
    return [];
  }

  const MAX_HIDE_ICONS = 8;

  async function getHideIcons(area) {
    const res = await storageGet([STORAGE_KEYS.HIDE_ICONS], area);
    const list = res[STORAGE_KEYS.HIDE_ICONS];
    return Array.isArray(list) ? list.filter((x) => typeof x === 'string' && x) : [];
  }

  /** Remembers the icon of a menu item that was confirmed to hide a video (newest first). */
  async function rememberHideIcon(fingerprint, area) {
    if (!fingerprint) return getHideIcons(area);
    const current = await getHideIcons(area);
    if (current[0] === fingerprint) return current;
    const next = [fingerprint, ...current.filter((f) => f !== fingerprint)].slice(0, MAX_HIDE_ICONS);
    await storageSet({ [STORAGE_KEYS.HIDE_ICONS]: next }, area);
    return next;
  }

  async function forgetHideIcon(fingerprint, area) {
    const current = await getHideIcons(area);
    if (!current.includes(fingerprint)) return current;
    const next = current.filter((f) => f !== fingerprint);
    await storageSet({ [STORAGE_KEYS.HIDE_ICONS]: next }, area);
    return next;
  }

  const MAX_SUBSCRIPTIONS = 5000;

  /** The imported subscription list: { importedAt, channels: [{ name, handle, url }] }. */
  async function getSubscriptions(area) {
    const res = await storageGet([STORAGE_KEYS.SUBSCRIPTIONS], area);
    const data = res[STORAGE_KEYS.SUBSCRIPTIONS];
    if (!data || !Array.isArray(data.channels)) return { importedAt: 0, channels: [] };
    return { importedAt: Number(data.importedAt) || 0, channels: data.channels };
  }

  async function saveSubscriptions(channels, area) {
    const seen = new Set();
    const clean = [];
    for (const c of Array.isArray(channels) ? channels : []) {
      const name = c && typeof c.name === 'string' ? c.name.trim() : '';
      const handle = c && typeof c.handle === 'string' ? c.handle.trim() : '';
      const url = c && typeof c.url === 'string' ? c.url.trim() : '';
      const key = (handle || url || name).toLowerCase();
      if (!name && !handle) continue;
      if (seen.has(key)) continue;
      seen.add(key);
      clean.push({ name: name || handle, handle, url });
    }
    clean.sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }));
    const data = { importedAt: Date.now(), channels: clean.slice(0, MAX_SUBSCRIPTIONS) };
    await storageSet({ [STORAGE_KEYS.SUBSCRIPTIONS]: data }, area);
    return data;
  }

  async function getAllState(area) {
    const [settings, filters, hiddenVideos, whitelist, ruleStats] = await Promise.all([
      getSettings(area),
      getFilters(area),
      getHiddenVideos(area),
      getWhitelist(area),
      getRuleStats(area)
    ]);
    return { settings, filters, hiddenVideos, whitelist, ruleStats };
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
    getRuleStats,
    removeRuleStats,
    recordRuleHits,
    clearRuleStats,
    getWhitelist,
    getWhitelistEntries,
    parseVideoIds,
    whitelistVideo,
    unwhitelistVideo,
    clearWhitelist,
    getHideIcons,
    rememberHideIcon,
    forgetHideIcon,
    getSubscriptions,
    saveSubscriptions,
    normalizeSettings,
    getAllState
  };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = exported;
    // Internals exposed for unit tests only.
    module.exports._internals = { splitForSync, SYNC_ITEM_BYTE_BUDGET };
  }
  root.YTAutoHide = Object.assign(root.YTAutoHide || {}, exported);
})(typeof globalThis !== 'undefined' ? globalThis : this);
