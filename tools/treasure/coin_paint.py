"""Paints the coin sheet (colour, normal, occlusion/roughness/metal) from the heights coin.py read. Needs Pillow and numpy."""
import os
os.chdir(os.environ.get("KC_TREASURE","/tmp/kc-treasure"))
import numpy as np
from PIL import Image, ImageFilter
N=512
def smooth(a,r):
    k=int(np.ceil(r*3)); w=np.exp(-.5*(np.arange(-k,k+1)/r)**2); w/=w.sum(); p=np.pad(a,k,mode='edge')
    p=np.apply_along_axis(lambda v:np.convolve(v,w,'valid'),1,p); return np.apply_along_axis(lambda v:np.convolve(v,w,'valid'),0,p)
yy,xx=np.mgrid[0:N,0:N]; x=(xx+.5)/N*2-1; y=(yy+.5)/N*2-1; r=np.hypot(x,y); th=np.arctan2(y,x)
def relief(path,size,dx,dy,depth):
    z=np.load(path); m=np.isfinite(z); z=np.where(m,z,np.nan); lo,hi=np.nanpercentile(z,2),np.nanpercentile(z,99.5)
    h=np.clip((np.where(m,z,lo)-lo)/(hi-lo),0,1)**.8; h=np.where(m,.35+.65*h,0)
    im=Image.fromarray((h*255).astype(np.uint8)).resize((int(N*size),)*2,Image.LANCZOS); c=Image.new('L',(N,N),0); c.paste(im,((N-im.width)//2+int(dx*N),(N-im.height)//2+int(dy*N))); return np.asarray(c)/255*depth
def face(motif):
    h=np.zeros((N,N))
    # The rim stands proud, worn round; inside it a ring of beads.
    h+=.9*np.exp(-((r-.94)/.045)**2)
    beads=np.exp(-(((r-.83)/.022)**2))*np.clip(np.cos(th*64)*.5+.5,0,1)**1.5; h+=.55*beads
    h=np.maximum(h,motif)
    return h
roo=relief('roo.npy',.72,0,.0,1.0); small=relief('boom.npy',.26,0,.27,.6)
boom=relief('boom.npy',.70,0,.04,1.0)
a=face(np.maximum(roo,small*0)); b=face(boom)
rng=np.random.default_rng(4)
def maps(h,seed):
    g=np.random.default_rng(seed)
    n=smooth(g.normal(size=(N,N)),1.2)*.25+smooth(g.normal(size=(N,N)),5)*1.1
    # Handled money: hair-thin scratches every way, dents, the high parts rubbed bright.
    s=np.zeros((N,N))
    for _ in range(90):
        p=g.uniform(0,N,2); a0=g.uniform(0,np.pi*2); L=g.uniform(20,170); c=g.uniform(-.004,.004); t=np.arange(0,L,.5); px=(p[0]+np.cos(a0+c*t)*t).astype(int); py=(p[1]+np.sin(a0+c*t)*t).astype(int); ok=(px>=0)&(px<N)&(py>=0)&(py<N); s[py[ok],px[ok]]=g.uniform(.3,1)
    s=smooth(s,.7)
    H=smooth(h,1.6)*9+n*.35-s*.9
    dy,dx=np.gradient(H); nx,ny=-dx,dy; nz=np.ones_like(H)*1.25; l=np.sqrt(nx*nx+ny*ny+nz*nz); normal=np.stack([nx/l*.5+.5,ny/l*.5+.5,nz/l*.5+.5],-1)
    hollow=np.clip(smooth(h,14)-smooth(h,1.5),0,1); hollow=np.clip(hollow*1.9+np.clip(-n*.12,0,.2),0,1)
    ao=1-hollow*.55
    rough=np.clip(.25+hollow*.45+np.abs(n)*.05+s*.12-smooth(h,2)*.05,.14,.8)
    gold=np.array([255,196,92])/255.; dark=np.array([120,66,24])/255.
    col=gold*(1-hollow[...,None]*.75)+dark*hollow[...,None]*.75; col*=(1-.06*np.clip(n,-1,1))[...,None]
    return np.clip(col,0,1),normal,np.stack([ao,rough,np.ones_like(ao)],-1)
A,B=maps(a,1),maps(b,2)
for k,name in enumerate(['color','normal','data']):
    Image.fromarray((np.concatenate([A[k],B[k]],1)*255).round().astype(np.uint8)).save(f'coin_{name}.png')
Image.fromarray((np.concatenate([a,b],1).clip(0,1)*255).astype(np.uint8)).save('coin_height.png')
s=Image.new('RGB',(1024,1536)); [s.paste(Image.open(f'coin_{n}.png'),(0,512*i)) for i,n in enumerate(['color','normal','data'])]; s.save('coin_sheet.png')
