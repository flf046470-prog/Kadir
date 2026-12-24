#!/usr/bin/env python3
"""
Boulders from photographed rocks (Poly Haven, CC0), cut down to what a headset can draw.

A boulder is a sphere to the physics, so a rock is a skin over that sphere: along every direction from
the middle, how far out the stone is. That is also how it is textured. The whole rock is one round
picture looking straight down on it, with the ground's edge at its rim and no seam anywhere, and every
shape reads the same one. Nothing but positions has to be stored: `Boulders.ts` works out the rest from
the direction.

For each rock of a map this writes its shapes, and for the map three pictures of 2 x 2 rocks: colour,
the scan's own relief as a normal map, and occlusion and roughness.

    python3.11 tools/blender/scans.py <folder of downloads> <folder for the pictures> [map ...] [--shapes]

The downloads are the glTF files named below, each in a folder of its own name. The pictures are PNG;
with `--shapes` they are left as they are. `scripts/scan.mjs` squeezes them (see `assets/scans/things.json`).
"""

import os
import sys

import bpy
import numpy as np
from mathutils import Vector
from mathutils.bvhtree import BVHTree

HERE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(HERE, "..", "..", "packages", "client", "public", "models", "props")

CELL = 1024
# How much of its cell a rock's disc fills, and how far from straight up its rim is, in radians: the rim
# is under the ground. `Boulders.ts` has the same two numbers.
DISC = 0.47
RIM = 2.36
# Where the ground is on a boulder: `LevelBuilder.rocks` puts its middle 0.55 of its radius up.
FOOT = -0.55
# How far a rock may stand out of its sphere and lie inside it, as shares of the radius: a hand stops
# at the sphere.
PROUD = 0.05
HOLLOW = 0.17
CLOSE, NEAR, FAR, PEBBLE = 5600, 900, 130, 36

# (glTF, object, turn about the vertical, average colour or None for the scan's own, saturation kept)
MAPS = {
    "jungle": [
        ("rock_moss_set_01", "rock_moss_set_01_rock04", 0, (112, 104, 86), 0.85),
        ("rock_moss_set_02", "rock_moss_set_02_rock11", 0, (100, 98, 88), 0.7),
        ("rock_moss_set_01", "rock_moss_set_01_rock03", 0, (116, 108, 90), 0.85),
        ("rock_moss_set_01", "rock_moss_set_01_rock01", 0, (104, 98, 82), 0.85),
    ],
    "glacier": [
        ("boulder_01", "boulder_01", 0, (98, 96, 94), 0.35),
        ("rock_moss_set_02", "rock_moss_set_02_rock13", 0, (92, 92, 92), 0.35),
        ("moon_rock_03", "moon_rock_03_LOD0", 0, (88, 88, 88), 0.6),
        ("moon_rock_02", "moon_rock_02_LOD0", 0, (100, 97, 94), 0.6),
    ],
    "outback": [
        ("namaqualand_boulder_04", "boulder_04", 0, (136, 84, 54), 0.9),
        ("namaqualand_boulder_03", "boulder_03_LOD0", 0, (142, 92, 62), 0.9),
        ("namaqualand_boulder_06", "namaqualand_boulder_06", 0, (124, 74, 48), 0.9),
        ("boulder_01", "boulder_01", 0, (132, 82, 58), 0.9),
    ],
}


def read(path):
    """A picture as rows from the top, 0..1, as stored (no colour conversion)."""
    image = bpy.data.images.load(path)
    image.colorspace_settings.name = "Non-Color"
    w, h = image.size
    pixels = np.empty(w * h * 4, dtype=np.float32)
    image.pixels.foreach_get(pixels)
    bpy.data.images.remove(image)
    return pixels.reshape(h, w, 4)[::-1, :, :3]


def write(path, picture):
    h, w, _ = picture.shape
    image = bpy.data.images.new("out", w, h, alpha=False)
    image.colorspace_settings.name = "Non-Color"
    full = np.ones((h, w, 4), dtype=np.float32)
    full[:, :, :3] = np.clip(picture, 0, 1)
    image.pixels.foreach_set(full[::-1].ravel())
    image.filepath_raw = path
    image.file_format = "PNG"
    image.save()
    bpy.data.images.remove(image)


