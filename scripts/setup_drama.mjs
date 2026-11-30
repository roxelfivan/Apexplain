#!/usr/bin/env node
/**
 * Prefetch mlx-community/fish-audio-drama-3-4bit into ~/.cache/apexplain.
 * Requires: huggingface_hub CLI (`hf`) + network once (~22 GB).
 * Runtime: mlx-audio on Apple Silicon (Make uses in-process MLX by default).
 */
import { probeDrama, DRAMA_MODEL, dramaModelDir } from '../src/tts/drama.js';
import { setupDrama } from '../src/model-manager.js';

const log = (...args) => console.log(...args);

async function main() {
  console.log('==> Apexplain Drama 3 (MLX 4-bit) setup (local cache)');
  console.log(`    model=${DRAMA_MODEL}`);
  console.log(`    target=${dramaModelDir()}`);
  console.log('    Apple Silicon + mlx-audio>=0.6.2 (Python 3.12 recommended).');

  const before = probeDrama();
  if (before.ok) {
    console.log(`==> Already local: ${before.detail}`);
  } else {
    console.log(`==> Missing pieces: ${before.detail}`);
    console.log('==> Downloading once into ~/.cache/apexplain (needs network, ~22 GB)…');
  }

  const after = await setupDrama({ log });
  console.log(`\n==> Done. ${after.detail}`);
  console.log('    Install runtime: python3.12 -m pip install -U "mlx-audio>=0.6.2"');
  console.log('    Make uses MLX in-process (optional: npm run drama:serve for HTTP).');
}

main().catch((e) => {
  console.error(e?.stack || e);
  process.exit(1);
});
