#!/usr/bin/env python3
"""
Things people left about a map (Poly Haven scans, CC0), cut down to what a headset can draw.

    python3.11 tools/blender/things.py <folder of downloads> <folder for the pictures>

Each scan becomes two shapes, `<kind>-near` and `<kind>-far`, stretched so that the part a hand can lie
on fills -1..1 every way: `render/Things.ts` puts it over the solid of the same kind in
`core/world/things.ts`, whose sizes are printed here. Handles and rope stand out of it. All of them
read one picture of 4 x 4 cells, so a map's things are one material. The downloads are the glTF files
named below, each in a folder of its own name; `scripts/scan.mjs` squeezes the pictures.
"""

import os
import sys

import bpy
import bmesh
import numpy as np
from mathutils import Matrix, Vector
from mathutils.bvhtree import BVHTree

HERE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(HERE, "..", "..", "packages", "client", "public", "models", "props", "things.glb")
CELLS = 4

# kind: scan, parts of these names only, the solid part (x, up, z half sizes; None is the whole scan),
# triangles near and far, turn it over, and how much of its colour it keeps
THINGS = {
    "crate": ("wooden_crate_01", "", (0.354, None, 0.196), 900, 130, None, 1),
    "ammo": ("old_military_crate", "_a", (0.402, None, 0.224), 900, 130, None, 1),
    "drum": ("barrel_03", "", None, 800, 150, None, 0.55),
    "barrel": ("wine_barrel_01", "", (0.371, None, 0.371), 2200, 170, None, 1),
    "tub": ("wooden_bucket_02", "", (0.308, 0.1755, 0.308), 1100, 130, "over", 1),
    "bucket": ("wooden_bucket_01", "", (0.173, 0.1745, 0.173), 800, 150, None, 1),
    "lantern": ("wooden_lantern_01", "", (0.105, 0.2, 0.105), 900, 110, None, 1),
    "jerrycan": ("metal_jerrycan_green", "", (0.175, 0.245, 0.085), 800, 110, None, 0.9),
    "generator": ("portable_generator", "", None, 2300, 560, None, 0.85),
    "axe": ("wooden_axe", "", None, 500, 60, "flat", 1),
    "spade": ("rusted_spade_01", "", None, 500, 60, "flat", 1),
}


def picture(folder, scan, tag):
    base = os.path.join(folder, scan, "textures")
    name = next(f for f in sorted(os.listdir(base)) if f"_{tag}_" in f and "glass" not in f)
    image = bpy.data.images.load(os.path.join(base, name))
    image.colorspace_settings.name = "Non-Color"
    w, h = image.size
    pixels = np.empty(w * h * 4, np.float32)
    image.pixels.foreach_get(pixels)
    return pixels.reshape(h, w, 4)[::-1, :, :3]


def shrunk(p, to):
    k = p.shape[0] // to
    return p[: to * k, : to * k].reshape(to, k, to, k, 3).mean((1, 3))


def write(path, p):
    h, w, _ = p.shape
    image = bpy.data.images.new("out", w, h, alpha=False)
    image.colorspace_settings.name = "Non-Color"
    full = np.ones((h, w, 4), np.float32)
    full[:, :, :3] = np.clip(p, 0, 1)
    image.pixels.foreach_set(full[::-1].ravel())
    image.filepath_raw, image.file_format = path, "PNG"
    image.save()


