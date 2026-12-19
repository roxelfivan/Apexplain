import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import {
  buildExplainerMessages,
  finalizeGeneratedScenes,
  generateExplainer,
  outlineFromStoryboard,
  storyboardIsActive,
  flexibleOutlineSlots,
} from '../src/generate.js';
import { fileURLToPath } from 'node:url';
import {
  loadLlmSettings,
  normalizeLlmSettings,
  publicLlmSettings,
  saveLlmSettings,
} from '../src/llm/config.js';
import { llmReady } from '../src/llm/complete.js';
import { extractReasoning, normalizeLlmScenes, parseLlmExplainer } from '../src/llm/parse.js';

const prevConfig = process.env.APEXPLAIN_CONFIG;
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'apexplain-llm-'));

before(() => {
  process.env.APEXPLAIN_CONFIG = tmp;
  delete process.env.APEXPLAIN_MINIMAX_API_KEY;
  delete process.env.MINIMAX_API_KEY;
});

after(() => {
  if (prevConfig == null) delete process.env.APEXPLAIN_CONFIG;
  else process.env.APEXPLAIN_CONFIG = prevConfig;
});

describe('llm settings', () => {
  it('defaults to local Gemma and stores MiniMax key at 0600', () => {
    const empty = loadLlmSettings();
    assert.equal(empty.provider, 'local-gemma');
    assert.equal(empty.apiKey, '');

    const saved = saveLlmSettings({
      provider: 'minimax',
      apiKey: 'sk-test-secret-key',
    });
    assert.equal(saved.provider, 'minimax');
    assert.equal(saved.model, 'MiniMax-M3');
    assert.match(saved.apiEndpoint, /minimax\.io/);
    assert.equal(saved.apiKey, 'sk-test-secret-key');

    const pub = publicLlmSettings(saved);
    assert.equal(pub.apiKeySet, true);
    assert.equal(pub.apiKeyHint, '••••-key');
    assert.ok(!JSON.stringify(pub).includes('sk-test-secret-key'));

    const file = path.join(tmp, 'llm.json');
    const mode = fs.statSync(file).mode & 0o777;
    assert.equal(mode, 0o600);

    const kept = saveLlmSettings({ provider: 'minimax', apiKey: '' });
    assert.equal(kept.apiKey, 'sk-test-secret-key');
    const cleared = saveLlmSettings({ clearApiKey: true });
    assert.equal(cleared.apiKey, '');
  });

  it('normalizes unknown provider to local-gemma', () => {
    const n = normalizeLlmSettings({ provider: 'openai', apiKey: 'x' });
    assert.equal(n.provider, 'local-gemma');
  });

  it('accepts OpenRouter provider with default endpoint/model', () => {
    const saved = saveLlmSettings({
      provider: 'openrouter',
      apiKey: 'sk-or-test',
    });
    assert.equal(saved.provider, 'openrouter');
    assert.equal(saved.model, 'openrouter/free');
    assert.match(saved.apiEndpoint, /openrouter\.ai/);
    const pub = publicLlmSettings(saved);
    assert.equal(pub.requiresApiKey, true);
    assert.match(pub.label, /OpenRouter/i);
  });
});

