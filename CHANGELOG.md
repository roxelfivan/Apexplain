# Changelog

Newest first. For a narrative history from oldest → newest, see [RELEASE_NOTES.md](RELEASE_NOTES.md).

## Unreleased

## 0.3.8 — 2026-12-20

### Added
- **New HTML preview in a modal** — the PPT layout opens inside the UI preview modal (with a scene list) instead of a new browser tab.
- New HTML viewer accepts an `apexplain-scene` postMessage so the modal can jump to a slide and highlight it.

### Changed
- Version bump to 0.3.8.

## 0.3.7 — 2026-12-19

### Fixed
- **Quote text no longer clips stacked lines.** `.quote-text` / `.quote-attr` stay `overflow: visible` on Make, so a packed 100px quote box no longer slices the second line in half.
- **New HTML** no longer forces `overflow: hidden` on quote blocks.
- **Review layout editor** freezes every sibling before a move, corner resize, or +/- step (block containers included), so untouched objects do not jump. Font +/- drops the stale fixed height so the box grows with the type size.

### Changed
- Version bump to 0.3.7.

## 0.3.6 — 2026-12-19

### Fixed
- **Make video no longer hides scene text.** Free-form rows/panels (`.split`, `.card-row`, `.flow-row`, `.gap-row`, `.step-col`, `.panel`, `.card`) no longer clip their own content — only the stage clips. A packed or layout-edited row with a stale fixed height used to slice the headline in half (the Review preview looked fine because edit mode forces `overflow: visible`).
- Absolute free-form boxes are clamped to their containing block / safe area, so a line that ran past the stage edge is no longer cut off on the right.
- **New HTML PPT pack** sizes `.split` / `.card-row` / `.gap-row` / `.step-col` / `.panel` rows from their authored content height instead of a fixed guess (208px for `.split`), and no longer forces `overflow: hidden` on rows.

### Changed
- Version bump to 0.3.6.

## 0.3.5 — 2026-12-19

### Added
- UI **video.json** tab merges Project, subtitle, and raw-file editing. Caption burn, skin, colour, font, size, align, and background live there with a live Preview. **Make video** saves and uses the latest values via `video.json` `captions` / `captionSkin` / `captionStyle`.
- Optional `video.json` **`captionStyle`** `{ color, font, weight, italic, size, align, background, backgroundColor }` — Make applies overrides after the caption skin.

### Fixed
- Explicit `captions: false` / `off` wins over 9:16 auto-burn and non-pill skins.
- Autogenerate keeps existing `video.json` `captionSkin` and captions-off choices.

### Changed
- Version bump to 0.3.5.

## 0.3.4 — 2026-12-19

### Added
- **Master skill catalog** injected into Autogenerate (after LENGTH, before skill craft): Speakers-tab confinement, free-form pattern ids / SoftIn layouts, registry overlays·transitions·caption skins·charts, and craft rules. Docs: `apexplain docs catalog`.
- Creative Autogenerate **requires** `registry` in the JSON (`transition` + `captionSkin` + `overlays`) and merges it into `video.json`. Defaults when the model omits fields: `dissolve`, kinetic (karaoke on 9:16), one open lower-third (`lt-clean-bar`, or `lt-bold-block` when dialogue). SoftIn may omit registry.

### Changed
- Autogenerate prompt order is LENGTH → Master catalog → skill craft → output contract. Speakers casting is confined to Speakers-tab ids (no invented ids; every listed id ≥1 turn).
- **New HTML** strips stale layout styles from the prompt, packs overlapping blocks into non-overlapping absolute PPT boxes (fill the upper 70–80% of the safe area; leave the subtitle band empty), and rebuilds clipped nested flow/grid rows.
- Version bump to 0.3.4.

### Fixed
- **Adopt New HTML** restores missing `<img src>` from `scene.image` and puts back dropped `<img>` tags from live Free-form HTML, so a good New HTML layout can write into `scenes.json`.
- Review HTML rewrite keeps the original scene when an `<img src>` is dropped (empty harvest used to slip through).
- Absolute-placed free-form children drop inherited margin so PPT-baked boxes stay put.

## 0.3.3 — 2026-12-19

