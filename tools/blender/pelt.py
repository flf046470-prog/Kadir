#!/usr/bin/env python3
"""
Paint the kangaroo's pelt: one grey picture, laid over the model by the UVs `characters.py` cut for it.

    npm run assets:pelt      # after assets:build; writes public/textures/kangaroo/pelt.ktx2

It holds how high the hair stands, which is also how light or dark it is: locks lying over one another
down the body like shingles, strands inside them, the shade where two parts meet, and the marks every
kangaroo has whatever its colour: lips, nostrils, lash line, whisker spots. The coat's colour comes from
`hides.ts`. Every hair is worked out from where it is on the body, not from where it is in the picture,
so the fur runs on across the cuts.

Distances are metres in the model's own frame: +Y up, +Z forwards, feet at 0.
"""

import argparse
import json
import os
import struct
import subprocess
import sys
import tempfile

import numpy as np

HERE = os.path.dirname(os.path.abspath(__file__))
REPO = os.path.abspath(os.path.join(HERE, "..", ".."))
CLIENT = os.path.join(REPO, "packages", "client", "public")
F32 = np.float32


def read_glb(path):
    """Positions, normals, UVs and triangles of every primitive, as one mesh."""
    with open(path, "rb") as fh:
        raw = fh.read()
    size = struct.unpack_from("<I", raw, 12)[0]
    doc = json.loads(raw[20 : 20 + size])
    blob = raw[20 + size + 8 :]
    kinds = {5121: np.uint8, 5123: np.uint16, 5125: np.uint32, 5126: np.float32}
    wide = {"SCALAR": 1, "VEC2": 2, "VEC3": 3, "VEC4": 4}

    def get(i):
        a = doc["accessors"][i]
        v = doc["bufferViews"][a["bufferView"]]
        at = v.get("byteOffset", 0) + a.get("byteOffset", 0)
        return np.frombuffer(blob, kinds[a["componentType"]], a["count"] * wide[a["type"]], at).reshape(-1, wide[a["type"]])

    P, N, U, T, n = [], [], [], [], 0
    for mesh in doc["meshes"]:
        for prim in mesh["primitives"]:
            at = prim["attributes"]
            P.append(get(at["POSITION"]))
            N.append(get(at["NORMAL"]))
            U.append(get(at["TEXCOORD_0"]))
            T.append(get(prim["indices"]).reshape(-1, 3).astype(np.int64) + n)
            n += len(P[-1])
    return tuple(np.concatenate(x) for x in (P, N, U, T))


def smooth(x, a, b):
    t = np.clip((x - a) / (b - a), 0, 1)
    return t * t * (3 - 2 * t)


def unit(v):
    return v / np.maximum(np.linalg.norm(v, axis=-1, keepdims=True), 1e-9)


def hashed(ix, iy, iz, seed):
    """Three numbers 0..1 for a cell of a grid."""
    h = (ix.astype(np.int64) * 73856093) ^ (iy.astype(np.int64) * 19349663) ^ (iz.astype(np.int64) * 83492791) ^ (seed * 2654435761)
    h = (h ^ (h >> 13)) * 1274126177 & 0xFFFFFFFF
    h = (h ^ (h >> 16)) * 2246822519 & 0xFFFFFFFF
    h ^= h >> 13
    return (h & 1023).astype(F32) / 1023, (h >> 10 & 1023).astype(F32) / 1023, (h >> 20 & 1023).astype(F32) / 1023


def noise(P, size, seed):
    """Smooth value noise, 0..1."""
    q = P / size
    b = np.floor(q)
    f = (q - b).astype(F32)
    f = f * f * (3 - 2 * f)
    out = np.zeros(len(P), F32)
    for c in range(8):
        o = (c & 1, c >> 1 & 1, c >> 2)
        w = np.ones(len(P), F32)
        for k in range(3):
            w *= f[:, k] if o[k] else 1 - f[:, k]
        out += w * hashed(b[:, 0] + o[0], b[:, 1] + o[1], b[:, 2] + o[2], seed)[0]
    return out


