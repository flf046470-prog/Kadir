#!/usr/bin/env python3
"""
Build the serac towers: the ice pillars of `glacier-world`'s serac field.

    npm run assets:serac

Output goes to `packages/client/public/models/props/serac-{1,2,3}.glb`. Each tower on the map is a
yawed box collider marked `drawAs: 'serac'`, and the renderer draws it as one of these stretched to
fill that box (`fillUnitCube`), so the ice a player sees is the ice they collide with.

Why a script rather than a sculpt: the towers come in sixteen proportions (1.6–3.4 m half-widths,
5–16 m tall), and a model that is stretched to each of them has to look right at every one of
those aspect ratios. A sculpt has detail at one scale; a column of rings with vertical fractures
carved into it reads as ice at any stretch, because everything about it runs up the tower.

The rules that keep it honest to the collider:

  * **Carved inwards, never out.** Every vertex lies inside the unit footprint, and on each side at
    least one fracture ridge is left uncarved, so the bounding box is the whole box and
    `fillUnitCube` maps it exactly onto the collider. A model that bulged out of its box would be
    ice you can see and walk into.
  * **The top is the box's top.** Players stand on these; the cap is flat at the top, inset only by
    a chamfer round its broken lip.
  * **Faceted.** Exported without normals and drawn flat-shaded, because glacial ice breaks along
    planes; smooth normals made the first version look like wax.
"""

import argparse
import math
import os
import random
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)

import bpy  # noqa: E402
import bmesh  # noqa: E402  (after bpy, which puts it on the path)

import lib  # noqa: E402  (path set above)
from lib import export_glb, triangle_count  # noqa: E402

REPO = os.path.abspath(os.path.join(HERE, "..", ".."))
DEFAULT_OUT = os.path.join(REPO, "packages", "client", "public", "models", "props")

VARIANTS = 3
# Points round each ring.
COLUMNS = 24
# How many beds of old snow a tower is made of: each breaks off along its own line, so the next one
# stands a little in or out of it.
BEDS = 6
# How tall the break between two beds is, as a share of the tower.
STEP = 0.012
# Deepest a fracture is carved, as a share of the half-width.
MAX_CARVE = 0.34
# How much further in the lip is cut than the shaft below it.
LIP_CHAMFER = 0.05
# How square the footprint is: a superellipse exponent. 2 is a circle; this is a rounded box.
SQUARENESS = 5.0
BUDGET = 900


def ring_point(t: float) -> tuple:
    """A point on the rounded-square footprint, touching ±1 on each axis."""
    a = t * math.tau
    c, s = math.cos(a), math.sin(a)
    e = 2.0 / SQUARENESS
    return (math.copysign(abs(c) ** e, c), math.copysign(abs(s) ** e, s))


