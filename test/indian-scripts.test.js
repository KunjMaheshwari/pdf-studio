const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const site = path.join(__dirname, '..', 'site');
const js = fs.readFileSync(path.join(site, 'app.js'), 'utf8');
const css = fs.readFileSync(path.join(site, 'styles.css'), 'utf8');

function extractHelpers() {
  const start = js.indexOf('const NOTO_BASE =');
  const end = js.indexOf('let stdMetrics = null;');
  assert.ok(start !== -1 && end !== -1 && end > start, 'could not locate font/script block in site/app.js');
  const block = js.slice(start, end)
    .replace(/const FONTS =/, 'var FONTS =')
    .replace(/const RE_DEV =/, 'var RE_DEV =')
    .replace(/const RE_TAM =/, 'var RE_TAM =')
    .replace(/const hasIndic =/, 'var hasIndic =')
    .replace(/const effKey =/, 'var effKey =');
  const ctx = {};
  vm.createContext(ctx);
  vm.runInContext(block, ctx);
  return ctx;
}

test('Noto Sans Devanagari and Noto Sans Tamil are configured with pinned jsDelivr static TTFs', () => {
  const { FONTS } = extractHelpers();
  for (const name of ['Noto Sans Devanagari', 'Noto Sans Tamil']) {
    const f = FONTS[name];
    assert.ok(f, `missing ${name} in FONTS`);
    assert.ok(f.files?.r && f.files?.b, `${name} must have Regular and Bold files`);
    for (const v of ['r', 'b']) {
      assert.match(f.files[v], /^https:\/\/cdn\.jsdelivr\.net\/gh\/notofonts\/noto-fonts@[0-9a-f]{40}\/hinted\/ttf\/.+\.ttf$/);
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

test('segmentRuns isolates Indic runs from Latin/other text for clean PDF shaping', () => {
  const { segmentRuns } = extractHelpers();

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
    segmentRuns('Hello नमस्ते 123!', { font: 'Helvetica' }),
    [
      { text: 'Hello ', key: 'Helvetica' },
      { text: 'नमस्ते 123!', key: 'Noto Sans Devanagari' },
    ]
  );
  assert.deepEqual(
    segmentRuns('Hello தமிழ் 456!', { font: 'Times' }),
    [
      { text: 'Hello ', key: 'Times' },
      { text: 'தமிழ் 456!', key: 'Noto Sans Tamil' },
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


test('wrapText measures mixed-script text with the same per-script font runs used for export', () => {
  const ctx = extractHelpers();
  const measured = [];
  ctx.PAD = 2;
  ctx.textWidth = (text, key, variant, size) => {
    measured.push({ text, key, variant, size });
    return text.length;
  };

  const wrapStart = js.indexOf('function wrapText(o) {');
  const wrapEnd = js.indexOf('function fitTextHeight(o)', wrapStart);
  assert.ok(wrapStart !== -1 && wrapEnd > wrapStart, 'could not locate wrapText()');
  vm.runInContext(js.slice(wrapStart, wrapEnd), ctx);

  ctx.wrapText({ font: 'Helvetica', text: 'Hello नमस्ते', size: 12, w: 500 });

  assert.ok(measured.some(run => run.key === 'Helvetica' && run.text === 'Hello '),
    'Latin run should be measured with the selected Latin font');
  assert.ok(measured.some(run => run.key === 'Noto Sans Devanagari' && run.text === 'नमस्ते'),
    'Devanagari run should be measured with Noto Sans Devanagari');
});
