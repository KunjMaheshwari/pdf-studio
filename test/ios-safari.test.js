const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

const site = path.join(__dirname, '..', 'site');
const html = fs.readFileSync(path.join(site, 'index.html'), 'utf8');
const js = fs.readFileSync(path.join(site, 'app.js'), 'utf8');
const css = fs.readFileSync(path.join(site, 'styles.css'), 'utf8');

test('edit-text opens keyboard synchronously on tap without awaiting ensureFace', () => {
  assert.match(js, /function replaceTextItem\(pid, i\)/);
  assert.doesNotMatch(js, /async function replaceTextItem/);
  const fnMatch = js.match(/function replaceTextItem\(pid, i\) \{[\s\S]*?\n\}/);
  assert.ok(fnMatch, 'replaceTextItem function body found');
  const body = fnMatch[0];
  assert.doesNotMatch(body, /\bawait\b/);
  assert.ok(body.includes('enterEdit(o)'), 'calls enterEdit(o) synchronously');
  assert.ok(body.includes('ensureFace(key, v).then('), 'loads missing font face in background');
});

test('viewport, safe-area, dvh fallbacks, 16px mobile inputs, and visualViewport listener', () => {
  assert.match(css, /height:\s*100dvh/);
  assert.match(css, /max-height:\s*38dvh/);
  assert.match(css, /env\(safe-area-inset-top\)/);
  const mobileBlock = css.slice(css.indexOf('@media (max-width:820px)'));
  assert.match(mobileBlock, /\.props select,\.props input\[type=number\]\{font-size:16px\}/);
  assert.match(js, /window\.visualViewport/);
  assert.match(js, /visualViewport\.addEventListener\('resize'/);
  assert.match(js, /visualViewport\.addEventListener\('scroll'/);
  assert.match(js, /function keepEditingVisible\(/);
});

test('touch drawing prevents scroll and pinch-zoom cancels active pointer tracking', () => {
  assert.match(js, /layer\.addEventListener\('touchstart'[\s\S]*?CREATE_TOOLS\.includes\(S\.tool\)[\s\S]*?e\.preventDefault\(\)[\s\S]*?\{\s*passive:\s*false\s*\}/);
  assert.match(js, /let cancelPointer = null;/);
  assert.match(js, /if \(e\.touches\.length === 2\)[\s\S]*?if \(cancelPointer\) cancelPointer\(\)/);
});

test('file inputs avoid display:none and addImageFile supports empty MIME and HEIC/HEIF', () => {
  assert.match(html, /<input type="file" id="filePdf" class="sr-file"/);
  assert.match(html, /<input type="file" id="fileImg" class="sr-file"/);
  assert.doesNotMatch(html, /id="file(?:Pdf|Img)"[^>]*\bhidden\b/);
  assert.match(css, /\.sr-file\{[^}]*position:fixed;left:-9999px/);
  assert.match(js, /heic\|heif/i);
  assert.match(js, /file\.type\.startsWith\('image\/'\) \|\| \/\\\.\(png\|jpe\?g\|webp\|gif\|heic\|heif\|bmp\)\$\/i\.test\(file\.name/);
});

test('download keeps anchor briefly and share handles NotAllowedError gracefully', () => {
  assert.match(js, /setTimeout\(\(\) => a\.remove\(\), 1000\)/);
  assert.match(js, /setTimeout\(\(\) => URL\.revokeObjectURL\(url\), 60000\)/);
  assert.match(js, /let pendingShare = null;/);
  assert.match(js, /e\.name === 'NotAllowedError'/);
  assert.match(js, /pendingShare = \{ file, url: URL\.createObjectURL\(r\.blob\) \}/);
});

test('printing delays #printArea cleanup on Safari/iOS and orientationchange refits zoom', () => {
  assert.match(js, /if \(!isSafariLike\) window\.addEventListener\('afterprint', clean\)/);
  assert.match(js, /printViaImages\._t = setTimeout\(clean, 60000\)/);
  assert.match(js, /window\.addEventListener\('orientationchange'/);
});
