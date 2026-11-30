#!/usr/bin/env node
/**
 * Start local Drama MLX HTTP server (scripts/drama_mlx_tts.py --mode serve).
 * Optional — Make can synthesize in-process without this.
 */
import { loadTtsSettings } from '../src/tts/config.js';
import { dramaModelDir, probeDrama } from '../src/tts/drama.js';
import { startDramaServer } from '../src/model-manager.js';

const log = (...args) => console.log(...args);

async function main() {
  const cfg = loadTtsSettings();
  const baseUrl = cfg.drama?.baseUrl;
  console.log('==> Apexplain Drama MLX serve helper');
  console.log(`    model-path=${dramaModelDir()}`);
  console.log(`    baseUrl=${baseUrl}`);

  const weights = probeDrama();
  if (!weights.ok) {
    console.error(`==> Weights missing: ${weights.detail}`);
    console.error(`    ${weights.fix || 'npm run setup:drama'}`);
    process.exit(1);
  }

  const result = await startDramaServer({ log, baseUrl, waitHealth: true });
  console.log(`==> Ready: ${result.baseUrl}`);
  if (result.alreadyRunning && !result.pid) {
    console.log('    External server already healthy — exiting helper.');
    return;
  }
  console.log('    Leave this process running while you Make videos over HTTP.');
  console.log('    Ctrl+C stops the server (if Apexplain started it).');

  await new Promise(() => {});
}

main().catch((e) => {
  console.error(e?.stack || e);
  process.exit(1);
});
