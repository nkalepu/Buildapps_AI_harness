import { getToken, signOut } from '../core/auth.js';
import { getProfile, setThrottleListener } from '../core/gmail.js';
import { scan } from '../core/scanner.js';
import { unsubscribeMany } from '../core/unsubscriber.js';
import { findEmailIds, trashIds } from '../core/cleaner.js';
import { loadState, saveState, mergeScan, emptyState } from '../core/storage.js';
import { DAY, fmt, timeAgo } from '../core/util.js';
import { askJson, PROVIDERS, currentModel } from '../core/llm.js';
import { TRIAGE_SCHEMA, TRIAGE_SYSTEM, describeSender } from '../core/schema.js';

const app = document.getElementById('app');

// If Gmail asks us to slow down, say so instead of looking frozen.
setThrottleListener((seconds) => {
  const text = `Gmail asked ShrinkBox to slow down. Resuming in about ${seconds}s…`;
  const scanText = document.getElementById('scan-text');
  if (scanText) scanText.textContent = text;
  else setBusyText(text);
});

let state = emptyState();
const ui = {
  tab: 'subscribed', // 'subscribed' | 'left'
  selected: new Set(),
  query: '',
  busy: null, // { text, cancel? }
  message: null, // { kind, text, action? }
  refocusSearch: false,
  ai: new Map(), // sender email -> { text, final } for the inline AI check
};

/* ---------- tiny DOM helper (builds elements safely, never parses HTML) ---------- */

function h(tag, props, ...kids) {
  const el = document.createElement(tag);
  for (const [key, value] of Object.entries(props || {})) {
    if (value == null || value === false) continue;
    if (key === 'class') el.className = value;
    else if (key.startsWith('on')) el.addEventListener(key.slice(2).toLowerCase(), value);
    else if (key === 'checked' || key === 'disabled' || key === 'value') el[key] = value;
    else el.setAttribute(key, value === true ? '' : value);
  }
  for (const kid of kids.flat()) {
    if (kid == null || kid === false) continue;
    el.append(kid.nodeType ? kid : document.createTextNode(String(kid)));
  }
  return el;
}

const mount = (...nodes) => app.replaceChildren(...nodes);
const plural = (n, one, many) => (n === 1 ? one : many);
const sum = (list, key) => list.reduce((total, item) => total + (item[key] || 0), 0);
const openTab = (url) => chrome.tabs.create({ url });

/* ---------- shared pieces ---------- */

function header(withMenu) {
  return h(
    'header',
    { class: 'top' },
    h('div', { class: 'brand' }, h('span', { class: 'logo', 'aria-hidden': 'true' }), h('span', { class: 'brand-name' }, 'ShrinkBox')),
    withMenu &&
      h(
        'div',
        { class: 'top-actions' },
        state.account && h('span', { class: 'acct', title: state.account }, state.account),
        h('button', { class: 'link', onClick: () => openTab(chrome.runtime.getURL('ai/index.html')) }, 'AI triage'),
        h('button', { class: 'link', onClick: startScan, disabled: !!ui.busy }, 'Rescan'),
        h('button', { class: 'link', onClick: doSignOut, disabled: !!ui.busy }, 'Sign out')
      )
  );
}

function confirmDialog({ title, body, confirmLabel, danger }) {
  return new Promise((resolve) => {
    const dlg = h(
      'dialog',
      { class: 'dlg' },
      h(
        'form',
        { method: 'dialog' },
        h('h2', null, title),
        h('p', null, body),
        h(
          'div',
          { class: 'dlg-actions' },
          h('button', { class: 'btn', value: 'cancel' }, 'Cancel'),
          h('button', { class: 'btn ' + (danger ? 'btn-danger' : 'btn-primary'), value: 'ok' }, confirmLabel)
        )
      )
    );
    dlg.addEventListener('close', () => {
      resolve(dlg.returnValue === 'ok');
      dlg.remove();
    });
    document.body.append(dlg);
    dlg.showModal();
  });
}

/* ---------- screens ---------- */

const clientIdMissing = () =>
  (chrome.runtime.getManifest().oauth2?.client_id || '').startsWith('YOUR_CLIENT_ID');

