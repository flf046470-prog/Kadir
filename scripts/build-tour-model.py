"""Furnish and light the SkySphere walkthrough model (concept visualization, not construction data).

  node scripts/build-architectural-model.mjs --shell .cache/shell.glb
  python scripts/build-tour-model.py --shell .cache/shell.glb --assets .cache/assets --out .cache/tour [--spp 128]

Needs `pip install bpy numpy pillow pyoidn`. Poly Haven (CC0) sources are downloaded into --assets on first use.
Coordinates below are three.js coordinates (Y up, metres); P() converts them to Blender's Z-up space.
"""
import argparse, json, math, os, sys, urllib.request
import bpy, bmesh
import numpy as np
import pyoidn
from mathutils import Matrix, Vector
from PIL import Image

ap = argparse.ArgumentParser()
ap.add_argument('--shell', required=True); ap.add_argument('--assets', required=True); ap.add_argument('--out', required=True)
ap.add_argument('--spp', type=int, default=128); ap.add_argument('--size', type=int, default=2048)
ap.add_argument('--preview', help='render a Cycles still instead of baking')
A = ap.parse_args()
os.makedirs(A.out, exist_ok=True); os.makedirs(A.assets, exist_ok=True)
rng = np.random.default_rng(7)

# ---------------------------------------------------------------- CC0 sources
def fetch(url, path):
    if not os.path.exists(path):
        os.makedirs(os.path.dirname(path), exist_ok=True)
        data = urllib.request.urlopen(urllib.request.Request(url, headers={'User-Agent': 'skysphere-model-build'}), timeout=90).read()
        with open(path, 'wb') as f: f.write(data)
    return path
def files(slug): return json.load(open(fetch(f'https://api.polyhaven.com/files/{slug}', f'{A.assets}/{slug}.json')))
def tex(slug, kind):
    p = f'{A.assets}/tex/{slug}-{kind}.jpg'
    return p if os.path.exists(p) else fetch(files(slug)[kind]['1k']['jpg']['url'], p)
def model(slug):
    f = files(slug)['gltf']['1k']['gltf']
    for k, v in f['include'].items(): fetch(v['url'], f'{A.assets}/{slug}/{k}')
    return fetch(f['url'], f'{A.assets}/{slug}/{slug}.gltf')

bpy.ops.wm.read_factory_settings(use_empty=True)
S = bpy.context.scene
def P(x, y, z): return Vector((x, -z, y))

# ---------------------------------------------------------------- materials
MATS = {}
def principled(name, color, rough=.6, metal=0, emit=None, strength=0):
    m = bpy.data.materials.new(name); m.use_nodes = True
    b = m.node_tree.nodes['Principled BSDF']
    b.inputs['Base Color'].default_value = (*color, 1); b.inputs['Roughness'].default_value = rough; b.inputs['Metallic'].default_value = metal
    if emit: b.inputs['Emission Color'].default_value = (*emit, 1); b.inputs['Emission Strength'].default_value = strength
    m['tile'] = 1.0; MATS[name] = m; return m
def lin(h):
    c = np.array([int(h[i:i+2], 16) for i in (1, 3, 5)]) / 255
    return tuple(float(v) for v in np.where(c < .04045, c / 12.92, ((c + .055) / 1.055) ** 2.4))
def textured(name, slug, tile, target=None, keep=.35, contrast=1., normal=.8, rough=1., size=1024):
    """target: sRGB colour the diffuse map is recoloured to; keep: share of the source hue that survives."""
    d = np.asarray(Image.open(tex(slug, 'Diffuse')).convert('RGB').resize((size, size), Image.LANCZOS)).astype(float) / 255
    if target:
        t = np.array([int(target[i:i+2], 16) for i in (1, 3, 5)]) / 255
        lum = d.mean(2, keepdims=True); f = 1 + (lum / lum.mean() - 1) * contrast
        d = t * f * (1 - keep) + d / d.mean((0, 1)) * t * keep
    dp = f'{A.out}/{name.replace(" ", "_")}_diff.png'; Image.fromarray((d.clip(0, 1) * 255).astype('uint8')).save(dp)
    arm = np.asarray(Image.open(tex(slug, 'arm')).convert('RGB').resize((size, size), Image.LANCZOS)).astype(float)
    r = (arm[..., 1] * rough).clip(0, 255); mr = np.stack([np.full_like(r, 255), r, np.zeros_like(r)], -1).astype('uint8')
    rp = dp.replace('_diff', '_mr'); Image.fromarray(mr).save(rp)
    np_ = dp.replace('_diff', '_nor'); Image.open(tex(slug, 'nor_gl')).convert('RGB').resize((size, size), Image.LANCZOS).save(np_)
    m = principled(name, (1, 1, 1), 1); n, l = m.node_tree.nodes, m.node_tree.links; b = n['Principled BSDF']
    def img(p, data):
        t = n.new('ShaderNodeTexImage'); t.image = bpy.data.images.load(p)
        if data: t.image.colorspace_settings.name = 'Non-Color'
        return t
    l.new(img(dp, 0).outputs[0], b.inputs['Base Color'])
    sep = n.new('ShaderNodeSeparateColor'); l.new(img(rp, 1).outputs[0], sep.inputs[0]); l.new(sep.outputs[1], b.inputs['Roughness']); l.new(sep.outputs[2], b.inputs['Metallic'])
    nm = n.new('ShaderNodeNormalMap'); nm.inputs[0].default_value = normal; l.new(img(np_, 1).outputs[0], nm.inputs[1]); l.new(nm.outputs[0], b.inputs['Normal'])
    m['tile'] = float(tile); return m

