import { describe, expect, it } from 'vitest';

import type { InputIntent } from '../input/intent.js';
import { vec3 } from '../math/vec3.js';
import type { Vec3 } from '../math/vec3.js';
import { DEFAULT_SURFACE, SurfaceFlags } from '../physics/types.js';
import type { SurfaceProps } from '../physics/types.js';
import { PhysicsWorld } from '../physics/world.js';
import type { SimEvent } from '../sim/events.js';
import { SimEventQueue } from '../sim/events.js';
import { stepPlayer } from './locomotion.js';
import type { LocomotionContext } from './locomotion.js';
import { ADULT, PEOPLE, runningArms, standing } from './person.fixture.js';
import type { Person, Stroke } from './person.fixture.js';
import { createPlayerState } from './state.js';
import type { PlayerState } from './state.js';

const DT = 1 / 60;
const ICE: Partial<SurfaceProps> = { friction: 0.35, material: 'ice' };
const SMOOTH: Partial<SurfaceProps> = { flags: SurfaceFlags.NoGrip };

/** A flat floor, and a wall across it with its face at z = 2 if it is given one. */
function place(who: Person, at: Vec3 = vec3(), ground: Partial<SurfaceProps> = {}, wall?: Partial<SurfaceProps>) {
  const boxes = [{ kind: 'box' as const, id: 0, center: vec3(0, -2, 0), half: vec3(200, 2, 200), yaw: 0, surface: { ...DEFAULT_SURFACE, ...ground } }];
  if (wall) boxes.push({ kind: 'box', id: 1, center: vec3(0, 10, 3), half: vec3(20, 10, 1), yaw: 0, surface: { ...DEFAULT_SURFACE, ...wall } });
  const ctx: LocomotionContext = { world: new PhysicsWorld(boxes), events: new SimEventQueue(), tick: 0, killPlaneY: -50 };
  const player = createPlayerState({ id: 'human', position: at });
  const intent = standing(who);
  /** Move the hands with `pose`, tick by tick, and collect what happened. */
  const go = (seconds: number, pose: (t: number) => void = () => {}): SimEvent[] => {
    const events: SimEvent[] = [];
    for (let i = 0; i < Math.round(seconds * 60); i++) {
      pose(i * DT);
      ctx.tick++;
      stepPlayer(player, intent, ctx, DT);
      events.push(...ctx.events.drain());
    }
    return events;
  };
  return { player, intent, go };
}

/** This person running for `seconds`: their speed once under way, and what the ground heard. */
function sprint(who: Person, stroke: Stroke, options: { ground?: Partial<SurfaceProps>; squeeze?: boolean; seconds?: number } = {}) {
  const { player, intent, go } = place(who, vec3(), options.ground);
  if (options.squeeze) for (const hand of intent.hands!) hand.grip = 1;
  const arms = (offset: number) => (t: number) => runningArms(intent, who, stroke, offset + t);
  go(1, arms(0));
  const from = player.position.z;
  let highest = 0;
  const seconds = options.seconds ?? 6;
  const events = go(seconds, (t) => {
    arms(1)(t);
    highest = Math.max(highest, player.position.y);
  });
  return { speed: (player.position.z - from) / seconds, highest, events, player };
}

/** Both hands, together. */
function hands(intent: InputIntent, y: number, z: number): void {
  for (const hand of intent.hands!) {
    hand.pos.y = y;
    hand.pos.z = z;
  }
}

/** Both palms slapped down at `v` m/s from hip height, pulled back at `along` while they are down, and lifted. */
function slap(v: number, along = 0): { up: number; far: number } {
  const { player, intent, go } = place(ADULT);
  let y = 0.4;
  let z = 0.35;
  let lifting = false;
  hands(intent, y, z);
  go(0.5);
  let up = 0;
  let far = 0;
  go(2, () => {
    if (lifting) {
      y = Math.min(0.35, y + 3 * DT);
      z = Math.min(0.35, z + 3 * DT);
    } else {
      y -= v * DT;
      if (y < 0.05) z -= along * DT;
      lifting = y < -0.3;
    }
    hands(intent, y, z);
    up = Math.max(up, player.position.y);
    if (!player.grounded) far = player.position.z;
  });
  return { up, far };
}

