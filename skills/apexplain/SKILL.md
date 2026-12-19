---
name: apexplain
description: Make a short narrated explainer MP4 via HyperFrames (kinetic GSAP + VO + SFX) from script.md + scene content.
---

# Apexplain

Use when the user wants a short explainer video. Prefer this over a full studio.

## Commands

```bash
npx --yes apexplain init videos/<name> --title "..." --lang en|zh-HK|zh-CN --size 16:9
# edit script.md + scenes.json (visual beat content)
npx --yes apexplain make videos/<name> --dry-run
npx --yes apexplain make videos/<name>
# optional local UI (no CLI typing)
npx --yes apexplain ui --port 3847
```

In a checkout: `node bin/apexplain.js …`.

**Render:** `make` builds a **creative HyperFrames** composition (kinetic GSAP first — leap-creative-style motion density — then narration WAV + bundled transition SFX), captures with local Chrome + FFmpeg, then muxes audio. Autogenerate should design Visual beats for motion first, then write script/voice to land on those reveals. SoftIn slide layouts are **off by default**; opt in only via the UI **video.json** tab → **Visual** → slides (`"visual": "slides"`). First-time: `npm run setup:hyperframes`. Optional full HyperUI Tailwind catalog: `npm run setup:hyperui` (offline under `~/.cache/apexplain/hyperui`; Make appends local utilities CSS). Requires Node `>=22.19`. Offline after that setup (GSAP + SFX vendored; no CDN in the make path).

## Language

- `video.json` → `"lang": "en"` (default), `"zh-HK"`, or `"zh-CN"`
- **en:** Kokoro by default (`voice`: e.g. `af_heart`); Settings can select **Drama**
- **zh-HK:** Traditional Chinese on-screen; **Vocello** by default (`voice`: `vocello`); Settings can select **Drama**
  - Vocello MVP: Voice Design + Cantonese brief (Apple Silicon + `pro_design_speed` ~2.23 GB)