textured('Timber flooring', 'laminate_floor_02', 2.0, '#b39470', .5, 1.1, .7, 1.0)
textured('Ceiling timber', 'wood_planks', 1.8, '#b08c64', .5, 1., .8)
textured('Warm timber', 'oak_veneer_01', 1.1, '#a9845a', .5, 1., .5, .9)
textured('Dark oak', 'oak_veneer_01', .9, '#5d4029', .4, 1.2, .5, .75, 512)
textured('Natural stone', 'rock_face', 2.6, '#a79d8c', .4, 1.15, .9)
textured('Hearth stone', 'rustic_stone_wall', 1.9, '#a3978a', .55, 1.2, 1.1)
textured('Warm plaster', 'beige_wall_001', 2.2, '#d9d0c0', .3, 1., .6, 1., 512)
textured('Living roof', 'grass_ground', 3., '#7f8a55', .5, size=512)
textured('Deck', 'wood_floor_deck', 2., '#a58a6b', .4, size=512)
textured('Woven linen', 'rough_linen', .55, '#cfc3b0', .0, .8, .7, 1., 512)
textured('Sofa linen', 'rough_linen', .42, '#bdb2a1', .0, .9, .9)
textured('Wool rug', 'curly_teddy_natural', .5, '#cbbfab', .2, 1.35, 1.2)
for n, c in (('Cushion rust', '#8d5236'), ('Cushion olive', '#676a49'), ('Cushion ecru', '#ddd2bd')): textured(n, 'rough_linen', .3, c, .0, .9, .9, 1., 256)
principled('Bronze frames', lin('#3b352c'), .38, .8); principled('Brushed brass', lin('#b08d55'), .32, .9)
principled('Porcelain', lin('#e9e5d9'), .2); principled('Kitchen stone', lin('#2f312c'), .25)
principled('Olive foliage', lin('#5c6d46'), .8); principled('Soil', lin('#3a2d22'), 1); principled('Soot', lin('#15110f'), .95)
principled('Clay pot', lin('#8f8375'), .75); principled('Paper', lin('#e6decb'), .9)
principled('Book blue', lin('#2f4650'), .6); principled('Book sand', lin('#a88c62'), .6); principled('Book clay', lin('#7a4031'), .6)
principled('Warm light', lin('#ffe7be'), .5, 0, lin('#ffcf94'), 6); principled('Embers', lin('#2a0f06'), 1, 0, (1, .22, .03), 9)
principled('Lamp shade', lin('#e8dcc4'), .9, 0, lin('#ffce94'), 1.6)
g = principled('Architectural glazing', (.72, .82, .8), .03); g.node_tree.nodes['Principled BSDF'].inputs['Alpha'].default_value = .12; g.surface_render_method = 'BLENDED'
ALIAS = {'Glass': 'Architectural glazing', 'Courtyard basin': 'Soil'}

# ---------------------------------------------------------------- mesh helpers (three.js coordinates)
def add(name, verts, faces, mat, uv=None, smooth=True, living=True):
    me = bpy.data.meshes.new(name); me.from_pydata([P(*v) for v in verts], [], [tuple(map(int, f)) for f in faces]); me.validate(); me.update()
    o = bpy.data.objects.new(name, me); S.collection.objects.link(o); me.materials.append(MATS[mat]); me.shade_smooth() if smooth else me.shade_flat()
    lay = me.uv_layers.new(name='UVMap')
    if uv is not None:
        idx = np.empty(len(me.loops), int); me.loops.foreach_get('vertex_index', idx); fi = np.repeat(np.arange(len(me.polygons)), [p.loop_total for p in me.polygons])
        lay.data.foreach_set('uv', uv(idx, fi).astype('f').ravel())
    else: boxuv(o)
    o['living'] = living; return o
def boxuv(o):
    """World-scale box projection; timber grain follows the longest side of the object."""
    me = o.data; n = len(me.loops); idx = np.empty(n, int); me.loops.foreach_get('vertex_index', idx)
    co = np.empty(len(me.vertices) * 3); me.vertices.foreach_get('co', co); co = co.reshape(-1, 3)
    no = np.empty(len(me.polygons) * 3); me.polygons.foreach_get('normal', no); no = np.abs(no.reshape(-1, 3))
    tot = np.empty(len(me.polygons), int); me.polygons.foreach_get('loop_total', tot); ax = np.repeat(no.argmax(1), tot); c = co[idx]
    ext = np.ptp(co, axis=0); uv = np.empty((n, 2)); off = rng.random(2)
    for a in range(3):
        u, v = [i for i in range(3) if i != a]
        if ext[v] > ext[u] * 1.05: u, v = v, u      # u = long side
        k = ax == a; uv[k, 0] = c[k, u]; uv[k, 1] = c[k, v]
    m = me.materials[0]; t = m.get('tile', 1.)
    if m.name in ('Warm timber', 'Dark oak'): uv = uv[:, ::-1]   # veneer grain runs along V
    if not me.uv_layers: me.uv_layers.new(name='UVMap')
    me.uv_layers[0].data.foreach_set('uv', (uv / t + off).astype('f').ravel())
