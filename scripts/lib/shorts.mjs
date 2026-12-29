/**
 * The camera of a promo video, and how one is put together. See `pack-shorts.mjs`.
 *
 * A shot is a moment of a practice round found by `scripts/find-moments.ts`: which round, which tick, who. The
 * round is played on without a picture to there, and then the camera below follows whoever the shot is about,
 * one stepped frame at a time.
 */

/**
 * Runs in the page. `shot`: { who: ids or 'ball', far, high, side, turn, lead } — metres away and up, where the
 * camera stands about them to begin with (radians off the way they are going; 0 is behind), and how fast it goes round.
 */
export function director(shot) {
  const film = window.__kcFilm;
  const state = { at: null, look: null, angle: null, was: new Map(), gone: new Set() };
  const norm = (a) => Math.atan2(Math.sin(a), Math.cos(a));
  const subjects = () => {
    const view = film.view();
    if (!view) return [];
    return (shot.who ?? ['local']).flatMap((id) => {
      const one = id.startsWith('body:') ? view.bodies.find((b) => b.kind === id.slice(5)) : view.people.find((p) => p.id === id);
      if (!one || one.y < -60 || state.gone.has(id)) return [];
      // Whoever is knocked out is put outside the ring at once: the film stays with who is left.
      const was = state.was.get(id);
      if (was && Math.hypot(one.x - was.x, one.y - was.y, one.z - was.z) > 2.5) {
        state.gone.add(id);
        return [];
      }
      state.was.set(id, one);
      return [one];
    });
  };
  film.aim((camera, dt) => {
    if (shot.eyes) {
      // What the player sees, as in a headset: out of their own head, at whoever `eyes` names.
      const view = film.view();
      const me = view?.people.find((p) => p.id === 'local');
      const other = shot.eyes.startsWith('body:') ? view?.bodies.find((b) => b.kind === shot.eyes.slice(5)) : view?.people.find((p) => p.id === shot.eyes);
      if (!me || !other) return state.look;
      camera.position.set(me.x, me.y + me.eye, me.z);
      camera.fov = shot.fov ?? 70;
      camera.updateProjectionMatrix();
      const turn = shot.off ?? 0;
      const [dx, dz] = [other.x - me.x, other.z - me.z];
      camera.lookAt(me.x + dx * Math.cos(turn) - dz * Math.sin(turn), other.y + (shot.eye ?? 0.45), me.z + dx * Math.sin(turn) + dz * Math.cos(turn));
      camera.updateMatrixWorld();
      return { x: me.x + dx * 0.5, z: me.z + dz * 0.5 };
    }
    const them = subjects();
    if (them.length === 0) return state.look;
    const mid = { x: 0, y: 0, z: 0, vx: 0, vz: 0 };
    for (const s of them) for (const k of Object.keys(mid)) mid[k] += (s[k] ?? 0) / them.length;
    // Room for all of them, however far apart they are.
    let heading = null;
    if (shot.chase && them.length === 2) {
      // A chase is seen from in front of whoever runs (the second of the two), with the other coming up behind.
      const [after, ahead] = them;
      const gap = Math.hypot(ahead.x - after.x, ahead.z - after.z);
      if (gap > 1.3) heading = Math.atan2(ahead.x - after.x, ahead.z - after.z) + (shot.side ?? 0.4);
      const near = 0.72;
      for (const k of ['x', 'y', 'z', 'vx', 'vz']) mid[k] = (ahead[k] ?? 0) * near + (after[k] ?? 0) * (1 - near);
    }
    const spread = shot.chase ? 0 : Math.max(0, ...them.map((s) => Math.hypot(s.x - mid.x, s.z - mid.z)));
    const far = Math.min((shot.far ?? 5) + spread * 1.5, 16);
    const want = { x: mid.x, y: mid.y + (shot.eye ?? 0.7), z: mid.z };
    if (state.look === null) state.look = { ...want };
    const ease = 1 - Math.exp(-dt * (shot.follow ?? 6));
    // Carried along at the speed of who it is about, and eased only over what is left: eased alone it is a metre late.
    const pace = { x: mid.vx, y: 0, z: mid.vz };
    for (const k of ['x', 'y', 'z']) {
      state.look[k] += pace[k] * dt;
      state.look[k] += (want[k] - state.look[k]) * ease;
      if (state.at) state.at[k] += pace[k] * dt;
    }
    if (state.angle === null && heading !== null) state.angle = heading;
    if (state.angle === null) state.angle = (Math.hypot(mid.vx, mid.vz) > 1 ? Math.atan2(-mid.vx, -mid.vz) : 0) + (shot.side ?? 0.5);
    if (heading !== null) state.angle += norm(heading - state.angle) * (1 - Math.exp(-dt * 2));
    else state.angle += (shot.turn ?? 0.15) * dt;
    const place = (angle, high) => ({ x: state.look.x + Math.sin(angle) * far, y: state.look.y + high, z: state.look.z + Math.cos(angle) * far });
    // With room either side of it: past the edge of a boulder a line is clear and half the picture is boulder.
    const free = (angle, high) => Math.min(...[0, -0.16, 0.16].map((off) => film.clear(state.look, place(angle + off, high)))) / Math.hypot(far, high);
    // Somewhere it can see them from: round to the nearest side that is clear, no faster than a person walks round.
    let best = 0;
    let least = Infinity;
    for (let k = -8; k <= 8; k++) {
      const cost = Math.abs(k) * 0.12 + (free(state.angle + k * 0.26, shot.high ?? 1.4) < 0.98 ? 3 : 0);
      if (cost < least) [least, best] = [cost, k];
    }
    state.angle += Math.max(-2.6 * dt, Math.min(2.6 * dt, norm(best * 0.26)));
    const high = shot.high ?? 1.4;
    const open = Math.max(0.25, Math.min(1, free(state.angle, high) - 0.04));
    const to = place(state.angle, high);
    const goal = { x: state.look.x + (to.x - state.look.x) * open, y: state.look.y + (to.y - state.look.y) * open, z: state.look.z + (to.z - state.look.z) * open };
    if (state.at === null) state.at = { ...goal };
    const chase = 1 - Math.exp(-dt * 5);
    for (const k of ['x', 'y', 'z']) state.at[k] += (goal[k] - state.at[k]) * chase;
    // Where it has got to can be behind something its goal is clear of.
    const off = Math.hypot(state.at.x - state.look.x, state.at.y - state.look.y, state.at.z - state.look.z);
    const seen = film.clear(state.look, state.at) - 0.35;
    if (seen < off - 0.35) for (const k of ['x', 'y', 'z']) state.at[k] = state.look[k] + ((state.at[k] - state.look[k]) * Math.max(0.8, seen)) / off;
    camera.position.set(state.at.x, state.at.y, state.at.z);
    camera.fov = shot.fov ?? 58;
    camera.updateProjectionMatrix();
    camera.lookAt(state.look.x, state.look.y, state.look.z);
    camera.updateMatrixWorld();
    return state.look;
  });
}
