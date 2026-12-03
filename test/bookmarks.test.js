const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

function createMockPdfLib() {
  class PDFName {
    constructor(name) { this.name = name; }
    static of(name) { return new PDFName(name); }
  }
  class PDFNumber {
    constructor(value) { this.value = value; }
    static of(value) { return new PDFNumber(value); }
  }
  class PDFHexString {
    constructor(text) { this.text = text; }
    static fromText(text) { return new PDFHexString(text); }
  }
  const PDFNull = { isNull: true };
  class PDFArray {
    constructor() { this.items = []; }
    static withContext() { return new PDFArray(); }
    push(item) { this.items.push(item); }
    size() { return this.items.length; }
    get(i) { return this.items[i]; }
  }
  class PDFDict {
    constructor() { this.map = new Map(); }
    static withContext() { return new PDFDict(); }
    set(key, val) { this.map.set(key.name, val); }
    get(key) { return this.map.get(key instanceof PDFName ? key.name : key); }
    has(key) { return this.map.has(key instanceof PDFName ? key.name : key); }
  }
  class PDFRef {
    constructor(id) { this.id = id; }
  }

  function createDoc(pageCount = 3) {
    let nextId = 1;
    const objects = new Map();
    const context = {
      register(obj) {
        const ref = new PDFRef(nextId++);
        objects.set(ref, obj);
        return ref;
      },
      lookup(ref) { return objects.get(ref) || ref; },
    };
    const pages = Array.from({ length: pageCount }, (_, i) => ({
      ref: new PDFRef(1000 + i),
      pageIndex: i,
      setRotation() {},
      drawRectangle() {},
      drawImage() {},
      drawSvgPath() {},
      drawText() {},
      drawLine() {},
    }));
    const catalog = PDFDict.withContext(context);
    return {
      context,
      catalog,
      objects,
      isEncrypted: false,
      getPageCount: () => pages.length,
      getPages: () => pages,
      addPage() {
        const p = { ref: new PDFRef(1000 + pages.length), pageIndex: pages.length, setRotation() {} };
        pages.push(p);
        return p;
      },
      async copyPages(_src, indices) {
        return indices.map(idx => ({ ref: new PDFRef(2000 + idx), copiedFrom: idx, setRotation() {} }));
      },
      setProducer() {},
      async save() { return new Uint8Array([37, 80, 68, 70]); },
    };
  }

  let lastCreatedDoc = null;
  let nextLoadDoc = null;

  const PDFDocument = {
    async create() {
      lastCreatedDoc = createDoc(0);
      return lastCreatedDoc;
    },
    async load() {
      return nextLoadDoc || createDoc(3);
    },
  };

  return {
    PDFName,
    PDFNumber,
    PDFHexString,
    PDFNull,
    PDFArray,
    PDFDict,
    PDFRef,
    PDFDocument,
    degrees: d => d,
    BlendMode: { Multiply: 'Multiply' },
    LineCapStyle: { Round: 1 },
    rgb: (r, g, b) => ({ r, g, b }),
    createDoc,
    setNextLoadDoc(doc) { nextLoadDoc = doc; },
    getLastCreatedDoc() { return lastCreatedDoc; },
  };
}

function loadAppStudio(mockPdfLib) {
  const code = fs.readFileSync(path.join(__dirname, '..', 'site', 'app.js'), 'utf8');
  const stubEl = () => ({
    addEventListener() {},
    removeEventListener() {},
    querySelector() { return null; },
    querySelectorAll() { return []; },
    classList: { add() {}, remove() {}, toggle() {} },
    style: {},
    dataset: {},
    append() {},
    remove() {},
    getContext() { return { measureText: () => ({ width: 0 }), font: '' }; },
  });

  const windowObj = {
    PDFLib: mockPdfLib,
    pdfjsLib: { GlobalWorkerOptions: {} },
    innerWidth: 1200,
    matchMedia: () => ({ matches: false, addEventListener() {} }),
    addEventListener() {},
  };

  const sandbox = {
    window: windowObj,
    PDFLib: mockPdfLib,
    document: {
      querySelector: stubEl,
      querySelectorAll: () => [],
      createElement: stubEl,
      head: { append() {} },
      body: { classList: { add() {}, remove() {}, toggle() {} } },
      fonts: { add() {} },
      addEventListener() {},
    },
    FontFace: class { load() { return Promise.resolve(this); } },
    navigator: {},
    Blob: class {},
    URL: { createObjectURL: () => 'blob:mock' },
    fetch: () => Promise.reject(new Error('offline')),
    confirm: () => true,
    prompt: () => null,
    setTimeout,
    clearTimeout,
    console: { log() {}, warn() {}, error() {} },
    GlobalWorkerOptions: {},
    Uint8Array,
    Uint8ClampedArray,
    ArrayBuffer,
    Map,
    Set,
    Promise,
    Math,
    JSON,
    Number,
    Array,
    Object,
    String,
    RegExp,
    Error,
  };
  sandbox.self = windowObj;
  sandbox.globalThis = sandbox;

  vm.runInNewContext(code, sandbox);
  return sandbox.window.__pdfStudio;
}

