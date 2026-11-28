#!/usr/bin/env python3
"""Dev-only helper: find toilet, first-aid, water refill, ATM and info icons on the official map, and snap
the hand-drawn walkways onto the pale paths of the artwork.

  python3 scripts/sitemap/icons.py /tmp/official.jpg            # rewrites "pois"
  python3 scripts/sitemap/icons.py /tmp/official.jpg --snap     # also snaps "paths"

Icons are found by template matching against one known instance of each icon
(positions below, 1600-px space); results are written to trace.json "pois".
Same work resolution and coordinate space as trace.py.
"""
import json, sys, pathlib
import cv2, numpy as np

SRC = sys.argv[1]
OUT = pathlib.Path(__file__).with_name('trace.json')
W = 3200
im = cv2.imread(SRC)
im = cv2.resize(im, (W, round(im.shape[0] * W / im.shape[1])), interpolation=cv2.INTER_AREA)
d = json.loads(OUT.read_text())

# one known instance of each icon (1600-px space) and half-size at work resolution
SEED = {'wc': ((919.5, 423), 11, 0.75), 'med': ((1123, 510), 13, 0.8),
        'water': ((996, 534), 9, 0.75), 'atm': ((1142.5, 450.5), 11, 0.75), 'info': ((712.5, 709.7), 11, 0.75)}
pois = []
for k, ((x, y), r, thr) in SEED.items():
    X, Y = round(x * 2), round(y * 2)
    t = im[Y - r:Y + r, X - r:X + r]
    hits = []
    for s in (0.85, 0.92, 1.0, 1.08, 1.16):
        tt = cv2.resize(t, None, fx=s, fy=s)
        res = cv2.matchTemplate(im, tt, cv2.TM_CCOEFF_NORMED)
        ys, xs = np.where(res > thr)
        hits += [(float(res[j, i]), (i + tt.shape[1] / 2) / 2, (j + tt.shape[0] / 2) / 2) for i, j in zip(xs, ys)]
    hits.sort(reverse=True)
    keep = []
    for sc, hx, hy in hits:
        if all((hx - a) ** 2 + (hy - b) ** 2 > 15 ** 2 for _, a, b in keep): keep.append((sc, hx, hy))
    pois += [{'k': k, 'at': [round(hx, 1), round(hy, 1)]} for _, hx, hy in sorted(keep, key=lambda h: (h[2], h[1]))]
    print(k, len(keep), 'found')
d['pois'] = pois

if '--snap' in sys.argv:
    hsv = cv2.cvtColor(im, cv2.COLOR_BGR2HSV).astype(np.float32)
    L = cv2.GaussianBlur(hsv[..., 2] - 0.8 * hsv[..., 1], (0, 0), 3)   # pale & bright = path
    Hh, Ww = L.shape
    val = lambda p: L[min(max(int(round(p[1] * 2)), 0), Hh - 1), min(max(int(round(p[0] * 2)), 0), Ww - 1)]
    def dens(c, step=6):
        out = []
        for a, b in zip(c, c[1:]):
            a, b = np.array(a, float), np.array(b, float); n = max(1, int(np.linalg.norm(b - a) / step))
            out += [a + (b - a) * i / n for i in range(n)]
        return np.array(out + [np.array(c[-1], float)])
    def snap(c, R=7):
        p = dens(c); q = p.copy()
        for i in range(1, len(p) - 1):
            t = p[i + 1] - p[i - 1]; t /= np.linalg.norm(t) + 1e-9; n = np.array([-t[1], t[0]])
            offs = np.arange(-R, R + .5, .5)
            q[i] = p[i] + offs[int(np.argmax([val(p[i] + o * n) - .6 * abs(o) for o in offs]))] * n
        for _ in range(3): q[1:-1] = (q[:-2] + 2 * q[1:-1] + q[2:]) / 4
        a = cv2.approxPolyDP(q.reshape(-1, 1, 2).astype(np.float32), 1.5, False).reshape(-1, 2)
        return [[round(float(x), 1), round(float(y), 1)] for x, y in a]
    d['paths'] = [{**p, 'c': snap(p['c'])} for p in d['paths']]
    print('snapped', len(d['paths']), 'paths')

OUT.write_text(json.dumps(d, ensure_ascii=False, separators=(',', ':')))
