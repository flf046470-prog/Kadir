"""A gold coin's two faces as pictures: the game's own kangaroo mid-bound on one, its boomerang on the other. Heights read off the model by casting rays at it."""
import bpy, math, os, sys, json
WORK=os.environ.get('KC_TREASURE','/tmp/kc-treasure')
HERE=os.path.dirname(os.path.abspath(__file__))+'/../..'
import numpy as np
from mathutils import Vector
from mathutils.bvhtree import BVHTree
N=512
bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.ops.import_scene.gltf(filepath=HERE+'/packages/client/public/models/kangaroo.glb')
print('actions',[a.name for a in bpy.data.actions])
arm=next(o for o in bpy.data.objects if o.type=='ARMATURE')
run=next(a for a in bpy.data.actions if a.name.lower().startswith('run'))
arm.animation_data_create(); arm.animation_data.action=run
if hasattr(arm.animation_data,'action_slot') and run.slots: arm.animation_data.action_slot=run.slots[0]
f0,f1=run.frame_range; best=None
def mesh_at(fr):
    bpy.context.scene.frame_set(int(fr)); dg=bpy.context.evaluated_depsgraph_get(); V=[];F=[]
    for o in bpy.data.objects:
        if o.type!='MESH' or o.hide_render or o.name.startswith('Icosphere'): continue
        e=o.evaluated_get(dg); m=e.to_mesh(); m.calc_loop_triangles(); k=len(V)
        V+=[e.matrix_world@v.co for v in m.vertices]; F+=[tuple(k+i for i in t.vertices) for t in m.loop_triangles]; e.to_mesh_clear()
    return V,F
def heights(V,F,axis_view,up,span,center,flip=False):
    t=BVHTree.FromPolygons(V,F); right=up.cross(axis_view)
    if flip: right=-right
    z=np.full((N,N),np.nan)
    for j in range(N):
        for i in range(N):
            o=center+right*((i+.5)/N-.5)*span+up*(.5-(j+.5)/N)*span+axis_view*5
            h=t.ray_cast(o,-axis_view)
            if h[0] is not None: z[j,i]=(h[0]-center).dot(axis_view)
    return z
fr=f0+(f1-f0)*float(sys.argv[-1] if len(sys.argv)>1 and sys.argv[-1].replace('.','').isdigit() else .62)
V,F=mesh_at(fr); P=np.array([v[:] for v in V]); lo,hi=P.min(0),P.max(0); print('bounds',lo.round(2),hi.round(2))
c=Vector(((lo[0]+hi[0])/2,(lo[1]+hi[1])/2,(lo[2]+hi[2])/2)); span=max(hi[1]-lo[1],hi[2]-lo[2])*1.02
z=heights(V,F,Vector((1,0,0)),Vector((0,0,1)),span,c)
np.save(WORK+'/roo.npy',z); print('covered',np.isfinite(z).mean())
bpy.ops.wm.read_factory_settings(use_empty=True); bpy.ops.import_scene.gltf(filepath=HERE+'/packages/client/public/models/props/boomerang.glb')
V,F=mesh_at(1); P=np.array([v[:] for v in V]); lo,hi=P.min(0),P.max(0); print('boomerang',lo.round(2),hi.round(2)); d=hi-lo; thin=int(np.argmin(d)); ax=[Vector((1,0,0)),Vector((0,1,0)),Vector((0,0,1))]
view=ax[thin]; up=ax[2] if thin!=2 else ax[1]; c=Vector(((lo+hi)/2).tolist()); z=heights(V,F,view,up,max(d)*1.02,c); np.save(WORK+'/boom.npy',z); print('covered',np.isfinite(z).mean())