def locks(P, N, F, B, cell, length, width, seed):
    """
    Locks of hair, each wide at the root and ending in a point that lies over the roots of the next.
    How high the top one stands, 0..1, and a number of its own.
    """
    best = np.full(len(P), -1.0, F32)
    own = np.zeros(len(P), F32)
    base = np.floor((P - F * length * 0.42) / cell)
    reach = (-1, 0, 1)
    for ox in reach:
        for oy in reach:
            for oz in reach:
                c = base + (ox, oy, oz)
                a, b, d = hashed(c[:, 0], c[:, 1], c[:, 2], seed)
                rel = P - (c + np.stack([a, b, d], 1)) * cell
                over = np.abs((rel * N).sum(1))
                long = length * (0.65 + 0.7 * d)
                t = (rel * F).sum(1) / long
                # Each leans its own way and curls a little as it goes.
                v = (rel * B).sum(1) - (a - 0.5) * 0.7 * t * long - (b - 0.5) * 0.35 * t * t * long
                half = width * (0.75 + 0.5 * b) * np.sqrt(np.clip(1 - np.clip(t, 0, 1) ** 1.6, 0, 1)) * smooth(t, -0.12, 0.1)
                edge = 1 - (v / np.maximum(half, 1e-5)) ** 2
                h = (0.34 + 0.56 * np.clip(t, 0, 1)) * (0.62 + 0.38 * np.clip(edge, 0, 1)) + 0.12 * a
                on = (edge > 0) & (t > -0.12) & (t < 1) & (over < cell * 0.62) & (h > best)
                best[on] = h[on]
                own[on] = b[on]
    best[best < 0] = 0.3
    return best, own


def strands(P, F, size, length, seed):
    """Single hairs: grain smeared along the way they lie. Mean 0, spread 1."""
    steps = 17
    out = np.zeros(len(P), F32)
    for k in range(steps):
        q = np.floor((P + F * ((k / (steps - 1) - 0.5) * length)) / size)
        out += hashed(q[:, 0], q[:, 1], q[:, 2], seed)[0]
    return (out - out.mean()) / out.std()


# Where things are on the head.
NOSE = np.array([0, 1.455, 0.665], F32)
EYE = np.array([0.058, 1.53, 0.53], F32)
EARS = 1.605


def parts(P):
    """How much of the face, an ear, an arm, the tail and a leg a point is; the rest is body."""
    x, y, z = np.abs(P[:, 0]), P[:, 1], P[:, 2]
    ear = smooth(y, 1.595, 1.625) * smooth(z, 0.5, 0.47)
    face = smooth(y, 1.29, 1.36) * smooth(z, 0.25, 0.34) * (1 - ear)
    arm = smooth(z, 0.245, 0.3) * smooth(y, 1.17, 1.1) * smooth(y, 0.72, 0.78) * smooth(x, 0.03, 0.05) * (1 - face)
    low = smooth(y, 0.58, 0.48)
    leg = low * np.maximum(smooth(z, -0.15, -0.11), smooth(x, 0.1, 0.12))
    return face, ear, arm, low - leg, leg


def lie(P, N):
    """Which way the hair lies: from the nose back, up the ears, down the arms, back along the rest."""
    face, ear, arm, tail, leg = parts(P)
    side = np.sign(P[:, 0])
    body = np.tile(np.array([0, -0.6, -0.8], F32), (len(P), 1))
    from_nose = unit(P - NOSE)
    from_nose[:, 1] -= 0.35 * smooth(P[:, 1], 1.5, 1.42)
    up = np.stack([side * 0.3, np.ones(len(P)), np.full(len(P), -0.1)], 1)
    down = np.stack([-0.18 * side, np.full(len(P), -0.93), np.full(len(P), 0.3)], 1)
    ground = smooth(P[:, 1], 0.24, 0.06)
    along = np.stack([np.zeros(len(P)), ground - 1.1, -0.1 - ground], 1)
    # Whorls: no animal is combed.
    sway = np.stack([noise(P, 0.09, 40 + k) - 0.5 for k in range(3)], 1)
    v = unit(body) * (1 - np.clip(face + ear + arm + tail + leg, 0, 1))[:, None]
    for w, d in ((face, from_nose), (ear, up), (arm, down), (tail, along), (leg, np.array([[0, -1, 0]], F32))):
        v = v + unit(d) * w[:, None]
    v = unit(v) + sway * (0.75 - 0.45 * (face + ear))[:, None]
    v -= N * (v * N).sum(1, keepdims=True)
    return unit(v).astype(F32)


def near_line(points, a, b):
    """Distance from points (n, 2) to a run of segments."""
    best = np.full(len(points), 9.0, F32)
    line = np.array([a] + list(b), F32)
    for p, q in zip(line[:-1], line[1:]):
        d = q - p
        t = np.clip(((points - p) @ d) / (d @ d), 0, 1)
        best = np.minimum(best, np.linalg.norm(points - p - t[:, None] * d, axis=1))
    return best


