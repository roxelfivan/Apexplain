#!/usr/bin/env node
import { buildHyperuiGallery, hyperuiGalleryPath, probeHyperui } from '../src/hyperui.js';

const probe = probeHyperui();
if (!probe.ok) {
  console.error(`HyperUI not ready: ${probe.detail}`);
  console.error('Run: npm run setup:hyperui');
  process.exit(1);
}

const result = buildHyperuiGallery(undefined, {
  log: (m) => console.log(m),
});
console.log(`Open: open "${result.path}"`);
console.log(`Or:   open "${hyperuiGalleryPath()}"`);