### Added
- **Offline HyperFrames registry** under `templates/registry/` (Apache-2.0): transitions (`dissolve` / `blur` / `zoom`), caption skins (`pill` / `kinetic` / `editorial` / `karaoke`), lower-third overlays (`lt-clean-bar` / `lt-bold-block`), and chart HTML snippets — wired via `video.json` `transition` / `captionSkin` / `overlays`.
- `apexplain docs registry` topic; skill + compile hooks so Make stays local (no Studio / live catalog).

### Fixed
- Review **Apply layout**: freeze flex/grid peers before absolute bake; only bake nodes that were actually moved/resized (ignore authored `left:auto` / `width:100%`) so sibling cards do not vanish or leave empty overflow ghosts.

### Changed
- Version bump to 0.3.3.

## 0.3.2 — 2026-12-18

### Added
- Native HyperFrames compile artifacts under `build/hyperframes/`: `compositions/<id>.html` + `index.native.html` (clip hosts, scene-local timelines). Flattened `index.html` remains the Make/preview capture entry.
- Autogenerate / skill: HyperFrames work loop, explainer craft, optional FAMILIAR→CLOSE spine when no storyboard. **`script.md` stays the editable VO/clone source.**
- **Apply layout** merges only size/position(/color) inline styles onto the existing free-form tree (structure + authored layout CSS preserved); absolute bake so Apply → reload matches the editor.
- **New HTML** PPT layout pass — move/resize existing words & images only (readable type); viewer rebuilds from `new-html-scenes.json` with image undistort.

### Changed
- Flattened GSAP no longer tweens `autoAlpha` on `.clip` (HF contract); clip show/hide is CSS visibility for the UI iframe.
- Density / fitZoom packing skips absolute-placed (PPT-baked) free-form slides so Make does not fight Apply layout.
- Version bump to 0.3.2.

## 0.3.1 — 2026-12-18

### Removed
- Unused HyperFrames spike (`scripts/hf_spike_render.mjs`), canvas JPEG `frameEncoder`, canvas `drawCaption`, and unused helper exports (`errors.fail`, `packageUrl`, Vocello wrappers, Gemma test reset, Twemoji cache reset, unused Drama/LLM constants).

### Changed
- Canvas layout QA and CLI `preview` skip free-form HTML scenes; SoftIn slides still get geometric checks and still PNGs.
- Shared HyperFrames compile preamble (GSAP/assets/chrome) and a single Chrome-for-Testing build id.
- Review / New HTML share prompt payload helpers; img `src` harvest lives in `assets.js`.
- Drama voice APIs are imported from `tts/drama-voices.js` / `tts/config.js` (no re-export from `drama.js`).
- `llmMaxOutputTokens` moved to `src/llm/tokens.js` so Review/New HTML do not load all of Autogenerate.
- Version bump to 0.3.1.

## 0.3.0 — 2026-12-18

### Added
- **Multi-scene Apply layout** — edits on every dirty screen are stashed when switching slides; **Apply layout** writes them all in one `scenes.json` save + recompile.
- Openditor-style resize handles (nw/ne/sw/se/e) with flex unlock so width/height survive Apply.
- Packed/compact timeline density + fitZoom to reduce free-form overflow.
- Twemoji hex SVG materialize into `assets/` on Make / Apply when HTML references them.

### Fixed
- Apply layout no longer discards unsaved edits on other slides.
- Apply layout keeping resized boxes (persist `flex: 0 0 auto` with width/height).
- Music path resolution; cream/overflow clipping while editing; compile-injected emoji `<img>` allowed on Apply.

### Changed
- Version bump to 0.3.0.

## 0.2.9 — 2026-12-17

### Added
- **New HTML** — separate rearrange agent writes `new-html.html` / `new-html-scenes.json` (same words & images, new size/position; leaves `scenes.json` alone until **Adopt New HTML** in the Review preview).

### Changed
- Review Free-form HTML layout overlay accounts for document zoom / stage scale (Openditor-style selection hit targets).
- Version bump to 0.2.9.

## 0.2.8 — 2026-12-17

### Added
- **Review Free-form HTML layout editor** — drag blocks to reposition, +/- to resize; **Apply layout** writes CSS `left`/`top`/`font-size`/`width` into `scenes.json` and recompiles the preview (LLM Apply comment unchanged).

