const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

function loadApp() {
  const code = fs.readFileSync(path.join(__dirname, '..', 'site', 'app.js'), 'utf8')
    .replace(/\bimport\(([^)]+)\)/g, 'Promise.resolve(window.pdfjsLib)');
  const noop = () => {};
  const mkEl = () => ({
    style: {},
    classList: { add: noop, remove: noop, toggle: noop, contains: () => false, forEach: noop },
    dataset: {},
    addEventListener: noop,
    querySelector: () => null,
    querySelectorAll: () => [],
    append: noop,
    remove: noop,
    setAttribute: noop,
    getContext: () => ({
      measureText: () => ({ width: 50, fontBoundingBoxAscent: 80, fontBoundingBoxDescent: 20 }),
      fillRect: noop,
      drawImage: noop,
    }),
    getBoundingClientRect: () => ({ top: 0, bottom: 100, left: 0, right: 100, width: 100, height: 100 }),
  });

  const document = {
    body: mkEl(),
    head: mkEl(),
    documentElement: { style: { setProperty: noop } },
    fonts: new Set(),
    createElement: () => mkEl(),
    querySelector: () => mkEl(),
    querySelectorAll: () => [],
    addEventListener: noop,
    activeElement: null,
  };
  document.fonts.add = f => Set.prototype.add.call(document.fonts, f);
  document.fonts.delete = f => Set.prototype.delete.call(document.fonts, f);

  const pdfLibProxy = {
    rgb: (r, g, b) => ({ r, g, b }),
    degrees: d => d,
    BlendMode: { Multiply: 'Multiply' },
    LineCapStyle: { Round: 1 },
    PDFDocument: {
      create: async () => ({ embedFont: async () => ({ widthOfTextAtSize: () => 10 }) }),
      load: async () => ({}),
    },
  };

  const window = {
    document,
    innerWidth: 1280,
    innerHeight: 800,
    matchMedia: () => ({ matches: false }),
    addEventListener: noop,
    PDFLib: pdfLibProxy,
    pdfjsLib: { GlobalWorkerOptions: {} },
    regeneratorRuntime: {},
    fontkit: { mock: true },
    FontFace: class FontFace {
      constructor(family, source, desc) {
        this.family = family;
        this.source = source;
        this.desc = desc;
        this.status = 'unloaded';
      }
      load() {
        this.status = 'loaded';
        return Promise.resolve(this);
      }
    },
  };

  const sandbox = {
    window,
    document,
    PDFLib: pdfLibProxy,
    fontkit: window.fontkit,
    navigator: {},
    FontFace: window.FontFace,
    URL: { createObjectURL: () => 'blob:mock', revokeObjectURL: noop },
    Blob,
    File: class File {},
    IntersectionObserver: class { observe() {} disconnect() {} },
    Uint8Array,
    ArrayBuffer,
    Set,
    Map,
    Promise,
    Math,
    JSON,
    Number,
    String,
    Array,
    Object,
    RegExp,
    Error,
    setTimeout: () => 0,
    clearTimeout: noop,
    fetch: () => Promise.reject(new Error('no network in unit tests')),
    console,
  };
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(code, sandbox);
  return { api: window.__pdfStudio, sandbox };
}

const { api, sandbox } = loadApp();

test('guessFont strips 6-letter PDF subset prefixes', () => {
  assert.deepEqual(api.guessFont('ABCDEF+Helvetica-Bold'), { font: 'Helvetica', bold: true, italic: false });
  assert.deepEqual(api.guessFont('XYZQWE+TimesNewRomanPS-ItalicMT'), { font: 'Times', bold: false, italic: true });
  assert.deepEqual(api.guessFont('sans-serif ABCDEF+Lato-BoldItalic'), { font: 'Lato', bold: true, italic: true });
});