def marks(P, N):
    """What every kangaroo's face has: how dark (0..1), and how much of it is bare skin."""
    x, y, z = np.abs(P[:, 0]), P[:, 1], P[:, 2]
    yz = np.stack([y, z], 1)
    face, ear, *_ = parts(P)
    rough = noise(P, 0.004, 61) - 0.5
    broad = noise(P, 0.011, 62) - 0.5
    dark = np.zeros(len(P), F32)

    def ink(amount):
        np.maximum(dark, amount * np.maximum(face, ear), out=dark)

    pad = np.sqrt((x / 0.034) ** 2 + ((y - 1.452) / 0.025) ** 2 + ((z - 0.668) / 0.034) ** 2) + rough * 0.22 + broad * 0.18
    bare = smooth(pad, 1.0, 0.86) * face
    ink(bare * 0.72)
    nostril = np.sqrt(((x - 0.027) / 0.015) ** 2 + ((y - 1.4405) / 0.0065) ** 2 + ((z - 0.65) / 0.022) ** 2)
    ink(smooth(nostril, 1.15, 0.7))
    # The split from the nose to the lip, and the lips running back to a corner under the cheek.
    ink(smooth(np.hypot(x, 0), 0.0028, 0.0008) * smooth(y, 1.40, 1.405) * smooth(y, 1.445, 1.435) * smooth(z, 0.63, 0.64) * 0.95)
    lip = near_line(yz, (1.4005, 0.668), [(1.4, 0.645), (1.4, 0.625), (1.402, 0.605), (1.407, 0.588)]) + rough * 0.0015
    ink(smooth(lip, 0.0026, 0.0008) * 0.85 * smooth(z, 0.585, 0.62))
    ink(smooth(lip, 0.012, 0.002) * 0.4)
    # A black smudge behind the nostril, and rows of dark spots the whiskers grow from.
    smudge = near_line(yz, (1.437, 0.643), [(1.424, 0.632), (1.411, 0.622)]) + rough * 0.006 + broad * 0.006
    ink(smooth(smudge, 0.0085, 0.001) * 0.6 * smooth(x, 0.015, 0.022))
    for row in range(4):
        for k in range(6):
            at = (1.4105 + row * 0.0072 + k * 0.0011, 0.612 + k * 0.0064 - row * 0.002 + (row % 2) * 0.003)
            ink(smooth(np.hypot(y - at[0], z - at[1]) + rough * 0.0012, 0.0022, 0.001) * 0.45 * smooth(x, 0.012, 0.018))
    # Skin round the eye, a tear line towards the nose and a crease behind.
    eye = np.sqrt((x - EYE[0]) ** 2 * 0.25 + (y - EYE[1]) ** 2 * 1.35 + (z - EYE[2]) ** 2)
    ink(smooth(eye + rough * 0.003, 0.0265, 0.0185) * 0.9)
    ink(smooth(eye, 0.042, 0.022) * 0.22)
    ink(smooth(near_line(yz, (1.525, 0.55), [(1.514, 0.565), (1.503, 0.572)]) + rough * 0.003, 0.006, 0.001) * 0.75)
    ink(smooth(near_line(yz, (1.534, 0.51), [(1.531, 0.492)]) + rough * 0.002, 0.004, 0.001) * 0.6)
    # The gland on the cheek, and the dark parting up the forehead.
    ink(smooth(np.hypot(y - 1.468, z - 0.462) + rough * 0.002, 0.0055, 0.0025) * 0.8 * smooth(x, 0.03, 0.04))
    ink(smooth(x + rough * 0.004, 0.0055, 0.001) * smooth(y, 1.535, 1.56) * smooth(z, 0.42, 0.46) * 0.38)
    # Veins in the scoop of an ear, three from the root out to the edge.
    inside = ear * smooth(N[:, 2] + N[:, 0] * np.sign(P[:, 0]) * 0.5, 0.15, 0.5)
    up = y - EARS
    for lean, bend in ((-0.1, 0.0), (0.22, 0.6), (0.42, 1.4)):
        vein = np.abs(x - 0.075 - up * lean - up * up * bend - 0.004 * np.sin(up * 60 + lean * 20))
        ink(inside * smooth(vein, 0.0028, 0.0006) * 0.28)
    return dark, bare, inside


