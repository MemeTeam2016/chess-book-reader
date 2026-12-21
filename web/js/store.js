// Storage: the books themselves, reading positions, diagram scans, and positions
// corrected by hand in the board editor. Two homes with the same functions:
//
// - In the Android app, ordinary files (Library.kt). The WebView's own database is
//   not used, because the WebView can reset it, and with it the whole library.
//   Records are kept in memory and written to disk on every change.
// - In a desktop browser (testing), IndexedDB.
const android = window.AndroidApp?.libraryList ? window.AndroidApp : null;
export const usesFiles = !!android;

// ---------------------------------------------------------------- IndexedDB
const DB_NAME = 'chess-book-reader';
const STORES = ['books', 'files', 'scans', 'edits'];
let dbp = null;

function db() {
  if (!dbp) {
    dbp = new Promise((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, 1);
      req.onupgradeneeded = () => {
        for (const s of STORES) if (!req.result.objectStoreNames.contains(s)) req.result.createObjectStore(s);
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }
  return dbp;
}

async function tx(store, mode, fn) {
  const d = await db();
  return new Promise((resolve, reject) => {
    const t = d.transaction(store, mode);
    const req = fn(t.objectStore(store));
    t.oncomplete = () => resolve(req && req.result);
    t.onerror = () => reject(t.error);
    t.onabort = () => reject(t.error || new Error('storage aborted'));
  });
}

const idb = {
  get: (store, key) => tx(store, 'readonly', (s) => s.get(key)),
  put: (store, key, value) => tx(store, 'readwrite', (s) => s.put(value, key)),
  all: (store) => tx(store, 'readonly', (s) => s.getAll()),
  async deleteBook(id) {
    const d = await db();
    await new Promise((resolve, reject) => {
      const t = d.transaction(STORES, 'readwrite');
      for (const s of ['books', 'files', 'scans']) t.objectStore(s).delete(id);
      t.objectStore('edits').delete(IDBKeyRange.bound(id + ':', id + ':￿'));
      t.oncomplete = resolve;
      t.onerror = () => reject(t.error);
      t.onabort = () => reject(t.error || new Error('storage aborted'));
    });
  },
};

// ---------------------------------------------------------------- files (Android)
const UNNAMED = 'Recovered book';
const isObj = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
const num = (v, or = 0) => (Number.isFinite(v) ? v : or);
const KIND = { books: 'meta', scans: 'scan', edits: 'edits' };

// Records are checked as they are read (from disk or from a backup), so a damaged
// one costs only itself: a book without a usable scan is simply read again.
const check = {
  meta(v, id) {
    if (!isObj(v)) return null;
    const p = isObj(v.pos) && Number.isInteger(v.pos.pageNumber) && v.pos.pageNumber > 0 ? v.pos : null;
    return { ...v, id, name: String(v.name || UNNAMED).slice(0, 500), size: num(v.size), added: num(v.added), opened: num(v.opened),
      pages: num(v.pages), diagrams: num(v.diagrams), scanned: !!v.scanned,
      pos: p && { pageNumber: p.pageNumber, top: num(p.top, null), left: num(p.left, null),
        scale: Number.isFinite(p.scale) && p.scale > 0 ? p.scale : ['auto', 'page-width', 'page-fit', 'page-actual', 'page-height'].includes(p.scale) ? p.scale : 'page-width' } };
  },
  scan(v) {
    const ok = isObj(v) && Array.isArray(v.diagrams) && Array.isArray(v.scannedPages)
      && v.diagrams.every((d) => isObj(d) && Number.isInteger(d.page) && typeof d.fen === 'string'
        && Array.isArray(d.rect) && d.rect.length === 4 && d.rect.every(Number.isFinite));
    return ok ? v : null;
  },
  edits(v, id) {
    if (!isObj(v)) return null;
    const out = {};
    for (const [k, e] of Object.entries(v))
      if (k.startsWith(id + ':') && isObj(e) && typeof e.fen === 'string' && e.fen.length < 120) out[k] = { key: k, fen: e.fen, at: num(e.at) };
    return out;
  },
};

const mem = { books: new Map(), scans: new Map(), edits: new Map() };   // edits: id -> { key: edit }
const pdfs = new Map();      // id -> size of the PDF on disk
const recovered = new Set(); // books whose record was lost
const copy = (v) => (v === undefined ? undefined : structuredClone(v));

async function readRecord(area, id, kind) {
  for (const suffix of area === 'library' ? ['', '.bak'] : ['']) {     // .bak: the version before the last save
    try {
      const res = await fetch(new URL(`../${area}/${id}.${kind}.json${suffix}`, import.meta.url));
      const v = res.ok ? check[kind](await res.json(), id) : null;
      if (v) return v;
    } catch (e) { console.warn(`damaged record ${id}.${kind}${suffix}`, e); }
  }
  return null;
}

const save = (store, id, value) => android.librarySave(`${id}.${KIND[store]}.json`, JSON.stringify(value));
function flush() {
  const problem = android.libraryFlush();
  if (problem) throw new Error(problem);
}

const files = {
  async get(store, key) {
    if (store !== 'files') return copy(mem[store].get(key));
    if (!hasPdf(key)) return undefined;
    // read into memory when wanted: a Blob of this size needs free disk space
    return { size: pdfs.get(key), async arrayBuffer() {
      const res = await fetch(new URL(`../library/${key}.pdf`, import.meta.url));
      if (!res.ok) throw new Error('its file is missing');
      return res.arrayBuffer();
    } };
  },
  async put(store, key, value) {
    if (store === 'files') return writePdf(key, value);
    if (store === 'edits') {
      const id = key.split(':')[0];
      const all = { ...mem.edits.get(id), [key]: { ...value, at: Date.now() } };
      mem.edits.set(id, all);
      save('edits', id, all);
    } else {
      mem[store].set(key, copy(value));
      save(store, key, value);
    }
  },
  async all(store) {
    if (store === 'edits') return [...mem.edits.values()].flatMap((e) => copy(Object.values(e)));
    return [...mem[store].values()].map(copy);
  },
  async deleteBook(id) {
    for (const m of [mem.books, mem.scans, mem.edits, pdfs]) m.delete(id);
    android.libraryDelete(id);
  },
};

// Is the book's PDF there and complete? (Always true in the browser.)
export function hasPdf(id) {
  if (!android) return true;
  const size = mem.books.get(id)?.size;
  return pdfs.has(id) && (!size || pdfs.get(id) === size);
}

const base64 = (blob) => new Promise((resolve, reject) => {
  const r = new FileReader();
  r.onload = () => resolve(r.result.slice(r.result.indexOf(',') + 1));
  r.onerror = () => reject(r.error);
  r.readAsDataURL(blob);
});

// Android checks the finished file against its id (a hash of the contents)
let writing = Promise.resolve();
function writePdf(id, blob) {
  const step = (problem) => { if (problem) throw new Error(problem); };
  const job = writing.then(async () => {        // one at a time
    step(android.pdfBegin(id));
    const CHUNK = 1.5 * 1024 * 1024;            // a multiple of 3, so pieces decode cleanly
    for (let i = 0; i < blob.size; i += CHUNK) step(android.pdfChunk(id, await base64(blob.slice(i, i + CHUNK))));
    step(android.pdfEnd(id));
    pdfs.set(id, blob.size);
  });
  writing = job.catch(() => {});
  return job;
}

// Load the library. Returns how many books could not be moved out of the old database.
export async function init(onMoving) {
  if (!android) { await db(); return 0; }
  const list = JSON.parse(android.libraryList());
  const ids = new Set();
  for (const [name, size] of Object.entries(list)) {
    const id = name.split('.')[0];
    ids.add(id);
    if (name === `${id}.pdf`) pdfs.set(id, size);
  }
  const has = (id, kind) => `${id}.${kind}.json` in list || `${id}.${kind}.json.bak` in list;
  await Promise.all([...ids].map(async (id) => {
    const [meta, scan, edits] = await Promise.all(['meta', 'scan', 'edits'].map((k) => (has(id, k) ? readRecord('library', id, k) : null)));
    if (scan) mem.scans.set(id, scan);
    if (edits) mem.edits.set(id, edits);
    if (meta) mem.books.set(id, meta);
    else if (pdfs.has(id)) {     // its record is lost but the book is here: keep it
      const m = check.meta({ size: pdfs.get(id), diagrams: scan?.diagrams.length, scanned: scan?.final }, id);
      mem.books.set(id, m);
      recovered.add(id);
      save('books', id, m);
    }
  }));
  return moveFromDatabase(onMoving);
}

// Up to 1.0.8 the library was in the WebView's database. Each book's old copy is removed
// only once the new one is safely on disk; one that fails stays there and is tried again.
async function moveFromDatabase(onMoving) {
  let left = 0;
  let old;
  try {
    if (indexedDB.databases && !(await indexedDB.databases()).some((d) => d.name === DB_NAME)) return 0;
    old = await idb.all('books');
  } catch (e) { console.warn('old library database:', e); return -1; }
  for (const b of old) {
    try {
      onMoving?.();
      if (recovered.has(b.id)) mem.books.delete(b.id);     // an earlier move was cut short
      if (!hasPdf(b.id) || !mem.books.has(b.id)) {
        const blob = await idb.get('files', b.id);
        if (blob) await writePdf(b.id, blob);
        const scan = check.scan(await idb.get('scans', b.id));
        const edits = check.edits(Object.fromEntries((await idb.all('edits')).map((e) => [e.key, e])), b.id);
        if (scan && !mem.scans.has(b.id)) await files.put('scans', b.id, scan);
        if (Object.keys(edits).length && !mem.edits.has(b.id)) { mem.edits.set(b.id, edits); save('edits', b.id, edits); }
        await files.put('books', b.id, mem.books.get(b.id) || check.meta(b, b.id));
        flush();
      }
      await idb.deleteBook(b.id);
    } catch (e) {
      console.warn('moving', b.id, e);
      mem.books.delete(b.id);      // not shown half-moved
      left++;
    }
  }
  return left;
}

// ---------------------------------------------------------------- both
const home = android ? files : idb;
export const { get, put, all, deleteBook } = home;

// Ask the browser not to evict our data when space runs low.
export async function persist() {
  if (android) return;
  try { if (navigator.storage && navigator.storage.persist) await navigator.storage.persist(); } catch {}
}

export async function bookId(buf) {
  const h = new Uint8Array(await crypto.subtle.digest('SHA-256', buf));
  return Array.from(h.slice(0, 10), (b) => b.toString(16).padStart(2, '0')).join('');
}

export async function addBook(file) {
  const buf = await file.arrayBuffer();
  const id = await bookId(buf);
  const old = await get('books', id);
  const name = String(file.name || 'book.pdf').replace(/\.pdf$/i, '');
  const meta = old || { id, name, size: buf.byteLength, added: Date.now(), pos: null, pages: 0 };
  meta.opened = Date.now();
  meta.size = buf.byteLength;
  if (meta.name === UNNAMED) meta.name = name;
  // (adding a book whose PDF went missing brings it back, with its place and corrections)
  if (!old || !hasPdf(id)) await put('files', id, new Blob([buf], { type: 'application/pdf' }));
  await put('books', id, meta);
  if (android) flush();
  return meta;
}

export async function updateBook(id, patch) {
  if (android) {       // in one go, so it can't bring back a book being removed
    const m = mem.books.get(id);
    if (m) { Object.assign(m, copy(patch)); save('books', id, m); }
    return;
  }
  const meta = await get('books', id);
  if (!meta) return;
  Object.assign(meta, patch);
  await put('books', id, meta);
}

// Merge an opened backup into the library. Nothing is lost: books not in the backup stay,
// and where both have a book, the later reading place and correction win.
// onReplace(id) is called before a finished scan from the backup is put in.
export async function mergeBackup(ids, onReplace) {
  let added = 0, updated = 0, failed = 0;
  for (const id of ids) {
    try {
      const [b, scan, edits] = await Promise.all(['meta', 'scan', 'edits'].map((k) => readRecord('restore', id, k)));
      const mine = mem.books.get(id);
      if (!hasPdf(id)) {
        const res = await fetch(new URL(`../restore/${id}.pdf`, import.meta.url));
        const size = res.ok ? (await res.arrayBuffer()).byteLength : 0;
        if (size && android.adoptPdf(id)) pdfs.set(id, size);
        else if (!mine) { failed++; continue; }
      }
      const meta = !mine ? b || check.meta({}, id) : b && (b.opened > mine.opened || !mine.pos) ? { ...mine, pos: b.pos || mine.pos, opened: Math.max(b.opened, mine.opened) } : { ...mine };
      if (pdfs.has(id)) meta.size = pdfs.get(id);
      const had = mem.scans.get(id);
      if (scan && (!had || (scan.final && !had.final))) {
        if (scan.final) onReplace?.(id);
        await put('scans', id, scan);
        Object.assign(meta, { diagrams: scan.diagrams.length, scanned: !!scan.final });
      } else if (!had) Object.assign(meta, { diagrams: 0, scanned: false });
      if (edits) {
        const all = { ...mem.edits.get(id) };
        for (const [k, e] of Object.entries(edits)) if (!all[k] || e.at > num(all[k].at)) all[k] = e;
        mem.edits.set(id, all);
        save('edits', id, all);
      }
      await put('books', id, meta);
      flush();
      if (mine) updated++; else added++;
    } catch (e) { console.warn('restoring', id, e); failed++; }
  }
  android.restoreDone();
  return { added, updated, failed };
}
