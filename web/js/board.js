// The analysis board that opens next to the book: chessground + chess.js,
// a move tree with variations, Stockfish 19 lite, a board editor for fixing
// misread diagrams, and a link to the Lichess analysis board.
import { paintIcons } from './icons.js';
import { Chess, validateFen } from '../vendor/chess.js';
import { Chessground } from '../vendor/chessground.js';
import { Engine } from './engine.js';

const $ = (sel, root = document) => root.querySelector(sel);
const el = (tag, cls, text) => {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
};
const START = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
const ROLE = { p: 'pawn', n: 'knight', b: 'bishop', r: 'rook', q: 'queen', k: 'king' };
const LETTER = { pawn: 'p', knight: 'n', bishop: 'b', rook: 'r', queen: 'q', king: 'k' };
const PREF = 'cbr.board';

// Stockfish always starts off: each diagram opens without the engine (see close())
function loadPrefs() {
  try { return { ...JSON.parse(localStorage.getItem(PREF) || '{}'), engine: false }; } catch { return { engine: false }; }
}

function dests(chess) {
  const m = new Map();
  for (const mv of chess.moves({ verbose: true })) {
    if (!m.has(mv.from)) m.set(mv.from, []);
    m.get(mv.from).push(mv.to);
  }
  return m;
}

// FEN with castling rights that the pieces actually allow
function castlingFor(placement, wanted = 'KQkq') {
  const rows = placement.split('/');
  const at = (file, rank) => {
    let f = 0;
    for (const ch of rows[8 - rank]) {
      if (/\d/.test(ch)) f += +ch;
      else { if (f === file) return ch; f++; }
      if (f > file) return null;
    }
    return null;
  };
  let c = '';
  if (at(4, 1) === 'K') { if (wanted.includes('K') && at(7, 1) === 'R') c += 'K'; if (wanted.includes('Q') && at(0, 1) === 'R') c += 'Q'; }
  if (at(4, 8) === 'k') { if (wanted.includes('k') && at(7, 8) === 'r') c += 'k'; if (wanted.includes('q') && at(0, 8) === 'r') c += 'q'; }
  return c || '-';
}

function rotatePlacement(placement) {
  const grid = expand(placement);
  return compress(grid.map((r) => r.slice().reverse()).reverse());
}
function expand(placement) {
  return placement.split('/').map((row) => {
    const out = [];
    for (const ch of row) if (/\d/.test(ch)) for (let i = 0; i < +ch; i++) out.push('.'); else out.push(ch);
    return out;
  });
}
function compress(grid) {
  return grid.map((row) => {
    let s = '', n = 0;
    for (const ch of row) { if (ch === '.') n++; else { if (n) s += n; n = 0; s += ch; } }
    return s + (n || '');
  }).join('/');
}

// Book diagrams are nearly always drawn from White's side; if White's pawns sit
// above Black's, the reader probably mis-oriented it (or the book shows it from Black's side).
export function looksUpsideDown(fen) {
  const grid = expand(fen.split(' ')[0]);
  let w = 0, wn = 0, b = 0, bn = 0;
  grid.forEach((row, r) => row.forEach((ch) => {
    if (ch === 'P') { w += 8 - r; wn++; }
    if (ch === 'p') { b += 8 - r; bn++; }
  }));
  return wn >= 2 && bn >= 2 && w / wn > b / bn + 1.5;
}

const scoreText = (l) => l.mate !== undefined ? `#${l.mate}` : `${l.cp > 0 ? '+' : ''}${(l.cp / 100).toFixed(2)}`;

