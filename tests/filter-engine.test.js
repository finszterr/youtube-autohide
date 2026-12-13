'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createDefaultRule } = require('../src/shared/constants.js');
const engine = require('../src/shared/filter-engine.js');

const sampleVideo = {
  videoId: 'vid001',
  title: 'Reacting to Weird Gadgets - Highlights',
  channelName: 'Tech Daily',
  channelHandle: '@TechDaily',
  channelUrl: 'https://www.youtube.com/@TechDaily',
  durationSeconds: 185,
  isShort: false,
  isLive: false
};

test('channel rules match display name and @handle regardless of case', () => {
  const ruleByName = createDefaultRule({
    channel: { mode: 'is', values: ['tech daily'] }
  });
  assert.equal(engine.evaluateRule(sampleVideo, ruleByName).matched, true);

  const ruleByHandle = createDefaultRule({
    channel: { mode: 'is', values: ['@techdaily'] }
  });
  assert.equal(engine.evaluateRule(sampleVideo, ruleByHandle).matched, true);

  const ruleIsNot = createDefaultRule({
    channel: { mode: 'is_not', values: ['@techdaily'] }
  });
  assert.equal(engine.evaluateRule(sampleVideo, ruleIsNot).matched, false);

  const ruleContains = createDefaultRule({
    channel: { mode: 'contains', values: ['daily'] }
  });
  assert.equal(engine.evaluateRule(sampleVideo, ruleContains).matched, true);
});

test('title conditions support combining contains and not_contains in one rule', () => {
  const rule = createDefaultRule({
    titleConditions: [
      { mode: 'contains', value: 'reacting', caseSensitive: false },
      { mode: 'not_contains', value: 'full episode', caseSensitive: false }
    ]
  });
  assert.equal(engine.evaluateRule(sampleVideo, rule).matched, true);

  const blockedBySecondClause = {
    ...sampleVideo,
    title: 'Reacting to Gadgets (Full Episode)'
  };
  assert.equal(engine.evaluateRule(blockedBySecondClause, rule).matched, false);
});

test('length filters handle lt, gt, between, shorts, and livestreams', () => {
  const ltRule = createDefaultRule({ length: { mode: 'lt', maxSeconds: 200 } });
  const gtRule = createDefaultRule({ length: { mode: 'gt', minSeconds: 300 } });
  const betweenRule = createDefaultRule({
    length: { mode: 'between', minSeconds: 120, maxSeconds: 240 }
  });

  assert.equal(engine.evaluateRule(sampleVideo, ltRule).matched, true);
  assert.equal(engine.evaluateRule(sampleVideo, gtRule).matched, false);
  assert.equal(engine.evaluateRule(sampleVideo, betweenRule).matched, true);

  const liveVideo = { ...sampleVideo, durationSeconds: null, isLive: true };
  assert.equal(engine.evaluateRule(liveVideo, ltRule).matched, false);
  assert.equal(
    engine.evaluateRule(liveVideo, createDefaultRule({ length: { mode: 'is_live' } })).matched,
    true
  );

  const shortNoDuration = { ...sampleVideo, durationSeconds: null, isShort: true };
  assert.equal(engine.evaluateRule(shortNoDuration, ltRule).matched, false);
  assert.equal(
    engine.evaluateRule(
      shortNoDuration,
      createDefaultRule({ length: { mode: 'lt', maxSeconds: 90, includeShorts: true } })
    ).matched,
    true
  );
  assert.equal(
    engine.evaluateRule(shortNoDuration, createDefaultRule({ length: { mode: 'is_short' } })).matched,
    true
  );
});

test('empty or disabled rules do not match anything', () => {
  const emptyRule = createDefaultRule();
  assert.equal(engine.evaluateRule(sampleVideo, emptyRule).matched, false);

  const disabledRule = createDefaultRule({
    enabled: false,
    channel: { mode: 'is', values: ['Tech Daily'] }
  });
  assert.equal(engine.evaluateRule(sampleVideo, disabledRule).matched, false);
});

