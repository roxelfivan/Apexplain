# Apexplain release notes

Chronological history from the first public cut to the current release. For a newest-first machine changelog, see [CHANGELOG.md](CHANGELOG.md).

---

## 0.0.1 — 2026-11-23

**MVP CLI**

- Phase 1–6 path: `script.md` + `scenes.json` → `make` → MP4.
- Kokoro English TTS, agent skill, `examples/leap-years`, golden tests.

---

## 0.0.2 — 2026-11-24

**zh-HK + local UI**

- Traditional Chinese path (OpenCC), CJK fonts, Vocello local TTS (~2.23 GB).
- Local web UI (`apexplain ui`): create/delete projects, Autogenerate, streaming Make logs.
- Local-first runtime; `setup:kokoro` / `setup:vocello`; Kitten/Ming TTS experiments removed.

---

## 0.0.3 — 2026-11-24

**Smarter Autogenerate**

- Topic-sensible outlines (intent + subject beats); Wikipedia for facts when allowed.
- Live Output progress for zh-HK Vocello chunks (parity with English).
- Stronger subject extraction; offline stubs name the topic instead of generic filler.

---

## 0.0.4 — 2026-11-24

**Settings + LLM Autogenerate**

- Gear Settings: Local Gemma or MiniMax; on-demand Kokoro/Vocello download, Save/Load.
- Autogenerate becomes an LLM step (`{ script, scenes }`); `setup:gemma`; `docs/settings.md`.
- Mobile-first UI shell; Wikipedia no longer writes Autogenerate copy.

---

## 0.0.5 — 2026-11-24

**Narration voice + storyboard**

- Settings Narration: Kokoro voice/speed; Vocello brief/seed/delivery.
- Optional `storyboard.md` drives Autogenerate when non-empty.
- Fixed Vocello Voice Design re-rolling a different speaker per chunk.

---

## 0.0.6 — 2026-11-24

**Richer SoftIn visuals**

- Clipart registry; layouts `stat`, `chart`, `timeline`, `quote`, `funnel`; richer steps/cards/flow/compare.
- Scene / `video.json` motion (fade, slide, stagger, draw-on, count-up).
- `targetSeconds` (15–600) budgets Autogenerate length; charts demo example.

---

## 0.0.7 — 2026-11-25

**Optional progress chrome**

- Bottom chapter/progress strip via `"progress": true` + optional `"chapters"`.
- Stronger burned-in captions; chrome off by default.

---

## 0.0.8 — 2026-11-30

**Apehealth UI tone**

- Shared parchment / gold theme (Fraunces + DM Sans) for local UI and video themes; dark via `prefers-color-scheme`.

---

## 0.1.0 — 2026-11-30

**Drama 3 MLX + zh-CN**

- Local Drama 3 MLX 4-bit TTS; project lang `zh-CN` (Mandarin Simplified).
- Engine pickers: en Kokoro\|Drama, zh-HK Vocello\|Drama, zh-CN Drama-only.
- `setup:drama`, optional `drama:serve`, download progress / resume / cancel.
- Replaced NVIDIA Drama + SGLang Omni with the Apple Silicon MLX checkpoint.

---

## 0.1.1 — 2026-12-01

**Twemoji + project photos**

- `"image":"emoji:rocket"` / `"emoji:1f680"` via offline Twemoji cache (`setup:twemoji`).
- Project photos `"image":"assets/…"`, Assets panel, shortcode aliases, NOTICE attribution.

---

## 0.1.2 — 2026-12-01

**Robust emoji lookup + skill craft**

- Twemoji shortcode: exact → aliases → fuzzy → keyword → soft fallback.
- Skill guidance: professional layout, answer-first copy, spoken craft, visual coherence, data honesty.

---

## 0.1.3 — 2026-12-01

**Drama performance markup**

- Script directions `[calm, clear]`, sounds `[sigh]` / `[short pause]`, paired tags `<whisper>` `<emphasis>` ….
- Captions/SRT strip markup; Autogenerate emits Drama craft only when engine is Drama.
- Hardened Autogenerate `image` shapes and ASCII scene-id slugging for CJK headings.

---

## 0.1.4 — 2026-12-01

**Photo-first layouts**

- Layouts `split`, `figure`, `bleed`; vision photo tagging (MiniMax) + `assets/.tags.json`.
- Image↔text overlap QA; motion personality (Corporate / Premium / Playful / Energetic); returning token + reading floor.

