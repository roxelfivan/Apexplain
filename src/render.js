/**
 * Full video render: HyperFrames HTML → H.264, mux with scene voice tracks.
 */
import fs from 'node:fs';
import path from 'node:path';
import { toSrt } from './captions.js';
import { throwIfAborted } from './errors.js';
import { runFfmpeg } from './ffmpeg.js';
import { compileHyperframesComposition } from './hyperframes/compile.js';
import { lintCompiledHyperframeFile } from './hyperframes/hf-lint.js';
import { resolveVisualMode } from './hyperframes/visual.js';
import { renderHyperframesProject } from './hyperframes/producer.js';
import { buildSoundtrack } from './soundtrack.js';

export { buildSoundtrack };

/**
 * Render MP4 + SRT via HyperFrames (silent capture) + soundtrack mux (VO + creative SFX).
 */
export async function renderVideo(
  project,
  timeline,
  { draft = false, log = () => {}, signal } = {},
) {
  throwIfAborted(signal);
  const fps = timeline.fps || project.video.fps || 30;
  const frames = timeline.frames || Math.round(timeline.duration * fps);
  const visual = resolveVisualMode(project.video);

  fs.mkdirSync(project.paths.out, { recursive: true });
  fs.mkdirSync(project.paths.build, { recursive: true });

  const videoOnly = path.join(project.paths.build, 'video-silent.mp4');
  const soundtrack = buildSoundtrack(project, timeline, { log });
  const t0 = Date.now();

  const compiled = compileHyperframesComposition(project, timeline, { log });
  throwIfAborted(signal);

  // Light @hyperframes/lint gate (non-fatal warnings; hard-fail only structural blockers).
  if (compiled?.htmlPath) {
    await lintCompiledHyperframeFile(compiled.htmlPath, { log });
  }
  throwIfAborted(signal);

  log(
    `render: hyperframes ${visual} · ${frames} frames at ${fps} fps (${compiled.width}x${compiled.height})` +
      (draft ? ' draft' : ''),
  );

  await renderHyperframesProject(compiled.dir, videoOnly, {
    fps,
    draft,
    log,
    signal,
  });
  throwIfAborted(signal);

  log('render: muxing audio');
  const out = project.paths.outVideo;
  // Mux to a temp file, then rename — an interrupted render must not
  // truncate the previous good video.mp4 (ffmpeg -y overwrites in place).
  const tmpOut = path.join(project.paths.out, `.video.${process.pid}.tmp.mp4`);
  try {
    await runFfmpeg(
      [
        '-i',
        videoOnly,
        '-i',
        soundtrack,
        '-c:v',
        'copy',
        '-c:a',
        'aac',
        '-b:a',
        '192k',
        '-shortest',
        tmpOut,
      ],
      { signal },
    );
    fs.renameSync(tmpOut, out);
  } finally {
    if (fs.existsSync(tmpOut)) fs.rmSync(tmpOut, { force: true });
  }

  const srtPath = path.join(project.paths.out, 'video.srt');
  fs.writeFileSync(srtPath, toSrt(timeline, { speakers: project.video.speakers }));

  const secs = (Date.now() - t0) / 1000;
  log(`render: wrote ${out} in ${secs.toFixed(1)}s`);

  return {
    out,
    srt: srtPath,
    duration: timeline.duration,
    frames,
    seconds: secs,
  };
}
