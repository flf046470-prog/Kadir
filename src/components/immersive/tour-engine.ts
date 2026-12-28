import * as T from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { RoomEnvironment } from "three/addons/environments/RoomEnvironment.js";
import { Water } from "three/addons/objects/Water.js";
import { VRButton } from "three/addons/webxr/VRButton.js";
import { MeshoptDecoder } from "three/addons/libs/meshopt_decoder.module.js";
import { applyBakedLight, createFire, createRidge, createSky } from "./tour-surroundings";
import { createVr, type VrLabels } from "./tour-vr";
import { findRoute, slideMove, type Obstacle, type Point } from "./navigation";
import type { Season } from "../seasons/calendar";

type Room={id:string;position:number[];look:number[]};
type Manifest={collision:Obstacle[];rooms:Room[];lighting:Record<string,number>;fire:number[]};
export type TourApi={room:(id:string)=>void;season:(s:Season)=>void;overview:()=>void;move:(axis:string,value:boolean)=>void;reduced:(value:boolean)=>void;dispose:()=>void};
type Options={quality:"low"|"high";season:Season;reduced:boolean;onReady:()=>void;onError:(message:string)=>void;onRoom:(id:string)=>void;signal:AbortSignal;vrLabels:VrLabels;enterVr?:boolean;onSeason?:(s:Season)=>void};
const climates={spring:{sky:0xb9cbd0,ground:0x7c8d62,leaf:0x8b9860,sun:0xffe4b6},summer:{sky:0xb4ced6,ground:0x6d8250,leaf:0x63814a,sun:0xffedc4},autumn:{sky:0xc3b7a0,ground:0x8a805c,leaf:0xb87936,sun:0xffc68e},winter:{sky:0xb8c5ce,ground:0xd9ded7,leaf:0x7a8074,sun:0xe4efff}};

