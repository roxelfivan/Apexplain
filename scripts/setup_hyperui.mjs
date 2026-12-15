#!/usr/bin/env node
/**
 * Download HyperUI examples + llms-full into ~/.cache/apexplain/hyperui and
 * compile a local Tailwind utilities CSS for Creative Make (offline after).
 */
import { HYPERUI_NOTICE, probeHyperui, setupHyperui } from '../src/hyperui.js';

async function main() {
  const force = process.argv.includes('--force');
  console.log('==> Apexplain HyperUI setup (offline library)');
  console.log(`    ${HYPERUI_NOTICE}`);

  const before = probeHyperui();
  if (before.ok && !force) {
    console.log(`==> Already local: ${before.detail}`);
    console.log('    Re-run with --force to refresh.');
    return;
  }

  const after = await setupHyperui({
    force,
    log: (m) => console.log(`    ${m}`),
  });
  console.log(`==> Done. ${after.detail}`);
  console.log('    Autogenerate + Make can use HyperUI Tailwind compositions offline.');
  console.log('    Browse: node bin/apexplain.js docs hyperui');
}

main().catch((e) => {
  console.error(e?.stack || e);
  process.exit(1);
});
