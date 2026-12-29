/**
 * Attribution registry.
 *
 * Some licences we can ship under (CC-BY, and most asset-store EULAs) require the work to be
 * credited in the product. That is a shipping requirement, not paperwork: a build that serves a
 * CC-BY model without naming its author is not licensed to be sold. So attribution lives in
 * data next to the asset reference, and the credits screen is generated from it — there is no
 * hand-maintained list to fall out of date when a pack is swapped.
 *
 * `assets/packs.json` is the source of truth for downloaded packs; `scripts/fetch-assets.mjs`
 * regenerates `ASSET_PACK_CREDITS` from it so the two can never disagree.
 */

export type LicenceId = 'CC0-1.0' | 'CC-BY-4.0' | 'CC-BY-3.0' | 'MIT' | 'Apache-2.0' | 'OFL-1.1' | 'Public domain' | 'proprietary';

export interface Credit {
  /** What is being credited — a pack name, a library, a single model. */
  work: string;
  /** Who made it. Required for every licence that is not CC0. */
  author: string;
  licence: LicenceId;
  /** Where the original lives, so a claim can be checked. */
  sourceUrl?: string;
  /** Free-form note, e.g. "model CC0, rigging CC-BY 4.0". */
  note?: string;
}

/** True when the licence obliges us to name the author in the shipped product. */
export function requiresAttribution(licence: LicenceId): boolean {
  return licence !== 'CC0-1.0' && licence !== 'Public domain';
}

const credits: Credit[] = [];

export function registerCredits(entries: readonly Credit[]): void {
  for (const entry of entries) {
    if (requiresAttribution(entry.licence) && !entry.author.trim()) {
      throw new Error(`Credit for "${entry.work}" is under ${entry.licence} but names no author`);
    }
    if (credits.some((c) => c.work === entry.work && c.author === entry.author)) continue;
    credits.push(entry);
  }
}

export function listCredits(): Credit[] {
  return [...credits].sort((a, b) => a.work.localeCompare(b.work));
}

/** Credits that a licence legally requires us to show. Used by the compliance test. */
export function mandatoryCredits(): Credit[] {
  return listCredits().filter((c) => requiresAttribution(c.licence));
}

export function clearCredits(): void {
  credits.length = 0;
}

/** Runtime dependencies that ship inside the client bundle. */
export const ENGINE_CREDITS: readonly Credit[] = [
  { work: 'three.js', author: 'three.js authors', licence: 'MIT', sourceUrl: 'https://github.com/mrdoob/three.js' },
];

/**
 * Art packs installed by `npm run assets:fetch`.
 *
 * Regenerated from `assets/packs.json`; edit that file, not this list. The entries stay here
 * even when the files are not installed, because the credits screen must describe the build
 * that ships, and a pack is either in the manifest for a release or it is not.
 */
export const ASSET_PACK_CREDITS: readonly Credit[] = [
  {
    work: 'Fox (glTF sample asset)',
    author: 'PixelMannen; rigging & animation by tomkranis; glTF conversion by @AsoboStudio and @scurest',
    licence: 'CC-BY-4.0',
    sourceUrl: 'https://github.com/KhronosGroup/glTF-Sample-Assets/tree/main/Models/Fox',
    note: 'Model is CC0-1.0; the rigging, animation and glTF conversion are CC-BY-4.0, so the pack as shipped requires attribution.',
  },
  // CC0 imposes no attribution obligation. These are credited anyway: the packs exist because
  // their authors chose to give the work away, and a credits screen that lists only what we are
  // legally forced to list is a worse credits screen.
  {
    work: 'Ultimate Animated Animals',
    author: 'Quaternius',
    licence: 'CC0-1.0',
    sourceUrl: 'https://quaternius.com/packs/ultimateanimatedanimals.html',
  },
  {
    work: 'Universal Animation Library',
    author: 'Quaternius',
    licence: 'CC0-1.0',
    sourceUrl: 'https://quaternius.com/packs/universalanimationlibrary.html',
  },
  {
    work: 'Stylised Nature / Jungle kit',
    author: 'Quaternius',
    licence: 'CC0-1.0',
    sourceUrl: 'https://quaternius.com/',
  },
  {
    work: 'Nature Kit',
    author: 'Kenney',
    licence: 'CC0-1.0',
    sourceUrl: 'https://kenney.nl/assets/nature-kit',
  },
  {
    work: 'Impact Sounds',
    author: 'Kenney',
    licence: 'CC0-1.0',
    sourceUrl: 'https://kenney.nl/assets/impact-sounds',
  },
];

