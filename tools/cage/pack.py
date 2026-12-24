"""
What the fight cage is made of (`render/Cage.ts`), from Poly Haven scans (CC0):
  python3 tools/cage/pack.py <folder for downloads> <folder for pictures>

cage-floor: the whole floor from above. Stretched canvas, sewn, painted, scuffed and stained, and the
  vinyl apron outside the fence.
cage-weave: the canvas's threads as relief, tiling.
cage-frame: what the frame is covered in, in strips running down the picture: red, blue and black
  padding from its foot (top of the picture) to its head, the top rail's padding, and galvanised pipe.
Squeeze them with scripts/scan.mjs; the numbers shared with `Cage.ts` are marked there.
"""
import os
import sys
import urllib.request

import numpy as np
from PIL import Image

RADIUS, HALF = 6.0, 7.2
FLOOR = 2048
STRIP, TALL = 192, 1024
PAD_HEIGHT = 3.1  # metres down a strip
rng = np.random.default_rng(11)


def get(folder, scan, kind):
    path = os.path.join(folder, f"{scan}_{kind}.jpg")
    if not os.path.exists(path):
        url = f"https://dl.polyhaven.org/file/ph-assets/Textures/jpg/1k/{scan}/{scan}_{kind}_1k.jpg"
        ask = urllib.request.Request(url, headers={"User-Agent": "game-build"})
        with urllib.request.urlopen(ask, timeout=90) as answer, open(path, "wb") as f:
            f.write(answer.read())
    return np.asarray(Image.open(path).convert("RGB"), np.float32) / 255


def noise(h, w, cells, octaves=4, wrap=False):
    """Clouds, 0..1, `cells` across the width at the largest."""
    out, amount = np.zeros((h, w), np.float32), 1.0
    for o in range(octaves):
        nx = max(2, int(cells * 2**o))
        ny = max(2, int(nx * h / w))
        grid = rng.random((ny, nx)).astype(np.float32)
        if wrap:
            grid = np.pad(grid, 2, mode="wrap")
            big = Image.fromarray(grid).resize((int(w * (nx + 4) / nx), int(h * (ny + 4) / ny)), Image.BICUBIC)
            big = np.asarray(big)
            y, x = (big.shape[0] - h) // 2, (big.shape[1] - w) // 2
            layer = big[y : y + h, x : x + w]
        else:
            layer = np.asarray(Image.fromarray(grid).resize((w, h), Image.BICUBIC))
        out += layer * amount
        amount *= 0.55
    out -= out.min()
    return out / out.max()


def step(a, b, x):
    t = np.clip((x - a) / (b - a), 0, 1)
    return t * t * (3 - 2 * t)


def cover(under, colour, amount):
    a = np.clip(amount, 0, 1)[..., None]
    return under * (1 - a) + np.asarray(colour, np.float32) * a


