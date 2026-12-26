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
  dish: { g: 3, ch: 2, k: [[0, 9.4, 0, 21, 3.6], [.6, 11.6, 0, 21, 4.4]] },
  sand: { g: 3, ch: 2, prep: "d.W.taklamakan.storm.phase='storm';d.W.taklamakan.storm.t=11;d.advance(2);d.W.taklamakan.storm.t=9;", k: [[1.2, 10.4, 0, 21, 1.7], [1.2, 11, 0, 21, 1.7]] },
  ward: { g: 3, ch: 3, k: [[0, 1.4, 0, 20, 1.45], [0, 4.6, 0, 20, 1.4]] },
  nurse: { g: 3, ch: 3, torch: true, turn: [.3, .16], k: [[0, 12, 0, 20, 1.5], [0, 12.1, 0, 20, 1.5]], during: "const n=d.W.jirisan.nurse;n.visible=true;n.position.set(0,0,9.2+u*1.1);n.rotation.y=.04;d.W.jirisan.dim(9.6);" },
  beds: { g: 3, ch: 3, at: [41, 3], k: [[41, 2, 41, 14, 1.2], [41, 4.4, 41, 14, 1.15]] },
  wood: { g: 3, ch: 4, torch: true, k: [[0, 12, -2, 24, 1.6], [-.8, 14, -2.4, 24, 1.6]] },
  box: { g: 3, ch: 4, torch: true, k: [[-5.8, 16.4, -8.4, 16.5, 1.55], [-6.6, 16.5, -8.4, 16.5, 1.5]] },
  dome: { g: 3, ch: 5, k: [[0, 7.6, 0, 22, 2.6], [0, 10, 0, 22, 3.2]] },
  ray: { g: 3, ch: 5, cam: true, camAt: .3, prep: "const L=d.W.ladakh;L.ghost.position.set(0,0,13);", k: [[0, 9, 0, 14, 1.3], [0, 9.6, 0, 14, 1.35]], during: "d.W.ladakh.ghost.position.set(0,0,13.2-u*.8);" },
  last: { g: 3, ch: 6, choices: { baykal: 'open', taklamakan: 'turn', jirisan: 'wake', kii: 'stay', ladakh: 'open' }, at: [0, 61], k: [[0, 61.4, 0, 72, 1.35], [0, 64, 0, 72, 1.4]] },
};
const s = (name, dur, more = {}) => ({ name, ...S[name], dur, ...more }), card = (text, dur, sub = '', more = {}) => ({ card: text, sub, dur, ...more });

