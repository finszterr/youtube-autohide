(function (root) {
  'use strict';

  const YT = root.YTAutoHide;
  if (!YT) return;

  const MENU_SECTION_ATTR = 'data-ytah-menu';
  const MODAL_HOST_ID = 'yt-autohide-filter-modal';
  const TOAST_HOST_ID = 'yt-autohide-toast';

  let toastTimer = null;

  function showToast(message) {
    if (!message) return;
    let host = document.getElementById(TOAST_HOST_ID);
    if (!host) {
      host = document.createElement('div');
      host.id = TOAST_HOST_ID;
      host.style.cssText =
        'position:fixed;bottom:60px;right:16px;z-index:2147483646;font-family:Roboto,Arial,sans-serif;pointer-events:none;';
      const shadow = host.attachShadow({ mode: 'open' });
      const style = document.createElement('style');
      style.textContent = `
        .toast {
          background: rgba(24, 24, 29, 0.95);
          color: #f4f4f5;
          border: 1px solid rgba(255, 255, 255, 0.16);
          border-radius: 8px;
          padding: 8px 12px;
          font-size: 12.5px;
          box-shadow: 0 8px 24px rgba(0, 0, 0, 0.4);
          max-width: 320px;
          overflow: hidden;
          text-overflow: ellipsis;
          white-space: nowrap;
        }
      `;
      const box = document.createElement('div');
      box.className = 'toast';
      box.id = 'msg';
      shadow.append(style, box);
      (document.body || document.documentElement).appendChild(host);
    }
    host.shadowRoot.getElementById('msg').textContent = message;
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      const el = document.getElementById(TOAST_HOST_ID);
      if (el) el.remove();
    }, 2400);
  }

  async function copyToClipboard(text) {
    if (!text) return false;
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        await navigator.clipboard.writeText(text);
        return true;
      }
    } catch (_) {
      // Fallback below
    }
    try {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.style.cssText = 'position:fixed;left:-9999px;top:-9999px;opacity:0;';
      document.body.appendChild(ta);
      ta.select();
      const ok = document.execCommand('copy');
      ta.remove();
      return ok;
    } catch (_) {
      return false;
    }
  }

  function createSvgIcon(kind) {
    const svgNS = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(svgNS, 'svg');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('width', '20');
    svg.setAttribute('height', '20');
    svg.setAttribute('fill', 'none');
    svg.setAttribute('stroke', 'currentColor');
    svg.setAttribute('stroke-width', '1.8');
    svg.setAttribute('stroke-linecap', 'round');
    svg.setAttribute('stroke-linejoin', 'round');
    svg.style.flexShrink = '0';

    if (kind === 'copy') {
      const rect = document.createElementNS(svgNS, 'rect');
      rect.setAttribute('x', '9');
      rect.setAttribute('y', '9');
      rect.setAttribute('width', '11');
      rect.setAttribute('height', '11');
      rect.setAttribute('rx', '2');
      const path = document.createElementNS(svgNS, 'path');
      path.setAttribute('d', 'M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1');
      svg.append(rect, path);
    } else if (kind === 'at') {
      const circle = document.createElementNS(svgNS, 'circle');
      circle.setAttribute('cx', '12');
      circle.setAttribute('cy', '12');
      circle.setAttribute('r', '4');
      const path = document.createElementNS(svgNS, 'path');
      path.setAttribute('d', 'M16 8v5a3 3 0 0 0 6 0v-1a10 10 0 1 0-3.92 7.94');
      svg.append(circle, path);
    } else {
      // Filter funnel icon
      const poly = document.createElementNS(svgNS, 'polygon');
      poly.setAttribute('points', '22 3 2 3 10 12.46 10 19 14 21 14 12.46 22 3');
      svg.appendChild(poly);
    }
    return svg;
  }

  function removeInjectedMenu(dropdown) {
    if (!dropdown) return;
    const existing = dropdown.querySelectorAll(`[${MENU_SECTION_ATTR}="true"]`);
    for (const el of existing) {
      el.remove();
    }
  }

  function injectCustomMenuItems(dropdown, video, settings, handlers = {}) {
    if (!dropdown || !video) return false;

    const showCopyTitle = settings.menuShowCopyTitle !== false;
    const showCopyHandle = settings.menuShowCopyHandle !== false;
    const showCreateFilter = settings.menuShowCreateFilter !== false;

    if (!showCopyTitle && !showCopyHandle && !showCreateFilter) {
      removeInjectedMenu(dropdown);
      return false;
    }

    const listContainer =
      dropdown.querySelector('yt-list-view-model') ||
      dropdown.querySelector('ytd-menu-popup-renderer #items') ||
      dropdown.querySelector('tp-yt-paper-listbox') ||
      dropdown.querySelector('#contentWrapper') ||
      dropdown;

    const sig = `${video.videoId}|${showCopyTitle ? 1 : 0}${showCopyHandle ? 1 : 0}${showCreateFilter ? 1 : 0}`;
    const existingSection = listContainer.querySelector(`[${MENU_SECTION_ATTR}="true"]`);
    if (
      existingSection &&
      existingSection.getAttribute('data-ytah-sig') === sig &&
      existingSection === listContainer.lastElementChild
    ) {
      // Already injected for this exact video and settings; avoid mutating the DOM again.
      return true;
    }

    removeInjectedMenu(dropdown);

    // Expand sheet max-height/max-width if YouTube set tight inline bounds on yt-sheet-view-model
    const sheet = dropdown.querySelector('yt-sheet-view-model');
    if (sheet) {
      if (sheet.style.maxHeight !== '80vh') sheet.style.maxHeight = '80vh';
      if (sheet.style.maxWidth !== '320px') sheet.style.maxWidth = '320px';
    }

    const section = document.createElement('div');
    section.setAttribute(MENU_SECTION_ATTR, 'true');
    section.setAttribute('data-ytah-sig', sig);
    section.style.cssText =
      'border-top:1px solid rgba(128,128,128,0.28);margin-top:4px;padding:4px 0;';

    const makeItem = (label, iconKind, onClick) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.setAttribute('role', 'menuitem');
      btn.style.cssText = [
        'display:flex',
        'align-items:center',
        'gap:14px',
        'width:100%',
        'box-sizing:border-box',
        'padding:8px 16px',
        'border:none',
        'background:transparent',
        'color:var(--yt-spec-text-primary, inherit)',
        'font-family:Roboto,Arial,sans-serif',
        'font-size:14px',
        'line-height:20px',
        'text-align:left',
        'cursor:pointer',
        'white-space:nowrap'
      ].join(';');

      btn.addEventListener('mouseenter', () => {
        btn.style.background = 'var(--yt-spec-10-percent-layer, rgba(128,128,128,0.16))';
      });
      btn.addEventListener('mouseleave', () => {
        btn.style.background = 'transparent';
      });

      const iconWrap = document.createElement('span');
      iconWrap.style.cssText = 'display:inline-flex;align-items:center;justify-content:center;width:24px;height:24px;';
      iconWrap.appendChild(createSvgIcon(iconKind));

      const textSpan = document.createElement('span');
      textSpan.textContent = label;

      btn.append(iconWrap, textSpan);
      btn.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        if (handlers.closeMenu) handlers.closeMenu();
        onClick();
      });
      return btn;
    };

    if (showCopyTitle) {
      section.appendChild(
        makeItem('Copy video title', 'copy', async () => {
          const ok = await copyToClipboard(video.title || '');
          showToast(ok ? `Copied title: ${video.title}` : 'Could not copy title');
        })
      );
    }

    if (showCopyHandle) {
      const rawChannel = video.channelHandle || video.channelName || '';
      const cleanChannel = rawChannel.replace(/^@+/, '').trim();
      section.appendChild(
        makeItem('Copy channel', 'at', async () => {
          if (!cleanChannel) {
            showToast('No channel name found on this card');
            return;
          }
          const ok = await copyToClipboard(cleanChannel);
          showToast(ok ? `Copied channel: ${cleanChannel}` : 'Could not copy channel');
        })
      );
    }

    if (showCreateFilter) {
      section.appendChild(
        makeItem('Create AutoHide filter…', 'filter', () => {
          const samples = typeof handlers.getSamples === 'function' ? handlers.getSamples() : [];
          openCreateFilterModal(video, handlers.onFilterSaved, samples);
        })
      );
    }

    listContainer.appendChild(section);
    return true;
  }

  function openCreateFilterModal(video, onFilterSaved, scannedSamples = []) {
    const existing = document.getElementById(MODAL_HOST_ID);
    if (existing) existing.remove();

    const host = document.createElement('div');
    host.id = MODAL_HOST_ID;
    host.style.cssText =
      'position:fixed;inset:0;z-index:2147483647;font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,Arial,sans-serif;';

    const shadow = host.attachShadow({ mode: 'open' });
    const style = document.createElement('style');
    style.textContent = `
      .backdrop {
        position: fixed;
        inset: 0;
        background: rgba(0, 0, 0, 0.68);
        display: flex;
        align-items: center;
        justify-content: center;
        padding: 16px;
        backdrop-filter: blur(3px);
      }
      .modal {
        width: 100%;
        max-width: 460px;
        background: #18181d;
        color: #f4f4f5;
        border: 1px solid #2e2e38;
        border-radius: 12px;
        box-shadow: 0 20px 50px rgba(0, 0, 0, 0.55);
        padding: 16px;
        font-size: 13px;
        line-height: 1.4;
      }
      .header {
        display: flex;
        align-items: center;
        justify-content: space-between;
        margin-bottom: 12px;
      }
      .header h2 {
        margin: 0;
        font-size: 15px;
        font-weight: 700;
      }
      .close-btn {
        background: transparent;
        border: none;
        color: #a1a1aa;
        cursor: pointer;
        font-size: 15px;
        padding: 4px 7px;
        border-radius: 6px;
      }
      .close-btn:hover {
        background: #27272f;
        color: #fff;
      }
      .field {
        display: flex;
        flex-direction: column;
        gap: 4px;
        margin-bottom: 10px;
      }
      label {
        font-size: 11.5px;
        color: #a1a1aa;
      }
      input[type="text"], select {
        width: 100%;
        box-sizing: border-box;
        background: #111115;
        color: #f4f4f5;
        border: 1px solid #2e2e38;
        border-radius: 7px;
        padding: 7px 9px;
        font-size: 12.5px;
        outline: none;
      }
      input[type="text"]:focus, select:focus {
        border-color: #ef4444;
      }
      .section {
        background: #121217;
        border: 1px solid #2a2a34;
        border-radius: 9px;
        padding: 10px;
        margin-bottom: 9px;
      }
      .section-head {
        display: flex;
        align-items: center;
        justify-content: space-between;
        margin-bottom: 7px;
      }
      .section-title {
        font-size: 12px;
        font-weight: 600;
        color: #e4e4e7;
      }
      .remove-btn {
        background: rgba(239, 68, 68, 0.14);
        color: #fca5a5;
        border: 1px solid rgba(239, 68, 68, 0.3);
        border-radius: 6px;
        padding: 2px 8px;
        font-size: 11px;
        font-weight: 600;
        cursor: pointer;
      }
      .remove-btn:hover {
        background: rgba(239, 68, 68, 0.25);
      }
      .row-2 {
        display: grid;
        grid-template-columns: 140px 1fr;
        gap: 7px;
      }
      .title-row {
        display: grid;
        grid-template-columns: 122px 1fr 32px;
        gap: 6px;
        align-items: center;
      }
      .case-btn {
        height: 31px;
        background: #111115;
        border: 1px solid #2e2e38;
        color: #a1a1aa;
        border-radius: 6px;
        font-size: 11px;
        font-weight: 700;
        cursor: pointer;
      }
      .case-btn.active {
        border-color: #ef4444;
        color: #fca5a5;
        background: rgba(239, 68, 68, 0.14);
      }
      .restore-row {
        display: flex;
        flex-wrap: wrap;
        gap: 6px;
        margin-bottom: 10px;
      }
      .chip-btn {
        background: #222229;
        color: #e4e4e7;
        border: 1px solid #32323d;
        border-radius: 999px;
        padding: 4px 10px;
        font-size: 11.5px;
        font-weight: 600;
        cursor: pointer;
      }
      .chip-btn:hover {
        background: #2c2c35;
      }
      .error {
        background: rgba(239, 68, 68, 0.15);
        color: #fca5a5;
        padding: 7px 9px;
        border-radius: 7px;
        font-size: 12px;
        margin-bottom: 10px;
      }
      .preview-pill {
        background: rgba(245, 158, 11, 0.1);
        border: 1px solid rgba(245, 158, 11, 0.3);
        color: #fde68a;
        padding: 6px 9px;
        border-radius: 7px;
        font-size: 11.5px;
        font-weight: 600;
        margin-bottom: 10px;
      }
      .footer {
        display: flex;
        justify-content: flex-end;
        gap: 8px;
        margin-top: 6px;
      }
      .btn {
        border: 1px solid transparent;
        border-radius: 7px;
        padding: 7px 14px;
        font-size: 12.5px;
        font-weight: 600;
        cursor: pointer;
      }
      .btn-ghost {
        background: transparent;
        color: #a1a1aa;
      }
      .btn-ghost:hover {
        background: #222229;
        color: #fff;
      }
      .btn-primary {
        background: #ef4444;
        color: #fff;
      }
      .btn-primary:hover {
        background: #dc2626;
      }
      .hidden {
        display: none !important;
      }
    `;

    const state = {
      hasChannel: true,
      hasTitle: true,
      hasLength: true,
      caseSensitive: false
    };

    const backdrop = document.createElement('div');
    backdrop.className = 'backdrop';

    const modal = document.createElement('form');
    modal.className = 'modal';

    const header = document.createElement('div');
    header.className = 'header';
    const h2 = document.createElement('h2');
    h2.textContent = 'Create AutoHide Filter';
    const closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'close-btn';
    closeBtn.textContent = '✕';
    header.append(h2, closeBtn);

    const topRow = document.createElement('div');
    topRow.className = 'row-2';

    const actionField = document.createElement('div');
    actionField.className = 'field';
    const actionLabel = document.createElement('label');
    actionLabel.textContent = 'Action';
    const actionSelect = document.createElement('select');
    [
      ['hide', 'Hide matching videos'],
      ['keep', 'Always keep (exception)']
    ].forEach(([val, txt]) => {
      const opt = document.createElement('option');
      opt.value = val;
      opt.textContent = txt;
      actionSelect.appendChild(opt);
    });
    actionField.append(actionLabel, actionSelect);

    const nameField = document.createElement('div');
    nameField.className = 'field';
    const nameLabel = document.createElement('label');
    nameLabel.textContent = 'Rule Name (optional)';
    const nameInput = document.createElement('input');
    nameInput.type = 'text';
    nameInput.placeholder = 'e.g. Hide short clips from this channel';
    nameField.append(nameLabel, nameInput);

    topRow.append(actionField, nameField);

    // Restore removed sections bar
    const restoreRow = document.createElement('div');
    restoreRow.className = 'restore-row hidden';

    // Channel Section
    const channelSec = document.createElement('div');
    channelSec.className = 'section';
    const chHead = document.createElement('div');
    chHead.className = 'section-head';
    const chTitle = document.createElement('span');
    chTitle.className = 'section-title';
    chTitle.textContent = 'Channel';
    const chRemove = document.createElement('button');
    chRemove.type = 'button';
    chRemove.className = 'remove-btn';
    chRemove.textContent = 'Remove';
    chHead.append(chTitle, chRemove);

    const chRow = document.createElement('div');
    chRow.className = 'row-2';
    const chMode = document.createElement('select');
    [
      ['is', 'Channel is'],
      ['is_not', 'Channel is not'],
      ['contains', 'Channel contains'],
      ['not_contains', 'Channel not contains']
    ].forEach(([val, txt]) => {
      const opt = document.createElement('option');
      opt.value = val;
      opt.textContent = txt;
      chMode.appendChild(opt);
    });
    const chInput = document.createElement('input');
    chInput.type = 'text';
    chInput.value = video.channelName || video.channelHandle || '';
    chInput.placeholder = 'Channel name or @handle';
    chRow.append(chMode, chInput);
    channelSec.append(chHead, chRow);

    // Title Section
    const titleSec = document.createElement('div');
    titleSec.className = 'section';
    const tiHead = document.createElement('div');
    tiHead.className = 'section-head';
    const tiTitle = document.createElement('span');
    tiTitle.className = 'section-title';
    tiTitle.textContent = 'Video Title';
    const tiRemove = document.createElement('button');
    tiRemove.type = 'button';
    tiRemove.className = 'remove-btn';
    tiRemove.textContent = 'Remove';
    tiHead.append(tiTitle, tiRemove);

    const tiRow = document.createElement('div');
    tiRow.className = 'title-row';
    const tiMode = document.createElement('select');
    [
      ['contains', 'Contains'],
      ['not_contains', 'Not contains'],
      ['starts_with', 'Starts with'],
      ['ends_with', 'Ends with'],
      ['equals', 'Exact match'],
      ['regex', 'Regex']
    ].forEach(([val, txt]) => {
      const opt = document.createElement('option');
      opt.value = val;
      opt.textContent = txt;
      tiMode.appendChild(opt);
    });
    const tiInput = document.createElement('input');
    tiInput.type = 'text';
    tiInput.value = video.title || '';
    tiInput.placeholder = 'Edit title keyword…';
    const tiCase = document.createElement('button');
    tiCase.type = 'button';
    tiCase.className = 'case-btn';
    tiCase.textContent = 'Aa';
    tiCase.title = 'Toggle case sensitivity';
    tiCase.addEventListener('click', () => {
      state.caseSensitive = !state.caseSensitive;
      tiCase.classList.toggle('active', state.caseSensitive);
    });
    tiRow.append(tiMode, tiInput, tiCase);
    titleSec.append(tiHead, tiRow);

    // Length Section
    const lengthSec = document.createElement('div');
    lengthSec.className = 'section';
    const lenHead = document.createElement('div');
    lenHead.className = 'section-head';
    const lenTitle = document.createElement('span');
    lenTitle.className = 'section-title';
    lenTitle.textContent = 'Video Length';
    const lenRemove = document.createElement('button');
    lenRemove.type = 'button';
    lenRemove.className = 'remove-btn';
    lenRemove.textContent = 'Remove';
    lenHead.append(lenTitle, lenRemove);

    const lenRow = document.createElement('div');
    lenRow.className = 'row-2';
    const lenMode = document.createElement('select');
    [
      ['lt', 'Shorter than (<)'],
      ['gt', 'Longer than (>)'],
      ['between', 'Between (min–max)'],
      ['is_short', 'YouTube Shorts only'],
      ['is_live', 'Livestreams only']
    ].forEach(([val, txt]) => {
      const opt = document.createElement('option');
      opt.value = val;
      opt.textContent = txt;
      lenMode.appendChild(opt);
    });

    const lenValuesWrap = document.createElement('div');
    lenValuesWrap.style.cssText = 'display:flex;gap:6px;';
    const lenMinInput = document.createElement('input');
    lenMinInput.type = 'text';
    lenMinInput.placeholder = 'Min (e.g. 5:00)';
    const lenMaxInput = document.createElement('input');
    lenMaxInput.type = 'text';
    lenMaxInput.placeholder = 'Max (e.g. 5:00)';

    if (video.isShort) {
      lenMode.value = 'is_short';
    } else if (video.isLive) {
      lenMode.value = 'is_live';
    } else if (video.durationSeconds !== null && video.durationSeconds !== undefined) {
      const formatted = YT.formatDuration(video.durationSeconds);
      lenMode.value = 'lt';
      lenMaxInput.value = formatted;
      lenMinInput.value = formatted;
    } else {
      lenMode.value = 'lt';
      lenMaxInput.value = '5:00';
      lenMinInput.value = '5:00';
    }

    const syncLengthInputs = () => {
      const m = lenMode.value;
      lenValuesWrap.classList.toggle('hidden', m === 'is_short' || m === 'is_live');
      lenMinInput.classList.toggle('hidden', !(m === 'gt' || m === 'between'));
      lenMaxInput.classList.toggle('hidden', !(m === 'lt' || m === 'between'));
    };
    lenMode.addEventListener('change', syncLengthInputs);
    syncLengthInputs();

    lenValuesWrap.append(lenMinInput, lenMaxInput);
    lenRow.append(lenMode, lenValuesWrap);
    lengthSec.append(lenHead, lenRow);

    const errorBox = document.createElement('div');
    errorBox.className = 'error hidden';

    const previewPill = document.createElement('div');
    previewPill.className = 'preview-pill';
    if (!Array.isArray(scannedSamples) || scannedSamples.length === 0) {
      previewPill.classList.add('hidden');
    }

    const footer = document.createElement('div');
    footer.className = 'footer';
    const cancelBtn = document.createElement('button');
    cancelBtn.type = 'button';
    cancelBtn.className = 'btn btn-ghost';
    cancelBtn.textContent = 'Cancel';
    const saveBtn = document.createElement('button');
    saveBtn.type = 'submit';
    saveBtn.className = 'btn btn-primary';
    saveBtn.textContent = 'Save Filter';
    footer.append(cancelBtn, saveBtn);

    function buildDraftRule() {
      const channelValues = state.hasChannel ? YT.splitChannelInput(chInput.value) : [];
      const titleVal = state.hasTitle ? tiInput.value.trim() : '';
      let lengthObj = { mode: 'any', minSeconds: null, maxSeconds: null, includeShorts: false };
      if (state.hasLength) {
        const lm = lenMode.value;
        lengthObj = {
          mode: lm,
          minSeconds: lm === 'gt' || lm === 'between' ? YT.parseDurationSeconds(lenMinInput.value) : null,
          maxSeconds: lm === 'lt' || lm === 'between' ? YT.parseDurationSeconds(lenMaxInput.value) : null,
          includeShorts: false
        };
      }
      return YT.createDefaultRule({
        action: actionSelect.value === 'keep' ? 'keep' : 'hide',
        name: nameInput.value.trim(),
        channel: {
          mode: state.hasChannel ? chMode.value : 'any',
          values: channelValues
        },
        titleConditions:
          state.hasTitle && titleVal
            ? [{ mode: tiMode.value, value: titleVal, caseSensitive: state.caseSensitive }]
            : [],
        length: lengthObj
      });
    }

    function updateModalPreview() {
      if (!Array.isArray(scannedSamples) || scannedSamples.length === 0 || !YT.previewRuleMatches) {
        previewPill.classList.add('hidden');
        return;
      }
      previewPill.classList.remove('hidden');
      const draft = buildDraftRule();
      const res = YT.previewRuleMatches(draft, scannedSamples);
      if (!res.configured) {
        previewPill.textContent = 'Add a criterion above to preview matching videos.';
      } else {
        previewPill.textContent = `Preview: matches ${res.matches.length} of ${res.total} scanned videos on this page`;
      }
    }

    function syncVisibility() {
      channelSec.classList.toggle('hidden', !state.hasChannel);
      titleSec.classList.toggle('hidden', !state.hasTitle);
      lengthSec.classList.toggle('hidden', !state.hasLength);

      restoreRow.textContent = '';
      if (!state.hasChannel) {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'chip-btn';
        b.textContent = '+ Channel';
        b.addEventListener('click', () => {
          state.hasChannel = true;
          syncVisibility();
        });
        restoreRow.appendChild(b);
      }
      if (!state.hasTitle) {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'chip-btn';
        b.textContent = '+ Video Title';
        b.addEventListener('click', () => {
          state.hasTitle = true;
          syncVisibility();
        });
        restoreRow.appendChild(b);
      }
      if (!state.hasLength) {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'chip-btn';
        b.textContent = '+ Video Length';
        b.addEventListener('click', () => {
          state.hasLength = true;
          syncVisibility();
        });
        restoreRow.appendChild(b);
      }
      restoreRow.classList.toggle('hidden', restoreRow.children.length === 0);
      updateModalPreview();
    }

    [actionSelect, chMode, chInput, tiMode, tiInput, lenMode, lenMinInput, lenMaxInput].forEach((el) => {
      el.addEventListener('input', updateModalPreview);
      el.addEventListener('change', updateModalPreview);
    });
    tiCase.addEventListener('click', updateModalPreview);
    updateModalPreview();

    chRemove.addEventListener('click', () => {
      state.hasChannel = false;
      syncVisibility();
    });
    tiRemove.addEventListener('click', () => {
      state.hasTitle = false;
      syncVisibility();
    });
    lenRemove.addEventListener('click', () => {
      state.hasLength = false;
      syncVisibility();
    });

    const closeModal = () => host.remove();
    closeBtn.addEventListener('click', closeModal);
    cancelBtn.addEventListener('click', closeModal);
    // A click outside the dialog only closes it after confirmation, so a stray click
    // doesn't throw away the rule being edited. A press that starts inside the dialog
    // (e.g. selecting text and releasing outside) never counts as an outside click.
    let pressStartedOnBackdrop = false;
    backdrop.addEventListener('mousedown', (e) => {
      pressStartedOnBackdrop = e.target === backdrop;
    });
    backdrop.addEventListener('click', (e) => {
      const outside = e.target === backdrop && pressStartedOnBackdrop;
      pressStartedOnBackdrop = false;
      if (!outside) return;
      if (window.confirm('Close without saving? Your changes to this filter will be lost.')) {
        closeModal();
      }
    });

    modal.addEventListener('submit', async (e) => {
      e.preventDefault();
      errorBox.classList.add('hidden');

      const channelValues = state.hasChannel ? YT.splitChannelInput(chInput.value) : [];
      if (state.hasChannel && channelValues.length === 0) {
        errorBox.textContent = 'Enter a channel name/@handle or remove the Channel section.';
        errorBox.classList.remove('hidden');
        return;
      }

      const titleVal = state.hasTitle ? tiInput.value.trim() : '';
      if (state.hasTitle && !titleVal) {
        errorBox.textContent = 'Enter a title keyword or remove the Video Title section.';
        errorBox.classList.remove('hidden');
        return;
      }
      if (state.hasTitle && tiMode.value === 'regex') {
        try {
          new RegExp(titleVal);
        } catch (err) {
          errorBox.textContent = `Invalid regex: ${err.message}`;
          errorBox.classList.remove('hidden');
          return;
        }
      }

      let lengthObj = { mode: 'any', minSeconds: null, maxSeconds: null, includeShorts: false };
      if (state.hasLength) {
        const lm = lenMode.value;
        let minSec = null;
        let maxSec = null;
        if (lm === 'lt') {
          maxSec = YT.parseDurationSeconds(lenMaxInput.value);
          if (maxSec === null) {
            errorBox.textContent = 'Enter a valid max duration (e.g. 5:00) or remove Video Length.';
            errorBox.classList.remove('hidden');
            return;
          }
        } else if (lm === 'gt') {
          minSec = YT.parseDurationSeconds(lenMinInput.value);
          if (minSec === null) {
            errorBox.textContent = 'Enter a valid min duration (e.g. 5:00) or remove Video Length.';
            errorBox.classList.remove('hidden');
            return;
          }
        } else if (lm === 'between') {
          minSec = YT.parseDurationSeconds(lenMinInput.value);
          maxSec = YT.parseDurationSeconds(lenMaxInput.value);
          if (minSec === null || maxSec === null) {
            errorBox.textContent = 'Enter valid min and max durations or remove Video Length.';
            errorBox.classList.remove('hidden');
            return;
          }
        }
        lengthObj = { mode: lm, minSeconds: minSec, maxSeconds: maxSec, includeShorts: false };
      }

      const rule = YT.createDefaultRule({
        action: actionSelect.value === 'keep' ? 'keep' : 'hide',
        name: nameInput.value.trim(),
        channel: {
          mode: state.hasChannel ? chMode.value : 'any',
          values: channelValues
        },
        titleConditions: state.hasTitle
          ? [{ mode: tiMode.value, value: titleVal, caseSensitive: state.caseSensitive }]
          : [],
        length: lengthObj
      });

      if (!YT.isRuleConfigured(rule)) {
        errorBox.textContent = 'Keep at least one filter criterion (Channel, Title, or Length).';
        errorBox.classList.remove('hidden');
        return;
      }

      // Creating a hide rule from this video's own menu means the user wants it hidden,
      // so lift an earlier "restore" exemption that would otherwise block every rule.
      if (rule.action === 'hide' && video && video.videoId && YT.unwhitelistVideo) {
        await YT.unwhitelistVideo(video.videoId);
      }
      const existingFilters = await YT.getFilters();
      await YT.saveFilters([rule, ...existingFilters]);
      closeModal();
      showToast('AutoHide filter saved');
      if (typeof onFilterSaved === 'function') {
        onFilterSaved(rule);
      }
    });

    modal.append(
      header,
      topRow,
      restoreRow,
      channelSec,
      titleSec,
      lengthSec,
      previewPill,
      errorBox,
      footer
    );
    backdrop.appendChild(modal);
    shadow.append(style, backdrop);
    (document.body || document.documentElement).appendChild(host);
  }

  const exported = {
    MENU_SECTION_ATTR,
    showToast,
    removeInjectedMenu,
    injectCustomMenuItems,
    openCreateFilterModal
  };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = exported;
  }
  root.YTAutoHide = Object.assign(root.YTAutoHide || {}, exported);
})(typeof globalThis !== 'undefined' ? globalThis : this);
