"""The hut a crate is opened in: old boards, a lantern on a hook, the moon through a small window.

    python3.11 tools/treasure/hut.py look [out.png]     a picture of it, for judging
    python3.11 tools/treasure/hut.py mesh               the hut as the game draws it: hut.glb, and hut.blend for the bakes
    python3.11 tools/treasure/hut.py bake <floor|room|props> <lamp|glow>
    python3.11 tools/treasure/hut.py probe              what the chest and the kangaroo reflect
    python3.11 tools/treasure/hut.py grade              the bakes, cleaned of noise, as pictures

Nothing in the room moves but the chest, its coins and the kangaroo, so its light is worked out here once:
`lamp` is the room by lantern and moon with the chest shut, `glow` what a white light in the open chest adds.
The game adds the two, the second in the colour of what was drawn. Blender's -Y is the game's +Z.
"""
import math, os, random, sys
import bpy
from mathutils import Vector

WORK = os.environ.get('KC_TREASURE', '/tmp/kc-treasure')
W, BACK, FRONT, TOP = 2.1, 1.25, -3.7, 2.45
LANTERN = Vector((-0.98, -0.72, 1.2))   # where it stands on its hook; the flame is 9.5 cm up
FLAME = LANTERN + Vector((0, 0, 0.095))
WINDOW = (0.78, 1.36, 1.22, 1.92)      # x from, x to, z from, z to, in the back wall
random.seed(7)


def scanned(name, tile, rotate=False):
    m = bpy.data.materials.get(name)
    if m: return m
    m = bpy.data.materials.new(name); m.use_nodes = True
    n, l = m.node_tree.nodes, m.node_tree.links; b = n['Principled BSDF']
    def tex(kind, data=True):
        t = n.new('ShaderNodeTexImage'); t.image = bpy.data.images.load(f'{WORK}/textures/{name}_{kind}.jpg', check_existing=True)
        if data: t.image.colorspace_settings.name = 'Non-Color'
        return t
    d = tex('diff', False); l.new(d.outputs[0], b.inputs['Base Color'])
    s = n.new('ShaderNodeSeparateColor'); l.new(tex('arm').outputs[0], s.inputs[0]); l.new(s.outputs[1], b.inputs['Roughness'])
    k = n.new('ShaderNodeNormalMap'); k.inputs[0].default_value = 1.3; l.new(tex('nor_gl').outputs[0], k.inputs[1]); l.new(k.outputs[0], b.inputs['Normal'])
    return m


def plain(name, colour, rough=0.7, metal=0.0):
    m = bpy.data.materials.new(name); m.use_nodes = True; b = m.node_tree.nodes['Principled BSDF']
    b.inputs['Base Color'].default_value = (*colour, 1); b.inputs['Roughness'].default_value = rough; b.inputs['Metallic'].default_value = metal
    return m


def mesh(name, verts, faces, uvs, mat):
    me = bpy.data.meshes.new(name); me.from_pydata(verts, [], faces); layer = me.uv_layers.new(name='tile'); i = 0
    for f in uvs:
        for uv in f: layer.data[i].uv = uv; i += 1
    me.materials.append(mat); o = bpy.data.objects.new(name, me); bpy.context.collection.objects.link(o); me.update(); return o


def panel(name, corner, u, v, mat, tile, turn=False):
    """A flat piece of boarding, facing u x v. Its photograph is laid by place, so pieces of one wall join."""
    c, u, v = Vector(corner), Vector(u), Vector(v); pts = [c, c + u, c + u + v, c + v]
    uh, vh = u.normalized(), v.normalized()
    uv = [((p.dot(uh)) / tile, (p.dot(vh)) / tile) for p in pts]
    if turn: uv = [(b, a) for a, b in uv]
    return mesh(name, pts, [(0, 1, 2, 3)], [uv], mat)


