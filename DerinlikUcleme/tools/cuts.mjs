// The pictures of the trilogy: two trailers with their own cuts, and the stills for the menu and the store pages.
// A shot: g game 1-3, ch chapter, dur seconds, k camera keyframes [x, z, look x, look z, look y] (eased over the shot),
// cam: camcorder up, camAt: it comes up at this part of the shot, torch, warm: seconds run before it, at: where to stand while
// warming, prep: code run in the page once the chapter stands (d = window.__derinlik), during: code run each frame with u 0..1,
// cap: a caption, say/sub: a subtitle, kind: what the soundtrack does there.
const film = (x, y, z, s) => `if(!d.state.camRaised)d.toggleCam();d.face(${x},${z},${y});for(let t=0;t<${s};t+=.5)d.advance(.5);d.toggleCam();d.advance(.4);`;
const stand = (x, z) => `d.player.x=${x};d.player.z=${z};d.advance(.2);`;
const CONDUCTOR = [18.2, 13.2, 10.3];
const conductor = (n) => "d.state.evidence.add('ticket');" + stand(.8, 8.4) + CONDUCTOR.slice(0, n).map((z) => film(.82, 1.1, z, 1.6)).join('');
const LISTENER = (x, z) => `const l=d.enemy;l.x=${x};l.z=${z};l.heading=1;l.draw(0);`;
const COPY = (x, z, h) => `const e=d.enemy;d.DEBUG.enemyOff=true;e.x=${x};e.z=${z};e.trail=null;e.heading=${h};e.place();`;

const S = {
  cellar: { g: 1, ch: 0, torch: true, k: [[-.6, 1.2, .4, 8, 1.25], [-.25, 3.4, .2, 8, 1.3]] },
  gate1: { g: 1, ch: 0, choices: { power: 'relay' }, warm: 3, k: [[0, 28.7, 0, 32.55, 1.15], [0, 30.2, 0, 32.55, 1.2]] },
  hall: { g: 1, ch: 1, k: [[0, 7.4, 0, 17, 1.6], [0, 10.2, 0, 17, 1.55]] },
  glyphs: { g: 1, ch: 1, cam: true, camAt: .35, k: [[0, 10.2, 0, 16.9, 3.0], [0, 11.0, 0, 16.9, 3.1]] },
  copy: { g: 1, ch: 2, k: [[3.2, 12.4, 0, 12.1, 1.5], [2.7, 12.2, 0, 12.1, 1.55]], prep: COPY(0, 12.1, -1.57) },
  kola: { g: 1, ch: 2, k: [[0, 1.4, 0, 20, 1.5], [0, 4.4, 0, 20, 1.45]] },
  bones: { g: 1, ch: 3, k: [[0, .9, 0, 13, 1.35], [0, 4.6, 0, 13, 1.3]] },
  seal: { g: 1, ch: 3, warm: 3, at: [0, 24], k: [[0, 25.4, 0, 36.6, 2.6], [0, 28, 0, 36.6, 2.7]] },
  behind: { g: 1, ch: 0, torch: true, behind: true, turn: [.42, .13], k: [[0, 15.35, 0, 18, 1.5], [0, 15.65, 0, 18, 1.5]] },
  storm: { g: 2, ch: 0, torch: true, warm: 2, k: [[1.2, 12.2, .7, 21, 1.5], [1.1, 14.4, .5, 21, 1.5]] },
  whiteout: { g: 2, ch: 0, cam: true, camAt: .3, k: [[1.2, 15, 3.4, 17.6, 1.2], [1.4, 15.2, 3.4, 17.6, 1.25]] },
  tunnel: { g: 2, ch: 1, k: [[0, 3.2, 0, 14, 1.45], [0, 6.4, 0, 14, 1.4]] },
  mess: { g: 2, ch: 1, k: [[1.5, 9.2, 4.2, 11, .9], [2.1, 9.7, 4.2, 11, .95]] },
  well: { g: 2, ch: 2, k: [[0, 1.6, 0, 12, 1.5], [0, 4.6, 0, 12, 1.45]] },
  hollow: { g: 2, ch: 2, torch: true, cam: true, camAt: .3, k: [[1.4, 34.5, 4.2, 34.5, 1.2], [2.1, 34.5, 4.2, 34.5, 1.2]] },
  lake2: { g: 2, ch: 3, k: [[0, 20, 0, 36, 1.8], [0, 24, 0, 36, 1.7]] },
  source: { g: 2, ch: 4, warm: 2, at: [0, 30], k: [[0, 31, 0, 43.4, 2.4], [0, 34.4, 0, 43.4, 2.7]] },
  wake: { g: 3, ch: 0, warm: 1, k: [[-1.1, 9.2, -1.9, 8.4, 1.25], [-1.15, 9.05, -1.95, 8.4, 1.3]] },
  corridor: { g: 3, ch: 0, k: [[.8, 4.5, .85, 20, 1.45], [.8, 7.2, .85, 20, 1.4]] },
  c0: { g: 3, ch: 0, cam: true, prep: stand(.8, 8.4), k: [[.8, 8.4, .82, 18.2, 1.2], [.8, 8.45, .82, 18.2, 1.2]] },
  c1: { g: 3, ch: 0, cam: true, prep: conductor(1), k: [[.8, 8.4, .82, 13.2, 1.2], [.8, 8.45, .82, 13.2, 1.2]] },
  c2: { g: 3, ch: 0, cam: true, prep: conductor(2), k: [[.8, 8.4, .82, 10.3, 1.35], [.8, 8.45, .82, 10.3, 1.4]] },
  baikal: { g: 3, ch: 1, k: [[2.2, 9.2, 1.4, 38, 1.5], [2.4, 12.4, 1.2, 38, 1.4]] },
  below: { g: 3, ch: 1, torch: true, k: [[3.0, 12.2, 4.4, 14.6, .1], [3.2, 12.8, 4.4, 14.8, .1]], prep: LISTENER(4.3, 14.6), during: 'd.enemy.x=4.3-u*.8;d.enemy.z=14.7+u*.5;d.enemy.draw(0);' },
  listen: { g: 3, ch: 1, warm: .4, k: [[2.6, 13, 0, 38, 1.5], [2.6, 13, .6, 38, 1.5]], keys: ['KeyR'] },
  under: { g: 3, ch: 1, at: [40, 3], warm: 1, k: [[40, 3, 40, 24, 1.4], [40, 6.4, 40, 24, 1.4]] },
  window: { g: 3, ch: 1, torch: true, prep: stand(40, 10) + stand(40, 11.6) + stand(40, 13) + 'for(let t=0;t<3;t+=.5)d.advance(.5);', k: [[39.7, 12.7, 41.6, 13, 1.4], [40.2, 12.9, 41.6, 13, 1.45]] },
};
const s = (name, dur, more = {}) => ({ name, ...S[name], dur, ...more }), card = (text, dur, sub = '', more = {}) => ({ card: text, sub, dur, ...more });

