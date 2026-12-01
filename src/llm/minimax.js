/**
 * MiniMax Chat Completions (OpenAI-compatible), same wire format as apeditor.
 * Message content may be a string or OpenAI multimodal parts
 * (`[{ type:"text", text }, { type:"image_url", image_url:{ url, detail } }]`).
 *
 * Prefers SSE streaming so Autogenerate can show thinking / draft progress live.
 */
import { ApexError } from '../errors.js';
import { getLlmProvider } from './config.js';

/** Models that accept image_url / video_url content parts. */
export const MINIMAX_VISION_MODELS = ['MiniMax-M3', 'MiniMax-M3.1-Flash'];
export const MINIMAX_VISION_DEFAULT = 'MiniMax-M3';

export function isMinimaxVisionModel(model) {
  const m = String(model || '');
  return MINIMAX_VISION_MODELS.some((id) => m === id || m.includes(id));
}

/** Prefer Settings model when it already supports vision; else MiniMax-M3. */
export function resolveMinimaxVisionModel(settingsModel) {
  if (isMinimaxVisionModel(settingsModel)) return String(settingsModel).trim();
  return MINIMAX_VISION_DEFAULT;
}

function chatUrl(endpoint) {
  const base = String(endpoint || getLlmProvider('minimax').defaultEndpoint).replace(/\/+$/, '');
  if (base.endsWith('/chat/completions')) return base;
  return `${base}/chat/completions`;
}

function completionTextFromMessage(message) {
  if (!message || typeof message !== 'object') return { content: '', reasoning: '' };
  const content = typeof message.content === 'string' ? message.content : '';
  const reasoning =
    (typeof message.reasoning_content === 'string' && message.reasoning_content) ||
    (typeof message.reasoning === 'string' && message.reasoning) ||
    (typeof message.thinking === 'string' && message.thinking) ||
    '';
  return { content, reasoning };
}

/**
 * Read OpenAI-style SSE chat.completion.chunk stream.
 * Invokes onDelta({ content, reasoning }) for each piece.
 */
async function readChatCompletionSse(res, { onDelta, signal } = {}) {
  if (!res.body || typeof res.body.getReader !== 'function') {
    throw new Error('no SSE body');
  }
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let content = '';
  let reasoning = '';
  const abort = () => {
    try {
      reader.cancel();
    } catch {
      /* ignore */
    }
  };
  if (signal) {
    if (signal.aborted) {
      abort();
      throw new DOMException('Aborted', 'AbortError');
    }
    signal.addEventListener('abort', abort, { once: true });
  }
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split(/\r?\n/);
      buffer = lines.pop() || '';
      for (const rawLine of lines) {
        const line = rawLine.trim();
        if (!line || line.startsWith(':')) continue;
        if (!line.startsWith('data:')) continue;
        const data = line.slice(5).trim();
        if (!data || data === '[DONE]') continue;
        let json;
        try {
          json = JSON.parse(data);
        } catch {
          continue;
        }
        const delta = json?.choices?.[0]?.delta || {};
        const msg = json?.choices?.[0]?.message;
        if (typeof delta.reasoning_content === 'string' && delta.reasoning_content) {
          reasoning += delta.reasoning_content;
          onDelta?.({ content: '', reasoning: delta.reasoning_content });
        }
        if (typeof delta.reasoning === 'string' && delta.reasoning) {
          reasoning += delta.reasoning;
          onDelta?.({ content: '', reasoning: delta.reasoning });
        }
        if (typeof delta.content === 'string' && delta.content) {
          content += delta.content;
          onDelta?.({ content: delta.content, reasoning: '' });
        }
        // Some servers send a full message on the last chunk.
        if (msg) {
          const full = completionTextFromMessage(msg);
          if (full.content && !content) content = full.content;
          if (full.reasoning && !reasoning) {
            reasoning = full.reasoning;
            onDelta?.({ content: '', reasoning: full.reasoning });
          }
        }
      }
    }
  } finally {
    signal?.removeEventListener?.('abort', abort);
  }
  return { content, reasoning };
}