def beam(name, a, b, size, mat, tile=1.6):
    """A squared timber from a to b, its edges knocked off, the grain along it."""
    a, b = Vector(a), Vector(b); d = b - a; L = d.length; bpy.ops.mesh.primitive_cube_add(size=1); o = bpy.context.object; o.name = name
    o.scale = (size[0], size[1], L); o.location = (a + b) / 2; o.rotation_euler = d.to_track_quat('Z', 'Y').to_euler(); bpy.ops.object.transform_apply(location=False, rotation=False, scale=True)
    mod = o.modifiers.new('b', 'BEVEL'); mod.width = 0.012; mod.segments = 2; bpy.ops.object.modifier_apply(modifier='b')
    layer = o.data.uv_layers[0]; layer.name = 'tile'; off = random.random()
    for p in o.data.polygons:
        n = p.normal
        for li in p.loop_indices:
            co = o.data.vertices[o.data.loops[li].vertex_index].co
            along = max(range(3), key=lambda k: abs(d[k])); across = next(k for k in (0, 1, 2) if k != along and k != max(range(3), key=lambda q: abs(n[q])))
            layer.data[li].uv = (off + co[along] / tile, off + co[across] / tile)
    o.data.materials.append(mat); return o


def thing(name, at, turn=0.0, scale=1.0, tilt=(0, 0), only=None):
    before = set(bpy.data.objects); bpy.ops.import_scene.gltf(filepath=f'{WORK}/models/{name}/{name}.gltf'); new = [o for o in bpy.data.objects if o not in before]
    root = bpy.data.objects.new(name + '_root', None); bpy.context.collection.objects.link(root)
    for o in new:
        if o.parent is None: o.parent = root
    root.location = at; root.scale = (scale,) * 3; root.rotation_euler = (tilt[0], tilt[1], turn)
    out = []
    for o in new:
        if o.type != 'MESH': continue
        if 'glass' in o.name: bpy.data.objects.remove(o); continue
        o.data.uv_layers[0].name = 'tile'; out.append(o)
    return out


def straw(count):
    """Loose straw, thickest round the foot of the chest and along the walls."""
    V, F, U = [], [], []
    for i in range(count):
        if i % 3:
            a = random.random() * math.tau; r = 0.95 + abs(random.gauss(0, 0.28)); x, y = math.cos(a) * 0.55 * r, math.sin(a) * 0.34 * r + 0.0
        else: x, y = random.uniform(-1.9, 1.9), random.uniform(-2.6, 1.15)
        L = random.uniform(0.04, 0.17); t = random.random() * math.tau; w = random.uniform(0.0012, 0.0026); z = random.uniform(0.002, 0.012); bend = random.uniform(-0.5, 0.5); k = len(V)
        for j in range(5):
            s = j / 4 - 0.5; tt = t + bend * s; px, py = x + math.cos(tt) * L * s, y + math.sin(tt) * L * s; nx, ny = -math.sin(tt) * w, math.cos(tt) * w; zz = z + 0.004 * (1 - 4 * s * s)
            V += [(px - nx, py - ny, zz), (px, py, zz + w), (px + nx, py + ny, zz)]
        for j in range(4):
            for e in (0, 1): F.append((k + j * 3 + e, k + j * 3 + 3 + e, k + j * 3 + 4 + e, k + j * 3 + 1 + e)); U.append([(random.random(), 0)] * 4)
    o = mesh('straw', V, F, U, plain('straw', (0.42, 0.29, 0.11), 0.55)); return o


