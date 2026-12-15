import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import {
  buildHyperuiCatalog,
  hyperuiAutogenerateGuidance,
  hyperuiDocsBody,
  loadHyperuiUtilitiesCss,
  probeHyperui,
  readHyperuiExample,
  sanitizeHyperuiCssForRender,
} from '../src/hyperui.js';
import { getDoc, listTopics } from '../src/docs.js';
import { buildAutogenerateSystemPrompt } from '../src/skill-guidance.js';

describe('hyperui offline helpers', () => {
  it('builds a catalog from a tiny examples tree', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'apexplain-hyperui-fix-'));
    const ex = path.join(root, 'marketing', 'stats');
    fs.mkdirSync(ex, { recursive: true });
    fs.writeFileSync(
      path.join(ex, '1.html'),
      '<div class="text-4xl font-bold text-white">42%</div>\n',
    );
    fs.writeFileSync(
      path.join(ex, '1-dark.html'),
      '<div class="text-4xl font-bold text-white bg-slate-900">42%</div>\n',
    );
    const catalog = buildHyperuiCatalog(root);
    assert.equal(catalog.components.length, 2);
    assert.equal(catalog.categories.length, 1);
    assert.equal(catalog.categories[0].id, 'marketing/stats');
    assert.equal(catalog.categories[0].darkCount, 1);
    fs.rmSync(root, { recursive: true, force: true });
  });

  it('probe reports not ready without cache', () => {
    const missing = path.join(os.tmpdir(), `apexplain-hyperui-missing-${Date.now()}`);
    const probe = probeHyperui(missing);
    assert.equal(probe.ok, false);
    assert.match(probe.detail, /not ready/i);
    assert.match(hyperuiDocsBody(missing), /Not installed/);
    assert.match(hyperuiAutogenerateGuidance(missing), /not installed/i);
  });

  it('docs topic hyperui is registered', () => {
    assert.ok(listTopics().some((t) => t.id === 'hyperui'));
    const doc = getDoc('hyperui');
    assert.match(doc.message, /HyperUI/);
  });

  it('Autogenerate prompt mentions HyperUI offline status', () => {
    const p = buildAutogenerateSystemPrompt({ lang: 'en', boardActive: false });
    assert.match(p, /HyperUI/);
  });

  it('loadHyperuiUtilitiesCss returns string (empty when missing)', () => {
    const missing = path.join(os.tmpdir(), `apexplain-hyperui-css-${Date.now()}`);
    assert.equal(loadHyperuiUtilitiesCss(missing), '');
  });

  it('sanitizeHyperuiCssForRender drops emoji / SFMono stacks', () => {
    const dirty =
      '--font-sans:ui-sans-serif,system-ui,sans-serif,"Apple Color Emoji","Segoe UI Emoji","Segoe UI Symbol","Noto Color Emoji";' +
      '--font-mono:ui-monospace,SFMono-Regular,Menlo,Monaco,Consolas,"Liberation Mono","Courier New",monospace;';
    const clean = sanitizeHyperuiCssForRender(dirty);
    assert.doesNotMatch(clean, /Apple Color Emoji|Segoe UI Emoji|Noto Color Emoji|SFMono-Regular/);
    assert.match(clean, /--font-sans:ui-sans-serif,system-ui,sans-serif;/);
    assert.match(clean, /--font-mono:ui-monospace,Menlo/);
  });

  it('readHyperuiExample rejects path traversal', () => {
    assert.equal(readHyperuiExample('../etc/passwd'), null);
  });
});