---

## 0.1.5 — 2026-12-01

**Chunks + Make voice reuse**

- Built-in 林雪 Drama clone alongside MTR Cantonese.
- Chunks tab: listen / Recreate / Replace; Make reuses on-disk voice by default; Stop cancels Make.
- Autogenerate live model thinking in Output; photo-first safety net for missing images.

---

## 0.1.6 — 2026-12-02

**Drama voice library + crash safety**

- Import custom clones (WAV/MP3/M4A + transcript) under Settings → Voice clone.
- Multi-speaker Drama: `{speaker=id}` / `@id:`; 林雪 + MTR presets; atomic MP4 and voice writes.
- Settings tabs: Autogenerate \| Narration \| Voice clone \| Models; GitHub Actions CI.
- Removed unused Wikipedia fetch path from generate.

---

## 0.1.8 — 2026-12-02

**Export WAV + Speakers tab**

- Toolbar / CLI Export WAV → timeline-accurate `out/script.wav` with in-UI preview.
- Multi-speaker Kokoro + Drama via `speakers` map and Speakers tab; Chunks Speaker column.
- Captions prefix `Label:` for multi-speaker scenes; shared `src/soundtrack.js`.
- Settings Kokoro voice/speed apply unless `video.json` pins voice/speed.

---

## 0.1.9 — 2026-12-04

**Exact Speech**

- Optional `exact-speech.md` (UI tab); Autogenerate from storyboard wording + emotions/pauses.
- Export WAV chooses Exact Speech vs `script.md`; Exact Speech uses `build/voice-exact/` (Make voice untouched).
- Hardened Autogenerate JSON parse / motion blob handling / item `"text"` coercion.

---

## 0.2.0 — 2026-12-07

**Live voice**

- Top-bar booth (no project required): mic → on-device Speech Recognition (zh-HK default) → Drama clone.
- Saves `Voice_first5.wav` + WhatsApp-friendly `.mp3`; local `ApexplainSpeech.app` for TCC.

---

## 0.2.1 — 2026-12-15

**HyperFrames-first render**

- `make` compiles creative HyperFrames (kinetic GSAP + VO + transition SFX) via local Chrome + FFmpeg.
- SoftIn cards opt-in with `"visual":"slides"`; Node engines `>=22.19`; `setup:hyperframes`.
- Speakers casting stamped into Autogenerate; Twemoji SVGs render as `<img>` in HyperFrames.
- UI: Project HyperFrames look; scenes tab labeled Visual beats.

---

## 0.2.2 — 2026-12-15

- Version bump to 0.2.2 (packaging / publish cut).

---

## 0.2.3 — 2026-12-15

**Invent-arc, HyperUI, OpenRouter**

- Empty storyboard: LLM invents the full `##` scene arc from the title (no canned TOC).
- Offline HyperUI (`setup:hyperui`) for Creative free-form HTML.
- OpenRouter LLM provider (default model `openrouter/free`).
- UI tab renamed **Free-form HTML**; Creative Autogenerate prefers `html`+`tweens`.
- Fixed HyperFrames embedding Tailwind’s huge Apple Color Emoji stack (Chrome OTS limit).

---

## 0.2.4 — 2026-12-16

**Motion + palette craft**

- Creative presets / free-form tweens honor `video.motion` / scene motion.
- Autogenerate: theme via pattern classes (no inline color/background hex; no giant inline font-size).
- OpenRouter default model → `openrouter/free`.

---

## 0.2.5 — 2026-12-16

**Lint + motion craft**

- HyperFrames lint on `make` (warn; hard-fail only structural blockers).
- Reading-hold warnings for free-form `"sentence":N` reveals.
- Stronger free-form motion craft guidance (per-sentence entrances, finite flourishes, ease variety).

---

## 0.2.6 — 2026-12-16

**Free-form project photos**

- Harvest `./assets/…` from scene HTML; inject missing `<img>` from scene `"image"` at Assets assign / Make.
- Copy project photos into the HyperFrames composition; Autogenerate asks for both `"image"` and visible `<img class="asset-img">`.

---

## 0.2.7 — 2026-12-17

**Music + Review Free-form HTML**

