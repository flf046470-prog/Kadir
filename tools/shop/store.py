"""The opal shop: an old outfitter's, painted boards and shelves of goods, a round stand in the middle to try things on.

    python3.11 tools/shop/store.py look [out.png] [flat|vr]   a picture of it, for judging
    python3.11 tools/shop/store.py mesh                  the room as the game draws it: hut.glb, and hut.blend for the bakes
    python3.11 tools/shop/store.py bake <room|floor|goods> [samples]
    python3.11 tools/shop/store.py probe                 what the kangaroo reflects
    python3.11 tools/shop/store.py grade                 the bakes, cleaned of noise, as pictures

Only the kangaroo moves in it, so its light is worked out here once. The workshop is `tools/treasure/hut.py`'s.
Blender's -Y is the game's +Z; the middle of the stand is the origin.
"""
import math, os, random, sys
import bpy
from mathutils import Vector
sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'treasure'))
import hut

WORK = os.environ.get('KC_SHOP', '/tmp/kc-shop')
W, BACK, FRONT, TOP = 2.5, 1.55, -3.6, 2.85
STAND, STAND_HIGH = 0.62, 0.16
LAMPS = [(-0.95, -0.95), (0.95, -0.95)]
LAMP_LOW = TOP - 1.0
WINDOW = (-1.75, -0.45, 0.95, 2.15)   # y from, y to, z from, z to, in the left wall
hut.WORK, hut.W, hut.BACK, hut.FRONT, hut.TOP = WORK, W, BACK, FRONT, TOP
hut.SIZES = {('floor', 'lamp'): 2048, ('room', 'lamp'): 2048, ('goods', 'lamp'): 2048}
hut.WHITE = {'lamp': 1.0}
hut.NARROW = True
BUDGET = {'wooden_bookshelf_worn': 1500, 'painted_wooden_cabinet': 1300, 'CashRegister_01': 3800, 'standing_chalkboard_01': 700, 'fishermans_hat': 1300, 'vintage_suitcase': 1500, 'wicker_basket_01': 3600, 'hanging_industrial_lamp': 2200, 'mantel_clock_01': 1200, 'wine_barrel_01': 1800, 'wooden_lantern_01': 1500, 'brass_goblet': 700, 'wooden_table_02': 196}
random.seed(11)


def put(name, at, turn=0.0, scale=1.0, tilt=(0, 0), only=None, tint=None):
    out = hut.thing(name, at, turn, scale, tilt)
    keep = [o for o in out if only is None or any(k in o.name for k in only)]
    for o in out:
        if o not in keep: bpy.data.objects.remove(o)
    if tint:
        for o in keep:
            m = o.data.materials[0].copy(); o.data.materials[0] = m; n, l = m.node_tree.nodes, m.node_tree.links; b = n['Principled BSDF'].inputs['Base Color']; src = b.links[0].from_socket
            mix = n.new('ShaderNodeMix'); mix.data_type = 'RGBA'; mix.blend_type = 'MULTIPLY'; mix.inputs[0].default_value = 1; l.new(src, mix.inputs[6]); mix.inputs[7].default_value = (*tint, 1); l.new(mix.outputs[2], b)
    return keep


def cloth(name, colour):
    """Woven stuff: a fine weave in the light, and the colour not quite even."""
    m = hut.plain(name, colour, 0.95); n, l = m.node_tree.nodes, m.node_tree.links; b = n['Principled BSDF']
    b.inputs['Sheen Weight'].default_value = 0.25
    t = n.new('ShaderNodeTexCoord'); noise = n.new('ShaderNodeTexNoise'); noise.inputs['Scale'].default_value = 7; noise.inputs['Detail'].default_value = 8; l.new(t.outputs['Object'], noise.inputs['Vector'])
    ramp = n.new('ShaderNodeMapRange'); ramp.inputs[3].default_value = 0.72; ramp.inputs[4].default_value = 1.18; l.new(noise.outputs[0], ramp.inputs[0])
    mix = n.new('ShaderNodeMix'); mix.data_type = 'RGBA'; mix.blend_type = 'MULTIPLY'; mix.inputs[0].default_value = 1; mix.inputs[6].default_value = (*colour, 1); l.new(ramp.outputs[0], mix.inputs[7]); l.new(mix.outputs[2], b.inputs['Base Color'])
    return m


