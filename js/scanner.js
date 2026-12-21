// Reads the diagrams of every book in the library, one book at a time, in the
// background, from the moment a book is imported. Results go straight into
// storage ('scans'), so a book only ever has to be read once.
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
    this.retried = new Set();  // ids that already had their one automatic retry
    this.worker = null;
    this.watched = null;      // id of the book open in the reader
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
    this.retried.delete(id);
    this.next();
  }

  // the book being read in the reader goes first, starting near its open page
  prefer(id, page) {
    if (this.current === id) return this.focus(id, page);
    if (!this.queue.includes(id)) return;
    this.queue = [id, ...this.queue.filter((x) => x !== id)];
    if (this.current) this.queue.splice(1, 0, this.current);   // put back the one it interrupts
    // the worker finishes the step it is on for that book first (a full recognition
    // pass can take a minute or more), so this one shows as waiting until then
    this.interrupted = !!this.current;
    this.current = null;
    this.next(page);
  }

  // which book is open in the reader (null: none). Only that one gets
  // recognition passes while its scan is still going.
  watch(id) {
    this.watched = id;
    this.worker?.postMessage({ type: 'watch', on: !!id && id === this.current });
  }

  focus(id, page, urgent = false) {
    if (this.current === id && this.worker) this.worker.postMessage({ type: 'focus', page, urgent });
  }

  forget(id) {
    this.queue = this.queue.filter((x) => x !== id);
    this.progress.delete(id);
    this.errors.delete(id);
    const wasReading = this.current === id;
    if (wasReading) this.worker?.postMessage({ type: 'stop' });
    this.worker?.postMessage({ type: 'forget', book: id });
    if (wasReading) {
      this.current = null;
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
    const waiting = !!this.interrupted;
    this.interrupted = false;
    this.progress.set(id, { loading: true, waiting, scanned: 0, total: 0, found: 0 });
    const [blob, meta, scan] = await Promise.all([store.get('files', id), store.get('books', id), store.get('scans', id)]);
    if (this.current !== id) return;            // changed while loading
    if (!blob || scan?.final) { this.current = null; return this.next(); }   // deleted, or already read
    this.ensureWorker();
    const buf = await blob.arrayBuffer().catch(() => null);
    if (this.current !== id) return;
    if (!buf) return this.handle({ type: 'error', book: id, text: 'the book could not be read' });
    this.on.onProgress?.(id, this.progress.get(id));
    // readPages/boards: how far an earlier session got, so reading carries on instead of starting over
    const resume = scan?.boards && scan.readPages ? { scannedPages: scan.readPages, boards: scan.boards } : null;
    this.worker.postMessage({ type: 'open', book: id, pdf: buf, resume, watched: id === this.watched, page: page > 1 ? page : (meta?.pos?.pageNumber || 1) }, [buf]);
  }

  async handle(m) {
    const id = m.book;
    if (!id || id !== this.current) return;      // from a book we moved away from
    if (m.type === 'progress') {
      this.progress.set(id, m);
      this.on.onProgress?.(id, m);
    } else if (m.type === 'checkpoint') {
      // keep the diagrams already recognised; just record how far the reading got
      const old = await store.get('scans', id);
      if (old?.final || this.current !== id) return;
      // (scannedPages stays as is: it means "diagrams known", which these pages are not yet)
      await store.put('scans', id, { diagrams: [], scannedPages: [], ...old, readPages: m.scannedPages, boards: m.boards, final: false, at: Date.now() });
    } else if (m.type === 'results') {
      // a finished book keeps no board positions: it is never read again
      await store.put('scans', id, { diagrams: m.diagrams, scannedPages: m.scannedPages, final: m.final,
        ...(m.final ? {} : { readPages: m.scannedPages, boards: m.boards }), at: Date.now() });
      await store.updateBook(id, { diagrams: m.diagrams.length, scanned: m.final });
      const done = m.final && this.current === id;
      if (done) { this.current = null; this.progress.delete(id); }   // before telling the app, so the book shows as done
      this.on.onResults?.(id, m);
      if (done) this.next();
    } else if (m.type === 'error') {
      console.warn('diagram reading failed', id, m.text);
      this.current = null;
      if (!this.retried.has(id)) {            // one quiet retry, at the back of the queue
        this.retried.add(id);
        this.queue.push(id);
        this.on.onProgress?.(id, { loading: true, scanned: 0, total: 0, found: 0 });
      } else {
        this.errors.set(id, m.text);
        this.on.onError?.(id, m.text);
      }
      this.next();
    }
  }
}