describe('running on the arms', () => {
  for (const who of PEOPLE) {
    it(`takes ${who.name} along at the speed of their hands, with no button`, () => {
      for (const speed of [2.5, 4, 6]) {
        for (const press of [0.03, 0.1]) {
          const run = sprint(who, { speed, press });
          expect(run.speed, `${speed} m/s strokes, pressing ${press} m`).toBeGreaterThan(speed * 0.8);
          expect(run.speed, `${speed} m/s strokes, pressing ${press} m`).toBeLessThan(speed * 1.2);
        }
      }
    });
  }

  it('is the same with the hands squeezed shut, which grips nobody to the ground they run on', () => {
    expect(sprint(ADULT, { speed: 4 }, { squeeze: true }).speed).toBeCloseTo(sprint(ADULT, { speed: 4 }).speed, 6);
  });

  it('is heard as hands, not as forty landings a second', () => {
    const { events } = sprint(ADULT, { speed: 4 });
    const count = (type: string) => events.filter((e) => e.type === type).length;
    expect(count('land')).toBeLessThan(3);
    // Two hands, a stroke each about twice a second.
    expect(count('handTap')).toBeGreaterThan(18);
    expect(count('handTap')).toBeLessThan(42);
  });

  it('keeps its speed when an arm coming round brushes the ground, and loses it to one dug in', () => {
    const after = (down: number): number => {
      const { player, intent, go } = place(ADULT);
      go(0.5);
      player.velocity.z = 5;
      let y = 0.12;
      let z = -0.3;
      // Forward past the body at 4 m/s, `down` m/s into the ground for the first tenth of a second.
      go(0.15, (t) => {
        z += 4 * DT;
        if (t < 0.1) y -= down * DT;
        const hand = intent.hands![1]!;
        hand.pos.y = y;
        hand.pos.z = z;
      });
      return player.velocity.z;
    };
    expect(after(1)).toBeGreaterThan(2.5);
    expect(after(5)).toBeLessThan(0.5);
  });

  it('builds up over a few strokes on ice, and coasts when the hands stop', () => {
    const { player, intent, go } = place(ADULT, vec3(), ICE);
    const speeds: number[] = [];
    go(2, (t) => {
      runningArms(intent, ADULT, { speed: 5 }, t);
      speeds.push(player.velocity.z);
    });
    const at = (seconds: number): number => speeds[Math.round(seconds * 60)]!;
    expect(at(0.2)).toBeLessThan(2.5);
    expect(at(1.5)).toBeGreaterThan(4);
    // On dirt the first stroke is already at full speed.
    const dirt = place(ADULT);
    dirt.go(0.2, (t) => runningArms(dirt.intent, ADULT, { speed: 5 }, t));
    expect(dirt.player.velocity.z).toBeGreaterThan(4);
    // Hands off: ice lets a body slide for metres.
    hands(intent, 0.35, 0.25);
    const from = player.position.z;
    go(1);
    expect(player.position.z - from).toBeGreaterThan(1.5);
  });
});

describe('leaping off the arms', () => {
  it('is as high as the hands are fast', () => {
    const heights = [2, 4, 6].map((v) => slap(v).up);
    expect(heights[0]).toBeGreaterThan(0.4);
    expect(heights[1]).toBeGreaterThan(1);
    expect(heights[2]).toBeGreaterThan(2);
    expect(heights[2]).toBeLessThan(3);
  });

  it('goes a long way with the hands pulled back as they push', () => {
    expect(slap(6, 6).far).toBeGreaterThan(5);
  });

  it('is not what landing on the hands does', () => {
    const { player, intent, go } = place(ADULT, vec3(0, 6, 0));
    hands(intent, -0.05, 0.25);
    let lowest = 9;
    let bounce = 0;
    go(3, () => {
      if (player.position.y < 0.2) hands(intent, Math.min(0.3, intent.hands![0].pos.y + 0.03), 0.25);
      lowest = Math.min(lowest, player.position.y);
      if (lowest < 0.1) bounce = Math.max(bounce, player.position.y);
    });
    expect(lowest).toBeLessThan(0.05);
    expect(bounce).toBeLessThan(0.15);
  });
});

