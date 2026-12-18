/**
 * LLM output token budget. Only Local Gemma gets an Apexplain-side cap.
 * Cloud APIs omit max_tokens (null) so the provider uses its own ceiling.
 */
export function llmMaxOutputTokens(targetSeconds, { exactSpeech = false, provider } = {}) {
  const id = String(provider || '').trim();
  if (id !== 'local-gemma') {
    return null;
  }
  const t = Number(targetSeconds);
  const secs = Number.isFinite(t) && t >= 15 ? Math.min(600, t) : 60;
  // ~55 tokens per finished second covers narration + scenes JSON overhead.
  let tokens = Math.max(2400, Math.min(16384, Math.round(secs * 55)));
  if (exactSpeech) {
    // Storyboard Exact Speech + thinking often burns the whole local budget before JSON.
    tokens = Math.min(16384, Math.max(8192, Math.round(tokens * 2)));
  }
  return tokens;
}
