import { ApexError } from '../errors.js';
import {
  getLlmProvider,
  loadLlmSettings,
  requiresApiKey,
  usesLocalGemma,
  usesOpenAiCompatible,
} from './config.js';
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
    const preset = getLlmProvider(settings.provider);
    const ok = Boolean(settings.apiKey);
    return {
      ok,
      provider: settings.provider,
      detail: ok ? `${preset.label} API key set` : `${preset.label} API key missing`,
      fix: ok
        ? undefined
        : `Open Settings, choose ${preset.label}, paste your API key, and Save.`,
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
  if (usesOpenAiCompatible(cfg.provider)) {
    return completeMinimax(messages, cfg, opts);
  }
  throw new ApexError(`unknown LLM provider: ${cfg.provider}`, {
    code: 'llm_config',
    path: 'settings',
    rule: 'llm',
  });
}

/**
 * Vision-capable cloud completion (for photo tagging).
 * Uses Settings apiKey/endpoint when the Autogenerate provider is MiniMax or OpenRouter;
 * otherwise falls back to a MiniMax key/env for Gemma users.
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
    process.env.APEXPLAIN_OPENROUTER_API_KEY ||
    process.env.OPENROUTER_API_KEY ||
    '';
  if (!key.trim()) {
    throw new ApexError('Cloud API key is missing (needed to tag photos)', {
      code: 'llm_config',
      path: 'settings/apiKey',
      rule: 'required',
      hint: 'Open Settings, paste a MiniMax or OpenRouter API key, and Save — vision photo tagging needs a cloud model.',
    });
  }

  let visionSettings;
  let model;
  if (cfg.provider === 'openrouter') {
    const preset = getLlmProvider('openrouter');
    visionSettings = {
      provider: 'openrouter',
      apiKey: key.trim(),
      apiEndpoint: cfg.apiEndpoint || preset.defaultEndpoint,
      model: cfg.model,
    };
    // Prefer the user's model if set; otherwise a cheap multimodal OpenRouter id.
    model =
      (typeof cfg.model === 'string' && cfg.model.trim()) || 'google/gemini-2.5-flash';
  } else {
    const preset = getLlmProvider('minimax');
    visionSettings = {
      provider: 'minimax',
      apiKey: key.trim(),
      apiEndpoint:
        cfg.provider === 'minimax' && cfg.apiEndpoint
          ? cfg.apiEndpoint
          : preset.defaultEndpoint,
      model: cfg.model,
    };
    model = resolveMinimaxVisionModel(cfg.model);
  }
  return completeMinimax(messages, visionSettings, { log, signal, maxTokens, model, onDelta });
}

/** True when a cloud API key is available for vision tagging. */
export function minimaxVisionReady(settings = loadLlmSettings()) {
  const key =
    settings?.apiKey?.trim() ||
    process.env.APEXPLAIN_MINIMAX_API_KEY ||
    process.env.MINIMAX_API_KEY ||
    process.env.APEXPLAIN_OPENROUTER_API_KEY ||
    process.env.OPENROUTER_API_KEY ||
    '';
  return Boolean(key.trim());
}