describe('walls and hands', () => {
  /** Up the wall hand over hand for 3 s, 0.5 m pulls at 4 m/s. */
  function climb(wall: Partial<SurfaceProps>, grip: 0 | 1): number {
    const { player, intent, go } = place(ADULT, vec3(0, 0, 1.62), {}, wall);
    go(0.3);
    let top = 0;
    go(3, (t) => {
      for (const [i, hand] of intent.hands!.entries()) {
        const u = (t / 0.25 + i * 0.5) % 1;
        const on = u < 0.55;
        hand.pos.y = on ? 1.1 - (u / 0.55) * 0.55 : 0.55 + ((u - 0.55) / 0.45) * 0.55;
        hand.pos.z = on ? 0.4 : 0.25;
        hand.grip = on ? grip : 0;
      }
      top = Math.max(top, player.position.y);
    });
    return top;
  }

  it('climbs with open hands, and no better with shut ones; a smooth one not at all', () => {
    expect(climb({}, 0)).toBeGreaterThan(5);
    expect(climb({}, 1)).toBe(climb({}, 0));
    expect(climb(SMOOTH, 0)).toBeLessThan(0.05);
    expect(climb(SMOOTH, 1)).toBeLessThan(0.05);
  });

  it('climbs whatever arc an arm makes, slow or quick, as long as it presses', () => {
    for (const speed of [1.2, 2.5, 4]) {
      for (const [press, arc] of [[0.03, 0], [0.08, 0.04], [0.12, 0.06], [0.12, 0.1], [0.2, 0.08]] as const) {
        const { player, intent, go } = place(ADULT, vec3(0, 0, 1.6), {}, {});
        const down = 0.5 / speed;
        const lap = down * 1.77;
        go(3, (t) => {
          for (const [i, hand] of intent.hands!.entries()) {
            const u = (t / lap + i * 0.5) % 1;
            const k = u < down / lap ? (u * lap) / down : (u - down / lap) / (1 - down / lap);
            const pulling = u < down / lap;
            hand.pos.y = pulling ? 1.05 - 0.5 * k : 0.55 + 0.5 * k;
            hand.pos.z = 0.4 + press - (pulling ? arc * 4 * (k - 0.5) ** 2 : arc + 0.15 * Math.sin(Math.PI * k));
          }
        });
        expect(player.position.y, `${speed} m/s, press ${press}, arc ${arc}`).toBeGreaterThan(speed * 3 * 0.7);
        expect(player.position.y, `${speed} m/s, press ${press}, arc ${arc}`).toBeLessThan(speed * 3 * 1.3);
      }
    }
  });

  it('sticks to nobody: a hand that only touches holds nothing up, and one that stops pressing drops them', () => {
    const { player, intent, go } = place(ADULT, vec3(0, 5, 1.6), {}, {});
    let z = 0.3;
    // Laid on and pressed 5 cm in: held.
    go(0.1, () => hands(intent, 0.9, (z = Math.min(0.45, z + 2 * DT))));
    go(1);
    const held = player.position.y;
    expect(held).toBeGreaterThan(4.6);
    // 3 cm short of the face again, still beside it, and nothing draws the body in after it.
    go(0.5, () => hands(intent, 0.9, (z = Math.max(0.37, z - 0.5 * DT))));
    expect(player.position.y).toBeLessThan(held - 0.5);
    expect(player.position.z).toBeLessThan(1.605);
  });

  it('is not reached by a hand that stops 3 cm short of it', () => {
    const { player, intent, go } = place(ADULT, vec3(0, 5, 1.6), {}, {});
    let z = 0.2;
    let held = false;
    go(0.3, () => {
      hands(intent, 0.9, (z = Math.min(0.37, z + 3 * DT)));
      held ||= player.hands[0].anchored;
    });
    expect(held).toBe(false);
  });

  it('catches somebody falling past it who presses a hand to it, even one still going down', () => {
    const { player, intent, go } = place(ADULT, vec3(0, 12, 1.6), {}, {});
    hands(intent, 1, 0.2);
    go(0.5);
    expect(player.velocity.y).toBeLessThan(-5);
    let y = 1;
    let z = 0.2;
    go(0.2, () => hands(intent, (y -= 3 * DT), (z = Math.min(0.45, z + 2 * DT))));
    expect(player.velocity.y).toBeGreaterThan(0);
  });

  it('takes a climber over the top and onto it', () => {
    const { player, intent, go } = place(ADULT, vec3(0, 17, 1.6), {}, {});
    let there = 0;
    // Hand over hand; once the top is under the shoulders, palms down on it and pull it back.
    go(3, (t) => {
      if (there || (player.grounded && player.position.y > 19.9)) {
        there ||= player.position.z;
        hands(intent, 0.5, 0.2);
        return;
      }
      const over = player.position.y > 19.4;
      for (const [i, hand] of intent.hands!.entries()) {
        const u = (t / 0.4 + i * 0.5) % 1;
        const pulling = u < 0.55;
        const k = pulling ? u / 0.55 : (u - 0.55) / 0.45;
        if (over) {
          hand.pos.y = Math.max(-0.05, Math.min(0.7, 19.95 - player.position.y + (pulling ? 0 : 0.2 * Math.sin(Math.PI * k))));
          hand.pos.z = pulling ? 0.6 - 0.6 * k : 0.6 * k;
        } else {
          hand.pos.y = pulling ? 1.05 - 0.5 * k : 0.55 + 0.5 * k;
          hand.pos.z = pulling ? 0.45 : 0.45 - 0.2 * Math.sin(Math.PI * k);
        }
      }
    });
    expect(player.position.y).toBeGreaterThan(19.9);
    expect(there).toBeGreaterThan(1.6);
  });

  it('falls past a smooth wall as fast with both hands on it as with none', () => {
    const fall = (z: number): number => {
      const { player, intent, go } = place(ADULT, vec3(0, 12, 1.62), {}, SMOOTH);
      hands(intent, 0.6, z);
      let t = 0;
      while (player.position.y > 0.05 && t++ < 300) go(DT);
      return t;
    };
    expect(fall(0.42)).toBeLessThanOrEqual(fall(0.1) + 2);
  });

  it('shoves off any wall at the speed of the arms', () => {
    for (const wall of [{}, SMOOTH]) {
      const { player, intent, go } = place(ADULT, vec3(0, 0, 1.55), {}, wall);
      go(0.3);
      let fastest = 0;
      go(0.5, (t) => {
        hands(intent, 0.6, t < 0.09 ? 0.25 + 5 * t : Math.max(0.2, 0.7 - 3 * (t - 0.09)));
        fastest = Math.max(fastest, -player.velocity.z);
      });
      expect(fastest).toBeGreaterThan(4);
      expect(fastest).toBeLessThan(6);
    }
  });
});

