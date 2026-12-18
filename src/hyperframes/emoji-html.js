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
  const srcForKey = (key) => `${prefix.replace(/\/$/, '')}/${key}.svg`;
  try {
    const r = resolveTwemojiRef(ref);
    return `<img class="${escAttr(cls)}" src="${escAttr(srcForKey(r.key))}" alt="" />`;
  } catch {
    const hex = String(ref || '')
      .replace(/^emoji:/i, '')
      .toLowerCase();
    if (/^[0-9a-f]+(?:-[0-9a-f]+)*$/.test(hex)) {
      return `<img class="${escAttr(cls)}" src="${escAttr(srcForKey(hex))}" alt="" />`;
    }
    return '';
  }
}
