import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  hardFailFindings,
  lintCompiledHyperframe,
  summarizeLintFindings,
} from '../src/hyperframes/hf-lint.js';

const MINIMAL_OK = `<!DOCTYPE html>
<html lang="en">
<head><meta charset="UTF-8" /><title>t</title></head>
<body>
  <div id="stage" data-composition-id="apexplain" data-start="0" data-duration="2" data-width="1280" data-height="720">
    <section class="clip" id="scene-open" data-start="0" data-duration="2" data-track-index="0">
      <div class="scene-inner"><h1 id="hero">Hi</h1></div>
    </section>
  </div>
  <script>
    const tl = gsap.timeline({ paused: true });
    tl.fromTo('#hero', { autoAlpha: 0 }, { autoAlpha: 1, duration: 0.4 }, 0);
    window.__timelines = window.__timelines || {};
    window.__timelines.apexplain = tl;
    tl.seek(0);
  </script>
</body>
</html>`;

const MISSING_REGISTRY = `<!DOCTYPE html>
<html><body>
  <div id="stage" data-composition-id="apexplain" data-start="0" data-duration="2" data-width="1280" data-height="720">
    <section class="clip" id="s1" data-start="0" data-duration="2" data-track-index="0"><div>x</div></section>
  </div>
  <script>const tl = gsap.timeline({ paused: true }); tl.seek(0);</script>
</body></html>`;

describe('summarizeLintFindings', () => {
  it('collapses duplicate codes', () => {
    const lines = summarizeLintFindings(
      [
        { code: 'css_transition_used', severity: 'warning', message: 'a' },
        { code: 'css_transition_used', severity: 'warning', message: 'b' },
        { code: 'css_transition_used', severity: 'warning', message: 'c' },
        { code: 'other', severity: 'info', message: 'z' },
      ],
      10,
    );
    assert.equal(lines.length, 2);
    assert.match(lines[0], /css_transition_used ×3/);
    assert.match(lines[1], /\[info\] other/);
  });
});

describe('hardFailFindings', () => {
  it('only keeps structural error-severity codes', () => {
    const hard = hardFailFindings([
      { code: 'missing_timeline_registry', severity: 'error', message: 'x' },
      { code: 'gsap_infinite_repeat', severity: 'warning', message: 'finite window' },
      { code: 'font_family_without_font_face', severity: 'error', message: 'font' },
    ]);
    assert.equal(hard.length, 1);
    assert.equal(hard[0].code, 'missing_timeline_registry');
  });
});

describe('lintCompiledHyperframe', () => {
  it('logs and does not throw on typical soft findings', async () => {
    const logs = [];
    const result = await lintCompiledHyperframe(MINIMAL_OK, {
      log: (m) => logs.push(m),
      failHard: true,
    });
    assert.ok(result);
    assert.ok(logs.some((l) => /hyperframes lint/.test(l)));
  });

  it('throws on missing timeline registry', async () => {
    await assert.rejects(
      () =>
        lintCompiledHyperframe(MISSING_REGISTRY, {
          log: () => {},
          failHard: true,
        }),
      (err) => {
        assert.match(String(err.message), /missing_timeline_registry|hf_lint|hyperframes lint/i);
        return true;
      },
    );
  });

  it('can demote hard fails when failHard is false', async () => {
    const result = await lintCompiledHyperframe(MISSING_REGISTRY, {
      log: () => {},
      failHard: false,
    });
    assert.ok(hardFailFindings(result.findings).length >= 1);
  });
});
