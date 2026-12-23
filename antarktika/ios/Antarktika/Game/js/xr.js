/* ANTARKTIKA // WHITEOUT — VR (WebXR immersive-vr).
 *
 * Same world, same story, same saves; renders the existing ICEWALK engine in
 * stereo through WebXR. Targets Meta Quest Browser and Apple Vision Pro Safari
 * (immersive-vr). Not used by the iOS app (WKWebView on iPhone has no WebXR):
 * the button only appears when navigator.xr reports immersive-vr support.
 *
 * Controls (xr-standard gamepad mapping)
 *   left stick   walk (head-relative)      left grip      run
 *   right stick  snap turn 30°              right trigger  interact (E)
 *   A            scan (Q)                  B              flashlight (F)
 *   X            last journal entry        Y              recentre
 *   left stick click / menu   pause menu   left trigger   craft insulation (R)
 * Every dialog of the 2D page (menu, pause, chapter cards, choices, HELIKON puzzle) is mirrored on a panel in
 * the world: point with a controller and pull the trigger, or pick with the stick and press A.
 * Comfort: snap turning, fade to black when the head is pushed into a wall (no seeing through geometry).
 * Meta VRCs handled here: Performance.1 (level controller), Performance.3 (enters VR at once with a loading
 * panel), Functional.2 / Input.4 (session.visibilityState), Functional.3 (dialogs), Functional.9 (recentre). */
