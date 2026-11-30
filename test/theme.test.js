import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, it } from 'node:test';
import { THEMES } from '../src/theme.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const css = fs.readFileSync(path.join(here, '../src/ui/public/styles.css'), 'utf8');

describe('Apehealth-aligned palette', () => {
  it('studio theme uses parchment cream and gold', () => {
    assert.equal(THEMES.studio.bg, '#f4efe4');
    assert.equal(THEMES.studio.accent, '#d89612');
    assert.equal(THEMES.studio.ink, '#1a1611');
  });

  it('dark theme uses warm brown, not slate', () => {
    assert.equal(THEMES.dark.bg, '#14110c');
    assert.equal(THEMES.dark.accent, '#f0b429');
    assert.equal(THEMES.dark.ink, '#f6edd9');
  });

  it('UI stylesheet declares the same tokens', () => {
    assert.match(css, /--background:\s*#f4efe4/);
    assert.match(css, /--accent:\s*#d89612/);
    assert.match(css, /--font-display:\s*"Fraunces"/);
    assert.match(css, /prefers-color-scheme:\s*dark/);
    assert.match(css, /--background:\s*#14110c/);
  });
});