export const CUTS = {
  /* Meta Horizon Store: the story of the three games, seen through Ekin's eyes, no touch buttons; 1920 x 1080 */
  meta: { size: [1920, 1080], scale: 1, hud: false, shots: [
    card('03:17', 2.2, '', { osd: true }),
    s('cellar', 3.2, { cap: 'She came to film an abandoned building.' }), s('gate1', 2.8, { cap: 'Something behind the wall answered.' }),
    card('FOUR DOORS', 1.5), s('hall', 2.2), s('glyphs', 3.0, { cap: 'The camera sees what you cannot.' }), s('copy', 2.6, { kind: 'enemy' }), s('seal', 2.2),
    card('ONE SEAL UNDER THE ICE', 1.7), s('tunnel', 2.2), s('whiteout', 2.6), s('hollow', 3.2, { cap: 'The one in the ice is you.' }), s('source', 2.4),
    card('FIVE NIGHTS, ONE TRAIN', 1.9), s('corridor', 2.4), s('c0', 1.0, { kind: 'step' }), s('c1', 1.0, { kind: 'step' }), s('c2', 1.4, { kind: 'step' }),
    s('baikal', 2.4, { cap: 'It cannot see. It hears.' }), s('below', 2.4), s('dish', 2.2, { cap: 'The sand buries one door and opens another.' }), s('sand', 2.0, { kind: 'enemy' }), s('ward', 2.6, { cap: 'One thing in this corridor has changed.' }), s('box', 2.4, { cap: 'Do not let it go on ringing.' }), s('dome', 2.2), s('ray', 2.6, { cap: 'Hold your breath.' }), s('last', 2.6, { cap: 'Who woke us?' }),
    s('bones', .5, { kind: 'pulse' }), s('window', .5, { kind: 'pulse' }), s('c2', .4, { kind: 'pulse' }), s('wood', .4, { kind: 'pulse' }), s('kola', .35, { kind: 'pulse' }), s('beds', .35, { kind: 'pulse' }), s('source', .5, { kind: 'pulse' }),
    s('nurse', 3.0, { behind: true }), { end: 'THREE GAMES. ONE STORY.', sub: 'FIRST CHAPTER FREE', dur: 5.2 } ] },
  /* App Store preview: only the game as it is on the phone, touch controls and all; 15-30 s, 1920 x 886 (iPad: 1600 x 1200) */
  apple: { size: [960, 443], scale: 2, hud: true, touch: true, shots: [
    s('cellar', 2.2, { push: 1, cap: 'Walk in. Look closely.' }), s('glyphs', 2.8, { cap: 'See what your eyes cannot', tap: 'cam' }), s('copy', 1.9, { kind: 'enemy', cap: 'Hide. It has your voice.' }),
    s('hollow', 2.8, { tap: 'cam', cap: 'Film the truth under the ice' }), s('corridor', 1.8, { push: 1, cap: 'Board a train with no return' }), s('c1', .9, { kind: 'step' }), s('c2', 1.2, { kind: 'step' }),
    s('listen', 2.4, { cap: 'Stand still and listen' }), s('dish', 1.8, { push: 1 }), s('ward', 1.9, { push: 1, cap: 'Find what has changed' }), s('box', 1.8, { cap: 'Count the rings' }), s('ray', 2.3, { tap: 'cam', cap: 'Hold your breath' }), s('nurse', 2.8, { behind: true }), { end: 'THREE GAMES. ONE STORY.', sub: '', dur: 2.4 } ] },
  /* the menu's three doors */
  doors: { size: [900, 700], scale: 1, hud: false, stills: true, shots: [s('seal', 1, { file: 'door1' }), s('source', 1, { file: 'door2' }), s('corridor', 1, { file: 'door3' })] },
  /* App Store screenshots: iPhone 6.9" 2868 x 1320, iPad 13" 2752 x 2064 */
  iphone: { size: [956, 440], scale: 3, hud: true, touch: true, stills: true, shots: [s('glyphs', 1, { file: '1', at01: .9 }), s('hall', 1, { file: '2' }), s('hollow', 1, { file: '3', at01: .9 }), s('corridor', 1, { file: '4' }), s('dish', 1, { file: '5' }), s('ward', 1, { file: '6' }), s('box', 1, { file: '7' }), s('dome', 1, { file: '8' })] },
};
CUTS.appleipad = { ...CUTS.apple, size: [800, 600] };
/* Meta Horizon Store screenshots: 2560 x 1440, without the flat screen's buttons */
CUTS.metashots = { size: [1280, 720], scale: 2, hud: false, stills: true, shots: ['gate1', 'hall', 'copy', 'source', 'corridor', 'dish', 'nurse', 'box', 'dome', 'last'].map((n, i) => s(n, 1, { file: String(i + 1), at01: .8 })) };
CUTS.ipad = { ...CUTS.iphone, size: [1376, 1032], scale: 2 };
export const ALL = Object.keys(S).map((n) => s(n, 1, { file: n })); CUTS.all = { size: [960, 540], scale: 1, hud: false, stills: true, shots: ALL };
/* only the third game's four further stops, to look at while cutting */
CUTS.far = { size: [960, 540], scale: 1, hud: false, stills: true, shots: (process.env.ONLY || 'dish sand ward nurse beds wood box dome ray last').split(' ').map((n) => s(n, 1, { file: n, at01: .8 })) };