def build():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    wall, floor = scanned('weathered_brown_planks', 1.5), scanned('dark_wooden_planks', 1.6)
    iron = plain('iron', (0.05, 0.045, 0.04), 0.55, 0.9)
    room, props = [], []
    x0, x1, z0, z1 = WINDOW
    H = TOP
    def back(n, a, b, c, d): room.append(panel(n, (b, BACK, c), (a - b, 0, 0), (0, 0, d - c), wall, 1.5))
    back('back_l', -W, x0, 0, H); back('back_r', x1, W, 0, H); back('back_u', x0, x1, z1, H); back('back_d', x0, x1, 0, z0)
    room.append(panel('left', (-W, BACK, 0), (0, FRONT - BACK, 0), (0, 0, H), wall, 1.5))
    room.append(panel('right', (W, FRONT, 0), (0, BACK - FRONT, 0), (0, 0, H), wall, 1.5))
    room.append(panel('front', (-W, FRONT, 0), (2 * W, 0, 0), (0, 0, H), wall, 1.5))
    room.append(panel('roof', (-W, BACK, H), (2 * W, 0, 0), (0, FRONT - BACK, 0), floor, 1.6, True))
    for o in room:   # The winding above is chosen by eye; what matters is that every panel faces in.
        n = o.data.polygons[0].normal; c = o.data.polygons[0].center
        if n.dot(Vector((0, -1.2, 1.2)) - c) < 0: o.data.flip_normals()
    ground = panel('floor', (-W, FRONT, 0), (2 * W, 0, 0), (0, BACK - FRONT, 0), floor, 1.6, True)
    wood = floor
    for y in (0.62, -0.75, -2.2): props.append(beam('beam', (-W, y, H - 0.09), (W, y, H - 0.09), (0.15, 0.18), wood))
    for x in (-W + 0.06, W - 0.06):
        for y in (BACK - 0.06, -0.75, FRONT + 0.06): props.append(beam('post', (x, y, 0), (x, y, H), (0.14, 0.14), wood))
    props.append(beam('skirt', (-W, BACK - 0.02, 0.06), (W, BACK - 0.02, 0.06), (0.04, 0.13), wood))
    props.append(beam('brace', (-W + 0.1, BACK - 0.06, 1.5), (-W + 0.95, BACK - 0.06, H - 0.02), (0.09, 0.1), wood))
    # The window: a frame, two bars, and the night outside it.
    f, y = 0.06, BACK - 0.01
    for a, b in (((x0 - f, y, z0), (x1 + f, y, z0)), ((x0 - f, y, z1), (x1 + f, y, z1)), ((x0, y, z0 + 0.03), (x0, y, z1 - 0.03)), ((x1, y, z0 + 0.03), (x1, y, z1 - 0.03))): props.append(beam('frame', a, b, (0.07, 0.07), wood))
    props.append(beam('bar', ((x0 + x1) / 2, y, z0), ((x0 + x1) / 2, y, z1), (0.024, 0.024), wood)); props.append(beam('bar', (x0, y, (z0 + z1) / 2), (x1, y, (z0 + z1) / 2), (0.024, 0.024), wood))
    # What somebody keeps in a hut.
    props += thing('wine_barrel_01', (-1.42, 0.68, 0), 0.6)
    props += thing('wooden_crate_01', (1.42, 0.86, 0.01), -0.12)
    props += thing('wooden_crate_01', (1.34, 0.88, 0.36), 0.09, 0.92)
    props += thing('wooden_bucket_01', (-1.55, -0.32, 0), 0.9)
    props += thing('wooden_stool_01', (1.62, -0.55, 0), 0.5)
    props += thing('wooden_axe_02', (-0.72, BACK - 0.13, 0.3), 0.1, 1.05, (0.2, 0.08))
    lamp = thing('Lantern_01', LANTERN, 0.5); props += lamp
    # Its hook: a chain of rings up to the beam.
    z = LANTERN.z + 0.285
    k = 0
    top = H
    while z < top:
        bpy.ops.mesh.primitive_torus_add(major_radius=0.011, minor_radius=0.0022, major_segments=12, minor_segments=6, location=(LANTERN.x, LANTERN.y, z + 0.009), rotation=(math.pi / 2, 0, (k % 2) * math.pi / 2)); r = bpy.context.object; r.scale = (1, 1.5, 1); r.name = 'chain'; r.data.uv_layers[0].name = 'tile'; r.data.materials.append(iron); props.append(r); z += 0.027; k += 1
    hay = straw(2600)
    # The chest itself, for its shadow and its light; the game draws its own.
    before = set(bpy.data.objects); bpy.ops.import_scene.gltf(filepath=f'{WORK}/models/treasure_chest/treasure_chest.gltf'); chest = [o for o in bpy.data.objects if o not in before and o.type == 'MESH']
    # Light.
    def light(name, kind, at, energy, colour, **kw):
        d = bpy.data.lights.new(name, kind); d.energy = energy; d.color = colour
        for a, b in kw.items(): setattr(d, a, b)
        o = bpy.data.objects.new(name, d); o.location = at; bpy.context.collection.objects.link(o); return o
    light('flame', 'POINT', FLAME, 34, (1, 0.53, 0.2), shadow_soft_size=0.016)
    moon = light('moon', 'SUN', (0, 0, 5), 4.5, (0.42, 0.6, 1), angle=0.012); moon.rotation_euler = (Vector((0.62, -0.5, 0)) - Vector((1.07, BACK, 1.57))).to_track_quat('-Z', 'Y').to_euler()
    pane = light('sky', 'AREA', ((x0 + x1) / 2, BACK + 0.12, (z0 + z1) / 2), 4, (0.4, 0.58, 1), shape='RECTANGLE', size=x1 - x0, size_y=z1 - z0); pane.rotation_euler = (-math.pi / 2, 0, 0)
    w = bpy.data.worlds.new('night'); bpy.context.scene.world = w; w.use_nodes = True; w.node_tree.nodes['Background'].inputs[0].default_value = (0.02, 0.035, 0.08, 1); w.node_tree.nodes['Background'].inputs[1].default_value = 1
    s = bpy.context.scene; s.render.engine = 'CYCLES'; s.cycles.device = 'CPU'; s.cycles.max_bounces = 6; s.cycles.use_denoising = True; s.cycles.sample_clamp_indirect = 4; s.view_settings.view_transform = 'Filmic' if False else 'AgX'
    return dict(room=room, floor=ground, props=props, straw=hay, chest=chest)


