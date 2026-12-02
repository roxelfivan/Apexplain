/**
 * Parse Autogenerate LLM output into script.md + scenes.json.
 */
import { hasClipart, resolveClipartName } from '../clipart.js';
import { ApexError } from '../errors.js';
import { coerceIconName, hasIcon } from '../icons.js';
import { parseScript } from '../script.js';
import { coerceImageRef, crossCheck, validateScenes } from '../scenes.js';

/** MiniMax (and similar) may wrap chain-of-thought in these tags. */
const REASONING_BLOCK_RE =
  /<(think|reasoning)\b[^>]*>([\s\S]*?)<\/\1>/gi;
const REASONING_UNCLOSED_RE = /<(think|reasoning)\b[^>]*>([\s\S]*)$/i;

/**
 * Pull model chain-of-thought out of a completion (tagged blocks).
 * Returns `{ reasoning, body }` where body is safe to JSON-parse.
 */
export function extractReasoning(text) {
  let s = String(text || '');
  const chunks = [];
  s = s.replace(REASONING_BLOCK_RE, (_, _tag, inner) => {
    const t = String(inner || '').trim();
    if (t) chunks.push(t);
    return '';
  });
  const open = REASONING_UNCLOSED_RE.exec(s);
  if (open) {
    const t = String(open[2] || '').trim();
    if (t) chunks.push(t);
    s = s.slice(0, open.index);
  }
  return {
    reasoning: chunks.join('\n\n').trim(),
    body: s.trim(),
  };
}

function stripReasoning(text) {
  return extractReasoning(text).body;
}

/** Log extracted thinking into Output (capped so huge CoT does not flood). */
export function logModelThinking(log, reasoning, { maxChars = 6000 } = {}) {
  const text = String(reasoning || '').trim();
  if (!text || typeof log !== 'function') return;
  log('── model thinking ──');
  let shown = text;
  if (shown.length > maxChars) {
    shown = `${shown.slice(0, maxChars)}\n… (thinking truncated)`;
  }
  for (const line of shown.split(/\n/)) {
    log(line ? `thinking: ${line}` : 'thinking:');
  }
  log('── end thinking ──');
}

/**
 * Walk balanced `{...}` objects in `body` (string-aware) and return parseable
 * candidates, preferring ones that look like `{ "script": ..., "scenes": ... }`.
 */
function candidateJsonSlices(body) {
  const out = [];
  const n = body.length;
  for (let i = 0; i < n; i++) {
    if (body[i] !== '{') continue;
    let depth = 0;
    let inString = false;
    let escape = false;
    for (let j = i; j < n; j++) {
      const ch = body[j];
      if (inString) {
        if (escape) {
          escape = false;
        } else if (ch === '\\') {
          escape = true;
        } else if (ch === '"') {
          inString = false;
        }
        continue;
      }
      if (ch === '"') {
        inString = true;
        continue;
      }
      if (ch === '{') depth += 1;
      else if (ch === '}') {
        depth -= 1;
        if (depth === 0) {
          out.push(body.slice(i, j + 1));
          break;
        }
      }
    }
  }
  return out;
}

function scoreCandidate(obj) {
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return -1;
  let score = 0;
  const script = coerceScriptValue(obj);
  if (typeof script === 'string' && script.trim()) score += 2;
  if (obj.scenes && typeof obj.scenes === 'object' && !Array.isArray(obj.scenes)) score += 2;
  // Prefer real explainer payloads over echoed outline / speakers blobs.
  if (score >= 2 && (obj.outline || obj.speakers || obj.scriptSkeleton || obj.contentQuota)) {
    score -= 1;
  }
  return score;
}

/** Accept common mis-shaped script fields from LLMs. */
export function coerceScriptValue(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  let script =
    raw.script ?? raw['script.md'] ?? raw.Script ?? raw.narration ?? raw.markdown ?? null;
  if (typeof script === 'string') return script;
  if (Array.isArray(script)) {
    return script.map((x) => (typeof x === 'string' ? x : '')).join('\n');
  }
  if (script && typeof script === 'object') {
    if (typeof script.text === 'string') return script.text;
    if (typeof script.content === 'string') return script.content;
    if (typeof script.markdown === 'string') return script.markdown;
  }
  return null;
}