def curtain(x0, x1, y, top, foot, folds, mat, seed):
    """Heavy linen on a rail: folds that start tight at the rings and wander on the way down."""
    r = random.Random(seed); cols, rows = folds * 14, 16; V, F, U = [], [], []; ph = [r.uniform(-1.5, 1.5) for _ in range(folds + 2)]; amp = [r.uniform(0.45, 1.35) for _ in range(folds + 2)]
    for j in range(rows + 1):
        t = j / rows
        for i in range(cols + 1):
            s = i / cols * folds; s = min(folds - 1e-6, max(0, s + 0.35 * math.sin(s * 1.3 + seed) * t)); k = int(s); f = s - k; p = ph[k] * (1 - f) + ph[k + 1] * f; a = amp[k] * (1 - f) + amp[k + 1] * f
            V.append((x0 + (x1 - x0) * i / cols + 0.016 * math.sin(s * math.tau * 2 + p), y + (0.026 + 0.014 * t) * a * math.sin(s * math.tau + p * t * 1.6), top + (foot - top) * t))
    for j in range(rows):
        for i in range(cols): a = j * (cols + 1) + i; F.append((a, a + cols + 1, a + cols + 2, a + 1)); U.append([(0, 0), (0, 1), (1, 1), (1, 0)])
    o = hut.mesh('curtain', V, F, U, mat)
    for p in o.data.polygons: p.use_smooth = True
    return o


def folded(at, size, mats, count, turn=0.0):
    """A pile of folded shirts and blankets."""
    out, z = [], at[2]
    for _ in range(count):
        h = random.uniform(0.028, 0.045); bpy.ops.mesh.primitive_cube_add(size=1, location=(at[0] + random.uniform(-0.008, 0.008), at[1] + random.uniform(-0.01, 0.01), z + h / 2), rotation=(0, 0, turn + random.uniform(-0.05, 0.05))); o = bpy.context.object
        o.scale = (size[0] * random.uniform(0.93, 1), size[1] * random.uniform(0.93, 1), h); bpy.ops.object.transform_apply(location=False, rotation=False); m = o.modifiers.new('b', 'BEVEL'); m.width = h * 0.42; m.segments = 2; bpy.ops.object.modifier_apply(modifier='b'); o.name = 'folded'
        for p in o.data.polygons: p.use_smooth = True
        o.data.uv_layers[0].name = 'tile'; o.data.materials.append(random.choice(mats)); out.append(o); z += h * 0.96
    return out


def turned(name, profile, sides, mat, at=(0, 0, 0)):
    """Something from a lathe."""
    V, F, U = [], [], []
    for i in range(sides):
        a = i / sides * math.tau
        for r, z in profile: V.append((at[0] + math.cos(a) * r, at[1] + math.sin(a) * r, at[2] + z))
    n = len(profile)
    for i in range(sides):
        for j in range(n - 1): a, b = i * n + j, (i + 1) % sides * n + j; F.append((a, b, b + 1, a + 1)); U.append([(i / sides * 4, profile[j][1]), ((i + 1) / sides * 4, profile[j][1]), ((i + 1) / sides * 4, profile[j + 1][1]), (i / sides * 4, profile[j + 1][1])])
    return hut.mesh(name, V, F, U, mat)