def seen(o):
    """Drop the faces nothing outside can see, such as the sides of staves: they cost as much as the rest."""
    k = np.arange(60) + 0.5
    up, round_ = 1 - 2 * k / 60, k * np.pi * (1 + 5**0.5)
    out = [Vector((np.cos(a) * np.sqrt(1 - z * z), np.sin(a) * np.sqrt(1 - z * z), z)) for z, a in zip(up, round_)]
    m = o.data
    tree = BVHTree.FromPolygons([v.co for v in m.vertices], [tuple(p.vertices) for p in m.polygons])
    hidden = []
    for p in m.polygons:
        points = [p.center.lerp(m.vertices[i].co, 0.6) for i in p.vertices] + [p.center]
        ways = [d for d in out if d.dot(p.normal) > 0.15]
        if not any(tree.ray_cast(q + p.normal * 0.0006, d)[0] is None for q in points for d in ways):
            hidden.append(p.index)
    b = bmesh.new()
    b.from_mesh(m)
    b.faces.ensure_lookup_table()
    bmesh.ops.delete(b, geom=[b.faces[i] for i in hidden], context="FACES")
    b.to_mesh(m)
    b.free()
    print(f"   {len(hidden)} hidden, {len(m.polygons)} left")


def lining(o, dark):
    """A dark skin just inside the staves, or the cracks between them show what is behind the barrel."""
    co = np.array([v.co for v in o.data.vertices])
    away, up = np.hypot(co[:, 0], co[:, 1]), co[:, 2]
    rows = np.linspace(0.05, 0.95, 8) * up.max()
    wide = [np.percentile(away[np.abs(up - r) < up.max() * 0.07], 75) * 0.94 for r in rows]
    b = bmesh.new()
    b.from_mesh(o.data)
    uv = b.loops.layers.uv.active
    ring = lambda r, z: [b.verts.new((np.sin(a) * r, np.cos(a) * r, z)) for a in np.arange(16) / 16 * 2 * np.pi]
    rings = [ring(r, z) for r, z in zip(wide, rows)]
    for low, high in zip(rings, rings[1:]):
        for i in range(16):
            f = b.faces.new((low[i], high[i], high[(i + 1) % 16], low[(i + 1) % 16]))
            f.smooth = True
            for loop in f.loops:
                loop[uv].uv = (dark[0], 1 - dark[1])
    b.to_mesh(o.data)
    b.free()


