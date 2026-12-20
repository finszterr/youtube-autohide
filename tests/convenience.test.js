'use strict';

// Toolbar badge, profiles and the subscriptions import.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { createDom } = require('./fixtures/dom.js');
const engine = require('../src/shared/filter-engine.js');
const storage = require('../src/shared/storage.js');
const extractor = require('../src/content/extractor.js');
const { createDefaultRule, DEFAULT_SETTINGS, STORAGE_KEYS } = require('../src/shared/constants.js');

function createArea() {
  const data = {};
  return {
    data,
    async get(keys) {
      const out = {};
      for (const k of Array.isArray(keys) ? keys : [keys]) if (k in data) out[k] = structuredClone(data[k]);
      return out;
    },
    async set(obj) {
      for (const [k, v] of Object.entries(obj)) data[k] = structuredClone(v);
    },
    async remove(keys) {
      for (const k of Array.isArray(keys) ? keys : [keys]) delete data[k];
    }
  };
}

const video = { videoId: 'v1', title: 'Quarterly report walkthrough', channelName: 'Gaming Daily', channelHandle: '@gamingdaily' };

// ---- Profiles ------------------------------------------------------------------------------

test('a rule tied to profiles only runs while one of them is active', () => {
  const work = createDefaultRule({ id: 'w', channel: { mode: 'is', values: ['Gaming Daily'] }, profiles: ['p_work'] });
  assert.equal(engine.evaluateRule(video, work, { profile: '' }).matched, false, 'no profile active');
  assert.equal(engine.evaluateRule(video, work, { profile: 'p_free' }).matched, false, 'other profile');
  assert.equal(engine.evaluateRule(video, work, { profile: 'p_work' }).matched, true);

  const always = createDefaultRule({ id: 'a', channel: { mode: 'is', values: ['Gaming Daily'] } });
  assert.equal(engine.evaluateRule(video, always, { profile: '' }).matched, true);
  assert.equal(engine.evaluateRule(video, always, { profile: 'p_free' }).matched, true);
});

test('switching profile changes what evaluateVideo hides; preview ignores profiles', () => {
  const rules = [
    createDefaultRule({ id: 'w', channel: { mode: 'is', values: ['@gamingdaily'] }, profiles: ['p_work'] }),
    createDefaultRule({ id: 'k', action: 'keep', titleConditions: [{ mode: 'contains', value: 'report' }], profiles: ['p_free'] })
  ];
  assert.equal(engine.evaluateVideo(video, rules, { profile: 'p_work' }).action, 'hide');
  assert.equal(engine.evaluateVideo(video, rules, { profile: 'p_free' }).action, 'keep');
  assert.equal(engine.evaluateVideo(video, rules, { profile: '' }).action, 'keep');
  assert.equal(engine.previewRuleMatches(rules[0], [video]).matches.length, 1);
});

test('createDefaultRule keeps valid profile ids; settings drop unknown active profiles', () => {
  assert.deepEqual(createDefaultRule({ profiles: ['p1', '', 3, 'p2'] }).profiles, ['p1', 'p2']);
  assert.deepEqual(createDefaultRule().profiles, []);

  const s = storage.normalizeSettings({
    profiles: [{ id: 'p1', name: ' Work ' }, { id: 'p1', name: 'dup' }, { id: '', name: 'x' }, { id: 'p2', name: '' }],
    activeProfile: 'p9'
  });
  assert.deepEqual(s.profiles, [{ id: 'p1', name: 'Work' }]);
  assert.equal(s.activeProfile, '');
  assert.equal(storage.normalizeSettings({ profiles: [{ id: 'p1', name: 'Work' }], activeProfile: 'p1' }).activeProfile, 'p1');
});

// ---- Badge ---------------------------------------------------------------------------------

test('the toolbar badge is off by default', () => {
  assert.equal(DEFAULT_SETTINGS.showBadgeCount, false);
  assert.equal(storage.normalizeSettings({}).showBadgeCount, false);
});

