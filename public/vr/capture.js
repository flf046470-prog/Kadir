// Accumulate exactly 20 ms of mono audio, downsampled to 16 kHz.
class VoiceCapture extends AudioWorkletProcessor {
  constructor(){super();this.phase=0;this.sum=0;this.count=0;this.index=0;this.frame=new Int16Array(320);}
  process(inputs){
    for(const sample of inputs[0]?.[0]??[]){
      this.phase+=16000;this.sum+=sample;this.count++;
      if(this.phase<sampleRate)continue;
      this.phase-=sampleRate;
      this.frame[this.index++]=Math.round(Math.max(-1,Math.min(1,this.sum/this.count))*32767);
      this.sum=0;this.count=0;
      if(this.index===320){this.port.postMessage(this.frame);this.index=0;}
    }
    return true;
  }
}
registerProcessor("fiore-voice",VoiceCapture);