### Changed
- Version bump to 0.2.8.

## 0.2.7 — 2026-12-17

### Added
- **Music** tab — upload bed audio under `assets/`, set `video.json` `music` (`volume` / `loop` / `duck`), Mix ducks under VO on Make.
- **Review Free-form HTML** — compile/preview every free-form screen; per-scene comments rewrite layout/formatting into `scenes.json` (copy-preserving).
- Built-in Drama Fish clones: **香港少女**, **嘉岚3.0**, **千早爱音** (plus existing MTR / 林雪).
- Storyboard `## instruction` block (director/casting notes for Autogenerate only — never scenes).
- Make asset repair for broken/missing free-form photo refs; script markdown repair helpers.

### Changed
- Creative pop/whoosh SFX off by default (`"sfx":true` or `APEXPLAIN_SFX=1` to enable).
- Version bump to 0.2.7.

## 0.2.6 — 2026-12-16

### Added
- **Free-form project photos** — harvest `./assets/…` from scene `html`, inject missing `<img>` from scene `"image"` at Assets assign / Make compile, and copy those files into the HyperFrames composition.

### Changed
- Creative Autogenerate asset guidance asks for both `"image"` and a visible `<img class="asset-img" …>` (Make still injects if image-only).
- Version bump to 0.2.6.

## 0.2.5 — 2026-12-16

### Added
- **HyperFrames lint** on `make` — runs `@hyperframes/lint` after compile; warnings are logged, hard-fail only for structural blockers (`missing_timeline_registry`, `gsap_infinite_repeat`).
- **Reading-hold warnings** for free-form `"sentence":N` reveals (CJK/English unit floor) during creative compile.

### Changed
- Creative Autogenerate / skill guidance: stronger free-form motion craft (per-sentence entrances, finite flourishes, title hold, ease variety, no slideshow-tell).
- Version bump to 0.2.5.

## 0.2.4 — 2026-12-16

### Changed
- **Motion settings** — creative presets and free-form tweens honor `video.motion` / scene motion (`fade`, `slidePx`, `stagger`) instead of hardcoded timings.
- Creative Autogenerate guidance: theme palette via pattern classes only (no inline color/background hex; no giant inline `font-size`).
- OpenRouter default model → `openrouter/free`.
- Version bump to 0.2.4.

## 0.2.3 — 2026-12-15

### Added
- **Invent-arc Autogenerate** — empty storyboard skips the canned TOC (`值得記住` / `常見誤解`); the LLM invents the full `##` scene arc from the title, then outline is derived from the script.
- **Offline HyperUI** — `npm run setup:hyperui` / `apexplain setup hyperui` caches examples + Tailwind utilities for Creative free-form HTML (`apexplain docs hyperui`).
- **OpenRouter** — Settings → LLM provider OpenRouter (OpenAI-compatible `https://openrouter.ai/api/v1`); env `APEXPLAIN_OPENROUTER_API_KEY` / `OPENROUTER_API_KEY`.

### Changed
- UI **Free-form HTML** tab (was Visual beats); Creative Autogenerate prompts lean toward `html`+`tweens` (SoftIn layouts only when slides opted in).
- Version bump to 0.2.3.

### Fixed
- HyperFrames no longer embeds Tailwind’s default **Apple Color Emoji** stack (~183 MB) from HyperUI utilities CSS (Chrome OTS rejects web fonts over 128 MB).

## 0.2.2 — 2026-12-15

### Changed
- Version bump to 0.2.2.

## 0.2.1 — 2026-12-15

### Fixed
- **Speakers casting** — Autogenerate always treats Speakers-tab ids as required cast; after the LLM draft, a deterministic stamp ensures `script.md` / Exact Speech include `## scene {speaker=id}` or `@id:` for every Speakers id. Make/voice refuse scripts that omit Speakers-tab ids or invent extras when Drama/Kokoro voice maps are set.
- **TTS engine** — when Speakers map Drama/Kokoro clones, make prefers that engine over Vocello so per-speaker voices are honored.
- **Twemoji in HyperFrames** — `emoji:1f389`-style refs copy local Twemoji SVGs into the composition and render as `<img>` (no more hex/shortcode text on screen).

