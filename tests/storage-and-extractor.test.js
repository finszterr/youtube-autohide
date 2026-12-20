'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const storage = require('../src/shared/storage.js');
const extractor = require('../src/content/extractor.js');

function createMockStorageArea() {
  const data = {};
  return {
    async get(keys) {
      const out = {};
      for (const k of Array.isArray(keys) ? keys : [keys]) {
        if (k in data) out[k] = structuredClone(data[k]);
      }
      return out;
    },
    async set(obj) {
      for (const [k, v] of Object.entries(obj)) {
        data[k] = structuredClone(v);
      }
    }
  };
}

test('storage defaults maxVideos to 30 and persists hidden videos cleanly', async () => {
  const area = createMockStorageArea();
  const initialSettings = await storage.getSettings(area);
  assert.equal(initialSettings.maxVideos, 30);
  assert.equal(initialSettings.enabled, true);
  assert.equal(initialSettings.dryRunMode, false);

  const updated = await storage.saveSettings({ maxVideos: 50 }, area);
  assert.equal(updated.maxVideos, 50);

  await storage.recordHiddenVideos(
    [
      { videoId: 'v1', title: 'First', hiddenAt: 1000 },
      { videoId: 'v2', title: 'Second', hiddenAt: 2000 }
    ],
    area
  );
  // Duplicate v1 with newer timestamp updates rather than duplicating
  await storage.recordHiddenVideos([{ videoId: 'v1', title: 'First Updated', hiddenAt: 3000 }], area);

  const hidden = await storage.getHiddenVideos(area);
  assert.equal(hidden.length, 2);
  assert.equal(hidden[0].videoId, 'v1');
  assert.equal(hidden[0].title, 'First Updated');

  await storage.whitelistVideo('v1', area);
  await storage.removeHiddenVideo('v1', area);
  const afterRemove = await storage.getHiddenVideos(area);
  const wl = await storage.getWhitelist(area);
  assert.equal(afterRemove.length, 1);
  assert.deepEqual(wl, ['v1']);
});

// Minimal DOM mock for extractor tests
function makeEl(tag, attrs = {}, text = '', children = []) {
  const el = {
    tagName: tag.toUpperCase(),
    attrs: { ...attrs },
    _text: text,
    children,
    parentElement: null,
    get textContent() {
      if (this._text) return this._text;
      return (this.children || []).map((c) => c.textContent).join(' ');
    },
    getAttribute(name) {
      return name in this.attrs ? this.attrs[name] : null;
    },
    matches(selector) {
      return selector.split(',').some((part) => matchSingle(this, part.trim()));
    },
    querySelector(selector) {
      return this.querySelectorAll(selector)[0] || null;
    },
    querySelectorAll(selector) {
      const out = [];
      const walk = (node) => {
        for (const child of node.children || []) {
          if (child.matches(selector)) out.push(child);
          walk(child);
        }
      };
      walk(this);
      return out;
    },
    closest(selector) {
      let cur = this;
      while (cur) {
        if (cur.matches(selector)) return cur;
        cur = cur.parentElement;
      }
      return null;
    }
  };
  for (const child of children) {
    child.parentElement = el;
  }
  return el;
}

function matchSingle(el, sel) {
  // Supports simple tag, #id, .class, [attr="val" (i)], [attr*="val"], [attr^="val"] and descendant spaces
  const parts = sel.match(/(?:[^\s\[]+|\[[^\]]*\])+/g) || [sel];
  if (parts.length > 1) {
    const last = parts[parts.length - 1];
    if (!matchSimple(el, last)) return false;
    let cur = el.parentElement;
    let idx = parts.length - 2;
    while (cur && idx >= 0) {
      if (matchSimple(cur, parts[idx])) idx -= 1;
      cur = cur.parentElement;
    }
    return idx < 0;
  }
  return matchSimple(el, sel);
}

