"""The slow parts of pdf2fen, done faster with exactly the same results.

pdf2fen itself is left as it is (it is a separate project, copied in by
`npm run vendor`): this replaces two of its functions while it runs in the app.
"""
import numpy as np
import pdf2fen as P


# ---- lining up hatched squares (part of board_cutouts)
# Every square is tried at 81 small shifts against the typical empty square, but
# only a thin band near its edge is compared. The shifts are whole pixels, so
# all of it is one table lookup instead of 81 shifted images.
_tables = {}


def _shift_table(h, edge, shifts):
    key = (h, len(shifts))
    if key not in _tables:
        R = max(max(abs(dx), abs(dy)) for dx, dy in shifts)
        src = np.pad(np.arange(h * h).reshape(h, h), R, mode='symmetric')
        _tables[key] = np.stack([src[R - dy:R - dy + h, R - dx:R - dx + h][edge] for dx, dy in shifts])
    return _tables[key]


class _Aligner:
    def __init__(self, sqs, idx, edge, shifts):
        self.idx, self.edge, self.shifts = idx, edge, shifts
        table = _shift_table(edge.shape[0], edge, shifts)
        self.bands = [sqs[i].ravel()[table] for i in idx]

    def best(self, tmpl):
        t = tmpl[self.edge]
        return {i: self.shifts[int(np.argmin(np.abs(b - t).mean(1)))] for i, b in zip(self.idx, self.bands)}


_SLOW = """    for _ in range(2):
        for i in idx:
            errs = [np.abs(_shift(sqs[i], dx, dy)[edge] - tmpl[edge]).mean() for dx, dy in shifts]
            best[i] = shifts[int(np.argmin(errs))]
"""
_FAST = """    aligner = _Aligner(sqs, idx, edge, shifts)
    for _ in range(2):
        best = aligner.best(tmpl)
"""


def _patched_cutouts():
    with open(P.__file__, encoding='utf-8') as f:
        text = f.read()
    a = text.index('def board_cutouts(')
    code = text[a:text.index('\ndef ', a)]
    if code.count(_SLOW) != 1:      # pdf2fen has changed: use it as it is
        return P.board_cutouts
    scope = P.__dict__
    scope['_Aligner'] = _Aligner
    exec(compile(code.replace(_SLOW, _FAST), 'board_cutouts', 'exec'), scope)
    return scope['board_cutouts']