def grid_box(h, r, n=(10, 6, 10), puff=0.):
    """Rounded, softly inflated box. Returns local vertices, quads, and per-face-corner uv source."""
    h = np.array(h, float); V, F, base = [], [], 0
    for a in range(3):
        b, c = (a + 1) % 3, (a + 2) % 3
        for sgn in (-1, 1):
            s = [np.linspace(-1, 1, n[k] + 1) for k in (b, c)]; s = [np.sign(t) * np.abs(t) ** .55 for t in s]
            B, C = np.meshgrid(*s, indexing='ij'); q = np.empty((*B.shape, 3)); q[..., a] = sgn; q[..., b] = B; q[..., c] = C
            V.append((q * h).reshape(-1, 3)); w = n[c] + 1
            for i in range(n[b]):
                for j in range(n[c]):
                    f = [base + i * w + j, base + (i + 1) * w + j, base + (i + 1) * w + j + 1, base + i * w + j + 1]; F.append(f if sgn > 0 else f[::-1])
            base += B.size
    V = np.concatenate(V); inner = np.clip(V, -(h - r), h - r); d = V - inner; L = np.linalg.norm(d, axis=1, keepdims=True); V = np.where(L > 1e-9, inner + d / np.maximum(L, 1e-9) * r, V)
    q = V / h; 
    for a in range(3):
        b, c = (a + 1) % 3, (a + 2) % 3; V[:, a] += np.sign(q[:, a]) * np.abs(q[:, a]) ** 3 * puff * h[a] * (1 - q[:, b] ** 2) * (1 - q[:, c] ** 2)
    return V, np.array(F)
def solid(name, V, F, mat, fn=lambda v: v, tile=None, living=True):
    """UVs come from the undeformed shape, geometry from fn(V)."""
    t = tile or MATS[mat].get('tile', 1.); nrm = np.cross(V[F[:, 1]] - V[F[:, 0]], V[F[:, 2]] - V[F[:, 1]]); axf = np.abs(nrm).argmax(1); off = rng.random(2)
    W = fn(V.copy()); 
    o = add(name, W, F, mat, lambda idx, fi: np.where((axf[fi] == 0)[:, None], V[idx][:, [2, 1]], np.where((axf[fi] == 1)[:, None], V[idx][:, [0, 2]], V[idx][:, [0, 1]])) / t + off, living=living)
    bm = bmesh.new(); bm.from_mesh(o.data); bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=1e-4); bmesh.ops.recalc_face_normals(bm, faces=bm.faces); bm.to_mesh(o.data); bm.free(); return o
def rot(a): c, s = math.cos(a), math.sin(a); return np.array([[c, 0, s], [0, 1, 0], [-s, 0, c]])
def place(x, y, z, ry=0, tilt=0):
    c, s = math.cos(tilt), math.sin(tilt); T = rot(ry) @ np.array([[1, 0, 0], [0, c, -s], [0, s, c]]); return lambda v: v @ T.T + (x, y, z)
def box(name, x, y, z, w, h, d, mat, r=.008, ry=0, puff=0, n=(2, 2, 2)): V, F = grid_box((w / 2, h / 2, d / 2), min(r, w / 2.2, h / 2.2, d / 2.2), n, puff); return solid(name, V, F, mat, place(x, y, z, ry))
def lathe(name, x, y, z, prof, mat, seg=48):
    prof = np.array(prof, float); a = np.linspace(0, 2 * np.pi, seg + 1); V = np.array([[r * math.cos(t), h, r * math.sin(t)] for r, h in prof for t in a]); w = seg + 1
    F = np.array([[i * w + j, (i + 1) * w + j, (i + 1) * w + j + 1, i * w + j + 1] for i in range(len(prof) - 1) for j in range(seg)])
    L = np.concatenate([[0], np.cumsum(np.linalg.norm(np.diff(prof, axis=0), axis=1))]); R = prof[:, 0].max(); t = MATS[mat].get('tile', 1.)
    flat = np.repeat(np.abs(np.gradient(prof[:, 1])) < np.abs(np.gradient(prof[:, 0])), w)
    U = np.where(flat[:, None], V[:, [0, 2]], np.stack([np.tile(a * R, len(prof)), np.repeat(L, w)], 1)) / t
    return add(name, V + (x, y, z), F, mat, lambda idx, fi: U[idx])

# ---------------------------------------------------------------- house shell
def imported(path):
    before = set(bpy.data.objects); bpy.ops.import_scene.gltf(filepath=path); return [o for o in bpy.data.objects if o not in before]
OUTSIDE = ('Foundation', 'Green roof', 'Roof edge', 'Terrace', 'Timber terrace', 'Garden', 'Open entry', 'Door handle', 'Dome crown', 'Dome rib')
bpy.ops.object.select_all(action='DESELECT')
for o in imported(A.shell):
    if o.type != 'MESH': continue
    mw = o.matrix_world.copy(); o.parent = None; o.data = o.data.copy(); o.data.transform(mw); o.matrix_world = Matrix(); name = o.name; mat = o.data.materials[0].name.split('.')[0]
    if name.startswith(('Olive trunk', 'Olive branch', 'Radial')): mat = 'Warm timber'
    if name.startswith('Courtyard soil'): mat = 'Soil'
    if name.startswith('Green roof') and max(v.co.z for v in o.data.vertices) < 3.3: mat, name = 'Ceiling timber', 'Ceiling'; o.name = name
    if name.startswith(('Timber terrace', 'Exterior terrace')): mat = 'Deck'
    if name.startswith('Interior floor') or name == 'Ceiling':   # one clean face each: no hidden undersides, no lightmap seams
        ro, ri, y = (9.35, 0, .2) if name != 'Ceiling' else (9.6, 3.15, 3.21); t = np.linspace(0, 2 * np.pi, 97)[:-1]; ring = [P(ro * math.sin(q), y, ro * math.cos(q)) for q in t]; me = bpy.data.meshes.new(name)
        if ri: me.from_pydata(ring + [P(ri * math.sin(q), y, ri * math.cos(q)) for q in t], [], [(i, 96 + i, 96 + (i + 1) % 96, (i + 1) % 96) for i in range(96)])
        else: me.from_pydata(ring, [], [tuple(range(96))])
        me.update()
        if (me.polygons[0].normal.z > 0) == bool(ri): me.flip_normals()
        me.materials.append(None); o.data = me
    else:   # exported faces share no vertices; weld them so the unwrap yields whole islands
        bm = bmesh.new(); bm.from_mesh(o.data); bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=1e-4)
        if name.startswith(('Earth sheltered', 'Circular timber')): bmesh.ops.reverse_faces(bm, faces=bm.faces)   # seen, and lit, from inside
        bm.to_mesh(o.data); bm.free(); o.data.shade_smooth_by_angle(angle=math.radians(35)) if hasattr(o.data, 'shade_smooth_by_angle') else o.data.set_sharp_from_angle(angle=math.radians(35))
    o.data.materials[0] = MATS[ALIAS.get(mat, mat)]; boxuv(o)
    o['skip'] = name.startswith(OUTSIDE) or mat in ('Architectural glazing', 'Glass', 'Olive foliage', 'Warm light'); o['living'] = name.startswith('Interior floor')
