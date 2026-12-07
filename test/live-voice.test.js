import assert from 'node:assert/strict';
import { after, describe, it } from 'node:test';
import { liveCloneWavName, resetLiveVoiceWorker, synthesizeLiveVoice } from '../src/live-voice.js';
import { DRAMA_VOICE_MTR } from '../src/tts/drama-voices.js';
import { readWavBuffer } from '../src/wav.js';

process.env.APEXPLAIN_TTS = 'mock';

describe('live voice', () => {
  after(async () => {
    await resetLiveVoiceWorker();
  });

  it('names a clone wav from the voice and the first 5 characters', () => {
    assert.equal(liveCloneWavName('Thomas', '你好世界嗎 extra'), 'Thomas_你好世界嗎.wav');
    assert.equal(liveCloneWavName('林雪', 'hello there'), '林雪_hello.wav');
    assert.equal(liveCloneWavName('Thomas', 'hi'), 'Thomas_hi.wav');
  });

  it('rejects an empty transcript', async () => {
    await assert.rejects(
      () => synthesizeLiveVoice({ text: '   ', voiceId: DRAMA_VOICE_MTR, lang: 'zh-HK' }),
      /transcript is empty/,
    );
  });

  it('rejects none and unknown clones', async () => {
    await assert.rejects(
      () => synthesizeLiveVoice({ text: 'Hello.', voiceId: 'none', lang: 'en' }),
      /Pick a voice clone/,
    );
    await assert.rejects(
      () => synthesizeLiveVoice({ text: 'Hello.', voiceId: 'not-a-real-clone', lang: 'en' }),
      /Unknown voice clone/,
    );
  });

  it('returns WAV bytes for the requested clone', async () => {
    const result = await synthesizeLiveVoice({
      text: 'Hello from the booth.',
      voiceId: DRAMA_VOICE_MTR,
      lang: 'en',
    });
    assert.equal(result.voiceId, DRAMA_VOICE_MTR);
    assert.equal(result.language, 'en');
    assert.equal(result.wav.toString('ascii', 0, 4), 'RIFF');
    const parsed = readWavBuffer(result.wav);
    assert.ok(parsed.duration > 0);
  });
});
