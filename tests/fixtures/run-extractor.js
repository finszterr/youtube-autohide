'use strict';

// Runs extractor.js over a saved YouTube HTML fragment the way content.js does during a scan.
// Shared by tests/fixtures.test.js and tests/fixtures/make-expected.js.

const { JSDOM } = require('jsdom');
const extractor = require('../../src/content/extractor.js');

// The fields a fixture's expectations are written in (DOM references are left out).
const VIDEO_FIELDS = [
  'videoId',
  'url',
  'title',
  'channelName',
  'channelHandle',
  'channelUrl',
  'durationText',
  'durationSeconds',
  'isLive',
  'isUpcoming',
  'isShort',
  'watchedPercent',
  'isWatched',
  'isMembersOnly',
  'viewCount',
  'viewCountText',
  'uploadAgeSeconds',
  'uploadedText'
];

function pick(video) {
  const out = {};
  for (const f of VIDEO_FIELDS) out[f] = video[f];
  return out;
}

/**
 * @param {string} html  the fixture: a page fragment holding the feed container and its cards
 * @param {{pageType: string, pathname?: string}} opts  pathname is the page URL's path; it
 *        matters on channel pages, where the channel comes from the URL and the page header
 */
function runFixture(html, { pageType, pathname = '/' } = {}) {
  const dom = new JSDOM(`<!DOCTYPE html><html><head><title>YouTube</title></head><body><ytd-app><ytd-page-manager>${html}</ytd-page-manager></ytd-app></body></html>`, {
    url: `https://www.youtube.com${pathname}`
  });
  const doc = dom.window.document;

  // extractor.js reads location/document for channel pages, as in the browser.
  const saved = { location: globalThis.location, document: globalThis.document };
  globalThis.location = dom.window.location;
  globalThis.document = doc;
  try {
    const cards = extractor.findVideoCards(doc, pageType);
    const stats = {
      pageType,
      cardCount: cards.length,
      videoLinkCount: cards.length === 0 ? extractor.countVideoLinks(doc, pageType) : 0,
      elapsedMs: Infinity, // a saved page is fully loaded
      checkedCount: 0,
      unreadCount: 0,
      channelCheckedCount: 0,
      missingChannelCount: 0
    };
    const videos = [];
    for (const card of cards) {
      const video = extractor.extractVideoFromCard(card);
      stats.checkedCount += 1;
      if (!video) {
        stats.unreadCount += 1;
        videos.push(null);
        continue;
      }
      if (!video.isShort) {
        stats.channelCheckedCount += 1;
        if (!video.channelName && !video.channelHandle) stats.missingChannelCount += 1;
      }
      videos.push(pick(video));
    }
    const diagnostics = extractor.assessExtraction(stats);
    return { videos, stats, diagnostics, issueCodes: diagnostics.issues.map((i) => i.code) };
  } finally {
    for (const [k, v] of Object.entries(saved)) {
      if (v === undefined) delete globalThis[k];
      else globalThis[k] = v;
    }
    dom.window.close();
  }
}

module.exports = { runFixture, VIDEO_FIELDS };