describe('parse LLM explainer JSON', () => {
  it('accepts fenced JSON and validates against Apexplain schema', () => {
    const payload = {
      script: `# Cats\n\n## open\n[#hook] Let's talk about cats. [#angle] They are small hunters.\n\n## traits\n[#point] What makes a cat distinct. [#fact] Cats hunt alone. [#more] They hear high sounds.\n\n## close {hold=1.5}\n[#close] Remember cats. [#thanks] Thanks for watching.\n`,
      scenes: {
        open: { layout: 'title', title: 'Cats', subtitle: 'Small hunters' },
        traits: {
          layout: 'cards',
          cue: 'sentence',
          items: [
            { icon: 'heart', text: 'Hunt alone' },
            { icon: 'zap', text: 'Sharp hearing' },
            { icon: 'star', text: 'Thanks' },
          ],
        },
        close: { layout: 'title', title: 'Remember cats', subtitle: 'Thanks' },
      },
    };
    const parsed = parseLlmExplainer('Here you go:\n```json\n' + JSON.stringify(payload) + '\n```\n');
    assert.ok(parsed.script.includes('## open'));
    assert.equal(parsed.scenes.open.layout, 'title');
    assert.equal(parsed.scenes.traits.items.length, 3);
  });

  it('rejects missing script', () => {
    assert.throws(() => parseLlmExplainer('{"scenes":{}}'), /missing string "script"/);
  });

  it('auto-repairs script prose before first scene heading', () => {
    const payload = {
      script: `Here is the narrated script for you:\n\n# Cats\n\n## open\n[#hook] Hello.\n\n## close\n[#close] Bye.\n`,
      scenes: {
        open: { layout: 'title', title: 'Cats', subtitle: 'Hello' },
        close: { layout: 'title', title: 'Bye', subtitle: 'Thanks' },
      },
    };
    const parsed = parseLlmExplainer(JSON.stringify(payload));
    assert.match(parsed.script, /## open/);
    assert.ok(parsed.scriptRepairs?.length);
    assert.equal(parsed.scenes.open.layout, 'title');
  });

  it('does not treat nested motion {fade,slidePx,stagger} as the explainer root', () => {
    // Truncated outer payload: only nested motion objects remain parseable.
    const truncated =
      '{"script":"# Cats\\n\\n## open\\nHello.","scenes":{"open":{"layout":"title","title":"Cats","motion":{"fade":0.45,"slidePx":10,"stagger":0.07},"subtitle":"Hi"},"close":{"layout":"title","motion":{"fade":0.4,"slidePx":8,"stagger":0.06}';
    assert.throws(() => parseLlmExplainer(truncated), /truncated|no explainer JSON|parse failed/i);
    assert.throws(
      () => parseLlmExplainer('{"fade":0.45,"slidePx":12,"stagger":0.07}'),
      /parse failed|not a JSON|explainer/i,
    );
    // Full payload still wins when motion nests sit beside a later complete object.
    const good = {
      script: `# Cats\n\n## open\n[#hook] Hello.\n\n## close\n[#close] Bye.\n`,
      scenes: {
        open: {
          layout: 'title',
          title: 'Cats',
          subtitle: 'Hi',
          motion: { fade: 0.45, slidePx: 10, stagger: 0.07 },
        },
        close: { layout: 'title', title: 'Bye', subtitle: 'Thanks' },
      },
    };
    const noisy =
      `noise {"fade":0.45,"slidePx":12,"stagger":0.07}\n` + JSON.stringify(good);
    const parsed = parseLlmExplainer(noisy);
    assert.match(parsed.script, /## open/);
  });

  it('accepts optional exactSpeech string', () => {
    const payload = {
      script: `# Cats\n\n## open\n[#hook] Hello.\n\n## close\n[#close] Bye.\n`,
      scenes: {
        open: { layout: 'title', title: 'Cats', subtitle: 'Hello' },
        close: { layout: 'title', title: 'Bye', subtitle: 'Thanks' },
      },
      exactSpeech: `# Exact\n\n## open\n[calm] Hello exact. [pause]\n\n## close\nBye exact.\n`,
    };
    const parsed = parseLlmExplainer(JSON.stringify(payload));
    assert.match(parsed.exactSpeech, /Hello exact/);
    assert.match(parsed.script, /## open/);
  });

  it('accepts script.md alias and prefers explainer JSON over echoed outline', () => {
    const payload = {
      'script.md': `# Cats\n\n## open\n[#hook] Hello.\n\n## close\n[#close] Bye.\n`,
      scenes: {
        open: { layout: 'title', title: 'Cats', subtitle: 'Hello' },
        close: { layout: 'title', title: 'Bye', subtitle: 'Thanks' },
      },
    };
    const echoed =
      `Here:\n` +
      JSON.stringify({ title: 'Cats', outline: [], speakers: [{ id: 'host' }], contentQuota: {} }) +
      `\n` +
      JSON.stringify(payload);
    const parsed = parseLlmExplainer(echoed);
    assert.match(parsed.script, /## open/);
    assert.equal(parsed.scenes.open.layout, 'title');
  });

  it('extractReasoning separates think blocks from JSON body', () => {
    const { reasoning, body } = extractReasoning(
      `<think>\nPlan the outline carefully.\n</think>\n{"script":"x","scenes":{}}`,
    );
    assert.match(reasoning, /Plan the outline/);
    assert.equal(body, '{"script":"x","scenes":{}}');
  });

  it('strips MiniMax <think> reasoning that contains brace noise like {spoken}', () => {
    const payload = {
      script: `# Cat\n\n## open\n[#hook] Hello cat. [#angle] More cat.\n\n## close {hold=1}\n[#close] Bye. [#thanks] Thanks.\n`,
      scenes: {
        open: { layout: 'title', title: 'Cat', subtitle: 'Hello' },
        close: { layout: 'title', title: 'Bye', subtitle: 'Thanks' },
      },
    };
    const text =
      `<think>\nOptional {spoken} and [pause]. Return { "script": "…" } only.\n</think>\n` +
      JSON.stringify(payload);
    const parsed = parseLlmExplainer(text);
    assert.match(parsed.script, /Hello cat/);
    assert.equal(parsed.scenes.open.layout, 'title');
  });

  it('drops misplaced scenes.motion motion blobs', () => {
    const payload = {
      script: `# Cats\n\n## open\n[#hook] Hello.\n\n## traits\n[#a] One. [#b] Two.\n\n## close\n[#close] Bye.\n`,
      scenes: {
        open: { layout: 'title', title: 'Cats', subtitle: 'Hi' },
        traits: {
          layout: 'cards',
          cue: 'sentence',
          items: [
            { text: 'Hunt alone', icon: 'heart' },
            { text: 'Sharp hearing', icon: 'zap' },
          ],
        },
        close: { layout: 'title', title: 'Bye', subtitle: 'Thanks' },
        motion: { fade: 0.45, slidePx: 12, stagger: 0.07 },
      },
    };
    const parsed = parseLlmExplainer(JSON.stringify(payload));
    assert.equal(parsed.scenes.motion, undefined);
    assert.equal(parsed.scenes.open.layout, 'title');
  });

  it('coerces item label/title into required text', () => {
    const payload = {
      script: `# Cats\n\n## open\n[#hook] Hello.\n\n## traits\n[#a] One. [#b] Two.\n\n## close\n[#close] Bye.\n`,
      scenes: {
        open: { layout: 'title', title: 'Cats', subtitle: 'Hi' },
        traits: {
          layout: 'cards',
          cue: 'sentence',
          items: [
            { label: 'Hunt alone', icon: 'heart' },
            { title: 'Sharp hearing', icon: 'zap' },
          ],
        },
        close: { layout: 'title', title: 'Bye', subtitle: 'Thanks' },
      },
    };
    const parsed = parseLlmExplainer(JSON.stringify(payload));
    assert.equal(parsed.scenes.traits.items[0].text, 'Hunt alone');
    assert.equal(parsed.scenes.traits.items[1].text, 'Sharp hearing');
  });

  it('coerces narration-text cue values to "sentence"', () => {
    const payload = {
      script: `# Cat\n\n## open\n[#hook] Hello. [#angle] More.\n\n## traits\n[#point] One. [#fact] Two. [#more] Three.\n\n## close {hold=1}\n[#close] Bye. [#thanks] Thanks.\n`,
      scenes: {
        open: { layout: 'title', title: 'Cat', subtitle: 'Hello', cue: 'ignore me' },
        traits: {
          layout: 'cards',
          cue: 'A cat is a small mammal.',
          items: [
            { icon: 'heart', text: 'One' },
            { icon: 'zap', text: 'Two' },
            { icon: 'star', text: 'Three' },
          ],
        },
        close: { layout: 'title', title: 'Bye', subtitle: 'Thanks' },
      },
    };
    const parsed = parseLlmExplainer(JSON.stringify(payload));
    assert.equal(parsed.scenes.traits.cue, 'sentence');
    assert.equal(parsed.scenes.open.cue, undefined);
  });
});

describe('normalizeLlmScenes', () => {
  it('defaults item layouts to cue sentence and strips cue on title', () => {
    const n = normalizeLlmScenes({
      open: { layout: 'title', title: 'T', cue: 'nope' },
      mid: { layout: 'steps', items: [{ text: 'a' }] },
    });
    assert.equal(n.open.cue, undefined);
    assert.equal(n.mid.cue, 'sentence');
  });

  it('remaps Lucide-ish clipart names like map → globe-wire', () => {
    const n = normalizeLlmScenes({
      mid: { layout: 'steps', items: [{ text: 'Tokyo', clipart: 'map' }] },
    });
    assert.equal(n.mid.items[0].clipart, 'globe-wire');
  });

  it('strips item clipart on dense flow/steps lists to avoid overflow', () => {
    const n = normalizeLlmScenes({
      a: {
        layout: 'flow',
        cue: 'sentence',
        items: [
          { text: 'A', icon: 'plane', clipart: 'nodes' },
          { text: 'B', icon: 'map', clipart: 'stack' },
          { text: 'C', icon: 'train' },
          { text: 'D', icon: 'bus', clipart: 'nodes' },
        ],
      },
    });
    assert.equal(n.a.items[0].clipart, undefined);
    assert.equal(n.a.items[0].icon, 'plane');
    assert.equal(n.a.items[3].clipart, undefined);
    assert.equal(n.a.items[2].icon, 'train-front');
  });

  it('coerces image refs and drops hopeless ones', () => {
    const n = normalizeLlmScenes({
      open: { layout: 'title', title: 'T', image: ':fire:' },
      mid: {
        layout: 'steps',
        items: [
          { text: 'ok', image: 'emoji:rocket' },
          { text: 'bare', image: 'dart' },
          { text: 'bad', image: '!!!nope!!!' },
        ],
      },
    });
    assert.equal(n.open.image, 'emoji:fire');
    assert.equal(n.mid.items[0].image, 'emoji:rocket');
    assert.equal(n.mid.items[1].image, 'emoji:dart');
    assert.equal(n.mid.items[2].image, undefined);
  });

  it('fills emoji fallback on photo-first layouts missing image', () => {
    const n = normalizeLlmScenes({
      s: { layout: 'split', title: 'Photo', text: 'Claim' },
      f: { layout: 'figure', text: 'Caption' },
      b: { layout: 'bleed', title: 'Cover' },
      keep: { layout: 'split', title: 'Has', text: 'x', image: 'assets/a.jpg' },
    });
    assert.equal(n.s.image, 'emoji:camera');
    assert.equal(n.f.image, 'emoji:camera');
    assert.equal(n.b.image, 'emoji:camera');
    assert.equal(n.keep.image, 'assets/a.jpg');
  });
});

describe('storyboard outline', () => {
  it('ignores empty / comment-only template storyboards', () => {
    assert.equal(
      storyboardIsActive('# Storyboard (optional)\n\n<!-- note -->\n'),
      false,
    );
  });

  it('builds outline from ## beats and injects storyboard into messages', () => {
    const board = `## open — Hook\nSay what a cat is\n\n## traits\nWhiskers and claws\n\n## close\nThanks\n`;
    assert.equal(storyboardIsActive(board), true);
    const outline = outlineFromStoryboard(board, { intent: 'definition', subject: 'cat', lang: 'en' });
    assert.equal(outline[0].id, 'open');
    assert.equal(outline[0].role, 'open');
    assert.equal(outline[1].id, 'traits');
    assert.equal(outline[2].role, 'close');
    const msgs = buildExplainerMessages({
      topic: 'What is a cat?',
      subject: 'cat',
      intent: 'definition',
      outline,
      lang: 'en',
      storyboard: board,
    });
    assert.match(msgs[1].content, /storyboard/);
    assert.match(msgs[1].content, /Whiskers and claws/);
    assert.match(msgs[1].content, /"outlineMode": "fixed"/);
    // System prompt is derived from skills/apexplain/SKILL.md (Creative lean when slides off)
    assert.match(msgs[0].content, /Apexplain|Creative free-form/);
    assert.match(msgs[0].content, /Never invent numbers|never invent stat/i);
  });

  it('empty storyboard uses invent-arc (no canned TOC outline)', () => {
    const msgs = buildExplainerMessages({
      topic: 'Celebrate CCC',
      subject: 'Celebrate CCC',
      intent: 'topic',
      outline: flexibleOutlineSlots(60, 'zh-HK'),
      lang: 'zh-HK',
      targetSeconds: 60,
    });
    assert.match(msgs[1].content, /"outlineMode": "invent"/);
    assert.match(msgs[1].content, /INVENT the full arc|arcPick/);
    assert.match(msgs[1].content, /invent-middle-/);
    assert.doesNotMatch(msgs[1].content, /"heading": "值得記住"/);
    assert.doesNotMatch(msgs[1].content, /Celebrate CCC常見誤解/);
  });

  it('generateExplainer invent-arc derives outline from LLM script', async () => {
    const complete = async (messages) => {
      // Check user payload directly — JSON.stringify(messages) escapes inner quotes.
      assert.match(messages[1].content, /"outlineMode": "invent"/);
      assert.match(messages[1].content, /arcPick|INVENT the full arc/);
      return JSON.stringify({
        script:
          '# CCC\n\n## open\nHook line one. Hook line two.\n\n## why-ccc\nMiddle A. Middle B. Middle C.\n\n## close\nTakeaway one. Takeaway two.\n',
        scenes: {
          open: {
            html: '<h1 class="headline">CCC</h1>',
            tweens: [{ sel: '.headline', sentence: 0, dur: 0.5, from: { autoAlpha: 0 }, to: { autoAlpha: 1 } }],
          },
          'why-ccc': {
            html: '<div class="card">Why</div>',
            tweens: [{ sel: '.card', sentence: 0, dur: 0.5, from: { autoAlpha: 0 }, to: { autoAlpha: 1 } }],
          },
          close: {
            html: '<p class="quote-text">Done</p>',
            tweens: [{ sel: '.quote-text', sentence: 0, dur: 0.5, from: { autoAlpha: 0 }, to: { autoAlpha: 1 } }],
          },
        },
        exactSpeech: '',
      });
    };
    const g = await generateExplainer({
      title: 'Celebrate CCC',
      lang: 'zh-HK',
      targetSeconds: 45,
      complete,
    });
    assert.equal(g.inventArc, true);
    assert.ok(g.outline.some((b) => b.id === 'why-ccc'));
    assert.doesNotMatch(g.outline.map((b) => b.heading).join(' '), /值得記住|常見誤解/);
    // Creative free-form always fills registry even when the model omits it.
    assert.equal(g.registry?.transition, 'dissolve');
    assert.equal(g.registry?.captionSkin, 'kinetic');
    assert.ok(g.registry?.overlays?.length >= 1);
  });

  it('stamps Speakers cast into script when LLM omits markup', async () => {
    const complete = async () =>
      JSON.stringify({
        script: `# Celebrate\n\n## open\nHello brothers.\n\n## middle\nFirst idea. Second idea.\n\n## close\nBye.\n`,
        scenes: {
          open: { layout: 'title', title: 'Hi', subtitle: 'There' },
          middle: { layout: 'steps', cue: 'sentence', items: [{ text: 'A' }, { text: 'B' }] },
          close: { layout: 'title', title: 'Bye', subtitle: 'End' },
        },
        exactSpeech: '',
      });
    const g = await generateExplainer({
      title: 'Celebrate CCC',
      lang: 'zh-HK',
      storyboard: '## open\nHook\n\n## middle\nBody\n\n## close\nOutro\n',
      speakers: {
        host: { label: '主持', drama: 'thomas' },
        guest: { label: '嘉賓', drama: 'liuman' },
      },
      complete,
    });
    assert.match(g.script, /\{speaker=host\}|@host:/);
    assert.match(g.script, /\{speaker=guest\}|@guest:/);
  });

  it('forces Speakers-tab casting into LLM system + user messages', () => {
    const outline = [
      { id: 'open', role: 'open', heading: 'Hook', relation: 'other' },
      { id: 'middle', role: 'middle', heading: 'Body', relation: 'how' },
      { id: 'close', role: 'close', heading: 'Outro', relation: 'other' },
    ];
    const msgs = buildExplainerMessages({
      topic: 'Celebrate CCC',
      subject: 'ccc',
      intent: 'process',
      outline,
      lang: 'zh-HK',
      storyboard: '## open\nHook only\n\n## middle\nBody\n\n## close\nOutro\n',
      speakers: {
        host: { label: '主持', drama: 'thomas' },
        guest: { label: '嘉賓', drama: 'liuman' },
      },
    });
    // Master catalog (system) + payload.speakerPick (user) both confine Speakers-tab ids.
    assert.match(msgs[0].content, /### Speakers \(HARD — Speakers tab only\)/);
    assert.match(msgs[0].content, /Cast ONLY these ids/);
    assert.match(msgs[0].content, /host=主持, guest=嘉賓/);
    assert.match(msgs[1].content, /HARD Speakers confinement/);
    assert.match(msgs[1].content, /Speakers-tab ids \[host, guest\]/);
    assert.match(msgs[1].content, /EVERY Speakers id|every id ≥1 turn/i);
    assert.doesNotMatch(msgs[1].content, /Use them only if the brief asks/);
  });

  it('passes storyboard into generateExplainer complete()', async () => {
    let saw = '';
    const complete = async (messages) => {
      saw = JSON.stringify(messages);
      return JSON.stringify({
        script: `# Cat\n\n## open\nHello.\n\n## close {hold=1}\nBye.\n`,
        scenes: {
          open: { layout: 'title', title: 'Cat', subtitle: 'Hi' },
          close: { layout: 'title', title: 'Bye', subtitle: 'Thanks' },
        },
      });
    };
    const g = await generateExplainer({
      title: 'What is a cat?',
      storyboard: '## open\nHook\n\n## close\nOutro\n',
      complete,
    });
    assert.equal(g.storyboard, true);
    assert.match(saw, /storyboard/);
    assert.match(saw, /Use the storyboard as the base/);
  });

  it('returns exactSpeech from injected complete when storyboard is active', async () => {
    const complete = async () =>
      JSON.stringify({
        script: `# Cat\n\n## open\n[#hook] Hello cats.\n\n## close {hold=1}\n[#close] Bye.\n`,
        scenes: {
          open: { layout: 'title', title: 'Cat', subtitle: 'Hi' },
          close: { layout: 'title', title: 'Bye', subtitle: 'Thanks' },
        },
        exactSpeech: `# Exact\n\n## open\n[calm] Hello cats. [pause]\n\n## close\nBye.\n`,
      });
    const g = await generateExplainer({
      title: 'What is a cat?',
      storyboard: '## open\nHello cats.\n\n## close\nBye.\n',
      complete,
    });
    assert.equal(g.storyboard, true);
    assert.match(g.exactSpeech, /\[calm\] Hello cats/);
    assert.match(g.script, /Hello cats/);
  });

  it('stub LLM mirrors script into exactSpeech when storyboard is active', async () => {
    const prev = process.env.APEXPLAIN_LLM;
    process.env.APEXPLAIN_LLM = 'mock';
    try {
      const g = await generateExplainer({
        title: 'What is a cat?',
        storyboard: '## open\nSay this exact line.\n\n## close\nEnd here.\n',
      });
      assert.ok(g.exactSpeech && g.exactSpeech.trim());
      assert.match(g.exactSpeech, /## /);
      assert.match(g.exactSpeech, /\[pause\]/);
    } finally {
      if (prev == null) delete process.env.APEXPLAIN_LLM;
      else process.env.APEXPLAIN_LLM = prev;
    }
  });
});

describe('generateExplainer LLM backend', () => {
  it('uses injected complete() instead of Wikipedia', async () => {
    let calls = 0;
    const complete = async () => {
      calls += 1;
      return JSON.stringify({
        script: `# Leap years\n\n## open\n[#hook] Let's talk about leap years. [#angle] Calendars drift.\n\n## cause\n[#point] Why it happens. [#fact] Earth takes longer than 365 days. [#more] Extra days catch up.\n\n## close {hold=1.5}\n[#close] Hold onto the extra day. [#thanks] Thanks for watching.\n`,
        scenes: {
          open: { layout: 'title', title: 'Leap years', subtitle: 'Calendars drift' },
          cause: {
            layout: 'flow',
            cue: 'sentence',
            items: [
              { icon: 'globe', text: 'Orbit is ~365.24 days' },
              { icon: 'calendar', text: 'Year is 365 days' },
              { icon: 'clock', text: 'Leap day catches up' },
            ],
          },
          close: { layout: 'title', title: 'Extra day', subtitle: 'Thanks' },
        },
      });
    };
    const g = await generateExplainer({
      title: 'Why leap years exist',
      lang: 'en',
      complete,
    });
    assert.equal(calls, 1);
    assert.equal(g.source, 'injected');
    assert.match(g.script, /leap years/i);
    assert.equal(g.scenes.cause.layout, 'flow');
    // Post-assign fills emoji on every list item + title heroes when Twemoji is ready.
    for (const it of g.scenes.cause.items) {
      assert.match(it.image, /^emoji:/);
    }
    assert.match(g.scenes.open.image, /^emoji:/);
    assert.match(g.scenes.close.image, /^emoji:/);
  });

  it('assigns project photos before emoji when projectRoot is set', async () => {
    const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
    const sample = path.join(root, 'test', 'fixtures', 'images', 'sample.png');
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'apexplain-gen-assets-'));
    fs.mkdirSync(path.join(dir, 'assets'), { recursive: true });
    fs.copyFileSync(sample, path.join(dir, 'assets', 'open.png'));
    fs.copyFileSync(sample, path.join(dir, 'assets', 'extra.png'));

    const complete = async () =>
      JSON.stringify({
        script: `# Leap years\n\n## open\n[#hook] Leap years. [#angle] Drift.\n\n## cause\n[#point] Why. [#fact] Orbit. [#more] Catch up.\n\n## close {hold=1.5}\n[#close] Extra day. [#thanks] Thanks.\n`,
        scenes: {
          open: { layout: 'title', title: 'Leap years', subtitle: 'Drift' },
          cause: {
            layout: 'flow',
            cue: 'sentence',
            items: [
              { icon: 'globe', text: 'Orbit' },
              { icon: 'calendar', text: 'Year' },
              { icon: 'clock', text: 'Leap day' },
            ],
          },
          close: { layout: 'title', title: 'Extra day', subtitle: 'Thanks' },
        },
      });

    const g = await generateExplainer({
      title: 'Why leap years exist',
      lang: 'en',
      projectRoot: dir,
      complete,
    });
    assert.equal(g.scenes.open.image, 'assets/open.png');
    assert.ok(g.assetsAssigned >= 2);
    // Remaining empty slots still get emoji; photo slots stay assets/.
    const causeImages = g.scenes.cause.items.map((it) => it.image);
    assert.ok(causeImages.some((img) => img === 'assets/extra.png'));
    assert.ok(causeImages.some((img) => /^emoji:/.test(img)));
    assert.match(g.scenes.close.image, /^emoji:/);
  });

  it('finalizeGeneratedScenes prefers assets over emoji on the same slot', async () => {
    const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
    const sample = path.join(root, 'test', 'fixtures', 'images', 'sample.png');
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'apexplain-finalize-'));
    fs.mkdirSync(path.join(dir, 'assets'), { recursive: true });
    fs.copyFileSync(sample, path.join(dir, 'assets', 'open.png'));
    const { scenes, assetsAssigned } = await finalizeGeneratedScenes(
      { open: { layout: 'title', title: 'Hi', subtitle: 'There' } },
      [{ id: 'open', role: 'open', layout: 'title' }],
      {
        projectRoot: dir,
        // Force heuristic path (no real LLM match) via failing matcher.
        complete: async () => {
          throw new Error('no match llm');
        },
      },
    );
    assert.equal(assetsAssigned, 1);
    assert.equal(scenes.open.image, 'assets/open.png');
  });

  it('injects tagged asset catalog into the draft prompt', async () => {
    let firstUser = '';
    const complete = async (msgs) => {
      firstUser = msgs.find((m) => m.role === 'user')?.content || '';
      return JSON.stringify({
        script: `# Cat\n\n## open\n[#hook] Cats. [#angle] Pets.\n\n## close {hold=1}\n[#close] Bye. [#thanks] Thanks.\n`,
        scenes: {
          open: { layout: 'title', title: 'Cat', subtitle: 'Pet', image: 'assets/cat.png' },
          close: { layout: 'title', title: 'Bye', subtitle: 'Thanks' },
        },
      });
    };
    const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
    const sample = path.join(root, 'test', 'fixtures', 'images', 'sample.png');
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'apexplain-catalog-'));
    fs.mkdirSync(path.join(dir, 'assets'), { recursive: true });
    fs.copyFileSync(sample, path.join(dir, 'assets', 'cat.png'));

    await generateExplainer({
      title: 'What is a cat?',
      lang: 'en',
      projectRoot: dir,
      complete,
      completeVision: async () =>
        JSON.stringify({ description: 'orange tabby cat', tags: ['cat', 'pet', 'animal'] }),
      completeMatch: async () => JSON.stringify({ assignments: [] }),
    });
    assert.match(firstUser, /"assets"/);
    assert.match(firstUser, /assets\/cat\.png/);
    assert.match(firstUser, /orange tabby cat/);
    assert.match(firstUser, /assetPick/);
  });

  it('LLM match places a tagged photo on the requested slot', async () => {
    const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
    const sample = path.join(root, 'test', 'fixtures', 'images', 'sample.png');
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'apexplain-llm-match-'));
    fs.mkdirSync(path.join(dir, 'assets'), { recursive: true });
    fs.copyFileSync(sample, path.join(dir, 'assets', 'orbit.png'));

    const complete = async () =>
      JSON.stringify({
        script: `# Leap\n\n## open\n[#hook] Hi. [#angle] Drift.\n\n## cause\n[#point] Orbit. [#fact] Year. [#more] Leap.\n\n## close {hold=1}\n[#close] Bye. [#thanks] Thanks.\n`,
        scenes: {
          open: { layout: 'title', title: 'Leap', subtitle: 'Drift' },
          cause: {
            layout: 'flow',
            cue: 'sentence',
            items: [
              { icon: 'globe', text: 'Orbit' },
              { icon: 'calendar', text: 'Year' },
              { icon: 'clock', text: 'Leap day' },
            ],
          },
          close: { layout: 'title', title: 'Bye', subtitle: 'Thanks' },
        },
      });

    const g = await generateExplainer({
      title: 'Why leap years exist',
      lang: 'en',
      projectRoot: dir,
      complete,
      completeVision: async () =>
        JSON.stringify({ description: 'earth orbit diagram', tags: ['orbit', 'earth', 'space'] }),
      completeMatch: async () =>
        JSON.stringify({
          assignments: [{ image: 'assets/orbit.png', sceneId: 'cause', slot: 'item:0' }],
        }),
    });
    assert.equal(g.scenes.cause.items[0].image, 'assets/orbit.png');
    assert.ok(g.assetsAssigned >= 1);
  });

  it('retries once when the first completion is not JSON', async () => {
    let calls = 0;
    const complete = async () => {
      calls += 1;
      if (calls === 1) return 'sorry, here is a poem';
      return JSON.stringify({
        script: `# Cat\n\n## open\nHello cat. More cat.\n\n## close {hold=1}\nBye cat. Thanks.\n`,
        scenes: {
          open: { layout: 'title', title: 'Cat', subtitle: 'Hello' },
          close: { layout: 'title', title: 'Bye', subtitle: 'Thanks' },
        },
      });
    };
    const g = await generateExplainer({ title: 'What is a cat?', complete });
    assert.equal(calls, 2);
    assert.match(g.script, /Hello cat/);
  });

  it('puts hard length + minSentences into the first draft prompt (no length rewrite)', async () => {
    let calls = 0;
    let firstUser = '';
    let system = '';
    const complete = async (msgs) => {
      calls += 1;
      system = msgs.find((m) => m.role === 'system')?.content || '';
      firstUser = msgs.find((m) => m.role === 'user')?.content || '';
      return JSON.stringify({
        script:
          '# Cat\n\n## open\n[#hook] Cats are companions. [#angle] People keep them.\n\n' +
          '## close {hold=1}\n[#close] Thanks. [#thanks] Bye.\n',
        scenes: {
          open: { layout: 'title', title: 'Cat', subtitle: 'Pet' },
          close: { layout: 'title', title: 'Thanks', subtitle: 'Bye' },
        },
      });
    };
    const g = await generateExplainer({
      title: 'What is a cat?',
      lang: 'en',
      targetSeconds: 90,
      complete,
    });
    assert.equal(calls, 1);
    assert.equal(g.lengthRewritten, undefined);
    assert.match(firstUser, /HARD length requirement/i);
    assert.match(firstUser, /minSentences/i);
    assert.match(firstUser, /minWords/i);
    assert.match(firstUser, /scriptSkeleton/i);
    assert.match(firstUser, /"targetSeconds": 90/);
    assert.match(system, /LENGTH \(read first/i);
  });
});

describe('llmReady mock', () => {
  it('treats APEXPLAIN_LLM=mock as ready', () => {
    const prev = process.env.APEXPLAIN_LLM;
    process.env.APEXPLAIN_LLM = 'mock';
    try {
      const r = llmReady({ provider: 'minimax', apiKey: '' });
      assert.equal(r.ok, true);
      assert.equal(r.provider, 'mock');
    } finally {
      if (prev == null) delete process.env.APEXPLAIN_LLM;
      else process.env.APEXPLAIN_LLM = prev;
    }
  });
});
