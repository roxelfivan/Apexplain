import fs from 'node:fs';
import path from 'node:path';
import { ApexError } from './errors.js';
import { freeformPatternsDocBody } from './hyperframes/creative-classes.js';
import { hyperuiDocsBody } from './hyperui.js';
import { listRegistryIds, loadRegistryManifest } from './hyperframes/registry.js';
import { masterCatalogDocsBody } from './master-catalog.js';
import { DOCS_DIR, ROOT } from './paths.js';

function registryDocsBody() {
  const m = loadRegistryManifest();
  const byKind = (kind) => listRegistryIds({ kind }).join(', ') || '(none)';
  return `# Offline HyperFrames registry

Apexplain vendors a curated subset of the HyperFrames registry (Apache-2.0) under \`templates/registry/\`.
Render stays **local and unlimited** — no Studio, credits, or live catalog.

**Creative Autogenerate** always proposes \`registry\` (\`transition\` + \`captionSkin\` + \`overlays\`) and merges it into \`video.json\` (defaults if the model omits fields). SoftIn slides may omit registry.

## video.json

\`\`\`json
{
  "transition": "dissolve",
  "captionSkin": "kinetic",
  "captions": true,
  "overlays": [
    { "id": "lt-clean-bar", "name": "Title", "role": "Role", "start": 0.5, "dur": 3 }
  ]
}
\`\`\`

| Field | Values |
| --- | --- |
| \`transition\` | \`dissolve\`, \`blur\`, \`zoom\` (creative scene enter/exit) |
| \`captionSkin\` | \`pill\`, \`kinetic\`, \`editorial\`, \`karaoke\` (TTS-timed burn captions) |
| \`captionStyle\` | optional \`{ color, font, weight, italic, size, align, background, backgroundColor }\` overrides |
| \`overlays[].id\` | ${byKind('overlay')} |

## Pack contents (manifest v${m.version || 1})

| Kind | Ids |
| --- | --- |
| overlay | ${byKind('overlay')} |
| caption | ${byKind('caption')} |
| transition | ${byKind('transition')} |
| chart | ${byKind('chart')} |

Chart files are paste-into-\`html\` snippets under \`templates/registry/charts/\`.
Source attribution: \`templates/registry/NOTICE.md\`.

## Out of scope

- HyperFrames Studio / Pro / credits / HeyGen generate
- OpenCut timeline NLE (separate CapCut-style editor — do not merge)
`;
}

