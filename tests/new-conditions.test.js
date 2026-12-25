'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const parser = require('../src/shared/parser.js');
const engine = require('../src/shared/filter-engine.js');
const storage = require('../src/shared/storage.js');
const { createDefaultRule } = require('../src/shared/constants.js');

const DAY = 86400;
const video = {
  videoId: 'abc',
  title: 'Some video',
  channelName: 'Chan',
  durationSeconds: 600,
  watchedPercent: null,
  viewCount: 5000,
  uploadAgeSeconds: 3 * DAY
};

test('parseViewCount understands English, Hungarian, German, French and Spanish labels', () => {
  const cases = {
    '1.2K views': 1200,
    '987 views': 987,
    '1 view': 1,
    '1,234 views': 1234,
    '2.5M views': 2500000,
    '1,2 E megtekintés': 1200,
    '3,4 ezer megtekintés': 3400,
    '1,5 M megtekintés': 1500000,
    '2,3 Mrd. megtekintés': 2300000000,
    '1 234 megtekintés': 1234,
    '12.345 Aufrufe': 12345,
    '1,2 Mio. Aufrufe': 1200000,
    '1,2 M de vues': 1200000,
    '1,2 M de visualizaciones': 1200000,
    '12 k vues': 12000,
    'No views': 0,
    'Nincs megtekintés': 0
  };
  for (const [text, expected] of Object.entries(cases)) {
    assert.equal(parser.parseViewCount(text), expected, text);
  }
  assert.equal(parser.parseViewCount('1.2K watching'), null);
  assert.equal(parser.parseViewCount('3 days ago'), null);
  assert.equal(parser.parseViewCount('Top 10 vids'), null);
});

test('parseUploadAgeSeconds understands English, Hungarian and German labels', () => {
  const cases = {
    '3 days ago': 3 * DAY,
    'Streamed 2 hours ago': 7200,
    '2 weeks ago': 14 * DAY,
    '1 year ago': 365 * DAY,
    '3 napja': 3 * DAY,
    '5 perce': 300,
    '1 hete': 7 * DAY,
    '3 hónapja': 90 * DAY,
    '1 éve': 365 * DAY,
    '2 órával ezelőtt': 7200,
    '2 héttel ezelőtt': 14 * DAY,
    'vor 3 Tagen': 3 * DAY,
    'vor 1 Stunde': 3600
  };
  for (const [text, expected] of Object.entries(cases)) {
    assert.equal(parser.parseUploadAgeSeconds(text), expected, text);
  }
  // Channel names and titles that merely contain a number and a time word are not ages.
  assert.equal(parser.parseUploadAgeSeconds('5 perc fizika'), null);
  assert.equal(parser.parseUploadAgeSeconds('10 perces videó'), null);
  assert.equal(parser.parseUploadAgeSeconds('1.2K views'), null);
});

test('upload age rule: within the last / more than ... ago', () => {
  const newer = createDefaultRule({ age: { mode: 'newer', amount: 7, unit: 'days' } });
  const older = createDefaultRule({ age: { mode: 'older', amount: 2, unit: 'weeks' } });
  assert.equal(engine.isRuleConfigured(newer), true);
  assert.equal(engine.evaluateRule(video, newer).matched, true);
  assert.equal(engine.evaluateRule({ ...video, uploadAgeSeconds: 10 * DAY }, newer).matched, false);
  assert.equal(engine.evaluateRule(video, older).matched, false);
  assert.equal(engine.evaluateRule({ ...video, uploadAgeSeconds: 30 * DAY }, older).matched, true);
  // Unknown age never matches.
  assert.equal(engine.evaluateRule({ ...video, uploadAgeSeconds: null }, newer).matched, false);
  assert.equal(engine.summarizeRule(newer), 'Uploaded within 7 days');
  assert.equal(
    engine.summarizeRule(createDefaultRule({ age: { mode: 'older', amount: 1, unit: 'months' } })),
    'Older than 1 month'
  );
  // Incomplete rule is not configured.
  assert.equal(engine.isRuleConfigured(createDefaultRule({ age: { mode: 'newer', amount: null } })), false);
});

test('view count rule: fewer than / more than', () => {
  const fewer = createDefaultRule({ views: { mode: 'lt', value: 1000 } });
  const more = createDefaultRule({ views: { mode: 'gt', value: 1000000 } });
  assert.equal(engine.evaluateRule({ ...video, viewCount: 999 }, fewer).matched, true);
  assert.equal(engine.evaluateRule({ ...video, viewCount: 1000 }, fewer).matched, false);
  assert.equal(engine.evaluateRule({ ...video, viewCount: null }, fewer).matched, false);
  assert.equal(engine.evaluateRule({ ...video, viewCount: 2000000 }, more).matched, true);
  assert.equal(engine.summarizeRule(fewer), 'Views < 1K');
  assert.equal(engine.summarizeRule(more), 'Views > 1M');
});

