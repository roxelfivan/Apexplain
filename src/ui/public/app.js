const $ = (id) => document.getElementById(id);

let current = null;
/** @type {Map<string, true>} sceneId:index keys with a ready preview */
const chunkPreviewReady = new Map();
/** @type {AbortController | null} */
let makeAbort = null;

function setMakeRunning(running) {
  if ($('makeBtn')) $('makeBtn').disabled = running;
  if ($('dryBtn')) $('dryBtn').disabled = running;
  if ($('generateBtn')) $('generateBtn').disabled = running;
  if ($('reviewHtmlBtn')) $('reviewHtmlBtn').disabled = running;
  if ($('newHtmlBtn')) $('newHtmlBtn').disabled = running;
  if ($('stopMakeBtn')) $('stopMakeBtn').disabled = !running;
}

/** @type {{ url: string, scenes: Array<{id:string,start:number,dur:number}>, width: number, height: number, activeSceneId: string | null, dirty?: boolean, selectionKind?: string | null } | null} */
let htmlPreviewState = null;
/** @type {AbortController | null} */
let htmlCommentAbort = null;
/** @type {((payload: { sceneId?: string, html?: string, ok?: boolean }) => void) | null} */
let htmlPreviewExportWaiter = null;

function slugify(input) {
  const s = String(input || '')
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^A-Za-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .toLowerCase()
    .slice(0, 48);
  return s;
}

