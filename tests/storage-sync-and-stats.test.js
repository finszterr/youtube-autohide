'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const storage = require('../src/shared/storage.js');
const { STORAGE_KEYS, createDefaultRule } = require('../src/shared/constants.js');

function createArea({ itemByteLimit = Infinity, failWrites = false } = {}) {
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
      if (failWrites) throw new Error('QUOTA_BYTES quota exceeded');
      for (const [k, v] of Object.entries(obj)) {
        const bytes = Buffer.byteLength(k) + Buffer.byteLength(JSON.stringify(v));
        if (bytes > itemByteLimit) throw new Error(`QUOTA_BYTES_PER_ITEM quota exceeded (${k})`);
      }
      for (const [k, v] of Object.entries(obj)) data[k] = structuredClone(v);
    },
    async remove(keys) {
      for (const k of Array.isArray(keys) ? keys : [keys]) delete data[k];
    }
  };
}

test('history is capped at historyLimit, newest kept', async () => {
  const area = createArea();
  await storage.saveSettings({ historyLimit: 100 }, area);
  const records = Array.from({ length: 150 }, (_, i) => ({ videoId: `v${i}`, hiddenAt: 1000 + i }));
  const kept = await storage.recordHiddenVideos(records, area);
  assert.equal(kept.length, 100);
  assert.equal(kept[0].videoId, 'v149');
  assert.equal(kept[99].videoId, 'v50');
});

test('historyLimit is clamped and lowering it trims existing history', async () => {
  const area = createArea();
  assert.equal((await storage.saveSettings({ historyLimit: 5 }, area)).historyLimit, 100);
  assert.equal((await storage.saveSettings({ historyLimit: 999999 }, area)).historyLimit, 50000);
  assert.equal((await storage.saveSettings({ historyLimit: 'abc' }, area)).historyLimit, 5000);

  const records = Array.from({ length: 300 }, (_, i) => ({ videoId: `v${i}`, hiddenAt: 1000 + i }));
  await storage.recordHiddenVideos(records, area);
  assert.equal((await storage.getHiddenVideos(area)).length, 300);
  await storage.saveSettings({ historyLimit: 200 }, area);
  const after = await storage.getHiddenVideos(area);
  assert.equal(after.length, 200);
  assert.equal(after[0].videoId, 'v299');
});

test('rule stats count each newly hidden video once per rule', async () => {
  const area = createArea();
  await storage.recordHiddenVideos(
    [
      { videoId: 'a', matchedRuleId: 'r1', hiddenAt: 10 },
      { videoId: 'b', matchedRuleId: 'r1', hiddenAt: 20 },
      { videoId: 'c', matchedRuleId: 'r2', hiddenAt: 30 },
      { videoId: 'd', matchedRuleId: 'history', hiddenAt: 40 }
    ],
    area
  );
  // Same video recorded again (e.g. native hide after a DOM fallback) must not count twice.
  await storage.recordHiddenVideos([{ videoId: 'a', matchedRuleId: 'r1', hiddenAt: 50 }], area);

  const stats = await storage.getRuleStats(area);
  assert.deepEqual(stats, {
    r1: { count: 2, lastHitAt: 20 },
    r2: { count: 1, lastHitAt: 30 }
  });

  const afterRemove = await storage.removeRuleStats('r1', area);
  assert.deepEqual(Object.keys(afterRemove), ['r2']);
  assert.deepEqual((await storage.getAllState(area)).ruleStats, { r2: { count: 1, lastHitAt: 30 } });
});

test('settings and filters go to sync; history stays local', async () => {
  const local = createArea();
  const sync = createArea({ itemByteLimit: 8192 });
  const areas = { local, sync };

  await storage.saveSettings({ maxVideos: 42 }, areas);
  await storage.saveFilters([createDefaultRule({ id: 'r1', name: 'x' })], areas);
  await storage.recordHiddenVideos([{ videoId: 'v1', matchedRuleId: 'r1' }], areas);

  assert.ok(STORAGE_KEYS.SETTINGS in sync.data);
  assert.ok(STORAGE_KEYS.FILTERS in sync.data);
  assert.ok(!(STORAGE_KEYS.SETTINGS in local.data));
  assert.ok(!(STORAGE_KEYS.FILTERS in local.data));
  assert.ok(STORAGE_KEYS.HIDDEN_VIDEOS in local.data);
  assert.ok(!(STORAGE_KEYS.HIDDEN_VIDEOS in sync.data));

  const state = await storage.getAllState(areas);
  assert.equal(state.settings.maxVideos, 42);
  assert.equal(state.filters[0].id, 'r1');
});

