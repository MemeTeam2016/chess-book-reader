"""Thin driver around pdf2fen for the reader app.

The JS worker calls open_book() once, then scan() on small groups of pages
(in whatever order it likes, so the pages being read come first), and
results() whenever it wants FENs. Recognition looks at all boards found so far:
pdf2fen groups look-alike squares across the book, so it gets better as more
of the book has been scanned.
"""
import json
import pdf2fen as P

P.REF_FONTS = ['/work/DejaVuSans.ttf']   # the font the app ships
P.SYN_MAX = 30000                        # keep memory modest in a phone browser

DPI = 200

# Cut-outs are the slow, per-board part of recognition and never change, so
# keep them: recognition reruns as the scan grows and then only redoes the
# book-wide grouping.
_orig_square_crops = P.square_crops
_orig_board_cutouts = P.board_cutouts


class _Crops(list):
    pass


def _square_crops_tagged(img):
    c = _Crops(_orig_square_crops(img))
    c.key = id(img)
    return c


_cut_cache = {}


def _board_cutouts(crops, syn=None):
    key = getattr(crops, 'key', None)
    hit = _cut_cache.get(key) if key is not None else None
    if hit is not None:
        cuts, syn_rec = hit
        if syn is None:
            return cuts
        if syn_rec is not None:
            syn.extend(syn_rec)
            return cuts
    rec = [] if syn is not None else None
    cuts = _orig_board_cutouts(crops, rec)
    if syn is not None:
        syn.extend(rec)
    if key is not None:
        _cut_cache[key] = (cuts, rec)
    return cuts


P.square_crops = _square_crops_tagged
P.board_cutouts = _board_cutouts


# Lining up hatched squares tries every small shift of every square. The shifts
# are whole pixels, so each is just a window on a mirrored-edge copy: the same
# result as warpAffine, without making a new image each time.
_orig_shift = P._shift
_PAD = 8
_last = (None, None)


def _shift(img, dx, dy):
    global _last
    if dx != int(dx) or dy != int(dy) or max(abs(dx), abs(dy)) > min(_PAD, *img.shape):
        return _orig_shift(img, dx, dy)
    if _last[0] is not img:
        _last = (img, P.np.pad(img, _PAD, mode='symmetric'))
    h, w = img.shape
    y, x = _PAD - int(dy), _PAD - int(dx)
    return _last[1][y:y + h, x:x + w]


P._shift = _shift

# told how far the book-wide comparison has got (0..1), set by the worker
on_compare = None
_solved = 0
_orig_solve = P._solve


def _solve(*a, **k):
    global _solved
    out = _orig_solve(*a, **k)
    _solved += 1
    if on_compare:
        on_compare(min(1.0, _solved / (P.REFINE_ROUNDS + 2)))
    return out


P._solve = _solve
_path = None
_sizes = []      # displayed (rotated) page sizes, what the reader shows
_rot = []        # per page: matrix from unrotated page space to displayed space, or None
_boards = []


def open_book(path):
    """Pages with a /Rotate are scanned upright (an unrotated copy of the book),
    otherwise their boards would be read sideways; their rects are turned back
    into the displayed orientation in results()."""
    global _path, _sizes, _rot, _boards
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
    _boards = []
    _cut_cache.clear()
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
    """Rebuild boards found in an earlier session from their saved positions:
    the page is rendered again exactly as scan_pages did, but the slow board
    search is skipped. Returns how many boards came back."""
    doc = P.fitz.open(_path)
    scale = DPI / 72.0
    by_page = {}
    for g in json.loads(geom_json):
        by_page.setdefault(g[0], []).append(g)
    n = 0
    for pno, gs in sorted(by_page.items()):
        if not 1 <= pno <= len(doc):
            continue
        pix = doc[pno - 1].get_pixmap(dpi=DPI, colorspace=P.fitz.csGRAY, alpha=False)
        gray = P.np.frombuffer(pix.samples, P.np.uint8).reshape(pix.h, pix.stride)[:, :pix.w]
        for page, index, x, y, w, sy, score, to_move in gs:
            h = sy or w
            S = int(round(max(w, h)))
            M = P.np.float32([[w / S, 0, x], [0, h / S, y]])
            crop = P.cv2.warpAffine(gray, M, (S, S), flags=P.cv2.INTER_AREA | P.cv2.WARP_INVERSE_MAP,
                                    borderValue=255)
            b = P.Board(page, index, x, y, w, score, scale, crop, sy=sy)
            b.to_move = to_move
            _boards.append(b)
            n += 1
    return n


_prepared = 0
_syn = 0


def prepare(n):
    """Make the cut-outs of the next n boards (n = 0: start from the first), so
    that results() finds them ready. Returns how many boards are done."""
    global _prepared, _syn
    if not n:
        _prepared = _syn = 0
        _boards.sort(key=lambda b: (b.page, b.index))
    for b in _boards[_prepared:_prepared + n]:
        syn = [] if _syn < P.SYN_MAX else None      # as recognise() asks for them
        P.board_cutouts(P.square_crops(b.img), syn)
        _syn += len(syn or [])
        _prepared += 1
    return _prepared


def results():
    global _solved
    if not _boards:
        return "[]"
    _solved = 0
    boards = sorted(_boards, key=lambda b: (b.page, b.index))
    P.recognise(boards)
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
