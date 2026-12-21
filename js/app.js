// Chess Book Reader: a PDF reader (pdf.js) whose chess diagrams open on an
// analysis board when double-tapped. Diagrams are found and read by pdf2fen
// running in the background (see scan-worker.js).
import './polyfills.js';
import * as pdfjsLib from '../vendor/pdfjs/pdf.min.mjs';
import * as store from './store.js';
import { BoardPane, looksUpsideDown } from './board.js';
import { setupColors } from './colors.js';
import { Scanner } from './scanner.js';
import { paintIcons, icon } from './icons.js';
paintIcons();

globalThis.pdfjsLib = pdfjsLib;
pdfjsLib.GlobalWorkerOptions.workerSrc = new URL('./pdf-worker.mjs', import.meta.url).href;
const { PDFViewer, EventBus, PDFLinkService, PDFFindController, FindState } = await import('../vendor/pdfjs/pdf_viewer.mjs');

const $ = (id) => document.getElementById(id);
const PDFJS = new URL('../vendor/pdfjs/', import.meta.url).href;
const UI = 'cbr.ui';
// saved UI settings, checked so a damaged or outdated value can never stop the app starting
const ui = (() => {
  let v;
  try { v = JSON.parse(localStorage.getItem(UI) || '{}'); } catch { v = {}; }
  if (!v || typeof v !== 'object' || Array.isArray(v)) v = {};
  const r = Number(v.ratio);
  v.ratio = Number.isFinite(r) ? Math.min(0.8, Math.max(0.25, r)) : 0.5;
  return v;
})();
const saveUi = () => localStorage.setItem(UI, JSON.stringify(ui));
const colors = setupColors(ui, saveUi);
const android = window.AndroidApp || null;
// The same page is also a website (GitHub Pages): there a mouse, a keyboard and a wide window are normal.
const web = !android;
document.documentElement.classList.toggle('web', web);

// ---------------------------------------------------------------- helpers
let toastTimer = null;
function toast(text, action, ms = 3500) {
  const t = $('toast');
  placeToast();
  t.textContent = text;
  if (action) {
    const b = document.createElement('button');
    b.textContent = action.label;
    b.onclick = () => { t.hidden = true; action.run(); };
    t.append(b);
  }
  t.style.transform = ''; t.style.opacity = '';
  t.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { t.hidden = true; }, ms);
}
// messages show over whichever screen is up
function placeToast() {
  const home = $('reader').hidden ? $('library') : $('pdfPane');
  if ($('toast').parentElement !== home) home.append($('toast'));
}
function hideToast() { clearTimeout(toastTimer); $('toast').hidden = true; }

// swipe the message sideways (or down) to dismiss it
{
  const t = $('toast');
  let start = null;
  t.addEventListener('pointerdown', (e) => {
    if (e.target.closest('button')) return;
    start = { x: e.clientX, y: e.clientY, id: e.pointerId };
    t.style.transition = 'none';
  });
  t.addEventListener('pointermove', (e) => {
    if (!start || e.pointerId !== start.id) return;
    const dx = e.clientX - start.x, dy = Math.max(0, e.clientY - start.y);
    if (Math.abs(dx) > 6 || dy > 6) { try { t.setPointerCapture(e.pointerId); } catch {} }
    const d = Math.abs(dx) >= dy ? `translateX(${dx}px)` : `translateY(${dy}px)`;
    t.style.transform = d;
    t.style.opacity = String(Math.max(0.2, 1 - Math.max(Math.abs(dx), dy) / 250));
  });
  const end = (e) => {
    if (!start || e.pointerId !== start.id) return;
    const dx = e.clientX - start.x, dy = e.clientY - start.y;
    start = null;
    t.style.transition = '';
    if (Math.abs(dx) > 70 || dy > 50) {
      t.style.transform = Math.abs(dx) >= dy ? `translateX(${dx > 0 ? 120 : -120}%)` : 'translateY(150%)';
      t.style.opacity = '0';
      setTimeout(hideToast, 180);
    } else { t.style.transform = ''; t.style.opacity = ''; }
  };
  t.addEventListener('pointerup', end);
  t.addEventListener('pointercancel', end);
}

function dialog(text, { input, ok = 'OK', cancel = 'Cancel' } = {}) {
  const d = $('dialog');
  d.querySelector('.dlg-text').textContent = text;
  const inp = d.querySelector('.dlg-input');
  inp.hidden = input === undefined;
  if (input !== undefined) { inp.value = input; inp.inputMode = 'numeric'; }
  d.querySelector('.dlg-ok').textContent = ok;
  d.querySelector('.dlg-cancel').textContent = cancel;
  d.hidden = false;
  if (input !== undefined) setTimeout(() => { inp.focus(); inp.select(); }, 50);
  return new Promise((resolve) => {
    const done = (v) => { d.hidden = true; d.onclick = null; inp.onkeydown = null; resolve(v); };
    d.querySelector('.dlg-ok').onclick = () => done(input !== undefined ? inp.value : true);
    d.querySelector('.dlg-cancel').onclick = () => done(null);
    inp.onkeydown = (e) => { if (e.key === 'Enter') done(inp.value); };
    d.onclick = (e) => { if (e.target === d) done(null); };
  });
}

function openUrl(url) {
  if (android) android.openUrl(url);
  else window.open(url, '_blank', 'noopener');
}

// keep the screen on while the app is open (the Android app also sets FLAG_KEEP_SCREEN_ON)
let wakeLock = null;
async function keepAwake() {
  if (document.visibilityState !== 'visible' || !navigator.wakeLock) return;
  try { wakeLock = await navigator.wakeLock.request('screen'); } catch { wakeLock = null; }
}
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible') keepAwake();
  else savePosition(true);
});
keepAwake();

