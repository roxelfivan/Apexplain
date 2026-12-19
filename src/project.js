/**
 * Load and validate an Apexplain project directory.
 */
import fs from 'node:fs';
import path from 'node:path';
import { ApexError } from './errors.js';
import { resolveMotion, validateMotion } from './motion.js';
import { validateMusic } from './music.js';
import { projectPaths } from './paths.js';
import { parseScript } from './script.js';
import { crossCheck, ensureScenesMatchScript, validateScenes } from './scenes.js';
import { defaultVoiceForLang, KOKORO_VOICES } from './tts/config.js';
import { validateCaptionStyle } from './caption-style.js';
import { validateRegistryVideoFields } from './hyperframes/registry.js';

const SIZES = new Set(['16:9', '9:16']);
const THEMES = new Set(['studio', 'dark']);
const LANGS = new Set(['en', 'zh-HK', 'zh-CN']);
const SPEAKER_ID_RE = /^[a-z0-9][a-z0-9-]{0,39}$/;

export { LANGS };

/** Traditional/Simplified Chinese project langs (CJK timing + fonts). */
export function isCjkLang(lang) {
  return lang === 'zh-HK' || lang === 'zh-CN';
}

function readJson(file, label) {
  let raw;
  try {
    raw = fs.readFileSync(file, 'utf8');
  } catch {
    throw new ApexError(`missing ${label}`, {
      code: 'missing_file',
      path: label,
      rule: 'required_file',
      hint: 'Run apexplain init <dir> first, or restore the file.',
    });
  }
  try {
    return JSON.parse(raw);
  } catch (e) {
    throw new ApexError(`${label} is not valid JSON: ${e.message}`, {
      code: 'bad_json',
      path: label,
      rule: 'json',
    });
  }
}

