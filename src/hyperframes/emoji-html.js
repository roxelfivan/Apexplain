/**
 * Render scenes.json emoji: refs as local Twemoji <img> tags (not hex/shortcode text).
 */
import { isEmojiImageRef, resolveTwemojiRef } from '../twemoji.js';
import { escAttr } from './escape.js';

/**
 * @param {string} ref emoji:rocket | emoji:1f680
 * @param {{ cls?: string, prefix?: string }} [opts]
 * @returns {string} HTML or '' if Twemoji missing / invalid
 */
export function emojiImgHtml(ref, { cls = 'emoji', prefix = './assets' } = {}) {
  if (!isEmojiImageRef(ref)) return '';
  try {
    const r = resolveTwemojiRef(ref);
    const src = `${prefix.replace(/\/$/, '')}/${r.key}.svg`;
    return `<img class="${escAttr(cls)}" src="${escAttr(src)}" alt="" />`;
  } catch {
    return '';
  }
}
