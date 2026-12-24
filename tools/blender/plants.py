"""
The undergrowth's pictures: one atlas a map, cut and rendered from Poly Haven's CC0 plant scans.

    python3.11 tools/blender/plants.py <scans> <out> [jungle outback glacier crowns] [--reuse]

`<scans>/<id>/` holds a model as Poly Haven serves it (`m.gltf` with its `textures/`), with its
`alpha_*.png` beside it. `--reuse` renders only what is not in `<out>/parts` yet. Writes `<out>/<map>.png` and rewrites `undergrowthAtlas.ts`, which says where
each picture is, how tall the real thing is, and how wide it is at each height, so a card can be cut
close to it. Squeeze the pictures afterwards:

    node scripts/scan.mjs <out>/jungle.png packages/client/public/textures/plants/jungle.ktx2 --kind color

Two sorts of picture. A leaf or a frond is cut out of the scan's own texture, stem down. A tuft, a twig or
a patch of litter is rendered straight on, under an even white sky, so it carries the shade its own parts
throw on each other and nothing of any one sun.
"""

import glob
import json
import math
import os
import random
import sys

import bpy
import numpy as np
from mathutils import Matrix, Vector
from PIL import Image, ImageChops, ImageDraw, ImageFilter

HERE = os.path.dirname(os.path.abspath(__file__))
TABLE = os.path.join(HERE, "../../packages/client/src/render/undergrowthAtlas.ts")
SCANS, OUT = sys.argv[1], sys.argv[2]
WANTED = [a for a in sys.argv[3:] if not a.startswith("--")] or ["jungle", "outback", "glacier"]
REUSE = "--reuse" in sys.argv
BANDS = 8
PAD = 10


# --- pictures -------------------------------------------------------------------------------------


def opacity(plant):
    found = glob.glob(f"{SCANS}/{plant}/alpha_*.png") + glob.glob(f"{SCANS}/{plant}/opacity.png")
    if not found:
        return None
    a = Image.open(found[0])
    return Image.fromarray((np.asarray(a).astype(np.float32) / 257).astype(np.uint8)) if a.mode.startswith("I") else a.convert("L")


def picture(plant, dry=False):
    colour = f"{SCANS}/{plant}/dry_diff.png" if dry else glob.glob(f"{SCANS}/{plant}/textures/*diff_1k.jpg")[0]
    colour = Image.open(colour).convert("RGB").resize((2048, 2048), Image.LANCZOS)
    a = opacity(plant)
    colour.putalpha(a.resize((2048, 2048), Image.LANCZOS) if a else 255)
    return colour


