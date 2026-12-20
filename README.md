<p align="center">
  <img src="icons/icon128.png" width="96" alt="AutoHide for YouTube icon" />
</p>

<h1 align="center">AutoHide for YouTube</h1>

<p align="center">
  Clean up your YouTube feed automatically: hide the videos you don't want to see,<br />
  by channel, title, length, age, views and more.
</p>

<p align="center">
  <a href="../../releases/latest"><img alt="Latest release" src="https://img.shields.io/github/v/release/finszterr/youtube-autohide?label=release" /></a>
  <img alt="Firefox 140+" src="https://img.shields.io/badge/Firefox-140%2B-FF7139?logo=firefoxbrowser&logoColor=white" />
  <img alt="Chrome (MV3)" src="https://img.shields.io/badge/Chrome-MV3-4285F4?logo=googlechrome&logoColor=white" />
  <a href="LICENSE"><img alt="MIT License" src="https://img.shields.io/badge/license-MIT-green" /></a>
</p>

---

## What it does

Your Subscriptions page is full of Shorts, livestream reruns, videos you've already watched and
channels you only follow for one series. AutoHide for YouTube runs your own filter rules on every
page load and hides the matches, so the feed shows only what you actually want to watch.

On the Subscriptions page it uses **YouTube's own ⋮ → Hide**, so hidden videos stay hidden on
every device signed in to your account. Elsewhere (or if you prefer) it hides them in the page
only.

### Highlights

- **Filter rules that combine conditions**: all conditions in a rule must match.
  - **Channel**: is / is not / contains / does not contain (names or `@handles`, pick them from
    your subscriptions list)
  - **Title**: contains, does not contain, starts with, ends with, equals, or a regular expression
  - **Length**: shorter than, longer than, between, Shorts only, livestreams / premieres only
  - **Status**: watched (with a % threshold), unwatched, members-only, upcoming
  - **Upload age** and **view count**: "older than 2 weeks", "fewer than 1K views"
  - **Schedule**: only on certain days and between certain hours (for example: hide gaming
    videos Monday to Friday, 9:00 to 17:00)
- **"Always keep" rules** as exceptions that win over hide rules.
- **Works on more pages**: Subscriptions (on by default), Home, search results, the watch page's
  related videos and channel pages. Each rule can be limited to some of them.
- **Profiles** such as *Work* and *Free time*: switch your active rule set with one click.
- **Preview mode (dry run)**: highlight what a rule would hide before hiding anything, and see
  a live list of matches while you edit a rule.
- **Hide Shorts shelves** with one switch.
- **Extra items in YouTube's ⋮ menu**: *Copy video title*, *Copy channel*, and
  *Create AutoHide filter…*, which opens a rule prefilled from that video.
- **Hidden history**: search what was hidden and by which rule, restore a video (it then goes on
  a whitelist the filters never touch), export the list.
- **Toolbar badge** with the number of videos hidden on the current page, and per-rule counters.
- **Any YouTube language**: it finds YouTube's *Hide* menu item in any language, and reads view
  counts and upload dates in English, Hungarian, German and more.
- **Your settings travel with you**: rules and preferences sync through your browser account,
  and can be exported and imported as JSON.

### Privacy

No accounts, no servers, no analytics. Everything is stored in your browser's extension storage
(and in your browser's own sync, if you use it). The extension only runs on `www.youtube.com`
and asks only for the `storage`, `unlimitedStorage` (room for the hidden history and whitelist)
and `activeTab` permissions.

## Install

### Firefox

> A listing on **addons.mozilla.org** and a signed `.xpi` are on their way. Until then, Firefox
> can load the add-on temporarily.

If the [latest release](../../releases/latest) has an `.xpi` file, download it and open it with
Firefox (drag it onto a Firefox window, or *Add-ons* → ⚙ → *Install Add-on From File…*), then
confirm.

Otherwise:

1. Download `autohide_for_youtube-<version>.zip` from the
   [latest release](../../releases/latest).
2. Open `about:debugging#/runtime/this-firefox`, click **Load Temporary Add-on…** and choose the
   `.zip`.

Release Firefox only keeps unsigned add-ons until it restarts, so you'll need to load it again
after each restart.

Needs Firefox 140 or newer (Firefox for Android 142 or newer).

### Chrome, Edge, Brave and other Chromium browsers

The extension isn't in the Chrome Web Store, so it's installed in developer mode:

1. Download `autohide_for_youtube-<version>.zip` from the
   [latest release](../../releases/latest) and **unzip it** to a folder you'll keep (the browser
   loads it from there each time it starts).