function viewSetup() {
  mount(
    header(false),
    h(
      'main',
      { class: 'center' },
      h('h1', null, 'One setup step left'),
      h('p', { class: 'lede' }, 'ShrinkBox needs a Google OAuth client ID before it can connect to Gmail.'),
      h(
        'ol',
        { class: 'steps' },
        h('li', null, 'Create an OAuth client ID in Google Cloud (type: Chrome extension).'),
        h('li', null, 'Paste it into ', h('code', null, 'manifest.json'), ' as ', h('code', null, 'oauth2.client_id'), '.'),
        h('li', null, 'Reload the extension on ', h('code', null, 'chrome://extensions'), '.')
      ),
      h('p', { class: 'fine' }, 'The README in the extension folder walks through each step.')
    )
  );
}

function viewWelcome() {
  mount(
    header(false),
    h(
      'main',
      { class: 'center' },
      h('h1', null, 'Fewer emails in one pass'),
      h(
        'p',
        { class: 'lede' },
        'ShrinkBox finds the newsletters and promotions in your Gmail, unsubscribes you from the ones you pick, and clears out their old emails.'
      ),
      h('button', { class: 'btn btn-primary btn-lg', onClick: connect }, 'Connect Gmail'),
      h(
        'p',
        { class: 'fine' },
        'Everything runs in this browser. ShrinkBox reads only sender names, dates and unsubscribe headers, never the text of your emails, and nothing is sent to us.'
      )
    )
  );
}

function viewError(err, retry) {
  mount(
    header(false),
    h(
      'main',
      { class: 'center' },
      h('h1', null, 'Something went wrong'),
      h('p', { class: 'lede' }, err?.message || String(err)),
      h('button', { class: 'btn btn-primary', onClick: retry || boot }, 'Try again')
    )
  );
}

let scanController = null;

function viewScanning() {
  mount(
    header(false),
    h(
      'main',
      { class: 'center' },
      h('h1', null, 'Scanning your inbox'),
      h('p', { class: 'lede', id: 'scan-text' }, 'Finding subscription emails…'),
      h('div', { class: 'track indeterminate', id: 'scan-track' }, h('div', { class: 'fill', id: 'scan-fill' })),
      h('p', { class: 'fine' }, 'Large inboxes can take a few minutes because Gmail limits how fast we can read. You can leave this panel open while you work.'),
      h('button', { class: 'link', onClick: () => scanController?.abort() }, 'Cancel')
    )
  );
}

function updateScanProgress({ phase, done, total }) {
  const text = document.getElementById('scan-text');
  const track = document.getElementById('scan-track');
  const fill = document.getElementById('scan-fill');
  if (!text) return;
  if (phase === 'listing') {
    text.textContent = `Finding subscription emails… ${fmt(done)}`;
  } else {
    track.classList.remove('indeterminate');
    fill.style.width = `${Math.round((done / total) * 100)}%`;
    text.textContent = `Checking senders… ${fmt(done)} of ${fmt(total)} emails`;
  }
}

/* ---------- main screen ---------- */

const isSelectable = (s) =>
  ui.tab === 'subscribed' ? s.status === 'active' || s.status === 'failed' : !s.cleaned && s.count > 0;

function viewMain() {
  const prevScroll = document.querySelector('.list')?.scrollTop || 0;

  const all = Object.values(state.senders);
  const subscribed = all.filter((s) => s.status !== 'unsubscribed');
  const left = all.filter((s) => s.status === 'unsubscribed');
  const inTab = ui.tab === 'subscribed' ? subscribed : left;

  const q = ui.query.trim().toLowerCase();
  const rows = inTab
    .filter((s) => !q || s.email.includes(q) || (s.name || '').toLowerCase().includes(q))
    .sort((a, b) => b.count - a.count || a.email.localeCompare(b.email));
  const selectable = rows.filter(isSelectable);

  mount(
    header(true),
    summary(subscribed, left),
    ui.message && banner(),
    tabs(subscribed.length, left.length),
    toolbar(selectable),
    h('ul', { class: 'list' }, rows.length ? rows.map(row) : h('li', { class: 'empty' }, emptyText(all.length, q))),
    h('p', { class: 'foot' }, `Scanned ${timeAgo(state.lastScan)}. Counts cover your most recent year of subscription email.`),
    actionBar()
  );

  const list = document.querySelector('.list');
  if (list) list.scrollTop = prevScroll;
  if (ui.refocusSearch) {
    const input = document.getElementById('search');
    input?.focus();
    input?.setSelectionRange(input.value.length, input.value.length);
    ui.refocusSearch = false;
  }
}

