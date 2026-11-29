import {buildScene} from "./scene.js";
import {DateRoom} from "./room.js";
const el=id=>document.getElementById(id), canvas=el("world");
const menu=document.createElement("canvas");menu.width=1000;menu.height=620;
const ctx=menu.getContext("2d");
let baseSpace,recenter=true,seated=false,boundary=.75;
let scene,session,space,style=0,actions=[],rects=[],room=null,env="basic_cafe",mirror=false,gesture=false;
let title="",detail="",note="",busy=false,profileAvatar=null,lastPose=0,point=null;
const clamp=(n,a,b)=>Math.max(a,Math.min(b,n));
async function api(path,body,method){
  const res=await fetch("/api/"+path,{method:method??(body?"POST":"GET"),credentials:"same-origin",
    headers:body?{"Content-Type":"application/json"}:{},body:body?JSON.stringify(body):undefined});
  if(!res.ok)throw Error(res.status===401?"Quest tarayıcısında FioreMatch hesabına giriş yap.":(await res.json().catch(()=>({}))).error??"İşlem tamamlanamadı.");
  return res.json();
}
function say(s){note=s;el("notice").textContent=s;paint();}
function show(name,text,buttons){title=name;detail=text;actions=buttons;paint();}
function paint(){
  el("title").textContent=title;el("detail").textContent=detail;
  el("controls").replaceChildren(...actions.map(([name,fn])=>{const b=document.createElement("button");b.textContent=name;b.onclick=()=>run(fn);return b;}));
  ctx.fillStyle="#fff6e9";ctx.fillRect(0,0,1000,620);ctx.fillStyle="#724951";ctx.font="24px sans-serif";ctx.fillText("FioreMatch VR",40,48);
  ctx.fillStyle="#352c2b";ctx.font="48px Georgia";ctx.fillText(title,40,112,920);
  ctx.font="22px sans-serif";ctx.fillText(detail,40,158,920);ctx.fillText(note,40,595,920);
  rects=[];actions.forEach(([name],i)=>{const x=40+(i%2)*465,y=190+Math.floor(i/2)*68;rects.push([x,y,445,58]);
    ctx.fillStyle="#ecdcd0";ctx.fillRect(x,y,445,58);ctx.fillStyle="#43332f";ctx.fillText(name,x+16,y+36,411);});
  scene?.menu(menu);if(!session)flat();
}
async function run(fn){if(busy)return;busy=true;try{await fn();}catch(e){say(e.message);}finally{busy=false;}}
function go(url){leave();if(session)session.end().finally(()=>location.assign(url));else location.assign(url);}
const back=["Salona dön",home];
function home(){mirror=false;profileAvatar=null;show("Karşılama salonu","Buluşma alanını seç.",[
 ["Keşfet",discover],["Eşleşmelerim",matches],["Sanal buluşmalar",dates],["Avatarım",avatar],
 ["Mesajlar",()=>go("/tr/app/matches")],["Mağaza",()=>show("Mağaza","PLUS ve VIP ayrı ayrı 1,00 ABD doları/ay. Satın alma ve geri yükleme Quest uygulamasındaki Üyelikler bölümünde.",[back])],
 ["Ayarlar",settings]]);}
function settings(){show("Ayarlar","Hareket olmadan konumunu sıfırlayabilirsin.",[
 ["Kullanım: "+(seated?"Oturarak":"Ayakta"),()=>{seated=!seated;recenter=true;settings();}],
 ["Kişisel alan: "+boundary+" m",()=>{boundary=boundary===.75?1.2:.75;settings();}],
 ["Konumu sıfırla",()=>{recenter=true;}],["Profil ve gizlilik",()=>go("/tr/app/profile")],back]);}
function avatar(){mirror=true;profileAvatar=null;show("Avatarım","Saçını, tenini, kıyafetini ve vücut görünümünü seç.",[
 ["Kıyafet rengi",()=>{style=(style&252)|((style+1)&3);avatar();}],
 ["Ten tonu",()=>{style=(style&243)|((style+4)&12);avatar();}],["Saç modeli ve rengi",()=>{style=(style&207)|((style+16)&48);avatar();}],["Vücut görünümü",()=>{style=(style+64)%256;avatar();}],["Kaydet",async()=>{await api("vr/avatar",{style},"PUT");say("Avatarın kaydedildi.");home();}],back]);}