def sample(picture, uv):
    """Bilinear, repeating; `uv` from the top left, as glTF has it."""
    h, w, _ = picture.shape
    x, y = uv[:, 0] * w - 0.5, uv[:, 1] * h - 0.5
    x0, y0 = np.floor(x).astype(int), np.floor(y).astype(int)
    fx, fy = (x - x0)[:, None], (y - y0)[:, None]
    at = lambda i, j: picture[j % h, i % w]
    return (at(x0, y0) * (1 - fx) + at(x0 + 1, y0) * fx) * (1 - fy) + (at(x0, y0 + 1) * (1 - fx) + at(x0 + 1, y0 + 1) * fx) * fy


def unit(v):
    return v / np.maximum(np.linalg.norm(v, axis=1, keepdims=True), 1e-9)


class Scan:
    """One rock, turned to three.js's axes (y up) and stretched to stand in its sphere."""

    def __init__(self, folder, gltf, name, turn):
        bpy.ops.wm.read_factory_settings(use_empty=True)
        bpy.ops.import_scene.gltf(filepath=os.path.join(folder, gltf, gltf + ".gltf"))
        obj = bpy.data.objects[name]
        mesh = obj.data
        mesh.transform(obj.matrix_world)
        mesh.calc_loop_triangles()
        n = len(mesh.vertices)
        co = np.empty(n * 3)
        mesh.vertices.foreach_get("co", co)
        co = co.reshape(n, 3)
        co = np.stack([co[:, 0], co[:, 2], -co[:, 1]], 1)
        c, s = np.cos(np.radians(turn)), np.sin(np.radians(turn))
        co = np.stack([c * co[:, 0] + s * co[:, 2], co[:, 1], -s * co[:, 0] + c * co[:, 2]], 1)
        lo, hi = co.min(0), co.max(0)
        middle, half = (lo + hi) / 2, (hi - lo) / 2
        self.co = (co - middle) / half
        self.co[:, 1] = (self.co[:, 1] + 1) / 2 * (1 - FOOT + 0.1) + FOOT - 0.1
        t = len(mesh.loop_triangles)
        self.tri = np.empty(t * 3, dtype=np.int32)
        mesh.loop_triangles.foreach_get("vertices", self.tri)
        self.tri = self.tri.reshape(t, 3)
        loops = np.empty(t * 3, dtype=np.int32)
        mesh.loop_triangles.foreach_get("loops", loops)
        uv = np.empty(len(mesh.loops) * 2)
        mesh.uv_layers.active.data.foreach_get("uv", uv)
        uv = uv.reshape(-1, 2)[loops].reshape(t, 3, 2)
        self.uv = np.stack([uv[..., 0], 1 - uv[..., 1]], -1)
        p = self.co[self.tri]
        e1, e2 = p[:, 1] - p[:, 0], p[:, 2] - p[:, 0]
        face = np.cross(e1, e2)
        smooth = np.zeros_like(self.co)
        for k in range(3):
            np.add.at(smooth, self.tri[:, k], face)
        self.normal = unit(smooth)
        d1, d2 = self.uv[:, 1] - self.uv[:, 0], self.uv[:, 2] - self.uv[:, 0]
        det = d1[:, 0] * d2[:, 1] - d2[:, 0] * d1[:, 1]
        det = np.where(np.abs(det) < 1e-12, 1e-12, det)[:, None]
        self.tangent = unit((e1 * d2[:, 1:2] - e2 * d1[:, 1:2]) / det)
        # The way green points in the normal map: up the picture, which is down this `uv`.
        self.up = -unit((e2 * d1[:, 0:1] - e1 * d2[:, 0:1]) / det)
        self.tree = BVHTree.FromPolygons([Vector(v) for v in self.co], [tuple(int(i) for i in f) for f in self.tri])
        folder = os.path.join(folder, gltf, "textures")
        files = os.listdir(folder)
        pick = lambda tag: next((read(os.path.join(folder, f)) for f in files if tag in f), None)
        self.color, self.relief, arm = pick("_diff"), pick("_nor_gl"), pick("_arm")
        rough = pick("_rough") if arm is None else None
        self.arm = arm if arm is not None else np.stack([np.ones(rough.shape[:2]), rough[:, :, 0], np.zeros(rough.shape[:2])], -1)

    def hit(self, directions):
        """From far out towards the middle: which face each direction meets, and where."""
        faces = np.full(len(directions), -1, dtype=np.int64)
        where = np.zeros((len(directions), 3))
        cast = self.tree.ray_cast
        for i, d in enumerate(directions):
            v = Vector(d)
            at, _, face, _ = cast(v * 4, -v, 4)
            if at is not None:
                faces[i] = face
                where[i] = at
        # A scan open underneath is hit from inside there: no rock.
        out = np.einsum("ij,ij->i", self.normal[self.tri[faces, 0]], directions) > -0.25
        faces[~out] = -1
        return faces, where


