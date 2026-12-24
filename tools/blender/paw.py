#!/usr/bin/env python3
"""
Model the kangaroo's forepaw and the arm behind it, and paint its picture.

    npm run assets:paw       # writes public/models/paw.glb and public/textures/kangaroo/paw.ktx2

A headset player sees their own hands forty centimetres away all game. This is a right hand; the client
mirrors it. Its frame is the hand's own (`HandRig.ts`): +Z towards the fingers, +Y out of the back,
+X the thumb's side, the palm at the origin, metres. The bones are `HandRig`'s, straight and open, and the
numbers under "bones" are copied from it: `HandRig.test.ts` holds the two together.

The picture is grey, as the pelt's is: hair, creases, pebbled pads and scratched claws. Vertex colours say
what a place is made of (red bare skin, green pad, blue claw); the coat's colour is the client's.
"""

import json
import os
import struct
import subprocess
import sys
import tempfile

import bpy
import numpy as np

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from pelt import CLIENT, F32, REPO, locks, near_line, noise, rasterise, smooth, spread, strands, unit, write_png  # noqa: E402, F401

SIZE = 1024
TRIANGLES = 1300

# ---- bones, as in HandRig.ts
WRIST = -0.055
ARM = 0.31
FINGERS = [
    (0.036, 0.045, (0.036, 0.026, 0.020), 0.0135),
    (0.012, 0.049, (0.041, 0.029, 0.022), 0.0140),
    (-0.012, 0.046, (0.038, 0.027, 0.021), 0.0135),
    (-0.035, 0.038, (0.030, 0.021, 0.018), 0.0125),
]
THUMB = ((0.034, -0.012, -0.018), (0.036, 0.031, 0.025), 0.0155, 0.75)
UPPER, FORE = 16, 17


def chains():
    """Each finger's joints, thumb first, and its radius."""
    at, lengths, r, splay = THUMB
    d = np.array([np.sin(splay), 0, np.cos(splay)])
    joints = [np.array(at, float)]
    for n in lengths:
        joints.append(joints[-1] + d * n)
    out = [(joints, r)]
    for x, z, lengths, r in FINGERS:
        joints = [np.array([x, 0, z], float)]
        for n in lengths:
            joints.append(joints[-1] + [0, 0, n])
        out.append((joints, r))
    return out


CHAINS = chains()


def capsule(p, a, b, ra, rb):
    d = b - a
    t = np.clip((p - a) @ d / (d @ d), 0, 1)
    return np.linalg.norm(p - a - t[:, None] * d, axis=1) - (ra + (rb - ra) * t), t


def ball(p, at, r):
    q = (p - at) / r
    k = np.linalg.norm(q, axis=1)
    return (k - 1) * np.min(r)


def join(a, b, k):
    h = np.clip(0.5 + 0.5 * (b - a) / k, 0, 1)
    return b + (a - b) * h - k * h * (1 - h)


# Under the hand: four pads behind the fingers, one at the thumb's root and the long one of the heel.
PADS = [
    ((0.034, -0.0145, 0.030), (0.013, 0.0085, 0.014)),
    ((0.011, -0.0155, 0.035), (0.0135, 0.0085, 0.014)),
    ((-0.013, -0.0155, 0.031), (0.0135, 0.0085, 0.014)),
    ((-0.034, -0.0135, 0.022), (0.012, 0.0085, 0.015)),
    ((0.024, -0.0165, -0.012), (0.017, 0.0095, 0.022)),
    ((-0.020, -0.0160, -0.018), (0.017, 0.0095, 0.024)),
]
for joints, r in CHAINS:
    d = unit(joints[3] - joints[2])
    PADS.append((tuple(joints[3] - d * 0.008 + [0, -r * 0.62, 0]), (r * 0.72, r * 0.62, 0.0125)))
    PADS.append((tuple((joints[1] + joints[2]) / 2 + [0, -r * 0.72, 0]), (r * 0.66, r * 0.5, 0.009)))

