(function () {
  'use strict';

  const YT = window.YTAutoHide;
  const SUBSCRIPTIONS_URL = 'https://www.youtube.com/feed/subscriptions';
  const CHANNELS_LIST_URL = 'https://www.youtube.com/feed/channels';
  const PICKER_MAX_ROWS = 200;

  let appState = {
    settings: { ...YT.DEFAULT_SETTINGS },
    filters: [],
    hiddenVideos: [],
    whitelist: []
  };

  let editingRuleId = null;
  let editorTitleConditions = [];
  let editorScheduleDays = new Set();
  let editorPages = new Set();
  let editorProfiles = new Set();
  let pickerSubscriptions = null; // { importedAt, channels } once loaded

  const PAGE_SHORT_LABELS = {
    subscriptions: 'Subscriptions',
    home: 'Home',
    search: 'Search',
    watch: 'Watch page',
    channel: 'Channels'
  };
  let clearHiddenArmed = false;
  let clearHiddenTimer = null;
  let latestActiveTabStatus = null;

  // DOM references
  const els = {
    masterEnabled: document.getElementById('masterEnabled'),
    statusText: document.getElementById('statusText'),
    statusActions: document.getElementById('statusActions'),
    statusWarning: document.getElementById('statusWarning'),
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
    quickDryRun: document.getElementById('quickDryRun'),
    quickHideShortsShelf: document.getElementById('quickHideShortsShelf'),
    quickAddButtons: Array.from(document.querySelectorAll('[data-preset]')),
    ruleForm: document.getElementById('ruleForm'),
    editorTitle: document.getElementById('editorTitle'),
    cancelEditBtn: document.getElementById('cancelEditBtn'),
    cancelRuleBtn: document.getElementById('cancelRuleBtn'),
    ruleActionSelect: document.getElementById('ruleActionSelect'),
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
    statusWatchedSelect: document.getElementById('statusWatchedSelect'),
    statusMembersSelect: document.getElementById('statusMembersSelect'),
    statusUpcomingSelect: document.getElementById('statusUpcomingSelect'),
    watchedPercentWrap: document.getElementById('watchedPercentWrap'),
    watchedPercentInput: document.getElementById('watchedPercentInput'),
    watchedPercentHint: document.getElementById('watchedPercentHint'),
    ageModeSelect: document.getElementById('ageModeSelect'),
    ageAmountWrap: document.getElementById('ageAmountWrap'),
    ageAmountInput: document.getElementById('ageAmountInput'),
    ageUnitWrap: document.getElementById('ageUnitWrap'),
    ageUnitSelect: document.getElementById('ageUnitSelect'),
    viewsModeSelect: document.getElementById('viewsModeSelect'),
    viewsValueWrap: document.getElementById('viewsValueWrap'),
    viewsValueInput: document.getElementById('viewsValueInput'),
    scheduleEnabledInput: document.getElementById('scheduleEnabledInput'),
    scheduleFields: document.getElementById('scheduleFields'),
    scheduleDayButtons: Array.from(document.querySelectorAll('#scheduleDays .day-btn')),
    scheduleStartInput: document.getElementById('scheduleStartInput'),
    scheduleEndInput: document.getElementById('scheduleEndInput'),
    ruleFormError: document.getElementById('ruleFormError'),
    rulePreviewBox: document.getElementById('rulePreviewBox'),
    rulePreviewSummary: document.getElementById('rulePreviewSummary'),
    rulePreviewList: document.getElementById('rulePreviewList'),
    rulesList: document.getElementById('rulesList'),
    hiddenSearchInput: document.getElementById('hiddenSearchInput'),
    exportHiddenBtn: document.getElementById('exportHiddenBtn'),
    clearHiddenBtn: document.getElementById('clearHiddenBtn'),
    hiddenNotice: document.getElementById('hiddenNotice'),
    hiddenList: document.getElementById('hiddenList'),
    settingsMaxVideos: document.getElementById('settingsMaxVideos'),
    settingsHistoryLimit: document.getElementById('settingsHistoryLimit'),
    settingsHideMode: document.getElementById('settingsHideMode'),
    settingsDryRunMode: document.getElementById('settingsDryRunMode'),
    settingsHideShortsShelf: document.getElementById('settingsHideShortsShelf'),
    settingsCollapseNative: document.getElementById('settingsCollapseNative'),
    settingsCustomHideLabels: document.getElementById('settingsCustomHideLabels'),
    settingsAutoScroll: document.getElementById('settingsAutoScroll'),
    settingsRescanOnScroll: document.getElementById('settingsRescanOnScroll'),
    settingsRehideStored: document.getElementById('settingsRehideStored'),
    settingsShowBanner: document.getElementById('settingsShowBanner'),
    settingsMenuCopyTitle: document.getElementById('settingsMenuCopyTitle'),
    settingsMenuCopyHandle: document.getElementById('settingsMenuCopyHandle'),
    settingsMenuCreateFilter: document.getElementById('settingsMenuCreateFilter'),
    whitelistCountText: document.getElementById('whitelistCountText'),
    manageWhitelistBtn: document.getElementById('manageWhitelistBtn'),
    exportConfigBtn: document.getElementById('exportConfigBtn'),
    importConfigInput: document.getElementById('importConfigInput'),
    settingsFeedback: document.getElementById('settingsFeedback'),
    settingsPagesList: document.getElementById('settingsPagesList'),
    rulePagesList: document.getElementById('rulePagesList'),
    rulePagesHint: document.getElementById('rulePagesHint'),
    settingsShowBadge: document.getElementById('settingsShowBadge'),
    profileBar: document.getElementById('profileBar'),
    profileSwitcher: document.getElementById('profileSwitcher'),
    ruleProfilesSection: document.getElementById('ruleProfilesSection'),
    ruleProfilesList: document.getElementById('ruleProfilesList'),
    ruleProfilesHint: document.getElementById('ruleProfilesHint'),
    profileEditList: document.getElementById('profileEditList'),
    newProfileInput: document.getElementById('newProfileInput'),
    addProfileBtn: document.getElementById('addProfileBtn'),
    openChannelPickerBtn: document.getElementById('openChannelPickerBtn'),
    channelPicker: document.getElementById('channelPicker'),
    channelPickerSearch: document.getElementById('channelPickerSearch'),
    channelPickerList: document.getElementById('channelPickerList'),
    channelPickerInfo: document.getElementById('channelPickerInfo'),
    channelPickerRefreshBtn: document.getElementById('channelPickerRefreshBtn')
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

  /** Problems reported by the tab: the page could not be read, or YouTube's Hide failed. */
  function renderStatusWarnings(messages) {
    if (!els.statusWarning) return;
    els.statusWarning.textContent = '';
    for (const msg of messages) {
      const p = document.createElement('p');
      p.textContent = `⚠ ${msg}`;
      els.statusWarning.appendChild(p);
    }
    els.statusWarning.classList.toggle('hidden', messages.length === 0);
  }

  async function refreshActiveTabStatus() {
    const tab = await getActiveTab();
    els.statusActions.textContent = '';
    renderStatusWarnings([]);

    const isYouTubeUrl =
      tab && typeof tab.url === 'string' && tab.url.startsWith('https://www.youtube.com/');

    if (tab && tab.id) {
      const status = await sendTabMessage(tab.id, { type: 'GET_STATUS' });
      // Older content scripts (before Pages existed) only report isSubscriptionsPage.
      const isActive = status && (status.isActivePage !== undefined ? status.isActivePage : status.isSubscriptionsPage);
      const pageName = status && status.pageType ? PAGE_SHORT_LABELS[status.pageType] : '';

      if (status && !isActive && status.pageType) {
        latestActiveTabStatus = null;
        els.statusText.textContent = `Off on ${pageName}`;
        const enableBtn = document.createElement('button');
        enableBtn.className = 'btn btn-secondary btn-sm';
        enableBtn.textContent = `Enable on ${pageName}`;
        enableBtn.title = 'Turn AutoHide on for this kind of page (Settings → Pages)';
        enableBtn.addEventListener('click', async () => {
          appState.settings = await YT.saveSettings({
            pages: { ...appState.settings.pages, [status.pageType]: true }
          });
          renderHeaderAndSettings();
          setTimeout(refreshActiveTabStatus, 400);
        });
        els.statusActions.appendChild(enableBtn);
        return;
      }

      if (status && !status.pageType && status.isActivePage !== undefined) {
        latestActiveTabStatus = null;
        els.statusText.textContent = 'AutoHide does not run on this page';
        return;
      }

      if (status && isActive) {
        latestActiveTabStatus = status;
        const onPage = pageName ? ` on ${pageName}` : '';
        const showLimit = status.pageType === 'subscriptions' || !status.pageType;
        const counted = showLimit ? `${status.inspectedCount}/${status.maxVideos}` : `${status.inspectedCount}`;
        if (status.enabled) {
          const diagIssues = (status.diagnostics && status.diagnostics.issues) || [];
          renderStatusWarnings([
            ...diagIssues.map((i) => i.message),
            ...(status.lastError ? [status.lastError] : [])
          ]);
        }
        if (!status.enabled) {
          els.statusText.textContent = `Paused${onPage}`;
        } else if (status.dryRunMode) {
          els.statusText.textContent = `Preview${onPage}: ${status.previewCount ?? 0} would hide (${counted} checked)`;
        } else {
          const limitNote = showLimit && status.stoppedAtLimit ? ' · limit' : '';
          els.statusText.textContent = `Active${onPage}: ${status.hiddenCount} hidden (${counted} checked${limitNote})`;
        }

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
        if (!els.ruleForm.classList.contains('hidden')) {
          updateLiveRulePreview();
        }
        return;
      }
    }

    latestActiveTabStatus = null;

    if (isYouTubeUrl) {
      els.statusText.textContent = 'Reload the YouTube tab to activate';
      return;
    }

    els.statusText.textContent = 'Not on YouTube';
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
    const limitPart =
      status.pageType && status.pageType !== 'subscriptions' ? '' : `/${status.maxVideos ?? 30}`;
    summary.textContent = `Cards found on page: ${status.totalCardsFound ?? 0} · Inspected: ${status.inspectedCount ?? 0}${limitPart}`;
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
      const hideWord = status.dryRunMode ? 'WOULD HIDE' : 'HIDDEN';
      const verdict =
        s.action === 'hide'
          ? `${hideWord} (${s.reason})`
          : s.keptByRule
          ? `KEPT BY RULE (${s.reason})`
          : s.reason
          ? `kept (${s.reason})`
          : 'kept';
      const ageText =
        s.uploadedText || (s.isShort || s.isUpcoming || s.isLive ? '' : 'no upload time found');
      const extra = [s.viewCountText, ageText].filter(Boolean).join(' · ');
      meta.textContent = `${chan} · ${dur}${extra ? ` · ${extra}` : ''} · ${verdict}`;

      row.append(top, meta);
      if (s.videoId && (appState.whitelist || []).includes(s.videoId)) {
        const undo = document.createElement('button');
        undo.type = 'button';
        undo.className = 'btn-link';
        undo.textContent = 'Allow hiding again';
        undo.title = 'Remove this video from the restored list so filters apply to it again';
        undo.addEventListener('click', async () => {
          undo.disabled = true;
          appState.whitelist = await YT.unwhitelistVideo(s.videoId);
          renderHeaderAndSettings();
          undo.textContent = 'Filters apply again';
        });
        row.appendChild(undo);
      }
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
    els.quickDryRun.checked = Boolean(s.dryRunMode);
    els.quickHideShortsShelf.checked = Boolean(s.hideShortsShelf);
    els.settingsMaxVideos.value = String(s.maxVideos);
    els.settingsHistoryLimit.value = String(s.historyLimit);
    els.settingsHideMode.value = s.hideMode || 'native';
    els.settingsDryRunMode.checked = Boolean(s.dryRunMode);
    els.settingsHideShortsShelf.checked = Boolean(s.hideShortsShelf);
    els.settingsCollapseNative.checked = Boolean(s.collapseNativePlaceholder);
    els.settingsCustomHideLabels.value = s.customHideLabels || '';
    els.settingsAutoScroll.checked = Boolean(s.autoScrollToLimit);
    els.settingsRescanOnScroll.checked = s.rescanOnScroll !== false;
    els.settingsRehideStored.checked = Boolean(s.rehideStored);
    els.settingsShowBanner.checked = Boolean(s.showBanner);
    els.settingsShowBadge.checked = Boolean(s.showBadgeCount);
    els.settingsMenuCopyTitle.checked = s.menuShowCopyTitle !== false;
    els.settingsMenuCopyHandle.checked = s.menuShowCopyHandle !== false;
    els.settingsMenuCreateFilter.checked = s.menuShowCreateFilter !== false;

    renderPageToggles();
    renderProfileSwitcher();
    renderProfileEditor();
    if (!els.ruleForm.classList.contains('hidden')) renderRuleProfileChips();

    const activeCount = appState.filters.filter((r) => r.enabled).length;
    els.filtersCountBadge.textContent = String(activeCount);
    els.hiddenCountBadge.textContent = String(appState.hiddenVideos.length);

    const wlCount = appState.whitelist.length;
    els.whitelistCountText.textContent = `${wlCount} restored video${wlCount === 1 ? '' : 's'}`;
  }

  function renderPageToggles() {
    const pages = appState.settings.pages || YT.DEFAULT_PAGES;
    els.settingsPagesList.textContent = '';
    for (const { id, label } of YT.PAGE_TYPES) {
      const row = document.createElement('label');
      row.className = 'checkbox-row';
      const input = document.createElement('input');
      input.type = 'checkbox';
      input.checked = Boolean(pages[id]);
      input.addEventListener('change', async () => {
        appState.settings = await YT.saveSettings({
          pages: { ...appState.settings.pages, [id]: input.checked }
        });
        renderRulePageChips();
        setTimeout(refreshActiveTabStatus, 400);
      });
      const text = document.createElement('span');
      text.textContent = label;
      row.append(input, text);
      els.settingsPagesList.appendChild(row);
    }
  }

  // ---- Profiles ----
  function getProfiles() {
    return Array.isArray(appState.settings.profiles) ? appState.settings.profiles : [];
  }

  function profileName(id) {
    const p = getProfiles().find((x) => x.id === id);
    return p ? p.name : '';
  }

  /** One-click switch between profiles at the top of the Filters tab. */
  function renderProfileSwitcher() {
    const profiles = getProfiles();
    els.profileBar.classList.toggle('hidden', profiles.length === 0);
    els.profileSwitcher.textContent = '';
    const active = appState.settings.activeProfile || '';
    const options = [{ id: '', name: 'None' }, ...profiles];
    for (const p of options) {
      const chip = document.createElement('button');
      chip.type = 'button';
      chip.className = `page-chip${p.id === active ? ' active' : ''}`;
      chip.setAttribute('role', 'radio');
      chip.setAttribute('aria-checked', String(p.id === active));
      chip.textContent = p.name;
      chip.title = p.id ? `Run the rules of "${p.name}" plus the rules tied to no profile` : 'Run only the rules tied to no profile';
      chip.addEventListener('click', async () => {
        if (p.id === (appState.settings.activeProfile || '')) return;
        appState.settings = await YT.saveSettings({ activeProfile: p.id });
        renderProfileSwitcher();
        renderRulesList();
        setTimeout(refreshActiveTabStatus, 400);
      });
      els.profileSwitcher.appendChild(chip);
    }
  }

  function renderProfileEditor() {
    const profiles = getProfiles();
    // Rebuilding would drop the focus of a name being edited (but not of a clicked button).
    const focused = document.activeElement;
    if (focused && focused.tagName === 'INPUT' && els.profileEditList.contains(focused)) return;
    els.profileEditList.textContent = '';
    for (const p of profiles) {
      const row = document.createElement('div');
      row.className = 'profile-edit-row';
      const input = document.createElement('input');
      input.type = 'text';
      input.maxLength = 40;
      input.value = p.name;
      input.setAttribute('aria-label', 'Profile name');
      input.addEventListener('change', async () => {
        const name = input.value.trim();
        if (!name) {
          input.value = p.name;
          return;
        }
        appState.settings = await YT.saveSettings({
          profiles: getProfiles().map((x) => (x.id === p.id ? { ...x, name } : x))
        });
        renderHeaderAndSettings();
        renderRulesList();
      });
      const count = appState.filters.filter((r) => Array.isArray(r.profiles) && r.profiles.includes(p.id)).length;
      const countEl = document.createElement('span');
      countEl.className = 'rule-count';
      countEl.textContent = `${count} rule${count === 1 ? '' : 's'}`;
      const del = document.createElement('button');
      del.type = 'button';
      del.className = 'btn btn-secondary btn-sm';
      del.textContent = 'Delete';
      let armed = false;
      let armTimer = null;
      del.addEventListener('click', async () => {
        if (!armed) {
          armed = true;
          del.textContent = 'Confirm';
          del.title = 'Rules only in this profile are paused, not deleted';
          armTimer = setTimeout(() => {
            armed = false;
            del.textContent = 'Delete';
          }, 3000);
          return;
        }
        clearTimeout(armTimer);
        await deleteProfile(p.id);
      });
      row.append(input, countEl, del);
      els.profileEditList.appendChild(row);
    }
  }

  async function addProfile() {
    const name = els.newProfileInput.value.trim();
    if (!name) return;
    const profiles = getProfiles();
    if (profiles.some((p) => p.name.toLowerCase() === name.toLowerCase())) {
      els.newProfileInput.select();
      return;
    }
    appState.settings = await YT.saveSettings({
      profiles: [...profiles, { id: YT.generateId('profile'), name }]
    });
    els.newProfileInput.value = '';
    renderHeaderAndSettings();
  }

  /**
   * Removes a profile from the rules too. A rule that belonged only to it would otherwise start
   * running in every profile, so it is paused instead.
   */
  async function deleteProfile(id) {
    const nextFilters = appState.filters.map((r) => {
      if (!Array.isArray(r.profiles) || !r.profiles.includes(id)) return r;
      const rest = r.profiles.filter((x) => x !== id);
      return rest.length > 0 ? { ...r, profiles: rest } : { ...r, profiles: [], enabled: false };
    });
    appState.filters = await YT.saveFilters(nextFilters);
    appState.settings = await YT.saveSettings({
      profiles: getProfiles().filter((p) => p.id !== id),
      activeProfile: appState.settings.activeProfile === id ? '' : appState.settings.activeProfile
    });
    editorProfiles.delete(id);
    renderHeaderAndSettings();
    renderRulesList();
  }

  function renderRuleProfileChips() {
    const profiles = getProfiles();
    els.ruleProfilesSection.classList.toggle('hidden', profiles.length === 0);
    els.ruleProfilesList.textContent = '';
    for (const p of profiles) {
      const chip = document.createElement('button');
      chip.type = 'button';
      chip.className = `page-chip${editorProfiles.has(p.id) ? ' active' : ''}`;
      chip.textContent = p.name;
      chip.addEventListener('click', () => {
        if (editorProfiles.has(p.id)) editorProfiles.delete(p.id);
        else editorProfiles.add(p.id);
        renderRuleProfileChips();
      });
      els.ruleProfilesList.appendChild(chip);
    }
    const chosen = profiles.filter((p) => editorProfiles.has(p.id)).map((p) => p.name);
    els.ruleProfilesHint.textContent =
      chosen.length === 0
        ? 'None selected: the rule runs whatever profile is active.'
        : `Runs only while ${chosen.join(' or ')} is active, and hides videos in the page only.`;
  }

  // ---- Channel picker (imported subscriptions) ----
  async function toggleChannelPicker() {
    const opening = els.channelPicker.classList.contains('hidden');
    els.channelPicker.classList.toggle('hidden', !opening);
    if (!opening) return;
    if (els.channelModeSelect.value === 'any') {
      els.channelModeSelect.value = 'is';
      updateChannelInputVisibility();
    }
    pickerSubscriptions = await YT.getSubscriptions();
    els.channelPickerSearch.value = '';
    renderChannelPicker();
    if (pickerSubscriptions.channels.length > 0) els.channelPickerSearch.focus();
  }

  function channelValueFor(c) {
    return c.handle || c.name;
  }

  function renderChannelPicker() {
    const data = pickerSubscriptions || { importedAt: 0, channels: [] };
    els.channelPickerList.textContent = '';
    els.channelPickerSearch.classList.toggle('hidden', data.channels.length === 0);

    if (data.channels.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'channel-picker-empty';
      empty.textContent =
        'No subscriptions imported yet. Click "Update list", then "Import subscriptions" on the YouTube page that opens.';
      els.channelPickerList.appendChild(empty);
      els.channelPickerInfo.textContent = '';
      els.channelPickerRefreshBtn.textContent = 'Import from YouTube ↗';
      return;
    }

    const selected = new Set(YT.splitChannelInput(els.channelValuesInput.value).map((v) => v.toLowerCase()));
    const q = els.channelPickerSearch.value.trim().toLowerCase();
    const matches = data.channels.filter(
      (c) => !q || c.name.toLowerCase().includes(q) || (c.handle && c.handle.toLowerCase().includes(q))
    );
    for (const c of matches.slice(0, PICKER_MAX_ROWS)) {
      const row = document.createElement('label');
      row.className = 'channel-picker-item';
      const box = document.createElement('input');
      box.type = 'checkbox';
      const value = channelValueFor(c);
      box.checked = selected.has(value.toLowerCase()) || selected.has(c.name.toLowerCase());
      box.addEventListener('change', () => toggleChannelValue(c, box.checked));
      const name = document.createElement('span');
      name.textContent = c.name;
      row.append(box, name);
      if (c.handle && c.handle !== c.name) {
        const handle = document.createElement('span');
        handle.className = 'handle';
        handle.textContent = c.handle;
        row.appendChild(handle);
      }
      els.channelPickerList.appendChild(row);
    }
    if (matches.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'channel-picker-empty';
      empty.textContent = 'No subscribed channel matches.';
      els.channelPickerList.appendChild(empty);
    }
    const more = matches.length > PICKER_MAX_ROWS ? ` · showing ${PICKER_MAX_ROWS}, search to narrow` : '';
    els.channelPickerInfo.textContent = `${data.channels.length} channels · imported ${formatTimestamp(data.importedAt)}${more}`;
    els.channelPickerRefreshBtn.textContent = 'Update list ↗';
  }

  /** Adds or removes a channel in the comma-separated channel field. */
  function toggleChannelValue(channel, add) {
    const value = channelValueFor(channel);
    const lower = new Set([value.toLowerCase(), channel.name.toLowerCase()]);
    const current = YT.splitChannelInput(els.channelValuesInput.value);
    const without = current.filter((v) => !lower.has(v.toLowerCase()));
    const next = add ? [...without, value] : without;
    els.channelValuesInput.value = next.join(', ');
    updateLiveRulePreview();
  }

  function renderRulePageChips() {
    const enabledPages = appState.settings.pages || YT.DEFAULT_PAGES;
    els.rulePagesList.textContent = '';
    for (const { id } of YT.PAGE_TYPES) {
      const chip = document.createElement('button');
      chip.type = 'button';
      chip.className = `page-chip${editorPages.has(id) ? ' active' : ''}${enabledPages[id] ? '' : ' is-off'}`;
      chip.textContent = PAGE_SHORT_LABELS[id];
      chip.title = enabledPages[id] ? '' : 'This page is turned off in Settings → Pages';
      chip.addEventListener('click', () => {
        if (editorPages.has(id)) editorPages.delete(id);
        else editorPages.add(id);
        renderRulePageChips();
      });
      els.rulePagesList.appendChild(chip);
    }
    const offSelected = [...editorPages].filter((id) => !enabledPages[id]);
    els.rulePagesHint.textContent =
      editorPages.size === 0
        ? 'None selected: the rule applies on every page turned on in Settings → Pages.'
        : offSelected.length > 0
        ? `Turned off in Settings → Pages: ${offSelected.map((id) => PAGE_SHORT_LABELS[id]).join(', ')}.`
        : 'The rule applies only on the selected pages.';
  }

  // ---- Rule Editor ----
  function openRuleEditor(preset = 'combined', existingRule = null) {
    els.ruleFormError.classList.add('hidden');
    els.ruleFormError.textContent = '';

    if (existingRule) {
      editingRuleId = existingRule.id;
      els.editorTitle.textContent = 'Edit Filter Rule';
      els.ruleActionSelect.value = existingRule.action === 'keep' ? 'keep' : 'hide';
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
      const st = YT.normalizeStatus(existingRule.status);
      els.statusWatchedSelect.value = st.watched || 'any';
      els.watchedPercentInput.value = String(st.watchedPercent);
      els.statusMembersSelect.value = st.membersOnly || 'any';
      els.statusUpcomingSelect.value = st.upcoming || 'any';
      fillExtraEditorFields(existingRule);
    } else {
      editingRuleId = null;
      els.editorTitle.textContent = preset === 'keep' ? 'New Always-Keep Rule' : 'New Filter Rule';
      els.ruleActionSelect.value = preset === 'keep' ? 'keep' : 'hide';
      els.ruleNameInput.value = '';
      els.channelModeSelect.value = preset === 'channel' ? 'is' : 'any';
      els.channelValuesInput.value = '';
      editorTitleConditions =
        preset === 'title' || preset === 'keep'
          ? [{ mode: 'contains', value: '', caseSensitive: false }]
          : [];
      els.lengthModeSelect.value = preset === 'length' ? 'lt' : 'any';
      els.lengthMinInput.value = '';
      els.lengthMaxInput.value = '';
      els.includeShortsInput.checked = false;
      els.statusWatchedSelect.value = 'any';
      els.watchedPercentInput.value = '90';
      els.statusMembersSelect.value = 'any';
      els.statusUpcomingSelect.value = 'any';
      fillExtraEditorFields(YT.createDefaultRule());
    }

    renderTitleConditionRows();
    updateExtraEditorVisibility();
    updateLengthEditorVisibility();
    updateChannelInputVisibility();
    els.ruleForm.classList.remove('hidden');
    updateLiveRulePreview();

    if (!existingRule) {
      if (preset === 'channel') els.channelValuesInput.focus();
      else if (preset === 'title') {
        const firstInput = els.titleConditionsList.querySelector('input[type="text"]');
        if (firstInput) firstInput.focus();
      } else if (preset === 'length') els.lengthMaxInput.focus();
    }
  }

  function fillExtraEditorFields(rule) {
    const age = rule.age || {};
    els.ageModeSelect.value = age.mode || 'any';
    els.ageAmountInput.value = age.amount !== null && age.amount !== undefined ? String(age.amount) : '';
    els.ageUnitSelect.value = age.unit || 'days';

    const views = rule.views || {};
    els.viewsModeSelect.value = views.mode || 'any';
    els.viewsValueInput.value =
      views.value !== null && views.value !== undefined ? YT.formatCompactNumber(Number(views.value)) : '';

    editorPages = new Set(Array.isArray(rule.pages) ? rule.pages : []);
    renderRulePageChips();
    editorProfiles = new Set(Array.isArray(rule.profiles) ? rule.profiles : []);
    renderRuleProfileChips();

    const sched = rule.schedule || {};
    els.scheduleEnabledInput.checked = Boolean(sched.enabled);
    els.scheduleStartInput.value = sched.start || '09:00';
    els.scheduleEndInput.value = sched.end || '17:00';
    editorScheduleDays = new Set((sched.days || []).map(Number));
    renderScheduleDays();
  }

  function renderScheduleDays() {
    for (const btn of els.scheduleDayButtons) {
      btn.classList.toggle('active', editorScheduleDays.has(Number(btn.dataset.day)));
    }
  }

  function updateExtraEditorVisibility() {
    const watched = els.statusWatchedSelect.value;
    const needsPct = watched === 'watched_gte' || watched === 'watched_lt';
    els.watchedPercentWrap.classList.toggle('hidden', !needsPct);
    els.watchedPercentHint.textContent =
      watched === 'watched_lt' ? 'Unwatched videos count as 0%.' : 'Read from the red progress bar.';

    const ageOn = els.ageModeSelect.value !== 'any';
    els.ageAmountWrap.classList.toggle('hidden', !ageOn);
    els.ageUnitWrap.classList.toggle('hidden', !ageOn);
    els.viewsValueWrap.classList.toggle('hidden', els.viewsModeSelect.value === 'any');
    els.scheduleFields.classList.toggle('hidden', !els.scheduleEnabledInput.checked);
  }

  /** Parses "1000", "1,000", "10K", "1.5M", "2B" into a number; null if it is not one. */
  function parseCountInput(raw) {
    const text = String(raw || '').trim().replace(/[\s_]/g, '');
    const m = text.match(/^(\d+(?:[.,]\d+)?)([kmb])?$/i) || text.match(/^(\d{1,3}(?:,\d{3})+)$/);
    if (!m) return null;
    const suffix = (m[2] || '').toLowerCase();
    const mult = suffix === 'k' ? 1e3 : suffix === 'm' ? 1e6 : suffix === 'b' ? 1e9 : 1;
    const num = mult === 1 ? parseFloat(m[1].replace(/,/g, '')) : parseFloat(m[1].replace(',', '.'));
    return Number.isFinite(num) ? Math.round(num * mult) : null;
  }

  /** The age, views, watched-threshold and schedule parts of the rule being edited. */
  function readExtraEditorFields() {
    const ageMode = els.ageModeSelect.value;
    const ageAmount = parseInt(els.ageAmountInput.value, 10);
    const viewsMode = els.viewsModeSelect.value;
    const pct = parseFloat(els.watchedPercentInput.value);
    return {
      status: {
        watched: els.statusWatchedSelect.value,
        watchedPercent: Number.isFinite(pct) ? pct : 90,
        membersOnly: els.statusMembersSelect.value,
        upcoming: els.statusUpcomingSelect.value
      },
      age: {
        mode: ageMode,
        amount: ageMode !== 'any' && Number.isFinite(ageAmount) ? ageAmount : null,
        unit: els.ageUnitSelect.value
      },
      views: {
        mode: viewsMode,
        value: viewsMode !== 'any' ? parseCountInput(els.viewsValueInput.value) : null
      },
      pages: YT.PAGE_TYPES.map((t) => t.id).filter((id) => editorPages.has(id)),
      profiles: getProfiles().map((p) => p.id).filter((id) => editorProfiles.has(id)),
      schedule: {
        enabled: els.scheduleEnabledInput.checked,
        days: Array.from(editorScheduleDays).sort(),
        start: els.scheduleStartInput.value || '09:00',
        end: els.scheduleEndInput.value || '17:00'
      }
    };
  }

  /** Returns an error message for the extra fields, or '' when they are valid. */
  function validateExtraEditorFields(extra) {
    const w = extra.status.watched;
    if ((w === 'watched_gte' || w === 'watched_lt') && !(extra.status.watchedPercent >= 1 && extra.status.watchedPercent <= 100)) {
      return 'Enter a watched threshold between 1 and 100%.';
    }
    if (extra.age.mode !== 'any' && !(extra.age.amount >= 1)) {
      return 'Enter how long ago the video was uploaded (a whole number, 1 or more).';
    }
    if (extra.views.mode !== 'any' && extra.views.value === null) {
      return 'Enter a view count such as 1000, 10K or 1.5M.';
    }
    if (extra.schedule.enabled && !/^\d{2}:\d{2}$/.test(extra.schedule.start + '') ) {
      return 'Enter a valid start time.';
    }
    if (extra.schedule.enabled && !/^\d{2}:\d{2}$/.test(extra.schedule.end + '')) {
      return 'Enter a valid end time.';
    }
    return '';
  }

  function closeRuleEditor() {
    editingRuleId = null;
    els.ruleForm.classList.add('hidden');
    els.channelPicker.classList.add('hidden');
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
        updateLiveRulePreview();
      });

      const input = document.createElement('input');
      input.type = 'text';
      input.placeholder = 'Keyword or pattern…';
      input.value = cond.value || '';
      input.addEventListener('input', () => {
        editorTitleConditions[idx].value = input.value;
        updateLiveRulePreview();
      });

      const caseBtn = document.createElement('button');
      caseBtn.type = 'button';
      caseBtn.className = `case-btn${cond.caseSensitive ? ' active' : ''}`;
      caseBtn.textContent = 'Aa';
      caseBtn.title = 'Toggle case sensitivity';
      caseBtn.addEventListener('click', () => {
        editorTitleConditions[idx].caseSensitive = !editorTitleConditions[idx].caseSensitive;
        caseBtn.classList.toggle('active', editorTitleConditions[idx].caseSensitive);
        updateLiveRulePreview();
      });

      const removeBtn = document.createElement('button');
      removeBtn.type = 'button';
      removeBtn.className = 'btn-icon';
      removeBtn.textContent = '✕';
      removeBtn.title = 'Remove condition';
      removeBtn.addEventListener('click', () => {
        editorTitleConditions.splice(idx, 1);
        renderTitleConditionRows();
        updateLiveRulePreview();
      });

      row.append(select, input, caseBtn, removeBtn);
      els.titleConditionsList.appendChild(row);
    });
  }

  function showFormError(msg) {
    els.ruleFormError.textContent = msg;
    els.ruleFormError.classList.remove('hidden');
  }

  function buildDraftRuleFromEditor() {
    const channelMode = els.channelModeSelect.value;
    const channelValues =
      channelMode === 'any' ? [] : YT.splitChannelInput(els.channelValuesInput.value);
    const cleanTitleConds = editorTitleConditions
      .map((c) => ({
        mode: c.mode || 'contains',
        value: String(c.value || '').trim(),
        caseSensitive: Boolean(c.caseSensitive)
      }))
      .filter((c) => c.value.length > 0);
    const lengthMode = els.lengthModeSelect.value;
    const minSeconds =
      lengthMode === 'gt' || lengthMode === 'between'
        ? YT.parseDurationSeconds(els.lengthMinInput.value)
        : null;
    const maxSeconds =
      lengthMode === 'lt' || lengthMode === 'between'
        ? YT.parseDurationSeconds(els.lengthMaxInput.value)
        : null;

    const existing = editingRuleId ? appState.filters.find((r) => r.id === editingRuleId) : null;
    return YT.createDefaultRule({
      id: existing ? existing.id : undefined,
      createdAt: existing ? existing.createdAt : Date.now(),
      enabled: existing ? existing.enabled : true,
      action: els.ruleActionSelect.value === 'keep' ? 'keep' : 'hide',
      name: els.ruleNameInput.value.trim(),
      channel: { mode: channelMode, values: channelValues },
      titleConditions: cleanTitleConds,
      length: {
        mode: lengthMode,
        minSeconds,
        maxSeconds,
        includeShorts: Boolean(els.includeShortsInput.checked)
      },
      ...readExtraEditorFields()
    });
  }

  function updateLiveRulePreview() {
    els.rulePreviewList.textContent = '';
    const samples =
      latestActiveTabStatus && Array.isArray(latestActiveTabStatus.samples)
        ? latestActiveTabStatus.samples
        : [];

    if (!latestActiveTabStatus) {
      els.rulePreviewSummary.textContent = 'Open a YouTube page AutoHide runs on to preview rule matches.';
      return;
    }
    if (samples.length === 0) {
      els.rulePreviewSummary.textContent = 'No scanned videos on tab yet — click Rescan to test.';
      return;
    }

    const draft = buildDraftRuleFromEditor();
    const res = YT.previewRuleMatches(draft, samples);
    if (!res.configured) {
      els.rulePreviewSummary.textContent = `Configure a criterion to test against ${res.total} scanned videos.`;
      return;
    }

    const verb =
      draft.action === 'keep'
        ? 'Always-keep matches'
        : 'Matches';
    els.rulePreviewSummary.textContent = `${verb} ${res.matches.length} of ${res.total} scanned videos`;
    const previewLimit = 4;
    for (const m of res.matches.slice(0, previewLimit)) {
      const row = document.createElement('div');
      row.className = 'rule-preview-item';
      const chan = m.channelName || m.channelHandle || '';
      const dur = [m.durationText, m.viewCountText, m.uploadedText].filter(Boolean).map((t) => ` · ${t}`).join('');
      row.textContent = `• ${m.title}${chan ? ` (${chan}${dur})` : ''}`;
      els.rulePreviewList.appendChild(row);
    }
    if (res.matches.length > previewLimit) {
      const more = document.createElement('div');
      more.className = 'rule-preview-item';
      more.textContent = `+ ${res.matches.length - previewLimit} more`;
      els.rulePreviewList.appendChild(more);
    }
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

    const extra = readExtraEditorFields();
    const extraError = validateExtraEditorFields(extra);
    if (extraError) {
      showFormError(extraError);
      return;
    }

    const existing = editingRuleId ? appState.filters.find((r) => r.id === editingRuleId) : null;
    const rule = YT.createDefaultRule({
      id: existing ? existing.id : undefined,
      createdAt: existing ? existing.createdAt : Date.now(),
      enabled: existing ? existing.enabled : true,
      action: els.ruleActionSelect.value === 'keep' ? 'keep' : 'hide',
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
      },
      ...extra
    });

    if (!YT.isRuleConfigured(rule)) {
      showFormError('Add at least one filter criterion (channel, title, length, status, upload age, or views).');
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

    // Display Always Keep rules first since they take priority over Hide rules
    const orderedRules = [
      ...appState.filters.filter((r) => r.action === 'keep'),
      ...appState.filters.filter((r) => r.action !== 'keep')
    ];

    for (const rule of orderedRules) {
      const isKeep = rule.action === 'keep';
      const card = document.createElement('div');
      card.className = `rule-card${isKeep ? ' is-keep' : ''}${rule.enabled ? '' : ' disabled'}`;

      const info = document.createElement('div');
      info.className = 'rule-info';

      const summary = YT.summarizeRule(rule);
      const title = document.createElement('div');
      title.className = 'rule-title';

      const actionBadge = document.createElement('span');
      actionBadge.className = `rule-action-badge ${isKeep ? 'keep' : 'hide'}`;
      actionBadge.textContent = isKeep ? 'KEEP' : 'HIDE';

      const titleText = document.createTextNode(
        rule.name && rule.name.trim() ? rule.name.trim() : summary
      );
      title.append(actionBadge, titleText);

      const sub = document.createElement('div');
      sub.className = 'rule-summary';
      sub.textContent =
        rule.name && rule.name.trim()
          ? summary
          : isKeep
          ? 'Evaluated before Hide rules'
          : rule.enabled
          ? 'Active'
          : 'Paused';

      info.append(title, sub);

      if (Array.isArray(rule.pages) && rule.pages.length > 0) {
        const pagesLine = document.createElement('div');
        pagesLine.className = 'rule-pages';
        pagesLine.textContent = `📄 Only on: ${rule.pages.map((id) => PAGE_SHORT_LABELS[id] || id).join(', ')}`;
        info.appendChild(pagesLine);
      }

      const ruleProfileNames = (Array.isArray(rule.profiles) ? rule.profiles : []).map(profileName).filter(Boolean);
      if (ruleProfileNames.length > 0) {
        const inProfile = YT.appliesInProfile(rule, appState.settings.activeProfile || '');
        const profLine = document.createElement('div');
        profLine.className = `rule-profiles${inProfile ? '' : ' is-off'}`;
        profLine.textContent = `👤 ${ruleProfileNames.join(', ')} · ${inProfile ? 'active profile' : 'off in this profile'}`;
        info.appendChild(profLine);
      }

      if (YT.hasActiveSchedule(rule.schedule)) {
        const activeNow = YT.isScheduleActive(rule.schedule);
        const schedLine = document.createElement('div');
        schedLine.className = `rule-schedule${activeNow ? '' : ' is-off'}`;
        schedLine.textContent = `🕒 ${YT.summarizeSchedule(rule.schedule)} · ${activeNow ? 'on now' : 'off now'}`;
        info.appendChild(schedLine);
      }

      if (!isKeep) {
        const stats = (appState.ruleStats || {})[rule.id];
        const statsLine = document.createElement('div');
        statsLine.className = 'rule-stats';
        if (stats && stats.count > 0) {
          statsLine.textContent = `Hid ${stats.count} video${stats.count === 1 ? '' : 's'} · last ${formatTimestamp(stats.lastHitAt)}`;
        } else {
          statsLine.textContent = 'Has not hidden anything yet';
          statsLine.classList.add('is-zero');
        }
        info.appendChild(statsLine);
      }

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
        appState.ruleStats = await YT.removeRuleStats(rule.id);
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
      const methodBadge = document.createElement('span');
      const isNativeHide = item.hideMethod === 'native';
      methodBadge.className = `hide-method-badge${isNativeHide ? ' native' : ''}`;
      methodBadge.textContent = isNativeHide ? 'Real Hide' : 'Page Hide';
      const reasonText = document.createTextNode(item.reason || 'Matched filter');
      reason.append(methodBadge, reasonText);
      reason.title = item.reason || '';

      const itemActions = document.createElement('div');
      itemActions.className = 'hidden-item-actions';

      const restoreBtn = document.createElement('button');
      restoreBtn.type = 'button';
      restoreBtn.className = 'btn btn-secondary btn-sm';
      restoreBtn.textContent = isNativeHide ? 'Undo / Whitelist' : 'Restore';
      restoreBtn.title = isNativeHide
        ? 'Click YouTube Undo if still on page, and whitelist so it is not re-hidden'
        : 'Unhide this video and keep it visible in the feed';
      restoreBtn.addEventListener('click', async () => {
        appState.whitelist = await YT.whitelistVideo({
          videoId: item.videoId,
          title: item.title,
          channelName: item.channelName
        });
        appState.hiddenVideos = await YT.removeHiddenVideo(item.videoId);
        const tab = await getActiveTab();
        let resp = null;
        if (tab && tab.id) {
          resp = await sendTabMessage(tab.id, { type: 'RESTORE_VIDEO', videoId: item.videoId });
        }
        if (isNativeHide) {
          if (resp && resp.nativeRestored) {
            showHiddenNotice('Restored on YouTube via Undo and whitelisted.');
          } else {
            showHiddenNotice(
              'Whitelisted & removed from history. Videos hidden on YouTube cannot be restored after page reload — use the video link to watch.'
            );
          }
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

  let hiddenNoticeTimer = null;
  function showHiddenNotice(msg) {
    els.hiddenNotice.textContent = msg;
    els.hiddenNotice.classList.remove('hidden');
    if (hiddenNoticeTimer) clearTimeout(hiddenNoticeTimer);
    hiddenNoticeTimer = setTimeout(() => {
      els.hiddenNotice.classList.add('hidden');
    }, 6000);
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

  els.settingsHistoryLimit.addEventListener('change', async () => {
    const num = parseInt(els.settingsHistoryLimit.value, 10);
    if (!Number.isFinite(num)) {
      els.settingsHistoryLimit.value = String(appState.settings.historyLimit);
      return;
    }
    appState.settings = await YT.saveSettings({ historyLimit: num });
    appState.hiddenVideos = await YT.getHiddenVideos();
    renderHeaderAndSettings();
    renderHiddenList();
  });

  async function updateDryRunMode(nextVal) {
    appState.settings = await YT.saveSettings({ dryRunMode: Boolean(nextVal) });
    els.quickDryRun.checked = Boolean(appState.settings.dryRunMode);
    els.settingsDryRunMode.checked = Boolean(appState.settings.dryRunMode);
    setTimeout(refreshActiveTabStatus, 250);
  }

  els.quickDryRun.addEventListener('change', () => updateDryRunMode(els.quickDryRun.checked));
  els.settingsDryRunMode.addEventListener('change', () => updateDryRunMode(els.settingsDryRunMode.checked));

  async function updateHideShortsShelf(nextVal) {
    appState.settings = await YT.saveSettings({ hideShortsShelf: Boolean(nextVal) });
    els.quickHideShortsShelf.checked = Boolean(appState.settings.hideShortsShelf);
    els.settingsHideShortsShelf.checked = Boolean(appState.settings.hideShortsShelf);
    setTimeout(refreshActiveTabStatus, 250);
  }

  els.quickHideShortsShelf.addEventListener('change', () =>
    updateHideShortsShelf(els.quickHideShortsShelf.checked)
  );
  els.settingsHideShortsShelf.addEventListener('change', () =>
    updateHideShortsShelf(els.settingsHideShortsShelf.checked)
  );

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
  els.settingsRescanOnScroll.addEventListener('change', async () => {
    appState.settings = await YT.saveSettings({ rescanOnScroll: els.settingsRescanOnScroll.checked });
  });
  els.settingsRehideStored.addEventListener('change', async () => {
    appState.settings = await YT.saveSettings({ rehideStored: els.settingsRehideStored.checked });
  });
  els.settingsShowBanner.addEventListener('change', async () => {
    appState.settings = await YT.saveSettings({ showBanner: els.settingsShowBanner.checked });
  });
  els.settingsShowBadge.addEventListener('change', async () => {
    appState.settings = await YT.saveSettings({ showBadgeCount: els.settingsShowBadge.checked });
  });
  els.addProfileBtn.addEventListener('click', addProfile);
  els.newProfileInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      addProfile();
    }
  });
  els.openChannelPickerBtn.addEventListener('click', toggleChannelPicker);
  els.channelPickerSearch.addEventListener('input', renderChannelPicker);
  els.channelPickerSearch.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') e.preventDefault(); // inside the rule form: must not save the rule
  });
  els.channelValuesInput.addEventListener('input', () => {
    if (!els.channelPicker.classList.contains('hidden')) renderChannelPicker();
  });
  els.channelPickerRefreshBtn.addEventListener('click', () => {
    chrome.tabs.create({ url: CHANNELS_LIST_URL });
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
  for (const el of [els.statusWatchedSelect, els.ageModeSelect, els.viewsModeSelect, els.scheduleEnabledInput]) {
    el.addEventListener('change', updateExtraEditorVisibility);
  }
  for (const btn of els.scheduleDayButtons) {
    btn.addEventListener('click', () => {
      const day = Number(btn.dataset.day);
      if (editorScheduleDays.has(day)) editorScheduleDays.delete(day);
      else editorScheduleDays.add(day);
      renderScheduleDays();
      updateLiveRulePreview();
    });
  }
  els.addTitleCondBtn.addEventListener('click', () => {
    editorTitleConditions.push({ mode: 'contains', value: '', caseSensitive: false });
    renderTitleConditionRows();
    updateLiveRulePreview();
  });
  els.ruleForm.addEventListener('input', updateLiveRulePreview);
  els.ruleForm.addEventListener('change', updateLiveRulePreview);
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

  els.manageWhitelistBtn.addEventListener('click', () => {
    chrome.tabs.create({ url: chrome.runtime.getURL('src/whitelist/whitelist.html') });
    window.close();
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
      if (areaName === 'local' || areaName === 'sync') {
        loadAndRender();
      }
    });
  }

  loadAndRender();
})();