function tryParseSlices(body) {
  const slices = candidateJsonSlices(body);
  let best = null;
  let bestScore = -1;
  let lastError = null;
  // Prefer later objects (payload usually follows prose / reasoning leftovers).
  for (let i = slices.length - 1; i >= 0; i--) {
    try {
      const obj = JSON.parse(slices[i]);
      const score = scoreCandidate(obj);
      if (score > bestScore) {
        best = obj;
        bestScore = score;
        if (score >= 4) break;
      }
    } catch (e) {
      lastError = e;
    }
  }
  return { best, bestScore, lastError };
}

export function extractJsonObject(text) {
  const stripped = stripReasoning(text);
  if (!stripped) {
    throw new ApexError('LLM returned empty text', {
      code: 'bad_llm',
      path: 'autogenerate',
      rule: 'json',
    });
  }

  // Try every fenced block, then the full body (first fence is often a tiny example).
  const bodies = [];
  for (const m of stripped.matchAll(/```(?:json)?\s*([\s\S]*?)```/gi)) {
    const b = String(m[1] || '').trim();
    if (b.includes('{')) bodies.push(b);
  }
  bodies.push(stripped.trim());

  let best = null;
  let bestScore = -1;
  let lastError = null;
  for (const body of bodies) {
    if (!body.includes('{')) continue;
    const got = tryParseSlices(body);
    if (got.lastError) lastError = got.lastError;
    if (got.best && got.bestScore > bestScore) {
      best = got.best;
      bestScore = got.bestScore;
      if (bestScore >= 4) break;
    }
    // Legacy fallback on this body only when nothing scored yet.
    if (bestScore < 2) {
      const start = body.indexOf('{');
      const end = body.lastIndexOf('}');
      if (start !== -1 && end > start) {
        try {
          const obj = JSON.parse(body.slice(start, end + 1));
          const score = scoreCandidate(obj);
          if (score > bestScore) {
            best = obj;
            bestScore = score;
          }
        } catch (e) {
          lastError = e;
        }
      }
    }
  }

  if (best && bestScore >= 0) return best;

  if (!stripped.includes('{')) {
    throw new ApexError('LLM reply is not a JSON object', {
      code: 'bad_llm',
      path: 'autogenerate',
      rule: 'json',
      hint: 'The model must return { "script": "...", "scenes": { ... } }. Try Autogenerate again, or switch provider in Settings.',
    });
  }

  throw new ApexError(`LLM JSON parse failed: ${lastError?.message || 'no JSON object'}`, {
    code: 'bad_llm',
    path: 'autogenerate',
    rule: 'json',
    hint: 'The model must return { "script": "...", "scenes": { ... } }. Output may be truncated — shorten the storyboard or retry.',
  });
}

/**
 * Models often put Lucide names in `clipart` (e.g. "map"). Remap aliases,
 * move Lucide-only names to `icon`, or drop unknown clipart.
 * Also coerce `icon` to the allowlist (alias → canonical, unknown → drop).
 */
const PHOTO_FIRST_LAYOUTS = new Set(['split', 'figure', 'bleed']);
const PHOTO_FIRST_FALLBACK = 'emoji:camera';

function coerceImageField(obj) {
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return obj;
  if (obj.image == null || obj.image === '') {
    delete obj.image;
    return obj;
  }
  const coerced = coerceImageRef(obj.image);
  if (coerced) obj.image = coerced;
  else delete obj.image;
  return obj;
}

/** split / figure / bleed must have image — fill emoji fallback if the model omitted it. */
export function ensurePhotoFirstImages(scenes, { fallback = PHOTO_FIRST_FALLBACK } = {}) {
  if (!scenes || typeof scenes !== 'object' || Array.isArray(scenes)) {
    return { scenes, filled: 0 };
  }
  const out = { ...scenes };
  let filled = 0;
  for (const [id, scene] of Object.entries(out)) {
    if (!scene || typeof scene !== 'object' || Array.isArray(scene)) continue;
    if (!PHOTO_FIRST_LAYOUTS.has(String(scene.layout || ''))) continue;
    if (scene.image != null && String(scene.image).trim()) continue;
    out[id] = { ...scene, image: fallback };
    filled += 1;
  }
  return { scenes: out, filled };
}