describe('what a palm does not do', () => {
  /** Kneeling with the right palm on the ground beside them, for as long as `pose` keeps it there. */
  function propped(options: Parameters<typeof place> = [ADULT]) {
    const set = place(...options);
    const hand = set.intent.hands![1]!;
    hand.pos.y = 0.1;
    set.go(0.2);
    for (let i = 0; i < 3; i++) {
      hand.pos.y -= 0.03;
      set.go(DT);
    }
    set.go(0.2); // and still, so that nothing is left of the push that put it there
    expect(set.player.hands[1]).toMatchObject({ anchored: true, climbs: false });
    return { ...set, hand };
  }

  it('saves nothing up while a wall is in the way', () => {
    // Pulling themselves into a wall for half a second, and then there is no wall.
    const { player, hand, go } = propped([ADULT, vec3(0, 0, 1.6), {}, {}]);
    const held = place(ADULT);
    go(0.5, () => (hand.pos.z -= 1 * DT));
    expect(player.position.z).toBeLessThan(1.7);
    held.player.position.z = player.position.z;
    Object.assign(held.player.hands[1], JSON.parse(JSON.stringify(player.hands[1])), { drag: Infinity });
    held.player.hands[1].tracked = true;
    held.intent.hands![1]!.pos = { ...hand.pos };
    held.intent.hands![0]!.pos = vec3(-0.18, 0.35, 0.25);
    held.go(DT);
    expect(held.player.hands[1].anchored).toBe(true);
    expect(Math.abs(held.player.velocity.z)).toBeLessThan(0.5);
  });

  it('is not thrown by a pose that jumps', () => {
    // Half a metre in a tick, along the ground or into it: a controller back from being lost.
    for (const [dy, dz] of [[0, -0.5], [-0.5, 0]] as const) {
      const { player, hand, go } = propped();
      hand.pos.y += dy;
      hand.pos.z += dz;
      const from = player.position.y;
      let highest = 0;
      go(0.2, () => (highest = Math.max(highest, player.position.y)));
      expect(Math.abs(player.position.z)).toBeLessThan(0.02);
      expect(highest - from).toBeLessThan(0.02);
    }
  });

  it('moves nobody who is frozen, and half as far as it did somebody in a snare', () => {
    const distance = (effect: Partial<PlayerState['gadgets']>): number => {
      const { player, intent, go } = place(ADULT);
      go(1.5, (t) => {
        Object.assign(player.gadgets, effect);
        runningArms(intent, ADULT, { speed: 4 }, t);
      });
      return player.position.z;
    };
    const { player, hand, go } = propped();
    player.gadgets.frozen = 1; // caught with a hand already down
    go(0.3, () => (hand.pos.z -= 2 * DT));
    expect(Math.abs(player.position.z)).toBeLessThan(0.02);
    const free = distance({});
    expect(free).toBeGreaterThan(5);
    expect(Math.abs(distance({ frozen: 1 }))).toBeLessThan(0.05);
    const snared = distance({ snared: 1, snareSlow: 0.5 });
    expect(snared).toBeGreaterThan(free * 0.3);
    expect(snared).toBeLessThan(free * 0.7);
  });

  it('is let go at no more than a leap, however fast the hand', () => {
    const { player, hand, go } = propped();
    let fastest = 0;
    go(0.25, (t) => {
      // 11 m/s back, just under a pose jump, and off the ground at the end of it.
      if (t < 0.12) hand.pos.z -= 11 * DT;
      else hand.pos.y += 5 * DT;
      if (!player.hands[1].anchored) fastest = Math.max(fastest, Math.hypot(player.velocity.x, player.velocity.y, player.velocity.z));
    });
    expect(fastest).toBeGreaterThan(7);
    expect(fastest).toBeLessThanOrEqual(player.config.maxThrow + 1e-6);
  });
});