// ---------------------------------------------------------------- library
async function showLibrary() {
  openSeq++;
  opening = 0;
  closeBook();
  $('reader').hidden = true;
  $('library').hidden = false;
  placeToast();
  const books = (await store.all('books')).sort((a, b) => (b.opened || 0) - (a.opened || 0));
  const list = $('bookList');
  list.textContent = '';
  $('emptyLib').hidden = web || books.length > 0;     // (the website's drop box says it all)
  $('backupBtn').disabled = !books.length;
  for (const b of books) {
    const li = document.createElement('li');
    li.className = 'book';
    const info = document.createElement('div');
    info.className = 'book-info';
    const name = document.createElement('div');
    name.className = 'book-name';
    name.textContent = b.name;
    const sub = document.createElement('div');
    sub.className = 'book-sub muted';
    const page = b.pos?.pageNumber;
    sub.textContent = !store.hasPdf(b.id) ? 'The PDF is missing. Add it again to carry on where you were.'
      : b.pages ? (page ? `page ${page} of ${b.pages}` : `${b.pages} pages`) : 'not opened yet';
    const scan = document.createElement('div');
    scan.className = 'book-scan muted';
    scan.dataset.id = b.id;
    const bar = document.createElement('div');
    bar.className = 'progress';
    bar.style.setProperty('--p', b.pages && page ? (page / b.pages) : 0);
    info.append(name, sub, scan, bar);
    const del = document.createElement('button');
    del.className = 'icon del';
    del.innerHTML = icon('trash');
    del.setAttribute('aria-label', `Remove ${b.name}`);
    del.onclick = async (e) => {
      e.stopPropagation();
      if (await dialog(`Remove “${b.name}” from the library? Your place, its diagram scan and your corrections go with it. (The PDF file on your ${web ? 'device' : 'phone'} isn't touched.)`, { ok: 'Remove' })) {
        scanner.forget(b.id);
        reportScan();   // nothing left to read: let Android drop the notification
        await store.deleteBook(b.id);
        showLibrary();
      }
    };
    li.append(info, del);
    li.onclick = () => openBook(b.id);
    list.append(li);
    updateLibraryRow(b.id);
  }
}

function updateLibraryRow(id) {
  const el = document.querySelector(`.book-scan[data-id="${id}"]`);
  if (!el) return;
  const st = scanner.status(id);
  if (st.state === 'reading') {
    el.textContent = st.waiting ? 'Diagrams: waiting for the other book to pause…'
      : st.loading || !st.total ? 'Reading diagrams: starting…'
      : `${st.checking ? 'Checking' : 'Reading'} diagrams: ${st.percent}% · ${st.found} found`;
  } else if (st.state === 'queued') el.textContent = 'Diagrams: waiting to be read';
  else if (st.state === 'error') el.textContent = 'Diagram reading failed';
  else {
    store.get('books', id).then((b) => {
      if (b) el.textContent = b.scanned || b.diagrams ? `${b.diagrams || 0} diagrams` : '';
    });
  }
  el.classList.toggle('active', st.state === 'reading');
}

// Make sure a file really is a PDF that opens before it goes in the library.
// Returns an error message, or null if it is fine.
async function checkPdf(file) {
  if (!file.size) return 'That file is empty.';
  const head = new Uint8Array(await file.slice(0, 1024).arrayBuffer());
  if (!new TextDecoder('latin1').decode(head).includes('%PDF-')) return "That file isn't a PDF.";
  const task = pdfjsLib.getDocument({ data: new Uint8Array(await file.arrayBuffer()), isEvalSupported: false, enableXfa: false,
    standardFontDataUrl: PDFJS + 'standard_fonts/', wasmUrl: PDFJS + 'wasm/' });
  try {
    const doc = await task.promise;
    if (!doc.numPages) return 'That PDF has no pages.';
    return null;
  } catch (e) {
    if (e?.name === 'PasswordException') return "That PDF is password-protected, so it can't be opened here. Remove the password first (e.g. print it to a new PDF).";
    return `That PDF looks damaged and can't be opened (${e?.message || e}).`;
  } finally {
    task.destroy();
  }
}

const lowSpace = (e) => (e?.name === 'QuotaExceededError' ? 'there is not enough storage space left for it.'
  : e?.name === 'NotReadableError' || /fetch/i.test(e?.message) ? `it could not be read. Is the ${web ? 'device' : 'phone'} low on storage space?` : e.message);
// what to leave open while a book is being read
const keepOpen = web ? "Keep this tab open until it reaches 100%." : "Don't close the app from your recent apps until it reaches 100%.";
async function addFile(file) {
  if (!file) return;
  if (file.size > 400 * 1024 * 1024) { toast('That file is too big (over 400 MB).'); return; }
  const problem = await checkPdf(file).catch((e) => 'Could not add that book: ' + lowSpace(e));
  if (problem) { toast(problem, null, 7000); return; }
  try {
    const meta = await store.addBook(file);
    store.persist();
    const scan = await store.get('scans', meta.id);
    if (!scan?.final) scanner.add(meta.id);
    await openBook(meta.id);
    if (!scan?.final) {
      toast(web ? "Finding this book's diagrams. The first time, the diagram reader has to download (about 45 MB). "
          + 'You can start reading; keep this tab open until it reaches 100%. (If you close it, it carries on next time.)'
        : "Reading this book's diagrams. You can keep reading or switch apps, but don't close "
          + 'Chess Books from your recent apps until it reaches 100%. (If you do, it carries on next time.)', null, 12000);
    }
  } catch (e) {
    toast('Could not add that book: ' + lowSpace(e), null, 12000);
  }
}
$('fileInput').addEventListener('change', (e) => { addFile(e.target.files[0]); e.target.value = ''; });

// website: drop PDFs anywhere on the page
if (web) {
  const hasFiles = (e) => [...(e.dataTransfer?.types || [])].includes('Files');
  let overTimer = null;     // dragover keeps firing while a file is held over the page
  const over = (on) => {
    clearTimeout(overTimer);
    document.body.classList.toggle('dropping', on);
    if (on) overTimer = setTimeout(() => over(false), 400);
  };
  window.addEventListener('dragover', (e) => { if (hasFiles(e)) { e.preventDefault(); over(true); } });
  window.addEventListener('drop', async (e) => {
    if (!hasFiles(e)) return;
    e.preventDefault();
    over(false);
    for (const f of [...e.dataTransfer.files]) await addFile(f);    // the last one stays open
  });
}

// PDFs opened from another app ("Open with", or a download)
async function takeIntentPdf() {
  if (!android || !android.takeIntentPdf) return;
  const info = android.takeIntentPdf();
  if (!info) return;
  try {
    const { url, name } = JSON.parse(info);
    const res = await fetch(url);
    if (!res.ok) throw new Error(res.status);
    const data = await res.arrayBuffer();
    android.doneIntentPdf?.();
    await addFile(new File([data], name || 'book.pdf', { type: 'application/pdf' }));
  } catch (e) {
    toast('Could not open that PDF: ' + lowSpace(e), null, 12000);
  }
}
window.onAndroidIntent = takeIntentPdf;