async function discover(){
 const {results}=await api("discover?limit=20");let index=0;
 function next(){const card=results[index++];if(!card){profileAvatar=null;return show("Keşfet","Şu anda başka öneri yok.",[back]);}
  const p=card.profile??{};profileAvatar=p.avatarStyle??0;
  const vote=async kind=>{const r=await api("likes",{toUserId:card.profileId,kind});say(r.matched?"Karşılıklı eşleştiniz.":"");next();};
  show(p.displayName??"Profil",[p.age,p.countryId,p.bio].filter(Boolean).join(" · "),[["Beğen",()=>vote("like")],["Geç",()=>vote("pass")],back]);}
 next();
}
function pages(name,rows,label,choose,offset=0){
 const controls=rows.slice(offset,offset+6).map(r=>[label(r),()=>choose(r)]);
 if(offset)controls.push(["Önceki",()=>pages(name,rows,label,choose,offset-6)]);
 if(rows.length>offset+6)controls.push(["Sonraki",()=>pages(name,rows,label,choose,offset+6)]);
 show(name,rows.length?"":"Henüz kayıt yok.",[...controls,back]);
}
async function matches(){const {conversations}=await api("matches");pages("Eşleşmelerim",conversations,r=>r.partnerName,r=>{
 const invite=async environment=>{await api("virtual-dates",{matchId:r.matchId,environment});say("Davet gönderildi.");await dates();};
 show(r.partnerName,"Özel buluşmaya davet et.",[["Fiore Café · Ücretsiz",()=>invite("basic_cafe")],["Sunset Beach · PLUS",()=>invite("sunset_beach")],back]);});}