function matchSimple(el, simple) {
  let rem = simple;
  const attrRegex = /\[([^\]=*^]+)(?:([*^]?)=["']?([^"'\]]+)["']?(?:\s+(i))?)?\]/g;
  let m;
  while ((m = attrRegex.exec(simple)) !== null) {
    const [, attr, op, val, ci] = m;
    const actual = el.attrs[attr];
    if (actual === undefined) return false;
    const lhs = ci ? actual.toLowerCase() : actual;
    const rhs = val !== undefined && ci ? val.toLowerCase() : val;
    if (op === '' && rhs !== undefined && lhs !== rhs) return false;
    if (op === '*' && !lhs.includes(rhs)) return false;
    if (op === '^' && !lhs.startsWith(rhs)) return false;
    rem = rem.replace(m[0], '');
  }
  const tagMatch = rem.match(/^([a-zA-Z0-9_-]+)/);
  if (tagMatch && el.tagName.toLowerCase() !== tagMatch[1].toLowerCase()) return false;
  const idMatch = rem.match(/#([a-zA-Z0-9_-]+)/);
  if (idMatch && el.attrs.id !== idMatch[1]) return false;
  const classMatches = [...rem.matchAll(/\.([a-zA-Z0-9_-]+)/g)];
  const clsList = (el.attrs.class || '').split(/\s+/);
  for (const cm of classMatches) {
    if (!clsList.includes(cm[1])) return false;
  }
  return true;
}

test('extractor extracts metadata from classic ytd-rich-item-renderer and modern yt-lockup-view-model', () => {
  const classicCard = makeEl('ytd-rich-item-renderer', {}, '', [
    makeEl('a', { id: 'video-title-link', href: '/watch?v=classic123' }, 'Classic Video Title'),
    makeEl('ytd-channel-name', {}, '', [
      makeEl('a', { href: '/@ClassicChannel' }, 'Classic Channel')
    ]),
    makeEl('ytd-thumbnail-overlay-time-status-renderer', {}, '', [
      makeEl('span', { id: 'text' }, '14:20')
    ]),
    makeEl('img', { id: 'img', src: 'https://i.ytimg.com/vi/classic123/hqdefault.jpg' })
  ]);

  const classic = extractor.extractVideoFromCard(classicCard);
  assert.equal(classic.videoId, 'classic123');
  assert.equal(classic.title, 'Classic Video Title');
  assert.equal(classic.channelName, 'Classic Channel');
  assert.equal(classic.channelHandle, '@ClassicChannel');
  assert.equal(classic.durationSeconds, 860);
  assert.equal(classic.isLive, false);
  assert.equal(classic.isShort, false);

  const lockupCard = makeEl('ytd-rich-item-renderer', {}, '', [
    makeEl('yt-lockup-view-model', {}, '', [
      makeEl('a', { class: 'yt-lockup-metadata-view-model__title', href: '/watch?v=modern456' }, 'Modern Lockup Video'),
      makeEl('div', { class: 'yt-content-metadata-view-model__metadata-row' }, '', [
        makeEl('a', { href: '/@ModernCreator' }, 'Modern Creator')
      ]),
      makeEl('yt-thumbnail-badge-view-model', {}, '', [
        makeEl('div', { class: 'badge-shape-wiz__text' }, 'LIVE')
      ])
    ])
  ]);

  const modern = extractor.extractVideoFromCard(lockupCard);
  assert.equal(modern.videoId, 'modern456');
  assert.equal(modern.title, 'Modern Lockup Video');
  assert.equal(modern.channelName, 'Modern Creator');
  assert.equal(modern.channelHandle, '@ModernCreator');
  assert.equal(modern.durationSeconds, null);
  assert.equal(modern.isLive, true);
  assert.equal(modern.thumbnailUrl, 'https://i.ytimg.com/vi/modern456/mqdefault.jpg');
});

