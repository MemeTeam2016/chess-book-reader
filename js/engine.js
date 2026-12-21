// Stockfish 19 lite (single-threaded WebAssembly) in a Web Worker, analysing
// whatever position it is given until depth MAX_DEPTH or a new position comes.
// onUpdate({ fen, depth, lines: [{ cp|mate (White's view), pv: [uci] }] })
const ENGINE_URL = new URL('../vendor/stockfish/stockfish-19-lite-single.js', import.meta.url);
const MAX_DEPTH = 24;

export class Engine {
  constructor(onUpdate, { multipv = 3 } = {}) {
    this.onUpdate = onUpdate;
    this.multipv = multipv;
    this.worker = null;
    this.ready = false;
    this.searching = false;
    this.pending = null;    // fen waiting to be searched
    this.fen = null;        // fen being searched
    this.lines = [];
    this.depth = 0;
  }

  start() {
    if (this.worker) return;
    this.worker = new Worker(ENGINE_URL);
    this.worker.onmessage = (e) => this.onLine(String(e.data));
    this.worker.onerror = () => this.onUpdate({ error: 'Stockfish stopped working' });
    this.send('uci');
  }

  send(cmd) { this.worker.postMessage(cmd); }

  analyse(fen) {
    this.start();
    this.pending = fen;
    if (!this.ready) return;
    if (this.searching) this.send('stop');   // the bestmove that follows starts the next search
    else this.go();
  }

  stop() {
    this.pending = null;
    if (this.worker && this.searching) this.send('stop');
  }

  quit() {
    this.worker?.terminate();
    this.worker = null;
    this.ready = this.searching = false;
    this.pending = null;
  }

  go() {
    const fen = this.pending;
    this.pending = null;
    if (!fen) return;
    this.fen = fen;
    this.lines = [];
    this.depth = 0;
    this.searching = true;
    this.send(`setoption name MultiPV value ${this.multipv}`);
    this.send(`position fen ${fen}`);
    this.send(`go depth ${MAX_DEPTH}`);
  }

  onLine(line) {
    if (line === 'uciok') {
      this.send('setoption name Hash value 64');
      this.send('isready');
    } else if (line === 'readyok') {
      this.ready = true;
      this.go();
    } else if (line.startsWith('bestmove')) {
      this.searching = false;
      if (this.pending) this.go();
      else this.onUpdate({ fen: this.fen, depth: this.depth, lines: this.lines, done: true });
    } else if (line.startsWith('info') && this.searching && !this.pending) {
      const d = parseInfo(line.split(' '));
      if (!d) return;
      const white = this.fen.split(' ')[1] === 'w';
      const score = d.mate !== undefined ? { mate: white ? d.mate : -d.mate } : { cp: white ? d.cp : -d.cp };
      this.lines[d.multipv - 1] = { ...score, pv: d.pv, depth: d.depth };
      if (d.multipv === 1 || d.depth > this.depth) {
        this.depth = Math.max(this.depth, d.depth);
        this.onUpdate({ fen: this.fen, depth: this.depth, lines: this.lines.filter(Boolean) });
      }
    }
  }
}

function parseInfo(t) {
  const d = { multipv: 1 };
  for (let i = 1; i < t.length; i++) {
    const k = t[i];
    if (k === 'depth') d.depth = +t[++i];
    else if (k === 'multipv') d.multipv = +t[++i];
    else if (k === 'score') {
      const kind = t[++i];
      const v = +t[++i];
      if (kind === 'cp') d.cp = v; else d.mate = v;
      if (t[i + 1] === 'lowerbound' || t[i + 1] === 'upperbound') return null;
    } else if (k === 'pv') { d.pv = t.slice(i + 1); break; }
  }
  return d.pv && d.pv.length && (d.cp !== undefined || d.mate !== undefined) ? d : null;
}