function clampTargetSeconds(raw) {
  if (raw == null || raw === '') return null;
  // Leftover template fill must not count as a length.
  if (typeof raw === 'string' && /\{\{/.test(raw)) return null;
  const n = Number(raw);
  if (!Number.isFinite(n)) return null;
  return Math.round(Math.min(600, Math.max(15, n)));
}

/**
 * Repair common template leftovers like `"targetSeconds": {{targetSeconds}}`
 * or `"targetSeconds": "{{targetSeconds}}"` from a stale init.
 */
function repairVideoJsonText(text) {
  let s = String(text || '');
  const fromInput = clampTargetSeconds($('targetSeconds')?.value) ?? 60;
  s = s.replace(
    /("targetSeconds"\s*:\s*)"\{\{\s*targetSeconds\s*\}\}"/gi,
    `$1${fromInput}`,
  );
  s = s.replace(
    /("targetSeconds"\s*:\s*)\{\{\s*targetSeconds\s*\}\}/gi,
    `$1${fromInput}`,
  );
  s = s.replace(/\{\{\s*targetSeconds\s*\}\}/gi, String(fromInput));
  // Other leftover {{placeholders}} → empty string so JSON can parse.
  s = s.replace(/\{\{\s*(\w+)\s*\}\}/g, '""');
  return s;
}

/** Coerce video.targetSeconds; rewrite quoted template leftovers into a number. */
function normalizeVideoTargetSeconds(video, fallback = 60) {
  const t = clampTargetSeconds(video?.targetSeconds) ?? fallback;
  if (video && video.targetSeconds !== t) video.targetSeconds = t;
  return t;
}

function parseVideoEditor() {
  const raw = $('videoEditor').value;
  let video;
  try {
    video = JSON.parse(raw);
  } catch {
    const repaired = repairVideoJsonText(raw);
    video = JSON.parse(repaired);
    $('videoEditor').value = JSON.stringify(video, null, 2) + '\n';
  }
  // Quoted "{{targetSeconds}}" parses as JSON but is not a real length — fix in place.
  if (typeof video.targetSeconds === 'string' && /\{\{/.test(video.targetSeconds)) {
    const repaired = repairVideoJsonText(JSON.stringify(video));
    video = JSON.parse(repaired);
    normalizeVideoTargetSeconds(video, clampTargetSeconds($('targetSeconds')?.value) ?? 60);
    $('videoEditor').value = JSON.stringify(video, null, 2) + '\n';
  }
  return video;
}

/** Pull targetSeconds from video.json textarea into the number input. */
function syncTargetSecondsFromEditor() {
  const input = $('targetSeconds');
  if (!input) return;
  try {
    const video = parseVideoEditor();
    const n = clampTargetSeconds(video.targetSeconds);
    if (n != null) input.value = String(n);
  } catch {
    /* leave input as-is while JSON is mid-edit */
  }
}

/** Pull Phase 3 chrome flags + visual mode from video.json. */
function syncChromeFromEditor() {
  const chapters = $('chapters');
  const progress = $('progressChrome');
  const visual = $('vjVisual');
  try {
    const video = parseVideoEditor();
    if (chapters) {
      const list = Array.isArray(video.chapters)
        ? video.chapters.map((c) => (typeof c === 'string' ? c : c?.label || '')).filter(Boolean)
        : [];
      chapters.value = list.join(', ');
    }
    if (progress) progress.checked = video.progress === true;
    if (visual) {
      const mode = String(video.visual || video.style || 'creative').toLowerCase();
      visual.value = mode === 'slides' || mode === 'slide' || mode === 'classic' ? 'slides' : 'creative';
    }
  } catch {
    /* leave inputs as-is while JSON is mid-edit */
  }
}

/** Write chrome flags + visual mode from the UI into video.json. */
function syncChromeToEditor() {
  const chapters = $('chapters');
  const progress = $('progressChrome');
  const visual = $('vjVisual');
  let video;
  try {
    video = parseVideoEditor();
  } catch {
    return;
  }
  const list = String(chapters?.value || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  if (list.length) video.chapters = list;
  else delete video.chapters;
  video.progress = Boolean(progress?.checked);
  if (visual) video.visual = visual.value === 'slides' ? 'slides' : 'creative';
  delete video.style;
  $('videoEditor').value = JSON.stringify(video, null, 2) + '\n';
  syncVideoJsonFormFromEditor();
  syncSubtitleFromEditor();
}

/** @type {{ kokoro: string[], drama: {id:string,label:string}[] }} */
let speakerVoiceOptions = { kokoro: [], drama: [] };

/** True after the user edits Subtitle style controls (so Save does not invent defaults). */
let captionStyleDirty = false;
let videoFormSyncing = false;

function writeVideoEditor(video) {
  $('videoEditor').value = JSON.stringify(video, null, 2) + '\n';
}

function captionsMode(video) {
  const c = video?.captions;
  if (c === false || c === 'off') return 'off';
  if (c === true || c === 'on') return 'on';
  return 'auto';
}

function applyCaptionsMode(video, mode) {
  if (mode === 'on') video.captions = true;
  else if (mode === 'off') video.captions = false;
  else video.captions = 'auto';
}

function hexForColorInput(raw, fallback = '#ffffff') {
  const s = String(raw || '').trim();
  if (/^#[0-9a-fA-F]{6}$/.test(s)) return s;
  if (/^#[0-9a-fA-F]{3}$/.test(s)) {
    return `#${s[1]}${s[1]}${s[2]}${s[2]}${s[3]}${s[3]}`;
  }
  return fallback;
}

function captionStyleFromPrefix(prefix) {
  const style = {};
  const color = String($(`${prefix}CaptionColorHex`)?.value || '').trim();
  const font = String($(`${prefix}CaptionFont`)?.value || '').trim();
  const weight = String($(`${prefix}CaptionWeight`)?.value || '').trim();
  const sizeRaw = String($(`${prefix}CaptionSize`)?.value || '').trim();
  const align = String($(`${prefix}CaptionAlign`)?.value || '').trim();
  const italic = $(`${prefix}CaptionItalic`);
  if (color) style.color = color;
  if (font) style.font = font;
  if (weight) style.weight = Number(weight);
  if (italic?.checked) style.italic = true;
  if (sizeRaw) {
    const size = Number(sizeRaw);
    if (Number.isFinite(size)) style.size = Math.round(Math.min(120, Math.max(12, size)));
  }
  if (align) style.align = align;
  if (prefix === 'sub') {
    const bg = $('subCaptionBackground');
    const bgHex = String($('subCaptionBgColorHex')?.value || '').trim();
    if (bg && !bg.checked) style.background = false;
    if (bgHex) style.backgroundColor = bgHex;
  }
  return Object.keys(style).length ? style : null;
}

function fillCaptionControls(prefix, video) {
  const style = video.captionStyle && typeof video.captionStyle === 'object' ? video.captionStyle : {};
  const captions = $(`${prefix}Captions`);
  const skin = $(`${prefix}CaptionSkin`);
  if (captions) captions.value = captionsMode(video);
  if (skin) skin.value = video.captionSkin || 'pill';
  const colorHex = $(`${prefix}CaptionColorHex`);
  const color = $(`${prefix}CaptionColor`);
  if (colorHex) colorHex.value = style.color || '';
  if (color) color.value = hexForColorInput(style.color, '#ffffff');
  if ($(`${prefix}CaptionFont`)) $(`${prefix}CaptionFont`).value = style.font || '';
  if ($(`${prefix}CaptionWeight`)) $(`${prefix}CaptionWeight`).value = style.weight != null ? String(style.weight) : '';
  if ($(`${prefix}CaptionItalic`)) $(`${prefix}CaptionItalic`).checked = style.italic === true;
  if ($(`${prefix}CaptionSize`)) $(`${prefix}CaptionSize`).value = style.size != null ? String(style.size) : '';
  if ($(`${prefix}CaptionAlign`)) $(`${prefix}CaptionAlign`).value = style.align || '';
  if (prefix === 'sub') {
    if ($('subCaptionBackground')) $('subCaptionBackground').checked = style.background !== false;
    if ($('subCaptionBgColorHex')) $('subCaptionBgColorHex').value = style.backgroundColor || '';
    if ($('subCaptionBgColor')) $('subCaptionBgColor').value = hexForColorInput(style.backgroundColor, '#111111');
    updateSubtitlePreview();
  }
}

const SUBTITLE_PREVIEW_FONTS = {
  sans: '"DM Sans","Noto Sans TC","PingFang TC",sans-serif',
  serif: '"Fraunces","Noto Serif TC","Iowan Old Style",Georgia,serif',
  mono: 'ui-monospace,SFMono-Regular,Menlo,Consolas,monospace',
};

function subtitlePreviewSample(lang) {
  if (lang === 'zh-HK') return '這是字幕預覽。';
  if (lang === 'zh-CN') return '这是字幕预览。';
  return 'This is a subtitle preview.';
}

function updateSubtitlePreview() {
  const stage = $('subCaptionPreviewStage');
  const pill = $('subCaptionPreviewPill');
  if (!stage || !pill) return;
  let video = {};
  try {
    video = parseVideoEditor();
  } catch {
    video = {};
  }
  const lang = video.lang || 'en';
  const theme = video.theme === 'dark' ? 'dark' : 'studio';
  const size = video.size === '9:16' ? '9:16' : '16:9';
  const skin = $('subCaptionSkin')?.value || video.captionSkin || 'pill';
  const mode = $('subCaptions')?.value || captionsMode(video);
  const align = $('subCaptionAlign')?.value || (skin === 'editorial' ? 'left' : 'center');
  const color = String($('subCaptionColorHex')?.value || '').trim();
  const font = String($('subCaptionFont')?.value || '').trim();
  const weight = String($('subCaptionWeight')?.value || '').trim();
  const sizeRaw = String($('subCaptionSize')?.value || '').trim();
  const italic = Boolean($('subCaptionItalic')?.checked);
  const backgroundOn = $('subCaptionBackground') ? $('subCaptionBackground').checked : true;
  const bgColor = String($('subCaptionBgColorHex')?.value || '').trim();

  stage.dataset.skin = skin;
  stage.dataset.theme = theme;
  stage.dataset.size = size;
  stage.dataset.align = align;
  stage.dataset.captions = mode === 'off' ? 'off' : 'on';
  pill.textContent = subtitlePreviewSample(lang);

  pill.style.color = color || '';
  pill.style.fontFamily = font && SUBTITLE_PREVIEW_FONTS[font] ? SUBTITLE_PREVIEW_FONTS[font] : '';
  pill.style.fontWeight = weight || '';
  pill.style.fontStyle = italic ? 'italic' : '';
  if (sizeRaw) {
    const n = Number(sizeRaw);
    if (Number.isFinite(n)) {
      const previewPx = Math.max(12, Math.min(28, Math.round(n * 0.42)));
      pill.style.fontSize = `${previewPx}px`;
    } else {
      pill.style.fontSize = '';
    }
  } else {
    pill.style.fontSize = '';
  }
  pill.style.textAlign = align;
  if (!backgroundOn) {
    pill.style.background = 'transparent';
    pill.style.border = 'none';
    pill.style.boxShadow = 'none';
  } else if (bgColor) {
    pill.style.background = bgColor;
    pill.style.border = '';
    pill.style.boxShadow = '';
  } else {
    pill.style.background = '';
    pill.style.border = '';
    pill.style.boxShadow = '';
  }
}

function syncSubtitleFromEditor() {
  if (!$('subCaptions') || videoFormSyncing) return;
  try {
    fillCaptionControls('sub', parseVideoEditor());
  } catch {
    /* leave inputs as-is while JSON is mid-edit */
  }
}

function syncSubtitleToEditor({ style = captionStyleDirty } = {}) {
  if (!$('subCaptions')) return;
  let video;
  try {
    video = parseVideoEditor();
  } catch {
    return;
  }
  applyCaptionsMode(video, $('subCaptions').value);
  video.captionSkin = $('subCaptionSkin')?.value || 'pill';
  if (style) {
    const next = captionStyleFromPrefix('sub');
    if (next) video.captionStyle = next;
    else delete video.captionStyle;
  }
  writeVideoEditor(video);
}

function syncVideoJsonFormFromEditor() {
  if (!$('vjTitle') || videoFormSyncing) return;
  let video;
  try {
    video = parseVideoEditor();
  } catch {
    return;
  }
  videoFormSyncing = true;
  try {
    $('vjTitle').value = video.title || '';
    $('vjLang').value = video.lang || 'en';
    $('vjSize').value = video.size === '9:16' ? '9:16' : '16:9';
    $('vjTheme').value = video.theme === 'dark' ? 'dark' : 'studio';
    const mode = String(video.visual || video.style || 'creative').toLowerCase();
    $('vjVisual').value = mode === 'slides' || mode === 'slide' || mode === 'classic' ? 'slides' : 'creative';
    $('vjVoice').value = video.voice || '';
    const tr = String(video.transition || '').toLowerCase();
    $('vjTransition').value = ['dissolve', 'blur', 'zoom'].includes(tr) ? tr : '';
    $('vjSfx').checked = video.sfx === true;
  } finally {
    videoFormSyncing = false;
  }
}

function syncVideoJsonFormToEditor({ style = captionStyleDirty } = {}) {
  if (!$('vjTitle')) return;
  let video;
  try {
    video = parseVideoEditor();
  } catch {
    return;
  }
  video.title = String($('vjTitle').value || '').trim();
  video.lang = $('vjLang').value || 'en';
  video.size = $('vjSize').value === '9:16' ? '9:16' : '16:9';
  video.theme = $('vjTheme').value === 'dark' ? 'dark' : 'studio';
  video.visual = $('vjVisual').value === 'slides' ? 'slides' : 'creative';
  delete video.style;
  const voice = String($('vjVoice').value || '').trim();
  if (voice) video.voice = voice;
  const t = clampTargetSeconds($('targetSeconds')?.value);
  if (t != null) video.targetSeconds = t;
  const tr = String($('vjTransition').value || '').trim();
  if (tr) video.transition = tr;
  else delete video.transition;
  video.sfx = Boolean($('vjSfx').checked);
  video.progress = Boolean($('progressChrome')?.checked);
  const chapters = String($('chapters')?.value || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  if (chapters.length) video.chapters = chapters;
  else delete video.chapters;
  writeVideoEditor(video);
  syncChromeFromEditor();
}

function refreshVideoFormsFromEditor() {
  syncTargetSecondsFromEditor();
  syncChromeFromEditor();
  syncSpeakersFromEditor();
  syncMusicFromEditor();
  syncVideoJsonFormFromEditor();
  syncSubtitleFromEditor();
  updateSubtitlePreview();
}

function readSpeakersFromTable() {
  const body = $('speakersBody');
  if (!body) return {};
  const out = {};
  for (const tr of body.querySelectorAll('tr')) {
    const id = String(tr.querySelector('[data-field="id"]')?.value || '')
      .trim()
      .toLowerCase();
    if (!id || !/^[a-z0-9][a-z0-9-]{0,39}$/.test(id)) continue;
    const label = String(tr.querySelector('[data-field="label"]')?.value || '').trim() || id;
    const kokoro = String(tr.querySelector('[data-field="kokoro"]')?.value || '').trim();
    const drama = String(tr.querySelector('[data-field="drama"]')?.value || '').trim();
    out[id] = {
      label,
      ...(kokoro ? { kokoro } : {}),
      ...(drama && drama !== 'none' ? { drama } : drama === 'none' ? { drama: 'none' } : {}),
    };
  }
  return out;
}

function syncSpeakersToEditor() {
  let video;
  try {
    video = parseVideoEditor();
  } catch {
    return;
  }
  const speakers = readSpeakersFromTable();
  if (Object.keys(speakers).length) video.speakers = speakers;
  else delete video.speakers;
  $('videoEditor').value = JSON.stringify(video, null, 2) + '\n';
  updateScriptSpeakersHint(speakers);
}

function syncSpeakersFromEditor() {
  try {
    const video = parseVideoEditor();
    renderSpeakersEditor(video.speakers || {});
    updateScriptSpeakersHint(video.speakers || {});
  } catch {
    /* leave as-is while JSON is mid-edit */
  }
}

function updateScriptSpeakersHint(speakers) {
  const el = $('scriptSpeakersHint');
  if (!el) return;
  const ids = Object.keys(speakers || {});
  if (!ids.length) {
    el.hidden = true;
    el.textContent = '';
    return;
  }
  el.hidden = false;
  el.textContent = `Known speakers (all used in dialogue Autogenerate): ${ids.join(', ')} — ## scene {speaker=id} or @id: line`;
}

function fillVoiceSelect(sel, options, selected, { includeNone = false, noneLabel = '—' } = {}) {
  if (!sel) return;
  sel.innerHTML = '';
  const blank = document.createElement('option');
  blank.value = '';
  blank.textContent = noneLabel;
  sel.appendChild(blank);
  if (includeNone) {
    const none = document.createElement('option');
    none.value = 'none';
    none.textContent = 'none (model default)';
    sel.appendChild(none);
  }
  for (const opt of options || []) {
    const id = typeof opt === 'string' ? opt : opt.id;
    const label = typeof opt === 'string' ? opt : opt.label || opt.id;
    const o = document.createElement('option');
    o.value = id;
    o.textContent = label;
    sel.appendChild(o);
  }
  if (selected) sel.value = selected;
}

function renderSpeakersEditor(speakers) {
  const body = $('speakersBody');
  if (!body) return;
  body.innerHTML = '';
  const entries = Object.entries(speakers || {});
  if (!entries.length) {
    const tr = document.createElement('tr');
    tr.className = 'speakers-empty';
    const td = document.createElement('td');
    td.colSpan = 5;
    td.className = 'muted';
    td.textContent =
      'No speakers yet — Add speaker, pick a Drama clone / Kokoro voice, then use @id: in script.md.';
    tr.appendChild(td);
    body.appendChild(tr);
    return;
  }
  for (const [id, entry] of entries) {
    body.appendChild(makeSpeakerRow(id, entry || {}));
  }
}

function makeSpeakerRow(id, entry) {
  const tr = document.createElement('tr');
  const tdId = document.createElement('td');
  const idInput = document.createElement('input');
  idInput.type = 'text';
  idInput.dataset.field = 'id';
  idInput.value = id || '';
  idInput.placeholder = 'host';
  idInput.autocomplete = 'off';
  idInput.spellcheck = false;
  idInput.addEventListener('change', () => syncSpeakersToEditor());
  idInput.addEventListener('blur', () => syncSpeakersToEditor());
  tdId.appendChild(idInput);

  const tdLabel = document.createElement('td');
  const labelInput = document.createElement('input');
  labelInput.type = 'text';
  labelInput.dataset.field = 'label';
  labelInput.value = entry.label || id || '';
  labelInput.placeholder = 'Label';
  labelInput.addEventListener('change', () => syncSpeakersToEditor());
  labelInput.addEventListener('blur', () => syncSpeakersToEditor());
  tdLabel.appendChild(labelInput);

  const tdKokoro = document.createElement('td');
  const kokoroSel = document.createElement('select');
  kokoroSel.dataset.field = 'kokoro';
  fillVoiceSelect(kokoroSel, speakerVoiceOptions.kokoro, entry.kokoro || '', {
    noneLabel: 'Default narrator',
  });
  kokoroSel.addEventListener('change', () => syncSpeakersToEditor());
  tdKokoro.appendChild(kokoroSel);

  const tdDrama = document.createElement('td');
  const dramaSel = document.createElement('select');
  dramaSel.dataset.field = 'drama';
  fillVoiceSelect(dramaSel, speakerVoiceOptions.drama, entry.drama || '', {
    includeNone: true,
    noneLabel: 'Default narrator',
  });
  dramaSel.addEventListener('change', () => syncSpeakersToEditor());
  tdDrama.appendChild(dramaSel);

  const tdAct = document.createElement('td');
  const del = document.createElement('button');
  del.type = 'button';
  del.className = 'secondary icon-btn';
  del.title = 'Remove speaker';
  del.innerHTML = TRASH_ICON;
  del.addEventListener('click', () => {
    tr.remove();
    if (!$('speakersBody')?.querySelector('tr:not(.speakers-empty)')) {
      renderSpeakersEditor({});
    }
    syncSpeakersToEditor();
  });
  tdAct.appendChild(del);

  tr.appendChild(tdId);
  tr.appendChild(tdLabel);
  tr.appendChild(tdKokoro);
  tr.appendChild(tdDrama);
  tr.appendChild(tdAct);
  return tr;
}

async function ensureSpeakerVoiceOptions({ force = false } = {}) {
  if (!force && speakerVoiceOptions.kokoro.length && speakerVoiceOptions.drama.length) return;
  try {
    const [settings, voices] = await Promise.all([
      api('/api/settings'),
      api('/api/tts/voices').catch(() => null),
    ]);
    speakerVoiceOptions.kokoro = settings.tts?.kokoroVoices || [];
    const dramaList =
      voices?.voices ||
      settings.tts?.dramaVoices ||
      [];
    // Skip the synthetic "none" row — fillVoiceSelect already adds Default narrator / none.
    speakerVoiceOptions.drama = dramaList
      .filter((v) => v && v.id && v.id !== 'none')
      .map((v) => ({
        id: v.id,
        label: v.ready === false ? `${v.label || v.id} (not ready)` : v.label || v.id,
      }));
    const status = $('speakersVoiceStatus');
    if (status) {
      const n = speakerVoiceOptions.drama.length;
      status.hidden = false;
      status.textContent =
        n > 0
          ? `${n} Drama voice clone(s) available from Settings (built-ins + imports).`
          : 'No Drama clones yet — import under Settings → Voice clone, then reopen Speakers.';
    }
  } catch {
    /* keep empty — selects still work with blank */
  }
}

/** Refresh Speakers tab: reload clone list + re-render rows from video.json. */
async function refreshSpeakersTab() {
  await ensureSpeakerVoiceOptions({ force: true });
  syncSpeakersFromEditor();
}

function addSpeakerRow() {
  const body = $('speakersBody');
  if (!body) return;
  const empty = body.querySelector('tr.speakers-empty');
  if (empty) empty.remove();
  let n = 1;
  const used = new Set(
    [...body.querySelectorAll('[data-field="id"]')].map((el) => el.value.trim().toLowerCase()),
  );
  while (used.has(`speaker${n}`)) n += 1;
  body.appendChild(makeSpeakerRow(`speaker${n}`, { label: `Speaker ${n}` }));
  syncSpeakersToEditor();
}

/** Write the number input into video.json textarea (keeps other fields). */
function syncTargetSecondsToEditor() {
  const input = $('targetSeconds');
  if (!input) return;
  const n = clampTargetSeconds(input.value) ?? 60;
  let video;
  try {
    video = parseVideoEditor();
  } catch {
    return;
  }
  video.targetSeconds = n;
  input.value = String(n);
  $('videoEditor').value = JSON.stringify(video, null, 2) + '\n';
  syncVideoJsonFormFromEditor();
}

const DESKTOP_MQ = window.matchMedia('(min-width: 768px)');
const TRASH_ICON =
  '<svg class="icon" viewBox="0 0 24 24" aria-hidden="true"><path fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" d="M3 6h18M8 6V4h8v2m1 0-.9 14H8.9L8 6m-3 0 1 14h12l1-14"/></svg>';

function isDesktop() {
  return DESKTOP_MQ.matches;
}

function setNavOpen(open) {
  const sidebar = $('sidebar');
  const backdrop = $('backdrop');
  const toggle = $('navToggle');
  const shouldOpen = !!open && !isDesktop();
  document.body.classList.toggle('nav-open', shouldOpen);
  sidebar.classList.toggle('open', shouldOpen);
  if (backdrop) backdrop.hidden = !shouldOpen;
  toggle.setAttribute('aria-expanded', String(shouldOpen));
  toggle.setAttribute('aria-label', shouldOpen ? 'Close projects menu' : 'Open projects menu');
}

function closeNav() {
  setNavOpen(false);
}

function routeFor(name) {
  return name ? `#/p/${encodeURIComponent(name)}` : '#/';
}

function projectFromHash() {
  const m = location.hash.match(/^#\/p\/([^/?]+)$/);
  if (!m) return null;
  try {
    return decodeURIComponent(m[1]);
  } catch {
    return null;
  }
}

function syncHash(name) {
  const next = routeFor(name);
  if (location.hash === next) return;
  if (!name && (!location.hash || location.hash === '#')) return;
  history.pushState({ project: name || null }, '', next);
}

function showCreateError(msg) {
  const el = $('createError');
  const title = $('newTitle');
  const folder = $('newName');
  if (!msg) {
    el.classList.add('hidden');
    el.textContent = '';
    title.removeAttribute('aria-invalid');
    folder.removeAttribute('aria-invalid');
    return;
  }
  el.textContent = msg;
  el.classList.remove('hidden');
  const folderIssue = /folder name/i.test(msg);
  title.setAttribute('aria-invalid', folderIssue ? 'false' : 'true');
  folder.setAttribute('aria-invalid', 'true');
  el.focus();
}

function setOutputStatus(text, cls = '') {
  const el = $('outputStatus');
  if (!el) return;
  el.textContent = text;
  el.className = `output-status${cls ? ` ${cls}` : ' muted'}`;
}

function revealOutput() {
  const out = $('output');
  if (out) out.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
}

function log(msg, cls = '') {
  const el = $('log');
  const line = document.createElement('div');
  if (cls) line.className = cls;
  line.textContent = typeof msg === 'string' ? msg : JSON.stringify(msg, null, 2);
  el.appendChild(line);
  el.scrollTop = el.scrollHeight;
}

function clearLog() {
  $('log').textContent = '';
}

function refreshPlayer(hasVideo) {
  const player = $('player');
  if (!current || !hasVideo) {
    player.removeAttribute('src');
    player.classList.remove('visible');
    return;
  }
  player.src = `/api/projects/${encodeURIComponent(current)}/video.mp4?t=${Date.now()}`;
  player.classList.add('visible');
  player.load();
}

function hideWavPreview() {
  const player = $('wavPlayer');
  const bar = $('wavPlayerBar');
  const link = $('wavDownloadLink');
  const label = $('wavPlayerLabel');
  if (player) {
    player.pause?.();
    player.removeAttribute('src');
    player.classList.remove('visible');
    player.load?.();
  }
  if (link) {
    link.removeAttribute('href');
    link.removeAttribute('download');
  }
  if (label) label.textContent = 'Narration WAV';
  bar?.classList.add('hidden');
}

function refreshWavPreview({
  url,
  duration,
  filename,
  autoplay = false,
  format = 'wav',
} = {}) {
  const player = $('wavPlayer');
  const bar = $('wavPlayerBar');
  const link = $('wavDownloadLink');
  const label = $('wavPlayerLabel');
  if (!player || !current) return;
  const kind = format === 'mp3' ? 'mp3' : 'wav';
  const src =
    url ||
    `/api/projects/${encodeURIComponent(current)}/script.${kind}?t=${Date.now()}`;
  const downloadUrl = src.includes('?') ? `${src}&download=1` : `${src}?download=1`;
  player.src = src;
  player.classList.add('visible');
  player.load();
  const kindLabel = kind === 'mp3' ? 'MP3' : 'WAV';
  if (label) {
    label.textContent =
      duration != null
        ? `Narration ${kindLabel} (${Number(duration).toFixed(1)}s)`
        : `Narration ${kindLabel}`;
  }
  if (link) {
    link.href = downloadUrl;
    link.download = filename || `${current}.${kind}`;
    link.textContent = `Download ${kindLabel}`;
  }
  bar?.classList.remove('hidden');
  revealOutput();
  if (autoplay) player.play?.().catch(() => {});
}

async function api(path, opts = {}) {
  const res = await fetch(path, {
    headers: { 'Content-Type': 'application/json', ...(opts.headers || {}) },
    ...opts,
  });
  const text = await res.text();
  let body;
  try {
    body = text ? JSON.parse(text) : {};
  } catch {
    body = { ok: false, error: text };
  }
  if (!res.ok || body.ok === false) {
    const err = new Error(body.error || res.statusText || 'request failed');
    err.body = body;
    throw err;
  }
  return body;
}

function setLlmStatusLine(llm) {
  const el = $('llmStatus');
  if (!el || !llm) return;
  const ready = llm.ready?.ok;
  const name = llm.label || llm.provider || 'LLM';
  el.textContent = ready ? `LLM: ${name}` : `LLM: ${name} (not ready)`;
}

async function refreshMeta() {
  const meta = await api('/api/meta');
  $('version').textContent = `v${meta.version}`;
  setLlmStatusLine(meta.llm);
}

async function refreshProjects() {
  const data = await api('/api/projects');
  const list = $('projectList');
  list.innerHTML = '';
  if (!data.projects.length) {
    const li = document.createElement('li');
    li.className = 'muted';
    li.textContent = 'No projects yet';
    list.appendChild(li);
    return;
  }
  for (const p of data.projects) {
    const li = document.createElement('li');
    li.className = 'project-row';

    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'project-open';
    btn.innerHTML = `<span class="name">${escapeHtml(p.name)}</span><span class="meta">${escapeHtml(
      p.title,
    )} · ${escapeHtml(p.lang)}${p.hasVideo ? ' · mp4' : ''}</span>`;
    if (current === p.name) btn.classList.add('active');
    btn.addEventListener('click', () => openProject(p.name));

    const del = document.createElement('button');
    del.type = 'button';
    del.className = 'project-delete';
    del.title = `Remove ${p.name}`;
    del.setAttribute('aria-label', `Remove ${p.name}`);
    del.innerHTML = TRASH_ICON;
    del.addEventListener('click', (e) => {
      e.stopPropagation();
      removeProject(p.name);
    });

    li.appendChild(btn);
    li.appendChild(del);
    list.appendChild(li);
  }
}

async function removeProject(name) {
  const ok = window.confirm(
    `Remove project “${name}”?\n\nThis deletes the folder under videos/ and cannot be undone.`,
  );
  if (!ok) return;
  try {
    await api(`/api/projects/${encodeURIComponent(name)}`, { method: 'DELETE' });
    if (current === name) {
      showEmpty({ fromHash: false });
    }
    await refreshProjects();
  } catch (e) {
    window.alert(e.message || 'Remove failed');
  }
}

function escapeHtml(s) {
  return String(s)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
}

function setTab(name, { focus = false } = {}) {
  const tabs = [...document.querySelectorAll('.tab')];
  let active = null;
  tabs.forEach((t) => {
    const on = t.dataset.tab === name;
    t.classList.toggle('active', on);
    t.setAttribute('aria-selected', String(on));
    t.tabIndex = on ? 0 : -1;
    if (on) active = t;
  });
  document.querySelectorAll('.tab-panel').forEach((p) => {
    const on = p.dataset.panel === name;
    p.classList.toggle('active', on);
    p.hidden = !on;
  });
  if (focus && active) active.focus();
}

function showEmpty({ fromHash = false } = {}) {
  current = null;
  $('editor').classList.add('hidden');
  $('empty').classList.remove('hidden');
  refreshPlayer(false);
  hideWavPreview();
  clearLog();
  setOutputStatus('idle');
  if (!fromHash) syncHash(null);
}

/** Ensure video.json tab → Target length box + video.json agree; default 60 when missing. */
function ensureTargetSeconds(preferred = null) {
  const input = $('targetSeconds');
  let video;
  try {
    video = parseVideoEditor();
  } catch {
    const t = clampTargetSeconds(preferred) ?? clampTargetSeconds(input?.value) ?? 60;
    if (input) input.value = String(t);
    return t;
  }
  // Prefer explicit preferred (create form / box), then the Target length box, then video.json.
  const t =
    clampTargetSeconds(preferred) ??
    clampTargetSeconds(input?.value) ??
    clampTargetSeconds(video.targetSeconds) ??
    60;
  normalizeVideoTargetSeconds(video, t);
  video.targetSeconds = t;
  if (input) input.value = String(t);
  $('videoEditor').value = JSON.stringify(video, null, 2) + '\n';
  return t;
}
async function openProject(name, { fromHash = false, targetSeconds = null } = {}) {
  current = name;
  const data = await api(`/api/projects/${encodeURIComponent(name)}/files`);
  $('empty').classList.add('hidden');
  $('editor').classList.remove('hidden');
  $('projectTitle').textContent = name;
  closeNav();
  if (!fromHash) syncHash(name);
  $('videoEditor').value = data.video;
  let lang = 'en';
  const t = ensureTargetSeconds(targetSeconds);
  captionStyleDirty = Boolean(parseVideoEditorSafe()?.captionStyle);
  syncChromeFromEditor();
  await ensureSpeakerVoiceOptions();
  syncSpeakersFromEditor();
  syncMusicFromEditor();
  syncVideoJsonFormFromEditor();
  syncSubtitleFromEditor();
  try {
    lang = parseVideoEditor().lang || 'en';
  } catch {
    /* ignore */
  }
  $('projectMeta').textContent = `lang=${lang} · ~${t}s · click tabs to edit files`;
  if ($('storyboardEditor')) $('storyboardEditor').value = data.storyboard || '';
  $('scriptEditor').value = data.script;
  if ($('exactSpeechEditor')) $('exactSpeechEditor').value = data.exactSpeech || '';
  $('scenesEditor').value = data.scenes;
  setTab('script');
  clearLog();
  hideWavPreview();
  setOutputStatus(data.hasVideo ? 'ready' : 'idle', data.hasVideo ? 'ok' : '');
  log(`Opened ${name}. Edit the tabs, Save, then Make video.`);
  refreshPlayer(!!data.hasVideo);
  if (data.hasScriptWav) {
    refreshWavPreview({
      url: `/api/projects/${encodeURIComponent(name)}/script.wav?t=${Date.now()}`,
      filename: `${name}.wav`,
    });
  }
  revealOutput();
  await refreshProjects();
  await refreshAssets().catch(() => {});
  chunkPreviewReady.clear();
  await refreshChunks().catch(() => {});
}

async function refreshAssets() {
  const list = $('assetsList');
  if (!list || !current) return;
  const data = await api(`/api/projects/${encodeURIComponent(current)}/assets`);
  list.innerHTML = '';
  if (!data.assets?.length) {
    const li = document.createElement('li');
    li.className = 'muted';
    li.textContent = 'No images yet — upload jpg/png/webp.';
    list.appendChild(li);
    return;
  }
  for (const a of data.assets) {
    const li = document.createElement('li');
    li.className = 'asset-row';
    const thumb = document.createElement('img');
    thumb.src = `/api/projects/${encodeURIComponent(current)}/assets/${encodeURIComponent(a.filename)}`;
    thumb.alt = a.filename;
    thumb.width = 48;
    thumb.height = 48;
    const meta = document.createElement('div');
    meta.className = 'asset-meta';
    const code = document.createElement('code');
    code.textContent = a.relative;
    const copy = document.createElement('button');
    copy.type = 'button';
    copy.className = 'secondary';
    copy.textContent = 'Copy path';
    copy.addEventListener('click', async () => {
      try {
        await navigator.clipboard.writeText(`"${a.relative}"`);
        log(`copied ${a.relative}`, 'ok');
      } catch {
        log(a.relative, 'ok');
      }
    });
    const del = document.createElement('button');
    del.type = 'button';
    del.className = 'secondary';
    del.textContent = 'Delete';
    del.addEventListener('click', async () => {
      if (!window.confirm(`Delete ${a.filename}?`)) return;
      await api(`/api/projects/${encodeURIComponent(current)}/assets/${encodeURIComponent(a.filename)}`, {
        method: 'DELETE',
      });
      await refreshAssets();
      log(`deleted ${a.relative}`, 'ok');
    });
    meta.appendChild(code);
    meta.appendChild(copy);
    meta.appendChild(del);
    li.appendChild(thumb);
    li.appendChild(meta);
    list.appendChild(li);
  }
}

function musicDefaults() {
  return { volume: 0.6, duck: 0.35, loop: true, fadeIn: 0.8, fadeOut: 1.2 };
}

function syncMusicToEditor() {
  const enabled = $('musicEnabled');
  const vol = $('musicVolume');
  const duck = $('musicDuck');
  if (!enabled) return;
  let video;
  try {
    video = parseVideoEditor();
  } catch {
    return;
  }
  if (!enabled.checked) {
    delete video.music;
    $('videoEditor').value = JSON.stringify(video, null, 2) + '\n';
    return;
  }
  const existing = video.music && typeof video.music === 'object' ? video.music : {};
  const file =
    (typeof existing.file === 'string' && existing.file.trim()) ||
    $('musicStatus')?.dataset?.file ||
    '';
  if (!file) {
    delete video.music;
    $('videoEditor').value = JSON.stringify(video, null, 2) + '\n';
    return;
  }
  const defaults = musicDefaults();
  video.music = {
    file,
    volume: Number(vol?.value ?? defaults.volume),
    duck: Number(duck?.value ?? defaults.duck),
    loop: true,
    fadeIn: defaults.fadeIn,
    fadeOut: defaults.fadeOut,
  };
  $('videoEditor').value = JSON.stringify(video, null, 2) + '\n';
}

function syncMusicFromEditor() {
  const enabled = $('musicEnabled');
  const vol = $('musicVolume');
  const duck = $('musicDuck');
  const volVal = $('musicVolumeVal');
  const duckVal = $('musicDuckVal');
  const status = $('musicStatus');
  if (!enabled) return;
  let music = null;
  try {
    const video = parseVideoEditor();
    music = video.music && typeof video.music === 'object' ? video.music : null;
  } catch {
    return;
  }
  const defaults = musicDefaults();
  const hasFile = Boolean(music?.file);
  enabled.checked = hasFile;
  if (vol) {
    vol.value = String(music?.volume ?? defaults.volume);
    if (volVal) volVal.textContent = Number(vol.value).toFixed(2);
  }
  if (duck) {
    duck.value = String(music?.duck ?? defaults.duck);
    if (duckVal) duckVal.textContent = Number(duck.value).toFixed(2);
  }
  if (status) {
    status.classList.remove('warn');
    if (hasFile) {
      status.dataset.file = music.file;
      status.textContent = `Active: ${music.file}`;
    } else {
      delete status.dataset.file;
      status.textContent = 'No music selected — upload a file and enable.';
    }
  }
  const preview = $('musicPreview');
  if (preview && hasFile && current) {
    const name = String(music.file).replace(/^assets\//, '');
    preview.src = `/api/projects/${encodeURIComponent(current)}/music/${encodeURIComponent(name)}`;
    // Broken bed → clear the player so a silent/404 control is not mistaken for “no music mix”.
    preview.onerror = () => {
      if (status) {
        status.classList.add('warn');
        status.textContent = `Missing on disk: ${music.file} — upload or Use another file.`;
      }
      preview.removeAttribute('src');
    };
  } else if (preview) {
    preview.onerror = null;
    preview.removeAttribute('src');
  }
}

async function refreshMusic() {
  const list = $('musicList');
  if (!list || !current) return;
  syncMusicFromEditor();
  const data = await api(`/api/projects/${encodeURIComponent(current)}/music`);
  list.innerHTML = '';
  if (!data.music?.length) {
    const li = document.createElement('li');
    li.className = 'muted';
    li.textContent = 'No music yet — upload mp3/wav/m4a.';
    list.appendChild(li);
    const status = $('musicStatus');
    let activeMissing = '';
    try {
      activeMissing = parseVideoEditor().music?.file || '';
    } catch {
      activeMissing = status?.dataset?.file || '';
    }
    if (activeMissing) {
      if (status) {
        status.dataset.file = activeMissing;
        status.textContent = `Missing on disk: ${activeMissing} — upload it or clear Enable.`;
        status.classList.add('warn');
      }
      log(`music file missing: ${activeMissing}`, 'err');
    }
    return;
  }
  let activeFile = '';
  try {
    activeFile = parseVideoEditor().music?.file || '';
  } catch {
    activeFile = $('musicStatus')?.dataset?.file || '';
  }
  const listed = new Set(data.music.map((a) => a.relative));
  // Stale video.json path (renamed/deleted bed) → warn and point at the first available file.
  if (activeFile && !listed.has(activeFile)) {
    const status = $('musicStatus');
    const fallback = data.music[0]?.relative || '';
    if (status) {
      status.classList.add('warn');
      status.textContent = fallback
        ? `Missing ${activeFile} — click Use on a file below (suggested: ${fallback}).`
        : `Missing ${activeFile} — upload a bed.`;
    }
    log(`music file missing: ${activeFile}`, 'err');
    const preview = $('musicPreview');
    if (preview) preview.removeAttribute('src');
  } else {
    $('musicStatus')?.classList.remove('warn');
  }
  for (const a of data.music) {
    const li = document.createElement('li');
    li.className = 'asset-row';
    const meta = document.createElement('div');
    meta.className = 'asset-meta';
    const code = document.createElement('code');
    code.textContent = a.relative;
    const use = document.createElement('button');
    use.type = 'button';
    use.className = 'secondary';
    use.textContent = a.relative === activeFile ? 'Selected' : 'Use';
    use.disabled = a.relative === activeFile;
    use.addEventListener('click', () => {
      const status = $('musicStatus');
      if (status) {
        status.dataset.file = a.relative;
        status.textContent = `Active: ${a.relative}`;
      }
      if ($('musicEnabled')) $('musicEnabled').checked = true;
      syncMusicToEditor();
      const preview = $('musicPreview');
      if (preview) {
        preview.src = `/api/projects/${encodeURIComponent(current)}/music/${encodeURIComponent(a.filename)}`;
      }
      refreshMusic().catch(() => {});
      log(`music → ${a.relative}`, 'ok');
    });
    const del = document.createElement('button');
    del.type = 'button';
    del.className = 'secondary';
    del.textContent = 'Delete';
    del.addEventListener('click', async () => {
      if (!window.confirm(`Delete ${a.filename}?`)) return;
      await api(`/api/projects/${encodeURIComponent(current)}/music/${encodeURIComponent(a.filename)}`, {
        method: 'DELETE',
      });
      let video;
      try {
        video = parseVideoEditor();
        if (video.music?.file === a.relative) {
          delete video.music;
          $('videoEditor').value = JSON.stringify(video, null, 2) + '\n';
        }
      } catch {
        /* ignore */
      }
      await refreshMusic();
      log(`deleted ${a.relative}`, 'ok');
    });
    meta.appendChild(code);
    meta.appendChild(use);
    meta.appendChild(del);
    li.appendChild(meta);
    list.appendChild(li);
  }
}

function chunkKey(sceneId, index) {
  return `${sceneId}:${index}`;
}

function chunkAudioUrl(sceneId, index, kind = 'audio') {
  const base = `/api/projects/${encodeURIComponent(current)}/chunks/${encodeURIComponent(sceneId)}/${index}/${kind}`;
  return `${base}?t=${Date.now()}`;
}

function playChunkUrl(url) {
  const player = $('chunkPlayer');
  if (!player) return;
  player.src = url;
  player.play().catch(() => {});
}

async function refreshChunks() {
  const body = $('chunksBody');
  const status = $('chunksStatus');
  if (!body || !current) return;
  const data = await api(`/api/projects/${encodeURIComponent(current)}/chunks`);
  if (data.kokoroVoices?.length) speakerVoiceOptions.kokoro = data.kokoroVoices;
  if (data.dramaVoices?.length) {
    speakerVoiceOptions.drama = data.dramaVoices.map((v) => ({
      id: v.id,
      label: v.label || v.id,
    }));
  }
  fillChunkVoiceSelect(data);
  body.innerHTML = '';
  const rows = data.chunks || [];
  if (!rows.length) {
    if (status) {
      status.textContent = 'No voice chunks yet — run Make (or voice) first.';
    }
    return;
  }
  if (status) {
    const nScenes = data.scenes?.length || 0;
    status.textContent = `${rows.length} chunk${rows.length === 1 ? '' : 's'} across ${nScenes} scene${nScenes === 1 ? '' : 's'}.`;
  }
  for (const row of rows) {
    const tr = document.createElement('tr');
    tr.dataset.sceneId = row.sceneId;
    tr.dataset.index = String(row.index);
    const key = chunkKey(row.sceneId, row.index);
    if (chunkPreviewReady.has(key)) tr.classList.add('has-preview');

    const tdScene = document.createElement('td');
    tdScene.className = 'chunk-scene';
    tdScene.textContent = row.sceneId;

    const tdIdx = document.createElement('td');
    tdIdx.className = 'chunk-idx';
    tdIdx.textContent = String(row.index + 1);

    const tdSpeaker = document.createElement('td');
    tdSpeaker.className = 'chunk-speaker';
    tdSpeaker.textContent = row.speakerId || '—';

    const tdText = document.createElement('td');
    const ta = document.createElement('textarea');
    ta.className = 'chunk-text';
    ta.rows = 2;
    ta.value = row.text || '';
    ta.setAttribute('aria-label', `Text for ${row.sceneId} chunk ${row.index + 1}`);
    tdText.appendChild(ta);

    const tdDur = document.createElement('td');
    tdDur.className = 'chunk-dur';
    tdDur.textContent = `${Number(row.dur || 0).toFixed(2)}s`;

    const tdAct = document.createElement('td');
    const actions = document.createElement('div');
    actions.className = 'chunk-actions';

    const listenBtn = document.createElement('button');
    listenBtn.type = 'button';
    listenBtn.className = 'secondary';
    listenBtn.textContent = 'Listen';
    listenBtn.addEventListener('click', () => {
      playChunkUrl(chunkAudioUrl(row.sceneId, row.index, 'audio'));
    });

    const previewBtn = document.createElement('button');
    previewBtn.type = 'button';
    previewBtn.className = 'secondary';
    previewBtn.textContent = 'Preview';
    previewBtn.disabled = !chunkPreviewReady.has(key);
    previewBtn.addEventListener('click', () => {
      playChunkUrl(chunkAudioUrl(row.sceneId, row.index, 'preview'));
    });

    const replaceBtn = document.createElement('button');
    replaceBtn.type = 'button';
    replaceBtn.className = 'secondary';
    replaceBtn.textContent = 'Replace';
    replaceBtn.disabled = !chunkPreviewReady.has(key);
    replaceBtn.addEventListener('click', () => {
      replaceChunkRow(row.sceneId, row.index, replaceBtn).catch((e) => {
        log(e.message || 'replace failed', 'err');
        revealOutput();
      });
    });

    const recreateBtn = document.createElement('button');
    recreateBtn.type = 'button';
    recreateBtn.className = 'secondary';
    recreateBtn.textContent = 'Recreate';
    recreateBtn.addEventListener('click', () => {
      recreateChunkRow(tr, row.sceneId, row.index, ta, recreateBtn, replaceBtn, previewBtn).catch(
        (e) => {
          log(e.message || 'recreate failed', 'err');
          revealOutput();
        },
      );
    });

    actions.appendChild(listenBtn);
    actions.appendChild(recreateBtn);
    actions.appendChild(previewBtn);
    actions.appendChild(replaceBtn);
    tdAct.appendChild(actions);

    tr.appendChild(tdScene);
    tr.appendChild(tdIdx);
    tr.appendChild(tdSpeaker);
    tr.appendChild(tdText);
    tr.appendChild(tdDur);
    tr.appendChild(tdAct);
    body.appendChild(tr);
  }
}

function fillChunkVoiceSelect(data) {
  const sel = $('chunkDramaVoice');
  if (!sel) return;
  const keep = sel.value;
  sel.innerHTML = '';
  const none = document.createElement('option');
  none.value = '';
  none.textContent = 'Keep chunk / scene / Settings default';
  sel.appendChild(none);

  const speakers = data.speakers || [];
  if (speakers.length) {
    const group = document.createElement('optgroup');
    group.label = 'Project speakers';
    for (const s of speakers) {
      const opt = document.createElement('option');
      opt.value = s.id;
      opt.textContent = s.label ? `${s.label} (${s.id})` : s.id;
      group.appendChild(opt);
    }
    sel.appendChild(group);
  }

  const engine = data.engine || 'kokoro';
  if (engine === 'kokoro') {
    const group = document.createElement('optgroup');
    group.label = 'Kokoro voices';
    for (const id of data.kokoroVoices || speakerVoiceOptions.kokoro || []) {
      const opt = document.createElement('option');
      opt.value = id;
      opt.textContent = id;
      group.appendChild(opt);
    }
    sel.appendChild(group);
  } else {
    const group = document.createElement('optgroup');
    group.label = 'Drama voice clones';
    for (const v of data.dramaVoices || []) {
      const opt = document.createElement('option');
      opt.value = v.id;
      opt.textContent = v.label || v.id;
      group.appendChild(opt);
    }
    sel.appendChild(group);
  }

  if (keep && [...sel.options].some((o) => o.value === keep)) sel.value = keep;
  else sel.value = '';
}

function chunkRecreateOptions() {
  return {
    language: $('chunkDramaLanguage')?.value || 'auto',
    emotion: $('chunkEmotion')?.value || '',
    speaker: $('chunkDramaVoice')?.value || '',
  };
}

async function recreateChunkRow(tr, sceneId, index, ta, recreateBtn, replaceBtn, previewBtn) {
  if (!current) return;
  const text = ta.value;
  const { language, emotion, speaker } = chunkRecreateOptions();
  recreateBtn.disabled = true;
  replaceBtn.disabled = true;
  previewBtn.disabled = true;
  setOutputStatus('recreating…', 'busy');
  revealOutput();
  const optNote = [
    language && language !== 'auto' ? `lang=${language}` : null,
    emotion ? `emotion=${emotion}` : null,
    speaker ? `speaker=${speaker}` : null,
  ]
    .filter(Boolean)
    .join(', ');
  log(`Recreating ${sceneId} chunk ${index + 1}${optNote ? ` (${optNote})` : ''}…`);
  try {
    const data = await api(
      `/api/projects/${encodeURIComponent(current)}/chunks/${encodeURIComponent(sceneId)}/${index}/recreate`,
      {
        method: 'POST',
        body: JSON.stringify({
          text,
          language,
          emotion: emotion || undefined,
          speaker: speaker || undefined,
        }),
      },
    );
    const key = chunkKey(sceneId, index);
    chunkPreviewReady.set(key, true);
    tr.classList.add('has-preview');
    replaceBtn.disabled = false;
    previewBtn.disabled = false;
    if (data.preview?.text != null) ta.value = data.preview.text;
    const dur = data.preview?.duration;
    setOutputStatus('preview ready', 'ok');
    log(
      `Preview ready for ${sceneId} #${index + 1}` +
        (dur != null ? ` (${dur}s)` : '') +
        ' — listen, then Replace.',
      'ok',
    );
    playChunkUrl(chunkAudioUrl(sceneId, index, 'preview'));
  } finally {
    recreateBtn.disabled = false;
  }
}

async function replaceChunkRow(sceneId, index, replaceBtn) {
  if (!current) return;
  replaceBtn.disabled = true;
  setOutputStatus('replacing…', 'busy');
  revealOutput();
  log(`Replacing ${sceneId} chunk ${index + 1}…`);
  try {
    const data = await api(
      `/api/projects/${encodeURIComponent(current)}/chunks/${encodeURIComponent(sceneId)}/${index}/replace`,
      { method: 'POST', body: '{}' },
    );
    chunkPreviewReady.delete(chunkKey(sceneId, index));
    if (data.script != null) {
      $('scriptEditor').value = data.script;
    }
    setOutputStatus('chunk replaced', 'ok');
    log(
      data.textChanged
        ? `Replaced ${sceneId} #${index + 1} and updated script.md. Make video will use this take.`
        : `Replaced ${sceneId} #${index + 1}. Make video will use this take.`,
      'ok',
    );
    await refreshChunks();
  } catch (e) {
    replaceBtn.disabled = false;
    throw e;
  }
}

function readFileAsBase64(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const s = String(reader.result || '');
      const i = s.indexOf(',');
      resolve(i >= 0 ? s.slice(i + 1) : s);
    };
    reader.onerror = () => reject(reader.error || new Error('read failed'));
    reader.readAsDataURL(file);
  });
}

async function uploadAssetFiles(fileList) {
  if (!current || !fileList?.length) return;
  for (const file of fileList) {
    const data = await readFileAsBase64(file);
    await api(`/api/projects/${encodeURIComponent(current)}/assets`, {
      method: 'POST',
      body: JSON.stringify({ filename: file.name, data }),
    });
    log(`uploaded assets/${file.name}`, 'ok');
  }
  await refreshAssets();
}

async function assignUnusedAssets() {
  if (!current) return;
  log('Matching photos into scenes (vision tags + LLM)…');
  const data = await api(`/api/projects/${encodeURIComponent(current)}/assets/assign`, {
    method: 'POST',
    body: '{}',
  });
  if (data.scenes) $('scenesEditor').value = data.scenes;
  const n = data.assigned?.length || 0;
  const via = data.source ? ` via ${data.source}` : '';
  const repaired = Array.isArray(data.repairs) ? data.repairs.length : 0;
  if (repaired) {
    log(`repaired ${repaired} asset path(s) (wrong extension / stem match)`, 'ok');
  }
  log(
    n
      ? `assigned ${n} image(s) into scenes.json${via}`
      : repaired
        ? 'asset paths repaired; no further empty slots to fill'
        : 'no unused assets to assign',
    n || repaired ? 'ok' : '',
  );
  revealOutput();
}

async function refreshTwemojiStatus() {
  const el = $('twemojiStatus');
  if (!el) return;
  try {
    const data = await api('/api/twemoji');
    el.textContent = data.ok
      ? `Twemoji ready: ${data.count} SVG (v${data.version}). ${data.notice || ''}`
      : data.detail || 'Twemoji not installed';
  } catch (e) {
    el.textContent = e.message || 'Twemoji status unavailable';
  }
}

function emojiBrowseOpen() {
  return !!$('emojiBrowse')?.open;
}

async function searchEmoji(q = '') {
  const list = $('emojiResults');
  if (!list || !emojiBrowseOpen()) return;
  const data = await api(`/api/twemoji/search?q=${encodeURIComponent(q || '')}`);
  list.innerHTML = '';
  if (!data.ready) {
    const li = document.createElement('li');
    li.className = 'muted';
    li.textContent = data.detail || 'Run Setup Twemoji first.';
    list.appendChild(li);
    return;
  }
  for (const r of data.results || []) {
    const li = document.createElement('li');
    li.className = 'asset-row';
    const thumb = document.createElement('img');
    thumb.src = r.preview;
    thumb.alt = r.slug;
    thumb.width = 40;
    thumb.height = 40;
    const meta = document.createElement('div');
    meta.className = 'asset-meta';
    const code = document.createElement('code');
    code.textContent = r.image;
    const copy = document.createElement('button');
    copy.type = 'button';
    copy.className = 'secondary';
    copy.textContent = 'Copy';
    copy.addEventListener('click', async () => {
      try {
        await navigator.clipboard.writeText(`"${r.image}"`);
        log(`copied ${r.image}`, 'ok');
      } catch {
        log(r.image, 'ok');
      }
    });
    meta.appendChild(code);
    meta.appendChild(copy);
    li.appendChild(thumb);
    li.appendChild(meta);
    list.appendChild(li);
  }
}

async function setupTwemojiUi() {
  const btn = $('twemojiSetupBtn');
  if (btn) btn.disabled = true;
  try {
    log('Twemoji setup…');
    const data = await api('/api/twemoji/setup', { method: 'POST', body: '{}' });
    log(data.detail || 'Twemoji installed', 'ok');
    await refreshTwemojiStatus();
    await searchEmoji($('emojiSearch')?.value || '');
  } finally {
    if (btn) btn.disabled = false;
  }
}

async function assignEmojiToProject() {
  if (!current) return;
  const data = await api(`/api/projects/${encodeURIComponent(current)}/emoji/assign`, {
    method: 'POST',
    body: '{}',
  });
  if (data.scenes) $('scenesEditor').value = data.scenes;
  const n = data.assigned?.length || 0;
  log(n ? `assigned ${n} emoji into scenes.json` : 'no emoji matches for empty slots', n ? 'ok' : '');
  revealOutput();
}

async function createProject() {
  showCreateError('');
  const title = $('newTitle').value.trim();
  let name = $('newName').value.trim();
  if (!title && !name) {
    showCreateError('Enter a title (or a folder name).');
    $('newTitle').focus();
    return;
  }
  if (!name) name = slugify(title);
  if (!/^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/.test(name)) {
    const fixed = slugify(name || title);
    showCreateError(
      `Folder name "${name}" is invalid (no spaces). Try "${fixed}" — leave Folder name blank to auto-fill.`,
    );
    $('newName').value = fixed;
    return;
  }

  $('createBtn').disabled = true;
  const createdTarget = clampTargetSeconds($('newTargetSeconds')?.value) ?? 60;
  try {
    const created = await api('/api/projects', {
      method: 'POST',
      body: JSON.stringify({
        name,
        title: title || name,
        lang: $('newLang').value,
        size: $('newSize').value,
        targetSeconds: createdTarget,
      }),
    });
    $('newName').value = '';
    $('newTitle').value = '';
    $('newName').placeholder = 'auto from title (a-z, 0-9, -)';
    await refreshProjects();
    // Carry create-form Target length into the video.json tab Target length box.
    const t = clampTargetSeconds(created?.targetSeconds) ?? createdTarget;
    await openProject(name, { targetSeconds: t });
    closeNav();
  } catch (e) {
    const hint = e.body?.hint ? ` ${e.body.hint}` : '';
    showCreateError((e.message || 'Create failed') + hint);
  } finally {
    $('createBtn').disabled = false;
  }
}

function parseVideoEditorSafe() {
  try {
    return parseVideoEditor();
  } catch {
    return null;
  }
}

async function saveProject() {
  if (!current) return;
  syncTargetSecondsToEditor();
  syncChromeToEditor();
  syncSpeakersToEditor();
  syncMusicToEditor();
  syncVideoJsonFormToEditor();
  syncSubtitleToEditor();
  const data = await api(`/api/projects/${encodeURIComponent(current)}/files`, {
    method: 'PUT',
    body: JSON.stringify({
      video: $('videoEditor').value,
      storyboard: $('storyboardEditor') ? $('storyboardEditor').value : '',
      script: $('scriptEditor').value,
      exactSpeech: $('exactSpeechEditor') ? $('exactSpeechEditor').value : '',
      scenes: $('scenesEditor').value,
    }),
  });
  if (data?.scenes != null) {
    $('scenesEditor').value = data.scenes;
    if (data.photoFirstFilled) {
      log(
        `filled ${data.photoFirstFilled} photo-first scene(s) with emoji:camera (split/figure/bleed need image)`,
        'ok',
      );
    }
  }
  setOutputStatus('saved', 'ok');
  log('saved', 'ok');
  revealOutput();
  try {
    const video = JSON.parse($('videoEditor').value);
    const lang = video.lang || 'en';
    const t = clampTargetSeconds(video.targetSeconds);
    $('projectMeta').textContent =
      `lang=${lang}${t != null ? ` · ~${t}s` : ''} · click tabs to edit files`;
  } catch {
    /* ignore */
  }
}

function runGenerateStream({ title, lang, storyboard, targetSeconds, speakers, video, signal }) {
  return new Promise(async (resolve, reject) => {
    try {
      const res = await fetch(`/api/projects/${encodeURIComponent(current)}/generate-stream`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ title, lang, storyboard, targetSeconds, speakers, video }),
        signal,
      });
      if (!res.ok || !res.body) {
        const text = await res.text();
        try {
          const body = JSON.parse(text);
          reject(Object.assign(new Error(body.error || body.message || text), { body }));
        } catch {
          reject(new Error(text || res.statusText));
        }
        return;
      }
      const reader = res.body.getReader();
      const onAbort = () => {
        reader.cancel().catch(() => {});
      };
      if (signal) {
        if (signal.aborted) {
          onAbort();
          reject(
            Object.assign(new Error('Autogenerate stopped.'), {
              name: 'AbortError',
              body: { code: 'cancelled' },
            }),
          );
          return;
        }
        signal.addEventListener('abort', onAbort, { once: true });
      }
      const decoder = new TextDecoder();
      let buffer = '';
      let donePayload = null;
      let errPayload = null;
      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const parts = buffer.split('\n\n');
        buffer = parts.pop() || '';
        for (const part of parts) {
          const lines = part.split('\n');
          let event = 'message';
          let data = '';
          for (const line of lines) {
            if (line.startsWith('event:')) event = line.slice(6).trim();
            if (line.startsWith('data:')) data += line.slice(5).trim();
          }
          if (!data) continue;
          let payload;
          try {
            payload = JSON.parse(data);
          } catch {
            continue;
          }
          if (event === 'status') {
            if (payload.state === 'started') setOutputStatus('generating…', 'busy');
            else if (payload.state === 'done') setOutputStatus('generated', 'ok');
            else if (payload.state === 'cancelled') setOutputStatus('stopped', '');
            else if (payload.state === 'error') setOutputStatus('error', 'err');
          } else if (event === 'log') {
            const line = payload.line || '';
            const cls = line.startsWith('thinking:') || line.includes('model thinking')
              ? 'muted'
              : '';
            log(line, cls);
            setOutputStatus('generating…', 'busy');
          } else if (event === 'done') {
            donePayload = payload;
          } else if (event === 'error') {
            errPayload = payload;
          }
        }
      }
      signal?.removeEventListener?.('abort', onAbort);
      if (errPayload) {
        const err = new Error(errPayload.message || 'generate failed');
        err.body = errPayload;
        if (errPayload.code === 'cancelled') err.name = 'AbortError';
        reject(err);
        return;
      }
      if (signal?.aborted) {
        reject(
          Object.assign(new Error('Autogenerate stopped.'), {
            name: 'AbortError',
            body: { code: 'cancelled' },
          }),
        );
        return;
      }
      resolve(donePayload || { ok: true });
    } catch (e) {
      if (e?.name === 'AbortError') {
        reject(Object.assign(e, { body: { ...(e.body || {}), code: 'cancelled' } }));
        return;
      }
      reject(e);
    }
  });
}

function runReviewHtmlStream({ signal, polish = true } = {}) {
  return new Promise(async (resolve, reject) => {
    try {
      const res = await fetch(`/api/projects/${encodeURIComponent(current)}/review-html-stream`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ polish }),
        signal,
      });
      if (!res.ok || !res.body) {
        const text = await res.text();
        try {
          const body = JSON.parse(text);
          reject(Object.assign(new Error(body.error || body.message || text), { body }));
        } catch {
          reject(new Error(text || res.statusText));
        }
        return;
      }
      const reader = res.body.getReader();
      const onAbort = () => {
        reader.cancel().catch(() => {});
      };
      if (signal) {
        if (signal.aborted) {
          onAbort();
          reject(
            Object.assign(new Error('Review Free-form HTML stopped.'), {
              name: 'AbortError',
              body: { code: 'cancelled' },
            }),
          );
          return;
        }
        signal.addEventListener('abort', onAbort, { once: true });
      }
      const decoder = new TextDecoder();
      let buffer = '';
      let donePayload = null;
      let errPayload = null;
      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const parts = buffer.split('\n\n');
        buffer = parts.pop() || '';
        for (const part of parts) {
          const lines = part.split('\n');
          let event = 'message';
          let data = '';
          for (const line of lines) {
            if (line.startsWith('event:')) event = line.slice(6).trim();
            if (line.startsWith('data:')) data += line.slice(5).trim();
          }
          if (!data) continue;
          let payload;
          try {
            payload = JSON.parse(data);
          } catch {
            continue;
          }
          if (event === 'status') {
            if (payload.state === 'started') setOutputStatus('reviewing HTML…', 'busy');
            else if (payload.state === 'done') setOutputStatus('preview ready', 'ok');
            else if (payload.state === 'cancelled') setOutputStatus('stopped', '');
            else if (payload.state === 'error') setOutputStatus('error', 'err');
          } else if (event === 'log') {
            const line = payload.line || '';
            const cls =
              line.startsWith('thinking:') || line.includes('model thinking') ? 'muted' : '';
            log(line, cls);
            setOutputStatus('reviewing HTML…', 'busy');
          } else if (event === 'done') {
            donePayload = payload;
          } else if (event === 'error') {
            errPayload = payload;
          }
        }
      }
      signal?.removeEventListener?.('abort', onAbort);
      if (errPayload) {
        const err = new Error(errPayload.message || 'review-html failed');
        err.body = errPayload;
        if (errPayload.code === 'cancelled') err.name = 'AbortError';
        reject(err);
        return;
      }
      if (signal?.aborted) {
        reject(
          Object.assign(new Error('Review Free-form HTML stopped.'), {
            name: 'AbortError',
            body: { code: 'cancelled' },
          }),
        );
        return;
      }
      resolve(donePayload || { ok: true });
    } catch (e) {
      if (e?.name === 'AbortError') {
        reject(Object.assign(e, { body: { ...(e.body || {}), code: 'cancelled' } }));
        return;
      }
      reject(e);
    }
  });
}