### Changed
- **HyperFrames-first motion** — creative compile fires denser leap-creative-style GSAP (reveal + pulse + kick per sentence/item); Autogenerate prioritizes Visual beats / animatable points before script/voice.
- **Video render engine** — `make` compiles a **creative HyperFrames** composition (kinetic GSAP from scene content + narration + bundled transition SFX) and captures MP4 via `@hyperframes/producer` (local Chrome + FFmpeg), then muxes the soundtrack. Opt into SoftIn cards with `"visual":"slides"`. Canvas (`@napi-rs/canvas`) remains for layout QA and `preview` stills.
- **UI** — Project tab **HyperFrames look** (creative / slides); scenes tab labeled **Visual beats**.
- **Node** engines bump to `>=22.19.0` (HyperFrames requirement).
- One-time `npm run setup:hyperframes` / `apexplain setup hyperframes` downloads Chrome for Testing; compositions vendor GSAP locally (no CDN). Env: `APEXPLAIN_CHROME`, `APEXPLAIN_HYPERFRAMES=mock` (tests).
- Starter `script.md` templates include Speakers cast markup for host/guest.

## 0.2.0 — 2026-12-07

### Added
- **Live voice** — top-bar view (no project required). Record one sentence on the Mac mic; on-device Speech Recognition (`zh-HK` Cantonese by default) then Drama clone synthesis. Autoplay toggle, Traditional Chinese emotion presets, folder picker that saves `Voice_first5.wav` plus a WhatsApp-friendly `.mp3`.
- Local speech helper app bundle (`ApexplainSpeech.app`) so macOS TCC can grant Speech Recognition without a network STT service.

### Changed
- Docs / version bump to 0.2.0.

## 0.1.9 — 2026-12-04

### Added
- **Exact Speech** — optional `exact-speech.md` (UI tab next to scenes.json, same format as `script.md`). Autogenerate fills it from storyboard wording plus pauses/emotions. **Export WAV** asks Exact Speech vs `script.md` (CLI: `--exact-speech`); Exact Speech synthesizes into `build/voice-exact/` so Make’s `build/voice/` is untouched. Make video still uses `script.md` only.

### Fixed
- Autogenerate JSON parse no longer treats nested motion `{ fade, slidePx, stagger }` as the root payload; clearer truncation errors.
- Drop misplaced `scenes.motion` blobs and prune scene keys not present in `script.md` before validate.
- Coerce item/compare `label`/`title`/`content` into required `"text"`.
- Larger LLM max-token budget when storyboard Exact Speech is active; retry asks for JSON only (no `<think>` tags) and requires item `"text"`.
- Soundtrack / Export WAV honor `voiceSubdir` so Exact Speech reads `build/voice-exact/`.

### Changed
- Docs: README, `docs/settings.md`, SKILL.md, CLI help cover Exact Speech + Export WAV choice.

## 0.1.8 — 2026-12-02

### Added
- **Export WAV** — toolbar button + `apexplain export <dir> --wav` builds a timeline-accurate `out/script.wav` (same soundtrack as the MP4). Synthesizes voice automatically when missing. Live status streams to Output; in-window audio player under the log (same shell as the video player) with Download link. `GET /api/projects/:name/script.wav` supports inline preview or `?download=1` attachment.
- **Multi-speaker (Kokoro + Drama)** — optional `video.json` `speakers` map (`id` → `{ label, kokoro, drama }`); dedicated **Speakers** tab (next to script.md) with Drama clone + Kokoro selects; Chunks **Speaker** column + engine-aware Recreate override; per-chunk voice resolution in TTS.
- Captions / SRT prefix `Label: text` when a scene has ≥2 speakers.
- Autogenerate multi-speaker guidance: Speakers tab is the full cast (all ids, roughly even turns) when the storyboard asks for dialogue. Vocello remains single-voice (speaker ids noted on dry-run).
- Starter templates ship sample `speakers` (host/guest) and MULTI-SPEAKER storyboard variants (en / zh-HK / zh-CN).

### Fixed
- Settings Kokoro voice/speed now apply unless `video.json` **explicitly** sets `voice` / `speed` (templates no longer pin a dead default).
- `@id:` line overrides clear at paragraph boundaries so scene `{speaker=}` resumes (docs said “single line”).
- Expanded Kokoro voice list to the 28 English voices kokoro-js exposes.
- Autogenerate no longer wipes Speakers edits (save + send speakers map; restore after generate).
- Hardened LLM JSON parse (alternate `script` keys, prefer explainer payload over echoed outline; clearer retry).

