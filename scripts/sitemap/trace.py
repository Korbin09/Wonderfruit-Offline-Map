#!/usr/bin/env python3
"""One-off helper: trace a *simplified* layout (site outline, lakes, woods,
roads/parking) from the official Wonderfruit 2026 map image into plain polygons.

Only the shapes are kept (no artwork, no text); they are drawn by our own SVG
code. Output coordinates are pixels of the map scaled to 1600 px wide, the same
space as the hand-made parts of scripts/sitemap/trace.json (paths, labels,
control points). scripts/build-basemap.mjs turns them into lat/lon.

  pip install opencv-python-headless numpy pillow   (dev only, not a project dep)
  curl -o /tmp/official.jpg https://assets.wonderfruit.co/2026/map/Map-2026-for-WEB-Nov9.jpg
  python3 scripts/sitemap/trace.py /tmp/official.jpg   # rewrites the "traced" part of trace.json
"""
import json, sys, pathlib
import cv2, numpy as np

SRC = sys.argv[1]
OUT = pathlib.Path(__file__).with_name('trace.json')
W = 3200                      # work resolution; output is scaled to 1600 wide
S = 1600 / W

im = cv2.imread(SRC)
im = cv2.resize(im, (W, round(im.shape[0] * W / im.shape[1])), interpolation=cv2.INTER_AREA)
hsv = cv2.cvtColor(im, cv2.COLOR_BGR2HSV)
H, Sa, V = (hsv[..., i].astype(int) for i in range(3))
K = lambda r: cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (r, r))
u8 = lambda m: m.astype(np.uint8) * 255

def clean(mask, close, open_):
    m = cv2.morphologyEx(mask, cv2.MORPH_CLOSE, K(close)) if close else mask
    return cv2.morphologyEx(m, cv2.MORPH_OPEN, K(open_)) if open_ else m

def polys(mask, min_area, eps, holes=False):
    mode = cv2.RETR_CCOMP if holes else cv2.RETR_EXTERNAL
    cs, _ = cv2.findContours(mask, mode, cv2.CHAIN_APPROX_SIMPLE)
    out = []
    for c in cs:
        if cv2.contourArea(c) < min_area: continue
        a = cv2.approxPolyDP(c, eps, True)[:, 0, :]
        if len(a) >= 3: out.append([[round(float(x) * S, 1), round(float(y) * S, 1)] for x, y in a])
    return out

bg = (Sa < 40) & (V > 215)
land = clean(u8(~bg), 31, 15)
# keep the main site blob only, holes filled
n, lab, st, _ = cv2.connectedComponentsWithStats(land, 8)
land = u8(lab == 1 + int(np.argmax(st[1:, cv2.CC_STAT_AREA])))
water = clean(u8((H >= 85) & (H <= 105) & (Sa >= 60) & (V >= 120)), 15, 9)
green = (H >= 30) & (H <= 80) & (Sa >= 50)
wood = clean(u8(green & (V < 115)), 25, 31)
tan = clean(u8((H >= 8) & (H <= 28) & (Sa >= 45) & (V >= 140)), 9, 7)

traced = {
    'land': polys(land, 50000, 5),
    'water': polys(water, 8000, 3),
    'wood': polys(wood, 2500, 4),
    'tan': polys(tan, 6000, 3),
}
doc = json.loads(OUT.read_text()) if OUT.exists() else {}
doc['traced'] = traced
OUT.write_text(json.dumps(doc, ensure_ascii=False, indent=1))
print({k: (len(v), sum(map(len, v))) for k, v in traced.items()})
