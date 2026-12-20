'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createChannelLookup, CHANNEL_CACHE_KEY } = require('../src/content/channel-lookup.js');

function fakeFetch(responses, calls) {
  return async (url) => {
    const id = decodeURIComponent(url).match(/shorts\/([^&]+)/)[1];
    calls.push(id);
    const body = responses[id];
    if (body === 'throw') throw new Error('network down');
    if (!body) return { ok: false, status: 404, json: async () => ({}) };
    return { ok: true, status: 200, json: async () => body };
  };
}

function memoryStore(initial = {}) {
  const data = { ...initial };
  return {
    data,
    async get(keys) {
      const out = {};
      for (const k of [].concat(keys)) if (k in data) out[k] = structuredClone(data[k]);
      return out;
    },
    async set(obj) {
      Object.assign(data, structuredClone(obj));
    }
  };
}

test('looks up a Short channel via oEmbed and caches it', async () => {
  const calls = [];
  const lookup = createChannelLookup({
    fetch: fakeFetch({ s1: { author_name: 'Rick Astley', author_url: 'https://www.youtube.com/@RickAstleyYT' } }, calls)
  });
  assert.equal(lookup.getCached('s1'), null);
  const p = lookup.lookup('s1');
  assert.equal(lookup.isPending('s1'), true);
  const info = await p;
  assert.equal(info.channelName, 'Rick Astley');
  assert.equal(info.channelHandle, '@RickAstleyYT');
  assert.equal(info.channelUrl, 'https://www.youtube.com/@RickAstleyYT');
  assert.equal(lookup.isPending('s1'), false);
  assert.equal(lookup.getCached('s1').channelName, 'Rick Astley');

  await lookup.lookup('s1');
  assert.deepEqual(calls, ['s1'], 'second lookup is served from the cache');
});

test('concurrent lookups for the same Short share one request', async () => {
  const calls = [];
  const lookup = createChannelLookup({ fetch: fakeFetch({ s2: { author_name: 'A', author_url: '' } }, calls) });
  const [a, b] = await Promise.all([lookup.lookup('s2'), lookup.lookup('s2')]);
  assert.equal(a.channelName, 'A');
  assert.equal(b.channelName, 'A');
  assert.equal(calls.length, 1);
});

test('failed lookups resolve to null and are not retried right away', async () => {
  const calls = [];
  let clock = 1000;
  const lookup = createChannelLookup({ fetch: fakeFetch({ s4: 'throw' }, calls), now: () => clock });
  assert.equal(await lookup.lookup('s3'), null); // 404
  assert.equal(await lookup.lookup('s4'), null); // network error
  assert.equal(lookup.hasFailed('s3'), true);
  await lookup.lookup('s3');
  assert.equal(calls.filter((c) => c === 's3').length, 1);

  clock += 11 * 60 * 1000; // after the retry delay
  assert.equal(lookup.hasFailed('s3'), false);
  await lookup.lookup('s3');
  assert.equal(calls.filter((c) => c === 's3').length, 2);
});

test('the cache is loaded from storage and saved back', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const store = memoryStore({
    [CHANNEL_CACHE_KEY]: { old: { channelName: 'Old Chan', channelHandle: '@old', channelUrl: '', at: 1 } }
  });
  const calls = [];
  const lookup = createChannelLookup({
    storage: store,
    fetch: fakeFetch({ s5: { author_name: 'New Chan', author_url: 'https://www.youtube.com/@new' } }, calls)
  });
  await lookup.load();
  assert.equal(lookup.getCached('old').channelName, 'Old Chan');
  assert.equal((await lookup.lookup('old')).channelHandle, '@old');
  assert.equal(calls.length, 0);

  await lookup.lookup('s5');
  t.mock.timers.tick(1100);
  await new Promise((r) => setImmediate(r));
  assert.equal(store.data[CHANNEL_CACHE_KEY].s5.channelName, 'New Chan');
  assert.equal(store.data[CHANNEL_CACHE_KEY].old.channelName, 'Old Chan');
});