# How thick the arm is, from the shoulder to the wrist: half its width, half its depth.
ARM_Z = np.array([-0.700, -0.660, -0.56, -0.44, -0.365, -0.32, -0.26, -0.19, -0.12, -0.075, -0.040, 0.0])
ARM_X = np.array([0.020, 0.046, 0.053, 0.046, 0.040, 0.043, 0.0465, 0.040, 0.030, 0.0265, 0.034, 0.036])
ARM_Y = np.array([0.020, 0.048, 0.055, 0.047, 0.041, 0.041, 0.0400, 0.034, 0.025, 0.0205, 0.0165, 0.012])


def shape(p):
    """Signed distance to the skin, near enough."""
    z = p[:, 2]
    w, h = np.interp(z, ARM_Z, ARM_X), np.interp(z, ARM_Z, ARM_Y)
    # The muscle of a forearm sits to the outside and above.
    cx = -0.006 * np.exp(-(((z + 0.25) / 0.07) ** 2))
    k = np.hypot((p[:, 0] - cx) / w, p[:, 1] / h)
    d = np.maximum((k - 1) * np.minimum(w, h), np.maximum(z + 0.005, -0.690 - z))
    d = join(d, ball(p, np.array([0, 0.001, -0.004]), np.array([0.043, 0.0165, 0.050])), 0.026)
    for i, (joints, r) in enumerate(CHAINS):
        root = np.array([joints[0][0] * 0.45, -0.003, -0.035]) if i else np.array([0.014, -0.006, -0.040])
        d = join(d, capsule(p, root, joints[0], 0.011, r * 0.98)[0], 0.010)
        f = np.full(len(p), 9.0)
        for j in range(3):
            f = np.minimum(f, capsule(p, joints[j], joints[j + 1], r * (0.97 - 0.08 * j), r * (0.89 - 0.08 * j))[0])
            if j:
                f = join(f, ball(p, joints[j] + [0, 0.0012, 0], np.full(3, r * (1.0 - 0.07 * j))), 0.004)
        d = join(d, join(f, ball(p, joints[0] + [0, 0.004, 0], np.full(3, r * 1.02)), 0.006), 0.006)
    for at, r in PADS:
        d = join(d, ball(p, np.array(at), np.array(r)), 0.0035)
    # Tendons over the back, from the wrist to each knuckle.
    for joints, r in CHAINS[1:]:
        d = join(d, capsule(p, np.array([joints[0][0] * 0.3, 0.0125, -0.03]), joints[0] + [0, 0.0095, -0.004], 0.0022, 0.0032)[0], 0.006)
    return d


def gradient(p, e=0.0008):
    return unit(np.stack([shape(p + e * np.eye(3)[k]) - shape(p - e * np.eye(3)[k]) for k in range(3)], 1))


