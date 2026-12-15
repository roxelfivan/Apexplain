/**
 * MiniMax Chat Completions (OpenAI-compatible), same wire format as apeditor.
 * Message content may be a string or OpenAI multimodal parts
 * (`[{ type:"text", text }, { type:"image_url", image_url:{ url, detail } }]`).
 *
 * Prefers SSE streaming so Autogenerate can show thinking / draft progress live.
 *
 * Transport: api.minimax.io sits behind Akamai. Node undici defaults to HTTP/2, which
 * on this edge has produced HeadersTimeoutError / mid-SSE ECONNRESET in the wild.
 * Force HTTP/1.1 with longer connect/body timeouts for MiniMax only.
 */
import { Agent, fetch as undiciFetch } from 'undici';
import { ApexError } from '../errors.js';
import { getLlmProvider } from './config.js';

/** Models that accept image_url / video_url content parts. */
export const MINIMAX_VISION_MODELS = ['MiniMax-M3', 'MiniMax-M3.1-Flash'];
export const MINIMAX_VISION_DEFAULT = 'MiniMax-M3';

/** Dedicated dispatcher — do not setGlobalDispatcher (keep other fetches on Node defaults). */
const minimaxDispatcher = new Agent({
  allowH2: false,
  connectTimeout: 60_000,
  headersTimeout: 600_000,
  bodyTimeout: 600_000,
  keepAliveTimeout: 30_000,
  keepAliveMaxTimeout: 60_000,
});

function minimaxFetch(url, init = {}) {
  return undiciFetch(url, { ...init, dispatcher: minimaxDispatcher });
}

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

/** Network blips to api.minimax.io (ConnectTimeout / ECONNRESET / ETIMEDOUT / terminated). */
function isTransientNetworkError(e) {
  if (!e) return false;
  if (e.name === 'AbortError') return false;
  const msg = `${e.message || ''} ${e.cause?.message || ''} ${e.cause?.code || ''} ${e.cause?.name || ''}`;
  return /fetch failed|terminated|ECONNRESET|ETIMEDOUT|ECONNREFUSED|ConnectTimeout|HeadersTimeout|UND_ERR_|other side closed|network|socket/i.test(
    msg,
  );
}

function networkDetail(e) {
  const cause = e?.cause?.message || e?.cause?.code || e?.cause?.name;
  if (cause) return `${e.message} (${cause})`;
  return String(e?.message || e);
}

/** Permanent API errors — do not pretend stream failed and retry the same bad request. */
function isPermanentHttpError(e) {
  if (!e || e.code !== 'llm_http') return false;
  const m = String(e.message || '');
  const status = Number((m.match(/Minimax (\d{3}):/) || [])[1]);
  return status >= 400 && status < 500 && status !== 408 && status !== 429;
}

function sleep(ms, signal) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(Object.assign(new Error('Aborted'), { name: 'AbortError' }));
      return;
    }
    const t = setTimeout(resolve, ms);
    const onAbort = () => {
      clearTimeout(t);
      reject(Object.assign(new Error('Aborted'), { name: 'AbortError' }));
    };
    signal?.addEventListener?.('abort', onAbort, { once: true });
  });
}

