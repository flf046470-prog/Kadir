"""Lets a few hundred coins fall into the chest and writes down where they came to rest: out/coins.bin.

Seven numbers a coin (place and quaternion, the game's axes), the highest first, so fewer coins are a smaller
heap and not one with holes. They fall on a floor half way up the chest: what is under the top layers would never be seen."""
import math, os, random, struct
import bpy
from mathutils import Matrix, Quaternion, Vector
WORK = os.environ.get('KC_TREASURE', '/tmp/kc-treasure')
R, T, COUNT = 0.023, 0.0034, 620
random.seed(3)
bpy.ops.wm.read_factory_settings(use_empty=True); s = bpy.context.scene; bpy.ops.rigidbody.world_add(); s.rigidbody_world.substeps_per_frame = 9; s.rigidbody_world.solver_iterations = 20
def solid(o, shape, **k):
    bpy.context.view_layer.objects.active = o; o.select_set(True); bpy.ops.rigidbody.object_add(type=k.pop('type', 'PASSIVE')); r = o.rigid_body; r.collision_shape = shape; r.use_margin = True; r.collision_margin = k.pop('margin', 0.001); r.friction = 0.55; r.restitution = 0.12
    for a, b in k.items(): setattr(r, a, b)
    o.select_set(False)
def slab(at, size):
    bpy.ops.mesh.primitive_cube_add(size=1, location=at); o = bpy.context.object; o.scale = size; bpy.ops.object.transform_apply(location=False, rotation=False, scale=True); solid(o, 'BOX')
# The inside of the chest, and walls above it while they fall.
IX, IY = 0.425, 0.215
for x in (-1, 1): slab((x * (IX + 0.05), 0, 0.6), (0.1, 0.7, 1.2))
for y in (-1, 1): slab((0, y * (IY + 0.05), 0.6), (1.2, 0.1, 1.2))
# A thick floor: coins this thin went straight through a sheet, and half of them were lost under it.
slab((0, 0, 0.17), (1.2, 0.8, 0.2))
bpy.ops.mesh.primitive_cylinder_add(vertices=14, radius=R, depth=T); proto = bpy.context.object; coins = [proto]
for i in range(1, COUNT): o = proto.copy(); s.collection.objects.link(o); coins.append(o)
for i, o in enumerate(coins):
    o.location = (random.gauss(0, 0.17), random.gauss(0, 0.075), 0.55 + i * 0.006); o.location.x = max(-0.39, min(0.39, o.location.x)); o.location.y = max(-0.17, min(0.17, o.location.y))
    o.rotation_euler = (random.uniform(0, 6.28), random.uniform(0, 6.28), random.uniform(0, 6.28)); solid(o, 'CYLINDER', type='ACTIVE', mass=0.03, linear_damping=0.12, angular_damping=0.25)
END = 260; s.frame_end = END; s.rigidbody_world.point_cache.frame_end = END
for f in range(1, END + 1): s.frame_set(f)
dg = bpy.context.evaluated_depsgraph_get(); turn = Matrix.Rotation(-math.pi / 2, 4, 'X'); rows = []
for o in coins:
    w = turn @ o.evaluated_get(dg).matrix_world @ turn.inverted();   # The game's coin lies along its own Y, Blender's along Z.
    p = w.to_translation(); q = w.to_quaternion()
    if abs(p.x) < IX and abs(p.z) < IY and 0.25 < p.y < 0.6: rows.append((p.y, p, q))
rows.sort(key=lambda r: -r[0]); print('coins', len(rows), 'top', round(rows[0][0], 3), 'bottom', round(rows[-1][0], 3))
# Only what can be seen from in front and above is written: the rest lies under it.
import mathutils.bvhtree as bt
tris, owner, ring = [], [], [(math.cos(k / 12 * math.tau) * R, math.sin(k / 12 * math.tau) * R) for k in range(12)]; pts = []
for i, (_, p, q) in enumerate(rows):
    k = len(pts); pts += [p + q @ Vector((x, 0, z)) for x, z in ring]; tris.append(tuple(range(k, k + 12))); owner.append(i)
tree = bt.BVHTree.FromPolygons(pts, tris); views = [Vector(v).normalized() for v in ((0, 1, 0.25), (0, 0.8, 1), (0.7, 0.8, 0.6), (-0.7, 0.8, 0.6), (0, 0.45, 1))]
def seen(i):
    _, p, q = rows[i]
    for v in views:
        for x, z in ring[::2] + [(0, 0)]:
            at = p + q @ Vector((x * 0.92, 0, z * 0.92)); hit = tree.ray_cast(at + v * 1.5, -v)
            if hit[0] is None or owner[hit[2]] == i or hit[3] > 1.498: return True
    return False
kept = [rows[i] for i in range(len(rows)) if seen(i)]; print('seen', len(kept)); rows = kept
with open(WORK + '/out/coins.bin', 'wb') as f:
    for _, p, q in rows: f.write(struct.pack('<7f', p.x, p.y, p.z, q.x, q.y, q.z, q.w))
