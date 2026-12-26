"""
The land beyond a map, as real land: python3.11 tools/horizon/render.py <map> <scans> <out.npz> [width] [samples]

Heights are the USGS's (3DEP, public domain), looked at from a place with mountains on every side; rock,
snow, soil and trees are Poly Haven scans (CC0). Cycles draws the whole circle once, from the middle of
the map, and keeps apart what the game has to put together again under each sky: the colour, how much
sun a place gets, how much sky, and how far off it is. `pack.py` makes the game's two pictures of them.

Game axes: x east, y up, z south. The sun stands where `DAY_LIGHT` (render/moments.ts) has it.
"""
import math, os, sys
import numpy as np
import bpy

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from land import Dem, round_grid  # noqa: E402

PLACES = {
    # 'Iao valley, Maui: green flutes and needles on every side.
    'jungle-world': dict(at=(20.885, -156.555), tall=1.1, eye=22, near=70, far=11000, level=(110, 330)),
    # The amphitheatre above the Ruth glacier, Alaska.
    'glacier-world': dict(at=(62.9862, -150.8884), tall=1.0, eye=30, near=100, far=12000, level=(250, 900)),
    # A red valley walled by mesas and towers, Utah. Taller than it is, to stand over the map's own walls.
    'outback-station': dict(at=(38.6769, -109.4467), tall=1.7, eye=14, near=26, far=12000, level=(250, 900)),
}
SUN = (58, 45, 30)
LOW, HIGH = -8.0, 42.0  # degrees of elevation in the picture; `Horizon.ts` has the same two


def noise(x, y, seed, octaves=5):
    out, amp, total = np.zeros(np.broadcast(x, y).shape), 0.5, 0.0
    for o in range(octaves):
        f = 2.03 ** o
        u, v = x * f + seed * 17.3 + o * 5.1, y * f + seed * 9.7 + o * 3.3
        iu, iv = np.floor(u).astype(np.int64), np.floor(v).astype(np.int64)
        fu, fv = u - iu, v - iv
        su, sv = fu * fu * (3 - 2 * fu), fv * fv * (3 - 2 * fv)

        def h(a, b):
            k = (a * 374761393 + b * 668265263 + seed * 69069 + o * 1013) & 0x7FFFFFFF
            k = ((k ^ (k >> 13)) * 1274126177) & 0x7FFFFFFF
            return ((k ^ (k >> 16)) & 0xFFFFF) / 0xFFFFF
        out += amp * ((h(iu, iv) * (1 - su) + h(iu + 1, iv) * su) * (1 - sv) + (h(iu, iv + 1) * (1 - su) + h(iu + 1, iv + 1) * su) * sv)
        total += amp
        amp *= 0.5
    return out / total


def ground(place, cache, angles, rings):
    dem = Dem(cache, *place['at'], place['far'] + 200, 13)
    a, r = round_grid(angles, rings, place['near'], place['far'])
    x, y = r * np.sin(a), r * np.cos(a)
    here = float(dem.at(np.zeros(1), np.zeros(1))[0])
    # The map itself stands in the middle: level there, so no real hillock hides the mountains.
    away = np.clip((r - place['level'][0]) / place['level'][1], 0, 1)
    h = here + (dem.at(x, y) - here) * away * away * (3 - 2 * away)
    z = (h - here - place['eye']) * place['tall']
    # What 10 m samples leave out: gullies and ledges, more of them the steeper it is.
    slope = np.hypot(np.gradient(h, axis=1) / np.gradient(r, axis=1), (np.roll(h, -1, 0) - np.roll(h, 1, 0)) / (2 * r * 2 * math.pi / angles))
    rough = np.clip(slope, 0.05, 1.4)
    z += (np.abs(noise(x / 70, y / 70, 3) * 2 - 1) - 0.3) * 16 * rough + (noise(x / 19, y / 19, 4) - 0.5) * 9 * rough
    return x, y, z, slope


