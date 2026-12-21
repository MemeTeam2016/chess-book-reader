// Finds and reads the chess diagrams in a book with pdf2fen (Python) on Pyodide.
// Pages near the one being read are scanned first; recognition reruns as more
// of the book is scanned, because pdf2fen learns the book's piece set from
// every diagram it has seen.
//
// One worker serves the whole app session (booting Pyodide twice in one
// WebView process can hang), scanning one book at a time.
// in:  { type: 'open', book, pdf: ArrayBuffer, page, resume? }  page = 1-based page to start near;
//        resume = { scannedPages, boards } saved from an earlier session, to carry on from
//      { type: 'focus', page, urgent }  urgent = someone is waiting on this page
//      { type: 'stop' }                 abandon the current book
//      { type: 'forget', book }         the book was removed: drop its saved work
//      { type: 'watch', on }            whether the book is open in the reader
// out: { type: 'progress', book, scanned, total, found, percent, checking?, loading? }
//        percent covers the whole job: finding the diagrams on every page, then
//        checking them all together (on a big book that takes nearly as long)
//      { type: 'results', book, diagrams, scannedPages: [1-based], boards, final }
//      { type: 'checkpoint', book, scannedPages, boards }   progress worth saving
//        (boards = where each board was found, so a restart can skip those pages)
//      { type: 'error', book, text }
import { loadPyodide } from '../vendor/pyodide/pyodide.mjs';

const vendor = new URL('../vendor/', import.meta.url).href;
let bookId = null;
let gen = 0;           // bumped when the book changes, so an old scan loop stops
const post = (m) => self.postMessage({ book: bookId, ...m });

let py = null;
let total = 0;
let todo = null;        // Set of 0-based pages still to scan
let scanned = [];       // 1-based
let focus = 0;          // 0-based
let urgent = false;
let watched = false;     // open in the reader: worth showing diagrams as the scan grows
let found = 0;
let lastRecognisedAt = 0;
let running = false;
let booting = null;
let geoms = [];         // positions of the boards found so far (see bookscan.restore)
let savedAt = 0;

async function boot() {
  py = await loadPyodide({ indexURL: vendor + 'pyodide/', stdout: () => {}, stderr: () => {} });
  await py.loadPackage(['numpy', 'opencv-python', 'pymupdf', vendor + 'pyodide/chess-2.0.0-py3-none-any.whl'],
    { messageCallback: () => {}, errorCallback: () => {} });
  py.FS.mkdirTree('/work');
  for (const [src, dst] of [
    [vendor + 'pdf2fen/pdf2fen.py', 'pdf2fen.py'],
    [vendor + 'pdf2fen/DejaVuSans.ttf', 'DejaVuSans.ttf'],
    [new URL('../py/bookscan.py', import.meta.url).href, 'bookscan.py'],
    [new URL('../py/faster.py', import.meta.url).href, 'faster.py'],
  ]) {
    const res = await fetch(src);
    if (!res.ok) throw new Error(`could not load ${dst}`);
    py.FS.writeFile('/work/' + dst, new Uint8Array(await res.arrayBuffer()));
  }
  await py.runPythonAsync("import sys\nsys.path.insert(0, '/work')\nimport bookscan");
}

// Let waiting messages (focus, stop, another book) in between steps. Not with
// setTimeout: once the app has been off screen for a few minutes the browser
// lets timers fire only about once a minute, which stalled the scan in the
// background. A message round trip is never held back like that.
const tick = new MessageChannel();
const ticks = [];
tick.port1.onmessage = () => ticks.shift()?.();
const yieldToMessages = () => new Promise((r) => { ticks.push(r); tick.port2.postMessage(0); });

// the next few unscanned pages: the focus page, then forward, with a little look-back
function nextPages(n) {
  const out = [];
  const order = [];
  for (let d = 0; d < total; d++) {
    order.push(focus + d);
    if (d > 0 && d <= 3) order.push(focus - d);
  }
  for (let p = 0; p < total; p++) order.push(p);
  for (const p of order) {
    if (p >= 0 && p < total && todo.has(p) && !out.includes(p)) out.push(p);
    if (out.length >= n) break;
  }
  return out;
}