export class BoardPane {
  constructor(root, { onClose, onEdited, openUrl, onLayout }) {
    this.root = root;
    this.onClose = onClose;
    this.onEdited = onEdited;
    this.openUrl = openUrl;
    this.onLayout = onLayout;
    this.prefs = loadPrefs();
    this.orientation = 'white';
    this.editing = false;
    this.tool = 'move';
    this.engine = new Engine((u) => this.onEngine(u));
    this.lastEval = null;
    this.build();
    this.cg = Chessground($('.cg-host', root), {
      coordinates: true,
      animation: { enabled: true, duration: 180 },
      highlight: { lastMove: true, check: true },
      premovable: { enabled: false },
      draggable: { showGhost: true },
      drawable: { enabled: true },
      movable: { free: false, showDests: true, events: { after: (o, d) => this.onUserMove(o, d) } },
      events: { select: (key) => this.onSelect(key) },
    });
    new ResizeObserver(() => this.layout()).observe(root);
  }

  build() {
    this.root.innerHTML = `
      <div class="bp-bar">
        <button class="icon" data-act="close" title="Close the board" aria-label="Close the board" data-icon="close"></button>
        <div class="bp-status"></div>
        <button class="icon" data-act="edit" title="Edit the position (fix a misread diagram)" aria-label="Edit position" data-icon="edit"></button>
        <button class="icon" data-act="flip" title="Flip the board" aria-label="Flip board" data-icon="flip"></button>
        <button class="chip" data-act="engine" title="Stockfish on/off">SF</button>
        <button class="chip" data-act="lichess" title="Open this position on Lichess (engine off)">Lichess <svg class="ico sm" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M14 5h5v5M19 5l-8 8"/></svg></button>
      </div>
      <div class="bp-main">
        <div class="evalbar" hidden><div class="evalfill"></div><span class="evaltext"></span></div>
        <div class="board-box"><div class="cg-host brown cburnett"></div><div class="promo" hidden></div></div>
      </div>
      <div class="bp-info">
        <div class="bp-engine" hidden></div>
        <div class="bp-moves"></div>
      </div>
      <div class="bp-nav">
        <button data-act="first" aria-label="Start" data-icon="first"></button>
        <button data-act="prev" aria-label="Back" data-icon="prev"></button>
        <button data-act="next" aria-label="Forward" data-icon="next"></button>
        <button data-act="last" aria-label="End" data-icon="last"></button>
        <button data-act="reset" title="Back to the diagram, clearing moves" aria-label="Reset" data-icon="reset"></button>
      </div>
      <div class="bp-edit" hidden>
        <div class="palette"></div>
        <div class="edit-row">
          <div class="seg" data-group="turn">
            <button data-turn="w">White to move</button><button data-turn="b">Black to move</button>
          </div>
          <div class="seg castle">
            <button data-castle="K" title="White O-O">K</button><button data-castle="Q" title="White O-O-O">Q</button>
            <button data-castle="k" title="Black O-O">k</button><button data-castle="q" title="Black O-O-O">q</button>
          </div>
        </div>
        <div class="edit-row">
          <button data-act="rotate" title="The diagram is drawn from Black's side: turn the pieces round">⟳ 180°</button>
          <button data-act="clear">Clear</button>
          <button data-act="initial">Start</button>
          <button data-act="cancel-edit">Cancel</button>
          <button data-act="done-edit" class="primary">Done</button>
        </div>
        <div class="edit-row">
          <input class="fen-input" spellcheck="false" autocomplete="off" aria-label="FEN">
        </div>
      </div>`;
    paintIcons(this.root);
    const pal = $('.palette', this.root);
    const tools = [['move', '✋'], ...'KQRBNP'.split('').map((c) => ['w' + c, '']), ...'kqrbnp'.split('').map((c) => ['b' + c.toUpperCase(), '']), ['trash', '🗑']];
    for (const [t, label] of tools) {
      const b = el('button', 'tool', label);
      b.dataset.tool = t;
      if (t.length === 2) {
        const p = el('piece', `${t[0] === 'w' ? 'white' : 'black'} ${ROLE[t[1].toLowerCase()]}`);
        const wrap = el('div', 'cg-wrap mini cburnett');
        wrap.append(p);
        b.append(wrap);
        b.setAttribute('aria-label', `${t[0] === 'w' ? 'White' : 'Black'} ${ROLE[t[1].toLowerCase()]}`);
      }
      pal.append(b);
    }
    this.root.addEventListener('click', (e) => {
      const b = e.target.closest('button');
      if (!b || !this.root.contains(b)) return;
      if (b.dataset.tool) return this.setTool(b.dataset.tool);
      if (b.dataset.turn) { this.editTurn = b.dataset.turn; this.syncEditor(); return; }
      if (b.dataset.castle) {
        const c = b.dataset.castle;
        this.editCastle = this.editCastle.includes(c) ? this.editCastle.replace(c, '') : this.editCastle + c;
        this.syncEditor();
        return;
      }
      const act = b.dataset.act;
      if (act) this.action(act);
    });
    // the mouse wheel over the board steps through the moves: down = forward, up = back
    let turned = 0, turnedAt = 0;
    $('.bp-main', this.root).addEventListener('wheel', (e) => {
      if (e.ctrlKey || e.metaKey || !e.deltaY) return;
      e.preventDefault();
      if (this.editing || this.cancelPromotion || !this.cur) return;
      const d = e.deltaMode ? e.deltaY * 40 : e.deltaY;        // some browsers count lines, not pixels
      if (e.timeStamp - turnedAt > 250 || d * turned < 0) turned = 0;
      turnedAt = e.timeStamp;
      turned += d;
      if (Math.abs(turned) < 50) return;                       // a touchpad sends many small steps
      this.action(turned > 0 ? 'next' : 'prev');
      turned = 0;
    }, { passive: false });
    $('.fen-input', this.root).addEventListener('change', (e) => this.applyFenInput(e.target.value));
    this.setEngineButton();
  }