def mesh(x, y, z):
    n, m = z.shape
    me = bpy.data.meshes.new('land')
    me.vertices.add(n * m)
    me.vertices.foreach_set('co', np.stack([x, y, z], -1).astype(np.float32).ravel())
    i = np.arange(n)[:, None] * m + np.arange(m - 1)[None, :]
    j = (np.arange(n)[:, None] + 1) % n * m + np.arange(m - 1)[None, :]
    quads = np.stack([i, i + 1, j + 1, j], -1).reshape(-1, 4).astype(np.int32)
    me.loops.add(quads.size)
    me.loops.foreach_set('vertex_index', quads.ravel())
    me.polygons.add(len(quads))
    me.polygons.foreach_set('loop_start', np.arange(0, quads.size, 4, dtype=np.int32))
    me.polygons.foreach_set('use_smooth', np.ones(len(quads), dtype=bool))
    me.update()
    ob = bpy.data.objects.new('land', me)
    bpy.context.scene.collection.objects.link(ob)
    return ob


class Nodes:
    def __init__(self, material):
        material.use_nodes = True
        self.t = material.node_tree
        self.t.nodes.clear()
        self.out = self.t.nodes.new('ShaderNodeOutputMaterial')

    def add(self, kind, inputs=(), **props):
        n = self.t.nodes.new(kind)
        for k, v in props.items():
            setattr(n, k, v)
        for k, v in dict(inputs).items():
            if isinstance(v, bpy.types.NodeSocket):
                self.t.links.new(v, n.inputs[k])
            else:
                n.inputs[k].default_value = v
        return n

    def math(self, op, a, b=0.0, c=0.0, clamp=False):
        return self.add('ShaderNodeMath', {0: a, 1: b, 2: c}, operation=op, use_clamp=clamp).outputs[0]

    def ramp(self, value, low, high):
        if low > high:
            return self.math('SUBTRACT', 1.0, self.ramp(value, high, low))
        return self.add('ShaderNodeMapRange', {0: value, 1: low, 2: high}, interpolation_type='SMOOTHSTEP').outputs[0]

    def mix(self, k, a, b, how='MIX'):
        n = self.t.nodes.new('ShaderNodeMix')
        n.data_type, n.blend_type = 'RGBA', how
        for i, v in ((0, k), (6, a), (7, b)):
            if isinstance(v, bpy.types.NodeSocket):
                self.t.links.new(v, n.inputs[i])
            else:
                n.inputs[i].default_value = v if i == 0 else (*v, 1.0)
        return n.outputs[2]

    def picture(self, path, metres, where, colour=True):
        image = bpy.data.images.load(path, check_existing=True)
        if not colour:
            image.colorspace_settings.name = 'Non-Color'
        at = self.add('ShaderNodeVectorMath', {0: where, 1: (1 / metres,) * 3}, operation='MULTIPLY').outputs[0]
        return self.add('ShaderNodeTexImage', {0: at}, image=image, projection='BOX', projection_blend=0.35).outputs[0]

    def noise(self, where, metres, detail=6.0, rough=0.55, stretch=(1, 1, 1)):
        at = self.add('ShaderNodeVectorMath', {0: where, 1: tuple(s / metres for s in stretch)}, operation='MULTIPLY').outputs[0]
        return self.add('ShaderNodeTexNoise', {'Vector': at, 'Scale': 1.0, 'Detail': detail, 'Roughness': rough}).outputs[0]


