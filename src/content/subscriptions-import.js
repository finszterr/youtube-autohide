(function (root) {
  'use strict';

  // On youtube.com/feed/channels ("All subscriptions") offers to import the subscribed channels,
  // so channel rules can be filled in from a list instead of typed by hand.

  const YT = root.YTAutoHide;
  if (!YT || typeof document === 'undefined') return;

  const HOST_ID = 'yt-autohide-subs-import';
  const CHANNELS_PATH = '/feed/channels';
  const SCROLL_WAIT_MS = 900;
  const MAX_IDLE_ROUNDS = 4; // stop after this many scrolls in a row that load nothing new
  const MAX_ROUNDS = 150;

  let running = false;
  let cancelled = false;
  let dismissed = false;

  function isChannelsPage() {
    return location.pathname.replace(/\/+$/, '') === CHANNELS_PATH;
  }

  function sleep(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  function removePanel() {
    const host = document.getElementById(HOST_ID);
    if (host) host.remove();
  }

  function ensurePanel() {
    let host = document.getElementById(HOST_ID);
    if (host) return host.shadowRoot;
    host = document.createElement('div');
    host.id = HOST_ID;
    host.style.cssText = 'position:fixed;right:16px;bottom:16px;z-index:2147483640;font-family:Roboto,Arial,sans-serif;';
    const shadow = host.attachShadow({ mode: 'open' });
    shadow.innerHTML = `
      <style>
        .card { width: 280px; background: rgba(20,20,24,0.96); color: #f4f4f5; border: 1px solid rgba(255,255,255,0.14);
          border-radius: 12px; padding: 12px 14px; font-size: 12.5px; line-height: 1.4; box-shadow: 0 10px 30px rgba(0,0,0,0.45); }
        .head { display: flex; justify-content: space-between; align-items: center; font-weight: 700; margin-bottom: 6px; }
        .msg { color: #d4d4d8; }
        .row { display: flex; gap: 8px; margin-top: 10px; }
        button { border: none; border-radius: 999px; padding: 6px 12px; font-size: 12px; font-weight: 600; cursor: pointer; }
        .primary { background: #ef4444; color: #fff; }
        .primary:hover { background: #dc2626; }
        .ghost { background: rgba(255,255,255,0.1); color: #f4f4f5; }
        .ghost:hover { background: rgba(255,255,255,0.2); }
        .close { background: transparent; color: #a1a1aa; padding: 2px 6px; }
        .close:hover { color: #fff; }
        [hidden] { display: none !important; }
      </style>
      <div class="card">
        <div class="head"><span>AutoHide for YouTube</span><button class="close" id="close" title="Close">✕</button></div>
        <div class="msg" id="msg"></div>
        <div class="row">
          <button class="primary" id="import">Import subscriptions</button>
          <button class="ghost" id="cancel" hidden>Stop</button>
        </div>
      </div>`;
    shadow.getElementById('close').addEventListener('click', () => {
      cancelled = true;
      dismissed = true;
      removePanel();
    });
    shadow.getElementById('cancel').addEventListener('click', () => {
      cancelled = true;
    });
    shadow.getElementById('import').addEventListener('click', () => {
      runImport();
    });
    (document.body || document.documentElement).appendChild(host);
    return shadow;
  }

  function setPanel(message, { busy = false, done = false } = {}) {
    const shadow = ensurePanel();
    shadow.getElementById('msg').textContent = message;
    const importBtn = shadow.getElementById('import');
    importBtn.hidden = busy;
    importBtn.textContent = done ? 'Import again' : 'Import subscriptions';
    shadow.getElementById('cancel').hidden = !busy;
  }

  async function showOffer() {
    if (dismissed || running) return;
    let existing = { channels: [], importedAt: 0 };
    try {
      existing = await YT.getSubscriptions();
    } catch (_) {
      return; // extension reloaded
    }
    const known = existing.channels.length
      ? ` (${existing.channels.length} imported on ${new Date(existing.importedAt).toLocaleDateString()})`
      : '';
    setPanel(`Import the channels you are subscribed to, to pick them when you create a channel filter${known}. The page scrolls down by itself to load the whole list.`);
  }

  async function runImport() {
    if (running) return;
    running = true;
    cancelled = false;
    const startY = window.scrollY;
    try {
      let count = YT.extractSubscribedChannels(document).length;
      let idle = 0;
      for (let round = 0; round < MAX_ROUNDS && idle < MAX_IDLE_ROUNDS && !cancelled; round += 1) {
        setPanel(`Loading the list… ${count} channels so far.`, { busy: true });
        window.scrollTo(0, document.documentElement.scrollHeight);
        await sleep(SCROLL_WAIT_MS);
        const next = YT.extractSubscribedChannels(document).length;
        idle = next > count ? 0 : idle + 1;
        count = next;
      }
      const channels = YT.extractSubscribedChannels(document);
      if (channels.length === 0) {
        setPanel('No channels were found on this page. If you see your subscriptions here, YouTube has probably changed its page layout.', { done: true });
        return;
      }
      const saved = await YT.saveSubscriptions(channels);
      const partial = cancelled ? ' (stopped early: import again to load the rest)' : '';
      setPanel(`Imported ${saved.channels.length} channels${partial}. In the AutoHide popup, use "From subscriptions" when you create a channel filter.`, { done: true });
    } catch (err) {
      setPanel(`Import failed: ${err && err.message ? err.message : err}`, { done: true });
    } finally {
      window.scrollTo(0, startY);
      running = false;
    }
  }

  function onNavigate() {
    if (isChannelsPage()) {
      // The list renders after navigation finishes; offer once it is there.
      setTimeout(showOffer, 600);
    } else {
      cancelled = true;
      dismissed = false;
      removePanel();
    }
  }

  window.addEventListener('yt-navigate-finish', onNavigate);
  window.addEventListener('popstate', onNavigate);
  onNavigate();
})(typeof globalThis !== 'undefined' ? globalThis : this);