def build():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    wall, board, dark = hut.scanned('blue_painted_planks', 1.7), hut.scanned('wood_floor_worn', 1.9), hut.scanned('dark_wooden_planks', 1.6)
    brass, room, goods = hut.plain('brass', (0.62, 0.42, 0.16), 0.32, 1.0), [], []
    H, (y0, y1, z0, z1) = TOP, WINDOW
    room.append(hut.panel('back', (-W, BACK, 0), (2 * W, 0, 0), (0, 0, H), wall, 1.7))
    room.append(hut.panel('right', (W, FRONT, 0), (0, BACK - FRONT, 0), (0, 0, H), wall, 1.7))
    room.append(hut.panel('front', (-W, FRONT, 0), (2 * W, 0, 0), (0, 0, H), wall, 1.7))
    def left(n, a, b, c, d): room.append(hut.panel(n, (-W, a, c), (0, b - a, 0), (0, 0, d - c), wall, 1.7))
    left('l0', FRONT, y0, 0, H); left('l1', y1, BACK, 0, H); left('l2', y0, y1, z1, H); left('l3', y0, y1, 0, z0)
    room.append(hut.panel('roof', (-W, BACK, H), (2 * W, 0, 0), (0, FRONT - BACK, 0), dark, 1.6, True))
    for o in room:
        p = o.data.polygons[0]
        if p.normal.dot(Vector((0, -1, 1.2)) - p.center) < 0: o.data.flip_normals()
    ground = hut.panel('floor', (-W, FRONT, 0), (2 * W, 0, 0), (0, BACK - FRONT, 0), board, 1.9, True)
    for y in (0.95, -0.75, -2.4): goods.append(hut.beam('beam', (-W, y, H - 0.08), (W, y, H - 0.08), (0.13, 0.16), dark))
    for a, b in (((-W, BACK, 0.07), (W, BACK, 0.07)), ((W, FRONT, 0.07), (W, BACK, 0.07)), ((-W, FRONT, 0.07), (-W, BACK, 0.07)), ((-W, BACK, H - 0.05), (W, BACK, H - 0.05))): goods.append(hut.beam('skirt', a, b, (0.045, 0.14), dark))
    f, x = 0.05, -W + 0.01
    for a, b in (((x, y0 - f, z0), (x, y1 + f, z0)), ((x, y0 - f, z1), (x, y1 + f, z1)), ((x, y0, z0), (x, y0, z1)), ((x, y1, z0), (x, y1, z1))): goods.append(hut.beam('frame', a, b, (0.09, 0.09), dark))
    for k in (1, 2): y = y0 + (y1 - y0) * k / 3; goods.append(hut.beam('bar', (x, y, z0), (x, y, z1), (0.028, 0.028), dark))
    goods.append(hut.beam('bar', (x, y0, (z0 + z1) / 2), (x, y1, (z0 + z1) / 2), (0.028, 0.028), dark))
    # The stand, with a brass rim worn bright, and the linen behind it.
    goods.append(turned('stand', [(STAND - 0.03, 0), (STAND - 0.03, STAND_HIGH - 0.045)], 48, dark)); goods.append(turned('rim', [(STAND - 0.028, STAND_HIGH - 0.05), (STAND, STAND_HIGH - 0.04), (STAND + 0.004, STAND_HIGH - 0.012), (STAND - 0.012, STAND_HIGH)], 48, brass))
    bpy.ops.mesh.primitive_circle_add(vertices=48, radius=STAND - 0.011, fill_type='NGON', location=(0, 0, STAND_HIGH)); top = bpy.context.object; bpy.ops.object.transform_apply(location=True); top.name = 'standtop'; layer = top.data.uv_layers.new(name='tile') if not top.data.uv_layers else top.data.uv_layers[0]; layer.name = 'tile'
    for l in top.data.loops: v = top.data.vertices[l.vertex_index].co; layer.data[l.index].uv = (v.y / 1.6, v.x / 1.6)
    top.data.materials.append(dark); goods.append(top)
    linen = cloth('linen', (0.50, 0.40, 0.27))
    goods.append(curtain(-0.86, 0.86, BACK - 0.13, 2.36, 0.03, 13, linen, 4))
    bpy.ops.mesh.primitive_cylinder_add(vertices=12, radius=0.014, depth=1.9, location=(0, BACK - 0.13, 2.385), rotation=(0, math.pi / 2, 0)); rail = bpy.context.object; rail.name = 'rail'; rail.data.uv_layers[0].name = 'tile'; rail.data.materials.append(brass); goods.append(rail)
    # Shelves of goods either side.
    cloths = [cloth('red', (0.30, 0.045, 0.03)), cloth('ochre', (0.42, 0.24, 0.05)), cloth('green', (0.06, 0.15, 0.08)), cloth('navy', (0.035, 0.06, 0.15)), linen]
    ys = BACK - 0.3
    for side in (-1, 1):
        X = side * 1.66; goods += put('wooden_bookshelf_worn', (X, ys, 0), 0.0)
    hats = [None, (0.55, 0.30, 0.18), (0.30, 0.34, 0.45), (0.75, 0.55, 0.30), (0.25, 0.20, 0.17)]
    S = shelf_heights()
    def hat(x, z, i, t): goods.extend(put('fishermans_hat', (x, ys - 0.03, z + 0.03), t, 0.95, tint=hats[i]))
    def case(x, y, z, turn, scale, which):
        off = scale * (0.405 if which == 1 else -0.405); goods.extend(put('vintage_suitcase', (x - math.cos(turn) * off, y - math.sin(turn) * off, z), turn, scale, only=[f'suitcase_0{which}']))
    L, R = -1.66, 1.66
    goods += folded((L - 0.38, ys, S[0]), (0.34, 0.36), cloths, 4); goods += put('wicker_basket_01', (L + 0.22, ys, S[0]), 0.1, 1.25)
    goods += folded((L - 0.36, ys, S[1]), (0.34, 0.36), cloths, 5); goods += folded((L + 0.05, ys, S[1]), (0.34, 0.36), cloths, 3); goods += put('wooden_lantern_01', (L + 0.45, ys, S[1]), 0.5, 0.42)
    hat(L - 0.36, S[2], 0, 0.3); hat(L + 0.06, S[2], 1, 1.4); hat(L + 0.44, S[2], 2, 2.2)
    goods += put('brass_goblets', (L - 0.25, ys, S[3]), 0.2, 0.75); goods += folded((L + 0.34, ys, S[3]), (0.36, 0.36), cloths, 4)
    goods += put('wicker_basket_01', (L - 0.3, ys, S[4]), -0.1, 1.2); hat(L + 0.3, S[4], 3, 0.9)
    case(L - 0.3, ys, S[5], 0.0, 0.5, 1); hat(L + 0.12, S[5], 4, 0.5); goods += folded((L + 0.47, ys, S[5]), (0.3, 0.36), cloths, 4)
    case(L + 0.1, ys, S[6], 0.06, 0.8, 1)
    goods += folded((R - 0.4, ys, S[0]), (0.34, 0.36), cloths, 3); case(R + 0.2, ys, S[0], 0.0, 0.4, 2)
    goods += put('wooden_lantern_01', (R - 0.45, ys, S[5]), 0.3, 0.62); hat(R - 0.05, S[5], 2, 1.0); goods += put('wicker_basket_01', (R + 0.38, ys, S[5]), 0.1, 1.2); goods += put('wicker_basket_01', (R - 0.3, ys, S[6]), 0.1, 1.6); case(R + 0.36, ys, S[6], -0.08, 0.62, 2)
    hat(R - 0.4, S[1], 4, 0.2); hat(R + 0.02, S[1], 0, 1.8); goods += folded((R + 0.42, ys, S[1]), (0.33, 0.36), cloths, 5)
    goods += put('wicker_basket_01', (R - 0.34, ys, S[2]), 0.05, 1.25); goods += folded((R + 0.12, ys, S[2]), (0.32, 0.36), cloths, 4); goods += folded((R + 0.48, ys, S[2]), (0.3, 0.36), cloths, 3)
    goods += put('mantel_clock_01', (R - 0.28, ys - 0.02, S[3]), 0.0, 1.2); hat(R + 0.28, S[3], 1, 2.6)
    goods += folded((R - 0.36, ys, S[4]), (0.34, 0.36), cloths, 4); goods += put('brass_goblets', (R + 0.25, ys, S[4]), 2.4, 0.75)
    # The counter by the wall, and what stands about.
    goods += put('painted_wooden_cabinet', (W - 0.38, -0.55, 0), -math.pi / 2, 0.92); goods += put('CashRegister_01', (W - 0.42, -0.42, 1.085), -math.pi / 2 + 0.25, 0.72); hat_on = put('fishermans_hat', (W - 0.36, -0.93, 1.115), 0.4, 0.95, tint=hats[3]); goods += hat_on
    goods += put('wine_barrel_01', (W - 0.46, -1.75, 0), 0.7); goods += put('fishermans_hat', (W - 0.46, -1.74, 0.9), 1.1, 1.0, tint=hats[1])
    goods += put('wooden_table_02', (-W + 0.42, -1.1, 0), math.pi / 2, 1.0); goods += folded((-W + 0.4, -0.78, 0.8), (0.36, 0.34), cloths, 4); goods += put('wicker_basket_01', (-W + 0.42, -1.4, 0.8), 1.4, 1.3); case(-W + 0.42, -1.0, 0, math.pi / 2, 0.8, 2)
    goods += put('standing_chalkboard_01', (-1.62, -2.35, 0), 0.95, 0.8)
    for x, y in LAMPS: goods += put('hanging_industrial_lamp', (x, y, TOP - 0.02), 0.6, 0.72)
    def light(name, kind, at, energy, colour, **kw):
        d = bpy.data.lights.new(name, kind); d.energy = energy; d.color = colour
        for a, b in kw.items(): setattr(d, a, b)
        o = bpy.data.objects.new(name, d); o.location = at; bpy.context.collection.objects.link(o); return o
    for i, (x, y) in enumerate(LAMPS): light(f'lamp{i}', 'POINT', (x, y, LAMP_LOW - 0.13), 42, (1, 0.72, 0.42), shadow_soft_size=0.05)
    # A lamp on the linen, out of sight behind the beam, and the afternoon through the window.
    wash = light('wash', 'AREA', (0, 0.72, TOP - 0.2), 16, (1, 0.78, 0.5), shape='RECTANGLE', size=1.3, size_y=0.12); wash.rotation_euler = (Vector((0, BACK, 1.0)) - wash.location).to_track_quat('-Z', 'Y').to_euler()
    sun = light('sun', 'SUN', (0, 0, 5), 7, (1, 0.86, 0.66), angle=0.012); sun.rotation_euler = (Vector((0.15, -1.55, 0)) - Vector((-W, (y0 + y1) / 2, 1.6))).to_track_quat('-Z', 'Y').to_euler()
    sky = light('sky', 'AREA', (-W - 0.1, (y0 + y1) / 2, (z0 + z1) / 2), 55, (0.72, 0.85, 1), shape='RECTANGLE', size=y1 - y0, size_y=z1 - z0); sky.rotation_euler = (0, -math.pi / 2, 0)
    # What is outside: out of focus, so a wash of leaves under a bright sky.
    view = bpy.data.materials.new('view'); view.use_nodes = True; n, l = view.node_tree.nodes, view.node_tree.links; n.clear(); out = n.new('ShaderNodeOutputMaterial'); glow = n.new('ShaderNodeEmission'); glow.inputs[1].default_value = 0.8
    # The sun and the sky's light come through it.
    path = n.new('ShaderNodeLightPath'); clear = n.new('ShaderNodeBsdfTransparent'); pick = n.new('ShaderNodeMixShader'); l.new(path.outputs['Is Shadow Ray'], pick.inputs[0]); l.new(glow.outputs[0], pick.inputs[1]); l.new(clear.outputs[0], pick.inputs[2]); l.new(pick.outputs[0], out.inputs[0])
    t = n.new('ShaderNodeTexCoord'); noise = n.new('ShaderNodeTexNoise'); noise.inputs['Scale'].default_value = 2.6; noise.inputs['Detail'].default_value = 1.5; l.new(t.outputs['Object'], noise.inputs['Vector']); xyz = n.new('ShaderNodeSeparateXYZ'); l.new(t.outputs['Object'], xyz.inputs[0])
    mix = n.new('ShaderNodeMath'); mix.operation = 'MULTIPLY_ADD'; l.new(noise.outputs[0], mix.inputs[0]); mix.inputs[1].default_value = 1.7; l.new(xyz.outputs[2], mix.inputs[2]); ramp = n.new('ShaderNodeValToRGB'); l.new(mix.outputs[0], ramp.inputs[0]); e = ramp.color_ramp; e.elements[0].position = 0.0; e.elements[0].color = (0.10, 0.17, 0.05, 1); e.elements[1].position = 1.0; e.elements[1].color = (0.78, 0.9, 1, 1)
    m1 = e.elements.new(0.55); m1.color = (0.30, 0.42, 0.13, 1); m2 = e.elements.new(0.78); m2.color = (0.62, 0.74, 0.55, 1); l.new(ramp.outputs[0], glow.inputs[0])
    scale = n.new('ShaderNodeMath'); scale.operation = 'MULTIPLY_ADD'; scale.inputs[1].default_value = 0.4; scale.inputs[2].default_value = -0.55; l.new(mix.outputs[0], scale.inputs[0]); l.new(scale.outputs[0], ramp.inputs[0])
    pane = hut.panel('view', (-W - 0.05, y0 - 0.02, z0 - 0.02), (0, y1 - y0 + 0.04, 0), (0, 0, z1 - z0 + 0.04), view, 1.0)
    if pane.data.polygons[0].normal.x < 0: pane.data.flip_normals()
    room.append(pane)
    w = bpy.data.worlds.new('day'); s = bpy.context.scene; s.world = w; w.use_nodes = True; w.node_tree.nodes['Background'].inputs[0].default_value = (0.75, 0.86, 1, 1); w.node_tree.nodes['Background'].inputs[1].default_value = 1.6
    s.render.engine = 'CYCLES'; s.cycles.device = 'CPU'; s.cycles.max_bounces = 7; s.cycles.use_denoising = True; s.cycles.sample_clamp_indirect = 4; s.view_settings.view_transform = 'AgX'
    return dict(room=room, floor=ground, goods=goods)


