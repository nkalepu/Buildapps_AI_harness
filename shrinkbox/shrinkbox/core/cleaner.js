import { gmail, listMessageIds } from './gmail.js';

const MAX_PER_SENDER = 20000;

// Finds every email from a sender, not just the ones seen during the scan.
export function findEmailIds(email, { onProgress, signal } = {}) {
  return listMessageIds(`from:${email}`, MAX_PER_SENDER, onProgress, signal);
}

// Moves emails to Trash. Gmail keeps them there for 30 days.
export async function trashIds(ids, { onProgress, signal } = {}) {
  for (let i = 0; i < ids.length; i += 1000) {
    if (signal?.aborted) throw new DOMException('Cancelled', 'AbortError');
    const chunk = ids.slice(i, i + 1000);
    await gmail('/messages/batchModify', {
      method: 'POST',
      body: { ids: chunk, addLabelIds: ['TRASH'] },
      cost: 50,
      signal,
    });
    onProgress?.(Math.min(i + 1000, ids.length));
  }
}