def look(out, at=(0.15, -2.75, 1.0), to=(0.1, 0, 0.5), lens=32):
    build(); s = bpy.context.scene
    cam = bpy.data.objects.new('c', bpy.data.cameras.new('c')); bpy.context.collection.objects.link(cam); s.camera = cam; cam.location = at; cam.rotation_euler = (Vector(to) - cam.location).to_track_quat('-Z', 'Y').to_euler(); cam.data.lens = lens
    s.cycles.samples = 32; s.render.resolution_x, s.render.resolution_y = 800, 500; s.view_settings.exposure = 1.0; s.render.filepath = out; bpy.ops.render.render(write_still=True)


PATCH = (-1.5, 1.5, -2.3, 0.85)   # the floor one looks at, on a sheet of its own
BUDGET = {'wine_barrel_01': 4200, 'wooden_crate_01': 2600, 'wooden_bucket_01': 2000, 'wooden_stool_01': 2400, 'wooden_axe_02': 900, 'Lantern_01': 6500}
SIZES = {('floor', 'lamp'): 2048, ('room', 'lamp'): 2048, ('props', 'lamp'): 2048, ('floor', 'glow'): 1024, ('room', 'glow'): 1024, ('props', 'glow'): 1024}


def only(objects):
    bpy.ops.object.select_all(action='DESELECT')
    for o in objects: o.select_set(True)
    bpy.context.view_layer.objects.active = objects[0]


def joined(objects, name):
    for o in objects:
        w = o.matrix_world.copy(); o.parent = None; o.data = o.data.copy(); o.data.transform(w); o.matrix_world.identity()
    only(objects); bpy.ops.object.join(); o = bpy.context.object; o.name = name; o.data.name = name; return o


def unwrapped(o, project, margin=0.0012):
    """A second set of coordinates, every face its own place on the sheet."""
    only([o]); layer = o.data.uv_layers.new(name='bake'); o.data.uv_layers.active = layer; bpy.ops.object.mode_set(mode='EDIT'); bpy.ops.mesh.select_all(action='SELECT')
    if project: bpy.ops.uv.smart_project(angle_limit=math.radians(60), island_margin=0.001)
    bpy.ops.uv.select_all(action='SELECT'); bpy.ops.uv.average_islands_scale(); bpy.ops.uv.pack_islands(margin=margin, rotate=True); bpy.ops.object.mode_set(mode='OBJECT')


def indoors(o):
    """Without the faces nobody indoors can see: a post is half in the wall, and the moon shone on that half."""
    import bmesh
    b = bmesh.new(); b.from_mesh(o.data); e = 0.002
    out = [f for f in b.faces if any(all(t(v.co) for v in f.verts) for t in (lambda c: abs(c.x) > W - e, lambda c: c.y > BACK - e, lambda c: c.y < FRONT + e, lambda c: c.z > TOP - e, lambda c: c.z < e))]
    print('out of doors', len(out), 'of', len(b.faces)); bmesh.ops.delete(b, geom=out, context='FACES'); b.to_mesh(o.data); b.free()


