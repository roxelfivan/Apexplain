/**
 * Resolve a local Chrome / Chrome-for-Testing binary for HyperFrames.
 * Offline after one `apexplain setup:hyperframes` (or env override).
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ApexError } from '../errors.js';
import { CHROME_BUILD_ID, chromeCacheRoot } from './paths.js';

const ENV_KEYS = ['APEXPLAIN_CHROME', 'HF_CHROME_PATH', 'PUPPETEER_EXECUTABLE_PATH'];

function existsExec(p) {
  try {
    return p && fs.existsSync(p) && fs.statSync(p).isFile();
  } catch {
    return false;
  }
}

function candidatesUnder(root) {
  const out = [];
  if (!root || !fs.existsSync(root)) return out;
  const platform = process.platform;
  const arch = process.arch === 'arm64' ? 'arm64' : 'x64';

  if (platform === 'darwin') {
    out.push(
      path.join(
        root,
        'chrome-mac-arm64',
        'Google Chrome for Testing.app',
        'Contents',
        'MacOS',
        'Google Chrome for Testing',
      ),
      path.join(
        root,
        'chrome-mac-x64',
        'Google Chrome for Testing.app',
        'Contents',
        'MacOS',
        'Google Chrome for Testing',
      ),
      path.join(root, 'chrome-headless-shell-mac-arm64', 'chrome-headless-shell'),
      path.join(root, 'chrome-headless-shell-mac-x64', 'chrome-headless-shell'),
      // @puppeteer/browsers layout: <root>/<browser>/<platform>-<build>/...
      path.join(
        root,
        'chrome',
        `mac_${arch === 'arm64' ? 'arm' : 'x64'}-${CHROME_BUILD_ID}`,
        'chrome-mac-arm64',
        'Google Chrome for Testing.app',
        'Contents',
        'MacOS',
        'Google Chrome for Testing',
      ),
      path.join(
        root,
        'chrome',
        `mac_${arch === 'arm64' ? 'arm' : 'x64'}-${CHROME_BUILD_ID}`,
        'chrome-mac-x64',
        'Google Chrome for Testing.app',
        'Contents',
        'MacOS',
        'Google Chrome for Testing',
      ),
    );
  } else if (platform === 'linux') {
    out.push(
      path.join(root, 'chrome-linux64', 'chrome'),
      path.join(root, 'chrome-headless-shell-linux64', 'chrome-headless-shell'),
    );
  } else if (platform === 'win32') {
    out.push(
      path.join(root, 'chrome-win64', 'chrome.exe'),
      path.join(root, 'chrome-headless-shell-win64', 'chrome-headless-shell.exe'),
    );
  }

  // Shallow walk for any matching binary name.
  try {
    const stack = [root];
    let n = 0;
    while (stack.length && n < 400) {
      const dir = stack.pop();
      n += 1;
      let ents;
      try {
        ents = fs.readdirSync(dir, { withFileTypes: true });
      } catch {
        continue;
      }
      for (const e of ents) {
        const full = path.join(dir, e.name);
        if (e.isDirectory()) {
          if (e.name === 'node_modules' || e.name === '.git') continue;
          stack.push(full);
        } else if (
          e.name === 'Google Chrome for Testing' ||
          e.name === 'chrome-headless-shell' ||
          e.name === 'chrome' ||
          e.name === 'chrome.exe'
        ) {
          out.push(full);
        }
      }
    }
  } catch {
    /* ignore */
  }
  return out;
}

function systemChromeCandidates() {
  if (process.platform === 'darwin') {
    return ['/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'];
  }
  if (process.platform === 'linux') {
    return ['/usr/bin/google-chrome-stable', '/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser'];
  }
  if (process.platform === 'win32') {
    const pf = process.env['PROGRAMFILES'] || 'C:\\Program Files';
    const pf86 = process.env['PROGRAMFILES(X86)'] || 'C:\\Program Files (x86)';
    return [
      path.join(pf, 'Google', 'Chrome', 'Application', 'chrome.exe'),
      path.join(pf86, 'Google', 'Chrome', 'Application', 'chrome.exe'),
    ];
  }
  return [];
}

/**
 * @returns {{ path: string, source: string } | null}
 */
export function findChrome() {
  for (const key of ENV_KEYS) {
    const v = process.env[key];
    if (v && existsExec(v)) return { path: v, source: `env:${key}` };
  }

  const roots = [
    chromeCacheRoot(),
    path.join(os.homedir(), '.cache', 'puppeteer'),
    path.join(os.homedir(), '.cache', 'apexplain', 'chrome'),
  ];
  for (const root of roots) {
    for (const c of candidatesUnder(root)) {
      if (existsExec(c)) return { path: c, source: `cache:${root}` };
    }
  }

  for (const c of systemChromeCandidates()) {
    if (existsExec(c)) return { path: c, source: 'system' };
  }
  return null;
}

/** Throw a clear ApexError if Chrome is missing. */
export function requireChrome() {
  const found = findChrome();
  if (!found) {
    throw new ApexError(
      'Chrome not found for HyperFrames render. Run: npm run setup:hyperframes (or set APEXPLAIN_CHROME).',
      {
        code: 'chrome_missing',
        rule: 'hyperframes',
        hint: 'Offline after one download into .cache/chrome or ~/.cache/apexplain/chrome',
      },
    );
  }
  return found;
}