(() => {
  'use strict';
  const X = (window.ANTARKTIKA_XR = { active: false, supported: false, focused: true, session: null, ui: null, level: 0, scale: 1, stats: { frames: 0, views: 0, fps: 0, levelChanges: 0 } });
  const canvas = document.getElementById('world');
  const gl = canvas && canvas.getContext('webgl');
  if (!gl || !navigator.xr) return;

  let refSpace = null, floorY = 0, snapYaw = 0, lastYaw = null, lastT = 0, turnLatch = false, navLatch = false, buttonsPrev = {}, live = false, menuFirst = false, loadFrames = 0, frameId = 0, hudTex = null, hudCanvas = null, hudCtx = null, hudAt = 0;
  let quad = null, toastText = '', toastUntil = 0, fade = 0;

  /* ---------------------------------------------------------------- tiny matrix helpers (column-major) */
  const mul = (a, b) => { const o = new Float32Array(16); for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) o[c * 4 + r] = a[r] * b[c * 4] + a[4 + r] * b[c * 4 + 1] + a[8 + r] * b[c * 4 + 2] + a[12 + r] * b[c * 4 + 3]; return o; };
  const rotY = (a) => { const c = Math.cos(a), s = Math.sin(a); return new Float32Array([c, 0, -s, 0, 0, 1, 0, 0, s, 0, c, 0, 0, 0, 0, 1]); };
  const trans = (x, y, z) => new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, x, y, z, 1]);
  function invRigid(m) {   // inverse of rotation + translation
    const o = new Float32Array(16);
    o[0] = m[0]; o[1] = m[4]; o[2] = m[8]; o[4] = m[1]; o[5] = m[5]; o[6] = m[9]; o[8] = m[2]; o[9] = m[6]; o[10] = m[10];
    o[12] = -(m[0] * m[12] + m[1] * m[13] + m[2] * m[14]);
    o[13] = -(m[4] * m[12] + m[5] * m[13] + m[6] * m[14]);
    o[14] = -(m[8] * m[12] + m[9] * m[13] + m[10] * m[14]);
    o[15] = 1; return o;
  }

  /* ---------------------------------------------------------------- in-world HUD (wrist panel + toast) */
  function hudProgram() {
    if (quad) return quad;
    const vs = 'attribute vec3 aP;attribute vec2 aT;uniform mat4 uM,uV,uP;varying vec2 vT;void main(){vT=aT;gl_Position=uP*uV*uM*vec4(aP,1.);}';
    const fs = 'precision mediump float;varying vec2 vT;uniform sampler2D uTex;uniform float uA;void main(){vec4 c=texture2D(uTex,vT);gl_FragColor=vec4(c.rgb,c.a*uA);}';
    const sh = (t, s) => { const o = gl.createShader(t); gl.shaderSource(o, s); gl.compileShader(o); return o; };
    const p = gl.createProgram(); gl.attachShader(p, sh(gl.VERTEX_SHADER, vs)); gl.attachShader(p, sh(gl.FRAGMENT_SHADER, fs)); gl.linkProgram(p);
    const b = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, b);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-0.5, -0.25, 0, 0, 1, 0.5, -0.25, 0, 1, 1, 0.5, 0.25, 0, 1, 0, -0.5, -0.25, 0, 0, 1, 0.5, 0.25, 0, 1, 0, -0.5, 0.25, 0, 0, 0]), gl.STATIC_DRAW);
    quad = { p, b, aP: gl.getAttribLocation(p, 'aP'), aT: gl.getAttribLocation(p, 'aT'), uM: gl.getUniformLocation(p, 'uM'), uV: gl.getUniformLocation(p, 'uV'), uP: gl.getUniformLocation(p, 'uP'), uTex: gl.getUniformLocation(p, 'uTex'), uA: gl.getUniformLocation(p, 'uA') };
    hudCanvas = document.createElement('canvas'); hudCanvas.width = 512; hudCanvas.height = 256; hudCtx = hudCanvas.getContext('2d');
    hudTex = gl.createTexture();
    return quad;
  }
  // Texture upload of a UI canvas (own unit: the scene's texture bindings stay untouched).
  function upload(tex, cv) {
    gl.activeTexture(gl.TEXTURE6); gl.bindTexture(gl.TEXTURE_2D, tex); gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, cv);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.activeTexture(gl.TEXTURE0);
  }
  // The story texts name keyboard keys; in the headset they name the controller.
  const KEYS = { E: 'TETİK', Q: 'A TUŞU', F: 'B TUŞU', J: 'X TUŞU', R: 'SOL TETİK', ESC: 'SOL ÇUBUK' };
  const vrText = (t) => (t || '').replace(/(?<![\p{L}\d])(ESC|[EQFJR])(?![\p{L}\d.])/gu, (k) => KEYS[k]);
  function wrap(c, text, width) {
    const out = [];
    for (const para of text.split('\n')) { let line = ''; for (const w of para.split(/\s+/)) { if (line && c.measureText(line + ' ' + w).width > width) { out.push(line); line = w; } else line = line ? line + ' ' + w : w; } out.push(line); }
    return out;
  }
  let hudKey = '';
  function paintHud(now) {
    hudProgram();   // creates the HUD canvas/texture on the first XR frame
    if (now - hudAt < 200) return; hudAt = now;
    const c = hudCtx, $ = (id) => document.getElementById(id)?.textContent || '';
    if (!c) return;
    const hintEl = document.getElementById('interactHint'), hint = hintEl && hintEl.classList.contains('show') ? hintEl.textContent.replace(/^E\s*[·:]?\s*/, '') : '';
    const deg = parseFloat((document.getElementById('compassArrow')?.style.transform || '').replace('rotate(', '')) || 0;
    const v = [$('missionName').slice(0, 30), $('distance'), $('temperature') + '   TİPİ ' + $('stormVal'), $('warmthVal'), $('staminaVal'), $('bearingLabel'), hint, Math.round(deg / 5) * 5], k = v.join('|');
    if (k === hudKey) return; hudKey = k;
    c.clearRect(0, 0, 512, 256);
    c.fillStyle = 'rgba(4,24,34,0.82)'; c.fillRect(0, 0, 512, 256);
    c.strokeStyle = 'rgba(160,230,240,0.5)'; c.lineWidth = 3; c.strokeRect(2, 2, 508, 252);
    c.fillStyle = '#ffc292'; c.font = 'bold 26px system-ui,sans-serif'; c.fillText(v[0], 18, 40, 476);
    c.fillStyle = '#e8fbff'; c.font = 'bold 40px system-ui,sans-serif'; c.fillText(v[1], 18, 90, 130);
    // direction to the objective (the 2D way marker does not exist in the headset)
    c.save(); c.translate(184, 76); c.rotate(v[7] * Math.PI / 180); c.fillStyle = '#87f6f1'; c.beginPath(); c.moveTo(0, -22); c.lineTo(15, 16); c.lineTo(0, 7); c.lineTo(-15, 16); c.fill(); c.restore();
    c.font = '20px system-ui,sans-serif'; c.fillStyle = '#87f6f1'; c.fillText(v[5], 218, 70, 276); c.fillStyle = '#bfe3ea'; c.fillText(v[2], 218, 96, 276);
    const bar = (y, label, val, col) => { c.fillStyle = '#9cc'; c.fillText(label, 18, y); c.fillStyle = 'rgba(80,110,120,0.6)'; c.fillRect(170, y - 16, 320, 14); c.fillStyle = col; c.fillRect(170, y - 16, 3.2 * val, 14); };
    bar(140, 'VÜCUT ISISI', parseFloat(v[3]) || 0, '#ffc37e');
    bar(172, 'DAYANIKLILIK', parseFloat(v[4]) || 0, '#e5f9ff');
    if (hint) { c.fillStyle = '#f5e9ce'; c.font = 'bold 22px system-ui,sans-serif'; c.fillText('TETİK · ' + hint, 18, 228, 476); }
    upload(hudTex, hudCanvas);
  }
  // toast panel: separate small canvas texture, re-uploaded only when the text changes
  let toastTex = null, toastCanvas = null, toastShown = '', toastDrawn = '';
  function paintToast(now) {
    const n = document.getElementById('notice'), txt = n && n.classList.contains('show') ? n.textContent : '';
    if (txt !== toastShown) { toastShown = txt; if (txt) { toastText = txt; toastUntil = now + 4200; } }
    if (!toastTex) { toastTex = gl.createTexture(); toastCanvas = document.createElement('canvas'); toastCanvas.width = 1024; toastCanvas.height = 192; }
    if (now >= toastUntil || toastText === toastDrawn) return; toastDrawn = toastText;
    const c = toastCanvas.getContext('2d'); if (!c) return;
    c.clearRect(0, 0, 1024, 192);
    c.font = 'bold 30px system-ui,sans-serif';
    const lines = wrap(c, vrText(toastText), 950).slice(0, 4), h = 28 + lines.length * 38, y0 = 192 - h;
    c.fillStyle = 'rgba(7,27,41,0.9)'; c.fillRect(0, y0, 1024, h); c.fillStyle = '#87f6f1'; c.fillRect(0, y0, 8, h);
    c.fillStyle = '#eaf9ff'; lines.forEach((l, i) => c.fillText(l, 28, y0 + 42 + i * 38));
    upload(toastTex, toastCanvas);
  }
  // Timing dials of chapters 5-7 (breaker sync, thermal trace, tower clock) are 2D page elements too.
  let gaugeTex = null, gaugeCanvas = null, gaugeAt = 0;
  function paintGauge(now) {
    const dial = document.getElementById('a3dSync'), clock = document.getElementById('a3dClock'), det = document.getElementById('a3dDetect');
    if (!dial && !clock && !det) return false;
    if (now - gaugeAt < 30) return true; gaugeAt = now;
    if (!gaugeTex) { gaugeTex = gl.createTexture(); gaugeCanvas = document.createElement('canvas'); gaugeCanvas.width = 512; gaugeCanvas.height = 256; }
    const c = gaugeCanvas.getContext('2d'); c.clearRect(0, 0, 512, 256); c.textAlign = 'center';
    if (dial) { c.drawImage(dial, 156, 0, 200, 200); c.fillStyle = '#ffcf80'; c.font = 'bold 24px system-ui,sans-serif'; c.fillText('YEŞİLDEYKEN TETİK', 256, 236); }
    else {
      c.fillStyle = 'rgba(4,24,34,0.75)'; c.fillRect(56, 76, 400, 110); c.fillStyle = '#e8f6ff';
      if (clock) { c.fillStyle = clock.style.color || '#cfefff'; c.font = 'bold 76px system-ui,sans-serif'; c.fillText(clock.textContent, 256, 158, 380); }
      else { const b = document.getElementById('a3dDetectB'); c.font = 'bold 21px system-ui,sans-serif'; c.fillText(document.getElementById('a3dDetectT')?.textContent || '', 256, 114, 380); c.fillStyle = '#27404a'; c.fillRect(76, 134, 360, 22); c.fillStyle = b?.style.background || '#6fd4ff'; c.fillRect(76, 134, 3.6 * (parseFloat(b?.style.width) || 0), 22); }
    }
    upload(gaugeTex, gaugeCanvas); return true;
  }

  /* ---------------------------------------------------------------- dialogs: the page's DOM windows on a panel in the world */
  const PW = 1.5, PH = 1.125, CW = 1024, CH = 768;
  let ask = null, panel = null, panelTex = null, panelCanvas = null, panelKey = '', rects = [], sel = -1, whiteTex = null;
  const GUIDE = 'Sol çubuk: yürü · Sol kavrama: koş · Sağ çubuk: dön · Sağ tetik: etkileşim · A: tara · B: fener · X: son kayıt · Y: görüşü ortala · Sol çubuğa bas: menü';
  const btnOf = (el) => ({ label: el.textContent.trim(), run: () => el.click() });
  const txt = (id) => document.getElementById(id)?.textContent.trim() || '';
  function dialog() {
    const E = window.ICEWALK_ENGINE, $ = (id) => document.getElementById(id);
    if (ask) return ask;
    const end = $('a3dEndings') || $('a3dEndCard'), ch = $('a3dChoice');
    if (end) { const b = end.querySelector('button'), parts = [...end.firstElementChild.children].filter((x) => x !== b); const card = end.id === 'a3dEndCard';
      return { kicker: card ? parts[0].textContent : '', title: parts[card ? 1 : 0].textContent, body: card ? parts.slice(2).map((x) => x.textContent).join('\n') : [...end.querySelectorAll('.a3dEndingCard')].map((x) => [...x.children].map((y) => y.textContent).join(': ')).join('\n'), buttons: [btnOf(b)] }; }
    if (ch) return { title: '', body: ch.firstElementChild.textContent, buttons: [...ch.querySelectorAll('button')].map(btnOf) };
    if (E.state === 'journal') return { title: 'SAHA GÜNLÜĞÜ', body: [...document.querySelectorAll('#journalEntries article')].slice(-2).map((a) => a.textContent.trim()).join('\n'), buttons: [{ label: 'SAHAYA DÖN', run: () => $('journalClose').click() }] };
    if (E.state === 'play') return null;
    const buttons = [], add = (id) => { const b = $(id); if (b && !b.hidden && b.style.display !== 'none') buttons.push(btnOf(b)); };
    if (E.state === 'menu') { add('continueBtn'); add('startBtn'); add('skipPrologue'); } else add('startBtn');
    if (E.state === 'paused') buttons.push({ label: 'GÖRÜŞÜ ORTALA', run: () => { recentre = true; } });
    const help = E.state === 'menu' || E.state === 'paused';
    return { kicker: txt('overlayEyebrow'), title: txt('overlayTitle'), body: (E.state === 'paused' ? '' : [...$('overlayDescription').childNodes].map((x) => (x.nodeName === 'BR' ? '\n' : x.textContent)).join('') + (help ? '\n' : '')) + (help ? GUIDE : ''), buttons };
  }
  function paintPanel(d, hover) {
    const key = [d.kicker, d.title, d.body, d.buttons.map((b) => b.label).join('~'), hover, d.progress].join('|');
    if (key === panelKey) return; panelKey = key;
    if (!panelTex) { panelTex = gl.createTexture(); panelCanvas = document.createElement('canvas'); panelCanvas.width = CW; panelCanvas.height = CH; }
    const c = panelCanvas.getContext('2d'), F = 'system-ui,sans-serif', n = d.buttons.length, bh = n > 3 ? 74 : 88, gap = 14, top = CH - 34 - n * (bh + gap);
    c.clearRect(0, 0, CW, CH); c.fillStyle = 'rgba(4,20,30,0.94)'; c.fillRect(0, 0, CW, CH); c.strokeStyle = 'rgba(138,199,214,0.8)'; c.lineWidth = 4; c.strokeRect(2, 2, CW - 4, CH - 4);
    c.textAlign = 'center'; let y = 60;
    if (d.kicker) { c.fillStyle = '#8fd7e6'; c.font = 'bold 24px ' + F; c.fillText(d.kicker, CW / 2, y, CW - 80); y += 56; }
    if (d.title) { c.fillStyle = '#ffd3a3'; c.font = '800 48px ' + F; c.fillText(d.title, CW / 2, y, CW - 80); y += 58; }
    c.fillStyle = '#e6fbff'; let size = 30, lines;
    do { c.font = '500 ' + size + 'px ' + F; lines = wrap(c, vrText(d.body || ''), CW - 110); size -= 2; } while (size > 17 && y + lines.length * (size + 2) * 1.32 > top - 8);
    lines.forEach((l) => { c.fillText(l, CW / 2, y); y += (size + 2) * 1.32; });
    if (d.progress !== undefined) { c.fillStyle = '#1b3a48'; c.fillRect(162, 520, 700, 26); c.fillStyle = '#ffc58f'; c.fillRect(162, 520, 7 * d.progress, 26); }
    rects = d.buttons.map((b, i) => {
      const r = [82, top + i * (bh + gap), CW - 164, bh], on = i === hover;
      c.fillStyle = on ? '#ffc58f' : '#0d3346'; c.fillRect(...r); c.strokeStyle = '#b7e7ef'; c.lineWidth = 2; c.strokeRect(...r);
      c.fillStyle = on ? '#1b2430' : '#ffffff'; c.font = 'bold 30px ' + F; c.fillText(b.label, CW / 2, r[1] + bh / 2 + 11, r[2] - 30); return r;
    });
    X.uiRects = rects;
    upload(panelTex, panelCanvas);
  }
  const ahead = (h, yaw, dist, dy) => ({ x: h[0] + Math.sin(yaw) * dist, y: h[1] + dy, z: h[2] - Math.cos(yaw) * dist, yaw });
  const angle = (a) => Math.atan2(Math.sin(a), Math.cos(a));
  const place = (a, w, h) => mul(trans(a.x, a.y, a.z), mul(rotY(-a.yaw), new Float32Array([w, 0, 0, 0, 0, h * 2, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1])));
  /** Controller ray against the panel: { u, v (canvas px), t, p } or null. */
  function hit(m) {
    const o = [m[12], m[13], m[14]], d = [-m[8], -m[9], -m[10]], s = Math.sin(panel.yaw), c = Math.cos(panel.yaw);
    const den = -d[0] * s + d[2] * c; if (den > -0.01) return null;
    const t = (-(panel.x - o[0]) * s + (panel.z - o[2]) * c) / den; if (t < 0.05 || t > 12) return null;
    const p = [o[0] + d[0] * t, o[1] + d[1] * t, o[2] + d[2] * t];
    const u = (((p[0] - panel.x) * c + (p[2] - panel.z) * s) / PW + 0.5) * CW, v = (0.5 - (p[1] - panel.y) / PH) * CH;
    return u >= 0 && u <= CW && v >= 0 && v <= CH ? { u, v, t, p } : null;
  }
  // The HELIKON chamber is a 2D canvas scene of its own; the headset asks the same puzzle and the same decision on the panel.
  function atGate() {
    const E = window.ICEWALK_ENGINE, p = E.player;
    return E.state === 'play' && E.mission === 3 && !window.ICEWALK_STORY_CHOICE && !window.ICEWALK_PROLOGUE.active && Math.hypot(p.x + 87, p.z + 234) < 8;
  }
  function helikon(step = 0, note = '') {
    const back = { label: 'YÜZEYE DÖN', run: () => { ask = null; } };
    if (step < 3) {
      const pick = (i, label) => ({ label, run: () => (i === step ? helikon(step + 1, label + ' FREKANS KİLİDİ AÇILDI') : helikon(0, 'FREKANS ÇAKIŞMASI · DİZİ SIFIRLANDI')) });
      ask = { kicker: 'HELIKON / İLK İNİŞ · -840 M', title: 'ÜÇ YILDIZ REZONATÖRÜ · ' + step + '/3', body: (note ? note + '\n' : '') + 'Buzun altındaki şehrin kapısı mühürlü. Üç rezonatörü yıldız sırasıyla uyandır: MAVİ, ALTIN, MOR.', buttons: [pick(2, 'MOR'), pick(0, 'MAVİ'), pick(1, 'ALTIN'), back] };
    } else {
      const end = (key, title, body) => () => { window.ICEWALK_CHAMBER.resolve(key); window.ANTARKTIKA_SAVE?.save('helikon'); ask = { kicker: 'HELIKON', title, body, buttons: [{ label: 'YÜZEYE DÖN', run: () => { ask = null; } }] }; };
      ask = { kicker: 'YILDIZ KAPISI AÇILDI', title: 'KARARINI VER', body: document.querySelector('#hcEnding p')?.textContent || 'Yabancı sinyal Dünya’nın konumunu soruyor. Ne yapacaksın?', buttons: [
        { label: 'DÜNYA İTTİFAKINI UYAR', run: end('warn', 'DÜNYA ARTIK BİLİYOR', 'Ortak frekans Dünya İttifakı komutasına aktarıldı. Fakat yıldız ağındaki bir ses, seni ismen tanıdı. Kapıda tetikle görevi tamamla.') },
        { label: 'SİNYALİ GİZLE', run: end('silence', 'SİNYAL SUSTU', 'Yabancı uygarlıkların konum isteğini bloke ettin. Ama kapalı kapılar ardında bir şey çoktan yanıt vermişti. Kapıda tetikle görevi tamamla.') }] };
    }
  }
  function drawQuad(tex, model, view, proj, alpha) {
    const q = hudProgram();
    gl.useProgram(q.p); gl.bindBuffer(gl.ARRAY_BUFFER, q.b);
    gl.enableVertexAttribArray(q.aP); gl.vertexAttribPointer(q.aP, 3, gl.FLOAT, false, 20, 0);
    gl.enableVertexAttribArray(q.aT); gl.vertexAttribPointer(q.aT, 2, gl.FLOAT, false, 20, 12);
    gl.uniformMatrix4fv(q.uM, false, model); gl.uniformMatrix4fv(q.uV, false, view); gl.uniformMatrix4fv(q.uP, false, proj);
    gl.activeTexture(gl.TEXTURE6); gl.bindTexture(gl.TEXTURE_2D, tex); gl.uniform1i(q.uTex, 6); gl.uniform1f(q.uA, alpha);
    gl.enable(gl.BLEND); gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA); gl.disable(gl.DEPTH_TEST);
    gl.drawArrays(gl.TRIANGLES, 0, 6);
    gl.enable(gl.DEPTH_TEST); gl.disable(gl.BLEND);
    gl.disableVertexAttribArray(q.aP); gl.disableVertexAttribArray(q.aT); gl.activeTexture(gl.TEXTURE0);
  }

  /* ---------------------------------------------------------------- input */
  // On document, like a real key press (it bubbles to window): some handlers listen there.
  const tap = (k) => { for (const type of ['keydown', 'keyup']) document.dispatchEvent(new KeyboardEvent(type, { key: k, bubbles: true })); };
  let recentre = false;
  /** Buttons and sticks. Runs before the poses: an interaction may teleport the player. */
  function readButtons(d) {
    const IN = window.ICEWALK_INPUT || (window.ICEWALK_INPUT = { active: false, x: 0, z: 0, run: false, dyaw: 0, dpitch: 0, sens: 1 });
    IN.active = false; IN.x = IN.z = 0; IN.run = false;
    const trig = {};
    for (const src of X.session.inputSources) {
      const gp = src.gamepad, side = src.handedness; if (!gp) continue;
      const down = {}; for (let i = 0; i < gp.buttons.length; i++) { const k = side + i, now = gp.buttons[i].pressed; down[i] = now && !buttonsPrev[k]; buttonsPrev[k] = now; }
      if (!X.focused) continue;                       // keep the edge state, act on nothing
      const ax = gp.axes.length >= 4 ? [gp.axes[2], gp.axes[3]] : [gp.axes[0] || 0, gp.axes[1] || 0];
      if (side === 'right') {
        if (Math.abs(ax[0]) > 0.7 && !turnLatch) { snapYaw += ax[0] > 0 ? Math.PI / 6 : -Math.PI / 6; turnLatch = true; }
        if (Math.abs(ax[0]) < 0.3) turnLatch = false;
      }
      if (side === 'left' && down[5]) recentre = true;
      if (d) {                                        // a dialog is open: stick + A as an alternative to pointing
        trig[side] = down[0];
        if (side === 'left' && d.buttons.length) {
          if (Math.abs(ax[1]) > 0.7 && !navLatch) { sel = sel < 0 ? 0 : (sel + (ax[1] > 0 ? 1 : d.buttons.length - 1)) % d.buttons.length; navLatch = true; }
          if (Math.abs(ax[1]) < 0.3) navLatch = false;
        }
        if (side === 'right' && down[4] && d.buttons[sel]) trig.pick = true;
        if (side === 'left' && (down[3] || down[12]) && window.ICEWALK_ENGINE.state === 'paused') tap('Escape');
        continue;
      }
      if (side === 'left') {
        if (Math.hypot(ax[0], ax[1]) > 0.15) { IN.active = true; IN.x = ax[0]; IN.z = -ax[1]; }
        IN.run = !!(gp.buttons[1] && gp.buttons[1].pressed);
        if (down[0]) tap('r');
        if (down[4]) { const e = [...document.querySelectorAll('#journalEntries article')].pop(); if (e) { toastText = e.textContent.trim().slice(0, 220); toastUntil = lastT + 7000; } }
        if (down[3] || down[12]) tap('Escape');
      } else if (side === 'right') {
        if (down[0]) { if (atGate()) helikon(); else tap('e'); }
        if (down[4]) tap('q');
        if (down[5]) tap('f');
      }
    }
    return trig;
  }
  function readPoses(frame, body) {
    const hands = {}, rays = {};
    if (X.focused) for (const src of X.session.inputSources) {
      const side = src.handedness, grip = src.gripSpace || src.targetRaySpace, ray = src.targetRaySpace || src.gripSpace;
      const a = grip && frame.getPose(grip, refSpace), b = ray && frame.getPose(ray, refSpace);
      if (a) hands[side] = mul(body, a.transform.matrix);
      if (b) rays[side] = mul(body, b.transform.matrix);
    }
    return { hands, rays };
  }
  // The headset now faces the way the game calls "ahead", at the player's position.
  function applyRecentre(m) {
    recentre = false;
    if (!refSpace.getOffsetReferenceSpace || !window.XRRigidTransform) { snapYaw = 0; return; }
    const a = -Math.atan2(-m[8], m[10]);
    refSpace = refSpace.getOffsetReferenceSpace(new XRRigidTransform({ x: m[12], y: 0, z: m[14] }, { x: 0, y: Math.sin(a / 2), z: 0, w: Math.cos(a / 2) }));
  }

  /* ---------------------------------------------------------------- frame */
  // Loading: the session starts before the models are there; a panel in the world shows the progress (VRC Performance.3).
  function loading() {
    const A = window.ANTARKTIKA3D, done = !A || !['idle', 'loading'].includes(A.status);
    if (done && ++loadFrames > 3) {                   // shader compiles happen behind the loading panel, not in play
      const E = window.ICEWALK_ENGINE;
      try { E.prepareVR(); A?.prepareVR?.(); } catch (e) { console.warn('[xr] prepare', e); }
      live = true; lastT = 0; perfHold = 4000; panel = null; sel = -1;
      if (E.state !== 'play' && !menuFirst) { const c = document.getElementById('continueBtn'); (c && !c.hidden ? c : document.getElementById('startBtn'))?.click(); }
      return null;
    }
    const pc = done ? 100 : Math.round(100 * (A.progress || 0));
    return { kicker: '86° GÜNEY', title: 'ANTARKTIKA: WHITEOUT', body: 'Yükleniyor · %' + pc, progress: pc, buttons: [] };
  }
  const NEAR = { yaw: 0, on: false };                // toast and gauge direction: follows the head lazily, not head-locked
  function onFrame(t, frame) {
    const s = frame.session; s.requestAnimationFrame(onFrame);
    const E = window.ICEWALK_ENGINE, A = window.ANTARKTIKA3D; if (!E) return;
    if (lastT && live && X.focused) perfSample(t - lastT, s);
    const dt = Math.min(0.05, lastT ? (t - lastT) / 1000 : 1 / 72); lastT = t;
    let pose = frame.getViewerPose(refSpace); if (!pose) return;
    const layer = s.renderState.baseLayer;
    const load = live ? null : loading();
    let d = load || dialog();
    const trig = readButtons(d);
    if (recentre) { applyRecentre(pose.transform.matrix); pose = frame.getViewerPose(refSpace) || pose; if (panel) panel = null; }
    const p = E.player, H = pose.transform.matrix, headYaw = Math.atan2(-H[8], H[10]);
    // the game turned the player (portal, checkpoint, loaded save): turn the world with it
    if (lastYaw === null) snapYaw = p.yaw - headYaw; else if (p.yaw !== lastYaw) snapYaw += p.yaw - lastYaw;
    // body transform: player position on the ground, snap-turned; room-scale head offset rides on top
    const body = mul(trans(p.x, (A ? A.groundY(p.x, p.z) : 0) + floorY, p.z), rotY(-snapYaw));
    const { hands, rays } = readPoses(frame, body);
    // head-relative locomotion: the engine walks along player.yaw
    const hm = mul(body, H), head = [hm[12], hm[13], hm[14]], hf = [-hm[8], -hm[9], -hm[10]], yaw = Math.atan2(hf[0], -hf[2]);
    p.yaw = lastYaw = yaw; p.pitch = Math.asin(Math.max(-1, Math.min(1, hf[1])));
    // comfort: fade when the head enters solid geometry
    const solid = !load && A && A.ready && A.collide(hm[12], hm[14], hm[12], hm[14], 0.12);
    const inWall = solid && Math.hypot(solid[0] - hm[12], solid[1] - hm[14]) > 0.02;
    fade += ((inWall ? 1 : 0) - fade) * Math.min(1, dt * 10);
    if (X.focused && !d) E.step(dt, 1);
    d = load || dialog();
    // dialog panel: opens in front of the player and stays there until they turn or walk away from it
    let pointer = null;
    X.ui = d;
    if (d) {
      const far = panel && Math.hypot(panel.x - head[0], panel.z - head[2]);
      if (!panel || far > 2.6 || far < 0.7 || Math.abs(angle(yaw - Math.atan2(panel.x - head[0], head[2] - panel.z))) > 1.2) panel = ahead(head, yaw, 1.7, -0.05);
      for (const side of ['left', 'right']) { const h = rays[side] && hit(rays[side]); if (h) { const i = rects.findIndex((r) => h.u >= r[0] && h.u <= r[0] + r[2] && h.v >= r[1] && h.v <= r[1] + r[3]); if (!pointer || i >= 0) pointer = { side, h, i }; } }
      const hover = pointer ? pointer.i : sel;
      paintPanel(d, hover);
      const b = pointer && pointer.i >= 0 && trig[pointer.side] ? d.buttons[pointer.i] : trig.pick ? d.buttons[sel] : null;
      if (b) { sel = -1; ask = d === ask ? null : ask; b.run(); if (!dialog()) { d = panel = pointer = null; } }
    } else { panel = null; sel = -1; }
    if (!load) { paintHud(t); paintToast(t); }
    const gauge = !load && !d && paintGauge(t), toast = !load && t < toastUntil;
    if (!NEAR.on) { NEAR.yaw = yaw; NEAR.on = true; }
    const lag = angle(yaw - NEAR.yaw); if (Math.abs(lag) > 0.45) NEAR.yaw += (lag - Math.sign(lag) * 0.45) * Math.min(1, dt * 8);
    const nearM = (dy, w, h, dist) => place(ahead(head, NEAR.yaw, dist, dy), w, h);
    gl.bindFramebuffer(gl.FRAMEBUFFER, layer.framebuffer);
    gl.clearColor(0, 0, 0, 1); gl.depthMask(true); gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    const eyes = pose.views.map((view) => { const m = mul(body, view.transform.matrix), v = invRigid(m); return { view, m, v, vp: mul(view.projectionMatrix, v) }; });
    frameId++;
    const shared = { frame: frameId, head, cull: eyes.map((e) => e.vp), hands, torch: hands.right ? { p: [hands.right[12], hands.right[13], hands.right[14]], d: [-hands.right[8], -hands.right[9], -hands.right[10]] } : null };
    for (const { view, m: e, v: viewM } of eyes) {
      const vp = layer.getViewport(view), proj = view.projectionMatrix;
      gl.viewport(vp.x, vp.y, vp.width, vp.height);
      if (!load) {
        const r = [e[0], e[1], e[2]], u = [e[4], e[5], e[6]], f = [-e[8], -e[9], -e[10]], sx = proj[8] / proj[0], sy = proj[9] / proj[5];
        E.renderView({ eye: [e[12], e[13], e[14]], head, r, u, f, view: viewM, proj, aspect: proj[5] / proj[0], tan: 1 / proj[5],
          skyF: [0, 1, 2].map((i) => f[i] + r[i] * sx + u[i] * sy),      // headset eyes have off-centre projections
          xr: shared });
        // wrist panel on the left controller
        if (hands.left && !d) drawQuad(hudTex, mul(hands.left, mul(trans(0, 0.06, 0.05), new Float32Array([0.22, 0, 0, 0, 0, 0, -0.22, 0, 0, 0.22, 0, 0, 0, 0, 0, 1]))), viewM, proj, 0.95);
        if (gauge) drawQuad(gaugeTex, nearM(-0.32, 0.6, 0.3, 1.3), viewM, proj, 1);
        if (toast && !d) drawQuad(toastTex, nearM(-0.02, 1.2, 0.225, 1.4), viewM, proj, 0.96);
      }
      if (d) {
        drawQuad(panelTex, place(panel, PW, PH), viewM, proj, 1);
        for (const side in rays) { const m = rays[side], h = pointer && pointer.side === side ? pointer.h : null; drawRay(m, h ? h.t : 1.2, head, viewM, proj, h ? 0.9 : 0.35); if (h) drawQuad(white(), place({ x: h.p[0], y: h.p[1], z: h.p[2], yaw: panel.yaw }, 0.014, 0.014), viewM, proj, 1); }
      }
      if (fade > 0.6) { gl.enable(gl.SCISSOR_TEST); gl.scissor(vp.x, vp.y, vp.width, vp.height); gl.clearColor(0, 0, 0, 1); gl.clear(gl.COLOR_BUFFER_BIT); gl.disable(gl.SCISSOR_TEST); }
      X.stats.views++;
    }
    X.stats.frames++;
  }
  function white() {
    if (!whiteTex) { whiteTex = gl.createTexture(); gl.activeTexture(gl.TEXTURE6); gl.bindTexture(gl.TEXTURE_2D, whiteTex); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array([190, 245, 255, 255])); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR); gl.activeTexture(gl.TEXTURE0); }
    return whiteTex;
  }
  function drawRay(m, len, head, view, proj, alpha) {
    const o = [m[12], m[13], m[14]], d = [-m[8], -m[9], -m[10]], e = [head[0] - o[0], head[1] - o[1], head[2] - o[2]];
    const n = [d[1] * e[2] - d[2] * e[1], d[2] * e[0] - d[0] * e[2], d[0] * e[1] - d[1] * e[0]], l = 0.008 / (Math.hypot(...n) || 1);
    drawQuad(white(), new Float32Array([d[0] * len, d[1] * len, d[2] * len, 0, n[0] * l, n[1] * l, n[2] * l, 0, 0, 0, 1, 0, o[0] + d[0] * len / 2, o[1] + d[1] * len / 2, o[2] + d[2] * len / 2, 1]), view, proj, alpha);
  }

  /* ---------------------------------------------------------------- performance (VRC.Quest.Performance.1: >= 60 FPS)
   * Level 0 starts at 90 % render scale with fixed foveation at the 72 Hz refresh. Every 2 s the average frame
   * interval is checked; below ~66 FPS the level goes up one step (fewer lights -> no normal maps -> 85 % -> 75 %
   * render scale), never down again in the same session, so the picture does not pump. The first 4 s after entering
   * (and after each change) are ignored: loading and shader compiles hitch there. a3d.js reads X.level. */
  const LEVEL_SCALE = [0.9, 0.9, 0.85, 0.75], MAX_LEVEL = LEVEL_SCALE.length - 1;
  let perfAcc = 0, perfN = 0, perfHold = 0;
  function makeLayer(session) {
    const scale = LEVEL_SCALE[X.level];
    const layer = new XRWebGLLayer(session, gl, { antialias: true, framebufferScaleFactor: scale });
    try { if ('fixedFoveation' in layer) layer.fixedFoveation = X.level >= 2 ? 1 : 0.6; } catch (_) {}
    X.scale = scale;
    return layer;
  }
  function perfSample(ms, session) {
    if (ms > 250) return;                      // a pause (headset off, system menu), not a slow frame
    if (perfHold > 0) { perfHold -= ms; return; }
    perfAcc += ms; perfN++;
    if (perfAcc < 2000) return;
    const fps = 1000 * perfN / perfAcc; X.stats.fps = Math.round(fps); perfAcc = 0; perfN = 0;
    if (fps < 66 && X.level < MAX_LEVEL) {
      const was = LEVEL_SCALE[X.level];
      X.level++; X.stats.levelChanges++; perfHold = 4000;
      if (LEVEL_SCALE[X.level] !== was) session.updateRenderState({ baseLayer: makeLayer(session) });
      console.info('[xr] perf level', X.level, 'fps', X.stats.fps, 'scale', X.scale);
    }
  }

  /* ---------------------------------------------------------------- session */
  // Universal Menu open, headset off, another app in front: freeze the game, hide the hands, ignore input, silence audio.
  function onVisibility() {
    X.focused = !X.session || !X.session.visibilityState || X.session.visibilityState === 'visible';
    lastT = 0; perfAcc = perfN = 0; perfHold = Math.max(perfHold, 1000);
    const au = window.ICEWALK_ENGINE?.audio;
    try { if (au) { if (X.focused) au.resume(); else au.suspend(); } } catch (_) {}
    if (!X.focused) window.ANTARKTIKA_SAVE?.save('xr-blur');
  }
  let starting = false;
  async function enter(o = {}) {
    if (X.active || starting) return;
    starting = true;
    try {
      if (gl.makeXRCompatible) await gl.makeXRCompatible();
      const session = await navigator.xr.requestSession('immersive-vr', { optionalFeatures: ['local-floor', 'bounded-floor'] });
      X.session = session; X.active = true; X.level = 0; perfAcc = perfN = 0; perfHold = 4000;
      lastT = 0; snapYaw = 0; lastYaw = null; fade = 0; live = false; loadFrames = 0; menuFirst = !!o.menu; ask = panel = null; sel = -1; buttonsPrev = {}; NEAR.on = false; hudKey = '';
      document.body.classList.add('xr-live'); document.exitPointerLock?.();
      session.updateRenderState({ baseLayer: makeLayer(session), depthNear: 0.05, depthFar: 900 });
      // Quest runs WebXR at 72 Hz unless asked otherwise; pin it so the 60 FPS floor has headroom.
      try { if (session.updateTargetFrameRate && session.supportedFrameRates && [...session.supportedFrameRates].includes(72)) await session.updateTargetFrameRate(72); } catch (_) {}
      floorY = 0;
      try { refSpace = await session.requestReferenceSpace('local-floor'); } catch (_) { refSpace = await session.requestReferenceSpace('local'); floorY = 1.6; }
      session.addEventListener('visibilitychange', onVisibility); X.focused = true; onVisibility();
      session.addEventListener('select', () => { try { window.ICEWALK_ENGINE?.audio?.resume(); } catch (_) {} });   // first press unlocks sound after an automatic start
      session.addEventListener('end', () => {
        X.active = false; X.session = null; document.body.classList.remove('xr-live'); gl.bindFramebuffer(gl.FRAMEBUFFER, null);
        if (window.ICEWALK_INPUT) window.ICEWALK_INPUT.active = false;
        try { window.ICEWALK_ENGINE?.audio?.resume(); } catch (_) {}
        window.ANTARKTIKA_SAVE?.save('xr-exit'); window.ICEWALK_ENGINE?.pause();
      });
      session.requestAnimationFrame(onFrame);
    } finally { starting = false; }
  }
  X.enter = enter;
  X.exit = () => X.session && X.session.end();

  navigator.xr.isSessionSupported('immersive-vr').then((ok) => {
    X.supported = ok; if (!ok) return;
    const b = document.createElement('button');
    b.id = 'vrBtn'; b.type = 'button'; b.textContent = 'VR MODU · BAŞLIK TAK';
    b.style.cssText = 'display:block;margin:12px auto 0;padding:14px 22px;border:1px solid #b6f4ffaa;background:#0b3446e6;color:#dffaff;font:800 12px system-ui;letter-spacing:2px;cursor:pointer';
    b.addEventListener('click', () => enter().catch((e) => { console.warn('WebXR', e); b.textContent = 'VR BAŞLATILAMADI'; }));
    const anchor = document.getElementById('qualityBtn') || document.getElementById('startBtn');
    anchor.insertAdjacentElement('afterend', b);
    // Installed Meta Quest app (immersive PWA/TWA): there is no 2D page to click on, so the session starts by itself,
    // at once: the models load behind a panel in the headset and the game's menu opens there. getDigitalGoodsService
    // only exists inside the installed app, never in a browser tab; ?autovr=1 does the same for the Steam/desktop shell.
    if ('getDigitalGoodsService' in window || /[?&]autovr=1/.test(location.search)) {
      const go = () => enter({ menu: true }).catch((e) => { console.warn('WebXR auto-enter', e); addEventListener('pointerdown', go, { once: true }); });
      go();
    }
  }).catch(() => {});
})();