def land_material(name, scans):
    m = bpy.data.materials.new(name)
    n = Nodes(m)
    at = n.add('ShaderNodeTexCoord').outputs['Object']
    steep = n.add('ShaderNodeSeparateXYZ', {0: n.add('ShaderNodeNewGeometry').outputs['Normal']}).outputs[2]
    height = n.add('ShaderNodeSeparateXYZ', {0: at}).outputs[2]
    p = lambda f, metres, colour=True: n.picture(f'{scans}/{f}/{"color" if colour else "height"}.jpg', metres, at, colour)
    broad, fine = n.noise(at, 420), n.noise(at, 34, 9, 0.65)

    def twice(f, big, small):
        """One scan at two sizes, so neither its tile nor its blur shows."""
        k = n.ramp(n.noise(at, 170), 0.42, 0.58)
        return n.mix(k, p(f, big), p(f, small))

    if name == 'glacier-world':
        # Granite: the scan's light and dark, not its rust.
        grey = n.add('ShaderNodeRGBToBW', {0: twice('cliff_side', 190, 64)}).outputs[0]
        stone = n.mix(broad, (0.21, 0.185, 0.165), (0.40, 0.385, 0.37))
        rock = n.mix(1.0, stone, n.add('ShaderNodeCombineColor', {i: n.math('MULTIPLY_ADD', grey, 2.4, 0.15) for i in range(3)}).outputs[0], 'MULTIPLY')
        snow = n.mix(n.ramp(fine, 0.35, 0.7), (0.80, 0.84, 0.90), (0.90, 0.92, 0.95))
        ledge = n.noise(at, 40, 10, 0.68, (0.6, 0.6, 1.5))
        bump_h = n.math('ADD', p('cliff_side', 64, False), n.math('MULTIPLY', ledge, 0.7))
        # Snow stays on what a hand could rest on; ledges hold it in lines across a face.
        lies = n.math('ADD', steep, n.math('ADD', n.math('MULTIPLY_ADD', ledge, 0.7, -0.35), n.math('MULTIPLY_ADD', fine, 0.5, -0.25)))
        bare = n.ramp(lies, 0.68, 0.56)
        colour = n.mix(bare, snow, rock)
        bump = (n.math('MULTIPLY', bump_h, n.math('MULTIPLY_ADD', bare, 0.88, 0.12)), 9.0)
    elif name == 'outback-station':
        bent = n.math('ADD', height, n.math('MULTIPLY', n.noise(at, 260), 60))
        beds = n.add('ShaderNodeCombineXYZ', {0: 0.0, 1: 0.0, 2: bent}).outputs[0]
        bed, thin = n.noise(beds, 46, 3), n.noise(beds, 9, 4, 0.7)
        rock = twice('marble_cliff_03', 210, 80)
        grey = n.add('ShaderNodeRGBToBW', {0: rock}).outputs[0]
        red = n.mix(n.ramp(bed, 0.38, 0.6), (0.36, 0.105, 0.045), (0.62, 0.27, 0.13))
        red = n.mix(n.math('MULTIPLY', n.ramp(thin, 0.55, 0.72), 0.55), red, (0.72, 0.46, 0.29))
        wall = n.mix(1.0, red, n.add('ShaderNodeCombineColor', {i: n.math('MULTIPLY_ADD', grey, 2.6, 0.2) for i in range(3)}).outputs[0], 'MULTIPLY')
        streak = n.ramp(n.noise(at, 40, 6, 0.6, (1, 1, 0.08)), 0.5, 0.72)
        wall = n.mix(n.math('MULTIPLY', streak, 0.5), wall, (0.10, 0.04, 0.028))
        soil = n.mix(0.55, twice('aerial_ground_rock', 120, 38), n.mix(broad, (0.40, 0.13, 0.055), (0.56, 0.23, 0.11)))
        soil = n.mix(n.math('MULTIPLY', n.ramp(fine, 0.52, 0.66), 0.55), soil, (0.17, 0.155, 0.075))
        colour = n.mix(n.ramp(n.math('ADD', steep, n.math('MULTIPLY_ADD', fine, 0.3, -0.15)), 0.70, 0.86), wall, soil)
        bump = (n.math('ADD', p('marble_cliff_03', 80, False), n.math('MULTIPLY', thin, 1.1)), 8.0)
    else:
        rock = n.mix(0.55, twice('rock_face_03', 180, 70), (0.085, 0.085, 0.075), 'MIX')
        green = n.mix(n.ramp(fine, 0.36, 0.62), (0.020, 0.036, 0.010), (0.075, 0.115, 0.026))
        green = n.mix(n.math('MULTIPLY', broad, 0.5), green, twice('aerial_grass_rock', 90, 37), 'OVERLAY')
        colour = n.mix(n.ramp(n.math('ADD', steep, n.math('MULTIPLY_ADD', fine, 0.5, -0.25)), 0.14, 0.27), rock, green)
        bump = (n.math('ADD', p('rock_face_03', 70, False), fine), 7.0)
    normal = n.add('ShaderNodeBump', {'Strength': 1.0, 'Distance': bump[1], 'Height': bump[0]}).outputs[0]
    n.t.links.new(n.add('ShaderNodeBsdfDiffuse', {'Color': colour, 'Normal': normal}).outputs[0], n.out.inputs[0])
    return m


