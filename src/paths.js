import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
export const ROOT = path.resolve(here, '..');
export const TEMPLATES = path.join(ROOT, 'templates', 'starter');
export const TEMPLATES_ZH_HK = path.join(ROOT, 'templates', 'starter-zh-HK');
export const TEMPLATES_ZH_CN = path.join(ROOT, 'templates', 'starter-zh-CN');
export const DOCS_DIR = path.join(ROOT, 'docs');
export const SCRIPTS_DIR = path.join(ROOT, 'scripts');

export function templateDirForLang(lang) {
  if (lang === 'zh-HK') return TEMPLATES_ZH_HK;
  if (lang === 'zh-CN') return TEMPLATES_ZH_CN;
  return TEMPLATES;
}

export function packageVersion() {
  return JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8')).version;
}

export function projectPaths(dir) {
  const root = path.resolve(dir);
  return {
    root,
    video: path.join(root, 'video.json'),
    storyboard: path.join(root, 'storyboard.md'),
    script: path.join(root, 'script.md'),
    exactSpeech: path.join(root, 'exact-speech.md'),
    scenes: path.join(root, 'scenes.json'),
    assets: path.join(root, 'assets'),
    build: path.join(root, 'build'),
    out: path.join(root, 'out'),
    outVideo: path.join(root, 'out', 'video.mp4'),
  };
}

/** Recursive file-size total for a file or directory tree. */
export function dirSizeBytes(root) {
  if (!root || !fs.existsSync(root)) return 0;
  const st = fs.statSync(root);
  if (st.isFile()) return st.size;
  let total = 0;
  const stack = [root];
  while (stack.length) {
    const dir = stack.pop();
    let entries;
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const e of entries) {
      const full = path.join(dir, e.name);
      try {
        if (e.isDirectory()) stack.push(full);
        else if (e.isFile()) total += fs.statSync(full).size;
      } catch {
        /* ignore */
      }
    }
  }
  return total;
}
