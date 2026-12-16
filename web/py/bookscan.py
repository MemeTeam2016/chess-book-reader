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


def scan(pages_json):
    pages = json.loads(pages_json)          # 0-based
    found = P.scan_pages(_path, pages, DPI, int(0.9 * DPI))
    _boards.extend(found)
    return len(found)


def results():
    if not _boards:
        return "[]"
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