// ---------------------------------------------------------------- backup and restore (Android)
$('libraryTools').hidden = !store.usesFiles;
$('backupBtn').onclick = () => android.backup();
$('restoreBtn').onclick = () => android.restore();
const LONG = 30 * 60 * 1000;
const count = (n) => `${n} book${n === 1 ? '' : 's'}`;
window.onLibraryBusy = (what) => {
  toast(what === 'saving' ? 'Saving the backup… Keep the app open.' : 'Opening the backup… Keep the app open.', null, LONG);
};
async function libraryEvents() {
  for (let text; (text = android?.libraryEvent?.());) {
    const e = JSON.parse(text);
    if (e.type === 'error') toast(`Your library could not be saved: ${e.error}. Recent changes may be lost when the app closes.`, null, 15000);
    else if (e.type === 'backup') {
      if (e.error) toast(`The backup was not saved: ${e.error}.`, null, 10000);
      else toast(`Backup saved${e.checked ? ' and checked' : " (it couldn't be read back to check it)"}: ${count(e.books)}.`, null, 8000);
    } else if (e.type === 'restore') {
      if (e.error) toast(`That backup could not be opened: ${e.error}.`, null, 10000);
      else await restoreBooks(e);
    }
  }
}
window.onLibraryEvent = libraryEvents;
async function restoreBooks({ ids }) {
  const r = await store.mergeBackup(ids, (id) => scanner.forget(id));
  for (const id of ids) {
    if (await store.get('books', id) && store.hasPdf(id) && !(await store.get('scans', id))?.final) scanner.add(id);
  }
  reportScan();
  if (book && ids.includes(book.meta.id)) await openBook(book.meta.id);
  else if (!$('library').hidden) await showLibrary();
  const parts = [];
  if (r.added) parts.push(`${count(r.added)} restored`);
  if (r.updated) parts.push(`${r.updated} already here`);
  if (r.failed) parts.push(`${r.failed} could not be restored`);
  toast(parts.length ? `Backup: ${parts.join(', ')}.` : 'That backup has no books in it.', null, 8000);
}

// ---------------------------------------------------------------- reader
const eventBus = new EventBus();
const linkService = new PDFLinkService({ eventBus });
const container = $('pdfContainer');
const findController = new PDFFindController({ linkService, eventBus });
const viewer = new PDFViewer({
  container,
  viewer: $('pdfViewer'),
  eventBus,
  linkService,
  findController,
  removePageBorders: true,
  textLayerMode: 1,      // invisible text over each page, for search
  annotationMode: pdfjsLib.AnnotationMode.ENABLE,
  maxCanvasPixels: 2 ** 25,
  imageResourcesPath: PDFJS + 'images/',
});
linkService.setViewer(viewer);

let book = null;        // { meta, doc, diagrams: [], byPage: Map, scanned: Set, final, edits: Map }
let pendingTap = null;

// reads every book's diagrams in the background, starting as soon as it is imported
const scanner = new Scanner({
  onProgress(id, m) {
    if (book?.meta.id === id) { book.progress = m; updateScanChip(); }
    updateLibraryRow(id);
    reportScan();
  },
  onResults(id, m) {
    if (book?.meta.id === id) setDiagrams(m.diagrams, m.scannedPages, m.final);
    updateLibraryRow(id);
    reportScan();
  },
  onError(id, text) {
    reportScan();
    if (book?.meta.id === id) {
      book.scanError = text;
      updateScanChip();
      if (pendingTap) { pendingTap = null; toast('Diagram reading failed: ' + text, null, 6000); }
    }
    updateLibraryRow(id);
  },
});

// Tell Android while a book is being read, so it keeps the app running (with a
// progress notification) when it leaves the screen. Sent only when something
// visible changes; "finished" waits a moment, as one book hands over to the next.
let scanReport = '';
let scanIdleTimer = 0;
async function reportScan() {
  if (!android?.scanning) return;
  const id = scanner.current;
  if (!id) {
    clearTimeout(scanIdleTimer);
    scanIdleTimer = setTimeout(() => {
      if (scanner.current || scanReport === 'idle') return;
      scanReport = 'idle';
      android.scanning(false, '', -1);
    }, 3000);
    return;
  }
  clearTimeout(scanIdleTimer);
  const p = scanner.progress.get(id);
  const pct = p && p.total && !p.loading ? p.percent : -1;
  const name = (await store.get('books', id))?.name || 'Chess book';
  if (scanner.current !== id) return;
  const key = `${id}:${pct}`;
  if (key === scanReport) return;
  scanReport = key;
  android.scanning(true, name, pct);
}

let openSeq = 0;         // bumped by showLibrary/openBook so a slow open can't land on top of the library
let opening = 0;         // openSeq of a book still being opened, or 0
async function openBook(id) {
  const seq = ++openSeq;
  opening = seq;
  try { await openBookInner(id, seq); } finally { if (opening === seq) opening = 0; }
}
async function openBookInner(id, seq) {
  const meta = await store.get('books', id);
  const blob = await store.get('files', id);
  if (seq !== openSeq) return;
  if (!meta || !blob) {
    toast(meta ? 'The PDF of this book is missing. Add it again: your place and corrections are kept.' : 'That book is missing from storage.', null, 6000);
    return showLibrary();
  }
  closeBook();
  $('library').hidden = true;
  hideToast();
  $('reader').hidden = false;
  $('bookTitle').textContent = meta.name;
  meta.opened = Date.now();
  store.put('books', id, meta);

  let doc;
  try {
    doc = await pdfjsLib.getDocument({
      data: new Uint8Array(await blob.arrayBuffer()),
      cMapUrl: PDFJS + 'cmaps/', cMapPacked: true,
      standardFontDataUrl: PDFJS + 'standard_fonts/',
      wasmUrl: PDFJS + 'wasm/', iccUrl: PDFJS + 'iccs/',
      isEvalSupported: false, enableXfa: false,
    }).promise;
    if (seq !== openSeq) { doc.loadingTask.destroy(); return; }
  } catch (e) {
    if (seq !== openSeq) return;
    toast('Could not open this PDF: ' + e.message, null, 6000);
    return showLibrary();
  }
  const edits = new Map();
  for (const e of await store.all('edits')) if (e.key.startsWith(id + ':')) edits.set(e.key, e.fen);
  if (seq !== openSeq) { doc.loadingTask.destroy(); return; }
  book = { meta, doc, diagrams: [], byPage: new Map(), scanned: new Set(), final: false, edits };
  if (meta.pages !== doc.numPages) store.updateBook(id, { pages: doc.numPages });
  meta.pages = doc.numPages;
  viewer.setDocument(doc);
  linkService.setDocument(doc);

  const cached = await store.get('scans', id);
  if (cached) setDiagrams(cached.diagrams, cached.scannedPages, cached.final);
  if (!cached || !cached.final) {
    scanner.add(id);
    scanner.prefer(id, meta.pos?.pageNumber || 1);
    scanner.watch(id);
    book.progress = scanner.status(id).state === 'reading' ? scanner.progress.get(id) : null;
    book.scanError = scanner.errors.get(id) || null;
  }
  updateScanChip();
}

