/* ================================================================ small tools both sequels use (DERİNLİK II's camp, DERİNLİK III) */
/** A canvas picture: draw(g, w, h) paints it. */
function picture(w, h, draw) { const cv = document.createElement('canvas'); cv.width = w; cv.height = h; draw(cv.getContext('2d'), w, h); const tex = new THREE.CanvasTexture(cv); tex.colorSpace = THREE.SRGBColorSpace; return tex; }
/** A number wheel facing rotY: E turns it one step; fn(value) after each. */
function wheel(pos, rotY, fn, { prompt = 'Çevir', enabled = () => true, size = .24 } = {}) {
  const face = Array.from({ length: 10 }, (_, d) => picture(96, 96, (g) => { g.fillStyle = '#16130f'; g.fillRect(0, 0, 96, 96); g.strokeStyle = '#6f6453'; g.lineWidth = 5; g.strokeRect(3, 3, 90, 90); g.fillStyle = '#e8dcc0'; g.font = '76px VT323, monospace'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(d, 48, 50); }));
  const m = decal(face[0], size, size, pos, rotY), o = { value: 0, mesh: m }, n = [Math.sin(rotY) * .015, Math.cos(rotY) * .015];
  o.hit = addInteract(hitPlane(size + .03, size + .03, [pos[0] + n[0], pos[1], pos[2] + n[1]], rotY), { prompt, enabled, interact() { o.value = (o.value + 1) % 10; m.material.map = face[o.value]; sfx.click(); fn(o.value); } });
  return o;
}
