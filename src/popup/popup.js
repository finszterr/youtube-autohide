(function () {
  'use strict';

  const YT = window.YTAutoHide;
  const SUBSCRIPTIONS_URL = 'https://www.youtube.com/feed/subscriptions';

  let appState = {
    settings: { ...YT.DEFAULT_SETTINGS },
    filters: [],
    hiddenVideos: [],
    whitelist: []
  };

  let editingRuleId = null;
  let editorTitleConditions = [];
  let clearHiddenArmed = false;
  let clearHiddenTimer = null;

  // DOM references
  const els = {
    masterEnabled: document.getElementById('masterEnabled'),
    statusText: document.getElementById('statusText'),
    statusActions: document.getElementById('statusActions'),
    scanDrawer: document.getElementById('scanDrawer'),
    closeScanDrawerBtn: document.getElementById('closeScanDrawerBtn'),
    scanSamplesList: document.getElementById('scanSamplesList'),
    filtersCountBadge: document.getElementById('filtersCountBadge'),
    hiddenCountBadge: document.getElementById('hiddenCountBadge'),
    tabs: Array.from(document.querySelectorAll('.tab')),
    panels: {
      filters: document.getElementById('tab-filters'),
      hidden: document.getElementById('tab-hidden'),
      settings: document.getElementById('tab-settings')
    },
    quickMaxVideos: document.getElementById('quickMaxVideos'),
    quickAddButtons: Array.from(document.querySelectorAll('[data-preset]')),
    ruleForm: document.getElementById('ruleForm'),
    editorTitle: document.getElementById('editorTitle'),
    cancelEditBtn: document.getElementById('cancelEditBtn'),
    cancelRuleBtn: document.getElementById('cancelRuleBtn'),
    ruleNameInput: document.getElementById('ruleNameInput'),
    channelModeSelect: document.getElementById('channelModeSelect'),
    channelValuesInput: document.getElementById('channelValuesInput'),
    addTitleCondBtn: document.getElementById('addTitleCondBtn'),
    titleConditionsList: document.getElementById('titleConditionsList'),
    lengthModeSelect: document.getElementById('lengthModeSelect'),
    lengthInputsRow: document.getElementById('lengthInputsRow'),
    lengthMinWrap: document.getElementById('lengthMinWrap'),
    lengthMaxWrap: document.getElementById('lengthMaxWrap'),
    lengthMinInput: document.getElementById('lengthMinInput'),
    lengthMaxInput: document.getElementById('lengthMaxInput'),
    includeShortsWrap: document.getElementById('includeShortsWrap'),
    includeShortsInput: document.getElementById('includeShortsInput'),
    lengthHint: document.getElementById('lengthHint'),
    ruleFormError: document.getElementById('ruleFormError'),
    rulesList: document.getElementById('rulesList'),
    hiddenSearchInput: document.getElementById('hiddenSearchInput'),
    exportHiddenBtn: document.getElementById('exportHiddenBtn'),
    clearHiddenBtn: document.getElementById('clearHiddenBtn'),
    hiddenList: document.getElementById('hiddenList'),
    settingsMaxVideos: document.getElementById('settingsMaxVideos'),
    settingsHideMode: document.getElementById('settingsHideMode'),
    settingsCollapseNative: document.getElementById('settingsCollapseNative'),
    settingsCustomHideLabels: document.getElementById('settingsCustomHideLabels'),
    settingsAutoScroll: document.getElementById('settingsAutoScroll'),
    settingsRehideStored: document.getElementById('settingsRehideStored'),
    settingsShowBanner: document.getElementById('settingsShowBanner'),
    settingsMenuCopyTitle: document.getElementById('settingsMenuCopyTitle'),
    settingsMenuCopyHandle: document.getElementById('settingsMenuCopyHandle'),
    settingsMenuCreateFilter: document.getElementById('settingsMenuCreateFilter'),
    whitelistCountText: document.getElementById('whitelistCountText'),
    clearWhitelistBtn: document.getElementById('clearWhitelistBtn'),
    exportConfigBtn: document.getElementById('exportConfigBtn'),
    importConfigInput: document.getElementById('importConfigInput'),
    settingsFeedback: document.getElementById('settingsFeedback')
  };

  function getActiveTab() {
    return new Promise((resolve) => {
      if (!chrome.tabs || !chrome.tabs.query) {
        resolve(null);
        return;
      }
      chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
        resolve(tabs && tabs[0] ? tabs[0] : null);
      });
    });
  }

  function sendTabMessage(tabId, message) {
    return new Promise((resolve) => {
      if (!chrome.tabs || !chrome.tabs.sendMessage || !tabId) {
        resolve(null);
        return;
      }
      chrome.tabs.sendMessage(tabId, message, (resp) => {
        if (chrome.runtime.lastError) {
          resolve(null);
          return;
        }
        resolve(resp || null);
      });
    });
  }

  async function refreshActiveTabStatus() {
    const tab = await getActiveTab();
    els.statusActions.textContent = '';

    const isSubUrl =
      tab &&
      typeof tab.url === 'string' &&
      tab.url.startsWith('https://www.youtube.com/feed/subscriptions');

    if (tab && tab.id) {
      const status = await sendTabMessage(tab.id, { type: 'GET_STATUS' });
      if (status && status.isSubscriptionsPage) {
        els.statusText.textContent = status.enabled
          ? `Active: ${status.hiddenCount} hidden (${status.inspectedCount}/${status.maxVideos} checked)`
          : 'Paused on Subscriptions feed';

        const inspectBtn = document.createElement('button');
        inspectBtn.className = 'btn btn-ghost btn-sm';
        inspectBtn.textContent = 'Scanned';
        inspectBtn.title = 'Inspect what videos were scanned on this tab';
        inspectBtn.addEventListener('click', () => {
          renderScanSamples(status);
          els.scanDrawer.classList.toggle('hidden');
        });

        const rescanBtn = document.createElement('button');
        rescanBtn.className = 'btn btn-secondary btn-sm';
        rescanBtn.textContent = 'Rescan';
        rescanBtn.addEventListener('click', async () => {
          await sendTabMessage(tab.id, { type: 'RESCAN' });
          setTimeout(refreshActiveTabStatus, 350);
        });
        els.statusActions.append(inspectBtn, rescanBtn);
        if (!els.scanDrawer.classList.contains('hidden')) {
          renderScanSamples(status);
        }
        return;
      }
    }

    if (isSubUrl) {
      els.statusText.textContent = 'Reload Subscriptions tab to activate';
      return;
    }

    els.statusText.textContent = 'Not on YouTube Subscriptions';
    const openBtn = document.createElement('button');
    openBtn.className = 'btn btn-secondary btn-sm';
    openBtn.textContent = 'Open Feed';
    openBtn.addEventListener('click', () => {
      chrome.tabs.create({ url: SUBSCRIPTIONS_URL });
    });
    els.statusActions.appendChild(openBtn);
  }

  function renderScanSamples(status) {
    const samples = (status && status.samples) || [];
    els.scanSamplesList.textContent = '';

    const summary = document.createElement('div');
    summary.className = 'hint';
    summary.textContent = `Cards found on page: ${status.totalCardsFound ?? 0} · Inspected: ${status.inspectedCount ?? 0}/${status.maxVideos ?? 30}`;
    els.scanSamplesList.appendChild(summary);

    if (samples.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'hint';
      empty.textContent = 'No videos scanned yet on this tab.';
      els.scanSamplesList.appendChild(empty);
      return;
    }
    samples.forEach((s, idx) => {
      const row = document.createElement('div');
      row.className = `scan-sample-row${s.action === 'hide' ? ' is-hidden' : ''}`;

      const top = document.createElement('div');
      top.textContent = `#${idx + 1} ${s.title}`;

      const meta = document.createElement('div');
      meta.className = 'scan-sample-meta';
      const chan = s.channelName || s.channelHandle || '(no channel extracted)';
      const dur = s.durationText || 'no duration';
      const verdict = s.action === 'hide' ? `HIDDEN (${s.reason})` : 'kept';
      meta.textContent = `${chan} · ${dur} · ${verdict}`;

      row.append(top, meta);
      els.scanSamplesList.appendChild(row);
    });
  }

  async function loadAndRender() {
    appState = await YT.getAllState();
    renderHeaderAndSettings();
    renderRulesList();
    renderHiddenList();
    refreshActiveTabStatus();
  }

  function renderHeaderAndSettings() {
    const s = appState.settings;
    els.masterEnabled.checked = Boolean(s.enabled);
    els.quickMaxVideos.value = String(s.maxVideos);
    els.settingsMaxVideos.value = String(s.maxVideos);
    els.settingsHideMode.value = s.hideMode || 'native';
    els.settingsCollapseNative.checked = Boolean(s.collapseNativePlaceholder);
    els.settingsCustomHideLabels.value = s.customHideLabels || '';
    els.settingsAutoScroll.checked = Boolean(s.autoScrollToLimit);
    els.settingsRehideStored.checked = Boolean(s.rehideStored);
    els.settingsShowBanner.checked = Boolean(s.showBanner);
    els.settingsMenuCopyTitle.checked = s.menuShowCopyTitle !== false;
    els.settingsMenuCopyHandle.checked = s.menuShowCopyHandle !== false;
    els.settingsMenuCreateFilter.checked = s.menuShowCreateFilter !== false;

    const activeCount = appState.filters.filter((r) => r.enabled).length;
    els.filtersCountBadge.textContent = String(activeCount);
    els.hiddenCountBadge.textContent = String(appState.hiddenVideos.length);

    const wlCount = appState.whitelist.length;
    els.whitelistCountText.textContent = `${wlCount} restored video${wlCount === 1 ? '' : 's'}`;
  }

  // ---- Rule Editor ----
  function openRuleEditor(preset = 'combined', existingRule = null) {
    els.ruleFormError.classList.add('hidden');
    els.ruleFormError.textContent = '';

    if (existingRule) {
      editingRuleId = existingRule.id;
      els.editorTitle.textContent = 'Edit Filter Rule';
      els.ruleNameInput.value = existingRule.name || '';
      els.channelModeSelect.value = (existingRule.channel && existingRule.channel.mode) || 'any';
      els.channelValuesInput.value =
        existingRule.channel && Array.isArray(existingRule.channel.values)
          ? existingRule.channel.values.join(', ')
          : '';

      editorTitleConditions =
        Array.isArray(existingRule.titleConditions) && existingRule.titleConditions.length > 0
          ? existingRule.titleConditions.map((c) => ({ ...c }))
          : [];

      const len = existingRule.length || {};
      els.lengthModeSelect.value = len.mode || 'any';
      els.lengthMinInput.value =
        len.minSeconds !== null && len.minSeconds !== undefined ? YT.formatDuration(len.minSeconds) : '';
      els.lengthMaxInput.value =
        len.maxSeconds !== null && len.maxSeconds !== undefined ? YT.formatDuration(len.maxSeconds) : '';
      els.includeShortsInput.checked = Boolean(len.includeShorts);
    } else {
      editingRuleId = null;
      els.editorTitle.textContent = 'New Filter Rule';
      els.ruleNameInput.value = '';
      els.channelModeSelect.value = preset === 'channel' ? 'is' : 'any';
      els.channelValuesInput.value = '';
      editorTitleConditions =
        preset === 'title' ? [{ mode: 'contains', value: '', caseSensitive: false }] : [];
      els.lengthModeSelect.value = preset === 'length' ? 'lt' : 'any';
      els.lengthMinInput.value = '';
      els.lengthMaxInput.value = '';
      els.includeShortsInput.checked = false;
    }

    renderTitleConditionRows();
    updateLengthEditorVisibility();
    updateChannelInputVisibility();
    els.ruleForm.classList.remove('hidden');

    if (!existingRule) {
      if (preset === 'channel') els.channelValuesInput.focus();
      else if (preset === 'title') {
        const firstInput = els.titleConditionsList.querySelector('input[type="text"]');
        if (firstInput) firstInput.focus();
      } else if (preset === 'length') els.lengthMaxInput.focus();
    }
  }

  function closeRuleEditor() {
    editingRuleId = null;
    els.ruleForm.classList.add('hidden');
  }

  function updateChannelInputVisibility() {
    const isAny = els.channelModeSelect.value === 'any';
    els.channelValuesInput.disabled = isAny;
    if (isAny) els.channelValuesInput.placeholder = 'Select a channel filter mode first';
    else els.channelValuesInput.placeholder = 'Name or @handle (comma-separated)';
  }

  function updateLengthEditorVisibility() {
    const mode = els.lengthModeSelect.value;
    const needsInputs = mode === 'lt' || mode === 'gt' || mode === 'between';
    els.lengthInputsRow.classList.toggle('hidden', !needsInputs);
    els.lengthHint.classList.toggle('hidden', !needsInputs);
    els.lengthMinWrap.classList.toggle('hidden', !(mode === 'gt' || mode === 'between'));
    els.lengthMaxWrap.classList.toggle('hidden', !(mode === 'lt' || mode === 'between'));
    els.includeShortsWrap.classList.toggle('hidden', mode !== 'lt');
  }

  function renderTitleConditionRows() {
    els.titleConditionsList.textContent = '';
    if (editorTitleConditions.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'hint';
      empty.textContent = 'No title condition added (matches any title).';
      els.titleConditionsList.appendChild(empty);
      return;
    }

    editorTitleConditions.forEach((cond, idx) => {
      const row = document.createElement('div');
      row.className = 'title-cond-row';

      const select = document.createElement('select');
      const modes = [
        ['contains', 'Contains'],
        ['not_contains', 'Not contains'],
        ['starts_with', 'Starts with'],
        ['ends_with', 'Ends with'],
        ['equals', 'Exact match'],
        ['regex', 'Regex']
      ];
      modes.forEach(([val, label]) => {
        const opt = document.createElement('option');
        opt.value = val;
        opt.textContent = label;
        select.appendChild(opt);
      });
      select.value = cond.mode || 'contains';
      select.addEventListener('change', () => {
        editorTitleConditions[idx].mode = select.value;
      });

      const input = document.createElement('input');
      input.type = 'text';
      input.placeholder = 'Keyword or pattern…';
      input.value = cond.value || '';
      input.addEventListener('input', () => {
        editorTitleConditions[idx].value = input.value;
      });

      const caseBtn = document.createElement('button');
      caseBtn.type = 'button';
      caseBtn.className = `case-btn${cond.caseSensitive ? ' active' : ''}`;
      caseBtn.textContent = 'Aa';
      caseBtn.title = 'Toggle case sensitivity';
      caseBtn.addEventListener('click', () => {
        editorTitleConditions[idx].caseSensitive = !editorTitleConditions[idx].caseSensitive;
        caseBtn.classList.toggle('active', editorTitleConditions[idx].caseSensitive);
      });

      const removeBtn = document.createElement('button');
      removeBtn.type = 'button';
      removeBtn.className = 'btn-icon';
      removeBtn.textContent = '✕';
      removeBtn.title = 'Remove condition';
      removeBtn.addEventListener('click', () => {
        editorTitleConditions.splice(idx, 1);
        renderTitleConditionRows();
      });

      row.append(select, input, caseBtn, removeBtn);
      els.titleConditionsList.appendChild(row);
    });
  }

  function showFormError(msg) {
    els.ruleFormError.textContent = msg;
    els.ruleFormError.classList.remove('hidden');
  }

  async function handleSaveRule(e) {
    e.preventDefault();
    els.ruleFormError.classList.add('hidden');

    const channelMode = els.channelModeSelect.value;
    const channelValues =
      channelMode === 'any' ? [] : YT.splitChannelInput(els.channelValuesInput.value);

    if (channelMode !== 'any' && channelValues.length === 0) {
      showFormError('Please enter at least one channel name or @handle.');
      return;
    }

    const cleanTitleConds = editorTitleConditions
      .map((c) => ({
        mode: c.mode || 'contains',
        value: String(c.value || '').trim(),
        caseSensitive: Boolean(c.caseSensitive)
      }))
      .filter((c) => c.value.length > 0);

    for (const c of cleanTitleConds) {
      if (c.mode === 'regex') {
        try {
          new RegExp(c.value);
        } catch (err) {
          showFormError(`Invalid regular expression "${c.value}": ${err.message}`);
          return;
        }
      }
    }

    const lengthMode = els.lengthModeSelect.value;
    let minSeconds = null;
    let maxSeconds = null;

    if (lengthMode === 'lt') {
      maxSeconds = YT.parseDurationSeconds(els.lengthMaxInput.value);
      if (maxSeconds === null) {
        showFormError('Enter a valid max length (e.g. 1:00, 5m, or 90s).');
        return;
      }
    } else if (lengthMode === 'gt') {
      minSeconds = YT.parseDurationSeconds(els.lengthMinInput.value);
      if (minSeconds === null) {
        showFormError('Enter a valid min length (e.g. 20:00, 30m, or 1h).');
        return;
      }
    } else if (lengthMode === 'between') {
      minSeconds = YT.parseDurationSeconds(els.lengthMinInput.value);
      maxSeconds = YT.parseDurationSeconds(els.lengthMaxInput.value);
      if (minSeconds === null || maxSeconds === null) {
        showFormError('Enter valid min and max lengths for the range.');
        return;
      }
    }

    const existing = editingRuleId ? appState.filters.find((r) => r.id === editingRuleId) : null;
    const rule = YT.createDefaultRule({
      id: existing ? existing.id : undefined,
      createdAt: existing ? existing.createdAt : Date.now(),
      enabled: existing ? existing.enabled : true,
      name: els.ruleNameInput.value.trim(),
      channel: {
        mode: channelMode,
        values: channelValues
      },
      titleConditions: cleanTitleConds,
      length: {
        mode: lengthMode,
        minSeconds,
        maxSeconds,
        includeShorts: Boolean(els.includeShortsInput.checked)
      }
    });

    if (!YT.isRuleConfigured(rule)) {
      showFormError('Add at least one filter criterion (channel, title, or length).');
      return;
    }

    let nextFilters;
    if (existing) {
      nextFilters = appState.filters.map((r) => (r.id === existing.id ? rule : r));
    } else {
      nextFilters = [rule, ...appState.filters];
    }

    appState.filters = await YT.saveFilters(nextFilters);
    closeRuleEditor();
    renderHeaderAndSettings();
    renderRulesList();

    const tab = await getActiveTab();
    if (tab && tab.id) {
      await sendTabMessage(tab.id, { type: 'RESCAN' });
      setTimeout(refreshActiveTabStatus, 300);
    }
  }

  function renderRulesList() {
    els.rulesList.textContent = '';

    if (appState.filters.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'empty-state';
      empty.textContent =
        'No filters yet. Click + Channel, + Title, + Length, or + Combined above to create your first filter.';
      els.rulesList.appendChild(empty);
      return;
    }

    for (const rule of appState.filters) {
      const card = document.createElement('div');
      card.className = `rule-card${rule.enabled ? '' : ' disabled'}`;

      const info = document.createElement('div');
      info.className = 'rule-info';

      const summary = YT.summarizeRule(rule);
      const title = document.createElement('div');
      title.className = 'rule-title';
      title.textContent = rule.name && rule.name.trim() ? rule.name.trim() : summary;

      const sub = document.createElement('div');
      sub.className = 'rule-summary';
      sub.textContent = rule.name && rule.name.trim() ? summary : (rule.enabled ? 'Active' : 'Paused');

      info.append(title, sub);

      const actions = document.createElement('div');
      actions.className = 'rule-actions';

      const toggleLabel = document.createElement('label');
      toggleLabel.className = 'switch sm';
      toggleLabel.title = rule.enabled ? 'Pause rule' : 'Enable rule';
      const toggleInput = document.createElement('input');
      toggleInput.type = 'checkbox';
      toggleInput.checked = Boolean(rule.enabled);
      toggleInput.addEventListener('change', async () => {
        const next = appState.filters.map((r) =>
          r.id === rule.id ? { ...r, enabled: toggleInput.checked } : r
        );
        appState.filters = await YT.saveFilters(next);
        renderHeaderAndSettings();
        renderRulesList();
      });
      const slider = document.createElement('span');
      slider.className = 'slider';
      toggleLabel.append(toggleInput, slider);

      const editBtn = document.createElement('button');
      editBtn.type = 'button';
      editBtn.className = 'btn-icon';
      editBtn.textContent = '✎';
      editBtn.title = 'Edit rule';
      editBtn.addEventListener('click', () => openRuleEditor('combined', rule));

      const delBtn = document.createElement('button');
      delBtn.type = 'button';
      delBtn.className = 'btn-icon';
      delBtn.textContent = '🗑';
      delBtn.title = 'Delete rule';
      delBtn.addEventListener('click', async () => {
        const next = appState.filters.filter((r) => r.id !== rule.id);
        appState.filters = await YT.saveFilters(next);
        renderHeaderAndSettings();
        renderRulesList();
      });

      actions.append(toggleLabel, editBtn, delBtn);
      card.append(info, actions);
      els.rulesList.appendChild(card);
    }
  }

  // ---- Hidden Videos Tab ----
  function formatTimestamp(ts) {
    if (!ts) return '';
    const diffSec = Math.floor((Date.now() - ts) / 1000);
    if (diffSec < 60) return 'just now';
    if (diffSec < 3600) return `${Math.floor(diffSec / 60)}m ago`;
    if (diffSec < 86400) return `${Math.floor(diffSec / 3600)}h ago`;
    return new Date(ts).toLocaleDateString();
  }

  function renderHiddenList() {
    els.hiddenList.textContent = '';
    const query = (els.hiddenSearchInput.value || '').trim().toLowerCase();

    const filtered = appState.hiddenVideos.filter((v) => {
      if (!query) return true;
      return (
        (v.title || '').toLowerCase().includes(query) ||
        (v.channelName || '').toLowerCase().includes(query) ||
        (v.channelHandle || '').toLowerCase().includes(query) ||
        (v.reason || '').toLowerCase().includes(query)
      );
    });

    if (filtered.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'empty-state';
      empty.textContent =
        appState.hiddenVideos.length === 0
          ? 'No videos hidden yet. Visit YouTube Subscriptions with an active filter to start hiding.'
          : 'No stored hidden videos match your search.';
      els.hiddenList.appendChild(empty);
      return;
    }

    const fragment = document.createDocumentFragment();
    for (const item of filtered) {
      const row = document.createElement('div');
      row.className = 'hidden-item';

      const thumbWrap = document.createElement('div');
      thumbWrap.className = 'thumb-wrap';
      const img = document.createElement('img');
      img.src =
        item.thumbnailUrl ||
        (item.videoId ? `https://i.ytimg.com/vi/${item.videoId}/mqdefault.jpg` : '');
      img.alt = '';
      img.loading = 'lazy';
      thumbWrap.appendChild(img);

      if (item.durationText) {
        const dur = document.createElement('span');
        dur.className = 'thumb-duration';
        dur.textContent = item.durationText;
        thumbWrap.appendChild(dur);
      }

      const meta = document.createElement('div');
      meta.className = 'hidden-meta';

      const link = document.createElement('a');
      link.className = 'video-link';
      link.href = item.url || `https://www.youtube.com/watch?v=${item.videoId}`;
      link.target = '_blank';
      link.rel = 'noopener noreferrer';
      link.textContent = item.title || item.videoId;

      const sub = document.createElement('div');
      sub.className = 'video-sub';
      const chan = item.channelName || item.channelHandle || 'Unknown channel';
      const when = formatTimestamp(item.hiddenAt);
      sub.textContent = when ? `${chan} · ${when}` : chan;

      const reason = document.createElement('div');
      reason.className = 'video-reason';
      reason.textContent = item.reason || 'Matched filter';
      reason.title = item.reason || '';

      const itemActions = document.createElement('div');
      itemActions.className = 'hidden-item-actions';

      const restoreBtn = document.createElement('button');
      restoreBtn.type = 'button';
      restoreBtn.className = 'btn btn-secondary btn-sm';
      restoreBtn.textContent = 'Restore';
      restoreBtn.title = 'Unhide this video and keep it visible in the feed';
      restoreBtn.addEventListener('click', async () => {
        appState.whitelist = await YT.whitelistVideo(item.videoId);
        appState.hiddenVideos = await YT.removeHiddenVideo(item.videoId);
        const tab = await getActiveTab();
        if (tab && tab.id) {
          await sendTabMessage(tab.id, { type: 'RESTORE_VIDEO', videoId: item.videoId });
        }
        renderHeaderAndSettings();
        renderHiddenList();
        refreshActiveTabStatus();
      });

      const removeBtn = document.createElement('button');
      removeBtn.type = 'button';
      removeBtn.className = 'btn btn-ghost btn-sm';
      removeBtn.textContent = 'Forget';
      removeBtn.title = 'Remove from hidden history';
      removeBtn.addEventListener('click', async () => {
        appState.hiddenVideos = await YT.removeHiddenVideo(item.videoId);
        renderHeaderAndSettings();
        renderHiddenList();
      });

      itemActions.append(restoreBtn, removeBtn);
      meta.append(link, sub, reason, itemActions);
      row.append(thumbWrap, meta);
      fragment.appendChild(row);
    }

    els.hiddenList.appendChild(fragment);
  }

  function downloadJson(filename, data) {
    const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  // ---- Event Listeners ----
  els.tabs.forEach((tabBtn) => {
    tabBtn.addEventListener('click', () => {
      const target = tabBtn.dataset.tab;
      els.tabs.forEach((b) => {
        const active = b === tabBtn;
        b.classList.toggle('active', active);
        b.setAttribute('aria-selected', String(active));
      });
      Object.entries(els.panels).forEach(([name, panel]) => {
        panel.classList.toggle('active', name === target);
      });
    });
  });

  els.masterEnabled.addEventListener('change', async () => {
    appState.settings = await YT.saveSettings({ enabled: els.masterEnabled.checked });
    setTimeout(refreshActiveTabStatus, 250);
  });

  async function updateMaxVideos(rawVal) {
    const num = parseInt(rawVal, 10);
    if (!Number.isFinite(num) || num < 1) return;
    appState.settings = await YT.saveSettings({ maxVideos: Math.min(num, 1000) });
    els.quickMaxVideos.value = String(appState.settings.maxVideos);
    els.settingsMaxVideos.value = String(appState.settings.maxVideos);
    setTimeout(refreshActiveTabStatus, 250);
  }

  els.quickMaxVideos.addEventListener('change', () => updateMaxVideos(els.quickMaxVideos.value));
  els.settingsMaxVideos.addEventListener('change', () => updateMaxVideos(els.settingsMaxVideos.value));

  els.settingsHideMode.addEventListener('change', async () => {
    appState.settings = await YT.saveSettings({ hideMode: els.settingsHideMode.value });
  });
  els.settingsCollapseNative.addEventListener('change', async () => {
    appState.settings = await YT.saveSettings({
      collapseNativePlaceholder: els.settingsCollapseNative.checked
    });
  });
  els.settingsCustomHideLabels.addEventListener('change', async () => {
    appState.settings = await YT.saveSettings({
      customHideLabels: els.settingsCustomHideLabels.value.trim()
    });
  });
  els.settingsAutoScroll.addEventListener('change', async () => {
    appState.settings = await YT.saveSettings({ autoScrollToLimit: els.settingsAutoScroll.checked });
  });
  els.settingsRehideStored.addEventListener('change', async () => {
    appState.settings = await YT.saveSettings({ rehideStored: els.settingsRehideStored.checked });
  });
  els.settingsShowBanner.addEventListener('change', async () => {
    appState.settings = await YT.saveSettings({ showBanner: els.settingsShowBanner.checked });
  });
  els.settingsMenuCopyTitle.addEventListener('change', async () => {
    appState.settings = await YT.saveSettings({
      menuShowCopyTitle: els.settingsMenuCopyTitle.checked
    });
  });
  els.settingsMenuCopyHandle.addEventListener('change', async () => {
    appState.settings = await YT.saveSettings({
      menuShowCopyHandle: els.settingsMenuCopyHandle.checked
    });
  });
  els.settingsMenuCreateFilter.addEventListener('change', async () => {
    appState.settings = await YT.saveSettings({
      menuShowCreateFilter: els.settingsMenuCreateFilter.checked
    });
  });

  els.quickAddButtons.forEach((btn) => {
    btn.addEventListener('click', () => openRuleEditor(btn.dataset.preset));
  });
  els.cancelEditBtn.addEventListener('click', closeRuleEditor);
  els.cancelRuleBtn.addEventListener('click', closeRuleEditor);
  els.closeScanDrawerBtn.addEventListener('click', () => els.scanDrawer.classList.add('hidden'));
  els.channelModeSelect.addEventListener('change', updateChannelInputVisibility);
  els.lengthModeSelect.addEventListener('change', updateLengthEditorVisibility);
  els.addTitleCondBtn.addEventListener('click', () => {
    editorTitleConditions.push({ mode: 'contains', value: '', caseSensitive: false });
    renderTitleConditionRows();
  });
  els.ruleForm.addEventListener('submit', handleSaveRule);

  els.hiddenSearchInput.addEventListener('input', renderHiddenList);
  els.exportHiddenBtn.addEventListener('click', () => {
    downloadJson(`yt-autohide-hidden-videos-${Date.now()}.json`, appState.hiddenVideos);
  });

  els.clearHiddenBtn.addEventListener('click', async () => {
    if (!clearHiddenArmed) {
      clearHiddenArmed = true;
      els.clearHiddenBtn.textContent = 'Confirm Clear';
      clearHiddenTimer = setTimeout(() => {
        clearHiddenArmed = false;
        els.clearHiddenBtn.textContent = 'Clear All';
      }, 3000);
      return;
    }
    clearTimeout(clearHiddenTimer);
    clearHiddenArmed = false;
    els.clearHiddenBtn.textContent = 'Clear All';
    appState.hiddenVideos = await YT.clearHiddenVideos();
    renderHeaderAndSettings();
    renderHiddenList();
  });

  els.clearWhitelistBtn.addEventListener('click', async () => {
    appState.whitelist = await YT.clearWhitelist();
    renderHeaderAndSettings();
  });

  els.exportConfigBtn.addEventListener('click', () => {
    downloadJson(`yt-autohide-config-${Date.now()}.json`, {
      version: 1,
      settings: appState.settings,
      filters: appState.filters
    });
  });

  els.importConfigInput.addEventListener('change', async (e) => {
    const file = e.target.files && e.target.files[0];
    if (!file) return;
    try {
      const text = await file.text();
      const parsed = JSON.parse(text);
      if (parsed.settings && typeof parsed.settings === 'object') {
        appState.settings = await YT.saveSettings(parsed.settings);
      }
      if (Array.isArray(parsed.filters)) {
        const sanitized = parsed.filters.map((r) => YT.createDefaultRule(r));
        appState.filters = await YT.saveFilters(sanitized);
      }
      renderHeaderAndSettings();
      renderRulesList();
      els.settingsFeedback.textContent = 'Configuration imported successfully.';
      els.settingsFeedback.classList.remove('hidden');
    } catch (err) {
      els.settingsFeedback.textContent = `Import failed: ${err.message}`;
      els.settingsFeedback.classList.remove('hidden');
    } finally {
      els.importConfigInput.value = '';
    }
  });

  // Keep UI synchronized if content script records newly hidden videos while popup is open
  if (chrome.storage && chrome.storage.onChanged) {
    chrome.storage.onChanged.addListener((_changes, areaName) => {
      if (areaName === 'local') {
        loadAndRender();
      }
    });
  }

  loadAndRender();
})();