function closeBook() {
  if (!book) return;
  const doc = book.doc;
  // each step guarded: a failure here must never leave the user stuck in a blank reader
  const step = (f) => { try { f(); } catch (e) { console.warn('closeBook:', e); } };
  step(() => savePosition(true));
  step(() => closeBoard());
  pendingTap = null;
  step(() => closeFind());
  book = null;
  step(() => scanner.watch(null));
  step(() => viewer.setDocument(null));
  step(() => linkService.setDocument(null));
  // pdf.js 6: the document is freed through its loading task
  step(() => { const t = doc.loadingTask?.destroy?.() ?? doc.destroy?.(); t?.catch?.(() => {}); });
}

// Restore the reading position. pdf.js first lays out unloaded pages at the
// first page's size; when the real sizes arrive ('pagesloaded') pages that
// differ by a pixel or two add up, so the position is restored again then,
// unless the reader has started moving around.
let restorePos = null;
const restore = () => {
  const pos = restorePos;
  if (!book || !pos?.pageNumber) return;
  viewer.scrollPageIntoView({
    pageNumber: pos.pageNumber,
    destArray: [null, { name: 'XYZ' }, pos.left, pos.top, null],
    allowNegativeOffset: true,
  });
};
eventBus.on('pagesinit', () => {
  if (!book) return;
  const pos = book.meta.pos;
  // on a wide window 'auto' stops at a readable size instead of filling the whole width
  viewer.currentScaleValue = pos?.scale || (web ? 'auto' : 'page-width');
  restorePos = pos?.pageNumber ? { ...pos } : null;
  restore();
});
eventBus.on('pagesloaded', () => { restore(); restorePos = null; });
for (const ev of ['touchstart', 'wheel', 'pointerdown', 'keydown'])
  container.addEventListener(ev, () => { restorePos = null; }, { passive: true });

// ----- reading position
let saveTimer = null;
let lastLocation = null;
eventBus.on('updateviewarea', ({ location }) => {
  if (!book || !location) return;
  lastLocation = location;
  $('pageChip').textContent = `${location.pageNumber}/${book.doc.numPages}`;
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => savePosition(), 600);
  scanner.focus(book.meta.id, location.pageNumber);
});

function savePosition(now) {
  if (!book || !lastLocation) return;
  clearTimeout(saveTimer);
  const scale = viewer.currentScaleValue;
  book.meta.pos = {
    pageNumber: lastLocation.pageNumber, top: lastLocation.top, left: lastLocation.left,
    scale: typeof scale === 'string' && isNaN(+scale) ? scale : viewer.currentScale,
  };
  const p = store.updateBook(book.meta.id, { pos: book.meta.pos });
  if (now) p.catch(() => {});
}
window.addEventListener('pagehide', () => savePosition(true));

$('pageChip').onclick = async () => {
  if (!book) return;
  const v = await dialog(`Go to page (1–${book.doc.numPages})`, { input: String(viewer.currentPageNumber), ok: 'Go' });
  if (v === null || !book) return;                       // cancelled, or the book was closed meanwhile
  const n = parseInt(String(v).trim(), 10);
  if (Number.isNaN(n)) { if (String(v).trim()) toast('Type a page number.'); return; }
  viewer.currentPageNumber = Math.min(book.doc.numPages, Math.max(1, n));   // out of range: first or last page
};
$('backBtn').onclick = () => showLibrary();
$('boardBtn').onclick = () => openBoard('rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1', { label: 'Analysis board' });

// refit when the pane changes size (split opened, divider dragged, rotation)
// Only a width change needs a refit: resetting the scale scrolls to the top of the page.
let fitTimer = null;
let fitWidth = 0;
new ResizeObserver(() => {
  clearTimeout(fitTimer);
  fitTimer = setTimeout(() => {
    if (!book) return;
    const sv = viewer.currentScaleValue;
    const w = container.clientWidth;
    if (w !== fitWidth && (sv === 'page-width' || sv === 'page-fit' || sv === 'auto')) {
      const loc = lastLocation;
      viewer.currentScaleValue = sv;
      if (loc && fitWidth) {
        viewer.scrollPageIntoView({ pageNumber: loc.pageNumber, destArray: [null, { name: 'XYZ' }, loc.left, loc.top, null], allowNegativeOffset: true });
      }
    } else {
      viewer.update();
    }
    fitWidth = w;
  }, 120);
}).observe(container);

// ----- zoom buttons and Ctrl + mouse wheel (website)
eventBus.on('scalechanging', ({ scale }) => { $('zoomChip').textContent = `${Math.round(scale * 100)}%`; });
// keeps the point (x, y) of the window in place; without one, the middle of the page area
function zoomBy(f, x, y) {
  if (!book) return;
  const r = container.getBoundingClientRect();
  const s0 = viewer.currentScale, s1 = Math.min(6, Math.max(0.3, s0 * f));
  const cx = x === undefined ? r.width / 2 : x - r.left, cy = y === undefined ? r.height / 2 : y - r.top;
  const ox = container.scrollLeft + cx, oy = container.scrollTop + cy;
  restorePos = null;
  viewer.currentScale = s1;
  container.scrollLeft = ox * s1 / s0 - cx;
  container.scrollTop = oy * s1 / s0 - cy;
}
function fitPage() {
  if (!book) return;
  const loc = lastLocation;
  viewer.currentScaleValue = viewer.currentScaleValue === 'page-width' ? 'auto' : 'page-width';
  if (loc) viewer.scrollPageIntoView({ pageNumber: loc.pageNumber, destArray: [null, { name: 'XYZ' }, loc.left, loc.top, null], allowNegativeOffset: true });
}
$('zoomOut').onclick = () => zoomBy(1 / 1.15);
$('zoomIn').onclick = () => zoomBy(1.15);
$('zoomChip').onclick = fitPage;
container.addEventListener('wheel', (e) => {
  if (!e.ctrlKey && !e.metaKey) return;
  e.preventDefault();
  zoomBy(Math.exp(-Math.max(-60, Math.min(60, e.deltaY)) / 300), e.clientX, e.clientY);
}, { passive: false });

