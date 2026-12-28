import * as T from "three";
import { canOccupy, slideMove, type Obstacle } from "./navigation";

const FLOOR=.2,SNAP=Math.PI/4;
type Deps={renderer:T.WebGLRenderer;scene:T.Scene;camera:T.PerspectiveCamera;rig:T.Group;obstacles:()=>Obstacle[];ready:()=>boolean;facing:()=>number;onStart:()=>void;onEnd:(x:number,z:number,yaw:number)=>void;nextRoom:()=>void;nextSeason:()=>void;labels:VrLabels};
export type VrLabels={title:string;loading:string;help:string[]};

/** Headset controls: teleport, stick walking, snap turns, and a floating help panel at the entrance. */
export function createVr({renderer,scene,camera,rig,obstacles,ready,facing,onStart,onEnd,nextRoom,nextSeason,labels}:Deps){
 const head=new T.Vector3(),hit=new T.Vector3(),direction=new T.Vector3(),origin=new T.Vector3(),euler=new T.Euler(),quaternion=new T.Quaternion(),floor=new T.Plane(new T.Vector3(0,1,0),-FLOOR),ray=new T.Ray(),rotation=new T.Matrix4();
 const cleanup:Array<()=>void>=[],held=new Set<string>();let session:XRSession|null=null;
 const marker=new T.Mesh(new T.RingGeometry(.16,.21,40).rotateX(-Math.PI/2),new T.MeshBasicMaterial({color:0xe5c898,transparent:true,opacity:.9,depthWrite:false}));marker.visible=false;marker.renderOrder=4;scene.add(marker);

 const canvas=document.createElement("canvas");canvas.width=1024;canvas.height=640;const texture=new T.CanvasTexture(canvas);texture.colorSpace=T.SRGBColorSpace;
 const panel=new T.Mesh(new T.PlaneGeometry(1.12,.7),new T.MeshBasicMaterial({map:texture,transparent:true,fog:false,toneMapped:false}));panel.visible=false;panel.renderOrder=5;scene.add(panel);
 function draw(loading:boolean){const g=canvas.getContext("2d")!;g.clearRect(0,0,1024,640);g.fillStyle="rgba(14,19,17,.92)";g.beginPath();g.roundRect(0,0,1024,640,36);g.fill();g.fillStyle="#f4efe4";g.font="600 68px Georgia,serif";g.fillText(labels.title,64,120);g.fillStyle="#d9cdb4";g.font="44px system-ui,sans-serif";(loading?[labels.loading]:labels.help).forEach((line,i)=>g.fillText(line,64,218+i*76,896));texture.needsUpdate=true;}
 // The scene camera sits inside the rig and follows the headset; the internal XR camera ignores the rig here.
 const headPosition=()=>camera.getWorldPosition(head);
 const headYaw=()=>euler.setFromQuaternion(camera.getWorldQuaternion(quaternion),"YXZ").y;
 /** Moves the headset, not the play-space centre, to a floor position. */
 function moveTo(x:number,z:number){headPosition();rig.position.x+=x-head.x;rig.position.z+=z-head.z;rig.updateMatrixWorld(true);}
 function turn(angle:number){headPosition();const x=rig.position.x-head.x,z=rig.position.z-head.z,c=Math.cos(angle),s=Math.sin(angle);rig.position.x=head.x+x*c+z*s;rig.position.z=head.z-x*s+z*c;rig.rotation.y+=angle;rig.updateMatrixWorld(true);}
 function face(x:number,z:number){headPosition();turn(Math.atan2(head.x-x,head.z-z)-headYaw());}
 const focused=()=>session?.visibilityState==="visible";
 function aim(controller:T.Object3D){rotation.extractRotation(controller.matrixWorld);ray.origin.setFromMatrixPosition(controller.matrixWorld);ray.direction.copy(direction.set(0,0,-1)).applyMatrix4(rotation);return !!ray.intersectPlane(floor,hit)&&ray.origin.distanceTo(hit)<9&&canOccupy(hit.x,hit.z,obstacles());}

 const controllers=[0,1].map(i=>{
  const controller=renderer.xr.getController(i);rig.add(controller);controller.visible=false;
  const line=new T.Line(new T.BufferGeometry().setFromPoints([new T.Vector3(),new T.Vector3(0,0,-1)]),new T.LineBasicMaterial({color:0xe5c898,transparent:true,opacity:.7}));line.scale.z=4;controller.add(line);
  const body=new T.Mesh(new T.CapsuleGeometry(.014,.07,4,10).rotateX(Math.PI/2),new T.MeshStandardMaterial({color:0x2b2a27,roughness:.6}));body.position.z=.03;controller.add(body);
  const select=()=>{if(ready()&&focused()&&aim(controller))moveTo(hit.x,hit.z);};controller.addEventListener("select",select);cleanup.push(()=>controller.removeEventListener("select",select));
  return {controller,line};
 });
 function start(){
  session=renderer.xr.getSession();onStart();
  // Tracking starts at the play-space centre: put that centre where the visitor was standing.
  rig.position.set(camera.position.x,FLOOR,camera.position.z);rig.rotation.y=facing();rig.updateMatrixWorld(true);
  const yaw=rig.rotation.y,x=rig.position.x,z=rig.position.z;panel.position.set(x-Math.sin(yaw)*1.7+Math.cos(yaw)*.95,FLOOR+1.45,z-Math.cos(yaw)*1.7-Math.sin(yaw)*.95);panel.lookAt(x,FLOOR+1.5,z);panel.visible=true;draw(!ready());
 }
 function end(){headPosition();const yaw=headYaw();session=null;panel.visible=marker.visible=false;for(const {controller} of controllers)controller.visible=false;rig.position.set(0,0,0);rig.rotation.set(0,0,0);onEnd(head.x,head.z,yaw);}
 renderer.xr.addEventListener("sessionstart",start);renderer.xr.addEventListener("sessionend",end);
 // Fires once per press, so a held button or stick does not repeat.
 function pressed(id:string,down:boolean){const fresh=down&&!held.has(id);if(down)held.add(id);else held.delete(id);return fresh;}
 function update(dt:number){
  if(!session)return;const active=focused();marker.visible=false;
  controllers.forEach(({controller,line},i)=>{const source=session!.inputSources[i];controller.visible=active&&!!source;if(!active||!source||!ready())return;const ok=source.targetRayMode==="tracked-pointer"&&aim(controller);line.scale.z=ok?ray.origin.distanceTo(hit):2;if(ok){marker.position.set(hit.x,FLOOR+.03,hit.z);marker.visible=true;}});
  if(!active||!ready())return;
  for(const source of session.inputSources){
   const pad=source.gamepad,hand=source.handedness;if(!pad||source.hand)continue;const x=pad.axes[2]??0,y=pad.axes[3]??0;
   if(hand==="right"){if(pressed("snap",Math.abs(x)>.7))turn(-Math.sign(x)*SNAP);}
   else if(Math.hypot(x,y)>.25){const yaw=headYaw(),speed=dt*1.3;origin.copy(headPosition());const p=slideMove({x:origin.x,z:origin.z},(Math.cos(yaw)*x+Math.sin(yaw)*y)*speed,(-Math.sin(yaw)*x+Math.cos(yaw)*y)*speed,obstacles());moveTo(p.x,p.z);}
   if(pressed(`${hand}-room`,!!pad.buttons[4]?.pressed))nextRoom();
   if(pressed(`${hand}-season`,!!pad.buttons[5]?.pressed))nextSeason();
  }
 }
 return {update,moveTo,face,loaded:()=>draw(false),
  /** Used by the installed headset app, where tapping the icon counts as the user gesture. */
  async enter(){if(!navigator.xr||!await navigator.xr.isSessionSupported("immersive-vr"))return false;const next=await navigator.xr.requestSession("immersive-vr",{optionalFeatures:["local-floor","bounded-floor"]});await renderer.xr.setSession(next);return true;},
  dispose(){renderer.xr.removeEventListener("sessionstart",start);renderer.xr.removeEventListener("sessionend",end);cleanup.forEach(fn=>fn());session?.end().catch(()=>{});texture.dispose();}};
}
