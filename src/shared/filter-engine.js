(function (root) {
  'use strict';

  const isNode = typeof module !== 'undefined' && module.exports;
  const parser = isNode ? require('./parser.js') : root.YTAutoHide;
  const constants = isNode ? require('./constants.js') : root.YTAutoHide;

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
      (statusRule.watched && statusRule.watched !== 'any' && statusRule.watched !== '') ||
        (statusRule.membersOnly && statusRule.membersOnly !== 'any') ||
        (statusRule.upcoming && statusRule.upcoming !== 'any')
    );
  }

  function isPositiveNumber(n) {
    return n !== null && n !== undefined && n !== '' && Number.isFinite(Number(n)) && Number(n) >= 0;
  }

  function hasActiveAgeRule(ageRule) {
    return Boolean(
      ageRule &&
        (ageRule.mode === 'newer' || ageRule.mode === 'older') &&
        isPositiveNumber(ageRule.amount) &&
        constants.AGE_UNIT_SECONDS[ageRule.unit]
    );
  }

  function hasActiveViewsRule(viewsRule) {
    return Boolean(
      viewsRule && (viewsRule.mode === 'lt' || viewsRule.mode === 'gt') && isPositiveNumber(viewsRule.value)
    );
  }

  function hasActiveSchedule(schedule) {
    return Boolean(schedule && schedule.enabled && parseClock(schedule.start) !== null && parseClock(schedule.end) !== null);
  }

  /** Conditions only: a schedule on its own does not make a rule match anything. */
  function isRuleConfigured(rule) {
    if (!rule) return false;
    return (
      hasActiveChannelRule(rule.channel) ||
      hasActiveTitleConditions(rule.titleConditions) ||
      hasActiveLengthRule(rule.length) ||
      hasActiveStatusRule(rule.status) ||
      hasActiveAgeRule(rule.age) ||
      hasActiveViewsRule(rule.views)
    );
  }

  function parseClock(text) {
    const m = typeof text === 'string' && text.match(/^(\d{1,2}):(\d{2})$/);
    if (!m) return null;
    const h = parseInt(m[1], 10);
    const min = parseInt(m[2], 10);
    if (h > 23 || min > 59) return null;
    return h * 60 + min;
  }

  /**
   * Whether a rule's schedule allows it to run at `now`. A window whose end is earlier than its
   * start runs past midnight (e.g. 22:00–02:00); the part after midnight belongs to the day the
   * window started. No days selected means every day.
   */
  function isScheduleActive(schedule, now = new Date()) {
    if (!hasActiveSchedule(schedule)) return true;
    const start = parseClock(schedule.start);
    const end = parseClock(schedule.end);
    const days = Array.isArray(schedule.days) && schedule.days.length > 0 ? schedule.days.map(Number) : null;
    const dayOk = (d) => !days || days.includes(d);
    const today = now.getDay();
    const yesterday = (today + 6) % 7;
    const minutes = now.getHours() * 60 + now.getMinutes();

    if (start === end) return dayOk(today); // whole day
    if (start < end) return dayOk(today) && minutes >= start && minutes < end;
    return (dayOk(today) && minutes >= start) || (dayOk(yesterday) && minutes < end);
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

    const threshold = Number.isFinite(Number(statusRule.watchedPercent)) ? Number(statusRule.watchedPercent) : 90;
    if (statusRule.watched === 'watched_90') {
      if (pct === null || pct < 90) return false;
    } else if (statusRule.watched === 'watched_gte') {
      if (pct === null || pct < threshold) return false;
    } else if (statusRule.watched === 'watched_lt') {
      // No progress bar means not started, which is below any threshold.
      if ((pct === null ? 0 : pct) >= threshold) return false;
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

  function evaluateAgeRule(video, ageRule) {
    if (!hasActiveAgeRule(ageRule)) return true;
    const age = video.uploadAgeSeconds;
    if (age === null || age === undefined || !Number.isFinite(age)) return false;
    const limit = Number(ageRule.amount) * constants.AGE_UNIT_SECONDS[ageRule.unit];
    return ageRule.mode === 'newer' ? age < limit : age > limit;
  }

  function evaluateViewsRule(video, viewsRule) {
    if (!hasActiveViewsRule(viewsRule)) return true;
    const views = video.viewCount;
    if (views === null || views === undefined || !Number.isFinite(views)) return false;
    return viewsRule.mode === 'lt' ? views < Number(viewsRule.value) : views > Number(viewsRule.value);
  }

  const DAY_NAMES = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

  function summarizeSchedule(schedule) {
    if (!hasActiveSchedule(schedule)) return '';
    const days = Array.isArray(schedule.days) ? schedule.days.map(Number).sort() : [];
    let dayText = 'Every day';
    if (days.length > 0 && days.length < 7) {
      const key = days.join(',');
      if (key === '1,2,3,4,5') dayText = 'Mon–Fri';
      else if (key === '0,6') dayText = 'Weekends';
      else dayText = [...days.filter((d) => d !== 0), ...days.filter((d) => d === 0)].map((d) => DAY_NAMES[d]).join(', ');
    }
    const timeText = schedule.start === schedule.end ? 'all day' : `${schedule.start}–${schedule.end}`;
    return `${dayText} ${timeText}`;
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
      else if (st.watched === 'watched_gte') parts.push(`Watched ≥ ${st.watchedPercent}%`);
      else if (st.watched === 'watched_lt') parts.push(`Watched < ${st.watchedPercent}%`);
      else if (st.watched === 'watched_any') parts.push('Started watching');
      else if (st.watched === 'unwatched') parts.push('Unwatched');

      if (st.membersOnly === 'only') parts.push('Members-only');
      else if (st.membersOnly === 'exclude') parts.push('Not members-only');

      if (st.upcoming === 'only') parts.push('Upcoming / Premiere');
      else if (st.upcoming === 'exclude') parts.push('Not upcoming');
    }

    if (hasActiveAgeRule(rule.age)) {
      const a = rule.age;
      const unit = Number(a.amount) === 1 ? a.unit.replace(/s$/, '') : a.unit;
      parts.push(`${a.mode === 'newer' ? 'Uploaded within' : 'Older than'} ${a.amount} ${unit}`);
    }

    if (hasActiveViewsRule(rule.views)) {
      parts.push(`Views ${rule.views.mode === 'lt' ? '<' : '>'} ${parser.formatCompactNumber(Number(rule.views.value))}`);
    }

    return parts.join(' AND ') || 'Empty rule';
  }

  /** A rule with no pages listed applies everywhere; otherwise only on the listed pages. */
  function appliesOnPage(rule, pageType) {
    if (!pageType || !rule || !Array.isArray(rule.pages) || rule.pages.length === 0) return true;
    return rule.pages.includes(pageType);
  }

  /**
   * A rule tied to no profile always runs; one tied to profiles runs only while one of them is
   * the active profile (so with no profile active, only the untied rules run).
   */
  function appliesInProfile(rule, activeProfile) {
    if (!rule || !Array.isArray(rule.profiles) || rule.profiles.length === 0) return true;
    return Boolean(activeProfile) && rule.profiles.includes(activeProfile);
  }

  function evaluateRule(video, rule, options = {}) {
    if (!rule || !rule.enabled || !isRuleConfigured(rule)) {
      return { matched: false, reason: '' };
    }
    if (!options.ignoreSchedule && !isScheduleActive(rule.schedule, options.now || new Date())) {
      return { matched: false, reason: '' };
    }
    if (!appliesOnPage(rule, options.pageType)) {
      return { matched: false, reason: '' };
    }
    if (!options.ignoreProfile && !appliesInProfile(rule, options.profile)) {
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

    if (!evaluateAgeRule(video, rule.age)) return { matched: false, reason: '' };
    if (!evaluateViewsRule(video, rule.views)) return { matched: false, reason: '' };

    const summary = summarizeRule(rule);
    const label = rule.name && rule.name.trim() ? `${rule.name.trim()} (${summary})` : summary;
    return { matched: true, reason: label };
  }

  function evaluateVideo(video, rules = [], options = {}) {
    const whitelistedIds = options.whitelistedIds || new Set();
    const hiddenIds = options.hiddenIds || new Set();
    const rehideStored = options.rehideStored !== undefined ? Boolean(options.rehideStored) : true;
    const ruleOptions = { now: options.now, pageType: options.pageType, profile: options.profile || '' };

    if (video.videoId && whitelistedIds.has(video.videoId)) {
      return { action: 'keep', whitelisted: true, reason: 'Restored by user' };
    }

    // Evaluate explicit "Always Keep" (exception) rules before stored history and hide rules.
    for (const rule of rules) {
      if (!rule || rule.action !== 'keep') continue;
      const res = evaluateRule(video, rule, ruleOptions);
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
      const res = evaluateRule(video, rule, ruleOptions);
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
      const res = evaluateRule(video, testableRule, { ignoreSchedule: true, ignoreProfile: true });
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
    hasActiveAgeRule,
    hasActiveViewsRule,
    hasActiveSchedule,
    isScheduleActive,
    summarizeSchedule,
    appliesOnPage,
    appliesInProfile,
    isRuleConfigured,
    evaluateChannelRule,
    evaluateTitleRule,
    evaluateLengthRule,
    evaluateStatusRule,
    evaluateAgeRule,
    evaluateViewsRule,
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
