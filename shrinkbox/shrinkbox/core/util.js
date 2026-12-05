export const DAY = 24 * 60 * 60 * 1000;

export const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

export const fmt = (n) => Number(n || 0).toLocaleString();

export function timeAgo(ts) {
  if (!ts) return 'never';
  const diff = Date.now() - ts;
  const min = Math.floor(diff / 60000);
  if (min < 1) return 'just now';
  if (min < 60) return `${min} min ago`;
  const hr = Math.floor(min / 60);
  if (hr < 24) return `${hr} hr ago`;
  const d = Math.floor(hr / 24);
  if (d === 1) return 'yesterday';
  if (d < 30) return `${d} days ago`;
  const mo = Math.floor(d / 30);
  if (mo < 12) return `${mo} ${mo === 1 ? 'month' : 'months'} ago`;
  const y = Math.floor(mo / 12);
  return `${y} ${y === 1 ? 'year' : 'years'} ago`;
}

// Runs fn over items with at most `limit` running at once.
export async function pool(items, limit, fn, signal) {
  let next = 0;
  let failure = null;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length && !failure) {
      if (signal?.aborted) throw new DOMException('Cancelled', 'AbortError');
      const index = next++;
      try {
        await fn(items[index], index);
      } catch (err) {
        failure = err;
        throw err;
      }
    }
  });
  await Promise.all(workers);
}