function runNewHtmlStream({ signal } = {}) {
  return new Promise(async (resolve, reject) => {
    try {
      const res = await fetch(`/api/projects/${encodeURIComponent(current)}/new-html-stream`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: '{}',
        signal,
      });
      if (!res.ok || !res.body) {
        const text = await res.text();
        try {
          const body = JSON.parse(text);
          reject(Object.assign(new Error(body.error || body.message || text), { body }));
        } catch {
          reject(new Error(text || res.statusText));
        }
        return;
      }
      const reader = res.body.getReader();
      const onAbort = () => {
        reader.cancel().catch(() => {});
      };
      if (signal) {
        if (signal.aborted) {
          onAbort();
          reject(
            Object.assign(new Error('New HTML stopped.'), {
              name: 'AbortError',
              body: { code: 'cancelled' },
            }),
          );
          return;
        }
        signal.addEventListener('abort', onAbort, { once: true });
      }
      const decoder = new TextDecoder();
      let buffer = '';
      let donePayload = null;
      let errPayload = null;
      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const parts = buffer.split('\n\n');
        buffer = parts.pop() || '';
        for (const part of parts) {
          const lines = part.split('\n');
          let event = 'message';
          let data = '';
          for (const line of lines) {
            if (line.startsWith('event:')) event = line.slice(6).trim();
            if (line.startsWith('data:')) data += line.slice(5).trim();
          }
          if (!data) continue;
          let payload;
          try {
            payload = JSON.parse(data);
          } catch {
            continue;
          }
          if (event === 'status') {
            if (payload.state === 'started') setOutputStatus('new HTML…', 'busy');
            else if (payload.state === 'done') setOutputStatus('new HTML ready', 'ok');
            else if (payload.state === 'cancelled') setOutputStatus('stopped', '');
            else if (payload.state === 'error') setOutputStatus('error', 'err');
          } else if (event === 'log') {
            const line = payload.line || '';
            const cls =
              line.startsWith('thinking:') || line.includes('model thinking') ? 'muted' : '';
            log(line, cls);
            setOutputStatus('new HTML…', 'busy');
          } else if (event === 'done') {
            donePayload = payload;
          } else if (event === 'error') {
            errPayload = payload;
          }
        }
      }
      signal?.removeEventListener?.('abort', onAbort);
      if (errPayload) {
        const err = new Error(errPayload.message || 'new-html failed');
        err.body = errPayload;
        if (errPayload.code === 'cancelled') err.name = 'AbortError';
        reject(err);
        return;
      }
      if (signal?.aborted) {
        reject(
          Object.assign(new Error('New HTML stopped.'), {
            name: 'AbortError',
            body: { code: 'cancelled' },
          }),
        );
        return;
      }
      resolve(donePayload || { ok: true });
    } catch (e) {
      if (e?.name === 'AbortError') {
        reject(Object.assign(e, { body: { ...(e.body || {}), code: 'cancelled' } }));
        return;
      }
      reject(e);
    }
  });
}

function htmlPreviewDirtyCount() {
  if (!htmlPreviewState?.dirtySceneIds) return htmlPreviewState?.dirty ? 1 : 0;
  return htmlPreviewState.dirtySceneIds.size;
}

function setHtmlPreviewLayoutDirty(dirty, sceneId) {
  if (!htmlPreviewState) return;
  if (!htmlPreviewState.dirtySceneIds) htmlPreviewState.dirtySceneIds = new Set();
  if (!htmlPreviewState.pendingLayouts) htmlPreviewState.pendingLayouts = {};
  if (dirty) {
    const id = sceneId || htmlPreviewState.activeSceneId;
    if (id) htmlPreviewState.dirtySceneIds.add(id);
  } else if (sceneId) {
    htmlPreviewState.dirtySceneIds.delete(sceneId);
    delete htmlPreviewState.pendingLayouts[sceneId];
  } else {
    htmlPreviewState.dirtySceneIds.clear();
    htmlPreviewState.pendingLayouts = {};
  }
  const n = htmlPreviewState.dirtySceneIds.size;
  htmlPreviewState.dirty = n > 0;
  const bar = document.querySelector('.html-preview-layout-bar');
  if (bar) bar.classList.toggle('is-dirty', n > 0);
  const status = $('htmlPreviewLayoutStatus');
  if (status) {
    if (n === 0) status.textContent = 'Saved';
    else if (n === 1) status.textContent = 'Unsaved layout';
    else status.textContent = `Unsaved layout (${n} screens)`;
    status.className = `output-status html-preview-layout-status${n > 0 ? ' warn' : ''}`;
  }
}

function confirmDiscardHtmlPreviewLayout() {
  const n = htmlPreviewDirtyCount();
  if (!n) return true;
  const msg =
    n === 1
      ? 'Discard unsaved layout changes?'
      : `Discard unsaved layout changes on ${n} screens?`;
  return window.confirm(msg);
}

/**
 * Snapshot the live .scene-inner HTML (editor chrome stripped only).
 * Used when switching slides — must NOT use Apply's style-filtered export, or
 * reinjection drops display/grid/gap and the layout jumps.
 */
