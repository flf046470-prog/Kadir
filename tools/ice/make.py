#!/usr/bin/env python3
"""
What is inside glacier ice, as one tiling picture: `public/textures/ice/ice.ktx2`.

    python3 tools/ice/make.py /tmp/ice.png
    node scripts/scan.mjs /tmp/ice.png packages/client/public/textures/ice/ice.ktx2 --kind data --size 1024 --flip --uastc

Red lies on the surface: the thin white line where a fracture comes out, scratches, pits.
Green hangs under it: the fractures themselves, planes that lean away down into the ice and are
seen through it as white curtains fading from one sharp edge.
Blue is deep: bubbles in trains and clouds, and the milk of old snow.

Drawn, not photographed: every photographed ice there is to use is a floor of broken plates, and
repeated over a rink it reads as tiles. The three are read at three depths (`render/ice.ts`), which
no photograph taken from above can be.
"""
import sys

import numpy as np
from PIL import Image, ImageFilter

N = 1024
METRES = 4.0
PX = N / METRES
rng = np.random.default_rng(20)


def noise(cells, octaves=4, gain=0.55, stretch=(1, 1), seed=0):
    """Tiling value noise, 0..1."""
    r = np.random.default_rng(900 + seed)
    out, amp, total = np.zeros((N, N)), 1.0, 0.0
    for o in range(octaves):
        cy, cx = max(1, cells * stretch[0]) << o, max(1, cells * stretch[1]) << o
        g = r.random((cy, cx))
        y, x = np.arange(N) * cy / N, np.arange(N) * cx / N
        yi, xi = y.astype(int), x.astype(int)
        fy, fx = y - yi, x - xi
        fy, fx = (fy * fy * (3 - 2 * fy))[:, None], (fx * fx * (3 - 2 * fx))[None, :]
        a = g[np.ix_(yi % cy, xi % cx)] * (1 - fx) + g[np.ix_(yi % cy, (xi + 1) % cx)] * fx
        b = g[np.ix_((yi + 1) % cy, xi % cx)] * (1 - fx) + g[np.ix_((yi + 1) % cy, (xi + 1) % cx)] * fx
        out += amp * (a * (1 - fy) + b * fy)
        total += amp
        amp *= gain
    return out / total


def splat(img, x, y, v):
    """Lays values at places between pixels, over the edge and round."""
    xi, yi = np.floor(x).astype(int), np.floor(y).astype(int)
    fx, fy = x - xi, y - yi
    for dx in (0, 1):
        for dy in (0, 1):
            w = np.abs(1 - dx - fx) * np.abs(1 - dy - fy)
            np.add.at(img, ((yi + dy) % N, (xi + dx) % N), v * w)


def blur(a, radius):
    """Wrapping blur."""
    p = 32
    big = Image.fromarray(np.pad(a, p, mode="wrap").astype(np.float32))
    k = max(1, int(radius))
    out = np.asarray(big, dtype=np.float32)
    for _ in range(2):
        for axis in (0, 1):
            c = np.cumsum(np.pad(out, [(k + 1, k) if i == axis else (0, 0) for i in (0, 1)], mode="edge"), axis=axis)
            hi = np.take(c, np.arange(2 * k + 1, c.shape[axis]), axis=axis)
            lo = np.take(c, np.arange(0, c.shape[axis] - 2 * k - 1), axis=axis)
            out = (hi - lo) / (2 * k + 1)
    return out[p:-p, p:-p]


surface, curtain, deep = (np.zeros((N, N)) for _ in range(3))


def path(x, y, heading, length, wander, kink):
    """A fracture's line: straight for a while, then off at an angle, as ice breaks."""
    n = int(length * PX)
    turn = np.cumsum(rng.normal(0, wander, n)) + np.cumsum((rng.random(n) < kink) * rng.normal(0, 0.45, n))
    h = heading + turn
    return x + np.cumsum(np.cos(h)), y + np.cumsum(np.sin(h)), h


