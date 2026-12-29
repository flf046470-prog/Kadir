/** `AudioContext` on the mixer in `addon/audio.cc`: the nodes the game makes, and no others. */
let n;
const OUT = 0, GAIN = 1, BIQUAD = 2, SOURCE = 3, OSC = 4, PANNER = 5;
/** A node nothing in the script can reach any more plays out and is gone. */
const gone = new FinalizationRegistry((id) => n.letGo(id));
const clipsGone = new FinalizationRegistry((id) => n.dropClip(id));

class AudioParam {
  constructor(node, index, defaultValue) { this.node = node; this.index = index; this.defaultValue = defaultValue; }
  do(type, value, time = 0, constant = 0) {
    if (!Number.isFinite(value) || !Number.isFinite(time) || !Number.isFinite(constant)) throw new TypeError('an audio parameter has to be a finite number');
    n.param(this.node.id, this.index, type, value, time, constant); return this;
  }
  get value() { return n.param(this.node.id, this.index, 6, 0, 0, 0); }
  set value(v) { this.do(4, Number(v)); }
  setValueAtTime(v, t) { return this.do(0, v, t); }
  linearRampToValueAtTime(v, t) { return this.do(1, v, t); }
  exponentialRampToValueAtTime(v, t) { if (v === 0) throw new RangeError('an exponential ramp cannot reach 0'); return this.do(2, v, t); }
  setTargetAtTime(v, t, constant) { return this.do(3, v, t, constant); }
  cancelScheduledValues(t) { return this.do(5, 0, t); }
  cancelAndHoldAtTime(t) { return this.do(5, 0, t); }
}
class AudioNode extends EventTarget {
  constructor(context, kind, shape = 0) { super(); this.context = context; this.id = kind === OUT ? 0 : n.create(kind, shape); this.to = new Set(); if (kind !== OUT) gone.register(this, this.id); }
  connect(to) { if (to instanceof AudioParam) n.connect(this.id, to.node.id, to.index); else { n.connect(this.id, to.id, -1); } this.to.add(to instanceof AudioParam ? to.node.id : to.id); return to instanceof AudioParam ? undefined : to; }
  disconnect(to) { for (const id of to ? [(to instanceof AudioParam ? to.node : to).id] : this.to) { n.disconnect(this.id, id); this.to.delete(id); } }
}
class GainNode extends AudioNode { constructor(c) { super(c, GAIN); this.gain = new AudioParam(this, 0, 1); } }
const FILTERS = ['lowpass', 'highpass', 'bandpass'];
class BiquadFilterNode extends AudioNode {
  constructor(c) { super(c, BIQUAD); this.frequency = new AudioParam(this, 0, 350); this.Q = new AudioParam(this, 1, 1); this.kind = 'lowpass'; }
  get type() { return this.kind; }
  set type(type) { const i = FILTERS.indexOf(type); if (i < 0) throw new Error(`no ${type} filter here`); this.kind = type; n.shape(this.id, i); }
}
const WAVES = ['sine', 'square', 'sawtooth', 'triangle'];
class OscillatorNode extends AudioNode {
  constructor(c) { super(c, OSC); this.frequency = new AudioParam(this, 0, 440); this.detune = new AudioParam(this, 1, 0); this.kind = 'sine'; }
  get type() { return this.kind; }
  set type(type) { const i = WAVES.indexOf(type); if (i < 0) throw new Error(`no ${type} wave here`); this.kind = type; n.shape(this.id, i); }
  start(at = 0) { n.play(this.id, 0, false, at, 0); }
  stop(at = 0) { n.stop(this.id, at); }
}
class AudioBufferSourceNode extends AudioNode {
  constructor(c) { super(c, SOURCE); this.playbackRate = new AudioParam(this, 0, 1); this.buffer = null; this.loop = false; }
  start(at = 0, offset = 0) { n.play(this.id, this.buffer?.clip() ?? 0, this.loop, at, offset); }
  stop(at = 0) { n.stop(this.id, at); }
}
class PannerNode extends AudioNode {
  constructor(c) { super(c, PANNER); this.positionX = new AudioParam(this, 0, 0); this.positionY = new AudioParam(this, 1, 0); this.positionZ = new AudioParam(this, 2, 0); this.far = [1, 10000, 1]; this.panningModel = 'HRTF'; }
  get distanceModel() { return 'inverse'; }
  set distanceModel(model) { if (model !== 'inverse') throw new Error(`no ${model} distance here`); }
  setPosition(x, y, z) { this.positionX.value = x; this.positionY.value = y; this.positionZ.value = z; }
}
for (const [i, name] of ['refDistance', 'maxDistance', 'rolloffFactor'].entries()) Object.defineProperty(PannerNode.prototype, name, { get() { return this.far[i]; }, set(v) { this.far[i] = v; n.place(this.id, ...this.far); } });