function recognise(final) {
  const diagrams = JSON.parse(py.runPython('bookscan.results()'));
  lastRecognisedAt = scanned.length;
  post({ type: 'results', diagrams, scannedPages: scanned.slice(), boards: geoms.slice(), final });
  savedAt = Date.now();
}

// Work done during the final check, so that closing the app doesn't lose it. It
// can always be done again, so unlike the library it may live in the browser's
// own database; any problem there only costs time.
const WORK = 'v1';              // change when the saved form or pdf2fen's cutting out changes
let workDb = null;
function work(mode, f) {
  workDb ??= new Promise((resolve, reject) => {
    const r = indexedDB.open('scan-work', 1);
    r.onupgradeneeded = () => r.result.createObjectStore('pieces');
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });
  return workDb.then((d) => new Promise((resolve, reject) => {
    const t = d.transaction('pieces', mode);
    const r = f(t.objectStore('pieces'));
    t.oncomplete = () => resolve(r?.result);
    t.onerror = t.onabort = () => reject(t.error);
  })).catch((e) => { console.warn('scan work', e); });
}
const loadWork = (c) => work('readonly', (s) => s.get([bookId, WORK, c]));
const saveWork = (c, data) => work('readwrite', (s) => s.put(data, [bookId, WORK, c]));
const dropWork = (id) => work('readwrite', (s) => s.delete(IDBKeyRange.bound([id], [id, []])));

const READING = 78, CUTTING = 17, COMPARING = 4;    // rough share of the time, in %
const progress = (extra = {}) => post({ type: 'progress', scanned: scanned.length, total, found,
  percent: Math.floor(READING * scanned.length / total), ...extra });

// every page is read: the last, complete recognition, reporting how far it has got
async function finish() {
  const myGen = gen;
  running = true;
  post({ type: 'checkpoint', scannedPages: scanned.slice(), boards: geoms.slice() });
  const bs = py.globals.get('bookscan');
  const chunks = bs.chunks();
  let done = 0;
  const step = async (n) => {
    done += n;
    progress({ checking: true, percent: Math.floor(READING + CUTTING * done / Math.max(1, found)) });
    await yieldToMessages();
    return myGen === gen;
  };
  for (let c = 0; c < chunks; c++) {
    const size = bs.chunk_boards(c);
    const saved = await loadWork(c);
    if (myGen !== gen) return;
    if (saved && bs.load_chunk(c, saved)) { if (!await step(size)) return; continue; }
    for (let i = 0; i < size; i += 8) {
      bs.prepare(c, i, 8);
      if (!await step(Math.min(8, size - i))) return;
    }
    const data = bs.save_chunk(c);
    const bytes = data.toJs();
    data.destroy();
    await saveWork(c, bytes);
    if (myGen !== gen) return;
  }
  bs.on_compare = (f) => progress({ checking: true, percent: Math.floor(READING + CUTTING + COMPARING * f) });
  try { recognise(true); } finally { bs.on_compare = null; }
  dropWork(bookId);
  running = false;
}