def shelf_heights():
    """The tops of the bookshelf's boards, read off the scan."""
    before = set(bpy.data.objects); bpy.ops.import_scene.gltf(filepath=f'{WORK}/models/wooden_bookshelf_worn/wooden_bookshelf_worn.gltf'); o = next(q for q in bpy.data.objects if q not in before and q.type == 'MESH'); bpy.context.view_layer.update(); dep = bpy.context.evaluated_depsgraph_get(); inv = o.matrix_world.inverted(); z, S = 2.5, []
    while z > 0.02:
        hit, at, n, _ = o.ray_cast(inv @ Vector((0.21, 0.02, z)), inv.to_3x3() @ Vector((0, 0, -1)))
        if not hit: break
        p = o.matrix_world @ at; up = (o.matrix_world.to_3x3() @ n).normalized().z
        if up > 0.6: S.append(p.z)
        z = p.z - 0.012
    for q in [q for q in bpy.data.objects if q not in before]: bpy.data.objects.remove(q)
    S = sorted(S); print('shelves', [round(v, 3) for v in S]); return S


VIEWS = {'flat': ((0.55, -3.1, 1.45), (0.0, 0.2, 1.0), 26), 'vr': ((0, -2.6, 1.55), (0, 0, 1.0), 16), 'left': ((1.2, -2.6, 1.6), (-2.2, 0, 0.9), 20)}