class AudioBuffer {
  constructor({ numberOfChannels = 1, length, sampleRate, channels }) { this.channels = channels ?? Array.from({ length: numberOfChannels }, () => new Float32Array(length)); this.length = length; this.sampleRate = sampleRate; this.numberOfChannels = this.channels.length; this.duration = length / sampleRate; this.made = 0; }
  getChannelData(i) { return this.channels[i]; }
  copyToChannel(data, i, at = 0) { this.channels[i].set(data, at); }
  /** The mixer's own copy, taken the first time it is played: written before that, as a page's is. */
  clip() { if (!this.made) { this.made = n.clip(this.channels, this.sampleRate); clipsGone.register(this, this.made); } return this.made; }
}
/** Where the ears are. Told once a turn, however many of its nine numbers were set. */
class AudioListener {
  now = Float32Array.of(0, 0, 0, 0, 0, -1, 0, 1, 0); told = true;
  constructor() {
    ['positionX', 'positionY', 'positionZ', 'forwardX', 'forwardY', 'forwardZ', 'upX', 'upY', 'upZ'].forEach((name, i) => {
      const put = (v) => { this.now[i] = v; if (this.told) { this.told = false; queueMicrotask(() => { this.told = true; n.listen(this.now); }); } };
      const at = this.now;
      this[name] = { get value() { return at[i]; }, set value(v) { put(v); }, setValueAtTime: put, linearRampToValueAtTime: put, setTargetAtTime: put, cancelScheduledValues() {} };
    });
  }
  setPosition(x, y, z) { this.positionX.value = x; this.positionY.value = y; this.positionZ.value = z; }
  setOrientation(a, b, c, d, e, f) { [a, b, c, d, e, f].forEach((v, i) => { this[['forwardX', 'forwardY', 'forwardZ', 'upX', 'upY', 'upZ'][i]].value = v; }); }
}
class AudioContext extends EventTarget {
  sampleRate = 48000; baseLatency = 0.01; state = 'suspended';
  constructor() { super(); this.heard = n.open(globalThis.kcQuiet === true); this.destination = new AudioNode(this, OUT); this.listener = new AudioListener(); this.state = 'running'; }
  get currentTime() { return n.time(); }
  change(state) { if (state !== this.state) { this.state = state; n.pause(state !== 'running'); this.dispatchEvent(new Event('statechange')); } return Promise.resolve(); }
  resume() { return this.change('running'); }
  suspend() { return this.change('suspended'); }
  close() { return this.change('closed'); }
  createGain() { return new GainNode(this); }
  createBiquadFilter() { return new BiquadFilterNode(this); }
  createOscillator() { return new OscillatorNode(this); }
  createBufferSource() { return new AudioBufferSourceNode(this); }
  createPanner() { return new PannerNode(this); }
  createBuffer(numberOfChannels, length, sampleRate) { return new AudioBuffer({ numberOfChannels, length, sampleRate }); }
  async decodeAudioData(bytes) { const { channels, rate } = await n.decode(bytes); return new AudioBuffer({ channels, length: channels[0].length, sampleRate: rate }); }
}
export function installAudio(native) { n = native.audio; Object.assign(globalThis, { AudioContext, AudioBuffer, AudioNode, AudioParam, GainNode, PannerNode, AudioBufferSourceNode, OscillatorNode, BiquadFilterNode }); }