def plant(scans, name):
    """A scanned plant as one mesh, standing on its foot, one metre tall."""
    before = set(bpy.data.objects)
    bpy.ops.import_scene.gltf(filepath=f'{scans}/{name}/{name}.gltf')
    new = [o for o in bpy.data.objects if o not in before]
    parts = [o for o in new if o.type == 'MESH']
    # Several plants stand side by side in one file: keep the biggest.
    if name in ('searsia_lucida', 'shrub_04', 'pachira_aquatica_01'):
        parts = [max(parts, key=lambda o: o.dimensions.z)]
    bpy.ops.object.select_all(action='DESELECT')
    for o in parts:
        o.select_set(True)
    bpy.context.view_layer.objects.active = parts[0]
    bpy.ops.object.parent_clear(type='CLEAR_KEEP_TRANSFORM')
    if len(parts) > 1:
        bpy.ops.object.join()
    ob = bpy.context.view_layer.objects.active
    bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)
    co = np.empty(len(ob.data.vertices) * 3, dtype=np.float32)
    ob.data.vertices.foreach_get('co', co)
    co = co.reshape(-1, 3)
    lo, hi = co.min(0), co.max(0)
    co = (co - [(lo[0] + hi[0]) / 2, (lo[1] + hi[1]) / 2, lo[2]]) / (hi[2] - lo[2])
    ob.data.vertices.foreach_set('co', co.astype(np.float32).ravel())
    ob.data.update()
    print(name, len(ob.data.polygons), 'faces, width', round(float(np.ptp(co[:, 0])), 2), flush=True)
    for slot in ob.material_slots:
        t = slot.material.node_tree
        shader = next(x for x in t.nodes if x.type == 'BSDF_PRINCIPLED')
        base = shader.inputs['Base Color']
        shader.inputs['Specular IOR Level'].default_value = 0.0
        shader.inputs['Roughness'].default_value = 1.0
        for link in list(shader.inputs['Metallic'].links) + list(shader.inputs['Roughness'].links):
            t.links.remove(link)
        if base.links:
            source = base.links[0].from_socket
            luck = t.nodes.new('ShaderNodeObjectInfo').outputs['Random']
            tint = t.nodes.new('ShaderNodeHueSaturation')
            for k, (lo_, hi_) in {'Hue': (0.475, 0.53), 'Value': (0.55, 1.35)}.items():
                r = t.nodes.new('ShaderNodeMapRange')
                r.inputs[3].default_value, r.inputs[4].default_value = lo_, hi_
                t.links.new(luck, r.inputs[0])
                t.links.new(r.outputs[0], tint.inputs[k])
            t.links.new(source, tint.inputs['Color'])
            t.links.new(tint.outputs[0], base)
    for o in new:
        if o.name in bpy.data.objects and o is not ob:
            bpy.data.objects.remove(o)
    return ob


