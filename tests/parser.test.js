'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const parser = require('../src/shared/parser.js');

test('parseDurationSeconds handles clock, unit, numeric, and live/shorts strings', () => {
  assert.equal(parser.parseDurationSeconds('0:45'), 45);
  assert.equal(parser.parseDurationSeconds('12:34'), 754);
  assert.equal(parser.parseDurationSeconds('1:02:03'), 3723);
  assert.equal(parser.parseDurationSeconds('1:00:00:00'), 86400);
  assert.equal(parser.parseDurationSeconds('5m'), 300);
  assert.equal(parser.parseDurationSeconds('1h 2m 3s'), 3723);
  assert.equal(parser.parseDurationSeconds('90s'), 90);
  assert.equal(parser.parseDurationSeconds('90'), 90);
  assert.equal(parser.parseDurationSeconds('LIVE'), null);
  assert.equal(parser.parseDurationSeconds('Premiere'), null);
  assert.equal(parser.parseDurationSeconds('SHORTS'), null);
  assert.equal(parser.parseDurationSeconds(''), null);
  assert.equal(parser.parseDurationSeconds(null), null);
});

test('isUpcomingIndicator and isStrictLiveIndicator distinguish upcoming from live', () => {
  assert.equal(parser.isUpcomingIndicator('UPCOMING'), true);
  assert.equal(parser.isUpcomingIndicator('Premiere'), true);
  assert.equal(parser.isUpcomingIndicator('Hamarosan'), true);
  assert.equal(parser.isUpcomingIndicator('LIVE'), false);

  assert.equal(parser.isStrictLiveIndicator('LIVE'), true);
  assert.equal(parser.isStrictLiveIndicator('LIVE NOW'), true);
  assert.equal(parser.isStrictLiveIndicator('UPCOMING'), false);
  assert.equal(parser.isStrictLiveIndicator('Premiere'), false);
});

test('formatDuration formats seconds to mm:ss or h:mm:ss', () => {
  assert.equal(parser.formatDuration(45), '0:45');
  assert.equal(parser.formatDuration(754), '12:34');
  assert.equal(parser.formatDuration(3723), '1:02:03');
  assert.equal(parser.formatDuration(null), '');
});

test('extractVideoId handles watch, shorts, live, and youtu.be URLs', () => {
  assert.equal(parser.extractVideoId('/watch?v=dQw4w9WgXcQ&pp=ygU'), 'dQw4w9WgXcQ');
  assert.equal(parser.extractVideoId('https://www.youtube.com/watch?v=abc123XYZ'), 'abc123XYZ');
  assert.equal(parser.extractVideoId('/shorts/shortId99?feature=share'), 'shortId99');
  assert.equal(parser.extractVideoId('/live/liveId123'), 'liveId123');
  assert.equal(parser.extractVideoId('https://youtu.be/xyz987'), 'xyz987');
  assert.equal(parser.extractVideoId('/@mkbhd'), '');
});

test('splitChannelInput deduplicates and trims comma/newline separated values', () => {
  assert.deepEqual(
    parser.splitChannelInput('MKBHD, @mkbhd, Linus Tech Tips\nveritasium'),
    ['MKBHD', 'Linus Tech Tips', 'veritasium']
  );
  assert.deepEqual(parser.splitChannelInput(''), []);
});

test('matchTitleCondition supports all modes and invalid regex safely', () => {
  assert.equal(
    parser.matchTitleCondition('My Honest Review of Phone', { mode: 'contains', value: 'review' }),
    true
  );
  assert.equal(
    parser.matchTitleCondition('My Honest Review of Phone', {
      mode: 'contains',
      value: 'review',
      caseSensitive: true
    }),
    false
  );
  assert.equal(
    parser.matchTitleCondition('My Honest Review', { mode: 'not_contains', value: 'spoiler' }),
    true
  );
  assert.equal(
    parser.matchTitleCondition('Trailer: New Game', { mode: 'starts_with', value: 'trailer' }),
    true
  );
  assert.equal(
    parser.matchTitleCondition('Episode 12 (Final)', { mode: 'ends_with', value: '(final)' }),
    true
  );
  assert.equal(
    parser.matchTitleCondition('Exact Title', { mode: 'equals', value: 'exact title' }),
    true
  );
  assert.equal(
    parser.matchTitleCondition('EP #42 Highlight', { mode: 'regex', value: 'ep\\s+#\\d+' }),
    true
  );
  assert.equal(
    parser.matchTitleCondition('EP #42', { mode: 'regex', value: '[invalid(' }),
    false
  );
});

test('matchTitleCondition ignores Unicode composition, invisible chars and NBSP differences', () => {
  const title = 'Karácsony 70 000 forintból | Terméklesen EXTRA #13';
  const cond = { mode: 'contains', value: 'Terméklesen' };
  assert.equal(parser.matchTitleCondition(title.normalize('NFD'), cond), true);
  assert.equal(parser.matchTitleCondition(title, { ...cond, value: cond.value.normalize('NFD') }), true);
  assert.equal(parser.matchTitleCondition(title.replace('Termék', 'Ter\u200Bmék'), cond), true);
  assert.equal(
    parser.matchTitleCondition(title.replace('| Termék', '|\u00A0Termék'), { mode: 'contains', value: '| Terméklesen' }),
    true
  );
  assert.equal(parser.normalizeText('Just\u200BVidman'), 'justvidman');
});

test('formatCompactNumber moves to the next unit when rounding reaches it', () => {
  const cases = [
    [0, '0'],
    [999, '999'],
    [1000, '1K'],
    [1250, '1.3K'],
    [999900, '999.9K'],
    [999999, '1M'],
    [1200000, '1.2M'],
    [999999999, '1B'],
    [2300000000, '2.3B']
  ];
  for (const [input, expected] of cases) {
    assert.equal(parser.formatCompactNumber(input), expected, String(input));
  }
  assert.equal(parser.formatCompactNumber(NaN), '');
});

test('formatExactCount shortens a count only when no digits are lost', () => {
  const cases = [
    [0, '0'],
    [999, '999'],
    [1000, '1K'],
    [1250, '1.25K'],
    [1234, '1234'],
    [999999, '999999'],
    [1250000, '1.25M'],
    [1234567, '1234567'],
    [2300000000, '2.3B']
  ];
  for (const [input, expected] of cases) {
    assert.equal(parser.formatExactCount(input), expected, String(input));
  }
  assert.equal(parser.formatExactCount(NaN), '');
});
