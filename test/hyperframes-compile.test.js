/**
 * Compile scenes.json + timeline → self-contained HyperFrames HTML (no Chrome).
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
import { findChrome } from '../src/hyperframes/chrome.js';
import { hardFailFindings, lintCompiledHyperframeTree } from '../src/hyperframes/hf-lint.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const bin = path.join(root, 'bin', 'apexplain.js');

function run(args) {
  return spawnSync(process.execPath, [bin, ...args], {
    cwd: root,
    encoding: 'utf8',
    env: { ...process.env, APEXPLAIN_TTS: 'mock', APEXPLAIN_HYPERFRAMES: 'mock' },
  });
}

describe('hyperframes compile', () => {
  it('emits index.html with local gsap and all layouts', () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'apexplain-hf-'));
    const dir = path.join(tmp, 'demo');
    assert.equal(run(['init', dir, '--title', 'HF']).status, 0);

    const scenesPath = path.join(dir, 'scenes.json');
    const scenes = {
      intro: { layout: 'title', title: 'Hello', subtitle: 'World', image: 'emoji:1f389' },
      steps: {
        layout: 'steps',
        cue: 'sentence',
        items: [
          { image: 'emoji:1f35e', text: 'One' },
          { icon: 'globe', text: 'Two' },
        ],
      },
      cards: { layout: 'cards', items: [{ text: 'A' }, { text: 'B' }] },
      compare: {
        layout: 'compare',
        left: { title: 'L', text: 'left' },
        right: { title: 'R', text: 'right' },
      },
      flow: { layout: 'flow', items: [{ text: 'A' }, { text: 'B' }] },
      stat: { layout: 'stat', value: '42%', label: 'Coverage' },
      chart: {
        layout: 'chart',
        kind: 'bar',
        title: 'Bars',
        series: [
          { label: 'A', value: 3 },
          { label: 'B', value: 7 },
        ],
      },
      quote: { layout: 'quote', text: 'Stay curious', attribution: 'Test' },
    };
    fs.writeFileSync(scenesPath, JSON.stringify(scenes, null, 2));

    // Minimal script matching scene ids (init template may differ).
    const script = Object.keys(scenes)
      .map((id) => `## ${id}\nHello from ${id}.\n`)
      .join('\n');
    fs.writeFileSync(path.join(dir, 'script.md'), script);

    const project = loadProject(dir);
    const timeline = buildEstimatedTimeline(project);
    const compiled = compileHyperframesComposition(project, timeline, { log: () => {} });

    assert.ok(fs.existsSync(compiled.htmlPath));
    assert.ok(fs.existsSync(path.join(compiled.dir, 'gsap.min.js')));
    const html = fs.readFileSync(compiled.htmlPath, 'utf8');
    assert.match(html, /data-composition-id="apexplain"/);
    assert.match(html, /src="\.\/gsap\.min\.js"/);
    assert.doesNotMatch(html, /cdn\.jsdelivr|fonts\.googleapis|unpkg\.com/);
    assert.match(html, /window\.__timelines/);
    assert.match(html, /class="clip scene"/);
    assert.match(html, /scene-inner/);
    assert.match(html, /function showClipsAt/);
    assert.doesNotMatch(html, /tl\.set\(el, \{ autoAlpha/);
    const nativeRoot = path.join(compiled.dir, 'index.native.html');
    assert.ok(fs.existsSync(nativeRoot), 'index.native.html');
    const nativeHtml = fs.readFileSync(nativeRoot, 'utf8');
    assert.match(nativeHtml, /data-composition-src="compositions\//);
    assert.match(nativeHtml, /data-track-kind="graphics"/);
    assert.doesNotMatch(nativeHtml, /data-track-kind="captions"/);
    assert.match(nativeHtml, /window\.__timelines\.apexplain/);
    const compFiles = fs.readdirSync(path.join(compiled.dir, 'compositions')).filter((n) => n.endsWith('.html'));
    assert.ok(compFiles.length >= Object.keys(scenes).length);
    const oneComp = fs.readFileSync(path.join(compiled.dir, 'compositions', compFiles[0]), 'utf8');
    assert.match(oneComp, /<template>/);
    assert.match(oneComp, /id="root"/);
    assert.match(oneComp, /window\.__timelines/);
    assert.equal(compiled.visual, 'creative');
    // Make/render must not inject layout-edit (auto-reveal kills entrance emerges).
    assert.doesNotMatch(html, /apexplain-edit-ready/);
    assert.doesNotMatch(html, /apexplain-layout-edit/);
    assert.doesNotMatch(html, /revealSceneForEdit/);
    // Twemoji: copy SVGs + <img>, never dump hex/shortcode as visible text.
    assert.ok(fs.existsSync(path.join(compiled.dir, 'assets', '1f389.svg')));
    assert.ok(fs.existsSync(path.join(compiled.dir, 'assets', '1f35e.svg')));
    assert.match(html, /src="\.\/assets\/1f389\.svg"/);
    assert.match(html, /src="\.\/assets\/1f35e\.svg"/);
    assert.doesNotMatch(html, />1f389</);
    assert.doesNotMatch(html, />1f35e</);
    for (const id of Object.keys(scenes)) {
      assert.match(html, new RegExp(`data-scene-id="${id}"`));
    }
  });

  it('layoutEdit:true injects Review Free-form HTML editor runtime', async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'apexplain-hf-edit-'));
    const dir = path.join(tmp, 'demo');
    assert.equal(run(['init', dir, '--title', 'HF edit']).status, 0);
    fs.writeFileSync(
      path.join(dir, 'scenes.json'),
      JSON.stringify(
        {
          open: {
            title: 'Hi',
            html: '<h1 class="headline">Hi</h1>',
            tweens: [{ sel: '.headline', sentence: 0, from: { autoAlpha: 0 }, to: { autoAlpha: 1 } }],
          },
        },
        null,
        2,
      ),
    );
    fs.writeFileSync(path.join(dir, 'script.md'), '## open\nHello.\n');
    const project = loadProject(dir);
    const timeline = buildEstimatedTimeline(project);
    const compiled = compileHyperframesComposition(project, timeline, {
      log: () => {},
      layoutEdit: true,
    });
    const html = fs.readFileSync(compiled.htmlPath, 'utf8');
    assert.match(html, /apexplain-edit-ready/);
    assert.match(html, /apexplain-resize-start/);
    assert.match(html, /revealSceneForEdit/);
    assert.ok(fs.existsSync(path.join(compiled.dir, 'index.native.html')));
    const comps = fs.readdirSync(path.join(compiled.dir, 'compositions')).filter((n) => n.endsWith('.html'));
    assert.ok(comps.length >= 1);
    const sceneHtml = fs.readFileSync(path.join(compiled.dir, 'compositions', comps[0]), 'utf8');
    assert.match(sceneHtml, /<template>/);
    assert.match(sceneHtml, /data-var-text="open-title"/);
    const lint = await lintCompiledHyperframeTree(compiled.dir, { log: () => {}, failHard: true });
    assert.equal(hardFailFindings(lint.findings || []).length, 0);
  });

  it('slides visual keeps SoftIn compile path', () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'apexplain-hf-slides-'));
    const dir = path.join(tmp, 'demo');
    assert.equal(run(['init', dir, '--title', 'HF slides']).status, 0);
    const videoPath = path.join(dir, 'video.json');
    const video = JSON.parse(fs.readFileSync(videoPath, 'utf8'));
    video.visual = 'slides';
    fs.writeFileSync(videoPath, JSON.stringify(video, null, 2));
    fs.writeFileSync(
      path.join(dir, 'scenes.json'),
      JSON.stringify({ intro: { layout: 'title', title: 'Hi', subtitle: 'There' } }, null, 2),
    );
    fs.writeFileSync(path.join(dir, 'script.md'), '## intro\nHello.\n');
    const project = loadProject(dir);
    const timeline = buildEstimatedTimeline(project);
    const compiled = compileHyperframesComposition(project, timeline, { log: () => {} });
    assert.equal(compiled.visual, 'slides');
    const html = fs.readFileSync(compiled.htmlPath, 'utf8');
    assert.match(html, /soft-in|SoftIn|power2\.out/);
    assert.ok(fs.existsSync(path.join(compiled.dir, 'index.native.html')));
    assert.match(fs.readFileSync(path.join(compiled.dir, 'index.native.html'), 'utf8'), /data-composition-src=/);
  });

  it('findChrome returns a path when setup chrome cache exists', () => {
    const found = findChrome();
    // May be null on clean CI without setup — that is OK; just assert shape.
    if (found) {
      assert.ok(typeof found.path === 'string' && found.path.length > 0);
      assert.ok(typeof found.source === 'string');
      assert.ok(fs.existsSync(found.path));
    }
  });
});