function emptyText(totalSenders, query) {
  if (totalSenders === 0) return 'No subscriptions found in the last year. Your inbox is already quiet.';
  if (query) return 'No senders match your search.';
  return ui.tab === 'subscribed'
    ? 'All caught up. There is nothing left to unsubscribe from.'
    : 'Senders you unsubscribe from will appear here, ready for their old emails to be deleted.';
}

function summary(subscribed, left) {
  const still = sum(subscribed, 'count');
  const leftover = sum(left.filter((s) => !s.cleaned), 'count');
  const removed = state.removedTotal || 0;
  const total = still + leftover + removed || 1;
  const seg = (cls, n) => (n > 0 ? h('span', { class: cls, style: `flex-grow:${n}; flex-basis:0` }) : null);

  return h(
    'section',
    { class: 'summary' },
    h(
      'p',
      { class: 'headline' },
      h('strong', null, fmt(still)),
      ` ${plural(still, 'email', 'emails')} from ${fmt(subscribed.length)} ${plural(subscribed.length, 'subscription', 'subscriptions')}`
    ),
    h('div', { class: 'shrink', role: 'img', 'aria-label': 'Share of emails still arriving, from senders you left, and deleted' },
      seg('seg-still', still / total * 1000),
      seg('seg-left', leftover / total * 1000),
      seg('seg-gone', removed / total * 1000)
    ),
    h(
      'ul',
      { class: 'legend' },
      h('li', null, h('i', { class: 'swatch', style: 'background:var(--ink)' }), `${fmt(still)} still arriving`),
      h('li', null, h('i', { class: 'swatch', style: 'background:var(--accent)' }), `${fmt(leftover)} from senders you left`),
      h('li', null, h('i', { class: 'swatch gone' }), `${fmt(removed)} deleted`)
    )
  );
}

function banner() {
  const { kind, text, action } = ui.message;
  return h(
    'div',
    { class: `banner banner-${kind}`, role: 'status' },
    h('span', null, text),
    action && h('button', { class: 'link', onClick: action.fn }, action.label),
    h('button', { class: 'link', onClick: () => { ui.message = null; viewMain(); } }, 'Dismiss')
  );
}

function tabs(nSubscribed, nLeft) {
  const tab = (id, label) =>
    h(
      'button',
      {
        class: 'tab',
        role: 'tab',
        'aria-selected': String(ui.tab === id),
        onClick: () => {
          if (ui.busy || ui.tab === id) return;
          ui.tab = id;
          ui.selected.clear();
          ui.query = '';
          viewMain();
        },
      },
      label
    );
  return h('div', { class: 'tabs', role: 'tablist' }, tab('subscribed', `Subscribed (${fmt(nSubscribed)})`), tab('left', `Unsubscribed (${fmt(nLeft)})`));
}

function toolbar(selectable) {
  const allSelected = selectable.length > 0 && selectable.every((s) => ui.selected.has(s.email));
  const someSelected = selectable.some((s) => ui.selected.has(s.email));
  const selectAll = h('input', {
    type: 'checkbox',
    checked: allSelected,
    disabled: !selectable.length || !!ui.busy,
    onChange: (e) => {
      for (const s of selectable) e.target.checked ? ui.selected.add(s.email) : ui.selected.delete(s.email);
      viewMain();
    },
  });
  selectAll.indeterminate = !allSelected && someSelected;

  return h(
    'div',
    { class: 'toolbar' },
    h('label', null, selectAll, 'Select all'),
    h('input', {
      id: 'search',
      class: 'search',
      type: 'search',
      placeholder: 'Search senders',
      'aria-label': 'Search senders',
      value: ui.query,
      onInput: (e) => {
        ui.query = e.target.value;
        ui.refocusSearch = true;
        viewMain();
      },
    })
  );
}