2. Open `chrome://extensions` (Edge: `edge://extensions`).
3. Switch on **Developer mode** (top right).
4. Click **Load unpacked** and pick the unzipped folder (the one with `manifest.json` in it).
5. Pin the extension from the puzzle-piece menu so its icon is always at hand.

To update, unzip the new release over the same folder and press the ↻ reload button on the
extension's card.

## Getting started

1. Open [youtube.com/feed/subscriptions](https://www.youtube.com/feed/subscriptions).
2. Click the AutoHide icon in the toolbar and add a rule with one of the quick buttons
   (**+ Channel**, **+ Title**, **+ Length**, **+ Combined**, **+ Always Keep**), or use
   **⋮ → Create AutoHide filter…** on any video.
3. Not sure about a rule yet? Turn on **Preview mode** first: matches are highlighted instead of
   hidden.

Some recipes:

| Goal | Rule |
| --- | --- |
| No Shorts in Subscriptions | Length: *YouTube Shorts only* (and switch on *Hide Shorts shelves*) |
| Skip what you've already seen | Watched: *at least 90%* |
| Only full episodes from a channel | Channel *is* `@channel` + Length *shorter than* `20:00` |
| Keep one series, hide the rest of a channel | Hide: Channel *is* `@channel`; Always keep: Channel *is* `@channel` + Title *contains* `Episode` |
| No spoilers during the work week | Title *contains* `final`, schedule Mon–Fri |

By default AutoHide checks the newest **30** videos on Subscriptions, scrolling down to load them
if needed, and keeps checking further videos as you scroll. You can change all of this under
**Settings**.

## Recommended companion: Youtube Watchmarker

AutoHide for YouTube works well alongside [Youtube Watchmarker](https://sniklaus.com/youwatch),
especially on the Subscriptions page: AutoHide removes the videos you don't want, and Youtube
Watchmarker makes the ones that are left easier to get through.

## Development

Requires Node.js 22 or newer.

```powershell
npm install
npm test                 # unit and DOM fixture tests
npm run lint:firefox     # web-ext lint
npm run start:firefox    # run in a fresh Firefox profile with live reload
npm run build:firefox    # build dist/autohide_for_youtube-<version>.zip
```

In Chrome, load the repository folder itself with **Load unpacked**.

### Project layout

```
manifest.json            one Manifest V3 file for Chrome and Firefox
src/background/          toolbar badge and messaging
src/content/             runs on youtube.com: reads video cards, applies rules, ⋮ menu items
src/popup/               the toolbar popup (Filters, Hidden, Settings)
src/whitelist/           editor for restored / whitelisted videos
src/shared/              rule model, parsers, filter engine, storage (shared with the tests)
tests/                   node:test suites; tests/fixtures holds saved YouTube markup
```

When YouTube changes its page markup and something stops being detected, the popup shows a
warning. [tests/fixtures/README.md](tests/fixtures/README.md) explains how to capture the new
markup and turn it into a test.

### Making a release

1. Bump `version` in `manifest.json` and `package.json`.
2. Commit, then tag and push: `git tag v1.1.0 && git push origin v1.1.0`.
3. The [Release workflow](.github/workflows/release.yml) runs the tests, builds the zip and
   publishes a GitHub release with it. If the `AMO_JWT_ISSUER` and `AMO_JWT_SECRET` secrets are
   set, it also has Mozilla sign an `.xpi` and attaches that.

## License

[MIT](LICENSE)