# ---- choosing the labels (_solve)
# Same search in the same order, but the cost of a change is worked out from the
# boards' piece counts, instead of by making the change, counting and undoing it;
# and a group is not tried again until something on its boards has changed.
def _solve(groups, scores, labels, board_of, on_back_rank, n_boards, prior=None,
           self_proto=False, pawns_only_ok=False):
    L = len(labels)
    is_king = [l in "Kk" for l in labels]
    is_pawn = [l in "Pp" for l in labels]
    kings = [i for i in range(L) if is_king[i]]
    pawns = [i for i in range(L) if is_pawn[i]]
    pieces_at = [i for i in range(L) if not is_pawn[i]]
    others = [i for i in range(L) if not is_king[i]]
    lim = [P._LIMIT[l.upper()] for l in labels]
    lims = np.array([lim[i] for i in others])[:, None]
    RULE, LIMIT = P.RULE_WEIGHT, P.LIMIT_WEIGHT
    cur = scores.argmax(1)
    val = scores.tolist()

    # each group: its boards, and how many of its squares (all, back rank) are on each
    boards_of, adds, backs, single = [], [], [], []
    for g in groups:
        bs, inv = np.unique(board_of[g], return_inverse=True)
        boards_of.append(bs)
        adds.append(np.bincount(inv, minlength=len(bs)))
        backs.append(np.bincount(inv, weights=on_back_rank[g], minlength=len(bs)).astype(int))
        single.append((int(bs[0]), int(adds[-1][0]), int(backs[-1][0])) if len(bs) == 1 else None)
    count = np.zeros((L, n_boards), int)
    back = np.zeros((L, n_boards), int)     # of these, on the first or last rank

    def move(gi, a, c):
        bs = boards_of[gi]
        if a is not None:
            count[a, bs] -= adds[gi]; back[a, bs] -= backs[gi]
        count[c, bs] += adds[gi]; back[c, bs] += backs[gi]

    for gi, li in enumerate(cur):
        move(gi, None, li)

    def cost(bs):
        c = count[:, bs]
        bad = (back[pawns][:, bs].sum(0) > 0).astype(int)
        some = (c[pieces_at].sum(0) > 0) | (not pawns_only_ok)
        for k in kings:
            bad += (c[k] != 1) & some
        return int(bad.sum()) * RULE + int((c[others] > lims).sum()) * LIMIT

    def costs_one(gi, old):
        """cost of the group's only board with the group as each label"""
        b, add, bk = single[gi]
        c = count[:, b].tolist()
        c[old] -= add
        backp = sum(back[p, b] for p in pawns) - (bk if is_pawn[old] else 0)
        pieces = sum(c[i] for i in pieces_at)
        over = [not is_king[i] and c[i] > lim[i] for i in range(L)]
        n_over = sum(over)
        wrong = sum(c[k] != 1 for k in kings)
        out = []
        for li in range(L):
            bad = 1 if backp + (bk if is_pawn[li] else 0) > 0 else 0
            if not pawns_only_ok or not is_pawn[li] or pieces > 0:
                bad += wrong - (c[li] != 1) + (c[li] + add != 1) if is_king[li] else wrong
            extra = n_over if is_king[li] else n_over - over[li] + (c[li] + add > lim[li])
            out.append(bad * RULE + extra * LIMIT)
        return out

    def costs_many(gi, old):
        bs, add, bk = boards_of[gi], adds[gi], backs[gi]
        c = count[:, bs]
        c[old] -= add
        backp = back[pawns][:, bs].sum(0) - (bk if is_pawn[old] else 0)
        some = (c[pieces_at].sum(0) > 0) | (not pawns_only_ok)
        n_back = int((backp > 0).sum())
        n_back_pawn = int((backp + bk > 0).sum())
        off = {k: c[k] != 1 for k in kings}
        wrong_all = sum(int(off[k].sum()) for k in kings)               # with a piece on every board
        wrong_some = sum(int((off[k] & some).sum()) for k in kings)     # as the boards are
        over = [0 if is_king[i] else int((c[i] > lim[i]).sum()) for i in range(L)]
        n_over = sum(over)
        out = []
        for li in range(L):
            bad = n_back_pawn if is_pawn[li] else n_back
            if is_king[li]:
                bad += wrong_all - int(off[li].sum()) + int((c[li] + add != 1).sum())
            else:
                bad += wrong_some if is_pawn[li] else wrong_all
            extra = n_over if is_king[li] else n_over - over[li] + int((c[li] + add > lim[li]).sum())
            out.append(bad * RULE + extra * LIMIT)
        return out

    clock = 1
    changed_at = np.ones(n_boards, int)      # when each board last changed
    tried_at = [0] * len(groups)

    def descend():
        nonlocal clock
        for _ in range(50):
            changed = False
            for gi in range(len(groups)):
                one = single[gi]
                if (changed_at[one[0]] if one else changed_at[boards_of[gi]].max()) <= tried_at[gi]:
                    continue
                tried_at[gi] = clock
                old = int(cur[gi])
                cs = costs_one(gi, old) if one else costs_many(gi, old)
                v = val[gi]
                best_li, best = old, v[old] - cs[old]
                for li in range(L):
                    if li != old and v[li] - cs[li] > best + 1e-9:
                        best_li, best = li, v[li] - cs[li]
                if best_li != old:
                    move(gi, old, best_li)
                    cur[gi] = best_li
                    clock += 1
                    changed_at[boards_of[gi]] = clock
                    changed = True
            if not changed:
                break

    big = sorted(range(len(groups)), key=lambda g: -len(groups[g]))[:P.SWAP_GROUPS]
    allb = np.arange(n_boards)
    for _ in range(10):
        descend()
        swapped = False
        for a in range(len(big)):
            for c in range(a + 1, len(big)):
                ga, gc = big[a], big[c]
                la, lc = cur[ga], cur[gc]
                if la == lc:
                    continue
                bs = np.union1d(boards_of[ga], boards_of[gc])
                before = scores[ga, la] + scores[gc, lc] - cost(bs)
                move(ga, la, lc); move(gc, lc, la)
                after = scores[ga, lc] + scores[gc, la] - cost(bs)
                if after > before + 1e-9:
                    cur[ga], cur[gc] = lc, la
                    clock += 1; changed_at[bs] = clock
                    swapped = True
                else:
                    move(ga, lc, la); move(gc, la, lc)
        for a in range(L):
            for c in range(a + 1, L):
                ga, gc = np.where(cur == a)[0], np.where(cur == c)[0]
                if not len(ga) or not len(gc):
                    continue

                def fit(gs, l):
                    out = 0.0 if self_proto else scores[gs, l]
                    out = out + (0.0 if prior is None else prior[gs, l])
                    return sum(out) if isinstance(out, np.ndarray) else 0.0
                before = fit(ga, a) + fit(gc, c) - cost(allb)
                count[[a, c]] = count[[c, a]]; back[[a, c]] = back[[c, a]]
                after = fit(ga, c) + fit(gc, a) - cost(allb)
                if after > before + 1e-9:
                    cur[ga] = c; cur[gc] = a
                    clock += 1; changed_at[:] = clock
                    swapped = True
                else:
                    count[[a, c]] = count[[c, a]]; back[[a, c]] = back[[c, a]]
        if not swapped:
            break
    return [labels[li] for li in cur]


def install():
    P.board_cutouts = _patched_cutouts()
    P._solve = _solve
