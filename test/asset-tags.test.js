import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, it } from 'node:test';
import {
  applyAssetAssignments,
  assignAssetsWithLlm,
  loadAssetTags,
  saveAssetTags,
  tagProjectAssets,
} from '../src/asset-tags.js';
import { flattenMessageContent } from '../src/llm/gemma.js';
import {
  completeMinimax,
  isMinimaxVisionModel,
  resolveMinimaxVisionModel,
  setMinimaxFetchForTests,
} from '../src/llm/minimax.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const sample = path.join(root, 'test', 'fixtures', 'images', 'sample.png');

function tempProject() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'apexplain-tags-'));
  fs.mkdirSync(path.join(dir, 'assets'), { recursive: true });
  return dir;
}

describe('MiniMax vision model helpers', () => {
  it('detects vision-capable models', () => {
    assert.equal(isMinimaxVisionModel('MiniMax-M3'), true);
    assert.equal(isMinimaxVisionModel('MiniMax-M3.1-Flash'), true);
    assert.equal(isMinimaxVisionModel('MiniMax-M2.7'), false);
    assert.equal(resolveMinimaxVisionModel('MiniMax-M2.7'), 'MiniMax-M3');
    assert.equal(resolveMinimaxVisionModel('MiniMax-M3.1-Flash'), 'MiniMax-M3.1-Flash');
  });

  it('passes multimodal content arrays through to the request body', async () => {
    let body;
    setMinimaxFetchForTests(async (_url, init) => {
      body = JSON.parse(init.body);
      return {
        ok: true,
        status: 200,
        async text() {
          return JSON.stringify({
            choices: [{ message: { content: '{"description":"ok","tags":["x"]}' } }],
          });
        },
      };
    });
    try {
      const messages = [
        {
          role: 'user',
          content: [
            { type: 'text', text: 'tag this' },
            { type: 'image_url', image_url: { url: 'data:image/png;base64,aa', detail: 'low' } },
          ],
        },
      ];
      const text = await completeMinimax(messages, {
        apiKey: 'test-key',
        apiEndpoint: 'https://api.minimax.io/v1',
        model: 'MiniMax-M2.7',
      }, { model: 'MiniMax-M3', maxTokens: 400, log: () => {}, stream: false });
      assert.match(text, /description/);
      assert.equal(body.model, 'MiniMax-M3');
      assert.equal(body.messages[0].content[0].type, 'text');
      assert.equal(body.messages[0].content[1].type, 'image_url');
      assert.equal(body.messages[0].content[1].image_url.detail, 'low');
    } finally {
      setMinimaxFetchForTests(null);
    }
  });
});

describe('flattenMessageContent', () => {
  it('keeps strings and flattens multimodal parts without images', () => {
    assert.equal(flattenMessageContent('hello'), 'hello');
    assert.equal(
      flattenMessageContent([
        { type: 'text', text: 'Describe this' },
        { type: 'image_url', image_url: { url: 'data:image/png;base64,xx' } },
      ]),
      'Describe this',
    );
  });
});