// ----- pinch to zoom (the page's own zoom is off so double-tap is ours)
let pinch = null;
const dist = (t) => Math.hypot(t[0].clientX - t[1].clientX, t[0].clientY - t[1].clientY);
container.addEventListener('touchstart', (e) => {
  if (e.touches.length !== 2 || !book) return;
  const r = container.getBoundingClientRect();
  const cx = (e.touches[0].clientX + e.touches[1].clientX) / 2 - r.left;
  const cy = (e.touches[0].clientY + e.touches[1].clientY) / 2 - r.top;
  pinch = { d0: dist(e.touches), scale0: viewer.currentScale, cx, cy, f: 1,
    ox: container.scrollLeft + cx, oy: container.scrollTop + cy };
  const v = $('pdfViewer');
  v.style.transformOrigin = `${pinch.ox}px ${pinch.oy}px`;
}, { passive: true });
container.addEventListener('touchmove', (e) => {
  if (!pinch || e.touches.length !== 2) return;
  e.preventDefault();
  const s0 = pinch.scale0;
  pinch.f = Math.min(6 / s0, Math.max(0.3 / s0, dist(e.touches) / pinch.d0));
  $('pdfViewer').style.transform = `scale(${pinch.f})`;
}, { passive: false });
container.addEventListener('touchend', (e) => {
  if (!pinch || e.touches.length >= 2) return;
  const p = pinch;
  pinch = null;
  lastTap = null;
  $('pdfViewer').style.transform = '';
  if (Math.abs(p.f - 1) < 0.02) return;
  viewer.currentScale = p.scale0 * p.f;
  container.scrollLeft = p.ox * p.f - p.cx;
  container.scrollTop = p.oy * p.f - p.cy;
});

// ----- full screen in landscape: the top bar hides; a single tap on the page brings it back
// (and scrolling or a few seconds without touching it hides it again)
let singleTapTimer = null, barTimer = null;
// (not on a computer, where every window is landscape and the bar isn't in the way)
const touchScreen = window.matchMedia('(pointer: coarse)');
const immersive = () => window.innerWidth > window.innerHeight && (!web || touchScreen.matches);
function setBar(show) {
  clearTimeout(barTimer);
  if (show) $('reader').style.setProperty('--bar-h', $('reader').querySelector('.topbar').offsetHeight + 'px');
  $('reader').classList.toggle('show-bar', show);
  if (show) barTimer = setTimeout(() => setBar(false), 4000);
}
function applyImmersive() {
  const on = immersive();
  $('reader').classList.toggle('immersive', on);
  if (!on) setBar(false);
  android?.setFullscreen?.(on);   // the Android app also hides the status and navigation bars
}
$('reader').querySelector('.topbar').addEventListener('pointerdown', () => { if ($('reader').classList.contains('show-bar')) setBar(true); });
container.addEventListener('scroll', () => { if ($('reader').classList.contains('show-bar') && !down) setBar(false); }, { passive: true });

// ----- double-tap a diagram
let lastTap = null;
let down = null;
container.addEventListener('pointerdown', (e) => { down = { x: e.clientX, y: e.clientY, multi: !e.isPrimary }; });
container.addEventListener('pointerup', (e) => {
  if (!down || down.multi || pinch || !e.isPrimary) return;
  if (Math.hypot(e.clientX - down.x, e.clientY - down.y) > 12) { lastTap = null; return; }
  const now = performance.now();
  // with a mouse one click on a diagram that has been read is enough
  if (e.pointerType === 'mouse') {
    if (e.button !== 0) return;
    const d = mouseDiagram(e.clientX, e.clientY);
    if (d) {
      if (!lastTap || now - lastTap.t > 380) openDiagram(d);    // the second click of a double-click changes nothing
      lastTap = { t: now, x: e.clientX, y: e.clientY };
      return;
    }
  }
  if (lastTap && now - lastTap.t < 380 && Math.hypot(e.clientX - lastTap.x, e.clientY - lastTap.y) < 40) {
    lastTap = null;
    clearTimeout(singleTapTimer);
    onDoubleTap(e.clientX, e.clientY);
  } else {
    lastTap = { t: now, x: e.clientX, y: e.clientY };
    // a single tap (no second one follows) shows or hides the top bar in full-screen landscape
    clearTimeout(singleTapTimer);
    singleTapTimer = setTimeout(() => { if (immersive()) setBar(!$('reader').classList.contains('show-bar')); }, 390);
  }
});
container.addEventListener('pointercancel', () => { down = null; });
container.addEventListener('dblclick', (e) => e.preventDefault());

function mouseDiagram(x, y) {
  const pt = book && pointOnPage(x, y);
  return pt ? diagramAt(pt.page, pt.fx, pt.fy) : null;
}
let hovered = null;
container.addEventListener('pointermove', (e) => {
  if (e.pointerType !== 'mouse') return;
  const d = e.buttons ? null : mouseDiagram(e.clientX, e.clientY);
  if (d === hovered) return;
  hovered = d;
  container.style.cursor = d ? 'pointer' : '';
  container.querySelectorAll('.diag-mark').forEach((m) => m.classList.toggle('hover', !!d && m.diagram === d));
});

function pointOnPage(x, y) {
  const pageDiv = document.elementFromPoint(x, y)?.closest('.page');
  if (!pageDiv) return null;
  const r = pageDiv.getBoundingClientRect();
  return { page: +pageDiv.dataset.pageNumber, fx: (x - r.left) / r.width, fy: (y - r.top) / r.height, pageDiv };
}