def tiled(picture, h, w, scale):
    """A scan at `scale` pixels a tile."""
    small = np.asarray(Image.fromarray((np.clip(picture, 0, 1) * 255).astype(np.uint8)).resize((scale, scale), Image.LANCZOS), np.float32) / 255
    return np.tile(small, (h // scale + 1, w // scale + 1, 1))[:h, :w]


def detail(picture):
    """Light and dark of a scan about its own middle."""
    grey = picture.mean(-1)
    return grey / grey.mean()


def strokes(size, count, long, wide, place):
    """Scuffs: short curved marks, dark or pale, thickest where `place` says."""
    out = np.zeros((size, size), np.float32)
    for _ in range(count):
        x, z = place()
        angle, bend = rng.uniform(0, 6.28), rng.normal(0, 0.35)
        n = int(rng.uniform(0.3, 1) * long)
        w = rng.uniform(0.4, 1) * wide
        t = np.linspace(-1, 1, n)
        px = x + np.cos(angle + bend * t) * t * n / 2
        py = z + np.sin(angle + bend * t) * t * n / 2
        fade = (1 - t**2) * rng.uniform(0.3, 1)
        for d in np.arange(-w, w + 0.5):
            ix = np.clip((px - np.sin(angle) * d).astype(int), 0, size - 1)
            iy = np.clip((py + np.cos(angle) * d).astype(int), 0, size - 1)
            out[iy, ix] = np.maximum(out[iy, ix], fade * (1 - (abs(d) / (w + 1)) ** 2))
    return out


def paw(x, z):
    def blob(cx, cz, rx, rz, turn):
        dx = (x - cx) * np.cos(turn) - (z - cz) * np.sin(turn)
        dz = (x - cx) * np.sin(turn) + (z - cz) * np.cos(turn)
        return 1 - step(0.9, 1.06, np.sqrt((dx / rx) ** 2 + (dz / rz) ** 2))

    parts = [blob(0, 0.35, 0.24, 0.85, 0), blob(0.45, 0.1, 0.15, 0.48, 0.3), blob(-0.45, 0.1, 0.15, 0.48, -0.3), blob(0, -0.6, 0.27, 0.55, 0)]
    return np.max(parts, 0)


def floor(downloads):
    n = FLOOR
    metre = n / (HALF * 2)
    at = (np.arange(n) + 0.5) / n * 2 - 1
    x, z = np.meshgrid(at * HALF, at * HALF)
    turn = np.arange(8) * np.pi / 4
    edge = np.min([RADIUS - (x * np.sin(a) + z * np.cos(a)) for a in turn], 0)
    r = np.hypot(x, z)
    big, mid, fine = noise(n, n, 5), noise(n, n, 22, 5), noise(n, n, 160, 3)

    weave = detail(tiled(get(downloads, "hessian_230", "diff"), n, n, 64))
    cloth = np.ones((n, n, 3), np.float32) * np.array([0.36, 0.325, 0.265], np.float32)
    cloth *= (0.72 + 0.4 * mid)[..., None] * (1 + 0.5 * (weave - 1))[..., None]
    # Sewn from strips 1.8 m wide, a flat fell seam with a row of thread either side.
    along = np.abs((x + 90) % 1.8 - 0.9)
    cloth *= (1 - 0.28 * (1 - step(0.004, 0.02, along)))[..., None]
    thread = (np.abs(along - 0.022) < 0.0045) & ((z * 90) % 1 < 0.62)
    cloth = cover(cloth, (0.5, 0.47, 0.4), thread * 0.5)

    # Paint soaks into cloth: it is worn off the high threads and where feet turn.
    worn = np.clip(1.12 - 0.5 * step(0.5, 0.85, mid * 0.6 + fine * 0.4) - 0.5 * (weave - 1), 0, 1)
    ring = np.maximum(1 - step(0.06, 0.075, np.abs(r - 1.9)), 1 - step(0.018, 0.03, np.abs(r - 1.72)))
    paint = cloth
    paint = cover(paint, (0.085, 0.15, 0.105), np.maximum(ring, paw(x, z)) * worn * 0.95)
    corner = step(RADIUS * 0.72 - 0.006, RADIUS * 0.72 + 0.006, np.abs(z))
    for sign, colour in ((1, (0.07, 0.16, 0.42)), (-1, (0.47, 0.055, 0.06))):
        paint = cover(paint, colour, corner * (z * sign > 0) * worn * 0.93)

    # Years of it: grey where they fight, drips and rings that were scrubbed and stayed.
    centre = np.exp(-((r / 3.6) ** 2))
    paint *= (1 - 0.42 * centre * step(0.2, 0.75, mid) - 0.3 * step(0.35, 0.85, big))[..., None]
    spots = np.zeros((n, n), np.float32)
    for _ in range(26):
        a, d, s = rng.uniform(0, 6.28), rng.uniform(0.3, 5.2), rng.uniform(0.03, 0.22) ** 1.2
        q = np.hypot(x - np.sin(a) * d, z - np.cos(a) * d) / s + (mid - 0.5) * 1.3
        spots = np.maximum(spots, (0.35 * (1 - step(0.8, 1, q)) + 0.5 * np.exp(-(((q - 0.95) / 0.09) ** 2))) * rng.uniform(0.3, 1))
    paint = cover(paint, (0.23, 0.13, 0.085), spots * 0.75)
    inside = lambda: tuple(n / 2 + rng.normal(0, 2.3, 2) * metre)
    paint = cover(paint, (0.06, 0.055, 0.05), strokes(n, 900, 80, 3.4, inside) * 0.38)
    paint = cover(paint, (0.5, 0.47, 0.4), strokes(n, 200, 46, 1.6, inside) * 0.2)
    # Taped down over the seams that opened.
    for tx, tz, long, a in ((1.0, 2.6, 0.62, 0.04), (-2.6, -1.1, 0.8, 0.02), (2.7, -3.2, 0.5, -0.05), (-0.9, -3.4, 0.4, 0.08)):
        dx, dz = (x - tx) * np.cos(a) - (z - tz) * np.sin(a), (x - tx) * np.sin(a) + (z - tz) * np.cos(a)
        tape = (np.abs(dx) < 0.028) & (np.abs(dz) < long / 2 + (fine - 0.5) * 0.01)
        paint = cover(paint * (1 - 0.25 * ((np.abs(dx) < 0.036) & (np.abs(dz) < long / 2 + 0.01)))[..., None], (0.30, 0.31, 0.32), tape * (0.75 + 0.25 * fine))
    paint *= (0.42 + 0.58 * step(0.0, 0.55, edge))[..., None]

    # Outside the wire: black vinyl, seamed, grey with what everybody walks in.
    grain = detail(tiled(get(downloads, "leather_white", "diff"), n, n, 128))
    vinyl = np.ones((n, n, 3), np.float32) * np.array([0.017, 0.017, 0.019], np.float32) * (0.9 + 0.5 * (grain - 1))[..., None]
    dust = step(0.35, 0.95, mid * 0.65 + big * 0.35)
    vinyl = cover(vinyl, (0.115, 0.098, 0.078), 0.06 + 0.45 * dust)
    anywhere = lambda: tuple(rng.uniform(0, n, 2))
    vinyl = cover(vinyl, (0.12, 0.115, 0.105), strokes(n, 700, 60, 1.5, anywhere) * 0.3)
    seam = np.abs((z + 90.6) % 3.6 - 1.8)
    vinyl *= (1 - 0.6 * (1 - step(0.003, 0.012, seam)))[..., None]
    rim = np.maximum(np.abs(x), np.abs(z))
    vinyl = cover(vinyl, (0.09, 0.08, 0.066), step(HALF - 0.05, HALF, rim) * 0.6 * fine)
    return np.where((edge < 0.03)[..., None], vinyl, paint)


def frame(downloads):
    """Colour and height of every strip, then the height as relief."""
    h, w = TALL, STRIP
    v = (np.arange(h) + 0.5) / h * PAD_HEIGHT
    v = np.repeat(v[:, None], w, 1)
    u = np.repeat(((np.arange(w) + 0.5) / w)[None], h, 0)
    grain = get(downloads, "leather_white", "diff")
    crease = get(downloads, "fabric_leather_02", "diff")
    colours, reliefs, roughs = [], [], []

    def covering(colour, seams, tapes, spacing=0.0):
        mid, fine = noise(h, w, 3, 5), noise(h, w, 40, 3)
        skin = detail(tiled(grain, h, w, 96))
        folds = detail(tiled(np.roll(crease, int(rng.integers(0, 1024)), 0), h, w, 512))
        base = np.ones((h, w, 3), np.float32) * np.asarray(colour, np.float32)
        base *= (0.84 + 0.3 * mid)[..., None] * (1 + 0.5 * (skin - 1))[..., None] * np.clip(0.55 + 0.45 * folds, 0.6, 1.25)[..., None]
        height = 0.25 * skin + 0.8 * np.clip(folds, 0.6, 1.3)
        rough = 0.42 + 0.25 * mid
        # Rubbed to the cloth behind on the way up to the fence.
        rub = step(0.64, 0.8, mid * 0.6 + fine * 0.4)
        base = cover(base, np.asarray(colour) * 0.5 + 0.13, rub * 0.55)
        rough += 0.3 * rub
        for s in seams:
            d = np.abs(v - s)
            base *= (1 - 0.6 * (1 - step(0.002, 0.012, d)))[..., None]
            height -= 1.5 * (1 - step(0.0, 0.022, d))
            stitch = (np.abs(d - 0.02) < 0.0035) & ((u * 46) % 1 < 0.6)
            base = cover(base, (0.62, 0.60, 0.55), stitch * 0.8)
            height += stitch * 0.5
        # The seam up the back, laced.
        back = np.abs(u - 0.5)
        if spacing:
            base *= (1 - 0.7 * (1 - step(0.004, 0.016, back)))[..., None]
            height -= 1.6 * (1 - step(0.0, 0.03, back))
            q = (v / spacing) % 1
            lace = (np.abs(back - 0.09 * np.abs(q * 2 - 1)) < 0.011) & (back < 0.09)
            base = cover(base, (0.55, 0.53, 0.47), lace * 0.9)
            height += lace * 1.2
        for t, wide, grey in tapes:
            wavy = v + 0.012 * np.sin(u * 6.28 + t * 9) + (fine - 0.5) * 0.004
            on = np.abs(wavy - t) < wide / 2
            shade = 0.9 + 0.2 * noise(h, w, 9, 3) - 0.12 * (np.abs((wavy - t) / wide * 3 % 1 - 0.5) > 0.47)
            base = np.where(on[..., None], np.ones(3) * grey * shade[..., None], base)
            height = np.where(on, 1.5 + 0.3 * fine, height)
            rough = np.where(on, 0.6, rough)
        dirt = (1 - step(0.0, 0.55, v)) * step(0.15, 0.7, mid * 0.6 + fine * 0.4) if spacing else 0.35 * step(0.5, 0.9, mid)
        base = cover(base, (0.20, 0.165, 0.125), dirt * 0.7)
        return base, height, rough + 0.2 * np.asarray(dirt)

    seams = (0.06, 0.80, 1.56, 2.31, 3.04)
    strips = [
        covering((0.42, 0.035, 0.04), seams, [(0.98, 0.10, 0.30)], 0.16),
        covering((0.035, 0.11, 0.36), seams, [(1.72, 0.15, 0.06), (0.35, 0.05, 0.30)], 0.16),
        covering((0.05, 0.05, 0.054), seams, [(1.25, 0.12, 0.28)], 0.16),
        covering((0.05, 0.05, 0.054), (0.0, 1.55, 3.1), [(0.4, 0.07, 0.06), (1.05, 0.12, 0.28), (2.5, 0.07, 0.06)]),
    ]
    # Zinc: its crystals, white bloom, rust where the coat has gone.
    mid, fine = noise(h, w, 4, 5, True), noise(h, w, 30, 3, True)
    rust = get(downloads, "rusty_metal_04", "diff")[:h, :w]
    points = rng.random((420, 2)) * (h, w)
    yy, xx = np.mgrid[0:h, 0:w]
    near, which = np.full((h, w), 1e9, np.float32), np.zeros((h, w), int)
    for i, (py, px) in enumerate(points):
        dy, dx = np.abs(yy - py), np.abs(xx - px)
        d = np.minimum(dy, h - dy) ** 2 + np.minimum(dx, w - dx) ** 2
        which, near = np.where(d < near, i, which), np.minimum(near, d)
    zinc = (0.34 + 0.12 * rng.random(420))[which] * (0.85 + 0.3 * fine)
    metal = np.stack([zinc * 0.97, zinc, zinc * 1.03], -1)
    gone = step(0.62, 0.74, mid * 0.7 + fine * 0.3)
    metal = metal * (1 - gone[..., None]) + rust * 0.8 * gone[..., None]
    strips.append((metal, 0.4 * fine - gone * 0.4, 0.45 + 0.4 * gone))

    gap = 1024 - STRIP * 5
    pad = lambda a: np.concatenate([a, np.repeat(a[:, -1:], gap, 1)], 1)
    colour = pad(np.concatenate([s[0] for s in strips], 1))
    relief = []
    for _, height, _ in strips:
        soft = height
        for axis in (0, 1):
            soft = (np.roll(soft, 1, axis) + 2 * soft + np.roll(soft, -1, axis)) / 4
        gy, gx = np.gradient(soft)
        nx, ny = -gx * 1.6, -gy * 1.6
        length = np.sqrt(nx**2 + ny**2 + 1)
        relief.append(np.stack([nx / length, ny / length, 1 / length], -1) * 0.5 + 0.5)
    rough = pad(np.concatenate([s[2] for s in strips], 1).astype(np.float32))
    arm = np.stack([np.ones_like(rough), np.clip(rough, 0.3, 1), np.zeros_like(rough)], -1)
    arm[:, STRIP * 4 :, 2] = 0.55
    return colour, pad(np.concatenate(relief, 1)), arm


def save(folder, name, picture):
    Image.fromarray((np.clip(picture, 0, 1) * 255 + 0.5).astype(np.uint8)).save(os.path.join(folder, name))


if __name__ == "__main__":
    downloads, pictures = sys.argv[1:3]
    for folder in (downloads, pictures):
        os.makedirs(folder, exist_ok=True)
    # Worked out in stored values as the scans are, but the painted colours above are light: encode those.
    encode = lambda p: np.where(p <= 0.0031308, p * 12.92, 1.055 * np.clip(p, 1e-6, 1) ** (1 / 2.4) - 0.055)
    save(pictures, "cage-floor.png", encode(floor(downloads)))
    colour, relief, arm = frame(downloads)
    save(pictures, "cage-frame-color.png", encode(colour))
    save(pictures, "cage-frame-normal.png", relief)
    save(pictures, "cage-frame-arm.png", arm)
    save(pictures, "cage-weave.png", get(downloads, "hessian_230", "nor_gl"))
