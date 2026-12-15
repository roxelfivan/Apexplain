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
  it('loads SKILL.md without frontmatter for autogenerate', () => {
    const raw = loadSkillMarkdown({ force: true });
    assert.match(raw, /^---/);
    const body = skillBodyForAutogenerate(raw);
    assert.doesNotMatch(body, /^---/);
    assert.doesNotMatch(body, /^## Commands/m);
    assert.match(body, /## HyperFrames free-form/);
    assert.match(body, /## Script rules/);
    assert.match(body, /put `motion` on scenes/);
    assert.match(body, /countUp/);
    assert.match(body, /## Professional layout/);
    assert.match(body, /## Answer-first copy/);
    assert.match(body, /## Spoken craft/);
    assert.match(body, /Motion ↔ speech/);
    assert.match(body, /## Visual coherence/);
    assert.match(body, /Chrome as story/);
    assert.match(body, /## Data honesty/);
    assert.match(body, /## Storyboard \/ beat recipes/);
    assert.match(body, /## Post-generate checklist/);
    assert.match(body, /2–4 items/);
    assert.match(body, /Motion personality/);
    assert.match(body, /Returning token/);
    assert.match(body, /Reading floor/);
    assert.match(body, /Stage the slide/);
  });

  it('system prompt embeds the skill and output contract', () => {
    const p = buildAutogenerateSystemPrompt({ lang: 'en', boardActive: false });
    assert.match(p, /source of truth/);
    assert.match(p, /stat/);
    assert.match(p, /globe-wire/);
    assert.match(p, /Autogenerate output contract/);
    assert.match(p, /exactSpeech/);
    assert.match(p, /ALWAYS include a per-scene "motion"/);
    assert.match(p, /FREE-FORM HTML/);
    assert.match(p, /"html"/);
    assert.match(p, /"tweens"/);
    assert.match(p, /Do NOT round-robin/);
    assert.match(p, /HARD professional free-form copy/);
    assert.match(p, /SoftIn slide layouts are OFF|SoftIn slides OFF/);
    const slides = buildAutogenerateSystemPrompt({ lang: 'en', boardActive: false, slidesMode: true });
    assert.match(slides, /SoftIn slide layouts \(user opted in\)/);
    assert.match(slides, /layoutHints/);
    assert.doesNotMatch(slides, /FREE-FORM HTML/);
    assert.match(p, /HARD answer-first/);
    assert.match(p, /HARD data honesty/);
    assert.match(p, /metaphor family/);
    assert.match(p, /Returning token/);
    assert.match(p, /Reading floor/);
    assert.match(p, /Motion personality/);
    assert.match(p, /Checklist before finishing/);
    assert.doesNotMatch(p, /omit unless/);
    const withLen = buildAutogenerateSystemPrompt({ lang: 'en', targetSeconds: 75 });
    assert.match(withLen, /about 75 seconds/);
    assert.match(withLen, /LENGTH \(read first/);
    assert.ok(withLen.indexOf('LENGTH (read first') < withLen.indexOf('Apexplain skill'));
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
    assert.match(drama, /<emphasis>/);
    assert.match(drama, /zh-CN/);
    assert.match(drama, /\[short pause\]/);
    const kokoro = buildAutogenerateSystemPrompt({ lang: 'en', ttsEngine: 'kokoro' });
    assert.doesNotMatch(kokoro, /Drama 3 performance \(this run/);
    assert.match(kokoro, /TTS is not Drama/);
  });

  it('includes multi-speaker casting with known ids', () => {
    const p = buildAutogenerateSystemPrompt({
      lang: 'en',
      ttsEngine: 'kokoro',
      speakerIds: ['host', 'guest'],
    });
    assert.match(p, /Multi-speaker casting/);
    assert.match(p, /host, guest/);
    assert.match(p, /\{speaker=/);
    assert.doesNotMatch(p, /HARD: every id in/);
    const dialogue = buildAutogenerateSystemPrompt({
      lang: 'en',
      ttsEngine: 'kokoro',
      speakerIds: ['host', 'guest', 'expert'],
      speakers: {
        host: { label: 'Host' },
        guest: { label: 'Guest' },
        expert: { label: 'Expert' },
      },
      dialogueRequested: true,
    });
    assert.match(dialogue, /host \(Host\)/);
    assert.match(dialogue, /every id in \[host, guest, expert\]/i);
    assert.match(dialogue, /even distribution/);
    assert.match(dialogue, /ALL Speakers-tab ids|EVERY listed id|every Speakers id/i);
    const vocello = buildAutogenerateSystemPrompt({
      lang: 'zh-HK',
      ttsEngine: 'vocello',
      speakerIds: ['host', 'guest'],
      dialogueRequested: true,
    });
    assert.match(vocello, /Vocello stays single-voice/);
    assert.match(vocello, /Drama\/Kokoro use these assignments/);
    assert.match(vocello, /every Speakers id/i);
  });

  it('requires Exact Speech from storyboard when boardActive', () => {
    const withBoard = buildAutogenerateSystemPrompt({ lang: 'en', boardActive: true });
    assert.match(withBoard, /HARD Exact Speech/);
    assert.match(withBoard, /preserve the storyboard/);
    const noBoard = buildAutogenerateSystemPrompt({ lang: 'en', boardActive: false });
    assert.doesNotMatch(noBoard, /HARD Exact Speech/);
  });

  it('detects dialogue asks including dialog / 所有 Speakers', () => {
    assert.equal(storyboardRequestsDialogue('Add dialog of each speaker'), true);
    assert.equal(storyboardRequestsDialogue('MULTI-SPEAKER：用所有 Speakers'), true);
    assert.equal(storyboardRequestsDialogue('## open\nHook only'), false);
  });

  it('documents Drama craft in the skill body', () => {
    const body = skillBodyForAutogenerate(loadSkillMarkdown({ force: true }));
    assert.match(body, /Drama 3 performance/);
    assert.match(body, /<forceful>/);
  });

  it('stripFrontmatter is idempotent on body-only text', () => {
    assert.equal(stripFrontmatter('# Hi\n'), '# Hi');
  });
});

describe('layoutFor skill alignment', () => {
  it('maps one big number beats to stat', () => {
    assert.equal(layoutFor('topic', 'Key percent rate'), 'stat');
  });
});