function diagramAt(page, fx, fy) {
  const list = book.byPage.get(page) || [];
  let best = null, bestD = Infinity;
  for (const d of list) {
    const [x0, y0, x1, y1] = d.rect;
    const pad = 0.015;
    if (fx < x0 - pad || fx > x1 + pad || fy < y0 - pad || fy > y1 + pad) continue;
    const dd = Math.hypot(fx - (x0 + x1) / 2, fy - (y0 + y1) / 2);
    if (dd < bestD) { best = d; bestD = dd; }
  }
  return best;
}

function onDoubleTap(x, y) {
  if (!book) return;
  const pt = pointOnPage(x, y);
  if (!pt) return;
  const d = diagramAt(pt.page, pt.fx, pt.fy);
  if (d) return openDiagram(d);
  if (book.scanned.has(pt.page)) {
    toast('No diagram found here.', { label: 'Set up board', run: () => openBoard('4k3/8/8/8/8/8/8/4K3 w - - 0 1', { label: `p. ${pt.page}`, edit: true }) });
    return;
  }
  pendingTap = { page: pt.page, fx: pt.fx, fy: pt.fy };
  if (!scanner.busy(book.meta.id)) {
    pendingTap = null;
    toast('Diagram reading has stopped.', { label: 'Set up board', run: () => openBoard('4k3/8/8/8/8/8/8/4K3 w - - 0 1', { label: `p. ${pt.page}`, edit: true }) }, 6000);
    return;
  }
  scanner.prefer(book.meta.id, pt.page);
  scanner.focus(book.meta.id, pt.page, true);
  const st = scanner.status(book.meta.id);
  toast(st.waiting ? 'Waiting for the other book to pause its diagram reading, then reading this page…'
    : st.loading || st.state !== 'reading' ? 'Starting the diagram reader, then reading this page…' : 'Reading the diagrams on this page…',
    { label: 'Set up board', run: () => { pendingTap = null; openBoard('4k3/8/8/8/8/8/8/4K3 w - - 0 1', { label: `p. ${pt.page}`, edit: true }); } }, 60000);
}

// ---------------------------------------------------------------- diagram scan
function setDiagrams(diagrams, scannedPages, final) {
  book.diagrams = diagrams;
  book.byPage = new Map();
  for (const d of diagrams) {
    if (!book.byPage.has(d.page)) book.byPage.set(d.page, []);
    book.byPage.get(d.page).push(d);
  }
  book.scanned = new Set(scannedPages);
  book.final = final;
  updateScanChip();
  for (let i = 0; i < book.doc.numPages; i++) markPage(viewer.getPageView(i));
  if (pendingTap && book.scanned.has(pendingTap.page)) {
    const t = pendingTap;
    pendingTap = null;
    $('toast').hidden = true;
    const d = diagramAt(t.page, t.fx, t.fy);
    if (d) openDiagram(d);
    else toast('No diagram found here.');
  }
}

function updateScanChip() {
  const c = $('scanChip');
  if (!book) return;
  const n = book.diagrams.length;
  if (book.final) c.textContent = `♞ ${n}`;
  else if (book.scanError) c.textContent = '♞ !';
  else if (book.progress?.loading) c.textContent = '♞ …';
  else if (book.progress?.total) c.textContent = `♞ ${book.progress.percent}%`;
  else c.textContent = '♞ …';
  c.title = book.final ? `${n} diagrams found` : 'Reading the diagrams';
}
$('scanChip').onclick = () => {
  if (!book) return;
  if (book.scanError) return toast('Diagram reading failed: ' + book.scanError, null, 6000);
  if (book.final) return toast(`${book.diagrams.length} diagrams found. ${web && !touchScreen.matches ? 'Click' : 'Double-tap'} one to open it on the board.`);
  const p = book.progress;
  toast(p?.waiting ? 'Waiting for the other book to pause its diagram reading. This one starts right after.'
    : p?.loading || !p?.total ? 'Starting the diagram reader…'
    : p.checking ? `All pages are read. Checking the ${p.found} diagrams against each other (${p.percent}% done). ` + keepOpen
    : `Reading diagrams: page ${p.scanned} of ${p.total}, ${p.found} found so far. Pages near where you are go first. ` + keepOpen, null, 7000);
};

// little marks on the diagrams that have been read
function markPage(pv) {
  if (!pv || !pv.div || !book) return;
  pv.div.querySelectorAll('.diag-mark').forEach((m) => m.remove());
  for (const d of book.byPage.get(pv.id) || []) {
    const m = document.createElement('div');
    m.className = 'diag-mark' + (d.status === 'ok' || book.edits.has(keyOf(d)) ? '' : ' doubt');
    const [x0, y0, x1, y1] = d.rect;
    Object.assign(m.style, { left: `${x0 * 100}%`, top: `${y0 * 100}%`, width: `${(x1 - x0) * 100}%`, height: `${(y1 - y0) * 100}%` });
    m.diagram = d;
    pv.div.append(m);
  }
}
eventBus.on('pagerendered', ({ source }) => markPage(source));

// ---------------------------------------------------------------- board
const keyOf = (d) => `${book.meta.id}:${d.page}:${d.index}`;
const board = new BoardPane($('boardPane'), {
  onClose: () => closeBoard(),
  openUrl,
  onEdited: (fen, meta) => {
    if (!book || !meta?.diagramKey) return;
    book.edits.set(meta.diagramKey, fen);
    store.put('edits', meta.diagramKey, { key: meta.diagramKey, fen });
    for (let i = 0; i < book.doc.numPages; i++) markPage(viewer.getPageView(i));
  },
});

function openDiagram(d) {
  const key = keyOf(d);
  let fen = book.edits.get(key);
  let orientation = 'white';
  let warning = '';
  if (!fen) {
    fen = d.fen;
    if (looksUpsideDown(fen)) {
      const [placement, ...rest] = fen.split(' ');
      fen = [placement.split('/').reverse().map((r) => r.split('').reverse().join('')).join('/'), ...rest].join(' ');
      orientation = 'black';
      warning = "Drawn from Black's side? Pieces turned round — check them.";
    } else if (d.status === 'illegal' || d.status === 'bad' || d.status === 'incomplete') {
      warning = 'This reading looks wrong. Tap ✎ to fix it.';
    } else if (!book.final) {
      warning = 'Early reading (book still being scanned). Tap ✎ if a piece is off.';
    }
  }
  openBoard(fen, { label: `p. ${d.page} · diagram ${d.index}`, warning, diagramKey: key, orientation, rect: d.rect, page: d.page });
}

