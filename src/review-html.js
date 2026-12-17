/**
 * Review Free-form HTML: LLM polish of layout/formatting (not copy), then
 * compile a HyperFrames preview for the UI iframe.
 */
import fs from 'node:fs';
import path from 'node:path';
import { materializeTwemojiHtmlAssets } from './assets.js';
import { ApexError } from './errors.js';
import {
  isFreeformScene,
  sanitizeSceneHtml,
  wrapFreeformBody,
} from './hyperframes/freeform.js';
import {
  FREEFORM_CLASSES,
  freeformPatternGuidance,
} from './hyperframes/creative-classes.js';
import { compileHyperframesComposition } from './hyperframes/compile.js';
import { llmMaxOutputTokens } from './generate.js';
import { completeChat, llmReady } from './llm/complete.js';
import { loadLlmSettings } from './llm/config.js';
import { extractJsonObject, extractReasoning, logModelThinking } from './llm/parse.js';
import { projectPaths } from './paths.js';
import { loadProject } from './project.js';
import { buildEstimatedTimeline } from './timeline.js';

/** Normalize visible text for copy-preservation checks. */
export function visibleTextFingerprint(html) {
  return String(html || '')
    .replace(/<script[\s\S]*?<\/script>/gi, '')
    .replace(/<style[\s\S]*?<\/style>/gi, '')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    // Ignore punctuation/spacing drift so formatting rewrites still pass.
    .replace(/[^\p{L}\p{N}\p{Extended_Pictographic}\s]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

/** Collect local ./assets/… and assets/… src values (order-preserving). */
export function harvestImgSrcs(html) {
  const out = [];
  const re = /\bsrc\s*=\s*(['"])([^'"]*)\1/gi;
  let m;
  const s = String(html || '');
  while ((m = re.exec(s))) {
    const src = String(m[2] || '').trim().replace(/\\/g, '/');
    if (!src) continue;
    out.push(src);
  }
  return out;
}

function useStubLlm() {
  return process.env.APEXPLAIN_LLM === 'mock';
}

function scenesPayloadForPrompt(scenes) {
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

/**
 * Merge LLM scene polish onto the original map.
 * Rejects scenes whose visible text drifted; keeps originals for those.
 */
export function mergeReviewedScenes(original, reviewed, { log = () => {} } = {}) {
  const base =
    original && typeof original === 'object' && !Array.isArray(original) ? original : {};
  const next = { ...base };
  const incoming =
    reviewed && typeof reviewed === 'object' && !Array.isArray(reviewed) ? reviewed : {};
  let updated = 0;
  let kept = 0;

  for (const [id, orig] of Object.entries(base)) {
    if (!isFreeformScene(orig)) continue;
    const cand = incoming[id];
    if (!cand || typeof cand !== 'object') {
      kept += 1;
      continue;
    }
    const htmlIn = sanitizeSceneHtml(cand.html);
    if (!htmlIn) {
      log(`review-html: ${id} — empty html from model, kept original`);
      kept += 1;
      continue;
    }
    const fpOrig = visibleTextFingerprint(orig.html);
    const fpNew = visibleTextFingerprint(htmlIn);
    if (fpOrig && fpNew && fpOrig !== fpNew) {
      log(`review-html: ${id} — text content changed; kept original formatting`);
      kept += 1;
      continue;
    }
    const srcOrig = harvestImgSrcs(orig.html).join('\n');
    const srcNew = harvestImgSrcs(htmlIn).join('\n');
    if (srcOrig && srcNew && srcOrig !== srcNew) {
      log(`review-html: ${id} — image src changed; kept original`);
      kept += 1;
      continue;
    }

    const merged = { ...orig, html: htmlIn };
    if (Array.isArray(cand.tweens)) merged.tweens = cand.tweens;
    if (cand.motion && typeof cand.motion === 'object') merged.motion = cand.motion;
    // Never let the model rewrite the project photo assignment.
    if (orig.image) merged.image = orig.image;
    next[id] = merged;
    updated += 1;
  }

  return { scenes: next, updated, kept };
}

function buildReviewMessages({ title, lang, theme, size, scenes }) {
  const payload = scenesPayloadForPrompt(scenes);
  const ids = Object.keys(payload);
  const classList = FREEFORM_CLASSES.join(', ');
  const guidance = freeformPatternGuidance();
  return [
    {
      role: 'system',
      content:
        'You are a motion-graphics art director for Apexplain HyperFrames free-form HTML scenes. ' +
        'Polish visual layout only: position/composition, hierarchy, size via allowed classes, colour via theme classes (warn/em/badge). ' +
        'Never change spoken or on-screen wording. Never invent new claims. Never add/remove <img> or change src. ' +
        'Return JSON only.',
    },
    {
      role: 'user',
      content: [
        `Project: ${title || 'explainer'}`,
        `lang=${lang || 'en'} theme=${theme || 'studio'} size=${size || '16:9'}`,
        '',
        'TASK: Review each scene html for visual excellence inside the safe stage.',
        'Adjust markup structure, class names, data-i / data-anim hooks, and tweens so layout reads clearly.',
        'Keep every visible text string identical (including punctuation). Keep every img src identical.',
        'Prefer FREEFORM pattern classes over inline font-size / colour hex.',
        'Fix overflow risks: prefer split / card-row / gap-row / flow-row; avoid a tall narrow stack.',
        'Update tweens when selectors must follow new classes; keep sentence-locked reveals.',
        '',
        'Allowed classes:',
        classList,
        '',
        guidance,
        '',
        `Return JSON: { "scenes": { "<id>": { "html": "...", "tweens": [ ... ] } } }`,
        `Only include these scene ids: ${ids.join(', ')}`,
        '',
        'CURRENT scenes (free-form only):',
        JSON.stringify({ scenes: payload }, null, 2),
      ].join('\n'),
    },
  ];
}

/**
 * Compile HyperFrames HTML for UI preview (estimated timeline — no TTS required).
 * @returns {{ previewDir: string, previewUrl: string, scenes: Array<{id:string,start:number,dur:number}>, width: number, height: number, duration: number }}
 */
export function compileHtmlPreview(project, { log = () => {} } = {}) {
  const timeline = buildEstimatedTimeline(project);
  // Preview-only: inject layout-edit runtime. Make/render must not — it would
  // force autoAlpha:1 on load and kill entrance emerges (esp. first scene).
  const compiled = compileHyperframesComposition(project, timeline, {
    log,
    layoutEdit: true,
  });
  const name = path.basename(project.paths.root);
  const sceneList = (timeline.scenes || []).map((sc) => ({
    id: sc.id,
    start: Number(sc.start) || 0,
    dur: Number(sc.dur) || 1,
  }));
  return {
    previewDir: compiled.dir,
    previewUrl: `/api/projects/${encodeURIComponent(name)}/html-preview/index.html`,
    scenes: sceneList,
    width: compiled.width,
    height: compiled.height,
    duration: compiled.duration,
  };
}

function buildCommentMessages({ title, lang, theme, size, sceneId, scene, comment }) {
  const classList = FREEFORM_CLASSES.join(', ');
  const guidance = freeformPatternGuidance();
  const payload = {
    html: scene.html,
    tweens: Array.isArray(scene.tweens) ? scene.tweens : [],
    ...(scene.image ? { image: scene.image } : {}),
    ...(scene.motion && typeof scene.motion === 'object' ? { motion: scene.motion } : {}),
  };
  return [
    {
      role: 'system',
      content:
        'You are a motion-graphics art director for Apexplain HyperFrames free-form HTML. ' +
        'Apply the user comment by rewriting ONLY visual formatting: size hierarchy, spacing/composition, ' +
        'allowed pattern classes, colour via theme classes (warn/em/badge), and tweens. ' +
        'Never change on-screen wording. Never add/remove <img> or change src. Return JSON only.',
    },
    {
      role: 'user',
      content: [
        `Project: ${title || 'explainer'}`,
        `lang=${lang || 'en'} theme=${theme || 'studio'} size=${size || '16:9'}`,
        `Scene id: ${sceneId}`,
        '',
        'USER COMMENT (apply this to formatting/size/layout of this scene only):',
        String(comment || '').trim(),
        '',
        'Rules:',
        '- Keep every visible text string identical (including punctuation).',
        '- Keep every img src identical.',
        '- Prefer FREEFORM pattern classes over inline font-size / colour hex.',
        '- Prefer split / card-row / gap-row / flow-row when spreading content; avoid a tall narrow stack.',
        '- Update tweens when selectors must follow new classes; keep sentence-locked reveals.',
        '',
        'Allowed classes:',
        classList,
        '',
        guidance,
        '',
        'Return JSON exactly:',
        `{ "scenes": { "${sceneId}": { "html": "...", "tweens": [ ... ] } } }`,
        '',
        'CURRENT scene:',
        JSON.stringify(payload, null, 2),
      ].join('\n'),
    },
  ];
}

/**
 * Apply a user comment to one free-form scene via LLM, persist scenes.json, recompile preview.
 */
export async function applyHtmlPreviewComment(
  projectRoot,
  { sceneId, comment, complete, log = () => {}, signal } = {},
) {
  const id = String(sceneId || '').trim();
  const note = String(comment || '').trim();
  if (!id) {
    throw new ApexError('scene id required', {
      code: 'bad_request',
      path: 'review-html/comment',
      rule: 'sceneId',
    });
  }
  if (!note) {
    throw new ApexError('comment required', {
      code: 'bad_request',
      path: 'review-html/comment',
      rule: 'comment',
      hint: 'Describe the formatting change (e.g. “headline too big”, “tighten the card row”).',
    });
  }

  const project = loadProject(projectRoot);
  const scene = project.scenes?.[id];
  if (!isFreeformScene(scene)) {
    throw new ApexError(`scene "${id}" is not free-form HTML`, {
      code: 'no_freeform',
      path: `scenes.json/${id}`,
      rule: 'html',
      hint: 'Pick a scene that has "html" + "tweens".',
    });
  }

  const settings = loadLlmSettings();
  let scenes = project.scenes;
  let source = settings.provider;
  let updated = 0;

  if (useStubLlm() && !complete) {
    log(`review-html: mock comment on "${id}" — no LLM rewrite`);
    source = 'mock';
  } else {
    if (!complete) {
      const ready = llmReady(settings);
      if (!ready.ok) {
        throw new ApexError(ready.detail, {
          code: 'llm_config',
          path: 'settings',
          rule: 'llm',
          hint: ready.fix,
        });
      }
    }
    log(`review-html: applying comment to "${id}"…`);
    const messages = buildCommentMessages({
      title: project.video?.title,
      lang: project.video?.lang,
      theme: project.video?.theme,
      size: project.video?.size,
      sceneId: id,
      scene,
      comment: note,
    });
    const maxTokens = llmMaxOutputTokens(60, {
      exactSpeech: false,
      provider: settings.provider,
    });
    const runner =
      complete ||
      ((msgs, opts) =>
        completeChat(msgs, {
          ...opts,
          settings,
          signal,
          maxTokens,
        }));
    const raw = await runner(messages, { log, signal, maxTokens });
    const { reasoning, body } = extractReasoning(raw);
    logModelThinking(log, reasoning);
    if (!String(body || '').trim()) {
      throw new ApexError('LLM returned empty text after thinking', {
        code: 'bad_llm',
        path: 'review-html/comment',
        rule: 'json',
        hint: 'Retry the comment, or shorten it.',
      });
    }
    const parsed = extractJsonObject(body);
    let reviewed =
      parsed?.scenes && typeof parsed.scenes === 'object'
        ? parsed.scenes
        : null;
    // Allow `{ "html": "...", "tweens": [...] }` for the single scene.
    if (!reviewed && parsed?.html) {
      reviewed = { [id]: parsed };
    }
    if (!reviewed?.[id]) {
      throw new ApexError('LLM did not return the edited scene', {
        code: 'bad_llm',
        path: 'review-html/comment',
        rule: 'json',
        hint: 'Retry Apply comment.',
      });
    }
    const beforeHtml = String(scene.html || '');
    const merged = mergeReviewedScenes(scenes, reviewed, { log });
    if (!merged.updated) {
      throw new ApexError('comment rewrite rejected (text or images must stay the same)', {
        code: 'bad_llm',
        path: `scenes.json/${id}`,
        rule: 'fingerprint',
        hint: 'Ask for formatting/size/layout only — do not ask to change wording or images.',
      });
    }
    scenes = merged.scenes;
    updated = merged.updated;
    source = complete ? 'injected' : settings.provider;
    const afterHtml = String(scenes[id]?.html || '');
    log(`review-html: "${id}" updated from comment`);
  }

  const paths = projectPaths(projectRoot);
  const scenesText = JSON.stringify(scenes, null, 2) + '\n';
  fs.writeFileSync(paths.scenes, scenesText);

  const fresh = loadProject(projectRoot);
  log('review-html: recompiling preview…');
  const preview = compileHtmlPreview(fresh, { log });

  return {
    ok: true,
    sceneId: id,
    comment: note,
    scenes: scenesText,
    source,
    updated,
    previewUrl: preview.previewUrl,
    previewDir: preview.previewDir,
    timelineScenes: preview.scenes,
    width: preview.width,
    height: preview.height,
    duration: preview.duration,
    htmlChanged: updated > 0,
  };
}

/**
 * Validate + sanitize one scene layout export against the stored free-form scene.
 * @returns {{ id: string, htmlIn: string, beforeHtml: string, scene: object }}
 */
function prepareHtmlPreviewLayoutEntry(project, { sceneId, html }) {
  const id = String(sceneId || '').trim();
  const htmlIn = sanitizeSceneHtml(html);
  if (!id) {
    throw new ApexError('scene id required', {
      code: 'bad_request',
      path: 'review-html/layout',
      rule: 'sceneId',
    });
  }
  if (!htmlIn) {
    throw new ApexError('html required', {
      code: 'bad_request',
      path: 'review-html/layout',
      rule: 'html',
      hint: 'Export the scene HTML from the preview editor before Apply layout.',
    });
  }

  const scene = project.scenes?.[id];
  if (!isFreeformScene(scene)) {
    throw new ApexError(`scene "${id}" is not free-form HTML`, {
      code: 'no_freeform',
      path: `scenes.json/${id}`,
      rule: 'html',
      hint: 'Pick a scene that has "html" + "tweens".',
    });
  }

  // Allow duplicate/delete of existing blocks; reject new wording or new image srcs.
  const wordSet = (fp) => new Set(String(fp || '').split(/\s+/).filter(Boolean));
  const origWords = wordSet(visibleTextFingerprint(scene.html));
  const newWords = wordSet(visibleTextFingerprint(htmlIn));
  for (const w of newWords) {
    if (!origWords.has(w)) {
      throw new ApexError('layout rewrite rejected (text must stay the same)', {
        code: 'bad_layout',
        path: `scenes.json/${id}`,
        rule: 'fingerprint',
        hint: 'Drag/size/duplicate/delete only — do not change wording in the preview.',
      });
    }
  }
  // Preview compile injects scene.image (Twemoji / hero asset) when html has no
  // <img>. Export then includes that src; allow it even though scenes.json html
  // never listed it (Japan_Trip open: emoji → ./assets/1f917.svg).
  const origSrcList = harvestImgSrcs(scene.html);
  const wrappedSrcList = harvestImgSrcs(
    wrapFreeformBody(scene.html, { sceneId: id, image: scene.image }),
  );
  const newSrcList = harvestImgSrcs(htmlIn);
  const origSrcs = new Set([...origSrcList, ...wrappedSrcList]);
  for (const src of newSrcList) {
    if (!origSrcs.has(src)) {
      throw new ApexError('layout rewrite rejected (images must stay the same)', {
        code: 'bad_layout',
        path: `scenes.json/${id}`,
        rule: 'img_src',
        hint: 'Do not change image src while editing layout.',
      });
    }
  }

  return { id, htmlIn, beforeHtml: String(scene.html || ''), scene };
}

/**
 * Apply interactive layout HTML (drag/size) to one or more free-form scenes — no LLM.
 * Preserves visible text + img srcs; sanitizes; writes scenes.json once; recompiles once.
 * Accepts `{ sceneId, html }` or `{ layouts: [{ sceneId, html }, ...] }`.
 */
export function applyHtmlPreviewLayout(
  projectRoot,
  { sceneId, html, layouts, log = () => {} } = {},
) {
  const entries = Array.isArray(layouts) && layouts.length
    ? layouts
    : [{ sceneId, html }];

  const project = loadProject(projectRoot);
  let scenes = { ...project.scenes };
  let updated = 0;
  const applied = [];
  let anyHtmlChanged = false;

  for (const entry of entries) {
    const { id, htmlIn, beforeHtml, scene } = prepareHtmlPreviewLayoutEntry(
      { ...project, scenes },
      entry,
    );
    const twCopied = materializeTwemojiHtmlAssets(projectRoot, htmlIn);
    if (twCopied) log(`review-html: copied ${twCopied} Twemoji SVG(s) into assets/`);
    const changed = beforeHtml !== htmlIn;
    if (changed) {
      updated += 1;
      anyHtmlChanged = true;
    }
    scenes = {
      ...scenes,
      [id]: { ...scene, html: htmlIn },
    };
    applied.push(id);
    log(`review-html: "${id}" layout saved from editor`);
  }

  const paths = projectPaths(projectRoot);
  const scenesText = JSON.stringify(scenes, null, 2) + '\n';
  fs.writeFileSync(paths.scenes, scenesText);

  const fresh = loadProject(projectRoot);
  log(`review-html: recompiling preview (${applied.length} scene(s))…`);
  const preview = compileHtmlPreview(fresh, { log });

  return {
    ok: true,
    sceneId: applied[0] || null,
    sceneIds: applied,
    scenes: scenesText,
    updated,
    previewUrl: preview.previewUrl,
    previewDir: preview.previewDir,
    timelineScenes: preview.scenes,
    width: preview.width,
    height: preview.height,
    duration: preview.duration,
    htmlChanged: anyHtmlChanged,
  };
}

/**
 * Polish free-form HTML formatting via LLM, persist scenes.json, compile preview.
 */
export async function reviewFreeformHtml(
  projectRoot,
  { complete, log = () => {}, signal, polish = true } = {},
) {
  const project = loadProject(projectRoot);
  const freeformIds = Object.entries(project.scenes || {})
    .filter(([, s]) => isFreeformScene(s))
    .map(([id]) => id);

  if (!freeformIds.length) {
    throw new ApexError('no free-form HTML scenes to review', {
      code: 'no_freeform',
      path: 'scenes.json',
      rule: 'html',
      hint: 'Add "html" + "tweens" on scenes (Free-form HTML tab), or run Autogenerate first.',
    });
  }

  let scenes = project.scenes;
  let source = 'unchanged';
  let updated = 0;
  let kept = freeformIds.length;

  if (polish) {
    const settings = loadLlmSettings();
    if (useStubLlm() && !complete) {
      log('review-html: APEXPLAIN_LLM=mock — skip polish, compile preview only');
      source = 'mock';
    } else {
      try {
        if (!complete) {
          const ready = llmReady(settings);
          if (!ready.ok) {
            throw new ApexError(ready.detail, {
              code: 'llm_config',
              path: 'settings',
              rule: 'llm',
              hint: ready.fix,
            });
          }
        }
        log(`review-html: polishing ${freeformIds.length} free-form scene(s)…`);
        const messages = buildReviewMessages({
          title: project.video?.title,
          lang: project.video?.lang,
          theme: project.video?.theme,
          size: project.video?.size,
          scenes,
        });
        // Cloud APIs: null → omit max_tokens (same rule as Autogenerate). Local Gemma keeps a budget.
        const maxTokens = llmMaxOutputTokens(120, {
          exactSpeech: false,
          provider: settings.provider,
        });
        const runner =
          complete ||
          ((msgs, opts) =>
            completeChat(msgs, {
              ...opts,
              settings,
              signal,
              maxTokens,
            }));
        const raw = await runner(messages, { log, signal, maxTokens });
        const { reasoning, body } = extractReasoning(raw);
        logModelThinking(log, reasoning);
        if (!String(body || '').trim()) {
          throw new ApexError('LLM returned empty text after thinking', {
            code: 'bad_llm',
            path: 'review-html',
            rule: 'json',
            hint: 'Preview will use current scenes. Retry polish later if needed.',
          });
        }
        const parsed = extractJsonObject(body);
        const reviewed =
          parsed?.scenes && typeof parsed.scenes === 'object'
            ? parsed.scenes
            : parsed && typeof parsed === 'object' && !parsed.script
              ? parsed
              : null;
        if (!reviewed) {
          throw new ApexError('review-html LLM returned no scenes object', {
            code: 'bad_llm',
            path: 'review-html',
            rule: 'json',
            hint: 'Preview will use current scenes.',
          });
        }
        const merged = mergeReviewedScenes(scenes, reviewed, { log });
        scenes = merged.scenes;
        updated = merged.updated;
        kept = merged.kept;
        source = complete ? 'injected' : settings.provider;
        log(`review-html: updated ${updated}, kept original ${kept}`);
      } catch (err) {
        // Preview is the product; polish is best-effort.
        log(
          `review-html: polish skipped — ${err.message || err}. Compiling current HTML…`,
        );
        source = 'preview-only';
      }
    }
  } else {
    log('review-html: preview only (skip LLM polish)');
    source = 'preview-only';
  }

  const paths = projectPaths(projectRoot);
  const scenesText = JSON.stringify(scenes, null, 2) + '\n';
  fs.writeFileSync(paths.scenes, scenesText);

  // Reload so compile sees sanitized/aligned scenes.
  const fresh = loadProject(projectRoot);
  log('review-html: compiling HyperFrames preview…');
  const preview = compileHtmlPreview(fresh, { log });

  return {
    ok: true,
    scenes: scenesText,
    source,
    updated,
    kept,
    freeformCount: freeformIds.length,
    previewUrl: preview.previewUrl,
    previewDir: preview.previewDir,
    timelineScenes: preview.scenes,
    width: preview.width,
    height: preview.height,
    duration: preview.duration,
  };
}