test('extractor handles Wiz camelCase lockups with thumbnail link and avatar link before metadata', () => {
  const wizCard = makeEl('ytd-rich-item-renderer', {}, '', [
    makeEl('yt-lockup-view-model', {}, '', [
      // Thumbnail link appears first in DOM and contains duration badge
      makeEl('yt-thumbnail-view-model', {}, '', [
        makeEl('a', { class: 'ytLockupViewModelContentImage', href: '/watch?v=fridi154' }, '', [
          makeEl('yt-thumbnail-overlay-badge-view-model', {}, '', [
            makeEl('badge-shape', {}, '', [
              makeEl('div', { class: 'ytBadgeShapeText' }, '3:39')
            ])
          ])
        ])
      ]),
      makeEl('yt-lockup-metadata-view-model', {}, '', [
        // Channel avatar link appears before channel text, with empty textContent
        makeEl('yt-decorated-avatar-view-model', {}, '', [
          makeEl('a', { href: '/@FriderikuszPodcast' }, '')
        ]),
        makeEl('h3', {}, '', [
          makeEl(
            'a',
            { class: 'ytLockupMetadataViewModelTitle', href: '/watch?v=fridi154' },
            'EGY HUSZONÉVES CSILLAGÁSZ: Szabó Norton, az univerzumról (promo) /// Friderikusz Podcast 154.'
          )
        ]),
        makeEl('yt-content-metadata-view-model', {}, '', [
          makeEl('div', { class: 'ytContentMetadataViewModelMetadataRow' }, '', [
            makeEl('span', {}, 'Friderikusz Podcast')
          ]),
          makeEl('div', { class: 'ytContentMetadataViewModelMetadataRow' }, '', [
            makeEl('span', {}, '12K views')
          ])
        ])
      ])
    ])
  ]);

  const extracted = extractor.extractVideoFromCard(wizCard);
  assert.equal(extracted.videoId, 'fridi154');
  assert.equal(
    extracted.title,
    'EGY HUSZONÉVES CSILLAGÁSZ: Szabó Norton, az univerzumról (promo) /// Friderikusz Podcast 154.'
  );
  assert.equal(extracted.channelName, 'Friderikusz Podcast');
  assert.equal(extracted.channelHandle, '@FriderikuszPodcast');
  assert.equal(extracted.durationText, '3:39');
  assert.equal(extracted.durationSeconds, 219);
});

test('extractor extracts channel link inside ytLockupMetadataViewModelWithAvatar', () => {
  const { createDefaultRule } = require('../src/shared/constants.js');
  const { evaluateRule } = require('../src/shared/filter-engine.js');

  const card = makeEl('ytd-rich-item-renderer', {}, '', [
    makeEl('yt-lockup-view-model', {}, '', [
      makeEl(
        'yt-lockup-metadata-view-model',
        { class: 'ytLockupMetadataViewModelHost ytLockupMetadataViewModelWithAvatar' },
        '',
        [
          makeEl('a', { class: 'ytLockupMetadataViewModelAvatar', href: '/@leventeklubja' }, '', [
            makeEl('yt-decorated-avatar-view-model', {}, '')
          ]),
          makeEl('h3', { class: 'ytLockupMetadataViewModelHeadingReset' }, '', [
            makeEl(
              'a',
              { class: 'ytLockupMetadataViewModelTitle', href: '/watch?v=kiara01' },
              'Kiara Lord megkóstolná Ördög Nórát... | BARÁTSÁG EXTRÁKKAL'
            )
          ]),
          makeEl('yt-content-metadata-view-model', {}, '', [
            makeEl('div', { class: 'ytContentMetadataViewModelMetadataRow' }, '', [
              makeEl('a', { href: '/@leventeklubja' }, 'Lakatos Levente')
            ]),
            makeEl('div', { class: 'ytContentMetadataViewModelMetadataRow' }, '', [
              makeEl('span', {}, '50K views')
            ])
          ])
        ]
      )
    ])
  ]);

  const video = extractor.extractVideoFromCard(card);
  assert.equal(video.videoId, 'kiara01');
  assert.equal(video.channelName, 'Lakatos Levente');
  assert.equal(video.channelHandle, '@leventeklubja');

  const rule = createDefaultRule({
    name: 'Kiara Lord',
    channel: { mode: 'is', values: ['Lakatos Levente'] },
    titleConditions: [{ mode: 'contains', value: 'Kiara Lord', caseSensitive: true }]
  });
  assert.equal(evaluateRule(video, rule).matched, true);
});

