import * as T from "three";

/** Interior surfaces: baked diffuse light plus reflections captured inside the living room. */
export function applyBakedLight(material:T.MeshStandardMaterial,map:T.Texture,intensity:number){
 material.lightMap=map;material.lightMapIntensity=intensity;
 material.onBeforeCompile=shader=>{
  // Sky and lamp light are already in the lightmap: keep only direct sun and specular reflections.
  shader.fragmentShader=shader.fragmentShader
   .replace("#include <lights_fragment_begin>",T.ShaderChunk.lights_fragment_begin.replace("vec3 irradiance = getAmbientLightIrradiance( ambientLightColor );","vec3 irradiance = vec3( 0.0 );").replace(/irradiance \+= getHemisphereLightIrradiance\([^;]+;/g,""))
   .replace("#include <lights_fragment_maps>",T.ShaderChunk.lights_fragment_maps.replace(/iblIrradiance \+= getIBLIrradiance\([^;]+;/g,"")
    // Dim reflections where the baked light is dark, so corners and undersides do not glow.
    +"\n#if defined( USE_LIGHTMAP ) && defined( RE_IndirectSpecular )\n radiance *= clamp( dot( lightMapIrradiance, vec3( 0.3333 ) ) * 0.9, 0.06, 1.0 );\n#endif\n");
 };
 material.customProgramCacheKey=()=>"skysphere-baked";
}

/** Vertical sky gradient; the horizon colour matches the fog so distant land blends in. */
export function createSky(){
 const uniforms={top:{value:new T.Color()},horizon:{value:new T.Color()}};
 const mesh=new T.Mesh(new T.SphereGeometry(230,24,16),new T.ShaderMaterial({uniforms,side:T.BackSide,depthWrite:false,fog:false,
  vertexShader:"varying vec3 v;void main(){v=position;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}",
  fragmentShader:"uniform vec3 top;uniform vec3 horizon;varying vec3 v;void main(){float h=clamp(normalize(v).y,0.,1.);gl_FragColor=vec4(mix(horizon,top,pow(h,.55)),1.);\n#include <tonemapping_fragment>\n#include <colorspace_fragment>\n}"}));
 mesh.renderOrder=-1;mesh.frustumCulled=false;
 return {mesh,set(horizon:number){uniforms.horizon.value.set(horizon).multiplyScalar(1.5);uniforms.top.value.set(horizon).lerp(new T.Color(0x3f74a8),.62);}};
}

/** Illustrative Andean ridge across the lake; not a survey of the actual view. */
export function createRidge(){
 const nx=200,nz=26,geometry=new T.PlaneGeometry(420,90,nx,nz);geometry.rotateX(-Math.PI/2);
 const p=geometry.attributes.position,colors=new Float32Array(p.count*3);
 const fold=(x:number,s:number)=>1-Math.abs(((x*s)%2+2)%2-1);
 const height=(x:number,z:number)=>{const t=(z+45)/90,profile=Math.sin(Math.min(1,t*1.35)*Math.PI/2);const warp=Math.sin(z*.11+x*.021)*5;return profile*(9+17*fold(x+warp+31,.019)+9*fold(x-warp*1.6,.047)+4*fold(x+z*.9,.117)+1.8*fold(x*1.1-z*1.7,.31))-3;};
 for(let i=0;i<p.count;i++)p.setY(i,height(p.getX(i),p.getZ(i)));
 geometry.computeVertexNormals();geometry.setAttribute("color",new T.BufferAttribute(colors,3));
 const mesh=new T.Mesh(geometry,new T.MeshStandardMaterial({vertexColors:true,roughness:1}));mesh.position.z=165;
 const forest=new T.Color(0x3d4d3c),rock=new T.Color(0x6d706c),snow=new T.Color(0xeef2f5),c=new T.Color(),n=geometry.attributes.normal;
 return {mesh,snowline(level:number){for(let i=0;i<p.count;i++){const y=p.getY(i)+Math.sin(p.getX(i)*.7)*1.2;c.copy(forest).lerp(rock,T.MathUtils.smoothstep(y,5,13)).lerp(snow,T.MathUtils.smoothstep(y,level,level+5)*T.MathUtils.smoothstep(n.getY(i),.45,.75));c.toArray(colors,i*3);}geometry.attributes.color.needsUpdate=true;}};
}

/** Procedural flames on two crossed cards: no video texture, cheap enough for a headset. */
export function createFire(){
 const time={value:0},group=new T.Group();
 const material=new T.ShaderMaterial({uniforms:{time},transparent:true,depthWrite:false,blending:T.AdditiveBlending,side:T.DoubleSide,
  vertexShader:"varying vec2 vUv;void main(){vUv=uv;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}",
  fragmentShader:`uniform float time;varying vec2 vUv;
float h(vec2 p){return fract(sin(dot(p,vec2(127.1,311.7)))*43758.5453);}
float n(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);return mix(mix(h(i),h(i+vec2(1.,0.)),f.x),mix(h(i+vec2(0.,1.)),h(i+vec2(1.,1.)),f.x),f.y);}
void main(){vec2 u=vUv;float t=time*1.5;float s=n(vec2(u.x*5.,u.y*3.-t))*.6+n(vec2(u.x*11.,u.y*6.-t*1.9))*.4;
u.x+=(s-.5)*.22*u.y;float tongues=.45+.55*n(vec2(u.x*6.+3.,t*.35));float edge=smoothstep(0.,.22,u.x)*smoothstep(1.,.78,u.x);
float f=clamp((tongues*edge*1.25-u.y+(s-.5)*.7)*2.2,0.,1.)*smoothstep(0.,.06,u.y);
vec3 c=mix(vec3(.9,.12,.01),vec3(1.,.55,.12),f)+vec3(.5,.35,.12)*f*f;gl_FragColor=vec4(c*f*1.5,f);\n#include <colorspace_fragment>\n}`});
 for(const [x,y,w,size] of [[-.04,.24,.8,.50],[.09,.19,.6,.40]]){const card=new T.Mesh(new T.PlaneGeometry(w,size),material);card.position.set(x,y,0);card.rotation.y=-Math.PI/2+x*2;card.renderOrder=3;group.add(card);}
 return {group,update(t:number){time.value=t;}};
}