def fracture(x, y, heading, length, depth, strength, branch=True):
    xs, ys, h = path(x, y, heading, length, 0.004, 0.012)
    n = len(xs)
    u = np.linspace(0, 1, n)
    ends = np.clip(np.minimum(u, 1 - u) * 6, 0, 1)
    open_ = np.interp(np.arange(n), np.linspace(0, n, max(3, n // 26)), rng.random(max(3, n // 26)))
    splat(surface, xs, ys, ends * strength * (0.15 + 0.85 * open_))
    # The plane leans to one side and drops away; how far is uneven, and so is how much light it catches.
    side = rng.choice([-1, 1])
    reach = depth * PX * (0.35 + 0.65 * np.interp(np.arange(n), np.linspace(0, n, max(3, n // 60)), rng.random(max(3, n // 60)))) * ends
    streak = np.interp(np.arange(n), np.linspace(0, n, max(3, n // 5)), rng.random(max(3, n // 5))) ** 1.6
    lean = h + side * (np.pi / 2 + rng.normal(0, 0.25))
    for s in np.arange(0, depth * PX, 0.7):
        fall = np.clip(1 - s / np.maximum(reach, 1), 0, 1) ** 1.7
        splat(curtain, xs + np.cos(lean) * s, ys + np.sin(lean) * s, 0.5 * strength * fall * (0.25 + streak))
    if branch:
        for _ in range(rng.integers(0, 4)):
            i = rng.integers(n // 6, n - 1)
            fracture(xs[i], ys[i], h[i] + rng.choice([-1, 1]) * rng.uniform(0.5, 1.3), length * rng.uniform(0.15, 0.4), depth * 0.6, strength * 0.7, False)


# Two families, near enough at right angles: ice breaks across the way it is pulled.
for i in range(15):
    family = 0.5 if i % 3 else 2.2
    fracture(rng.random() * N, rng.random() * N, family + rng.normal(0, 0.28), rng.uniform(0.7, 3.2), rng.uniform(0.05, 0.32), rng.uniform(0.35, 1.0))
# Short ones that never reach the top.
for _ in range(46):
    xs, ys, h = path(rng.random() * N, rng.random() * N, rng.random() * 6.3, rng.uniform(0.05, 0.3), 0.02, 0.02)
    lean = h[0] + 1.5
    for s in np.arange(0, rng.uniform(6, 34), 0.7):
        splat(curtain, xs + np.cos(lean) * s, ys + np.sin(lean) * s, np.full(len(xs), 0.35 * np.exp(-s / 9)) * np.sin(np.linspace(0, np.pi, len(xs))))

# Scratches: bundles of fine straight lines, from whatever slid over it.
for _ in range(34):
    a, x, y = rng.normal(0.9, 0.5), rng.random() * N, rng.random() * N
    for _ in range(rng.integers(1, 6)):
        xs, ys, _h = path(x + rng.normal(0, 14), y + rng.normal(0, 14), a + rng.normal(0, 0.03), rng.uniform(0.2, 1.5), 0.0006, 0)
        splat(surface, xs, ys, rng.uniform(0.08, 0.3) * np.sin(np.linspace(0, np.pi, len(xs))))
pits = noise(64, 2, seed=1)
surface = blur(surface, 1) * 1.1 + np.clip(pits - 0.72, 0, 1) * 1.6 * noise(5, 3, seed=2)

# Bubbles: rounds seen from above, most of them tiny, thick in some places and absent in others.
where = noise(5, 4, seed=3)
yy, xx = np.mgrid[-7:8, -7:8]
for _ in range(9000):
    x, y = rng.integers(0, N, 2)
    if where[y, x] < 0.5 + rng.random() * 0.22:
        continue
    r = min(6.5, 0.7 + rng.exponential(0.75))
    d = np.hypot(xx, yy)
    ring = np.clip(r + 0.5 - d, 0, 1) * (0.45 + 0.55 * np.clip(1 - np.abs(d - r * 0.8) / 1.4, 0, 1))
    iy, ix = (y + yy) % N, (x + xx) % N
    deep[iy, ix] = np.maximum(deep[iy, ix], ring * rng.uniform(0.4, 1))
milk = np.clip((noise(4, 6, 0.6, seed=4) - 0.42) * 2.6, 0, 1)
veins = np.clip(1 - np.abs(noise(3, 5, 0.6, (1, 3), seed=5) - 0.5) * 16, 0, 1) * noise(6, 3, seed=6)
deep = np.clip(deep * 0.75 + milk * 0.5 + veins * 0.25, 0, 1)
curtain = blur(np.clip(curtain, 0, 1.6), 1)

out = np.stack([np.clip(c, 0, 1) for c in (surface, curtain * 0.8, deep)], -1)
print("means", out.mean((0, 1)).round(3))
Image.fromarray((out * 255 + 0.5).astype("uint8")).save(sys.argv[1])