for o in [o for o in bpy.data.objects if o.type != 'MESH']: bpy.data.objects.remove(o)

# ---------------------------------------------------------------- living room
FL, CX, CZ = .2, 5.2, 3.3
def arc(r, y, deg):   # local x -> along the arc, z -> outwards
    a0 = math.radians(deg)
    def f(v): R = r + v[:, 2]; a = a0 + v[:, 0] / r; return np.stack([CX + R * np.cos(a), y + v[:, 1], CZ + R * np.sin(a)], 1)
    return f
def crumple(V, k): return V + k * np.stack([np.sin(V[:, 2] * 19 + V[:, 1] * 11), np.sin(V[:, 0] * 17 + V[:, 2] * 13 + 1), np.sin(V[:, 0] * 15 - V[:, 1] * 9)], 1)
def soft(name, h, r, n, puff, mat, fn, k=.004):
    V, F = grid_box(h, r, n, puff); ph = rng.random() * 6; return solid(name, V, F, mat, lambda v: fn(crumple(v + ph, k) - ph))
A0, A1, N, R = 59, 229, 5, 2.05; step = (A1 - A0) / N; seg = math.radians(step) * R / 2
V, F = grid_box((math.radians(A1 - A0) * R / 2 - .06, .05, .40), .02, (48, 1, 2)); solid('Sofa plinth', V, F, 'Dark oak', arc(R, FL + .07, (A0 + A1) / 2))
V, F = grid_box((math.radians(A1 - A0) * R / 2, .095, .5), .05, (56, 3, 6)); solid('Sofa frame', V, F, 'Sofa linen', arc(R, FL + .215, (A0 + A1) / 2))
Rb = R + .42; V, F = grid_box((math.radians(A1 - A0) * Rb / 2, .28, .12), .09, (56, 4, 4)); solid('Sofa back rail', V, F, 'Sofa linen', arc(Rb, FL + .44, (A0 + A1) / 2))
for i in range(N):
    a = A0 + step * (i + .5); soft('Seat cushion', (seg - .006, .10, .43), .06, (14, 5, 10), .22, 'Sofa linen', arc(R - .08, FL + .40, a))
    rb = R + .24; w = math.radians(step) * rb / 2 - .008; base = arc(rb, FL + .67, a)
    soft('Back cushion', (w, .235, .105), .085, (14, 8, 6), .30, 'Sofa linen', lambda v, base=base: base(np.stack([v[:, 0], v[:, 1], v[:, 2] + v[:, 1] * .28], 1)), .006)
def pillow(deg, s, mat, roll, lean=.38, r=R + .02):
    n = 14; t = np.linspace(-1, 1, n + 1); X, Y = np.meshgrid(t, t, indexing='ij'); pinch = 1 - .09 * (1 - (X * Y) ** 2) * np.maximum(X ** 2, Y ** 2); T = .3 * s * np.sqrt(np.clip((1 - X ** 4) * (1 - Y ** 4), 0, 1)) ** .8
    V = np.concatenate([np.stack([X * s * pinch, Y * s * pinch, sg * T], -1).reshape(-1, 3) for sg in (-1, 1)]); w = n + 1; q = np.array([[i * w + j, (i + 1) * w + j, (i + 1) * w + j + 1, i * w + j + 1] for i in range(n) for j in range(n)]); F = np.concatenate([q[:, ::-1], q + w * w])
    c, sn = math.cos(roll), math.sin(roll); a = math.radians(deg); f0 = place(CX + r * math.cos(a), FL + .5 + s * .93, CZ + r * math.sin(a), math.pi / 2 - a, lean)
    solid('Throw pillow', V, F, mat, lambda v: f0(np.stack([v[:, 0] * c - v[:, 1] * sn, v[:, 0] * sn + v[:, 1] * c, v[:, 2]], 1)))
for d, s, m, ro in ((68, .25, 'Cushion rust', .10), (79, .22, 'Cushion ecru', -.12), (124, .25, 'Cushion olive', .05), (136, .21, 'Cushion ecru', .22), (176, .24, 'Cushion rust', -.08), (209, .26, 'Cushion ecru', .06), (219, .22, 'Cushion olive', -.16)): pillow(d, s, m, ro)

