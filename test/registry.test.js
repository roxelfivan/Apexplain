/**
 * Offline HyperFrames registry pack + compile hooks.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { describe, it } from 'node:test';
import { loadProject } from '../src/project.js';
import { buildEstimatedTimeline } from '../src/timeline.js';
import { compileHyperframesComposition } from '../src/hyperframes/compile.js';
import {
  defaultCreativeRegistry,
  getRegistryItem,
  listRegistryIds,
  loadRegistryManifest,
  REGISTRY_ROOT,
  resolveCaptionSkin,
  resolveTransitionId,
  transitionAlias,
  validateOverlays,
} from '../src/hyperframes/registry.js';
import { ensureCreativeRegistry, parseLlmExplainer } from '../src/llm/parse.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const bin = path.join(root, 'bin', 'apexplain.js');

function run(args) {
  return spawnSync(process.execPath, [bin, ...args], {
    cwd: root,
    encoding: 'utf8',
    env: { ...process.env, APEXPLAIN_TTS: 'mock', APEXPLAIN_HYPERFRAMES: 'mock' },
  });
}

describe('registry pack', () => {
  it('manifest lists curated offline items with existing HTML', () => {
    const m = loadRegistryManifest();
    assert.equal(m.version, 1);
    assert.ok(fs.existsSync(path.join(REGISTRY_ROOT, 'NOTICE.md')));
    const overlays = listRegistryIds({ kind: 'overlay' });
    assert.ok(overlays.includes('lt-clean-bar'));
    assert.ok(overlays.includes('lt-bold-block'));
    for (const id of listRegistryIds()) {
      const item = getRegistryItem(id);
      assert.ok(item, id);
      assert.ok(item.exists, `${id} → ${item.path}`);
    }
  });

  it('resolves transition aliases and caption skins', () => {
    assert.equal(resolveTransitionId({ transition: 'dissolve' }), 'transitions-dissolve');
    assert.equal(resolveTransitionId({ transition: 'zoom' }), 'cinematic-zoom');
    assert.equal(resolveTransitionId({}), null);
    assert.equal(resolveCaptionSkin({ captionSkin: 'kinetic' }), 'kinetic');
    assert.equal(resolveCaptionSkin({}), 'pill');
    assert.throws(() => resolveTransitionId({ transition: 'wipe' }));
    assert.throws(() => resolveCaptionSkin({ captionSkin: 'neon' }));
  });

  it('validates overlays', () => {
    const ok = validateOverlays([
      { id: 'lt-clean-bar', name: 'Ada', role: 'Host', start: 0.5, dur: 3 },
    ]);
    assert.equal(ok.length, 1);
    assert.equal(ok[0].id, 'lt-clean-bar');
    assert.throws(() => validateOverlays([{ id: 'nope', start: 0, dur: 2 }]));
  });

  it('defaultCreativeRegistry + ensureCreativeRegistry for Creative free-form', () => {
    const d = defaultCreativeRegistry({ size: '16:9', title: 'Ada', dialogue: false });
    assert.equal(d.transition, 'dissolve');
    assert.equal(d.captionSkin, 'kinetic');
    assert.equal(d.overlays[0].id, 'lt-clean-bar');
    assert.equal(transitionAlias('transitions-dissolve'), 'dissolve');

    const vertical = defaultCreativeRegistry({ size: '9:16', title: 'Cast', dialogue: true });
    assert.equal(vertical.captionSkin, 'karaoke');
    assert.equal(vertical.overlays[0].id, 'lt-bold-block');

    assert.equal(ensureCreativeRegistry(null, { slidesMode: true }), null);
    const filled = ensureCreativeRegistry(null, {
      slidesMode: false,
      size: '16:9',
      title: 'Ada',
      dialogue: false,
    });
    assert.equal(filled.transition, 'dissolve');
    assert.equal(filled.captionSkin, 'kinetic');
    assert.ok(filled.overlays.length >= 1);

    const partial = ensureCreativeRegistry(
      { transition: 'zoom', captionSkin: 'editorial' },
      { slidesMode: false, size: '16:9', title: 'Ada' },
    );
    assert.equal(partial.transition, 'zoom');
    assert.equal(partial.captionSkin, 'editorial');
    assert.ok(partial.overlays.length >= 1);
  });

  it('parseLlmExplainer keeps registry when present', () => {
    const parsed = parseLlmExplainer(
      JSON.stringify({
        script: '## intro\nHello world.\n\n## main\nSecond beat.\n',
        scenes: {
          intro: {
            html: '<h1 class="headline">Hi</h1>',
            tweens: [{ sel: '.headline', from: { autoAlpha: 0 }, to: { autoAlpha: 1 } }],
          },
          main: {
            html: '<h2 class="headline">Next</h2>',
            tweens: [{ sel: '.headline', from: { autoAlpha: 0 }, to: { autoAlpha: 1 } }],
          },
        },
        registry: {
          transition: 'transitions-blur',
          captionSkin: 'editorial',
          overlays: [{ id: 'lt-clean-bar', name: 'Hi', role: 'Host', start: 0.4, dur: 2 }],
        },
      }),
    );
    assert.equal(parsed.registry.transition, 'blur');
    assert.equal(parsed.registry.captionSkin, 'editorial');
    assert.equal(parsed.registry.overlays[0].id, 'lt-clean-bar');
  });
});

describe('registry compile hooks', () => {
  it('emits overlay, dissolve transition, and kinetic caption skin', () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'apexplain-reg-'));
    const dir = path.join(tmp, 'demo');
    assert.equal(run(['init', dir, '--title', 'Registry']).status, 0);

    const videoPath = path.join(dir, 'video.json');
    const video = JSON.parse(fs.readFileSync(videoPath, 'utf8'));
    video.transition = 'dissolve';
    video.captionSkin = 'kinetic';
    video.captions = true;
    video.overlays = [
      { id: 'lt-clean-bar', name: 'Registry', role: 'Offline pack', start: 0.3, dur: 2.5 },
    ];
    fs.writeFileSync(videoPath, JSON.stringify(video, null, 2) + '\n');

    const scenes = {
      intro: {
        html: '<h1 class="headline">Hello registry</h1><p class="sub">Offline overlays</p>',
        tweens: [{ sel: '.headline', from: { autoAlpha: 0, y: 20 }, to: { autoAlpha: 1, y: 0 } }],
      },
      main: {
        html: '<h2 class="headline">Second beat</h2>',
        tweens: [{ sel: '.headline', from: { autoAlpha: 0 }, to: { autoAlpha: 1 } }],
      },
    };
    fs.writeFileSync(path.join(dir, 'scenes.json'), JSON.stringify(scenes, null, 2) + '\n');
    fs.writeFileSync(
      path.join(dir, 'script.md'),
      '## intro\nHello registry offline.\n\n## main\nSecond beat lands.\n',
    );

    const project = loadProject(dir);
    assert.equal(project.video.transition, 'transitions-dissolve');
    assert.equal(project.video.captionSkin, 'kinetic');
    assert.equal(project.video.overlays[0].id, 'lt-clean-bar');

    const timeline = buildEstimatedTimeline(project);
    const compiled = compileHyperframesComposition(project, timeline, { log: () => {} });
    const html = fs.readFileSync(compiled.htmlPath, 'utf8');

    assert.match(html, /apex-overlay/);
    assert.match(html, /data-overlay-id="lt-clean-bar"/);
    assert.match(html, /Registry/);
    assert.match(html, /data-caption-skin="kinetic"/);
    assert.match(html, /captionSkin: kinetic/);
    assert.match(html, /autoAlpha: 0 \}, \{ autoAlpha: 1, duration: 0\.42/);
    assert.doesNotMatch(html, /cdn\.jsdelivr|fonts\.googleapis/);
    assert.equal(compiled.captionSkin, 'kinetic');
    assert.equal(compiled.transitionId, 'transitions-dissolve');
    assert.equal(compiled.burnCaptions, true);
  });
});
