// Metres throughout. The camera follows the headset without artificial locomotion.
const I=()=>new DOMMatrix();
export function buildScene(canvas) {
  const gl=canvas.getContext("webgl",{alpha:false,antialias:true,xrCompatible:true});
  if(!gl) throw Error("3D grafik desteği bulunamadı.");
  const program=gl.createProgram();
  for(const [type,source] of [[gl.VERTEX_SHADER,`attribute vec3 pos,norm; attribute vec2 uv;
    uniform mat4 pv,model; varying float light; varying vec2 tex;
    void main(){vec3 n=normalize(mat3(model)*norm);light=.64+.36*max(0.,dot(n,normalize(vec3(-.55,.9,.45))));
    gl_Position=pv*model*vec4(pos,1.);tex=uv;}`],[gl.FRAGMENT_SHADER,`precision mediump float;
    varying float light; varying vec2 tex; uniform vec3 color; uniform sampler2D label; uniform bool printed;
    void main(){gl_FragColor=printed?texture2D(label,tex):vec4(color*light,1.);}`]]){
    const shader=gl.createShader(type);gl.shaderSource(shader,source);gl.compileShader(shader);
    if(!gl.getShaderParameter(shader,gl.COMPILE_STATUS))throw Error(gl.getShaderInfoLog(shader));
    gl.attachShader(program,shader);
  }
  gl.linkProgram(program);if(!gl.getProgramParameter(program,gl.LINK_STATUS))throw Error("3D programı yüklenemedi.");
  gl.useProgram(program);gl.enable(gl.DEPTH_TEST);
  const un=n=>gl.getUniformLocation(program,n);
  const uniforms=Object.fromEntries(["model","pv","color","printed"].map(n=>[n,un(n)]));
  const attrs=["pos","norm","uv"].map(n=>gl.getAttribLocation(program,n));
  const quad=[];
  function face(a,b,c,d,n){
    for(const [p,u,v] of [[a,0,1],[b,1,1],[c,1,0],[a,0,1],[c,1,0],[d,0,0]])quad.push(...p,...n,u,v);
  }
  face([-.5,-.5,.5],[.5,-.5,.5],[.5,.5,.5],[-.5,.5,.5],[0,0,1]);
  const panel=mesh(quad);
  for(const side of [-.5,.5]){
    face([side,-.5,-.5],[side,-.5,.5],[side,.5,.5],[side,.5,-.5],[2*side,0,0]);
    face([-.5,side,-.5],[.5,side,-.5],[.5,side,.5],[-.5,side,.5],[0,2*side,0]);
  }
  face([-.5,-.5,-.5],[.5,-.5,-.5],[.5,.5,-.5],[-.5,.5,-.5],[0,0,-1]);
  const box=mesh(quad),ball=[];
  function sphere(i,j){const a=i*Math.PI/10,b=j*Math.PI/8;const n=[Math.sin(a)*Math.cos(b),Math.cos(a),Math.sin(a)*Math.sin(b)];return [...n.map(k=>k*.5),...n,0,0];}
  for(let i=0;i<10;i++)for(let j=0;j<16;j++)
    for(const [u,v] of [[i,j],[i+1,j],[i+1,j+1],[i,j],[i+1,j+1],[i,j+1]])ball.push(...sphere(u,v));
  const orb=mesh(ball);
  function mesh(data){const buf=gl.createBuffer();gl.bindBuffer(gl.ARRAY_BUFFER,buf);gl.bufferData(gl.ARRAY_BUFFER,new Float32Array(data),gl.STATIC_DRAW);return {buf,count:data.length/8};}
  function draw(shape,model,color,texture=false){
    gl.bindBuffer(gl.ARRAY_BUFFER,shape.buf);attrs.forEach((a,i)=>{gl.enableVertexAttribArray(a);gl.vertexAttribPointer(a,i===2?2:3,gl.FLOAT,false,32,[0,12,24][i]);});
    gl.uniformMatrix4fv(uniforms.model,false,model.toFloat32Array());gl.uniform3fv(uniforms.color,color);
    gl.uniform1i(uniforms.printed,texture?1:0);gl.drawArrays(gl.TRIANGLES,0,shape.count);
  }
  const wood=[.52,.31,.22],brass=[.84,.62,.35],rose=[.73,.35,.38],leaf=[.22,.43,.32],cream=[.97,.87,.75];
  const palettes=[rose,leaf,[.22,.39,.59],[.55,.31,.57]];
  const skins=[[.98,.78,.63],[.79,.56,.41],[.49,.31,.23],[.37,.22,.16]];
  const tex=gl.createTexture();gl.bindTexture(gl.TEXTURE_2D,tex);
  for(const p of [gl.TEXTURE_WRAP_S,gl.TEXTURE_WRAP_T])gl.texParameteri(gl.TEXTURE_2D,p,gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,gl.LINEAR);
  function menu(image){gl.bindTexture(gl.TEXTURE_2D,tex);gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA,gl.RGBA,gl.UNSIGNED_BYTE,image);}
  const place=(x,y,z,w,h,d)=>I().translate(x,y,z).scale(w,h,d);
  return {gl,menu,render(pv,state){
    gl.uniformMatrix4fv(uniforms.pv,false,pv);
    const B=(x,y,z,w,h,d,c)=>draw(box,place(x,y,z,w,h,d),c);
    const S=(x,y,z,w,h,d,c)=>draw(orb,place(x,y,z,w,h,d),c);
    const beach=state.env==="sunset_beach";
    B(0,-.09,-2,16,.16,18,beach?[.88,.74,.54]:[.73,.58,.47]);
    if(beach){
      B(0,0,-10,40,.08,10,[.29,.6,.66]);S(-2.8,2.6,-11,1.8,1.8,1.8,[1,.66,.35]);
    }else{
      B(0,2,-5,12,4,.18,[.94,.82,.72]);
      for(let i=-2;i<=2;i++){B(i*1.55,2.15,-4.86,1.4,2.25,.12,[.47,.66,.68]);B(i*1.55,2.15,-4.75,.045,2.25,.05,brass);}
      for(const x of [-2.4,2.4]){B(x,2.9,-2,.03,1.3,.03,brass);S(x,2.31,-2,.48,.35,.48,[1,.86,.58]);
        B(x,.28,-3,.52,.56,.52,cream);for(let j=0;j<5;j++)S(x+Math.sin(j)*.18,.72+j*.09,-3+Math.cos(j)*.15,.34,.6,.32,leaf);}
    }
    for(const x of [-.76,.76]){B(x,.4,-1.35,.64,.15,.65,rose);B(x,.67,-1.65,.64,.55,.10,rose);}
    S(0,.74,-1.15,1.65,.12,1.05,wood);B(0,.36,-1.15,.15,.7,.15,brass);
    S(.3,.85,-1.1,.13,.16,.13,cream);S(-.22,.89,-1.18,.13,.24,.13,leaf);S(-.22,1.05,-1.18,.14,.12,.14,rose);
    if(state.object==="coffee"){S(.02,.86,-.95,.14,.17,.14,cream);S(.02,.938,-.95,.108,.012,.108,wood);}
    if(state.object==="flower"){B(0,.98,-.95,.018,.35,.018,leaf);for(let j=0;j<6;j++)S(.045*Math.cos(j),1.16,-.95+.045*Math.sin(j),.09,.06,.09,rose);}
    if(state.avatar){
      const {parts,style,gesture}=state.avatar,head=parts[0],skin=skins[(style>>2)&3],shirt=palettes[style&3];
      const [x,y,z]=head; const build=(style>>6)&3; S(x,y-.4,z,.38+build*.038,.50+build*.024,.26,shirt);
      const mat=new DOMMatrix();const q=new DOMPoint(...head.slice(3));
      const angle=2*Math.acos(Math.min(1,Math.max(-1,q.w)))*180/Math.PI;
      mat.translateSelf(x,y,z);if(Math.hypot(q.x,q.y,q.z)>.001)mat.rotateAxisAngleSelf(q.x,q.y,q.z,angle);
      const part=(px,py,pz,w,h,d,c)=>draw(orb,mat.translate(px,py,pz).scale(w,h,d),c);
      part(0,0,0,.29,.36,.28,skin);const hair=(style>>4)&3;
      const hairColors=[wood,[.18,.13,.11],[.79,.63,.40],[.53,.23,.17]];
      part(0,.11,.01,.30,.155+hair*.013,.29,hairColors[hair]);
      if(hair===1||hair===3)part(0,-.01,.09,.32,.35,.17,hairColors[hair]);
      if(hair===2)part(.08,.17,.04,.15,.14,.16,hairColors[hair]);
      for(const a of [-.054,.054])part(a,.025,-.131,.027,.032,.015,wood);
      part(0,-.074,-.13,.068,gesture?.028:.014,.015,rose);
      // The headset tracks head and palms. Infer elbows and seated legs locally.
      function limb(a,b,width,color){
        const dx=b[0]-a[0],dy=b[1]-a[1],dz=b[2]-a[2],length=Math.hypot(dx,dy,dz);
        if(length<.001)return;
        const mid=I().translate((a[0]+b[0])/2,(a[1]+b[1])/2,(a[2]+b[2])/2);
        if(Math.hypot(dx,dz)>.001)mid.rotateAxisAngleSelf(dz,0,-dx,Math.acos(Math.max(-1,Math.min(1,dy/length)))*180/Math.PI);
        draw(orb,mid.scale(width,length+.04,width),color);
      }
      for(let i=1;i<3;i++){
        const hand=parts[i],side=i===1?1:-1,shoulder=[x+side*.17,y-.27,z],elbow=[(shoulder[0]+hand[0])/2+side*.06,Math.min(shoulder[1]-.12,hand[1]+.02),z+.05];
        limb(shoulder,elbow,.105,shirt);limb(elbow,hand,.085,skin);S(...hand.slice(0,3),.11,.14,.08,skin);
        const knee=[x+side*.105,y-.70,z+.19];limb([x+side*.09,y-.58,z],knee,.145,shirt);limb(knee,[knee[0],Math.max(.12,y-1.08),knee[2]],.12,wood);
      }
    }
    for(const hand of state.hands??[])S(...hand,.055,.055,.055,brass);
    if(state.showMenu) draw(panel,place(state.menuX??0,1.38,-1.55,1.64,1.02,.001),cream,true);
    if(state.point) S(...state.point,.022,.022,.022,rose);
  }};
}