test('extractor finds native menu button and Hide menu item inside ytd-popup-container', () => {
  const cardWithMenu = makeEl('ytd-rich-item-renderer', {}, '', [
    makeEl('div', { class: 'ytLockupMetadataViewModelMenuButton' }, '', [
      makeEl('button-view-model', { class: 'ytSpecButtonViewModelHost' }, '', [
        makeEl('button', { 'aria-label': 'More actions', 'aria-disabled': 'false' }, '')
      ])
    ])
  ]);

  const btn = extractor.findMenuButton(cardWithMenu);
  assert.ok(btn);
  assert.equal(btn.getAttribute('aria-label'), 'More actions');

  const doc = makeEl('body', {}, '', [
    makeEl('ytd-popup-container', {}, '', [
      makeEl('tp-yt-iron-dropdown', {}, '', [
        makeEl('yt-list-view-model', { role: 'menu' }, '', [
          makeEl('yt-list-item-view-model', {}, '', [
            makeEl('button', { role: 'menuitem' }, '', [
              makeEl('span', { class: 'ytListItemViewModelTitle' }, 'Add to queue')
            ])
          ]),
          makeEl('yt-list-item-view-model', {}, '', [
            makeEl('button', { role: 'menuitem' }, '', [
              makeEl('span', { class: 'ytListItemViewModelTitle' }, 'Hide')
            ])
          ])
        ])
      ])
    ])
  ]);

  const found = extractor.findHideMenuItem(doc);
  assert.ok(found.item);
  assert.equal(found.item.tagName, 'BUTTON');
  assert.deepEqual(found.labels, ['add to queue', 'hide']);

  const customDoc = makeEl('body', {}, '', [
    makeEl('ytd-popup-container', {}, '', [
      makeEl('tp-yt-iron-dropdown', {}, '', [
        makeEl('yt-list-view-model', { role: 'menu' }, '', [
          makeEl('yt-list-item-view-model', {}, '', [
            makeEl('button', { role: 'menuitem' }, '', [
              makeEl('span', { class: 'ytListItemViewModelTitle' }, 'CustomHideLabel')
            ])
          ])
        ])
      ])
    ])
  ]);
  assert.equal(extractor.findHideMenuItem(customDoc).item, null);
  assert.ok(extractor.findHideMenuItem(customDoc, 'CustomHideLabel').item);
});

