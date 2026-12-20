'use strict';

// Fixture tests: extractor.js run over saved YouTube HTML, parsed by a real DOM (jsdom).
// When YouTube changes its page markup, save fresh HTML next to these (see
// tests/fixtures/README.md); a failure then names the fixture, card and field that broke.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { createDom, rewriteIdSelectors } = require('./fixtures/dom.js');
const extractor = require('../src/content/extractor.js');
const { runFixture, VIDEO_FIELDS } = require('./fixtures/run-extractor.js');

const EXTRACTOR_DIR = path.join(__dirname, 'fixtures', 'extractor');
const MENUS_DIR = path.join(__dirname, 'fixtures', 'menus');

const fixtureNames = fs
  .readdirSync(EXTRACTOR_DIR)
  .filter((f) => f.endsWith('.html'))
  .map((f) => f.slice(0, -'.html'.length))
  .sort();

test('every extractor fixture has an expected-results file', () => {
  assert.ok(fixtureNames.length > 0, 'no fixtures found');
  for (const name of fixtureNames) {
    assert.ok(
      fs.existsSync(path.join(EXTRACTOR_DIR, `${name}.json`)),
      `${name}.html has no ${name}.json: create it with tests/fixtures/make-expected.js and review it`
    );
  }
});

for (const name of fixtureNames) {
  const jsonPath = path.join(EXTRACTOR_DIR, `${name}.json`);
  if (!fs.existsSync(jsonPath)) continue;

  test(`fixture ${name}: extracted videos and diagnostics match`, () => {
    const html = fs.readFileSync(path.join(EXTRACTOR_DIR, `${name}.html`), 'utf8');
    const expected = JSON.parse(fs.readFileSync(jsonPath, 'utf8'));
    const actual = runFixture(html, { pageType: expected.pageType, pathname: expected.pathname || '/' });

    // Every wrong field is listed at once, so one run shows everything a YouTube update broke.
    const problems = [];
    if (actual.videos.length !== expected.videos.length) {
      problems.push(`found ${actual.videos.length} cards, expected ${expected.videos.length}`);
    }
    expected.videos.forEach((want, i) => {
      const got = actual.videos[i];
      const label = want ? `card ${i + 1} (${want.videoId})` : `card ${i + 1}`;
      if (want === null || got === null || got === undefined) {
        if (want !== got) problems.push(`${label}: expected ${want === null ? 'unreadable' : 'a video'}, got ${got ? 'a video' : 'nothing'}`);
        return;
      }
      for (const field of VIDEO_FIELDS) {
        if (!(field in want)) continue;
        if (!Object.is(got[field], want[field])) {
          problems.push(`${label}.${field}: expected ${JSON.stringify(want[field])}, got ${JSON.stringify(got[field])}`);
        }
      }
    });
    const wantIssues = expected.expectedIssues || [];
    if (JSON.stringify(actual.issueCodes) !== JSON.stringify(wantIssues)) {
      problems.push(`diagnostics: expected [${wantIssues.join(', ')}], got [${actual.issueCodes.join(', ')}]`);
    }

    assert.deepEqual(problems, [], `\n${name}:\n  ${problems.join('\n  ')}`);
  });
}

// ---- Native Hide menu ----------------------------------------------------------------------

function loadDoc(html) {
  return createDom(html).window.document;
}

test('fixture DOM resolves repeated #ids inside each card, as browsers do', () => {
  assert.equal(rewriteIdSelectors('ytd-channel-name #text, a#video-title'), 'ytd-channel-name [id="text"], a[id="video-title"]');
  assert.equal(rewriteIdSelectors('a[href*="#x"] #y'), 'a[href*="#x"] [id="y"]');
  const doc = loadDoc('<div class="r"><b id="t"><i id="x">A</i></b></div><div class="r"><b id="t"><i id="x">B</i></b></div>');
  const second = doc.querySelectorAll('.r')[1];
  assert.equal(second.querySelector('#t #x').textContent, 'B');
  assert.equal(second.querySelector('#x').closest('#t').parentElement, second);
});

const MENU_EN = fs.readFileSync(path.join(MENUS_DIR, 'menu-en.html'), 'utf8');

// The same menu in a language whose "Hide" is not in the built-in list (Swahili).
const MENU_SW = MENU_EN.replace('>Add to queue<', '>Ongeza kwenye foleni<')
  .replace('>Save to Watch later<', '>Hifadhi kwenye Tazama Baadaye<')
  .replace('>Hide<', '>Ficha<')
  .replace('>Report<', '>Ripoti<');

test('menu fixture: Hide is found by its text and its icon fingerprint is reported', () => {
  const res = extractor.findHideMenuItem(loadDoc(MENU_EN));
  assert.ok(res.item, 'Hide item not found');
  assert.equal(res.matchedBy, 'label');
  assert.equal(res.item.getAttribute('role'), 'menuitem');
  assert.match(res.item.textContent, /Hide/);
  assert.deepEqual(res.labels, ['add to queue', 'save to watch later', 'hide']);
  assert.match(res.fingerprint, /^[0-9a-f]{8}-\d+$/);
});

