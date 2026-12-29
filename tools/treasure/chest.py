"""The chest at two weights, its lid and hasp hung where they turn. Writes chest-full.glb and chest-lite.glb (no textures)."""
import bpy, math, sys
from mathutils import Vector
import os
WORK=os.environ.get('KC_TREASURE','/tmp/kc-treasure')
SRC=WORK+'/models/treasure_chest/treasure_chest.gltf'
os.makedirs(WORK+'/out',exist_ok=True)
def build(out, budget):
    bpy.ops.wm.read_factory_settings(use_empty=True)
    bpy.ops.import_scene.gltf(filepath=SRC)
    D={o.name.replace('treasure_chest_',''):o for o in bpy.data.objects if o.type=='MESH'}
    for name,o in D.items():
        bpy.context.view_layer.objects.active=o; o.select_set(True)
        m=o.data; m.calc_loop_triangles(); n=len(m.loop_triangles)
        # Welded first: seams split a corner per UV island, and a collapse would tear them apart.
        import bmesh
        bm=bmesh.new(); bm.from_mesh(m); bmesh.ops.remove_doubles(bm,verts=bm.verts,dist=1e-5); bm.to_mesh(m); bm.free()
        mod=o.modifiers.new('d','DECIMATE'); mod.ratio=min(1,budget[name]/n); mod.use_collapse_triangulate=True
        bpy.ops.object.modifier_apply(modifier='d')
        for p in m.polygons: p.use_smooth=True
        try: m.set_sharp_from_angle(angle=math.radians(38))
        except Exception as e: print(e)
        o.data.materials.clear(); o.data.materials.append(bpy.data.materials.get('chest') or bpy.data.materials.new('chest'))
        m.calc_loop_triangles(); print(name,n,'->',len(m.loop_triangles)); o.select_set(False)
        o.name=name; m.name=name
    # The hasp hangs from the lid's front edge.
    lid,lock=D['lid'],D['lock']; w=lock.matrix_world.copy(); lock.parent=lid; lock.matrix_parent_inverse=lid.matrix_world.inverted(); lock.matrix_world=w
    bpy.ops.export_scene.gltf(filepath=out,export_format='GLB',export_materials='PLACEHOLDER',export_normals=True,export_tangents=False,export_yup=True,export_animations=False,export_apply=False)
build(WORK+'/out/chest-full.glb',dict(bottom=13500,lid=10500,handle_left=420,handle_right=420,lock=1500))
build(WORK+'/out/chest-lite.glb',dict(bottom=3600,lid=2700,handle_left=130,handle_right=130,lock=420))