def scatter(points, sizes, turns, kinds, plants):
    """Copies of the plants at the points, by geometry nodes (an object each would be half a million objects)."""
    for k, ob in enumerate(plants):
        ob.hide_render = True
        mine = kinds == k
        me = bpy.data.meshes.new(f'at-{k}')
        me.vertices.add(int(mine.sum()))
        me.vertices.foreach_set('co', points[mine].astype(np.float32).ravel())
        for label, values in (('size', sizes), ('turn', turns)):
            me.attributes.new(label, 'FLOAT', 'POINT').data.foreach_set('value', values[mine].astype(np.float32))
        holder = bpy.data.objects.new(f'at-{k}', me)
        bpy.context.scene.collection.objects.link(holder)
        g = bpy.data.node_groups.new(f'scatter-{k}', 'GeometryNodeTree')
        g.interface.new_socket('Geometry', in_out='INPUT', socket_type='NodeSocketGeometry')
        g.interface.new_socket('Geometry', in_out='OUTPUT', socket_type='NodeSocketGeometry')
        a, z = g.nodes.new('NodeGroupInput'), g.nodes.new('NodeGroupOutput')
        put, info = g.nodes.new('GeometryNodeInstanceOnPoints'), g.nodes.new('GeometryNodeObjectInfo')
        info.inputs['Object'].default_value = ob
        info.inputs['As Instance'].default_value = True
        named = {}
        for label in ('size', 'turn'):
            named[label] = g.nodes.new('GeometryNodeInputNamedAttribute')
            named[label].data_type = 'FLOAT'
            named[label].inputs['Name'].default_value = label
        turn = g.nodes.new('ShaderNodeCombineXYZ')
        g.links.new(named['turn'].outputs[0], turn.inputs[2])
        for s, d in ((a.outputs[0], put.inputs['Points']), (info.outputs['Geometry'], put.inputs['Instance']), (turn.outputs[0], put.inputs['Rotation']), (named['size'].outputs[0], put.inputs['Scale']), (put.outputs[0], z.inputs[0])):
            g.links.new(s, d)
        holder.modifiers.new('scatter', 'NODES').node_group = g


def seen_points(x, y, z, slope, spacing, most_steep, limit, rng, tall):
    """Places on the land that the eye can see, `spacing` metres apart as far as the picture can tell."""
    r = np.hypot(x, y)
    elevation = np.arctan2(z + tall, r)
    skyline = np.maximum.accumulate(np.arctan2(z, r), axis=1)
    before = np.concatenate([np.full((len(z), 1), -9.0), skyline[:, :-1]], 1)
    n = len(z)
    area = np.gradient(r, axis=1) * r * 2 * math.pi / n
    # Beyond where one tree is a pixel, fewer and bigger ones look the same.
    apart = np.maximum(spacing, r * 0.0035)
    want = np.where((elevation > before) & (slope < most_steep), area / apart ** 2, 0)
    if want.sum() > limit:
        want *= limit / want.sum()
    count = np.floor(want + rng.random(want.shape)).astype(int)
    i, j = np.nonzero(count)
    rep = np.repeat(np.arange(len(i)), count[i, j])
    i, j = i[rep], j[rep]
    fi, fj = rng.random(len(i)), rng.random(len(i))
    i2, j2 = (i + 1) % n, np.minimum(j + 1, z.shape[1] - 1)
    lerp = lambda f: (f[i, j] * (1 - fi) + f[i2, j] * fi) * (1 - fj) + (f[i, j2] * (1 - fi) + f[i2, j2] * fi) * fj
    return np.stack([lerp(x), lerp(y), lerp(z)], -1), lerp(apart)


