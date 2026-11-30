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
    scenes: path.join(root, 'scenes.json'),
    assets: path.join(root, 'assets'),
    build: path.join(root, 'build'),
    out: path.join(root, 'out'),
    outVideo: path.join(root, 'out', 'video.mp4'),
  };
}