def nets(step):
    """The skin as a mesh of quads: one point in every cell it passes through."""
    lo, hi = np.array([-0.066, -0.066, -0.70]), np.array([0.112, 0.066, 0.156])
    n = np.ceil((hi - lo) / step).astype(int) + 1
    axes = [lo[k] + np.arange(n[k]) * step for k in range(3)]
    grid = np.stack(np.meshgrid(*axes, indexing="ij"), -1)
    v = np.concatenate([shape(s.reshape(-1, 3)).reshape(s.shape[:2]) for s in grid]).reshape(n)
    inside = v < 0
    total = np.zeros((*(n - 1), 3))
    count = np.zeros(n - 1)
    corners = [np.array([c & 1, c >> 1 & 1, c >> 2]) for c in range(8)]
    cut = lambda a, o: a[tuple(slice(o[k], o[k] + n[k] - 1) for k in range(3))]  # noqa: E731
    for a in range(8):
        for k in range(3):
            if corners[a][k]:
                continue
            oa, ob = corners[a], corners[a] + np.eye(3, dtype=int)[k]
            va, vb = cut(v, oa), cut(v, ob)
            on = (va < 0) != (vb < 0)
            t = np.where(on, va / np.where(on, va - vb, 1), 0)
            total += on[..., None] * (oa + t[..., None] * np.eye(3)[k])
            count += on
    used = count > 0
    ids = np.full(n - 1, -1)
    ids[used] = np.arange(used.sum())
    P = lo + (np.argwhere(used) + total[used] / count[used][:, None]) * step
    quads = []
    for k in range(3):
        u, w = (k + 1) % 3, (k + 2) % 3
        a = np.argwhere(np.diff(inside.astype(np.int8), axis=k) != 0)
        a = a[(a[:, u] > 0) & (a[:, w] > 0) & (a[:, u] < n[u] - 1) & (a[:, w] < n[w] - 1)]
        eu, ew = np.eye(3, dtype=int)[u], np.eye(3, dtype=int)[w]
        q = np.stack([ids[tuple((a - x).T)] for x in (0 * eu, eu, eu + ew, ew)], 1)
        out = inside[tuple(a.T)]
        q[~out] = q[~out][:, ::-1]
        quads.append(q)
    return P, np.concatenate(quads)


def squash(P, back=False):
    """The arm drawn shorter than it is while it is thinned and unwrapped: its triangles and its texels run long, as its hair does."""
    Q = np.array(P, float)
    z = Q[:, 2]
    at, k = -0.075, 0.34
    Q[:, 2] = np.where(z < at, at + (z - at) * (1 / k if back else k), z)
    return Q


def claw(joints, r, long):
    """A long curved claw, deeper than it is wide, out of the end of a finger."""
    d = unit(joints[3] - joints[2])
    side = np.cross([0, 1, 0], d)
    root = joints[3] + d * (r * 0.35) + [0, r * 0.18, 0]
    P, T, around, along = [], [], 7, 5
    for i in range(along):
        t = i / (along - 1)
        bend = 0.25 + 1.05 * t
        at = root + d * (long * np.sin(bend * t) / max(bend, 1e-6) if t else 0) - np.array([0, long * (1 - np.cos(bend * t)) * 0.75, 0])
        fat = (1 - t) ** 0.62
        up = unit(np.array([0, 1, 0]) * np.cos(bend * t) + d * np.sin(bend * t))
        for j in range(around):
            a = j / around * 2 * np.pi
            P.append(at + side * np.cos(a) * r * 0.40 * fat + up * np.sin(a) * r * 0.60 * fat)
    for i in range(along - 1):
        for j in range(around):
            a, b = i * around + j, i * around + (j + 1) % around
            T += [(a, b, b + around), (a, b + around, a + around)] if i < along - 2 else [(a, b, (along - 1) * around)]
    # One point at the end, and a spread of normals round it from the ring before.
    return np.array(P[: (along - 1) * around + 1]), np.array(T)


def segment(p, a, b):
    d = b - a
    t = np.clip((p - a) @ d / (d @ d), 0, 1)
    return np.linalg.norm(p - a - t[:, None] * d, axis=1)


