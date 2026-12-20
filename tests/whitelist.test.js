'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const storage = require('../src/shared/storage.js');
const { STORAGE_KEYS } = require('../src/shared/constants.js');

function createArea() {
  const data = {};
  return {
    data,
    async get(keys) {
      const out = {};
      for (const k of Array.isArray(keys) ? keys : [keys]) {
        if (k in data) out[k] = structuredClone(data[k]);
      }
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

test('parseVideoIds reads IDs and the usual YouTube link forms', () => {
  const text = [
    'dQw4w9WgXcQ',
    'https://www.youtube.com/watch?v=aaaaaaaaaaa&t=42s',
    'youtu.be/bbbbbbbbbbb?si=x',
    'https://m.youtube.com/shorts/ccccccccccc',
    'https://www.youtube.com/live/ddddddddddd',
    'https://www.youtube-nocookie.com/embed/eeeeeeeeeee',
    'https://music.youtube.com/watch?v=fffffffffff',
    'dQw4w9WgXcQ, hello https://example.com/watch?v=ggggggggggg'
  ].join('\n');
  const { ids, invalid } = storage.parseVideoIds(text);
  assert.deepEqual(ids, [
    'dQw4w9WgXcQ',
    'aaaaaaaaaaa',
    'bbbbbbbbbbb',
    'ccccccccccc',
    'ddddddddddd',
    'eeeeeeeeeee',
    'fffffffffff'
  ]);
  assert.deepEqual(invalid, ['hello', 'https://example.com/watch?v=ggggggggggg']);
});

test('whitelistVideo keeps titles, newest first, and skips duplicates', async () => {
  const area = createArea();
  await storage.whitelistVideo({ videoId: 'aaaaaaaaaaa', title: 'First', channelName: 'Chan' }, area);
  await storage.whitelistVideo(['bbbbbbbbbbb', 'aaaaaaaaaaa', 'bbbbbbbbbbb'], area);
  const entries = await storage.getWhitelistEntries(area);
  assert.deepEqual(
    entries.map((e) => [e.videoId, e.title || '', e.channelName || '']),
    [
      ['bbbbbbbbbbb', '', ''],
      ['aaaaaaaaaaa', 'First', 'Chan']
    ]
  );
  assert.ok(entries.every((e) => typeof e.addedAt === 'number'));
});

test('a title learned later fills in an entry added by ID only', async () => {
  const area = createArea();
  await storage.whitelistVideo('aaaaaaaaaaa', area);
  const { addedAt } = (await storage.getWhitelistEntries(area))[0];
  await storage.whitelistVideo({ videoId: 'aaaaaaaaaaa', title: 'Now known' }, area);
  const [entry] = await storage.getWhitelistEntries(area);
  assert.equal(entry.title, 'Now known');
  assert.equal(entry.addedAt, addedAt);
});

test('unwhitelistVideo removes one or many and their details; clear empties both', async () => {
  const area = createArea();
  await storage.whitelistVideo(
    [
      { videoId: 'aaaaaaaaaaa', title: 'A' },
      { videoId: 'bbbbbbbbbbb', title: 'B' },
      { videoId: 'ccccccccccc', title: 'C' }
    ],
    area
  );
  await storage.unwhitelistVideo('aaaaaaaaaaa', area);
  await storage.unwhitelistVideo(['bbbbbbbbbbb', 'zzzzzzzzzzz'], area);
  assert.deepEqual(await storage.getWhitelist(area), ['ccccccccccc']);
  assert.deepEqual(Object.keys(area.data[STORAGE_KEYS.WHITELIST_META]), ['ccccccccccc']);

  await storage.clearWhitelist(area);
  assert.deepEqual(await storage.getWhitelist(area), []);
  assert.deepEqual(area.data[STORAGE_KEYS.WHITELIST_META], {});
});

test('lists saved before details existed still load', async () => {
  const area = createArea();
  area.data[STORAGE_KEYS.WHITELIST] = ['aaaaaaaaaaa'];
  assert.deepEqual(await storage.getWhitelistEntries(area), [{ videoId: 'aaaaaaaaaaa' }]);
});
