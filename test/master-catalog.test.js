import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { buildMasterSkillCatalog } from '../src/master-catalog.js';
import { FREEFORM_PATTERN_IDS } from '../src/hyperframes/creative-classes.js';

describe('master-catalog', () => {
  it('lists free-form patterns, registry, and Speakers confinement', () => {
    const cat = buildMasterSkillCatalog({
      slidesMode: false,
      speakerIds: ['host', 'analyst'],
      speakers: { host: { label: 'Host' }, analyst: { label: 'Analyst' } },
    });
    assert.match(cat, /Master skill catalog/);
    assert.match(cat, /Cast ONLY these ids/);
    assert.match(cat, /host=Host/);
    assert.match(cat, /analyst=Analyst/);
    for (const id of FREEFORM_PATTERN_IDS) {
      assert.match(cat, new RegExp(`\\b${id}\\b`));
    }
    assert.match(cat, /lt-clean-bar/);
    assert.match(cat, /captionSkin/);
    assert.match(cat, /dissolve/);
    assert.match(cat, /animated-bar-chart|data-chart/);
    assert.ok(cat.length < 4500, `catalog too large (${cat.length})`);
  });

  it('switches SoftIn layout list when slidesMode', () => {
    const cat = buildMasterSkillCatalog({ slidesMode: true });
    assert.match(cat, /SoftIn layouts/);
    assert.match(cat, /\btitle\b/);
    assert.match(cat, /\bsteps\b/);
    assert.doesNotMatch(cat, /Free-form patterns \(this run/);
  });
});