def weigh(P):
    """Each point on the bone it is nearest, shared with the next one along near a joint."""
    n = len(P)
    D = np.full((n, 18), 9.0)
    D[:, 0] = segment(P, np.array([0, 0, WRIST]), np.array([0, 0, 0.02]))
    for i, (joints, _) in enumerate(CHAINS):
        D[:, 0] = np.minimum(D[:, 0], segment(P, np.array([0, 0, -0.03]), joints[0]))
        for j in range(3):
            D[:, 1 + i * 3 + j] = segment(P, joints[j], joints[j + 1] + ((joints[3] - joints[2]) * 2 if j == 2 else 0))
    D[:, FORE] = segment(P, np.array([0, 0, WRIST - ARM]), np.array([0, 0, WRIST]))
    D[:, UPPER] = segment(P, np.array([0, 0, WRIST - 2 * ARM - 0.05]), np.array([0, 0, WRIST - ARM]))
    main = D.argmin(1)
    beside = {0: [FORE] + [1 + 3 * i for i in range(5)], FORE: [0, UPPER], UPPER: [FORE]}
    for i in range(5):
        a = 1 + 3 * i
        beside |= {a: [0, a + 1], a + 1: [a, a + 2], a + 2: [a + 1]}
    W = np.zeros((n, 18))
    for v, m in enumerate(main):
        W[v, m] = 1
        for b in beside[m]:
            soft = 0.012 if {m, b} & {FORE, UPPER} else 0.0032
            W[v, b] = np.exp(-(D[v, b] - D[v, m]) / soft)
    W[W < 0.03] = 0
    I = np.argsort(-W, axis=1)[:, :4]
    V = np.take_along_axis(W, I, 1)
    return I, V / V.sum(1, keepdims=True)


def padness(p, n):
    """1 on a pad, 0 off it, with hair creeping raggedly over its edge."""
    best = np.full(len(p), 9.0)
    for at, r in PADS:
        best = np.minimum(best, np.linalg.norm((p - at) / np.array(r), axis=1))
    rough = (noise(p, 0.0016, 5) - 0.5) * 0.35 + (noise(p, 0.005, 6) - 0.5) * 0.25
    return smooth(best + rough, 1.22, 1.08) * smooth(n[:, 1], 0.45, 0.1)