export async function createTour(host:HTMLDivElement, options:Options):Promise<TourApi>{
 const scene=new T.Scene(),camera=new T.PerspectiveCamera(64,1,.06,260),rig=new T.Group();rig.add(camera);scene.add(rig);
 const renderer=new T.WebGLRenderer({antialias:options.quality==="high",alpha:false,powerPreference:"high-performance"});
 renderer.setPixelRatio(Math.min(window.devicePixelRatio,options.quality==="low"?1:1.6));renderer.outputColorSpace=T.SRGBColorSpace;renderer.toneMapping=T.ACESFilmicToneMapping;renderer.toneMappingExposure=1.12;renderer.shadowMap.enabled=true;renderer.shadowMap.type=T.PCFShadowMap;
 // Sun and house never move: one shadow render keeps sunlight out of the rooms at no per-frame cost, in VR too.
 renderer.shadowMap.autoUpdate=false;renderer.shadowMap.needsUpdate=true;renderer.xr.enabled=true;renderer.xr.setReferenceSpaceType("local-floor");
 const canvas=renderer.domElement;canvas.tabIndex=0;canvas.setAttribute("aria-label","Interactive SkySphere architectural concept. Drag to look; W A S D to walk; Escape releases the pointer.");canvas.style.touchAction="none";host.appendChild(canvas);
 const orbit=new OrbitControls(camera,canvas);orbit.enabled=false;orbit.enableDamping=true;orbit.minDistance=3;orbit.maxDistance=65;orbit.maxPolarAngle=Math.PI*.48;
 const pmrem=new T.PMREMGenerator(renderer),roomEnvironment=new RoomEnvironment(),env=pmrem.fromScene(roomEnvironment,.035);scene.environment=env.texture;roomEnvironment.dispose();
 const sky=new T.HemisphereLight(0xe5f0ed,0x655443,2.0);scene.add(sky);
 const sun=new T.DirectionalLight(0xffe2b4,3.6);sun.position.set(-15,24,21);sun.castShadow=true;sun.shadow.mapSize.set(2048,2048);Object.assign(sun.shadow.camera,{left:-17,right:17,top:17,bottom:-17,near:.5,far:70});sun.shadow.normalBias=.025;sun.shadow.bias=-.00015;scene.add(sun);sun.target.position.set(0,0,0);scene.add(sun.target);
 const skyDome=createSky(),ridge=createRidge(),backRidge=createRidge(),fire=createFire();backRidge.mesh.rotation.y=Math.PI;backRidge.mesh.position.set(40,2,-117);scene.add(skyDome.mesh,ridge.mesh,backRidge.mesh,fire.group);fire.group.visible=false;
 const interior:T.MeshStandardMaterial[]=[];let interiorEnv:T.WebGLRenderTarget|undefined;
 let disposed=false,loaded=false,visible=true,hidden=document.hidden,reduce=options.reduced,currentSeason=options.season,overview=false,elapsed=0,last=0,yaw=0,pitch=0,drag: {x:number;y:number}|null=null;
 let model:T.Group|undefined,manifest:Manifest={collision:[],rooms:[],lighting:{},fire:[0,0,0]},route:Point[]=[],destination:Room|undefined;
 const keys=new Set<string>(),buttons=new Set<string>(),cleanup:Array<()=>void>=[];
 const geometry=new T.PlaneGeometry(150,150,64,64);geometry.rotateX(-Math.PI/2);const positions=geometry.attributes.position;
 for(let i=0;i<positions.count;i++){const x=positions.getX(i),z=positions.getZ(i),r=Math.hypot(x,z);let y=-.5+Math.sin(x*.11)*Math.cos(z*.09)*1.4;if(r<14)y=-.35+Math.max(0,Math.min(1,(r-9.7)/4))*(z<2?3.6:.35);if(z>15)y=-2;positions.setY(i,y);}geometry.computeVertexNormals();
 const groundMaterial=new T.MeshStandardMaterial({color:0x7c8d62,roughness:1});const ground=new T.Mesh(geometry,groundMaterial);ground.receiveShadow=true;scene.add(ground);
 const normalData=new Uint8Array(128*128*4);for(let i=0;i<128*128;i++){normalData[i*4]=123+Math.sin(i*.43)*14;normalData[i*4+1]=123+Math.cos(i*.31)*14;normalData[i*4+2]=250;normalData[i*4+3]=255;}
 const waterNormals=new T.DataTexture(normalData,128,128);waterNormals.wrapS=waterNormals.wrapT=T.RepeatWrapping;waterNormals.needsUpdate=true;
 const lake=new Water(new T.PlaneGeometry(170,105),{textureWidth:512,textureHeight:512,waterNormals,sunDirection:sun.position.clone().normalize(),sunColor:0xffe7be,waterColor:0x355b60,distortionScale:1.7,fog:true});lake.rotation.x=-Math.PI/2;lake.position.set(0,-.28,67);scene.add(lake);
 const lakeSimple=new T.Mesh(new T.PlaneGeometry(170,105,28,20),new T.MeshStandardMaterial({color:0x4c7073,metalness:.45,roughness:.19}));lakeSimple.rotation.x=-Math.PI/2;lakeSimple.position.copy(lake.position);scene.add(lakeSimple);
 const crowns:T.Mesh[]=[],trees:T.Group[]=[];for(let i=0;i<12;i++){const tree=new T.Group();tree.position.set((i%2?1:-1)*(15+(i%4)*4),-.1,-12-Math.floor(i/2)*5);const trunk=new T.Mesh(new T.CylinderGeometry(.12,.23,4.8,8),new T.MeshStandardMaterial({color:0x5e5845,roughness:1}));trunk.position.y=2.4;tree.add(trunk);for(let b=0;b<5;b++){const branch=new T.Mesh(new T.CylinderGeometry(.035,.09,2.5,6),trunk.material);branch.position.set(Math.sin(b*2.4)*.55,2.5+b*.32,Math.cos(b*2.4)*.5);branch.rotation.z=Math.sin(b*2.4)*.5;tree.add(branch);}const crown=new T.Mesh(new T.IcosahedronGeometry(2.1,2),new T.MeshStandardMaterial({color:0x718954,roughness:1,flatShading:true}));crown.position.y=4.6;tree.add(crown);crowns.push(crown);trees.push(tree);scene.add(tree);}
 const particlePositions=new Float32Array(240*3);for(let i=0;i<240;i++){let x=((i*31.79)%76)-38;const z=((i*19.17)%90)-35;if(Math.hypot(x,z)<13)x+=x<0?-13:13;particlePositions.set([x,((i*7.19)%19)+1,z],i*3);}
 const particleGeometry=new T.BufferGeometry();particleGeometry.setAttribute("position",new T.BufferAttribute(particlePositions,3));const particleMaterial=new T.PointsMaterial({color:0xffffff,size:.07,transparent:true,opacity:.8,depthWrite:false});const particles=new T.Points(particleGeometry,particleMaterial);scene.add(particles);
 const flowers=new T.Group(),bees=new T.Group();for(let i=0;i<45;i++){const x=(i%2?1:-1)*(12+(i*1.37)%18),z=-5+(i*3.17)%26;const f=new T.Mesh(new T.ConeGeometry(.13,.12,6),new T.MeshStandardMaterial({color:[0xe7b3bd,0xf0d398,0xe1ddd4][i%3],roughness:.8}));f.position.set(x,.18,z);f.rotation.z=.2;flowers.add(f);}for(let i=0;i<7;i++){const bee=new T.Group();const body=new T.Mesh(new T.SphereGeometry(.055,8,6),new T.MeshStandardMaterial({color:0xd8b341}));body.scale.z=1.8;bee.add(body);const wingMat=new T.MeshBasicMaterial({color:0xe5f1ef,transparent:true,opacity:.55,side:T.DoubleSide});for(const sign of [-1,1]){const wing=new T.Mesh(new T.CircleGeometry(.08,8),wingMat);wing.position.x=sign*.06;wing.rotation.x=-Math.PI/2;bee.add(wing);}bees.add(bee);}scene.add(flowers,bees);
 /** Reflections seen from the sofa group; refreshed only when the season changes. */
 function captureInterior(){
  if(!loaded||disposed)return;
  const target=new T.WebGLCubeRenderTarget(options.quality==="low"?128:256,{type:T.HalfFloatType}),probe=new T.CubeCamera(.1,240,target);probe.position.set(5.2,1.5,2.6);scene.add(probe);
  const water=lake.visible,simple=lakeSimple.visible,flames=fire.group.visible;lake.visible=false;lakeSimple.visible=true;fire.group.visible=false;
  probe.update(renderer,scene);lake.visible=water;lakeSimple.visible=simple;fire.group.visible=flames;scene.remove(probe);
  const next=pmrem.fromCubemap(target.texture);target.dispose();for(const m of interior){m.envMap=next.texture;m.envMapIntensity=1;}
  interiorEnv?.dispose();interiorEnv=next;
 }
 function setSeason(s:Season){currentSeason=s;const c=climates[s];scene.background=null;skyDome.set(c.sky);for(const land of [ridge,backRidge])land.snowline(s==="winter"?2:s==="summer"?24:17);scene.fog=new T.Fog(c.sky,80,430);groundMaterial.color.set(c.ground);sun.color.set(c.sun);sun.intensity=s==="winter"?2.3:3.6;for(const m of interior)m.lightMapIntensity=(m.userData.light as number)*(s==="winter"?.82:1);for(const c of crowns){(c.material as T.MeshStandardMaterial).color.set(climates[s].leaf);c.visible=s!=="winter";}particleMaterial.color.set(s==="autumn"?0xd2a060:s==="spring"?0xe8b8c2:0xf2f6f7);particleMaterial.size=s==="autumn"?.13:s==="spring"?.06:.065;particles.visible=s!=="summer";flowers.visible=bees.visible=s==="spring";captureInterior();}
 setSeason(currentSeason);
 const resize=()=>{const {width,height}=host.getBoundingClientRect();if(width&&height){renderer.setSize(width,height,false);camera.aspect=width/height;camera.updateProjectionMatrix();}};const resizeObserver=new ResizeObserver(resize);resizeObserver.observe(host);resize();
 const visibilityObserver=new IntersectionObserver(([e])=>{visible=e.isIntersecting;updateLoop();});visibilityObserver.observe(host);
 const onHidden=()=>{hidden=document.hidden;if(hidden){keys.clear();buttons.clear();}updateLoop();};document.addEventListener("visibilitychange",onHidden);
 function onKey(e:KeyboardEvent){if(document.activeElement!==canvas)return;const key=e.key.toLowerCase();if(["w","a","s","d","arrowup","arrowdown","arrowleft","arrowright"].includes(key)){e.preventDefault();if(e.type==="keydown"){keys.add(key);route=[];}else keys.delete(key);}}
 canvas.addEventListener("keydown",onKey);canvas.addEventListener("keyup",onKey);canvas.addEventListener("blur",()=>keys.clear());
 const down=(e:PointerEvent)=>{if(overview)return;canvas.focus({preventScroll:true});drag={x:e.clientX,y:e.clientY};canvas.setPointerCapture(e.pointerId);};
 const move=(e:PointerEvent)=>{if(!drag||overview||renderer.xr.isPresenting)return;yaw-=(e.clientX-drag.x)*.003;pitch=Math.max(-1.25,Math.min(1.25,pitch-(e.clientY-drag.y)*.003));drag={x:e.clientX,y:e.clientY};route=[];};
 const up=()=>{drag=null;};canvas.addEventListener("pointerdown",down);canvas.addEventListener("pointermove",move);canvas.addEventListener("pointerup",up);canvas.addEventListener("pointercancel",up);
 const vr=VRButton.createButton(renderer,{optionalFeatures:["local-floor","bounded-floor"]});vr.style.position="absolute";vr.style.bottom="18px";vr.style.left="50%";vr.style.transform="translateX(-50%)";vr.style.zIndex="5";host.appendChild(vr);
 const vrTour=createVr({renderer,scene,camera,rig,labels:options.vrLabels,obstacles:()=>manifest.collision,ready:()=>loaded,facing:()=>yaw,
  onStart:()=>{if(overview){overview=false;orbit.enabled=false;camera.position.set(0,1.86,8.35);yaw=0;}route=[];keys.clear();buttons.clear();renderer.xr.setFoveation(1);},
  onEnd:(x,z,angle)=>{camera.fov=64;camera.zoom=1;camera.position.set(x,1.86,z);yaw=angle;pitch=0;resize();},
  nextRoom:()=>{const i=manifest.rooms.findIndex(r=>r.id===destination?.id);goRoom(manifest.rooms[(i+1)%manifest.rooms.length].id);},
  nextSeason:()=>{const order:Season[]=["spring","summer","autumn","winter"],next=order[(order.indexOf(currentSeason)+1)%4];if(options.onSeason)options.onSeason(next);else setSeason(next);}});
 function goRoom(id:string){const room=manifest.rooms.find(r=>r.id===id);if(!room||!loaded)return;if(overview){overview=false;orbit.enabled=false;rig.position.set(0,0,0);camera.position.set(0,1.86,8.35);}destination=room;if(renderer.xr.isPresenting){vrTour.moveTo(room.position[0],room.position[2]);vrTour.face(room.look[0],room.look[2]);options.onRoom(id);return;}if(reduce){camera.position.fromArray(room.position);const direction=new T.Vector3().fromArray(room.look).sub(camera.position);yaw=Math.atan2(-direction.x,-direction.z);pitch=Math.atan2(direction.y,Math.hypot(direction.x,direction.z));route=[];}else route=findRoute({x:camera.position.x,z:camera.position.z},{x:room.position[0],z:room.position[2]},manifest.collision);options.onRoom(id);}
 function frame(time:number){const dt=Math.min(.04,(time-last)/1000||.016);last=time;if(!reduce)elapsed+=dt;
  const reflected=options.quality==="high"&&!renderer.xr.isPresenting;lake.visible=reflected;lakeSimple.visible=!reflected;
  if(!reduce){fire.update(elapsed);lake.material.uniforms.time.value+=dt*.55;for(let i=0;i<240;i++){const off=i*3;particlePositions[off+1]-=dt*(currentSeason==="winter"?.7:.25);particlePositions[off]+=Math.sin(elapsed*.45+i)*dt*.22;if(particlePositions[off+1]<.15)particlePositions[off+1]=18;if(Math.hypot(particlePositions[off],particlePositions[off+2])<11&&particlePositions[off+1]<6)particlePositions[off+1]=17;}particleGeometry.attributes.position.needsUpdate=true;trees.forEach((tree,i)=>tree.rotation.z=Math.sin(elapsed*.35+i)*.009);flowers.scale.y=Math.min(1,.18+elapsed/8);bees.children.forEach((bee,i)=>{bee.position.set(12+Math.sin(elapsed*.5+i)*2,1+Math.sin(elapsed*1.1+i)*.25,3+Math.cos(elapsed*.6+i)*4);bee.rotation.y=elapsed*.4;bee.children.slice(1).forEach((wing,j)=>wing.rotation.y=Math.sin(elapsed*45)*.8*(j?1:-1));});}
  if(loaded&&!renderer.xr.isPresenting){
   if(overview)orbit.update();else{
    if(keys.has("arrowleft")||buttons.has("left"))yaw+=dt*1.25;if(keys.has("arrowright")||buttons.has("right"))yaw-=dt*1.25;
    const forward=Number(keys.has("w")||keys.has("arrowup")||buttons.has("forward"))-Number(keys.has("s")||keys.has("arrowdown")||buttons.has("back"));const side=Number(keys.has("d"))-Number(keys.has("a"));
    if(forward||side){route=[];const n=Math.hypot(forward,side),speed=dt*1.7;const p=slideMove(camera.position,(-Math.sin(yaw)*forward+Math.cos(yaw)*side)/n*speed,(-Math.cos(yaw)*forward-Math.sin(yaw)*side)/n*speed,manifest.collision);camera.position.x=p.x;camera.position.z=p.z;}
    if(route.length){const target=route[0],dx=target.x-camera.position.x,dz=target.z-camera.position.z,dist=Math.hypot(dx,dz),step=dt*2.05;if(dist<step){camera.position.x=target.x;camera.position.z=target.z;route.shift();}else{const p=slideMove(camera.position,dx/dist*step,dz/dist*step,manifest.collision);camera.position.x=p.x;camera.position.z=p.z;}if(!route.length&&destination){const d=new T.Vector3().fromArray(destination.look).sub(camera.position);yaw=Math.atan2(-d.x,-d.z);pitch=Math.atan2(d.y,Math.hypot(d.x,d.z));}}
    camera.rotation.set(pitch,yaw,0,"YXZ");
   }
  }
  vrTour.update(dt);renderer.render(scene,camera);
 }
 function updateLoop(){renderer.setAnimationLoop(!disposed&&(renderer.xr.isPresenting||(!hidden&&visible))?frame:null);}
 updateLoop();
 const api:TourApi={room:goRoom,season:setSeason,overview:()=>{overview=true;route=[];rig.position.set(0,0,0);camera.position.set(22,16,24);orbit.target.set(0,1.7,0);orbit.enabled=true;orbit.update();options.onRoom("overview");},move:(axis,value)=>{if(value){buttons.add(axis);route=[];}else buttons.delete(axis);},reduced:(value)=>{reduce=value;},dispose:()=>{if(disposed)return;disposed=true;renderer.setAnimationLoop(null);resizeObserver.disconnect();visibilityObserver.disconnect();document.removeEventListener("visibilitychange",onHidden);canvas.removeEventListener("keydown",onKey);canvas.removeEventListener("keyup",onKey);canvas.removeEventListener("pointerdown",down);canvas.removeEventListener("pointermove",move);canvas.removeEventListener("pointerup",up);canvas.removeEventListener("pointercancel",up);cleanup.forEach(fn=>fn());vrTour.dispose();orbit.dispose();vr.remove();scene.traverse(o=>{if(o instanceof T.Mesh||o instanceof T.Points||o instanceof T.Line){o.geometry.dispose();const materials=Array.isArray(o.material)?o.material:[o.material];materials.forEach(m=>{Object.values(m).forEach(v=>{if(v instanceof T.Texture)v.dispose();});m.dispose();});}});waterNormals.dispose();interiorEnv?.dispose();env.dispose();pmrem.dispose();renderer.dispose();canvas.remove();}};
 if(process.env.NODE_ENV!=="production")(window as unknown as {__tour?:unknown}).__tour={camera,rig};
 options.signal.addEventListener("abort",api.dispose,{once:true});if(options.signal.aborted){api.dispose();return api;}
 // Enter before the model arrives, so the headset shows a tracked scene with a loading panel at once.
 if(options.enterVr){camera.position.set(0,1.86,8.35);void vrTour.enter().catch(()=>{/* Not allowed here: the on-page VR button remains. */});}
 try{
  const low=options.quality==="low",textures=new T.TextureLoader();
  const lightmap=(key:string)=>textures.loadAsync(`/immersive/tour/light-${key}${low?"-mobile":""}.webp`).then(map=>{map.flipY=false;map.channel=1;map.colorSpace=T.SRGBColorSpace;return map;});
  const [m,description,living,house]=await Promise.all([new GLTFLoader().setMeshoptDecoder(MeshoptDecoder).loadAsync(low?"/immersive/tour/residence-mobile.glb":"/immersive/tour/residence.glb"),fetch("/immersive/tour-manifest.json").then(r=>{if(!r.ok)throw new Error("Model manifest unavailable");return r.json() as Promise<Manifest>;}),lightmap("living"),lightmap("house")]);
  if(disposed){living.dispose();house.dispose();return api;}
  manifest=description;model=m.scene;const maps:Record<string,T.Texture>={living,house},anisotropy=Math.min(low?4:8,renderer.capabilities.getMaxAnisotropy());
  model.traverse(o=>{if(!(o instanceof T.Mesh))return;const material=(o.material as T.MeshStandardMaterial).clone();o.material=material;
   for(const map of [material.map,material.normalMap,material.roughnessMap])if(map)map.anisotropy=anisotropy;
   o.castShadow=!material.transparent;o.receiveShadow=true;const key=o.userData.lightmap as string|undefined;
   if(key&&maps[key]){material.userData.light=manifest.lighting[key];applyBakedLight(material,maps[key],manifest.lighting[key]);interior.push(material);}
  });
  fire.group.position.fromArray(manifest.fire);fire.group.visible=true;
  scene.add(model);if(!renderer.xr.isPresenting){camera.position.set(0,1.86,8.35);yaw=0;pitch=0;}loaded=true;vrTour.loaded();renderer.shadowMap.needsUpdate=true;setSeason(currentSeason);if(renderer.xr.isPresenting)destination=manifest.rooms.find(r=>r.id==="entry");else goRoom("entry");options.onReady();}catch(error){api.dispose();throw error;}
 return api;
}
