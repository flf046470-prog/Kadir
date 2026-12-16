import fs from 'node:fs';
import assert from 'node:assert/strict';
const html=fs.readFileSync('index.html','utf8');
const js=[...html.matchAll(/<script>([\s\S]*?)<\/script>/g)];
for(const script of js)new Function(script[1]);
function section(first,last){
  const start=html.indexOf(first),end=html.indexOf(last,start);
  assert(start>=0 && end>start,first);
  return html.slice(start,end);
}
// Test the production paths, with a recording GL sink instead of a headset.
const tracks=section('const trackCorners=', 'const sky={prog:');
const snow=section('const flakeN=', 'if(X)return;');
const terrain=section('let tv=0,offset=', 'window.ICEWALK_TERRAIN_DRAWN=tv;');
const frames=[],marks=[],eye=[0,0,0],uploads=[],draws=[],origins=[];
const gl=new Proxy({
  bindBuffer(_,b){this.current=b},
  bufferData(_,data){uploads.push([this.current, data.slice()])},
  drawArrays(...args){draws.push(args)},
  drawElements(_,count,type,offset){frames.push([offset,count])},
  uniform3fv(_,value){origins.push(value)}
},{get:(o,key)=>o[key]??(()=>{})});
let reads=0;
const opts={gl,trackGPU:{buf:'tracks'},snowBuffer:'snow',sizeBuffer:'size',snowX:new Float32Array(1740),
  eye,player:{x:0,z:0},s:{},FLAKES:580,storm:.1,elapsed:1,view:[],proj:[],terrainY(){reads++;return 0},
  window:{ICEWALK_VISUALS:{quality:'low'},ICEWALK_TRACKS:{marks,visible:()=>marks.map(m=>({...m,alpha:.5}))},
          ANTARKTIKA3D:{snowFactor:()=>1}}};
const app=new Function(...Object.keys(opts),tracks+'\nreturn {paint(X){renderTracks(view,X?.xr?.stereo);'+snow+'},land(terrainChunks,pl){'+terrain+'return tv;}}')(...Object.values(opts));
function pair(){
 const stereo={origin:[1,2,3]};
 for(let i=0;i<2;i++)app.paint({xr:{stereo}});
}
for(let i=0;i<200;i++)marks.push({x:i*.25,z:1,fx:1,fz:0});
pair();
assert.equal(reads,1200);
assert.deepEqual(uploads.map(([buf,data])=>[buf,data.byteLength]),[['tracks',28800],['snow',3132]]);
assert.deepEqual(draws.map(x=>x[2]),[1200,261,1200,261]);
assert.equal(origins[0],origins[1]);
for(let i=1;i<72;i++)pair();
assert.equal(reads,1200);
assert.equal(uploads.length,144);
assert.equal(draws.length,288);
marks.shift();marks.push({x:45,z:2,fx:0,fz:1});
pair();assert.equal(reads,1206);
marks.length=0;opts.window.ANTARKTIKA3D.snowFactor=()=>0;
const n=uploads.length;pair();assert.equal(uploads.length,n);
opts.window.ANTARKTIKA3D.snowFactor=()=>1;
app.paint(null);app.paint(null);assert.equal(uploads.length,n+2);
let batched=0,single=0;
for(let mask=0;mask<256;mask++){
 let expected=[],chunks=[];
 for(let j=0;j<8;j++){
   const visible=mask&(1<<j);
   if(visible)expected.push(j);
   chunks.push({off:j*12,count:6,c:[visible?1:-1,0,0],r:.1});
 }
 frames.length=0;
 assert.equal(app.land(chunks,[[1,0,0,0]]),expected.length*2);
 assert.deepEqual(frames.flatMap(([off,count])=>Array.from({length:count/6},(_,i)=>off/12+i)),expected);
 single+=expected.length;batched+=frames.length;
}
console.log({scripts:js.length,visibilityPatterns:256,submittedChunks:single,drawCalls:batched,snowBytesPerStereoFrame:3132,trackUploadsPerStereoFrame:1});
