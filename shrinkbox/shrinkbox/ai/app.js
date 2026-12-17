import { askJson, PROVIDERS, currentModel } from '../core/llm.js';
import { TRIAGE_SCHEMA, TRIAGE_SYSTEM, describeSender } from '../core/schema.js';
import { loadState } from '../core/storage.js';
import { DAY } from '../core/util.js';

const $ = (id) => document.getElementById(id);
const DEFAULT_SENDER = { name: 'ShoeBarn Deals', email: 'deals@shoebarn.example', count: 340, daysSinceLast: 2 };
let controller = null;

/* ---------- settings (stored on this device only) ---------- */

async function loadSettings() {
  const { aiSettings = {} } = await chrome.storage.local.get('aiSettings');
  $('provider').replaceChildren(...Object.entries(PROVIDERS).map(([id, p]) => new Option(p.label, id)));
  $('provider').value = aiSettings.provider || 'gemini';
  $('model').value = currentModel($('provider').value, aiSettings.model);
  $('apiKey').value = aiSettings.apiKey || '';
  $('baseUrl').value = aiSettings.baseUrl || '';
  syncProviderUi();
}

const settings = () => ({
  provider: $('provider').value,
  model: $('model').value.trim(),
  apiKey: $('apiKey').value.trim(),
  baseUrl: $('baseUrl').value.trim() || undefined,
});
const saveSettings = () => chrome.storage.local.set({ aiSettings: settings() });

function syncProviderUi() {
  const p = PROVIDERS[$('provider').value];
  $('key-row').hidden = !p.needsKey;
  $('url-row').hidden = p.needsKey;
  $('provider-note').textContent = p.needsKey
    ? 'Free-tier keys are fine. The key is saved in this browser profile only. Free-tier requests may be used by Google to improve its products.'
    : 'Runs on your machine. Start Ollama with OLLAMA_ORIGINS=chrome-extension://* so it accepts this extension, and pull the model first (ollama pull <model>).';
}

$('provider').addEventListener('change', () => {
  $('model').value = PROVIDERS[$('provider').value].defaultModel;
  syncProviderUi();
  saveSettings();
});
for (const id of ['model', 'apiKey', 'baseUrl']) $(id).addEventListener('change', saveSettings);

/* ---------- sender picker ---------- */

function fillSender(s) {
  $('s-name').value = s.name;
  $('s-email').value = s.email;
  $('s-count').value = s.count;
  $('s-days').value = s.daysSinceLast;
}

async function loadSenders() {
  const { senders } = await loadState();
  const list = Object.values(senders).sort((a, b) => b.count - a.count).slice(0, 50)
    .map((s) => ({ name: s.name, email: s.email, count: s.count, daysSinceLast: Math.floor((Date.now() - s.lastDate) / DAY) }));
  const all = [{ ...DEFAULT_SENDER, label: 'Example sender' }, ...list];
  $('pick').replaceChildren(...all.map((s, i) => new Option(s.label || `${s.name || s.email} (${s.count})`, i)));
  $('pick').onchange = () => fillSender(all[$('pick').value]);
  fillSender(all[0]);
}

/* ---------- run ---------- */

const line = (cls, text) => Object.assign(document.createElement('div'), { className: cls, textContent: text });

async function run() {
  const cfg = settings();
  if (PROVIDERS[cfg.provider].needsKey && !cfg.apiKey) return showFail('Paste a Gemini API key first.');
  const sender = { name: $('s-name').value, email: $('s-email').value, count: Number($('s-count').value) || 1, daysSinceLast: Number($('s-days').value) || 0 };

  $('stream').textContent = '';
  $('attempts').replaceChildren();
  $('result').replaceChildren();
  $('stats').textContent = '';
  $('run').disabled = true;
  $('stop').disabled = false;
  controller = new AbortController();

  try {
    const r = await askJson({
      ...cfg,
      system: TRIAGE_SYSTEM,
      prompt: describeSender(sender),
      schema: TRIAGE_SCHEMA,
      signal: controller.signal,
      onDelta: (text, attempt) => {
        if (attempt === 2 && !$('stream').dataset.retry) {
          $('stream').dataset.retry = '1';
          $('stream').textContent += '\n\n--- retry ---\n';
        }
        $('stream').textContent += text;
      },
      onAttempt: ({ attempt, ok, errors }) =>
        $('attempts').append(
          line(`attempt ${ok ? 'good' : 'bad'}`, ok ? `Attempt ${attempt}: valid` : `Attempt ${attempt}: rejected. ${errors.join('; ')}${attempt === 1 ? ' Retrying once with this error.' : ''}`)
        ),
    });
    if (r.ok) {
      const v = r.value;
      $('result').append(line(`verdict ${v.safe_to_bulk_delete ? '' : 'no'}`, `${v.category}. ${v.safe_to_bulk_delete ? 'Safe to bulk delete' : 'Keep, do not bulk delete'} (confidence ${Math.round(v.confidence * 100)}%). ${v.reason}`));
    } else {
      showFail('The model did not return valid JSON after one retry. Nothing was changed.');
    }
    $('stats').textContent = `${Math.round(r.latencyMs)} ms total, first token after ${Math.round(r.ttftMs ?? 0)} ms, ${r.inputTokens} tokens in, ${r.outputTokens} out.`;
  } catch (err) {
    showFail(err.name === 'AbortError' ? 'Stopped.' : err.message);
  } finally {
    delete $('stream').dataset.retry;
    $('run').disabled = false;
    $('stop').disabled = true;
  }
}

function showFail(text) {
  $('result').replaceChildren(line('verdict fail', text));
}

$('run').addEventListener('click', run);
$('stop').addEventListener('click', () => controller?.abort());
loadSettings();
loadSenders();