const TOPICS = {
  plan: {
    file: 'apexplain-token-mvp.md',
    summary: 'Phased MVP plan: product target, architecture, Phase 1–6 + Remotion-heavy later',
  },
  settings: {
    file: 'settings.md',
    summary: 'Settings: Autogenerate LLM (Gemma/MiniMax) and on-demand TTS (Kokoro/Vocello/Drama + MTR clone)',
  },
  'freeform-patterns': {
    file: null,
    summary: 'Creative free-form beat patterns (html+tweens class recipes)',
    get inline() {
      return freeformPatternsDocBody();
    },
  },
  hyperui: {
    file: null,
    summary: 'Offline HyperUI library (full Tailwind component catalog)',
    get inline() {
      return hyperuiDocsBody();
    },
  },
  registry: {
    file: null,
    summary: 'Offline HyperFrames registry: overlays, transitions, caption skins, charts',
    get inline() {
      return registryDocsBody();
    },
  },
  catalog: {
    file: null,
    summary: 'Master skill catalog injected into Autogenerate (patterns, Speakers, registry)',
    get inline() {
      return masterCatalogDocsBody();
    },
  },
  overview: {
    file: null,
    summary: 'What Apexplain is and how agents should use it',
    inline: `# Apexplain overview

Apexplain turns \`script.md\` + scene content into a kinetic HyperFrames MP4 (GSAP motion + narration + transition SFX).

1. Read \`skills/apexplain/SKILL.md\` (or \`apexplain docs overview\`).
2. \`apexplain init videos/<name> --title "..." --lang en|zh-HK|zh-CN\`
3. Edit \`script.md\` (45–90s) and \`scenes.json\` (visual beat content / layout kinds).
4. Once: \`npm run setup:hyperframes\` (Chrome for Testing; offline after).
5. \`apexplain make videos/<name> --dry-run\` then \`apexplain make videos/<name>\` (creative HyperFrames HTML → local Chrome → MP4, mux VO+SFX). Make also writes native \`compositions/\` next to flattened \`index.html\`. Edit **\`script.md\`** for VO and voice clones. Use \`"visual":"slides"\` in \`video.json\` for SoftIn cards.
6. Or open the UI: \`apexplain ui --port 3847\`. Settings (gear) chooses **Local Gemma** or a **MiniMax API key** for Autogenerate.

Requires Node \`>=22.19\`. Default TTS: \`en\` → Kokoro; \`zh-HK\` → Vocello; \`zh-CN\` → Drama 3 MLX. Settings can select Drama for en/zh-HK, plus a Drama **voice clone** (e.g. MTR Cantonese / 林雪 — local \`ref_audio\`). Drama: \`npm run setup:drama\` + mlx-audio (Python 3.12) on Apple Silicon; optional \`npm run drama:serve\`.
Multi-speaker: \`video.json\` \`speakers\` map + \`{speaker=}\` / \`@id:\` (Kokoro + Drama; Vocello single-voice). Exact Speech: \`exact-speech.md\` (Autogenerate from storyboard + emotions); Export WAV can adopt it or \`script.md\`.
TTS/LLM weights are **not in git** — download on demand. Make/TTS are local-first (HF only with \`APEXPLAIN_ALLOW_HF=1\`). Autogenerate uses the Settings LLM (local Gemma or MiniMax) and **injects \`skills/apexplain/SKILL.md\` into the model system prompt** when writing script + scenes.

Creative default: free-form \`html\` + \`tweens\` (pattern recipes: \`apexplain docs freeform-patterns\`; full HyperUI Tailwind catalog offline after \`npm run setup:hyperui\` — \`apexplain docs hyperui\`). SoftIn layouts when \`"visual":"slides"\`: \`title\`, \`cards\`, \`steps\`, \`compare\`, \`flow\`, \`stat\`, \`chart\`, \`timeline\`, \`quote\`, \`funnel\`, \`split\`, \`figure\`, \`bleed\` (optional \`clipart\` / Lucide \`icon\` / \`"image":"emoji:rocket"\` or \`"image":"assets/name.jpg"\`). Twemoji: \`npm run setup:twemoji\`. Output: \`out/video.mp4\` (+ optional \`out/script.wav\`).
`,
  },
};

export function listTopics() {
  return Object.entries(TOPICS).map(([id, t]) => ({ id, summary: t.summary }));
}

export function getDoc(id) {
  if (!id) {
    const lines = [
      'Apexplain docs. Usage: apexplain docs <id>',
      '',
      ...listTopics().map((t) => `  ${t.id.padEnd(12)} ${t.summary}`),
      '',
      'Also see README.md and docs/apexplain-token-mvp.md in the repo.',
    ];
    return { ok: true, topics: listTopics(), message: lines.join('\n') };
  }

  const topic = TOPICS[id];
  if (!topic) {
    throw new ApexError(`unknown docs topic "${id}"`, {
      code: 'unknown_docs',
      path: `docs/${id}`,
      rule: 'known_topic',
      hint: `Known topics: ${Object.keys(TOPICS).join(', ')}`,
    });
  }

  let body;
  if (topic.inline) {
    body = topic.inline;
  } else {
    const file = path.join(DOCS_DIR, topic.file);
    if (!fs.existsSync(file)) {
      throw new ApexError(`docs file missing: ${topic.file}`, {
        code: 'missing_docs',
        path: path.relative(ROOT, file),
      });
    }
    body = fs.readFileSync(file, 'utf8');
  }

  return { ok: true, id, message: body };
}