function validateVideo(video) {
  if (!video || typeof video !== 'object' || Array.isArray(video)) {
    throw new ApexError('video.json must be an object', {
      code: 'bad_video',
      path: 'video.json',
      rule: 'object',
    });
  }
  if (video.size != null && !SIZES.has(video.size)) {
    throw new ApexError(`size must be 16:9 or 9:16, not "${video.size}"`, {
      code: 'bad_video',
      path: 'video.json/size',
      rule: 'enum',
    });
  }
  if (video.theme != null && !THEMES.has(video.theme)) {
    throw new ApexError(`theme must be studio or dark, not "${video.theme}"`, {
      code: 'bad_video',
      path: 'video.json/theme',
      rule: 'enum',
    });
  }
  const visualRaw =
    video.visual != null
      ? String(video.visual).trim().toLowerCase()
      : video.style != null
        ? String(video.style).trim().toLowerCase()
        : 'creative';
  if (visualRaw && !['creative', 'slides', 'slide', 'classic'].includes(visualRaw)) {
    throw new ApexError(`visual must be creative or slides, not "${video.visual || video.style}"`, {
      code: 'bad_video',
      path: 'video.json/visual',
      rule: 'enum',
      hint: 'creative = HyperFrames Visual beats (default); slides = SoftIn cards (UI checkbox opt-in)',
    });
  }
  const visual = visualRaw === 'slides' || visualRaw === 'slide' || visualRaw === 'classic' ? 'slides' : 'creative';
  if (video.lang != null && !LANGS.has(video.lang)) {
    throw new ApexError(`lang must be en, zh-HK, or zh-CN, not "${video.lang}"`, {
      code: 'bad_video',
      path: 'video.json/lang',
      rule: 'enum',
    });
  }
  validateMotion(video.motion, 'video.json/motion');
  let targetSeconds = null;
  if (video.targetSeconds !== undefined && video.targetSeconds !== null && video.targetSeconds !== '') {
    const n = Number(video.targetSeconds);
    if (!Number.isFinite(n) || n < 15 || n > 600) {
      throw new ApexError(`targetSeconds must be a number from 15 to 600`, {
        code: 'bad_video',
        path: 'video.json/targetSeconds',
        rule: 'range',
        hint: 'Pick a rough finished length in seconds (e.g. 45, 60, 90).',
      });
    }
    targetSeconds = Math.round(n);
  }
  const lang = video.lang || 'en';
  const defaultVoice = defaultVoiceForLang(lang);
  if (video.progress !== undefined && typeof video.progress !== 'boolean') {
    throw new ApexError('video.json/progress must be true or false', {
      code: 'bad_video',
      path: 'video.json/progress',
      rule: 'boolean',
    });
  }
  let chapters = null;
  if (video.chapters !== undefined && video.chapters !== null) {
    if (!Array.isArray(video.chapters)) {
      throw new ApexError('video.json/chapters must be an array of labels', {
        code: 'bad_video',
        path: 'video.json/chapters',
        rule: 'array',
        hint: 'Example: "chapters": ["Intro", "Why it works", "Takeaway"]',
      });
    }
    chapters = video.chapters
      .map((c) => (typeof c === 'string' ? c : c?.label || c?.title || ''))
      .map((s) => String(s).trim())
      .filter(Boolean);
    if (!chapters.length) chapters = null;
  }
  let speakers = null;
  if (video.speakers !== undefined && video.speakers !== null) {
    if (typeof video.speakers !== 'object' || Array.isArray(video.speakers)) {
      throw new ApexError('video.json/speakers must be an object map of speaker id → voice', {
        code: 'bad_video',
        path: 'video.json/speakers',
        rule: 'object',
        hint: 'Example: "speakers": { "host": { "label": "Host", "kokoro": "af_heart", "drama": "none" } }',
      });
    }
    speakers = {};
    for (const [rawId, rawEntry] of Object.entries(video.speakers)) {
      const id = String(rawId || '')
        .trim()
        .toLowerCase();
      if (!SPEAKER_ID_RE.test(id)) {
        throw new ApexError(
          `speaker id "${rawId}" must be lowercase letters, digits, or hyphens (max 40)`,
          {
            code: 'bad_video',
            path: `video.json/speakers/${rawId}`,
            rule: 'pattern',
          },
        );
      }
      const entry = rawEntry && typeof rawEntry === 'object' ? rawEntry : {};
      let label = typeof entry.label === 'string' ? entry.label.trim() : id;
      if (label.length > 80) label = label.slice(0, 80);
      let kokoro =
        typeof entry.kokoro === 'string'
          ? entry.kokoro.trim()
          : typeof entry.voice === 'string'
            ? entry.voice.trim()
            : '';
      if (kokoro && !KOKORO_VOICES.includes(kokoro)) {
        throw new ApexError(`unknown Kokoro voice "${kokoro}" for speaker "${id}"`, {
          code: 'bad_video',
          path: `video.json/speakers/${id}/kokoro`,
          rule: 'kokoro_voice',
          hint: `Use one of: ${KOKORO_VOICES.slice(0, 6).join(', ')}, …`,
        });
      }
      let drama =
        typeof entry.drama === 'string'
          ? entry.drama.trim().toLowerCase()
          : '';
      if (drama && !/^[a-z0-9][a-z0-9_-]{0,63}$/i.test(drama)) {
        throw new ApexError(`bad Drama voice id "${drama}" for speaker "${id}"`, {
          code: 'bad_video',
          path: `video.json/speakers/${id}/drama`,
          rule: 'pattern',
        });
      }
      speakers[id] = {
        label: label || id,
        ...(kokoro ? { kokoro } : {}),
        ...(drama ? { drama } : {}),
      };
      if (Object.keys(speakers).length >= 24) break;
    }
    if (!Object.keys(speakers).length) speakers = null;
  }
  const music = validateMusic(video.music);
  const registry = validateRegistryVideoFields(video);
  const captionStyle = validateCaptionStyle(video.captionStyle ?? video.caption_style);
  return {
    title: typeof video.title === 'string' ? video.title : null,
    lang,
    size: video.size || '16:9',
    theme: video.theme || 'studio',
    /** HyperFrames look: creative (default kinetic) or slides (SoftIn layouts). */
    visual,
    voice: video.voice || defaultVoice,
    fps: Number.isFinite(video.fps) ? video.fps : 30,
    lead: Number.isFinite(video.lead) ? video.lead : 0.4,
    // ~1s settle after last cue / voice (Phase 2 “落位停留”)
    hold: Number.isFinite(video.hold) ? video.hold : 1.0,
    end: Number.isFinite(video.end) ? video.end : 1.0,
    speed: Number.isFinite(video.speed) ? video.speed : 1,
    pace: Number.isFinite(video.pace) ? video.pace : 1,
    sentenceGap: Number.isFinite(video.sentenceGap) ? video.sentenceGap : 0.3,
    paragraphGap: Number.isFinite(video.paragraphGap) ? video.paragraphGap : 0.55,
    targetSeconds,
    captions: video.captions ?? 'auto',
    /** Offline registry caption look: pill | kinetic | editorial | karaoke */
    captionSkin: registry.captionSkin,
    /** Optional burned-in caption overrides (colour, font, size, align). */
    captionStyle,
    /** Offline registry scene transition id, or null */
    transition: registry.transition,
    /** Lower-third overlays from templates/registry */
    overlays: registry.overlays,
    /** Phase 3 chrome: opt-in progress strip + chapter labels. */
    progress: video.progress === true,
    chapters,
    /** Optional multi-speaker casting: id → { label, kokoro, drama }. */
    speakers,
    /** Optional looping background music mixed under VO. */
    music,
    /** Resolved motion defaults (video.json/motion merged onto built-ins). */
    motion: resolveMotion(video.motion),
    raw: video,
  };
}