  action(act) {
    switch (act) {
      case 'close': return this.onClose();
      case 'edit': return this.editing ? this.finishEdit(false) : this.startEdit();
      case 'flip': this.orientation = this.orientation === 'white' ? 'black' : 'white'; this.cg.set({ orientation: this.orientation }); return;
      case 'engine':
        this.prefs.engine = !this.prefs.engine;
        localStorage.setItem(PREF, JSON.stringify(this.prefs));
        this.setEngineButton();
        this.analyse();
        return this.layout();
      case 'lichess': return this.openLichess();
      case 'first': return this.goto(this.root_);
      case 'prev': return this.cur.parent && this.goto(this.cur.parent);
      case 'next': return this.cur.children[0] && this.goto(this.cur.last || this.cur.children[0]);
      case 'last': { let n = this.cur; while (n.children[0]) n = n.last || n.children[0]; return this.goto(n); }
      case 'reset': return this.load(this.root_.fen, this.meta);
      case 'rotate': {
        const fen = this.editorFen();
        this.cg.set({ fen: rotatePlacement(fen.split(' ')[0]) });
        return this.syncEditor(true);
      }
      case 'clear': this.cg.set({ fen: '8/8/8/8/8/8/8/8' }); this.editCastle = ''; return this.syncEditor();
      case 'initial': this.cg.set({ fen: START.split(' ')[0] }); this.editTurn = 'w'; this.editCastle = 'KQkq'; return this.syncEditor();
      case 'cancel-edit': return this.finishEdit(false);
      case 'done-edit': return this.finishEdit(true);
    }
  }

  setEngineButton() {
    $('[data-act=engine]', this.root).classList.toggle('on', this.prefs.engine);
    $('[data-act=engine]', this.root).setAttribute('aria-pressed', String(this.prefs.engine));
  }

  // ---------- opening a position ----------
  // meta: { label, warning, diagramKey }
  load(fen, meta = {}) {
    this.cancelPromotion?.();
    if (this.editing) this.finishEdit(false, true);
    this.meta = meta;
    let note = meta.warning || '';
    const check = validateFen(fen);
    if (!check.ok) {
      this.root_ = { fen, children: [], parent: null, bad: true };
      this.cur = this.root_;
      this.cg.set({ fen: fen.split(' ')[0], orientation: this.orientation, lastMove: undefined, check: false, movable: { color: undefined, dests: new Map() } });
      this.status(meta.label, `Position can't be played (${check.error.replace('Invalid FEN: ', '')}). Tap the pencil to fix it.`, true);
      this.renderMoves();
      this.engine.stop();
      this.showEngine(null);
      return;
    }
    this.root_ = { fen, children: [], parent: null, san: null };
    this.cur = this.root_;
    this.status(meta.label, note, !!meta.warning);
    this.cg.set({ orientation: this.orientation });
    this.redraw();
  }

