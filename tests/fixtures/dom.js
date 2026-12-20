'use strict';

// A jsdom document for fixture tests that resolves "#id" selectors the way browsers do.
//
// YouTube repeats ids in every card (#video-title, #channel-name, #text, ...). jsdom's selector
// engine looks "#id" up document-wide, so inside the second card `card.querySelector('#x')`
// finds nothing or the first card's element. Rewriting "#x" to the equivalent "[id="x"]"
// makes matching scoped and correct, so the tests exercise the same selectors as Chrome.

const { JSDOM } = require('jsdom');

/** Rewrites #id tokens outside of [attribute] parts and quoted strings. */
function rewriteIdSelectors(selector) {
  if (typeof selector !== 'string' || !selector.includes('#')) return selector;
  let out = '';
  let bracket = 0;
  let quote = '';
  for (let i = 0; i < selector.length; i += 1) {
    const ch = selector[i];
    if (quote) {
      out += ch;
      if (ch === '\\') {
        out += selector[i + 1] || '';
        i += 1;
      } else if (ch === quote) quote = '';
      continue;
    }
    if (ch === '"' || ch === "'") quote = ch;
    else if (ch === '[') bracket += 1;
    else if (ch === ']') bracket -= 1;
    else if (ch === '#' && bracket === 0) {
      const m = /^[A-Za-z_][\w-]*/.exec(selector.slice(i + 1));
      if (m) {
        out += `[id="${m[0]}"]`;
        i += m[0].length;
        continue;
      }
    }
    out += ch;
  }
  return out;
}

function patchSelectors(window) {
  for (const proto of [window.Element.prototype, window.Document.prototype, window.DocumentFragment.prototype]) {
    for (const name of ['querySelector', 'querySelectorAll', 'matches', 'closest']) {
      const original = proto[name];
      if (typeof original !== 'function') continue;
      Object.defineProperty(proto, name, {
        configurable: true,
        writable: true,
        value(selector) {
          return original.call(this, rewriteIdSelectors(selector));
        }
      });
    }
  }
}

function createDom(bodyHtml, { url = 'https://www.youtube.com/', title = 'YouTube', ...jsdomOptions } = {}) {
  const dom = new JSDOM(`<!DOCTYPE html><html><head><title>${title}</title></head><body>${bodyHtml}</body></html>`, { url, ...jsdomOptions });
  patchSelectors(dom.window);
  return dom;
}

module.exports = { createDom, rewriteIdSelectors };
