const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const site = path.join(__dirname, '..', 'site');
const js = fs.readFileSync(path.join(site, 'app.js'), 'utf8');
const css = fs.readFileSync(path.join(site, 'styles.css'), 'utf8');

function extractHelpers({ withLayout = false, disableSegmenter = false } = {}) {
  const start = js.indexOf('const NOTO_DEV_BASE =');
  const end = js.indexOf('let stdMetrics = null;');
  assert.ok(start !== -1 && end !== -1 && end > start, 'could not locate font/script block in site/app.js');
  const block = js.slice(start, end)
    .replace(/const FONTS =/, 'var FONTS =')
    .replace(/const RE_DEV =/, 'var RE_DEV =')
    .replace(/const RE_TAM =/, 'var RE_TAM =')
    .replace(/const hasIndic =/, 'var hasIndic =')
    .replace(/const effKey =/, 'var effKey =');
  const ctx = {
    PAD: 2,
    LH: 1.25,
    findObj: () => [null, null],
    pageById: () => null,
  };
  if (disableSegmenter) ctx.Intl = {};
  vm.createContext(ctx);
  vm.runInContext(block, ctx);
  if (withLayout) {
    const lStart = js.indexOf('function measureRunsWidth(str, o) {');
    const lEnd = js.indexOf('/* ---------------- state ---------------- */', lStart);
    assert.ok(lStart !== -1 && lEnd > lStart, 'could not locate layout functions in site/app.js');
    vm.runInContext(js.slice(lStart, lEnd), ctx);
  }
  return ctx;
}

test('Noto Sans Devanagari and Noto Sans Tamil are configured with pinned jsDelivr static fonts', () => {
  const { FONTS } = extractHelpers();
  for (const name of ['Noto Sans Devanagari', 'Noto Sans Tamil']) {
    const f = FONTS[name];
    assert.ok(f, `missing ${name} in FONTS`);
    assert.ok(f.files?.r && f.files?.b, `${name} must have Regular and Bold files`);
    for (const v of ['r', 'b']) {
      assert.match(f.files[v], /^https:\/\/cdn\.jsdelivr\.net\/(?:gh\/notofonts\/noto-fonts@[0-9a-f]{40}\/hinted\/ttf\/.+\.ttf|npm\/@fontsource\/noto-sans-devanagari@5\.1\.0\/files\/.+\.woff)$/);
    }
    assert.equal(f.m.length, 2);
    assert.ok(f.m[0] > 0.5 && f.m[1] > 0.1, `${name} metrics should be valid fractions`);
  }
});

test('loadFontkit loads regenerator-runtime before @pdf-lib/fontkit@1.1.1', () => {
  const idxRegen = js.indexOf('regenerator-runtime@0.14.1/runtime.js');
  const idxFk = js.indexOf('@pdf-lib/fontkit@1.1.1/dist/fontkit.umd.min.js');
  assert.ok(idxRegen !== -1, 'regenerator-runtime must be loaded for fontkit IndicShaper');
  assert.ok(idxFk !== -1, '@pdf-lib/fontkit@1.1.1 must be loaded');
  assert.ok(idxRegen < idxFk, 'regenerator-runtime must be loaded before fontkit');
});