async function completeMinimaxOnce(
  messages,
  settings,
  { log = () => {}, signal, maxTokens, model: modelOverride, stream = false, onDelta } = {},
) {
  const key = settings?.apiKey?.trim();
  if (!key) {
    throw new ApexError('Minimax API key is missing', {
      code: 'llm_config',
      path: 'settings/apiKey',
      rule: 'required',
      hint: 'Open Settings, choose Minimax, paste your API key, and Save.',
    });
  }
  const url = chatUrl(settings.apiEndpoint);
  const model =
    (typeof modelOverride === 'string' && modelOverride.trim()) ||
    settings.model ||
    getLlmProvider('minimax').defaultModel;
  const tokens = Math.max(2048, Math.min(16384, Number(maxTokens) || 4096));
  log(`llm: MiniMax ${model} (max_tokens=${tokens}${stream ? ', stream' : ''})`);
  let res;
  try {
    res = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${key}`,
        ...(stream ? { Accept: 'text/event-stream' } : {}),
      },
      body: JSON.stringify({
        model,
        messages,
        temperature: 0.4,
        max_tokens: tokens,
        stream: !!stream,
      }),
      signal: signal || AbortSignal.timeout(180000),
    });
  } catch (e) {
    if (e?.name === 'AbortError') throw e;
    throw new ApexError(`Minimax request failed: ${e.message}`, {
      code: 'llm_http',
      path: 'settings/apiEndpoint',
      rule: 'fetch',
    });
  }

  if (stream) {
    if (!res.ok) {
      const raw = await res.text();
      let msg = raw.slice(0, 240);
      try {
        const data = raw ? JSON.parse(raw) : {};
        msg = data?.error?.message || data?.message || msg;
      } catch {
        /* keep */
      }
      throw new ApexError(`Minimax ${res.status}: ${msg}`, {
        code: 'llm_http',
        path: 'settings/apiKey',
        rule: 'http',
        hint: res.status === 401 ? 'Check the API key in Settings.' : undefined,
      });
    }
    const { content, reasoning } = await readChatCompletionSse(res, { onDelta, signal });
    if (reasoning && !String(content).includes('<think') && !String(content).includes('<reasoning')) {
      // Preserve reasoning for UI extract/log when API sends a side channel.
      return reasoning.trim()
        ? `<think>\n${reasoning.trim()}\n</think>\n${content || ''}`
        : content;
    }
    return content;
  }

  const raw = await res.text();
  let data;
  try {
    data = raw ? JSON.parse(raw) : {};
  } catch {
    throw new ApexError(`Minimax returned non-JSON (${res.status})`, {
      code: 'llm_http',
      path: 'settings/apiEndpoint',
      rule: 'json',
    });
  }
  if (!res.ok) {
    const msg = data?.error?.message || data?.message || raw.slice(0, 240);
    throw new ApexError(`Minimax ${res.status}: ${msg}`, {
      code: 'llm_http',
      path: 'settings/apiKey',
      rule: 'http',
      hint: res.status === 401 ? 'Check the API key in Settings.' : undefined,
    });
  }
  const { content, reasoning } = completionTextFromMessage(data?.choices?.[0]?.message);
  if (typeof content !== 'string' || !content.trim()) {
    throw new ApexError('Minimax returned an empty completion', {
      code: 'llm_http',
      path: 'autogenerate',
      rule: 'empty',
    });
  }
  if (reasoning?.trim()) {
    onDelta?.({ content: '', reasoning });
    if (!content.includes('<think') && !content.includes('<reasoning')) {
      return `<think>\n${reasoning.trim()}\n</think>\n${content}`;
    }
  }
  return content;
}

export async function completeMinimax(
  messages,
  settings,
  { log = () => {}, signal, maxTokens, model, onDelta, stream = true } = {},
) {
  // Prefer streaming so Output can show thinking live; fall back if the endpoint rejects it.
  if (stream !== false) {
    try {
      const text = await completeMinimaxOnce(messages, settings, {
        log,
        signal,
        maxTokens,
        model,
        stream: true,
        onDelta,
      });
      if (typeof text === 'string' && text.trim()) return text;
    } catch (e) {
      if (e?.name === 'AbortError') throw e;
      log(`llm: stream unavailable (${e.message}); retrying without stream`);
    }
  }
  const text = await completeMinimaxOnce(messages, settings, {
    log,
    signal,
    maxTokens,
    model,
    stream: false,
    onDelta,
  });
  if (typeof text !== 'string' || !text.trim()) {
    throw new ApexError('Minimax returned an empty completion', {
      code: 'llm_http',
      path: 'autogenerate',
      rule: 'empty',
    });
  }
  return text;
}
