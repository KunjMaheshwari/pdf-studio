const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

const site = path.join(__dirname, '..', 'site');
const html = fs.readFileSync(path.join(site, 'index.html'), 'utf8');
const js = fs.readFileSync(path.join(site, 'app.js'), 'utf8');
const sw = fs.readFileSync(path.join(site, 'sw.js'), 'utf8');
const manifestRaw = fs.readFileSync(path.join(site, 'manifest.webmanifest'), 'utf8');

function readPngDimensions(filePath) {
  const buf = fs.readFileSync(filePath);
  const sig = buf.subarray(0, 8);
  assert.deepStrictEqual(sig, Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), 'invalid PNG signature: ' + filePath);
  return {
    width: buf.readUInt32BE(16),
    height: buf.readUInt32BE(20)
  };
}

test('manifest.webmanifest is valid and complete', () => {
  const manifest = JSON.parse(manifestRaw);
  assert.strictEqual(manifest.name, 'PDF Studio');
  assert.strictEqual(manifest.short_name, 'PDF Studio');
  assert.ok(typeof manifest.description === 'string' && manifest.description.length > 20);
  assert.strictEqual(manifest.start_url, '/');
  assert.strictEqual(manifest.scope, '/');
  assert.strictEqual(manifest.display, 'standalone');
  assert.strictEqual(manifest.background_color, '#0f172a');
  assert.strictEqual(manifest.theme_color, '#0f172a');

  assert.ok(Array.isArray(manifest.icons) && manifest.icons.length >= 2);
  const icon192 = manifest.icons.find((i) => i.sizes === '192x192' && i.type === 'image/png');
  const icon512 = manifest.icons.find((i) => i.sizes === '512x512' && i.type === 'image/png');
  assert.ok(icon192, 'missing 192x192 PNG icon entry');
  assert.ok(icon512, 'missing 512x512 PNG icon entry');
  for (const icon of manifest.icons) {
    assert.ok(fs.existsSync(path.join(site, icon.src)), 'missing manifest icon file: ' + icon.src);
  }

  assert.deepStrictEqual(manifest.file_handlers, [
    { action: '/', accept: { 'application/pdf': ['.pdf'] } }
  ]);
});

test('PWA PNG icons exist with exact 192x192 and 512x512 dimensions', () => {
  const p192 = path.join(site, 'icons', 'icon-192.png');
  const p512 = path.join(site, 'icons', 'icon-512.png');
  assert.ok(fs.existsSync(p192), 'missing icons/icon-192.png');
  assert.ok(fs.existsSync(p512), 'missing icons/icon-512.png');
  assert.deepStrictEqual(readPngDimensions(p192), { width: 192, height: 192 });
  assert.deepStrictEqual(readPngDimensions(p512), { width: 512, height: 512 });
});

test('index.html links manifest and apple-touch-icon', () => {
  assert.match(html, /<link\s+rel="manifest"\s+href="manifest\.webmanifest">/);
  assert.match(html, /<link\s+rel="apple-touch-icon"\s+href="icons\/icon-192\.png">/);
});

test('sw.js precaches app shell and all fonts, enforces CDN allowlist and privacy', () => {
  assert.match(sw, /const CACHE_NAME = 'pdf-studio-v\d+';/);

  const precacheMatch = sw.match(/const PRECACHE_URLS = \[([\s\S]*?)\];/);
  assert.ok(precacheMatch, 'PRECACHE_URLS not found in sw.js');
  const precacheUrls = [...precacheMatch[1].matchAll(/'([^']+)'/g)].map((m) => m[1]);

  const requiredShell = [
    './',
    './index.html',
    './app.js',
    './styles.css',
    './favicon.svg',
    './manifest.webmanifest',
    './icons/icon-192.png',
    './icons/icon-512.png'
  ];
  for (const item of requiredShell) {
    assert.ok(precacheUrls.includes(item), 'missing from precache: ' + item);
  }

  const fontFiles = fs.readdirSync(path.join(site, 'fonts')).sort();
  assert.strictEqual(fontFiles.length, 16);
  for (const f of fontFiles) {
    assert.ok(precacheUrls.includes('./fonts/' + f), 'missing font from precache: ' + f);
  }

  for (const rel of precacheUrls) {
    const target = rel === './' ? path.join(site, 'index.html') : path.join(site, rel);
    assert.ok(fs.existsSync(target), 'precached file does not exist: ' + rel);
  }

  const cdnMatch = sw.match(/const CDN_HOSTS = new Set\(\[([\s\S]*?)\]\);/);
  assert.ok(cdnMatch, 'CDN_HOSTS not found in sw.js');
  const cdnHosts = [...cdnMatch[1].matchAll(/'([^']+)'/g)].map((m) => m[1]).sort();
  assert.deepStrictEqual(cdnHosts, ['cdn.jsdelivr.net', 'unpkg.com']);

  assert.match(sw, /request\.method !== 'GET'/);
  assert.match(sw, /url\.protocol !== 'http:' && url\.protocol !== 'https:'/);
  assert.match(sw, /self\.clients\.claim\(\)/);
  assert.match(sw, /caches\.delete/);
  assert.match(sw, /caches\.match\('\.\/index\.html'\)/);
  assert.match(sw, /status:\s*503/);
  assert.doesNotMatch(sw, /method:\s*['"]POST|XMLHttpRequest|sendBeacon/);
});

test('app.js registers service worker securely and handles launchQueue PDF files', () => {
  assert.match(js, /'serviceWorker' in navigator/);
  assert.match(js, /location\.protocol === 'https:' \|\| location\.hostname === 'localhost' \|\| location\.hostname === '127\.0\.0\.1'/);
  assert.match(js, /navigator\.serviceWorker\.register\('\.\/sw\.js'\)/);
  assert.match(js, /launchQueue\.setConsumer/);
  assert.match(js, /Promise\.all\(\[pdfReady,\s*libReady\]\)/);
  assert.match(js, /openFile\(file\)/);
});