lathe('Living rug', CX, FL + .002, CZ, [(2.41, 0), (2.40, .012), (2.36, .022), (1.2, .023), (0, .022)], 'Wool rug', 96)
lathe('Coffee table top', CX, FL + .33, CZ, [(0, 0), (.70, 0), (.745, .018), (.75, .045), (.735, .062), (.0, .062)], 'Dark oak', 72)
for i in range(28): a = i / 28 * 2 * math.pi; box('Table slat', CX + .47 * math.cos(a), FL + .175, CZ + .47 * math.sin(a), .05, .31, .028, 'Dark oak', .006, math.pi / 2 - a, n=(1, 1, 1))
lathe('Table drum', CX, FL + .02, CZ, [(.44, 0), (.44, .31)], 'Soot', 32)
T = FL + .392
def book(x, y, z, w, h, d, m, ry): box('Book pages', x, y + h / 2, z, w - .012, h - .008, d - .012, 'Paper', .002, ry, n=(1, 1, 1)); [box('Book cover', x, y + q, z, w, .004, d, m, .001, ry, n=(1, 1, 1)) for q in (.002, h - .002)]
book(CX - .30, T, CZ + .22, .33, .035, .25, 'Book blue', .5); book(CX - .29, T + .035, CZ + .22, .29, .028, .22, 'Book sand', .72); book(CX - .30, T + .063, CZ + .23, .22, .02, .16, 'Book clay', .35)
lathe('Stoneware vase', CX + .16, T, CZ + .30, [(0, 0), (.055, 0), (.095, .05), (.105, .11), (.075, .19), (.035, .235), (.034, .27), (.045, .285), (.036, .285), (.026, .24), (0, .2)], 'Clay pot', 40)
for i in range(11):   # dried stems
    a, l = i * 2.4, .28 + .05 * (i % 4); p0 = np.array((CX + .16, T + .2, CZ + .30)); p1 = p0 + (math.cos(a) * .13, l, math.sin(a) * .13)
    q = np.array([[-.0016, 0, 0], [.0016, 0, 0], [0, 0, .0022]]); add('Dried stem', np.concatenate([q + p0, q + p1]), [(0, 1, 4, 3), (1, 2, 5, 4), (2, 0, 3, 5)], 'Book sand')['skip'] = True
    V, F = grid_box((.012, .045, .012), .011, (3, 5, 3)); add('Dried bloom', V + p1, F, 'Paper')['skip'] = True

# Fireplace against the retaining wall, facing the seating.
fx, fz = 8.72, .9; front = 8.32
for s in (-1, 1): box('Fireplace pier', fx, FL + 1.5, fz + s * .975, .8, 3.0, .65, 'Hearth stone', .02)
box('Fireplace breast', fx, FL + 2.075, fz, .796, 1.85, 1.32, 'Hearth stone', .01); box('Fireplace base', fx, FL + .19, fz, .796, .38, 1.32, 'Hearth stone', .01)
box('Hearth slab', front - .02, FL + .40, fz, .5, .055, 2.5, 'Kitchen stone', .008); box('Hearth step', front - .05, FL + .185, fz, .34, .37, 2.3, 'Hearth stone', .015)
box('Oak mantel', front - .05, FL + 1.33, fz, .30, .13, 2.45, 'Dark oak', .012, n=(2, 2, 6))
box('Firebox back', 8.98, FL + .78, fz, .02, .8, 1.32, 'Soot', .002)
for s in (-1, 1): box('Firebox side', 8.68, FL + .78, fz + s * .645, .62, .8, .02, 'Soot', .002)
box('Firebox floor', 8.68, FL + .39, fz, .6, .02, 1.3, 'Soot', .002)
def log(x, y, z, L, r, ry, tilt=0, mat='Dark oak'):
    n = 12; a = np.linspace(0, 2 * np.pi, n + 1); xs = np.linspace(-L / 2, L / 2, 6); V = np.array([[u, r * (1 + .1 * math.sin(3 * t + u * 9)) * math.cos(t), r * (1 + .08 * math.sin(2 * t + 1)) * math.sin(t)] for u in xs for t in a]); w = n + 1
    F = [[i * w + j, i * w + j + 1, (i + 1) * w + j + 1, (i + 1) * w + j] for i in range(5) for j in range(n)]; c, s = math.cos(tilt), math.sin(tilt); G = lambda v: (np.stack([v[:, 0] * c - v[:, 1] * s, v[:, 0] * s + v[:, 1] * c, v[:, 2]], 1)) @ rot(ry).T + (x, y, z); off = rng.random(2)
    U = np.array([[t * r, u] for u in xs for t in a]) / .5 + off; add('Firewood', G(V), F, mat, lambda idx, fi: U[idx])
    for e in (0, 5): c0 = V[e * w:e * w + n]; add('Firewood end', G(c0), [list(range(n))[::(1 if e else -1)]], 'Warm timber')
