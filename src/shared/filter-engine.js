(function (root) {
  'use strict';

  const parser =
    typeof module !== 'undefined' && module.exports
      ? require('./parser.js')
      : root.YTAutoHide;

  function getChannelCandidates(video) {
    const candidates = new Set();
    const rawValues = [
      video.channelName,
      video.channelHandle,
      parser.extractHandleFromUrl(video.channelUrl)
    ];
    for (const raw of rawValues) {
      if (!raw) continue;
      const text = parser.normalizeText(raw);
      const stripped = parser.normalizeChannelValue(raw);
      if (text) candidates.add(text);
      if (stripped) candidates.add(stripped);
    }
    return Array.from(candidates);
  }

  function hasActiveChannelRule(channelRule) {
    return Boolean(
      channelRule &&
        channelRule.mode &&
        channelRule.mode !== 'any' &&
        Array.isArray(channelRule.values) &&
        channelRule.values.some((v) => String(v).trim().length > 0)
    );
  }

  function hasActiveTitleConditions(titleConditions) {
    return (
      Array.isArray(titleConditions) &&
      titleConditions.some((c) => c && c.mode && c.mode !== 'any' && String(c.value || '').trim().length > 0)
    );
  }

  function hasActiveLengthRule(lengthRule) {
    if (!lengthRule || !lengthRule.mode || lengthRule.mode === 'any') return false;
    if (lengthRule.mode === 'is_short' || lengthRule.mode === 'is_live') return true;
    if (lengthRule.mode === 'lt') return lengthRule.maxSeconds !== null && lengthRule.maxSeconds !== undefined;
    if (lengthRule.mode === 'gt') return lengthRule.minSeconds !== null && lengthRule.minSeconds !== undefined;
    if (lengthRule.mode === 'between') {
      return (
        lengthRule.minSeconds !== null &&
        lengthRule.minSeconds !== undefined &&
        lengthRule.maxSeconds !== null &&
        lengthRule.maxSeconds !== undefined
      );
    }
    return false;
  }

  function hasActiveStatusRule(statusRule) {
    if (!statusRule) return false;
    return Boolean(
      (statusRule.watched && statusRule.watched !== 'any') ||
        (statusRule.membersOnly && statusRule.membersOnly !== 'any') ||
        (statusRule.upcoming && statusRule.upcoming !== 'any')
    );
  }

  function isRuleConfigured(rule) {
    if (!rule) return false;
    return (
      hasActiveChannelRule(rule.channel) ||
      hasActiveTitleConditions(rule.titleConditions) ||
      hasActiveLengthRule(rule.length) ||
      hasActiveStatusRule(rule.status)
    );
  }

  function evaluateChannelRule(video, channelRule) {
    if (!hasActiveChannelRule(channelRule)) return true;

    const candidates = getChannelCandidates(video);
    if (candidates.length === 0) {
      return false;
    }

    const targets = channelRule.values
      .map((v) => String(v).trim())
      .filter(Boolean);

    const matchesExact = targets.some((target) => {
      const normRaw = parser.normalizeText(target);
      const normStripped = parser.normalizeChannelValue(target);
      return candidates.some((c) => c === normRaw || c === normStripped);
    });

    const matchesContains = targets.some((target) => {
      const normStripped = parser.normalizeChannelValue(target);
      return normStripped && candidates.some((c) => c.includes(normStripped));
    });

    switch (channelRule.mode) {
      case 'is':
        return matchesExact;
      case 'is_not':
        return !matchesExact;
      case 'contains':
        return matchesContains;
      case 'not_contains':
        return !matchesContains;
      default:
        return true;
    }
  }

  function evaluateTitleRule(video, titleConditions) {
    if (!hasActiveTitleConditions(titleConditions)) return true;
    const title = video.title || '';
    return titleConditions.every((cond) => {
      if (!cond || !cond.mode || cond.mode === 'any' || !String(cond.value || '').trim()) {
        return true;
      }
      return parser.matchTitleCondition(title, cond);
    });
  }

  function evaluateLengthRule(video, lengthRule) {
    if (!hasActiveLengthRule(lengthRule)) return true;

    if (lengthRule.mode === 'is_short') {
      return Boolean(video.isShort);
    }
    if (lengthRule.mode === 'is_live') {
      return Boolean(video.isLive);
    }

    // If it's a Short without an explicit duration badge and includeShorts is enabled,
    // treat as <= 60s when checking shorter-than filters.
    let duration = video.durationSeconds;
    if ((duration === null || duration === undefined) && video.isShort && lengthRule.includeShorts) {
      duration = 60;
    }
    if (duration === null || duration === undefined || !Number.isFinite(duration)) {
      return false;
    }

    if (lengthRule.mode === 'lt') {
      return duration < Number(lengthRule.maxSeconds);
    }
    if (lengthRule.mode === 'gt') {
      return duration > Number(lengthRule.minSeconds);
    }
    if (lengthRule.mode === 'between') {
      const min = Number(lengthRule.minSeconds);
      const max = Number(lengthRule.maxSeconds);
      const low = Math.min(min, max);
      const high = Math.max(min, max);
      return duration >= low && duration <= high;
    }
    return true;
  }

  function evaluateStatusRule(video, statusRule) {
    if (!hasActiveStatusRule(statusRule)) return true;

    const pct =
      video.watchedPercent !== undefined && video.watchedPercent !== null
        ? Number(video.watchedPercent)
        : null;

    if (statusRule.watched === 'watched_90') {
      if (pct === null || pct < 90) return false;
    } else if (statusRule.watched === 'watched_any') {
      if (pct === null || pct <= 0) return false;
    } else if (statusRule.watched === 'unwatched') {
      if (pct !== null && pct > 0) return false;
    }

    if (statusRule.membersOnly === 'only' && !video.isMembersOnly) return false;
    if (statusRule.membersOnly === 'exclude' && video.isMembersOnly) return false;

    if (statusRule.upcoming === 'only' && !video.isUpcoming) return false;
    if (statusRule.upcoming === 'exclude' && video.isUpcoming) return false;

    return true;
  }

  function summarizeRule(rule) {
    if (!rule) return '';
    const parts = [];

    if (hasActiveChannelRule(rule.channel)) {
      const modeLabels = {
        is: 'Channel is',
        is_not: 'Channel is not',
        contains: 'Channel contains',
        not_contains: 'Channel not contains'
      };
      parts.push(`${modeLabels[rule.channel.mode] || 'Channel'} ${rule.channel.values.join(', ')}`);
    }

    if (hasActiveTitleConditions(rule.titleConditions)) {
      const modeLabels = {
        contains: 'Title contains',
        not_contains: 'Title not contains',
        starts_with: 'Title starts with',
        ends_with: 'Title ends with',
        equals: 'Title is',
        regex: 'Title matches /'
      };
      for (const cond of rule.titleConditions) {
        if (!cond || !cond.value) continue;
        const label = modeLabels[cond.mode] || 'Title';
        const suffix = cond.mode === 'regex' ? '/' : '"';
        const prefix = cond.mode === 'regex' ? '' : '"';
        parts.push(`${label} ${prefix}${cond.value}${suffix}`);
      }
    }

    if (hasActiveLengthRule(rule.length)) {
      const l = rule.length;
      if (l.mode === 'is_short') {
        parts.push('YouTube Shorts');
      } else if (l.mode === 'is_live') {
        parts.push('Livestream / Premiere');
      } else if (l.mode === 'lt') {
        parts.push(`Length < ${parser.formatDuration(l.maxSeconds)}`);
      } else if (l.mode === 'gt') {
        parts.push(`Length > ${parser.formatDuration(l.minSeconds)}`);
      } else if (l.mode === 'between') {
        parts.push(
          `Length ${parser.formatDuration(l.minSeconds)}–${parser.formatDuration(l.maxSeconds)}`
        );
      }
    }

    if (hasActiveStatusRule(rule.status)) {
      const st = rule.status;
      if (st.watched === 'watched_90') parts.push('Watched (≥ 90%)');
      else if (st.watched === 'watched_any') parts.push('Started watching');
      else if (st.watched === 'unwatched') parts.push('Unwatched');

      if (st.membersOnly === 'only') parts.push('Members-only');
      else if (st.membersOnly === 'exclude') parts.push('Not members-only');

      if (st.upcoming === 'only') parts.push('Upcoming / Premiere');
      else if (st.upcoming === 'exclude') parts.push('Not upcoming');
    }

    return parts.join(' AND ') || 'Empty rule';
  }

  function evaluateRule(video, rule) {
    if (!rule || !rule.enabled || !isRuleConfigured(rule)) {
      return { matched: false, reason: '' };
    }
    const channelOk = evaluateChannelRule(video, rule.channel);
    if (!channelOk) return { matched: false, reason: '' };

    const titleOk = evaluateTitleRule(video, rule.titleConditions);
    if (!titleOk) return { matched: false, reason: '' };

    const lengthOk = evaluateLengthRule(video, rule.length);
    if (!lengthOk) return { matched: false, reason: '' };

    const statusOk = evaluateStatusRule(video, rule.status);
    if (!statusOk) return { matched: false, reason: '' };

    const summary = summarizeRule(rule);
    const label = rule.name && rule.name.trim() ? `${rule.name.trim()} (${summary})` : summary;
    return { matched: true, reason: label };
  }

  function evaluateVideo(video, rules = [], options = {}) {
    const whitelistedIds = options.whitelistedIds || new Set();
    const hiddenIds = options.hiddenIds || new Set();
    const rehideStored = options.rehideStored !== undefined ? Boolean(options.rehideStored) : true;

    if (video.videoId && whitelistedIds.has(video.videoId)) {
      return { action: 'keep', whitelisted: true, reason: 'Restored by user' };
    }

    // Evaluate explicit "Always Keep" (exception) rules before stored history and hide rules.
    for (const rule of rules) {
      if (!rule || rule.action !== 'keep') continue;
      const res = evaluateRule(video, rule);
      if (res.matched) {
        return {
          action: 'keep',
          keptByRule: true,
          rule,
          reason: `Always keep: ${res.reason}`
        };
      }
    }

    if (rehideStored && video.videoId && hiddenIds.has(video.videoId)) {
      return {
        action: 'hide',
        fromHistory: true,
        rule: null,
        reason: 'Previously hidden'
      };
    }

    for (const rule of rules) {
      if (rule && rule.action === 'keep') continue;
      const res = evaluateRule(video, rule);
      if (res.matched) {
        return {
          action: 'hide',
          fromHistory: false,
          rule,
          reason: res.reason
        };
      }
    }

    return { action: 'keep', reason: '' };
  }

  function previewRuleMatches(rule, videos = []) {
    if (!rule || !isRuleConfigured(rule)) {
      return { configured: false, total: videos.length, matches: [] };
    }
    const testableRule = { ...rule, enabled: true };
    const matches = [];
    for (const video of videos) {
      if (!video) continue;
      const res = evaluateRule(video, testableRule);
      if (res.matched) {
        matches.push(video);
      }
    }
    return { configured: true, total: videos.length, matches };
  }

  const exported = {
    hasActiveChannelRule,
    hasActiveTitleConditions,
    hasActiveLengthRule,
    hasActiveStatusRule,
    isRuleConfigured,
    evaluateChannelRule,
    evaluateTitleRule,
    evaluateLengthRule,
    evaluateStatusRule,
    evaluateRule,
    evaluateVideo,
    previewRuleMatches,
    summarizeRule
  };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = exported;
  }
  root.YTAutoHide = Object.assign(root.YTAutoHide || {}, exported);
})(typeof globalThis !== 'undefined' ? globalThis : this);