test('menu-injector injects enabled ⋮ menu items and respects settings toggles', () => {
  const prevDoc = globalThis.document;
  function makeDomNode(tag) {
    const node = {
      tagName: tag.toUpperCase(),
      attrs: {},
      style: {},
      children: [],
      textContent: '',
      listeners: {},
      setAttribute(k, v) {
        this.attrs[k] = String(v);
      },
      getAttribute(k) {
        return k in this.attrs ? this.attrs[k] : null;
      },
      append(...items) {
        for (const it of items) this.appendChild(it);
      },
      appendChild(child) {
        child.parentElement = this;
        this.children.push(child);
        return child;
      },
      get lastElementChild() {
        return this.children[this.children.length - 1] || null;
      },
      addEventListener(ev, fn) {
        this.listeners[ev] = fn;
      },
      remove() {
        if (this.parentElement) {
          this.parentElement.children = this.parentElement.children.filter((c) => c !== this);
        }
      },
      querySelector(sel) {
        return this.querySelectorAll(sel)[0] || null;
      },
      querySelectorAll(sel) {
        const out = [];
        const walk = (n) => {
          for (const c of n.children || []) {
            if (sel === 'yt-list-view-model' && c.tagName === 'YT-LIST-VIEW-MODEL') out.push(c);
            else if (sel === '[data-ytah-menu="true"]' && c.attrs['data-ytah-menu'] === 'true') out.push(c);
            else if (sel === '[role="menuitem"]' && c.attrs.role === 'menuitem') out.push(c);
            walk(c);
          }
        };
        walk(this);
        return out;
      }
    };
    return node;
  }

  globalThis.document = {
    createElement: (tag) => makeDomNode(tag),
    createElementNS: (_ns, tag) => makeDomNode(tag)
  };

  try {
    // Load shared + extractor into globalThis.YTAutoHide as browser does
    globalThis.YTAutoHide = Object.assign(
      globalThis.YTAutoHide || {},
      require('../src/shared/constants.js'),
      require('../src/shared/parser.js'),
      require('../src/shared/filter-engine.js'),
      extractor
    );
    const menuInjector = require('../src/content/menu-injector.js');

    const dropdown = makeDomNode('tp-yt-iron-dropdown');
    const listView = makeDomNode('yt-list-view-model');
    dropdown.appendChild(listView);

    const sampleVideo = {
      videoId: 'v1',
      title: 'Test Video',
      channelName: 'Test Chan',
      channelHandle: '@TestChan',
      durationSeconds: 120
    };

    // All 3 enabled
    const injectedAll = menuInjector.injectCustomMenuItems(dropdown, sampleVideo, {
      menuShowCopyTitle: true,
      menuShowCopyHandle: true,
      menuShowCreateFilter: true
    });
    assert.equal(injectedAll, true);
    assert.equal(dropdown.querySelectorAll('[role="menuitem"]').length, 3);

    // Calling again for the same video & settings is an idempotent no-op (preserves existing DOM node)
    const firstSectionRef = listView.lastElementChild;
    const injectedAgain = menuInjector.injectCustomMenuItems(dropdown, sampleVideo, {
      menuShowCopyTitle: true,
      menuShowCopyHandle: true,
      menuShowCreateFilter: true
    });
    assert.equal(injectedAgain, true);
    assert.equal(listView.lastElementChild, firstSectionRef);

    // Only Copy Handle enabled (replaces previous section cleanly)
    const injectedOne = menuInjector.injectCustomMenuItems(dropdown, sampleVideo, {
      menuShowCopyTitle: false,
      menuShowCopyHandle: true,
      menuShowCreateFilter: false
    });
    assert.equal(injectedOne, true);
    const items = dropdown.querySelectorAll('[role="menuitem"]');
    assert.equal(items.length, 1);
    assert.equal(items[0].children[1].textContent, 'Copy channel');

    // All disabled
    const injectedNone = menuInjector.injectCustomMenuItems(dropdown, sampleVideo, {
      menuShowCopyTitle: false,
      menuShowCopyHandle: false,
      menuShowCreateFilter: false
    });
    assert.equal(injectedNone, false);
    assert.equal(dropdown.querySelectorAll('[data-ytah-menu="true"]').length, 0);
  } finally {
    globalThis.document = prevDoc;
  }
});

test('extractor extracts watchedPercent, membersOnly, upcoming, and Undo button', () => {
  const richCard = makeEl('ytd-rich-item-renderer', {}, '', [
    makeEl('a', { id: 'video-title-link', href: '/watch?v=status123' }, 'Upcoming Members Video'),
    makeEl('ytd-channel-name', {}, '', [makeEl('a', { href: '/@Creator' }, 'Creator')]),
    makeEl('ytd-thumbnail-overlay-time-status-renderer', { 'overlay-style': 'UPCOMING' }, '', [
      makeEl('span', { id: 'text' }, 'UPCOMING')
    ]),
    makeEl('ytd-thumbnail-overlay-resume-playback-renderer', {}, '', [
      makeEl('div', { id: 'progress', style: 'width: 94%;' })
    ]),
    makeEl('badge-shape', {}, '', [
      makeEl('div', { class: 'ytBadgeShapeText' }, 'Members only')
    ]),
    makeEl('ytd-notification-multi-action-renderer', {}, '', [
      makeEl('button', { 'aria-label': 'Undo' }, 'Undo')
    ])
  ]);

  const extracted = extractor.extractVideoFromCard(richCard);
  assert.equal(extracted.videoId, 'status123');
  assert.equal(extracted.isUpcoming, true);
  assert.equal(extracted.isLive, false);
  assert.equal(extracted.watchedPercent, 94);
  assert.equal(extracted.isWatched, true);
  assert.equal(extracted.isMembersOnly, true);

  const undoBtn = extractor.findUndoButton(richCard);
  assert.ok(undoBtn);
  assert.equal(undoBtn.textContent, 'Undo');
});

