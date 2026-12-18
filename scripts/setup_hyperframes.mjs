#!/usr/bin/env node
/**
 * Download Chrome for Testing into .cache/chrome (or ~/.cache/apexplain/chrome).
 * After this runs once, HyperFrames renders work offline.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { CHROME_BUILD_ID } from '../src/hyperframes/paths.js';

const require = createRequire(import.meta.url);
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const BUILD_ID = process.env.APEXPLAIN_CHROME_BUILD || CHROME_BUILD_ID;

function platformSpec() {
  const p = process.platform;
  const arch = process.arch;
  if (p === 'darwin' && arch === 'arm64') {
    return { plat: 'mac-arm64', chrome: 'chrome-mac-arm64', shell: 'chrome-headless-shell-mac-arm64' };
  }
  if (p === 'darwin') {
    return { plat: 'mac-x64', chrome: 'chrome-mac-x64', shell: 'chrome-headless-shell-mac-x64' };
  }
  if (p === 'linux') {
    return { plat: 'linux64', chrome: 'chrome-linux64', shell: 'chrome-headless-shell-linux64' };
  }
  if (p === 'win32') {
    return { plat: 'win64', chrome: 'chrome-win64', shell: 'chrome-headless-shell-win64' };
  }
  throw new Error(`unsupported platform ${p}/${arch}`);
}

function cacheRoot() {
  const local = path.join(ROOT, '.cache', 'chrome');
  try {
    fs.mkdirSync(local, { recursive: true });
    return local;
  } catch {
    const home = path.join(os.homedir(), '.cache', 'apexplain', 'chrome');
    fs.mkdirSync(home, { recursive: true });
    return home;
  }
}

function download(url, dest) {
  console.log(`fetch ${url}`);
  const r = spawnSync('curl', ['-L', '--fail', '-o', dest, url], { stdio: 'inherit' });
  if (r.status !== 0) throw new Error(`download failed: ${url}`);
}

function unzip(zip, cwd) {
  if (process.platform === 'win32') {
    const r = spawnSync(
      'powershell',
      ['-NoProfile', '-Command', `Expand-Archive -Force -Path '${zip}' -DestinationPath '${cwd}'`],
      { stdio: 'inherit' },
    );
    if (r.status !== 0) throw new Error(`unzip failed: ${zip}`);
    return;
  }
  const r = spawnSync('unzip', ['-qo', zip, '-d', cwd], { stdio: 'inherit' });
  if (r.status !== 0) throw new Error(`unzip failed: ${zip}`);
}

function findBinary(root, names) {
  const stack = [root];
  while (stack.length) {
    const dir = stack.pop();
    let ents;
    try {
      ents = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const e of ents) {
      const full = path.join(dir, e.name);
      if (e.isDirectory()) stack.push(full);
      else if (names.includes(e.name)) return full;
    }
  }
  return null;
}

function ensurePackage(name) {
  try {
    require.resolve(`${name}/package.json`);
    return true;
  } catch {
    return false;
  }
}

async function main() {
  if (!ensurePackage('gsap') || !ensurePackage('@hyperframes/producer')) {
    console.error('Missing deps. Run: npm install');
    process.exit(1);
  }
  const gsap = path.join(ROOT, 'node_modules', 'gsap', 'dist', 'gsap.min.js');
  if (!fs.existsSync(gsap)) {
    console.error('gsap.min.js missing — reinstall gsap');
    process.exit(1);
  }
  console.log('gsap OK:', gsap);

  const root = cacheRoot();
  const spec = platformSpec();
  const base = `https://storage.googleapis.com/chrome-for-testing-public/${BUILD_ID}/${spec.plat}`;

  for (const name of [spec.chrome, spec.shell]) {
    const folder = path.join(root, name);
    if (fs.existsSync(folder)) {
      console.log(`already present: ${folder}`);
      continue;
    }
    const zipPath = path.join(root, `${name}.zip`);
    download(`${base}/${name}.zip`, zipPath);
    unzip(zipPath, root);
    console.log(`extracted ${name}`);
  }

  const bin = findBinary(root, [
    'Google Chrome for Testing',
    'chrome-headless-shell',
    'chrome',
    'chrome.exe',
  ]);
  if (!bin) {
    console.error('Chrome binary not found after install');
    process.exit(1);
  }
  try {
    fs.chmodSync(bin, 0o755);
  } catch {
    /* win */
  }
  console.log('chrome OK:', bin);
  console.log('HyperFrames setup complete. make/render can run offline.');
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
