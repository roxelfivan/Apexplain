import { ApexError } from '../errors.js';
import { getLlmProvider, loadLlmSettings, requiresApiKey, usesLocalGemma } from './config.js';
import { completeGemma, probeGemma } from './gemma.js';
import { completeMinimax, resolveMinimaxVisionModel } from './minimax.js';

export function llmReady(settings = loadLlmSettings()) {
  if (process.env.APEXPLAIN_LLM === 'mock') {
    return { ok: true, provider: 'mock', detail: 'stub Autogenerate (APEXPLAIN_LLM=mock)' };
  }
  if (usesLocalGemma(settings.provider)) {
    const g = probeGemma();
    return {
      ok: g.ok,
      provider: 'local-gemma',
      detail: g.detail,
      fix: g.fix,
    };
  }
  if (requiresApiKey(settings.provider)) {
    const ok = Boolean(settings.apiKey);
    return {
      ok,
      provider: 'minimax',
      detail: ok ? 'Minimax API key set' : 'Minimax API key missing',
      fix: ok ? undefined : 'Open Settings, paste your MiniMax API key, and Save.',
    };
  }
  return { ok: false, provider: settings.provider, detail: 'unknown LLM provider' };
}

export async function completeChat(
  messages,
  { log = () => {}, settings, signal, maxTokens, model, onDelta } = {},
) {
  const cfg = settings || loadLlmSettings();
  const ready = llmReady(cfg);
  if (!ready.ok) {
    throw new ApexError(ready.detail, {
      code: 'llm_config',
      path: 'settings',
      rule: 'llm',
      hint: ready.fix,
    });
  }
  const opts = { log, signal, maxTokens, model, onDelta };
  if (usesLocalGemma(cfg.provider)) {
    return completeGemma(messages, cfg, opts);
  }
  return completeMinimax(messages, cfg, opts);
}

/**
 * MiniMax with a vision-capable model (for photo tagging).
 * Uses Settings apiKey/endpoint even when Autogenerate text provider is Gemma.
 */
export async function completeMinimaxVision(
  messages,
  { log = () => {}, settings, signal, maxTokens, onDelta } = {},
) {
  const cfg = settings || loadLlmSettings();
  const key =
    cfg.apiKey?.trim() ||
    process.env.APEXPLAIN_MINIMAX_API_KEY ||
    process.env.MINIMAX_API_KEY ||
    '';
  if (!key.trim()) {
    throw new ApexError('Minimax API key is missing (needed to tag photos)', {
      code: 'llm_config',
      path: 'settings/apiKey',
      rule: 'required',
      hint: 'Open Settings, paste a MiniMax API key, and Save — vision photo tagging needs MiniMax.',
    });
  }
  const preset = getLlmProvider('minimax');
  const visionSettings = {
    provider: 'minimax',
    apiKey: key.trim(),
    apiEndpoint:
      cfg.provider === 'minimax' && cfg.apiEndpoint
        ? cfg.apiEndpoint
        : preset.defaultEndpoint,
    model: cfg.model,
  };
  const model = resolveMinimaxVisionModel(cfg.model);
  return completeMinimax(messages, visionSettings, { log, signal, maxTokens, model, onDelta });
}

/** True when a MiniMax API key is available for vision tagging. */
export function minimaxVisionReady(settings = loadLlmSettings()) {
  const key =
    settings?.apiKey?.trim() ||
    process.env.APEXPLAIN_MINIMAX_API_KEY ||
    process.env.MINIMAX_API_KEY ||
    '';
  return Boolean(key.trim());
}
