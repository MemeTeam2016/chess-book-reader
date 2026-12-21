"""Thin driver around pdf2fen for the reader app.

The JS worker calls open_book() once, then scan() on small groups of pages
(in whatever order it likes, so the pages being read come first), and
results() whenever it wants FENs. Recognition looks at all boards found so far:
pdf2fen groups look-alike squares across the book, so it gets better as more
of the book has been scanned.
"""
import io
import json
import zlib
import numpy as np
import pdf2fen as P
import faster

P.REF_FONTS = ['/work/DejaVuSans.ttf']   # the font the app ships
P.SYN_MAX = 30000                        # keep memory modest in a phone browser
faster.install()

DPI = 200
NN = P.N * P.N
_path = None
_doc = None
_sizes = []      # displayed (rotated) page sizes, what the reader shows
_rot = []        # per page: matrix from unrotated page space to displayed space, or None
_boards = []

# told how far the book-wide comparison has got (0..1), set by the worker
on_compare = None
_solved = 0
_fast_solve = P._solve


def _solve(*a, **k):
    global _solved
    out = _fast_solve(*a, **k)
    _solved += 1
    if on_compare:
        on_compare(min(1.0, _solved / (P.REFINE_ROUNDS + 2)))
    return out


P._solve = _solve


def open_book(path):
    """Pages with a /Rotate are scanned upright (an unrotated copy of the book),
    otherwise their boards would be read sideways; their rects are turned back
    into the displayed orientation in results()."""
    global _path, _doc, _sizes, _rot, _boards
    if _doc is not None:
        _doc.close()         # it may be the very file written below
        _doc = None
    doc = P.fitz.open(path)
    _sizes = [(p.rect.width, p.rect.height) for p in doc]
    _rot = [P.fitz.Matrix(p.rotation_matrix) if p.rotation else None for p in doc]
    _path = path
    if any(_rot):
        for p in doc:
            if p.rotation:
                p.set_rotation(0)
        _path = path.replace('.pdf', '-upright.pdf')
        doc.save(_path)
    _doc = P.fitz.open(_path)
    _boards = []
    _page[:] = [0, None]
    return json.dumps(_sizes)


def _geom(b):
    return [b.page, b.index, b.x, b.y, b.s, b.sy, b.score, b.to_move]


def scan(pages_json):
    """Find the boards on some pages. Returns where they are, so the app can
    save its progress and skip this search after a restart."""
    pages = json.loads(pages_json)          # 0-based
    found = P.scan_pages(_path, pages, DPI, int(0.9 * DPI))
    _boards.extend(found)
    return json.dumps([_geom(b) for b in found])


def restore(geom_json):
    """Bring back boards found in an earlier session from their saved positions,
    without searching for them. Returns how many boards came back."""
    n = 0
    for page, index, x, y, w, sy, score, to_move in json.loads(geom_json):
        if not 1 <= page <= len(_doc):
            continue
        b = P.Board(page, index, x, y, w, score, DPI / 72.0, None, sy=sy)
        b.to_move = to_move
        _boards.append(b)
        n += 1
    return n


_page = [0, None]        # the last page drawn by _crop


def _crop(b):
    """The board's picture, drawn from the page exactly as scan_pages did."""
    if _page[0] != b.page:
        pix = _doc[b.page - 1].get_pixmap(dpi=DPI, colorspace=P.fitz.csGRAY, alpha=False)
        _page[:] = [b.page, np.frombuffer(pix.samples, np.uint8).reshape(pix.h, pix.stride)[:, :pix.w]]
    w, h = b.s, b.sy or b.s
    S = int(round(max(w, h)))
    M = np.float32([[w / S, 0, b.x], [0, h / S, b.y]])
    return P.cv2.warpAffine(_page[1], M, (S, S), flags=P.cv2.INTER_AREA | P.cv2.WARP_INVERSE_MAP, borderValue=255)


# ---- the slow part of recognition, once per board: cutting out its pieces.
# What recognition needs from that is kept (and saved by the app, so a restart
# doesn't do it again); the picture itself can then go.

def _features(b):
    f = getattr(b, 'features', None)
    if f is not None:
        return f
    syn = []
    cuts = P.board_cutouts(P.square_crops(b.img if b.img is not None else _crop(b)), syn)
    at, G, M, light = [], [], [], []
    for i, (sil, sq) in enumerate(cuts):
        if sil.mean() < 0.08:
            continue
        ys, xs = np.where(sil)
        box = (ys.min(), ys.max() + 1, xs.min(), xs.max() + 1)
        at.append(i)
        G.append(P._normalise(np.where(sil, sq, 255).astype(np.uint8), box))
        M.append(P._normalise(sil.astype(np.float32), box))
        light.append(P._interior_light(sq, sil))
    b.features = (
        np.array(at, np.uint8),
        np.array(G, np.uint8).reshape(-1, NN),          # whole numbers 0-255
        np.array(M, np.float32).reshape(-1, NN),
        np.array(light, np.float64),
        np.array([i for i, _, _ in syn], np.uint8),
        np.array([P._normalise(img, box) for _, box, img in syn], np.uint8).reshape(-1, NN))
    b.img = None
    return b.features