- **zh-CN:** Mandarin Simplified on-screen; **Drama** only (`voice`: `drama`)
- **Drama 3 MLX** ([mlx-community/fish-audio-drama-3-4bit](https://huggingface.co/mlx-community/fish-audio-drama-3-4bit), ~22 GB): `npm run setup:drama` + `pip install -U "mlx-audio>=0.6.2"` (Python 3.12, Apple Silicon, ~30 GB RAM peak). Make runs MLX in-process; optional `npm run drama:serve` for HTTP.
  - Settings tabs: Autogenerate | Narration | **Voice clone** | Models — see `docs/settings.md`
  - **Voice clone library:** default narrator (`none` / **MTR Cantonese** / **林雪** / **香港少女** / **嘉岚3.0** / **千早爱音** / imported ids); import WAV+transcript under `~/.cache/apexplain/voices/<id>/` (≤12 customs)
  - **Multi-speaker (Kokoro + Drama):** map ids in `video.json` `speakers` (**Speakers** tab); `## scene {speaker=id}` or line `@id: …` (not Fish `<|speaker:N|>` tags). Autogenerate **always** casts **all** Speakers-tab ids into `script.md` with roughly even turns when any Speakers are listed — not a host/guest-only subset. Vocello stays single-voice (Drama/Kokoro use these assignments; Vocello ignores ids for TTS). Chunks Recreate can override voice/speaker.
  - Weights on-demand: install Kokoro, Vocello, Drama, or any combination

## Files

- `video.json` — title, lang, size `16:9|9:16`, theme `studio|dark`, **`visual`** `creative` (default HyperFrames Visual beats) | `slides` (SoftIn — UI **video.json** tab opt-in only), optional `targetSeconds` (15–600; rough finished length), optional `motion` (SoftIn timing when slides), optional chrome `progress` / `chapters` (see below), optional **`music`** `{ "file":"assets/bed.mp3", "volume":0.6, "loop":true, "duck":0.35 }` (UI **Music** tab; loops under VO). Optional offline registry: **`transition`** `dissolve`|`blur`|`zoom`, **`captionSkin`** `pill`|`kinetic`|`editorial`|`karaoke`, optional **`captionStyle`** `{ color, font, weight, italic, size, align, background, backgroundColor }` (UI **video.json** tab), **`overlays`** lower-thirds (see Registry). Creative pop/whoosh SFX are off by default (`"sfx":true` or `APEXPLAIN_SFX=1` to enable)
- `storyboard.md` — optional beats / shot list; Autogenerate uses it as the outline base when non-empty. Optional `## instruction` block (before `## open`) holds casting/director notes for the Autogenerate AI only — not a scene and never copied into `script.md` / `scenes.json`. For dialogue, ask for MULTI-SPEAKER / 所有 Speakers (cast comes from the Speakers tab)
- `script.md` — `## scene-id`, `[#marker]`, `[pause]`; optional `{shown|spoken}` only for TTS pronunciation (e.g. `{API|A P I}`). Do not wrap ordinary words in `{…}`. With **Drama** TTS: optional performance directions `[calm, clear]` / sounds `[sigh]` / `[short pause]`, and paired tags `<whisper>` `<emphasis>` `<soft>` `<fast>` `<slow>` `<stress>` `<forceful>` (editable in Script; captions strip them). Used by **Make video**.
- `exact-speech.md` — optional; same format as `script.md`. Autogenerate fills from storyboard exact wording + emotions/pauses. **Export WAV** can adopt this instead of `script.md`.
- `scenes.json` — **visual beat content** keyed by scene id. Creative HyperFrames authors free-form `"html"` + declarative `"tweens"` (Make compiles to clips + GSAP). SoftIn `"layout"` remains for `"visual":"slides"` only. UI **Review Free-form HTML** previews every screen: drag blocks to move, +/- to resize, **Apply layout** writes inline `left`/`top`/`font-size`/`width` into scene `html`; optional LLM comments also rewrite formatting into `scenes.json` (Make uses the updated HTML).

## Master skill catalog (Autogenerate)

Autogenerate system prompts inject a live **Master skill catalog** first (after LENGTH): Speakers confinement, free-form pattern ids / SoftIn layouts, registry overlays·transitions·caption skins·charts, and craft rules. Prefer catalog components; do not invent outside it. Docs: `apexplain docs catalog`.

## Registry (offline HyperFrames pack)

Vendored under `templates/registry/` (Apache-2.0 HyperFrames source). **Free, local, unlimited** — no Studio account or credits. Make never hits the live catalog. Creative Autogenerate always proposes `registry` (`transition` + `captionSkin` + `overlays`) and merges it into `video.json` (defaults if the model omits fields). SoftIn slides may omit registry.

```json
"transition": "dissolve",
"captionSkin": "kinetic",
"captions": true,
"overlays": [
  { "id": "lt-clean-bar", "name": "Apexplain", "role": "Local explainer", "start": 0.4, "dur": 3.2 }
]
```

| Field | Values | Notes |
| --- | --- | --- |
| `transition` | `dissolve` \| `blur` \| `zoom` \| omit | Scene enter/exit for **creative** visual; omit keeps default y-slide |
| `captionSkin` | `pill` (default) \| `kinetic` \| `editorial` \| `karaoke` | Styles burned-in captions from **TTS sentence cues**. Non-`pill` enables burn when captions are not explicitly off |
| `captionStyle` | optional object | Overrides skin colour / font / size / align. UI **video.json** tab; Make uses the latest saved values |
| `overlays` | `lt-clean-bar` \| `lt-bold-block` | Timed lower-thirds; `start`/`dur` in seconds |

Chart HTML snippets (`animated-bar-chart`, `data-chart`) live in `templates/registry/charts/` — paste into scene `html` when needed. Docs: `apexplain docs registry`. **Do not** route Autogenerate through HyperFrames Studio or OpenCut.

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

When `storyboard.md` is active, honor its beat order and scene ids; still apply HyperFrames beat, copy, and motion rules per scene.

## HyperFrames free-form (Creative default)

Follow the HyperFrames production loop, compiled by Apexplain (do **not** `npx hyperframes init` inside an Apexplain project):

1. **Story** — one idea the viewer must understand; ground the open in a situation they know; one concrete example through the film.
2. **Visuals** — author `"html"` + `"tweens"` (not SoftIn layout names). Make compiles each scene as a HyperFrames clip (`data-start` / `data-duration`) plus `compositions/<id>.html`.
3. **Voice clock** — **`script.md` is the editable VO source** (Script tab, `[pause]`, `{speaker=}` / `@id:`, custom Drama/Kokoro clones). On-screen copy lives in `scenes.json`. Do not put spoken lines in HTML `data-var-text`.
4. **Lint → preview → Make** — `apexplain make --dry-run` then Make. Voice is muxed from `script.md` after capture so clones stay on Apexplain TTS.

HyperFrames compositions are free-form HTML clips + GSAP. **Autogenerate / Creative should author `"html"` + `"tweens"`**.

**Explainer craft:** open on a person/place/question, not a naked diagram; grow one picture a beat at a time; narration explains (does not read the slide verbatim); titles land then hold. Ease by role (`expo.out` / `power4.out` arrivals, `power3.in` exits, overlap 30–50%). No slideshow-tell (same fade+slide-up on every element). Without a storyboard, prefer FAMILIAR → DIG → MECHANISM → THESIS → CLOSE and vary pattern + motion treatment across middles.

```json
{
  "open": {
    "title": "Short claim",
    "html": "<div class=\"kicker\">Explainer</div><h1 class=\"headline\">Short claim</h1><p class=\"sub\">One line</p>",
    "tweens": [
      { "sel": ".kicker", "sentence": 0, "dur": 0.35, "from": { "autoAlpha": 0, "y": 16 }, "to": { "autoAlpha": 1, "y": 0 } },
      { "sel": ".headline", "sentence": 0, "offset": 0.08, "dur": 0.65, "ease": "power4.out", "from": { "autoAlpha": 0, "y": 40 }, "to": { "autoAlpha": 1, "y": 0 } }
    ],
    "motion": { "fade": 0.35, "slidePx": 16 }
  }
}
```

- `html` — scene-inner markup only (no `<script>`, `<iframe>`, or remote URLs)
- `tweens` — declarative seek-safe `from`/`to` (transforms + opacity only). Time with `"sentence":N` or `"at"` local seconds
- Make wraps each scene as a HyperFrames clip and builds the paused timeline — it does **not** eval arbitrary JS

Legacy `"beat"` templates (hook/stack/flow/compare/punch/bars/takeaway/funnel) and SoftIn `"layout"` still compile if `html` is absent. SoftIn layouts remain the authoring surface only when `"visual":"slides"`.

Optional `"image"`: user photo `"assets/name.jpg"`, or Twemoji `"emoji:rocket"` for post-assign. **Autogenerate (Creative):** invent distinct `html`+`tweens` per scene; lock reveals with `"sentence":N`. When a tagged `assets` catalog is present, place photos with `"image":"assets/<exact-filename>"` (never invent filenames). SoftIn `"layout"` + clipart tables apply only when `"visual":"slides"`.

### Free-form beat patterns (recipes, not SoftIn enums)

Pick **one pattern id per scene**; vary ids across middle scenes. Emit raw `"html"` + `"tweens"` — these are markup recipes, not `"layout"` / `"beat"` fields. Tags: `div` / `span` / `h1` / `h2` / `p` / `img` only (never `<button>` / `<script>` / forms). Use short classes below (not Tailwind soup). Middles: 5–12 tweens; lock reveals with `"sentence":N`. CTA chips = `.chip` / `.badge`. Full list: `apexplain docs freeform-patterns`.

**Free-form motion craft:** ≥1 entrance tween per spoken sentence + 2–4 mid-scene flourishes (finite `repeat` only — never `repeat:-1`). Hero/title text lands then holds (no continuous yoyo on `.headline` / `.big-num` / `.quote-text`). Transforms + opacity only; absolute `"sentence":N` / `"at"` times. Vary eases across a scene. Prefer a declared treatment per beat (settle / stagger / bar grow) — avoid “slideshow tell” (every element the same fade+slide-up). Obey the **Reading floor** above for each sentence-locked reveal.

| id | use | tween hooks |
| --- | --- | --- |
| `hero` | Open/close or single claim | `.kicker` `.headline` `.sub` |
| `stat` | One hero metric | `.big-num` `.sub` |
| `compare` | Two sides / before-after | `.panel` `.vs` |
| `cards` | 2–3 claim tiles | `.card` |
| `steps` | Ordered process | `.step-item` `.step-num` |
| `flow` | Horizontal pipeline | `.flow-node` `.flow-arrow` |
| `timeline` | Chronology / roadmap | `.tl-item` `.tl-dot` |
| `quote` | Takeaway / attribution | `.quote-text` `.quote-attr` |
| `bars` | Relative magnitudes | `.bar-row` `.bar-fill` (prefer `scaleX`) |
| `chips` | Tag / callout row | `.chip` `.badge` |

Minimal skeletons:

- **hero:** `<div class="kicker">…</div><h1 class="headline">…</h1><p class="sub">…</p>`
- **stat:** `<div class="kicker">…</div><div class="big-num">42<span class="unit">%</span></div><p class="sub">…</p>`
- **compare:** `<div class="gap-row"><div class="panel" data-i="0">…</div><div class="vs">≠</div><div class="panel warn" data-i="1">…</div></div>`
- **cards:** `<div class="card-row"><div class="card" data-i="0"><h3>…</h3><p class="value">…</p></div>…</div>`
- **steps:** `<div class="step-col"><div class="step-item" data-i="0"><div class="step-num">1</div><div>…</div></div>…</div>`
- **flow:** `<div class="flow-row"><div class="flow-node" data-i="0">…</div><div class="flow-arrow">→</div><div class="flow-node" data-i="1">…</div></div>`
- **timeline:** `<div class="tl"><div class="tl-item" data-i="0"><div class="tl-dot"></div><div class="tl-body"><div class="tl-time">…</div><div class="tl-title">…</div></div></div></div>`
- **quote:** `<p class="quote-text">…</p><p class="quote-attr">— …</p>`
- **bars:** `<div class="bar-chart"><div class="bar-row" data-i="0"><div class="bar-label">…</div><div class="bar-track"><div class="bar-fill" style="width:70%"></div></div></div></div>`
- **chips:** `<div class="chip-row"><div class="chip" data-i="0">…</div><div class="badge" data-i="1">…</div></div>`

Also available: `.callout` / `.alert` strips, `.split` + `.split-col` two-column. Do not clone the same markup across scenes.

### Offline HyperUI (full library)

After `npm run setup:hyperui` / `apexplain setup hyperui`, the entire [HyperUI](https://hyperui.dev) example set lives under `~/.cache/apexplain/hyperui` (HTML examples + `llms-full.txt` + compiled Tailwind **utilities** CSS). Creative Make injects that CSS so HyperUI utility classnames render with **no CDN**. Browse: `apexplain docs hyperui`. Autogenerate may use HyperUI-style Tailwind compositions **or** apexplain short pattern classes. Adapt for video (large type, strip nav/forms); never `<button>`/`<script>` (sanitizer). Skip Chart.js-only charts — use `bars` pattern instead.

Autogenerate (UI **Settings** LLM: local Gemma ~2 GB, or MiniMax API key — same choice as [apeditor](https://github.com/roxelfivan/apeditor)) **loads this skill** into the model system prompt when writing `script.md` + `scenes.json`.

## Script rules

- Size speech to `video.json` `targetSeconds` when set (else ~45–90s): more middle scenes and more spoken sentences for longer targets. Prefer short clear sentences, one idea per scene — not a short video when the target is long. Match on-screen item counts to sentence counts when `cue:"sentence"`
- Follow **Spoken craft** (including the reading floor) and **Answer-first copy** above
- Chinese: end sentences with `。！？`
- Never invent numbers; ask once if the topic is empty (see **Data honesty**)
- On `make --json` errors, edit the cited `path`; do not read other docs unless the error says `read: apexplain docs <id>`

## Post-generate checklist

Before Make, verify:

1. Creative: every scene has `"html"` + `"tweens"` (middles ≥5 tweens); no `<script>` / remote URLs
2. SoftIn slides only: list item count matches spoken sentences when `cue:"sentence"`
3. Cover/close stays minimal; one hero idea per scene
4. Every scene has a `"motion"` object (personality applied to the whole video)
5. One returning token on open + a middle + close
6. On-screen lines meet the reading floor (cut words if not)
7. `apexplain make <dir> --dry-run` succeeds

## Output

`out/video.mp4` and `out/video.srt`. Use `--draft` while iterating.