test('menu fixture: in an unknown language Hide is found by the icon learned in English', () => {
  const learned = extractor.findHideMenuItem(loadDoc(MENU_EN)).fingerprint;

  const unknown = extractor.findHideMenuItem(loadDoc(MENU_SW));
  assert.equal(unknown.item, null, 'without a learned icon nothing may be clicked');

  const res = extractor.findHideMenuItem(loadDoc(MENU_SW), '', [learned]);
  assert.ok(res.item, 'Hide item not found by icon');
  assert.equal(res.matchedBy, 'icon');
  assert.match(res.item.textContent, /Ficha/);
});

test('menu fixture: the learned icon still works when YouTube reorders the menu', () => {
  const learned = extractor.findHideMenuItem(loadDoc(MENU_EN)).fingerprint;
  const doc = loadDoc(MENU_SW);
  const list = doc.querySelector('yt-list-view-model');
  list.prepend(list.lastElementChild); // move "Ripoti" (Report) to the top
  list.prepend(list.lastElementChild); // and "Ficha" (Hide) above it
  const res = extractor.findHideMenuItem(doc, '', [learned]);
  assert.match(res.item.textContent, /Ficha/);
});

test('menu fixture: an icon shared by two items is not trusted', () => {
  const learned = extractor.findHideMenuItem(loadDoc(MENU_EN)).fingerprint;
  const doc = loadDoc(MENU_SW);
  const list = doc.querySelector('yt-list-view-model');
  const items = list.querySelectorAll('yt-list-item-view-model');
  const hidePath = items[2].querySelector('path').getAttribute('d');
  items[3].querySelector('path').setAttribute('d', hidePath);
  assert.equal(extractor.findHideMenuItem(doc, '', [learned]).item, null);
});

test('menu fixture: AutoHide\'s own injected items are never taken for Hide', () => {
  const doc = loadDoc(MENU_EN.replace('>Hide<', '>Elrejtés helyett<'));
  const list = doc.querySelector('yt-list-view-model');
  const ours = doc.createElement('div');
  ours.setAttribute('data-ytah-menu', 'true');
  ours.innerHTML = '<button role="menuitem"><span>Hide</span></button>';
  list.appendChild(ours);
  assert.equal(extractor.findHideMenuItem(doc).item, null);
});

test('menu fixture: findMenuItemFor maps a click on the icon or text to the whole item', () => {
  const doc = loadDoc(MENU_EN);
  const items = doc.querySelectorAll('yt-list-item-view-model');
  assert.equal(extractor.findMenuItemFor(items[2].querySelector('path')), items[2]);
  assert.equal(extractor.findMenuItemFor(items[2].querySelector('span[role="text"]')), items[2]);
  assert.equal(
    extractor.getMenuItemFingerprint(items[2]),
    extractor.findHideMenuItem(doc).fingerprint
  );
});

test('menu fixture: the Undo button of the "Video hidden" box is found in any language', () => {
  const doc = loadDoc(fs.readFileSync(path.join(MENUS_DIR, 'video-hidden-box.html'), 'utf8'));
  const card = doc.querySelector('ytd-rich-item-renderer');
  const undo = extractor.findUndoButton(card);
  assert.ok(undo, 'Undo button not found');
  assert.equal(undo.getAttribute('aria-label'), 'Desfazer');
});

// ---- Diagnostics thresholds ----------------------------------------------------------------

test('assessExtraction: an empty page only warns after the grace period, on pages that are never empty', () => {
  const empty = { cardCount: 0, videoLinkCount: 0 };
  assert.equal(extractor.assessExtraction({ ...empty, pageType: 'subscriptions', elapsedMs: 2000 }).ok, true);
  assert.deepEqual(
    extractor.assessExtraction({ ...empty, pageType: 'subscriptions', elapsedMs: 9000 }).issues.map((i) => i.code),
    ['no-videos']
  );
  // Search results and channel tabs can legitimately be empty.
  assert.equal(extractor.assessExtraction({ ...empty, pageType: 'search', elapsedMs: 9000 }).ok, true);
  assert.equal(extractor.assessExtraction({ ...empty, pageType: 'channel', elapsedMs: 9000 }).ok, true);
});

test('assessExtraction: a few unreadable cards (ads, playlists) are tolerated', () => {
  const ok = extractor.assessExtraction({
    pageType: 'home',
    cardCount: 20,
    checkedCount: 20,
    unreadCount: 3,
    channelCheckedCount: 17,
    missingChannelCount: 2
  });
  assert.equal(ok.ok, true);
  const tooFew = extractor.assessExtraction({ pageType: 'home', cardCount: 2, checkedCount: 2, unreadCount: 2 });
  assert.equal(tooFew.ok, true, 'two cards are too few to judge');
  const bad = extractor.assessExtraction({ pageType: 'home', cardCount: 10, checkedCount: 10, unreadCount: 6 });
  assert.deepEqual(bad.issues.map((i) => i.code), ['no-title']);
  assert.match(bad.issues[0].message, /6 of 10/);
});