for x, y, z, L, r, ry, t in ((8.62, .49, .72, .62, .05, 1.35, 0), (8.74, .49, 1.02, .66, .055, 1.8, 0), (8.68, .58, .88, .6, .048, .9, .06), (8.7, .59, .98, .55, .04, 2.4, -.05)): log(x, FL + y, z, L, r, ry, t, 'Soot')
V, F = grid_box((.16, .02, .36), .018, (4, 1, 8)); add('Ember bed', V + (8.68, FL + .415, fz), F, 'Embers')['skip'] = True
for i in range(9): log(8.05 + (i % 3) * .115 + (i // 3 % 2) * .05, FL + .075 + (i // 3) * .1, -.75, .42, .054, math.pi / 2, 0)   # stacked logs
lathe('Mantel vase', 8.25, FL + 1.395, 1.75, [(0, 0), (.05, 0), (.075, .06), (.07, .14), (.03, .2), (.032, .23), (.022, .23), (0, .18)], 'Porcelain', 32); lathe('Mantel bowl', 8.25, FL + 1.395, 1.45, [(0, .004), (.05, 0), (.11, .05), (.105, .052), (.05, .012), (0, .012)], 'Clay pot', 32)
# Framed landscape above the mantel: generated here, so no third-party artwork is involved.
W, H = 512, 340; y, x = np.mgrid[0:H, 0:W]; art = np.ones((H, W, 3)) * np.array([.86, .80, .70])
art += (y / H)[..., None] * np.array([.06, -.02, -.10])
for k, (base, amp, col) in enumerate(((150, 46, (.62, .60, .56)), (195, 30, (.44, .47, .44)), (238, 18, (.55, .38, .26)), (280, 12, (.25, .27, .22)))):
    edge = base - amp * sum(np.sin(x[0] * f * (k + 1.3) / 90 + k * 2.1 + f) / f for f in (1, 2.3, 4.1, 8.7)); art[y > edge] = col
art = (art + rng.normal(0, .018, art.shape)).clip(0, 1); ap_ = f'{A.out}/art.png'; Image.fromarray((art * 255).astype('uint8')).save(ap_)
am = principled('Landscape print', (1, 1, 1), .85); ti = am.node_tree.nodes.new('ShaderNodeTexImage'); ti.image = bpy.data.images.load(ap_); am.node_tree.links.new(ti.outputs[0], am.node_tree.nodes['Principled BSDF'].inputs['Base Color'])
U = np.array([(0, 0), (1, 0), (1, 1), (0, 1)]); ax_ = 8.288; add('Landscape print', [(ax_, FL + 1.68, fz - .55), (ax_, FL + 1.68, fz + .55), (ax_, FL + 2.41, fz + .55), (ax_, FL + 2.41, fz - .55)], [(0, 1, 2, 3)], 'Landscape print', lambda i, f: U[i], False)
for w, h, y_, z_ in ((1.16, .035, 1.665, 0), (1.16, .035, 2.425, 0), (.035, .795, 2.045, -.565), (.035, .795, 2.045, .565)): box('Print frame', 8.295, FL + y_, fz + z_, .04, h, w, 'Dark oak', .004, n=(1, 1, 1))

# Floor lamp, side table, curtain, planters.
lx, lz = 5.75, 6.35
lathe('Lamp foot', lx, FL, lz, [(.155, 0), (.155, .012), (.15, .022), (0, .022)], 'Bronze frames'); lathe('Lamp stem', lx, FL, lz, [(.011, .02), (.011, 1.5)], 'Brushed brass', 12)
lathe('Lamp drum', lx, FL + 1.32, lz, [(.235, 0), (.19, .30)], 'Lamp shade')['skip'] = True; lathe('Lamp drum inside', lx, FL + 1.32, lz, [(.187, .299), (.232, .001)], 'Lamp shade')['skip'] = True
def curtain(a0, a1, r=9.0, folds=16):
    n = folds * 8; aa = np.linspace(a0, a1, n + 1); ys = np.linspace(FL + .02, FL + 2.88, 7); V = []; Uv = []
    for y_ in ys:
        k = .55 + .45 * (1 - (y_ - FL) / 2.9)
        for i, t in enumerate(aa): rr = r + .055 * k * math.sin(i / 8 * 2 * math.pi) + .012 * math.sin(i * .37 + y_); V.append((rr * math.sin(t), y_, rr * math.cos(t))); Uv.append((i / n * folds * .27 / .55, y_ / .55))
    w = n + 1; F = [[i * w + j, i * w + j + 1, (i + 1) * w + j + 1, (i + 1) * w + j] for i in range(6) for j in range(n)]; Uv = np.array(Uv); add('Linen curtain', V, F, 'Woven linen', lambda i, f: Uv[i])
curtain(1.10, 1.255); curtain(.20, .30)
def pot(x, z, r, h, m='Clay pot'): lathe('Planter', x, FL, z, [(0, 0), (r * .74, 0), (r, h), (r * .92, h), (r * .88, h - .05), (0, h - .05)], m, 40); lathe('Planter soil', x, FL + h - .05, z, [(r * .9, 0), (0, .012)], 'Soil', 24)
def plant(slug, pick, x, y, z, ry, scale, ratio={}):
    new = imported(model(slug)); 
    for o in new:
        base = o.name.split('.')[0]
        if o.type != 'MESH' or not base.endswith(pick): bpy.data.objects.remove(o); continue
        if base in ratio: m = o.modifiers.new('d', 'DECIMATE'); m.ratio = ratio[base]; bpy.context.view_layer.objects.active = o; bpy.ops.object.modifier_apply(modifier='d')
        o.data = o.data.copy(); o.parent = None; o.matrix_world = Matrix(); o.data.transform(Matrix.Translation(P(x, y, z)) @ Matrix.Rotation(ry, 4, 'Z') @ Matrix.Scale(scale, 4)); o['living'] = True; o['skip'] = pick != 'chair'; o.data.materials[0]['foliage'] = True
pot(7.6, 4.3, .22, .42); plant('pachira_aquatica_01', '_a', 7.6, FL + .36, 4.3, .8, 1.25, {'pachira_aquatica_01_bark_a': .12, 'pachira_aquatica_01_leaves_a': .8})
pot(3.25, -.62, .19, .34, 'Porcelain'); plant('calathea_orbifolia_01', '_a', 3.25, FL + .29, -.62, .3, 1.55)
plant('mid_century_lounge_chair', 'chair', 7.05, FL + .02, 3.05, math.atan2(CX - 7.05, CZ - 3.05) + .25, .86)

# Recessed ceiling lights.
SPOTS = [(4.0, 1.4), (6.4, 1.3), (3.3, 4.2), (5.2, 3.3), (5.6, 6.3), (7.3, 4.2), (7.7, .9)]
SPOTS += [(-4.8, 0), (-6.2, -1.6), (-4.3, 4.5), (5.4, -4.6), (6.5, -2.4), (-5.2, -6), (0, 6.6), (0, -5.5)]
for x_, z_ in SPOTS: lathe('Downlight', x_, 3.19, z_, [(0, .0), (.045, 0)], 'Warm light', 16)['skip'] = True; lathe('Downlight trim', x_, 3.182, z_, [(.045, .006), (.062, 0), (.065, .02)], 'Bronze frames', 20)['skip'] = True

# ---------------------------------------------------------------- lighting for the bake
def light(kind, name, loc, energy, color, **k):
    d = bpy.data.lights.new(name, kind); d.energy = energy; d.color = color
    for a, v in k.items(): setattr(d, a, v)
    o = bpy.data.objects.new(name, d); o.location = P(*loc); S.collection.objects.link(o); return o
lamps = [light('SPOT', 'Down', (x_, 3.15, z_), 46 if z_ > 0 and x_ > 2 else 60, (1, .76, .5), spot_size=1.9, spot_blend=.9, shadow_soft_size=.05) for x_, z_ in SPOTS]
lamps.append(light('POINT', 'Lamp', (lx, FL + 1.45, lz), 40, (1, .7, .42), shadow_soft_size=.1)); lamps.append(light('POINT', 'Fire', (8.45, FL + .68, fz), 55, (1, .42, .13), shadow_soft_size=.14))
wash = light('AREA', 'Stone wash', (8.0, 3.12, fz), 22, (1, .74, .46), shape='RECTANGLE', size=.08, size_y=2.2); wash.rotation_euler = (0, math.radians(-14), 0); lamps.append(wash)
sun = light('SUN', 'Sun', (0, 20, 0), 6., (1, .87, .68), angle=.01); sun.rotation_euler = P(-15, 24, 21).to_track_quat('Z', 'Y').to_euler()
S.world = bpy.data.worlds.new('Sky'); S.world.use_nodes = True; nt = S.world.node_tree; bg = nt.nodes['Background']
tc = nt.nodes.new('ShaderNodeTexCoord'); sx = nt.nodes.new('ShaderNodeSeparateXYZ'); cr = nt.nodes.new('ShaderNodeValToRGB'); mr = nt.nodes.new('ShaderNodeMapRange'); mr.inputs[1].default_value = -1
nt.links.new(tc.outputs['Generated'], sx.inputs[0]); nt.links.new(sx.outputs[2], mr.inputs[0]); nt.links.new(mr.outputs[0], cr.inputs[0]); nt.links.new(cr.outputs[0], bg.inputs[0])
e = cr.color_ramp.elements; e[0].position = .49; e[0].color = (.17, .20, .15, 1); e[1].position = .51; e[1].color = (.95, .97, 1, 1); z1 = e.new(.8); z1.color = (.45, .66, 1, 1); SKY = 2.4; bg.inputs[1].default_value = SKY

S.render.engine = 'CYCLES'; S.cycles.device = 'CPU'; S.cycles.samples = A.spp; S.cycles.use_adaptive_sampling = True; S.cycles.adaptive_threshold = .02; S.cycles.max_bounces = 7; S.cycles.diffuse_bounces = 6; S.cycles.sample_clamp_indirect = 6; S.cycles.caustics_reflective = S.cycles.caustics_refractive = False
glazing = [o for o in bpy.data.objects if o.type == 'MESH' and o.data.materials[0].name == 'Architectural glazing']
if A.preview:
    for o in glazing: o.hide_render = True
    c = bpy.data.objects.new('cam', bpy.data.cameras.new('cam')); S.collection.objects.link(c); S.camera = c; c.data.lens_unit = 'FOV'; c.data.angle = math.radians(92)
    views = {'a': ((3.0, 1.86, .9), (7.3, 1.05, 2.5)), 'b': ((4.6, 1.75, 6.9), (6.6, 1.0, 1.6)), 'c': ((7.7, 1.8, 2.3), (4.3, .7, 3.6))}
    S.cycles.use_denoising = True; S.render.resolution_x, S.render.resolution_y = 960, 540; S.view_settings.exposure = -.6
    for k in A.preview.split(','): p, q = views[k]; c.location = P(*p); c.rotation_euler = (P(*q) - P(*p)).to_track_quat('-Z', 'Y').to_euler(); S.render.filepath = os.path.abspath(f'{A.out}/preview_{k}.png'); bpy.ops.render.render(write_still=True)
    sys.exit(0)

# ---------------------------------------------------------------- lightmaps
meshes = [o for o in bpy.data.objects if o.type == 'MESH']
def join(objs, name):
    bpy.ops.object.select_all(action='DESELECT'); 
    for o in objs:
        o.data.uv_layers[0].name = 'UVMap'
        for extra in list(o.data.uv_layers)[1:]: o.data.uv_layers.remove(extra)
        o.select_set(True)
    bpy.context.view_layer.objects.active = objs[0]; bpy.ops.object.join(); o = bpy.context.view_layer.objects.active; o.name = o.data.name = name; return o
plain = join([o for o in meshes if o.get('skip')], 'plain')
baked = {k: join([o for o in bpy.data.objects if o.type == 'MESH' and o is not plain and bool(o.get('living')) == v], k) for k, v in (('living', True), ('house', False))}
for o in bpy.data.objects:   # glass and lamp geometry must not block baked light
    if o is plain: o.hide_render = True
def pad(a, mask, n):
    """Grow island colours outwards so bilinear filtering never picks up empty texels."""
    a, mask = a.copy(), mask.copy()
    for _ in range(n):
        acc = np.zeros_like(a); w = np.zeros(mask.shape, 'f')
        for d in ((0, 1), (1, 0), (0, -1), (-1, 0)): m = np.roll(mask, d, (0, 1)); acc += np.roll(a, d, (0, 1)) * m[..., None]; w += m
        new = ~mask & (w > 0); a[new] = acc[new] / w[new][:, None]; mask |= new
    return a
def denoise(a, mask): return np.maximum(pyoidn.denoise(np.ascontiguousarray(pad(a, mask, 12)), filter_type='RTLightmap'), 0)
info = {}
for key, o in baked.items():
    me = o.data; lm = me.uv_layers.new(name='Light'); me.uv_layers.active = lm
    bpy.ops.object.select_all(action='DESELECT'); o.select_set(True); bpy.context.view_layer.objects.active = o
    bpy.ops.object.mode_set(mode='EDIT'); bpy.ops.mesh.select_all(action='SELECT'); bpy.ops.uv.smart_project(angle_limit=math.radians(60), island_margin=0, scale_to_bounds=False, area_weight=.5); bpy.ops.uv.select_all(action='SELECT'); bpy.ops.uv.average_islands_scale(); bpy.ops.uv.pack_islands(margin=.0012, margin_method='FRACTION', rotate=True, shape_method='AABB'); bpy.ops.object.mode_set(mode='OBJECT')
    img = bpy.data.images.new('bake_' + key, A.size, A.size, float_buffer=True, alpha=True); img.colorspace_settings.name = 'Non-Color'; img.generated_color = (0, 0, 0, 0)
    for m in me.materials:
        n = m.node_tree.nodes; t = n.get('bake') or n.new('ShaderNodeTexImage'); t.name = 'bake'; t.image = img; [setattr(q, 'select', False) for q in n]; t.select = True; n.active = t
    S.render.bake.margin = 0; S.render.bake.use_clear = True; total = 0; mask = None
    for passes, use_sun in (({'DIRECT', 'INDIRECT'}, False), ({'INDIRECT'}, True)):   # direct sun stays real-time in the engine
        sun.hide_render = not use_sun; bg.inputs[1].default_value = 0 if use_sun else SKY
        for l in lamps: l.hide_render = use_sun
        bpy.ops.object.bake(type='DIFFUSE', pass_filter=passes, target='IMAGE_TEXTURES')
        a = np.empty(A.size * A.size * 4, 'f'); img.pixels.foreach_get(a); a = a.reshape(A.size, A.size, 4); mask = a[..., 3] > .5 if mask is None else mask; total = total + denoise(a[..., :3], mask)
        if not total[mask].mean() > 0: raise RuntimeError(f'empty lightmap bake: {key}')
        print('BAKED', key, passes, float(total[mask].mean()), 'fill', float(mask.mean()), flush=True)
    total = pad(total, mask, 6)
    np.save(f'{A.out}/{key}.npy', total); peak = float(np.percentile(total[mask], 99.7)); v = (total / peak).clip(0, 1); v = np.where(v < .0031308, v * 12.92, 1.055 * v ** (1 / 2.4) - .055)
    im = Image.fromarray((v[::-1] * 255 + rng.random(v.shape)).clip(0, 255).astype('uint8'))
    im.save(f'{A.out}/light-{key}.webp', quality=88, method=6); im.resize((A.size // 2,) * 2, Image.BOX).save(f'{A.out}/light-{key}-mobile.webp', quality=88, method=6); info[key] = round(peak * math.pi, 4)
    for m in me.materials: b = m.node_tree.nodes.get('bake'); b and m.node_tree.nodes.remove(b)
json.dump(info, open(f'{A.out}/tour-lighting.json', 'w')); print('LIGHT', info)

# ---------------------------------------------------------------- export: one mesh per material and lightmap
for o in list(baked.values()) + [plain]:
    key = o.name; o.hide_render = False; o.data.uv_layers.active_index = 0; o.data.uv_layers[0].active_render = True
    bpy.ops.object.select_all(action='DESELECT'); o.select_set(True); bpy.context.view_layer.objects.active = o; bpy.ops.object.material_slot_remove_unused(); bpy.ops.mesh.separate(type='MATERIAL')
    for q in bpy.context.selected_objects:
        for k in list(q.keys()): del q[k]
        q.name = q.data.name = f'{key}:{q.data.materials[0].name}'
        if key != 'plain': q['lightmap'] = key
        bm = bmesh.new(); bm.from_mesh(q.data); loose = [v for v in bm.verts if not v.link_faces]; bmesh.ops.delete(bm, geom=loose, context='VERTS'); bm.to_mesh(q.data); bm.free()
bpy.ops.export_scene.gltf(filepath=f'{A.out}/tour.glb', export_format='GLB', export_extras=True, export_image_format='WEBP', export_image_quality=82, export_lights=False, export_cameras=False, export_apply=False, export_animations=False)
print('TRIANGLES', sum(len(p.vertices) - 2 for o in bpy.data.objects if o.type == 'MESH' for p in o.data.polygons), os.path.getsize(f'{A.out}/tour.glb'))
