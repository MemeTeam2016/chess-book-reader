// Copies third-party files into web/vendor. Run after `npm install`.
//   pdf.js            from node_modules/pdfjs-dist
//   chess.js, chessground, Stockfish 19 lite, Pyodide (+ numpy/opencv/pymupdf/python-chess)
//                     from the Woodpecker trainer's vendor folder
//                     (https://github.com/MemeTeam2016/woodpecker, cloned next to this repo)
//   pdf2fen.py        also from Woodpecker (vendor/pdf2fen)
// Override the locations with WOODPECKER_VENDOR=... and PDF2FEN=...
import { cpSync, mkdirSync, rmSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const out = join(root, 'web', 'vendor');
const WOODPECKER = process.env.WOODPECKER_VENDOR || join(root, '..', 'woodpecker', 'vendor');
const PDF2FEN = process.env.PDF2FEN || join(WOODPECKER, 'pdf2fen', 'pdf2fen.py');
const pdfjs = join(root, 'node_modules', 'pdfjs-dist');

const copy = (src, dst) => {
  if (!existsSync(src)) throw new Error(`missing ${src}`);
  mkdirSync(dirname(join(out, dst)), { recursive: true });
  cpSync(src, join(out, dst), { recursive: true });
};

rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });

// pdf.js (viewer components included)
for (const f of ['build/pdf.min.mjs', 'build/pdf.worker.min.mjs', 'web/pdf_viewer.mjs', 'web/pdf_viewer.css'])
  copy(join(pdfjs, 'legacy', f), join('pdfjs', f.split('/').pop()));   // legacy build: also runs on older WebViews
copy(join(pdfjs, 'LICENSE'), 'pdfjs/LICENSE');
for (const d of ['cmaps', 'standard_fonts', 'wasm', 'iccs', 'web/images'])
  copy(join(pdfjs, d), join('pdfjs', d.replace('web/', '')));

// chess board, rules, engine, python runtime
for (const f of ['chess.js', 'LICENSE-chess.js', 'chessground.js', 'LICENSE-chessground',
  'chessground.base.css', 'chessground.brown.css', 'chessground.cburnett.css', 'stockfish', 'pyodide'])
  copy(join(WOODPECKER, f), f);
copy(join(WOODPECKER, 'pdf2fen', 'DejaVuSans.ttf'), 'pdf2fen/DejaVuSans.ttf');
copy(join(WOODPECKER, 'pdf2fen', 'LICENSE-DejaVu'), 'pdf2fen/LICENSE-DejaVu');
copy(PDF2FEN, 'pdf2fen/pdf2fen.py');
console.log('vendor files copied to', out);