  status(label, note, warn) {
    const s = $('.bp-status', this.root);
    s.innerHTML = '';
    if (label) s.append(el('div', 'bp-label', label));
    const turn = this.cur && !this.cur.bad ? (this.cur.fen.split(' ')[1] === 'w' ? 'White to move' : 'Black to move') : '';
    const n = el('div', 'bp-note' + (warn ? ' warn' : ''), note || turn);
    s.append(n);
    this.note = { label, note, warn };
  }

  // ---------- playing moves ----------
  redraw() {
    const n = this.cur;
    // stepping forward follows the line last looked at, which may be a variation
    for (let m = n; m.parent; m = m.parent) m.parent.last = m;
    const chess = new Chess(n.fen);
    const turn = chess.turn() === 'w' ? 'white' : 'black';
    this.cg.set({
      fen: n.fen.split(' ')[0],
      turnColor: turn,
      check: chess.inCheck() ? turn : false,
      lastMove: n.uci ? [n.uci.slice(0, 2), n.uci.slice(2, 4)] : undefined,
      movable: { free: false, color: turn, dests: dests(chess) },
    });
    this.cg.setAutoShapes([]);
    if (!this.note?.note || this.cur !== this.root_) this.status(this.note?.label, this.cur === this.root_ ? this.note?.note : '', this.cur === this.root_ && this.note?.warn);
    this.renderMoves();
    this.analyse();
  }

  goto(node) {
    if (!node || this.editing) return;
    this.cur = node;
    this.redraw();
  }

  async onUserMove(orig, dest) {
    const chess = new Chess(this.cur.fen);
    const piece = chess.get(orig);
    let promotion;
    if (piece && piece.type === 'p' && (dest[1] === '8' || dest[1] === '1')) {
      promotion = await this.pickPromotion(piece.color, dest);
      if (!promotion) return this.redraw();
    }
    this.play(orig + dest + (promotion || ''));
  }

