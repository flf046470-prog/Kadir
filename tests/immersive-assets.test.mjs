import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
const dir=new URL('../public/immersive/',import.meta.url);
function glb(name){const b=fs.readFileSync(new URL(name,dir));return JSON.parse(b.subarray(20,20+b.readUInt32LE(12)).toString());}
test('embedded textures are real images, not blank canvases',()=>{
 for(const name of ['skysphere-residence.glb','skysphere-residence-mobile.glb','tour/residence.glb','tour/residence-mobile.glb']){
  const j=glb(name);assert.ok(j.images.length>0,name);
  // A solid black 512px JPEG is about 2.3 KB; plain-coloured WebP maps may be smaller, so compare identical sizes.
  const sizes=j.images.map(i=>j.bufferViews[i.bufferView].byteLength);
  const blank=sizes.filter(s=>s===2296).length;assert.equal(blank,0,`${name}: ${sizes.join()}`);
  assert.ok(new Set(sizes).size>sizes.length*.4,`${name}: ${sizes.join()}`);
 }
});
test('baked surfaces have a second UV set, a lightmap file and an intensity',()=>{
 const manifest=JSON.parse(fs.readFileSync(new URL('tour-manifest.json',dir)));
 for(const suffix of ['','-mobile']){
  const j=glb(`tour/residence${suffix}.glb`),baked=j.nodes.filter(n=>n.extras?.lightmap);assert.ok(baked.length>10);
  for(const n of baked){
   assert.ok(manifest.lighting[n.extras.lightmap]>0);
   assert.ok(fs.statSync(new URL(`tour/light-${n.extras.lightmap}${suffix}.webp`,dir)).size>20000);
   for(const p of j.meshes[n.mesh].primitives)assert.ok('TEXCOORD_1' in p.attributes,n.name);
  }
 }
});