def skin(radius):
    """The scan's own distance, drawn in towards the sphere it stands for."""
    x = (radius / np.percentile(radius[radius > 0], 70) - 1) * 0.6
    return 1 + np.where(x > 0, PROUD * np.tanh(x / PROUD), HOLLOW * np.tanh(x / HOLLOW))


def ground(y):
    """0 where the rock shows, 1 where it is well under the ground."""
    return np.clip((FOOT - 0.12 - y) / 0.2, 0, 1)


def shapes(scan, name):
    bpy.ops.mesh.primitive_ico_sphere_add(subdivisions=6, radius=1)
    ball = bpy.context.object
    n = len(ball.data.vertices)
    co = np.empty(n * 3)
    ball.data.vertices.foreach_get("co", co)
    d = unit(co.reshape(n, 3))
    # Blender's z up, ours y up.
    ours = np.stack([d[:, 0], d[:, 2], -d[:, 1]], 1)
    faces, where = scan.hit(ours)
    r = np.where(faces >= 0, np.linalg.norm(where, axis=1), 0)
    r = np.where(faces >= 0, skin(r), 1)
    r = r + (1 - r) * ground(ours[:, 1])
    ours = ours * r[:, None]
    ours /= np.where(ours > 0, ours.max(0), -ours.min(0))
    ball.data.vertices.foreach_set("co", np.stack([ours[:, 0], -ours[:, 2], ours[:, 1]], 1).ravel())
    ball.data.update()
    made = []
    # What is under the ground is worth no triangles.
    group = ball.vertex_groups.new(name="keep")
    for i in range(n):
        group.add([i], float(1 - 0.97 * ground(ours[i, 1])), "REPLACE")
    for kind, count in (("close", CLOSE), ("near", NEAR), ("far", FAR), ("pebble", PEBBLE)):
        copy = ball.copy()
        copy.data = ball.data.copy()
        copy.name = copy.data.name = f"{name}-{kind}"
        bpy.context.collection.objects.link(copy)
        bpy.context.view_layer.objects.active = copy
        cut = copy.modifiers.new("cut", "DECIMATE")
        cut.ratio = count / len(copy.data.polygons)
        if kind != "pebble":
            cut.vertex_group = "keep"
            cut.vertex_group_factor = 1.0
        bpy.ops.object.modifier_apply(modifier="cut")
        copy.vertex_groups.clear()
        copy.data.materials.clear()
        tris = np.empty(len(copy.data.vertices) * 3)
        copy.data.vertices.foreach_get("co", tris)
        made.append((copy.name, tris.reshape(-1, 3).copy(), [tuple(p.vertices) for p in copy.data.polygons]))
    return made


