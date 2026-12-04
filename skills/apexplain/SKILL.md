---
name: apexplain
description: Make a short narrated explainer MP4 from script.md + scenes.json with one make command.
---

# Apexplain

Use when the user wants a short explainer video. Prefer this over a full studio.

## Commands

```bash
npx --yes apexplain init videos/<name> --title "..." --lang en|zh-HK|zh-CN --size 16:9
# edit script.md + scenes.json
npx --yes apexplain make videos/<name> --dry-run
npx --yes apexplain make videos/<name>
# optional local UI (no CLI typing)
npx --yes apexplain ui --port 3847
```

In a checkout: `node bin/apexplain.js …`.

## Language

- `video.json` → `"lang": "en"` (default), `"zh-HK"`, or `"zh-CN"`
- **en:** Kokoro by default (`voice`: e.g. `af_heart`); Settings can select **Drama**
- **zh-HK:** Traditional Chinese on-screen; **Vocello** by default (`voice`: `vocello`); Settings can select **Drama**
  - Vocello MVP: Voice Design + Cantonese brief (Apple Silicon + `pro_design_speed` ~2.23 GB)
- **zh-CN:** Mandarin Simplified on-screen; **Drama** only (`voice`: `drama`)
- **Drama 3 MLX** ([mlx-community/fish-audio-drama-3-4bit](https://huggingface.co/mlx-community/fish-audio-drama-3-4bit), ~22 GB): `npm run setup:drama` + `pip install -U "mlx-audio>=0.6.2"` (Python 3.12, Apple Silicon, ~30 GB RAM peak). Make runs MLX in-process; optional `npm run drama:serve` for HTTP.
  - Settings tabs: Autogenerate | Narration | **Voice clone** | Models — see `docs/settings.md`
  - **Voice clone library:** default narrator (`none` / **MTR Cantonese** / **林雪** / imported ids); import WAV+transcript under `~/.cache/apexplain/voices/<id>/` (≤12 customs)
  - **Multi-speaker (Kokoro + Drama):** map ids in `video.json` `speakers` (**Speakers** tab); `## scene {speaker=id}` or line `@id: …` (not Fish `<|speaker:N|>` tags). Autogenerate dialogue uses **all** Speakers-tab ids with roughly even turns — not a host/guest-only subset. Vocello stays single-voice (ids ignored for TTS). Chunks Recreate can override voice/speaker.
  - Weights on-demand: install Kokoro, Vocello, Drama, or any combination

## Files

- `video.json` — title, lang, size `16:9|9:16`, theme `studio|dark`, optional `targetSeconds` (15–600; rough finished length), optional `motion` (see below), optional chrome `progress` / `chapters` (see below)
- `storyboard.md` — optional beats / shot list; Autogenerate uses it as the outline base when non-empty. For dialogue, ask for MULTI-SPEAKER / 所有 Speakers (cast comes from the Speakers tab)
- `script.md` — `## scene-id`, `[#marker]`, `[pause]`; optional `{shown|spoken}` only for TTS pronunciation (e.g. `{API|A P I}`). Do not wrap ordinary words in `{…}`. With **Drama** TTS: optional performance directions `[calm, clear]` / sounds `[sigh]` / `[short pause]`, and paired tags `<whisper>` `<emphasis>` `<soft>` `<fast>` `<slow>` `<stress>` `<forceful>` (editable in Script; captions strip them). Used by **Make video**.
- `exact-speech.md` — optional; same format as `script.md`. Autogenerate fills from storyboard exact wording + emotions/pauses. **Export WAV** can adopt this instead of `script.md`.
- `scenes.json` — one layout per scene id; optional per-scene `motion` overrides `video.json`

## Chrome (optional)

`video.json` may add a bottom chapter/progress strip. It sits **below** the safe area, so scene content stays clear; burned-in captions lift above it.

```json
"progress": true,
"chapters": ["The problem", "How it works", "Takeaway"]
```

- `progress` — `true` draws the strip; `false`/absent keeps the plain frame (default)
- `chapters` — optional labels. Without them, chapter names come from `storyboard.md` `##` headings; without those, it is a plain progress bar
- Chapters split the scenes evenly, so 3 labels over 6 scenes = 2 scenes each
- **Chrome as story:** for explainers ≥ ~45s with a clear 3-act arc, set `"progress": true` and **3 short claim-style** chapter labels (open / core / takeaway)—not “Part 1”. Skip chrome on tiny stubs or when labels would be noise

## Motion (prefer explicit)

Motion makes reveals readable: SoftIn fade/slide, staggered list items, draw-on arrows/bars, and count-up stats. Merge order: built-in defaults ← `video.json/motion` ← `scenes.json/<id>/motion`.

```json
"motion": {
  "enabled": true,
  "fade": 0.4,
  "slidePx": 14,
  "drawOn": 0.45,
  "countUp": 0.75,
  "stagger": 0
}
```

- `enabled` — keep `true` for explainers; `false` only for still/export frames
- `fade` — SoftIn opacity duration (seconds, 0–3); prefer `0.35`–`0.55`
- `slidePx` — SoftIn upward settle (px, 0–80); prefer `12`–`20`
- `drawOn` — flow arrows / chart growth (seconds, 0–3); prefer `0.45`–`0.7`
- `countUp` — `stat` number roll-up (seconds, 0–3); prefer `0.8`–`1.1`
- `stagger` — extra delay per item index on top of cues (seconds, 0–1); prefer `0.05`–`0.1` for lists

### Autogenerate: put `motion` on scenes (do not leave blank)

Write a per-scene `"motion"` object on **almost every** layout so timing is visible in `scenes.json` and easy to tweak. Defaults alone are too subtle for a clear presentation.

| Layout | Include `motion` with |
| --- | --- |
| `title` / `split` / `figure` / `bleed` (open/close or photo) | `{ "fade": 0.45, "slidePx": 16 }` |
| `steps` / `cards` / `timeline` / `funnel` | `{ "fade": 0.4, "slidePx": 14, "stagger": 0.07 }` |
| `flow` | `{ "fade": 0.35, "slidePx": 12, "drawOn": 0.5, "stagger": 0.06 }` |
| `compare` | `{ "fade": 0.4, "slidePx": 14, "stagger": 0.08 }` (with `cue:"sentence"`) |
| `stat` / `quote` | `{ "fade": 0.45, "slidePx": 16, "countUp": 1.0 }` (countUp only affects `stat`) |
| `chart` | `{ "fade": 0.35, "drawOn": 0.6, "stagger": 0.08 }` |

Keep values inside the ranges above. Prefer clearer motion over minimal/default; do not set `enabled: false` unless asked.

### Motion ↔ speech

- Lists / compare: use `cue:"sentence"` so item *i* reveals with spoken sentence *i*; keep stagger from the table
- `countUp` only on `stat` when that number is spoken in the scene
- `drawOn` for `flow` / `chart` when the beat is process or trend
- Title / quote: fade + slidePx; never omit per-scene `motion`

### Motion personality (one per video)

Pick **one** personality for the whole explainer. Retune the layout table’s `fade` / `slidePx` / `stagger` only — no new motion keys, no other entrance directions (SoftIn is always upward).

| Personality | When | From the layout table |
| --- | --- | --- |
| **Corporate** | Default explainer | Keep the table as written |
| **Premium** | Calm, brand-serious | `fade` +0.05–0.10 (cap 0.55); `slidePx` 10–14; `stagger` 0.08–0.10 |
| **Playful** | Friendly, casual | `fade` 0.35–0.40; `slidePx` 16–20; `stagger` 0.05–0.07 |
| **Energetic** | Urgency, punch | `fade` 0.35; keep `drawOn` on `flow` / `chart` |

### Stage the slide

- **Hero first:** the scene’s hero visual (title `image`, first list item, or the compare side speech names) matches **spoken sentence 1**. Do not reveal supporting items before the hero claim.
- **`cue:"sentence"` already sequences** lists — keep table `stagger`; do not pile extra delay until the last item feels late.
- **No sentence cue:** stagger so at most about **⅓ of items are mid-SoftIn** at once (four cards must not all start in the first 0.4 s).

## Professional layout

Aim for presentation-ready frames: clear hierarchy, generous whitespace, one accent visual idea per scene.

- **Cover / close (`title`)**: punchy title (≤ ~6 words), one short subtitle or omit it, one hero `image` / emoji — no dense body copy
- **Lists** (`steps` / `cards` / `flow` / `timeline` / `funnel`): **2–4 items** (3 preferred); each item one short line (~≤12 words). Prefer fewer items over a wall of text
- **5+ items** only when a funnel truly needs that many stages
- **One visual system per scene**: prefer `"image":"emoji:…"` as the glyph; do **not** stack `icon` + `clipart` + `image` on the same point
- **Deck arc**: open hook → varied middles → close takeaway (`title` or `quote`); do not repeat the same middle layout twice in a row
- **On-screen text**: plain words only — no markdown symbols (`*`, `#`, `-`, backticks)

## Answer-first copy

- On-screen titles and list items are **claims**, not topic labels (“Cache cuts latency”, not “Caching”)
- One claim per item; points should not overlap (MECE-ish)
- Use `stat` / `quote` for the takeaway beat; `compare` sides get crisp left/right claims + short supporting text

## Spoken craft

- Short spoken sentences; one idea per sentence when `cue:"sentence"`
- Use `[pause]` between heavy beats; `[#marker]` when a reveal must lock to speech
- Prefer narration that **explains** the slide — do not read every on-screen word verbatim
- Keep `{shown|spoken}` rare (TTS pronunciation only, e.g. `{API|A P I}`)
- **Reading floor:** each on-screen title, list line, and `quote` needs at least `max(0.7s, 0.3s × word count)` of **that scene’s** speech while it is visible. With `cue:"sentence"`, size that sentence to the line. If it cannot fit, **cut on-screen words** — do not add layouts.

### Drama 3 performance (when TTS engine is Drama)

Markup lives in `script.md` (Script editor) — users can view and edit it. On-screen `scenes.json` stays plain.

| Form | Example | Notes |
| --- | --- | --- |
| Line direction | `[calm, clear explainer] …` | One brief direction per scene open; explainer tone, not melodrama |
| Sounds | `[sigh]`, `[laugh]`, `[breath]` | Rare beat color |
| In-voice pause | `[short pause]` | Drama sound cue — **not** the same as apexplain `[pause]` |
| Timeline silence | `[pause]` / `[pause 0.8]` | Apexplain gap (silence samples); keep for heavy beats |
| Paired tags | `<emphasis>locality</emphasis>` | Only: whisper, emphasis, soft, fast, slow, stress, forceful — ~1–2 per video |

Do not emit Fish `<|speaker:N|>` / phoneme / language-switch tags. For multi-narrator explainers, use apexplain `## scene {speaker=id}` or `@id: line` with **every** id from `video.json` `speakers` / Speakers tab (Kokoro voice / Drama clone) — only when the user asked for dialogue / multiple voices; rotate turns roughly evenly; default is a single narrator. When TTS is Vocello, speaker ids are caption-only (single designed voice). When TTS is not Drama, omit Drama performance markup.

## Visual coherence

- Pick **one metaphor family** for the whole video (e.g. space/rockets, or tools/office) and keep emoji shortcodes in that family when possible
- **Returning token:** reuse **one** concrete glyph — the same clipart name **or** the same emoji shortcode — on the open, at least one middle mechanism scene, and the close (e.g. `gear` or `emoji:rocket`). Stronger than a loose family: the viewer should recognize it.
- Prefer Twemoji `image` for friendly heroes; use clipart only for mechanisms (`funnel`, `nodes`, `stack`, …)
- Theme: default `studio`; use `dark` only when the topic is night/terminal/serious tech and it clearly fits (or the user asked)

## Data honesty

- Never invent numbers; `chart` / `stat` values must appear in the script or user brief
- If a figure is approximate, say so in speech; keep the on-screen value exact to what was said
- Optional short source/attribution in `caption` / `attrib` when the brief provides one

## Storyboard / beat recipes

When Autogenerate (or a storyboard) shapes middles, prefer these arcs by intent — not a generic TOC:

| Intent | Beat recipe |
| --- | --- |
| **why** | problem → mechanism → consequence → takeaway |
| **how** | goal → steps (`steps`/`flow`) → pitfall → result |
| **compare** | shared frame → left → right → when-to-choose |
| **what** | definition → parts (`cards`) → example → takeaway |

When `storyboard.md` is active, honor its beat order and scene ids; still apply layout, copy, and motion rules per beat.

## Layouts (only these)

- `title` — `{ "layout":"title", "title":"...", "subtitle":"..." }` (optional hero `"image"` / `"clipart"`)
- `split` — `{ "layout":"split", "image":"assets/photo.jpg", "title":"Optional claim", "text":"Supporting line" }` — **photo left / text right** (prefer when a catalog photo carries the beat)
- `figure` — `{ "layout":"figure", "image":"assets/photo.jpg", "text":"Short claim", "title":"Optional" }` — **large photo above claim**
- `bleed` — `{ "layout":"bleed", "image":"assets/photo.jpg", "title":"...", "subtitle":"..." }` — near full-frame photo + overlay (rare open/close)
- `steps` / `cards` / `flow` — `{ "layout":"steps", "cue":"sentence", "items":[{ "image":"emoji:rocket", "text":"Claim in ≤12 words" }] }` — **2–4 items**
- `compare` — `{ "layout":"compare", "cue":"sentence", "left":{ "title":"Claim A", "text":"...", "image":"emoji:…" }, "right":{ "title":"Claim B", "text":"..." } }`
- `stat` — `{ "layout":"stat", "value":"365.24", "unit":"days", "caption":"...", "image":"emoji:globe" }`
- `chart` — `{ "layout":"chart", "kind":"bar"|"line"|"pie", "title":"...", "series":[{ "label":"A", "value":10 }], "highlight":0 }`
- `timeline` — `{ "layout":"timeline", "cue":"sentence", "items":[{ "text":"1900 · start" }, { "text":"Today" }] }` — **2–4 items**
- `quote` — `{ "layout":"quote", "text":"Keep hot answers close", "attrib":"design rule", "image":"emoji:book" }`
- `funnel` — `{ "layout":"funnel", "cue":"sentence", "items":[{ "text":"All requests" }, { "text":"Cache check" }, { "text":"Hits" }] }` (wide→narrow stages)

Optional `"clipart"` names: `doc`, `db`, `server`, `funnel`, `nodes`, `stack`, `magnifier`, `shield-block`, `book`, `cloud`, `gear`, `globe-wire`, `phone`, `person`, `cycle`, `bars`. Prefer clipart for mechanisms; Lucide `icon` only as a small accent when no `image`. Optional `"image"`: user photo `"assets/name.jpg"`, or Twemoji `"emoji:rocket"` / `"emoji:1f680"` (requires `npm run setup:twemoji`). **Autogenerate:** when the user payload includes a tagged `assets` catalog, place each photo with `"image":"assets/<exact-filename>"` on the beat/item that best matches its description/tags (never invent filenames). Put `"image":"emoji:…"` on every other visual point. After the draft, remaining unused photos are LLM-matched into empty slots (MiniMax vision tags + text match; heuristic fallback); Twemoji fills whatever is still empty.

`cue:"sentence"` reveals item/series *i* when sentence *i* starts. Optional per-item `at` or `marker`.

### Pick layout by what the beat *shows* (quick decision)

Autogenerate outline gives `relation` + `layoutHints` — **not a forced layout**. For each middle scene, choose the one layout that best fits that beat’s content (from `layoutHints` or this table). Do **not** round-robin or default to `cards`. Pair a fitting `"clipart"` when it clarifies the mechanism.

| Beat shows (visual relation) | Prefer layout | Clipart hint |
| --- | --- | --- |
| One photo + claim (catalog `assets/`) | `split` (prefer) or `figure` | — |
| Ordered steps / procedure | `steps` | `gear`, `cycle` |
| Cause→effect, pipeline, merge | `flow` | `nodes`, `stack` |
| Filter / narrow / screen-out | `funnel` | `funnel` on first item |
| Two sides, tradeoff, lookalike-vs-different | `compare` | `doc` / `shield-block` per side |
| Parts / traits of one subject | `cards` (or `split` if one hero photo) | subject metaphor (`db`, `server`, …) |
| One big number / magnitude | `stat` | `bars` |
| 2–5 comparable numbers or a trend | `chart` | — |
| History / eras / time axis | `timeline` | — |
| Key line, source, memorable takeaway | `quote` | `book` |
| Open / close hook | `title` (close may use `quote`; rare `bleed`) | hero emoji |

At most one middle scene should be `cards` unless the beat truly is “parts of a whole”. Prefer `chart` when the beat has 2–5 comparable numbers.

Autogenerate (UI **Settings** LLM: local Gemma ~2 GB, or MiniMax API key — same choice as [apeditor](https://github.com/roxelfivan/apeditor)) **loads this skill** into the model system prompt when writing `script.md` + `scenes.json`.

## Script rules

- Size speech to `video.json` `targetSeconds` when set (else ~45–90s): more middle scenes and more spoken sentences for longer targets. Prefer short clear sentences, one idea per scene — not a short video when the target is long. Match on-screen item counts to sentence counts when `cue:"sentence"`
- Follow **Spoken craft** (including the reading floor) and **Answer-first copy** above
- Chinese: end sentences with `。！？`
- Never invent numbers; ask once if the topic is empty (see **Data honesty**)
- On `make --json` errors, edit the cited `path`; do not read other docs unless the error says `read: apexplain docs <id>`

## Post-generate checklist

Before Make, verify:

1. Every visual point has `"image":"emoji:…"` (or `"assets/…"`)
2. List item count matches spoken sentence count when `cue:"sentence"`
3. No stacked icon + clipart + image; cover/close stays minimal
4. Every scene has a `"motion"` object (personality applied to the whole video)
5. One returning token on open + a middle + close
6. On-screen lines meet the reading floor (cut words if not)
7. `apexplain make <dir> --dry-run` succeeds

## Output

`out/video.mp4` and `out/video.srt`. Use `--draft` while iterating.