test('extractor skips [hidden] ytd-channel-name and matches JustVidman Terméklesen rule', () => {
  const { createDefaultRule } = require('../src/shared/constants.js');
  const { evaluateRule } = require('../src/shared/filter-engine.js');

  const searchStyleCard = makeEl('ytd-video-renderer', {}, '', [
    makeEl('a', { id: 'video-title', href: '/watch?v=CLvssPlJkWU' }, 'Karácsony 70 000 forintból | Terméklesen EXTRA #13'),
    makeEl('ytd-channel-name', { hidden: '' }, '', [
      makeEl('a', { href: '/@WrongHidden' }, 'WrongHidden')
    ]),
    makeEl('ytd-channel-name', { id: 'channel-name' }, '', [
      makeEl('a', { href: '/@JustVidman' }, 'JustVidman')
    ])
  ]);

  const video = extractor.extractVideoFromCard(searchStyleCard);
  assert.equal(video.videoId, 'CLvssPlJkWU');
  assert.equal(video.channelName, 'JustVidman');
  assert.equal(video.channelHandle, '@JustVidman');

  const rule = createDefaultRule({
    name: 'Terméklesen',
    channel: { mode: 'is', values: ['JustVidman'] },
    titleConditions: [{ mode: 'contains', value: 'Terméklesen', caseSensitive: false }]
  });
  assert.equal(evaluateRule(video, rule).matched, true);
});

test('storage reports an invalidated extension context with a recognizable error', async () => {
  const brokenArea = {
    async get() {
      throw new Error('Extension context invalidated.');
    },
    async set() {
      throw new Error('Extension context invalidated.');
    }
  };
  await assert.rejects(storage.getFilters(brokenArea), (err) => {
    assert.equal(err.code, 'EXTENSION_CONTEXT_INVALIDATED');
    assert.equal(storage.isContextInvalidatedError(err), true);
    return true;
  });
  assert.equal(storage.isContextInvalidatedError(new Error('something else')), false);
  assert.equal(storage.isExtensionContextValid(), true);
});

test('unwhitelistVideo removes a restored video so rules apply again', async () => {
  const area = createMockStorageArea();
  await storage.whitelistVideo('abc', area);
  await storage.whitelistVideo('def', area);
  assert.deepEqual(await storage.unwhitelistVideo('abc', area), ['def']);
  assert.deepEqual(await storage.getWhitelist(area), ['def']);
  assert.deepEqual(await storage.unwhitelistVideo('missing', area), ['def']);
});

test('extractor reads view count and upload age from the metadata line', () => {
  const lockup = makeEl('ytd-rich-item-renderer', {}, '', [
    makeEl('yt-lockup-view-model', {}, '', [
      makeEl('a', { class: 'yt-lockup-metadata-view-model__title', href: '/watch?v=meta789' }, 'Meta Video'),
      makeEl('yt-content-metadata-view-model', {}, '', [
        makeEl('div', { class: 'yt-content-metadata-view-model__metadata-row' }, '', [
          makeEl('a', { href: '/@FivePerc' }, '5 perc fizika')
        ]),
        makeEl('div', { class: 'yt-content-metadata-view-model__metadata-row' }, '', [
          makeEl('span', {}, '1,2 E megtekintés'),
          makeEl('span', {}, '•'),
          makeEl('span', {}, '3 napja')
        ])
      ])
    ])
  ]);
  const v = extractor.extractVideoFromCard(lockup);
  assert.equal(v.viewCount, 1200);
  assert.equal(v.viewCountText, '1,2 E megtekintés');
  assert.equal(v.uploadAgeSeconds, 3 * 86400);
  assert.equal(v.uploadedText, '3 napja');

  const classic = makeEl('ytd-rich-item-renderer', {}, '', [
    makeEl('a', { id: 'video-title-link', href: '/watch?v=classic999' }, 'Classic'),
    makeEl('div', { id: 'metadata-line' }, '', [
      makeEl('span', { class: 'inline-metadata-item' }, '987 views'),
      makeEl('span', { class: 'inline-metadata-item' }, 'Streamed 2 hours ago')
    ])
  ]);
  const c = extractor.extractVideoFromCard(classic);
  assert.equal(c.viewCount, 987);
  assert.equal(c.uploadAgeSeconds, 7200);
});