function snapshotActiveSceneRawHtml(sceneId) {
  const id = sceneId || htmlPreviewState?.activeSceneId;
  const doc = $('htmlPreviewFrame')?.contentDocument;
  if (!id || !doc) return null;
  const esc =
    typeof CSS !== 'undefined' && typeof CSS.escape === 'function'
      ? CSS.escape(id)
      : String(id).replace(/\\/g, '\\\\').replace(/"/g, '\\"');
  const scene = doc.querySelector(`.scene.clip[data-scene-id="${esc}"]`);
  const inner = scene?.querySelector('.scene-inner');
  if (!inner) return null;
  const clone = inner.cloneNode(true);
  clone.querySelectorAll('[data-apexplain-edit-selected]').forEach((n) => {
    n.removeAttribute('data-apexplain-edit-selected');
  });
  clone.querySelectorAll('[data-apexplain-edit-pinned]').forEach((n) => {
    n.removeAttribute('data-apexplain-edit-pinned');
  });
  clone.querySelectorAll('[data-apexplain-edit-frozen]').forEach((n) => {
    n.removeAttribute('data-apexplain-edit-frozen');
  });
  clone.querySelectorAll('[class]').forEach((n) => {
    const cls = String(n.getAttribute('class') || '')
      .split(/\s+/)
      .filter((c) => c && !c.startsWith('apexplain-edit'))
      .join(' ');
    if (cls) n.setAttribute('class', cls);
    else n.removeAttribute('class');
  });
  const html = clone.innerHTML.trim();
  if (!htmlPreviewState.sceneHtmlCache) htmlPreviewState.sceneHtmlCache = {};
  htmlPreviewState.sceneHtmlCache[id] = html;
  return html;
}

/** Export the active scene into pendingLayouts so Apply can save every edited screen. */
async function stashActiveHtmlPreviewLayout() {
  if (!htmlPreviewState?.activeSceneId) return null;
  const id = htmlPreviewState.activeSceneId;
  try {
    snapshotActiveSceneRawHtml(id);
    const exported = await requestHtmlPreviewExport();
    if (!exported?.ok || typeof exported.html !== 'string') return null;
    if (!htmlPreviewState.pendingLayouts) htmlPreviewState.pendingLayouts = {};
    if (!htmlPreviewState.dirtySceneIds) htmlPreviewState.dirtySceneIds = new Set();
    htmlPreviewState.pendingLayouts[id] = exported.html;
    htmlPreviewState.dirtySceneIds.add(id);
    htmlPreviewState.dirty = true;
    setHtmlPreviewLayoutDirty(true, id);
    return exported.html;
  } catch (e) {
    console.warn('stash layout failed', e);
    return null;
  }
}

function enableHtmlPreviewEditMode(sceneId) {
  const frame = $('htmlPreviewFrame');
  if (!frame?.contentWindow) return;
  const id = sceneId || htmlPreviewState?.activeSceneId;
  frame.contentWindow.postMessage({ type: 'apexplain-edit-mode', on: true, sceneId: id }, '*');
}

function hideHtmlPreviewModal() {
  if (htmlPreviewState?.dirty && !confirmDiscardHtmlPreviewLayout()) return;
  const modal = $('htmlPreviewModal');
  if (modal) modal.classList.add('hidden');
  const frame = $('htmlPreviewFrame');
  if (frame) {
    frame.removeAttribute('src');
  }
  htmlPreviewState = null;
  htmlPreviewExportWaiter = null;
  syncHtmlPreviewColorControls({ selected: false, kind: null, color: null });
  syncHtmlPreviewAlignArrange(0);
  syncHtmlPreviewHistory({ canUndo: false, canRedo: false });
  closeHtmlPreviewMenus();
  clearHtmlPreviewOverlay();
}

function setHtmlPreviewActiveScene(sc) {
  if (!htmlPreviewState || !sc) return;
  htmlPreviewState.activeSceneId = sc.id || null;
  const label = $('htmlPreviewSceneLabel');
  if (label) label.textContent = sc.id ? `“${sc.id}”` : 'this screen';
  const list = $('htmlPreviewScenes');
  if (list) {
    list.querySelectorAll('button').forEach((b) => {
      b.setAttribute('aria-pressed', b.textContent === sc.id ? 'true' : 'false');
    });
  }
}

async function seekHtmlPreviewScene(sc) {
  const frame = $('htmlPreviewFrame');
  if (!frame?.contentWindow || !sc || !htmlPreviewState) return;
  const prev = htmlPreviewState.activeSceneId;
  if (prev && prev !== sc.id) {
    // Always snapshot the live DOM before leaving so Apply-fixed positions
    // survive switch-away / switch-back (raw HTML, not style-filtered export).
    if (htmlPreviewState.dirty || htmlPreviewState.dirtySceneIds?.has(prev)) {
      await stashActiveHtmlPreviewLayout();
    } else {
      snapshotActiveSceneRawHtml(prev);
    }
  }
  setHtmlPreviewActiveScene(sc);
  // Prefer raw scene cache for reinjection. pendingLayouts is Apply-merge export
  // (styles stripped) and must not replace .scene-inner or the layout jumps.
  const rawHtml = htmlPreviewState.sceneHtmlCache?.[sc.id];
  const isCached = typeof rawHtml === 'string' && rawHtml;
  const isUnsaved = !!htmlPreviewState.pendingLayouts?.[sc.id] || htmlPreviewState.dirtySceneIds?.has(sc.id);
  frame.contentWindow.postMessage(
    {
      type: 'apexplain-scene',
      start: Number(sc.start) || 0,
      dur: Number(sc.dur) || 1,
      sceneId: sc.id,
      ...(isCached ? { html: rawHtml, saved: !isUnsaved } : {}),
    },
    '*',
  );
  enableHtmlPreviewEditMode(sc.id);
}

function requestHtmlPreviewExport() {
  return new Promise((resolve, reject) => {
    const frame = $('htmlPreviewFrame');
    if (!frame?.contentWindow || !htmlPreviewState) {
      reject(new Error('Preview not ready'));
      return;
    }
    const timer = setTimeout(() => {
      htmlPreviewExportWaiter = null;
      reject(new Error('Timed out exporting scene HTML'));
    }, 4000);
    htmlPreviewExportWaiter = (payload) => {
      clearTimeout(timer);
      htmlPreviewExportWaiter = null;
      resolve(payload);
    };
    frame.contentWindow.postMessage({ type: 'apexplain-export-html' }, '*');
  });
}

function stepHtmlPreviewSize(direction) {
  const frame = $('htmlPreviewFrame');
  if (!frame?.contentWindow || !htmlPreviewState) return;
  if (!htmlPreviewState.selectionKind) {
    const status = $('htmlPreviewLayoutStatus');
    if (status) status.textContent = 'Select a block first';
    return;
  }
  frame.contentWindow.postMessage(
    { type: 'apexplain-size-step', direction: direction < 0 ? -1 : 1 },
    '*',
  );
}

function syncHtmlPreviewColorControls({ selected, kind, color } = {}) {
  const input = $('htmlPreviewColor');
  const clearBtn = $('htmlPreviewColorClear');
  const canColor = !!selected && kind === 'text';
  if (input) {
    input.disabled = !canColor;
    if (canColor && color) input.value = color;
    else if (!canColor) input.value = '#111111';
  }
  if (clearBtn) clearBtn.disabled = !canColor;
}

/** @type {{ corner: string, pointerId: number } | null} */
let htmlPreviewResize = null;

/** Clear parent-side selection/resize overlay (Openditor-style, outside iframe zoom). */
function clearHtmlPreviewOverlay() {
  const o = $('htmlPreviewOverlay');
  if (o) o.innerHTML = '';
  htmlPreviewResize = null;
}

/**
 * Draw selection box(es) + resize handles over the iframe (Openditor overlay pattern).
 * Handles only when a single object is selected.
 */
function syncHtmlPreviewOverlay(rect, rects) {
  const o = $('htmlPreviewOverlay');
  if (!o) return;
  o.innerHTML = '';
  const list = Array.isArray(rects) && rects.length ? rects : rect ? [rect] : [];
  if (!list.length) return;

  for (const r of list) {
    if (!r || !(r.width > 0 || r.height > 0)) continue;
    const box = document.createElement('div');
    box.className = 'box';
    box.style.left = `${r.left}px`;
    box.style.top = `${r.top}px`;
    box.style.width = `${r.width}px`;
    box.style.height = `${r.height}px`;
    o.appendChild(box);
  }

  // Resize handles: open-html-editor overlay.js — nw/ne/sw/se/e only (no n/s/w).
  // Handles sit just outside the box so thin text lines stay clickable.
  if (list.length !== 1) return;
  const primary = list[0];
  const handles = [
    ['nw', 0, 0],
    ['ne', 1, 0],
    ['sw', 0, 1],
    ['se', 1, 1],
    ['e', 1, 0.5],
  ];
  const hs = 12;
  for (const [n, x, y] of handles) {
    const h = document.createElement('div');
    h.className = 'hd';
    h.dataset.h = n;
    h.title = n === 'e' ? 'Resize width' : 'Resize';
    const left = primary.left + primary.width * x + (x === 1 ? 2 : -hs);
    const top =
      primary.top + primary.height * y + (y === 0 ? -hs : y === 1 ? 2 : -5);
    h.style.left = `${Math.max(0, Math.min(o.clientWidth - hs, left))}px`;
    h.style.top = `${Math.max(0, Math.min(o.clientHeight - hs, top))}px`;
    h.style.cursor = `${n}-resize`;
    o.appendChild(h);
  }
}

function closeHtmlPreviewMenus() {
  document.querySelectorAll('.html-preview-menu').forEach((m) => {
    m.hidden = true;
  });
  document.querySelectorAll('.html-preview-icon-btn[data-menu]').forEach((b) => {
    b.classList.remove('is-open');
    b.setAttribute('aria-expanded', 'false');
  });
}

function toggleHtmlPreviewMenu(btn) {
  const id = btn?.getAttribute('data-menu');
  const menu = id ? $(id) : null;
  if (!menu) return;
  const open = menu.hidden;
  closeHtmlPreviewMenus();
  if (open) {
    menu.hidden = false;
    btn.classList.add('is-open');
    btn.setAttribute('aria-expanded', 'true');
  }
}

function syncHtmlPreviewAlignArrange(count, kind = null) {
  const n = Number(count) || 0;
  const has = n >= 1;
  const many = n >= 2;
  const alignBtn = $('htmlPreviewAlignMenuBtn');
  const arrangeBtn = $('htmlPreviewArrangeMenuBtn');
  const dup = $('htmlPreviewDup');
  const del = $('htmlPreviewDelete');
  // Text-align menu: any selection except a single image.
  if (alignBtn) alignBtn.disabled = !has || (n === 1 && kind === 'image');
  if (arrangeBtn) arrangeBtn.disabled = !has;
  if (dup) dup.disabled = n !== 1;
  if (del) del.disabled = !has;
  const front = $('htmlPreviewFront');
  const back = $('htmlPreviewBack');
  if (front) front.disabled = !has;
  if (back) back.disabled = !has;
  document.querySelectorAll('#htmlPreviewArrangeMenu [data-align]').forEach((btn) => {
    btn.disabled = !many;
  });
}

function syncHtmlPreviewHistory({ canUndo = false, canRedo = false } = {}) {
  const undo = $('htmlPreviewUndo');
  const redo = $('htmlPreviewRedo');
  if (undo) undo.disabled = !canUndo;
  if (redo) redo.disabled = !canRedo;
  if (htmlPreviewState) {
    htmlPreviewState.canUndo = !!canUndo;
    htmlPreviewState.canRedo = !!canRedo;
  }
}

/** Convert parent pointer → iframe-viewport coords (overlay and iframe share this space). */
function htmlPreviewIframePoint(clientX, clientY) {
  const frame = $('htmlPreviewFrame');
  if (!frame) return { x: clientX, y: clientY };
  const fr = frame.getBoundingClientRect();
  return { x: clientX - fr.left, y: clientY - fr.top };
}

function postHtmlPreviewResize(type, payload) {
  const frame = $('htmlPreviewFrame');
  if (!frame?.contentWindow) return;
  frame.contentWindow.postMessage({ type, ...payload }, '*');
}

function setHtmlPreviewColor(color, { clear = false } = {}) {
  const frame = $('htmlPreviewFrame');
  if (!frame?.contentWindow || !htmlPreviewState) return;
  if (htmlPreviewState.selectionKind !== 'text') {
    const status = $('htmlPreviewLayoutStatus');
    if (status) status.textContent = 'Select text or a component first';
    return;
  }
  frame.contentWindow.postMessage(
    { type: 'apexplain-set-color', color: clear ? null : color, clear: !!clear },
    '*',
  );
}

function setHtmlPreviewLlmStatus(text, cls = '') {
  const el = $('htmlPreviewLlmStatus');
  if (!el) return;
  el.textContent = text || 'Idle';
  el.className = `output-status html-preview-llm-status${cls ? ` ${cls}` : ''}`;
}

function clearHtmlPreviewLlmLog() {
  const pre = $('htmlPreviewLlmLog');
  if (pre) pre.textContent = '';
}

function appendHtmlPreviewLlmLog(line) {
  const pre = $('htmlPreviewLlmLog');
  if (!pre) return;
  const text = String(line || '');
  if (!text) return;
  pre.textContent = pre.textContent ? `${pre.textContent}\n${text}` : text;
  pre.scrollTop = pre.scrollHeight;
}

function setHtmlPreviewBusy(busy) {
  const wrap = $('htmlPreviewFrame')?.parentElement;
  if (wrap) wrap.classList.toggle('is-busy', !!busy);
}

function runHtmlCommentStream({ sceneId, comment, signal }) {
  return new Promise(async (resolve, reject) => {
    try {
      const res = await fetch(
        `/api/projects/${encodeURIComponent(current)}/review-html-comment-stream`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ sceneId, comment }),
          signal,
        },
      );
      if (!res.ok || !res.body) {
        const text = await res.text();
        try {
          const body = JSON.parse(text);
          reject(Object.assign(new Error(body.error || body.message || text), { body }));
        } catch {
          reject(new Error(text || res.statusText));
        }
        return;
      }
      const reader = res.body.getReader();
      const onAbort = () => {
        reader.cancel().catch(() => {});
      };
      if (signal) {
        if (signal.aborted) {
          onAbort();
          reject(
            Object.assign(new Error('HTML comment apply stopped.'), {
              name: 'AbortError',
              body: { code: 'cancelled' },
            }),
          );
          return;
        }
        signal.addEventListener('abort', onAbort, { once: true });
      }
      const decoder = new TextDecoder();
      let buffer = '';
      let donePayload = null;
      let errPayload = null;
      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const parts = buffer.split('\n\n');
        buffer = parts.pop() || '';
        for (const part of parts) {
          const lines = part.split('\n');
          let event = 'message';
          let data = '';
          for (const line of lines) {
            if (line.startsWith('event:')) event = line.slice(6).trim();
            if (line.startsWith('data:')) data += line.slice(5).trim();
          }
          if (!data) continue;
          let payload;
          try {
            payload = JSON.parse(data);
          } catch {
            continue;
          }
          if (event === 'status') {
            if (payload.state === 'started') {
              setOutputStatus('applying comment…', 'busy');
              setHtmlPreviewLlmStatus('LLM rewriting…', 'busy');
            } else if (payload.state === 'done') {
              setOutputStatus('preview updated', 'ok');
              setHtmlPreviewLlmStatus('Updated — refreshing preview…', 'ok');
            } else if (payload.state === 'cancelled') {
              setOutputStatus('stopped', '');
              setHtmlPreviewLlmStatus('Stopped', '');
            } else if (payload.state === 'error') {
              setOutputStatus('error', 'err');
              setHtmlPreviewLlmStatus('Error', 'err');
            }
          } else if (event === 'log') {
            const line = payload.line || '';
            const cls =
              line.startsWith('thinking:') || line.includes('model thinking') ? 'muted' : '';
            log(line, cls);
            appendHtmlPreviewLlmLog(line);
            if (line.startsWith('llm:')) setHtmlPreviewLlmStatus(line, 'busy');
            else if (line.includes('applying comment') || line.includes('polishing') || line.includes('recompiling')) {
              setHtmlPreviewLlmStatus(line.replace(/^review-html:\s*/i, ''), 'busy');
            }
          } else if (event === 'done') {
            donePayload = payload;
          } else if (event === 'error') {
            errPayload = payload;
          }
        }
      }
      signal?.removeEventListener?.('abort', onAbort);
      if (errPayload) {
        const err = new Error(errPayload.message || 'comment apply failed');
        err.body = errPayload;
        if (errPayload.code === 'cancelled') err.name = 'AbortError';
        reject(err);
        return;
      }
      if (signal?.aborted) {
        reject(
          Object.assign(new Error('HTML comment apply stopped.'), {
            name: 'AbortError',
            body: { code: 'cancelled' },
          }),
        );
        return;
      }
      resolve(donePayload || { ok: true });
    } catch (e) {
      if (e?.name === 'AbortError') {
        reject(Object.assign(e, { body: { ...(e.body || {}), code: 'cancelled' } }));
        return;
      }
      reject(e);
    }
  });
}

/** Tear down and recreate the preview iframe, then seek to sceneId. */
function reloadHtmlPreviewFrame(sceneId) {
  return new Promise((resolve) => {
    const old = $('htmlPreviewFrame');
    const wrap = old?.parentElement;
    if (!old || !wrap || !htmlPreviewState?.url) {
      resolve();
      return;
    }
    const next = old.cloneNode(false);
    next.id = 'htmlPreviewFrame';
    next.className = old.className;
    next.title = old.title;
    next.setAttribute('sandbox', old.getAttribute('sandbox') || 'allow-scripts allow-same-origin');
    clearHtmlPreviewOverlay();
    let settled = false;
    const finish = () => {
      if (settled) return;
      settled = true;
      scaleHtmlPreviewFrame();
      const sc =
        htmlPreviewState.scenes.find((s) => s.id === sceneId) || htmlPreviewState.scenes[0];
      if (sc) {
        // Wait one frame so GSAP timeline exists inside the new document.
        requestAnimationFrame(() => {
          // Bypass dirty confirm — we just saved/reloaded.
          htmlPreviewState.dirty = false;
          setHtmlPreviewActiveScene(sc);
          next.contentWindow?.postMessage(
            {
              type: 'apexplain-scene',
              start: Number(sc.start) || 0,
              dur: Number(sc.dur) || 1,
              sceneId: sc.id,
            },
            '*',
          );
          enableHtmlPreviewEditMode(sc.id);
          resolve();
        });
      } else {
        resolve();
      }
    };
    next.addEventListener('load', finish, { once: true });
    old.replaceWith(next);
    next.src = `${htmlPreviewState.url}?t=${Date.now()}&scene=${encodeURIComponent(sceneId || '')}`;
  });
}

async function applyHtmlPreviewLayoutUi() {
  if (!current || !htmlPreviewState) return;
  const sceneId = htmlPreviewState.activeSceneId || htmlPreviewState.scenes?.[0]?.id;
  if (!sceneId) {
    log('Pick a scene first.', 'err');
    return;
  }
  const applyBtn = $('htmlPreviewApplyLayout');
  if (applyBtn) applyBtn.disabled = true;
  setHtmlPreviewBusy(true);
  const status = $('htmlPreviewLayoutStatus');
  if (status) status.textContent = 'Saving layout…';
  try {
    // Snapshot live DOM + style export. Persist RAW innerHTML to disk merge —
    // the style-filtered export alone can miss the dragged left/top that the
    // on-screen cache shows, so video/hard-refresh looked unchanged.
    await stashActiveHtmlPreviewLayout();
    snapshotActiveSceneRawHtml(sceneId);
    const dirtyIds = new Set([
      ...(htmlPreviewState.dirtySceneIds || []),
      ...Object.keys(htmlPreviewState.pendingLayouts || {}),
      sceneId,
    ]);
    const layouts = [...dirtyIds]
      .map((id) => {
        const raw = htmlPreviewState.sceneHtmlCache?.[id];
        const filtered = htmlPreviewState.pendingLayouts?.[id];
        const html = typeof raw === 'string' && raw.trim() ? raw : filtered;
        return html ? { sceneId: id, html } : null;
      })
      .filter(Boolean);
    if (!layouts.length) {
      throw new Error('Could not export scene HTML from preview');
    }
    const res = await fetch(
      `/api/projects/${encodeURIComponent(current)}/html-preview-layout`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ layouts }),
      },
    );
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw Object.assign(new Error(data.error || data.message || res.statusText), { body: data });
    }
    if (typeof data.scenes === 'string' && data.scenes.trim()) {
      $('scenesEditor').value = data.scenes;
    }
    htmlPreviewState.url = data.previewUrl || htmlPreviewState.url;
    htmlPreviewState.scenes = Array.isArray(data.timelineScenes)
      ? data.timelineScenes
      : htmlPreviewState.scenes;
    htmlPreviewState.width = data.width || htmlPreviewState.width;
    htmlPreviewState.height = data.height || htmlPreviewState.height;
    // Cache the live DOM (full styles) for switch-away / switch-back restore.
    if (!htmlPreviewState.sceneHtmlCache) htmlPreviewState.sceneHtmlCache = {};
    for (const row of layouts) {
      if (!row?.sceneId) continue;
      if (row.sceneId === sceneId) {
        const raw = snapshotActiveSceneRawHtml(sceneId);
        if (raw) htmlPreviewState.sceneHtmlCache[row.sceneId] = raw;
      }
    }
    htmlPreviewState.pendingLayouts = {};
    htmlPreviewState.dirtySceneIds = new Set();
    setHtmlPreviewLayoutDirty(false);
    const frame = $('htmlPreviewFrame');
    frame?.contentWindow?.postMessage({ type: 'apexplain-clear-dirty' }, '*');
    enableHtmlPreviewEditMode(sceneId);
    const ids = Array.isArray(data.sceneIds) ? data.sceneIds : [sceneId];
    if (status) status.textContent = 'Saved';
    if (ids.length === 1) {
      log(`Layout saved for “${ids[0]}” — Free-form HTML updated.`, 'ok');
    } else {
      log(`Layout saved for ${ids.length} screens — Free-form HTML updated.`, 'ok');
    }
  } catch (e) {
    if (status) status.textContent = e.message || 'Save failed';
    const hint = e.body?.hint ? `\n${e.body.hint}` : '';
    log((e.message || 'layout apply failed') + hint, 'err');
  } finally {
    setHtmlPreviewBusy(false);
    if (applyBtn) applyBtn.disabled = false;
  }
}

/** Refresh Adopt New HTML button + status line from disk comparison. */
async function syncAdoptNewHtmlStatus() {
  const adoptBtn = $('htmlPreviewAdoptNewHtml');
  const adoptStatus = $('htmlPreviewAdoptStatus');
  if (!current || (!adoptBtn && !adoptStatus)) return null;
  try {
    const data = await api(`/api/projects/${encodeURIComponent(current)}/new-html-status`);
    const status = data?.status || 'missing';
    const label = data?.label || 'New HTML status unknown';
    if (adoptStatus) {
      adoptStatus.textContent = label;
      adoptStatus.className = `muted html-preview-adopt-status is-${status}`;
    }
    if (adoptBtn) {
      if (status === 'adopted') {
        adoptBtn.textContent = 'New HTML adopted';
        adoptBtn.title = 'Free-form HTML already matches new-html-scenes.json. Run New HTML again for a fresh PPT layout pass.';
        adoptBtn.disabled = false;
      } else if (status === 'ready' || status === 'partial') {
        adoptBtn.textContent = status === 'partial' ? 'Finish adopt New HTML' : 'Adopt New HTML';
        adoptBtn.title =
          'Replace Free-form HTML (scenes.json) with new-html-scenes.json, then refresh this preview';
        adoptBtn.disabled = false;
      } else {
        adoptBtn.textContent = 'Adopt New HTML';
        adoptBtn.title = 'Run New HTML first to create new-html-scenes.json';
        adoptBtn.disabled = true;
      }
    }
    if (htmlPreviewState) htmlPreviewState.adoptStatus = status;
    return data;
  } catch {
    if (adoptStatus) {
      adoptStatus.textContent = 'Could not read New HTML status';
      adoptStatus.className = 'muted html-preview-adopt-status is-missing';
    }
    return null;
  }
}