### Changed
- Soundtrack builder lives in `src/soundtrack.js` (shared by render + audio export); export uses proper resampling.
- Docs: README, `docs/settings.md`, SKILL.md, CLI help, and overview cover Export WAV + Speakers casting.

## 0.1.6 — 2026-12-02

### Added
- **Drama voice library** — import custom clones (WAV/MP3/M4A + exact transcript + label) from Settings → **Voice clone**; cached under `~/.cache/apexplain/voices/<slug>/` (mono 44.1 kHz) with preview, rename, and delete. Limits: ≤12 imported voices, ≤25 MB reference audio, ~2–30 s clips preferred (60 s hard cap). Voice ids are validated slugs (`a-z`, `0-9`, hyphen) and reserved ids (`none`, `custom`, `mtr-cantonese`, `lam-suet`) are rejected.
- New `GET`/`POST /api/tts/voices` endpoints; `tts.json` now stores `drama.voices` (imports) alongside `drama.voice` (active id). Importing never overwrites the library map unless the client explicitly sends one.
- **Multi-speaker Drama videos** — `## scene-id {speaker=expert}` sets the scene default and `@expert: line` overrides a single line (stripped from captions). Chunks carry `speakerId`, which feeds the speech hash, so switching speakers invalidates the voice cache.
- **林雪** (`lam-suet`) Drama clone preset alongside **MTR Cantonese**, both cached under `~/.cache/apexplain/voices/<id>/`.
- Chunks tab **Recreate** can now pick a library voice for a single take; **Replace** keeps `speakerId`.
- `test/render-atomic.test.js` — regression coverage for atomic publish and voice-cache integrity.
- `test/drama-voices.test.js` — coverage for voice slugs, library limits, and reference-audio validation.
- GitHub Actions CI (syntax check + `npm test` + package sanity).

### Fixed
- **Crash safety:** `out/video.mp4` is now muxed to a temp file and renamed, so an interrupted render (UI **Stop**, Ctrl+C) no longer truncates the previous good MP4 to a 48-byte stub.
- **Crash safety:** voice WAV/JSON writes are atomic (temp file + rename), and a truncated WAV is detected on read and re-synthesized instead of being trusted as a cache hit.
- Corrupt voice files now raise a typed error (`code: bad_wav`) with a hint instead of a bare `RangeError`.
- `src/ui/server.js`: removed a duplicate `DRAMA_LANGUAGES` import that broke the module at load time.

### Changed
- Single source of truth for TTS engine metadata (`engineMetaFor`), narration voice (`resolveNarrationVoice`), playback speed (`resolveNarrationSpeed`), the layout allowlist (`LAYOUTS` in `scenes.js`), project slugs (`asciiSlug`, new `src/slug.js`), directory sizing (`dirSizeBytes`), and language defaults (`defaultVoiceForLang`).
- `speechHash` now resolves the engine through `resolveTtsEngine` instead of a hard-coded language fallback; the Drama `dtype` label is unified to `mlx-4bit`.
- Drama TTS synthesis pipeline concurrency raised from 4 to 5.
- Settings is now tabbed: **Autogenerate** | **Narration** | **Voice clone** | **Models**.

### Removed
- The unused Wikipedia fetch/parse pipeline in `generate.js` (Autogenerate copy comes from the Settings LLM; `APEXPLAIN_ALLOW_NET` was already dead).
- Deprecated `probeSglOmni` / `whichSglOmni` / the `sglOmni` alias in the models snapshot.

### Docs
- Documented `APEXPLAIN_TTS_DTYPE`, `APEXPLAIN_FFMPEG`, `APEXPLAIN_CONFIG`, `APEXPLAIN_VIDEOS`, `APEXPLAIN_FONT`, `APEXPLAIN_OFFLINE`, `APEXPLAIN_DRAMA_REFERENCE_ID`, and the `MINIMAX_API_KEY` alias.
- Corrected the voice-cache wording in `docs/settings.md` (changing a voice updates the hash but Make still reuses on-disk audio unless `--force`).
- Listed the `--estimate`, `--dry-run`, `--force`, and `--json` flags in the README.

