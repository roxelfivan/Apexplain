#!/usr/bin/env node
/**
 * Install Twemoji SVG pack into ~/.cache/apexplain/twemoji for offline explainer art.
 */
import { ensureTwemojiNotice, probeTwemoji, setupTwemoji, TWEMOJI_PACK, TWEMOJI_NOTICE } from '../src/twemoji.js';

async function main() {
  console.log('==> Apexplain Twemoji setup (local cache)');
  console.log(`    pack=${TWEMOJI_PACK}`);
  console.log(`    ${TWEMOJI_NOTICE}`);

  const before = probeTwemoji();
  if (before.ok) {
    console.log(`==> Already local: ${before.detail}`);
  } else {
    console.log(`==> ${before.detail}`);
    console.log('==> Copying SVG from node_modules into ~/.cache/apexplain/twemoji …');
  }

  ensureTwemojiNotice();
  const after = setupTwemoji({
    log: (m) => console.log(`    ${m}`),
  });
  console.log(`==> Done. ${after.detail}`);
  console.log('    Use in scenes.json: "image": "emoji:rocket"');
  console.log('    node bin/apexplain.js doctor');
}

main().catch((e) => {
  console.error(e?.stack || e);
  process.exit(1);
});