test('large filter lists are split across sync items within the per-item quota', async () => {
  const local = createArea();
  const sync = createArea({ itemByteLimit: 8192 });
  const areas = { local, sync };

  const filters = Array.from({ length: 120 }, (_, i) =>
    createDefaultRule({
      id: `rule_${i}`,
      name: `Szűrő ${i} – árvíztűrő tükörfúrógép 🎬 "quoted" \\ back`,
      channel: { mode: 'is', values: [`@channel_${i}`, `Csatorna ${i}`] },
      titleConditions: [{ mode: 'contains', value: `kulcsszó ${i} 😀` }]
    })
  );
  await storage.saveFilters(filters, areas);
  const meta = sync.data[STORAGE_KEYS.FILTERS];
  assert.ok(meta.__ytahChunks > 1, 'expected several chunks');
  assert.deepEqual(await storage.getFilters(areas), filters);

  // Shrinking the list removes chunks that are no longer used.
  await storage.saveFilters(filters.slice(0, 2), areas);
  const newCount = sync.data[STORAGE_KEYS.FILTERS].__ytahChunks;
  assert.equal(newCount, 1);
  assert.ok(!(`${STORAGE_KEYS.FILTERS}__1` in sync.data));
  assert.deepEqual(await storage.getFilters(areas), filters.slice(0, 2));
});

test('splitForSync keeps surrogate pairs intact and pieces under budget', () => {
  const { splitForSync, SYNC_ITEM_BYTE_BUDGET } = storage._internals;
  const json = JSON.stringify('😀'.repeat(5000) + '"\\'.repeat(3000));
  const pieces = splitForSync(json, 'k');
  assert.equal(pieces.join(''), json);
  for (const [i, piece] of pieces.entries()) {
    const code = piece.charCodeAt(piece.length - 1);
    assert.ok(!(code >= 0xd800 && code <= 0xdbff), 'piece ends with a high surrogate');
    const bytes = Buffer.byteLength(`k__${i}`) + Buffer.byteLength(JSON.stringify(piece));
    assert.ok(bytes <= SYNC_ITEM_BYTE_BUDGET, `piece ${i} is ${bytes} bytes`);
  }
});

test('data saved locally by the previous version moves to sync on first read', async () => {
  const local = createArea();
  const sync = createArea({ itemByteLimit: 8192 });
  local.data[STORAGE_KEYS.SETTINGS] = { maxVideos: 77 };
  local.data[STORAGE_KEYS.FILTERS] = [createDefaultRule({ id: 'old' })];

  const state = await storage.getAllState({ local, sync });
  assert.equal(state.settings.maxVideos, 77);
  assert.equal(state.filters[0].id, 'old');
  assert.ok(STORAGE_KEYS.FILTERS in sync.data);
  assert.ok(!(STORAGE_KEYS.FILTERS in local.data));
  assert.equal((await storage.getSettings({ local, sync })).maxVideos, 77);
});

test('when sync rejects writes, data is kept locally instead', async () => {
  const local = createArea();
  const sync = createArea({ failWrites: true });
  const areas = { local, sync };

  await storage.saveFilters([createDefaultRule({ id: 'r1' })], areas);
  assert.ok(STORAGE_KEYS.FILTERS in local.data);
  assert.equal((await storage.getFilters(areas))[0].id, 'r1');
});

test('learned Hide icons stay on this device, newest first, without duplicates', async () => {
  const local = createArea();
  const sync = createArea();
  const areas = { local, sync };

  assert.deepEqual(await storage.getHideIcons(areas), []);
  await storage.rememberHideIcon('aaaa0001-10', areas);
  await storage.rememberHideIcon('bbbb0002-12', areas);
  assert.deepEqual(await storage.rememberHideIcon('aaaa0001-10', areas), ['aaaa0001-10', 'bbbb0002-12']);
  assert.ok(STORAGE_KEYS.HIDE_ICONS in local.data);
  assert.ok(!(STORAGE_KEYS.HIDE_ICONS in sync.data));

  for (let i = 0; i < 12; i += 1) await storage.rememberHideIcon(`icon-${i}`, areas);
  assert.equal((await storage.getHideIcons(areas)).length, 8);

  assert.deepEqual(await storage.forgetHideIcon('icon-11', areas), (await storage.getHideIcons(areas)));
  assert.ok(!(await storage.getHideIcons(areas)).includes('icon-11'));
});