function coerceClipartFields(obj) {
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return obj;
  const next = { ...obj };
  if (next.icon != null && next.icon !== '') {
    const icon = coerceIconName(next.icon);
    if (icon) next.icon = icon;
    else delete next.icon;
  } else {
    delete next.icon;
  }
  coerceImageField(next);
  if (next.clipart == null || next.clipart === '') {
    delete next.clipart;
    return next;
  }
  const resolved = resolveClipartName(next.clipart);
  if (resolved) {
    next.clipart = resolved;
    return next;
  }
  // Lucide icon mistaken for clipart → keep as icon if possible.
  if (hasIcon(next.clipart)) {
    if (!next.icon) next.icon = coerceIconName(next.clipart) || String(next.clipart).replace(/_/g, '-');
    delete next.clipart;
    return next;
  }
  delete next.clipart;
  return next;
}

/**
 * MiniMax often puts narration text in `cue` instead of the literal "sentence".
 * Coerce at the LLM boundary; hand-authored scenes.json stays strict in validateScenes.
 */
export function normalizeLlmScenes(scenes) {
  if (!scenes || typeof scenes !== 'object' || Array.isArray(scenes)) return scenes;
  const out = {};
  for (const [id, scene] of Object.entries(scenes)) {
    if (!scene || typeof scene !== 'object' || Array.isArray(scene)) {
      out[id] = scene;
      continue;
    }
    let next = coerceClipartFields({ ...scene });
    if (Array.isArray(next.items)) {
      next.items = next.items.map((it) => coerceClipartFields(it));
    }
    if (next.left) next.left = coerceClipartFields(next.left);
    if (next.right) next.right = coerceClipartFields(next.right);

    const layout = String(next.layout || '');
    const hasItems =
      layout === 'cards' ||
      layout === 'steps' ||
      layout === 'flow' ||
      layout === 'chart' ||
      layout === 'compare' ||
      layout === 'timeline' ||
      layout === 'funnel';
    if (next.cue !== undefined && next.cue !== null) {
      if (hasItems) {
        // Any non-empty cue means "reveal by sentence"; only "sentence" is valid.
        next.cue = 'sentence';
      } else {
        delete next.cue;
      }
    } else if (hasItems && next.cue == null) {
      // Default for item layouts so reveals work without the model remembering the enum.
      next.cue = 'sentence';
    }
    // Dense item layouts overflow when every row carries clipart — keep Lucide icons.
    const denseItemLayouts = new Set(['flow', 'steps', 'timeline', 'funnel', 'cards']);
    if (denseItemLayouts.has(layout) && Array.isArray(next.items) && next.items.length >= 4) {
      next.items = next.items.map((it) => {
        if (!it || typeof it !== 'object' || !it.clipart) return it;
        const { clipart: _drop, ...rest } = it;
        return rest;
      });
    }
    out[id] = next;
  }
  return ensurePhotoFirstImages(out).scenes;
}

export function parseLlmExplainer(text) {
  const raw = extractJsonObject(text);
  let script = coerceScriptValue(raw);
  let scenes = raw.scenes ?? raw['scenes.json'] ?? raw.Scenes;
  if (typeof scenes === 'string') {
    try {
      scenes = JSON.parse(scenes);
    } catch (e) {
      throw new ApexError(`scenes is not valid JSON: ${e.message}`, {
        code: 'bad_llm',
        path: 'scenes.json',
        rule: 'json',
      });
    }
  }
  if (typeof script !== 'string' || !script.trim()) {
    const keys = raw && typeof raw === 'object' ? Object.keys(raw).slice(0, 12).join(', ') : '';
    throw new ApexError('LLM JSON missing string "script"', {
      code: 'bad_llm',
      path: 'script.md',
      rule: 'required',
      hint:
        `Expected { "script": "## scene…", "scenes": { … } }.` +
        (keys ? ` Got keys: ${keys}.` : '') +
        ' Retry Autogenerate; if it keeps failing, the model may be truncating — shorten storyboard or raise max tokens.',
    });
  }
  if (!scenes || typeof scenes !== 'object' || Array.isArray(scenes)) {
    throw new ApexError('LLM JSON missing object "scenes"', {
      code: 'bad_llm',
      path: 'scenes.json',
      rule: 'object',
    });
  }
  scenes = normalizeLlmScenes(scenes);
  script = script.endsWith('\n') ? script : script + '\n';
  const parsed = parseScript(script);
  const validated = validateScenes(scenes);
  const notes = crossCheck(parsed, validated);
  return { script, scenes: validated, notes, parsed };
}