/**
 * Files committed to `packages/client/public/` from outside sources — shipped in every build,
 * unlike the packs above. Each one's licence was read at its source before it went in.
 */
export const BUNDLED_ASSET_CREDITS: readonly Credit[] = [
  { work: 'Overpass — every word in the game', author: 'The Overpass Project Authors', licence: 'OFL-1.1', sourceUrl: 'https://github.com/RedHatOfficial/Overpass' },
  { work: 'Dead Tree Trunk — fallen logs', author: 'Rob Tuytel (Poly Haven)', licence: 'CC0-1.0', sourceUrl: 'https://polyhaven.com/a/dead_tree_trunk' },
  { work: 'Brown Planks 03 (brown_planks_03) — boards', author: 'Rob Tuytel (Poly Haven)', licence: 'CC0-1.0', sourceUrl: 'https://polyhaven.com/a/brown_planks_03' },
  { work: 'Wood Planks Grey (wood_planks_grey) — boards', author: 'Rob Tuytel (Poly Haven)', licence: 'CC0-1.0', sourceUrl: 'https://polyhaven.com/a/wood_planks_grey' },
  { work: 'Corrugated Iron 03 (corrugated_iron_03) — iron', author: 'Charlotte Baglioni (Poly Haven)', licence: 'CC0-1.0', sourceUrl: 'https://polyhaven.com/a/corrugated_iron_03' },
  { work: 'Rusty Metal Sheet (rusty_metal_sheet) — iron', author: 'Amal Kumar (Poly Haven)', licence: 'CC0-1.0', sourceUrl: 'https://polyhaven.com/a/rusty_metal_sheet' },
  { work: 'Aerial Ground Rock (aerial_ground_rock) — the horizon', author: 'Rob Tuytel (Poly Haven)', licence: 'CC0-1.0', sourceUrl: 'https://polyhaven.com/a/aerial_ground_rock' },
  { work: 'Aerial Grass Rock (aerial_grass_rock) — the horizon', author: 'Rob Tuytel (Poly Haven)', licence: 'CC0-1.0', sourceUrl: 'https://polyhaven.com/a/aerial_grass_rock' },
  { work: 'Island Tree 02 (island_tree_02) — the horizon', author: 'Rob Tuytel, Rico Cilliers (Poly Haven)', licence: 'CC0-1.0', sourceUrl: 'https://polyhaven.com/a/island_tree_02' },
  { work: 'Searsia Lucida (searsia_lucida) — the horizon', author: 'James Ray Cock, Jenelle van Heerden (Poly Haven)', licence: 'CC0-1.0', sourceUrl: 'https://polyhaven.com/a/searsia_lucida' },
  { work: 'Pachira Aquatica 01 (pachira_aquatica_01) — the horizon', author: 'Rob Tuytel, Rico Cilliers (Poly Haven)', licence: 'CC0-1.0', sourceUrl: 'https://polyhaven.com/a/pachira_aquatica_01' },
  { work: 'Shrub 04 (shrub_04) — the horizon', author: 'Rico Cilliers (Poly Haven)', licence: 'CC0-1.0', sourceUrl: 'https://polyhaven.com/a/shrub_04' },
  { work: '3DEP elevation — the shape of the mountains on the horizon', author: 'U.S. Geological Survey', licence: 'Public domain', sourceUrl: 'https://www.usgs.gov/3d-elevation-program' },
  { work: 'Marble Cliff 03 — cliffs, walls and caves', author: 'Amal Kumar (Poly Haven)', licence: 'CC0-1.0', sourceUrl: 'https://polyhaven.com/a/marble_cliff_03' },
  { work: 'Rock Face 03 — cliffs, walls and caves', author: 'Dario Barresi, Rico Cilliers (Poly Haven)', licence: 'CC0-1.0', sourceUrl: 'https://polyhaven.com/a/rock_face_03' },
  { work: 'Cliff Side — cliffs, walls and caves', author: 'James Ray Cock, Dario Barresi, Jenelle van Heerden (Poly Haven)', licence: 'CC0-1.0', sourceUrl: 'https://polyhaven.com/a/cliff_side' },
  { work: 'Rock Face — cliffs, walls and caves', author: 'Greg Zaal, Dario Barresi (Poly Haven)', licence: 'CC0-1.0', sourceUrl: 'https://polyhaven.com/a/rock_face' },
  { work: 'Dark Rock 02 — cliffs, walls and caves', author: 'Amal Kumar (Poly Haven)', licence: 'CC0-1.0', sourceUrl: 'https://polyhaven.com/a/dark_rock_02' },
  { work: 'Dark Rock — cliffs, walls and caves', author: 'Amal Kumar (Poly Haven)', licence: 'CC0-1.0', sourceUrl: 'https://polyhaven.com/a/dark_rock' },
  { work: 'rock_moss_set_01 — boulders and what grows on them', author: 'Kless Gyzen (Poly Haven)', licence: 'CC0-1.0', sourceUrl: 'https://polyhaven.com/a/rock_moss_set_01' },
  { work: 'rock_moss_set_02 — boulders and what grows on them', author: 'Kless Gyzen (Poly Haven)', licence: 'CC0-1.0', sourceUrl: 'https://polyhaven.com/a/rock_moss_set_02' },
  { work: 'boulder_01 — boulders and what grows on them', author: 'Rico Cilliers (Poly Haven)', licence: 'CC0-1.0', sourceUrl: 'https://polyhaven.com/a/boulder_01' },
  { work: 'moon_rock_03 — boulders and what grows on them', author: 'Greg Zaal, Rico Cilliers, Jenelle van Heerden (Poly Haven)', licence: 'CC0-1.0', sourceUrl: 'https://polyhaven.com/a/moon_rock_03' },
  { work: 'moon_rock_02 — boulders and what grows on them', author: 'Rico Cilliers, Greg Zaal, Jenelle van Heerden (Poly Haven)', licence: 'CC0-1.0', sourceUrl: 'https://polyhaven.com/a/moon_rock_02' },
  { work: 'namaqualand_boulder_04 — boulders and what grows on them', author: 'Jenelle van Heerden (Poly Haven)', licence: 'CC0-1.0', sourceUrl: 'https://polyhaven.com/a/namaqualand_boulder_04' },
  { work: 'namaqualand_boulder_03 — boulders and what grows on them', author: 'Jenelle van Heerden, Dario Barresi (Poly Haven)', licence: 'CC0-1.0', sourceUrl: 'https://polyhaven.com/a/namaqualand_boulder_03' },
  { work: 'namaqualand_boulder_06 — boulders and what grows on them', author: 'Greg Zaal, Jenelle van Heerden (Poly Haven)', licence: 'CC0-1.0', sourceUrl: 'https://polyhaven.com/a/namaqualand_boulder_06' },
  { work: 'rock_pitted_mossy — boulders and what grows on them', author: 'Dimitrios Savva, Rico Cilliers (Poly Haven)', licence: 'CC0-1.0', sourceUrl: 'https://polyhaven.com/a/rock_pitted_mossy' },
  { work: 'Moss001 — boulders and what grows on them', author: 'ambientCG', licence: 'CC0-1.0', sourceUrl: 'https://ambientcg.com/view?id=Moss001' },
  { work: 'Snow006 — boulders and what grows on them', author: 'ambientCG', licence: 'CC0-1.0', sourceUrl: 'https://ambientcg.com/view?id=Snow006' },
  { work: 'red_laterite_soil_stones — boulders and what grows on them', author: 'Amal Kumar (Poly Haven)', licence: 'CC0-1.0', sourceUrl: 'https://polyhaven.com/a/red_laterite_soil_stones' },
  { work: 'Cash Register 01 — the opal shop', author: 'Joe Seabuhr (Poly Haven)', licence: 'CC0-1.0', sourceUrl: 'https://polyhaven.com/a/CashRegister_01' },
  { work: 'Brass Goblets — the opal shop', author: 'Tina (Poly Haven)', licence: 'CC0-1.0', sourceUrl: 'https://polyhaven.com/a/brass_goblets' },
  { work: 'Fishermans Hat — the opal shop', author: 'PierreB3D (Poly Haven)', licence: 'CC0-1.0', sourceUrl: 'https://polyhaven.com/a/fishermans_hat' },
  { work: 'Hanging Industrial Lamp — the opal shop', author: 'Kuutti Siitonen (Poly Haven)', licence: 'CC0-1.0', sourceUrl: 'https://polyhaven.com/a/hanging_industrial_lamp' },
  { work: 'Mantel Clock 01 — the opal shop', author: 'Yann Kervran, Rico Cilliers (Poly Haven)', licence: 'CC0-1.0', sourceUrl: 'https://polyhaven.com/a/mantel_clock_01' },
  { work: 'Painted Wooden Cabinet — the opal shop', author: 'Kirill Sannikov (Poly Haven)', licence: 'CC0-1.0', sourceUrl: 'https://polyhaven.com/a/painted_wooden_cabinet' },
  { work: 'Standing Chalkboard 01 — the opal shop', author: 'ParzivalCG (Poly Haven)', licence: 'CC0-1.0', sourceUrl: 'https://polyhaven.com/a/standing_chalkboard_01' },
  { work: 'Vintage Suitcase — the opal shop', author: 'Maximilian Schuster (Poly Haven)', licence: 'CC0-1.0', sourceUrl: 'https://polyhaven.com/a/vintage_suitcase' },
  { work: 'Wicker Basket 01 — the opal shop', author: 'Kuutti Siitonen (Poly Haven)', licence: 'CC0-1.0', sourceUrl: 'https://polyhaven.com/a/wicker_basket_01' },
  { work: 'Wine Barrel 01 — the opal shop', author: 'James Ray Cock (Poly Haven)', licence: 'CC0-1.0', sourceUrl: 'https://polyhaven.com/a/wine_barrel_01' },
  { work: 'Wooden Bookshelf Worn — the opal shop', author: 'Ulan Cabanilla (Poly Haven)', licence: 'CC0-1.0', sourceUrl: 'https://polyhaven.com/a/wooden_bookshelf_worn' },
  { work: 'Wooden Lantern 01 — the opal shop', author: 'James Ray Cock (Poly Haven)', licence: 'CC0-1.0', sourceUrl: 'https://polyhaven.com/a/wooden_lantern_01' },
  { work: 'Wooden Table 02 — the opal shop', author: 'Serhii Khromov (Poly Haven)', licence: 'CC0-1.0', sourceUrl: 'https://polyhaven.com/a/wooden_table_02' },
  { work: 'Blue Painted Planks — the opal shop', author: 'Rob Tuytel (Poly Haven)', licence: 'CC0-1.0', sourceUrl: 'https://polyhaven.com/a/blue_painted_planks' },
  { work: 'Wood Floor Worn — the opal shop', author: 'Dimitrios Savva (Poly Haven)', licence: 'CC0-1.0', sourceUrl: 'https://polyhaven.com/a/wood_floor_worn' },
  { work: 'Dark Wooden Planks — the opal shop', author: 'Amal Kumar (Poly Haven)', licence: 'CC0-1.0', sourceUrl: 'https://polyhaven.com/a/dark_wooden_planks' },
  { work: 'Treasure Chest — the hut a crate is opened in', author: 'Rico Cilliers (Poly Haven)', licence: 'CC0-1.0', sourceUrl: 'https://polyhaven.com/a/treasure_chest' },
  { work: 'Lantern 01 — the hut a crate is opened in', author: 'Rajil Jose Macatangay (Poly Haven)', licence: 'CC0-1.0', sourceUrl: 'https://polyhaven.com/a/Lantern_01' },
  { work: 'Wine Barrel 01 — the hut a crate is opened in', author: 'James Ray Cock (Poly Haven)', licence: 'CC0-1.0', sourceUrl: 'https://polyhaven.com/a/wine_barrel_01' },
  { work: 'Wooden Crate 01 — the hut a crate is opened in', author: 'James Ray Cock (Poly Haven)', licence: 'CC0-1.0', sourceUrl: 'https://polyhaven.com/a/wooden_crate_01' },
  { work: 'Wooden Bucket 01 — the hut a crate is opened in', author: 'James Ray Cock (Poly Haven)', licence: 'CC0-1.0', sourceUrl: 'https://polyhaven.com/a/wooden_bucket_01' },
  { work: 'Wooden Axe 02 — the hut a crate is opened in', author: 'Ulan Cabanilla (Poly Haven)', licence: 'CC0-1.0', sourceUrl: 'https://polyhaven.com/a/wooden_axe_02' },
  { work: 'Wooden Stool 01 — the hut a crate is opened in', author: 'Kuutti Siitonen (Poly Haven)', licence: 'CC0-1.0', sourceUrl: 'https://polyhaven.com/a/wooden_stool_01' },
  { work: 'Dark Wooden Planks — the hut a crate is opened in', author: 'Amal Kumar (Poly Haven)', licence: 'CC0-1.0', sourceUrl: 'https://polyhaven.com/a/dark_wooden_planks' },
  { work: 'Weathered Brown Planks — the hut a crate is opened in', author: 'Dimitrios Savva, Rico Cilliers (Poly Haven)', licence: 'CC0-1.0', sourceUrl: 'https://polyhaven.com/a/weathered_brown_planks' },
  { work: 'RPG Sounds — the chest: knocks, hasp, lid, coins and lantern', author: 'Kenney (www.kenney.nl)', licence: 'CC0-1.0', sourceUrl: 'https://opengameart.org/content/50-rpg-sound-effects' },
  { work: 'Footsteps on sand and stone — landings on rock, sand and ice', author: 'Fantozzi (OpenGameArt)', licence: 'CC0-1.0', sourceUrl: 'https://opengameart.org/content/fantozzis-footsteps-grasssand-stone' },
  { work: 'Different steps on wood, stone, leaves, gravel and mud — landings on wood', author: 'OpenGameArt', licence: 'CC0-1.0', sourceUrl: 'https://opengameart.org/content/different-steps-on-wood-stone-leaves-gravel-and-mud' },
  { work: '100 CC0 metal and wood SFX — landings on metal', author: 'OpenGameArt', licence: 'CC0-1.0', sourceUrl: 'https://opengameart.org/content/100-cc0-metal-and-wood-sfx' },
  {
    work: 'Qwantani Morning (Pure Sky) — jungle sky',
    author: 'Jarod Guest (Poly Haven)',
    licence: 'CC0-1.0',
    sourceUrl: 'https://polyhaven.com/a/qwantani_morning_puresky',
  },
  {
    work: 'Autumn Field (Pure Sky) — outback sky',
    author: 'Sergej Majboroda; sky edits by Jarod Guest (Poly Haven)',
    licence: 'CC0-1.0',
    sourceUrl: 'https://polyhaven.com/a/autumn_field_puresky',
  },
  {
    work: 'Sunflowers (Pure Sky) — glacier sky',
    author: 'Sergej Majboroda; sky edits by Jarod Guest (Poly Haven)',
    licence: 'CC0-1.0',
    sourceUrl: 'https://polyhaven.com/a/sunflowers_puresky',
  },
  {
    work: 'Belfast Sunset (Pure Sky) — the sunset over every map',
    author: 'Dimitrios Savva; processing by Greg Zaal, sky edits by Jarod Guest (Poly Haven)',
    licence: 'CC0-1.0',
    sourceUrl: 'https://polyhaven.com/a/belfast_sunset_puresky',
  },
  {
    work: 'Kloppenheim 02 (Pure Sky) — the night over every map',
    author: 'Greg Zaal; sky edits by Jarod Guest (Poly Haven)',
    licence: 'CC0-1.0',
    sourceUrl: 'https://polyhaven.com/a/kloppenheim_02_puresky',
  },
  {
    work: 'Overcast Soil (Pure Sky) — the sky it rains and snows from',
    author: 'Sergej Majboroda; sky edits by Jarod Guest (Poly Haven)',
    licence: 'CC0-1.0',
    sourceUrl: 'https://polyhaven.com/a/overcast_soil_puresky',
  },
  ...(
    [
      ['Forest Leaves 03', 'jungle leaf litter', 'Dimitrios Savva, Rob Tuytel (Poly Haven)', 'https://polyhaven.com/a/forest_leaves_03'],
      ['Forest Leaves 02', 'jungle moss', 'Rob Tuytel (Poly Haven)', 'https://polyhaven.com/a/forest_leaves_02'],
      ['Jolcham Oak Bark 01', 'jungle bark', 'Charlotte Baglioni (Poly Haven)', 'https://polyhaven.com/a/jolcham_oak_bark_01'],
      ['Mud Forest', 'jungle mud', 'eye-candy.xyz (Poly Haven)', 'https://polyhaven.com/a/mud_forest'],
      ['Gravelly Sand', 'sand', 'Dario Barresi (Poly Haven)', 'https://polyhaven.com/a/gravelly_sand'],
      ['Red Mud Stones', 'red earth', 'Rob Tuytel (Poly Haven)', 'https://polyhaven.com/a/red_mud_stones'],
      ['Red Dirt Mud 01', 'red gravel', 'Rob Tuytel (Poly Haven)', 'https://polyhaven.com/a/red_dirt_mud_01'],
      ['Snow010A', 'wind-blown snow', 'Lennart Demes (ambientCG)', 'https://ambientcg.com/view?id=Snow010A'],
      ['Snow008A', 'snow crust', 'Lennart Demes (ambientCG)', 'https://ambientcg.com/view?id=Snow008A'],
    ] as const
  ).map(([work, use, author, sourceUrl]): Credit => ({ work: `${work} — ${use}`, author, licence: 'CC0-1.0', sourceUrl })),
  // Credited whatever the account's tier: Meshy licenses free-tier output under CC BY 4.0, and the
  // props shipped for weeks without this line, which is exactly the attribution that licence asks for.
  {
    work: 'Animal sculpts and environment props',
    author: 'Generated with Meshy AI',
    licence: 'CC-BY-4.0',
    sourceUrl: 'https://www.meshy.ai',
    note: 'Text-to-3D previews (prompts and task ids in assets/meshy/provenance.json), rigged, painted and animated by the game\'s own Blender pipeline.',
  },
  // Photographed surface sets, regraded to each map's palette (`public/textures/`).
  ...(
    [
      ['Rock030', 'rock'],
      ['Rock051', 'cut stone'],
      ['Bark012', 'wood'],
      ['Rock029', 'red rock'],
    ] as const
  ).map(([id, use]): Credit => ({
    work: `${id} — ${use} surface`,
    author: 'Lennart Demes (ambientCG)',
    licence: 'CC0-1.0',
    sourceUrl: `https://ambientcg.com/view?id=${id}`,
  })),
];

registerCredits(ENGINE_CREDITS);
registerCredits(ASSET_PACK_CREDITS);
registerCredits(BUNDLED_ASSET_CREDITS);