test('CSS enables normal ligatures and kerning for Indic text preview', () => {
  assert.match(css, /\.tcontent\.indic\{[^}]*font-kerning:normal[^}]*font-variant-ligatures:normal/);
  assert.match(js, /classList\.toggle\('indic',\s*hasIndic\(/);
});

test('effKey auto-switches to Devanagari/Tamil while preserving Lato fallback', () => {
  const { effKey } = extractHelpers();
  assert.equal(effKey({ font: 'Helvetica', text: 'नमस्ते' }), 'Noto Sans Devanagari');
  assert.equal(effKey({ font: 'Times', text: 'हिन्दी भाषा परीक्षण' }), 'Noto Sans Devanagari');
  assert.equal(effKey({ font: 'Helvetica', text: 'தமிழ் வணக்கம்' }), 'Noto Sans Tamil');
  assert.equal(effKey({ font: 'Lato', text: 'தமிழ்' }), 'Noto Sans Tamil');
  assert.equal(effKey({ font: 'Helvetica', text: '₹100' }), 'Lato');
  assert.equal(effKey({ font: 'Helvetica', text: 'Hello 123!' }), 'Helvetica');
  assert.equal(effKey({ font: 'Noto Sans Devanagari', text: 'Hello 123!' }), 'Noto Sans Devanagari');
});

test('segmentRuns isolates Indic runs from Latin/other text and avoids Noto Indic for Latin-only lines', () => {
  const { segmentRuns } = extractHelpers();

  assert.deepEqual(
    segmentRuns('Hello World', { font: 'Helvetica' }),
    [{ text: 'Hello World', key: 'Helvetica' }]
  );
  assert.deepEqual(
    segmentRuns('Hello World 123', { font: 'Noto Sans Devanagari' }),
    [{ text: 'Hello World 123', key: 'Helvetica' }]
  );
  assert.deepEqual(
    segmentRuns('₹100', { font: 'Noto Sans Tamil' }),
    [{ text: '₹100', key: 'Lato' }]
  );
  assert.deepEqual(
    segmentRuns('नमस्ते', { font: 'Helvetica' }),
    [{ text: 'नमस्ते', key: 'Noto Sans Devanagari' }]
  );
  assert.deepEqual(
    segmentRuns('हिन्दी भाषा परीक्षण', { font: 'Helvetica' }),
    [{ text: 'हिन्दी भाषा परीक्षण', key: 'Noto Sans Devanagari' }]
  );
  assert.deepEqual(
    segmentRuns('தமிழ் வணக்கம்', { font: 'Helvetica' }),
    [{ text: 'தமிழ் வணக்கம்', key: 'Noto Sans Tamil' }]
  );
  assert.deepEqual(
    segmentRuns('Hello नमस्ते', { font: 'Helvetica' }),
    [
      { text: 'Hello ', key: 'Helvetica' },
      { text: 'नमस्ते', key: 'Noto Sans Devanagari' },
    ]
  );
  assert.deepEqual(
    segmentRuns('PDF Studio हिन्दी', { font: 'Times' }),
    [
      { text: 'PDF Studio ', key: 'Times' },
      { text: 'हिन्दी', key: 'Noto Sans Devanagari' },
    ]
  );
  assert.deepEqual(
    segmentRuns('Hello தமிழ் 123', { font: 'Times' }),
    [
      { text: 'Hello ', key: 'Times' },
      { text: 'தமிழ் 123', key: 'Noto Sans Tamil' },
    ]
  );
  assert.deepEqual(
    segmentRuns('₹100 नमस्ते', { font: 'Helvetica' }),
    [
      { text: '₹100 ', key: 'Lato' },
      { text: 'नमस्ते', key: 'Noto Sans Devanagari' },
    ]
  );
  assert.deepEqual(
    segmentRuns('தமிழ் + नमस्ते', { font: 'Helvetica' }),
    [
      { text: 'தமிழ் + ', key: 'Noto Sans Tamil' },
      { text: 'नमस्ते', key: 'Noto Sans Devanagari' },
    ]
  );
});

test('wrapText and fitTextHeight measure per-script font runs consistently for Latin, Hindi, Tamil, and mixed text', () => {
  const ctx = extractHelpers({ withLayout: true });
  const measured = [];
  // Assign distinct widths per font so a wrong font choice visibly changes wrapping and autoW.
  const charW = { Helvetica: 6, Times: 7, Lato: 8, 'Noto Sans Devanagari': 14, 'Noto Sans Tamil': 15 };
  ctx.textWidth = (text, key, variant, size) => {
    measured.push({ text, key, variant, size });
    return [...text].length * (charW[key] || 10) * (size / 12);
  };

  for (const [text, font, expectedKeys] of [
    ['Hello World', 'Helvetica', ['Helvetica']],
    ['PDF Studio', 'Times', ['Times']],
    ['Hello World 123', 'Helvetica', ['Helvetica']],
    ['नमस्ते', 'Helvetica', ['Noto Sans Devanagari']],
    ['हिन्दी भाषा परीक्षण', 'Helvetica', ['Noto Sans Devanagari']],
    ['भारत एक महान देश है', 'Helvetica', ['Noto Sans Devanagari']],
    ['வணக்கம்', 'Helvetica', ['Noto Sans Tamil']],
    ['தமிழ் மொழி', 'Helvetica', ['Noto Sans Tamil']],
    ['தமிழ் மொழி சோதனை', 'Helvetica', ['Noto Sans Tamil']],
    ['Hello नमस्ते', 'Helvetica', ['Helvetica', 'Noto Sans Devanagari']],
    ['PDF Studio हिन्दी', 'Times', ['Times', 'Noto Sans Devanagari']],
    ['Hello தமிழ் 123', 'Helvetica', ['Helvetica', 'Noto Sans Tamil']],
    ['₹100 नमस्ते', 'Helvetica', ['Lato', 'Noto Sans Devanagari']],
    ['தமிழ் + नमस्ते', 'Helvetica', ['Noto Sans Tamil', 'Noto Sans Devanagari']],
  ]) {
    measured.length = 0;
    const o = { id: 'o1', type: 'text', font, text, size: 12, w: 500, autoW: true };
    ctx.fitTextHeight(o);
    const usedKeys = new Set(measured.map(m => m.key));
    for (const k of expectedKeys) {
      assert.ok(usedKeys.has(k), `expected ${k} when measuring "${text}"`);
    }
    const expectedW = ctx.measureRunsWidth(text, o) + 2 * ctx.PAD + Math.max(2, o.size * 0.3);
    assert.equal(o.w, expectedW, `autoW width for "${text}" should match measureRunsWidth`);
    assert.equal(ctx.wrapText(o).length, 1, `autoW box for "${text}" should fit on 1 line`);
  }
});

test('wrapText wraps narrow boxes and preserves explicit newlines accurately for mixed scripts', () => {
  const ctx = extractHelpers({ withLayout: true });
  const charW = { Helvetica: 6, 'Noto Sans Devanagari': 14, 'Noto Sans Tamil': 15 };
  ctx.textWidth = (text, key, _v, size) => [...text].length * (charW[key] || 10) * (size / 12);

  // "Hello " = 6*6 = 36, "नमस्ते" = 6*14 = 84 -> total = 120. Box w = 100 (inner 96) must wrap onto 2 lines!
  const mixed = { font: 'Helvetica', text: 'Hello नमस्ते', size: 12, w: 100 };
  assert.deepEqual(ctx.wrapText(mixed), ['Hello', 'नमस्ते']);

  // Explicit newlines and blank lines must be preserved.
  const multiline = { font: 'Helvetica', text: 'Hello\n\nनमस्ते\nதமிழ் மொழி', size: 12, w: 400 };
  assert.deepEqual(ctx.wrapText(multiline), ['Hello', '', 'नमस्ते', 'தமிழ் மொழி']);

  // Long text wrapping across multiple lines.
  const longText = { font: 'Helvetica', text: 'भारत एक महान देश है और தமிழ் மொழி சோதனை', size: 12, w: 140 };
  const wrapped = ctx.wrapText(longText);
  assert.ok(wrapped.length >= 3, 'long text should wrap into multiple lines');
  for (const ln of wrapped) {
    assert.ok(ctx.measureRunsWidth(ln, longText) <= 140 - 4 + 0.01, `line "${ln}" exceeded box width`);
  }
});

test('graphemes and narrow wrapping never split combining marks, vowel signs, viramas, or ZWJ/ZWNJ', () => {
  for (const disableSegmenter of [false, true]) {
    const ctx = extractHelpers({ withLayout: true, disableSegmenter });
    ctx.textWidth = (text, _k, _v, size) => [...text].length * 10 * (size / 12);

    // Narrow box forces mid-word wrap: must break between grapheme clusters, never inside 'स्ते' or 'क्ष' or 'क्\u200Dष'.
    const narrow = { font: 'Helvetica', text: 'नमस्ते', size: 12, w: 30 }; // maxW = 26 -> 2 chars/clusters max
    const lines = ctx.wrapText(narrow);
    assert.ok(lines.length >= 2);
    for (const ln of lines) {
      assert.doesNotMatch(ln, /^[\u0901-\u0903\u093E-\u094D\u0B82\u0BBE-\u0BCD\u200C\u200D]/, `line "${ln}" started with combining mark/virama`);
    }

    const clusters = ctx.graphemes('क\u094D\u200Dष');
    assert.equal(clusters.length, 1, `virama+ZWJ conjunct should stay 1 cluster (disableSegmenter=${disableSegmenter})`);

    const tamilClusters = ctx.graphemes('மொழி');
    assert.deepEqual(tamilClusters, ['மொ', 'ழி']);
  }
});

test('preview (styleObj) and PDF export (buildPdf) both use segmentRuns and preload all run fonts', () => {
  assert.match(js, /styleObj[\s\S]*segmentRuns\(ln,\s*o\)/);
  assert.match(js, /buildPdf[\s\S]*for\s*\(const r of segmentRuns\(o\.text,\s*o\)\)/);
  assert.match(js, /buildPdf[\s\S]*const runs = segmentRuns\(ln,\s*o\)/);
});
