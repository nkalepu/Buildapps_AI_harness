// Usage: node bench/run.mjs gemini:gemini-3.5-flash-lite ollama:qwen2.5:3b [--out bench/results.md]
// Needs GEMINI_API_KEY for gemini models; Ollama must be running with the model pulled.
import { writeFileSync } from 'node:fs';
import { askJson } from '../core/llm.js';
import { TRIAGE_SCHEMA, TRIAGE_SYSTEM, describeSender } from '../core/schema.js';
import { TASKS } from './tasks.js';

// USD per 1M tokens (input, output). Hosted prices change: check ai.google.dev/pricing before quoting.
const PRICES = {
  'gemini-2.5-flash': [0.3, 2.5],
  'gemini-2.5-flash-lite': [0.1, 0.4],
};
const priceFor = (provider, model) => (provider === 'ollama' ? [0, 0] : PRICES[model] || null);

const args = process.argv.slice(2);
const outIdx = args.indexOf('--out');
const outFile = outIdx >= 0 ? args.splice(outIdx, 2)[1] : 'bench/results.md';
const specs = args.map((a) => {
  const i = a.indexOf(':');
  return { provider: a.slice(0, i), model: a.slice(i + 1) };
});
if (specs.length === 0) {
  console.error('Give at least one provider:model, e.g. gemini:gemini-3.5-flash-lite ollama:qwen2.5:3b');
  process.exit(1);
}

const pct = (n, d) => `${Math.round((100 * n) / d)}%`;
const median = (xs) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)];

const rows = [];
const failures = [];
for (const { provider, model } of specs) {
  const apiKey = process.env.GEMINI_API_KEY;
  if (provider === 'gemini' && !apiKey) throw new Error('Set GEMINI_API_KEY to benchmark Gemini');
  console.log(`\n== ${provider}:${model} ==`);

  // Warm-up so Ollama's model load time does not count against the first task.
  if (provider === 'ollama') {
    await askJson({ provider, model, system: TRIAGE_SYSTEM, prompt: describeSender(TASKS[0].sender), schema: TRIAGE_SCHEMA }).catch(() => {});
  }

  let success = 0, validFirst = 0, validFinal = 0, retried = 0, errored = 0, inTok = 0, outTok = 0;
  const lat = [], ttft = [];
  for (const [i, task] of TASKS.entries()) {
    let r;
    try {
      r = await askJson({ provider, model, apiKey, system: TRIAGE_SYSTEM, prompt: describeSender(task.sender), schema: TRIAGE_SCHEMA });
    } catch (err) {
      errored++;
      console.log(`  ${i + 1}. ERROR ${err.message}`);
      failures.push(`${model} #${i + 1}: ${err.message}`);
      continue;
    }
    const ok = r.ok && r.value.category === task.expect.category && r.value.safe_to_bulk_delete === task.expect.safe_to_bulk_delete;
    if (r.attempts[0].ok) validFirst++;
    if (r.attempts.length > 1) retried++;
    if (r.ok) validFinal++;
    if (ok) success++;
    else failures.push(`${model} #${i + 1} ${task.sender.name}: expected ${task.expect.category}, got ${r.ok ? r.value.category + '/' + r.value.safe_to_bulk_delete : 'INVALID ' + r.attempts.at(-1).errors[0]}`);
    inTok += r.inputTokens; outTok += r.outputTokens;
    lat.push(r.latencyMs); if (r.ttftMs != null) ttft.push(r.ttftMs);
    console.log(`  ${i + 1}. ${ok ? 'ok  ' : 'FAIL'} ${Math.round(r.latencyMs)}ms attempts=${r.attempts.length} ${task.sender.name}`);
  }
  const n = TASKS.length;
  const price = priceFor(provider, model);
  const cost = price ? (inTok * price[0] + outTok * price[1]) / 1e6 : null;
  rows.push({
    model: `${provider}:${model}`, success: pct(success, n), validFirst: pct(validFirst, n), validFinal: pct(validFinal, n),
    retried, errored, medLat: lat.length ? Math.round(median(lat)) : '-', medTtft: ttft.length ? Math.round(median(ttft)) : '-',
    tokens: `${inTok}/${outTok}`, cost: cost == null ? 'unknown price' : provider === 'ollama' ? '$0 (local)' : `$${cost.toFixed(5)}`,
    costPer1k: cost == null || provider === 'ollama' ? '-' : `$${((cost / n) * 1000).toFixed(2)}`,
  });
}

const md = [
  `Task set: ${TASKS.length} sender-triage tasks (bench/tasks.js). Success = category and safe_to_bulk_delete both correct. Run ${new Date().toISOString().slice(0, 10)}.`,
  '',
  '| Model | Success | Valid JSON, 1st try | Valid JSON, after retry | Retries used | Median latency (ms) | Median time to first token (ms) | Tokens in/out | Cost for run | Cost per 1k tasks |',
  '|---|---|---|---|---|---|---|---|---|---|',
  ...rows.map((r) => `| ${r.model} | ${r.success} | ${r.validFirst} | ${r.validFinal} | ${r.retried} | ${r.medLat} | ${r.medTtft} | ${r.tokens} | ${r.cost} | ${r.costPer1k} |`),
  '',
  ...(failures.length ? ['Misses:', ...failures.map((f) => `- ${f}`)] : []),
].join('\n');
writeFileSync(outFile, md + '\n');
console.log('\n' + md);