test('guessFont matches sans, serif, mono, Poppins, Lato, and script families', () => {
  for (const name of ['ArialMT', 'Helvetica', 'Calibri', 'SegoeUI', 'Roboto-Regular', 'Inter-Medium', 'NotoSans-Regular', 'OpenSans']) {
    assert.equal(api.guessFont(name).font, 'Helvetica', name);
  }
  for (const name of ['Times-Roman', 'Georgia', 'Garamond', 'Cambria', 'MinionPro-Regular', 'Palatino', 'Baskerville', 'Bookman', 'serif']) {
    assert.equal(api.guessFont(name).font, 'Times', name);
  }
  // Serif font name wins even when pdf.js appends generic sans-serif fallback
  assert.equal(api.guessFont('sans-serif TimesNewRomanPSMT').font, 'Times');

  for (const name of ['CourierNewPSMT', 'Consolas', 'Menlo-Regular', 'FiraCode-Retina', 'Inconsolata', 'DejaVuSansMono']) {
    assert.equal(api.guessFont(name).font, 'Courier', name);
  }
  assert.equal(api.guessFont('Poppins-SemiBold').font, 'Poppins');
  assert.equal(api.guessFont('Lato-Regular').font, 'Lato');
  assert.equal(api.guessFont('GreatVibes-Regular').font, 'Great Vibes');
  assert.equal(api.guessFont('BrushScriptMT').font, 'Great Vibes');
  assert.equal(api.guessFont('Pacifico-Regular').font, 'Pacifico');
  assert.equal(api.guessFont('ABCDEF+NotoSansDevanagari-Bold').font, 'Noto Sans Devanagari');
  assert.equal(api.guessFont('XYZQWE+NotoSansTamil-Regular').font, 'Noto Sans Tamil');
});

test('guessFont detects weight and style tokens without false positives', () => {
  for (const b of ['Arial-Bold', 'Roboto-Black', 'Lato-Heavy', 'Inter-SemiBold', 'Avenir-Demi', 'Futura-Medium', 'Helvetica-Bd', 'Helvetica-BdIt']) {
    assert.equal(api.guessFont(b).bold, true, b);
  }
  for (const it of ['Arial-Italic', 'Helvetica-Oblique', 'Times-It', 'Helvetica-BdIt', 'Sans-Slanted']) {
    assert.equal(api.guessFont(it).italic, true, it);
  }
  assert.deepEqual(api.guessFont('BitstreamVeraSans'), { font: 'Helvetica', bold: false, italic: false });
  assert.deepEqual(api.guessFont('TitilliumWeb-Regular'), { font: 'Helvetica', bold: false, italic: false });
});

test('isValidSfnt validates OpenType/TrueType magic bytes', () => {
  assert.equal(api.isValidSfnt(new Uint8Array([0x00, 0x01, 0x00, 0x00, 0x00])), true); // 0x00010000
  assert.equal(api.isValidSfnt(new Uint8Array([0x4f, 0x54, 0x54, 0x4f, 0x00])), true); // OTTO
  assert.equal(api.isValidSfnt(new Uint8Array([0x74, 0x72, 0x75, 0x65, 0x00])), true); // true
  assert.equal(api.isValidSfnt(new Uint8Array([0x77, 0x4f, 0x46, 0x32, 0x00])), false); // wOF2
  assert.equal(api.isValidSfnt(new Uint8Array([0x25, 0x21, 0x50, 0x53])), false);       // %!PS
  assert.equal(api.isValidSfnt(new Uint8Array([0x00, 0x01, 0x00])), false);
  assert.equal(api.isValidSfnt(null), false);
});

test('shouldUseOrigFont and fontCoversText handle fallback conditions', () => {
  api.S.embeddedFonts = {
    Roboto_f1: { bytes: new Uint8Array([0x00, 0x01, 0x00, 0x00]), name: 'Roboto-Regular' },
  };
  const baseObj = { type: 'text', text: 'Hello', font: 'Helvetica', matchedFont: 'Helvetica', matchedBold: false, matchedItalic: false, bold: false, italic: false, origFontKey: 'Roboto_f1' };

  assert.equal(api.shouldUseOrigFont(baseObj), true);
  assert.equal(api.shouldUseOrigFont({ ...baseObj, origFontKey: null }), false);
  assert.equal(api.shouldUseOrigFont({ ...baseObj, origFontKey: 'Missing_f2' }), false);
  // User picks a different font in the dropdown -> fallback wins
  assert.equal(api.shouldUseOrigFont({ ...baseObj, font: 'Times' }), false);
  // User toggles bold/italic -> fallback wins
  assert.equal(api.shouldUseOrigFont({ ...baseObj, bold: true }), false);
  assert.equal(api.shouldUseOrigFont({ ...baseObj, italic: true }), false);
  // Indic text must not bypass Indic-script routing
  assert.equal(api.shouldUseOrigFont({ ...baseObj, text: 'Hello नमस्ते' }), false);
  assert.equal(api.shouldUseOrigFont({ ...baseObj, text: 'தமிழ் வணக்கம்' }), false);

  const subsetFont = {
    getCharacterSet: () => [72, 101, 108, 111], // 'H', 'e', 'l', 'o'
    encodeText: () => ({}),
    widthOfTextAtSize: () => 20,
  };
  assert.equal(api.fontCoversText(subsetFont, 'Hello'), true);
  assert.equal(api.fontCoversText(subsetFont, 'World'), false);

  const throwingFont = {
    getCharacterSet: () => [72, 105],
    encodeText: () => { throw new Error('missing glyph'); },
  };
  assert.equal(api.fontCoversText(throwingFont, 'Hi'), false);
});

