import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { ApexError } from '../src/errors.js';
import { parseScript, tokenizeNarration, speechChunks } from '../src/script.js';
import { stripDramaMarkup } from '../src/tts/drama-markup.js';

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
