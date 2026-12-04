#!/usr/bin/env python3
"""Dev-only: warp the official Wonderfruit 2026 map JPG onto the site's map coordinates
and cut it into WebP tiles for an optional high-resolution basemap.

LOCAL PREVIEW ONLY. Wonderfruit's terms prohibit using their IP without permission and
we have no redistribution licence for the map image, so the output directory
site/data/hd/ is gitignored and must not be deployed. map.js uses it only if present.

Registration is NOT re-done here: it reuses scripts/sitemap/fit.json written by
`node scripts/build-basemap.mjs` (affine from the 35 stage control points + the same
Gaussian residual correction), so the raster, the vector redraw and the stage markers
share one transform. The inverse warp is solved by fixed-point iteration on a coarse
grid and applied tile by tile with cv2.remap (bilinear, from the full 12272 px original).

  python3 scripts/sitemap/warp-raster.py /path/to/Map-2026-for-WEB-Nov9.jpg
Needs numpy + opencv-python (not project dependencies).
"""
import json, math, os, shutil, sys
import numpy as np, cv2

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..'))
FIT = os.path.join(ROOT, 'scripts/sitemap/fit.json')
OUT = os.path.join(ROOT, 'site/data/hd')
TILE = 512
MPP0 = 0.125          # finest level, metres per pixel (original is ~0.124 m/px)
LEVELS = 3            # 0.125, 0.25, 0.5 m/px
OV_W = 2048           # overview width (px)
GRID = 4.0            # coarse inverse-warp grid spacing (m)
Q = 72                # WebP quality