function row(s) {
  const selectable = isSelectable(s);
  const quiet = ui.tab === 'subscribed' && s.status === 'active' && Date.now() - s.lastDate > 60 * DAY;
  const chips = [];

  if (s.status === 'manual') chips.push(h('span', { class: 'chip chip-warn', title: s.note }, 'Needs your click'));
  if (s.status === 'failed') chips.push(h('span', { class: 'chip chip-bad', title: s.note }, "Couldn't unsubscribe"));
  if (quiet) chips.push(h('span', { class: 'chip', title: 'No email from this sender in over 2 months. You may have already unsubscribed.' }, 'Quiet for 2+ months'));
  if (s.status === 'unsubscribed') chips.push(h('span', { class: 'chip chip-ok' }, s.cleaned ? 'Emails deleted' : 'Unsubscribed'));
  if (s.stillSending) chips.push(h('span', { class: 'chip chip-warn', title: 'This sender emailed you after you unsubscribed.' }, 'Still sending'));

  if (s.status === 'manual') {
    chips.push(
      h('button', { class: 'btn btn-sm', onClick: () => openTab(s.manualUrl) }, 'Open link'),
      h('button', { class: 'btn btn-sm', onClick: () => patchSenders([s.email], { status: 'unsubscribed', unsubscribedAt: Date.now(), note: '' }) }, 'Mark done')
    );
  }

  const ai = ui.ai.get(s.email);
  if (!ai) chips.push(h('button', { class: 'btn btn-sm', title: 'Ask the AI model whether this sender is safe to bulk delete', onClick: () => aiCheck(s) }, 'AI check'));

  return h(
    'li',
    { class: 'row' + (ui.selected.has(s.email) ? ' is-selected' : '') },
    h('input', {
      type: 'checkbox',
      'aria-label': `Select ${s.name || s.email}`,
      checked: ui.selected.has(s.email),
      disabled: !selectable || !!ui.busy,
      onChange: (e) => {
        e.target.checked ? ui.selected.add(s.email) : ui.selected.delete(s.email);
        viewMain();
      },
    }),
    h('div', { class: 'who' }, h('div', { class: 'name', title: s.name || s.email }, s.name || s.email), s.name && h('div', { class: 'addr', title: s.email }, s.email)),
    h('div', { class: 'meta' }, h('div', { class: 'cnt' }, `${fmt(s.count)} ${plural(s.count, 'email', 'emails')}`), h('div', { class: 'last' }, `Last ${timeAgo(s.lastDate)}`)),
    chips.length > 0 && h('div', { class: 'status' }, chips),
    ai && h('div', { class: 'ai-out' + (ai.error ? ' ai-bad' : ''), 'data-ai': s.email, 'aria-live': 'polite' }, ai.final || previewTriage(ai.text))
  );
}

// Turns the half-written JSON reply into readable text, e.g. "promotion: safe to bulk delete. Sale em…".
// Fields are picked out as they complete, so the sentence grows while the model is still writing.
function previewTriage(text) {
  const cat = /"category"\s*:\s*"([a-z_]+)"/.exec(text)?.[1];
  const safe = /"safe_to_bulk_delete"\s*:\s*(true|false)/.exec(text)?.[1];
  let reason = /"reason"\s*:\s*"((?:[^"\\]|\\.)*)/.exec(text)?.[1];
  if (reason) {
    try { reason = JSON.parse(`"${reason.replace(/\\$/, '')}"`); } catch {}
  }
  const head = [cat, safe && (safe === 'true' ? 'safe to bulk delete' : 'keep, do not bulk delete')].filter(Boolean).join(': ');
  return [head, reason].filter(Boolean).join('. ') || 'Thinking…';
}

