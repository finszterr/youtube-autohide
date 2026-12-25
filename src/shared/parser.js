(function (root) {
  'use strict';

  const LIVE_ONLY_KEYWORDS = /^(live|live now|streamed|élő|élőben)$/i;
  const UPCOMING_KEYWORDS = /^(upcoming|premiere|premiering|scheduled|hamarosan|premier)$/i;
  const LIVE_KEYWORDS = /^(live|live now|premiere|premiering|upcoming|streamed|élő|élőben|hamarosan|premier)$/i;

  function isUpcomingIndicator(text) {
    if (!text || typeof text !== 'string') return false;
    const cleaned = text.trim();
    if (!cleaned) return false;
    return UPCOMING_KEYWORDS.test(cleaned);
  }

  function isStrictLiveIndicator(text) {
    if (!text || typeof text !== 'string') return false;
    const cleaned = text.trim();
    if (!cleaned || isUpcomingIndicator(cleaned)) return false;
    return LIVE_ONLY_KEYWORDS.test(cleaned);
  }

  function isLiveIndicator(text) {
    if (!text || typeof text !== 'string') return false;
    const cleaned = text.trim();
    if (!cleaned) return false;
    return LIVE_KEYWORDS.test(cleaned);
  }

  /**
   * Parses duration text such as "12:34", "1:02:03", "45s", "5m 30s", or "90".
   * Returns total seconds, or null if text cannot be parsed as a numeric duration.
   */
  function parseDurationSeconds(input) {
    if (input === null || input === undefined) return null;
    if (typeof input === 'number') {
      return Number.isFinite(input) && input >= 0 ? Math.floor(input) : null;
    }
    if (typeof input !== 'string') return null;

    const text = input.trim();
    if (!text || isLiveIndicator(text) || /^shorts?$/i.test(text)) {
      return null;
    }

    // Clock format: SS (only when explicitly colon-separated) or MM:SS / HH:MM:SS / DD:HH:MM:SS
    if (/^\d+(:\d{1,2}){1,3}$/.test(text)) {
      const parts = text.split(':').map((n) => parseInt(n, 10));
      if (parts.some((n) => Number.isNaN(n) || n < 0)) return null;
      if (parts.length === 2) {
        return parts[0] * 60 + parts[1];
      }
      if (parts.length === 3) {
        return parts[0] * 3600 + parts[1] * 60 + parts[2];
      }
      if (parts.length === 4) {
        return parts[0] * 86400 + parts[1] * 3600 + parts[2] * 60 + parts[3];
      }
    }

    // Unit format: "1h 2m 3s", "5m", "90s"
    const unitRegex = /^(?:(\d+)\s*h)?\s*(?:(\d+)\s*m)?\s*(?:(\d+)\s*s)?$/i;
    const unitMatch = text.match(unitRegex);
    if (unitMatch && (unitMatch[1] || unitMatch[2] || unitMatch[3])) {
      const h = parseInt(unitMatch[1] || '0', 10);
      const m = parseInt(unitMatch[2] || '0', 10);
      const s = parseInt(unitMatch[3] || '0', 10);
      return h * 3600 + m * 60 + s;
    }

    // Plain integer string (interpreted as seconds)
    if (/^\d+$/.test(text)) {
      return parseInt(text, 10);
    }

    return null;
  }

  function formatDuration(totalSeconds) {
    if (totalSeconds === null || totalSeconds === undefined || !Number.isFinite(totalSeconds)) {
      return '';
    }
    const s = Math.max(0, Math.floor(totalSeconds));
    const hours = Math.floor(s / 3600);
    const minutes = Math.floor((s % 3600) / 60);
    const seconds = s % 60;
    const pad = (n) => String(n).padStart(2, '0');
    if (hours > 0) {
      return `${hours}:${pad(minutes)}:${pad(seconds)}`;
    }
    return `${minutes}:${pad(seconds)}`;
  }

  function extractVideoId(urlOrPath) {
    if (!urlOrPath || typeof urlOrPath !== 'string') return '';
    const trimmed = urlOrPath.trim();
    if (!trimmed) return '';

    // Raw 11-char ID check fallback only when it looks like a URL-free ID? Better parse URLs cleanly.
    try {
      const url = new URL(trimmed, 'https://www.youtube.com');
      const vParam = url.searchParams.get('v');
      if (vParam) return vParam;

      const shortsMatch = url.pathname.match(/^\/shorts\/([A-Za-z0-9_-]+)/);
      if (shortsMatch) return shortsMatch[1];

      const liveMatch = url.pathname.match(/^\/live\/([A-Za-z0-9_-]+)/);
      if (liveMatch) return liveMatch[1];

      if (url.hostname === 'youtu.be') {
        const id = url.pathname.replace(/^\/+/, '').split('/')[0];
        if (id) return id;
      }
    } catch (_) {
      // Fallback regex if malformed
      const m = trimmed.match(/(?:v=|\/shorts\/|\/live\/|youtu\.be\/)([A-Za-z0-9_-]{6,})/);
      if (m) return m[1];
    }
    return '';
  }

  // Invisible characters YouTube sometimes embeds in titles/names (zero-width, soft hyphen, BOM).
  const INVISIBLE_CHARS = /[\u00AD\u200B-\u200D\u2060\uFEFF]/g;

  /**
   * Canonicalizes text for comparison: Unicode NFC (so "é" typed as one code point equals
   * "e" + combining accent), strips invisible characters and collapses all whitespace
   * (including non-breaking spaces) to single spaces. Case is preserved.
   */
  function canonicalizeText(str) {
    if (!str || typeof str !== 'string') return '';
    const composed = typeof str.normalize === 'function' ? str.normalize('NFC') : str;
    return composed.replace(INVISIBLE_CHARS, '').replace(/\s+/g, ' ').trim();
  }

  function normalizeText(str) {
    return canonicalizeText(str).toLowerCase();
  }

  function normalizeChannelValue(str) {
    return normalizeText(str).replace(/^@/, '');
  }

  function extractHandleFromUrl(urlOrPath) {
    if (!urlOrPath || typeof urlOrPath !== 'string') return '';
    try {
      const url = new URL(urlOrPath, 'https://www.youtube.com');
      const match = url.pathname.match(/^\/(@[^/?#]+)/);
      if (match) return decodeURIComponent(match[1]);
    } catch (_) {
      const match = urlOrPath.match(/\/(@[^/?#]+)/);
      if (match) return match[1];
    }
    return '';
  }

  function splitChannelInput(rawInput) {
    if (Array.isArray(rawInput)) {
      return rawInput.map((v) => String(v).trim()).filter(Boolean);
    }
    if (!rawInput || typeof rawInput !== 'string') return [];
    const seen = new Set();
    const result = [];
    for (const part of rawInput.split(/[,\n]+/)) {
      const trimmed = part.trim();
      if (!trimmed) continue;
      const key = normalizeChannelValue(trimmed);
      if (!key || seen.has(key)) continue;
      seen.add(key);
      result.push(trimmed);
    }
    return result;
  }

  function matchTitleCondition(title, condition) {
    if (!condition || !condition.value) return true;
    const rawTitle = canonicalizeText(typeof title === 'string' ? title : '');
    const rawPattern =
      condition.mode === 'regex' ? String(condition.value) : canonicalizeText(String(condition.value));
    const caseSensitive = Boolean(condition.caseSensitive);

    const hay = caseSensitive ? rawTitle : rawTitle.toLowerCase();
    const needle = caseSensitive ? rawPattern : rawPattern.toLowerCase();

    switch (condition.mode) {
      case 'contains':
        return hay.includes(needle);
      case 'not_contains':
        return !hay.includes(needle);
      case 'starts_with':
        return hay.startsWith(needle);
      case 'ends_with':
        return hay.endsWith(needle);
      case 'equals':
        return hay.trim() === needle.trim();
      case 'regex': {
        try {
          const flags = caseSensitive ? '' : 'i';
          const re = new RegExp(rawPattern, flags);
          return re.test(rawTitle);
        } catch (_) {
          return false;
        }
      }
      default:
        return true;
    }
  }

  // ---- View count ("1.2K views", "1,2 E megtekintés", "12.345 Aufrufe", "No views") ----

  const VIEW_WORDS = '(?:views?|megtekintés(?:ek)?|aufrufe?|vues?|visualizaciones|visualizzazioni|wyświetle(?:ń|nia|nie))';
  const NO_VIEWS_RE = /^(no views|nincs megtekintés|keine aufrufe|aucune vue)$/i;
  // Longest suffixes first so "Mrd" wins over "M".
  const VIEW_SUFFIXES = [
    ['mrd', 1e9], ['milliárd', 1e9], ['md', 1e9], ['b', 1e9],
    ['millió', 1e6], ['mio', 1e6], ['m', 1e6],
    ['ezer', 1e3], ['tsd', 1e3], ['k', 1e3], ['e', 1e3]
  ];
  const VIEW_COUNT_RE = new RegExp(
    `(\\d[\\d.,\\s\\u00a0\\u202f]*?)\\s*(${VIEW_SUFFIXES.map(([s]) => s).join('|')})?\\.?\\s*(?:de\\s+)?${VIEW_WORDS}(?![\\p{L}])`,
    'iu'
  );

  /**
   * Parses a view-count label into a number. Returns null when the text holds no view count
   * (live "watching" counters are deliberately not treated as views).
   */
  function parseViewCount(input) {
    if (typeof input !== 'string') return null;
    const text = canonicalizeText(input);
    if (!text) return null;
    if (NO_VIEWS_RE.test(text)) return 0;
    const match = text.match(VIEW_COUNT_RE);
    if (!match) return null;
    const rawNumber = match[1].replace(/[\s\u00a0\u202f]/g, '');
    const suffix = (match[2] || '').toLowerCase();
    const multiplier = suffix ? (VIEW_SUFFIXES.find(([s]) => s === suffix) || [, 1])[1] : 1;

    let value;
    if (multiplier > 1) {
      // With a suffix the separator is a decimal mark: "1.2K", "1,2 E".
      value = parseFloat(rawNumber.replace(',', '.'));
    } else {
      // Without one, "." and "," are thousands separators: "1,234", "12.345".
      value = parseInt(rawNumber.replace(/[.,]/g, ''), 10);
    }
    if (!Number.isFinite(value)) return null;
    return Math.round(value * multiplier);
  }

  // ---- Upload age ("3 days ago", "3 napja", "2 órával ezelőtt", "vor 3 Tagen") ----

  const MINUTE = 60;
  const HOUR = 3600;
  const DAY = 86400;
  const AGE_UNITS = [
    // English
    [/^(?:second|sec)s?$/i, 1],
    [/^(?:minute|min)s?$/i, MINUTE],
    [/^hours?$/i, HOUR],
    [/^days?$/i, DAY],
    [/^weeks?$/i, 7 * DAY],
    [/^months?$/i, 30 * DAY],
    [/^years?$/i, 365 * DAY],
    // Hungarian (stems: "másodperce", "perce", "órája", "napja", "hete", "hónapja", "éve" and the "…val ezelőtt" forms)
    [/^másodperc/i, 1],
    [/^perc/i, MINUTE],
    [/^ór[aá]/i, HOUR],
    [/^nap/i, DAY],
    [/^h[eé]t/i, 7 * DAY],
    [/^hónap/i, 30 * DAY],
    [/^év/i, 365 * DAY],
    // German
    [/^sekunden?$/i, 1],
    [/^minuten?$/i, MINUTE],
    [/^stunden?$/i, HOUR],
    [/^tag(?:en)?$/i, DAY],
    [/^wochen?$/i, 7 * DAY],
    [/^monat(?:en)?$/i, 30 * DAY],
    [/^jahr(?:en)?$/i, 365 * DAY]
  ];
  const AGE_PATTERNS = [
    /(\d+)\s*([\p{L}]+)\s+ago\b/iu, // English: "3 days ago", "Streamed 2 hours ago"
    /\bvor\s+(\d+)\s*([\p{L}]+)/iu, // German: "vor 3 Tagen"
    // Hungarian: only the "ago" forms ("3 napja", "2 órával ezelőtt"), so "5 perc fizika" is not an age.
    /(\d+)\s*(másodperce|perce|órája|napja|hete|hónapja|éve|(?:másodperc|perc|ór[aá]|nap|h[eé]t|hónap|év)\p{L}*\s+ezelőtt)(?![\p{L}])/iu
  ];

  /**
   * Finds a relative upload time ("3 days ago") anywhere in the text.
   * Returns `{ seconds, text }` with the matched words, or null.
   */
  function findUploadAge(input) {
    if (typeof input !== 'string') return null;
    const text = canonicalizeText(input);
    if (!text) return null;
    for (const pattern of AGE_PATTERNS) {
      const match = text.match(pattern);
      if (!match) continue;
      const amount = parseInt(match[1], 10);
      const unitWord = match[2];
      const unit = AGE_UNITS.find(([re]) => re.test(unitWord));
      if (unit && Number.isFinite(amount)) return { seconds: amount * unit[1], text: match[0].trim() };
    }
    return null;
  }

  /** Parses a relative upload time into seconds ago, or null if the text has none. */
  function parseUploadAgeSeconds(input) {
    const found = findUploadAge(input);
    return found ? found.seconds : null;
  }

  /**
   * Which kind of YouTube page a path is: 'subscriptions', 'home', 'search', 'watch',
   * 'channel', or null for pages the extension does not handle.
   */
  function getPageType(pathname) {
    if (typeof pathname !== 'string') return null;
    const path = pathname.replace(/\/+$/, '') || '/';
    if (path === '/feed/subscriptions' || path.startsWith('/feed/subscriptions/')) return 'subscriptions';
    if (path === '/') return 'home';
    if (path === '/results') return 'search';
    if (path === '/watch') return 'watch';
    if (/^\/(@[^/]+|channel\/[^/]+|c\/[^/]+|user\/[^/]+)(\/(featured|videos|shorts|streams|search))?$/.test(path)) {
      return 'channel';
    }
    return null;
  }

  function formatCompactNumber(n) {
    if (!Number.isFinite(n)) return '';
    if (n < 1e3) return String(n);
    const thousands = +(n / 1e3).toFixed(1);
    if (thousands < 1e3) return `${thousands}K`;
    // Rounding can reach the next unit: 999,999 is "1M", not "1000K".
    const millions = +(n / 1e6).toFixed(1);
    if (millions < 1e3) return `${millions}M`;
    return `${+(n / 1e9).toFixed(1)}B`;
  }

  /**
   * Like formatCompactNumber, but never rounds: "1.25M", or all digits when a short form would
   * lose some. For input fields, whose text is parsed back and saved.
   */
  function formatExactCount(n) {
    if (!Number.isFinite(n)) return '';
    for (const [unit, suffix] of [[1e9, 'B'], [1e6, 'M'], [1e3, 'K']]) {
      if (n >= unit && n % (unit / 100) === 0) return `${n / unit}${suffix}`;
    }
    return String(n);
  }

  const exported = {
    parseViewCount,
    parseUploadAgeSeconds,
    findUploadAge,
    getPageType,
    formatCompactNumber,
    formatExactCount,
    isUpcomingIndicator,
    isStrictLiveIndicator,
    isLiveIndicator,
    parseDurationSeconds,
    formatDuration,
    extractVideoId,
    canonicalizeText,
    normalizeText,
    normalizeChannelValue,
    extractHandleFromUrl,
    splitChannelInput,
    matchTitleCondition
  };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = exported;
  }
  root.YTAutoHide = Object.assign(root.YTAutoHide || {}, exported);
})(typeof globalThis !== 'undefined' ? globalThis : this);