def main(level, scans, out, width=2048, samples=24):
    place = PLACES[level]
    height = round(width * (HIGH - LOW) / 1440) * 4
    bpy.ops.wm.read_factory_settings(use_empty=True)
    scene = bpy.context.scene
    full = width >= 6000
    x, y, z, slope = ground(place, f'{scans}/dem', 3600 if full else 1800, 1000 if full else 600)
    land = mesh(x, y, z)
    land.data.materials.append(land_material(level, scans))
    rng = np.random.default_rng(5)
    if level == 'jungle-world':
        points, apart = seen_points(x, y, z, slope, 9.5, 1.9, 420000 if full else 160000, rng, 12)
        plants = [plant(scans, k) for k in ('island_tree_02', 'searsia_lucida', 'pachira_aquatica_01')]
        kinds = rng.choice(3, len(points), p=(0.45, 0.4, 0.15))
        size = apart * rng.uniform(1.0, 1.75, len(points))
        points[:, 2] -= size * 0.25  # a wood shows its crowns, not its trunks
        scatter(points, size, rng.uniform(0, 6.28, len(points)), kinds, plants)
    elif level == 'outback-station':
        points, apart = seen_points(x, y, z, slope, 16, 0.55, 90000 if full else 40000, rng, 3)
        plants = [plant(scans, k) for k in ('searsia_lucida', 'shrub_04')]
        kinds = rng.choice(2, len(points), p=(0.4, 0.6))
        size = np.minimum(apart, 40) * rng.uniform(0.09, 0.24, len(points))
        scatter(points, size, rng.uniform(0, 6.28, len(points)), kinds, plants)

    camera = bpy.data.cameras.new('eye')
    camera.type, camera.panorama_type = 'PANO', 'EQUIRECTANGULAR'
    camera.latitude_min, camera.latitude_max = math.radians(LOW), math.radians(HIGH)
    camera.longitude_min, camera.longitude_max = -math.pi, math.pi
    camera.clip_end = 50000
    eye = bpy.data.objects.new('eye', camera)
    eye.rotation_euler = (math.pi / 2, 0, 0)
    scene.collection.objects.link(eye)
    scene.camera = eye

    layer = scene.view_layers[0]
    for g in ('sun', 'sky'):
        layer.lightgroups.add(name=g)
    lamp = bpy.data.lights.new('sun', 'SUN')
    lamp.energy, lamp.angle = math.pi, math.radians(0.6)
    sun = bpy.data.objects.new('sun', lamp)
    toward = np.array([SUN[0], -SUN[2], SUN[1]], float)
    toward /= np.linalg.norm(toward)
    sun.rotation_euler = (math.acos(toward[2]), 0, math.atan2(toward[1], toward[0]) + math.pi / 2)
    sun.lightgroup = 'sun'
    scene.collection.objects.link(sun)
    world = bpy.data.worlds.new('sky')
    world.use_nodes = True
    world.node_tree.nodes['Background'].inputs[0].default_value = (1, 1, 1, 1)
    world.lightgroup = 'sky'
    scene.world = world

    layer.use_pass_diffuse_color = True
    layer.use_pass_z = True
    scene.render.engine = 'CYCLES'
    scene.render.film_transparent = True
    scene.render.resolution_x, scene.render.resolution_y = width, height
    c = scene.cycles
    c.samples, c.use_adaptive_sampling, c.use_denoising = samples, False, False
    c.max_bounces, c.diffuse_bounces, c.transparent_max_bounces = 2, 2, 24
    scene.render.threads_mode, scene.render.threads = 'FIXED', 3
    scene.view_settings.view_transform = 'Raw'
    settings = scene.render.image_settings
    if hasattr(settings, 'media_type'):
        settings.media_type = 'MULTI_LAYER_IMAGE'
    settings.file_format = 'OPEN_EXR_MULTILAYER'
    settings.color_depth = '16'
    scene.render.filepath = out + '.exr'
    bpy.ops.render.render(write_still=True)


if __name__ == '__main__':
    level, scans, out = sys.argv[1:4]
    main(level, scans, out, *(int(v) for v in sys.argv[4:6]))
