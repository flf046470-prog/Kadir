/**
 * Runs inside the native game (`scripts/check-native.mjs` starts it) and plays it with a headset and controllers made up
 * here: they are written over the block of numbers `addon/xr.cc` fills, so all that reads it is the game's own.
 */
const fs = require('node:fs');
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const shots = process.env.KC_SHOTS;
let failed = 0, errors = [];
const check = (name, ok, detail = '') => { if (!ok) failed++; process.stdout.write(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ` — ${detail}` : ''}\n`); };
const consoleError = console.error;
console.error = (...all) => { errors.push(all.map(String).join(' ').slice(0, 300)); consoleError(...all); };

/** Held in the made-up player's hands. */
const me = { yaw: 0, pitch: 0, x: 0, y: 1.65, z: 0, hands: [{}, {}], bare: false, trigger: [0, 0], squeeze: [0, 0], stick: [[0, 0], [0, 0]], buttons: [0, 0], reach: [[-0.2, -0.3, -0.35], [0.2, -0.3, -0.35]], rate: 90 };
const turned = (yaw, pitch) => { const [a, b, c, d] = [Math.sin(yaw / 2), Math.cos(yaw / 2), Math.sin(pitch / 2), Math.cos(pitch / 2)]; return [b * c, a * d, -a * c, b * d]; };
const rotate = ([x, y, z, w], [vx, vy, vz]) => { const tx = 2 * (y * vz - z * vy), ty = 2 * (z * vx - x * vz), tz = 2 * (x * vy - y * vx); return [vx + w * tx + y * tz - z * ty, vy + w * ty + z * tx - x * tz, vz + w * tz + x * ty - y * tx]; };
function wear(b) {
  const q = turned(me.yaw, me.pitch), head = [me.x, me.y, me.z], at = (o) => rotate(q, o).map((v, i) => v + head[i]);
  b[2] = 5; b[3] = me.rate; b[4] = 1;
  for (const eye of [0, 1]) { const o = 5 + eye * 11; b.set([...at([eye ? 0.032 : -0.032, 0, 0]), ...q], o); b.set(eye ? [-0.7, 0.9, 0.8, -0.85] : [-0.9, 0.7, 0.8, -0.85], o + 7); }
  for (const h of [0, 1]) {
    const o = 27 + h * 24, where = at(me.reach[h]); b.fill(0, o, o + 24);
    if (me.bare) {
      b[o + 23] = 1; const j = 75 + h * 208;
      const pinch = me.trigger[h] > 0.5;
      // a flat hand pointing away, its fingers side by side; thumb and forefinger together when it pinches
      for (let i = 0; i < 26; i++) { const f = i < 2 ? 2 : i < 6 ? 0 : 1 + Math.floor((i - 6) / 5), along = i < 2 ? i * -0.05 : i < 6 ? 0.02 * (i - 1) : 0.04 * ((i - 6) % 5) - 0.02; const p = at([me.reach[h][0] + (f - 2) * 0.022 * (h ? 1 : -1), me.reach[h][1], me.reach[h][2] - along]); b.set([...p, ...q, 0.01], j + i * 8); }
      if (pinch) b.copyWithin(j + 5 * 8, j + 10 * 8, j + 10 * 8 + 3);
      continue;
    }
    b[o] = b[o + 1] = b[o + 9] = 1; b.set([...where, ...q], o + 2); b.set([...where, ...q], o + 10);
    b[o + 17] = me.trigger[h]; b[o + 18] = me.squeeze[h]; b.set(me.stick[h], o + 19); b[o + 21] = me.buttons[h]; b[o + 22] = me.buttons[h];
  }
}

globalThis.kcTest = (t) => {
  const { begin, end, pulse } = t.native.xr;
  let frames = 0, busy = 0, started = 0, pulses = 0; const cost = [];
  t.native.xr.pulse = (...a) => { pulses++; pulse(...a); };
  t.native.xr.begin = (b) => { const drawn = begin(b); wear(b); started = performance.now(); return drawn; };
  let picture = null;
  t.native.xr.end = (drawn) => {
    busy = performance.now() - started; frames++; cost.push(busy); if (cost.length > 60) cost.shift();
    if (picture && drawn) { const done = picture; picture = null; done(grab(t)); }
    end(drawn);
  };
  const shoot = (name) => new Promise((r) => { picture = (p) => { if (shots) save(p, `${shots}/native-${name}.png`); r(p); }; });
  const frame = async (n = 2) => { const to = frames + n; while (frames < to) await wait(5); };
  const until = async (what, ms) => { const end = Date.now() + ms; while (Date.now() < end) { try { if (what()) return true; } catch { /* not there yet */ } await wait(50); } return false; };
  const vr = () => globalThis.__kcVr?.() ?? {};
  const aimAt = async (id, yaws = [0, -0.6, 0.6]) => {
    for (const yaw of yaws) for (let pitch = 0.6; pitch > -0.6; pitch -= 0.04) { me.yaw = yaw; me.pitch = pitch; await frame(); if (vr().hovered === id) return true; }
    return false;
  };
  const pull = async () => { me.trigger[1] = 1; await frame(3); me.trigger[1] = 0; await frame(3); };

  void (async () => {
    const inside = await until(() => vr().drill === true && t.xr.session?.visibilityState === 'visible', process.env.KC_NO_PICTURE ? 300000 : 90000);
    check('it goes into VR by itself, with nothing pressed', inside, `${JSON.stringify(localStorage.getItem('kc.name.v1'))}`);
    const first = await shoot('lesson');
    // On a chip that draws nothing (`packages/native/arm`) there is no picture to judge.
    if (!process.env.KC_NO_PICTURE) check('both eyes have a picture, and not the same one', first.colours > 40 && first.apart > 0.5, `${first.colours} colours, ${first.apart.toFixed(1)} between the eyes, brightness ${first.light.toFixed(0)}`);
    const aimed = await aimAt('skip', [0.65, 0.55, 0.75]); await pull();
    check('a controller points at the lesson and leaves it for the menu', aimed && (await until(() => vr().menu, 20000)));
    check('…and is felt in the hand', pulses > 0, `${pulses}`);
    await shoot('menu');
    // Bare hands instead of controllers: the same panel, by pinching.
    me.bare = true; await frame(4);
    const pinched = await aimAt('settings', [0, 0.2, -0.2, 0.4, -0.4]); await shoot('hands'); if (pinched) await pull();
    check('bare hands point and pinch', pinched && (await until(() => vr().menu !== true || vr().settings, 5000)), JSON.stringify(vr()).slice(0, 200));
    me.bare = false; await frame(4);
    if (await aimAt('back', [0, 0.2, -0.2])) await pull();
    const pressed = (await until(() => vr().menu, 5000)) && (await aimAt('play')); if (pressed) await pull();
    check('Play starts a round', pressed && (await until(() => !vr().menu && globalThis.__kcSelf?.(), 60000)));
    me.yaw = me.pitch = 0; await frame(30); await shoot('round');
    // Hands on the ground, pushed back: the one thing the whole game is.
    const moved = (from) => { const { position: p } = globalThis.__kcSelf(); return Math.hypot(p.x - from.x, p.z - from.z); };
    const facing = globalThis.__kcSelf().yaw; me.stick[1] = [1, 0]; await until(() => Math.abs(globalThis.__kcSelf().yaw - facing) > 0.3, 8000); me.stick[1] = [0, 0];
    check('the right stick turns', Math.abs(globalThis.__kcSelf().yaw - facing) > 0.3);
    // Moving is by hand: the stick walks only where a player has asked for it. A slow machine draws few frames, and a hand
    // that crosses half a metre between two of them is taken for a tracking fault (`isPoseJump`), so these go gently. A step of
    // over a metre and a half is a round putting everyone in their places, not a push.
    // The ground is as far below the eyes as the game has them (`stance`), which is not as far as the room's floor.
    me.reach = [[-0.25, -0.5, -0.45], [0.25, -0.5, -0.45]]; await frame(10); let went = 0, planted = false, last = { ...globalThis.__kcSelf().position };
    for (let i = 0; i < 20 && went < 1; i++) for (let step = 0; step < 20; step++) {
      const back = step < 10 ? step / 9 : (19 - step) / 9, down = -globalThis.__kcSelf().headHeight + (step < 10 ? -0.02 : 0.08 * Math.min(step - 9, 20 - step, 3));
      me.reach = [[-0.25, down, -0.45 + back * 0.7], [0.25, down, -0.45 + back * 0.7]]; await frame(1);
      const now = globalThis.__kcSelf(), by = moved(last); last = { ...now.position };
      if (now.hands.some((h) => h.anchored)) { planted = true; if (by < 1.5) went += by; }
    }
    check('palms on the ground, pushed back, move the player', planted && went >= 1, `${planted ? 'planted' : 'never planted'}, ${went.toFixed(2)} m`);
    me.reach = [[-0.2, -0.3, -0.35], [0.2, -0.3, -0.35]];
    const heard = t.native.audio.rendered(48000 * 2); let loud = 0; for (const x of heard) loud = Math.max(loud, Math.abs(x));
    check('there is something to hear', loud > 0.005 && loud <= 1, `peak ${loud.toFixed(3)}, ${t.native.audio.live()} parts playing`);
    const rooms = process.env.KC_ONLINE_ORIGIN ? (await (await fetch(`${process.env.KC_ONLINE_ORIGIN}/api/health`)).json()).rooms : 0;
    if (process.env.KC_ONLINE_ORIGIN) check('the round is on the server', rooms === 1, `${rooms} rooms`);
    else check('without a server the round is with bots, and nothing waits for one', !/onnect/.test(`${vr().toast}${globalThis.__kcSelf().paused}`), `${vr().toast ?? ''}`);
    await frame(60);
    const settled = [...cost].sort((a, b) => a - b);
    process.stdout.write(`      a frame of the game and its drawing calls: ${settled[30]?.toFixed(1)} ms in the middle on this machine, software drawing and all\n`);
    const errs = []; for (let e; (e = t.gl.getError()); ) errs.push(e);
    const bad = errors.filter((e) => !/WebGLRenderer: (EXT|WEBGL)_\w+ extension not supported/.test(e));
    check('no errors', bad.length === 0 && errs.length === 0, [...new Set(bad), ...errs].slice(0, 6).join(' | '));
    const kept = `${process.env.KC_FILES}/kept.json`; await wait(600);
    check('what was chosen is kept for next time', fs.existsSync(kept) && fs.readFileSync(kept, 'utf8').includes('kc.drill.v1'));
    process.stdout.write(`check:native — ${failed ? `${failed} failed` : 'passed'}\n`);
    process.exit(failed ? 1 : 0);
  })().catch((error) => { process.stdout.write(`FAIL  the check itself — ${error?.stack} ${error?.cause?.stack ?? ""}\n`); process.exit(1); });
};
/** What the headset is being shown. */
function grab(t) {
  const { framebuffer, framebufferWidth: w, framebufferHeight: h } = t.xr.session.renderState.baseLayer, { gl } = t, data = new Uint8Array(w * h * 4);
  const was = gl.bound.get(gl.READ_FRAMEBUFFER) ?? null;
  gl.bindFramebuffer(gl.READ_FRAMEBUFFER, framebuffer); gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, data); gl.bindFramebuffer(gl.READ_FRAMEBUFFER, was);
  const seen = new Set(); let apart = 0, light = 0, n = 0;
  for (let y = 0; y < h; y += 5) for (let x = 0; x < w / 2; x += 5) { const l = (y * w + x) * 4, r = l + (w / 2) * 4; seen.add((data[l] >> 4) << 8 | (data[l + 1] >> 4) << 4 | data[l + 2] >> 4); apart += Math.abs(data[l] - data[r]); light += data[l + 1]; n++; }
  return { w, h, data, colours: seen.size, apart: apart / n, light: light / n };
}
function save({ w, h, data }, file) {
  const { createCanvas } = require('node:module').createRequire(process.env.KC_ROOT)('@napi-rs/canvas'), c = createCanvas(w, h), g = c.getContext('2d'), im = g.createImageData(w, h);
  for (let y = 0; y < h; y++) im.data.set(data.subarray((h - 1 - y) * w * 4, (h - y) * w * 4), y * w * 4);
  for (let i = 3; i < im.data.length; i += 4) im.data[i] = 255;
  g.putImageData(im, 0, 0); fs.writeFileSync(file, c.toBuffer('image/png'));
}