test('extractor reads the view count of a Shorts lockup', () => {
  const short = makeEl('ytd-rich-item-renderer', {}, '', [
    makeEl('ytm-shorts-lockup-view-model', {}, '', [
      makeEl('a', { class: 'shortsLockupViewModelHostEndpoint', href: '/shorts/short123' }, '', []),
      makeEl('h3', { class: 'shortsLockupViewModelHostMetadataTitle' }, '', [
        makeEl('span', {}, 'A short title')
      ]),
      makeEl('div', { class: 'shortsLockupViewModelHostMetadataSubhead' }, '', [
        makeEl('span', {}, '45 E megtekintés')
      ])
    ])
  ]);
  const v = extractor.extractVideoFromCard(short);
  assert.equal(v.videoId, 'short123');
  assert.equal(v.isShort, true);
  assert.equal(v.channelName, '');
  assert.equal(v.viewCount, 45000);
  assert.equal(v.uploadAgeSeconds, null);
});

test('extractor finds the upload age when views and age share one element or only the aria-label has it', () => {
  const combined = makeEl('ytd-rich-item-renderer', {}, '', [
    makeEl('yt-lockup-view-model', {}, '', [
      makeEl('a', { class: 'yt-lockup-metadata-view-model__title', href: '/watch?v=comb111' }, 'Combined'),
      makeEl('div', { class: 'ytContentMetadataViewModelMetadataRow' }, '', [
        makeEl('div', {}, '12 E megtekintés 2 hete')
      ])
    ])
  ]);
  const c = extractor.extractVideoFromCard(combined);
  assert.equal(c.viewCount, 12000);
  assert.equal(c.uploadAgeSeconds, 14 * 86400);
  assert.equal(c.uploadedText, '2 hete');

  const ariaOnly = makeEl('ytd-rich-item-renderer', {}, '', [
    makeEl(
      'a',
      {
        id: 'video-title-link',
        href: '/watch?v=aria222',
        'aria-label': 'Aria Video by Some Channel 1,234 views 5 days ago 10 minutes, 3 seconds'
      },
      'Aria Video'
    )
  ]);
  const a = extractor.extractVideoFromCard(ariaOnly);
  assert.equal(a.uploadAgeSeconds, 5 * 86400);
  assert.equal(a.uploadedText, '5 days ago');
  assert.equal(a.viewCount, null, 'view counts are not taken from the aria-label');
});

test('getFeedRoot picks the visible container for each page type', () => {
  const related = makeEl('div', { id: 'related' }, '', [
    makeEl('ytd-compact-video-renderer', {}, '', [
      makeEl('a', { id: 'thumbnail', href: '/watch?v=rel00000001' }, ''),
      makeEl('span', { id: 'video-title' }, 'Related video')
    ])
  ]);
  const watch = makeEl('ytd-watch-flexy', {}, '', [related]);
  const hiddenHome = makeEl('ytd-browse', { 'page-subtype': 'home', hidden: '' }, '', []);
  const doc = makeEl('html', {}, '', [hiddenHome, watch]);
  doc.querySelector = (sel) => doc.querySelectorAll(sel)[0] || null;

  assert.equal(extractor.getFeedRoot(doc, 'watch'), related);
  assert.equal(extractor.getFeedRoot(doc, 'search'), null);
  const cards = extractor.findVideoCards(doc, 'watch');
  assert.equal(cards.length, 1);
  const v = extractor.extractVideoFromCard(cards[0]);
  assert.equal(v.videoId, 'rel00000001');
  assert.equal(v.title, 'Related video');
});