async function dates(){
 const r=await api("virtual-dates");if(!r.available)return show("Sanal buluşmalar","Bu hesap için henüz açılmadı.",[back]);
 pages("Sanal buluşmalar",[...r.upcoming,...r.invites],d=>d.partnerName+" · "+(d.status==="accepted"?"Katıl":d.mine?"Yanıt bekleniyor":"Davet"),d=>{
 if(d.status==="accepted")return join(d.id);
 const answer=async response=>{await api("virtual-dates/"+d.id,{response});await dates();};
 show(d.partnerName,d.environment==="sunset_beach"?"Sunset Beach":"Fiore Café",d.mine?[back]:[["Kabul et",()=>answer("accept")],["Reddet",()=>answer("decline")],back]);});
}
function leave(){room?.close();room=null;gesture=false;env="basic_cafe";home();}
async function join(id){
 if(!session)throw Error("Önce VR salonuna gir.");
 leave();const current=new DateRoom(message=>{if(room!==current)return;if(message){leave();say(message);}else roomMenu();});
 room=current;roomMenu();try{await current.open(id);}catch(e){leave();throw e;}
}
function roomMenu(){
 const r=room;if(!r)return;
 env=r.info?.environment??"basic_cafe";
 const partner=r.info?.partnerId;
 const controls=[["Buluşmadan ayrıl",leave],["Mikrofon "+(r.mic?"kapat":"aç"),async()=>{await r.toggleMic();roomMenu();}],
 ["Karşı tarafın sesini "+(r.hear?"kapat":"aç"),()=>{r.mutePeer();roomMenu();}],["Gülümse",()=>{gesture=!gesture;}]];
 if(partner)controls.push(["Şikâyet et",async()=>{await api("reports",{reportedId:partner,reason:"harassment",details:"VR buluşması sırasında bildirildi."});say("Bildirim gönderildi.");}],
 ["Engelle ve ayrıl",async()=>{leave();await api("blocks",{userId:partner});say("Kullanıcı engellendi.");}]);
 if(r.live)controls.push(["Çiçek sun",()=>r.interact("flower")],["Kahve ikram et",()=>r.interact("coffee")],["Tanışma sorusu",()=>r.interact("question")],["Sırayla bir taş al",()=>r.interact("play")]);
 show(env==="sunset_beach"?"Sunset Beach":"Fiore Café",r.live?(r.activity??"Buluşma başladı."):"Diğer katılımcı bekleniyor.",controls);
}
const defaultPose=()=>[[0,1.50,0,0,0,0,1],[-.23,1.06,-.16,0,0,0,1],[.23,1.06,-.16,0,0,0,1]];
function previewAvatar(){
 if(!mirror && profileAvatar===null)return null;
 const parts=defaultPose().map(([x,y,z])=>[x+.92,y,z-1.75,0,1,0,0]);
 return {parts,style:profileAvatar??style};
}
function flat(){
 if(!scene)return;const gl=scene.gl;gl.bindFramebuffer(gl.FRAMEBUFFER,null);gl.viewport(0,0,canvas.width,canvas.height);
 gl.clearColor(.92,.82,.75,1);gl.clear(gl.COLOR_BUFFER_BIT|gl.DEPTH_BUFFER_BIT);
 const f=1.5,aspect=canvas.width/canvas.height;
 const proj=new DOMMatrix([f/aspect,0,0,0,0,f,0,0,0,0,-1.002,-1,0,0,-.1,0]);
 scene.render(proj.translate(0,-1.40,-1.35).toFloat32Array(),{env,avatar:previewAvatar()});
}
function aim(frame,input){
 const pose=frame.getPose(input.targetRaySpace,space);if(!pose)return null;
 const m=pose.transform.matrix;if(m[10]<=.01)return null;
 const t=(m[14]+1.55)/m[10];if(t<0)return null;
 const x=m[12]-m[8]*t,y=m[13]-m[9]*t;
 const menuX=room?.live?1.12:0;
 if(Math.abs(x-menuX)>.82||Math.abs(y-1.38)>.51)return null;
 return {x:((x-menuX)/1.64+.5)*1000,y:(.5-(y-1.38)/1.02)*620,point:[x,y,-1.54]};
}
function poseArray(p){const a=p.position,b=p.orientation;return [a.x,a.y,a.z,b.x,b.y,b.z,b.w];}
function frame(time,frame){
 if(!session)return;session.requestAnimationFrame(frameLoop);
 if(recenter&&baseSpace){
   const p=frame.getViewerPose(baseSpace)?.transform;
   if(p){const m=p.matrix,yaw=Math.atan2(m[8],m[10]);
     space=baseSpace.getOffsetReferenceSpace(new XRRigidTransform({x:m[12],y:seated?m[13]-1.42:0,z:m[14]},
       {x:0,y:Math.sin(yaw/2),z:0,w:Math.cos(yaw/2)}));recenter=false;}
 }
 const viewer=frame.getViewerPose(space);if(!viewer)return;
 const parts=defaultPose();parts[0]=poseArray(viewer.transform);point=null;
 for(const input of session.inputSources){
   const aimAt=aim(frame,input);if(aimAt)point=aimAt.point;
   const grip=input.gripSpace??input.hand?.get("wrist");const p=grip&&frame.getPose(grip,space);
   if(p)parts[input.handedness==="left"?1:2]=poseArray(p.transform);
 }
 if(room && time-lastPose>50){room.pose(parts,style,gesture);lastPose=time;}
 const gl=scene.gl,layer=session.renderState.baseLayer;gl.bindFramebuffer(gl.FRAMEBUFFER,layer.framebuffer);
 gl.clearColor(.92,.82,.75,1);gl.clear(gl.COLOR_BUFFER_BIT|gl.DEPTH_BUFFER_BIT);
 for(const view of viewer.views){const v=layer.getViewport(view);gl.viewport(v.x,v.y,v.width,v.height);
   const pv=new DOMMatrix(view.projectionMatrix).multiply(new DOMMatrix(view.transform.inverse.matrix));
   const remote=room?.avatar;
   const near=remote&&Math.hypot(...remote.parts[0].slice(0,3).map((v,i)=>v-parts[0][i]))<boundary;
   scene.render(pv.toFloat32Array(),{env,object:room?.object,avatar:near?null:(remote??previewAvatar()),hands:parts.slice(1).map(p=>p.slice(0,3)),point,showMenu:true,menuX:room?.live?1.12:0});}
}
const frameLoop=frame;
async function enter(){
 if(!navigator.xr)throw Error("Bu tarayıcı VR oturumunu desteklemiyor. Quest Browser ile aç.");
 if(!scene)throw Error("3D sahne yüklenemedi.");
 session=await navigator.xr.requestSession("immersive-vr",{requiredFeatures:["local-floor"],optionalFeatures:["hand-tracking"]});
 session.addEventListener("end",()=>{session=null;leave();flat();});
 try{
 await scene.gl.makeXRCompatible();session.updateRenderState({baseLayer:new XRWebGLLayer(session,scene.gl)});
 baseSpace=space=await session.requestReferenceSpace("local-floor");recenter=true;
 session.addEventListener("select",e=>{const hit=aim(e.frame,e.inputSource);if(!hit)return;
 const idx=rects.findIndex(([x,y,w,h])=>hit.x>=x&&hit.x<=x+w&&hit.y>=y&&hit.y<=y+h);
 if(idx>=0){if(room&&idx===0)leave();else run(actions[idx][1]);}});
 session.requestAnimationFrame(frameLoop);
 }catch(e){await session.end();throw e;}
}
el("enter").onclick=()=>run(enter);
try{scene=buildScene(canvas);}catch(e){say(e.message);}
home();api("vr/avatar").then(r=>{style=clamp(r.style,0,255);}).catch(()=>{});
