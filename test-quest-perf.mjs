import { readFileSync } from 'node:fs';
const runChecks = async (perfCode,xrCode) => {
  let tests=0, total=0;
  const assert=(ok,why)=>{if(!ok)throw Error(why);tests++};
  async function run(debug,quest){
    let t=0,windowFrame=null,vrFrame=null,draws=0,uploads=0,views=0,tap,lastPanel='',left=true;
    const ctx={fillText(str){if(str.includes(' FPS'))lastPanel=str},clearRect(){},fillRect(){},strokeRect(){},measureText(){return {width:100}}};
    const da=()=>{draws++};
    const gl=new Proxy({TRIANGLES:4,drawArrays:da,drawElements:da,texImage2D(){uploads++},createTexture(){return {}}},{get:(o,k)=>k in o?o[k]:()=>({})});
    const el={style:{},textContent:'',classList:{contains(){return false},add(){},remove(){}},addEventListener(ev,f){if(ev==='pointerdown')tap=f},insertAdjacentElement(){},getContext:()=>ctx,appendChild(){}};
    const canvas={getContext:()=>gl,width:100,height:80};
    const doc={getElementById:(id)=>id==='world'?canvas:el,createElement:()=>({...el,style:{}}),body:el};
    const matrix=new Float32Array([1,0,0,0,0,1,0,0,0,0,1,0,0,0,0,1]),view={transform:{matrix},projectionMatrix:matrix};
    let end=null;
    const session={inputSources:[{gripSpace:{},handedness:'left'}],renderState:{},updateRenderState(p){Object.assign(this.renderState,p)},requestReferenceSpace:async()=>({}),requestAnimationFrame(cb){vrFrame=cb},addEventListener(e,cb){if(e==='end')end=cb},end(){end()}};
    const frame={session,getViewerPose:()=>({transform:{matrix},views:[view,view]}),getPose:()=>left?view:null};
    const nav={userAgent:quest?'OculusBrowser':'Desktop',xr:{isSessionSupported:async()=>true,requestSession:async()=>session}};
    const win={ICEWALK_ENGINE:{player:{x:0,z:0},state:'play',step(){},renderView(){views++;gl.drawArrays(4,0,12)}}};
    const env={window:win,document:doc,navigator:nav,localStorage:{getItem:()=>null,setItem(){}},location:{search:debug?'?perf=1':''},performance:{now:()=>t},devicePixelRatio:1,requestAnimationFrame(cb){windowFrame=cb;return 1},cancelAnimationFrame(){windowFrame=null},XRWebGLLayer:class{constructor(s,g,o){this.opts=o;this.fixedFoveation=0} getViewport(){return {width:640,height:640,x:0,y:0}}}};
    const boot=src=>new Function(...Object.keys(env),src)(...Object.values(env));
    boot(perfCode);boot(xrCode);
    const X=win.ANTARKTIKA_XR, P=win.ANTARKTIKA_PERF;
    assert((gl.drawArrays!==da)===debug,'draw hooks');assert(!!windowFrame===debug,'window RAF');
    if(debug){for(let i=0;i<100;i++){t+=1000/60;windowFrame(t)} assert(P.fps===60,'window FPS')}
    await X.enter();assert(session.renderState.baseLayer.opts.antialias===!quest,'layer');
    const tick=(ms,count)=>{for(let i=0;i<count;i++){ t+=ms;windowFrame?.(t);vrFrame(t,frame);total++ }};
    tick(1000/72,175);assert(views===350,'stereo'); assert(X.stats.frames===175,'frames counted once');
    if(debug){
      assert(P.fps===72&&P.p95===13.9,'XR stats');
      assert(P.samples.at(-1).source==='xr'&&P.draws===4&&P.tris===12,'per-stereo draws');
      assert(lastPanel.includes('72 FPS'),'panel text');
    }else{assert(P.samples.length===0&&uploads===1,'no diagnostic work')}
    left=false;const before=uploads;tick(1000/36,260);
    assert(uploads===before,'hidden wrist');assert(quest?X.stats.scale<0.72:X.stats.scale===1,'adaptive');
    if(debug){assert(P.fps===36,'slow frames');tap();tap();tap();assert(gl.drawArrays===da&&!windowFrame&&!P.xrFrame,'disable');tap();tap();tap();assert(gl.drawArrays!==da&&P.xrFrame,'toggle on')}
    X.exit();left=true;await X.enter();tick(1000/90,165);assert(X.stats.scale===(quest?0.72:1),'scale reset');if(debug)assert(P.fps===90&&P.p95===11.1,'clean restart');
    X.exit();assert(!X.active,'session end');
    await X.enter();
    tick(1000/72,1);
    for(let i=0;i<96;i++)tick(1000/(i%8?72:36),1);
    assert(X.stats.scale===(quest?0.64:1),'frequent misses with good median');
    X.exit();await X.enter();
    tick(1000/72,40);tick(200,1);tick(1000/72,60);
    assert(X.stats.scale===(quest?0.72:1),'one outlier');
    X.exit();
  }
  for(const debug of [false,true])for(const quest of [true,false])await run(debug,quest);
  return {tests,frames:total,views:2*total};
};
const sources = ['js/perf.js', 'js/xr.js'].map(p => readFileSync(p, 'utf8'));
console.log(await runChecks(...sources));