def look(out, view='flat'):
    build(); s = bpy.context.scene; at, to, lens = VIEWS[view]
    cam = bpy.data.objects.new('c', bpy.data.cameras.new('c')); s.collection.objects.link(cam); s.camera = cam; cam.location = at; cam.rotation_euler = (Vector(to) - cam.location).to_track_quat('-Z', 'Y').to_euler(); cam.data.lens = lens
    s.cycles.samples = 40; s.render.resolution_x, s.render.resolution_y = 960, 600; s.view_settings.exposure = 0.3; s.render.filepath = out; bpy.ops.render.render(write_still=True)


def welded(o):
    """One skin. A scan comes cut along the seams of its picture, and each patch thinned alone leaves a crack beside the next."""
    import bmesh
    if o.data.users > 1: o.data = o.data.copy()
    b = bmesh.new(); b.from_mesh(o.data); bmesh.ops.remove_doubles(b, verts=b.verts[:], dist=0.0004 / max(o.matrix_world.median_scale, 1e-6)); b.to_mesh(o.data); b.free()


def seen(objects):
    """Without the faces nobody in the room can see: half of the sheet was the backs and insides of things, all of it black."""
    import bmesh
    eyes = [Vector((x, y, z)) for z in (0.45, 1.1, 1.75) for y in (-0.9, -2.0, -3.0) for x in (-1.5, -0.5, 0.5, 1.5)]; bpy.context.view_layer.update(); dep = bpy.context.evaluated_depsgraph_get(); s = bpy.context.scene; before = after = 0; gone = []
    for o in objects:
        welded(o)
        w = o.matrix_world; n3 = w.to_3x3().inverted().transposed(); keep = set()
        for p in o.data.polygons:
            n = (n3 @ p.normal).normalized(); middle = w @ p.center; big = p.area * w.median_scale ** 2 > 4e-5
            # The middle of a board may be behind what stands on it while its ends are in plain sight.
            spots = [middle] + ([middle.lerp(w @ o.data.vertices[v].co, 0.85) for v in p.vertices] if big else [])
            for c in spots:
                if any(n.dot(eye - c) > 0 and not s.ray_cast(dep, c + n * 0.003, (eye - c).normalized(), distance=(eye - c).length)[0] for eye in eyes): keep.add(p.index); break
        gone.append((o, keep))
    for o, keep in gone:
        b = bmesh.new(); b.from_mesh(o.data); b.faces.ensure_lookup_table(); before += len(b.faces)
        near = {f for i in keep for v in b.faces[i].verts for f in v.link_faces}; bmesh.ops.delete(b, geom=[f for f in b.faces if f not in near], context='FACES'); after += len(b.faces)
        if o.data.users > 1: o.data = o.data.copy()
        b.to_mesh(o.data); b.free()
    print('seen', after, 'of', before)
    left = [o for o, _ in gone if len(o.data.polygons)]
    for o, _ in gone:
        if o not in left: bpy.data.objects.remove(o)
    return left


