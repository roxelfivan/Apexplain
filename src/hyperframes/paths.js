/**
 * Paths for HyperFrames / Chrome cache used by apexplain.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const REPO_ROOT = path.resolve(HERE, '../..');

/** Prefer project-local cache; fall back to user cache. */
export function chromeCacheRoot() {
  const local = path.join(REPO_ROOT, '.cache', 'chrome');
  if (fs.existsSync(local)) return local;
  return path.join(os.homedir(), '.cache', 'apexplain', 'chrome');
}

export function gsapVendorPath() {
  return path.join(REPO_ROOT, 'node_modules', 'gsap', 'dist', 'gsap.min.js');
}

export const CHROME_BUILD_ID = '155.0.8059.39';
