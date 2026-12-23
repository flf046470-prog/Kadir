/**
 * What a headset would be handed, frame by frame, worked out from numbers a page can report.
 * Kept out of `check-headset.mjs` so the arithmetic is tested without a browser.
 */

/**
 * Counts what every frame asks the graphics chip to draw, by wrapping WebGL's draw calls. With
 * `__kcGl.draw` false the calls are counted and not made: swiftshader takes about a second to draw a
 * frame nobody looks at, and everything else about that frame (simulation, tracking, camera, which
 * meshes are submitted) still runs. So thousands of headset frames can be stepped for the price of
 * the few that are photographed.
 *
 * Draws into a texture are always made. The sky and the light it casts are turned into maps that way,
 * once, on whatever frame their photograph arrives; skipped, the sky was black in every picture after.
 */
export function drawCounterSource() {
  return `(() => {
    const real = performance.now.bind(performance);
    const gl = { calls: 0, triangles: 0, pieces: 0, draw: true, now: real };
    window.__kcGl = gl;
    const proto = WebGL2RenderingContext.prototype;
    let toTexture = false;
    const bind = proto.bindFramebuffer;
    proto.bindFramebuffer = function (target, framebuffer) {
      if (target !== 0x8ca8) toTexture = framebuffer !== null; // READ_FRAMEBUFFER is not drawn to
      return bind.call(this, target, framebuffer);
    };
    const TRIANGLES = 4, STRIP = 5, FAN = 6;
    const triangles = (mode, count) => (mode === TRIANGLES ? count / 3 : mode === STRIP || mode === FAN ? Math.max(0, count - 2) : 0);
    // [name, index of the vertex count, index of the instance count]
    for (const [name, count, instances] of [['drawElements', 1, -1], ['drawArrays', 2, -1], ['drawRangeElements', 3, -1], ['drawElementsInstanced', 1, 4], ['drawArraysInstanced', 2, 3]]) {
      const original = proto[name];
      proto[name] = function (...args) {
        gl.calls++;
        gl.triangles += triangles(args[0], args[count]) * (instances < 0 ? 1 : args[instances]);
        if (gl.draw || toTexture) return original.apply(this, args);
      };
    }
    // Many pieces in one call (three.js's BatchedMesh): one call, and the pieces' corners added up.
    const getExtension = proto.getExtension;
    proto.getExtension = function (name) {
      const ext = getExtension.call(this, name);
      if (name !== 'WEBGL_multi_draw' || !ext || ext.kcCounted) return ext;
      ext.kcCounted = true;
      for (const [call, counts, pieces] of [['multiDrawElementsWEBGL', 1, 6], ['multiDrawArraysWEBGL', 3, 5]]) {
        const original = ext[call];
        ext[call] = (...args) => {
          gl.calls++;
          gl.pieces += args[pieces];
          for (let i = 0; i < args[pieces]; i++) gl.triangles += triangles(args[0], args[counts][args[counts + 1] + i]);
          if (gl.draw || toTexture) return original.apply(ext, args);
        };
      }
      return ext;
    };
  })();`;
}

/** A frame's eye moving further than this is a cut, not motion: a respawn or a kickoff. Metres. */
const CUT = 1.5;

/** The value `share` of the way up a sorted copy of `values`. */
export function quantile(values, share) {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.floor(share * sorted.length))];
}

/**
 * How unevenly the view moves while the player moves steadily: the typical change in the eye's
 * speed from one frame to the next, as a share of that speed. 0 is glass.
 *
 * This is the number that finds a camera drawn where the last 60 Hz physics tick left it. On a 72 Hz
 * display one frame in six then has no new tick and the world stops dead for it, twelve times a
 * second; on a 120 Hz one, every second frame. The mean is blind to that, and so is a screenshot.
 */
export function judder(eyes) {
  const steps = [];
  for (let i = 1; i < eyes.length; i++) steps.push(Math.hypot(eyes[i].x - eyes[i - 1].x, eyes[i].z - eyes[i - 1].z));
  const moving = steps.filter((s) => s < CUT);
  const mean = moving.reduce((a, b) => a + b, 0) / Math.max(1, moving.length);
  if (mean < 1e-4) return 0;
  let change = 0;
  let n = 0;
  for (let i = 1; i < steps.length; i++) {
    if (steps[i] >= CUT || steps[i - 1] >= CUT) continue;
    change += Math.abs(steps[i] - steps[i - 1]);
    n++;
  }
  return change / Math.max(1, n) / mean;
}

/** Frames in which the eye stood still although it moved in the frames on both sides of it. */
export function stoppedFrames(eyes) {
  let n = 0;
  const moved = (i) => Math.hypot(eyes[i].x - eyes[i - 1].x, eyes[i].y - eyes[i - 1].y, eyes[i].z - eyes[i - 1].z) > 0.01;
  for (let i = 2; i < eyes.length - 1; i++) if (!moved(i) && moved(i - 1) && moved(i + 1)) n++;
  return n;
}

/**
 * The furthest the eye was snapped up or down in a single frame and then carried on as before: a
 * stair taken in one frame, a push out of a collider. Metres. A landing is not one: the fall ends
 * and stays ended, which is what a body feels when it lands, and it is deliberately shown at once.
 */
export function worstVerticalJolt(eyes) {
  const d = [];
  for (let i = 1; i < eyes.length; i++) d.push(eyes[i].y - eyes[i - 1].y);
  let worst = 0;
  for (let i = 1; i < d.length - 1; i++) {
    if (Math.max(Math.abs(d[i - 1]), Math.abs(d[i]), Math.abs(d[i + 1])) >= CUT) continue;
    const [before, after] = [d[i] - d[i - 1], d[i] - d[i + 1]];
    if (before * after > 0) worst = Math.max(worst, Math.min(Math.abs(before), Math.abs(after)));
  }
  return worst;
}