def darkest(p):
    """Where a picture is as dark as a crack, but not black."""
    k = 16
    blocks = shrunk(p, p.shape[0] // k).mean(-1)
    y, x = np.unravel_index(np.argmin(np.abs(blocks - np.percentile(blocks, 12))), blocks.shape)
    return (x + 0.5) / blocks.shape[1], (y + 0.5) / blocks.shape[0]


def body(folder, index, kind):
    scan, only, solid, near, far, turn, _ = THINGS[kind]
    before = set(bpy.data.objects)
    bpy.ops.import_scene.gltf(filepath=os.path.join(folder, scan, scan + ".gltf"))
    new = [o for o in bpy.data.objects if o not in before]
    parts = [o for o in new if o.type == "MESH" and o.name.split(".")[0].endswith(only)]
    bpy.ops.object.select_all(action="DESELECT")
    for o in parts:
        o.data = o.data.copy()
        world = o.matrix_world.copy()
        o.parent = None
        o.matrix_world = world
        o.select_set(True)
        # Panes are clear, and a clear thing cannot share a batch: what is behind them shows.
        panes = [i for i, m in enumerate(o.data.materials) if m and "glass" in m.name]
        if panes:
            keep = [p.index for p in o.data.polygons if p.material_index in panes]
            b = bmesh.new()
            b.from_mesh(o.data)
            b.faces.ensure_lookup_table()
            bmesh.ops.delete(b, geom=[b.faces[i] for i in keep], context="FACES")
            b.to_mesh(o.data)
            b.free()
    bpy.context.view_layer.objects.active = parts[0]
    bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)
    bpy.ops.object.join()
    o = bpy.context.view_layer.objects.active
    seen(o)
    if kind == "barrel":
        lining(o, darkest(picture(folder, scan, "diff")))
    if turn == "over":
        o.data.transform(Matrix.Rotation(np.pi, 4, "X"))
    if turn == "flat":
        # Its length along x and its thinnest side up.
        co = np.array([v.co for v in o.data.vertices])
        order = np.argsort(np.ptp(co, axis=0))[::-1]
        m = np.zeros((4, 4))
        for row, axis in enumerate(order):
            m[row, axis] = 1
        m[3, 3] = 1
        if np.linalg.det(m) < 0:
            m[1] *= -1
        o.data.transform(Matrix(m))
    co = np.array([v.co for v in o.data.vertices])
    lo, hi = co.min(0), co.max(0)
    x, up, z = solid or (None, None, None)
    half = np.array([x or (hi[0] - lo[0]) / 2, z or (hi[1] - lo[1]) / 2, up or (hi[2] - lo[2]) / 2])
    # Upside down it stands on its rim; otherwise on its foot, with what is on top left standing out.
    middle = np.array([(np.percentile(co[:, 0], 2) + np.percentile(co[:, 0], 98)) / 2, (np.percentile(co[:, 1], 2) + np.percentile(co[:, 1], 98)) / 2, lo[2] + half[2]])
    print(f"SIZE {kind}: {{ half: vec3({half[0]:.3f}, {half[2]:.3f}, {half[1]:.3f}) }}")
    o.data.transform(Matrix.Diagonal((*(1 / half), 1)) @ Matrix.Translation(-middle))
    uv = o.data.uv_layers.active.data
    cx, cy = index % CELLS, index // CELLS
    for loop in uv:
        u, v = np.clip(loop.uv[0], 0, 1), np.clip(1 - loop.uv[1], 0, 1)
        loop.uv = ((cx + 0.004 + u * 0.992) / CELLS, 1 - (cy + 0.004 + v * 0.992) / CELLS)
    for layer in [l for l in o.data.uv_layers if l != o.data.uv_layers.active]:
        o.data.uv_layers.remove(layer)
    o.data.materials.clear()
    made = []
    for name, count in ((f"{kind}-near", near), (f"{kind}-far", far)):
        copy = o.copy()
        copy.data = o.data.copy()
        copy.name = copy.data.name = name
        bpy.context.collection.objects.link(copy)
        bpy.context.view_layer.objects.active = copy
        copy.data.calc_loop_triangles()
        cut = copy.modifiers.new("cut", "DECIMATE")
        cut.ratio = min(1, count / len(copy.data.loop_triangles))
        bpy.ops.object.modifier_apply(modifier="cut")
        copy.data.calc_loop_triangles()
        print("  ", name, len(copy.data.loop_triangles))
        made.append(copy)
    for old in new:
        try:
            bpy.data.objects.remove(old)
        except ReferenceError:
            pass
    return made


def main(folder, pictures):
    bpy.ops.wm.read_factory_settings(use_empty=True)
    sheets = {"diff": 512, "nor_gl": 512, "arm": 256}
    out = {t: np.full((s * CELLS, s * CELLS, 3), (0.5, 0.5, 1) if t == "nor_gl" else 0.5, np.float32) for t, s in sheets.items()}
    made = []
    for i, kind in enumerate(THINGS):
        for tag, size in sheets.items():
            p = shrunk(picture(folder, THINGS[kind][0], tag), size)
            if tag == "diff":
                grey = p.mean(-1, keepdims=True)
                p = grey + (p - grey) * THINGS[kind][6]
            y, x = i // CELLS * size, i % CELLS * size
            out[tag][y : y + size, x : x + size] = p
        made += body(folder, i, kind)
    os.makedirs(pictures, exist_ok=True)
    for tag, name in (("diff", "color"), ("nor_gl", "normal"), ("arm", "arm")):
        write(os.path.join(pictures, f"things-{name}.png"), out[tag])
    bpy.ops.object.select_all(action="DESELECT")
    for o in made:
        o.select_set(True)
    bpy.ops.export_scene.gltf(filepath=OUT, export_format="GLB", use_selection=True, export_normals=True, export_texcoords=True, export_materials="NONE", export_animations=False)


if __name__ == "__main__":
    main(*sys.argv[1:3])
