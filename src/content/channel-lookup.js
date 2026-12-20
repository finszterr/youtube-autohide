(function (root) {
  'use strict';

  /**
   * Shorts cards on the Subscriptions feed show no channel. This looks the channel up through
   * YouTube's public oEmbed endpoint (same origin, no extra permission) and remembers the
   * answer, so each Short is asked about once.
   */

  const isNode = typeof module !== 'undefined' && module.exports;
  const parser = isNode ? require('../shared/parser.js') : root.YTAutoHide;

  const CACHE_KEY = 'ytah_channel_cache';
  const CACHE_LIMIT = 3000;
  const MAX_CONCURRENT = 3;
  const RETRY_FAILED_AFTER_MS = 10 * 60 * 1000;

  function createChannelLookup(options = {}) {
    const fetchImpl = options.fetch || (typeof fetch !== 'undefined' ? fetch.bind(root) : null);
    const store = options.storage || null; // { get(keys), set(obj) } like chrome.storage.local
    const now = options.now || (() => Date.now());

    const cache = new Map(); // videoId -> { channelName, channelHandle, channelUrl, at }
    const failedAt = new Map(); // videoId -> timestamp (not persisted)
    const inFlight = new Map(); // videoId -> Promise
    const queue = [];
    let running = 0;
    let loaded = null;
    let saveTimer = null;

    function load() {
      if (loaded) return loaded;
      loaded = (async () => {
        if (!store) return;
        try {
          const res = await store.get([CACHE_KEY]);
          const saved = res && res[CACHE_KEY];
          if (saved && typeof saved === 'object') {
            for (const [id, entry] of Object.entries(saved)) {
              if (entry && entry.channelName) cache.set(id, entry);
            }
          }
        } catch (_) {
          // cache is an optimisation only
        }
      })();
      return loaded;
    }

    function scheduleSave() {
      if (!store || saveTimer) return;
      saveTimer = setTimeout(async () => {
        saveTimer = null;
        const entries = Array.from(cache.entries())
          .sort((a, b) => (b[1].at || 0) - (a[1].at || 0))
          .slice(0, CACHE_LIMIT);
        try {
          await store.set({ [CACHE_KEY]: Object.fromEntries(entries) });
        } catch (_) {
          // ignore (e.g. extension reloaded)
        }
      }, 1000);
    }

    /** Cached channel for a video, or null. Never starts a request. */
    function getCached(videoId) {
      return cache.get(videoId) || null;
    }

    /** True while a lookup for this video is queued or running. */
    function isPending(videoId) {
      return inFlight.has(videoId);
    }

    /** True when an earlier lookup failed recently (do not wait for it again). */
    function hasFailed(videoId) {
      const at = failedAt.get(videoId);
      return Boolean(at && now() - at < RETRY_FAILED_AFTER_MS);
    }

    async function fetchChannel(videoId) {
      if (!fetchImpl) return null;
      const target = encodeURIComponent(`https://www.youtube.com/shorts/${videoId}`);
      const resp = await fetchImpl(`https://www.youtube.com/oembed?url=${target}&format=json`, {
        credentials: 'omit'
      });
      if (!resp || !resp.ok) return null;
      const data = await resp.json();
      if (!data || !data.author_name) return null;
      const channelUrl = String(data.author_url || '');
      return {
        channelName: String(data.author_name),
        channelHandle: parser.extractHandleFromUrl(channelUrl),
        channelUrl
      };
    }

    function pump() {
      while (running < MAX_CONCURRENT && queue.length > 0) {
        const job = queue.shift();
        running += 1;
        fetchChannel(job.videoId)
          .catch(() => null)
          .then((info) => {
            if (info) {
              const entry = { ...info, at: now() };
              cache.set(job.videoId, entry);
              failedAt.delete(job.videoId);
              scheduleSave();
              job.resolve(entry);
            } else {
              failedAt.set(job.videoId, now());
              job.resolve(null);
            }
          })
          .finally(() => {
            running -= 1;
            pump();
          });
      }
    }

    /** Looks up a video's channel; resolves to the cached entry or null on failure. */
    function lookup(videoId) {
      if (!videoId) return Promise.resolve(null);
      if (cache.has(videoId)) return Promise.resolve(cache.get(videoId));
      if (inFlight.has(videoId)) return inFlight.get(videoId);
      if (hasFailed(videoId)) return Promise.resolve(null);
      const promise = load()
        .then(() => {
          if (cache.has(videoId)) return cache.get(videoId);
          return new Promise((resolve) => {
            queue.push({ videoId, resolve });
            pump();
          });
        })
        .finally(() => inFlight.delete(videoId));
      inFlight.set(videoId, promise);
      return promise;
    }

    return { load, lookup, getCached, isPending, hasFailed };
  }

  const exported = { createChannelLookup, CHANNEL_CACHE_KEY: CACHE_KEY };

  if (isNode) {
    module.exports = exported;
  }
  root.YTAutoHide = Object.assign(root.YTAutoHide || {}, exported);
})(typeof globalThis !== 'undefined' ? globalThis : this);
