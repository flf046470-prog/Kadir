export class DateRoom {
  constructor(update){this.update=update;this.closed=false;this.live=false;this.mic=false;this.hear=true;}
  async open(id){
    this.ctx=new AudioContext();
    await this.ctx.resume();
    await this.ctx.audioWorklet.addModule("/vr/capture.js");
    if(this.closed)return;
    // Capture is opt-in. Readiness includes successful playback initialization.
    this.panner=this.ctx.createPanner();this.panner.panningModel="HRTF";
    this.gain=this.ctx.createGain();this.panner.connect(this.gain).connect(this.ctx.destination);
    const socket=this.socket=new WebSocket("wss://"+location.host+"/vr-room/"+encodeURIComponent(id));
    socket.binaryType="arraybuffer";
    socket.onmessage=e=>{
      if(this.closed)return;
      if(typeof e.data==="string"){
        const msg=JSON.parse(e.data);
        if(msg.type==="seat"){this.info=msg;socket.send("ready");}
        if(msg.type==="live")this.live=true;
        if(msg.type==="interaction"){
          const actor=msg.mine?"Sen":"Eşleşmen";
          const phrases={flower:" bir çiçek sundu.",coffee:" kahve ikram etti.",question:" sordu: Bir günlüğüne hangi şehirde yaşardın?"};
          this.activity=msg.mine?({flower:"Bir çiçek sundun.",coffee:"Kahve ikram ettin.",question:"Sordun: Bir günlüğüne hangi şehirde yaşardın?"})[msg.action]:actor+phrases[msg.action];
          this.object=msg.action;
        }
        if(msg.type==="game")this.activity=msg.left?"Masada "+msg.left+" taş kaldı. "+(msg.mine?"Sıra eşleşmende.":"Sıra sende."):msg.mine?"Son taşı sen aldın!":"Son taşı eşleşmen aldı!";
        this.update();return;
      }
      const bytes=new Uint8Array(e.data);
      if(bytes[0]===1 && bytes.length===641 && this.hear)this.play(new Int16Array(bytes.slice(1).buffer));
      if(bytes[0]===3 && bytes.length===321 && this.hear)this.play(new Int16Array(bytes.slice(1).buffer),8000);
      if(bytes[0]===2 && bytes.length===87){
        const values=Array.from(new Float32Array(bytes.slice(3).buffer));
        if(!values.every(Number.isFinite))return;
        const parts=[];for(let i=0;i<21;i+=7){
          // Mirror the remote seat around the table and bound each tracked part to its own side.
          const [x,y,z,qx,qy,qz,qw]=values.slice(i,i+7);
          parts.push([-Math.max(-.55,Math.min(.55,x)),Math.max(.48,Math.min(2.35,y)),
            -2.25-Math.max(-.35,Math.min(.35,z)),qz,qw,-qx,-qy]);
        }
        this.avatar={parts,style:bytes[1],gesture:bytes[2]===1};
        const [x,y,z]=parts[0];this.panner.setPosition(x,y,z);
      }
    };
    socket.onclose=()=>{if(!this.closed){this.close();this.update("Bağlantı kapandı. Yeniden katılmak için buluşmayı seç.");}};
    socket.onerror=()=>socket.close();
  }
  async toggleMic(){
    if(this.closed)return;
    if(!this.stream){
      const stream=await navigator.mediaDevices.getUserMedia({video:false,audio:{channelCount:1,echoCancellation:true,noiseSuppression:true}});
      if(this.closed){stream.getTracks().forEach(t=>t.stop());return;}
      this.stream=stream;
      const source=this.ctx.createMediaStreamSource(stream),capture=new AudioWorkletNode(this.ctx,"fiore-voice");
      capture.port.onmessage=({data})=>{
        if(!this.live||!this.mic||this.socket.readyState!==1||this.socket.bufferedAmount>4096)return;
        if(this.socket.bufferedAmount>1024)this.lowRateUntil=performance.now()+3000;
        const compact=performance.now()<(this.lowRateUntil??0);
        const samples=compact?Int16Array.from({length:160},(_,i)=>(data[2*i]+data[2*i+1])/2):data;
        const packet=new Uint8Array(samples.byteLength+1);packet[0]=compact?3:1;
        packet.set(new Uint8Array(samples.buffer),1);this.socket.send(packet);
      };
      const silent=this.ctx.createGain();silent.gain.value=0;source.connect(capture).connect(silent).connect(this.ctx.destination);
    }
    this.mic=!this.mic;for(const track of this.stream.getAudioTracks())track.enabled=this.mic;
  }
  interact(action){if(this.live&&this.socket.readyState===1)this.socket.send(action);}
  mutePeer(){this.hear=!this.hear;if(this.gain)this.gain.gain.value=this.hear?1:0;}
  play(samples,rate=16000){
    const ctx=this.ctx,now=ctx.currentTime;
    if(this.next>now+.16)return;
    const buffer=ctx.createBuffer(1,samples.length,rate);
    buffer.getChannelData(0).set(Float32Array.from(samples,v=>v/32768));
    const source=ctx.createBufferSource();source.buffer=buffer;source.connect(this.panner);
    const at=Math.max(this.next??0,now+.012);source.start(at);this.next=at+buffer.duration;
  }
  pose(parts,style,gesture){
    if(!this.live||this.socket.readyState!==1||this.socket.bufferedAmount>2048)return;
    const data=new Uint8Array(87);data.set([2,style,gesture?1:0]);
    data.set(new Uint8Array(Float32Array.from(parts.flat()).buffer),3);this.socket.send(data);
    const [x,y,z,a,b,c,d]=parts[0],l=this.ctx.listener;
    l.setPosition(x,y,z);l.setOrientation(-2*(a*c+d*b),-2*(b*c-d*a),2*(a*a+b*b)-1,2*(a*b-d*c),1-2*(a*a+c*c),2*(b*c+d*a));
  }
  close(){this.closed=true;this.live=false;this.stream?.getTracks().forEach(t=>t.stop());this.socket?.close();if(this.ctx?.state!=="closed")this.ctx?.close().catch(()=>{});}
}
