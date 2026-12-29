"""
A fallen log from a photographed one (Poly Haven `dead_tree_trunk`, CC0), as `scans.py` does a boulder:
the bark is a skin over the round bar the log collides as, read off the scan by looking in at it from
all round, and so is its picture. Both broken ends are looked at end on.

    python3.11 -I tools/blender/log.py <folder of the download> <folder for the pictures>

The pictures are 2048 x 1280: the bark unrolled in the upper 1024 rows, the two ends side by side below it.
"""
import os
import sys

import bpy
import numpy as np
from mathutils import Vector
from mathutils.bvhtree import BVHTree

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from scans import OUT, read, sample, unit, write  # noqa: E402

W, H, END = 2048, 1024, 256
NAME = "dead_tree_trunk"


def main(folder, pictures):
    bpy.ops.wm.read_factory_settings(use_empty=True)
    bpy.ops.import_scene.gltf(filepath=os.path.join(folder, NAME + ".gltf"))
    obj = bpy.data.objects[NAME]
    mesh = obj.data
    mesh.transform(obj.matrix_world)
    mesh.calc_loop_triangles()
    co = np.empty(len(mesh.vertices) * 3)
    mesh.vertices.foreach_get("co", co)
    co = co.reshape(-1, 3)
    t = len(mesh.loop_triangles)
    tri, loops = np.empty(t * 3, np.int32), np.empty(t * 3, np.int32)
    mesh.loop_triangles.foreach_get("vertices", tri)
    mesh.loop_triangles.foreach_get("loops", loops)
    tri = tri.reshape(t, 3)
    uv = np.empty(len(mesh.loops) * 2)
    mesh.uv_layers.active.data.foreach_get("uv", uv)
    uv = uv.reshape(-1, 2)[loops].reshape(t, 3, 2)
    uv = np.stack([uv[..., 0], 1 - uv[..., 1]], -1)
    # The splinters at each end are not the log: it is taken from where it has its full thickness.
    lo, hi = np.percentile(co[:, 0], [6, 95])
    edges = np.linspace(lo, hi, 41)
    mid = (edges[1:] + edges[:-1]) / 2
    heart = np.array([[(np.percentile(s, 3) + np.percentile(s, 97)) / 2 for s in (co[(co[:, 0] >= a) & (co[:, 0] < b)][:, 1:]).T] for a, b in zip(edges, edges[1:])])
    heart = np.stack([np.convolve(np.pad(heart[:, k], 4, mode="edge"), np.ones(9) / 9, "valid") for k in (0, 1)], 1)
    axis = lambda x: np.stack([np.interp(x, mid, heart[:, k]) for k in (0, 1)], -1)
    p = co[tri]
    e1, e2 = p[:, 1] - p[:, 0], p[:, 2] - p[:, 0]
    face = np.cross(e1, e2)
    smooth = np.zeros_like(co)
    for k in range(3):
        np.add.at(smooth, tri[:, k], face)
    smooth = unit(smooth)
    d1, d2 = uv[:, 1] - uv[:, 0], uv[:, 2] - uv[:, 0]
    det = d1[:, 0] * d2[:, 1] - d2[:, 0] * d1[:, 1]
    det = np.where(np.abs(det) < 1e-12, 1e-12, det)[:, None]
    tangent, up = unit((e1 * d2[:, 1:2] - e2 * d1[:, 1:2]) / det), -unit((e2 * d1[:, 0:1] - e1 * d2[:, 0:1]) / det)
    tree = BVHTree.FromPolygons([Vector(v) for v in co], [tuple(int(i) for i in f) for f in tri])
    files = os.listdir(os.path.join(folder, "textures"))
    pick = lambda tag: read(os.path.join(folder, "textures", next(f for f in files if tag in f)))
    color, relief, arm = pick("_diff"), pick("_nor_gl"), pick("_arm")

    def look(origins, directions, reach):
        faces, where = np.zeros(len(origins), np.int64), np.zeros((len(origins), 3))
        cast = tree.ray_cast
        for i in range(len(origins)):
            at, _, f, _ = cast(Vector(origins[i]), Vector(directions[i]), reach)
            faces[i] = -1 if at is None else f
            if at is not None:
                where[i] = at
        return faces, where

    def paint(faces, where, along, over, out):
        """Colour, relief in the frame (along, over, out) and occlusion/roughness of what was seen."""
        f = np.maximum(faces, 0)
        q = p[f]
        a, b, c = q[:, 1] - q[:, 0], q[:, 2] - q[:, 0], where - q[:, 0]
        dot = lambda x, y: np.einsum("ij,ij->i", x, y)
        d = np.maximum(dot(a, a) * dot(b, b) - dot(a, b) ** 2, 1e-18)
        w1 = np.clip((dot(b, b) * dot(c, a) - dot(a, b) * dot(c, b)) / d, 0, 1)
        w2 = np.clip((dot(a, a) * dot(c, b) - dot(a, b) * dot(c, a)) / d, 0, 1)
        w = np.stack([1 - w1 - w2, w1, w2], 1)[:, :, None]
        at = (uv[f] * w).sum(1)
        n0 = unit((smooth[tri[f]] * w).sum(1))
        r = sample(relief, at) * 2 - 1
        n = unit(tangent[f] * r[:, :1] + up[f] * r[:, 1:2] + n0 * np.maximum(r[:, 2:3], 0.05))
        local = unit(np.stack([dot(n, along), dot(n, over), np.maximum(dot(n, out), 0.3)], 1))
        return sample(color, at), local * 0.5 + 0.5, sample(arm, at)

    # Half the picture's size each way is as fine as the scan is; it is drawn up after.
    w, h = W // 2, H // 2
    xs = lo + (np.arange(w) + 0.5) / w * (hi - lo)
    # Row 0 is the underside, going up the +z side in the game (Blender's -y) first.
    th = (np.arange(h) + 0.5) / h * 2 * np.pi
    X, T = np.meshgrid(xs, th)
    X, T = X.ravel(), T.ravel()
    out = np.stack([np.zeros_like(T), -np.sin(T), -np.cos(T)], 1)
    over = np.stack([np.zeros_like(T), np.cos(T), -np.sin(T)], 1)  # up the picture: towards smaller T
    centre = np.concatenate([X[:, None], axis(X)], 1)
    faces, where = look(centre + out * 0.6, -out, 0.7)
    radius = np.where(faces >= 0, np.einsum("ij,ij->i", where - centre, out), np.nan).reshape(h, w)
    along = np.tile([1.0, 0, 0], (len(X), 1))
    sheets = list(paint(faces, where, along, over, out))
    miss = faces < 0
    print(f"{100 * miss.mean():.2f} % of the bark has no scan under it, radius {np.nanmedian(radius):.3f}")
    ends = []
    grid = (np.arange(END) + 0.5) / END * 2 - 1
    U, V = np.meshgrid(grid, -grid)
    U, V = U.ravel(), V.ravel()
    rad = np.nanmedian(radius)
    for side, x in ((-1, lo), (1, hi)):
        c = axis(np.array([x]))[0]
        o = np.stack([np.full_like(U, x + side * 0.5), c[0] - side * U * rad * -1, c[1] + V * rad], 1)
        d = np.tile([-side * 1.0, 0, 0], (len(U), 1))
        f, at = look(o, d, 1.2)
        r = np.tile([0, side * 1.0, 0], (len(U), 1))
        ends.append((f < 0, paint(f, at, r, np.tile([0, 0, 1.0], (len(U), 1)), -d)))
    os.makedirs(pictures, exist_ok=True)
    fill = [np.nanmean(np.where(miss[:, None], np.nan, s), 0) for s in sheets]
    for k, tag in enumerate(("color", "normal", "arm")):
        full = np.tile(fill[k], (H + END, W, 1)).astype(np.float64)
        bark = np.where(miss[:, None], fill[k], sheets[k]).reshape(h, w, 3)
        full[:H] = np.repeat(np.repeat(bark, 2, 0), 2, 1)
        full[:H] = (full[:H] + np.roll(full[:H], 1, 0) + np.roll(full[:H], 1, 1) + np.roll(full[:H], (1, 1), (0, 1))) / 4
        for i, (gone, e) in enumerate(ends):
            full[H:, i * END:(i + 1) * END] = np.where(gone[:, None], fill[k], e[k]).reshape(END, END, 3)
        write(os.path.join(pictures, f"log-{tag}.png"), full)

    # The shape: the scan's own lumps, drawn in to the bar a hand meets.
    lump = np.where(np.isnan(radius), rad, radius) / rad - 1
    lump = np.where(lump > 0, 0.07 * np.tanh(lump * 0.8 / 0.07), 0.12 * np.tanh(lump * 0.8 / 0.12))
    made = []
    for name, nx, nt in (("log-scan", 40, 18), ("log-scan-far", 8, 8)):
        verts, uvs, polys = [], [], []
        for i in range(nx + 1):
            for j in range(nt + 1):
                a, b = i / nx, j / nt
                c0, c1 = int(np.clip(a * w - w / nx / 2, 0, w - 1)), int(np.clip(a * w + w / nx / 2, 1, w))
                rows = (np.arange(int(b * h - h / nt / 2), int(b * h + h / nt / 2) + 1)) % h
                r = 1 + float(np.median(lump[rows][:, c0:c1]))
                verts.append((a * 2 - 1, -np.sin(b * 2 * np.pi) * r, -np.cos(b * 2 * np.pi) * r))
                uvs.append((a, b * H / (H + END)))
        row = nt + 1
        for i in range(nx):
            for j in range(nt):
                polys.append((i * row + j, i * row + j + 1, (i + 1) * row + j + 1, (i + 1) * row + j))
        for side, i in ((-1, 0), (1, nx)):
            first = len(verts)
            # Dished, as a broken end is.
            verts.append((side * 0.985, 0, 0))
            uvs.append(((END / 2 + (0 if side < 0 else END)) / W, (H + END / 2) / (H + END)))
            for j in range(nt + 1):
                v = verts[i * row + j]
                verts.append(v)
                uvs.append(((END / 2 + (0 if side < 0 else END) + side * v[1] * 0.46 * END) / W, (H + END / 2 - v[2] * 0.46 * END) / (H + END)))
            for j in range(nt):
                polys.append((first, first + 1 + j, first + 2 + j) if side > 0 else (first, first + 2 + j, first + 1 + j))
        made.append((name, verts, uvs, polys))
    for name, verts, uvs, polys in made:
        bpy.ops.wm.read_factory_settings(use_empty=True)
        m = bpy.data.meshes.new(name)
        m.from_pydata([tuple(float(c) for c in v) for v in verts], [], polys)
        layer = m.uv_layers.new()
        for l in m.loops:
            layer.data[l.index].uv = (uvs[l.vertex_index][0], 1 - uvs[l.vertex_index][1])
        for f in m.polygons:
            f.use_smooth = True
        # Outwards, whichever way round the rows were laid.
        bpy.context.collection.objects.link(bpy.data.objects.new(name, m))
        inward = sum(f.normal.dot(f.center - Vector((f.center.x, 0, 0))) < 0 for f in m.polygons[: len(m.polygons) // 2])
        if inward > len(m.polygons) // 4:
            m.flip_normals()
        bpy.ops.export_scene.gltf(filepath=os.path.join(OUT, name + ".glb"), export_format="GLB", export_normals=True, export_texcoords=True, export_materials="NONE", export_animations=False)
        print(name, len(m.polygons))


main(*sys.argv[1:3])