test('evaluateVideo respects whitelist over hidden history and rules', () => {
  const rule = createDefaultRule({
    name: 'No Tech Daily',
    channel: { mode: 'is', values: ['Tech Daily'] }
  });

  const whitelistedDecision = engine.evaluateVideo(sampleVideo, [rule], {
    whitelistedIds: new Set(['vid001']),
    hiddenIds: new Set(['vid001']),
    rehideStored: true
  });
  assert.equal(whitelistedDecision.action, 'keep');

  const historyDecision = engine.evaluateVideo(sampleVideo, [], {
    whitelistedIds: new Set(),
    hiddenIds: new Set(['vid001']),
    rehideStored: true
  });
  assert.equal(historyDecision.action, 'hide');
  assert.equal(historyDecision.fromHistory, true);

  const ruleDecision = engine.evaluateVideo(sampleVideo, [rule], {
    whitelistedIds: new Set(),
    hiddenIds: new Set(),
    rehideStored: true
  });
  assert.equal(ruleDecision.action, 'hide');
  assert.equal(ruleDecision.fromHistory, false);
  assert.match(ruleDecision.reason, /No Tech Daily/);
});

test('previewRuleMatches counts matches across sample videos even when draft rule is disabled', () => {
  const disabledDraft = createDefaultRule({
    enabled: false,
    channel: { mode: 'is', values: ['Tech Daily'] },
    length: { mode: 'lt', maxSeconds: 200 }
  });

  const samples = [
    sampleVideo,
    { ...sampleVideo, videoId: 'vid002', durationSeconds: 600 },
    { ...sampleVideo, videoId: 'vid003', channelName: 'Other', channelHandle: '@Other', durationSeconds: 90 }
  ];

  const res = engine.previewRuleMatches(disabledDraft, samples);
  assert.equal(res.configured, true);
  assert.equal(res.total, 3);
  assert.equal(res.matches.length, 1);
  assert.equal(res.matches[0].videoId, 'vid001');

  const emptyRes = engine.previewRuleMatches(createDefaultRule(), samples);
  assert.equal(emptyRes.configured, false);
  assert.equal(emptyRes.matches.length, 0);
});

test('Always Keep rules override hide rules and stored hidden history when enabled', () => {
  const hideRule = createDefaultRule({
    name: 'Hide Tech Daily',
    channel: { mode: 'is', values: ['Tech Daily'] }
  });
  assert.equal(hideRule.action, 'hide');

  const keepRule = createDefaultRule({
    name: 'Keep Highlights',
    action: 'keep',
    titleConditions: [{ mode: 'contains', value: 'Highlights' }]
  });

  // Even when hideRule appears first and videoId is in hiddenIds, keepRule wins
  const kept = engine.evaluateVideo(sampleVideo, [hideRule, keepRule], {
    whitelistedIds: new Set(),
    hiddenIds: new Set(['vid001']),
    rehideStored: true
  });
  assert.equal(kept.action, 'keep');
  assert.equal(kept.keptByRule, true);
  assert.match(kept.reason, /Always keep: Keep Highlights/);

  // When keepRule is disabled, hideRule takes effect normally
  const disabledKeep = { ...keepRule, enabled: false };
  const hidden = engine.evaluateVideo(sampleVideo, [hideRule, disabledKeep], {
    whitelistedIds: new Set(),
    hiddenIds: new Set(),
    rehideStored: true
  });
  assert.equal(hidden.action, 'hide');
});

test('status rules filter watched, membersOnly, and upcoming videos', () => {
  const watchedRule = createDefaultRule({
    status: { watched: 'watched_90' }
  });
  assert.equal(engine.evaluateRule({ ...sampleVideo, watchedPercent: 95 }, watchedRule).matched, true);
  assert.equal(engine.evaluateRule({ ...sampleVideo, watchedPercent: 40 }, watchedRule).matched, false);
  assert.equal(engine.evaluateRule({ ...sampleVideo, watchedPercent: null }, watchedRule).matched, false);

  const membersRule = createDefaultRule({
    status: { membersOnly: 'only' }
  });
  assert.equal(engine.evaluateRule({ ...sampleVideo, isMembersOnly: true }, membersRule).matched, true);
  assert.equal(engine.evaluateRule({ ...sampleVideo, isMembersOnly: false }, membersRule).matched, false);

  const upcomingRule = createDefaultRule({
    status: { upcoming: 'only' }
  });
  assert.equal(engine.evaluateRule({ ...sampleVideo, isUpcoming: true }, upcomingRule).matched, true);
  assert.equal(engine.evaluateRule({ ...sampleVideo, isUpcoming: false }, upcomingRule).matched, false);
  assert.match(engine.summarizeRule(watchedRule), /Watched \(≥ 90%\)/);
  assert.match(engine.summarizeRule(membersRule), /Members-only/);
  assert.match(engine.summarizeRule(upcomingRule), /Upcoming/);
});
