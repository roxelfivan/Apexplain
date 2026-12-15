/** Resolve make/render visual mode from video.json. */
export function resolveVisualMode(video) {
  const raw = String(video?.visual || video?.style || 'creative').trim().toLowerCase();
  if (raw === 'slides' || raw === 'slide' || raw === 'classic') return 'slides';
  return 'creative';
}
