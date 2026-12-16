// IndexedDB storage: the books themselves, reading positions, diagram scans,
// and positions corrected by hand in the board editor.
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

export const get = (store, key) => tx(store, 'readonly', (s) => s.get(key));
export const put = (store, key, value) => tx(store, 'readwrite', (s) => s.put(value, key));
export const del = (store, key) => tx(store, 'readwrite', (s) => s.delete(key));
export const all = (store) => tx(store, 'readonly', (s) => s.getAll());

// Ask the browser not to evict our data when space runs low.
export async function persist() {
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
  if (!old) await put('files', id, new Blob([buf], { type: 'application/pdf' }));
  await put('books', id, meta);
  return meta;
}

export async function deleteBook(id) {
  await del('books', id);
  await del('files', id);
  await del('scans', id);
  const d = await db();
  await new Promise((resolve, reject) => {
    const t = d.transaction('edits', 'readwrite');
    const req = t.objectStore('edits').openCursor(IDBKeyRange.bound(id + ':', id + ':￿'));
    req.onsuccess = () => { const c = req.result; if (c) { c.delete(); c.continue(); } };
    t.oncomplete = resolve;
    t.onerror = () => reject(t.error);
  });
}

export async function updateBook(id, patch) {
  const meta = await get('books', id);
  if (!meta) return;
  Object.assign(meta, patch);
  await put('books', id, meta);
}
