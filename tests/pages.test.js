'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const parser = require('../src/shared/parser.js');
const engine = require('../src/shared/filter-engine.js');
const storage = require('../src/shared/storage.js');
const { createDefaultRule, DEFAULT_SETTINGS } = require('../src/shared/constants.js');

test('getPageType recognises the supported YouTube pages', () => {
  const cases = {
    '/feed/subscriptions': 'subscriptions',
    '/feed/subscriptions/': 'subscriptions',
    '/': 'home',
    '/results': 'search',
    '/watch': 'watch',
    '/@SomeChannel': 'channel',
    '/@SomeChannel/videos': 'channel',
    '/@SomeChannel/shorts': 'channel',
    '/@SomeChannel/streams': 'channel',
    '/channel/UC123/videos': 'channel',
    '/c/OldName': 'channel',
    '/user/older/videos': 'channel'
  };
  for (const [path, expected] of Object.entries(cases)) {
    assert.equal(parser.getPageType(path), expected, path);
  }
  for (const path of ['/feed/history', '/playlist', '/shorts/abc', '/@SomeChannel/community', '/feed/library']) {
    assert.equal(parser.getPageType(path), null, path);
  }
});

test('settings default to Subscriptions only and keep saved page choices', async () => {
  assert.deepEqual(DEFAULT_SETTINGS.pages, { subscriptions: true, home: false, search: false, watch: false, channel: false });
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
  const saved = await storage.saveSettings({ pages: { home: true, bogus: true } }, area);
  assert.deepEqual(saved.pages, { subscriptions: true, home: true, search: false, watch: false, channel: false });
  const again = await storage.saveSettings({ maxVideos: 50 }, area);
  assert.equal(again.pages.home, true, 'other settings changes keep the page choices');
});

test('rules apply on all pages unless limited to some', () => {
  const video = { videoId: 'v', title: 'Game trailer', channelName: 'Chan' };
  const everywhere = createDefaultRule({ titleConditions: [{ mode: 'contains', value: 'trailer' }] });
  const homeOnly = createDefaultRule({ titleConditions: [{ mode: 'contains', value: 'trailer' }], pages: ['home'] });

  assert.equal(engine.evaluateVideo(video, [everywhere], { pageType: 'search' }).action, 'hide');
  assert.equal(engine.evaluateVideo(video, [homeOnly], { pageType: 'home' }).action, 'hide');
  assert.equal(engine.evaluateVideo(video, [homeOnly], { pageType: 'subscriptions' }).action, 'keep');
  // Without a page type (tests, previews) the page limit is not applied.
  assert.equal(engine.evaluateVideo(video, [homeOnly]).action, 'hide');

  // An Always-keep rule limited to Search does not protect the video on Home.
  const keepOnSearch = createDefaultRule({ action: 'keep', channel: { mode: 'is', values: ['Chan'] }, pages: ['search'] });
  assert.equal(engine.evaluateVideo(video, [keepOnSearch, everywhere], { pageType: 'search' }).action, 'keep');
  assert.equal(engine.evaluateVideo(video, [keepOnSearch, everywhere], { pageType: 'home' }).action, 'hide');

  // Unknown page ids are dropped when a rule is created.
  assert.deepEqual(createDefaultRule({ pages: ['home', 'nope'] }).pages, ['home']);
});