def paint(p, n, horn, finger):
    """The picture, a value a point: 0.6 is the colour itself."""
    x, y, z = p.T
    pad = padness(p, n) * (1 - horn)
    under = smooth(n[:, 1], 0.05, -0.55) * smooth(z, -0.075, -0.045) * (1 - pad) * (1 - horn)
    lie = np.tile(np.array([0, -0.15, 1.0]), (len(p), 1)) + np.stack([noise(p, 0.03, 40 + k) - 0.5 for k in range(3)], 1) * 0.9
    lie[:, 0] += np.sign(x) * 0.25 * smooth(z, -0.05, 0.05)
    F = unit(lie - n * (lie * n).sum(1, keepdims=True)).astype(F32)
    B = np.cross(n, F).astype(F32)
    # Short and sleek on the hand, longer up the arm.
    long = smooth(z, -0.06, -0.2)
    out = np.zeros(len(p))
    for s, w, seed in ((0.34, 1 - long, 3), (0.62, long, 23)):
        on = np.nonzero(w > 0)[0]
        q, m, f, b = p[on].astype(F32), n[on].astype(F32), F[on], B[on]
        big, _ = locks(q, m, f, b, 0.0085 * s, 0.036 * s, 0.0040 * s, seed)
        small, tone = locks(q, m, f, b, 0.0040 * s, 0.021 * s, 0.0016 * s, seed + 1)
        out[on] += w[on] * (0.34 * big + 0.36 * small + 0.085 * strands(q, f, 0.0005, 0.010 * s, seed + 2) + 0.12 * (tone - 0.5) + 0.05)
    fur = ~((pad > 0.5) | (horn > 0.5))
    lo, mid, hi = np.percentile(out[fur], (2, 50, 98.5))
    hair = np.interp(out, (lo, mid, hi), (0.24, 0.6, 1.0))
    # Folds of skin over every joint, and veins that stand out under the hair.
    fold = np.zeros(len(p))
    bone = np.zeros(len(p))
    for i, (joints, r) in enumerate(CHAINS):
        d = unit(joints[3] - joints[2])
        for j in (1, 2):
            along = (p - joints[j]) @ d
            here = (finger == i) * smooth(np.abs(along), 0.010, 0.004)
            wave = along + (noise(p, 0.006, 70 + i) - 0.5) * 0.004
            fold = np.maximum(fold, here * smooth(np.abs((wave + 0.0085) % 0.0034 - 0.0017), 0.0007, 0.0001))
            bone = np.maximum(bone, here * smooth(n[:, 1], 0.5, 0.95))
    hair *= 1 - 0.35 * fold * (1 - long)
    hair *= 1 + 0.12 * bone
    vein = np.minimum(near_line(p[:, [0, 2]], (-0.018, 0.02), [(-0.012, -0.02), (-0.002, -0.05), (0.008, -0.12), (0.002, -0.22)]), near_line(p[:, [0, 2]], (0.02, 0.02), [(0.012, -0.015), (0.0, -0.05)]))
    vein += (noise(p, 0.01, 90) - 0.5) * 0.003
    hair *= 1 + 0.13 * smooth(vein, 0.0032, 0.0008) * smooth(n[:, 1], 0.3, 0.8)
    # The palm between the pads: bare, wrinkled, dark.
    wrinkle = near_line(np.stack([x + (noise(p, 0.012, 60) - 0.5) * 0.008, z], 1), (0.03, 0.012), [(0.0, 0.016), (-0.036, 0.006)])
    wrinkle = np.minimum(wrinkle, near_line(np.stack([x, z + (noise(p, 0.012, 61) - 0.5) * 0.008], 1), (0.004, 0.02), [(0.004, -0.01), (0.0, -0.04)]))
    skin = 0.40 + 0.12 * (noise(p, 0.0022, 62) - 0.5) + 0.06 * (noise(p, 0.009, 63) - 0.5)
    skin -= 0.2 * smooth(wrinkle, 0.0016, 0.0003)
    out = hair * (1 - 0.72 * under) + skin * 0.72 * under
    # Pads: pebbled leather, split by fine cracks, paler where they are worn.
    F2, B2 = unit(np.cross(n, [0.3, 0.2, 0.9])).astype(F32), unit(np.cross(n, [0.9, 0.2, -0.3])).astype(F32)
    pebble, _ = locks(p.astype(F32), n.astype(F32), F2, B2, 0.0013, 0.0017, 0.00105, 77)
    crack = np.abs(noise(p, 0.0055, 64) - 0.5) + np.abs(noise(p, 0.002, 65) - 0.5) * 0.3
    leather = 0.34 + 0.30 * pebble + 0.10 * (noise(p, 0.012, 66) - 0.4)
    leather *= 1 - 0.6 * smooth(crack, 0.05, 0.012)
    leather *= 0.78 + 0.16 * smooth(-n[:, 1], 0.75, 1.0)
    out = out * (1 - pad) + leather * pad
    # Horn: ridged along its length, scratched across it, worn pale at the point.
    nail = np.full(len(p), 0.5)
    for i, (joints, r) in enumerate(CHAINS):
        on = (horn > 0.5) & (finger == i)
        if not on.any():
            continue
        d = unit(joints[3] - joints[2])
        q = p[on] - joints[3]
        t = np.clip((q @ d) / 0.026, 0, 1)
        side = q @ np.cross([0, 1, 0], d)
        ridge = noise(np.stack([side / 0.0007, q[:, 1] / 0.0012, t * 2], 1), 1.0, 30 + i) - 0.5
        scratch = np.abs(noise(np.stack([(side + q[:, 1] * 0.7) / 0.006, t * 26, side * 0], 1), 1.0, 50 + i) - 0.5)
        v = 0.42 + 0.2 * ridge + 0.55 * t**2.2 + 0.22 * smooth(scratch, 0.035, 0.0) * noise(p[on], 0.004, 80)
        nail[on] = v * smooth(t, 0.0, 0.22) ** 0.6
    return np.clip(out * (1 - horn) + nail * horn, 0.03, 1), pad, under