test('watched threshold: at least / less than a custom percentage', () => {
  const atLeast = createDefaultRule({ status: { watched: 'watched_gte', watchedPercent: 80 } });
  const lessThan = createDefaultRule({ status: { watched: 'watched_lt', watchedPercent: 50 } });
  assert.equal(engine.evaluateRule({ ...video, watchedPercent: 85 }, atLeast).matched, true);
  assert.equal(engine.evaluateRule({ ...video, watchedPercent: 79 }, atLeast).matched, false);
  assert.equal(engine.evaluateRule({ ...video, watchedPercent: null }, atLeast).matched, false);
  assert.equal(engine.evaluateRule({ ...video, watchedPercent: 30 }, lessThan).matched, true);
  // No progress bar = not started = below any threshold.
  assert.equal(engine.evaluateRule({ ...video, watchedPercent: null }, lessThan).matched, true);
  assert.equal(engine.evaluateRule({ ...video, watchedPercent: 50 }, lessThan).matched, false);
  assert.equal(engine.summarizeRule(atLeast), 'Watched ≥ 80%');

  // Rules saved before the threshold existed still behave as 90%.
  const legacy = { ...createDefaultRule(), status: { watched: 'watched_90', membersOnly: 'any', upcoming: 'any' } };
  assert.equal(engine.evaluateRule({ ...video, watchedPercent: 95 }, legacy).matched, true);
  assert.equal(engine.evaluateRule({ ...video, watchedPercent: 85 }, legacy).matched, false);
  assert.deepEqual(
    [createDefaultRule(legacy).status.watched, createDefaultRule(legacy).status.watchedPercent],
    ['watched_gte', 90]
  );
});

// 2026-12-21 is a Monday.
const at = (day, hh, mm = 0) => new Date(2026, 11, 20 + day, hh, mm);

test('schedule: weekday office hours', () => {
  const schedule = { enabled: true, days: [1, 2, 3, 4, 5], start: '09:00', end: '17:00' };
  assert.equal(at(1, 10).getDay(), 1);
  assert.equal(engine.isScheduleActive(schedule, at(1, 10)), true); // Mon 10:00
  assert.equal(engine.isScheduleActive(schedule, at(1, 8, 59)), false);
  assert.equal(engine.isScheduleActive(schedule, at(1, 17)), false); // end is exclusive
  assert.equal(engine.isScheduleActive(schedule, at(6, 10)), false); // Sat
  assert.equal(engine.summarizeSchedule(schedule), 'Mon–Fri 09:00–17:00');
});

test('schedule: overnight window belongs to the day it starts', () => {
  const schedule = { enabled: true, days: [5], start: '22:00', end: '02:00' }; // Friday night
  assert.equal(engine.isScheduleActive(schedule, at(5, 23)), true); // Fri 23:00
  assert.equal(engine.isScheduleActive(schedule, at(6, 1)), true); // Sat 01:00
  assert.equal(engine.isScheduleActive(schedule, at(6, 3)), false); // Sat 03:00
  assert.equal(engine.isScheduleActive(schedule, at(4, 23)), false); // Thu 23:00
  assert.equal(engine.isScheduleActive(schedule, at(5, 1)), false); // Fri 01:00 belongs to Thursday
});

test('schedule: no days means every day; disabled schedule is always on', () => {
  assert.equal(engine.isScheduleActive({ enabled: true, days: [], start: '09:00', end: '17:00' }, at(0, 12)), true);
  assert.equal(engine.isScheduleActive({ enabled: false, days: [3], start: '09:00', end: '10:00' }, at(0, 23)), true);
  assert.equal(engine.summarizeSchedule({ enabled: true, days: [0, 6], start: '10:00', end: '10:00' }), 'Weekends all day');
});

test('a scheduled rule only hides inside its window; preview ignores the schedule', () => {
  const rule = createDefaultRule({
    channel: { mode: 'is', values: ['Chan'] },
    schedule: { enabled: true, days: [1, 2, 3, 4, 5], start: '09:00', end: '17:00' }
  });
  assert.equal(engine.evaluateVideo(video, [rule], { now: at(1, 10) }).action, 'hide');
  assert.equal(engine.evaluateVideo(video, [rule], { now: at(1, 20) }).action, 'keep');
  assert.equal(engine.previewRuleMatches(rule, [video]).matches.length, 1);
  // A schedule alone is not a condition.
  assert.equal(engine.isRuleConfigured(createDefaultRule({ schedule: rule.schedule })), false);
});

test('recordRuleHits counts each video once per rule', async () => {
  const data = {};
  const area = {
    async get(keys) {
      const out = {};
      for (const k of [].concat(keys)) if (k in data) out[k] = structuredClone(data[k]);
      return out;
    },
    async set(obj) {
      Object.assign(data, structuredClone(obj));
    }
  };
  await storage.recordRuleHits([{ ruleId: 'r1', videoId: 'a', at: 10 }, { ruleId: 'r1', videoId: 'b', at: 20 }], area);
  await storage.recordRuleHits([{ ruleId: 'r1', videoId: 'a', at: 30 }], area);
  const stats = await storage.getRuleStats(area);
  assert.equal(stats.r1.count, 2);
  assert.equal(stats.r1.lastHitAt, 20);
});
