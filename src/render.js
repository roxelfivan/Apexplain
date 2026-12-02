/**
 * Full video render: frames → H.264, mux with scene voice tracks.
 */
import fs from 'node:fs';
import path from 'node:path';
import { createCanvas } from '@napi-rs/canvas';
import { captionAt, drawCaption, toSrt } from './captions.js';
import { chapterAt, chromeGeometry, drawProgressChrome, resolveChapters } from './chrome.js';
import { createFrameContext, drawSceneFrame } from './engine.js';
import { throwIfAborted } from './errors.js';
import { frameEncoder, runFfmpeg } from './ffmpeg.js';
import { preloadProjectImages } from './images.js';
import { buildSoundtrack } from './soundtrack.js';

export { buildSoundtrack };

function sceneAt(timeline, t) {
  for (let i = timeline.scenes.length - 1; i >= 0; i--) {
    const sc = timeline.scenes[i];
    if (t + 1e-6 >= sc.start) return sc;
  }
  return timeline.scenes[0];
}

/**
 * Render MP4 + SRT.
 */
export async function renderVideo(
  project,
  timeline,
  { draft = false, log = () => {}, signal } = {},
) {
  throwIfAborted(signal);
  const fps = timeline.fps || project.video.fps || 30;
  const frames = timeline.frames || Math.round(timeline.duration * fps);
  const burnCaptions =
    project.video.size === '9:16' ||
    project.video.captions === true ||
    project.video.captions === 'on' ||
    (project.video.captions === 'auto' && project.video.size === '9:16');

  fs.mkdirSync(project.paths.out, { recursive: true });
  fs.mkdirSync(project.paths.build, { recursive: true });

  const videoOnly = path.join(project.paths.build, 'video-silent.mp4');
  const soundtrack = buildSoundtrack(project, timeline);
  const frameCtx = createFrameContext(project.video);
  const { width, height, theme, safe, type } = frameCtx;
  const canvas = createCanvas(width, height);
  const ctx = canvas.getContext('2d');

  // Phase 3 chrome: opt-in chapter/progress strip below the safe area.
  const chapters = resolveChapters({
    video: project.video,
    timeline,
    storyboard: project.storyboard || '',
  });
  const geo = chromeGeometry({ width, height, safe, type });
  const captionInset = chapters.enabled ? geo.inset : 0;
  if (chapters.enabled) {
    log(
      `render: chrome on — ${chapters.items.length} chapter(s)` +
        (chapters.items.some((c) => c.label) ? '' : ' (progress bar only)'),
    );
  }

  preloadProjectImages(project.paths.root, project.scenes);
  log(`render: ${frames} frames at ${fps} fps (${width}x${height})` + (draft ? ' draft' : ''));
  const enc = frameEncoder({ fps, out: videoOnly, draft });
  const t0 = Date.now();

  try {
    for (let f = 0; f < frames; f++) {
      if (f % 5 === 0) throwIfAborted(signal);
      const t = f / fps;
      const sc = sceneAt(timeline, t);
      const localT = Math.max(0, t - sc.start);
      drawSceneFrame(ctx, {
        video: project.video,
        sceneId: sc.id,
        layout: project.scenes[sc.id],
        sceneTimeline: sc,
        t: localT,
        width,
        height,
        theme,
        safe,
        type,
        projectRoot: project.paths.root,
      });
      if (chapters.enabled) {
        drawProgressChrome(ctx, {
          chapters,
          progress: timeline.duration ? t / timeline.duration : 0,
          chapterIndex: chapterAt(chapters, t),
          width,
          height,
          theme,
          safe,
          type,
          lang: project.video.lang || 'en',
        });
      }
      if (burnCaptions) {
        drawCaption(ctx, captionAt(sc, localT, { speakers: project.video.speakers }), {
          width,
          height,
          theme,
          lang: project.video.lang || 'en',
          bottomInset: captionInset,
        });
      }
      await enc.write(canvas.toBuffer('image/jpeg', draft ? 70 : 85));
      if (f > 0 && f % Math.max(1, Math.floor(fps * 3)) === 0) {
        const elapsed = (Date.now() - t0) / 1000;
        const rate = f / Math.max(elapsed, 0.01);
        const left = (frames - f) / rate;
        log(`render: frame ${f}/${frames} (~${Math.round(left)}s left)`);
      }
    }
    await enc.close();
  } catch (e) {
    enc.kill();
    throw e;
  }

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