describe('asset tag cache', () => {
  it('reuses cache on unchanged files and re-tags after mtime change', async () => {
    const dir = tempProject();
    fs.copyFileSync(sample, path.join(dir, 'assets', 'shot.png'));
    let visionCalls = 0;
    const completeVision = async () => {
      visionCalls += 1;
      return JSON.stringify({ description: 'test photo', tags: ['test', 'photo'] });
    };

    const first = await tagProjectAssets(dir, { completeVision, log: () => {} });
    assert.equal(first.catalog.length, 1);
    assert.equal(first.tagged, 1);
    assert.equal(first.catalog[0].description, 'test photo');
    assert.equal(visionCalls, 1);

    const second = await tagProjectAssets(dir, { completeVision, log: () => {} });
    assert.equal(second.cached, 1);
    assert.equal(second.tagged, 0);
    assert.equal(visionCalls, 1);

    // Bump mtime/size so cache misses.
    const abs = path.join(dir, 'assets', 'shot.png');
    const buf = fs.readFileSync(abs);
    fs.writeFileSync(abs, Buffer.concat([buf, Buffer.from([0])]));
    const third = await tagProjectAssets(dir, { completeVision, log: () => {} });
    assert.equal(third.tagged, 1);
    assert.equal(visionCalls, 2);
  });

  it('falls back to filename tags without vision', async () => {
    const dir = tempProject();
    fs.copyFileSync(sample, path.join(dir, 'assets', 'earth-orbit.png'));
    const prevKey = process.env.APEXPLAIN_MINIMAX_API_KEY;
    const prevKey2 = process.env.MINIMAX_API_KEY;
    delete process.env.APEXPLAIN_MINIMAX_API_KEY;
    delete process.env.MINIMAX_API_KEY;
    try {
      // Empty settings + no vision injector → filename tags
      const { catalog, source } = await tagProjectAssets(dir, {
        settings: { provider: 'local-gemma', apiKey: '', apiEndpoint: '', model: '' },
        log: () => {},
      });
      assert.equal(source, 'filename');
      assert.equal(catalog[0].relative, 'assets/earth-orbit.png');
      assert.ok(catalog[0].tags.includes('earth') || /earth/i.test(catalog[0].description));
      const store = loadAssetTags(dir);
      assert.ok(store.files['earth-orbit.png']);
    } finally {
      if (prevKey != null) process.env.APEXPLAIN_MINIMAX_API_KEY = prevKey;
      if (prevKey2 != null) process.env.MINIMAX_API_KEY = prevKey2;
    }
  });

  it('save/load round-trips', () => {
    const dir = tempProject();
    saveAssetTags(dir, {
      files: {
        'a.png': { mtimeMs: 1, size: 2, description: 'A', tags: ['a'] },
      },
    });
    const loaded = loadAssetTags(dir);
    assert.equal(loaded.files['a.png'].description, 'A');
  });
});

describe('applyAssetAssignments', () => {
  it('applies valid slots and skips used or invalid ones', () => {
    const dir = tempProject();
    fs.copyFileSync(sample, path.join(dir, 'assets', 'a.png'));
    fs.copyFileSync(sample, path.join(dir, 'assets', 'b.png'));
    const scenes = {
      open: { layout: 'title', title: 'Hi' },
      body: {
        layout: 'steps',
        items: [{ text: 'One' }, { text: 'Two' }],
      },
    };
    const { scenes: next, assigned } = applyAssetAssignments(dir, scenes, [
      { image: 'assets/a.png', sceneId: 'open', slot: 'scene' },
      { image: 'assets/a.png', sceneId: 'body', slot: 'item:0' }, // already used
      { image: 'assets/b.png', sceneId: 'body', slot: 'item:1' },
      { image: 'assets/missing.png', sceneId: 'body', slot: 'item:0' },
      { image: 'assets/b.png', sceneId: 'nope', slot: 'scene' },
    ]);
    assert.equal(next.open.image, 'assets/a.png');
    assert.equal(next.body.items[1].image, 'assets/b.png');
    assert.equal(assigned.length, 2);
  });
});

describe('assignAssetsWithLlm', () => {
  it('uses LLM assignments when provided', async () => {
    const dir = tempProject();
    fs.copyFileSync(sample, path.join(dir, 'assets', 'diagram.png'));
    const scenes = {
      open: { layout: 'title', title: 'Intro' },
      cause: {
        layout: 'flow',
        items: [{ text: 'Orbit' }, { text: 'Year' }],
      },
    };
    const { scenes: next, assigned, source } = await assignAssetsWithLlm(dir, scenes, {
      catalog: [
        {
          relative: 'assets/diagram.png',
          filename: 'diagram.png',
          description: 'orbit diagram',
          tags: ['orbit'],
        },
      ],
      scriptIds: ['open', 'cause'],
      complete: async () =>
        JSON.stringify({
          assignments: [{ image: 'assets/diagram.png', sceneId: 'cause', slot: 'item:0' }],
        }),
      log: () => {},
    });
    assert.equal(source, 'llm');
    assert.equal(assigned.length, 1);
    assert.equal(next.cause.items[0].image, 'assets/diagram.png');
  });

  it('falls back to heuristic when LLM fails', async () => {
    const dir = tempProject();
    fs.copyFileSync(sample, path.join(dir, 'assets', 'open.png'));
    const scenes = { open: { layout: 'title', title: 'Hi' } };
    const { scenes: next, source } = await assignAssetsWithLlm(dir, scenes, {
      catalog: [
        {
          relative: 'assets/open.png',
          filename: 'open.png',
          description: 'title card',
          tags: ['open'],
        },
      ],
      complete: async () => {
        throw new Error('boom');
      },
      log: () => {},
    });
    assert.equal(source, 'heuristic');
    assert.equal(next.open.image, 'assets/open.png');
  });
});