- **Music** tab — bed under `assets/`, `video.json` `music` (`volume` / `loop` / `duck`); Mix ducks under VO.
- **Review Free-form HTML** — compile/preview every free-form screen; per-scene LLM comments rewrite layout/formatting (copy-preserving).
- Built-in Drama clones: **香港少女**, **嘉岚3.0**, **千早爱音** (plus MTR / 林雪).
- Storyboard `## instruction` block for Autogenerate-only director/casting notes.
- Make asset repair for broken/missing free-form photo refs; creative SFX off by default (`"sfx":true` / `APEXPLAIN_SFX=1`).

---

## 0.2.8 — 2026-12-17

**Layout editor**

- **Review Free-form HTML layout editor** — drag blocks to reposition, +/- to resize.
- **Apply layout** writes CSS `left` / `top` / `font-size` / `width` into `scenes.json` and recompiles the preview.
- LLM Apply comment path unchanged; Make uses the updated HTML.

---

## 0.2.9 — 2026-12-17

**New HTML rearrange**

- Toolbar **New HTML** runs a separate rearrange agent → `new-html.html` (all free-form slides; same words/images; new size/position; `scenes.json` untouched).
- Review preview **Adopt New HTML** writes the rearrange into Free-form HTML (`scenes.json`) and refreshes the preview.
- Layout selection overlay corrected for document zoom / stage scale.

---

## 0.3.0 — 2026-12-18

**Multi-scene layout editor**

- Switch slides without losing layout edits — pending layouts are stashed; **Apply layout** saves every dirty screen in one write.
- Openditor-style corner/edge resize with flex unlock so sizes stick after Apply.
- Dense timeline packing + fitZoom; Twemoji SVG materialize; music path and edit-time overflow fixes.

---

## 0.3.1 — 2026-12-18

**Shared HyperFrames/LLM plumbing**

- Drop unused HyperFrames spike, canvas JPEG encoder, and canvas caption drawer.
- Skip SoftIn layout QA for free-form HTML scenes; share compile preamble and Review/New HTML prompt helpers.
- Drama voice APIs and `llmMaxOutputTokens` live in dedicated modules.

---

## 0.3.2 — 2026-12-18

**Native HyperFrames + PPT layout pass**

- Make writes native `compositions/<id>.html` + `index.native.html` beside the flattened capture index; clip contract (no `autoAlpha` on `.clip`); Autogenerate teaches the HyperFrames work loop while **`script.md` stays the VO source**.
- **Apply layout** keeps the DOM — only size/position(/color) styles merge in; absolute bake stops flex/GSAP jumps on reload.
- **New HTML** is a PPT move/resize pass (same words/images); viewer rebuilds from `new-html-scenes.json`; absolute slides skip density packing.

---

## 0.3.3 — 2026-12-19

**Offline registry + safer Apply bake**

- Vendored HyperFrames registry pack: scene transitions, caption skins, lower-thirds, and chart snippets — configure in `video.json`; docs via `apexplain docs registry`. Free and local (no Studio credits).
- **Apply layout** freezes flex/grid siblings and only absolute-bakes moved/resized nodes, so card rows stay intact after drag.

---

## 0.3.4 — 2026-12-19

**Master catalog Autogenerate + New HTML pack**

- Autogenerate injects a live Master skill catalog (Speakers confinement, patterns, registry) and Creative runs always write `registry` into `video.json` with local defaults.
- **New HTML** recomputes a packed PPT layout; **Adopt New HTML** restores dropped images so a good layout can land in `scenes.json`.

---

## 0.3.5 — 2026-12-19

**video.json tab + captionStyle**

- UI **video.json** tab holds project settings, SoftIn/chrome, subtitle look with a live Preview, and the raw file. Make saves and uses the latest values.
- Optional **`captionStyle`** overrides burned-in caption colour, font, size, and align; explicit captions-off wins; Autogenerate keeps existing caption choices.

---

## 0.3.6 — 2026-12-19

**Free-form clipping fixes**

- Scene rows and cards no longer clip their own text — only the stage clips, so a packed or edited headline is not sliced in half on Make.
- Absolute boxes are clamped inside their containing block / safe area, and **New HTML** packs rows to their authored content height.

---

## 0.3.7 — 2026-12-19

**Quote unclip + stable layout edits**

- Packed quote boxes no longer slice stacked lines on Make; **New HTML** leaves quote overflow visible.
- Review move / resize / +/- freezes sibling objects so only the selected box changes.

---

## 0.3.8 — 2026-12-20

**New HTML preview modal**

- The PPT layout pass now opens inside the UI preview modal with a scene list, instead of a separate browser tab.
- The viewer scrolls to the requested slide and highlights it.
