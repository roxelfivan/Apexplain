import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { ApexError } from '../src/errors.js';
import { outlineFromStoryboard, prepareAutogenerateStoryboard } from '../src/generate.js';
import { alignScenesToScriptIds, parseLlmExplainer } from '../src/llm/parse.js';
import {
  parseScript,
  repairScriptMarkdown,
  tokenizeNarration,
  speechChunks,
} from '../src/script.js';
import { stripDramaMarkup } from '../src/tts/drama-markup.js';

describe('repairScriptMarkdown', () => {
  it('strips meta chatter and slugifies soft headings', () => {
    const raw = `Here is the explainer:

## Open Hook
Hello there.

## How It Works
Step one.

## Close
Bye.
`;
    const { script, repairs } = repairScriptMarkdown(raw, {
      sceneIds: ['open', 'how', 'close'],
    });
    assert.ok(repairs.some((r) => /meta preamble|slugified/i.test(r)));
    const parsed = parseScript(script);
    assert.equal(parsed.scenes.length, 3);
    assert.ok(parsed.scenes.every((s) => s.spoken.trim()));
  });

  it('strips ## instruction so it never becomes a script scene', () => {
    const raw = `# Demo

## instruction
host is 旁白
speaker1 is 女生

## open
Hello.

## cafe
Hi.
`;
    const { script, instruction } = repairScriptMarkdown(raw);
    assert.match(instruction, /host is 旁白/);
    assert.ok(!/## instruction/.test(script));
    const parsed = parseScript(script);
    assert.deepEqual(
      parsed.scenes.map((s) => s.id),
      ['open', 'cafe'],
    );
  });

  it('merges real narration before first ## into that first scene', () => {
    const raw = `# Demo

大學是三年好還是四年好？敢情是四年制好。

## Scene-2
Come on, James.

## Scene-3
Bye.
`;
    const { script, repairs } = repairScriptMarkdown(raw, {
      sceneIds: ['scene-2', 'scene-3'],
    });
    assert.ok(repairs.some((r) => /merged leading narration/i.test(r)));
    const parsed = parseScript(script);
    assert.equal(parsed.title, 'Demo');
    assert.equal(parsed.scenes.length, 2);
    assert.equal(parsed.scenes[0].id, 'scene-2');
    assert.match(parsed.scenes[0].spoken, /大學/);
    assert.match(parsed.scenes[0].spoken, /Come on/);
    assert.equal(parsed.scenes[1].id, 'scene-3');
  });

  it('does not steal scenes.json ids when preamble sits above ## open', () => {
    const raw = `Here is the script:

## open
Hello open.

## cafe
Hello cafe.

## breakup
Bye.
`;
    const { script, repairs } = repairScriptMarkdown(raw, {
      sceneIds: ['open', 'cafe', 'breakup'],
    });
    const parsed = parseScript(script);
    assert.deepEqual(
      parsed.scenes.map((s) => s.id),
      ['open', 'cafe', 'breakup'],
    );
    assert.ok(!parsed.scenes.some((s) => /-2$/.test(s.id)));
    assert.ok(repairs.some((r) => /meta preamble|merged/i.test(r)));
  });

  it('wraps body into scenes.json keys when ## is missing', () => {
    const raw = `# Topic

First beat speech.

Second beat speech.
`;
    const { script, repairs } = repairScriptMarkdown(raw, {
      sceneIds: ['open', 'close'],
    });
    assert.ok(repairs.some((r) => /partitioned|wrapped/i.test(r)));
    const parsed = parseScript(script);
    assert.deepEqual(
      parsed.scenes.map((s) => s.id),
      ['open', 'close'],
    );
  });
});

describe('prepareAutogenerateStoryboard preflight', () => {
  it('normalizes Scene-N headings and activates uncommented boards', () => {
    const raw = `# Demo

大學開場旁白。

## Scene-2
Cafe talk.

## Scene-3
Breakup.
`;
    const { storyboard, active, repairs } = prepareAutogenerateStoryboard(raw);
    assert.equal(active, true);
    assert.ok(repairs.length || /## scene-2/.test(storyboard));
    assert.match(storyboard, /## scene-2/);
    assert.match(storyboard, /## scene-3/);
    // Leading prose merged into first scene — still one ## scene-2 block with 大學
    assert.match(storyboard, /大學/);
  });

  it('digests ## instruction and keeps open as first scene', () => {
    const raw = `# Come on, James

## instruction
host is 旁白
speaker1 is 女生
speaker2 is 男生主角

## open
開場。

## cafe
Cafe。

## breakup
Bye。
`;
    const { storyboard, instruction, active } = prepareAutogenerateStoryboard(raw);
    assert.equal(active, true);
    assert.match(instruction, /host is 旁白/);
    assert.match(storyboard, /## instruction/);
    const outline = outlineFromStoryboard(storyboard, { intent: 'topic', subject: 'james', lang: 'zh-HK' });
    assert.deepEqual(
      outline.map((b) => b.id),
      ['open', 'cafe', 'breakup'],
    );
    assert.equal(outline[0].role, 'open');
  });

  it('promotes leading casting notes to ## instruction', () => {
    const raw = `# Demo

host is 旁白
speaker1 is 女生

## open
Hello.
`;
    const { storyboard, instruction } = prepareAutogenerateStoryboard(raw);
    assert.match(instruction, /host is 旁白/);
    assert.match(storyboard, /## instruction/);
    assert.match(storyboard, /## open/);
    // Casting notes must not become open narration
    const openBody = storyboard.split(/## open/)[1] || '';
    assert.ok(!/host is 旁白/.test(openBody));
  });
});

describe('alignScenesToScriptIds', () => {
  it('remaps scenes.json keys by order when ids diverge', () => {
    const aligned = alignScenesToScriptIds(
      { open: { a: 1 }, cafe: { b: 2 }, breakup: { c: 3 } },
      ['open-2', 'cafe-2', 'breakup-2'],
    );
    assert.deepEqual(Object.keys(aligned), ['open-2', 'cafe-2', 'breakup-2']);
    assert.equal(aligned['open-2'].a, 1);
  });

  it('remaps starter intro/main/outro onto storyboard open/cafe/breakup', () => {
    const aligned = alignScenesToScriptIds(
      { intro: { a: 1 }, main: { b: 2 }, outro: { c: 3 } },
      ['open', 'cafe', 'breakup'],
    );
    assert.deepEqual(Object.keys(aligned), ['open', 'cafe', 'breakup']);
    assert.equal(aligned.open.a, 1);
    assert.equal(aligned.breakup.c, 3);
  });

  it('parseLlmExplainer survives open-2 style id drift', () => {
    const script = `Here is the script:\n\n## open\nHello.\n\n## cafe\nHi.\n\n## breakup\nBye.\n`;
    const scenes = {
      open: {
        html: '<h1 class="headline">O</h1>',
        tweens: [{ sel: '.headline', sentence: 0, dur: 0.3, from: { autoAlpha: 0 }, to: { autoAlpha: 1 } }],
      },
      cafe: {
        html: '<h1 class="headline">C</h1>',
        tweens: [{ sel: '.headline', sentence: 0, dur: 0.3, from: { autoAlpha: 0 }, to: { autoAlpha: 1 } }],
      },
      breakup: {
        html: '<h1 class="headline">B</h1>',
        tweens: [{ sel: '.headline', sentence: 0, dur: 0.3, from: { autoAlpha: 0 }, to: { autoAlpha: 1 } }],
      },
    };
    const parsed = parseLlmExplainer(JSON.stringify({ script, scenes }));
    assert.deepEqual(Object.keys(parsed.scenes).sort(), ['breakup', 'cafe', 'open']);
  });

  it('parseLlmExplainer remaps intro/main/outro SoftIn onto ## open/cafe/breakup', () => {
    const script = `## open\n大學開場。\n\n## cafe\nCafe。\n\n## breakup\nBye。\n`;
    const scenes = {
      intro: { layout: 'title', title: 'A', subtitle: 'x' },
      main: {
        layout: 'steps',
        cue: 'sentence',
        items: [{ icon: 'lightbulb', text: '一' }],
      },
      outro: { layout: 'title', title: 'B', subtitle: 'y' },
    };
    const parsed = parseLlmExplainer(JSON.stringify({ script, scenes }));
    assert.deepEqual(Object.keys(parsed.scenes), ['open', 'cafe', 'breakup']);
    assert.equal(parsed.scenes.open.title, 'A');
  });
});

describe('parseScript', () => {
  it('parses title, scenes, markers, pauses, and overrides', () => {
    const script = parseScript(`# Demo

## intro
Hello [#hook] world. [pause 0.4]
{API|A P I} rocks.

## outro {hold=1.5}
Bye.
`);
    assert.equal(script.title, 'Demo');
    assert.equal(script.scenes.length, 2);
    assert.equal(script.scenes[0].id, 'intro');
    assert.ok('hook' in script.scenes[0].marks);
    assert.equal(script.scenes[0].sentenceCount, 2);
    assert.match(script.scenes[0].spoken, /A P I/);
    assert.match(script.scenes[0].text, /API/);
    assert.equal(script.scenes[1].attrs.hold, 1.5);
  });

  it('parses string speaker scene attribute', () => {
    const script = parseScript(`## intro {speaker=expert}
Hello world.
`);
    assert.equal(script.scenes[0].attrs.speaker, 'expert');
  });

  it('parses @speaker: line prefixes into chunks', () => {
    const script = parseScript(`## dialog
@narrator: Hello there.
@expert: Here is the answer.
`);
    const chunks = speechChunks(script.scenes[0].units, { splitOnMarks: true });
    assert.ok(chunks.length >= 2);
    assert.equal(chunks[0].speakerId, 'narrator');
    assert.match(chunks[0].text, /Hello/);
    assert.ok(!/@narrator/.test(chunks[0].text));
    assert.equal(chunks[1].speakerId, 'expert');
    assert.match(script.scenes[0].text, /Hello there/);
    assert.ok(!/@expert/.test(script.scenes[0].text));
  });

  it('clears @speaker: at paragraph boundaries so scene default resumes', () => {
    const script = parseScript(`## intro {speaker=host}
@guest: Only this line.

Back to the host narrator.
`);
    const chunks = speechChunks(script.scenes[0].units, { splitOnMarks: true });
    assert.equal(chunks[0].speakerId, 'guest');
    assert.equal(chunks[1].speakerId, undefined);
  });

  it('ignores > notes and HTML comments', () => {
    const script = parseScript(`## main
> director note
Hello. <!-- skip this --> World.
`);
    assert.equal(script.scenes[0].text, 'Hello. World.');
  });

  it('rejects duplicate scene ids with path+rule', () => {
    assert.throws(
      () => parseScript('## a\nHi.\n## a\nBye.\n'),
      (err) => {
        assert.ok(err instanceof ApexError);
        assert.equal(err.rule, 'unique_id');
        assert.match(err.path, /script\.md/);
        return true;
      },
    );
  });
});

describe('tokenizeNarration', () => {
  it('splits words marks and pauses', () => {
    const units = tokenizeNarration('Say [#a] this [pause 0.2] now.');
    assert.deepEqual(
      units.map((u) => u.type),
      ['word', 'mark', 'word', 'pause', 'word'],
    );
  });

  it('treats brace groups without | as plain text (LLM-friendly)', () => {
    const units = tokenizeNarration('Visit {Tokyo} next.');
    assert.equal(
      units.filter((u) => u.type === 'word').map((u) => u.display).join(' '),
      'Visit Tokyo next.',
    );
  });

  it('still applies {shown|spoken} pronunciation overrides', () => {
    const units = tokenizeNarration('{API|A P I} rocks.');
    const words = units.filter((u) => u.type === 'word');
    assert.equal(words[0].display, 'API');
    assert.equal(words[0].spoken, 'A P I');
  });
});

describe('speechChunks', () => {
  it('splits on sentence endings', () => {
    const units = tokenizeNarration('One. Two!');
    const chunks = speechChunks(units);
    assert.equal(chunks.length, 2);
    assert.equal(chunks[0].text, 'One.');
    assert.equal(chunks[1].text, 'Two!');
  });

  it('keeps Drama directions and paired tags in TTS text', () => {
    const units = tokenizeNarration(
      '[calm, clear explainer] Cache cuts latency. The win is <emphasis>locality</emphasis>.',
    );
    assert.equal(units[0].type, 'direction');
    assert.equal(units[0].text, '[calm, clear explainer]');
    const tagOpen = units.find((u) => u.type === 'drama_tag' && u.raw === '<emphasis>');
    const tagClose = units.find((u) => u.type === 'drama_tag' && u.raw === '</emphasis>');
    assert.ok(tagOpen);
    assert.ok(tagClose);
    const chunks = speechChunks(units);
    assert.match(chunks[0].text, /\[calm, clear explainer\]/);
    assert.match(chunks[1].text, /<emphasis>locality<\/emphasis>/);
  });

  it('treats [short pause] as Drama direction, not apexplain silence', () => {
    const units = tokenizeNarration('Wait. [short pause] Go.');
    assert.equal(
      units.map((u) => u.type).join(','),
      'word,direction,word',
    );
    assert.equal(units[1].text, '[short pause]');
  });

  it('still treats [pause] / [pause 0.8] as timeline silence', () => {
    const units = tokenizeNarration('Wait. [pause] Go. [pause 0.8] Done.');
    assert.deepEqual(
      units.filter((u) => u.type === 'pause').map((u) => u.sec),
      [0.5, 0.8],
    );
  });
});

describe('stripDramaMarkup', () => {
  it('removes directions and the seven paired tags', () => {
    const raw =
      '[calm, clear] Cache cuts latency. <whisper>Really.</whisper> ' +
      '<emphasis>Go</emphasis> <soft>soft</soft> <fast>fast</fast> ' +
      '<slow>slow</slow> <stress>stress</stress> <forceful>force</forceful>.';
    const plain = stripDramaMarkup(raw);
    assert.equal(plain.includes('['), false);
    assert.equal(plain.includes('<'), false);
    assert.match(plain, /Cache cuts latency/);
    assert.match(plain, /Really/);
    assert.match(plain, /Go/);
  });
});

describe('parseScript Drama display', () => {
  it('omits Drama markup from scene.text but keeps it in spoken/chunks', () => {
    const script = parseScript(`## hook
[calm, clear explainer] The win is <emphasis>locality</emphasis>.
`);
    assert.equal(script.scenes[0].text, 'The win is locality.');
    assert.match(script.scenes[0].spoken, /\[calm, clear explainer\]/);
    assert.match(script.scenes[0].spoken, /<emphasis>locality<\/emphasis>/);
  });
});