def occluded(p, n):
    """How open a place is, from how soon the skin comes back along its normal."""
    lost = np.zeros(len(p))
    for k, d in enumerate((0.003, 0.007, 0.014, 0.026)):
        lost += np.clip(d - shape(p + n * d), 0, d) / d * 0.5**k
    return np.clip(1 - 0.62 * lost, 0.12, 1)


def lay_out(me):
    """Every piece at the size of what it covers, the two halves of the glove side by side and the claws in columns after them."""
    layer = me.uv_layers.active.uv
    uv = np.empty(len(me.loops) * 2)
    layer.foreach_get("vector", uv)
    uv = uv.reshape(-1, 3, 2)
    tri = np.array([[me.vertices[v].co for v in f.vertices] for f in me.polygons])
    real = np.linalg.norm(np.cross(tri[:, 1] - tri[:, 0], tri[:, 2] - tri[:, 0]), axis=1)
    a, b = uv[:, 1] - uv[:, 0], uv[:, 2] - uv[:, 0]
    flat = np.abs(a[:, 0] * b[:, 1] - a[:, 1] * b[:, 0])
    piece = {}
    seams = {tuple(sorted(e.vertices)) for e in me.edges if e.use_seam}
    owner = {}
    root = list(range(len(uv)))

    def top(i):
        while root[i] != i:
            i = root[i]
        return i

    for f in me.polygons:
        for e in f.edge_keys:
            if e in owner and tuple(sorted(e)) not in seams:
                root[top(f.index)] = top(owner[e])
            owner[e] = f.index
    for i in range(len(uv)):
        piece.setdefault(top(i), []).append(i)
    for faces in piece.values():
        span = np.ptp(uv[faces].reshape(-1, 2), 0).max()
        k = np.sqrt(real[faces].sum() / max(flat[faces].sum(), 1e-12))
        if span * k > 0.6 or flat[faces].sum() < span * span * 0.01:
            print("a flat piece of", len(faces))
            k = 0.002 / max(span, 1e-9)
        uv[faces] = (uv[faces] - uv[faces].reshape(-1, 2).mean(0)) * k
    gap, x, y, wide = 0.004, 0.004, 0.004, 0.0
    box = lambda f: np.ptp(uv[f].reshape(-1, 2), 0)  # noqa: E731
    order = sorted(piece.values(), key=lambda f: -box(f)[1])
    tall = box(order[0])[1] + 2 * gap
    for faces in order:
        w, h = box(faces)
        if y + h + gap > tall:
            x, y, wide = x + wide + gap, gap, 0.0
        uv[faces] += [x, y] - uv[faces].reshape(-1, 2).min(0)
        y, wide = y + h + gap, max(wide, w)
    whole = max(tall, x + wide + gap)
    print(f"the glove is {tall:.2f} by {x + wide:.2f}")
    layer.foreach_set("vector", (uv / whole).reshape(-1))


