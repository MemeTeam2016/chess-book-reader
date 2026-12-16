// Reads the diagrams of every book in the library, one book at a time, in the
// background, from the moment a book is imported. Results go straight into
// IndexedDB ('scans'), so a book only ever has to be read once.
//
// A single scan worker lives for the whole app session: starting Pyodide a
// second time in the same WebView process can hang.
import * as store from './store.js';

export class Scanner {
  constructor({ onProgress, onResults, onError } = {}) {
    this.on = { onProgress, onResults, onError };
    this.queue = [];          // book ids still to read, in order
    this.current = null;      // id being read
    this.progress = new Map(); // id -> last progress message
    this.errors = new Map();   // id -> text
    this.worker = null;
  }

  status(id) {
    if (this.errors.has(id)) return { state: 'error', text: this.errors.get(id) };
    if (this.current === id) return { state: 'reading', ...(this.progress.get(id) || {}) };
    if (this.queue.includes(id)) return { state: 'queued' };
    return { state: 'idle' };
  }

  busy(id) { return this.current === id || this.queue.includes(id); }

  // add a book to the queue (no-op if it is already there)
  add(id) {
    if (this.current !== id && !this.queue.includes(id)) this.queue.push(id);
    this.errors.delete(id);
    this.next();
  }

  // the book being read in the reader goes first, starting near its open page
  prefer(id, page) {
    if (this.current === id) return this.focus(id, page);
    if (!this.queue.includes(id)) return;
    this.queue = [id, ...this.queue.filter((x) => x !== id)];
    if (this.current) this.queue.splice(1, 0, this.current);   // put back the one it interrupts
    this.current = null;
    this.next(page);
  }

  focus(id, page, urgent = false) {
    if (this.current === id && this.worker) this.worker.postMessage({ type: 'focus', page, urgent });
  }

  forget(id) {
    this.queue = this.queue.filter((x) => x !== id);
    this.progress.delete(id);
    this.errors.delete(id);
    if (this.current === id) {
      this.current = null;
      this.worker?.postMessage({ type: 'stop' });
      this.next();
    }
  }

  ensureWorker() {
    if (this.worker) return;
    this.worker = new Worker(new URL('./scan-worker.js', import.meta.url), { type: 'module' });
    this.worker.onmessage = (e) => this.handle(e.data);
    this.worker.onerror = (e) => this.handle({ type: 'error', book: this.current, text: e.message || 'scanner crashed' });
  }

  async next(page = 1) {
    if (this.current || !this.queue.length) return;
    const id = this.queue.shift();
    this.current = id;
    const [blob, meta] = await Promise.all([store.get('files', id), store.get('books', id)]);
    if (this.current !== id) return;            // changed while loading
    if (!blob) { this.current = null; return this.next(); }
    this.ensureWorker();
    const buf = await blob.arrayBuffer();
    if (this.current !== id) return;
    this.progress.set(id, { loading: true, scanned: 0, total: 0, found: 0 });
    this.on.onProgress?.(id, this.progress.get(id));
    this.worker.postMessage({ type: 'open', book: id, pdf: buf, page: page > 1 ? page : (meta?.pos?.pageNumber || 1) }, [buf]);
  }

  async handle(m) {
    const id = m.book;
    if (!id || id !== this.current) return;      // from a book we moved away from
    if (m.type === 'progress') {
      this.progress.set(id, m);
      this.on.onProgress?.(id, m);
    } else if (m.type === 'results') {
      await store.put('scans', id, { diagrams: m.diagrams, scannedPages: m.scannedPages, final: m.final, at: Date.now() });
      await store.updateBook(id, { diagrams: m.diagrams.length, scanned: m.final });
      this.on.onResults?.(id, m);
      if (m.final && this.current === id) {
        this.current = null;
        this.progress.delete(id);
        this.next();
      }
    } else if (m.type === 'error') {
      this.errors.set(id, m.text);
      this.on.onError?.(id, m.text);
      if (this.current === id) { this.current = null; this.next(); }
    }
  }
}