// Streams the model's reply into the row while it arrives. Only the one row's text is updated,
// so the list does not re-render (and lose scroll or selection) on every chunk.
async function aiCheck(s) {
  const { aiSettings: stored } = await chrome.storage.local.get('aiSettings');
  const aiSettings = stored && { ...stored, model: currentModel(stored.provider, stored.model) };
  const needsKey = !aiSettings || (PROVIDERS[aiSettings.provider]?.needsKey && !aiSettings.apiKey);
  if (needsKey) {
    openTab(chrome.runtime.getURL('ai/index.html'));
    return;
  }
  const entry = { text: '', final: null, error: false };
  ui.ai.set(s.email, entry);
  viewMain();
  const out = () => app.querySelector(`[data-ai="${CSS.escape(s.email)}"]`);
  try {
    const r = await askJson({
      ...aiSettings,
      system: TRIAGE_SYSTEM,
      prompt: describeSender({ ...s, daysSinceLast: Math.floor((Date.now() - s.lastDate) / DAY) }),
      schema: TRIAGE_SCHEMA,
      onDelta: (text, attempt) => {
        // A retry starts a fresh reply, so drop the rejected one.
        if (attempt !== entry.attempt) {
          entry.attempt = attempt;
          entry.text = '';
        }
        entry.text += text;
        const el = out();
        if (el) el.textContent = previewTriage(entry.text);
      },
    });
    if (r.ok) {
      const v = r.value;
      entry.final = `${v.category}: ${v.safe_to_bulk_delete ? 'safe to bulk delete' : 'keep, do not bulk delete'} (${Math.round(v.confidence * 100)}%). ${v.reason}`;
    } else {
      entry.error = true;
      entry.final = 'The model did not return a valid answer. Nothing was changed.';
    }
  } catch (err) {
    entry.error = true;
    entry.final = `AI check failed: ${err.message}`;
  }
  const el = out();
  if (el) {
    el.textContent = entry.final;
    el.classList.toggle('ai-bad', entry.error);
  }
}

function actionBar() {
  if (ui.busy) {
    return h(
      'div',
      { class: 'bar busy' },
      h('i', { class: 'spinner' }),
      h('span', { id: 'busy-text' }, ui.busy.text),
      ui.busy.cancel && h('button', { class: 'link', onClick: ui.busy.cancel }, 'Cancel')
    );
  }
  const n = ui.selected.size;
  if (!n) return null;

  if (ui.tab === 'subscribed') {
    return h(
      'div',
      { class: 'bar' },
      h('span', { class: 'bar-count' }, `${fmt(n)} selected`),
      h('button', { class: 'btn', title: 'Move these to the Unsubscribed tab without contacting the senders', onClick: markAlreadyDone }, 'Already unsubscribed'),
      h('button', { class: 'btn btn-primary', onClick: doUnsubscribe }, `Unsubscribe from ${fmt(n)}`)
    );
  }
  return h(
    'div',
    { class: 'bar' },
    h('span', { class: 'bar-count' }, `${fmt(n)} selected`),
    h('button', { class: 'btn btn-danger', onClick: doDelete }, `Delete emails from ${fmt(n)}`)
  );
}

function setBusyText(text) {
  if (ui.busy) ui.busy.text = text;
  const el = document.getElementById('busy-text');
  if (el) el.textContent = text;
}

/* ---------- actions ---------- */

async function patchSenders(emails, patch) {
  for (const email of emails) Object.assign(state.senders[email], patch);
  await saveState(state);
  viewMain();
}

async function markAlreadyDone() {
  const emails = [...ui.selected];
  ui.selected.clear();
  ui.message = {
    kind: 'ok',
    text: `Moved ${fmt(emails.length)} ${plural(emails.length, 'sender', 'senders')} to Unsubscribed. You can now delete their old emails.`,
  };
  await patchSenders(emails, { status: 'unsubscribed', unsubscribedAt: Date.now(), note: 'Marked by you', stillSending: false });
}

async function doUnsubscribe() {
  const records = [...ui.selected].map((email) => state.senders[email]);
  const total = records.length;
  const counts = { unsubscribed: 0, manual: 0, failed: 0 };
  let done = 0;

  ui.message = null;
  ui.busy = { text: `Unsubscribing 0 of ${fmt(total)}…` };
  viewMain();

  try {
    await unsubscribeMany(records, (rec, patch) => {
      Object.assign(state.senders[rec.email], patch);
      counts[patch.status]++;
      done++;
      setBusyText(`Unsubscribing ${fmt(done)} of ${fmt(total)}…`);
    });
  } catch (err) {
    ui.message = { kind: 'error', text: err.message };
  }

  await saveState(state);
  ui.busy = null;
  ui.selected.clear();

  if (!ui.message) {
    const parts = [];
    if (counts.unsubscribed) parts.push(`${fmt(counts.unsubscribed)} unsubscribed`);
    if (counts.manual) parts.push(`${fmt(counts.manual)} need one more click from you`);
    if (counts.failed) parts.push(`${fmt(counts.failed)} couldn't be unsubscribed`);
    ui.message = {
      kind: counts.manual || counts.failed ? 'warn' : 'ok',
      text: `${parts.join(', ')}.`,
    };
  }
  viewMain();
}