  play(uci) {
    const chess = new Chess(this.cur.fen);
    let mv;
    try { mv = chess.move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] }); } catch { mv = null; }
    if (!mv) return this.redraw();
    const full = mv.from + mv.to + (mv.promotion || '');
    let child = this.cur.children.find((c) => c.uci === full);
    if (!child) {
      child = { fen: chess.fen(), san: mv.san, uci: full, parent: this.cur, children: [] };
      this.cur.children.push(child);
    }
    this.cur = child;
    this.redraw();
  }

  pickPromotion(color, dest) {
    const box = $('.promo', this.root);
    return new Promise((resolve) => {
      box.innerHTML = '';
      for (const r of ['q', 'n', 'r', 'b']) {
        const b = el('button', 'cg-wrap cburnett');
        b.append(el('piece', `${color === 'w' ? 'white' : 'black'} ${ROLE[r]}`));
        b.onclick = (e) => { e.stopPropagation(); box.hidden = true; this.cancelPromotion = null; resolve(r); };
        box.append(b);
      }
      box.onclick = () => { box.hidden = true; this.cancelPromotion = null; resolve(null); };
      this.cancelPromotion = box.onclick;
      box.hidden = false;
    });
  }

  // ---------- move list ----------
  renderMoves() {
    const box = $('.bp-moves', this.root);
    box.textContent = '';
    if (!this.root_ || !this.root_.children.length) {
      // (no hint text: the space goes to the board)
      return;
    }
    const plyOf = (fen) => { const [, t, , , , n] = fen.split(' '); return (+n - 1) * 2 + (t === 'b' ? 1 : 0); };
    const moveEl = (node, forceNum) => {
      const ply = plyOf(node.parent.fen);
      const frag = document.createDocumentFragment();
      if (ply % 2 === 0) frag.append(el('span', 'num', `${ply / 2 + 1}.`));
      else if (forceNum) frag.append(el('span', 'num', `${(ply + 1) / 2}…`));
      const m = el('span', 'mv' + (node === this.cur ? ' cur' : ''), node.san);
      m.onclick = () => this.goto(node);
      frag.append(m);
      return frag;
    };
    const line = (start, into, first) => {
      let node = start;
      let forceNum = first;
      while (node.children.length) {
        const [main, ...vars] = node.children;
        into.append(moveEl(main, forceNum), ' ');
        forceNum = false;
        for (const v of vars) {
          const span = el('span', 'var');
          span.append('(');
          span.append(moveEl(v, true), ' ');
          line(v, span, false);
          if (span.lastChild?.nodeType === 3 && span.lastChild.textContent === ' ') span.lastChild.remove();
          span.append(')');
          into.append(span, ' ');
          forceNum = true;
        }
        node = main;
      }
    };
    line(this.root_, box, true);
    const cur = $('.mv.cur', box);
    if (cur) cur.scrollIntoView({ block: 'nearest' });
  }

  // ---------- engine ----------
  analyse() {
    const on = this.prefs.engine && !this.editing && this.cur && !this.cur.bad && this.isOpen;
    $('.evalbar', this.root).hidden = !on;
    $('.bp-engine', this.root).hidden = !on;
    if (!on) { this.engine.stop(); this.cg.setAutoShapes([]); return; }
    const chess = new Chess(this.cur.fen);
    if (chess.isGameOver()) {
      this.engine.stop();
      this.showEngine({ over: chess.isCheckmate() ? 'Checkmate' : 'Draw' });
      return;
    }
    $('.bp-engine', this.root).innerHTML = '<span class="muted">Stockfish is thinking…</span>';
    this.engine.analyse(this.cur.fen);
  }

  onEngine(u) {
    if (u.error) { $('.bp-engine', this.root).textContent = u.error; return; }
    if (!this.cur || u.fen !== this.cur.fen || !this.prefs.engine || this.editing) return;
    this.showEngine(u);
  }

  showEngine(u) {
    const box = $('.bp-engine', this.root);
    const fill = $('.evalfill', this.root);
    const txt = $('.evaltext', this.root);
    if (!u) { box.textContent = ''; return; }
    if (u.over) {
      box.textContent = u.over;
      const white = this.cur.fen.split(' ')[1] === 'b';
      fill.style.height = u.over === 'Checkmate' ? (white ? '100%' : '0%') : '50%';
      txt.textContent = u.over === 'Checkmate' ? '#' : '½';
      return;
    }
    if (!u.lines.length) return;
    const best = u.lines[0];
    const frac = best.mate !== undefined ? (best.mate > 0 ? 1 : 0) : 1 / (1 + Math.exp(-best.cp / 250));
    fill.style.height = `${(frac * 100).toFixed(1)}%`;
    txt.textContent = best.mate !== undefined ? `M${Math.abs(best.mate)}` : (Math.abs(best.cp) / 100).toFixed(1);
    box.textContent = '';
    const fen = u.fen;
    for (const l of u.lines) {
      const c = new Chess(fen);
      const sans = [];
      for (const m of l.pv.slice(0, 8)) {
        let mv = null;
        try { mv = c.move({ from: m.slice(0, 2), to: m.slice(2, 4), promotion: m[4] }); } catch {}
        if (!mv) break;
        sans.push(mv.san);
      }
      const row = el('div', 'line');
      row.append(el('b', 'score', scoreText(l)), ' ', sans.join(' '));
      row.onclick = () => this.play(l.pv[0]);
      box.append(row);
    }
    box.append(el('div', 'depth muted', `depth ${u.depth}${u.done ? '' : '…'}`));
    this.cg.setAutoShapes(u.lines[0]?.pv?.[0] ? [{ orig: u.lines[0].pv[0].slice(0, 2), dest: u.lines[0].pv[0].slice(2, 4), brush: 'paleBlue' }] : []);
  }

  // ---------- editor ----------
  startEdit() {
    this.editing = true;
    this.fenInputBad = false;
    this.engine.stop();
    const fen = this.cur?.fen || START;
    const [, turn, castle] = fen.split(' ');
    this.editTurn = turn === 'b' ? 'b' : 'w';
    this.editCastle = castle && castle !== '-' ? castle : '';
    this.cg.set({
      fen: fen.split(' ')[0],
      lastMove: undefined,
      check: false,
      movable: { free: true, color: 'both', dests: undefined, showDests: false },
      draggable: { deleteOnDropOff: true },
      events: { change: () => this.syncEditor(true) },
    });
    this.cg.setAutoShapes([]);
    this.root.classList.add('editing');
    $('.bp-edit', this.root).hidden = false;
    $('[data-act=edit]', this.root).classList.add('on');
    this.setTool('move');
    this.syncEditor();
    this.layout();
  }

  setTool(t) {
    this.tool = t;
    for (const b of this.root.querySelectorAll('.palette .tool')) b.classList.toggle('on', b.dataset.tool === t);
    this.cg.set({ movable: { free: true, color: t === 'move' ? 'both' : undefined }, draggable: { enabled: t === 'move' } });
  }

  onSelect(key) {
    if (!this.editing || this.tool === 'move') return;
    const pieces = new Map();
    if (this.tool === 'trash') pieces.set(key, undefined);
    else {
      const color = this.tool[0] === 'w' ? 'white' : 'black';
      const role = ROLE[this.tool[1].toLowerCase()];
      const now = this.cg.state.pieces.get(key);
      // tapping the same piece again removes it
      pieces.set(key, now && now.color === color && now.role === role ? undefined : { color, role });
    }
    this.cg.setPieces(pieces);
    this.cg.selectSquare(null);
    this.syncEditor(true);
  }

  editorFen() {
    const placement = this.cg.getFen();
    return `${placement} ${this.editTurn} ${castlingFor(placement, this.editCastle)} - 0 1`;
  }

  syncEditor(piecesChanged) {
    if (!this.editing) return;
    const placement = this.cg.getFen();
    if (piecesChanged) {
      // keep castling rights the pieces still allow; offer them again when a king and rook return home
      const possible = castlingFor(placement, 'KQkq');
      this.editCastle = possible === '-' ? '' : possible.split('').filter((c) => this.editCastle.includes(c) || !this.prevPossible?.includes(c)).join('');
      this.prevPossible = possible;
    }
    const possible = castlingFor(placement, 'KQkq');
    for (const b of this.root.querySelectorAll('[data-turn]')) b.classList.toggle('on', b.dataset.turn === this.editTurn);
    for (const b of this.root.querySelectorAll('[data-castle]')) {
      b.disabled = !possible.includes(b.dataset.castle);
      b.classList.toggle('on', !b.disabled && this.editCastle.includes(b.dataset.castle));
    }
    const fen = this.editorFen();
    const inp = $('.fen-input', this.root);
    if (document.activeElement !== inp) { inp.value = fen; this.fenInputBad = false; }   // the box shows the board again
    this.editMsg(this.fenInputBad ? 'That is not a FEN' : this.problem(fen));
  }

  // while editing, the status line says what's wrong with the position (if anything)
  editMsg(text) {
    const n = $('.bp-note', this.root);
    if (!n) return;
    n.className = 'bp-note' + (text ? ' warn' : '');
    n.textContent = text || 'Editing: tap a piece below, then a square';
  }

  problem(fen) {
    const v = validateFen(fen);
    if (!v.ok) return v.error.replace('Invalid FEN: ', '');
    const c = new Chess(fen);
    // the side that just moved can't be in check
    const flipped = fen.replace(/ [wb] /, (m) => (m === ' w ' ? ' b ' : ' w '));
    try { if (new Chess(flipped).inCheck()) return `${c.turn() === 'w' ? 'Black' : 'White'} is in check but it's not their move`; } catch {}
    return '';
  }

  applyFenInput(text) {
    const parts = text.trim().split(/\s+/);
    this.fenInputBad = false;
    if (!parts[0]) { this.syncEditor(); return; }            // cleared: back to the board as it is
    if (parts[0].split('/').length !== 8) { this.fenInputBad = true; this.editMsg('That is not a FEN'); return; }
    this.cg.set({ fen: parts[0] });
    this.editTurn = parts[1] === 'b' ? 'b' : 'w';
    this.editCastle = parts[2] && parts[2] !== '-' ? parts[2] : '';
    this.prevPossible = castlingFor(parts[0], 'KQkq');
    this.syncEditor();
  }

  finishEdit(save, quiet) {
    if (save) {
      if (this.fenInputBad) { this.editMsg('That is not a FEN. Fix it or clear the box.'); return; }
      const fen = this.editorFen();
      const why = this.problem(fen);
      if (why) { this.editMsg(why); return; }
      this.leaveEdit();
      this.onEdited?.(fen, this.meta);
      this.load(fen, { ...this.meta, warning: '', note: '' });
      this.status(this.meta?.label, 'Position corrected', false);
      return;
    }
    this.leaveEdit();
    if (!quiet) this.load(this.root_.fen, this.meta);
  }

  leaveEdit() {
    this.editing = false;
    this.root.classList.remove('editing');
    $('.bp-edit', this.root).hidden = true;
    $('[data-act=edit]', this.root).classList.remove('on');
    this.cg.set({ movable: { free: false, showDests: true }, draggable: { enabled: true, deleteOnDropOff: false }, events: { change: undefined } });
    this.layout();
  }

  // ---------- lichess ----------
  openLichess() {
    const fen = (this.editing ? this.editorFen() : this.cur.fen).replace(/ /g, '_');
    // Lichess starts its engine off on the analysis board (switch it on there if you want)
    this.openUrl(`https://lichess.org/analysis/standard/${fen}?color=${this.orientation}`);
  }

  // ---------- show / hide / size ----------
  open(fen, meta) {
    this.engineOff();      // also when going straight from one diagram to another
    this.isOpen = true;
    this.orientation = meta.orientation || 'white';
    this.load(fen, meta);
    this.layout();
  }

  close() {
    this.isOpen = false;
    this.cancelPromotion?.();
    if (this.editing) this.finishEdit(false, true);
    this.engineOff();
  }

  // every diagram opens with Stockfish off
  engineOff() {
    this.engine.quit();
    if (this.prefs.engine) {
      this.prefs.engine = false;
      localStorage.setItem(PREF, JSON.stringify(this.prefs));
      this.setEngineButton();
    }
  }

  // the board is the largest square that leaves room for the bar, the nav buttons and
  // one line of moves (or the engine lines); it goes beside or above those, whichever
  // gives the bigger board
  layout() {
    const r = this.root;
    if (!this.isOpen || !r.clientHeight) return;
    const W = r.clientWidth, H = r.clientHeight;
    r.classList.remove('side');               // measure the bar and nav in their stacked form
    const bar = $('.bp-bar', r).offsetHeight;
    const evalW = this.prefs.engine && !this.editing ? 14 : 0;
    // beside: the bar, moves/engine and nav share a column next to the board, so the board gets the full height
    const sideW = this.editing ? 300 : 156;
    const sideSize = Math.min(H - (this.editing ? bar : 0) - 8, W - evalW - sideW - 12);
    const below = this.editing ? $('.bp-edit', r).offsetHeight
      : $('.bp-nav', r).offsetHeight + (this.prefs.engine ? 62 : 22);
    const stackSize = Math.min(W - evalW - 4, H - bar - below - 4);
    const side = sideSize > stackSize;
    r.classList.toggle('side', side);
    let size = side ? sideSize : stackSize;
    size = Math.max(120, Math.floor(size / 8) * 8);
    r.style.setProperty('--board', size + 'px');
    this.cg.redrawAll();
    this.onLayout?.();
  }
}