def model():
    """The shop in three pieces with their sheets laid out, and the scene they are lit in."""
    d = build(); bpy.context.view_layer.update()
    for name, budget in BUDGET.items():
        parts = [o for o in d['goods'] if o.name.startswith(name)]
        if not parts: print('none of', name); continue
        # Copies share their mesh's size, so one ratio does for all of them.
        first = {o.name.split('.')[0]: len(o.data.polygons) for o in parts}; ratio = min(1, budget / sum(first.values()))
        for o in parts:
            welded(o); hut.only([o]); m = o.modifiers.new('d', 'DECIMATE'); m.ratio = ratio; bpy.ops.object.modifier_apply(modifier='d')
    d['goods'] = seen(d['goods'])
    ground = d['floor']; layer = ground.data.uv_layers.new(name='bake')
    for l in ground.data.loops: v = ground.data.vertices[l.vertex_index].co; layer.data[l.index].uv = ((v.x + W) / (2 * W), (v.y - FRONT) / (BACK - FRONT))
    room = hut.joined(d['room'], 'room'); hut.unwrapped(room, True)
    made = [o for o in d['goods'] if not any(o.name.startswith(k) for k in BUDGET)]; scans = [o for o in d['goods'] if o not in made]
    only = hut.joined(made, 'made'); hut.indoors(only); hut.only([only]); l = only.data.uv_layers.new(name='bake'); only.data.uv_layers.active = l; bpy.ops.object.mode_set(mode='EDIT'); bpy.ops.mesh.select_all(action='SELECT'); bpy.ops.uv.smart_project(angle_limit=math.radians(60), island_margin=0.001); bpy.ops.object.mode_set(mode='OBJECT')
    for o in scans:
        l = o.data.uv_layers.new(name='bake', do_init=False)
        for i, q in enumerate(o.data.uv_layers['tile'].data): l.data[i].uv = q.uv
        o.data.uv_layers.active = l
    goods = hut.joined(scans + [only], 'goods'); goods.data.uv_layers.active = goods.data.uv_layers['bake']; hut.only([goods]); bpy.ops.object.mode_set(mode='EDIT'); bpy.ops.mesh.select_all(action='SELECT'); bpy.ops.uv.select_all(action='SELECT'); bpy.ops.uv.average_islands_scale(); bpy.ops.uv.pack_islands(margin=0.0008, rotate=True); bpy.ops.object.mode_set(mode='OBJECT')
    pieces = (ground, room, goods); print('triangles', {o.name: sum(len(p.vertices) - 2 for p in o.data.polygons) for o in pieces})
    bpy.ops.file.pack_all(); bpy.ops.wm.save_as_mainfile(filepath=WORK + '/hut.blend')
    hut.only(list(pieces)); dull = bpy.data.materials.new('baked')
    for o in pieces:
        o.data.uv_layers.remove(o.data.uv_layers['tile']); o.data.materials.clear(); o.data.materials.append(dull)
        for p in o.data.polygons: p.material_index = 0
    os.makedirs(WORK + '/out', exist_ok=True)
    bpy.ops.export_scene.gltf(filepath=WORK + '/out/shop.glb', export_format='GLB', use_selection=True, export_materials='PLACEHOLDER', export_normals=False, export_yup=True, export_animations=False)


