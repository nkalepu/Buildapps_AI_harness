import { pool } from './util.js';

// Tries to unsubscribe from one sender and reports what happened.
// Returns a patch to merge into the sender record.
export async function unsubscribeOne(rec) {
  if (rec.oneClick && rec.unsubLink) {
    // RFC 8058 one-click unsubscribe: a plain POST with a fixed body.
    // "no-cors" lets the request reach any sender without broad browser permissions.
    // The trade-off is that the response can't be read, so this means "request sent".
    try {
      await fetch(rec.unsubLink, {
        method: 'POST',
        mode: 'no-cors',
        credentials: 'omit',
        referrerPolicy: 'no-referrer',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: 'List-Unsubscribe=One-Click',
      });
      return { status: 'unsubscribed', unsubscribedAt: Date.now(), note: '' };
    } catch {
      return {
        status: 'failed',
        note: "Couldn't reach the sender. Check your connection and try again.",
      };
    }
  }

  if (rec.unsubLink) {
    return {
      status: 'manual',
      manualUrl: rec.unsubLink,
      note: 'This sender needs you to confirm on their page.',
    };
  }

  if (rec.unsubMailto) {
    return {
      status: 'manual',
      manualUrl: rec.unsubMailto,
      note: 'This sender wants an email to unsubscribe.',
    };
  }

  return { status: 'failed', note: 'No unsubscribe option found in their emails.' };
}

export async function unsubscribeMany(records, onEach, signal) {
  await pool(
    records,
    4,
    async (rec) => {
      const patch = await unsubscribeOne(rec);
      onEach?.(rec, patch);
    },
    signal
  );
}
