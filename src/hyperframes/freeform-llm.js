/**
 * Shared plumbing for Review Free-form HTML and New HTML LLM agents.
 */
import { isFreeformScene } from './freeform.js';

export function useStubLlm() {
  return process.env.APEXPLAIN_LLM === 'mock';
}

/** Compact scene payload for layout agents (html + tweens + image/motion). */
export function scenesPayloadForPrompt(scenes) {
  const out = {};
  for (const [id, scene] of Object.entries(scenes || {})) {
    if (!isFreeformScene(scene)) continue;
    out[id] = {
      html: scene.html,
      tweens: Array.isArray(scene.tweens) ? scene.tweens : [],
      ...(scene.image ? { image: scene.image } : {}),
      ...(scene.motion && typeof scene.motion === 'object' ? { motion: scene.motion } : {}),
    };
  }
  return out;
}