def cut(plant, base, tip, half, stem=(0, 1), dry=False):
    """
    The one leaf whose stem ends at `base` and whose tip is at `tip` (0-1 of the texture), stem down.
    `stem`: up to this share of its length it is only a stem, no wider than this share of the frame.
    (A scan's texture is smeared outwards round the thin parts, and its cut-out takes some of the smear.)
    """
    source = picture(plant, dry)
    s = source.width
    bx, by, tx, ty = base[0] * s, base[1] * s, tip[0] * s, tip[1] * s
    length = math.hypot(tx - bx, ty - by)
    ux, uy = (tx - bx) / length, (ty - by) / length
    w, h = int(half * s * 2), int(length * 1.04)
    ox = bx - ux * length * 0.02
    oy = by - uy * length * 0.02
    # Right of the stem is the stem's direction turned a quarter, in a picture whose y runs down.
    rx, ry = -uy, ux
    leaf = source.transform((w, h), Image.AFFINE, (rx, -ux, ox - rx * w / 2 + ux * h, ry, -uy, oy - ry * w / 2 + uy * h), Image.BICUBIC)
    alpha = leaf.getchannel("A")
    if stem[0] > 0:
        foot = int(h * (1 - stem[0]))
        for side in (0, 1):
            edge = int(w * (1 - stem[1]) / 2)
            alpha.paste(0, (0, foot, edge, h) if side == 0 else (w - edge, foot, w, h))
    solid = alpha.point(lambda v: 255 if v > 60 else 0).filter(ImageFilter.MaxFilter(5))
    # Whatever else reaches into the frame is another leaf: keep the largest thing in it.
    best, most = None, 0
    pixels = np.asarray(solid)
    for y in range(h // 8, h, max(1, h // 24)):
        for x in range(w // 6, w, max(1, w // 12)):
            if pixels[y, x] != 255 or (best is not None and best.getpixel((x, y)) == 128):
                continue
            filled = solid.copy()
            ImageDraw.floodfill(filled, (x, y), 128)
            n = int((np.asarray(filled) == 128).sum())
            if n > most:
                best, most = filled, n
    keep = best.point(lambda v: 255 if v == 128 else 0)
    leaf.putalpha(ImageChops.multiply(alpha, keep))
    return leaf


def tone(image, mean=None, strength=1.0, saturation=1.0, contrast=1.0):
    """Moves a picture's average colour to `mean` (sRGB 0-255), keeping its detail."""
    a = np.asarray(image).astype(np.float32)
    rgb, alpha = a[..., :3], a[..., 3:] / 255
    grey = rgb.mean(axis=2, keepdims=True)
    rgb = grey + (rgb - grey) * saturation
    now = (rgb * alpha).sum(axis=(0, 1)) / max(1.0, float(alpha.sum()))
    rgb = now + (rgb - now) * contrast
    if mean is not None:
        rgb = rgb * (1 + (np.array(mean, np.float32) / np.maximum(now, 1) - 1) * strength)
    return Image.fromarray(np.concatenate([np.clip(rgb, 0, 255), alpha * 255], axis=2).astype(np.uint8), "RGBA")


# --- renders --------------------------------------------------------------------------------------


def fresh():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    scene = bpy.context.scene
    scene.render.engine = "CYCLES"
    scene.cycles.device = "CPU"
    scene.cycles.samples = 48
    scene.cycles.use_denoising = False
    scene.cycles.transparent_max_bounces = 32
    scene.cycles.max_bounces = 4
    scene.render.film_transparent = True
    scene.view_settings.view_transform = "Standard"
    scene.render.image_settings.color_mode = "RGBA"
    world = bpy.data.worlds.new("sky")
    world.use_nodes = True
    world.node_tree.nodes["Background"].inputs[0].default_value = (1, 1, 1, 1)
    scene.world = world
    return scene


def cutout(name, image_path, alpha_path=None):
    """A matt material that shows a picture, see-through where the picture is."""
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    n, link = m.node_tree.nodes, m.node_tree.links
    n.clear()
    out, mix = n.new("ShaderNodeOutputMaterial"), n.new("ShaderNodeMixShader")
    clear, matt, colour = n.new("ShaderNodeBsdfTransparent"), n.new("ShaderNodeBsdfDiffuse"), n.new("ShaderNodeTexImage")
    colour.image = bpy.data.images.load(image_path, check_existing=True)
    colour.image.alpha_mode = "CHANNEL_PACKED"
    alpha = colour
    if alpha_path:
        alpha = n.new("ShaderNodeTexImage")
        alpha.image = bpy.data.images.load(alpha_path, check_existing=True)
        alpha.image.colorspace_settings.name = "Non-Color"
    link.new(colour.outputs["Color"], matt.inputs[0])
    if alpha_path or image_path.endswith(".png"):
        link.new(alpha.outputs["Color" if alpha_path else "Alpha"], mix.inputs[0])
    else:
        mix.inputs[0].default_value = 1
    link.new(clear.outputs[0], mix.inputs[1])
    link.new(matt.outputs[0], mix.inputs[2])
    link.new(mix.outputs[0], out.inputs[0])
    return m


def scan(plant, dry=False):
    """Every piece of one scan, by its name's last letters."""
    before = set(bpy.data.objects)
    bpy.ops.import_scene.gltf(filepath=f"{SCANS}/{plant}/m.gltf")
    pieces = {}
    colour = f"{SCANS}/{plant}/dry_diff.png" if dry else glob.glob(f"{SCANS}/{plant}/textures/*diff_1k.jpg")[0]
    alphas = glob.glob(f"{SCANS}/{plant}/alpha_*.png") + glob.glob(f"{SCANS}/{plant}/opacity.png")
    material = cutout(plant, colour, alphas[0] if alphas else None)
    for o in [o for o in bpy.data.objects if o not in before]:
        if o.type != "MESH":
            o.hide_render = True
            continue
        o.data.transform(o.matrix_world)
        # Each piece stands on its own foot: a scan sets them out in a row.
        a = np.array([tuple(v.co) for v in o.data.vertices])
        lo, hi = a.min(axis=0), a.max(axis=0)
        o.data.transform(Matrix.Translation((-(lo[0] + hi[0]) / 2, -(lo[1] + hi[1]) / 2, -lo[2])))
        o.parent = None
        o.matrix_world = Matrix()
        o.data.materials.clear()
        o.data.materials.append(material)
        for p in o.data.polygons:
            p.material_index = 0
        o.hide_render = True
        pieces[o.name.replace(plant + "_", "").replace("_LOD0", "")] = o
    return pieces


def shoot(scene, objects, top, px, name, frame=None):
    """Looks at `objects` level from the front, or straight down, `px` pixels to the metre."""
    path = f"{OUT}/parts/{name}.png"
    if REUSE and os.path.exists(path):
        return path
    corners = [o.matrix_world @ v.co for o in objects for v in o.data.vertices] if frame is None else []
    if frame is None:
        a = np.array([tuple(c) for c in corners])
        lo, hi = a.min(axis=0), a.max(axis=0)
    else:
        lo, hi = np.array([-frame, -frame, -1.0]), np.array([frame, frame, 1.0])
    middle, size = (lo + hi) / 2, hi - lo
    w, h = size[0], size[1] if top else size[2]
    cam = bpy.data.objects.new("cam", bpy.data.cameras.new("cam"))
    scene.collection.objects.link(cam)
    cam.data.type = "ORTHO"
    cam.data.clip_end = 100
    cam.data.ortho_scale = max(w, h) * 1.02
    if top:
        cam.location = Vector((middle[0], middle[1], hi[2] + 5))
    else:
        cam.location = Vector((middle[0], lo[1] - 5, middle[2]))
        cam.rotation_euler = (math.pi / 2, 0, 0)
    scene.camera = cam
    scene.render.resolution_x = max(8, int(w * 1.02 * px))
    scene.render.resolution_y = max(8, int(h * 1.02 * px))
    for o in scene.objects:
        if o.type == "MESH":
            o.hide_render = o not in objects
    scene.render.filepath = path
    bpy.ops.render.render(write_still=True)
    bpy.data.objects.remove(cam)
    return path


def lifted(source, spin=0.0, scale=1.0, at=(0, 0, 0), tilt=(0, 0)):
    o = source.copy()
    bpy.context.scene.collection.objects.link(o)
    o.matrix_world = Matrix.Translation(at) @ Matrix.Rotation(spin, 4, "Z") @ Matrix.Rotation(tilt[0], 4, "X") @ Matrix.Rotation(tilt[1], 4, "Y") @ Matrix.Scale(scale, 4)
    return o


def leaf_mesh(name, image, length, curl):
    """A dead leaf: a card bent along and across, lying on its back or its face."""
    path = f"{OUT}/parts/leaf-{name}.png"
    image.save(path)
    width = length * image.width / image.height
    nx, ny = 4, 7
    verts, uvs, faces = [], [], []
    for j in range(ny):
        for i in range(nx):
            u, v = i / (nx - 1), j / (ny - 1)
            x, y = (u - 0.5) * width, (v - 0.5) * length
            verts.append((x, y, curl * (((u - 0.5) * 2) ** 2 * width * 0.45 + ((v - 0.5) * 2) ** 2 * length * 0.16)))
            uvs.append((u, v))
    for j in range(ny - 1):
        for i in range(nx - 1):
            a = j * nx + i
            faces.append((a, a + 1, a + nx + 1, a + nx))
    mesh = bpy.data.meshes.new(name)
    mesh.from_pydata(verts, [], faces)
    layer = mesh.uv_layers.new()
    for loop in mesh.loops:
        layer.data[loop.index].uv = uvs[loop.vertex_index]
    mesh.materials.append(cutout(name, path))
    o = bpy.data.objects.new(name, mesh)
    bpy.context.scene.collection.objects.link(o)
    o.hide_render = True
    return o


def patch(scene, rng, radius, things, name, px, lobes=0.28):
    """
    A ragged patch of whatever lies on the ground, seen from above: `things` are (piece, how many, scale,
    lies flat). It has no outline of its own: it stops where the last leaves of it lie.
    """
    phase = [rng.random() * math.tau for _ in range(3)]

    def reach(a):
        return radius * (0.72 + lobes * 0.5 * (math.sin(2 * a + phase[0]) * 0.5 + math.sin(3 * a + phase[1]) * 0.35 + math.sin(5 * a + phase[2]) * 0.25))

    if REUSE and os.path.exists(f"{OUT}/parts/{name}.png"):
        return
    placed = []
    for source, count, scale, flat in things:
        for _ in range(count):
            a = rng.random() * math.tau
            r = reach(a) * rng.random() ** 0.62
            z = rng.random() * 0.03 * (1.1 - r / radius)
            tilt = (rng.uniform(-0.3, 0.3), rng.uniform(-0.3, 0.3)) if flat else (rng.uniform(-0.25, 0.25), rng.uniform(-0.25, 0.25))
            if flat and rng.random() < 0.4:
                tilt = (tilt[0] + math.pi, tilt[1])
            placed.append(lifted(source, rng.random() * math.tau, scale * rng.uniform(0.7, 1.25), (math.cos(a) * r, math.sin(a) * r, z), tilt))
    shoot(scene, placed, True, px, name, frame=radius * 0.95)
    for o in placed:
        bpy.data.objects.remove(o)


def tall_of(o):
    return max(v.co.z for v in o.data.vertices)


def bank(scene, rng, half, deep, things, name, px, tallest=0.33):
    """
    A bank of plants grown into one another, seen level from the front, lower towards its ends: `things`
    are (piece, how many, how tall in metres).
    """
    if REUSE and os.path.exists(f"{OUT}/parts/{name}.png"):
        return
    placed = []
    for source, count, tall in things:
        for i in range(count):
            t = ((i + rng.random()) / count) * 2 - 1
            low = 1 - 0.65 * abs(t) ** 2.2
            size = min(tallest, tall * rng.uniform(0.7, 1.15)) * low / tall_of(source)
            placed.append(lifted(source, rng.random() * math.tau, size, (t * half, rng.uniform(-deep, deep), -0.004), (rng.uniform(-0.12, 0.12), rng.uniform(-0.12, 0.12))))
    shoot(scene, placed, False, px, name)
    for o in placed:
        bpy.data.objects.remove(o)


# --- the atlases ----------------------------------------------------------------------------------


def bled(sheet):
    """Colour runs on past every edge, so a mip level never mixes a leaf with the empty paper round it."""
    height, width = sheet.shape[:2]
    colour, weight = sheet[..., :3] * (sheet[..., 3:] / 255), sheet[..., 3:] / 255
    filled = np.zeros_like(colour)
    known = np.zeros_like(weight)
    c, k = colour, weight
    for level in range(9):
        up_c = np.asarray([np.asarray(Image.fromarray(c[..., i]).resize((width, height), Image.BILINEAR)) for i in range(3)]).transpose(1, 2, 0)
        up_k = np.asarray(Image.fromarray(k[..., 0]).resize((width, height), Image.BILINEAR))[..., None]
        here = np.where(known > 0, 0, np.where(up_k > 1e-3, 1, 0))
        filled += here * up_c / np.maximum(up_k, 1e-3)
        known += here
        if min(c.shape[:2]) < 2 or c.shape[0] % 2 or c.shape[1] % 2:
            break
        c = (c[::2, ::2] + c[1::2, ::2] + c[::2, 1::2] + c[1::2, 1::2]) / 4
        k = (k[::2, ::2] + k[1::2, ::2] + k[::2, 1::2] + k[1::2, 1::2]) / 4
    rgb = np.where(weight > 0.5, sheet[..., :3], filled)
    return np.concatenate([np.clip(rgb, 0, 255), sheet[..., 3:]], axis=2).astype(np.uint8)


class Atlas:
    def __init__(self, name, width, height, fine=1.0):
        """`fine` scales every picture in it: what is left when they do not all fit."""
        self.name, self.width, self.height, self.fine, self.items = name, width, height, fine, []

    def add(self, name, image, metres, px):
        """`metres` is how tall the picture is on the ground, `px` how many rows of the atlas it gets."""
        image = image if isinstance(image, Image.Image) else Image.open(image).convert("RGBA")
        box = image.getchannel("A").point(lambda v: 255 if v > 40 else 0).getbbox()
        metres *= (box[3] - box[1]) / image.height
        image = image.crop(box)
        px = round(px * self.fine)
        w = max(4, round(px * image.width / image.height))
        a = np.asarray(image).astype(np.float32)
        a[..., :3] *= a[..., 3:] / 255
        small = np.stack([np.asarray(Image.fromarray(a[..., k]).resize((w, px), Image.LANCZOS)) for k in range(4)], axis=2)
        small[..., :3] = np.clip(small[..., :3] / np.maximum(small[..., 3:] / 255, 1e-3), 0, 255)
        self.items.append((name, np.clip(small, 0, 255), metres))

    def write(self):
        sheet = np.zeros((self.height, self.width, 4), np.float32)
        x = y = row = 0
        cells = {}
        for name, a, metres in sorted(self.items, key=lambda i: -i[1].shape[0]):
            h, w = a.shape[:2]
            if x + w + PAD * 2 > self.width:
                x, y, row = 0, y + row, 0
            row = max(row, h + PAD * 2)
            if y + row > self.height:
                raise SystemExit(f"{self.name}: no room for {name} ({y + row} of {self.height})")
            sheet[y + PAD : y + PAD + h, x + PAD : x + PAD + w] = a
            hull = []
            for b in range(BANDS):
                # Bands run from the foot up.
                rows = a[h - round((b + 1) * h / BANDS) : h - round(b * h / BANDS), :, 3] > 50
                across = np.nonzero(rows.any(axis=0))[0]
                hull.append([0.5, 0.5] if len(across) == 0 else [across[0] / w, (across[-1] + 1) / w])
            cells[name] = {
                "u": [(x + PAD) / self.width, (x + PAD + w) / self.width],
                "v": [(y + PAD) / self.height, (y + PAD + h) / self.height],
                "tall": metres,
                "wide": metres * w / h,
                "hull": hull,
            }
            x += w + PAD * 2
        print(self.name, "used", y + row, "of", self.height)
        Image.fromarray(bled(sheet), "RGBA").save(f"{OUT}/{self.name}.png")
        return cells


DEAD = [(92, 62, 38), (112, 80, 48), (74, 52, 36), (128, 98, 60)]


def jungle():
    atlas = Atlas("jungle", 2048, 2816, 0.88)
    fern = [((0.166, 0.95), (0.182, 0.11), 0.08), ((0.39, 0.76), (0.375, 0.02), 0.075), ((0.605, 0.495), (0.603, 0.02), 0.06), ((0.785, 0.9), (0.775, 0.105), 0.07)]
    for i, (base, tip, half) in enumerate(fern):
        atlas.add(f"fern{i}", tone(cut("fern_02", base, tip, half), None, saturation=0.82), 0.5, 760 if i != 2 else 480)
    dock = [((0.72, 0.145), (0.235, 0.11), 0.16, (0.085, 0.05)), ((0.70, 0.385), (0.262, 0.38), 0.08, (0.15, 0.12)), ((0.76, 0.58), (0.14, 0.71), 0.155, (0.15, 0.09)), ((0.995, 0.885), (0.34, 0.95), 0.13, (0.13, 0.07))]
    for i, leaf in enumerate(dock):
        atlas.add(f"dock{i}", tone(cut("weed_plant_02", *leaf), (70, 88, 44), 0.6), 0.2, 420)
    atlas.add("dockDry", cut("weed_plant_02", (0.115, 0.05), (0.13, 0.58), 0.13, (0.15, 0.07)), 0.2, 380)
    for i, (base, tip, half) in enumerate([((0.32, 0.965), (0.6, 0.82), 0.085), ((0.605, 0.965), (0.865, 0.82), 0.085), ((0.155, 0.41), (0.235, 0.225), 0.055)]):
        atlas.add(f"oval{i}", tone(cut("periwinkle_plant", base, tip, half), None, saturation=0.85), 0.09, 260)
    for i, (base, tip, half) in enumerate([((0.21, 0.37), (0.2, 0.0), 0.2), ((0.67, 0.4), (0.65, 0.0), 0.21)]):
        atlas.add(f"trefoil{i}", tone(cut("shrub_sorrel_01", base, tip, half), None, saturation=0.85), 0.045, 200)
    for i, leaf in enumerate([((0.14, 0.93), (0.095, 0.225), 0.075, (0.36, 0.42)), ((0.96, 0.9), (0.312, 0.89), 0.095, (0.12, 0.2))]):
        atlas.add(f"lion{i}", tone(cut("dandelion_01", *leaf), (78, 92, 44), 0.5), 0.16, 400)

    # Dead leaves: the same leaves with their green gone.
    dead = [
        tone(cut("periwinkle_plant", (0.165, 0.69), (0.25, 0.435), 0.08), DEAD[1], 1, 0.6, 1.5),
        tone(cut("periwinkle_plant", (0.74, 0.195), (0.96, 0.21), 0.06), DEAD[3], 1, 0.6, 1.5),
        tone(cut("weed_plant_02", (0.115, 0.05), (0.13, 0.58), 0.13, (0.15, 0.07)), DEAD[0], 1, 0.7, 1.3),
        tone(cut("shrub_04", (0.055, 0.94), (0.135, 0.725), 0.05), DEAD[2], 1, 0.7, 1.4),
        tone(cut("shrub_04", (0.505, 0.625), (0.47, 0.4), 0.055), DEAD[0], 1, 0.7, 1.4),
        tone(cut("shrub_02", (0.575, 0.85), (0.56, 0.31), 0.055), DEAD[2], 1, 0.6, 1.3),
        tone(cut("shrub_02", (0.42, 0.79), (0.385, 0.41), 0.05), DEAD[1], 1, 0.7, 1.3),
    ]
    atlas.add("dead0", dead[0], 0.09, 190)
    atlas.add("dead1", dead[3], 0.09, 190)
    atlas.add("dead2", dead[2], 0.14, 240)

    scene = fresh()
    rng = random.Random(7)
    g = scan("grass_medium_01")
    for name, piece in [("tuft0", "large_a"), ("tuft1", "mid_a"), ("tuft2", "large_b"), ("blades0", "tall_a"), ("blades1", "tall_c")]:
        shoot(scene, [g[piece]], False, 2200, name)
    c = scan("celandine_01")
    shoot(scene, [c["c"]], False, 1800, "celandine0")
    shoot(scene, [c["d"]], False, 1800, "celandine1")
    n = scan("nettle_plant")
    shoot(scene, [n["tall_a"]], False, 2400, "nettle0")
    shoot(scene, [n["medium_a"]], False, 2800, "nettle1")
    s = scan("shrub_sorrel_01")
    shoot(scene, [s["d"]], False, 5000, "sorrel")
    b = scan("dry_branches_medium_01")
    for name, piece in [("stick0", "a"), ("stick1", "b"), ("stick2", "c")]:
        shoot(scene, [b[piece]], True, 1100, name)
    d = scan("bark_debris_01")
    shoot(scene, [d["a"]], True, 1100, "bark0")
    shoot(scene, [d["d"]], True, 1100, "bark1")
    leaves = [leaf_mesh(f"j{i}", image, length, curl) for i, (image, length, curl) in enumerate(zip(dead, [0.09, 0.08, 0.15, 0.08, 0.07, 0.13, 0.12], [0.5, 0.35, 0.4, 0.6, 0.7, 0.35, 0.6]))]
    litter = [(leaf, 58, 1, True) for leaf in leaves] + [(b["c"], 3, 0.22, False), (b["b"], 3, 0.2, False), (d["b"], 2, 0.25, False)]
    patch(scene, rng, 0.45, litter, "litter0", 900)
    patch(scene, rng, 0.45, litter, "litter1", 900)
    m = scan("moss_01")
    sprigs = [(o, 900, 1.5, False) for k, o in m.items() if not k.startswith("tall")]
    patch(scene, rng, 0.2, sprigs, "moss0", 1800, lobes=0.45)
    patch(scene, rng, 0.2, sprigs, "moss1", 1800, lobes=0.45)
    # Plants grown together: from above, and from the front.
    ferns, docks, lions = list(scan("fern_02").values()), list(scan("weed_plant_02").values()), list(scan("dandelion_01").values())
    sorrels, tufts, vinca = [s["d"]], [g["large_a"], g["mid_a"], g["large_b"]], list(scan("periwinkle_plant").values())
    for i in range(2):
        carpet = [(leaf, 26, 0.8, True) for leaf in leaves[:4]]
        carpet += [(p, max(1, round(n / len(ps))), tall / tall_of(p), False) for ps, n, tall in [(sorrels, 90, 0.07), (lions, 26, 0.07), (tufts, 40, 0.12), (docks, 8, 0.12), ([c["c"], c["d"]], 24, 0.08), (vinca, 14, 0.08)] for p in ps]
        patch(scene, rng, 0.6, carpet, f"cover{i}", 800, lobes=0.5)
        rows = [(p, max(1, round(n / len(ps))), tall) for ps, n, tall in [(ferns, 7 if i == 0 else 3, 0.33), (docks, 5 if i == 0 else 9, 0.24), (tufts, 26, 0.24), ([n["tall_a"], n["medium_a"]], 6 if i == 0 else 12, 0.3), (sorrels, 24, 0.1), (lions, 10, 0.12)] for p in ps]
        bank(scene, rng, 0.52, 0.14, rows, f"bank{i}", 1100)
    part = lambda n: f"{OUT}/parts/{n}.png"
    height = lambda n, px: Image.open(part(n)).height / px
    for n, px in [("tuft0", 330), ("tuft1", 380), ("tuft2", 330), ("blades0", 460), ("blades1", 400)]:
        atlas.add(n, tone(Image.open(part(n)).convert("RGBA"), (84, 96, 48), 0.6), height(n, 2200), px)
    atlas.add("celandine0", part("celandine0"), height("celandine0", 1800), 300)
    atlas.add("celandine1", part("celandine1"), height("celandine1", 1800), 280)
    atlas.add("nettle0", part("nettle0"), height("nettle0", 2400), 460)
    atlas.add("nettle1", part("nettle1"), height("nettle1", 2800), 300)
    atlas.add("sorrel", part("sorrel"), height("sorrel", 5000), 220)
    for n in ["cover0", "cover1"]:
        atlas.add(n, tone(Image.open(part(n)).convert("RGBA"), (74, 82, 42), 0.35, 0.9), height(n, 800), 560)
    for n in ["bank0", "bank1"]:
        atlas.add(n, tone(Image.open(part(n)).convert("RGBA"), (76, 90, 44), 0.35, 0.9), height(n, 1100), 340)
    for n in ["stick0", "stick1", "stick2"]:
        im = Image.open(part(n)).convert("RGBA")
        if im.height > im.width:
            im = im.rotate(90, expand=True)
        long = im.width / 1100
        # Sticks stand on their ends in the atlas like everything else.
        atlas.add(n, im.rotate(90, expand=True), long, 620 if n != "stick2" else 420)
    atlas.add("bark0", part("bark0"), height("bark0", 1100), 240)
    atlas.add("bark1", part("bark1"), height("bark1", 1100), 240)
    for n in ["litter0", "litter1"]:
        atlas.add(n, tone(Image.open(part(n)).convert("RGBA"), (84, 62, 42), 0.7, 0.8), height(n, 900), 460)
    for n in ["moss0", "moss1"]:
        atlas.add(n, tone(Image.open(part(n)).convert("RGBA"), (70, 80, 34), 0.5), height(n, 1800), 340)
    return atlas.write()


def outback():
    atlas = Atlas("outback", 2048, 1536, 0.84)
    gum = [((0.575, 0.85), (0.56, 0.31), 0.055), ((0.775, 0.82), (0.685, 0.405), 0.05), ((0.265, 0.84), (0.235, 0.3), 0.07), ((0.42, 0.79), (0.385, 0.41), 0.05), ((0.375, 0.43), (0.35, 0.085), 0.045)]
    colours = [(132, 108, 78), (118, 92, 66), (106, 84, 64), (122, 78, 50), (138, 120, 92)]
    dead = [tone(cut("shrub_02", *g), colours[i], 1, 0.6, 1.25) for i, g in enumerate(gum)]
    for i in (0, 1, 3):
        atlas.add(f"gum{i}", dead[i], 0.13, 220)
    scene = fresh()
    rng = random.Random(11)
    g = scan("grass_medium_02", dry=True)
    for name, piece in [("straw0", "e"), ("straw1", "d"), ("straw2", "c"), ("straw3", "b")]:
        shoot(scene, [g[piece]], False, 1700, name)
    # A tussock is several plants grown into one.
    crowd = [lifted(g[rng.choice(["b", "c", "d"])], rng.random() * math.tau, rng.uniform(0.8, 1.1), (rng.uniform(-0.12, 0.12), rng.uniform(-0.1, 0.1), 0)) for _ in range(9)]
    shoot(scene, crowd, False, 1500, "tussock0")
    crowd = [lifted(g[rng.choice(["a", "b", "c"])], rng.random() * math.tau, rng.uniform(0.7, 1.1), (rng.uniform(-0.16, 0.16), rng.uniform(-0.1, 0.1), 0)) for _ in range(11)]
    shoot(scene, crowd, False, 1500, "tussock1")
    r = scan("wild_rooibos_bush")
    shoot(scene, [r["d"]], False, 1300, "rooibos0")
    shoot(scene, [r["e"]], False, 1400, "rooibos1")
    s = scan("searsia_lucida")
    shoot(scene, [s["g"]], False, 700, "searsia0")
    b = scan("dry_branches_medium_01")
    for name, piece in [("ostick0", "a"), ("ostick1", "b"), ("ostick2", "c")]:
        shoot(scene, [b[piece]], True, 1100, name)
    d = scan("bark_debris_01")
    shoot(scene, [d["c"]], True, 1100, "obark0")
    shoot(scene, [d["b"]], True, 1100, "obark1")
    leaves = [leaf_mesh(f"o{i}", image, 0.13, 0.5) for i, image in enumerate(dead)]
    litter = [(leaf, 24, 1, True) for leaf in leaves] + [(b["c"], 5, 0.2, False), (b["b"], 5, 0.2, False), (d["c"], 5, 0.3, False)]
    patch(scene, rng, 0.45, litter, "olitter0", 900)
    patch(scene, rng, 0.45, litter, "olitter1", 900)
    grasses = [g[k] for k in ["a", "b", "c", "d", "e"]]
    for i in range(2):
        bank(scene, rng, 0.6, 0.12, [(p, 9, 0.3 if k > 1 else 0.2) for k, p in enumerate(grasses)] + ([(r["e"], 2, 0.24)] if i else []), f"obank{i}", 1000)
    patch(scene, rng, 0.55, [(p, 26, 0.16 / tall_of(p), False) for p in grasses] + [(leaf, 12, 1, True) for leaf in leaves] + [(b["c"], 5, 0.2, False)], "othatch", 800, lobes=0.5)
    part = lambda n: f"{OUT}/parts/{n}.png"
    height = lambda n, px: Image.open(part(n)).height / px
    straw = (158, 136, 92)
    for n, px in [("straw0", 400), ("straw1", 300), ("straw2", 300), ("straw3", 240)]:
        atlas.add(n, tone(Image.open(part(n)).convert("RGBA"), straw, 0.8), height(n, 1700), px)
    for n, px in [("tussock0", 320), ("tussock1", 300)]:
        atlas.add(n, tone(Image.open(part(n)).convert("RGBA"), straw, 0.8), height(n, 1500), px)
    for n in ["obank0", "obank1"]:
        atlas.add(n[1:], tone(Image.open(part(n)).convert("RGBA"), straw, 0.8), height(n, 1000), 330)
    atlas.add("thatch", tone(Image.open(part("othatch")).convert("RGBA"), (146, 122, 84), 0.7), height("othatch", 800), 460)
    atlas.add("rooibos0", part("rooibos0"), height("rooibos0", 1300), 340)
    atlas.add("rooibos1", part("rooibos1"), height("rooibos1", 1400), 300)
    atlas.add("searsia0", part("searsia0"), height("searsia0", 700), 380)
    for n in ["ostick0", "ostick1", "ostick2"]:
        im = Image.open(part(n)).convert("RGBA")
        if im.height > im.width:
            im = im.rotate(90, expand=True)
        atlas.add(n.replace("ostick", "stick"), tone(im, (116, 98, 82), 0.8).rotate(90, expand=True), im.width / 1100, 400)
    atlas.add("bark0", tone(Image.open(part("obark0")).convert("RGBA"), (122, 98, 78), 0.7), height("obark0", 1100), 180)
    atlas.add("bark1", tone(Image.open(part("obark1")).convert("RGBA"), (122, 98, 78), 0.7), height("obark1", 1100), 180)
    for n in ["olitter0", "olitter1"]:
        atlas.add(n[1:], part(n), height(n, 900), 380)
    return atlas.write()


def glacier():
    atlas = Atlas("glacier", 1024, 512, 0.7)
    if not os.path.exists(f"{OUT}/parts/straw0.png"):
        raise SystemExit("the glacier's dead stems are the outback's: render that first")
    part = lambda n: Image.open(f"{OUT}/parts/{n}.png").convert("RGBA")
    grey = (128, 114, 92)
    for n, px in [("straw0", 300), ("straw1", 220), ("straw2", 220), ("straw3", 180)]:
        im = part(n)
        atlas.add(n, tone(im, grey, 0.9, 0.7), im.height / 1700, px)
    for n in ["ostick0", "ostick1"]:
        im = part(n)
        if im.height > im.width:
            im = im.rotate(90, expand=True)
        atlas.add(n[1:], tone(im, (96, 90, 84), 0.8, 0.6).rotate(90, expand=True), im.width / 1100, 420)
    im = part("rooibos1")
    atlas.add("rooibos1", tone(im, (92, 80, 68), 0.9, 0.5), im.height / 1400, 260)
    return atlas.write()


def twig(points, radius, material):
    """A bent stick through `points`, thinning to its end."""
    curve = bpy.data.curves.new("twig", "CURVE")
    curve.dimensions = "3D"
    curve.bevel_depth = radius
    curve.bevel_resolution = 1
    line = curve.splines.new("POLY")
    line.points.add(len(points) - 1)
    for i, p in enumerate(points):
        line.points[i].co = (*p, 1)
        line.points[i].radius = 1 - 0.75 * i / (len(points) - 1)
    curve.materials.append(material)
    o = bpy.data.objects.new("twig", curve)
    bpy.context.scene.collection.objects.link(o)
    return o


def spray(rng, leaves, gum, bark):
    """
    The end of a branch in a frame one across, growing up out of the bottom middle: a stem, its side
    shoots, their shoots, and small leaves down all of them. A gum's leaves hang.
    """
    made = []

    def leaf(at, heading, size):
        source = rng.choice(leaves)
        if gum:
            # Straight down the card is not down in the world: the card hangs. They trail along it.
            heading = heading * 0.35 + rng.uniform(-0.5, 0.5)
        o = source.copy()
        bpy.context.scene.collection.objects.link(o)
        flat = Matrix.Rotation(math.pi / 2 + rng.uniform(-0.7, 0.7), 4, "X") @ Matrix.Rotation(rng.uniform(-0.7, 0.7), 4, "Y")
        o.matrix_world = Matrix.Translation(at) @ Matrix.Rotation(heading, 4, "Y") @ flat @ Matrix.Scale(size, 4) @ Matrix.Translation((0, 0.5, 0))
        made.append(o)

    def shoot_out(x, z, heading, long, depth):
        n = 5
        bow = rng.uniform(-0.35, 0.35)
        points, headings = [], []
        for i in range(n + 1):
            points.append((x, rng.uniform(-0.03, 0.03), z))
            headings.append(heading)
            x += math.sin(heading) * long / n
            z += math.cos(heading) * long / n
            heading += bow / n
        made.append(twig(points, [0.009, 0.005, 0.0028][depth], bark))
        at = lambda t: (points[min(n - 1, int(t * n))], points[min(n, int(t * n) + 1)], t * n - min(n - 1, int(t * n)), headings[min(n, int(t * n))])
        if depth < 2:
            count = [9, 4][depth]
            for i in range(count):
                a, b, f, h = at(0.12 + 0.86 * i / count)
                side = 1 if i % 2 else -1
                shoot_out(a[0] + (b[0] - a[0]) * f, a[2] + (b[2] - a[2]) * f, h + side * rng.uniform(0.6, 1.05) * (0.7 if gum else 1), long * rng.uniform(0.38, 0.56) * (1.12 - 0.35 * i / count), depth + 1)
        size = (0.115 if gum else 0.092) * [1.05, 1, 0.95][depth]
        count = max(4, round(long / (0.02 if gum else 0.024)))
        for i in range(count):
            t = 0.18 + 0.82 * i / count
            if depth == 0 and t < 0.45:
                continue
            a, b, f, h = at(t)
            leaf((a[0] + (b[0] - a[0]) * f, a[1] + rng.uniform(-0.05, 0.05), a[2] + (b[2] - a[2]) * f), h + (1 if i % 2 else -1) * rng.uniform(0.5, 1.2), size * rng.uniform(0.7, 1.2))

    shoot_out(0, -0.5, rng.uniform(-0.08, 0.08), 0.74, 0)
    return made


def crowns():
    """The leaves of the trees: four sprays a kind, foot at the top of each quarter (`Trees.ts`), pale, to be tinted."""
    vinca = [((0.32, 0.965), (0.6, 0.82), 0.085), ((0.605, 0.965), (0.865, 0.82), 0.085), ((0.155, 0.41), (0.235, 0.225), 0.055)]
    slim = [((0.575, 0.85), (0.56, 0.31), 0.055), ((0.775, 0.82), (0.685, 0.405), 0.05), ((0.265, 0.84), (0.235, 0.3), 0.07), ((0.42, 0.79), (0.385, 0.41), 0.05)]
    for kind, cuts, pale in [("broadleaf", [("periwinkle_plant", c) for c in vinca], 150), ("eucalypt", [("shrub_02", c) for c in slim], 172)]:
        scene = fresh()
        rng = random.Random(5)
        gum = kind == "eucalypt"
        leaves = []
        for i, (plant, (base, tip, half)) in enumerate(cuts):
            image = tone(cut(plant, base, tip, half), None, saturation=0.7, contrast=1.1)
            # One leaf in ten is on its way out.
            for curl in (0.35, -0.3) if gum else (0.35, -0.3, 0.2, 0.45, -0.2) if i < 2 else (0.3,):
                leaves.append(leaf_mesh(f"{kind}{i}{curl}", image, 1.0, curl))
        flat = Image.new("RGBA", (4, 4), (84, 66, 48, 255))
        flat.save(f"{OUT}/parts/twig.png")
        bark = cutout("twig", f"{OUT}/parts/twig.png")
        sheet = np.zeros((2048, 2048, 4), np.float32)
        for c in range(4):
            name = f"spray-{kind}{c}"
            if not (REUSE and os.path.exists(f"{OUT}/parts/{name}.png")):
                made = spray(rng, leaves, gum, bark)
                looked_at(scene, made, name)
                for o in made:
                    bpy.data.objects.remove(o)
            a = np.asarray(Image.open(f"{OUT}/parts/{name}.png").convert("RGBA")).astype(np.float32)[::-1].copy()
            a[..., :3] = np.clip(a[..., :3] * pale / (a[..., 1] * a[..., 3]).sum() * a[..., 3].sum(), 0, 255)
            y, x = (c // 2) * 1024, (c % 2) * 1024
            sheet[y : y + 1024, x : x + 1024] = a
            # Clear at the frame's edge, so no quarter shows in the next one.
            sheet[[y, y + 1, y + 1022, y + 1023], x : x + 1024, 3] = 0
            sheet[y : y + 1024, [x, x + 1, x + 1022, x + 1023], 3] = 0
        print(kind, "covers", float((sheet[..., 3] > 107).mean()))
        Image.fromarray(bled(sheet), "RGBA").save(f"{OUT}/{kind}.png")


def looked_at(scene, objects, name):
    """A frame one across, from the front, 1024 square."""
    cam = bpy.data.objects.new("cam", bpy.data.cameras.new("cam"))
    scene.collection.objects.link(cam)
    cam.data.type = "ORTHO"
    cam.data.ortho_scale = 1.0
    cam.location = Vector((0, -5, 0))
    cam.rotation_euler = (math.pi / 2, 0, 0)
    scene.camera = cam
    scene.render.resolution_x = scene.render.resolution_y = 1024
    for o in scene.objects:
        if o.type in ("MESH", "CURVE"):
            o.hide_render = o not in objects
    scene.render.filepath = f"{OUT}/parts/{name}.png"
    bpy.ops.render.render(write_still=True)
    bpy.data.objects.remove(cam)


def main():
    os.makedirs(f"{OUT}/parts", exist_ok=True)
    kept = f"{OUT}/cells.json"
    cells = json.load(open(kept)) if os.path.exists(kept) else {}
    if "crowns" in WANTED:
        crowns()
    for name in [w for w in WANTED if w != "crowns"]:
        cells[name] = {"jungle": jungle, "outback": outback, "glacier": glacier}[name]()
    json.dump(cells, open(kept, "w"))
    n = lambda v: f"{v:.4f}".rstrip("0").rstrip(".")
    lines = [
        "// Written by tools/blender/plants.py: do not edit.",
        "",
        "/** One picture in a map's undergrowth atlas. Its foot is at `v[1]`. */",
        "export interface AtlasCell {",
        "  u: readonly [number, number];",
        "  v: readonly [number, number];",
        "  /** The real thing's size, in metres. */",
        "  tall: number;",
        "  wide: number;",
        "  /** How far left and right the picture reaches (0-1 of its width), in eighths of its height from the foot up. */",
        "  hull: readonly (readonly [number, number])[];",
        "}",
        "",
        "export const UNDERGROWTH_ATLAS = {",
    ]
    for name in ["jungle", "outback", "glacier"]:
        if name not in cells:
            continue
        lines.append(f"  {name}: {{")
        for key, c in cells[name].items():
            hull = ", ".join(f"[{n(a)}, {n(b)}]" for a, b in c["hull"])
            lines.append(f"    {key}: {{ u: [{n(c['u'][0])}, {n(c['u'][1])}], v: [{n(c['v'][0])}, {n(c['v'][1])}], tall: {n(c['tall'])}, wide: {n(c['wide'])}, hull: [{hull}] }},")
        lines.append("  },")
    lines += ["} as const satisfies Record<string, Record<string, AtlasCell>>;", ""]
    open(TABLE, "w").write("\n".join(lines))


main()