def model():
    """The hut in three pieces with their sheets laid out, and the scene they are lit in."""
    d = build(); bpy.context.view_layer.update()
    for o in d['props']:
        base = next((k for k in BUDGET if o.name.startswith(k)), None)
        if not base: continue
        whole = sum(len(p.data.polygons) for p in d['props'] if p.name.startswith(base)); whole /= 2 if base == 'wooden_crate_01' else 1
        only([o]); m = o.modifiers.new('d', 'DECIMATE'); m.ratio = min(1, BUDGET[base] / whole); bpy.ops.object.modifier_apply(modifier='d')
    bpy.data.objects.remove(d['floor']); f = scanned('dark_wooden_planks', 1.6); a, b, c, e = PATCH
    def flat(n, x0, x1, y0, y1): return panel(n, (x0, y0, 0), (x1 - x0, 0, 0), (0, y1 - y0, 0), f, 1.6, True)
    patch = flat('floor', a, b, c, e); rest = [flat('f1', -W, a, FRONT, BACK), flat('f2', b, W, FRONT, BACK), flat('f3', a, b, FRONT, c), flat('f4', a, b, e, BACK)]
    layer = patch.data.uv_layers.new(name='bake')
    for l in patch.data.loops: v = patch.data.vertices[l.vertex_index].co; layer.data[l.index].uv = ((v.x - a) / (b - a), (v.y - c) / (e - c))
    room = joined(d['room'] + rest, 'room'); unwrapped(room, True)
    scans = [o for o in d['props'] if any(o.name.startswith(k) for k in BUDGET)]; made = [o for o in d['props'] if o not in scans]
    # The scans came with sheets of their own; the timbers did not.
    timber = joined(made, 'timber'); indoors(timber); only([timber]); l = timber.data.uv_layers.new(name='bake'); timber.data.uv_layers.active = l; bpy.ops.object.mode_set(mode='EDIT'); bpy.ops.mesh.select_all(action='SELECT'); bpy.ops.uv.smart_project(angle_limit=math.radians(60), island_margin=0.001); bpy.ops.object.mode_set(mode='OBJECT')
    for o in scans:
        l = o.data.uv_layers.new(name='bake', do_init=False)
        for i, q in enumerate(o.data.uv_layers['tile'].data): l.data[i].uv = q.uv
        o.data.uv_layers.active = l
    props = joined(scans + [timber], 'props'); props.data.uv_layers.active = props.data.uv_layers['bake']; only([props]); bpy.ops.object.mode_set(mode='EDIT'); bpy.ops.mesh.select_all(action='SELECT'); bpy.ops.uv.select_all(action='SELECT'); bpy.ops.uv.average_islands_scale(); bpy.ops.uv.pack_islands(margin=0.001, rotate=True); bpy.ops.object.mode_set(mode='OBJECT')
    for o in d['chest']: o['chest'] = True
    print('triangles', {o.name: sum(len(p.vertices) - 2 for p in o.data.polygons) for o in (patch, room, props)})
    bpy.ops.file.pack_all(); bpy.ops.wm.save_as_mainfile(filepath=WORK + '/hut.blend')
    # The game's copy: one sheet of coordinates, no materials worth keeping.
    only([patch, room, props]); dull = bpy.data.materials.new('baked')
    for o in (patch, room, props):
        o.data.uv_layers.remove(o.data.uv_layers['tile']); o.data.materials.clear(); o.data.materials.append(dull)
        for p in o.data.polygons: p.material_index = 0
    os.makedirs(WORK + '/out', exist_ok=True)
    bpy.ops.export_scene.gltf(filepath=WORK + '/out/hut.glb', export_format='GLB', use_selection=True, export_materials='PLACEHOLDER', export_normals=False, export_yup=True, export_animations=False)


