// Talks to Gemini (hosted) or Ollama (local) with streaming, and returns JSON that is checked
// against a schema. Works in the extension and in Node 18+ (the benchmark uses it too).
import { validate } from './schema.js';

export const PROVIDERS = {
  gemini: { label: 'Gemini (Google AI Studio)', defaultModel: 'gemini-3.5-flash-lite', needsKey: true },
  ollama: { label: 'Ollama (local)', defaultModel: 'qwen2.5:3b', needsKey: false, defaultUrl: 'http://localhost:11434' },
};

// Models the provider has withdrawn. Settings saved with one of these are upgraded to the default.
const RETIRED_MODELS = { gemini: ['gemini-2.5-flash'] };
export const currentModel = (provider, model) =>
  !model || RETIRED_MODELS[provider]?.includes(model) ? PROVIDERS[provider]?.defaultModel ?? model : model;

/* ---------- streaming transport ---------- */

// Yields one decoded line at a time from a streaming fetch response.
async function* lines(response, signal) {
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  try {
    while (true) {
      if (signal?.aborted) throw new DOMException('Cancelled', 'AbortError');
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      let nl;
      while ((nl = buffer.indexOf('\n')) >= 0) {
        yield buffer.slice(0, nl).replace(/\r$/, '');
        buffer = buffer.slice(nl + 1);
      }
    }
    buffer += decoder.decode();
    if (buffer.trim()) yield buffer;
  } finally {
    reader.releaseLock?.();
  }
}

async function failFromResponse(res, who) {
  let detail = '';
  try {
    const body = await res.text();
    try {
      const j = JSON.parse(body);
      detail = j.error?.message || j.error || body;
    } catch {
      detail = body;
    }
  } catch {}
  const hint =
    res.status === 403 && who === 'Ollama'
      ? ' (Ollama rejected the extension origin: start it with OLLAMA_ORIGINS=chrome-extension://*)'
      : '';
  throw new Error(`${who} returned ${res.status}: ${String(detail).slice(0, 300)}${hint}`);
}

// messages: [{ role: 'user' | 'assistant', content }]. Yields { text } chunks, then { usage }.
async function* streamGemini({ model, apiKey, system, messages, schema, signal }) {
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:streamGenerateContent?alt=sse`;
  const body = {
    systemInstruction: { parts: [{ text: system }] },
    contents: messages.map((m) => ({ role: m.role === 'assistant' ? 'model' : 'user', parts: [{ text: m.content }] })),
    generationConfig: { temperature: 0, responseMimeType: 'application/json', responseJsonSchema: schema },
  };
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-goog-api-key': apiKey },
    body: JSON.stringify(body),
    signal,
  });
  if (!res.ok) await failFromResponse(res, 'Gemini');

  let usage = null;
  for await (const line of lines(res, signal)) {
    if (!line.startsWith('data:')) continue;
    const chunk = JSON.parse(line.slice(5));
    const text = (chunk.candidates?.[0]?.content?.parts || []).filter((p) => !p.thought).map((p) => p.text || '').join('');
    if (text) yield { text };
    if (chunk.usageMetadata) usage = chunk.usageMetadata;
  }
  if (usage) {
    yield {
      usage: {
        inputTokens: usage.promptTokenCount || 0,
        // Thinking tokens are billed as output.
        outputTokens: (usage.candidatesTokenCount || 0) + (usage.thoughtsTokenCount || 0),
      },
    };
  }
}

async function* streamOllama({ model, baseUrl, system, messages, schema, signal }) {
  const res = await fetch(`${baseUrl || PROVIDERS.ollama.defaultUrl}/api/chat`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      model,
      stream: true,
      format: schema,
      options: { temperature: 0 },
      messages: [{ role: 'system', content: system }, ...messages],
    }),
    signal,
  });
  if (!res.ok) await failFromResponse(res, 'Ollama');

  for await (const line of lines(res, signal)) {
    if (!line.trim()) continue;
    const chunk = JSON.parse(line);
    if (chunk.error) throw new Error(`Ollama: ${chunk.error}`);
    if (chunk.message?.content) yield { text: chunk.message.content };
    if (chunk.done) yield { usage: { inputTokens: chunk.prompt_eval_count || 0, outputTokens: chunk.eval_count || 0 } };
  }
}

export const streamChat = (opts) => (opts.provider === 'gemini' ? streamGemini(opts) : streamOllama(opts));

/* ---------- JSON that follows a schema ---------- */

// Models sometimes wrap JSON in ```json fences or add a sentence around it.
export function parseJson(text) {
  const trimmed = text.trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '');
  try {
    return { value: JSON.parse(trimmed) };
  } catch (err) {
    return { error: `Reply is not valid JSON (${err.message})` };
  }
}

// Asks for JSON matching `schema`. Validates the reply. If it fails, sends the error back to the
// model once and tries again. Resolves with a result object; only transport failures throw.
//
//   onDelta(text, attempt)  called for every streamed chunk
//   onAttempt(info)         called after each attempt with { attempt, ok, errors }
export async function askJson({ provider, model, apiKey, baseUrl, system, prompt, schema, signal, onDelta, onAttempt }) {
  const messages = [{ role: 'user', content: prompt }];
  const started = performance.now();
  const result = { ok: false, value: null, text: '', attempts: [], inputTokens: 0, outputTokens: 0, ttftMs: null, latencyMs: 0 };

  for (let attempt = 1; attempt <= 2; attempt++) {
    let text = '';
    for await (const part of streamChat({ provider, model, apiKey, baseUrl, system, messages, schema, signal })) {
      if (part.text) {
        if (result.ttftMs == null) result.ttftMs = performance.now() - started;
        text += part.text;
        onDelta?.(part.text, attempt);
      }
      if (part.usage) {
        result.inputTokens += part.usage.inputTokens;
        result.outputTokens += part.usage.outputTokens;
      }
    }

    const parsed = parseJson(text);
    const errors = parsed.error ? [parsed.error] : validate(parsed.value, schema);
    result.text = text;
    result.attempts.push({ attempt, ok: errors.length === 0, errors, text });
    onAttempt?.({ attempt, ok: errors.length === 0, errors });

    if (errors.length === 0) {
      result.ok = true;
      result.value = parsed.value;
      break;
    }
    if (attempt === 1) {
      messages.push(
        { role: 'assistant', content: text },
        { role: 'user', content: `Your reply was rejected:\n- ${errors.join('\n- ')}\nReply again with corrected JSON only.` }
      );
    }
  }
  result.latencyMs = performance.now() - started;
  return result;
}
