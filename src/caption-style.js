/**
 * Burned-in caption / subtitle style from video.json.
 * Skins stay the preset; captionStyle overrides colour, type, size, and align.
 */
import { ApexError } from './errors.js';

export const CAPTION_FONTS = ['sans', 'serif', 'mono'];
export const CAPTION_ALIGNS = ['left', 'center', 'right'];
export const CAPTION_WEIGHTS = [400, 500, 600, 700, 800, 900];

const FONT_STACKS = {
  sans: '"Inter","Avenir Next","PingFang HK","Noto Sans TC","Segoe UI",system-ui,sans-serif',
  serif: '"Iowan Old Style","Palatino Linotype",Palatino,"Noto Serif TC",Georgia,serif',
  mono: 'ui-monospace,SFMono-Regular,Menlo,Consolas,monospace',
};

const COLOR_RE =
  /^(#(?:[0-9a-f]{3}|[0-9a-f]{4}|[0-9a-f]{6}|[0-9a-f]{8})|rgba?\(\s*[\d.]+\s*,\s*[\d.]+\s*,\s*[\d.]+(?:\s*,\s*[\d.]+\s*)?\)|[a-z]{3,20})$/i;

function bad(path, message, hint) {
  throw new ApexError(message, {
    code: 'bad_video',
    path,
    rule: 'captionStyle',
    hint,
  });
}

function parseColor(raw, path) {
  const s = String(raw ?? '').trim();
  if (!s) return null;
  if (!COLOR_RE.test(s) || /[;{}]/.test(s)) {
    bad(path, `caption colour "${s}" is not a CSS colour`, 'Use #rgb, #rrggbb, rgb(), or rgba().');
  }
  return s;
}

/**
 * @param {unknown} raw
 * @returns {null | {
 *   color?: string,
 *   font?: 'sans'|'serif'|'mono',
 *   weight?: number,
 *   italic?: boolean,
 *   size?: number,
 *   align?: 'left'|'center'|'right',
 *   background?: boolean,
 *   backgroundColor?: string,
 * }}
 */
export function validateCaptionStyle(raw) {
  if (raw === undefined || raw === null || raw === false || raw === '') return null;
  if (typeof raw !== 'object' || Array.isArray(raw)) {
    bad('video.json/captionStyle', 'video.json/captionStyle must be an object', 'Example: {"color":"#ffffff","size":42,"align":"center"}');
  }
  const out = {};
  if (raw.color != null && raw.color !== '') {
    out.color = parseColor(raw.color, 'video.json/captionStyle/color');
  }
  if (raw.font != null && raw.font !== '') {
    const font = String(raw.font).trim().toLowerCase();
    if (!CAPTION_FONTS.includes(font)) {
      bad('video.json/captionStyle/font', `unknown caption font "${raw.font}"`, `Use one of: ${CAPTION_FONTS.join(', ')}`);
    }
    out.font = font;
  }
  if (raw.weight != null && raw.weight !== '') {
    const weight = Number(raw.weight);
    if (!CAPTION_WEIGHTS.includes(weight)) {
      bad('video.json/captionStyle/weight', `caption weight must be one of ${CAPTION_WEIGHTS.join(', ')}`);
    }
    out.weight = weight;
  }
  if (raw.italic !== undefined && raw.italic !== null && raw.italic !== '') {
    if (typeof raw.italic !== 'boolean') {
      bad('video.json/captionStyle/italic', 'captionStyle.italic must be true or false');
    }
    out.italic = raw.italic;
  }
  if (raw.size != null && raw.size !== '') {
    const size = Number(raw.size);
    if (!Number.isFinite(size) || size < 12 || size > 120) {
      bad('video.json/captionStyle/size', 'captionStyle.size must be 12–120 px');
    }
    out.size = Math.round(size);
  }
  if (raw.align != null && raw.align !== '') {
    const align = String(raw.align).trim().toLowerCase();
    if (!CAPTION_ALIGNS.includes(align)) {
      bad('video.json/captionStyle/align', `unknown caption align "${raw.align}"`, 'Use left, center, or right');
    }
    out.align = align;
  }
  if (raw.background !== undefined && raw.background !== null && raw.background !== '') {
    if (typeof raw.background !== 'boolean') {
      bad('video.json/captionStyle/background', 'captionStyle.background must be true or false');
    }
    out.background = raw.background;
  }
  if (raw.backgroundColor != null && raw.backgroundColor !== '') {
    out.backgroundColor = parseColor(raw.backgroundColor, 'video.json/captionStyle/backgroundColor');
  }
  return Object.keys(out).length ? out : null;
}

/** True when Make should burn captions into the MP4. Explicit off always wins. */
export function shouldBurnCaptions(video = {}, captionSkin = 'pill') {
  const cap = video.captions;
  if (cap === false || cap === 'off') return false;
  if (cap === true || cap === 'on') return true;
  if (video.size === '9:16') return true;
  if (captionSkin && captionSkin !== 'pill') return true;
  return false;
}

function justify(align) {
  if (align === 'left') return 'flex-start';
  if (align === 'right') return 'flex-end';
  return 'center';
}

/** CSS appended after skin rules so user Subtitle-tab values win. */
export function captionStyleOverrideCss(style) {
  const s = style && typeof style === 'object' ? style : null;
  if (!s) return '';
  const box = [];
  const pill = [];
  if (s.align) {
    box.push(`justify-content: ${justify(s.align)};`);
    box.push('padding-left: 6%;');
    box.push('padding-right: 6%;');
    pill.push(`text-align: ${s.align} !important;`);
  }
  if (s.color) pill.push(`color: ${s.color} !important;`);
  if (s.font && FONT_STACKS[s.font]) pill.push(`font-family: ${FONT_STACKS[s.font]} !important;`);
  if (s.weight) pill.push(`font-weight: ${s.weight} !important;`);
  if (s.italic === true) pill.push('font-style: italic !important;');
  if (s.italic === false) pill.push('font-style: normal !important;');
  if (s.size) pill.push(`font-size: ${s.size}px !important;`);
  if (s.background === false) {
    pill.push('background: transparent !important;');
    pill.push('border: none !important;');
    pill.push('box-shadow: none !important;');
  } else if (s.backgroundColor) {
    pill.push(`background: ${s.backgroundColor} !important;`);
  }
  if (!box.length && !pill.length) return '';
  return `
/* captionStyle overrides (Subtitle / video.json) */
${box.length ? `#captions { ${box.join(' ')} }` : ''}
${pill.length ? `#captions .caption-pill, .caption-pill { ${pill.join(' ')} }` : ''}
`;
}