export const CUTS = {
  /* Meta Horizon Store: the story of the three games, seen through Ekin's eyes, no touch buttons; 1920 x 1080 */
  meta: { size: [1920, 1080], scale: 1, hud: false, shots: [
    card('03:17', 2.2, '', { osd: true }),
    s('cellar', 3.4, { cap: 'She came to film an abandoned building.' }), s('gate1', 3.0, { cap: 'Something behind the wall answered.' }),
    card('FOUR DOORS', 1.6), s('hall', 2.6), s('glyphs', 3.2, { cap: 'The camera sees what you cannot.' }), s('kola', 2.2), s('copy', 2.8, { kind: 'enemy' }), s('seal', 2.4),
    card('ONE SEAL UNDER THE ICE', 1.8), s('tunnel', 2.4), s('whiteout', 2.8), s('mess', 2.0), s('hollow', 3.4, { cap: 'The one in the ice is you.' }), s('source', 2.8),
    card('FIVE SIGNALS', 1.8), s('corridor', 2.6), s('c0', 1.1, { kind: 'step' }), s('c1', 1.1, { kind: 'step' }), s('c2', 1.5, { kind: 'step' }), s('baikal', 2.8, { cap: 'It cannot see. It hears.' }), s('below', 2.8), s('window', 2.6),
    s('bones', .5, { kind: 'pulse' }), s('under', .5, { kind: 'pulse' }), s('c2', .4, { kind: 'pulse' }), s('kola', .4, { kind: 'pulse' }), s('source', .5, { kind: 'pulse' }),
    s('behind', 3.0), { end: 'THREE GAMES. ONE STORY.', sub: 'FIRST CHAPTER FREE', dur: 5.2 } ] },
  /* App Store preview: the game as it is on the phone, touch controls and all; 15-30 s, 1920 x 886 (iPad: 1600 x 1200) */
  apple: { size: [960, 443], scale: 2, hud: true, touch: true, shots: [
    s('cellar', 2.6, { push: 1 }), s('glyphs', 3.2, { cap: 'See what your eyes cannot', tap: 'cam' }), s('copy', 2.2, { kind: 'enemy', cap: 'Hide. It has your voice.' }),
    s('tunnel', 2.2, { push: 1 }), s('hollow', 3.0, { tap: 'cam', cap: 'Film the truth under the ice' }), s('corridor', 2.0, { push: 1, cap: 'Board a train with no return' }), s('c1', 1.0, { kind: 'step' }), s('c2', 1.3, { kind: 'step' }),
    s('listen', 3.0, { cap: 'Stand still and listen' }), s('below', 2.3), s('window', 2.0), { end: 'THREE GAMES. ONE STORY.', sub: '', dur: 2.9 } ] },
  /* the menu's three doors */
  doors: { size: [900, 700], scale: 1, hud: false, stills: true, shots: [s('seal', 1, { file: 'door1' }), s('source', 1, { file: 'door2' }), s('corridor', 1, { file: 'door3' })] },
  /* App Store screenshots: iPhone 6.9" 2868 x 1320, iPad 13" 2752 x 2064 */
  iphone: { size: [956, 440], scale: 3, hud: true, touch: true, stills: true, shots: [s('glyphs', 1, { file: '1', at01: .9 }), s('hall', 1, { file: '2' }), s('hollow', 1, { file: '3', at01: .9 }), s('corridor', 1, { file: '4' }), s('listen', 1, { file: '5' }), s('window', 1, { file: '6' })] },
};
CUTS.appleipad = { ...CUTS.apple, size: [800, 600] };
CUTS.ipad = { ...CUTS.iphone, size: [1376, 1032], scale: 2 };
export const ALL = Object.keys(S).map((n) => s(n, 1, { file: n })); CUTS.all = { size: [960, 540], scale: 1, hud: false, stills: true, shots: ALL };