test('no bookmarks: extractOutline returns null and buildOutlines does not attach /Outlines', async () => {
  const pdfLib = createMockPdfLib();
  const studio = loadAppStudio(pdfLib);

  const emptyPdf = { getOutline: async () => null };
  assert.equal(await studio.extractOutline(emptyPdf), null);

  const emptyArrPdf = { getOutline: async () => [] };
  assert.equal(await studio.extractOutline(emptyArrPdf), null);

  const doc = pdfLib.createDoc(2);
  const res = studio.buildOutlines(doc, [], pdfLib);
  assert.equal(res, null);
  assert.equal(doc.catalog.has('Outlines'), false);
});

test('flat bookmarks: extract, remap, and buildOutlines with Prev/Next/Parent/Dest', async () => {
  const pdfLib = createMockPdfLib();
  const studio = loadAppStudio(pdfLib);

  const refs = [{ num: 10, gen: 0 }, { num: 20, gen: 0 }, { num: 30, gen: 0 }];
  const mockPdf = {
    getOutline: async () => [
      { title: 'Intro', bold: false, italic: false, color: new Uint8ClampedArray([0, 0, 0]), dest: [refs[0], { name: 'XYZ' }, 0, 792, null], items: [] },
      { title: 'Chapter 1', bold: true, italic: false, color: new Uint8ClampedArray([255, 0, 0]), dest: 'ch1', items: [] },
      { title: 'Appendix', bold: false, italic: true, color: new Uint8ClampedArray([0, 0, 0]), dest: [refs[2], { name: 'Fit' }], items: [] },
    ],
    getDestination: async (name) => name === 'ch1' ? [refs[1], { name: 'FitH' }, 650] : null,
    getPageIndex: async (ref) => refs.indexOf(ref),
  };

  const extracted = await studio.extractOutline(mockPdf);
  assert.equal(extracted.length, 3);
  assert.deepEqual(extracted[0].destArgs, [0, 792, null]);
  assert.equal(extracted[1].srcPageIndex, 1);
  assert.equal(extracted[1].destType, 'FitH');
  assert.deepEqual(extracted[1].color, [1, 0, 0]);
  assert.equal(extracted[0].color, null);

  const pages = [{ src: 0 }, { src: 1 }, { src: 2 }];
  const remapped = studio.remapOutline(extracted, pages);
  const doc = pdfLib.createDoc(3);
  const rootRef = studio.buildOutlines(doc, remapped, pdfLib);

  assert.equal(doc.catalog.get('Outlines'), rootRef);
  const root = doc.context.lookup(rootRef);
  assert.equal(root.get('Type').name, 'Outlines');
  assert.equal(root.get('Count').value, 3);

  const n0Ref = root.get('First');
  const n0 = doc.context.lookup(n0Ref);
  const n1Ref = n0.get('Next');
  const n1 = doc.context.lookup(n1Ref);
  const n2Ref = n1.get('Next');
  const n2 = doc.context.lookup(n2Ref);

  assert.equal(root.get('Last'), n2Ref);
  assert.equal(n0.get('Prev'), undefined);
  assert.equal(n1.get('Prev'), n0Ref);
  assert.equal(n2.get('Prev'), n1Ref);
  assert.equal(n2.get('Next'), undefined);
  assert.equal(n0.get('Parent'), rootRef);

  assert.equal(n0.get('Title').text, 'Intro');
  assert.equal(n0.get('Dest').get(0), doc.getPages()[0].ref);
  assert.equal(n0.get('Dest').get(1).name, 'XYZ');
  assert.equal(n0.get('Dest').get(2).value, 0);
  assert.equal(n0.get('Dest').get(3).value, 792);
  assert.equal(n0.get('Dest').get(4), pdfLib.PDFNull);
  assert.equal(n0.has('F'), false);
  assert.equal(n0.has('C'), false);

  assert.equal(n1.get('F').value, 2); // bold = 2
  assert.equal(n1.get('C').get(0).value, 1);
  assert.equal(n1.get('Dest').get(0), doc.getPages()[1].ref);
  assert.equal(n1.get('Dest').get(1).name, 'FitH');
  assert.equal(n1.get('Dest').get(2).value, 650);

  assert.equal(n2.get('F').value, 1); // italic = 1
});

