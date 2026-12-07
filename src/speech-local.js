/**
 * On-device macOS speech recognition (Speech.framework). No network.
 */
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ApexError } from './errors.js';
import { ffmpegPath } from './ffmpeg.js';
import { cacheRoot } from './models.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const SWIFT_SRC = path.resolve(here, '../scripts/speech_transcribe.swift');
const SWIFT_PLIST = path.resolve(here, '../scripts/speech_transcribe.plist');

const LOCALES = {
  en: 'en-US',
  'zh-CN': 'zh-CN',
  'zh-HK': 'zh-HK',
};

function speechAppPath() {
  return path.join(cacheRoot(), 'ApexplainSpeech.app');
}

export function speechBinaryPath() {
  return path.join(speechAppPath(), 'Contents', 'MacOS', 'speech-transcribe');
}

function bundleInfoPlist() {
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>CFBundleIdentifier</key>
  <string>com.apexplain.speech-transcribe</string>
  <key>CFBundleName</key>
  <string>Apexplain Speech</string>
  <key>CFBundleExecutable</key>
  <string>speech-transcribe</string>
  <key>CFBundlePackageType</key>
  <string>APPL</string>
  <key>CFBundleVersion</key>
  <string>1</string>
  <key>CFBundleShortVersionString</key>
  <string>1.0</string>
  <key>LSUIElement</key>
  <true/>
  <key>NSSpeechRecognitionUsageDescription</key>
  <string>Apexplain transcribes a Live voice recording on this Mac. Audio is not sent to a speech service.</string>
  <key>NSMicrophoneUsageDescription</key>
  <string>Apexplain transcribes a Live voice recording on this Mac.</string>
</dict>
</plist>
`;
}

/** Build a tiny app bundle so macOS TCC accepts on-device speech recognition. */
export function ensureSpeechBinary() {
  const app = speechAppPath();
  const bin = speechBinaryPath();
  const newestSrc = Math.max(fs.statSync(SWIFT_SRC).mtimeMs, fs.statSync(SWIFT_PLIST).mtimeMs);
  if (fs.existsSync(bin) && fs.statSync(bin).mtimeMs >= newestSrc) return app;
  fs.mkdirSync(path.dirname(bin), { recursive: true });
  fs.writeFileSync(path.join(app, 'Contents', 'Info.plist'), bundleInfoPlist());
  const compiled = spawnSync(
    'swiftc',
    [
      '-O',
      '-o',
      bin,
      SWIFT_SRC,
      '-Xlinker',
      '-sectcreate',
      '-Xlinker',
      '__TEXT',
      '-Xlinker',
      '__info_plist',
      '-Xlinker',
      path.join(app, 'Contents', 'Info.plist'),
    ],
    { encoding: 'utf8' },
  );
  if (compiled.status !== 0) {
    const detail = (compiled.stderr || compiled.stdout || 'swiftc failed').slice(0, 500);
    throw new ApexError(`local speech compiler failed: ${detail}`, {
      code: 'speech_compile',
      rule: 'speech',
      hint: 'Install Xcode command line tools (xcode-select --install).',
    });
  }
  const signed = spawnSync('codesign', ['--force', '--deep', '--sign', '-', app], { encoding: 'utf8' });
  if (signed.status !== 0) {
    throw new ApexError(`could not sign local speech helper: ${signed.stderr || signed.stdout}`, {
      code: 'speech_compile',
      rule: 'speech',
    });
  }
  return app;
}

export function localeForLiveLang(lang) {
  return LOCALES[lang] || 'zh-HK';
}

/**
 * Transcribe a browser recording (webm/mp4/wav bytes) with on-device Cantonese by default.
 * @returns {{ text: string, locale: string, onDevice: boolean }}
 */
export function transcribeRecording(buffer, lang = 'zh-HK') {
  if (!Buffer.isBuffer(buffer) || buffer.length < 400) {
    throw new ApexError('Recording is empty', {
      code: 'missing_audio',
      path: 'audio',
      rule: 'required',
    });
  }
  const locale = localeForLiveLang(lang);
  const stamp = `${process.pid}-${Date.now()}`;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'apexplain-live-'));
  const src = path.join(dir, `take-${stamp}.audio`);
  const wav = path.join(dir, `take-${stamp}.wav`);
  try {
    fs.writeFileSync(src, buffer);
    const ff = spawnSync(
      ffmpegPath(),
      ['-hide_banner', '-y', '-i', src, '-ac', '1', '-ar', '16000', wav],
      { encoding: 'utf8' },
    );
    if (ff.status !== 0 || !fs.existsSync(wav)) {
      throw new ApexError('Could not read the recording', {
        code: 'bad_audio',
        path: 'audio',
        rule: 'ffmpeg',
        hint: String(ff.stderr || '').slice(-180),
      });
    }
    const app = ensureSpeechBinary();
    const stdoutPath = path.join(dir, 'speech-out.txt');
    const stderrPath = path.join(dir, 'speech-err.txt');
    const run = spawnSync(
      'open',
      ['-n', '-W', '-a', app, '--stdout', stdoutPath, '--stderr', stderrPath, '--args', wav, locale],
      { encoding: 'utf8', timeout: 120000 },
    );
    const stdout = fs.existsSync(stdoutPath) ? fs.readFileSync(stdoutPath, 'utf8') : '';
    const stderr = fs.existsSync(stderrPath) ? fs.readFileSync(stderrPath, 'utf8') : '';
    if (!stdout.trim()) {
      const detail = String(stderr || run.stderr || run.signal || 'local speech failed').trim().slice(0, 300);
      const denied = /denied|restricted|notDetermined|unauthorized/i.test(detail);
      throw new ApexError(
        denied
          ? 'Allow Speech Recognition for this app in System Settings → Privacy & Security → Speech Recognition, then record again.'
          : `Local speech recognition failed: ${detail}`,
        {
          code: denied ? 'speech_denied' : 'speech_failed',
          path: 'audio',
          rule: 'speech',
          hint: 'Recognition stays on this Mac (on-device). No audio is sent to a speech service.',
        },
      );
    }
    let payload;
    try {
      payload = JSON.parse(stdout.trim());
    } catch {
      throw new ApexError('Local speech recognition returned no transcript', {
        code: 'speech_failed',
        path: 'audio',
        rule: 'speech',
      });
    }
    const text = String(payload.text || '').replace(/\s+/g, ' ').trim();
    if (!text) {
      throw new ApexError('No words recognized. Speak a sentence, then stop.', {
        code: 'missing_text',
        path: 'text',
        rule: 'required',
      });
    }
    return { text, locale: payload.locale || locale, onDevice: payload.onDevice !== false };
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}