test('background worker shows the count on the sending tab only, and clears it at 0', () => {
  const calls = [];
  let onMessage = null;
  const record = (name) => (arg) => {
    calls.push([name, { ...arg }]); // copied out of the vm realm so deepEqual compares plainly
    return Promise.resolve();
  };
  const chrome = {
    runtime: { onMessage: { addListener: (fn) => (onMessage = fn) } },
    action: {
      setBadgeText: record('text'),
      setBadgeBackgroundColor: record('color'),
      setBadgeTextColor: record('textColor')
    }
  };
  const src = fs.readFileSync(path.join(__dirname, '..', 'src', 'background', 'background.js'), 'utf8');
  vm.runInNewContext(src, { chrome });

  onMessage({ type: 'YTAH_BADGE', count: 7 }, { tab: { id: 42 } });
  assert.deepEqual(calls[0], ['text', { tabId: 42, text: '7' }]);
  assert.deepEqual(calls[1], ['color', { tabId: 42, color: '#ef4444' }]);

  calls.length = 0;
  onMessage({ type: 'YTAH_BADGE', count: 3, preview: true }, { tab: { id: 42 } });
  assert.deepEqual(calls[1], ['color', { tabId: 42, color: '#f59e0b' }]);

  calls.length = 0;
  onMessage({ type: 'YTAH_BADGE', count: 0 }, { tab: { id: 42 } });
  assert.deepEqual(calls, [['text', { tabId: 42, text: '' }]]);

  calls.length = 0;
  onMessage({ type: 'YTAH_BADGE', count: 1234 }, { tab: { id: 1 } });
  assert.equal(calls[0][1].text, '999+');

  calls.length = 0;
  onMessage({ type: 'OTHER', count: 5 }, { tab: { id: 1 } });
  onMessage({ type: 'YTAH_BADGE', count: 5 }, {}); // not from a tab
  assert.equal(calls.length, 0);
});

// ---- Subscriptions import ------------------------------------------------------------------

test('fixture feed-channels: subscribed channels are read with name, handle and URL', () => {
  const html = fs.readFileSync(path.join(__dirname, 'fixtures', 'channels', 'feed-channels.html'), 'utf8');
  const doc = createDom(html).window.document;
  assert.deepEqual(extractor.extractSubscribedChannels(doc), [
    {
      name: 'Practical Engineering',
      handle: '@PracticalEngineering',
      url: 'https://www.youtube.com/@PracticalEngineering'
    },
    {
      name: 'Pékműhely',
      handle: '@pekmuhely',
      url: 'https://www.youtube.com/channel/UC0000000000000000000002'
    },
    {
      name: 'Old Topic Channel',
      handle: '',
      url: 'https://www.youtube.com/channel/UC0000000000000000000003'
    }
  ]);
});

test('saved subscriptions are de-duplicated, sorted by name and kept on this device', async () => {
  const local = createArea();
  const sync = createArea();
  const areas = { local, sync };
  assert.deepEqual(await storage.getSubscriptions(areas), { importedAt: 0, channels: [] });

  const saved = await storage.saveSubscriptions(
    [
      { name: 'zeta', handle: '@zeta', url: '' },
      { name: 'Alpha', handle: '@alpha', url: '' },
      { name: 'Alpha again', handle: '@ALPHA', url: '' },
      { name: '', handle: '', url: 'https://www.youtube.com/channel/x' },
      { name: 'No handle', handle: '', url: '' }
    ],
    areas
  );
  assert.deepEqual(saved.channels.map((c) => c.name), ['Alpha', 'No handle', 'zeta']);
  assert.ok(saved.importedAt > 0);
  assert.ok(STORAGE_KEYS.SUBSCRIPTIONS in local.data);
  assert.ok(!(STORAGE_KEYS.SUBSCRIPTIONS in sync.data));
  assert.equal((await storage.getSubscriptions(areas)).channels.length, 3);
});