def hair(P, N):
    """How high the hair stands, 0..1, at every point."""
    face, ear, arm, tail, leg = parts(P)
    muzzle = face * smooth(P[:, 2], 0.5, 0.58)
    long = 1 - 0.5 * face - 0.25 * muzzle - 0.62 * ear - 0.45 * arm - 0.35 * leg - 0.25 * tail
    F = lie(P, N)
    B = np.cross(N, F).astype(F32)
    sizes = (0.3, 0.55, 1.0)
    out = np.zeros(len(P), F32)
    for i, s in enumerate(sizes):
        # Each size where it belongs, one run into the next.
        lo = sizes[i - 1] if i else 0
        hi = sizes[i + 1] if i + 1 < len(sizes) else 9
        w = np.where(long <= s, np.clip((long - lo) / (s - lo), 0, 1) if i else 1.0, np.clip((hi - long) / (hi - s), 0, 1) if hi < 9 else 1.0)
        on = np.nonzero(w > 0)[0]
        p, n, f, b = P[on], N[on], F[on], B[on]
        big, _ = locks(p, n, f, b, 0.0085 * s, 0.036 * s, 0.0040 * s, 3 + i)
        small, tone = locks(p, n, f, b, 0.0040 * s, 0.021 * s, 0.0016 * s, 13 + i)
        single = strands(p, f, 0.0008, 0.016 * max(s, 0.5), 23 + i)
        out[on] += w[on] * (0.36 * big + 0.36 * small + 0.075 * single + 0.12 * (tone - 0.5) + 0.05)
    return out


def rasterise(P, N, U, T, size):
    """The point of the body under every texel, or nothing."""
    at = np.zeros((size, size, 3), F32)
    normal = np.zeros((size, size, 3), F32)
    hit = np.zeros((size, size), bool)
    for tri in T:
        q = U[tri] * size - 0.5
        lo = np.maximum(np.floor(q.min(0) - 1).astype(int), 0)
        hi = np.minimum(np.ceil(q.max(0) + 1).astype(int), size - 1)
        xs, ys = np.meshgrid(np.arange(lo[0], hi[0] + 1), np.arange(lo[1], hi[1] + 1))
        a, b, c = q
        area = (b[0] - a[0]) * (c[1] - a[1]) - (c[0] - a[0]) * (b[1] - a[1])
        if abs(area) < 1e-9 or xs.size == 0:
            continue
        wb = ((xs - a[0]) * (c[1] - a[1]) - (c[0] - a[0]) * (ys - a[1])) / area
        wc = ((b[0] - a[0]) * (ys - a[1]) - (xs - a[0]) * (b[1] - a[1])) / area
        wa = 1 - wb - wc
        # A texel past the edge too, so the picture runs on under it.
        slack = 0.75 / np.sqrt(abs(area))
        on = (wa >= -slack) & (wb >= -slack) & (wc >= -slack)
        inside = (wa >= 0) & (wb >= 0) & (wc >= 0)
        on &= inside | ~hit[ys, xs]
        w = np.stack([wa[on], wb[on], wc[on]], 1).astype(F32)
        at[ys[on], xs[on]] = w @ P[tri]
        normal[ys[on], xs[on]] = w @ N[tri]
        hit[ys[on], xs[on]] = True
    return at, normal, hit


def doubled(U, T, size):
    """Texels two parts of the body share: an arm's cut folds over itself, and its shade is only one side's."""
    count = np.zeros((size, size), np.uint8)
    for tri in T:
        q = U[tri] * size - 0.5
        lo, hi = np.maximum(np.floor(q.min(0)).astype(int), 0), np.minimum(np.ceil(q.max(0)).astype(int), size - 1)
        xs, ys = np.meshgrid(np.arange(lo[0], hi[0] + 1), np.arange(lo[1], hi[1] + 1))
        a, b, c = q
        area = (b[0] - a[0]) * (c[1] - a[1]) - (c[0] - a[0]) * (b[1] - a[1])
        if abs(area) < 1e-9 or xs.size == 0:
            continue
        wb = ((xs - a[0]) * (c[1] - a[1]) - (c[0] - a[0]) * (ys - a[1])) / area
        wc = ((b[0] - a[0]) * (ys - a[1]) - (xs - a[0]) * (b[1] - a[1])) / area
        on = (wb > 0.02) & (wc > 0.02) & (wb + wc < 0.98)
        count[ys[on], xs[on]] += 1
    return count > 1


def spread(picture, hit, texels):
    """Run the picture on past every cut, or a smaller mip mixes the background into the edge."""
    hit = hit.copy()
    for _ in range(texels):
        total = np.zeros_like(picture)
        count = np.zeros_like(picture)
        for dy, dx in ((0, 1), (1, 0), (0, -1), (-1, 0)):
            h = np.roll(hit, (dy, dx), (0, 1))
            total += np.roll(picture, (dy, dx), (0, 1)) * h
            count += h
        new = ~hit & (count > 0)
        picture[new] = total[new] / count[new]
        hit |= new
    picture[~hit] = picture[hit].mean()
    return picture