function openBoard(fen, meta) {
  hideToast();   // a "reading this page…" message has done its job once a board is up
  const wasOpen = !$('boardPane').hidden;
  $('boardPane').hidden = false;
  $('divider').hidden = false;
  $('swapBtn').hidden = false;
  applyRatio();
  board.open(fen, meta);
  if (meta.edit) board.startEdit();
  if (meta.rect) requestAnimationFrame(() => requestAnimationFrame(() => revealDiagram(meta.page, meta.rect, !wasOpen)));
}

function closeBoard() {
  if ($('boardPane').hidden) return;
  board.close();
  $('boardPane').hidden = true;
  $('divider').hidden = true;
  $('swapBtn').hidden = true;
}

// keep the diagram (and the text after it) in view above the board
function revealDiagram(page, rect, scroll) {
  const pv = viewer.getPageView(page - 1);
  if (!pv?.div) return;
  const pr = pv.div.getBoundingClientRect();
  const cr = container.getBoundingClientRect();
  const top = pr.top + rect[1] * pr.height;
  const bottom = pr.top + rect[3] * pr.height;
  if (scroll || top < cr.top || bottom > cr.bottom) container.scrollTop += top - cr.top - 8;
  const f = document.createElement('div');
  f.className = 'diag-flash';
  Object.assign(f.style, { left: `${rect[0] * 100}%`, top: `${rect[1] * 100}%`, width: `${(rect[2] - rect[0]) * 100}%`, height: `${(rect[3] - rect[1]) * 100}%` });
  pv.div.append(f);
  setTimeout(() => f.remove(), 1200);
}

// ----- split between book and board
const landscape = () => window.innerWidth > window.innerHeight;
function applyRatio() {
  const r = Math.min(0.8, Math.max(0.25, ui.ratio));
  $('split').style.setProperty('--ratio', r);
  $('split').classList.toggle('row', landscape());
  $('split').classList.toggle('swap', ui.swap === true);     // board first: left, or on top
}
window.addEventListener('resize', () => { applyRatio(); applyImmersive(); });

function swapSides() {
  ui.swap = ui.swap !== true;
  saveUi();
  applyRatio();
}
$('swapBtn').onclick = swapSides;

const divider = $('divider');
// A touch counts as grabbing the divider if it lands within a finger's width of the line,
// whatever element the browser gives it to (a fingertip next to a thin line often goes to the
// board or the page instead).
function nearDivider(x, y) {
  if (divider.hidden) return false;
  const r = divider.getBoundingClientRect();
  return landscape() ? Math.abs(x - (r.left + r.width / 2)) <= 24 : Math.abs(y - (r.top + r.height / 2)) <= 20;
}
// the board listens to touch events: keep those away from it too, so the grab doesn't pick up a piece
$('split').addEventListener('touchstart', (e) => {
  const t = e.touches[0];
  if (e.touches.length === 1 && nearDivider(t.clientX, t.clientY)) e.stopPropagation();
}, { capture: true, passive: true });
$('split').addEventListener('pointerdown', (e) => {
  // a mouse is precise, and the page's scroll bar is right beside the divider: only the divider itself counts
  if (!e.isPrimary || !(e.pointerType === 'mouse' ? divider.contains(e.target) : nearDivider(e.clientX, e.clientY))) return;
  e.stopPropagation();
  e.preventDefault();
  startDividerDrag(e);
}, true);
function startDividerDrag(e) {
  try { divider.setPointerCapture(e.pointerId); } catch {}
  divider.classList.add('drag');
  const rect = $('split').getBoundingClientRect();
  const move = (ev) => {
    const r = landscape() ? (rect.right - ev.clientX) / rect.width : (rect.bottom - ev.clientY) / rect.height;
    ui.ratio = ui.swap === true ? 1 - r : r;
    applyRatio();
  };
  const up = () => {
    divider.classList.remove('drag');
    divider.removeEventListener('pointermove', move);
    divider.removeEventListener('pointerup', up);
    divider.removeEventListener('pointercancel', up);
    ui.ratio = Math.min(0.8, Math.max(0.25, ui.ratio));
    saveUi();
  };
  divider.addEventListener('pointermove', move);
  divider.addEventListener('pointerup', up);
  divider.addEventListener('pointercancel', up);
}
divider.addEventListener('dblclick', () => { ui.ratio = 0.5; applyRatio(); saveUi(); });