/** Replace Free-form HTML (scenes.json) with new-html-scenes.json and refresh preview. */
async function adoptNewHtmlUi() {
  if (!current || !htmlPreviewState) return;
  const prior = await syncAdoptNewHtmlStatus();
  if (prior?.status === 'missing') {
    log('No New HTML yet — run New HTML first.', 'err');
    return;
  }
  if (prior?.status === 'adopted') {
    const status = $('htmlPreviewLayoutStatus');
    if (status) status.textContent = prior.label || 'New HTML already adopted';
    setOutputStatus('already adopted', 'ok');
    log(prior.label || 'New HTML already adopted into Free-form HTML.', 'ok');
    revealOutput();
    return;
  }
  if (htmlPreviewState.dirty) {
    const ok = window.confirm(
      'Discard unsaved drag/size edits on this screen and adopt New HTML into Free-form HTML?',
    );
    if (!ok) return;
  } else {
    const ok = window.confirm(
      'Replace Free-form HTML (scenes.json) with the New HTML PPT layout? You can still edit after.',
    );
    if (!ok) return;
  }
  const adoptBtn = $('htmlPreviewAdoptNewHtml');
  const applyBtn = $('htmlPreviewApplyLayout');
  if (adoptBtn) adoptBtn.disabled = true;
  if (applyBtn) applyBtn.disabled = true;
  setHtmlPreviewBusy(true);
  const status = $('htmlPreviewLayoutStatus');
  if (status) status.textContent = 'Adopting New HTML…';
  revealOutput();
  setOutputStatus('adopting New HTML…', 'busy');
  log('Adopt New HTML → Free-form HTML (scenes.json)…');
  try {
    const res = await fetch(`/api/projects/${encodeURIComponent(current)}/adopt-new-html`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{}',
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw Object.assign(new Error(data.error || data.message || res.statusText), { body: data });
    }
    for (const line of data.logs || []) log(line);
    if (typeof data.scenes === 'string' && data.scenes.trim()) {
      $('scenesEditor').value = data.scenes;
    }
    setTab('scenes');
    htmlPreviewState.url = data.previewUrl || htmlPreviewState.url;
    htmlPreviewState.scenes = Array.isArray(data.timelineScenes)
      ? data.timelineScenes
      : htmlPreviewState.scenes;
    htmlPreviewState.width = data.width || htmlPreviewState.width;
    htmlPreviewState.height = data.height || htmlPreviewState.height;
    setHtmlPreviewLayoutDirty(false);
    const sceneId = htmlPreviewState.activeSceneId || htmlPreviewState.scenes?.[0]?.id;
    await reloadHtmlPreviewFrame(sceneId);
    await syncAdoptNewHtmlStatus();
    if (data.alreadyAdopted) {
      if (status) status.textContent = data.adoptStatus?.label || 'New HTML already adopted';
      setOutputStatus('already adopted', 'ok');
      log(data.adoptStatus?.label || 'New HTML already adopted.', 'ok');
    } else {
      if (status) status.textContent = data.adoptStatus?.label || `Adopted ${data.updated ?? '?'} scene(s)`;
      setOutputStatus('New HTML adopted', 'ok');
      log(
        `Adopted New HTML into Free-form HTML · ${data.updated ?? '?'} scene(s). Preview refreshed.`,
        'ok',
      );
    }
  } catch (e) {
    if (status) status.textContent = e.message || 'Adopt failed';
    setOutputStatus('error', 'err');
    const hint = e.body?.hint ? `\n${e.body.hint}` : '';
    log((e.message || 'adopt-new-html failed') + hint, 'err');
    await syncAdoptNewHtmlStatus();
  } finally {
    setHtmlPreviewBusy(false);
    if (applyBtn) applyBtn.disabled = false;
    // Button enable/label restored by syncAdoptNewHtmlStatus above / here:
    await syncAdoptNewHtmlStatus();
  }
}

async function applyHtmlPreviewCommentUi() {
  if (!current || !htmlPreviewState) return;
  const sceneId = htmlPreviewState.activeSceneId || htmlPreviewState.scenes?.[0]?.id;
  const comment = String($('htmlPreviewComment')?.value || '').trim();
  if (!sceneId) {
    log('Pick a scene first.', 'err');
    setHtmlPreviewLlmStatus('Pick a scene first', 'err');
    return;
  }
  if (!comment) {
    log('Enter a formatting comment first.', 'err');
    setHtmlPreviewLlmStatus('Enter a comment first', 'err');
    return;
  }
  if (htmlCommentAbort) {
    htmlCommentAbort.abort();
    htmlCommentAbort = null;
  }
  htmlCommentAbort = new AbortController();
  const applyBtn = $('htmlPreviewApplyComment');
  if (applyBtn) applyBtn.disabled = true;
  if ($('stopMakeBtn')) $('stopMakeBtn').disabled = false;
  clearHtmlPreviewLlmLog();
  setHtmlPreviewBusy(true);
  setHtmlPreviewLlmStatus(`Applying to “${sceneId}”…`, 'busy');
  revealOutput();
  setOutputStatus('applying comment…', 'busy');
  log(`Applying comment to “${sceneId}”…`);
  appendHtmlPreviewLlmLog(`Applying comment to “${sceneId}”…`);
  try {
    // Persist Free-form HTML editor → disk so the comment applies to what you see.
    syncSpeakersToEditor();
    syncTargetSecondsToEditor();
    syncChromeToEditor();
    await saveProject();
    const data = await runHtmlCommentStream({
      sceneId,
      comment,
      signal: htmlCommentAbort.signal,
    });
    if (typeof data.scenes === 'string' && data.scenes.trim()) {
      $('scenesEditor').value = data.scenes;
    }
    htmlPreviewState.url = data.previewUrl || htmlPreviewState.url;
    htmlPreviewState.scenes = Array.isArray(data.timelineScenes)
      ? data.timelineScenes
      : htmlPreviewState.scenes;
    htmlPreviewState.width = data.width || htmlPreviewState.width;
    htmlPreviewState.height = data.height || htmlPreviewState.height;
    const keepId = sceneId;
    setHtmlPreviewLlmStatus('Reloading this screen…', 'busy');
    // Remount iframe so the browser cannot keep a stale HyperFrames document.
    await reloadHtmlPreviewFrame(keepId);
    if ($('htmlPreviewComment')) $('htmlPreviewComment').value = '';
    setOutputStatus('preview updated', 'ok');
    const changed =
      data.htmlChanged === true || data.updated > 0
        ? 'layout updated'
        : 'saved (little/no markup change)';
    setHtmlPreviewLlmStatus(`“${sceneId}” ${changed} — preview refreshed`, 'ok');
    log(`Updated “${sceneId}” in Free-form HTML. Make video will use this.`, 'ok');
    appendHtmlPreviewLlmLog(`Done — “${sceneId}” saved; preview remounted.`);
  } catch (e) {
    if (e?.name === 'AbortError' || e?.body?.code === 'cancelled') {
      setOutputStatus('stopped', '');
      setHtmlPreviewLlmStatus('Stopped', '');
      log('Comment apply stopped.', '');
      appendHtmlPreviewLlmLog('Stopped.');
      return;
    }
    setOutputStatus('error', 'err');
    setHtmlPreviewLlmStatus(e.message || 'Failed', 'err');
    const hint = e.body?.hint ? `\n${e.body.hint}` : '';
    log((e.message || 'comment apply failed') + hint, 'err');
    appendHtmlPreviewLlmLog((e.message || 'comment apply failed') + hint);
  } finally {
    htmlCommentAbort = null;
    setHtmlPreviewBusy(false);
    if (applyBtn) applyBtn.disabled = false;
    if ($('stopMakeBtn') && !makeAbort) $('stopMakeBtn').disabled = true;
  }
}

/** Fit the fixed-pixel HyperFrames stage inside the iframe viewport. */
function scaleHtmlPreviewFrame() {
  const frame = $('htmlPreviewFrame');
  const wrap = frame?.parentElement;
  if (!frame || !wrap || !htmlPreviewState) return;
  try {
    const doc = frame.contentDocument;
    const stage = doc?.getElementById('stage');
    if (!stage || !doc.documentElement) return;
    const w = htmlPreviewState.width || Number(stage.dataset.width) || 1920;
    const h = htmlPreviewState.height || Number(stage.dataset.height) || 1080;
    const availW = Math.max(1, wrap.clientWidth);
    const availH = Math.max(1, wrap.clientHeight);
    const scale = Math.min(availW / w, availH / h, 1);
    const docEl = doc.documentElement;
    const body = doc.body;
    // Openditor: one zoom layer only. Put fit scale on documentElement; clear any
    // compile-time .scene-inner zoom so selection GBR × pageZoom matches paint.
    docEl.style.zoom = String(scale);
    docEl.style.overflow = 'hidden';
    docEl.style.background = '#0e0c0a';
    if (body) {
      body.style.margin = '0';
      body.style.overflow = 'hidden';
      body.style.background = '#0e0c0a';
    }
    stage.style.transform = '';
    doc.querySelectorAll('.scene-inner').forEach((inner) => {
      if (inner.style.zoom && inner.style.zoom !== '1') inner.style.zoom = '1';
    });
    // Zoom changed — refresh parent overlay from live iframe rects (Openditor scale).
    try {
      frame.contentWindow?.postMessage({ type: 'apexplain-sync-selection' }, '*');
    } catch {
      /* ignore */
    }
  } catch {
    /* cross-origin / not ready */
  }
}

function openHtmlPreviewModal(result) {
  const modal = $('htmlPreviewModal');
  const frame = $('htmlPreviewFrame');
  const list = $('htmlPreviewScenes');
  const meta = $('htmlPreviewMeta');
  if (!modal || !frame || !list) return;

  const timelineScenes = Array.isArray(result.timelineScenes)
    ? result.timelineScenes
    : Array.isArray(result.scenes)
      ? result.scenes
      : [];

  htmlPreviewState = {
    url: result.previewUrl,
    scenes: timelineScenes,
    width: result.width || 1920,
    height: result.height || 1080,
    activeSceneId: timelineScenes[0]?.id || null,
    dirty: false,
    dirtySceneIds: new Set(),
    pendingLayouts: {},
    sceneHtmlCache: {},
    selectionKind: null,
  };

  list.innerHTML = '';
  htmlPreviewState.scenes.forEach((sc, i) => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'secondary';
    btn.textContent = sc.id || `scene-${i + 1}`;
    btn.addEventListener('click', () => seekHtmlPreviewScene(sc));
    if (i === 0) btn.setAttribute('aria-pressed', 'true');
    list.appendChild(btn);
  });

  if (meta) {
    const n = htmlPreviewState.scenes.length;
    meta.textContent = `${htmlPreviewState.width}×${htmlPreviewState.height} · ${n} screen(s). Drag · +/- · color · Apply layout.`;
  }
  if ($('htmlPreviewComment')) $('htmlPreviewComment').value = '';
  clearHtmlPreviewLlmLog();
  setHtmlPreviewLlmStatus('Idle');
  setHtmlPreviewBusy(false);
  setHtmlPreviewLayoutDirty(false);
  syncHtmlPreviewColorControls({ selected: false, kind: null, color: null });
  syncHtmlPreviewAlignArrange(0);
  syncHtmlPreviewHistory({ canUndo: false, canRedo: false });
  clearHtmlPreviewOverlay();
  setHtmlPreviewActiveScene(htmlPreviewState.scenes[0]);

  frame.onload = () => {
    scaleHtmlPreviewFrame();
    const first = htmlPreviewState?.scenes?.[0];
    if (first) {
      // GSAP timeline is ready after scripts in the iframe; slight defer via rAF.
      requestAnimationFrame(() => {
        seekHtmlPreviewScene(first);
        scaleHtmlPreviewFrame();
        enableHtmlPreviewEditMode(first.id);
      });
    }
  };
  frame.src = `${htmlPreviewState.url}?t=${Date.now()}`;
  modal.classList.remove('hidden');
  requestAnimationFrame(() => scaleHtmlPreviewFrame());
  syncAdoptNewHtmlStatus();
}

async function reviewFreeformHtmlUi() {
  if (!current) return;
  if (makeAbort) {
    makeAbort.abort();
    makeAbort = null;
  }
  clearLog();
  setOutputStatus('reviewing HTML…', 'busy');
  revealOutput();
  log('Review Free-form HTML: compiling HyperFrames preview (no LLM)…');
  makeAbort = new AbortController();
  setMakeRunning(true);
  try {
    syncSpeakersToEditor();
    syncTargetSecondsToEditor();
    syncChromeToEditor();
    await saveProject();
    // Preview-only: compile final HTML screens. LLM polish is opt-in later if needed.
    const data = await runReviewHtmlStream({ signal: makeAbort.signal, polish: false });
    if (typeof data.scenes === 'string' && data.scenes.trim()) {
      $('scenesEditor').value = data.scenes;
    }
    setTab('scenes');
    setOutputStatus('preview ready', 'ok');
    log(
      `Preview ready · ${data.timelineScenes?.length ?? data.freeformCount ?? '?'} scene(s). Opening…`,
      'ok',
    );
    revealOutput();
    openHtmlPreviewModal(data);
  } catch (e) {
    if (e?.name === 'AbortError' || e?.body?.code === 'cancelled') {
      setOutputStatus('stopped', '');
      log('Review Free-form HTML stopped.', '');
      revealOutput();
      return;
    }
    setOutputStatus('error', 'err');
    const hint = e.body?.hint ? `\n${e.body.hint}` : '';
    log((e.message || 'review-html failed') + hint, 'err');
    revealOutput();
  } finally {
    makeAbort = null;
    setMakeRunning(false);
  }
}

async function newHtmlUi() {
  if (!current) return;
  if (makeAbort) {
    makeAbort.abort();
    makeAbort = null;
  }
  clearLog();
  setOutputStatus('new HTML…', 'busy');
  revealOutput();
  log('New HTML: PPT move/resize pass (same words & images, readable type)…');
  makeAbort = new AbortController();
  setMakeRunning(true);
  try {
    syncSpeakersToEditor();
    syncTargetSecondsToEditor();
    syncChromeToEditor();
    await saveProject();
    const data = await runNewHtmlStream({ signal: makeAbort.signal });
    setOutputStatus('new HTML ready', 'ok');
    const file = data.newHtmlFile || 'new-html.html';
    const scenesFile = data.newScenesFile || 'new-html-scenes.json';
    log(
      `Wrote ${file} · ${data.updated ?? '?'} scene(s) laid out · ${scenesFile} sidecar · scenes.json untouched.`,
      'ok',
    );
    if (data.newHtmlFile) {
      const href = `/api/projects/${encodeURIComponent(current)}/new-html`;
      log(`Opening PPT layout preview: ${href}`, '');
      // Build timeline scenes from the generated new-html-scenes.json for the preview modal.
      const timelineScenes = Array.isArray(data.timelineScenes)
        ? data.timelineScenes
        : [];
      const previewData = {
        previewUrl: href,
        timelineScenes,
        width: data.width || 1920,
        height: data.height || 1080,
      };
      openHtmlPreviewModal(previewData);
    }
    await syncAdoptNewHtmlStatus();
    revealOutput();
  } catch (e) {
    if (e?.name === 'AbortError' || e?.body?.code === 'cancelled') {
      setOutputStatus('stopped', '');
      log('New HTML stopped.', '');
      revealOutput();
      return;
    }
    setOutputStatus('error', 'err');
    const hint = e.body?.hint ? `\n${e.body.hint}` : '';
    log((e.message || 'new-html failed') + hint, 'err');
    revealOutput();
  } finally {
    makeAbort = null;
    setMakeRunning(false);
  }
}

async function autogenerate() {
  if (!current) return;
  if (makeAbort) {
    makeAbort.abort();
    makeAbort = null;
  }
  clearLog();
  setOutputStatus('generating…', 'busy');
  revealOutput();
  log('Autogenerating via Settings LLM (local Gemma, MiniMax, or OpenRouter)…');
  makeAbort = new AbortController();
  setMakeRunning(true);
  try {
    // Persist Speakers tab → video.json before generate so casting is not lost.
    syncSpeakersToEditor();
    syncTargetSecondsToEditor();
    syncChromeToEditor();
    await saveProject();
    let video;
    try {
      video = parseVideoEditor();
    } catch {
      throw new Error('video.json is not valid JSON — fix it in the video.json tab first');
    }
    // Canonical: video.json tab → Target length (seconds) box.
    const targetSeconds = ensureTargetSeconds(clampTargetSeconds($('targetSeconds')?.value));
    try {
      video = parseVideoEditor();
    } catch {
      throw new Error('video.json is not valid JSON — fix it in the video.json tab first');
    }
    const title = video.title || current;
    const lang = video.lang || 'en';
    const storyboard = $('storyboardEditor') ? $('storyboardEditor').value : '';
    const speakers = video.speakers && typeof video.speakers === 'object' ? video.speakers : {};
    const speakerIds = Object.keys(speakers);
    if (speakerIds.length) {
      log(`Speakers for casting: ${speakerIds.join(', ')}`);
    }
    log(`Target length ${targetSeconds}s (video.json tab)…`);
    const data = await runGenerateStream({
      title,
      lang,
      storyboard,
      targetSeconds,
      speakers,
      video: $('videoEditor').value,
      signal: makeAbort.signal,
    });
    $('videoEditor').value = data.video;
    ensureTargetSeconds(targetSeconds);
    captionStyleDirty = Boolean(parseVideoEditorSafe()?.captionStyle);
    syncChromeFromEditor();
    syncSpeakersFromEditor();
    syncVideoJsonFormFromEditor();
    syncSubtitleFromEditor();
    if ($('storyboardEditor') && data.storyboard != null) {
      $('storyboardEditor').value = data.storyboard;
    }
    $('scriptEditor').value = data.script;
    if ($('exactSpeechEditor') && data.exactSpeech != null) {
      $('exactSpeechEditor').value = data.exactSpeech;
    }
    $('scenesEditor').value = data.scenes;
    setTab(data.exactSpeech && String(data.exactSpeech).trim() ? 'exact-speech' : 'script');
    const src =
      data.source && data.source !== 'fallback'
        ? ` from ${data.source}`
        : ' (stub — APEXPLAIN_LLM=mock)';
    const subj = data.subject ? ` about “${data.subject}”` : '';
    const shape =
      Array.isArray(data.outline) && data.outline.length
        ? ` · outline ${data.outline.join(' → ')}`
        : '';
    const boardNote = storyboard.trim() ? ' · from storyboard' : '';
    const assetNote =
      data.assetsAssigned > 0 ? ` · ${data.assetsAssigned} photo(s) into scenes` : '';
    setOutputStatus('generated', 'ok');
    log(
      `Autogenerated${subj}${src}${shape}${boardNote}${assetNote} · target ~${targetSeconds}s. Review script.md, then Make video.`,
      'ok',
    );
    revealOutput();
  } catch (e) {
    if (e?.name === 'AbortError' || e?.body?.code === 'cancelled') {
      setOutputStatus('stopped', '');
      log('Autogenerate stopped.', '');
      revealOutput();
      return;
    }
    setOutputStatus('error', 'err');
    const hint = e.body?.hint ? `\n${e.body.hint}` : '';
    log((e.message || 'generate failed') + hint, 'err');
    revealOutput();
  } finally {
    makeAbort = null;
    setMakeRunning(false);
  }
}

async function projectHasVoiceChunks() {
  if (!current) return false;
  try {
    const data = await api(`/api/projects/${encodeURIComponent(current)}/chunks`);
    return (data.chunks?.length || 0) > 0;
  } catch {
    return false;
  }
}

/** @returns {Promise<'exact'|'script'|null>} */
function askExportSpeechSource() {
  return new Promise((resolve) => {
    const modal = $('exportSpeechModal');
    const exactBtn = $('exportSpeechExact');
    const hasExact = exactSpeechEditorActive();
    if (!modal || !hasExact) {
      resolve('script');
      return;
    }
    if (exactBtn) exactBtn.disabled = false;
    const finish = (choice) => {
      modal.classList.add('hidden');
      modal.removeEventListener('click', onBackdrop);
      document.removeEventListener('keydown', onKey);
      resolve(choice);
    };
    const onBackdrop = (e) => {
      if (e.target === modal) finish(null);
    };
    const onKey = (e) => {
      if (e.key === 'Escape') finish(null);
    };
    const onCancel = () => finish(null);
    const onExact = () => finish('exact');
    const onScript = () => finish('script');
    $('exportSpeechCancel')?.addEventListener('click', onCancel, { once: true });
    $('exportSpeechClose')?.addEventListener('click', onCancel, { once: true });
    exactBtn?.addEventListener('click', onExact, { once: true });
    $('exportSpeechScript')?.addEventListener('click', onScript, { once: true });
    modal.addEventListener('click', onBackdrop);
    document.addEventListener('keydown', onKey);
    modal.classList.remove('hidden');
  });
}

function exactSpeechEditorActive() {
  const el = $('exactSpeechEditor');
  if (!el) return false;
  // Match server: any non-empty Exact Speech body (## scenes or free-form prose).
  const stripped = String(el.value || '')
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/^#[^#\n].*$/gm, '')
    .trim();
  return stripped.length > 0;
}

/** @returns {Promise<'wav'|'mp3'|null>} */
function askExportAudioFormat() {
  return new Promise((resolve) => {
    const modal = $('exportFormatModal');
    if (!modal) {
      resolve('wav');
      return;
    }
    const finish = (choice) => {
      modal.classList.add('hidden');
      modal.removeEventListener('click', onBackdrop);
      document.removeEventListener('keydown', onKey);
      resolve(choice);
    };
    const onBackdrop = (e) => {
      if (e.target === modal) finish(null);
    };
    const onKey = (e) => {
      if (e.key === 'Escape') finish(null);
    };
    $('exportFormatCancel')?.addEventListener('click', () => finish(null), { once: true });
    $('exportFormatClose')?.addEventListener('click', () => finish(null), { once: true });
    $('exportFormatWav')?.addEventListener('click', () => finish('wav'), { once: true });
    $('exportFormatMp3')?.addEventListener('click', () => finish('mp3'), { once: true });
    modal.addEventListener('click', onBackdrop);
    document.addEventListener('keydown', onKey);
    modal.classList.remove('hidden');
  });
}

function runExportWavStream({
  force = false,
  speechSource = 'script',
  format = 'wav',
  signal,
} = {}) {
  return new Promise(async (resolve, reject) => {
    try {
      const res = await fetch(`/api/projects/${encodeURIComponent(current)}/export/wav-stream`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          force: !!force,
          speechSource,
          format: format === 'mp3' ? 'mp3' : 'wav',
        }),
        signal,
      });
      if (!res.ok || !res.body) {
        const text = await res.text();
        try {
          const body = JSON.parse(text);
          reject(Object.assign(new Error(body.error || body.message || text), { body }));
        } catch {
          reject(new Error(text || res.statusText));
        }
        return;
      }
      const reader = res.body.getReader();
      const onAbort = () => {
        reader.cancel().catch(() => {});
      };
      if (signal) {
        if (signal.aborted) {
          onAbort();
          reject(
            Object.assign(new Error('Export WAV stopped.'), {
              name: 'AbortError',
              body: { code: 'cancelled' },
            }),
          );
          return;
        }
        signal.addEventListener('abort', onAbort, { once: true });
      }
      const decoder = new TextDecoder();
      let buffer = '';
      let donePayload = null;
      let errPayload = null;
      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const parts = buffer.split('\n\n');
        buffer = parts.pop() || '';
        for (const part of parts) {
          const lines = part.split('\n');
          let event = 'message';
          let data = '';
          for (const line of lines) {
            if (line.startsWith('event:')) event = line.slice(6).trim();
            if (line.startsWith('data:')) data += line.slice(5).trim();
          }
          if (!data) continue;
          let payload;
          try {
            payload = JSON.parse(data);
          } catch {
            continue;
          }
          if (event === 'status') {
            if (payload.state === 'started') setOutputStatus('exporting wav…', 'busy');
            else if (payload.state === 'done') setOutputStatus('wav ready', 'ok');
            else if (payload.state === 'cancelled') setOutputStatus('stopped', '');
            else if (payload.state === 'error') setOutputStatus('error', 'err');
            revealOutput();
          } else if (event === 'log') {
            log(payload.line || '');
            setOutputStatus('exporting wav…', 'busy');
          } else if (event === 'done') {
            donePayload = payload;
          } else if (event === 'error') {
            errPayload = payload;
          }
        }
      }
      signal?.removeEventListener?.('abort', onAbort);
      if (errPayload) {
        const err = new Error(errPayload.message || 'export failed');
        err.body = errPayload;
        if (errPayload.code === 'cancelled') err.name = 'AbortError';
        reject(err);
        return;
      }
      if (signal?.aborted) {
        reject(
          Object.assign(new Error('Export WAV stopped.'), {
            name: 'AbortError',
            body: { code: 'cancelled' },
          }),
        );
        return;
      }
      resolve(donePayload || { ok: true });
    } catch (e) {
      if (e?.name === 'AbortError') {
        reject(Object.assign(e, { body: { ...(e.body || {}), code: 'cancelled' } }));
        return;
      }
      reject(e);
    }
  });
}