def _recognise(boards):
    """pdf2fen's recognise(), from the kept features."""
    n = len(boards)
    fs = [_features(b) for b in boards]
    at = np.concatenate([64 * k + f[0].astype(int) for k, f in enumerate(fs)])
    labels = np.full(64 * n, ".", "<U1")
    if len(at):
        occ = np.zeros(64 * n, bool); occ[at] = True
        light = np.ones(64 * n); light[at] = np.concatenate([f[3] for f in fs])
        Gu = np.zeros((64 * n, NN), np.float32); Mu = np.zeros((64 * n, NN), np.float32)
        for k, f in enumerate(fs):
            Gu[64 * k + f[0].astype(int)] = P._unit(f[1].astype(np.float32))
            Mu[64 * k + f[0].astype(int)] = P._unit(f[2])
        board_of = np.arange(64 * n) // 64
        sq_no = np.arange(64 * n) % 64
        labels = P._label_pieces(Gu, Mu, light, occ, board_of, (sq_no < 8) | (sq_no >= 56), n)
        src, seen, used = [], [], 0
        for k, f in enumerate(fs):
            if used >= P.SYN_MAX:
                break
            src.append(64 * k + f[4].astype(int)); seen.append(f[5]); used += len(f[4])
        src = np.concatenate(src)
        if len(src) and n >= P.SYN_BOARDS:
            labels = P._resee_hatched(labels, Gu, src, P._unit(np.concatenate(seen).astype(np.float32)))
        plain = np.ones(len(labels), bool)
        plain[src] = False
        labels = P._fix_excess(labels, Gu, plain, board_of)
    for k, b in enumerate(boards):
        b.labels = list(labels[k * 64:(k + 1) * 64])


# ---- doing that part in steps, and saving them

CHUNK = 40               # boards per saved piece


def chunks():
    """How many pieces the boards found so far make (call when all pages are read)."""
    _boards.sort(key=lambda b: (b.page, b.index))
    return (len(_boards) + CHUNK - 1) // CHUNK


def chunk_boards(c):
    return len(_boards[c * CHUNK:(c + 1) * CHUNK])


def prepare(c, start, n):
    """Cut out boards start..start+n of piece c."""
    for b in _boards[c * CHUNK:(c + 1) * CHUNK][start:start + n]:
        _features(b)


def _stamp(boards):
    return json.dumps([_geom(b) for b in boards])


def save_chunk(c):
    boards = _boards[c * CHUNK:(c + 1) * CHUNK]
    fs = [_features(b) for b in boards]
    out = io.BytesIO()
    np.savez(out, stamp=np.frombuffer(_stamp(boards).encode(), np.uint8),
             pieces=np.array([len(f[0]) for f in fs]), seen=np.array([len(f[4]) for f in fs]),
             **{f'f{i}': np.concatenate([f[i] for f in fs]) for i in range(6)})
    return zlib.compress(out.getvalue(), 1)


def load_chunk(c, data):
    """Take back a saved piece. False if it isn't for these very boards."""
    try:
        boards = _boards[c * CHUNK:(c + 1) * CHUNK]
        z = np.load(io.BytesIO(zlib.decompress(data.to_bytes() if hasattr(data, 'to_bytes') else data)), allow_pickle=False)
        if z['stamp'].tobytes().decode() != _stamp(boards):
            return False
        cuts = [np.cumsum(z[k])[:-1] for k in ('pieces', 'seen')]
        parts = [np.split(z[f'f{i}'], cuts[0] if i < 4 else cuts[1]) for i in range(6)]
        if any(len(p) != len(boards) for p in parts):
            return False
        for k, b in enumerate(boards):
            b.features = tuple(p[k] for p in parts)
            b.img = None
        return True
    except Exception:
        return False


def results():
    global _solved
    if not _boards:
        return "[]"
    _solved = 0
    boards = sorted(_boards, key=lambda b: (b.page, b.index))
    _recognise(boards)
    out = []
    for b in boards:
        fen = P.to_fen(b.labels, b.to_move or "w")
        st = P.fen_status(fen)
        if b.to_move is None and st == "illegal":
            alt = P.to_fen(b.labels, "b")
            if P.fen_status(alt) not in ("illegal", "bad"):
                fen, st = alt, P.fen_status(alt)
        w, h = _sizes[b.page - 1]
        x0, y0, x1, y1 = b.pdf_rect
        m = _rot[b.page - 1]
        if m is not None:
            r = P.fitz.Rect(x0, y0, x1, y1) * m
            x0, y0, x1, y1 = r.x0, r.y0, r.x1, r.y1
        out.append({"page": b.page, "index": b.index,
                    "rect": [x0 / w, y0 / h, x1 / w, y1 / h],
                    "fen": fen, "status": st, "toMove": b.to_move})
    return json.dumps(out)
