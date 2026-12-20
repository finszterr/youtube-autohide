'use strict';

// Shows the number of videos hidden on a tab's current page on the toolbar icon.
// Content scripts cannot call chrome.action, so they report the count here.

const BADGE_COLORS = {
  hidden: '#ef4444',
  preview: '#f59e0b'
};

chrome.runtime.onMessage.addListener((msg, sender) => {
  if (!msg || msg.type !== 'YTAH_BADGE' || !sender.tab || sender.tab.id === undefined) return;
  const tabId = sender.tab.id;
  const count = Number(msg.count);
  const text = Number.isFinite(count) && count > 0 ? (count > 999 ? '999+' : String(count)) : '';
  chrome.action.setBadgeText({ tabId, text }).catch(() => {});
  if (text) {
    chrome.action
      .setBadgeBackgroundColor({ tabId, color: msg.preview ? BADGE_COLORS.preview : BADGE_COLORS.hidden })
      .catch(() => {});
    if (chrome.action.setBadgeTextColor) {
      chrome.action.setBadgeTextColor({ tabId, color: '#ffffff' }).catch(() => {});
    }
  }
});