async function exportWav() {
  if (!current) return;
  if (makeAbort) {
    makeAbort.abort();
    makeAbort = null;
  }
  const btn = $('exportWavBtn');
  if (btn) btn.disabled = true;
  try {
    await saveProject().catch(() => {});
    const speechSource = await askExportSpeechSource();
    if (speechSource == null) {
      if (btn) btn.disabled = false;
      return;
    }
    const audioFormat = await askExportAudioFormat();
    if (audioFormat == null) {
      if (btn) btn.disabled = false;
      return;
    }
    clearLog();
    hideWavPreview();
    setOutputStatus(audioFormat === 'mp3' ? 'exporting mp3…' : 'exporting wav…', 'busy');
    revealOutput();
    makeAbort = new AbortController();
    setMakeRunning(true);
    if (speechSource === 'exact') {
      log(`Export ${audioFormat.toUpperCase()} from Exact Speech…`);
    } else {
      const hasVoice = await projectHasVoiceChunks();
      if (!hasVoice) {
        log(`No voice yet — synthesizing from script.md, then exporting ${audioFormat.toUpperCase()}…`);
      } else {
        log(`Building soundtrack ${audioFormat.toUpperCase()} from script.md…`);
      }
    }
    const data = await runExportWavStream({
      speechSource,
      format: audioFormat,
      signal: makeAbort.signal,
    });
    const kind = data.format === 'mp3' || audioFormat === 'mp3' ? 'mp3' : 'wav';
    const previewUrl =
      (data.url || `/api/projects/${encodeURIComponent(current)}/script.${kind}`) +
      `?t=${Date.now()}`;
    refreshWavPreview({
      url: previewUrl,
      duration: data.duration,
      filename: `${current}.${kind}`,
      format: kind,
      autoplay: true,
    });
    setOutputStatus(kind === 'mp3' ? 'mp3 ready' : 'wav ready', 'ok');
    log(
      `Exported ${kind.toUpperCase()}` +
        (data.speechSource ? ` [${data.speechSource}]` : '') +
        (data.duration != null ? ` (${Number(data.duration).toFixed(1)}s)` : '') +
        (data.file ? ` → ${data.file}` : '') +
        ` — preview below (or Download ${kind.toUpperCase()})`,
      'ok',
    );
    revealOutput();
  } catch (err) {
    const b = err.body || {};
    if (err?.name === 'AbortError' || b.code === 'cancelled') {
      setOutputStatus('stopped', '');
      log('Export WAV stopped.', '');
      revealOutput();
      return;
    }
    setOutputStatus('error', 'err');
    log(
      [err.message, b.path && `path: ${b.path}`, b.rule && `rule: ${b.rule}`, b.hint && `hint: ${b.hint}`]
        .filter(Boolean)
        .join('\n'),
      'err',
    );
    revealOutput();
  } finally {
    makeAbort = null;
    setMakeRunning(false);
    if (btn) btn.disabled = false;
  }
}

/** Ask whether to reuse on-disk voice or force full TTS. null = cancelled. */
function askMakeVoiceMode() {
  return new Promise((resolve) => {
    const modal = $('makeVoiceModal');
    if (!modal) {
      resolve('reuse');
      return;
    }
    const finish = (choice) => {
      modal.classList.add('hidden');
      modal.removeEventListener('click', onBackdrop);
      document.removeEventListener('keydown', onKey);
      resolve(choice);
    };
    const onBackdrop = (e) => {
      if (e.target === modal) finish(null);
    };
    const onKey = (e) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        finish(null);
      }
    };
    $('makeVoiceReuse').onclick = () => finish('reuse');
    $('makeVoiceRecreate').onclick = () => finish('recreate');
    $('makeVoiceCancel').onclick = () => finish(null);
    $('makeVoiceClose').onclick = () => finish(null);
    modal.addEventListener('click', onBackdrop);
    document.addEventListener('keydown', onKey);
    modal.classList.remove('hidden');
    $('makeVoiceReuse')?.focus();
  });
}

async function runMake({ dryRun = false } = {}) {
  if (!current) return;
  if (makeAbort) {
    makeAbort.abort();
    makeAbort = null;
  }

  let force = false;
  if (!dryRun) {
    const hasVoice = await projectHasVoiceChunks();
    if (hasVoice) {
      const choice = await askMakeVoiceMode();
      if (choice == null) return;
      force = choice === 'recreate';
    }
  }

  await saveProject();
  clearLog();
  setOutputStatus(dryRun ? 'dry-run…' : 'making…', 'busy');
  revealOutput();
  if (dryRun) {
    log('dry-run…');
  } else if (force) {
    log('make… recreating all voice chunks, then render (this can take a while)');
  } else {
    log('make… reusing existing voice chunks where present (this can take a while)');
  }
  makeAbort = new AbortController();
  setMakeRunning(true);
  try {
    const result = await runMakeStream({ dryRun, force, signal: makeAbort.signal });
    if (result.out) refreshPlayer(true);
    setOutputStatus(dryRun ? 'dry-run ok' : 'ready', 'ok');
    const summary = String(result.message || '')
      .split('\n')
      .filter((l) => /^(ok:|video:)/.test(l))
      .join('\n');
    log(summary || (dryRun ? 'dry-run complete' : 'done'), 'ok');
    revealOutput();
    await refreshProjects();
    if (!dryRun) {
      chunkPreviewReady.clear();
      await refreshChunks().catch(() => {});
    }
  } catch (err) {
    const b = err.body || {};
    if (err.name === 'AbortError' || b.code === 'cancelled') {
      setOutputStatus('stopped', '');
      log('Make stopped.', '');
      revealOutput();
      return;
    }
    setOutputStatus('error', 'err');
    log(
      [err.message, b.path && `path: ${b.path}`, b.rule && `rule: ${b.rule}`, b.hint && `hint: ${b.hint}`]
        .filter(Boolean)
        .join('\n'),
      'err',
    );
    revealOutput();
  } finally {
    makeAbort = null;
    setMakeRunning(false);
  }
}

function stopMake() {
  if (htmlCommentAbort) {
    log('Stopping…');
    setOutputStatus('stopping…', 'busy');
    htmlCommentAbort.abort();
    return;
  }
  if (!makeAbort) return;
  log('Stopping…');
  setOutputStatus('stopping…', 'busy');
  makeAbort.abort();
}

function runMakeStream({ dryRun, force = false, signal }) {
  return new Promise(async (resolve, reject) => {
    try {
      const res = await fetch(`/api/projects/${encodeURIComponent(current)}/make-stream`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ dryRun, draft: true, force: !!force }),
        signal,
      });
      if (!res.ok || !res.body) {
        const text = await res.text();
        try {
          const body = JSON.parse(text);
          reject(Object.assign(new Error(body.error), { body }));
        } catch {
          reject(new Error(text || res.statusText));
        }
        return;
      }
      const reader = res.body.getReader();
      const onAbort = () => {
        reader.cancel().catch(() => {});
      };
      if (signal) {
        if (signal.aborted) {
          onAbort();
          reject(Object.assign(new Error('Make stopped.'), { name: 'AbortError', body: { code: 'cancelled' } }));
          return;
        }
        signal.addEventListener('abort', onAbort, { once: true });
      }
      const decoder = new TextDecoder();
      let buffer = '';
      let donePayload = null;
      let errPayload = null;
      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const parts = buffer.split('\n\n');
        buffer = parts.pop() || '';
        for (const part of parts) {
          const lines = part.split('\n');
          let event = 'message';
          let data = '';
          for (const line of lines) {
            if (line.startsWith('event:')) event = line.slice(6).trim();
            if (line.startsWith('data:')) data += line.slice(5).trim();
          }
          if (!data) continue;
          let payload;
          try {
            payload = JSON.parse(data);
          } catch {
            continue;
          }
          if (event === 'status') {
            const state = payload.state;
            if (state === 'started') {
              setOutputStatus(payload.dryRun ? 'dry-run…' : 'making…', 'busy');
            } else if (state === 'done') {
              setOutputStatus(dryRun ? 'dry-run ok' : 'ready', 'ok');
            } else if (state === 'cancelled') {
              setOutputStatus('stopped', '');
            } else if (state === 'error') {
              setOutputStatus('error', 'err');
            }
            revealOutput();
          } else if (event === 'log') {
            log(payload.line || '');
            setOutputStatus(dryRun ? 'dry-run…' : 'making…', 'busy');
          } else if (event === 'done') {
            donePayload = payload;
          } else if (event === 'error') {
            errPayload = payload;
          }
        }
      }
      signal?.removeEventListener?.('abort', onAbort);
      if (errPayload) {
        const err = new Error(errPayload.message || 'make failed');
        err.body = errPayload;
        if (errPayload.code === 'cancelled') err.name = 'AbortError';
        reject(err);
        return;
      }
      if (signal?.aborted) {
        reject(Object.assign(new Error('Make stopped.'), { name: 'AbortError', body: { code: 'cancelled' } }));
        return;
      }
      resolve(donePayload || { ok: true, message: 'done' });
    } catch (e) {
      if (e?.name === 'AbortError') {
        reject(Object.assign(e, { body: { ...(e.body || {}), code: 'cancelled' } }));
        return;
      }
      reject(e);
    }
  });
}

const tabs = [...document.querySelectorAll('.tab')];
tabs.forEach((tab) => {
  tab.addEventListener('click', () => setTab(tab.dataset.tab));
  tab.addEventListener('keydown', (e) => {
    const i = tabs.indexOf(tab);
    if (i < 0) return;
    let next = i;
    if (e.key === 'ArrowRight' || e.key === 'ArrowDown') next = (i + 1) % tabs.length;
    else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') next = (i - 1 + tabs.length) % tabs.length;
    else if (e.key === 'Home') next = 0;
    else if (e.key === 'End') next = tabs.length - 1;
    else return;
    e.preventDefault();
    setTab(tabs[next].dataset.tab, { focus: true });
  });
});

$('newTitle').addEventListener('input', () => {
  if (!$('newName').value.trim()) {
    $('newName').placeholder = slugify($('newTitle').value) || 'auto from title';
  }
});

if ($('targetSeconds')) {
  $('targetSeconds').addEventListener('change', () => syncTargetSecondsToEditor());
  $('targetSeconds').addEventListener('blur', () => syncTargetSecondsToEditor());
}
if ($('chapters')) {
  $('chapters').addEventListener('change', () => syncChromeToEditor());
  $('chapters').addEventListener('blur', () => syncChromeToEditor());
}
if ($('progressChrome')) {
  $('progressChrome').addEventListener('change', () => syncChromeToEditor());
}
if ($('vjVisual')) {
  $('vjVisual').addEventListener('change', () => syncChromeToEditor());
}
if ($('speakersAddBtn')) {
  $('speakersAddBtn').addEventListener('click', () => {
    ensureSpeakerVoiceOptions({ force: true })
      .then(() => addSpeakerRow())
      .catch(() => addSpeakerRow());
  });
}
if ($('videoEditor')) {
  $('videoEditor').addEventListener('input', () => {
    captionStyleDirty = Boolean(parseVideoEditorSafe()?.captionStyle);
    refreshVideoFormsFromEditor();
  });
}

function markCaptionStyleDirty() {
  captionStyleDirty = true;
}

function wireVideoJsonAndSubtitleControls() {
  const vjIds = [
    'vjTitle',
    'vjLang',
    'vjSize',
    'vjTheme',
    'vjVisual',
    'vjVoice',
    'vjTransition',
    'vjSfx',
  ];
  for (const id of vjIds) {
    const el = $(id);
    if (!el) continue;
    const bump = () => {
      syncVideoJsonFormToEditor();
      syncSubtitleFromEditor();
    };
    el.addEventListener('change', bump);
    if (el.tagName === 'INPUT' && el.type !== 'checkbox') el.addEventListener('input', bump);
  }
  const bindColor = (pickerId, hexId, fromVideoJson) => {
    const picker = $(pickerId);
    const hex = $(hexId);
    if (picker) {
      picker.addEventListener('input', () => {
        markCaptionStyleDirty();
        if (hex) hex.value = picker.value;
        if (fromVideoJson) syncVideoJsonFormToEditor();
        else syncSubtitleToEditor();
        refreshVideoFormsFromEditor();
      });
    }
    if (hex) {
      hex.addEventListener('change', () => {
        markCaptionStyleDirty();
        if (fromVideoJson) syncVideoJsonFormToEditor();
        else syncSubtitleToEditor();
        refreshVideoFormsFromEditor();
      });
    }
  };
  bindColor('subCaptionColor', 'subCaptionColorHex', false);
  bindColor('subCaptionBgColor', 'subCaptionBgColorHex', false);

  const subIds = [
    'subCaptions',
    'subCaptionSkin',
    'subCaptionFont',
    'subCaptionWeight',
    'subCaptionItalic',
    'subCaptionSize',
    'subCaptionAlign',
    'subCaptionBackground',
  ];
  for (const id of subIds) {
    const el = $(id);
    if (!el) continue;
    const bump = () => {
      if (id !== 'subCaptions' && id !== 'subCaptionSkin') markCaptionStyleDirty();
      syncSubtitleToEditor();
      syncVideoJsonFormFromEditor();
      updateSubtitlePreview();
    };
    el.addEventListener('change', bump);
    if (el.tagName === 'INPUT' && el.type !== 'checkbox') el.addEventListener('input', bump);
  }
  if ($('subCaptionReset')) {
    $('subCaptionReset').addEventListener('click', () => {
      captionStyleDirty = false;
      let video;
      try {
        video = parseVideoEditor();
      } catch {
        return;
      }
      delete video.captionStyle;
      writeVideoEditor(video);
      refreshVideoFormsFromEditor();
    });
  }
}

wireVideoJsonAndSubtitleControls();

let settingsCache = null;
let settingsClearKey = false;
let settingsLastFocus = null;

function showSettingsError(msg) {
  const el = $('settingsError');
  if (!msg) {
    el.classList.add('hidden');
    el.textContent = '';
    return;
  }
  el.textContent = msg;
  el.classList.remove('hidden');
}

function fillModelList(presets) {
  const list = $('llmModelList');
  list.innerHTML = '';
  for (const m of presets || []) {
    const opt = document.createElement('option');
    opt.value = m;
    list.appendChild(opt);
  }
}

function applyProviderUi(providerId) {
  const preset = (settingsCache?.providers || []).find((p) => p.id === providerId);
  $('llmHelp').textContent = preset?.helpText || '';
  const gemma = providerId === 'local-gemma';
  const cloud = !!preset?.requiresApiKey;
  $('gemmaFields').classList.toggle('hidden', !gemma);
  $('minimaxFields').classList.toggle('hidden', !cloud);
  if (preset) {
    if (gemma) {
      $('llmEndpoint').value = preset.defaultEndpoint;
      $('llmModel').value = preset.defaultModel;
    } else {
      fillModelList(preset.modelPresets);
      if (!$('llmEndpoint').value) $('llmEndpoint').value = preset.defaultEndpoint;
      if (!$('llmModel').value) $('llmModel').value = preset.defaultModel;
    }
  }
  const g = settingsCache?.gemma;
  if (g) {
    $('gemmaStatus').textContent = g.ok
      ? `Status: Ready — ${g.detail}`
      : `Status: Not downloaded — ${g.detail}`;
    $('gemmaDownload').disabled = !!g.ok;
  }
}

async function openSettings() {
  showSettingsError('');
  settingsClearKey = false;
  const data = await api('/api/settings');
  settingsCache = data;
  const sel = $('llmProvider');
  sel.innerHTML = '';
  for (const p of data.providers) {
    const opt = document.createElement('option');
    opt.value = p.id;
    opt.textContent = p.label;
    sel.appendChild(opt);
  }
  sel.value = data.provider;
  $('llmEndpoint').value = data.apiEndpoint || '';
  $('llmModel').value = data.model || '';
  $('llmApiKey').value = '';
  $('llmApiKey').placeholder = data.apiKeySet
    ? `Saved key ${data.apiKeyHint} — paste to replace`
    : data.apiKeyPlaceholder || 'Paste your API key…';
  $('llmApiKey').type = 'password';
  $('llmShowKey').textContent = 'Show';
  applyProviderUi(data.provider);
  fillTtsSettings(data.tts);
  settingsLastFocus = document.activeElement;
  setEngineError('kokoro', '');
  setEngineError('vocello', '');
  setEngineError('drama', '');
  refreshModels().catch((e) => {
    setEngineError('kokoro', e.message);
    setEngineError('vocello', e.message);
    setEngineError('drama', e.message);
  });
  setSettingsTab('llm');
  $('settingsModal').classList.remove('hidden');
  $('settingsClose').focus();
}

function fillDramaVoiceSelect(tts) {
  const dramaVoiceSel = $('dramaVoice');
  if (!dramaVoiceSel) return;
  const t = tts || {};
  const drama = t.drama || {};
  const voices = t.dramaVoices || [
    { id: 'none', label: 'Default (no clone)' },
    { id: 'mtr-cantonese', label: 'MTR Cantonese' },
    { id: 'lam-suet', label: '林雪' },
    { id: 'hk-shaonv', label: '香港少女' },
    { id: 'jia-lan', label: '嘉岚3.0' },
    { id: 'chihaya-anon', label: '千早爱音' },
  ];
  const current = dramaVoiceSel.value || drama.voice || 'none';
  dramaVoiceSel.innerHTML = '';
  for (const v of voices) {
    const opt = document.createElement('option');
    opt.value = v.id;
    opt.textContent = v.label || v.id;
    dramaVoiceSel.appendChild(opt);
  }
  dramaVoiceSel.value = voices.some((v) => v.id === current) ? current : drama.voice || 'none';
}

function formatVoiceDuration(sec) {
  const n = Number(sec) || 0;
  if (n <= 0) return '';
  return `${n.toFixed(1)}s`;
}

function renderDramaVoiceLibrary(tts) {
  const host = $('dramaVoiceLibrary');
  if (!host) return;
  const voices = (tts && tts.dramaVoices) || [];
  const active = (tts && tts.drama && tts.drama.voice) || 'none';
  host.innerHTML = '';
  const custom = voices.filter((v) => v.id !== 'none');
  if (!custom.length) {
    const empty = document.createElement('p');
    empty.className = 'muted';
    empty.textContent = 'No imported voices yet.';
    host.appendChild(empty);
    return;
  }
  for (const v of custom) {
    const row = document.createElement('div');
    row.className = 'voice-row';
    row.dataset.voiceId = v.id;
    const meta = document.createElement('div');
    meta.className = 'voice-meta';
    const title = document.createElement('strong');
    title.textContent = v.label || v.id;
    if (v.id === active) title.textContent += ' · default';
    meta.appendChild(title);
    const sub = document.createElement('p');
    sub.className = 'muted';
    const bits = [v.builtin ? 'built-in' : 'imported', v.id];
    const dur = formatVoiceDuration(v.duration);
    if (dur) bits.push(dur);
    if (!v.ready && !v.builtin) bits.push('missing audio');
    if (v.refText) bits.push(v.refText.slice(0, 72) + (v.refText.length > 72 ? '…' : ''));
    sub.textContent = bits.join(' · ');
    meta.appendChild(sub);
    row.appendChild(meta);
    const actions = document.createElement('div');
    actions.className = 'voice-actions';
    if (v.ready || v.builtin) {
      const play = document.createElement('button');
      play.type = 'button';
      play.className = 'secondary';
      play.textContent = 'Preview';
      play.dataset.act = 'voice-preview';
      play.dataset.voiceId = v.id;
      actions.appendChild(play);
    }
    if (!v.builtin) {
      const rename = document.createElement('button');
      rename.type = 'button';
      rename.className = 'secondary';
      rename.textContent = 'Rename';
      rename.dataset.act = 'voice-rename';
      rename.dataset.voiceId = v.id;
      rename.dataset.label = v.label || v.id;
      actions.appendChild(rename);
      const del = document.createElement('button');
      del.type = 'button';
      del.className = 'secondary';
      del.textContent = 'Delete';
      del.dataset.act = 'voice-delete';
      del.dataset.voiceId = v.id;
      actions.appendChild(del);
    }
    row.appendChild(actions);
    host.appendChild(row);
  }
}

function fillTtsSettings(tts) {
  const t = tts || {};
  const kokoro = t.kokoro || {};
  const vocello = t.vocello || {};
  const drama = t.drama || {};
  const engines = t.engines || {};
  if ($('engineEn')) $('engineEn').value = engines.en || 'kokoro';
  if ($('engineZhHk')) $('engineZhHk').value = engines['zh-HK'] || 'vocello';
  const sel = $('kokoroVoice');
  if (sel) {
    sel.innerHTML = '';
    for (const id of t.kokoroVoices || ['af_heart']) {
      const opt = document.createElement('option');
      opt.value = id;
      opt.textContent = id;
      sel.appendChild(opt);
    }
    sel.value = kokoro.voice || 'af_heart';
  }
  if ($('kokoroSpeed')) $('kokoroSpeed').value = kokoro.speed != null ? kokoro.speed : 1;
  if ($('vocelloBrief')) $('vocelloBrief').value = vocello.voiceBrief || '';
  if ($('vocelloSeed')) $('vocelloSeed').value = vocello.seed != null ? vocello.seed : 42;
  if ($('vocelloLanguage')) $('vocelloLanguage').value = vocello.language || 'chinese';
  if ($('vocelloDelivery')) $('vocelloDelivery').value = vocello.delivery || '';
  if ($('dramaBaseUrl')) $('dramaBaseUrl').value = drama.baseUrl || 'http://127.0.0.1:8000';
  if ($('dramaLanguage')) $('dramaLanguage').value = drama.language || 'auto';
  fillDramaVoiceSelect(t);
  renderDramaVoiceLibrary(t);
}

function setSettingsTab(tabId) {
  const id = tabId || 'llm';
  document.querySelectorAll('[data-settings-tab]').forEach((btn) => {
    const on = btn.getAttribute('data-settings-tab') === id;
    btn.classList.toggle('active', on);
    btn.setAttribute('aria-selected', on ? 'true' : 'false');
  });
  document.querySelectorAll('[data-settings-panel]').forEach((panel) => {
    const on = panel.getAttribute('data-settings-panel') === id;
    panel.classList.toggle('hidden', !on);
  });
}


async function importDramaVoiceFromForm() {
  const status = $('dramaVoiceImportStatus');
  if (status) status.textContent = '';
  const name = $('dramaVoiceName')?.value?.trim() || '';
  const refText = $('dramaVoiceRefText')?.value?.trim() || '';
  const file = $('dramaVoiceFile')?.files?.[0];
  if (!name) throw new Error('Name is required');
  if (!file) throw new Error('Choose a reference audio file');
  if (!refText) throw new Error('Exact transcript is required');
  if (status) status.textContent = 'Importing…';
  const data = await readFileAsBase64(file);
  const body = {
    name,
    label: name,
    filename: file.name,
    refText,
    data,
    setActive: !!$('dramaVoiceSetActive')?.checked,
  };
  const res = await api('/api/tts/voices', { method: 'POST', body: JSON.stringify(body) });
  if (settingsCache) settingsCache.tts = res.tts;
  fillTtsSettings(res.tts);
  if ($('dramaVoiceName')) $('dramaVoiceName').value = '';
  if ($('dramaVoiceRefText')) $('dramaVoiceRefText').value = '';
  if ($('dramaVoiceFile')) $('dramaVoiceFile').value = '';
  if (status) status.textContent = `Imported “${res.voice.label}” (${res.voice.id}).`;
}

function readTtsSettingsFromForm() {
  return {
    engines: {
      en: $('engineEn')?.value || 'kokoro',
      'zh-HK': $('engineZhHk')?.value || 'vocello',
      'zh-CN': 'drama',
    },
    drama: {
      baseUrl: $('dramaBaseUrl')?.value || 'http://127.0.0.1:8000',
      language: $('dramaLanguage')?.value || 'auto',
      voice: $('dramaVoice')?.value || 'none',
    },
    kokoro: {
      voice: $('kokoroVoice')?.value || 'af_heart',
      speed: Number($('kokoroSpeed')?.value || 1),
    },
    vocello: {
      voiceBrief: $('vocelloBrief')?.value || '',
      seed: Number($('vocelloSeed')?.value || 42),
      language: $('vocelloLanguage')?.value || 'chinese',
      delivery: $('vocelloDelivery')?.value || '',
    },
  };
}

