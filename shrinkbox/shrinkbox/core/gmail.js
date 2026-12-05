import { getToken, dropToken } from './auth.js';
import { sleep } from './util.js';

const BASE = 'https://gmail.googleapis.com/gmail/v1/users/me';

export class GmailError extends Error {
  constructor(status, raw) {
    let message = `Gmail returned an error (${status}).`;
    try {
      const parsed = JSON.parse(raw);
      if (parsed?.error?.message) message = parsed.error.message;
    } catch {
      /* keep default message */
    }
    super(message);
    this.status = status;
  }
}

// Gmail allows ~15,000 quota units per user per minute (250 per second).
// We stay at about 70% of that so a big scan never hits the cap.
const UNITS_PER_SEC = 180;
const MAX_ATTEMPTS = 8;

let nextSlot = 0; // when the next request may start
let blockedUntil = 0; // set when Gmail asks us to slow down; pauses every request
let throttleListener = null;

export const setThrottleListener = (fn) => {
  throttleListener = fn;
};

async function waitForTurn(cost) {
  const now = Date.now();
  const start = Math.max(now, nextSlot, blockedUntil);
  nextSlot = start + (cost / UNITS_PER_SEC) * 1000;
  if (start > now) await sleep(start - now);
  // A rate-limit pause may have started while this request was waiting.
  while (Date.now() < blockedUntil) await sleep(blockedUntil - Date.now());
}

// One place for auth, pacing, retries and rate-limit backoff.
// `cost` is the request's Gmail quota cost: 5 for most calls, 50 for batchModify.
export async function gmail(path, { method = 'GET', body, signal, cost = 5 } = {}) {
  let token = await getToken(true);
  for (let attempt = 0; ; attempt++) {
    await waitForTurn(cost);
    if (signal?.aborted) throw new DOMException('Cancelled', 'AbortError');

    const res = await fetch(BASE + path, {
      method,
      signal,
      headers: {
        Authorization: `Bearer ${token}`,
        ...(body ? { 'Content-Type': 'application/json' } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
    });

    if (res.ok) {
      const text = await res.text();
      return text ? JSON.parse(text) : null;
    }

    const raw = await res.text();

    if (res.status === 401 && attempt < 2) {
      await dropToken(token);
      token = await getToken(true);
      continue;
    }

    const rateLimited =
      res.status === 429 || (res.status === 403 && /rateLimit|quota/i.test(raw));
    if ((rateLimited || res.status >= 500) && attempt < MAX_ATTEMPTS) {
      // Quota is counted per minute, so wait long enough for it to recover.
      const retryAfter = Number(res.headers.get('retry-after')) * 1000 || 0;
      const delay =
        Math.max(retryAfter, 5000 * 2 ** Math.min(attempt, 3)) + Math.random() * 1000;
      blockedUntil = Math.max(blockedUntil, Date.now() + delay);
      if (rateLimited) throttleListener?.(Math.round(delay / 1000));
      continue;
    }

    throw new GmailError(res.status, raw);
  }
}

export const getProfile = (signal) => gmail('/profile', { signal });

export async function listMessageIds(query, max, onProgress, signal) {
  const ids = [];
  let pageToken;
  do {
    const params = new URLSearchParams({
      q: query,
      maxResults: String(Math.min(500, max - ids.length)),
    });
    if (pageToken) params.set('pageToken', pageToken);
    const data = await gmail(`/messages?${params}`, { signal });
    for (const m of data?.messages || []) ids.push(m.id);
    pageToken = data?.nextPageToken;
    onProgress?.(ids.length);
  } while (pageToken && ids.length < max);
  return ids;
}

// Reads only the headers ShrinkBox needs. No email bodies are ever requested.
export function getMessageHeaders(id, signal) {
  const params = new URLSearchParams({
    format: 'metadata',
    fields: 'id,internalDate,payload/headers',
  });
  for (const h of ['From', 'List-Unsubscribe', 'List-Unsubscribe-Post']) {
    params.append('metadataHeaders', h);
  }
  return gmail(`/messages/${id}?${params}`, { signal });
}
