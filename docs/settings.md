# Settings

Apexplain does **not** ship full-size TTS or LLM weights in git. A clone is tiny. Weights and API keys are fetched or stored **only when you ask**.

Open **Settings** (gear in the top bar, or `Ctrl+.`). Project fields (`title`, `lang`, `size`, `voice`) stay in the **Project** tab (`video.json`). Optional **storyboard.md** feeds Autogenerate when non-empty.

## Autogenerate LLM

Same provider choice as [apeditor](https://github.com/roxelfivan/apeditor), plus OpenRouter:

| Provider | What it is | Size / secret |
|----------|------------|---------------|
| **Local Gemma** | Gemma 2 2B Instruct ONNX on this machine | ~2 GB; `npm run setup:gemma` or **Download from Hugging Face** |
| **Minimax** | Chat Completions HTTPS (`https://api.minimax.io/v1`) | API key in `~/.config/apexplain/llm.json` (mode 0600); env `APEXPLAIN_MINIMAX_API_KEY` |
| **OpenRouter** | OpenAI-compatible HTTPS (`https://openrouter.ai/api/v1`) | Same `llm.json`; env `APEXPLAIN_OPENROUTER_API_KEY` / `OPENROUTER_API_KEY`. Default model `openrouter/free` — any [OpenRouter model id](https://openrouter.ai/models) works |

`APEXPLAIN_LLM=mock` keeps stub Autogenerate for tests. Save in Settings stores the provider (and cloud API key if you pasted one).

## Narration voice

Stored in `~/.config/apexplain/tts.json` (mode 0600). Save in Settings writes both LLM and TTS prefs. Settings uses tabs: **Autogenerate** | **Narration** | **Voice clone** | **Models**.

| Field | Purpose |
|-------|---------|
| **English / zh-HK engine** | `kokoro` or `drama` (en); `vocello` or `drama` (zh-HK). **zh-CN** always uses Drama. |
| **Kokoro voice** + **speed** | Default narrator when engine is Kokoro. Applies unless `video.json` **explicitly** sets `voice` / `speed`. Per-speaker casting lives on the Project tab (`video.json` `speakers`). |
| **Vocello brief / seed / language / delivery** | Voice Design when engine is Vocello (Cantonese brief + fixed seed). |
| **Drama base URL** | Optional MLX HTTP server (default `http://127.0.0.1:8000`). Make prefers in-process MLX; if this URL is healthy, Make uses it and passes `ref_audio` / `ref_text` for cloning. |
| **Drama language hint** | `auto` (from project lang) or `en` / `zh-CN` / `zh-HK`. |

Changing engine, seed/brief, Drama voice, library refs, or Drama URL changes the voice **hash**, so Make reports the scene as "script/settings differ". Make still **reuses the on-disk audio** by default — pick **recreate-all** (`make --force`) to hear the new voice.

### Voice clone (Drama library)

Settings → **Voice clone** (requires Drama as the narration engine for that language):

| Control | Purpose |
|---------|---------|
| **Default narrator** | `none` (model default), **MTR Cantonese**, **林雪**, or any imported library id |
| **Library** | Import short WAV/MP3/M4A + **exact transcript** + name (≤12 custom voices). Preview / rename / delete. Cached under `~/.cache/apexplain/voices/<id>/` (mono 44.1 kHz). Prefer ~2–30 s clips. |
| **Built-in Fish clones** | **MTR Cantonese**, **林雪**, **香港少女** (`hk-shaonv`), **嘉岚3.0** (`jia-lan`), **千早爱音** (`chihaya-anon`) — each sample fetched once into `~/.cache/apexplain/voices/<id>/`. |

`tts.json` keeps `drama.voice` (active id) and `drama.voices` (user imports: `{ label, refAudio, refText }`).

**Multi-speaker in one video** (Kokoro + Drama; Vocello stays single-voice):

- **Speakers** tab (next to script.md) → `video.json` `speakers` map (`id` → `{ label, kokoro, drama }`). Drama dropdown lists every Settings voice clone (built-ins + imports).
- Scene default: `## scene-id {speaker=id}`
- Line override: `@id: Spoken line here.` (clears at the next paragraph so the scene default resumes; prefix stripped from captions)
- Fallback: Settings / video default narrator when an id is unmapped
- Opening **Speakers** refreshes the clone list from Settings so newly imported voices appear
- **Autogenerate:** when the Speakers tab lists any ids (or the storyboard asks for dialogue / MULTI-SPEAKER / 所有 Speakers), the model must cast **every** Speakers-tab id in `script.md` via `## scene {speaker=id}` or `@id:` with roughly even turns (not a subset). Vocello stays single-voice for TTS; Drama/Kokoro use the Speakers assignments.
- Chunks tab shows a **Speaker** column; **Recreate** can override Kokoro voice or Drama clone for one take
- Captions / SRT prefix `Label: text` when a scene has ≥2 speakers
- **Vocello:** speaker ids are ignored for TTS (one designed voice); Make dry-run notes this

Do **not** use Fish `<|speaker:N|>` tags in `script.md` — apexplain resolves one `ref_audio` (Drama) or Kokoro voice id per TTS chunk instead.

### Exact Speech

Optional project file `exact-speech.md` (UI tab next to **scenes.json**). Same format as `script.md`. Autogenerate fills it from **storyboard** wording and adds pauses / Drama emotions when the storyboard is active. **Make video** still uses `script.md` only.

### Export WAV

Use the toolbar **Export WAV** button or `apexplain export <dir> --wav` (optional `--exact-speech`). If Exact Speech has real `##` scenes, the UI asks whether to adopt Exact Speech or `script.md`. Exact Speech synthesizes into `build/voice-exact/` (does not overwrite Make’s `build/voice/`). If voice is missing for `script.md`, Export synthesizes it first. Builds timeline-accurate `out/script.wav`. Preview plays under Output; `GET /api/projects/:name/script.wav` supports inline or `?download=1`.

### Chunks + Make voice

The **Chunks** tab lists TTS takes after Make (listen / recreate / replace). Recreate can override Drama language, emotion, and voice clone; Replace may edit spoken text and sync `script.md` (keeps `speakerId`). Make **reuses** on-disk voice by default; the Make modal offers recreate-all (`--force`). **Stop** cancels an in-flight Make.

### Built-in Fish clones (MTR / 林雪 / 香港少女 / 嘉岚 / 千早爱音)

1. Install Drama weights + mlx-audio (`npm run setup:drama`, Python 3.12).
2. Settings → **Narration** → **zh-HK — engine** → `drama` (or use Drama for en / zh-CN).
3. Settings → **Voice clone** → default narrator **MTR Cantonese**, **林雪**, **香港少女**, **嘉岚3.0**, or **千早爱音** → Save.
4. Make a project. Apexplain passes local `ref_audio` + `ref_text` to mlx-audio (in-process or via `npm run drama:serve` if that URL is healthy).

The first run may fetch the public Fish library sample once into `~/.cache/apexplain/voices/<id>/` (e.g. `mtr-cantonese`, `lam-suet`, `hk-shaonv`, `jia-lan`, `chihaya-anon`); afterward cloning is offline. Import custom clips in **Voice clone**, or override with `APEXPLAIN_DRAMA_REF_AUDIO` / `APEXPLAIN_DRAMA_REF_TEXT` for the active resolve.

## TTS engines (on demand)

Install any combination. `make` stays local after setup.

| Engine | Source | Size | Runtime cache | CLI |
|--------|--------|------|---------------|-----|
| **Kokoro-82M** (English) | [Hugging Face](https://huggingface.co/onnx-community/Kokoro-82M-v1.0-ONNX) (`q8`) | ~88 MB | `~/.cache/apexplain/models/…` | `npm run setup:kokoro` |
| **Vocello** `pro_design_speed` (zh-HK) | [Vocello releases](https://github.com/PowerBeef/Vocello/releases) CLI | ~2.23 GB | `~/Library/Application Support/QwenVoice/models/` | `npm run setup:vocello` |
| **Drama 3 MLX 4-bit** (en / zh-CN / zh-HK) | [mlx-community/fish-audio-drama-3-4bit](https://huggingface.co/mlx-community/fish-audio-drama-3-4bit) | ~22 GB | `~/.cache/apexplain/models/mlx-community/fish-audio-drama-3-4bit/` | `npm run setup:drama` + `mlx-audio` |

Drama targets **Apple Silicon** with [`mlx-audio`](https://github.com/Blaizzy/mlx-audio) (`pip install -U "mlx-audio>=0.6.2"`, Python 3.12 recommended). Expect ~**30 GB** peak unified memory. Make loads MLX in-process by default; **Start local server** / `npm run drama:serve` is optional HTTP (`scripts/drama_mlx_tts.py`).

**Performance markup in `script.md`:** with Drama selected, narration may include line directions (`[calm, clear explainer]`), sounds (`[sigh]`, `[short pause]`), and paired tags (`<whisper>`, `<emphasis>`, `<soft>`, `<fast>`, `<slow>`, `<stress>`, `<forceful>`). Edit them in the Script editor; captions/SRT strip the markup. Apexplain `[pause]` / `[pause 0.8]` stays **timeline silence** (not a Drama sound). Autogenerate adds light Drama craft only when the resolved TTS engine is Drama.

`npm install` does **not** download those weights.

## Twemoji + project assets

Optional illustrations for `scenes.json` `"image"` fields. Not required for Make if you only use Lucide `icon` / clipart.

| Source | `image` value | Setup |
|--------|---------------|--------|
| **Twemoji** SVG | `"emoji:rocket"` or `"emoji:1f680"` | `npm run setup:twemoji` / UI **Setup Twemoji** → `~/.cache/apexplain/twemoji/` (~8 MB) |
| Project photo | `"assets/name.jpg"` | UI Assets panel or copy into the project `assets/` folder |

**Photo Autogenerate:** with a MiniMax API key, Autogenerate vision-tags `assets/` photos (cached in `assets/.tags.json`), places them on matching beats, then fills remaining slots with Twemoji. Prefer photo-first layouts `split` (photo left / text right), `figure` (photo above claim), or rare `bleed` (full-frame overlay). Photos render larger than emoji and are fitted so they do not overlap on-screen text.

Common GitHub/Slack shortcodes (`dart`, `iphone`, `mega`, …) are aliased when they differ from unicode-emoji-json CLDR slugs. Unknown Autogenerate shortcodes also try fuzzy / keyword match, then a soft fallback, so Make does not fail when Twemoji is installed. Override the Twemoji cache root with `APEXPLAIN_TWEMOJI`. Attribution: see root `NOTICE` (Twemoji CC-BY 4.0).

### TTS cards

| Control | Kokoro | Vocello | Drama |
|---------|--------|---------|-------|
| **Status** | Ready / Not downloaded | Ready / CLI missing / Not downloaded | Weights (+ mlx-audio / optional server) |
| **Download** | Hugging Face ONNX | `vocello models install` | Hugging Face MLX checkpoint (~22 GB) |
| **Save / Load** | Absolute folder paths | Same | Same (`config.json` + shards) |
| **Start / Stop server** | — | — | Optional MLX HTTP helper |
| **Progress / pace** | Indeterminate spinner | Same | Determinate bar + MB/s + ETA while downloading |
| **Continue / Cancel download** | — | — | Cancel keeps `.incomplete` shards; Continue resumes them |
| **Clear** | Deletes Apexplain cache | Uninstall / show path | Deletes Apexplain Drama cache |

Load/save use **absolute paths on this machine** (localhost Node UI). The browser does not upload multi-gigabyte files.

## Environment

| Variable | Effect |
|----------|--------|
| `APEXPLAIN_CACHE` | Override Kokoro/Gemma/Drama cache root (default `~/.cache/apexplain`) |
| `APEXPLAIN_TWEMOJI` | Override Twemoji SVG cache root (default `~/.cache/apexplain/twemoji`) |
| `APEXPLAIN_ALLOW_HF=1` | Allow Hugging Face during Kokoro/Gemma load (setup / Settings download) |
| `APEXPLAIN_LLM=mock` | Stub Autogenerate (tests) |
| `APEXPLAIN_MINIMAX_API_KEY` | Override the MiniMax key in `llm.json` |
| `APEXPLAIN_VOCELLO` | Path to the Vocello binary |
| `APEXPLAIN_VOCELLO_MODELS` | Override Vocello models directory |
| `APEXPLAIN_VOCELLO_BRIEF` | Override Voice Design brief |
| `APEXPLAIN_VOCELLO_SEED` | Override Vocello design seed |
| `APEXPLAIN_VOCELLO_DELIVERY` | Override Vocello delivery instruction |
| `APEXPLAIN_VOCELLO_LANGUAGE` | Override Vocello language (`chinese` / `auto` / `english`) |
| `APEXPLAIN_KOKORO_VOICE` | Override default Kokoro voice id |
| `APEXPLAIN_KOKORO_SPEED` | Override default Kokoro speed |
| `APEXPLAIN_DRAMA_BASE_URL` | Override Drama HTTP base URL |
| `APEXPLAIN_DRAMA_LANGUAGE` | Override Drama language hint |
| `APEXPLAIN_DRAMA_VOICE` | Override active Drama voice id (`none`, `mtr-cantonese`, `lam-suet`, or library slug) |
| `APEXPLAIN_DRAMA_REF_AUDIO` | Absolute path to a custom clone WAV (overrides active voice files) |
| `APEXPLAIN_DRAMA_REF_TEXT` | Transcript of the custom clone WAV |
| `APEXPLAIN_DRAMA_BACKEND=http` | Force HTTP server (skip in-process MLX) |
| `APEXPLAIN_TTS_ENGINE_EN` | Override English engine (`kokoro` / `drama`) |
| `APEXPLAIN_TTS_ENGINE_ZH_HK` | Override zh-HK engine (`vocello` / `drama`) |
| `APEXPLAIN_PYTHON` | Python binary for mlx-audio / Drama helper |
| `APEXPLAIN_TTS=mock` | Skip real TTS weights (tests) |
| `APEXPLAIN_TTS_DTYPE` | Kokoro ONNX dtype: `fp32`, `fp16`, `q8` (default), `q4`, `q4f16` |
| `APEXPLAIN_FFMPEG` | Path to an ffmpeg binary (default: `ffmpeg` on PATH, else bundled `ffmpeg-static`) |
| `APEXPLAIN_CONFIG` | Override the config directory (default `~/.config/apexplain`) |
| `APEXPLAIN_VIDEOS` | Override the UI project root (default `<package>/videos`) |
| `APEXPLAIN_FONT` | Absolute path to a CJK-capable `.ttf` / `.otf` / `.ttc` font |
| `APEXPLAIN_OFFLINE=1` | Annotate `doctor` output as offline-only (does not disable Autogenerate network calls) |
| `APEXPLAIN_DRAMA_REFERENCE_ID` | Override the active Drama clone reference id |
| `MINIMAX_API_KEY` | Alias for `APEXPLAIN_MINIMAX_API_KEY` |
