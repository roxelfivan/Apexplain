import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { describe, it } from 'node:test';
import {
  captionStyleOverrideCss,
  shouldBurnCaptions,
  validateCaptionStyle,
} from '../src/caption-style.js';
import { loadProject } from '../src/project.js';
import { buildEstimatedTimeline } from '../src/timeline.js';
import { compileHyperframesComposition } from '../src/hyperframes/compile.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const bin = path.join(root, 'bin', 'apexplain.js');

function run(args) {
  return spawnSync(process.execPath, [bin, ...args], {
    cwd: root,
    encoding: 'utf8',
    env: { ...process.env, APEXPLAIN_TTS: 'mock', APEXPLAIN_HYPERFRAMES: 'mock' },
  });
}

describe('captionStyle', () => {
  it('validates colour, font, size, and align', () => {
    const style = validateCaptionStyle({
      color: '#ffee00',
      font: 'serif',
      weight: 700,
      italic: true,
      size: 48,
      align: 'left',
      background: false,
    });
    assert.equal(style.color, '#ffee00');
    assert.equal(style.align, 'left');
    assert.equal(style.size, 48);
    assert.throws(() => validateCaptionStyle({ color: 'red; background:url(x)' }));
    assert.throws(() => validateCaptionStyle({ font: 'comic' }));
    assert.throws(() => validateCaptionStyle({ size: 8 }));
    assert.throws(() => validateCaptionStyle({ align: 'justify' }));
  });

  it('lets explicit captions off win over 9:16 and non-pill skins', () => {
    assert.equal(shouldBurnCaptions({ size: '9:16', captions: false }, 'karaoke'), false);
    assert.equal(shouldBurnCaptions({ size: '9:16', captions: 'off' }, 'pill'), false);
    assert.equal(shouldBurnCaptions({ size: '9:16', captions: 'auto' }, 'pill'), true);
    assert.equal(shouldBurnCaptions({ size: '16:9', captions: 'auto' }, 'pill'), false);
    assert.equal(shouldBurnCaptions({ size: '16:9', captions: true }, 'pill'), true);
    assert.equal(shouldBurnCaptions({ size: '16:9', captions: 'auto' }, 'kinetic'), true);
  });

  it('emits override CSS after the skin rules', () => {
    const css = captionStyleOverrideCss({
      color: '#112233',
      size: 36,
      align: 'right',
      font: 'mono',
    });
    assert.match(css, /#112233/);
    assert.match(css, /36px/);
    assert.match(css, /flex-end/);
    assert.match(css, /ui-monospace/);
  });

  it('Make compile adopts video.json captionStyle', () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'apexplain-cap-'));
    const dir = path.join(tmp, 'demo');
    assert.equal(run(['init', dir, '--title', 'Captions']).status, 0);

    const videoPath = path.join(dir, 'video.json');
    const video = JSON.parse(fs.readFileSync(videoPath, 'utf8'));
    video.captions = true;
    video.captionSkin = 'kinetic';
    video.captionStyle = {
      color: '#abcdef',
      font: 'serif',
      size: 40,
      align: 'left',
      italic: true,
    };
    fs.writeFileSync(videoPath, JSON.stringify(video, null, 2) + '\n');

    const project = loadProject(dir);
    assert.equal(project.video.captionStyle.color, '#abcdef');
    const timeline = buildEstimatedTimeline(project);
    const compiled = compileHyperframesComposition(project, timeline, { log: () => {} });
    const html = fs.readFileSync(compiled.htmlPath, 'utf8');
    assert.equal(compiled.burnCaptions, true);
    assert.match(html, /captionStyle overrides/);
    assert.match(html, /#abcdef/);
    assert.match(html, /40px/);
    assert.match(html, /flex-start/);
    assert.match(html, /font-style: italic/);
  });
});
