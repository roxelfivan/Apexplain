# Apexplain

Agent-run explainer videos, designed so coding agents spend fewer tokens than a full studio like [explainroo](https://github.com/vincentsch/explainroo).

**v0.2.3** — one small skill → `script.md` + free-form HTML / visual beats → kinetic **HyperFrames** `make` → `out/video.mp4` (plus **Live voice**, Exact Speech, Export WAV, and multi-speaker casting).

Plan: [docs/apexplain-token-mvp.md](docs/apexplain-token-mvp.md) · Agent skill: [skills/apexplain/SKILL.md](skills/apexplain/SKILL.md) · Settings: [docs/settings.md](docs/settings.md) · [Changelog](CHANGELOG.md)

## Requirements

| Need | Notes |
|------|--------|
| **Node.js** | `>= 22.19` (HyperFrames render) |
| **Chrome for Testing** | Once: `npm run setup:hyperframes` (cached under `.cache/chrome` / `~/.cache/apexplain/chrome`) |
| **macOS Apple Silicon** | Required for Vocello (default zh-HK) and **Drama 3 MLX**. English Kokoro works on any platform Node supports. |
| **RAM (Drama)** | ~**30 GB** peak unified memory for Drama 3 MLX. |
| **Disk (models)** | **Not in git.** Kokoro ~88 MB; Vocello ~2.2 GB; Drama ~22 GB — all on demand. |
| **CJK font** | For zh-HK / zh-CN on-screen text (PingFang / Noto Sans CJK / TC), or set `APEXPLAIN_FONT=/path/to/font.otf` |

Kokoro and Vocello need no Python. Drama uses **mlx-audio** on Apple Silicon (`pip install -U "mlx-audio>=0.6.2"`, **Python 3.12** recommended). FFmpeg ships via `ffmpeg-static` (npm).

## Dependencies

### npm (from this repo)

```bash
npm install
```

Runtime packages: `kokoro-js`, `@huggingface/transformers`, `@napi-rs/canvas` (layout QA / preview stills), `@hyperframes/producer` + `gsap` (MP4 render), `ffmpeg-static`, `lucide-static`, `opencc-js` (Simplified → Traditional HK for zh-HK content), `@twemoji/svg` + `unicode-emoji-json` (optional Twemoji illustrations).

### TTS models (on demand — not in this GitHub repo)

Clone / `npm install` does **not** download full TTS weights. Install any combination.

| Lang | Default engine | What to install | Approx. size | Where it lands |
|------|----------------|-----------------|--------------|----------------|
| **en** | [Kokoro-82M](https://huggingface.co/onnx-community/Kokoro-82M-v1.0-ONNX) (`q8`) | `npm run setup:kokoro` **or UI Settings** | **~88 MB** | `~/.cache/apexplain/models/…` |
| **zh-HK** | [Vocello](https://github.com/PowerBeef/Vocello) CLI | Vocello `.pkg` + `npm run setup:vocello` **or UI Settings** | **~2.23 GB** | `~/Library/Application Support/QwenVoice/models/…` |
| **zh-CN** (or Drama for en/zh-HK) | [Drama 3 MLX 4-bit](https://huggingface.co/mlx-community/fish-audio-drama-3-4bit) | `npm run setup:drama` + `mlx-audio` | **~22 GB** | `~/.cache/apexplain/models/mlx-community/fish-audio-drama-3-4bit/` |

Settings can switch **en** → Drama and **zh-HK** → Drama. **zh-CN** always uses Drama.

Vocello is an **external Mac CLI**. Drama runs **in-process via mlx-audio** (optional HTTP: `npm run drama:serve`). Settings **Voice clone** imports a local library (plus **MTR Cantonese** / **林雪**) under `~/.cache/apexplain/voices/` — still fully local.

Save/load local copies from **Settings** (gear). See [docs/settings.md](docs/settings.md).

## Local-first runtime

After setup, **make / UI / preview / voice** use only on-disk assets — no Hugging Face, no cloud TTS.

| Path | Network? |
|------|----------|
| `make`, `preview`, `ui` Make video | **No HF** — Kokoro/Vocello/Drama weights from disk; Drama uses mlx-audio in-process (or local HTTP if `drama:serve` is up). Pixels via **HyperFrames** + local Chrome (after `setup:hyperframes`) |
| `npm run setup:hyperframes` | **Once** — Chrome for Testing + GSAP check; vendored into `.cache/chrome` (no CDN in make) |
| Autogenerate | **Local Gemma** (after `npm run setup:gemma` / Settings download), **MiniMax**, or **OpenRouter** HTTPS if you pasted a key. `APEXPLAIN_LLM=mock` forces stubs |
| `npm run setup:kokoro` / `setup:drama` or Settings download | **Once** — pulls weights into `~/.cache/apexplain` |
| `npm run setup:gemma` | **Once** — Gemma 2 2B Instruct ONNX (~2 GB) for Autogenerate |
| `npm run setup:vocello` | **Once** — Vocello downloads ~2.23 GB Voice Design weights |
| `npm run drama:serve` | Local only — serves cached Drama checkpoint (no HF if already downloaded) |
| First use of **MTR Cantonese** / **林雪** clone | **Once** — fetches the public Fish sample into `~/.cache/apexplain/voices/<id>/` (then offline) |
| `npm run setup:twemoji` or UI Setup Twemoji | **Once** — copies Twemoji SVG (~8 MB) into `~/.cache/apexplain/twemoji/` |
| `npm run setup:hyperui` | **Once** — HyperUI examples + Tailwind utilities CSS (~8 MB) into `~/.cache/apexplain/hyperui/` for Creative free-form HTML |

Env knobs:

| Variable | Effect |
|----------|--------|
| `APEXPLAIN_ALLOW_HF=1` | Allow Hugging Face download at Kokoro/Gemma load (setup scripts set this) |
| `APEXPLAIN_LLM=mock` | Stub Autogenerate (tests); no Gemma/MiniMax |
| `APEXPLAIN_MINIMAX_API_KEY` | Overrides the MiniMax key stored in `~/.config/apexplain/llm.json` |
| `APEXPLAIN_OPENROUTER_API_KEY` / `OPENROUTER_API_KEY` | Overrides the OpenRouter key in `llm.json` when provider is OpenRouter |
| `APEXPLAIN_TTS=mock` | No TTS models (tests) |
| `APEXPLAIN_HYPERFRAMES=mock` | Skip Chrome; write a placeholder silent video (tests) |
| `APEXPLAIN_CHROME` | Override Chrome / Chrome-for-Testing binary for HyperFrames |
| `APEXPLAIN_DRAMA_VOICE` | Drama voice id (`none`, `mtr-cantonese`, `lam-suet`, or library slug) |
| `APEXPLAIN_DRAMA_BACKEND=http` | Force Drama HTTP server (skip in-process MLX) |
| `APEXPLAIN_TWEMOJI` | Override Twemoji cache root (default `~/.cache/apexplain/twemoji`) |
| `APEXPLAIN_TTS_DTYPE` | Kokoro ONNX dtype (`q8` default) |
| `APEXPLAIN_FFMPEG` | Path to an ffmpeg binary |
| `APEXPLAIN_CONFIG` | Override the config dir (default `~/.config/apexplain`) |
| `APEXPLAIN_VIDEOS` | Override the UI project root (default `<package>/videos`) |
| `APEXPLAIN_FONT` | Path to a CJK-capable font file |

Full env list: [docs/settings.md](docs/settings.md#environment).

## Installation

### 1. Clone and install Node deps

```bash
git clone https://github.com/roxelfivan/Apexplain.git
cd Apexplain
npm install
```

### 2. English TTS (required for `lang=en`)

```bash
npm run setup:kokoro    # ~88 MB once (network); afterward make stays local
```

### 3. Cantonese TTS (optional — default for `lang=zh-HK`)

1. Install the Vocello CLI from [Vocello releases](https://github.com/PowerBeef/Vocello/releases) (`Vocello-macos26-cli.pkg`, Apple Silicon / macOS 26+).
2. Pull the Voice Design model (~2.2 GB, once):

```bash
npm run setup:vocello   # runs: vocello models install pro_design_speed
node bin/apexplain.js doctor --lang zh-HK
```

Or use **Drama** for zh-HK instead (Settings → zh-HK engine → drama), with optional **MTR Cantonese** / **林雪** voice clone.

### 4. Drama 3 MLX (optional — required for `lang=zh-CN`, or when Settings engine is Drama)

```bash
# Python 3.12 recommended (Apple Silicon). Prefer a dedicated venv:
brew install python@3.12   # if needed
python3.12 -m venv ~/.cache/apexplain/venvs/drama-mlx
~/.cache/apexplain/venvs/drama-mlx/bin/pip install -U "mlx-audio>=0.6.2" soundfile

npm run setup:drama     # ~22 GB once into ~/.cache/apexplain
# optional HTTP helper (same weights):
npm run drama:serve
node bin/apexplain.js doctor --lang zh-CN
```

### 5. Twemoji illustrations (optional)

```bash
npm run setup:twemoji   # ~8 MB once → ~/.cache/apexplain/twemoji
# then in scenes.json: "image": "emoji:rocket"  (or emoji:1f680 / assets/photo.jpg)
```

### 6. Verify

```bash
node bin/apexplain.js doctor              # English / Kokoro
node bin/apexplain.js doctor --lang zh-HK
node bin/apexplain.js doctor --lang zh-CN
```

## Quick start

```bash
node bin/apexplain.js init videos/demo --title "My topic"
# edit script.md + scenes.json (visual beat content; default visual=creative)
node bin/apexplain.js make videos/demo --dry-run
node bin/apexplain.js make videos/demo
```

### Local web UI

```bash
node bin/apexplain.js ui --port 3847
# open http://127.0.0.1:3847
```

Projects live under `videos/` (override with `APEXPLAIN_VIDEOS`).

**Settings** (gear) — same idea as [apeditor](https://github.com/roxelfivan/apeditor). Full reference: [docs/settings.md](docs/settings.md).

- **Local Model (~2 GB)** — Gemma 2 2B Instruct ONNX for Autogenerate (`npm run setup:gemma` or Download in Settings). No API key.
- **Minimax** — paste your API key (stored in `~/.config/apexplain/llm.json`, mode 0600). Default endpoint `https://api.minimax.io/v1`, model `MiniMax-M3`.
- **OpenRouter** — paste an [OpenRouter](https://openrouter.ai) key; default endpoint `https://openrouter.ai/api/v1`, model `openai/gpt-4o-mini` (any catalog model id works).
- **Narration / Voice clone** — per-language engine (Kokoro / Vocello / Drama), Kokoro voice+speed, Vocello brief/seed, Drama **voice library** (default narrator + imports).
- **Live voice** — top-bar booth: mic → on-device Cantonese transcript → Drama clone WAV/MP3 into a chosen folder (`Voice_first5.…`), with emotion presets and autoplay.
- **Speakers / Exact Speech / Export WAV** — **Speakers** tab for multi-voice Kokoro/Drama; **Exact Speech** tab (`exact-speech.md`, Autogenerate from storyboard + emotions); toolbar **Export WAV** asks Exact Speech vs `script.md`, streams status, and previews in Output (`apexplain export <dir> --wav [--exact-speech]`).
- **TTS models** — download Kokoro / Vocello / Drama on demand, Save to Disk, Load from a folder, and (for Drama) Start/Stop the local **MLX** server. Project `video.json` holds title/lang/size/voice plus optional `speakers`, `targetSeconds`, `motion`, `progress` and `chapters`.
- **Twemoji / Assets** — Setup Twemoji for `"image":"emoji:…"` shortcodes; upload project photos under `assets/`. Autogenerate can vision-tag photos (MiniMax key) and place them; prefer photo-first layouts `split` / `figure` / rare `bleed`.
- **Chunks / Make** — after voice exists, finetune takes in the Chunks tab (Speaker column + engine-aware Recreate); Make reuses on-disk audio unless you choose recreate-all (`--force`); Stop cancels Make; Autogenerate can show model thinking in Output.

### Chinese projects

```bash
# Traditional Chinese + Vocello (default) or Drama
node bin/apexplain.js init videos/demo-zh --lang zh-HK --title "閏年"
node bin/apexplain.js make videos/demo-zh

# Mandarin Simplified — always Drama
node bin/apexplain.js init videos/demo-cn --lang zh-CN --title "闰年"
node bin/apexplain.js make videos/demo-cn
```

**Drama voice clone:** Settings → Narration (engine **drama**) → **Voice clone** tab → pick **MTR Cantonese**, **林雪**, or import a WAV+transcript → Save. Multi-speaker (Kokoro/Drama): **Speakers** tab map + `## scene {speaker=id}` or `@id: line` in `script.md`.

### Useful flags

```bash
node bin/apexplain.js make videos/demo --draft       # faster encode while iterating
node bin/apexplain.js make videos/demo --voice-only  # TTS only
node bin/apexplain.js export videos/demo --wav              # soundtrack from script.md
node bin/apexplain.js export videos/demo --wav --exact-speech  # from exact-speech.md
node bin/apexplain.js make videos/demo --estimate    # length estimate, no render
node bin/apexplain.js make videos/demo --dry-run     # validate only
node bin/apexplain.js make videos/demo --force       # re-synthesize voice
node bin/apexplain.js preview videos/demo            # still PNGs in build/stills/
node bin/apexplain.js make videos/demo --json        # machine-readable result
```

`APEXPLAIN_TTS=mock` skips real TTS (tests). Example project: `examples/leap-years`.

### Optional chrome

Add a bottom chapter/progress strip (off by default):

```json
{ "progress": true, "chapters": ["Intro", "Why it works", "Takeaway"] }
```

The strip sits below the safe area, so scene content stays clear; burned-in captions lift above it.
Leave `chapters` out and names come from `storyboard.md` `##` headings.