def lit():
    bpy.ops.wm.open_mainfile(filepath=WORK + '/hut.blend'); s = bpy.context.scene
    cam = bpy.data.objects.new('c', bpy.data.cameras.new('c')); s.collection.objects.link(cam); s.camera = cam; cam.location = (0.2, -2.7, 1.4); return s


def bake(part, samples):
    s = lit(); size = hut.SIZES[part, 'lamp']; o = bpy.data.objects[part]; image = bpy.data.images.new('sheet', size, size, float_buffer=True, alpha=True)
    for m in o.data.materials:
        n = m.node_tree.nodes; t = n.new('ShaderNodeTexImage'); t.image = image
        for k in n: k.select = False
        t.select = True; n.active = t
    o.data.uv_layers['tile'].active_render = True; o.data.uv_layers.active = o.data.uv_layers['bake']; hut.only([o]); b = s.render.bake
    b.use_pass_direct = b.use_pass_indirect = b.use_pass_diffuse = b.use_pass_color = b.use_pass_glossy = b.use_pass_transmission = b.use_pass_emit = True; b.view_from = 'ACTIVE_CAMERA'; b.margin = 0; s.cycles.samples = samples
    bpy.ops.object.bake(type='COMBINED'); image.filepath_raw = f'{WORK}/{part}_lamp.exr'; image.file_format = 'OPEN_EXR'; image.save(); print('baked', part)


def probe():
    s = lit(); c = s.camera; c.data.type = 'PANO'; c.data.panorama_type = 'EQUIRECTANGULAR'; c.location = (0, 0, 1.1); c.rotation_euler = (math.pi / 2, 0, 0)
    s.render.resolution_x, s.render.resolution_y = 512, 256; s.cycles.samples = 128; s.render.image_settings.file_format = 'HDR'; s.render.filepath = WORK + '/out/probe.hdr'; bpy.ops.render.render(write_still=True)


if __name__ == '__main__':
    what = sys.argv[1]
    if what == 'look': look(sys.argv[2], sys.argv[3] if len(sys.argv) > 3 else 'flat')
    elif what == 'mesh': model()
    elif what == 'bake': bake(sys.argv[2], int(sys.argv[3]) if len(sys.argv) > 3 else 28)
    elif what == 'probe': probe()
    elif what == 'grade': hut.grade()
