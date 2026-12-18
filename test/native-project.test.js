import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  bindOnScreenTitleVar,
  localizeAnims,
  remapSceneSelector,
  sceneCompositionHtml,
} from '../src/hyperframes/native-project.js';

describe('native HyperFrames project helpers', () => {
  it('remaps flattened scene selectors onto #root', () => {
    assert.equal(remapSceneSelector('#scene-open .headline', 'scene-open'), '#root .headline');
    assert.equal(remapSceneSelector('#scene-open', 'scene-open'), '#root .scene-inner');
  });

  it('localizes anim times to the scene clock', () => {
    const local = localizeAnims(
      [{ sceneId: 'open', sel: '#scene-open .headline', at: 2.4, dur: 0.4 }],
      { id: 'open', start: 2 },
      'scene-open',
    );
    assert.equal(local.length, 1);
    assert.equal(local[0].at, 0.4);
    assert.equal(local[0].sel, '#root .headline');
  });

  it('binds on-screen title vars, not spoken VO', () => {
    const { html, vars } = bindOnScreenTitleVar(
      '<h1 class="headline">Cache cuts latency</h1>',
      'open',
      { title: 'Cache cuts latency' },
    );
    assert.match(html, /data-var-text="open-title"/);
    assert.equal(vars[0].default, 'Cache cuts latency');
  });

  it('wraps a scene file in template + timeline registry', () => {
    const html = sceneCompositionHtml({
      compositionId: 'scene-open',
      width: 1920,
      height: 1080,
      innerHtml: '<h1 class="headline">Hi</h1>',
      anims: [],
    });
    assert.match(html, /<template>/);
    assert.match(html, /data-composition-id="scene-open"/);
    assert.match(html, /window\.__timelines\["scene-open"\]/);
  });
});
