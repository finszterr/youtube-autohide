# Extractor fixtures

`tests/fixtures.test.js` runs `src/content/extractor.js` over saved YouTube HTML, parsed by a
real DOM (jsdom), and compares what it reads with a reviewed expected-results file. When
YouTube changes its page markup, a fresh capture shows at once which page, card and field
broke.

The fixtures that ship with the project were written by hand in the shape of YouTube's
markup (view-model "lockup" cards, classic Polymer cards, search rows, watch-page sidebar,
channel tab, the ⋮ menu). Real captures are better: add them next to these.

## Layout

- `extractor/<name>.html`: a page fragment: the feed container (`ytd-browse`,
  `ytd-search` or `ytd-watch-flexy` with `#related`) holding the cards.
- `extractor/<name>.json`: `pageType`, `pathname`, the expected diagnostics
  (`expectedIssues`) and one entry per card (`null` for a card that must stay unreadable).
  Fields left out of an entry are not checked.
- `menus/`: the ⋮ menu and the "Video hidden" box, used by the native Hide tests.

## Adding a capture after a YouTube update

1. Open the page on youtube.com, scroll so a few videos are loaded, and run this in the
   DevTools console. It copies the visible feed container with its first 6 cards:

   ```js
   (() => {
     const root = document.querySelector(
       'ytd-browse:not([hidden]), ytd-search:not([hidden]), ytd-watch-flexy:not([hidden])'
     );
     const cards = [...root.querySelectorAll(
       'ytd-rich-item-renderer, ytd-video-renderer, ytd-compact-video-renderer, yt-lockup-view-model'
     )].filter((c) => !c.parentElement.closest('ytd-rich-item-renderer, ytd-video-renderer, yt-lockup-view-model'))
       .slice(0, 6);
     const shell = root.cloneNode(false);
     const holder = root.tagName === 'YTD-WATCH-FLEXY' ? document.createElement('div') : shell;
     if (holder !== shell) { holder.id = 'related'; shell.appendChild(holder); }
     cards.forEach((c) => holder.appendChild(c.cloneNode(true)));
     shell.querySelectorAll('script, style, svg defs').forEach((n) => n.remove());
     copy(shell.outerHTML);
     return `${cards.length} cards copied`;
   })();
   ```

2. Paste it into `tests/fixtures/extractor/<page>-<date>.html`.
3. Write its expected results from what the extractor reads today
   (`MSYS_NO_PATHCONV=1` is needed in Git Bash only, so the path is passed as written):

   ```sh
   node tests/fixtures/make-expected.js tests/fixtures/extractor/<page>-<date>.html subscriptions /feed/subscriptions
   ```

   pageType is one of `subscriptions`, `home`, `search`, `watch`, `channel`.
4. Check every value in the written `.json` against the page. Where the extractor read
   something wrong, correct the expectation by hand: the test then fails until
   `extractor.js` is fixed.
5. `npm test`.

## Note on the test DOM

`dom.js` builds the jsdom documents. YouTube repeats ids in every card (`#video-title`,
`#text`, ...), and jsdom's selector engine resolves `#id` document-wide, so inside the second
card it would find the first card's element or nothing. `dom.js` rewrites `#id` to the
equivalent `[id="id"]` so matching works per card, as in Chrome. Always create fixture
documents with `createDom()`.

`channels/feed-channels.html` is the "All subscriptions" page (youtube.com/feed/channels)
used by the subscriptions import.
