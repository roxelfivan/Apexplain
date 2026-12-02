import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  captionAt,
  formatCaptionText,
  sceneSpeakerIds,
  toSrt,
} from '../src/captions.js';

describe('caption speaker labels', () => {
  const speakers = {
    host: { label: 'Host', kokoro: 'af_heart' },
    guest: { label: 'Guest', kokoro: 'am_michael' },
  };

  it('formatCaptionText prefixes only when multiSpeaker', () => {
    const sent = { text: 'Hello.', speakerId: 'host' };
    assert.equal(formatCaptionText(sent, { multiSpeaker: false, speakers }), 'Hello.');
    assert.equal(formatCaptionText(sent, { multiSpeaker: true, speakers }), 'Host: Hello.');
    assert.equal(
      formatCaptionText(sent, { multiSpeaker: true, speakers: {} }),
      'host: Hello.',
    );
  });

  it('sceneSpeakerIds and captionAt use labels when ≥2 speakers', () => {
    const scene = {
      sentences: [
        { index: 0, start: 0, dur: 1, text: 'Hi.', speakerId: 'host' },
        { index: 1, start: 1.2, dur: 1, text: 'Hey.', speakerId: 'guest' },
      ],
    };
    assert.deepEqual(sceneSpeakerIds(scene).sort(), ['guest', 'host']);
    assert.equal(captionAt(scene, 0.1, { speakers }), 'Host: Hi.');
    assert.equal(captionAt(scene, 1.3, { speakers }), 'Guest: Hey.');

    const solo = {
      sentences: [{ index: 0, start: 0, dur: 1, text: 'Only me.', speakerId: 'host' }],
    };
    assert.equal(captionAt(solo, 0.1, { speakers }), 'Only me.');
  });

  it('toSrt prefixes multi-speaker scenes', () => {
    const timeline = {
      scenes: [
        {
          start: 0,
          sentences: [
            { index: 0, start: 0, dur: 1, text: 'A', speakerId: 'host' },
            { index: 1, start: 1.1, dur: 1, text: 'B', speakerId: 'guest' },
          ],
        },
      ],
    };
    const srt = toSrt(timeline, { speakers });
    assert.match(srt, /Host: A/);
    assert.match(srt, /Guest: B/);
  });
});
