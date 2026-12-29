import type { FeelProfile } from '../player/config.js';
import { clampFeelProfile } from '../player/config.js';

export type Rarity = 'free' | 'common' | 'rare' | 'epic' | 'legendary';
export type UnlockKind = 'free' | 'purchase' | 'achievement' | 'season' | 'event' | 'moderator' | 'founder' | 'crate' | 'shop' | 'pass';

/** Purely visual description — the renderer builds a stylised low-poly body from these. */
export interface AnimalVisual {
  /** Hex colours; the art direction is flat-shaded with two accents per animal. */
  body: number;
  accent: number;
  belly: number;
  /** Overall scale multiplier. Hitboxes are NOT affected — fairness. */
  scale: number;
  ears: 'tall' | 'round' | 'pointed' | 'none' | 'fin';
  tail: 'thick' | 'bushy' | 'thin' | 'stub' | 'fin';
  snout: 'short' | 'long' | 'flat' | 'beak';
  /**
   * Body plan. Decides how the renderer articulates the skeleton — where the knees bend, how far
   * the torso leans, how the tail is carried.
   *
   * It exists because a kangaroo is not a standing capsule with ears on it: what makes one
   * readable at forty metres is the Z-folded leg and the counterweight tail, and those cannot be
   * expressed by colours and an ear shape.
   *
   * **Required, and `quadruped` is in the union, because being optional made the two renderers
   * disagree in silence.** `Avatar.ts` fell back to `upright` and `tools/blender/characters.py`
   * fell back to `quadruped`, so the wolf, the fox and the tiger — the only three that omitted
   * it — walked on four legs when their `.glb` loaded and stood up on two when it did not.
   * Measured on the shipped art: `wolf.glb` at HEAD carries `frontpaw.L/R`+`backpaw.L/R` and no
   * arms. Neither default was wrong on its own; having two of them was.
   *
   * Purely visual, like everything else in `AnimalVisual`. A body plan changes no hitbox, no
   * reach and no movement constant.
   */
  build: 'hopper' | 'upright' | 'waddler' | 'quadruped';
  /**
   * What a two-legged body carries in front: `arms`, or a penguin's `flippers`.
   *
   * Explicit because it used to be a side effect of `build: 'waddler'`, which handed the bear and
   * the panda a penguin's flippers. Read by `tools/blender/characters.py`; absent means `arms`.
   */
  forelimbs?: 'arms' | 'flippers';
  /** Optional trailing particle effect id. */
  trail?: string;
}

export interface AnimalAudio {
  jump: string;
  land: string;
  voice: string;
  emote: string;
}

/**
 * Optional authored model. Purely visual: hitboxes, reach and movement come from
 * `MovementConfig`, never from the mesh — so an art pack can never change balance.
 */
export interface AnimalModelRef {
  url: string;
  scale?: number;
  offsetY?: number;
  sockets?: Record<string, string>;
  /** Attribution line required by the asset's licence, shown in the credits screen. */
  credit?: string;
}

export interface AnimalDef {
  id: string;
  name: string;
  description: string;
  rarity: Rarity;
  unlock: UnlockKind;
  /**
   * Kept at 0 for every animal: the whole roster is free.
   *
   * The field survives because the renderer, the credits screen and the save format all read
   * `AnimalDef`, and removing a field from a shipped save shape is a migration nobody needs. It
   * is validated to stay 0 — see `validateCatalog`.
   */
  priceCents: number;
  visual: AnimalVisual;
  audio: AnimalAudio;
  /**
   * Bounded feel modifiers (±3 %). Present so animals *feel* different, clamped so they can
   * never be an advantage worth paying for. Enforced by `clampFeelProfile` at load.
   */
  feel: FeelProfile;
  emotes: string[];
  /** When present the client renders this model; otherwise it builds the animal procedurally. */
  model?: AnimalModelRef;
  /** Set when the animal is tied to a season or event. */
  seasonId?: string;
  eventId?: string;
}

const registry = new Map<string, AnimalDef>();

/** Load animal definitions. Data may come from this file, a CDN JSON, or a future editor. */
export function registerAnimals(defs: AnimalDef[]): void {
  for (const def of defs) {
    registry.set(def.id, { ...def, feel: clampFeelProfile(def.feel) });
  }
}

export function getAnimal(id: string): AnimalDef | undefined {
  return registry.get(id);
}

export function requireAnimal(id: string): AnimalDef {
  const def = registry.get(id);
  if (!def) throw new Error(`Unknown animal: ${id}`);
  return def;
}

export function listAnimals(): AnimalDef[] {
  return [...registry.values()];
}

export function freeAnimals(): AnimalDef[] {
  return listAnimals().filter((a) => a.unlock === 'free');
}

/** Launch roster. Adding an animal is a data change — no gameplay code is touched. */
/**
 * Every animal's body is a Meshy AI text-to-3D sculpt (`assets/meshy/animals/`, prompts and task ids
 * in `assets/meshy/provenance.json`), rigged, painted and animated onto its body plan's skeleton by
 * `tools/blender/characters.py`. Meshy's free tier licenses its output under CC BY 4.0, so the
 * sculpts are credited — here and on the credits screen (`content/credits.ts`). The prefix is what
 * the model tests select generated animals by.
 */
const SCULPTED = 'Generated by tools/blender from a Meshy AI sculpt (CC BY 4.0, see credits)';

export const LAUNCH_ANIMALS: AnimalDef[] = [
  {
    id: 'kangaroo',
    name: 'Kangaroo',
    description: 'The original. Big hops, strong tail balance, endlessly springy.',
    rarity: 'free',
    unlock: 'free',
    priceCents: 0,
    visual: { body: 0xa8714a, accent: 0x6b4028, belly: 0xd2c0a6, scale: 1, ears: 'tall', tail: 'thick', snout: 'long', build: 'hopper' },
    audio: { jump: 'roo_jump', land: 'roo_land', voice: 'roo_voice', emote: 'roo_emote' },
    feel: { tailBalance: 0.03 },
    model: { url: '/models/kangaroo.glb', scale: 1, offsetY: 0, credit: SCULPTED },
    emotes: ['wave', 'dance', 'taunt', 'sit'],
  },
];

registerAnimals(LAUNCH_ANIMALS);