function closeSettings() {
  stopDramaDownloadPoll();
  $('settingsModal').classList.add('hidden');
  if (settingsLastFocus && typeof settingsLastFocus.focus === 'function') {
    settingsLastFocus.focus();
  }
}

async function saveSettings() {
  showSettingsError('');
  try {
    const provider = $('llmProvider').value;
    const body = {
      provider,
      apiEndpoint: $('llmEndpoint').value,
      model: $('llmModel').value,
    };
    const typed = $('llmApiKey').value.trim();
    if (settingsClearKey) body.clearApiKey = true;
    else if (typed) body.apiKey = typed;
    body.tts = readTtsSettingsFromForm();
    const data = await api('/api/settings', { method: 'PUT', body: JSON.stringify(body) });
    settingsCache = { ...settingsCache, ...data };
    setLlmStatusLine(data);
    closeSettings();
  } catch (e) {
    showSettingsError(e.message || 'Save failed');
  }
}

async function downloadGemma() {
  showSettingsError('');
  const logEl = $('gemmaLog');
  logEl.classList.remove('hidden');
  logEl.textContent = '';
  $('gemmaDownload').disabled = true;
  $('gemmaStatus').textContent = 'Status: Downloading… (~2 GB, this can take a while)';
  try {
    const res = await fetch('/api/settings/gemma/download', { method: 'POST' });
    if (!res.ok || !res.body) throw new Error(await res.text());
    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    let errPayload = null;
    let donePayload = null;
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const parts = buffer.split('\n\n');
      buffer = parts.pop() || '';
      for (const part of parts) {
        let event = 'message';
        let data = '';
        for (const line of part.split('\n')) {
          if (line.startsWith('event:')) event = line.slice(6).trim();
          if (line.startsWith('data:')) data += line.slice(5).trim();
        }
        if (!data) continue;
        let payload;
        try {
          payload = JSON.parse(data);
        } catch {
          continue;
        }
        if (event === 'log' && payload.line) {
          logEl.textContent += payload.line + '\n';
          logEl.scrollTop = logEl.scrollHeight;
        } else if (event === 'error') errPayload = payload;
        else if (event === 'done') donePayload = payload;
      }
    }
    if (errPayload) throw new Error(errPayload.message || 'Download failed');
    if (settingsCache) settingsCache.gemma = donePayload?.gemma || settingsCache.gemma;
    $('gemmaStatus').textContent = donePayload?.gemma?.ok
      ? `Status: Ready — ${donePayload.gemma.detail}`
      : 'Status: Download finished';
    await refreshMeta();
  } catch (e) {
    showSettingsError(e.message || 'Download failed');
    $('gemmaDownload').disabled = false;
  }
}

$('createBtn').addEventListener('click', () => createProject());
$('saveBtn').addEventListener('click', () => saveProject().catch((e) => log(e.message, 'err')));
$('generateBtn').addEventListener('click', () => autogenerate());
if ($('reviewHtmlBtn')) {
  $('reviewHtmlBtn').addEventListener('click', () => reviewFreeformHtmlUi());
}
if ($('newHtmlBtn')) {
  $('newHtmlBtn').addEventListener('click', () => newHtmlUi());
}
if ($('htmlPreviewClose')) {
  $('htmlPreviewClose').addEventListener('click', () => hideHtmlPreviewModal());
}
if ($('htmlPreviewDone')) {
  $('htmlPreviewDone').addEventListener('click', () => hideHtmlPreviewModal());
}
if ($('htmlPreviewOpenTab')) {
  $('htmlPreviewOpenTab').addEventListener('click', () => {
    const url = htmlPreviewState?.url;
    if (url) window.open(`${url}?t=${Date.now()}`, '_blank', 'noopener');
  });
}
if ($('htmlPreviewApplyComment')) {
  $('htmlPreviewApplyComment').addEventListener('click', () => applyHtmlPreviewCommentUi());
}
if ($('htmlPreviewApplyLayout')) {
  $('htmlPreviewApplyLayout').addEventListener('click', () => applyHtmlPreviewLayoutUi());
}
if ($('htmlPreviewAdoptNewHtml')) {
  $('htmlPreviewAdoptNewHtml').addEventListener('click', () => adoptNewHtmlUi());
}
if ($('htmlPreviewSizeMinus')) {
  $('htmlPreviewSizeMinus').addEventListener('click', () => stepHtmlPreviewSize(-1));
}
if ($('htmlPreviewSizePlus')) {
  $('htmlPreviewSizePlus').addEventListener('click', () => stepHtmlPreviewSize(1));
}
if ($('htmlPreviewColor')) {
  $('htmlPreviewColor').addEventListener('input', (ev) => {
    setHtmlPreviewColor(ev.target.value);
  });
}
if ($('htmlPreviewColorClear')) {
  $('htmlPreviewColorClear').addEventListener('click', () => setHtmlPreviewColor(null, { clear: true }));
}
if ($('htmlPreviewUndo')) {
  $('htmlPreviewUndo').addEventListener('click', () => {
    postHtmlPreviewResize('apexplain-undo', {});
  });
}
if ($('htmlPreviewRedo')) {
  $('htmlPreviewRedo').addEventListener('click', () => {
    postHtmlPreviewResize('apexplain-redo', {});
  });
}
document.querySelectorAll('.html-preview-icon-btn[data-menu]').forEach((btn) => {
  btn.addEventListener('click', (ev) => {
    ev.stopPropagation();
    if (btn.disabled) return;
    toggleHtmlPreviewMenu(btn);
  });
});
document.addEventListener('click', (ev) => {
  if (!ev.target.closest?.('.html-preview-menuwrap')) closeHtmlPreviewMenus();
});
if ($('htmlPreviewDup')) {
  $('htmlPreviewDup').addEventListener('click', () => {
    closeHtmlPreviewMenus();
    postHtmlPreviewResize('apexplain-duplicate', {});
  });
}
if ($('htmlPreviewDelete')) {
  $('htmlPreviewDelete').addEventListener('click', () => {
    closeHtmlPreviewMenus();
    postHtmlPreviewResize('apexplain-delete', {});
  });
}
if ($('htmlPreviewFront')) {
  $('htmlPreviewFront').addEventListener('click', () => {
    closeHtmlPreviewMenus();
    postHtmlPreviewResize('apexplain-arrange', { front: true });
  });
}
if ($('htmlPreviewBack')) {
  $('htmlPreviewBack').addEventListener('click', () => {
    closeHtmlPreviewMenus();
    postHtmlPreviewResize('apexplain-arrange', { front: false });
  });
}
document.querySelectorAll('#htmlPreviewAlignMenu [data-text-align]').forEach((btn) => {
  btn.addEventListener('click', () => {
    const how = btn.getAttribute('data-text-align');
    if (!how) return;
    closeHtmlPreviewMenus();
    postHtmlPreviewResize('apexplain-text-align', { how });
  });
});
document.querySelectorAll('#htmlPreviewArrangeMenu [data-align]').forEach((btn) => {
  btn.addEventListener('click', () => {
    const how = btn.getAttribute('data-align');
    if (!how || btn.disabled) return;
    closeHtmlPreviewMenus();
    postHtmlPreviewResize('apexplain-align', { how });
  });
});
window.addEventListener('keydown', (ev) => {
  if (!htmlPreviewState) return;
  const modal = $('htmlPreviewModal');
  if (!modal || modal.classList.contains('hidden')) return;
  const mod = ev.metaKey || ev.ctrlKey;
  if (mod && ev.code === 'KeyZ') {
    ev.preventDefault();
    postHtmlPreviewResize(ev.shiftKey ? 'apexplain-redo' : 'apexplain-undo', {});
    return;
  }
  if (mod && ev.code === 'KeyY') {
    ev.preventDefault();
    postHtmlPreviewResize('apexplain-redo', {});
    return;
  }
  if (mod && ev.code === 'KeyD') {
    ev.preventDefault();
    postHtmlPreviewResize('apexplain-duplicate', {});
    return;
  }
  if (mod && ev.code === 'KeyC') {
    const tag = (ev.target && ev.target.tagName) || '';
    if (tag === 'TEXTAREA' || tag === 'INPUT') return;
    if ((htmlPreviewState.selectionCount || 0) < 1) return;
    ev.preventDefault();
    postHtmlPreviewResize('apexplain-copy', {});
    return;
  }
  if (mod && ev.code === 'KeyV') {
    const tag = (ev.target && ev.target.tagName) || '';
    if (tag === 'TEXTAREA' || tag === 'INPUT') return;
    ev.preventDefault();
    postHtmlPreviewResize('apexplain-paste', {});
    return;
  }
  if (ev.code === 'Escape') {
    const tag = (ev.target && ev.target.tagName) || '';
    if (tag === 'TEXTAREA' || tag === 'INPUT') return;
    ev.preventDefault();
    closeHtmlPreviewMenus();
    postHtmlPreviewResize('apexplain-clear-sel', {});
    return;
  }
  const arrow = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[
    ev.code
  ];
  if (arrow && (htmlPreviewState.selectionCount || 0) > 0) {
    const tag = (ev.target && ev.target.tagName) || '';
    if (tag === 'TEXTAREA' || tag === 'INPUT') return;
    ev.preventDefault();
    const k = ev.shiftKey ? 10 : 1;
    postHtmlPreviewResize('apexplain-nudge', { dx: arrow[0] * k, dy: arrow[1] * k });
    return;
  }
  if ((ev.code === 'Delete' || ev.code === 'Backspace') && (htmlPreviewState.selectionCount || 0) > 0) {
    const tag = (ev.target && ev.target.tagName) || '';
    if (tag === 'TEXTAREA' || tag === 'INPUT') return;
    ev.preventDefault();
    postHtmlPreviewResize('apexplain-delete', {});
  }
});
window.addEventListener('message', (ev) => {
  const data = ev?.data;
  if (!data || typeof data !== 'object' || !htmlPreviewState) return;
  if (data.type === 'apexplain-edit-ready') {
    // Runtime booted — ensure edit mode + scene id (seek may have raced ahead).
    enableHtmlPreviewEditMode(htmlPreviewState.activeSceneId);
    return;
  }
  if (data.type === 'apexplain-history') {
    syncHtmlPreviewHistory({ canUndo: !!data.canUndo, canRedo: !!data.canRedo });
    return;
  }
  if (data.type === 'apexplain-layout-dirty') {
    const id = data.sceneId || htmlPreviewState.activeSceneId;
    if (data.dirty) {
      setHtmlPreviewLayoutDirty(true, id);
    } else if (id && htmlPreviewState.dirtySceneIds?.has(id)) {
      // Iframe cleared dirty for this scene only — keep other stashed screens.
      setHtmlPreviewLayoutDirty(false, id);
    } else if (!data.dirty && !id) {
      setHtmlPreviewLayoutDirty(false);
    }
    return;
  }
  if (data.type === 'apexplain-marquee') {
    const o = $('htmlPreviewOverlay');
    if (!o) return;
    // Keep selection boxes; replace only the marquee rect.
    o.querySelectorAll('.marq').forEach((n) => n.remove());
    const r = data.rect;
    if (r && (r.width > 0 || r.height > 0)) {
      const m = document.createElement('div');
      m.className = 'marq';
      m.style.left = `${r.left}px`;
      m.style.top = `${r.top}px`;
      m.style.width = `${r.width}px`;
      m.style.height = `${r.height}px`;
      o.appendChild(m);
    }
    return;
  }
  if (data.type === 'apexplain-selection') {
    const count = Number(data.count) || (data.selected ? 1 : 0);
    htmlPreviewState.selectionKind = data.selected ? data.kind || 'text' : null;
    htmlPreviewState.selectionCount = count;
    syncHtmlPreviewColorControls({
      selected: count === 1,
      kind: count === 1 ? htmlPreviewState.selectionKind : null,
      color: data.color || null,
    });
    syncHtmlPreviewAlignArrange(count, data.kind || htmlPreviewState.selectionKind);
    if (data.selected && (data.rect || data.rects?.length)) {
      syncHtmlPreviewOverlay(data.rect, data.rects);
    } else {
      clearHtmlPreviewOverlay();
    }
    const hint = $('htmlPreviewLayoutHint');
    const status = $('htmlPreviewLayoutStatus');
    if (hint) {
      if (!data.selected) {
        hint.textContent =
          'Click · drag empty to marquee · Shift+click · arrows nudge · ⌘C/V · Align / Arrange.';
      } else if (count > 1) {
        hint.textContent = `${count} selected — drag · Shift-axis · ⌘/⌥ fine · Align · Delete`;
      } else {
        hint.textContent = `Selected (${data.kind || 'block'}) — re-click cycles layer · corners resize · ⌘D dup`;
      }
    }
    if (status && data.selected && !htmlPreviewState.dirty) {
      status.textContent = count > 1 ? `${count} blocks selected` : 'Block selected';
    }
    return;
  }
  if (data.type === 'apexplain-export-html' && htmlPreviewExportWaiter) {
    htmlPreviewExportWaiter(data);
  }
});
if ($('htmlPreviewOverlay')) {
  const overlay = $('htmlPreviewOverlay');
  overlay.addEventListener('pointerdown', (e) => {
    const corner = e.target?.dataset?.h;
    if (!corner || !htmlPreviewState) return;
    e.preventDefault();
    e.stopPropagation();
    const pt = htmlPreviewIframePoint(e.clientX, e.clientY);
    htmlPreviewResize = { corner, pointerId: e.pointerId };
    try {
      overlay.setPointerCapture(e.pointerId);
    } catch {
      /* ignore */
    }
    // While resizing, overlay must receive moves even over empty space.
    overlay.style.pointerEvents = 'auto';
    postHtmlPreviewResize('apexplain-resize-start', {
      corner,
      x: pt.x,
      y: pt.y,
    });
  });
  overlay.addEventListener('pointermove', (e) => {
    if (!htmlPreviewResize) return;
    const pt = htmlPreviewIframePoint(e.clientX, e.clientY);
    postHtmlPreviewResize('apexplain-resize-move', { x: pt.x, y: pt.y });
  });
  const endResize = (e) => {
    if (!htmlPreviewResize) return;
    try {
      overlay.releasePointerCapture(htmlPreviewResize.pointerId);
    } catch {
      /* ignore */
    }
    htmlPreviewResize = null;
    overlay.style.pointerEvents = '';
    postHtmlPreviewResize('apexplain-resize-end', {});
    if (e) e.preventDefault();
  };
  overlay.addEventListener('pointerup', endResize);
  overlay.addEventListener('pointercancel', endResize);
}
if ($('htmlPreviewModal')) {
  $('htmlPreviewModal').addEventListener('click', (ev) => {
    if (ev.target === $('htmlPreviewModal')) hideHtmlPreviewModal();
  });
}
$('dryBtn').addEventListener('click', () => runMake({ dryRun: true }));
$('makeBtn').addEventListener('click', () => runMake({ dryRun: false }));
if ($('exportWavBtn')) {
  $('exportWavBtn').addEventListener('click', () => exportWav());
}
if ($('stopMakeBtn')) {
  $('stopMakeBtn').addEventListener('click', () => stopMake());
}
if ($('assetFileInput')) {
  $('assetFileInput').addEventListener('change', (e) => {
    const files = e.target.files;
    uploadAssetFiles(files)
      .catch((err) => log(err.message, 'err'))
      .finally(() => {
        e.target.value = '';
      });
  });
}
if ($('assignAssetsBtn')) {
  $('assignAssetsBtn').addEventListener('click', () =>
    assignUnusedAssets().catch((e) => log(e.message, 'err')),
  );
}
if ($('twemojiSetupBtn')) {
  $('twemojiSetupBtn').addEventListener('click', () =>
    setupTwemojiUi().catch((e) => log(e.message, 'err')),
  );
}
if ($('assignEmojiBtn')) {
  $('assignEmojiBtn').addEventListener('click', () =>
    assignEmojiToProject().catch((e) => log(e.message, 'err')),
  );
}
let emojiSearchTimer = null;
if ($('emojiSearch')) {
  $('emojiSearch').addEventListener('input', () => {
    clearTimeout(emojiSearchTimer);
    emojiSearchTimer = setTimeout(() => {
      searchEmoji($('emojiSearch').value).catch((e) => log(e.message, 'err'));
    }, 200);
  });
}
if ($('emojiBrowse')) {
  $('emojiBrowse').addEventListener('toggle', () => {
    if (emojiBrowseOpen()) {
      searchEmoji($('emojiSearch')?.value || '').catch((e) => log(e.message, 'err'));
    }
  });
}
document.querySelectorAll('.tab').forEach((t) => {
  if (t.dataset.tab === 'assets') {
    t.addEventListener('click', () => {
      refreshAssets().catch(() => {});
      refreshTwemojiStatus().catch(() => {});
      if (emojiBrowseOpen()) {
        searchEmoji($('emojiSearch')?.value || '').catch(() => {});
      }
    });
  }
  if (t.dataset.tab === 'chunks') {
    t.addEventListener('click', () => {
      refreshChunks().catch((e) => log(e.message, 'err'));
    });
  }
  if (t.dataset.tab === 'speakers') {
    t.addEventListener('click', () => {
      refreshSpeakersTab().catch((e) => log(e.message, 'err'));
    });
  }
  if (t.dataset.tab === 'music') {
    t.addEventListener('click', () => {
      refreshMusic().catch((e) => log(e.message, 'err'));
    });
  }
});

function wireMusicControls() {
  const enabled = $('musicEnabled');
  const vol = $('musicVolume');
  const duck = $('musicDuck');
  const volVal = $('musicVolumeVal');
  const duckVal = $('musicDuckVal');
  const input = $('musicFileInput');
  if (enabled) {
    enabled.addEventListener('change', () => {
      syncMusicToEditor();
      syncMusicFromEditor();
    });
  }
  if (vol) {
    vol.addEventListener('input', () => {
      if (volVal) volVal.textContent = Number(vol.value).toFixed(2);
      syncMusicToEditor();
    });
  }
  if (duck) {
    duck.addEventListener('input', () => {
      if (duckVal) duckVal.textContent = Number(duck.value).toFixed(2);
      syncMusicToEditor();
    });
  }
  if (input) {
    input.addEventListener('change', async () => {
      const files = [...(input.files || [])];
      input.value = '';
      if (!files.length || !current) return;
      for (const file of files) {
        const buf = await file.arrayBuffer();
        const bytes = new Uint8Array(buf);
        let binary = '';
        for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]);
        const data = btoa(binary);
        const saved = await api(`/api/projects/${encodeURIComponent(current)}/music`, {
          method: 'POST',
          body: JSON.stringify({ filename: file.name, data }),
        });
        const status = $('musicStatus');
        if (status) {
          status.dataset.file = saved.relative;
          status.textContent = `Active: ${saved.relative}`;
        }
        if ($('musicEnabled')) $('musicEnabled').checked = true;
        syncMusicToEditor();
        log(`uploaded ${saved.relative}`, 'ok');
      }
      await refreshMusic();
    });
  }
}
wireMusicControls();
$('settingsBtn').addEventListener('click', () => openSettings().catch((e) => window.alert(e.message)));
$('settingsClose').addEventListener('click', () => closeSettings());
$('settingsCancel').addEventListener('click', () => closeSettings());
$('settingsSave').addEventListener('click', () => saveSettings());
document.querySelectorAll('[data-settings-tab]').forEach((btn) => {
  btn.addEventListener('click', () => setSettingsTab(btn.getAttribute('data-settings-tab')));
});
$('dramaVoiceImport')?.addEventListener('click', () => {
  importDramaVoiceFromForm().catch((e) => {
    const status = $('dramaVoiceImportStatus');
    if (status) status.textContent = e.message || 'Import failed';
    else window.alert(e.message || 'Import failed');
  });
});
$('dramaVoiceLibrary')?.addEventListener('click', (e) => {
  const btn = e.target.closest('button[data-act]');
  if (!btn) return;
  const id = btn.dataset.voiceId;
  const act = btn.dataset.act;
  (async () => {
    if (act === 'voice-preview') {
      const audio = new Audio(`/api/tts/voices/${encodeURIComponent(id)}/audio?t=${Date.now()}`);
      await audio.play();
      return;
    }
    if (act === 'voice-rename') {
      const next = window.prompt('Rename voice', btn.dataset.label || id);
      if (next == null || !String(next).trim()) return;
      const res = await api(`/api/tts/voices/${encodeURIComponent(id)}`, {
        method: 'PATCH',
        body: JSON.stringify({ label: String(next).trim() }),
      });
      if (settingsCache) settingsCache.tts = res.tts;
      fillTtsSettings(res.tts);
      return;
    }
    if (act === 'voice-delete') {
      if (!window.confirm(`Delete voice “${id}”?`)) return;
      const res = await api(`/api/tts/voices/${encodeURIComponent(id)}`, { method: 'DELETE' });
      if (settingsCache) settingsCache.tts = res.tts;
      fillTtsSettings(res.tts);
    }
  })().catch((err) => window.alert(err.message || 'Voice action failed'));
});
$('llmProvider').addEventListener('change', (e) => {
  const id = e.target.value;
  const preset = (settingsCache?.providers || []).find((p) => p.id === id);
  if (preset) {
    $('llmEndpoint').value = preset.defaultEndpoint;
    $('llmModel').value = preset.defaultModel;
    $('llmApiKey').placeholder = preset.apiKeyPlaceholder || '';
    fillModelList(preset.modelPresets);
  }
  applyProviderUi(id);
});
$('llmShowKey').addEventListener('click', () => {
  const input = $('llmApiKey');
  const show = input.type === 'password';
  input.type = show ? 'text' : 'password';
  $('llmShowKey').textContent = show ? 'Hide' : 'Show';
});
$('llmClearKey').addEventListener('click', () => {
  settingsClearKey = true;
  $('llmApiKey').value = '';
  $('llmApiKey').placeholder = 'Key will be cleared on Save';
});
$('gemmaDownload').addEventListener('click', () => downloadGemma());
$('settingsModal').addEventListener('click', (e) => {
  if (e.target === $('settingsModal')) closeSettings();
});
$('navToggle').addEventListener('click', () => {
  setNavOpen(!document.body.classList.contains('nav-open'));
});
$('backdrop').addEventListener('pointerdown', (e) => {
  e.preventDefault();
  e.stopPropagation();
  closeNav();
});
$('emptyOpenNav').addEventListener('click', () => {
  setNavOpen(true);
  $('newTitle').focus();
});
DESKTOP_MQ.addEventListener('change', () => {
  if (isDesktop()) closeNav();
});
document.addEventListener('keydown', (e) => {
  if ((e.ctrlKey || e.metaKey) && e.key === '.') {
    e.preventDefault();
    if ($('settingsModal').classList.contains('hidden')) {
      openSettings().catch((err) => window.alert(err.message));
    } else {
      closeSettings();
    }
    return;
  }
  if (e.key !== 'Escape') return;
  if (!$('settingsModal').classList.contains('hidden')) {
    closeSettings();
    return;
  }
  closeNav();
});
$('settingsModal').addEventListener('keydown', (e) => {
  if (e.key !== 'Tab' || $('settingsModal').classList.contains('hidden')) return;
  const nodes = [...$('settingsModal').querySelectorAll('button, [href], input, select, textarea')]
    .filter((el) => !el.disabled && el.offsetParent !== null);
  if (!nodes.length) return;
  const first = nodes[0];
  const last = nodes[nodes.length - 1];
  if (e.shiftKey && document.activeElement === first) {
    e.preventDefault();
    last.focus();
  } else if (!e.shiftKey && document.activeElement === last) {
    e.preventDefault();
    first.focus();
  }
});

function applyRoute() {
  const name = projectFromHash();
  if (name && name !== current) {
    openProject(name, { fromHash: true }).catch((e) => {
      showEmpty({ fromHash: true });
      log(e.message || 'Could not open project', 'err');
    });
  } else if (!name && current) {
    showEmpty({ fromHash: true });
  }
}

window.addEventListener('popstate', applyRoute);
window.addEventListener('hashchange', applyRoute);