## 0.1.5 — 2026-12-01

### Added
- Drama voice clone built-in **林雪** (`lam-suet`, Fish `a9237c8735574944a617e372b0edd61e`) alongside **MTR Cantonese** in the Voice clone dropdown
- **Chunks** tab: list TTS takes per scene, listen, **Recreate** (new take; optional Drama language + emotion), and **Replace** (new take and/or edit spoken text synced into `script.md`)
- Make **voice reuse** by default (keep on-disk / cache hits); UI modal to reuse vs recreate-all (`--force`); **Stop** cancels in-flight Make
- Autogenerate **live model thinking** in the Output pane (MiniMax / tagged reasoning stream)
- Photo-first safety net: `split` / `figure` / `bleed` missing `"image"` get `emoji:camera` on normalize, finalize, and Save so Make no longer fails `requireImage`

### Changed
- Drama recreate path accepts language override + emotion presets; Make/ffmpeg/render honor abort signals more cleanly
- Assets upload / emoji browser polish in the local UI (aligned Upload Photo, collapsible emoji picker)

## 0.1.4 — 2026-12-01

### Added
- Photo-first layouts: **`split`** (photo left / text right), **`figure`** (large photo above claim), **`bleed`** (near full-frame photo + overlay; rare open/close)
- Autogenerate **vision photo tagging** (MiniMax) + LLM/heuristic slot matching via `assets/.tags.json`; unused photos fill empty slots before Twemoji
- Layout QA: make-time **image↔text overlap** check (`image_text_overlap`); bleed heroes may opt out of safe/overlap rules
- Slide formulation in the agent skill: one **motion personality** per video (Corporate / Premium / Playful / Energetic) mapped onto existing `fade` / `slidePx` / `stagger` / `drawOn` only; **stage the slide** (hero claim first; ⅓ in motion when lists are not sentence-cued)
- **Returning token** (same clipart or emoji on open + a middle + close) and an on-screen **reading floor** (`max(0.7s, 0.3s × words)`); Autogenerate system prompt + post-generate checklist

### Changed
- Asset photos render **larger** across existing layouts (`title` / `stat` / `quote` / `cards` / `steps` / `compare`) with **fit-to-remaining** so enlarged photos never cover copy
- Autogenerate layout hints prefer `split` → `figure` → `bleed` for photo-friendly beats; skill + docs list the new layouts

## 0.1.3 — 2026-12-01

### Added
- **Drama 3 performance markup** in `script.md`: line directions (`[calm, clear]`), sounds (`[sigh]` / `[short pause]`), and paired tags (`<whisper>` `<emphasis>` …); captions/SRT strip markup; timeline `[pause]` stays Apexplain silence
- Autogenerate emits light Drama craft only when the resolved TTS engine is Drama (skill + settings docs)

### Fixed
- Coerce common Autogenerate `image` shapes (`:shortcode:`, bare slugs, hyphenated names, Unicode emoji, `twemoji:` / bare `photo.jpg`) so Make no longer fails with `asset_path`; hopeless values are dropped at the LLM boundary for emoji post-assign
- ASCII-only scene id slugging for CJK Autogenerate headings (avoids invalid `##` ids)

## 0.1.2 — 2026-12-01

### Added
- Robust Twemoji shortcode lookup: exact slug → aliases → fuzzy `slug_*` / `*_slug` → keyword → soft fallback, so Autogenerate inventions (e.g. `straw`, `wind`, `thinking`, `sos`) no longer fail Make when Twemoji is installed
- Story/material aliases (`straw`/`hay` → sheaf of rice, `stick` → wood, `wind` → wind face, …)
- Skill **Professional layout**, **Answer-first copy**, **Spoken craft**, **Visual coherence**, **Data honesty**, beat recipes, and Motion↔speech guidance for Autogenerate

### Changed
- Autogenerate system prompt enforces claim-style list lines, cover minimalism, one metaphor family, no invented numbers, and no stacked icon+clipart+image on the same point
- Chrome guidance: prefer a 3-act progress strip on longer explainers with claim-style chapter labels

## 0.1.1 — 2026-12-01