def blender(P, faces, triangles=None, unwrap=False):
    me = bpy.data.meshes.new("paw")
    me.from_pydata(P.tolist(), [], faces.tolist())
    ob = bpy.data.objects.new("paw", me)
    bpy.context.scene.collection.objects.link(ob)
    bpy.context.view_layer.objects.active = ob
    ob.select_set(True)
    if triangles:
        mod = ob.modifiers.new("thin", "DECIMATE")
        mod.ratio = triangles / (len(faces) * 2)
        mod.use_collapse_triangulate = True
        bpy.ops.object.modifier_apply(modifier="thin")
    uv = None
    if unwrap:
        bpy.ops.object.mode_set(mode="EDIT")
        bpy.ops.mesh.select_all(action="SELECT")
        # Cut like a glove: the back in one piece and the palm in another, claws and all.
        bpy.ops.object.mode_set(mode="OBJECT")
        back = np.array([f.normal.y > 0 for f in me.polygons])
        edges = {}
        for f in me.polygons:
            for e in f.edge_keys:
                edges.setdefault(e, []).append(f.index)
        for _ in range(4):  # no stray face of one side in the middle of the other
            votes = back * 1.0
            for pair in edges.values():
                if len(pair) == 2:
                    votes[pair[0]] += back[pair[1]]
                    votes[pair[1]] += back[pair[0]]
            back = votes >= 2
        for e in me.edges:
            f = edges[tuple(sorted(e.vertices))]
            e.use_seam = len(f) != 2 or bool(back[f[0]] != back[f[1]])
        bpy.ops.object.mode_set(mode="EDIT")
        bpy.ops.mesh.select_all(action="SELECT")
        bpy.ops.uv.unwrap(method="ANGLE_BASED", margin=0.0)
        bpy.ops.object.mode_set(mode="OBJECT")
        lay_out(me)
        uv = np.empty(len(me.loops) * 2)
        me.uv_layers.active.uv.foreach_get("vector", uv)
        uv = uv.reshape(-1, 3, 2)
    points = np.empty(len(me.vertices) * 3)
    me.vertices.foreach_get("co", points)
    tris = np.array([tuple(f.vertices) for f in me.polygons])
    bpy.data.objects.remove(ob)
    return points.reshape(-1, 3), tris, uv


def write_glb(path, attributes, index):
    kinds = {np.dtype(np.float32): 5126, np.dtype(np.uint8): 5121, np.dtype(np.uint16): 5123}
    blob, views, accessors, names = b"", [], [], {}
    for name, a in [*attributes.items(), ("", index)]:
        blob += b"\0" * (-len(blob) % 4)
        views.append({"buffer": 0, "byteOffset": len(blob), "byteLength": a.nbytes, "target": 34962 if name else 34963})
        accessor = {"bufferView": len(views) - 1, "componentType": kinds[a.dtype], "count": a.shape[0] if name else a.size, "type": {2: "VEC2", 3: "VEC3", 4: "VEC4"}[a.shape[1]] if name else "SCALAR"}
        if name == "POSITION":
            accessor |= {"min": a.min(0).tolist(), "max": a.max(0).tolist()}
        if name == "COLOR_0":
            accessor["normalized"] = True
        accessors.append(accessor)
        if name:
            names[name] = len(accessors) - 1
        blob += a.tobytes()
    blob += b"\0" * (-len(blob) % 4)
    doc = {"asset": {"version": "2.0", "generator": "paw.py"}, "scene": 0, "scenes": [{"nodes": [0]}], "nodes": [{"mesh": 0, "name": "paw"}]}
    doc |= {"meshes": [{"primitives": [{"attributes": names, "indices": len(accessors) - 1}]}], "accessors": accessors, "bufferViews": views, "buffers": [{"byteLength": len(blob)}]}
    text = json.dumps(doc, separators=(",", ":")).encode()
    text += b" " * (-len(text) % 4)
    with open(path, "wb") as fh:
        fh.write(struct.pack("<4sII", b"glTF", 2, 28 + len(text) + len(blob)) + struct.pack("<I4s", len(text), b"JSON") + text + struct.pack("<I4s", len(blob), b"BIN\0") + blob)