def lit(state):
    bpy.ops.wm.open_mainfile(filepath=WORK + '/hut.blend'); D = bpy.data.objects; s = bpy.context.scene
    if state == 'glow':
        for n in ('flame', 'moon', 'sky'): bpy.data.objects.remove(D[n])
        s.world.node_tree.nodes['Background'].inputs[1].default_value = 0
        lid = D['treasure_chest_lid']; lid.rotation_mode = 'XYZ'; lid.rotation_euler.x -= math.radians(104); lock = D['treasure_chest_lock']; lock.parent = lid; lock.matrix_parent_inverse = lid.matrix_world.inverted()
        l = bpy.data.lights.new('in', 'POINT'); l.energy = 40; l.shadow_soft_size = 0.12; o = bpy.data.objects.new('in', l); o.location = (0, 0, 0.3); s.collection.objects.link(o)
    cam = bpy.data.objects.new('c', bpy.data.cameras.new('c')); s.collection.objects.link(cam); s.camera = cam; cam.location = (0, -2.5, 1.25); cam.rotation_euler = (Vector((0, 0, 0.5)) - cam.location).to_track_quat('-Z', 'Y').to_euler()
    return s, D


def bake(part, state, samples):
    s, D = lit(state); size = SIZES[part, state]; o = D[part]; high = []
    if part == 'floor':
        # The straw lies in the picture: rays come down on it from a little above.
        copy = o.copy(); copy.data = o.data.copy(); s.collection.objects.link(copy); o.location.z = -0.004; high = [copy, D['straw']]
    else: bpy.data.objects.remove(D['straw'])
    image = bpy.data.images.new('sheet', size, size, float_buffer=True, alpha=True)
    for m in o.data.materials:
        n = m.node_tree.nodes; t = n.new('ShaderNodeTexImage'); t.image = image
        for k in n: k.select = False
        t.select = True; n.active = t
        # A node with no coordinates of its own takes the layer that is active for drawing: the photograph's.
    for q in [o] + high:
        if q.type == 'MESH' and 'tile' in q.data.uv_layers: q.data.uv_layers['tile'].active_render = True
    o.data.uv_layers.active = o.data.uv_layers['bake']
    only([o] + high); b = s.render.bake; b.use_pass_direct = b.use_pass_indirect = b.use_pass_diffuse = b.use_pass_color = b.use_pass_glossy = b.use_pass_transmission = b.use_pass_emit = True
    b.view_from = 'ACTIVE_CAMERA'; b.margin = 6; b.use_selected_to_active = bool(high); b.cage_extrusion = 0.045; b.max_ray_distance = 0.06; s.cycles.samples = samples
    bpy.ops.object.bake(type='COMBINED'); image.filepath_raw = f'{WORK}/{part}_{state}.exr'; image.file_format = 'OPEN_EXR'; image.save(); print('baked', part, state)


def probe():
    s, D = lit('lamp')
    for o in list(D):
        if o.get('chest'): bpy.data.objects.remove(o)
    D['flame'].visible_camera = False
    c = s.camera; c.data.type = 'PANO'; c.data.panorama_type = 'EQUIRECTANGULAR'; c.location = (0, -0.4, 0.62); c.rotation_euler = (math.pi / 2, 0, 0)
    s.render.resolution_x, s.render.resolution_y = 512, 256; s.cycles.samples = 256; s.render.image_settings.file_format = 'HDR'; s.render.filepath = WORK + '/out/probe.hdr'; bpy.ops.render.render(write_still=True)


# What counts as white on each sheet; the game multiplies it back. Above it is the board behind the lantern.
WHITE = {'lamp': 0.42, 'glow': 0.3}


NARROW = False   # `tools/shop/store.py` asks for it: its goods are small on their sheet.


def unshaded(rgb, covered, deep=5):
    """Without the dark line round a piece, where it goes into the one beside it: those texels are inside the other."""
    import numpy as np
    light = rgb.mean(2); have = covered.copy()
    for _ in range(deep):
        best = np.where(have, light, 0)
        for r in range(4):
            for axis in (0, 1): best = np.maximum(best, np.maximum(np.roll(best, 1, axis), np.roll(best, -1, axis)))
        rim = have & ~(np.roll(have, 1, 0) & np.roll(have, -1, 0) & np.roll(have, 1, 1) & np.roll(have, -1, 1))
        off = rim & (light < best * 0.45)
        if not off.any(): break
        have &= ~off
    return have