async function loop() {
  const myGen = gen;
  running = true;
  const sbScan = py.globals.get('bookscan').scan;
  while (todo.size) {
    if (myGen !== gen) return;
    const pages = nextPages(urgent ? 1 : 3);
    const g = JSON.parse(sbScan(JSON.stringify(pages)));
    geoms.push(...g);
    found += g.length;
    for (const p of pages) { todo.delete(p); scanned.push(p + 1); }
    progress();
    // save progress every few seconds, so closing the app never loses more than that
    if (Date.now() - savedAt > 5000) {
      post({ type: 'checkpoint', scannedPages: scanned.slice(), boards: geoms.slice() });
      savedAt = Date.now();
    }
    await yieldToMessages();
    if (myGen !== gen) return;
    const focusDone = !todo.has(focus);
    // recognise when someone is waiting on a page; and while the book is open in
    // the reader, after the first stretch of pages and then each time the scanned
    // part has doubled. A pass looks at every board so far and the worker can't
    // switch books during one, so a book nobody is looking at gets a single pass
    // at the end.
    if ((urgent && focusDone) ||
        (watched && lastRecognisedAt === 0 && scanned.length >= Math.min(24, total)) ||
        (watched && lastRecognisedAt > 0 && scanned.length >= lastRecognisedAt * 2 + 10)) {
      urgent = false;
      if (found) recognise(false);
      await yieldToMessages();
      if (myGen !== gen) return;
    }
  }
  await finish();
}

self.onmessage = async (e) => {
  const m = e.data;
  try {
    if (m.type === 'focus') {
      focus = Math.max(0, (m.page | 0) - 1);
      if (m.urgent) {
        urgent = true;
        // the page was scanned already but no recognition has run since: run it now
        if (todo && !todo.has(focus) && lastRecognisedAt < scanned.length && !running) recognise(!todo.size);
      }
      return;
    }
    if (m.type === 'forget') { dropWork(m.book); return; }
    if (m.type === 'watch') { watched = !!m.on; return; }
    if (m.type === 'stop') { gen++; todo = null; running = false; return; }
    if (m.type === 'open') {
      const myGen = ++gen;
      running = false;
      bookId = m.book;
      watched = !!m.watched;
      // wait for the whole start-up, not just for py: boot() sets py before /work and the scripts exist
      if (!booting) booting = boot().catch((e) => { booting = null; py = null; throw e; });   // a failed start can be retried
      post({ type: 'progress', scanned: 0, total: 0, found: 0, loading: true });
      await booting;
      if (myGen !== gen) return;   // another book was asked for meanwhile
      py.FS.writeFile('/work/book.pdf', new Uint8Array(m.pdf));
      const sizes = JSON.parse(py.runPython("bookscan.open_book('/work/book.pdf')"));
      total = sizes.length;
      todo = new Set(Array.from({ length: total }, (_, i) => i));
      scanned = [];
      found = 0;
      geoms = [];
      lastRecognisedAt = 0;
      savedAt = Date.now();
      // carry on from an earlier session: skip its pages, rebuild its boards without searching again
      const r = m.resume;
      if (r && Array.isArray(r.scannedPages) && Array.isArray(r.boards)) {
        const done = r.scannedPages.filter((p) => Number.isInteger(p) && p >= 1 && p <= total && todo.has(p - 1));
        const boards = r.boards.filter((b) => Array.isArray(b) && b[0] >= 1 && b[0] <= total);
        if (boards.length) found = py.globals.get('bookscan').restore(JSON.stringify(boards));
        if (myGen !== gen) return;
        geoms = boards;
        for (const p of done) { todo.delete(p - 1); scanned.push(p); }
      }
      focus = Math.max(0, Math.min(total - 1, (m.page | 0) - 1));
      progress();
      // the diagrams recognised last time are already saved and shown: carry straight on with new pages
      // (a page someone double-taps is still recognised at once), next full recognition as the scan grows
      lastRecognisedAt = scanned.length;
      if (!todo.size) { await finish(); return; }
      await loop();
    }
  } catch (err) {
    if (m.type === 'open' && m.book !== bookId) return;   // a book we have already moved away from
    // Pyodide's FS errors are plain objects: dig out something readable
    const msg = typeof err === 'string' ? err
      : err?.message || (err?.errno !== undefined ? `file system error ${err.errno}${err.name ? ' (' + err.name + ')' : ''}` : JSON.stringify(err) || String(err));
    post({ type: 'error', text: /memory|alloc/i.test(msg)
      ? 'Ran out of memory reading the diagrams in this book.'
      : msg.split('\n').filter(Boolean).slice(-1)[0] });
  }
};
