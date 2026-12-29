"""Fetches what the crate opening is made from: Poly Haven's CC0 chest, hut and tools, into $KC_TREASURE."""
import json,os,sys,urllib.request,concurrent.futures as f
WORK=os.environ.get('KC_TREASURE','/tmp/kc-treasure')
H={'User-Agent':'Mozilla/5.0'}
def get(u,p):
    os.makedirs(os.path.dirname(p),exist_ok=True)
    if os.path.exists(p) and os.path.getsize(p)>0: return p,os.path.getsize(p)
    d=urllib.request.urlopen(urllib.request.Request(u,headers=H),timeout=120).read(); open(p,'wb').write(d); return p,len(d)
jobs=[]
os.makedirs(WORK,exist_ok=True); os.chdir(WORK)
for a,r in [('treasure_chest','2k'),('Lantern_01','2k'),('wine_barrel_01','2k'),('wooden_crate_01','2k'),('wooden_bucket_01','1k'),('wooden_axe_02','1k'),('wooden_stool_01','1k')]:
    j=json.loads(urllib.request.urlopen(urllib.request.Request(f'https://api.polyhaven.com/files/{a}',headers=H),timeout=60).read())['gltf'][r]['gltf']
    jobs.append((j['url'],f'models/{a}/{a}.gltf'))
    for k,v in j['include'].items(): jobs.append((v['url'],f'models/{a}/{k}'))
for t in ['dark_wooden_planks','weathered_brown_planks']:
    for m in ['diff','nor_gl','arm']: jobs.append((f'https://dl.polyhaven.org/file/ph-assets/Textures/jpg/2k/{t}/{t}_{m}_2k.jpg',f'textures/{t}_{m}.jpg'))
with f.ThreadPoolExecutor(8) as ex:
    for p,n in ex.map(lambda x:get(*x),jobs): print(n//1024,'kB',p)