def main():
    P, quads = nets(0.0021)
    P, T, _ = blender(squash(P), quads, TRIANGLES)
    P = squash(P, back=True)
    # Thinning cuts corners: back onto the skin.
    for _ in range(3):
        P -= gradient(P) * shape(P)[:, None]
    N = gradient(P)
    horn = np.zeros(len(P))
    for (joints, r), long in zip(CHAINS, (0.021, 0.027, 0.029, 0.028, 0.024)):
        p, t = claw(joints, r, long)
        face = np.cross(p[t[:, 1]] - p[t[:, 0]], p[t[:, 2]] - p[t[:, 0]])
        m = np.zeros_like(p)
        for k in range(3):
            np.add.at(m, t[:, k], face)
        middle = np.concatenate([p[:-1].reshape(-1, 7, 3).mean(1).repeat(7, 0), p[-8:-1].mean(0)[None]])
        if ((p - middle) * m).sum() < 0:
            t, m = t[:, ::-1], -m
        T = np.concatenate([T, t + len(P)])
        P, N, horn = np.concatenate([P, p]), np.concatenate([N, unit(m)]), np.concatenate([horn, np.ones(len(p))])
    _, T2, uv = blender(squash(P), T, unwrap=True)
    assert (T2 == T).all()
    I, W = weigh(P)
    for i in range(5):
        a = len(P) - 29 * (5 - i)
        I[a : a + 29], W[a : a + 29] = [3 + i * 3, 0, 0, 0], [1, 0, 0, 0]
    # A vertex a side of every cut in the picture.
    corner = np.concatenate([T.reshape(-1, 1), np.round(uv.reshape(-1, 2) * 8192)], 1)
    _, first, index = np.unique(corner, axis=0, return_index=True, return_inverse=True)
    from_, U = T.reshape(-1)[first], uv.reshape(-1, 2)[first].astype(F32)
    U[:, 1] = 1 - U[:, 1]
    P, N, I, W, horn = P[from_], N[from_], I[from_], W[from_], horn[from_]
    T = index.reshape(-1, 3)

    at, normal, hit = rasterise(P.astype(F32), N.astype(F32), U, T, SIZE)
    mark, _, _ = rasterise(np.repeat(horn[:, None], 3, 1).astype(F32), N.astype(F32), U, T, SIZE)
    p, n, h = at[hit].astype(float), unit(normal[hit].astype(float)), (mark[hit][:, 0] > 0.5).astype(float)
    # Off the flat triangles and onto the round skin, so nothing painted is faceted.
    skin = h < 0.5
    g = gradient(p[skin])
    p[skin] -= g * shape(p[skin])[:, None]
    n[skin] = g

    def finger_of(q):
        D = np.stack([np.minimum.reduce([segment(q, j[k], j[k + 1]) for k in range(3)]) for j, _ in CHAINS], 1)
        return D.argmin(1)

    value, _, _ = paint(p, n, h, finger_of(p))
    open_ = occluded(p, n)
    value *= np.where(skin, 0.35 + 0.65 * open_, 0.9)
    picture = np.zeros((SIZE, SIZE), F32)
    picture[hit] = value
    picture = spread(picture, hit, 8)

    pad = padness(P, N) * (1 - horn)
    bare = smooth(N[:, 1], 0.05, -0.55) * smooth(P[:, 2], -0.075, -0.045) * (1 - pad) * (1 - horn)
    colour = np.zeros((len(P), 4), np.uint8)
    colour[:, :3] = np.round(np.stack([bare, pad, horn], 1) * 255)
    colour[:, 3] = 255
    model = os.path.join(CLIENT, "models", "paw.glb")
    write_glb(
        model,
        {"POSITION": P.astype(F32), "NORMAL": N.astype(F32), "TEXCOORD_0": U, "COLOR_0": colour, "JOINTS_0": I.astype(np.uint8), "WEIGHTS_0": W.astype(F32)},
        T.astype(np.uint16),
    )
    print(f"{len(T)} triangles, {len(P)} vertices, {os.path.getsize(model) / 1024:.0f} KB, {hit.mean():.0%} of the picture used")
    out = os.path.join(CLIENT, "textures", "kangaroo", "paw.ktx2")
    os.makedirs(os.path.dirname(out), exist_ok=True)
    with tempfile.TemporaryDirectory() as tmp:
        png = sys.argv[1] if len(sys.argv) > 1 else os.path.join(tmp, "paw.png")
        write_png(png, picture)
        subprocess.run(["node", os.path.join(REPO, "scripts", "scan.mjs"), png, out, "--kind", "data", "--quality", "200"], check=True)


if __name__ == "__main__":
    main()