test('buildPdf falls back to matched FONTS font when subsetted font lacks glyphs', async () => {
  const drawn = [];
  const subsetPdfFont = {
    tag: 'orig-subset',
    getCharacterSet: () => [65, 66], // only 'A', 'B'
    encodeText: () => ({}),
    widthOfTextAtSize: () => 12,
  };
  const fallbackPdfFont = {
    tag: 'std-helvetica',
    widthOfTextAtSize: () => 14,
  };

  sandbox.window.fontkit = { mock: true };
  sandbox.fontkit = sandbox.window.fontkit;
  sandbox.PDFLib.PDFDocument.load = async () => ({
        isEncrypted: false,
        getPageCount: () => 1,
        registerFontkit: () => {},
        embedFont: async arg => (arg instanceof Uint8Array ? subsetPdfFont : fallbackPdfFont),
        getPages: () => [{
          setRotation: () => {},
          drawRectangle: () => {},
          drawText: (txt, opts) => drawn.push({ txt, tag: opts.font.tag }),
        }],
        setProducer: () => {},
        save: async () => new Uint8Array([37, 80, 68, 70]),
      });

  api.S.base = new Uint8Array([37, 80, 68, 70]);
  api.S.pages = [{ id: 'p1', src: 0, view: [0, 0, 612, 792], rot: 0, w: 612, h: 792 }];
  api.S.embeddedFonts = {
    Custom_f1: { bytes: new Uint8Array([0x00, 0x01, 0x00, 0x00]), name: 'Custom' },
  };
  api.S.objects = {
    p1: [
      { id: 'o1', type: 'text', text: 'AB', font: 'Helvetica', matchedFont: 'Helvetica', matchedBold: false, matchedItalic: false, bold: false, italic: false, origFontKey: 'Custom_f1', size: 12, color: '#000000', align: 'left', x: 10, y: 10, w: 100, h: 20 },
      { id: 'o2', type: 'text', text: 'XYZ', font: 'Helvetica', matchedFont: 'Helvetica', matchedBold: false, matchedItalic: false, bold: false, italic: false, origFontKey: 'Custom_f1', size: 12, color: '#000000', align: 'left', x: 10, y: 40, w: 100, h: 20 },
    ],
  };

  await api.buildPdf();
  assert.deepEqual(drawn, [
    { txt: 'AB', tag: 'orig-subset' },
    { txt: 'XYZ', tag: 'std-helvetica' },
  ]);
});

test('openBytes clears stale embeddedFonts on new PDF and preserves them if opening fails', async () => {
  const { api: a, sandbox: sb } = loadApp();
  const face = new sb.window.FontFace('pe-orig-Old', new Uint8Array([0, 1, 0, 0]));
  sb.document.fonts.add(face);
  a.S.embeddedFonts = { Old_f1: { bytes: new Uint8Array([0, 1, 0, 0]), name: 'Old', face } };

  // Failed open (bad page) must preserve existing embeddedFonts
  sb.window.pdfjsLib.getDocument = () => ({
    promise: Promise.resolve({
      numPages: 1,
      destroy: async () => {},
      getPage: async () => { throw new Error('corrupt page'); },
    }),
  });
  await assert.rejects(() => a.openBytes(new Uint8Array([37]), 'bad.pdf'), /corrupt page/);
  assert.ok(a.S.embeddedFonts.Old_f1, 'failed open must keep existing embeddedFonts');
  assert.ok(sb.document.fonts.has(face), 'failed open must keep existing FontFace');

  // Successful open must clear stale embeddedFonts and delete old FontFace
  sb.window.pdfjsLib.getDocument = () => ({
    promise: Promise.resolve({
      numPages: 1,
      destroy: async () => {},
      getPage: async () => ({ view: [0, 0, 612, 792], rotate: 0 }),
    }),
  });
  await a.openBytes(new Uint8Array([37]), 'good.pdf');
  assert.deepEqual(a.S.embeddedFonts, {}, 'successful open must clear stale embeddedFonts');
  assert.equal(sb.document.fonts.has(face), false, 'successful open must delete old FontFace');
});