test('nested multi-level bookmarks & multiple destinations on same/different pages', async () => {
  const pdfLib = createMockPdfLib();
  const studio = loadAppStudio(pdfLib);

  const outline = [
    {
      title: 'Part 1',
      bold: true,
      italic: true,
      color: null,
      srcPageIndex: 0,
      destType: 'XYZ',
      destArgs: [0, 792, null],
      items: [
        {
          title: 'Sec 1.1',
          bold: false,
          italic: false,
          color: null,
          srcPageIndex: 0,
          destType: 'XYZ',
          destArgs: [0, 400, null],
          items: [
            { title: 'Sub 1.1.1', bold: false, italic: false, color: null, srcPageIndex: 1, destType: 'Fit', destArgs: [], items: [] },
          ],
        },
        { title: 'Sec 1.2', bold: false, italic: false, color: null, srcPageIndex: 1, destType: 'XYZ', destArgs: [0, 500, null], items: [] },
      ],
    },
  ];

  const remapped = studio.remapOutline(outline, [{ src: 0 }, { src: 1 }]);
  const doc = pdfLib.createDoc(2);
  const rootRef = studio.buildOutlines(doc, remapped, pdfLib);
  const root = doc.context.lookup(rootRef);
  assert.equal(root.get('Count').value, 4);

  const part1 = doc.context.lookup(root.get('First'));
  assert.equal(part1.get('F').value, 3); // bold + italic = 3
  assert.equal(part1.get('Count').value, 3); // 3 descendants

  const sec11 = doc.context.lookup(part1.get('First'));
  assert.equal(sec11.get('Parent'), root.get('First'));
  assert.equal(sec11.get('Count').value, 1);
  assert.equal(sec11.get('Dest').get(0), doc.getPages()[0].ref);

  const sub111 = doc.context.lookup(sec11.get('First'));
  assert.equal(sub111.get('Title').text, 'Sub 1.1.1');
  assert.equal(sub111.get('Parent'), part1.get('First'));
  assert.equal(sub111.get('Dest').get(0), doc.getPages()[1].ref);
});

test('deleted bookmarked pages: leaf dropped, parent-with-children promoted, container kept', () => {
  const pdfLib = createMockPdfLib();
  const studio = loadAppStudio(pdfLib);

  const outline = [
    {
      title: 'Deleted Parent',
      srcPageIndex: 0,
      destType: 'Fit',
      destArgs: [],
      items: [
        { title: 'Surviving Child', srcPageIndex: 1, destType: 'Fit', destArgs: [], items: [] },
        { title: 'Deleted Child', srcPageIndex: 2, destType: 'Fit', destArgs: [], items: [] },
      ],
    },
    {
      title: 'Container Section',
      srcPageIndex: null,
      destType: 'Fit',
      destArgs: [],
      items: [
        { title: 'Container Child', srcPageIndex: 3, destType: 'Fit', destArgs: [], items: [] },
      ],
    },
    {
      title: 'Deleted Leaf',
      srcPageIndex: 2,
      destType: 'Fit',
      destArgs: [],
      items: [],
    },
  ];

  // Keep only src pages 1 and 3
  const remapped = studio.remapOutline(outline, [{ src: 1 }, { src: 3 }]);
  assert.equal(remapped.length, 2);
  assert.equal(remapped[0].title, 'Surviving Child');
  assert.equal(remapped[0].outPageIndex, 0);
  assert.equal(remapped[1].title, 'Container Section');
  assert.equal(remapped[1].outPageIndex, null);
  assert.equal(remapped[1].items.length, 1);
  assert.equal(remapped[1].items[0].title, 'Container Child');
  assert.equal(remapped[1].items[0].outPageIndex, 1);
});

