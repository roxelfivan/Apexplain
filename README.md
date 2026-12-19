# Apexplain

Agent-run explainer videos with a tiny skill and declarative scenes. Coding agents spend fewer tokens than a full studio like [explainroo](https://github.com/vincentsch/explainroo).

**v0.3.6** — `script.md` + free-form HTML visual beats → kinetic **HyperFrames** `make` → `out/video.mp4`, with Master catalog Autogenerate, offline registry transitions/captions/overlays, **video.json** caption styling, safe free-form layout (no clipped scene text), Music, multi-scene Review layout editing, packed New HTML PPT layout, Live voice, Exact Speech, Export WAV, and multi-speaker casting.

| Doc | Link |
|-----|------|
| Agent skill | [skills/apexplain/SKILL.md](skills/apexplain/SKILL.md) |
| Settings | [docs/settings.md](docs/settings.md) |
| Token MVP plan | [docs/apexplain-token-mvp.md](docs/apexplain-token-mvp.md) |
| Changelog (newest first) | [CHANGELOG.md](CHANGELOG.md) |
| Release notes (oldest → newest) | [RELEASE_NOTES.md](RELEASE_NOTES.md) |

## How it works

```text
storyboard.md ─┐
script.md      ├─► validate → TTS → HyperFrames compile → Chrome capture → mux → out/video.mp4
scenes.json    ┘         │              │
video.json ──────────────┘              └─ free-form html + GSAP tweens (default)
assets/ + music ────────────────────────── SoftIn layouts only if visual:"slides"
```

1. **Init** a project (`apexplain init`).
2. Edit **script** + **Free-form HTML** (`scenes.json`), or **Autogenerate** from Settings LLM.
3. Once: `npm run setup:hyperframes` (Chrome for Testing; offline after).
4. **Make** — validate → voice (reuse on disk unless `--force`) → layout check → HyperFrames MP4 → mux VO (+ optional music / SFX).

Default look is **creative HyperFrames**: each scene is free-form `"html"` + declarative `"tweens"`. SoftIn card layouts stay available via **video.json** → **Visual** → slides (`"visual":"slides"`).

## Project layout

```text
videos/<name>/
  video.json          # title, lang, size, theme, visual, motion, music, speakers, chrome…
  storyboard.md       # optional Autogenerate outline; ## instruction = director notes only
  script.md           # ## scene-id — Make video narration
  exact-speech.md     # optional Export WAV wording (Autogenerate can fill)
  scenes.json         # visual beats: free-form html + tweens (or SoftIn layout)
  assets/             # photos, bed music, etc.
  build/              # voice WAVs, HyperFrames composition (generated)
  out/video.mp4       # finished video
  out/script.wav      # optional Export WAV soundtrack
```

| File | Role |
|------|------|
| `video.json` | `lang` `en` \| `zh-HK` \| `zh-CN`, size `16:9` \| `9:16`, theme, **`visual`** `creative` (default) \| `slides`, optional `targetSeconds`, `motion`, `music`, `speakers`, `progress` / `chapters`, `"sfx":true` for pop/whoosh, `captions` / `captionSkin` / `captionStyle` |
| `storyboard.md` | Outline for Autogenerate. Optional `## instruction` (casting/director notes) — never a scene |
| `script.md` | Scenes, markers, pauses; Drama performance tags when engine is Drama |
| `scenes.json` | Keys match script scene ids. Creative: `"html"` + `"tweens"` (+ optional `"image"`). SoftIn: `"layout"` kinds |
| `exact-speech.md` | Same format as script; Export WAV may use it instead of `script.md` |

CLI docs: `apexplain docs overview` · `apexplain docs freeform-patterns` · `apexplain docs hyperui` · `apexplain docs settings`.

## Local web UI

```bash
npm run ui
# → http://127.0.0.1:3847
```

Projects live under `videos/` (override with `APEXPLAIN_VIDEOS`).

### Tabs (current)

| Tab | What you edit |
|-----|----------------|
| **video.json** | Project settings, SoftIn/chrome, subtitle look + Preview, and the raw file — Make uses the latest saved values |
| **Storyboard** | Outline + optional `## instruction` for Autogenerate |
| **Script** | `script.md` for Make video |
| **Speakers** | Multi-voice cast → `video.json` `speakers` (`## scene {speaker=id}` / `@id:`) |
| **Free-form HTML** | `scenes.json` visual beats |
| **Exact Speech** | `exact-speech.md` for Export WAV |
| **Assets** | Project photos / Twemoji; Autogenerate can vision-tag and place photos |
| **Music** | Bed audio under `assets/`; `music` volume / loop / duck under VO on Make |
| **Chunks** | Per-take listen / Recreate / Replace after voice exists |

### Toolbar highlights

- **Autogenerate** — Settings LLM (Local Gemma, MiniMax, or OpenRouter) writes script + scenes. The system prompt injects the Master skill catalog, then skill craft; Creative runs also write `registry` into `video.json`.
- **Review Free-form HTML** — preview every free-form screen; **drag** to move, **+/-** to resize, **Apply layout** writes `left` / `top` / `font-size` / `width` into scene HTML; optional LLM comments also rewrite formatting (copy-preserving).
- **New HTML** — packed PPT layout pass → `new-html.html` (same words & images; recomputed absolute boxes, readable type); **Adopt New HTML** in the preview writes it into Free-form HTML (`scenes.json`), restoring dropped `<img>` tags when needed.
- **Make video** / **Stop** / dry-run; voice reuse by default (modal for recreate-all).
- **Export WAV** — Exact Speech or `script.md` → `out/script.wav`.
- **Live voice** — mic → on-device Cantonese transcript → Drama clone WAV/MP3 (no project required).
- **Settings** (gear) — Autogenerate \| Narration \| Voice clone \| Models. Full reference: [docs/settings.md](docs/settings.md).

## Requirements

| Need | Notes |
|------|--------|
| **Node.js** | `>= 22.19` (HyperFrames) |
| **Chrome for Testing** | Once: `npm run setup:hyperframes` |
| **macOS Apple Silicon** | Required for Vocello (default zh-HK) and **Drama 3 MLX**. English Kokoro works on any platform Node supports |
| **RAM (Drama)** | ~**30 GB** peak unified memory |
| **Disk (models)** | Not in git — Kokoro ~88 MB; Vocello ~2.2 GB; Drama ~22 GB on demand |
| **CJK font** | PingFang / Noto Sans CJK / TC, or `APEXPLAIN_FONT=/path/to/font.otf` |

Kokoro and Vocello need no Python. Drama uses **mlx-audio** on Apple Silicon (`pip install -U "mlx-audio>=0.6.2"`, **Python 3.12** recommended). FFmpeg ships via `ffmpeg-static`.

## Installation

### 1. Clone and install Node deps

```bash
git clone https://github.com/roxelfivan/Apexplain.git
cd Apexplain
npm install
npm run setup:hyperframes   # once — local Chrome for Testing
```

### 2. TTS (install what you need)

| Lang | Default engine | Install | Size |
|------|----------------|---------|------|
| **en** | [Kokoro-82M](https://huggingface.co/onnx-community/Kokoro-82M-v1.0-ONNX) | `npm run setup:kokoro` or UI Settings | ~88 MB |
| **zh-HK** | [Vocello](https://github.com/PowerBeef/Vocello) CLI | Vocello `.pkg` + `npm run setup:vocello` | ~2.23 GB |
| **zh-CN** (or Drama for en/zh-HK) | [Drama 3 MLX 4-bit](https://huggingface.co/mlx-community/fish-audio-drama-3-4bit) | `npm run setup:drama` + mlx-audio | ~22 GB |

Settings can switch **en** / **zh-HK** → Drama. **zh-CN** always uses Drama.

```bash
# English
npm run setup:kokoro

# Cantonese (Vocello) — Apple Silicon / Vocello CLI from releases first
npm run setup:vocello
node bin/apexplain.js doctor --lang zh-HK

# Drama (Mandarin required; optional for en/zh-HK + voice clones)
brew install python@3.12   # if needed
python3.12 -m venv ~/.cache/apexplain/venvs/drama-mlx
~/.cache/apexplain/venvs/drama-mlx/bin/pip install -U "mlx-audio>=0.6.2" soundfile
npm run setup:drama
node bin/apexplain.js doctor --lang zh-CN
```

Optional once-offs:

```bash
npm run setup:twemoji    # emoji:rocket / emoji:1f680 in scenes (~8 MB)
npm run setup:hyperui    # offline HyperUI + Tailwind utilities for free-form HTML
npm run setup:gemma      # local Autogenerate (~2 GB)
```

### 3. Verify

```bash
node bin/apexplain.js doctor
node bin/apexplain.js doctor --lang zh-HK
node bin/apexplain.js doctor --lang zh-CN
```

## Quick start

```bash
node bin/apexplain.js init videos/demo --title "My topic"
# edit script.md + scenes.json (default visual = creative free-form HTML)
node bin/apexplain.js make videos/demo --dry-run
node bin/apexplain.js make videos/demo
```

Chinese projects:

```bash
node bin/apexplain.js init videos/demo-zh --lang zh-HK --title "閏年"
node bin/apexplain.js init videos/demo-cn --lang zh-CN --title "闰年"
```

**Drama voice clone:** Settings → Narration (engine **drama**) → **Voice clone** → **MTR Cantonese**, **林雪**, **香港少女**, **嘉岚3.0**, **千早爱音**, or import WAV+transcript → Save. Multi-speaker: **Speakers** tab + `## scene {speaker=id}` or `@id: line`.

Example: `examples/leap-years`. Charts SoftIn demo: `examples/charts-demo`.

### Useful flags

```bash
node bin/apexplain.js make videos/demo --draft        # faster encode while iterating
node bin/apexplain.js make videos/demo --voice-only   # TTS only
node bin/apexplain.js make videos/demo --estimate     # length estimate, no render
node bin/apexplain.js make videos/demo --dry-run      # validate only
node bin/apexplain.js make videos/demo --force        # re-synthesize voice
node bin/apexplain.js make videos/demo --json
node bin/apexplain.js export videos/demo --wav
node bin/apexplain.js export videos/demo --wav --exact-speech
node bin/apexplain.js preview videos/demo             # still PNGs in build/stills/
node bin/apexplain.js ui --port 3847
node bin/apexplain.js setup hyperframes|hyperui|twemoji
```

## Local-first runtime

After setup, **make / UI / preview / voice** use on-disk assets — no Hugging Face, no cloud TTS.

| Path | Network? |
|------|----------|
| `make`, `preview`, UI Make | **No** — weights from disk; HyperFrames + local Chrome |
| Autogenerate | Local Gemma **or** MiniMax / OpenRouter HTTPS if you pasted a key |
| `setup:*` / Settings download | **Once** — pulls into `~/.cache/apexplain` (or Vocello app support) |
| First built-in Drama clone sample | **Once** — then offline under `~/.cache/apexplain/voices/<id>/` |

| Variable | Effect |
|----------|--------|
| `APEXPLAIN_ALLOW_HF=1` | Allow Hugging Face at Kokoro/Gemma/Drama load (setup scripts set this) |
| `APEXPLAIN_LLM=mock` | Stub Autogenerate (tests) |
| `APEXPLAIN_MINIMAX_API_KEY` | Overrides MiniMax key in `~/.config/apexplain/llm.json` |
| `APEXPLAIN_OPENROUTER_API_KEY` / `OPENROUTER_API_KEY` | Overrides OpenRouter key when provider is OpenRouter |
| `APEXPLAIN_TTS=mock` | No TTS models (tests) |
| `APEXPLAIN_HYPERFRAMES=mock` | Skip Chrome; placeholder silent video (tests) |
| `APEXPLAIN_CHROME` | Override Chrome binary |
| `APEXPLAIN_SFX=1` | Enable creative pop/whoosh SFX (also `"sfx":true` in `video.json`) |
| `APEXPLAIN_DRAMA_VOICE` | Drama voice id (`none`, built-in slug, or library id) |
| `APEXPLAIN_DRAMA_BACKEND=http` | Force Drama HTTP server |
| `APEXPLAIN_TWEMOJI` | Twemoji cache root |
| `APEXPLAIN_TTS_DTYPE` | Kokoro ONNX dtype (`q8` default) |
| `APEXPLAIN_FFMPEG` | ffmpeg binary |
| `APEXPLAIN_CONFIG` | Config dir (default `~/.config/apexplain`) |
| `APEXPLAIN_VIDEOS` | UI project root (default `<package>/videos`) |
| `APEXPLAIN_FONT` | CJK-capable font file |

Full env list: [docs/settings.md](docs/settings.md#environment).

## Optional chrome

Bottom chapter/progress strip (off by default):

```json
{ "progress": true, "chapters": ["Intro", "Why it works", "Takeaway"] }
```

The strip sits below the safe area; burned-in captions lift above it. Omit `chapters` to use `storyboard.md` `##` headings.

## npm dependencies (runtime)

`kokoro-js`, `@huggingface/transformers`, `@napi-rs/canvas` (layout QA / preview stills), `@hyperframes/producer` + `gsap` (MP4), `ffmpeg-static`, `lucide-static`, `opencc-js` (Simplified → Traditional HK), `@twemoji/svg` + `unicode-emoji-json`.

## License

MIT — see [LICENSE](LICENSE). Third-party notices: [NOTICE](NOTICE).