async function withNetworkRetries(fn, { log, signal, label = 'request', attempts = 3 } = {}) {
  let last;
  for (let i = 0; i < attempts; i++) {
    try {
      return await fn();
    } catch (e) {
      last = e;
      if (e?.name === 'AbortError') throw e;
      if (!isTransientNetworkError(e) || i === attempts - 1) throw e;
      const wait = 800 * 2 ** i;
      // #region agent log
      fetch('http://127.0.0.1:7828/ingest/496e816c-7e9c-4fe8-83b4-14ac50c2e5f0',{method:'POST',headers:{'Content-Type':'application/json','X-Debug-Session-Id':'d763c3'},body:JSON.stringify({sessionId:'d763c3',runId:'post-fix',hypothesisId:'F',location:'minimax.js:withNetworkRetries',message:'transient network; retrying',data:{label,attempt:i+1,wait,msg:networkDetail(e).slice(0,200)},timestamp:Date.now()})}).catch(()=>{});
      // #endregion
      log(`llm: ${label} network blip (${networkDetail(e)}); retry ${i + 2}/${attempts} in ${wait}ms`);
      await sleep(wait, signal);
    }
  }
  throw last;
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
  // #region agent log
  fetch('http://127.0.0.1:7828/ingest/496e816c-7e9c-4fe8-83b4-14ac50c2e5f0',{method:'POST',headers:{'Content-Type':'application/json','X-Debug-Session-Id':'d763c3'},body:JSON.stringify({sessionId:'d763c3',runId:'pre-fix',hypothesisId:'C',location:'minimax.js:readChatCompletionSse',message:'sse finished',data:{contentLen:(content||'').length,reasoningLen:(reasoning||'').length,aborted:!!signal?.aborted},timestamp:Date.now()})}).catch(()=>{});
  // #endregion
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
  // Cloud API: omit max_tokens unless the caller passed an explicit positive budget
  // (e.g. short vision tagging). Autogenerate passes null so MiniMax uses its model default.
  const rawBudget = Number(maxTokens);
  const tokens =
    Number.isFinite(rawBudget) && rawBudget > 0 ? Math.max(1, Math.round(rawBudget)) : null;
  log(
    `llm: MiniMax ${model} (${tokens == null ? 'max_tokens=default' : `max_tokens=${tokens}`}${
      stream ? ', stream' : ''
    })`,
  );
  // #region agent log
  fetch('http://127.0.0.1:7828/ingest/496e816c-7e9c-4fe8-83b4-14ac50c2e5f0',{method:'POST',headers:{'Content-Type':'application/json','X-Debug-Session-Id':'d763c3'},body:JSON.stringify({sessionId:'d763c3',runId:'post-fix',hypothesisId:'G',location:'minimax.js:completeMinimaxOnce:budget',message:'max_tokens decision',data:{model,stream:!!stream,rawMaxTokens:maxTokens??null,sentMaxTokens:tokens},timestamp:Date.now()})}).catch(()=>{});
  // #endregion
  const body = {
    model,
    messages,
    temperature: 0.4,
    stream: !!stream,
  };
  if (tokens != null) body.max_tokens = tokens;
  let res;
  try {
    // #region agent log
    fetch('http://127.0.0.1:7828/ingest/496e816c-7e9c-4fe8-83b4-14ac50c2e5f0',{method:'POST',headers:{'Content-Type':'application/json','X-Debug-Session-Id':'d763c3'},body:JSON.stringify({sessionId:'d763c3',runId:'post-fix',hypothesisId:'H',location:'minimax.js:completeMinimaxOnce:transport',message:'minimax fetch via HTTP/1.1 agent',data:{stream:!!stream,allowH2:false,connectTimeoutMs:60000},timestamp:Date.now()})}).catch(()=>{});
    // #endregion
    res = await minimaxFetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${key}`,
        ...(stream ? { Accept: 'text/event-stream' } : {}),
      },
      body: JSON.stringify(body),
      // Overall ceiling for Autogenerate (thinking + long JSON). Transport timeouts are longer.
      signal: signal || AbortSignal.timeout(600_000),
    });
  } catch (e) {
    // #region agent log
      fetch('http://127.0.0.1:7828/ingest/496e816c-7e9c-4fe8-83b4-14ac50c2e5f0',{method:'POST',headers:{'Content-Type':'application/json','X-Debug-Session-Id':'d763c3'},body:JSON.stringify({sessionId:'d763c3',runId:'post-fix',hypothesisId:'A',location:'minimax.js:completeMinimaxOnce:fetchCatch',message:'fetch threw before response',data:{stream:!!stream,name:e?.name,msg:String(e?.message||'').slice(0,200),causeName:e?.cause?.name||null,causeMsg:String(e?.cause?.message||'').slice(0,200),aborted:!!signal?.aborted},timestamp:Date.now()})}).catch(()=>{});
    // #endregion
    if (e?.name === 'AbortError') throw e;
    const detail = networkDetail(e);
    const err = new ApexError(`Minimax request failed: ${detail}`, {
      code: 'llm_http',
      path: 'settings/apiEndpoint',
      rule: 'fetch',
      hint: isTransientNetworkError(e)
        ? 'Network to api.minimax.io timed out or reset (Akamai edge). Check VPN/firewall and try again.'
        : undefined,
    });
    err.cause = e;
    throw err;
  }

  if (stream) {
    // #region agent log
    fetch('http://127.0.0.1:7828/ingest/496e816c-7e9c-4fe8-83b4-14ac50c2e5f0',{method:'POST',headers:{'Content-Type':'application/json','X-Debug-Session-Id':'d763c3'},body:JSON.stringify({sessionId:'d763c3',runId:'pre-fix',hypothesisId:'B',location:'minimax.js:completeMinimaxOnce:stream',message:'stream response headers',data:{ok:res.ok,status:res.status,contentType:String(res.headers?.get?.('content-type')||''),hasBody:!!res.body},timestamp:Date.now()})}).catch(()=>{});
    // #endregion
    if (!res.ok) {
      const raw = await res.text();
      let msg = raw.slice(0, 240);
      try {
        const data = raw ? JSON.parse(raw) : {};
        msg = data?.error?.message || data?.message || msg;
      } catch {
        /* keep */
      }
      // #region agent log
      fetch('http://127.0.0.1:7828/ingest/496e816c-7e9c-4fe8-83b4-14ac50c2e5f0',{method:'POST',headers:{'Content-Type':'application/json','X-Debug-Session-Id':'d763c3'},body:JSON.stringify({sessionId:'d763c3',runId:'pre-fix',hypothesisId:'B',location:'minimax.js:completeMinimaxOnce:streamHttpError',message:'stream HTTP not ok',data:{status:res.status,msg:String(msg).slice(0,200)},timestamp:Date.now()})}).catch(()=>{});
      // #endregion
      throw new ApexError(`Minimax ${res.status}: ${msg}`, {
        code: 'llm_http',
        path: 'settings/apiKey',
        rule: 'http',
        hint: res.status === 401 ? 'Check the API key in Settings.' : undefined,
      });
    }
    let content;
    let reasoning;
    try {
      ({ content, reasoning } = await readChatCompletionSse(res, { onDelta, signal }));
    } catch (e) {
      // #region agent log
      fetch('http://127.0.0.1:7828/ingest/496e816c-7e9c-4fe8-83b4-14ac50c2e5f0',{method:'POST',headers:{'Content-Type':'application/json','X-Debug-Session-Id':'d763c3'},body:JSON.stringify({sessionId:'d763c3',runId:'pre-fix',hypothesisId:'A',location:'minimax.js:completeMinimaxOnce:sseCatch',message:'SSE read threw',data:{name:e?.name,msg:String(e?.message||'').slice(0,200),causeName:e?.cause?.name||null,causeMsg:String(e?.cause?.message||'').slice(0,200),causeCode:e?.cause?.code||null,aborted:!!signal?.aborted},timestamp:Date.now()})}).catch(()=>{});
      // #endregion
      throw e;
    }
    // #region agent log
    fetch('http://127.0.0.1:7828/ingest/496e816c-7e9c-4fe8-83b4-14ac50c2e5f0',{method:'POST',headers:{'Content-Type':'application/json','X-Debug-Session-Id':'d763c3'},body:JSON.stringify({sessionId:'d763c3',runId:'pre-fix',hypothesisId:'C',location:'minimax.js:completeMinimaxOnce:streamReturn',message:'stream path returning',data:{contentLen:String(content||'').length,reasoningLen:String(reasoning||'').length},timestamp:Date.now()})}).catch(()=>{});
    // #endregion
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
      const text = await withNetworkRetries(
        () =>
          completeMinimaxOnce(messages, settings, {
            log,
            signal,
            maxTokens,
            model,
            stream: true,
            onDelta,
          }),
        { log, signal, label: 'stream', attempts: 2 },
      );
      if (typeof text === 'string' && text.trim()) {
        // #region agent log
        fetch('http://127.0.0.1:7828/ingest/496e816c-7e9c-4fe8-83b4-14ac50c2e5f0',{method:'POST',headers:{'Content-Type':'application/json','X-Debug-Session-Id':'d763c3'},body:JSON.stringify({sessionId:'d763c3',runId:'post-fix',hypothesisId:'C',location:'minimax.js:completeMinimax:streamOk',message:'stream succeeded',data:{len:text.trim().length},timestamp:Date.now()})}).catch(()=>{});
        // #endregion
        return text;
      }
      // #region agent log
      fetch('http://127.0.0.1:7828/ingest/496e816c-7e9c-4fe8-83b4-14ac50c2e5f0',{method:'POST',headers:{'Content-Type':'application/json','X-Debug-Session-Id':'d763c3'},body:JSON.stringify({sessionId:'d763c3',runId:'post-fix',hypothesisId:'C',location:'minimax.js:completeMinimax:streamEmpty',message:'stream returned empty; falling back',data:{type:typeof text,len:String(text||'').length},timestamp:Date.now()})}).catch(()=>{});
      // #endregion
    } catch (e) {
      // #region agent log
      fetch('http://127.0.0.1:7828/ingest/496e816c-7e9c-4fe8-83b4-14ac50c2e5f0',{method:'POST',headers:{'Content-Type':'application/json','X-Debug-Session-Id':'d763c3'},body:JSON.stringify({sessionId:'d763c3',runId:'post-fix',hypothesisId:'A',location:'minimax.js:completeMinimax:streamFail',message:'stream failed',data:{name:e?.name,msg:String(e?.message||'').slice(0,240),code:e?.code||null,permanent:isPermanentHttpError(e),transient:isTransientNetworkError(e),aborted:!!signal?.aborted},timestamp:Date.now()})}).catch(()=>{});
      // #endregion
      if (e?.name === 'AbortError') throw e;
      // Bad model / auth / params — surface immediately (retrying non-stream won't help).
      if (isPermanentHttpError(e)) throw e;
      log(`llm: stream unavailable (${networkDetail(e)}); retrying without stream`);
    }
  }
  const text = await withNetworkRetries(
    () =>
      completeMinimaxOnce(messages, settings, {
        log,
        signal,
        maxTokens,
        model,
        stream: false,
        onDelta,
      }),
    { log, signal, label: 'non-stream', attempts: 3 },
  );
  // #region agent log
  fetch('http://127.0.0.1:7828/ingest/496e816c-7e9c-4fe8-83b4-14ac50c2e5f0',{method:'POST',headers:{'Content-Type':'application/json','X-Debug-Session-Id':'d763c3'},body:JSON.stringify({sessionId:'d763c3',runId:'post-fix',hypothesisId:'E',location:'minimax.js:completeMinimax:nonStreamOk',message:'non-stream completed',data:{len:String(text||'').trim().length},timestamp:Date.now()})}).catch(()=>{});
  // #endregion
  if (typeof text !== 'string' || !text.trim()) {
    throw new ApexError('Minimax returned an empty completion', {
      code: 'llm_http',
      path: 'autogenerate',
      rule: 'empty',
    });
  }
  return text;
}