test('reordered pages (swap 1 & 2, delete 3) and added blank pages shift indices', () => {
  const pdfLib = createMockPdfLib();
  const studio = loadAppStudio(pdfLib);

  const outline = [
    { title: 'P1', srcPageIndex: 0, destType: 'Fit', destArgs: [], items: [] },
    { title: 'P2', srcPageIndex: 1, destType: 'Fit', destArgs: [], items: [] },
    { title: 'P3', srcPageIndex: 2, destType: 'Fit', destArgs: [], items: [] },
  ];

  // Blank page at start, then page 2 (src 1), blank page, then page 1 (src 0); page 3 (src 2) deleted
  const pages = [{ src: -1 }, { src: 1 }, { src: -1 }, { src: 0 }];
  const remapped = studio.remapOutline(outline, pages);
  assert.equal(remapped.length, 2);
  assert.equal(remapped[0].title, 'P1');
  assert.equal(remapped[0].outPageIndex, 3);
  assert.equal(remapped[1].title, 'P2');
  assert.equal(remapped[1].outPageIndex, 1);
});

test('unicode bookmark titles are preserved in PDFHexString', () => {
  const pdfLib = createMockPdfLib();
  const studio = loadAppStudio(pdfLib);

  const unicodeTitle = '第1章 — Café & Résumé 🚀';
  const remapped = studio.remapOutline(
    [{ title: unicodeTitle, srcPageIndex: 0, destType: 'Fit', destArgs: [], items: [] }],
    [{ src: 0 }]
  );
  const doc = pdfLib.createDoc(1);
  const rootRef = studio.buildOutlines(doc, remapped, pdfLib);
  const root = doc.context.lookup(rootRef);
  const node = doc.context.lookup(root.get('First'));
  assert.equal(node.get('Title').text, unicodeTitle);
});

test('buildPdf integration: preserves outlines on reorder/blank page and omits when all bookmarked pages deleted', async () => {
  const pdfLib = createMockPdfLib();
  const studio = loadAppStudio(pdfLib);

  const srcDoc = pdfLib.createDoc(3);
  pdfLib.setNextLoadDoc(srcDoc);

  studio.S.base = new Uint8Array([1, 2, 3]);
  studio.S.objects = {};
  studio.S.outline = [
    { title: 'Page 1', bold: false, italic: false, color: null, srcPageIndex: 0, destType: 'Fit', destArgs: [], items: [] },
    { title: 'Page 3', bold: false, italic: false, color: null, srcPageIndex: 2, destType: 'Fit', destArgs: [], items: [] },
  ];

  // Reorder + blank page + delete page 2 (src 1)
  studio.S.pages = [
    { id: 'b1', src: -1, view: [0, 0, 595, 842], rot: 0, w: 595, h: 842 },
    { id: 'p3', src: 2, view: [0, 0, 595, 842], rot: 0, w: 595, h: 842 },
    { id: 'p1', src: 0, view: [0, 0, 595, 842], rot: 0, w: 595, h: 842 },
  ];
  await studio.buildPdf();
  const out1 = pdfLib.getLastCreatedDoc();
  assert.equal(out1.catalog.has('Outlines'), true);
  const root = out1.context.lookup(out1.catalog.get('Outlines'));
  assert.equal(root.get('Count').value, 2);
  const first = out1.context.lookup(root.get('First'));
  const second = out1.context.lookup(first.get('Next'));
  assert.equal(first.get('Title').text, 'Page 1');
  assert.equal(first.get('Dest').get(0), out1.getPages()[2].ref);
  assert.equal(second.get('Title').text, 'Page 3');
  assert.equal(second.get('Dest').get(0), out1.getPages()[1].ref);

  // Now delete all bookmarked pages, leaving only src 1 (which has no bookmark)
  studio.S.pages = [
    { id: 'p2', src: 1, view: [0, 0, 595, 842], rot: 0, w: 595, h: 842 },
  ];
  await studio.buildPdf();
  const out2 = pdfLib.getLastCreatedDoc();
  assert.equal(out2.catalog.has('Outlines'), false);
});
