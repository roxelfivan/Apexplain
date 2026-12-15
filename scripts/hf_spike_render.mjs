/**
 * One-shot HyperFrames spike: local HTML → MP4 via @hyperframes/producer.
 * Usage: node scripts/hf_spike_render.mjs [projectDir] [out.mp4]
 */
import fs from 'node:fs';
import path from 'node:path';
import {
  createRenderJob,
  executeRenderJob,
  createConsoleLogger,
} from '@hyperframes/producer';
import { resolveConfig } from '@hyperframes/engine';

const projectDir = path.resolve(process.argv[2] || '/tmp/hf-spike-test');
const outputPath = path.resolve(process.argv[3] || path.join(projectDir, 'out.mp4'));
const chromePath =
  process.env.APEXPLAIN_CHROME ||
  process.env.HF_CHROME_PATH ||
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';

if (!fs.existsSync(path.join(projectDir, 'index.html'))) {
  console.error('missing index.html in', projectDir);
  process.exit(1);
}

const logger = createConsoleLogger('info');
const producerConfig = resolveConfig({
  chromePath: fs.existsSync(chromePath) ? chromePath : undefined,
  browserGpuMode: 'software',
  disableGpu: true,
  forceScreenshot: true,
});

const job = createRenderJob({
  fps: 30,
  quality: 'draft',
  format: 'mp4',
  strictness: 'best-effort',
  entryFile: 'index.html',
  logger,
  producerConfig,
});

console.log('render', projectDir, '→', outputPath);
console.log('chrome', producerConfig.chromePath || '(puppeteer default)');

await executeRenderJob(job, projectDir, outputPath, (j, msg) => {
  const pct = typeof j.progress === 'number' ? Math.round(j.progress * 100) : '?';
  console.log(`[${pct}%] ${msg || j.status || j.stageProgress || ''}`);
});

console.log('outcome', job.outcome, job.status);
if (fs.existsSync(outputPath)) {
  console.log('wrote', outputPath, fs.statSync(outputPath).size, 'bytes');
} else {
  console.error('no output file');
  process.exit(1);
}