function formatSaved(last) {
  if (!last) return 'Not saved to disk yet.';
  let when = '';
  try {
    when = new Date(last.savedAt).toLocaleString(undefined, {
      dateStyle: 'medium',
      timeStyle: 'short',
    });
  } catch {
    when = last.savedAt ? String(last.savedAt) : '';
  }
  const name = last.fileName || last.path || 'copy';
  return when ? `${name} · ${when}` : name;
}

function kokoroStatusText(k) {
  if (!k) return 'checking…';
  if (k.ok) return 'Ready';
  return 'Not downloaded';
}

function vocelloStatusText(v) {
  if (!v) return 'checking…';
  if (v.ok) return 'Ready';
  if (!v.bin) return 'CLI missing';
  return 'Not downloaded';
}

function dramaStatusText(d) {
  if (!d) return 'checking…';
  if (d.download?.downloading) return 'Downloading…';
  if (d.download?.resumable && !d.ok) return 'Incomplete — Continue download to resume';
  if (!d.ok) return 'Not downloaded';
  if (d.server?.ok) return 'Ready (weights + HTTP server)';
  if (d.mlxAudio?.ok) return 'Weights ready — Make uses MLX in-process';
  return 'Weights ready — install mlx-audio for Make';
}

function formatDramaBytes(n) {
  const x = Number(n) || 0;
  if (x >= 1024 * 1024 * 1024) return `${(x / (1024 * 1024 * 1024)).toFixed(2)} GB`;
  if (x >= 1024 * 1024) return `${(x / (1024 * 1024)).toFixed(1)} MB`;
  if (x >= 1024) return `${(x / 1024).toFixed(0)} KB`;
  return `${Math.round(x)} B`;
}

function formatDramaRate(bps) {
  const x = Number(bps) || 0;
  if (x >= 1024 * 1024) return `${(x / (1024 * 1024)).toFixed(2)} MB/s`;
  if (x >= 1024) return `${(x / 1024).toFixed(1)} KB/s`;
  if (x > 0) return `${Math.round(x)} B/s`;
  return '0 B/s';
}

let dramaDownloadPollTimer = null;
let dramaPollBytes = null;
let dramaPollAt = 0;

function stopDramaDownloadPoll() {
  if (dramaDownloadPollTimer) {
    clearInterval(dramaDownloadPollTimer);
    dramaDownloadPollTimer = null;
  }
  dramaPollBytes = null;
  dramaPollAt = 0;
}

function startDramaDownloadPoll() {
  if (dramaDownloadPollTimer) return;
  dramaDownloadPollTimer = setInterval(() => {
    pollDramaDownloadOnce().catch(() => {});
  }, 2000);
  pollDramaDownloadOnce().catch(() => {});
}

async function pollDramaDownloadOnce() {
  const body = await api('/api/models/drama/download');
  const d = body?.download;
  if (!d) return;
  const now = Date.now();
  let rateBps = 0;
  if (dramaPollBytes != null && dramaPollAt > 0) {
    const dt = Math.max(0.001, (now - dramaPollAt) / 1000);
    rateBps = (Number(d.bytes) - dramaPollBytes) / dt;
  }
  dramaPollBytes = Number(d.bytes) || 0;
  dramaPollAt = now;
  const label =
    d.label ||
    `${formatDramaBytes(d.bytes)} / ${formatDramaBytes(d.expectedBytes)} · ${formatDramaRate(rateBps)}`;
  applyDramaDownloadProgress({ ...d, rateBps, label });
  const status = document.querySelector('[data-status="drama"]');
  if (status) status.textContent = dramaStatusText({ ok: !!d.ready, download: d });
  if (!d.downloading) {
    stopDramaDownloadPoll();
    refreshModels().catch(() => {});
  }
}

function applyDramaDownloadProgress(payload) {
  if (!payload) return;
  const box = document.querySelector('[data-progress="drama"]');
  if (box) box.classList.remove('hidden');
  const fill = document.querySelector('[data-bar-fill="drama"]');
  const pace = document.querySelector('[data-pace="drama"]');
  const logEl = document.querySelector('[data-log="drama"]');
  // Empty log after refresh is normal (SSE log only fills during Download/Continue).
  if (logEl) logEl.classList.toggle('hidden', !String(logEl.textContent || '').trim());
  const expected = Number(payload.expectedBytes) || 22.1 * 1024 ** 3;
  // Prefer byte ratio while incomplete/downloading — server used to report pct=100 too early.
  let pct = Number(payload.pct) || 0;
  if (payload.downloading || payload.incomplete > 0 || payload.ready === false) {
    pct = Math.min(99.9, Math.max(0, (Number(payload.bytes) / expected) * 100));
  }
  pct = Math.max(0, Math.min(100, pct));
  if (fill) fill.style.width = `${pct.toFixed(1)}%`;
  if (pace) {
    pace.textContent =
      payload.label ||
      `${formatDramaBytes(payload.bytes)} / ${formatDramaBytes(expected)}`;
    pace.classList.toggle('warn', !!payload.stagnant);
  }
}

function setEngineError(engine, msg) {
  const el = document.querySelector(`[data-error="${engine}"]`);
  if (!el) return;
  if (!msg) {
    el.classList.add('hidden');
    el.textContent = '';
    return;
  }
  el.textContent = msg;
  el.classList.remove('hidden');
}

function appendJobLog(engine, line) {
  const box = document.querySelector(`[data-progress="${engine}"]`);
  const logEl = document.querySelector(`[data-log="${engine}"]`);
  if (box) box.classList.remove('hidden');
  if (logEl && line) {
    logEl.classList.remove('hidden');
    logEl.textContent += (logEl.textContent ? '\n' : '') + line;
    logEl.scrollTop = logEl.scrollHeight;
  }
}

function resetJobLog(engine) {
  const box = document.querySelector(`[data-progress="${engine}"]`);
  const logEl = document.querySelector(`[data-log="${engine}"]`);
  if (logEl) logEl.textContent = '';
  if (box) box.classList.add('hidden');
}

function applyModels(models) {
  if (!models) return;
  const cache = document.querySelector('[data-cache-root]');
  if (cache && models.cacheRoot) cache.textContent = models.cacheRoot;

  const k = models.kokoro;
  if (k) {
    const status = document.querySelector('[data-status="kokoro"]');
    if (status) status.textContent = kokoroStatusText(k);
    const last = document.querySelector('[data-lastsave="kokoro"]');
    if (last) last.textContent = formatSaved(k.lastSave);
    const pathEl = document.querySelector('[data-path="kokoro"]');
    if (pathEl) pathEl.textContent = k.dir ? `Cache: ${k.dir}` : '';
    const size = document.querySelector('[data-size="kokoro"]');
    if (size && k.sizeLabel) size.textContent = k.sizeLabel;
  }
  const v = models.vocello;
  if (v) {
    const status = document.querySelector('[data-status="vocello"]');
    if (status) status.textContent = vocelloStatusText(v);
    const last = document.querySelector('[data-lastsave="vocello"]');
    if (last) last.textContent = formatSaved(v.lastSave);
    const pathEl = document.querySelector('[data-path="vocello"]');
    if (pathEl) {
      pathEl.textContent = v.bin
        ? `CLI: ${v.bin}${v.dir ? ` · ${v.dir}` : ''}`
        : 'Install the Vocello CLI from GitHub releases, then download the model.';
    }
    const size = document.querySelector('[data-size="vocello"]');
    if (size && v.sizeLabel) size.textContent = v.sizeLabel;
  }
  const d = models.drama;
  if (d) {
    const status = document.querySelector('[data-status="drama"]');
    if (status) status.textContent = dramaStatusText(d);
    const last = document.querySelector('[data-lastsave="drama"]');
    if (last) last.textContent = formatSaved(d.lastSave);
    const pathEl = document.querySelector('[data-path="drama"]');
    if (pathEl) {
      const parts = [];
      if (d.dir) parts.push(`Cache: ${d.dir}`);
      if (d.server?.detail) parts.push(d.server.detail);
      else if (d.serveHint) parts.push(d.serveHint);
      if (d.mlxAudio && !d.mlxAudio.ok) {
        parts.push(d.mlxAudio.fix || 'Install mlx-audio for Drama');
      }
      if (d.download?.resumable && !d.download?.ready) {
        parts.push(
          `${formatDramaBytes(d.download.bytes)} cached` +
            (d.download.incomplete ? ` · ${d.download.incomplete} incomplete` : ''),
        );
      }
      pathEl.textContent = parts.join(' · ') || '';
    }
    const size = document.querySelector('[data-size="drama"]');
    if (size && d.sizeLabel) size.textContent = d.sizeLabel;
    if (d.download && (d.download.downloading || d.download.resumable || !d.ok)) {
      applyDramaDownloadProgress(d.download);
    }
    if (d.download?.downloading) startDramaDownloadPoll();
    else if (!d.download?.downloading) stopDramaDownloadPoll();
  }
}

async function refreshModels() {
  const models = await api('/api/models');
  applyModels(models);
  return models;
}

function togglePathField(engine, kind, show) {
  const el = document.querySelector(`[data-pathfield="${engine}-${kind}"]`);
  if (!el) return;
  el.classList.toggle('hidden', !show);
  if (show) {
    const input = document.querySelector(`[data-input="${engine}-${kind}"]`);
    if (input) input.focus();
  }
}

function consumeSseBuffer(buffer, onEvent) {
  const parts = buffer.split('\n\n');
  const rest = parts.pop() || '';
  for (const part of parts) {
    const lines = part.split('\n');
    let event = 'message';
    let data = '';
    for (const line of lines) {
      if (line.startsWith('event:')) event = line.slice(6).trim();
      if (line.startsWith('data:')) data += line.slice(5).trim();
    }
    if (!data) continue;
    let payload;
    try {
      payload = JSON.parse(data);
    } catch {
      continue;
    }
    onEvent(event, payload);
  }
  return rest;
}

async function runModelSse(engine, path) {
  setEngineError(engine, '');
  if (engine !== 'drama') resetJobLog(engine);
  else {
    const box = document.querySelector('[data-progress="drama"]');
    if (box) box.classList.remove('hidden');
    const logEl = document.querySelector('[data-log="drama"]');
    if (logEl) logEl.textContent = '';
  }
  appendJobLog(engine, 'starting…');
  const res = await fetch(path, { method: 'POST', headers: { 'Content-Type': 'application/json' } });
  if (!res.ok || !res.body) {
    const text = await res.text();
    throw new Error(text || res.statusText);
  }
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let errPayload = null;
  let donePayload = null;
  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    buffer = consumeSseBuffer(buffer, (event, payload) => {
      if (event === 'log' || event === 'progress') {
        appendJobLog(engine, payload.line || '');
      } else if (event === 'download') {
        applyDramaDownloadProgress(payload);
      } else if (event === 'done') {
        donePayload = payload;
        if (payload.models) applyModels(payload.models);
        if (payload.result?.stats) applyDramaDownloadProgress(payload.result.stats);
      } else if (event === 'error') {
        errPayload = payload;
      }
    });
  }
  if (errPayload) {
    const err = new Error(errPayload.message || 'job failed');
    err.body = errPayload;
    throw err;
  }
  return donePayload || { ok: true };
}

async function postModelPath(engine, action, pathValue) {
  const body = await api(`/api/models/${engine}/${action}`, {
    method: 'POST',
    body: JSON.stringify({ path: pathValue }),
  });
  if (body.models) applyModels(body.models);
  return body;
}

async function submitPathAction(engine, kind) {
  const input = document.querySelector(`[data-input="${engine}-${kind}"]`);
  const pathValue = (input?.value || '').trim();
  if (!pathValue) {
    setEngineError(engine, 'Enter an absolute folder path on this machine.');
    return;
  }
  await postModelPath(engine, kind, pathValue);
  togglePathField(engine, kind, false);
}

function wireTtsSettings() {
  document.querySelectorAll('[data-input]').forEach((input) => {
    input.addEventListener('keydown', (e) => {
      if (e.key !== 'Enter') return;
      e.preventDefault();
      const id = input.dataset.input || '';
      const [engine, kind] = id.split('-');
      submitPathAction(engine, kind).catch((err) => {
        const hint = err.body?.hint ? `\n${err.body.hint}` : '';
        setEngineError(engine, (err.message || 'failed') + hint);
      });
    });
  });

  document.querySelectorAll('[data-act]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const act = btn.dataset.act;
      const engine = act.startsWith('vocello')
        ? 'vocello'
        : act.startsWith('drama')
          ? 'drama'
          : 'kokoro';
      btn.disabled = true;
      try {
        if (
          act === 'kokoro-download' ||
          act === 'vocello-download' ||
          act === 'drama-download' ||
          act === 'drama-resume'
        ) {
          await runModelSse(engine, `/api/models/${engine === 'drama' ? 'drama' : engine}/setup`);
          return;
        }
        if (act === 'drama-download-cancel') {
          await runModelSse('drama', '/api/models/drama/download/cancel');
          return;
        }
        if (act === 'drama-serve-start') {
          await runModelSse('drama', '/api/models/drama/serve/start');
          return;
        }
        if (act === 'drama-serve-stop') {
          await runModelSse('drama', '/api/models/drama/serve/stop');
          return;
        }
        if (act === 'kokoro-clear') {
          const body = await api('/api/models/kokoro/clear', { method: 'POST', body: '{}' });
          if (body.models) applyModels(body.models);
          return;
        }
        if (act === 'drama-clear') {
          const body = await api('/api/models/drama/clear', { method: 'POST', body: '{}' });
          if (body.models) applyModels(body.models);
          return;
        }
        if (act === 'vocello-clear') {
          await runModelSse('vocello', '/api/models/vocello/clear');
          return;
        }
        if (act.endsWith('-export') && !act.endsWith('-export-go')) {
          togglePathField(engine, 'export', true);
          return;
        }
        if (act.endsWith('-import') && !act.endsWith('-import-go')) {
          togglePathField(engine, 'import', true);
          return;
        }
        if (act.endsWith('-export-go') || act.endsWith('-import-go')) {
          const kind = act.includes('export') ? 'export' : 'import';
          await submitPathAction(engine, kind);
        }
      } catch (e) {
        const hint = e.body?.hint ? `\n${e.body.hint}` : '';
        setEngineError(engine, (e.message || 'failed') + hint);
      } finally {
        btn.disabled = false;
      }
    });
  });
}

wireTtsSettings();

let liveRecording = false;
let liveRecorder = null;
let liveStream = null;
let liveChunks = [];
let liveCloneUrl = '';
let liveTakeUrl = '';
let liveRequestId = 0;
let liveSaveDir = '';

function setLiveError(message) {
  const el = $('liveError');
  if (!el) return;
  if (!message) {
    el.textContent = '';
    el.classList.add('hidden');
    return;
  }
  el.textContent = message;
  el.classList.remove('hidden');
}

function setLiveStatus(text) {
  const el = $('liveStatus');
  if (el) el.textContent = text || '';
}

function syncLiveRecordButton() {
  const btn = $('liveRecordBtn');
  if (!btn) return;
  if (liveRecording) {
    btn.disabled = false;
    btn.textContent = 'Stop';
    btn.classList.add('recording');
    return;
  }
  btn.textContent = 'Record';
  btn.classList.remove('recording');
  btn.disabled = !$('liveVoiceSelect')?.value;
}

function showLiveTranscript(text, { placeholder = true } = {}) {
  const el = $('liveTranscript');
  if (!el) return;
  const line = String(text || '').trim();
  el.textContent = line || (placeholder ? 'Words appear here while you speak.' : '…');
}

async function loadLiveVoices() {
  const sel = $('liveVoiceSelect');
  if (!sel) return;
  const previous = sel.value;
  const data = await api('/api/tts/voices');
  const voices = (data.voices || []).filter((voice) => voice.id && voice.id !== 'none');
  sel.innerHTML = '';
  if (!voices.length) {
    const opt = document.createElement('option');
    opt.value = '';
    opt.textContent = 'No clones yet — import one in Settings';
    sel.appendChild(opt);
    syncLiveRecordButton();
    return;
  }
  for (const voice of voices) {
    const opt = document.createElement('option');
    opt.value = voice.id;
    const bits = [voice.label || voice.id];
    if (!voice.ready) bits.push('missing audio');
    opt.textContent = bits.join(' · ');
    sel.appendChild(opt);
  }
  if (voices.some((voice) => voice.id === previous)) sel.value = previous;
  syncLiveRecordButton();
}

function setLiveView(open) {
  if (!open && liveRecording) {
    liveRecording = false;
    stopLiveCapture();
    syncLiveRecordButton();
    setLiveStatus('');
  }
  document.body.classList.toggle('live-open', open);
  $('liveVoiceBtn')?.setAttribute('aria-pressed', open ? 'true' : 'false');
  $('livePanel')?.classList.toggle('hidden', !open);
  document.querySelector('.app')?.classList.toggle('hidden', open);
  if (!open) return;
  loadLiveVoices().catch((e) => setLiveError(e.message || 'Could not load voice clones'));
}

function stopLiveCapture() {
  if (liveRecorder && liveRecorder.state !== 'inactive') {
    try {
      liveRecorder.stop();
    } catch {
      /* already stopped */
    }
  }
  if (liveStream) {
    for (const track of liveStream.getTracks()) track.stop();
    liveStream = null;
  }
}

function captureRecordingBlob(recorder) {
  return new Promise((resolve) => {
    const mime = recorder?.mimeType || 'audio/webm';
    if (!recorder || recorder.state === 'inactive') {
      resolve(new Blob(liveChunks, { type: mime }));
      return;
    }
    recorder.addEventListener(
      'stop',
      () => resolve(new Blob(liveChunks, { type: mime })),
      { once: true },
    );
    try {
      recorder.stop();
    } catch {
      resolve(new Blob(liveChunks, { type: mime }));
    }
  });
}

async function startLiveRecord() {
  setLiveError('');
  if (!navigator.mediaDevices?.getUserMedia || !window.MediaRecorder) {
    setLiveError('This browser has no microphone recorder.');
    return;
  }
  const voiceId = $('liveVoiceSelect')?.value || '';
  if (!voiceId) {
    setLiveError('Pick a voice clone.');
    return;
  }

  liveRequestId += 1;
  const recordBtn = $('liveRecordBtn');
  if (recordBtn) recordBtn.disabled = true;
  let stream;
  try {
    stream = await navigator.mediaDevices.getUserMedia({ audio: true });
  } catch {
    syncLiveRecordButton();
    setLiveError('Microphone permission is required.');
    return;
  }

  liveChunks = [];
  showLiveTranscript('', { placeholder: false });
  setLiveStatus('Recording');
  liveStream = stream;

  const mime = MediaRecorder.isTypeSupported('audio/webm;codecs=opus')
    ? 'audio/webm;codecs=opus'
    : '';
  liveRecorder = new MediaRecorder(stream, mime ? { mimeType: mime } : undefined);
  liveRecorder.addEventListener('dataavailable', (event) => {
    if (event.data?.size) liveChunks.push(event.data);
  });
  liveRecorder.addEventListener('stop', () => {
    if (!liveChunks.length) return;
    const blob = new Blob(liveChunks, { type: liveRecorder?.mimeType || 'audio/webm' });
    if (liveTakeUrl) URL.revokeObjectURL(liveTakeUrl);
    liveTakeUrl = URL.createObjectURL(blob);
    const take = $('liveTakeAudio');
    if (!take) return;
    take.src = liveTakeUrl;
    take.pause();
  });
  liveRecorder.start();
  liveRecording = true;
  syncLiveRecordButton();
}

async function finishLiveRecord() {
  const voiceId = $('liveVoiceSelect')?.value || '';
  const lang = $('liveLang')?.value || 'zh-HK';
  const recorder = liveRecorder;
  liveRecording = false;
  liveRecorder = null;
  syncLiveRecordButton();
  setLiveStatus('Transcribing on this Mac… allow Speech Recognition if macOS asks.');
  setLiveError('');
  const blob = await captureRecordingBlob(recorder);
  if (liveStream) {
    for (const track of liveStream.getTracks()) track.stop();
    liveStream = null;
  }
  if (blob.size < 400) {
    setLiveStatus('');
    showLiveTranscript('');
    setLiveError('No audio captured. Speak a sentence, then stop.');
    return;
  }
  try {
    const res = await fetch(`/api/live-transcribe?lang=${encodeURIComponent(lang)}`, {
      method: 'POST',
      headers: { 'Content-Type': blob.type || 'application/octet-stream' },
      body: blob,
    });
    const body = await res.json().catch(() => ({}));
    if (!res.ok || !body.text) {
      throw new Error(body.error || 'No words recognized. Speak a sentence, then stop.');
    }
    showLiveTranscript(body.text);
    cloneLiveSentence(body.text, voiceId, lang);
  } catch (e) {
    setLiveStatus('');
    setLiveError(e.message || 'Local transcription failed');
  }
}

async function cloneLiveSentence(text, voiceId, lang) {
  const requestId = ++liveRequestId;
  setLiveStatus('Cloning…');
  setLiveError('');
  try {
    const res = await fetch('/api/live-voice', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        text,
        voiceId,
        lang,
        saveDir: liveSaveDir || '',
        emotion: $('liveEmotion')?.value || '',
      }),
    });
    if (requestId !== liveRequestId) return;
    if (!res.ok) {
      let message = 'Clone failed';
      try {
        const body = await res.json();
        if (body.error) message = body.error;
      } catch {
        /* keep the fallback */
      }
      throw new Error(message);
    }
    const bytes = await res.arrayBuffer();
    if (requestId !== liveRequestId) return;
    if (liveCloneUrl) URL.revokeObjectURL(liveCloneUrl);
    liveCloneUrl = URL.createObjectURL(new Blob([bytes], { type: 'audio/wav' }));
    const player = $('liveCloneAudio');
    const link = $('liveCloneDownload');
    if (player) player.src = liveCloneUrl;
    const savedName = decodeURIComponent(res.headers.get('X-Live-Filename') || '');
    const mp3Name = decodeURIComponent(res.headers.get('X-Live-Mp3') || '');
    if (link) {
      link.href = liveCloneUrl;
      link.download = savedName || 'clone.wav';
      link.classList.remove('hidden');
    }
    const savedNote = mp3Name
      ? `Saved ${savedName}. Add ${mp3Name} in WhatsApp — WAV is not supported there.`
      : savedName
        ? `Saved ${savedName}`
        : '';
    const autoplay = !!$('liveAutoplay')?.checked;
    if (autoplay && player) {
      try {
        await player.play();
        setLiveStatus(savedNote ? `${savedNote} · playing` : 'Playing clone');
      } catch {
        setLiveStatus(savedNote || 'Clone ready');
      }
    } else {
      player?.pause();
      setLiveStatus(savedNote || 'Clone ready');
    }
  } catch (e) {
    if (requestId !== liveRequestId) return;
    setLiveStatus('');
    setLiveError(e.message || 'Clone failed');
  }
}

async function chooseLiveFolder() {
  setLiveError('');
  setLiveStatus('Choose a folder…');
  const data = await api('/api/live-folder', { method: 'POST', body: '{}' });
  if (data.canceled || !data.path) {
    setLiveStatus(liveSaveDir ? '' : 'No folder selected');
    return;
  }
  liveSaveDir = data.path;
  const pathEl = $('liveFolderPath');
  if (pathEl) pathEl.textContent = data.path;
  setLiveStatus('');
}

function wireLiveVoice() {
  $('liveVoiceBtn')?.addEventListener('click', () => {
    const open = $('liveVoiceBtn')?.getAttribute('aria-pressed') !== 'true';
    setLiveView(open);
  });
  $('liveVoiceSelect')?.addEventListener('change', () => syncLiveRecordButton());
  $('liveFolderBtn')?.addEventListener('click', () => {
    chooseLiveFolder().catch((e) => setLiveError(e.message || 'Could not choose a folder'));
  });
  $('liveRecordBtn')?.addEventListener('click', () => {
    if (liveRecording) finishLiveRecord();
    else startLiveRecord().catch((e) => setLiveError(e.message || 'Could not record'));
  });
}

wireLiveVoice();

refreshMeta()
  .then(refreshProjects)
  .then(() => applyRoute())
  .catch((e) => {
    $('version').textContent = e.message;
  });
