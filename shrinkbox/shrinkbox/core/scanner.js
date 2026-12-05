import { listMessageIds, getMessageHeaders } from './gmail.js';
import { pool } from './util.js';

// Mailing-list style email from roughly the last year, newest first.
export const SCAN_QUERY =
  '(unsubscribe OR category:promotions OR category:forums) -in:trash -in:spam newer_than:1y';
export const MAX_MESSAGES = 3000;

export function parseFrom(raw = '') {
  const match = raw.match(/^\s*"?([^"<]*?)"?\s*<([^>]+)>\s*$/);
  const email = (match ? match[2] : raw).trim().toLowerCase();
  const name = match ? match[1].trim() : '';
  return { email, name };
}

export function parseUnsubscribe(listUnsub = '', listUnsubPost = '') {
  const targets = [...listUnsub.matchAll(/<([^>]+)>/g)].map((m) => m[1].trim());
  const link = targets.find((t) => /^https?:\/\//i.test(t)) || null;
  const mailto = targets.find((t) => /^mailto:/i.test(t)) || null;
  const oneClick =
    !!link &&
    /^https:\/\//i.test(link) &&
    /List-Unsubscribe=One-Click/i.test(listUnsubPost);
  return { link, mailto, oneClick };
}

function header(message, name) {
  const wanted = name.toLowerCase();
  return message?.payload?.headers?.find((h) => h.name.toLowerCase() === wanted)?.value || '';
}

// Returns one record per sender that offers an unsubscribe option.
export async function scan({ onProgress, signal } = {}) {
  const ids = await listMessageIds(
    SCAN_QUERY,
    MAX_MESSAGES,
    (n) => onProgress?.({ phase: 'listing', done: n }),
    signal
  );

  const senders = new Map();
  let done = 0;

  await pool(
    ids,
    8,
    async (id) => {
      const msg = await getMessageHeaders(id, signal);
      done++;
      onProgress?.({ phase: 'reading', done, total: ids.length });

      const listUnsub = header(msg, 'List-Unsubscribe');
      if (!listUnsub) return; // not a mailing-list email

      const { email, name } = parseFrom(header(msg, 'From'));
      if (!email) return;
      const when = Number(msg.internalDate) || 0;
      const { link, mailto, oneClick } = parseUnsubscribe(
        listUnsub,
        header(msg, 'List-Unsubscribe-Post')
      );

      let rec = senders.get(email);
      if (!rec) {
        rec = {
          email,
          name,
          count: 0,
          lastDate: 0,
          unsubLink: null,
          unsubMailto: null,
          oneClick: false,
          status: 'active',
        };
        senders.set(email, rec);
      }
      rec.count++;
      // The newest email has the freshest unsubscribe link, so it wins.
      if (when >= rec.lastDate) {
        rec.lastDate = when;
        if (name) rec.name = name;
        rec.unsubLink = link;
        rec.unsubMailto = mailto;
        rec.oneClick = oneClick;
      }
    },
    signal
  );

  return [...senders.values()];
}