async function doDelete() {
  const records = [...ui.selected].map((email) => state.senders[email]);
  const controller = new AbortController();
  ui.message = null;
  ui.busy = { text: 'Counting emails…', cancel: () => controller.abort() };
  viewMain();

  const plan = [];
  let total = 0;
  try {
    for (const rec of records) {
      const ids = await findEmailIds(rec.email, {
        signal: controller.signal,
        onProgress: (n) => setBusyText(`Counting emails… ${fmt(total + n)} found`),
      });
      plan.push({ rec, ids });
      total += ids.length;
    }
  } catch (err) {
    ui.busy = null;
    if (err.name !== 'AbortError') ui.message = { kind: 'error', text: err.message };
    viewMain();
    return;
  }

  ui.busy = null;

  if (total === 0) {
    for (const { rec } of plan) Object.assign(state.senders[rec.email], { count: 0, cleaned: true });
    await saveState(state);
    ui.selected.clear();
    ui.message = { kind: 'ok', text: 'No emails from those senders were left to delete.' };
    viewMain();
    return;
  }

  const confirmed = await confirmDialog({
    title: `Move ${fmt(total)} ${plural(total, 'email', 'emails')} to Trash?`,
    body: `This covers every email from ${fmt(records.length)} ${plural(records.length, 'sender', 'senders')}, not only their newsletters. Gmail keeps them in Trash for 30 days, so you can still restore them.`,
    confirmLabel: 'Move to Trash',
    danger: true,
  });
  if (!confirmed) {
    viewMain();
    return;
  }

  const allIds = plan.flatMap((p) => p.ids);
  ui.busy = { text: `Moving 0 of ${fmt(total)} to Trash…` };
  viewMain();

  try {
    await trashIds(allIds, { onProgress: (n) => setBusyText(`Moving ${fmt(n)} of ${fmt(total)} to Trash…`) });
    for (const { rec } of plan) Object.assign(state.senders[rec.email], { count: 0, cleaned: true, stillSending: false });
    state.removedTotal = (state.removedTotal || 0) + total;
    ui.message = {
      kind: 'ok',
      text: `Moved ${fmt(total)} ${plural(total, 'email', 'emails')} to Trash.`,
      action: { label: 'Open Trash', fn: () => openTab('https://mail.google.com/mail/#trash') },
    };
  } catch (err) {
    ui.message = { kind: 'error', text: `${err.message} Some emails may have been moved. Rescan to see the current counts.` };
  }

  await saveState(state);
  ui.busy = null;
  ui.selected.clear();
  viewMain();
}

/* ---------- start-up, scanning, sign-in ---------- */

async function startScan() {
  ui.message = null;
  ui.selected.clear();
  ui.query = '';
  scanController = new AbortController();
  viewScanning();
  try {
    const found = await scan({ signal: scanController.signal, onProgress: updateScanProgress });
    state.senders = mergeScan(state.senders, found);
    state.lastScan = Date.now();
    await saveState(state);
    viewMain();
  } catch (err) {
    if (err.name === 'AbortError') {
      Object.keys(state.senders).length ? viewMain() : viewWelcome();
    } else {
      viewError(err, startScan);
    }
  }
}

async function connect() {
  try {
    await getToken(true);
  } catch (err) {
    viewError(new Error(err?.message || 'Sign-in was cancelled.'), viewWelcome);
    return;
  }
  boot();
}

async function doSignOut() {
  await signOut();
  state = emptyState();
  await saveState(state);
  viewWelcome();
}

async function boot() {
  state = await loadState();
  if (clientIdMissing()) return viewSetup();

  const token = await getToken(false).catch(() => null);
  if (!token) return viewWelcome();

  try {
    const profile = await getProfile();
    if (state.account && state.account !== profile.emailAddress) {
      state = emptyState(); // a different Google account signed in
    }
    state.account = profile.emailAddress;
    await saveState(state);
  } catch (err) {
    return viewError(err, boot);
  }

  Object.keys(state.senders).length ? viewMain() : startScan();
}

boot();