### Added
- **Twemoji** SVG art for scenes: `"image":"emoji:rocket"` or `"image":"emoji:1f680"` (offline cache via `npm run setup:twemoji` / UI **Setup Twemoji**, ~8 MB under `~/.cache/apexplain/twemoji`)
- Project photos via `"image":"assets/name.jpg"` plus an Assets panel in the local UI
- Common **GitHub/Slack shortcode aliases** (e.g. `dart`, `iphone`, `mega`, `checkered_flag`, `champagne`) so Autogenerate names resolve even when CLDR slugs differ
- `NOTICE` attribution for Twemoji (CC-BY 4.0)

### Changed
- Autogenerate skill guidance expects `"image":"emoji:…"` on every visual point; post-assign fills gaps when Twemoji is installed
- Doctor reports Twemoji cache status; `apexplain setup twemoji` installs the SVG pack

## 0.1.0 — 2026-11-30

### Added
- **Drama 3 MLX 4-bit** local TTS ([mlx-community/fish-audio-drama-3-4bit](https://huggingface.co/mlx-community/fish-audio-drama-3-4bit)): download / Save / Load / Clear; Make runs **mlx-audio in-process** on Apple Silicon
- Project lang **`zh-CN`** (Mandarin Simplified) with starter template; Settings engine pickers (`en`: Kokoro|Drama, `zh-HK`: Vocello|Drama, `zh-CN`: Drama)
- `npm run setup:drama`, optional `npm run drama:serve` (MLX HTTP helper), and Settings **Start / Stop local server**
- Drama download **progress bar + pace/ETA**, plus **Continue** / **Cancel** that resume Hugging Face `.incomplete` shards

### Changed
- `tts.json` gains `engines` + `drama.baseUrl` / `drama.language` / **`drama.voice`** (MTR Cantonese local clone); doctor checks Drama weights + mlx-audio (HTTP server optional)
- Replaced NVIDIA `fishaudio/drama-3-int4` + SGLang Omni with the Apple Silicon MLX checkpoint
- Docs/README/skill cover Drama MLX setup, optional `drama:serve`, and MTR Cantonese local clone

## 0.0.8 — 2026-11-30

### Changed
- Local UI and video themes share the **Apehealth** tone: parchment cream, gold accent, Fraunces + DM Sans, large rounded cards, and `prefers-color-scheme` dark

## 0.0.7 — 2026-11-25

### Added
- **Phase 3 chrome**: opt-in bottom chapter/progress strip — `video.json` → `"progress": true` plus optional `"chapters": [...]` (labels fall back to `storyboard.md` `##` headings)
- Project UI: **Progress strip** checkbox + **Chapters** field next to Target length
- Stronger burned-in captions: rounded scrim, hairline edge, soft shadow; captions lift above the chrome strip
- Track the visual richness phase plan in-repo (`.cursor/plans/`)

### Changed
- Chrome stays **off by default** — it is structure, not content

## 0.0.6 — 2026-11-24

### Added
- **Clipart** registry for mechanism glyphs (`db`, `funnel`, `nodes`, `stack`, …) alongside Lucide `icon` accents
- **Layouts**: `stat`, `chart` (bar/line/pie), `timeline`, `quote`, `funnel` — plus richer `steps` / `cards` / `flow` / `compare`
- **Motion** on scenes and `video.json`: SoftIn fade/slide, stagger, draw-on, count-up (`src/motion.js`)
- **`targetSeconds`** (15–600) in templates, Project UI, CLI `--target-seconds`, and Autogenerate length budgeting
- Autogenerate scales middle-beat count and per-beat `minSentences` / `minWords` from target length; skill-driven system prompt
- Charts demo example (`examples/charts-demo`)

### Changed
- Autogenerate picks layout by beat content (`layoutHints` + skill decision table), not cards-by-default / round-robin
- Local Gemma / MiniMax output token budgets scale with `targetSeconds` so longer scripts are not truncated
- Project **Target length** box is the Autogenerate source of truth (carried from Create into the Project tab)
- Lucide icon allowlist expanded (~200 names) with aliases for common model synonyms (`train`→`train-front`, `route`, travel/food/money icons, …)
- Dense item layouts: strip per-item clipart when lists are long; flow/timeline shrink or stack to stay in the safe area
- Skill + docs: size speech to `targetSeconds`, always emit per-scene `motion`, prefer clipart for mechanisms

### Fixed
- Stale `"targetSeconds": "{{targetSeconds}}"` leftovers leaving the Target length field empty
- Make failures on unknown Autogenerate icons (e.g. `route`) and overflow from dense flow/timeline scenes with item clipart

## 0.0.5 — 2026-11-24

### Added
- Settings **Narration voice**: Kokoro voice/speed (en) and Vocello Voice Design brief/seed/delivery/language (zh-HK) in `~/.config/apexplain/tts.json`
- Optional **storyboard.md** project tab — Autogenerate uses it as the outline base when non-empty
- Starter templates ship `storyboard.md` (en + zh-HK)

### Changed
- zh-HK Vocello uses a fixed design **seed** (and shared warm-engine batch) so chunks keep one voice; default brief locks Cantonese
- Autogenerate JSON parsing strips model reasoning tags and picks the best `{ script, scenes }` object from noisy replies
- Docs / skill / README cover Narration voice env overrides and storyboard-driven Autogenerate

### Fixed
- Vocello Voice Design no longer re-rolls a different speaker per chunk when seed/brief stay constant

## 0.0.4 — 2026-11-24

### Added
- UI **Settings** (gear): **Local Gemma** or **MiniMax** for Autogenerate, plus on-demand **Kokoro** / **Vocello** TTS download, Save to Disk, Load from a local copy
- [docs/settings.md](docs/settings.md) — LLM + TTS weights are **not** in git; clone stays small
- Autogenerate is an LLM step: Gemma on-device or MiniMax Chat Completions; JSON `{ script, scenes }` validated against Apexplain schema
- `npm run setup:gemma`; settings file `~/.config/apexplain/llm.json` (0600)

### Changed
- Local web UI is mobile-first: project drawer, sticky Make/Save bar, larger tap targets, visible focus, and Settings as a phone sheet
- Autogenerate no longer writes scripts from Wikipedia (outline intent is unchanged; copy comes from the Settings LLM)
- `APEXPLAIN_LLM=mock` keeps stub Autogenerate for tests
- README / skill: English vs zh-HK TTS installs are independent; `video.json` tab labeled Project

## 0.0.3 — 2026-11-24

### Added
- Topic-sensible **Autogenerate** outlines (intent + subject beats); Wikipedia supplies facts, not TOC scene titles
- Live Output progress for **zh-HK**: one line per Vocello chunk (async spawn + SSE flush), matching English

### Changed
- Autogenerate may use Wikipedia by default for on-topic copy (`APEXPLAIN_OFFLINE=1` forces stubs); make/TTS stay local
- Stronger English/Chinese subject extraction and page relevance (avoids off-topic wiki hits)
- Offline stubs name the subject instead of generic filler

### Fixed
- English Autogenerate scripts that felt “standard” (Etymology/Taxonomy) instead of explainer-shaped
- Chinese make Output buffering until a whole scene finished

## 0.0.2 — 2026-11-24

### Added
- **zh-HK** language path: Traditional Chinese (OpenCC cn→hk), CJK fonts, starter template
- **Vocello** local TTS for zh-HK (Voice Design + Cantonese brief; external Mac CLI, ~2.23 GB model)
- **Local web UI** (`apexplain ui`) with project create/delete, Autogenerate, live Output status, streaming make logs
- Topic-shaped **Autogenerate** (intent + outline; Wikipedia optional via `APEXPLAIN_ALLOW_NET=1`)
- `npm run setup:kokoro` / `npm run setup:vocello`, `requirements.txt`, expanded README (deps, install, local-first)

### Changed
- Runtime is **local-first**: no Hugging Face or Wikipedia unless opted in (`APEXPLAIN_ALLOW_HF` / `APEXPLAIN_ALLOW_NET`)
- Doctor reports local policy + Vocello / CJK readiness
- Skill + docs updated for EN/zh-HK and model sizes (~88 MB Kokoro, ~2.23 GB Vocello)

### Removed
- Kitten / Ming TTS experiments and Python TTS dependency path

## 0.0.1 — 2026-11-23

- Phase 1–6 MVP CLI: `script.md` + `scenes.json` → `make` → MP4
- Kokoro English TTS, skill, leap-years example, golden tests
