(function () {
  'use strict';

  // Full-page editor for the whitelist: videos that filters never hide.
  const YT = window.YTAutoHide;

  const els = {
    countText: document.getElementById('countText'),
    addInput: document.getElementById('addInput'),
    addBtn: document.getElementById('addBtn'),
    addFeedback: document.getElementById('addFeedback'),
    searchInput: document.getElementById('searchInput'),
    removeSelectedBtn: document.getElementById('removeSelectedBtn'),
    clearAllBtn: document.getElementById('clearAllBtn'),
    selectAll: document.getElementById('selectAll'),
    shownText: document.getElementById('shownText'),
    list: document.getElementById('list'),
    emptyText: document.getElementById('emptyText')
  };

  let entries = [];
  const selected = new Set();
  let clearArmed = false;
  let clearArmTimer = null;

  function plural(n, word) {
    return `${n} ${word}${n === 1 ? '' : 's'}`;
  }

  function showFeedback(text, isError = false) {
    els.addFeedback.textContent = text;
    els.addFeedback.classList.toggle('error', isError);
    els.addFeedback.classList.toggle('hidden', !text);
  }

  function matchesSearch(entry, q) {
    if (!q) return true;
    return [entry.videoId, entry.title, entry.channelName]
      .filter(Boolean)
      .some((v) => v.toLowerCase().includes(q));
  }

  function shownEntries() {
    const q = els.searchInput.value.trim().toLowerCase();
    return entries.filter((e) => matchesSearch(e, q));
  }

  function formatDate(ts) {
    if (!ts) return '';
    try {
      return new Date(ts).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' });
    } catch (_) {
      return '';
    }
  }

  function renderRow(entry) {
    const li = document.createElement('li');
    li.className = 'wl-item';
    li.classList.toggle('selected', selected.has(entry.videoId));

    const check = document.createElement('input');
    check.type = 'checkbox';
    check.checked = selected.has(entry.videoId);
    check.setAttribute('aria-label', `Select ${entry.title || entry.videoId}`);
    check.addEventListener('change', () => {
      if (check.checked) selected.add(entry.videoId);
      else selected.delete(entry.videoId);
      li.classList.toggle('selected', check.checked);
      updateSelectionControls();
    });

    const url = `https://www.youtube.com/watch?v=${encodeURIComponent(entry.videoId)}`;

    const thumb = document.createElement('img');
    thumb.className = 'wl-thumb';
    thumb.alt = '';
    thumb.loading = 'lazy';
    thumb.src = `https://i.ytimg.com/vi/${encodeURIComponent(entry.videoId)}/mqdefault.jpg`;

    const info = document.createElement('div');
    info.className = 'wl-info';
    const link = document.createElement('a');
    link.href = url;
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    link.textContent = entry.title || 'Untitled video (open to see it)';
    const meta = document.createElement('div');
    meta.className = 'wl-meta';
    const id = document.createElement('code');
    id.textContent = entry.videoId;
    const parts = [entry.channelName, entry.addedAt ? `added ${formatDate(entry.addedAt)}` : ''].filter(Boolean);
    if (parts.length) meta.append(`${parts.join(' · ')} · `);
    meta.append(id);
    info.append(link, meta);

    const removeBtn = document.createElement('button');
    removeBtn.type = 'button';
    removeBtn.className = 'btn btn-secondary btn-sm';
    removeBtn.textContent = 'Remove';
    removeBtn.title = 'Filters apply to this video again';
    removeBtn.addEventListener('click', async () => {
      removeBtn.disabled = true;
      selected.delete(entry.videoId);
      await YT.unwhitelistVideo(entry.videoId);
      await load();
    });

    li.append(check, thumb, info, removeBtn);
    return li;
  }

  function updateSelectionControls() {
    const shown = shownEntries();
    const shownSelected = shown.filter((e) => selected.has(e.videoId)).length;
    els.selectAll.checked = shown.length > 0 && shownSelected === shown.length;
    els.selectAll.indeterminate = shownSelected > 0 && shownSelected < shown.length;
    els.removeSelectedBtn.disabled = selected.size === 0;
    els.removeSelectedBtn.textContent = selected.size ? `Remove selected (${selected.size})` : 'Remove selected';
  }

  function render() {
    // Drop selections of entries that are gone (removed here or in another window).
    const ids = new Set(entries.map((e) => e.videoId));
    for (const id of [...selected]) if (!ids.has(id)) selected.delete(id);

    els.countText.textContent = `${plural(entries.length, 'video')} on the list.`;
    els.clearAllBtn.disabled = entries.length === 0;

    const shown = shownEntries();
    els.list.replaceChildren(...shown.map(renderRow));
    els.shownText.textContent = shown.length !== entries.length ? `${shown.length} of ${entries.length} shown` : '';

    const empty = shown.length === 0;
    els.emptyText.classList.toggle('hidden', !empty);
    els.emptyText.textContent =
      entries.length === 0
        ? 'No whitelisted videos yet. Restore a hidden video in the popup, or add one above.'
        : 'No video matches the search.';
    updateSelectionControls();
  }

  async function load() {
    entries = await YT.getWhitelistEntries();
    render();
  }

  async function addFromInput() {
    const { ids, invalid } = YT.parseVideoIds(els.addInput.value);
    if (ids.length === 0) {
      showFeedback(
        invalid.length
          ? `Not a YouTube video link or ID: ${invalid.slice(0, 3).join(', ')}`
          : 'Paste a video link or an 11-character video ID first.',
        true
      );
      return;
    }
    const before = new Set(entries.map((e) => e.videoId));
    const fresh = ids.filter((id) => !before.has(id));
    await YT.whitelistVideo(fresh);
    const msgs = [];
    if (fresh.length) msgs.push(`Added ${plural(fresh.length, 'video')}.`);
    if (fresh.length < ids.length) msgs.push(`${plural(ids.length - fresh.length, 'video')} already on the list.`);
    if (invalid.length) msgs.push(`Skipped (not a video link): ${invalid.slice(0, 3).join(', ')}${invalid.length > 3 ? '…' : ''}`);
    showFeedback(msgs.join(' '), invalid.length > 0 && fresh.length === 0);
    els.addInput.value = invalid.join('\n');
    await load();
  }

  els.addBtn.addEventListener('click', addFromInput);
  els.addInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      addFromInput();
    }
  });

  els.searchInput.addEventListener('input', render);

  els.selectAll.addEventListener('change', () => {
    for (const e of shownEntries()) {
      if (els.selectAll.checked) selected.add(e.videoId);
      else selected.delete(e.videoId);
    }
    render();
  });

  els.removeSelectedBtn.addEventListener('click', async () => {
    if (!selected.size) return;
    const ids = [...selected];
    selected.clear();
    await YT.unwhitelistVideo(ids);
    showFeedback(`Removed ${plural(ids.length, 'video')}. Filters apply to them again.`);
    await load();
  });

  // Clearing everything takes a second click, so one stray click cannot wipe the list.
  els.clearAllBtn.addEventListener('click', async () => {
    if (!clearArmed) {
      clearArmed = true;
      els.clearAllBtn.textContent = 'Click again to clear all';
      clearArmTimer = setTimeout(() => {
        clearArmed = false;
        els.clearAllBtn.textContent = 'Clear all';
      }, 4000);
      return;
    }
    clearTimeout(clearArmTimer);
    clearArmed = false;
    els.clearAllBtn.textContent = 'Clear all';
    const n = entries.length;
    selected.clear();
    await YT.clearWhitelist();
    showFeedback(`Cleared ${plural(n, 'video')}.`);
    await load();
  });

  // Stay current when the popup restores a video while this page is open.
  if (chrome.storage && chrome.storage.onChanged) {
    chrome.storage.onChanged.addListener((changes, areaName) => {
      if (areaName !== 'local') return;
      if (changes[YT.STORAGE_KEYS.WHITELIST] || changes[YT.STORAGE_KEYS.WHITELIST_META]) load();
    });
  }

  load();
})();