def occlusion(path, size):
    """How much of the sky each point sees, from Blender."""
    import bpy

    bpy.ops.wm.read_factory_settings(use_empty=True)
    bpy.ops.import_scene.gltf(filepath=path)
    # Legs are not drawn, and neither is their shade.
    ob = next(o for o in bpy.data.objects if o.type == "MESH" and o.find_armature())
    for o in bpy.data.objects:
        if o.type == "MESH" and o is not ob:
            o.hide_render = True
    image = bpy.data.images.new("ao", size, size, float_buffer=True)
    for slot in ob.material_slots:
        tree = slot.material.node_tree
        node = tree.nodes.new("ShaderNodeTexImage")
        node.image = image
        tree.nodes.active = node
    scene = bpy.context.scene
    scene.render.engine = "CYCLES"
    scene.cycles.samples = 48
    world = bpy.data.worlds.new("w")
    scene.world = world
    world.light_settings.distance = 0.22
    bpy.ops.object.select_all(action="DESELECT")
    ob.select_set(True)
    bpy.context.view_layer.objects.active = ob
    bpy.ops.object.bake(type="AO", margin=6)
    out = np.empty(size * size * 4, F32)
    image.pixels.foreach_get(out)
    return out.reshape(size, size, 4)[:, :, 0]


def write_png(path, grey):
    import zlib

    rows = (np.clip(grey, 0, 1) * 255 + 0.5).astype(np.uint8)
    h, w = rows.shape
    raw = b"".join(b"\0" + r.tobytes() for r in rows)
    chunk = lambda k, d: struct.pack(">I", len(d)) + k + d + struct.pack(">I", zlib.crc32(k + d))  # noqa: E731
    with open(path, "wb") as fh:
        fh.write(b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", struct.pack(">IIBBBBB", w, h, 8, 0, 0, 0, 0)) + chunk(b"IDAT", zlib.compress(raw, 6)) + chunk(b"IEND", b""))


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--model", default=os.path.join(CLIENT, "models", "kangaroo.glb"))
    ap.add_argument("--out", default=os.path.join(CLIENT, "textures", "kangaroo", "pelt.ktx2"))
    ap.add_argument("--size", type=int, default=2048)
    ap.add_argument("--png", default=None, help="keep the picture here as well")
    args = ap.parse_args()

    P, N, U, T = read_glb(args.model)
    at, normal, hit = rasterise(P, N, U, T, args.size)
    # glTF counts a picture's rows from the top, and so does `U` here; Blender counts from the bottom.
    ao = np.repeat(np.repeat(occlusion(args.model, args.size // 2)[::-1], 2, 0), 2, 1)
    ao[doubled(U, T, args.size)] = 0.9
    p, n = at[hit], unit(normal[hit]).astype(F32)
    print(f"{hit.mean():.0%} of the picture is skin")

    h = hair(p, n)
    dark, bare, inside = marks(p, n)
    # Bare skin is pebbled, not haired; the scoop of an ear has little.
    pebble, _ = locks(p, n, unit(np.cross(n, [0.3, 0.9, 0.2])).astype(F32), unit(np.cross(n, [0.9, -0.2, 0.3])).astype(F32), 0.0021, 0.0028, 0.0017, 77)
    h = h * (1 - bare) + (0.4 + 0.25 * pebble) * bare
    h = h * (1 - 0.6 * inside) + 0.62 * 0.6 * inside
    broad = noise(p, 0.05, 81) * 0.6 + noise(p, 0.018, 82) * 0.4
    # Most of a coat is in the middle: only the gaps between locks are dark, and only their tips catch the light.
    low, mid, high = np.percentile(h, (2, 50, 98.5))
    shade = np.interp(h, (low, mid, high), (0.24, 0.6, 1.0))
    shade = shade * (0.84 + 0.32 * broad)
    shade *= 0.35 + 0.65 * np.clip(ao[hit], 0, 1) ** 1.3
    shade *= 1 - 0.93 * dark
    print(f"mean {shade.mean():.3f}, spread {shade.std():.3f}")
    picture = np.zeros((args.size, args.size), F32)
    picture[hit] = shade
    picture = spread(picture, hit, 12)
    os.makedirs(os.path.dirname(args.out), exist_ok=True)
    with tempfile.TemporaryDirectory() as tmp:
        png = args.png or os.path.join(tmp, "pelt.png")
        write_png(png, picture)
        subprocess.run(["node", os.path.join(REPO, "scripts", "scan.mjs"), png, args.out, "--kind", "data", "--quality", "200"], check=True)
    print(f"{os.path.getsize(args.out) / 1024:.0f} KB")


if __name__ == "__main__":
    sys.exit(main())