test('channel-page lockups: views from the accessible label, no view text as channel name', () => {
  const card = makeEl('ytd-rich-item-renderer', {}, '', [
    makeEl('yt-lockup-view-model', {}, '', [
      makeEl(
        'a',
        { class: 'yt-lockup-metadata-view-model__title', href: '/watch?v=bori2980000' },
        'Orbán Gáspár lehet a legnagyobb show | Borízű hang #298'
      ),
      makeEl('yt-content-metadata-view-model', {}, '', [
        makeEl('div', { class: 'yt-content-metadata-view-model__metadata-row' }, '', [
          makeEl('span', { 'aria-label': '38 ezer megtekintés' }, '38 E'),
          makeEl('span', { 'aria-label': '5 nappal ezelőtt' }, '5 napja')
        ])
      ])
    ])
  ]);
  const v = extractor.extractVideoFromCard(card);
  assert.equal(v.title, 'Orbán Gáspár lehet a legnagyobb show | Borízű hang #298');
  assert.equal(v.viewCount, 38000);
  assert.equal(v.uploadAgeSeconds, 5 * 86400);
  assert.equal(v.channelName, '', 'the "38 E" count is not a channel name');

  const engine = require('../src/shared/filter-engine.js');
  const { createDefaultRule } = require('../src/shared/constants.js');
  const rule = createDefaultRule({ titleConditions: [{ mode: 'contains', value: 'borízű' }] });
  assert.equal(engine.evaluateVideo(v, [rule], { pageType: 'channel' }).action, 'hide');
});

test('on a channel page the channel name comes from the page header', () => {
  const header = makeEl('yt-page-header-view-model', {}, '', [makeEl('h1', {}, '444.hu')]);
  const doc = makeEl('html', {}, '', [header]);
  doc.querySelector = (sel) => doc.querySelectorAll(sel)[0] || null;
  doc.title = '444.hu - YouTube';
  assert.equal(extractor.getChannelPageName(doc), '444.hu');

  const titleOnly = makeEl('html', {}, '', []);
  titleOnly.querySelector = () => null;
  titleOnly.title = '444.hu - YouTube';
  assert.equal(extractor.getChannelPageName(titleOnly), '444.hu');

  const saved = { document: globalThis.document, location: globalThis.location };
  globalThis.document = doc;
  globalThis.location = { pathname: '/@negynegynegy/videos' };
  try {
    const card = makeEl('ytd-rich-item-renderer', {}, '', [
      makeEl('yt-lockup-view-model', {}, '', [
        makeEl('a', { class: 'yt-lockup-metadata-view-model__title', href: '/watch?v=bori2980000' }, 'Borízű hang #298'),
        makeEl('yt-content-metadata-view-model', {}, '', [
          makeEl('div', { class: 'yt-content-metadata-view-model__metadata-row' }, '', [
            makeEl('span', { 'aria-label': '38 ezer megtekintés' }, '38 E')
          ])
        ])
      ])
    ]);
    const v = extractor.extractVideoFromCard(card);
    assert.equal(v.channelName, '444.hu');
    assert.equal(v.channelHandle, '@negynegynegy');

    const engine = require('../src/shared/filter-engine.js');
    const { createDefaultRule } = require('../src/shared/constants.js');
    for (const value of ['444.hu', '@negynegynegy', 'negynegynegy']) {
      const rule = createDefaultRule({ channel: { mode: 'is', values: [value] } });
      assert.equal(engine.evaluateRule(v, rule).matched, true, value);
    }
  } finally {
    globalThis.document = saved.document;
    globalThis.location = saved.location;
  }
});
