import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  buildAutogenerateSystemPrompt,
  loadSkillMarkdown,
  skillBodyForAutogenerate,
  storyboardRequestsDialogue,
  stripFrontmatter,
} from '../src/skill-guidance.js';
import { layoutFor } from '../src/generate.js';

describe('skill-guidance', () => {
  it('Creative skill excerpt drops SoftIn layout noise', () => {
    const raw = loadSkillMarkdown({ force: true });
    assert.match(raw, /^---/);
    const body = skillBodyForAutogenerate(raw, { slidesMode: false });
    assert.doesNotMatch(body, /^---/);
    assert.doesNotMatch(body, /^## Commands/m);
    assert.doesNotMatch(body, /## Professional layout/);
    assert.doesNotMatch(body, /Motion personality/);
    assert.doesNotMatch(body, /Stage the slide/);
    assert.doesNotMatch(body, /put `motion` on scenes/);
    assert.match(body, /## HyperFrames free-form/);
    assert.match(body, /script.md is the editable VO|script.md as VO clock|editable VO source/);
    assert.match(body, /HyperFrames production loop|HyperFrames loop/);
    assert.match(body, /contract pick-list/);
    assert.match(body, /## Answer-first copy/);
    assert.match(body, /## Spoken craft/);
    assert.match(body, /Reading floor/);
    assert.match(body, /## Visual coherence/);
    assert.match(body, /## Data honesty/);
    assert.match(body, /## Storyboard \/ beat recipes/);
    assert.match(body, /## Script rules/);
    assert.match(body, /## Post-generate checklist/);
    assert.match(body, /Returning token|concrete emoji/);
  });

  it('slides skill body keeps SoftIn sections', () => {
    const body = skillBodyForAutogenerate(loadSkillMarkdown({ force: true }), {
      slidesMode: true,
    });
    assert.match(body, /## Professional layout/);
    assert.match(body, /Motion personality/);
    assert.match(body, /2–4 items/);
    assert.match(body, /Free-form beat patterns/);
  });

  it('Creative system prompt is lean and free-form first', () => {
    const p = buildAutogenerateSystemPrompt({ lang: 'en', boardActive: false });
    assert.match(p, /Master skill catalog/);
    assert.match(p, /Apexplain skill \(craft\)|Creative free-form/);
    assert.match(p, /Autogenerate output contract/);
    assert.match(p, /exactSpeech/);
    assert.match(p, /ALWAYS per-scene motion|per-scene motion/);
    assert.match(p, /free-form html\+tweens|free-form "html"/);
    assert.match(p, /"tweens"|tweens/);
    assert.match(p, /DEFAULT visual system: apexplain pattern|Free-form patterns/);
    assert.match(p, /lt-clean-bar|captionSkin|transition/);
    // HyperUI guidance: PRIORITY line when installed; "not installed" fallback otherwise.
    assert.match(
      p,
      /PRIORITY: apexplain pattern|pattern classes first|HyperUI optional \(not installed\)/,
    );
    assert.doesNotMatch(p, /## Professional layout/);
    assert.doesNotMatch(p, /Motion personality/);
    assert.doesNotMatch(p, /application\/inputs/);
    assert.doesNotMatch(p, /globe-wire/);
    assert.ok(p.length < 24000, `Creative prompt still too large (${p.length})`);
    assert.ok(
      p.indexOf('Master skill catalog') < p.indexOf('# Apexplain skill'),
      'catalog must precede skill craft',
    );
    const slides = buildAutogenerateSystemPrompt({
      lang: 'en',
      boardActive: false,
      slidesMode: true,
    });
    assert.match(slides, /SoftIn layouts \(this run\)|SoftIn layouts from Master/);
    assert.match(slides, /layoutHints/);
    assert.doesNotMatch(slides, /DEFAULT visual system: apexplain pattern/);
    assert.match(p, /HARD craft|Reading floor|reading floor/i);
    assert.match(p, /FAMILIAR/);
    assert.match(p, /script\.md VO|editable VO|script\.md narration/);
    assert.match(p, /Checklist:/);
    const withLen = buildAutogenerateSystemPrompt({ lang: 'en', targetSeconds: 75 });
    assert.match(withLen, /about 75 seconds/);
    assert.match(withLen, /LENGTH \(read first/);
    assert.ok(
      withLen.indexOf('LENGTH (read first') < withLen.indexOf('Master skill catalog'),
    );
    const withHint = buildAutogenerateSystemPrompt({
      lang: 'en',
      targetSeconds: 90,
      lengthHint: 'HARD length requirement: finished video ≈90s',
    });
    assert.match(withHint, /HARD length requirement: finished video ≈90s/);
    assert.match(withHint, /scriptSkeleton/);
  });

  it('gates Drama performance craft on ttsEngine', () => {
    const drama = buildAutogenerateSystemPrompt({ lang: 'zh-CN', ttsEngine: 'drama' });
    assert.match(drama, /Drama 3 performance/);
    const kokoro = buildAutogenerateSystemPrompt({ lang: 'en', ttsEngine: 'kokoro' });
    assert.match(kokoro, /not Drama/);
    assert.doesNotMatch(kokoro, /## Drama 3 performance \(this run uses Drama TTS\)/);
  });

  it('includes multi-speaker casting with known ids', () => {
    const p = buildAutogenerateSystemPrompt({
      lang: 'en',
      speakerIds: ['host', 'guest', 'expert'],
      speakers: {
        host: { label: 'Host' },
        guest: { label: 'Guest' },
        expert: { label: 'Expert' },
      },
      dialogueRequested: true,
      ttsEngine: 'kokoro',
    });
    assert.match(p, /HARD confine|Speakers tab confinement/);
    assert.match(p, /host/);
    assert.match(p, /guest/);
    assert.match(p, /expert/);
    assert.match(p, /Cast ONLY these ids|ONLY cast/);
    assert.match(p, /not a subset|ALL ids/);
  });

  it('requires Exact Speech from storyboard when boardActive', () => {
    const p = buildAutogenerateSystemPrompt({ lang: 'en', boardActive: true });
    assert.match(p, /HARD Exact Speech/);
    assert.match(p, /storyboard/);
  });

  it('detects dialogue asks including dialog / 所有 Speakers', () => {
    assert.equal(storyboardRequestsDialogue('multi-speaker dialogue'), true);
    assert.equal(storyboardRequestsDialogue('所有 Speakers'), true);
    assert.equal(storyboardRequestsDialogue('plain outline'), false);
  });

  it('documents Drama craft in the skill body', () => {
    const body = skillBodyForAutogenerate(loadSkillMarkdown({ force: true }), {
      slidesMode: false,
    });
    assert.match(body, /Drama 3 performance/);
    assert.match(body, /<emphasis>/);
  });

  it('stripFrontmatter is idempotent on body-only text', () => {
    const body = skillBodyForAutogenerate(loadSkillMarkdown({ force: true }), {
      slidesMode: true,
    });
    assert.equal(stripFrontmatter(body), body);
  });
});

describe('layoutFor skill alignment', () => {
  it('maps one big number beats to stat', () => {
    assert.equal(layoutFor('number', 'One big number'), 'stat');
  });
});