// ---------------------------------------------------------------- search the text
// pdf.js's own find engine: it reads each page's text, highlights every match
// and scrolls to the current one. Books that are only scanned pictures have no text.
let findTimer = null, lastQuery = '';
// again = next/previous match (a changed query starts a new search instead)
function find(again, previous = false) {
  clearTimeout(findTimer);
  const query = $('findInput').value;
  const fresh = query !== lastQuery;
  lastQuery = query;
  if (!query.trim()) { eventBus.dispatch('findbarclose', { source: null }); $('findCount').textContent = ''; return; }
  eventBus.dispatch('find', { source: null, type: again && !fresh ? 'again' : '', query, caseSensitive: false,
    entireWord: false, highlightAll: true, findPrevious: previous, matchDiacritics: false });
}
// does the book have any text at all? (checks a dozen pages spread through it)
function bookHasText(b) {
  b.textCheck ??= (async () => {
    const n = b.doc.numPages, picks = new Set();
    for (let i = 0; i < Math.min(n, 12); i++) picks.add(1 + Math.floor(i * n / Math.min(n, 12)));
    for (const p of picks) {
      try {
        const tc = await (await b.doc.getPage(p)).getTextContent();
        if (tc.items.some((it) => it.str?.trim())) return (b.hasText = true);
      } catch {}
    }
    return (b.hasText = false);
  })();
  return b.textCheck;
}
// a scanned book: the box says so instead of taking a search
function setNoText(on) {
  const inp = $('findInput');
  inp.disabled = on;
  inp.placeholder = on ? 'Scanned pages: no text to search' : 'Search this book';
  if (on) { $('findCount').textContent = ''; inp.dataset.kept = inp.value; inp.value = ''; }
  else if (inp.dataset.kept !== undefined) { if (!inp.value) inp.value = inp.dataset.kept; delete inp.dataset.kept; }
  $('findPrev').disabled = $('findNext').disabled = on;
}
function openFind() {
  if (!book) return;
  setBar(false);
  $('findBar').hidden = false;
  $('pdfPane').classList.add('finding');
  const inp = $('findInput');
  const b = book;
  setNoText(b.hasText === false);
  if (b.hasText === false) return;
  inp.focus();
  inp.select();
  $('findCount').textContent = '';         // the last word stays, selected: type over it, or Enter to search it again
  bookHasText(b).then((has) => { if (!has && book === b && !$('findBar').hidden) { inp.blur(); setNoText(true); } });
}
function closeFind() {
  if ($('findBar').hidden) return;
  clearTimeout(findTimer);
  $('findBar').hidden = true;
  $('pdfPane').classList.remove('finding');
  $('findInput').blur();
  lastQuery = '';
  eventBus.dispatch('findbarclose', { source: null });
}
function showCount({ current, total } = {}, state) {
  const el = $('findCount');
  if (!$('findInput').value.trim()) { el.textContent = ''; return; }
  if (state === FindState.NOT_FOUND) el.textContent = 'No matches';
  else if (total) el.textContent = `${current || '–'}/${total}${state === FindState.PENDING ? '…' : ''}`;
  else if (state === FindState.PENDING) el.textContent = 'Searching…';
}
let findState = null;
eventBus.on('updatefindcontrolstate', (e) => { findState = e.state; showCount(e.matchesCount, e.state); });
eventBus.on('updatefindmatchescount', (e) => showCount(e.matchesCount, findState));
$('findBtn').onclick = () => ($('findBar').hidden ? openFind() : closeFind());
$('findClose').onclick = closeFind;
$('findInput').addEventListener('input', () => { clearTimeout(findTimer); findTimer = setTimeout(() => find(false), 350); });
$('findInput').addEventListener('keydown', (e) => {
  if (e.key === 'Enter') { e.preventDefault(); find(true, e.shiftKey); }
  else if (e.key === 'Escape') closeFind();
});
$('findNext').onclick = () => find(true, false);
$('findPrev').onclick = () => find(true, true);

// ---------------------------------------------------------------- keyboard
document.addEventListener('keydown', (e) => {
  if ((e.ctrlKey || e.metaKey) && !e.altKey && !$('reader').hidden) {
    const act = { f: openFind, '+': () => zoomBy(1.15), '=': () => zoomBy(1.15), '-': () => zoomBy(1 / 1.15) }[e.key.toLowerCase()];
    if (act) { e.preventDefault(); act(); }
    return;
  }
  if (e.ctrlKey || e.metaKey || e.altKey || e.target.closest?.('input, textarea, select')) return;
  if (e.key === 'Escape') {
    if ($('dialog').hidden && $('colorMenu').hidden && $('findBar').hidden && $('boardPane').hidden) return;   // Escape never leaves the book
    window.onAndroidBack();
    return;
  }
  if ($('reader').hidden || !$('dialog').hidden || !$('colorMenu').hidden) return;
  // with a board open, left and right step through its moves; otherwise they turn pages
  const boardUp = !$('boardPane').hidden;
  const key = e.key.length === 1 ? e.key.toLowerCase() : e.key;
  const act = boardUp && !board.editing ? { ArrowLeft: 'prev', ArrowRight: 'next', Home: 'first', End: 'last', f: 'flip' }[key] : null;
  if (act) { e.preventDefault(); board.action(act); return; }
  if (boardUp && key === 's') { swapSides(); return; }
  const h = container.clientHeight * 0.9;
  const scroll = { ArrowUp: -60, ArrowDown: 60, PageUp: -h, PageDown: h }[key] ?? (key === ' ' && !e.target.closest?.('button') ? (e.shiftKey ? -h : h) : 0);
  if (scroll) { e.preventDefault(); restorePos = null; container.scrollBy({ top: scroll }); }
  else if (book && !boardUp && (key === 'ArrowLeft' || key === 'ArrowRight')) {
    e.preventDefault();
    restorePos = null;
    viewer.currentPageNumber = Math.min(book.doc.numPages, Math.max(1, viewer.currentPageNumber + (key === 'ArrowRight' ? 1 : -1)));
  }
});

// ---------------------------------------------------------------- back button
// The Android app calls this for the system back gesture; false = leave the app.
window.onAndroidBack = () => {
  if (!$('dialog').hidden) { $('dialog').querySelector('.dlg-cancel').click(); return true; }
  if (colors.close()) return true;
  if (!$('findBar').hidden) { closeFind(); return true; }
  if (!$('boardPane').hidden) {
    if (board.cancelPromotion) board.cancelPromotion();
    else if (board.editing) board.finishEdit(false);
    else closeBoard();
    return true;
  }
  if (!$('reader').hidden || opening) { showLibrary(); return true; }   // also cancels a book still opening
  return false;
};

// ---------------------------------------------------------------- start
applyRatio();
applyImmersive();
let notMoved = 0;
try {
  notMoved = await store.init(() => {
    if ($('library').hidden) $('library').hidden = false;
    toast('Moving your library to safer storage… Keep the app open.', null, LONG);
  });
  hideToast();
} catch (e) {
  // never show an unreadable library as an empty one
  $('emptyLib').textContent = `Your library could not be read (${e?.message || e}). Nothing has been removed. Close the app and open it again.`;
  $('emptyLib').hidden = false;
  $('library').hidden = false;
  throw e;
}
// the most recently opened book is read first (new books count as opened when added)
const books = (await store.all('books')).sort((a, b) => (b.opened || 0) - (a.opened || 0));
for (const b of books) {
  const scan = await store.get('scans', b.id);
  if (!scan?.final && store.hasPdf(b.id)) scanner.add(b.id);
}
await showLibrary();
if (notMoved > 0) toast(`${count(notMoved)} could not be moved to the new storage. Nothing is lost: free some space and open the app again.`, null, 15000);
else if (notMoved < 0) toast('The old library could not be read. If books are missing, close the app and open it again.', null, 15000);
libraryEvents();
if (android?.takeIntentPdf && android.hasIntentPdf?.()) takeIntentPdf();   // "Open with" from another app
// otherwise start on the book list; each book still reopens at its saved page

// for poking at from the browser console while testing
window.__cbr = { viewer, eventBus, get book() { return book; }, board, scanner };