def picture(scan, mean, saturation):
    """One cell: colour, relief and occlusion/roughness, looking straight down."""
    grid = (np.arange(CELL) + 0.5) / CELL * 2 - 1
    u, v = np.meshgrid(grid, grid)
    u, v = (u / (2 * DISC)).ravel(), (v / (2 * DISC)).ravel()
    rho = np.hypot(u, v)
    # Past the disc's rim, its rim: something for the smaller mipmaps to bleed.
    theta = np.minimum(rho, 0.985) * RIM
    c, s = np.where(rho > 1e-6, u / np.maximum(rho, 1e-6), 1), np.where(rho > 1e-6, v / np.maximum(rho, 1e-6), 0)
    d = np.stack([np.sin(theta) * c, np.cos(theta), np.sin(theta) * s], 1)
    faces, where = scan.hit(d)
    f = np.maximum(faces, 0)
    p = scan.co[scan.tri[f]]
    e0, e1, e2 = p[:, 1] - p[:, 0], p[:, 2] - p[:, 0], where - p[:, 0]
    d00, d01, d11 = (np.einsum("ij,ij->i", a, b) for a, b in ((e0, e0), (e0, e1), (e1, e1)))
    d20, d21 = np.einsum("ij,ij->i", e2, e0), np.einsum("ij,ij->i", e2, e1)
    det = np.maximum(d00 * d11 - d01 * d01, 1e-12)
    w1 = np.clip((d11 * d20 - d01 * d21) / det, 0, 1)
    w2 = np.clip((d00 * d21 - d01 * d20) / det, 0, 1)
    w = np.stack([1 - w1 - w2, w1, w2], 1)[:, :, None]
    uv = (scan.uv[f] * w).sum(1)
    color, relief, arm = sample(scan.color, uv), sample(scan.relief, uv) * 2 - 1, sample(scan.arm, uv)
    n0 = unit((scan.normal[scan.tri[f]] * w).sum(1))
    t = unit(scan.tangent[f] - n0 * np.einsum("ij,ij->i", scan.tangent[f], n0)[:, None])
    b = scan.up[f] - n0 * np.einsum("ij,ij->i", scan.up[f], n0)[:, None]
    b = unit(b - t * np.einsum("ij,ij->i", b, t)[:, None])
    n = unit(t * relief[:, 0:1] + b * relief[:, 1:2] + n0 * np.maximum(relief[:, 2:3], 0.05))
    # The rock is rounder than its scan, so its planes lean less than they did.
    n = unit(n * 0.8 + d * 0.2)
    # In the frame `Boulders.ts` rebuilds: along the picture's two sides at this point of the ball.
    out = np.stack([np.cos(theta) * c, -np.sin(theta), np.cos(theta) * s], 1)
    round_ = np.stack([-s, np.zeros_like(s), c], 1)
    x, y = out * c[:, None] - round_ * s[:, None], out * s[:, None] + round_ * c[:, None]
    local = np.stack([np.einsum("ij,ij->i", n, x), np.einsum("ij,ij->i", n, y), np.maximum(np.einsum("ij,ij->i", n, d), 0.25)], 1)
    local = unit(local)
    miss = (faces < 0)[:, None]
    seen = (faces >= 0) & (d[:, 1] > FOOT) & (rho < 1)
    grey = color.mean(1, keepdims=True)
    color = grey + (color - grey) * saturation
    average = color[seen].mean(0)
    color = np.where(miss, average, color) * (np.array(mean) / 255 / average)
    local = np.where(miss, [0, 0, 1], local)
    arm = np.where(miss, [1, 0.9, 0], arm)
    # Hollows of the whole shape, which the scan's own occlusion map does not have.
    r = np.where(faces >= 0, np.linalg.norm(where, axis=1), 1)
    arm[:, 0] *= np.clip(0.55 + 0.6 * r / np.percentile(r[seen], 70), 0.5, 1)
    arm[:, 2] = 0
    shape = (CELL, CELL, 3)
    print(f"   {100 * (faces[(rho < 1) & (d[:, 1] > FOOT)] < 0).mean():.1f} % of what shows has no scan under it")
    return color.reshape(shape), (local * 0.5 + 0.5).reshape(shape), arm.reshape(shape)


def build(folder, pictures, place, paint=True):
    sheets = [np.zeros((CELL * 2, CELL * 2, 3)) for _ in range(3)]
    made = []
    for i, (gltf, name, turn, mean, saturation) in enumerate(MAPS[place]):
        scan = Scan(folder, gltf, name, turn)
        print(place, name)
        made += shapes(scan, f"boulder-{i + 1}")
        if not paint:
            continue
        y, x = (i // 2) * CELL, (i % 2) * CELL
        for sheet, cell in zip(sheets, picture(scan, mean, saturation)):
            sheet[y : y + CELL, x : x + CELL] = cell
    os.makedirs(pictures, exist_ok=True)
    for sheet, tag in zip(sheets, ("color", "normal", "arm")) if paint else ():
        write(os.path.join(pictures, f"boulders-{place}-{tag}.png"), sheet)
    bpy.ops.wm.read_factory_settings(use_empty=True)
    for name, verts, faces in made:
        mesh = bpy.data.meshes.new(name)
        mesh.from_pydata([tuple(v) for v in verts], [], faces)
        bpy.context.collection.objects.link(bpy.data.objects.new(name, mesh))
    bpy.ops.export_scene.gltf(
        filepath=os.path.join(OUT, f"boulders-{place}.glb"), export_format="GLB", export_normals=False,
        export_texcoords=False, export_materials="NONE", export_animations=False,
    )


if __name__ == "__main__":
    paint = "--shapes" not in sys.argv
    downloads, pictures, *places = [a for a in sys.argv[1:] if a != "--shapes"]
    for place in places or MAPS:
        build(downloads, pictures, place, paint)