def main(src):
    fit = json.load(open(FIT))
    A = np.array(fit['A'], float); SIG, W0 = fit['SIG'], fit['W0']
    cu = np.array([c['uv'] for c in fit['controls']], float)
    cr = np.array([c['r'] for c in fit['controls']], float)
    im = cv2.imread(src, cv2.IMREAD_COLOR)
    if im is None: sys.exit('cannot read ' + src)
    H0, W0px = im.shape[:2]
    s = W0px / fit['space']           # original px per 1600-space px

    def corr(u, v):                  # Gaussian-weighted residuals (metres), as in build-basemap.mjs
        d2 = (u[..., None] - cu[:, 0]) ** 2 + (v[..., None] - cu[:, 1]) ** 2
        w = np.exp(-d2 / (2 * SIG * SIG))
        sw = W0 + w.sum(-1)
        return (w * cr[:, 0]).sum(-1) / sw, (w * cr[:, 1]).sum(-1) / sw
    def fwd(u, v):
        x = u * A[0, 0] + v * A[1, 0] + A[2, 0]; y = u * A[0, 1] + v * A[1, 1] + A[2, 1]
        dx, dy = corr(u, v); return x + dx, y + dy
    L = A[:2]; Linv = np.linalg.inv(L)
    def inv(x, y):                   # metres -> 1600-space pixel, fixed-point iteration
        u, v = np.zeros_like(x), np.zeros_like(y)
        for _ in range(30):
            dx, dy = corr(u, v)
            px, py = x - dx - A[2, 0], y - dy - A[2, 1]
            nu = px * Linv[0, 0] + py * Linv[1, 0]; nv = px * Linv[0, 1] + py * Linv[1, 1]
            if np.max(np.abs(nu - u)) + np.max(np.abs(nv - v)) < 1e-4: u, v = nu, nv; break
            u, v = nu, nv
        return u, v

    # Output extent: forward-warped border of the source image.
    t = np.linspace(0, 1, 200); S = fit['space']; Hs = H0 / s
    bu = np.concatenate([t * S, np.full_like(t, S), t * S, np.zeros_like(t)])
    bv = np.concatenate([np.zeros_like(t), t * Hs, np.full_like(t, Hs), t * Hs])
    bx, by = fwd(bu, bv)
    x0, x1 = math.floor(bx.min()), math.ceil(bx.max()); y0, y1 = math.floor(by.min()), math.ceil(by.max())
    Wm, Hm = x1 - x0, y1 - y0
    print(f'extent {Wm} x {Hm} m')

    # Coarse inverse grid (rows go north -> south).
    gx = np.arange(x0, x1 + GRID, GRID); gy = np.arange(y1, y0 - GRID, -GRID)
    GX, GY = np.meshgrid(gx, gy)
    GU, GV = inv(GX, GY)
    # check: forward(inverse) round trip
    rx, ry = fwd(GU, GV); print('inverse round-trip max err (m):', float(np.max(np.hypot(rx - GX, ry - GY))))
    GU = (GU * s).astype(np.float32); GV = (GV * s).astype(np.float32)   # original pixels

    bg = tuple(int(c) for c in np.median(im[:40, :40].reshape(-1, 3), 0))
    if os.path.isdir(OUT): shutil.rmtree(OUT)
    os.makedirs(OUT)
    W = math.ceil(Wm / MPP0); H = math.ceil(Hm / MPP0)
    half = np.zeros((math.ceil(H / 2), math.ceil(W / 2), 3), np.uint8)
    levels = []
    def save(img, rel):
        p = os.path.join(OUT, rel); os.makedirs(os.path.dirname(p), exist_ok=True)
        cv2.imwrite(p, img, [cv2.IMWRITE_WEBP_QUALITY, Q])
        return os.path.getsize(p)
    total = 0
    cols, rows = math.ceil(W / TILE), math.ceil(H / TILE)
    for r in range(rows):
        for c in range(cols):
            px = np.arange(c * TILE, min(W, (c + 1) * TILE)) + .5; py = np.arange(r * TILE, min(H, (r + 1) * TILE)) + .5
            PX, PY = np.meshgrid(px * MPP0 / GRID, py * MPP0 / GRID)     # position in coarse grid cells
            mu = cv2.remap(GU, PX.astype(np.float32), PY.astype(np.float32), cv2.INTER_LINEAR)
            mv = cv2.remap(GV, PX.astype(np.float32), PY.astype(np.float32), cv2.INTER_LINEAR)
            tile = cv2.remap(im, mu - .5, mv - .5, cv2.INTER_LINEAR, borderMode=cv2.BORDER_CONSTANT, borderValue=bg)
            total += save(tile, f'0/{c}_{r}.webp')
            hh = cv2.resize(tile, ((tile.shape[1] + 1) // 2, (tile.shape[0] + 1) // 2), interpolation=cv2.INTER_AREA)
            half[r * TILE // 2: r * TILE // 2 + hh.shape[0], c * TILE // 2: c * TILE // 2 + hh.shape[1]] = hh
    levels.append({'z': 0, 'mpp': MPP0, 'w': W, 'h': H, 'cols': cols, 'rows': rows})
    print(f'level 0: {cols}x{rows} tiles, {total/1e6:.1f} MB')
    img, mpp = half, MPP0 * 2
    for z in range(1, LEVELS):
        h_, w_ = img.shape[:2]; cl, rw = math.ceil(w_ / TILE), math.ceil(h_ / TILE); sz = 0
        for r in range(rw):
            for c in range(cl):
                sz += save(img[r * TILE:(r + 1) * TILE, c * TILE:(c + 1) * TILE], f'{z}/{c}_{r}.webp')
        levels.append({'z': z, 'mpp': mpp, 'w': w_, 'h': h_, 'cols': cl, 'rows': rw}); total += sz
        print(f'level {z}: {cl}x{rw} tiles, {sz/1e6:.1f} MB')
        img = cv2.resize(img, ((w_ + 1) // 2, (h_ + 1) // 2), interpolation=cv2.INTER_AREA); mpp *= 2
    ovh = round(OV_W * H / W)
    ov = cv2.resize(half, (OV_W, ovh), interpolation=cv2.INTER_AREA)
    total += save(ov, 'overview.webp')
    lat = lambda y: fit['lat0'] + y / fit['KY']; lon = lambda x: fit['lon0'] + x / fit['KX']
    idx = {
        'note': 'LOCAL PREVIEW ONLY - official Wonderfruit map, not licensed for redistribution. Do not deploy.',
        'source': 'https://assets.wonderfruit.co/2026/map/Map-2026-for-WEB-Nov9.jpg',
        'bounds': [lat(y1), lon(x0), lat(y0), lon(x1)],     # N, W, S, E of the raster edges
        'size': [Wm, Hm], 'tile': TILE, 'levels': levels,
        'overview': {'file': 'overview.webp', 'w': OV_W, 'h': ovh}, 'bytes': total,
    }
    json.dump(idx, open(os.path.join(OUT, 'index.json'), 'w'), indent=1)
    print(f'wrote {OUT}: {total/1e6:.1f} MB')

if __name__ == '__main__':
    if len(sys.argv) < 2: sys.exit(__doc__)
    main(sys.argv[1])