def build_serac(seed: int):
    rand = random.Random(seed)
    lib.reset()
    lib.reset_materials()
    mat = lib.material("serac_ice", 0xCFE8F5, roughness=0.2)

    # Every sixth point, starting at an axis, is a corner post left at full width: that is what makes
    # the model's box the whole box. Between two of them the ice has broken off in one or two flat
    # planes, of any width; and here and there a crack goes in deep between them.
    plane = [0.0] * COLUMNS
    cracks = []
    for post in range(0, COLUMNS, 6):
        cuts = sorted(rand.sample(range(1, 6), rand.choice([1, 2, 2])))
        ends = [(0, 0.0)] + [(c, rand.uniform(0.05, 0.17)) for c in cuts] + [(6, 0.0)]
        for (k0, d0), (k1, d1) in zip(ends, ends[1:]):
            for k in range(k0, k1 + 1):
                plane[(post + k) % COLUMNS] = d0 + (d1 - d0) * (k - k0) / (k1 - k0)
        if rand.random() < 0.7:
            # A crack runs from the top some beds down, or from the foot some beds up, and ends at a
            # break: ended half way up a bed, it ran out in a long white slope.
            beds = rand.randint(2, BEDS)
            low = BEDS - beds if rand.random() < 0.6 else 0
            cracks.append((post + rand.randint(1, 5), low, low + beds, rand.uniform(0.2, MAX_CARVE)))
    # The heights of the breaks, uneven, and how far each bed is set back.
    edges = [0.0]
    for _ in range(BEDS):
        edges.append(edges[-1] + rand.uniform(0.5, 1.5))
    edges = [e / edges[-1] for e in edges]
    rows = []
    for b in range(BEDS):
        back = 0.0 if b == 0 else rand.uniform(0.0, 0.09)
        shift = [rand.uniform(-0.025, 0.025) for _ in range(COLUMNS)]
        for h in (edges[b] + (STEP if b else 0.0), edges[b + 1] - (STEP if b < BEDS - 1 else 0.05)):
            rows.append((h, back, shift, b))
    rows.append((1.0, rows[-1][1] + LIP_CHAMFER, rows[-1][2], BEDS - 1))

    mesh = bpy.data.meshes.new(f"serac-{seed}")
    ob = bpy.data.objects.new(f"serac-{seed}", mesh)
    bpy.context.collection.objects.link(ob)
    ob.data.materials.append(mat)
    bm = bmesh.new()

    rings = []
    for h, back, shift, bed in rows:
        ring = []
        for k in range(COLUMNS):
            x, y = ring_point(k / COLUMNS)
            carve = plane[k]
            if k % 6:
                carve = max(0.0, carve + back + shift[k])
            for at, low, high, deep in cracks:
                if at == k and low <= bed < high:
                    carve = max(carve, deep)
            if h == 1.0:
                # Players stand on it: what the cracks take from the top is no more than the lip.
                carve = min(carve, 0.12) + LIP_CHAMFER
            ring.append(bm.verts.new((x * (1 - min(carve, MAX_CARVE)), y * (1 - min(carve, MAX_CARVE)), h)))
        rings.append(ring)

    for r in range(len(rings) - 1):
        lower, upper = rings[r], rings[r + 1]
        for k in range(COLUMNS):
            n = (k + 1) % COLUMNS
            bm.faces.new((lower[k], lower[n], upper[n], upper[k]))
    bm.faces.new(list(reversed(rings[0])))
    bm.faces.new(rings[-1])
    bmesh.ops.triangulate(bm, faces=bm.faces[:])
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces[:])
    bm.to_mesh(mesh)
    bm.free()
    for poly in mesh.polygons:
        poly.use_smooth = False
    return ob


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--out", default=DEFAULT_OUT)
    args = ap.parse_args()
    os.makedirs(args.out, exist_ok=True)

    for i in range(1, VARIANTS + 1):
        ob = build_serac(1000 + i)
        tris = triangle_count(ob)
        if tris > BUDGET:
            print(f"FAIL serac-{i}: {tris} triangles over the {BUDGET} budget", file=sys.stderr)
            return 1
        xs = [v.co.x for v in ob.data.vertices]
        ys = [v.co.y for v in ob.data.vertices]
        zs = [v.co.z for v in ob.data.vertices]
        # The bounding box must be the whole unit box: that is what `fillUnitCube` maps onto the
        # collider. A side with no full-width ridge would shrink the box and stretch the model out.
        for name, lo, hi in (("x", min(xs), max(xs)), ("y", min(ys), max(ys))):
            if abs(lo + 1) > 1e-6 or abs(hi - 1) > 1e-6:
                print(f"FAIL serac-{i}: {name} spans {lo:.3f}..{hi:.3f}, not -1..1", file=sys.stderr)
                return 1
        if abs(min(zs)) > 1e-6 or abs(max(zs) - 1) > 1e-6:
            print(f"FAIL serac-{i}: height spans {min(zs):.3f}..{max(zs):.3f}, not 0..1", file=sys.stderr)
            return 1
        path = os.path.join(args.out, f"serac-{i}.glb")
        size = export_glb(path, animated=False, normals=False, uvs=False)
        print(f"ok   serac-{i}   {tris:4d} tris   {size / 1024:5.1f} KB -> {path}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