describe('thin things', () => {
  /** A plank 6 cm thick and 3 m up, over the floor. */
  function plank(at: Vec3, flags = SurfaceFlags.Climbable) {
    const set = place(ADULT, at);
    const boxes = [
      { kind: 'box' as const, id: 0, center: vec3(0, -2, 0), half: vec3(200, 2, 200), yaw: 0, surface: { ...DEFAULT_SURFACE } },
      { kind: 'box' as const, id: 1, center: vec3(0, 2.97, 1), half: vec3(2, 0.03, 0.8), yaw: 0, surface: { ...DEFAULT_SURFACE, flags } },
    ];
    const events = new SimEventQueue();
    const ctx: LocomotionContext = { world: new PhysicsWorld(boxes), events, tick: 0, killPlaneY: -50 };
    const step = (): void => {
      ctx.tick++;
      stepPlayer(set.player, set.intent, ctx, DT);
    };
    return { player: set.player, intent: set.intent, step };
  }

  it('stop a slap that would have gone through them in a tick', () => {
    const { player, intent, step } = plank(vec3(0, 3.4, -0.4));
    hands(intent, -0.31, 0.65);
    step();
    player.velocity.y = 0;
    // 0.16 m down in one tick: from over the plank to under it.
    hands(intent, -0.47, 0.65);
    step();
    expect(player.hands[0]).toMatchObject({ anchored: true, climbs: false });
    expect(player.hands[0].normal.y).toBeGreaterThan(0.9);
    expect(player.velocity.y).toBeGreaterThan(5);
  });

  it('let a hand up through a ledge that is only there from above', () => {
    for (const [flags, blocks] of [[SurfaceFlags.Climbable, true], [SurfaceFlags.OneWay, false]] as const) {
      const { player, intent, step } = plank(vec3(0, 2.2, -0.4), flags);
      let touched = false;
      for (let y = 0.55; y < 1; y += 0.07) {
        hands(intent, y, 0.65);
        step();
        player.velocity.y = 0;
        player.position.y = 2.2;
        touched ||= player.hands[0].anchored;
      }
      expect(touched, `flags ${flags}`).toBe(blocks);
    }
  });
});

/** Kept beside the rest because it is what the rest is for: nothing here needs the player to stand up straight. */
describe('the height everybody is given', () => {
  it('leaves nobody out of reach of the ground, or with it over their elbows', () => {
    for (const who of PEOPLE) {
      const eyes = standing(who).headHeight;
      const reach = who.toShoulder + who.arm;
      expect(reach - eyes, who.name).toBeGreaterThan(0.02);
      // An arm with nowhere to go but bent double pushes from the elbow.
      expect((eyes - who.toShoulder) / who.arm, who.name).toBeGreaterThan(0.5);
    }
  });

  it('makes nobody taller than they are high', () => {
    const at = (state: PlayerState): number => state.height;
    const { player, go } = place(ADULT);
    go(0.1);
    expect(at(player)).toBeLessThan(1);
    expect(at(player)).toBeGreaterThan(0.8);
  });
});
