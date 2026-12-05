import { DAY } from './util.js';

export const emptyState = () => ({
  senders: {},
  lastScan: null,
  account: null,
  removedTotal: 0,
});

export async function loadState() {
  const { state } = await chrome.storage.local.get('state');
  return { ...emptyState(), ...(state || {}) };
}

export const saveState = (state) => chrome.storage.local.set({ state });

// Combines a fresh scan with what we already know, so statuses survive a rescan.
export function mergeScan(previous, scanned) {
  const merged = {};

  for (const rec of scanned) {
    const prev = previous[rec.email];
    if (prev && prev.status !== 'active') {
      const stillSending =
        prev.status === 'unsubscribed' &&
        prev.unsubscribedAt &&
        rec.lastDate > prev.unsubscribedAt + 3 * DAY;
      merged[rec.email] = {
        ...rec,
        status: prev.status,
        unsubscribedAt: prev.unsubscribedAt,
        manualUrl: prev.manualUrl,
        note: prev.note,
        stillSending: !!stillSending,
        cleaned: false,
      };
    } else {
      merged[rec.email] = rec;
    }
  }

  // Keep unsubscribed senders even if the scan no longer sees them
  // (for example after their emails were moved to Trash).
  for (const [email, prev] of Object.entries(previous)) {
    if (!merged[email] && prev.status === 'unsubscribed') merged[email] = prev;
  }

  return merged;
}