def filled(rgb, covered):
    """The gaps between pieces take the colour beside them, so a small copy of the sheet does not darken at every seam."""
    import numpy as np
    rgb, have = rgb.copy(), covered.copy()
    for _ in range(64):
        if have.all(): break
        total, count = np.zeros_like(rgb), np.zeros(have.shape, np.float32)
        for axis in (0, 1):
            for step in (-1, 1): h = np.roll(have, step, axis); total += np.roll(rgb, step, axis) * h[..., None]; count += h
        new = ~have & (count > 0); rgb[new] = total[new] / count[new][:, None]; have |= new
    return rgb


def grade():
    """Noise taken out (Open Image Denoise, through the compositor), then packed as ordinary pictures."""
    import numpy as np
    for (part, state), size in SIZES.items():
        src = f'{WORK}/{part}_{state}.exr'
        if not os.path.exists(src): print('missing', src); continue
        bpy.ops.wm.read_factory_settings(use_empty=True); s = bpy.context.scene; s.render.resolution_x = s.render.resolution_y = size; s.render.resolution_percentage = 100
        im = bpy.data.images.load(src); im.colorspace_settings.name = 'Linear Rec.709'
        t = bpy.data.node_groups.new('clean', 'CompositorNodeTree'); s.compositing_node_group = t; t.interface.new_socket('Image', in_out='OUTPUT', socket_type='NodeSocketColor')
        a = t.nodes.new('CompositorNodeImage'); a.image = im; d = t.nodes.new('CompositorNodeDenoise'); o = t.nodes.new('NodeGroupOutput'); t.links.new(a.outputs[0], d.inputs[0]); t.links.new(d.outputs[0], o.inputs[0])
        s.render.image_settings.file_format = 'OPEN_EXR'; s.view_settings.view_transform = 'Raw' if False else 'Standard'; s.render.filepath = WORK + '/clean.exr'
        cam = bpy.data.objects.new('c', bpy.data.cameras.new('c')); s.collection.objects.link(cam); s.camera = cam; s.render.engine = 'CYCLES'; s.cycles.samples = 1; bpy.ops.render.render(write_still=True)
        al = np.empty(size * size * 4, np.float32); im.pixels.foreach_get(al); covered = al.reshape(size, size, 4)[:, :, 3] > 0.5
        # The outermost texel of a piece is half of what is behind it: it takes its neighbour's colour instead.
        rim = covered.copy()
        for axis in (0, 1):
            for step in (-1, 1): rim &= np.roll(covered, step, axis)
        covered = np.where(NARROW, rim, covered)
        c = bpy.data.images.load(WORK + '/clean.exr'); px = np.empty(size * size * 4, np.float32); c.pixels.foreach_get(px); lit_ = px.reshape(size, size, 4)[:, :, :3]
        if NARROW: covered = unshaded(lit_, covered)
        rgb = filled(lit_, covered)
        print(part, state, 'mean', rgb.mean((0, 1)).round(4), 'p50/99/99.9', np.percentile(rgb, (50, 99, 99.9)).round(3))
        v = np.clip(rgb / WHITE[state], 0, 1); v = np.where(v <= 0.0031308, v * 12.92, 1.055 * np.maximum(v, 1e-9) ** (1 / 2.4) - 0.055)
        v = v + np.random.default_rng(1).uniform(-0.5, 0.5, v.shape) / 255   # A little grain, so the dark does not come out in steps.
        out = np.ones((size, size, 4), np.float32); out[:, :, :3] = np.clip(v, 0, 1); e = bpy.data.images.new('e', size, size); e.colorspace_settings.name = 'sRGB'; e.pixels.foreach_set(out.ravel()); e.filepath_raw = f'{WORK}/hut_{part}_{state}.png'; e.file_format = 'PNG'; e.save()


if __name__ == '__main__':
    what = sys.argv[1]
    if what == 'look': look(sys.argv[2] if len(sys.argv) > 2 else WORK + '/look.png')
    elif what == 'mesh': model()
    elif what == 'bake': bake(sys.argv[2], sys.argv[3], int(sys.argv[4]) if len(sys.argv) > 4 else 28)
    elif what == 'probe': probe()
    elif what == 'grade': grade()