/**
 * @returns {{ paths, video, script, scenes, notes }}
 */
export function loadProject(dir) {
  const paths = projectPaths(dir);
  if (!fs.existsSync(paths.root) || !fs.statSync(paths.root).isDirectory()) {
    throw new ApexError(`project folder not found: ${paths.root}`, {
      code: 'missing_project',
      path: paths.root,
      rule: 'exists',
    });
  }

  const video = validateVideo(readJson(paths.video, 'video.json'));

  if (!fs.existsSync(paths.script)) {
    throw new ApexError('missing script.md', {
      code: 'missing_file',
      path: 'script.md',
      rule: 'required_file',
    });
  }
  const script = parseScript(fs.readFileSync(paths.script, 'utf8'));
  let scenesRaw = readJson(paths.scenes, 'scenes.json');
  // Auto-repair id drift (e.g. storyboard ## open vs starter intro/main/outro).
  const matched = ensureScenesMatchScript(script, scenesRaw);
  if (matched.repaired) {
    scenesRaw = matched.scenes;
    fs.writeFileSync(paths.scenes, JSON.stringify(scenesRaw, null, 2) + '\n');
  }
  const scenes = validateScenes(scenesRaw);
  const notes = crossCheck(script, scenes);
  // Optional storyboard — used for Phase 3 chapter labels.
  const storyboard = fs.existsSync(paths.storyboard)
    ? fs.readFileSync(paths.storyboard, 'utf8')
    : '';
  // Optional Exact Speech — script.md-format TTS override for Export WAV.
  const exactSpeechRaw = fs.existsSync(paths.exactSpeech)
    ? fs.readFileSync(paths.exactSpeech, 'utf8')
    : '';
  const exactSpeechText = String(exactSpeechRaw || '').trim() ? exactSpeechRaw : '';

  return { paths, video, script, scenes, notes, storyboard, exactSpeechText };
}

export function displayPath(abs) {
  const rel = path.relative(process.cwd(), abs);
  if (!rel) return '.';
  if (rel.startsWith('..') || path.isAbsolute(rel)) return abs;
  return rel;
}
