import { DistantLand } from './DistantLand.js';
import { loadHorizon } from './Horizon.js';
import * as THREE from 'three';
import { blow } from './wind.js';
import { SURFACES, colliderBottom, heightfieldMaxX, heightfieldMaxZ, vec3 } from '@kc/core';
import type { PhysicsWorld, BoxCollider, Collider, CylinderCollider, HeightfieldCollider, LevelDef, PropInstance, SphereCollider, SurfaceMaterial } from '@kc/core';
import { terrainGeometry } from './Terrain.js';
import { bankGeometry, banksOf } from './Banks.js';
import type { Bank } from './Banks.js';
import { applyGroundOcclusion, bakeGroundOcclusion, withGroundOcclusion } from './groundOcclusion.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { bedrockGeometry, columnGeometry, dripstoneGeometry, isBedrock, isRockColumn } from './Bedrock.js';
import { boulderMaterial, boulderMeshes, boulderPlace, boulderShapes, isBoulder } from './Boulders.js';
import { BEHIND_SHAFTS } from './order.js';
import { cliffCrest, cliffGeometry, crestRise } from './Cliffs.js';
import { buildCreepers, buildScrub } from './Creepers.js';
import { crownGeometry } from './Crown.js';
import { rockFaceMaterial } from './rockFace.js';
import { CageShow } from './CageShow.js';
import { buildCageDressing, buildCageFence, isCagePost } from './Cage.js';
import { barkMaterial, buildTrees, isBough, isTrunk, leafMaterial, treeDetailFor, treeSpeciesFor } from './Trees.js';
import { PLANT_VARIANTS, bouncePadGeometry, isBouncePad, isMound, isPlantKind, moundGeometry, plantGeometry, plantMaterial, standsOnPad } from './Plants.js';
import type { PlantKind } from './Plants.js';
import { ironGeometry, ironMaterial, isIron, isIronTank } from './Iron.js';
import { isTimber, isTimberPost, timberGeometry, timberMaterial } from './Timber.js';
import { frozenFalls, icicles, isIceColumn } from './FrozenFalls.js';
import { TALL } from './rockBoxes.js';
import { HOLLOW_ATTRIBUTE } from './ice.js';
import { createSurfaceMaterial, surfaceQualityFor } from './surfaces.js';
import { layGround } from './ground.js';
import { createWaterMaterial, waterLook } from './Water.js';
import { RippleField } from './WaterSurface.js';
import type { PerformanceProfile } from '../platform/Platform.js';
import type { AssetLibrary } from './AssetLibrary.js';
import { packStill } from './pack.js';
import { plainerReady } from './plainer.js';
import { loadScan } from './scan.js';
import { candleFlames, thingMaterial, thingMeshes } from './Things.js';
import type { FarShape, Pack } from './pack.js';
import { worldOf } from './solids.js';
import { driftGeometry } from './Drifts.js';
import { findShafts, shaftMesh } from './mist.js';
import { plantGrass, type Grass } from './Grass.js';
import { biomeFor, plantUndergrowth } from './Undergrowth.js';

/**
 * Tones laid over the sculpted plants' own paint, which is a cartoon's green: beside bark and leaves
 * made of real ones, a hanging vine looked like neon tubing.
 */
/** What the sun's shafts are seen against. */
const BEHIND_LIGHT: ReadonlySet<unknown> = new Set(['terrain', 'bedrock', 'cliff']);

const PROP_TONES: Readonly<Record<string, number>> = { vine: 0xa89a6c, fern: 0xb3a676, bush: 0xb3a676 };

/** How see-through water is on the tier that draws it without a texture. */
const WATER_OPACITY = 0.72;

/**
 * Which authored model stands in for which prop kind, and how many variants it has.
 *
 * `palm` and `tree` share a model deliberately — the jungle needs two silhouettes far less than
 * it needs four different trees, and the variant picker already gives it those. `torch` has no
 * model and keeps its procedural shape, which is the point of the table: a kind missing from here
 * is not broken, it is simply still procedural.
 */
const MODEL_PROPS: Record<string, { base: string; variants: number }> = {
  rock: { base: 'rock', variants: 4 },
  boulder: { base: 'boulder-tall', variants: 2 },
  bush: { base: 'bush', variants: 4 },
  tree: { base: 'tree', variants: 4 },
  palm: { base: 'tree', variants: 4 },
  vine: { base: 'vine', variants: 3 },
  banner: { base: 'banner', variants: 2 },
};

export const MATERIAL_COLORS: Record<SurfaceMaterial, number> = {
  dirt: 0x6d5535,
  rock: 0x7b7f86,
  wood: 0x7a5230,
  foliage: 0x3f8f4a,
  water: 0x2f7fa8,
  metal: 0x9aa3ad,
  sand: 0xd8c48c,
  stone: 0x8c8f94,
  // Pale blue-white with enough blue in it to separate from snow at a distance; flat-shaded
  // low-poly ice reads as grey the moment the hue goes out of it.
  ice: 0xa8d8ea,
  snow: 0xeef4f8,
  // Iron-oxide ochre, and a darker, greyer version of it for the cliffs — close enough to read as
  // the same country, far enough apart that a wall never disappears into the ground in front of it.
  redEarth: 0xb06437,
  redRock: 0x8a5539,
};

/** Thickness of the sheet a pool's surface is drawn as, in metres. */
const POOL_SHEET = 0.02;

const PROP_TINTS = [0x3f8f4a, 0x2f7a3c, 0x57a05a, 0x76b06a];

/**
 * Which surface's detail a prop borrows.
 *
 * Only the normal, roughness and occlusion are taken — never the albedo — because a prop carries
 * its own colour per instance and multiplying two greens together darkens every leaf in the world.
 * So this is a question about *surface*, not about hue: a banner's pole wants wood's
 * grain, a boulder wants rock's creases.
 */
const PROP_SURFACES: Record<string, SurfaceMaterial> = {
  tree: 'foliage',
  palm: 'foliage',
  bush: 'foliage',
  vine: 'foliage',
  rock: 'rock',
  boulder: 'rock',
  banner: 'wood',
  torch: 'wood',
};

/**
 * Builds the visible world from a `LevelDef`.
 *
 * Static geometry is merged per material and props are drawn with `InstancedMesh`, so the whole
 * jungle costs a few dozen draw calls instead of a few thousand — the single most important
 * thing for holding frame rate on a phone or a Quest.
 */


export class LevelRenderer {
  /** Hills, peaks or mesas beyond the edge cliffs; see `DistantLand`. */
  private readonly distantLand: DistantLand;
  readonly group = new THREE.Group();
  /**
   * Everything holding GPU memory, released together in `dispose()`.
   *
   * Textures belong here as much as geometry and materials do: a material's `dispose()` does not
   * touch its `map`.
   */
  private disposables: (THREE.BufferGeometry | THREE.Material | THREE.Texture | { dispose(): void })[] = [];
  /** One material for all the rock of the map (`rockFace.ts`). */
  private rock: THREE.Material | null = null;
  /** What stands on the high walls inside the map, until it is in the mesh of one of them (`Crown.ts`). */
  private crown: THREE.BufferGeometry | null = null;
  private cageDisposers: (() => void)[] = [];
  /** The lights, screens and fire over the map's cages; null on a map with none. */
  show: CageShow | null = null;
  private instanced: THREE.InstancedMesh[] = [];
  private checkpointRings: THREE.Mesh[] = [];
  /** Every water material this level built — one per `kind:water` collider bucket, usually one. */
  /** The rings on this level's water (`WaterSurface.ts`). */
  readonly ripples = new RippleField();
  private waterMaterials: THREE.MeshStandardMaterial[] = [];

  /** Instanced meshes built from procedural geometry, replaced if authored models arrive. */
  private proceduralProps: THREE.InstancedMesh[] = [];
  /** Rock sphere colliders drawn as smooth balls until the rock models arrive. */
  private things: THREE.InstancedMesh[] = [];
  private rockSpheres: { mesh: THREE.InstancedMesh; boulders: { collider: SphereCollider; seed: number }[] }[] = [];
  /** Fallen logs (`BoxCollider.drawAs`), drawn as plain wooden cylinders until the log model arrives. */
  private logs: { mesh: THREE.InstancedMesh; colliders: BoxCollider[] } | null = null;
  /** The glacier's ice towers (`drawAs: 'serac'`): drawn as their boxes until the models arrive. */
  private seracs: { meshes: THREE.InstancedMesh[]; colliders: BoxCollider[] } | null = null;
  /** The clock the tree leaves sway by (`Trees.ts`); null on a map with none. */
  private leafWind: { value: number } | null = null;
  private disposed = false;
  /** Once the game has asked for it (`pack`), everything still, as what is in view of it. */
  private packs: Pack[] | null = null;

  constructor(
    private readonly level: LevelDef,
    private readonly profile: PerformanceProfile,
    private readonly assets?: AssetLibrary,
  ) {
    layGround(this.level.id);
    this.buildBackdrop();
    this.distantLand = new DistantLand(this.level, treeDetailFor(profile.foliageBudget) === 'lite');
    this.distantLand.mesh.userData.loose = true;
    this.group.add(this.distantLand.mesh);
    if (profile.textureDetail !== 'none') void this.raiseHorizon();
    this.buildColliders();
    this.buildProps();
    this.buildCheckpoints();
    this.buildThings();
    this.disposables.push(...plantUndergrowth(this.group, this.level, this.profile));
    this.grass = plantGrass(this.level, this.profile);
    if (this.grass) {
      this.group.add(this.grass.mesh);
      this.disposables.push(this.grass);
    }
    this.letLightIn();
    if (this.assets) this.arriving = Promise.all([this.upgradeProps(this.assets), this.upgradeRockSpheres(this.assets), this.upgradeLogs(this.assets), this.upgradeSeracs(this.assets), this.upgradeThings(this.assets)]);
  }

  private grass: Grass | null = null;

  /** The shafts of sun between the crowns (`mist.ts`), where a map's morning has them. */
  private letLightIn(): void {
    if (this.profile.textureDetail === 'none' || !this.level.colliders.some((c) => c.kind === 'heightfield')) return;
    this.occlusionWorld ??= worldOf(this.level);
    const mesh = shaftMesh(this.level, findShafts(this.level, this.occlusionWorld, treeDetailFor(this.profile.foliageBudget) === 'lite' ? 30 : 46));
    if (!mesh) return;
    this.disposables.push(mesh.geometry, mesh.material as THREE.Material);
    this.group.traverse((o) => {
      if (BEHIND_LIGHT.has(o.userData.kind)) o.renderOrder = BEHIND_SHAFTS;
    });
    this.group.add(mesh);
  }

  private arriving: Promise<unknown> = Promise.resolve();
  private horizon: THREE.Mesh | null = null;
  private backdrop?: THREE.Mesh;

  /** The real land round the map, in place of the hills and the plain that stand in for it. */
  private async raiseHorizon(): Promise<void> {
    const horizon = await loadHorizon(this.level.id);
    if (!horizon) return;
    if (this.disposed) {
      horizon.geometry.dispose();
      (horizon.material as THREE.Material).dispose();
      return;
    }
    this.horizon = horizon;
    this.distantLand.mesh.visible = false;
    if (this.backdrop) this.backdrop.visible = false;
    this.group.add(horizon);
  }

  /**
   * Draw only what is in view (`pack.ts`), from when the models that replace a stand-in have arrived:
   * packed sooner, a stand-in could no longer be taken out.
   */
  async pack(): Promise<void> {
    await Promise.all([this.arriving, plainerReady]);
    if (this.disposed || this.packs) return;
    this.packs = [packStill(this.group)];
  }

  /** Where the eyes are this frame: what is far off is drawn plainer, and small things not at all. */
  see(eye: THREE.Vector3): void {
    for (const pack of this.packs ?? []) pack.see(eye);
    this.grass?.see(eye);
  }

  /**
   * Distant ground, far outside the play area, so the world does not end in mid-air.
   *
   * The level is a set of floor slabs with nothing underneath them, and at 0.0075 fog density the
   * edge is only about 40% hazed at the distance a player reaches it — so walking to the boundary
   * and looking out showed sky *below* the ground as well as above it, and the whole map read as
   * a slab floating in blue. Caught in a screenshot, not in code: it is invisible from anywhere
   * near the middle of the map and unmissable from the rim.
   *
   * Purely decorative. No collider, no entry in the `LevelDef`, nothing the simulation can see —
   * so it cannot change where anyone can stand, and client and server still build the same world.
   *
   * Placed below the lowest floor rather than level with the ground: the slabs then read as a
   * plateau standing above a plain, which is a landscape, instead of a sheet lying on another
   * sheet, which is a seam.
   */
  private buildBackdrop(): void {
    let lowest = 0;
    for (const collider of this.level.colliders) {
      lowest = Math.min(lowest, colliderBottom(collider));
    }

    // Wide enough that its own edge is beyond the fog: at this density anything past ~250 m is
    // fully hazed into the sky colour, so the plain has no visible end of its own.
    const geometry = new THREE.PlaneGeometry(1400, 1400);
    /**
     * Tinted from the level's own ground rather than a fixed green.
     *
     * The first version hard-coded a jungle green, which was invisible while one map existed and
     * absurd the moment a second one did: a glacier ringed by a green plain. The colour is taken
     * from whichever material covers the most ground and darkened, so a distant plain always
     * belongs to the map in front of it.
     */
    // Standard like everything else, and rough: the backdrop is a distant plain seen through fog,
    // so a specular response on it would put a sheen on the horizon.
    const material = new THREE.MeshStandardMaterial({ color: this.backdropColor(), roughness: 1, metalness: 0 });
    const plane = new THREE.Mesh(geometry, material);
    plane.rotation.x = -Math.PI / 2;
    plane.position.y = lowest - 14;
    // Never casts or receives: it is scenery at a distance, and shadowing a 1400 m plane would
    // cost the whole shadow map's resolution for something nobody stands on.
    plane.castShadow = false;
    plane.receiveShadow = false;
    // Drawn first, so it can never z-fight its way in front of real geometry.
    plane.renderOrder = -1;
    plane.userData.loose = true; // `raiseHorizon` hides it.
    this.backdrop = plane;
    this.disposables.push(geometry, material);
    this.group.add(plane);
  }

  /** The colour of whichever material covers the most ground, darkened into a distance. */
  private backdropColor(): number {
    const area = new Map<SurfaceMaterial, number>();
    for (const collider of this.level.colliders) {
      if (collider.kind === 'heightfield') {
        const key = collider.surface.material;
        area.set(key, (area.get(key) ?? 0) + ((heightfieldMaxX(collider) - collider.minX) * (heightfieldMaxZ(collider) - collider.minZ)) / 4);
        continue;
      }
      if (collider.kind !== 'box') continue;
      // Floors only: a tall wall has a large face and covers no ground.
      if (collider.half.y > Math.min(collider.half.x, collider.half.z)) continue;
      const key = collider.surface.material;
      area.set(key, (area.get(key) ?? 0) + collider.half.x * collider.half.z);
    }
    let best: SurfaceMaterial = 'dirt';
    let most = -1;
    for (const [material, value] of area) {
      if (value > most) {
        most = value;
        best = material;
      }
    }
    return new THREE.Color(MATERIAL_COLORS[best] ?? 0x5a6b45).multiplyScalar(0.72).getHex();
  }

  /**
   * Swap the procedural prop shapes for the authored models, once they have downloaded.
   *
   * Late and optional, for the same reason the avatars upgrade late: the world must be standing
   * the instant a match starts, and a cone is a better tree than an empty clearing while a few
   * hundred kilobytes are in flight. If a file is missing the cone simply stays.
   *
   * Each kind becomes one instanced mesh *per variant*, with the instances dealt out between
   * them. Four rocks drawn two hundred times each is four draw calls; the same two hundred rocks
   * all identical is one draw call and a world that looks stamped out — and the repetition is far
   * more noticeable than any single model's quality.
   */
  private async upgradeProps(assets: AssetLibrary): Promise<void> {
    const byKind = this.propsByKind();
    const built: THREE.InstancedMesh[] = [];

    for (const [kind, props] of byKind) {
      const model = MODEL_PROPS[kind];
      if (!model) continue;

      const variants = await Promise.all(
        Array.from({ length: model.variants }, (_, i) => assets.loadGeometry(`/models/props/${model.base}-${i + 1}.glb`)),
      );
      const usable = variants.filter((g): g is THREE.BufferGeometry => g !== null);
      if (usable.length === 0) continue;
      // The renderer can be torn down while a download is in flight — a player leaving a match is
      // the common case — and adding meshes to a disposed group leaks every one of them.
      if (this.disposed) return;

      const budget = Math.min(props.length, this.profile.foliageBudget);
      // Vertex colours carry the two-tone baked in by the Blender pass, so the material is white
      // and does the multiplying. No `instanceColor` here: it would multiply again and tint the
      // moss along with the stone.
      //
      // `flatShading` is load-bearing, not a style choice. The prop files deliberately ship
      // without a normal attribute — glTF requires a renderer to compute flat normals when it is
      // absent, which is what makes them a third of the size. `GLTFLoader` sets this flag itself
      // for exactly that case, but this material is built here rather than by the loader, so
      // nothing had set it: the shader got no normals, Lambert returned no diffuse light, and
      // every bush and fern in the world rendered solid black.
      // The rocks carry moss in their paint, which is a jungle's: loose stones on red ground are that ground's.
      const bareStone = kind === 'rock' && this.nativeStone() === 'redRock';
      if (bareStone) for (const g of usable) if (!g.getAttribute('normal')) g.computeVertexNormals();
      const material = bareStone ? this.material('redRock') : createSurfaceMaterial(PROP_SURFACES[kind] ?? 'foliage', surfaceQualityFor(this.profile), {
        color: PROP_TONES[kind] ?? 0xffffff,
        vertexColors: true,
        detailOnly: true,
        flatShading: true,
      });
      if (!bareStone) this.disposables.push(material);

      const perVariant: PropInstance[][] = usable.map(() => []);
      for (let i = 0; i < budget; i++) {
        const prop = props[i] as PropInstance;
        (perVariant[i % usable.length] as PropInstance[]).push(prop);
      }

      const matrix = new THREE.Matrix4();
      const position = new THREE.Vector3();
      const quaternion = new THREE.Quaternion();
      const scale = new THREE.Vector3();
      const up = new THREE.Vector3(0, 1, 0);

      for (let v = 0; v < usable.length; v++) {
        const list = perVariant[v] as PropInstance[];
        if (list.length === 0) continue;
        const mesh = new THREE.InstancedMesh(usable[v] as THREE.BufferGeometry, material, list.length);
        mesh.castShadow = this.profile.shadows && kind !== 'bush';
        mesh.receiveShadow = true;
        for (let i = 0; i < list.length; i++) {
          const prop = list[i] as PropInstance;
          position.set(prop.position.x, prop.position.y, prop.position.z);
          quaternion.setFromAxisAngle(up, prop.yaw);
          scale.setScalar(prop.scale);
          matrix.compose(position, quaternion, scale);
          mesh.setMatrixAt(i, matrix);
        }
        mesh.instanceMatrix.needsUpdate = true;
        this.group.add(mesh);
        built.push(mesh);
      }

      // Only now is the procedural version redundant. Removing it earlier would blink the world
      // empty for however long the download took.
      for (const mesh of this.proceduralProps) {
        if (mesh.userData.kind !== kind) continue;
        mesh.removeFromParent();
        mesh.dispose();
        this.instanced = this.instanced.filter((m) => m !== mesh);
      }
      this.proceduralProps = this.proceduralProps.filter((m) => m.userData.kind !== kind);
    }

    this.instanced.push(...built);
  }

  private propsByKind(): Map<string, PropInstance[]> {
    const byKind = new Map<string, PropInstance[]>();
    // `LevelBuilder.rocks` puts a rock prop on every boulder collider it makes, which drew each
    // boulder twice — a ball and a rock through it. With models to load, the collider is drawn as
    // a rock itself (`upgradeRockSpheres`), fitted to what a player collides with, so the prop
    // on top of it is skipped: 130 of the glacier's 144 boulders, ~900 triangles each.
    const boulders = this.assets ? rockSphereSites(this.level) : null;
    // A crown on a trunk is drawn with it, by `buildTrees`, and so are the bushes of a map with trees.
    const crowns = trunkSites(this.level);
    const pads = this.level.colliders.filter(isBouncePad);
    for (const prop of this.level.props) {
      if (standsOnPad(prop, pads)) continue;
      if (prop.kind === 'tree' && crowns.has(siteKey(prop.position.x, prop.position.z))) continue;
      if (prop.kind === 'bush' && crowns.size > 0) continue;
      if (boulders && prop.kind === 'rock' && boulders.has(siteKey(prop.position.x, prop.position.z))) continue;
      const list = byKind.get(prop.kind) ?? [];
      list.push(prop);
      byKind.set(prop.kind, list);
    }
    return byKind;
  }

  /**
   * The material for one surface kind.
   *
   * `MATERIAL_COLORS` survives as the tint and as the whole appearance on the lowest tier, where
   * textures are skipped entirely — a device that cannot afford a shadow map is not handed a
   * triplanar shader either. Everywhere else the colour is carried by the generated albedo and this
   * value only shades it.
   */
  private material(material: SurfaceMaterial, vertexColors = false): THREE.Material {
    const color = MATERIAL_COLORS[material] ?? 0x888888;
    const isWater = material === 'water';
    const quality = surfaceQualityFor(this.profile);
    const mat =
      isWater && quality.textures
        ? createWaterMaterial({ look: waterLook(this.level.id), ripples: this.ripples })
        : createSurfaceMaterial(material, quality, {
            color,
            ...(isWater ? { transparent: true, opacity: WATER_OPACITY } : {}),
            flatShading: true,
            vertexColors,
          });
    this.disposables.push(mat);
    if (isWater) {
      // Water wins a depth tie with the ground. Where a bank meets a pool's edge the terrain grid
      // can lay a flat triangle in the water's own plane (the jungle river's NW and SE corners, about
      // 2 m² each, where a cell's diagonal runs along the corner), and two surfaces at one depth
      // flicker as the camera moves. A depth offset is GL state, not a shader define, so it costs no
      // second program. The levels test still refuses an authored solid in a pool's plane: this is
      // for the shoreline the terrain grid cannot avoid, not cover for a level that gets it wrong.
      mat.polygonOffset = true;
      mat.polygonOffsetFactor = -1;
      mat.polygonOffsetUnits = -1;
      this.waterMaterials.push(mat);
    }
    return mat;
  }

  /** One mesh per (material × shape), instanced across every collider that uses it. */
  private buildColliders(): void {
    const buckets = new Map<string, { collider: Collider; index: number }[]>();
    const logs: BoxCollider[] = [];
    let trees = false;
    const pads: CylinderCollider[] = [];
    const columns: CylinderCollider[] = [];
    const falls: CylinderCollider[] = [];
    const mounds: CylinderCollider[] = [];
    const fence: BoxCollider[] = [];
    const seracs: BoxCollider[] = [];
    const timber: BoxCollider[] = [];
    const posts: CylinderCollider[] = [];
    const iron: BoxCollider[] = [];
    const tanks: CylinderCollider[] = [];
    const cliffs = new Map<SurfaceMaterial, BoxCollider[]>();
    const bedrock = new Map<SurfaceMaterial, BoxCollider[]>();
    this.level.colliders.forEach((collider, index) => {
      if (collider.kind === 'heightfield') {
        this.buildTerrain(collider);
        return;
      }
      if (collider.kind === 'box' && collider.drawAs === 'log') {
        logs.push(collider);
        return;
      }
      if (isTrunk(collider) || isBough(collider)) {
        trees = true;
        return;
      }
      // Drawn where it is this tick, by `MoversView`.
      if (collider.kind === 'box' && collider.drawAs === 'mover') return;
      if (isTimber(collider)) {
        timber.push(collider);
        return;
      }
      if (isMound(collider)) {
        mounds.push(collider);
        return;
      }
      if (isBouncePad(collider)) {
        pads.push(collider);
        return;
      }
      if (collider.kind === 'box' && collider.drawAs === 'serac') {
        seracs.push(collider);
        return;
      }
      // A leg of the lights over a cage: drawn with the rest of them (`CageShow.ts`).
      if (collider.kind === 'box' && collider.drawAs === 'tower') return;
      if (collider.kind === 'box' && collider.drawAs === 'cage') {
        fence.push(collider);
        return;
      }
      // `enclose` only ever builds them square to the axes; a turned one is drawn as the box it is.
      if (collider.kind === 'box' && collider.drawAs === 'cliff' && collider.yaw === 0) {
        const list = cliffs.get(collider.surface.material) ?? [];
        list.push(collider);
        cliffs.set(collider.surface.material, list);
        return;
      }
      if (isBedrock(collider)) {
        const list = bedrock.get(collider.surface.material) ?? [];
        list.push(collider);
        bedrock.set(collider.surface.material, list);
        return;
      }
      // Widened again: the pads and mounds above are taken for every cylinder there is by the checker.
      const column = collider as Collider;
      if ((column.kind === 'box' || column.kind === 'cylinder') && column.drawAs === 'thing') return;
      // A cage's posts are drawn with their padding and rails (`buildCageDressing`).
      if (column.kind === 'cylinder' && isCagePost(this.level, column)) return;
      if (isIron(column)) {
        iron.push(column);
        return;
      }
      if (isIronTank(column)) {
        tanks.push(column);
        return;
      }
      if (isTimberPost(column)) {
        posts.push(column);
        return;
      }
      if (isRockColumn(column)) {
        columns.push(column);
        if (!bedrock.has(column.surface.material)) bedrock.set(column.surface.material, []);
        return;
      }
      if (isIceColumn(collider)) {
        falls.push(collider);
        return;
      }
      const key = `${collider.kind}:${collider.surface.material}`;
      const list = buckets.get(key) ?? [];
      list.push({ collider, index });
      buckets.set(key, list);
    });

    // A pool's surface: drawn with the shallow water, as the same thing, though nothing collides with
    // it (`LevelDef.pools`). A sheet with an underside, so a diver looking up sees it too.
    for (const pool of this.level.pools ?? []) {
      const collider: Collider = {
        kind: 'box',
        id: -1,
        center: vec3((pool.minX + pool.maxX) / 2, pool.surfaceY - POOL_SHEET / 2, (pool.minZ + pool.maxZ) / 2),
        half: vec3((pool.maxX - pool.minX) / 2, POOL_SHEET / 2, (pool.maxZ - pool.minZ) / 2),
        yaw: 0,
        surface: { ...SURFACES.water },
      };
      const list = buckets.get('box:water') ?? [];
      list.push({ collider, index: -1 });
      buckets.set('box:water', list);
    }

    const box = new THREE.BoxGeometry(1, 1, 1);
    const sphere = new THREE.IcosahedronGeometry(1, 1);
    // Twelve sides, not eight: a trunk is the cylinder players look at most, from a metre away, and
    // at eight it was an octagonal post.
    const cylinder = new THREE.CylinderGeometry(1, 1, 1, 12, 1);
    this.disposables.push(box, sphere, cylinder);

    const matrix = new THREE.Matrix4();
    const quaternion = new THREE.Quaternion();
    const position = new THREE.Vector3();
    const scale = new THREE.Vector3();

    for (const [key, list] of buckets) {
      const kind = key.split(':')[0] as Collider['kind'];
      const material = list[0]?.collider.surface.material ?? 'dirt';
      const geometry = kind === 'box' ? box : kind === 'sphere' ? sphere : cylinder;
      const mesh = new THREE.InstancedMesh(geometry, this.material(material), list.length);
      mesh.castShadow = this.profile.shadows;
      mesh.receiveShadow = true;

      list.forEach((entry, i) => {
        mesh.setMatrixAt(i, colliderMatrix(entry.collider, matrix, position, quaternion, scale));
      });
      mesh.instanceMatrix.needsUpdate = true;
      this.group.add(mesh);
      this.instanced.push(mesh);
      const boulders = list.flatMap(({ collider, index }) => (isBoulder(collider) ? [{ collider, seed: index }] : []));
      if (boulders.length > 0) this.rockSpheres.push({ mesh, boulders });
    }
    if (logs.length > 0) this.buildLogs(logs);
    if (seracs.length > 0) this.buildSeracs(seracs);
    if (pads.length > 0) this.buildPads(pads);
    if (timber.length > 0 || posts.length > 0) this.buildTimber(timber, posts, iron);
    if (iron.length > 0 || tanks.length > 0) this.buildIron(iron, tanks);
    if (mounds.length > 0) this.buildMounds(mounds);
    const faces = [...cliffs.values()].map((walls) => ({ walls, rock: this.buildCliffs(walls) }));
    this.crown = crownGeometry(this.level, treeDetailFor(this.profile.foliageBudget));
    if (trees) this.buildTrees(faces);
    for (const [material, boxes] of bedrock) this.buildBedrock(boxes, columns.filter((c) => c.surface.material === material), falls);
    if (falls.length > 0) this.buildFalls(falls, [...bedrock.values()].flat());
    const drifts = this.profile.textureDetail === 'none' ? null : driftGeometry(this.level, treeDetailFor(this.profile.foliageBudget));
    if (drifts) {
      const mesh = new THREE.Mesh(drifts, this.material('snow'));
      mesh.receiveShadow = true;
      mesh.userData.kind = 'drifts';
      this.disposables.push(drifts);
      this.group.add(mesh);
    }
    if (fence.length > 0) {
      // Each cage by itself: the fence is sorted as transparent by where its mesh stands.
      const arenas = this.level.arenas ?? [];
      for (const rings of [arenas.filter((a) => a.open === undefined), arenas.filter((a) => a.open !== undefined)]) {
        if (rings.length === 0) continue;
        const panels = fence.filter((p) => rings.some((a) => Math.abs(Math.hypot(p.center.x - a.center.x, p.center.z - a.center.z) - a.radius) < 0.01));
        const cage = buildCageFence(panels, (collider, out) => colliderMatrix(collider, out), this.profile.shadows);
        this.group.add(cage.fence);
        this.instanced.push(cage.fence);
        this.cageDisposers.push(cage.dispose);
        const dressing = buildCageDressing(rings, this.profile.shadows, surfaceQualityFor(this.profile).normalMap);
        this.group.add(dressing.floor, dressing.frame);
        this.cageDisposers.push(dressing.dispose);
      }
      // Bare aluminium, brushed dull.
      const metal = new THREE.MeshStandardMaterial({ color: 0xb9bdc2, roughness: 0.42, metalness: 0.75, flatShading: true });
      const show = new CageShow(this.level, metal, treeDetailFor(this.profile.foliageBudget) === 'lite', this.profile.shadows);
      this.show = show;
      this.group.add(show.group);
      this.cageDisposers.push(() => show.dispose());
    }
  }

  /** The rock inside the map, as one mesh of weathered beds per surface. See `Bedrock.ts`. */
  private buildBedrock(boxes: BoxCollider[], columns: CylinderCollider[], falls: readonly CylinderCollider[]): void {
    const detail = treeDetailFor(this.profile.foliageBudget);
    const rock = boxes.length > 0 ? bedrockGeometry(this.level, boxes, detail) : null;
    // Where the water froze on its way down, what hangs from the roof is ice: `buildFalls`.
    const drips = falls.length > 0 ? null : dripstoneGeometry(this.level, boxes, detail);
    const standing = columnGeometry(this.level, columns, detail);
    const banks = bankGeometry(this.level, this.banks.splice(0), detail);
    // With the first of them: one crown for the map, in one mesh.
    const crown = this.crown;
    this.crown = null;
    const geometry = mergeGeometries([rock, drips, standing, banks, crown].filter((g) => g !== null));
    this.disposables.push(geometry);
    const mesh = new THREE.Mesh(geometry, this.rockFace());
    mesh.castShadow = this.profile.shadows;
    mesh.receiveShadow = true;
    mesh.userData.kind = 'bedrock';
    this.group.add(mesh);
  }

  /** Columns of ice and the icicles over them. See `FrozenFalls.ts`. */
  private buildFalls(columns: CylinderCollider[], boxes: BoxCollider[]): void {
    const detail = treeDetailFor(this.profile.foliageBudget);
    const geometry = frozenFalls(this.level, columns, icicles(this.level, boxes, detail), detail);
    if (!geometry) return;
    this.disposables.push(geometry);
    const mesh = new THREE.Mesh(geometry, this.material('ice'));
    mesh.castShadow = this.profile.shadows;
    mesh.receiveShadow = true;
    mesh.userData.kind = 'falls';
    this.group.add(mesh);
  }

  private rockFace(): THREE.Material {
    if (!this.rock) this.disposables.push((this.rock = rockFaceMaterial(this.level.id, this.profile)));
    return this.rock;
  }

  /** The walls round the map, as one mesh of carved rock per surface. See `Cliffs.ts`. */
  private buildCliffs(walls: BoxCollider[]): THREE.BufferGeometry {
    const geometry = cliffGeometry(this.level, walls, treeDetailFor(this.profile.foliageBudget));
    this.disposables.push(geometry);
    const mesh = new THREE.Mesh(geometry, this.rockFace());
    mesh.castShadow = this.profile.shadows;
    mesh.receiveShadow = true;
    mesh.userData.kind = 'cliff';
    this.group.add(mesh);
    return geometry;
  }

  /**
   * Every tree on the map: one mesh of bark and one of leaves, built from the trunks and branches
   * that collide (`Trees.ts`). Whole at once and with nothing to download, so there is no stand-in
   * to replace and no art missing from it.
   */
  private buildTrees(cliffs: readonly { walls: BoxCollider[]; rock: THREE.BufferGeometry }[]): void {
    const species = treeSpeciesFor(this.level.id);
    const detail = treeDetailFor(this.profile.foliageBudget);
    const { wood, leaves } = buildTrees(this.level, species, detail, this.profile.foliageBudget);
    const bark = createSurfaceMaterial('wood', surfaceQualityFor(this.profile), {
      color: MATERIAL_COLORS.wood,
      vertexColors: true,
      flatShading: false,
    });
    this.addTreeMesh('wood', wood, barkMaterial(bark, species, biomeFor(this.level.id) === 'jungle'));
    if (!leaves) return;
    const hanging = species === 'broadleaf' ? cliffs.map(({ walls, rock }) => buildCreepers(this.level, rock, cliffCrest(walls, this.level.seed, crestRise(this.level.id)), detail === 'lite' ? 0.62 : 1, detail === 'lite' ? 1.35 : 1)) : [];
    // The canyon's walls stand as high as the map's own, and are looked at from the forest as much.
    const inner = this.level.colliders.filter((c): c is BoxCollider => isBedrock(c) && c.half.y > TALL);
    if (species === 'broadleaf' && inner.length > 0) {
      const rock = bedrockGeometry(this.level, inner, detail);
      const topAt = Math.max(...inner.map((c) => c.center.y + c.half.y));
      hanging.push(buildCreepers(this.level, rock, () => topAt, detail === 'lite' ? 0.55 : 1, detail === 'lite' ? 1.5 : 1.1, false));
      rock.dispose();
      if (this.crown) hanging.push(buildScrub(this.level, this.crown, detail === 'lite' ? 0.6 : 1, detail === 'lite' ? 1.35 : 1));
    }
    const parts = [leaves, ...hanging.filter((g) => g !== null)];
    const all = parts.length > 1 ? mergeGeometries(parts) : leaves;
    if (all !== leaves) for (const part of parts) part.dispose();
    const foliage = leafMaterial(species, detail, this.profile.antialias);
    if (foliage.map) this.disposables.push(foliage.map);
    this.leafWind = foliage.userData.wind as { value: number };
    this.addTreeMesh('leaves', all, foliage);
  }

  private addTreeMesh(kind: 'wood' | 'leaves', geometry: THREE.BufferGeometry, material: THREE.Material): void {
    this.disposables.push(geometry, material);
    const mesh = new THREE.Mesh(geometry, material);
    mesh.castShadow = this.profile.shadows;
    mesh.receiveShadow = true;
    mesh.userData.kind = `tree-${kind}`;
    this.group.add(mesh);
  }

  /**
   * Fallen logs, as round logs rather than as the boxes that collide.
   *
   * Until the model loads — and for good without one — a cylinder lying along the box's local X,
   * which is inscribed in it: its top is the box's top and its sides are the box's sides, so a
   * player standing on one is standing on what they see. Only the box's four long edges are not
   * drawn, where a capsule's rounded foot meets the corner of a solid it cannot see by at most a
   * few centimetres.
   */
  private buildLogs(colliders: BoxCollider[]): void {
    const geometry = new THREE.CylinderGeometry(1, 1, 2, 10, 1);
    geometry.rotateZ(Math.PI / 2);
    this.disposables.push(geometry);
    const mesh = new THREE.InstancedMesh(geometry, this.material('wood'), colliders.length);
    mesh.castShadow = this.profile.shadows;
    mesh.receiveShadow = true;
    mesh.userData.kind = 'log';
    this.placeLogs(mesh, colliders);
    this.group.add(mesh);
    this.instanced.push(mesh);
    this.logs = { mesh, colliders };
  }

  /** One instance per log: the unit shape (±1 on every axis) scaled to the box's half extents. */
  private placeLogs(mesh: THREE.InstancedMesh, colliders: BoxCollider[]): void {
    const matrix = new THREE.Matrix4();
    const position = new THREE.Vector3();
    const quaternion = new THREE.Quaternion();
    const scale = new THREE.Vector3();
    colliders.forEach((c, i) => {
      position.set(c.center.x, c.center.y, c.center.z);
      quaternion.setFromAxisAngle(UP, c.yaw);
      scale.set(c.half.x, c.half.y, c.half.z);
      mesh.setMatrixAt(i, matrix.compose(position, quaternion, scale));
    });
    mesh.instanceMatrix.needsUpdate = true;
  }

  /** Ice towers, first as the boxes they are: they are solid, so they are always drawn. */
  private buildSeracs(colliders: BoxCollider[]): void {
    const geometry = new THREE.BoxGeometry(2, 2, 2);
    this.disposables.push(geometry);
    const material = this.material(colliders[0]?.surface.material ?? 'ice');
    const mesh = new THREE.InstancedMesh(geometry, material, colliders.length);
    mesh.castShadow = this.profile.shadows;
    mesh.receiveShadow = true;
    mesh.userData.kind = 'serac';
    this.placeLogs(mesh, colliders);
    this.group.add(mesh);
    this.instanced.push(mesh);
    this.seracs = { meshes: [mesh], colliders };
  }

  /**
   * The Blender ice towers, each stretched to fill its box (`fitSerac`). Alternate towers take
   * alternate models. The box's own ice material, triplanar in world space, so the stretch does not
   * stretch the ice with it.
   */
  private async upgradeSeracs(assets: AssetLibrary): Promise<void> {
    if (!this.seracs) return;
    const sources = await Promise.all(
      Array.from({ length: SERAC_VARIANTS }, (_, i) => assets.loadGeometry(`/models/props/${SERAC_MODEL}-${i + 1}.glb`)),
    );
    const usable = sources.filter((g): g is THREE.BufferGeometry => g !== null).map(fitSerac);
    if (usable.length === 0 || this.disposed || !this.seracs) return;
    this.disposables.push(...usable);
    const { meshes: old, colliders } = this.seracs;
    const material = this.material(colliders[0]?.surface.material ?? 'ice');
    const meshes = usable.map((geometry, v) => {
      const mine = colliders.filter((_, i) => i % usable.length === v);
      const mesh = new THREE.InstancedMesh(geometry, material, mine.length);
      mesh.castShadow = this.profile.shadows;
      mesh.receiveShadow = true;
      mesh.userData.kind = 'serac';
      this.placeLogs(mesh, mine);
      this.group.add(mesh);
      this.instanced.push(mesh);
      return mesh;
    });
    // The boxes go only once the towers are in, so a slow download never blinks them out.
    for (const mesh of old) {
      mesh.removeFromParent();
      mesh.dispose();
    }
    this.instanced = this.instanced.filter((m) => !old.includes(m));
    this.seracs = { meshes, colliders };
  }

  /**
   * The log model, fitted to each fallen log's box by its *body* (`fitLogBody`), with the bark and
   * moss baked into its vertex colours — the same look the decorative log props had.
   */
  private async upgradeLogs(assets: AssetLibrary): Promise<void> {
    if (!this.logs) return;
    const [source, distant] = await Promise.all([assets.loadGeometry(`/models/props/${LOG_MODEL}.glb`), assets.loadGeometry(`/models/props/${LOG_MODEL}-far.glb`)]);
    if (!source || this.disposed || !this.logs) return;
    const geometry = fitLogBody(source);
    const material = this.logMaterial();
    this.disposables.push(geometry, material);
    const { mesh: old, colliders } = this.logs;
    const mesh = new THREE.InstancedMesh(geometry, material, colliders.length);
    mesh.castShadow = old.castShadow;
    mesh.receiveShadow = true;
    mesh.userData.kind = 'log';
    if (distant) {
      const far = fitLogBody(distant);
      this.disposables.push(far);
      mesh.userData.far = [{ geometry: far, from: 14 }] satisfies FarShape[];
    }
    this.placeLogs(mesh, colliders);
    this.group.add(mesh);
    this.instanced.push(mesh);
    // The cylinder goes only once the model is in, so a slow download never blinks logs out.
    old.removeFromParent();
    old.dispose();
    this.instanced = this.instanced.filter((m) => m !== old);
    this.logs = { mesh, colliders };
  }

  /** A photographed trunk that has lain in the wet, or, in the desert, in the sun. See `tools/blender/log.py`. */
  private logMaterial(): THREE.MeshStandardMaterial {
    const material = new THREE.MeshStandardMaterial({ color: 0x5a4a34, roughness: 0.95, metalness: 0 });
    const quality = surfaceQualityFor(this.profile);
    if (!quality.textures) return material;
    const from = '/textures/props/log';
    void Promise.all([
      loadScan(`${from}_color.ktx2`, 'color', { anisotropy: 4 }),
      quality.normalMap ? loadScan(`${from}_normal.ktx2`, 'normal') : null,
      loadScan(`${from}_arm.ktx2`, 'data'),
    ]).then(([map, normalMap, arm]) => {
      if (this.disposed || !map) return;
      material.map = map;
      if (this.nativeStone() === 'redRock') material.color.setRGB(3.4, 2.75, 2.9);
      else material.color.setScalar(1.9);
      if (normalMap) {
        material.normalMap = normalMap;
        material.normalScale.set(1.2, -1.2);
      }
      if (arm) {
        material.aoMap = material.roughnessMap = arm;
        material.roughness = 1;
      }
      material.needsUpdate = true;
    });
    return material;
  }

  /**
   * One terrain collider, as its own mesh: a grid is not a unit shape an instance can scale.
   *
   * Its own material rather than the instanced boxes' one of the same surface, because the boxes
   * are flat-shaded on the untextured tier and a flat-shaded grid shows every 2 m cell as a facet.
   */
  /** The level's colliders as a physics world, built only if there is terrain to bake occlusion for. */
  private occlusionWorld: PhysicsWorld | null = null;
  /** Where terrain ends over a drop, until the rock under it is built. */
  private banks: { hf: HeightfieldCollider; banks: Bank[] }[] = [];

  private buildTerrain(collider: HeightfieldCollider): void {
    // Baked from the same colliders players stand among, once, at load (`groundOcclusion.ts`).
    this.occlusionWorld ??= worldOf(this.level);
    const banks = banksOf(collider, this.occlusionWorld);
    if (banks.length > 0) this.banks.push({ hf: collider, banks });
    const geometry = terrainGeometry(collider, banks, this.level.seed, treeDetailFor(this.profile.foliageBudget));
    applyGroundOcclusion(geometry, bakeGroundOcclusion(collider, this.occlusionWorld));
    const color = MATERIAL_COLORS[collider.surface.material] ?? 0x888888;
    const material = withGroundOcclusion(
      createSurfaceMaterial(collider.surface.material, surfaceQualityFor(this.profile), { color, flatShading: false }),
    );
    this.disposables.push(geometry, material);
    const mesh = new THREE.Mesh(geometry, material);
    mesh.castShadow = this.profile.shadows;
    mesh.receiveShadow = true;
    mesh.userData.kind = 'terrain';
    this.group.add(mesh);
  }

  /**
   * Rock sphere colliders, drawn as photographed boulders (`Boulders.ts`): a smooth ball until the
   * scans are here, and for good without them. The lowest tier has the shapes in the plain rock it has
   * everywhere. Which rock and which way round come from the collider's index, so every client draws the
   * same one.
   */
  private async upgradeRockSpheres(assets: AssetLibrary): Promise<void> {
    if (this.rockSpheres.length === 0) return;
    const place = boulderPlace(this.level);
    const [meshes, scanned] = await Promise.all([
      assets.loadMeshes(`/models/props/boulders-${place}.glb`),
      surfaceQualityFor(this.profile).textures ? boulderMaterial(place) : null,
    ]);
    const shapes = boulderShapes(meshes);
    if (!shapes || this.disposed) {
      scanned?.dispose();
      return;
    }
    if (scanned) this.disposables.push(scanned);
    this.occlusionWorld ??= worldOf(this.level);
    for (const { mesh: ball, boulders } of this.rockSpheres) {
      for (const mesh of boulderMeshes(boulders, shapes, scanned ?? (ball.material as THREE.Material), this.occlusionWorld, !scanned)) {
        mesh.castShadow = ball.castShadow;
        mesh.receiveShadow = true;
        this.disposables.push(mesh.geometry);
        for (const far of (mesh.userData.far as FarShape[] | undefined) ?? []) this.disposables.push(far.geometry);
        this.group.add(mesh);
        if (mesh instanceof THREE.InstancedMesh) this.instanced.push(mesh);
      }
      // The ball goes only once the rocks are in, so a slow download never blinks boulders out.
      ball.removeFromParent();
      ball.dispose();
      this.instanced = this.instanced.filter((m) => m !== ball);
    }
    this.rockSpheres = [];
  }

  /** What people left about, plain until its scans are here. See `Things.ts`. */
  private candles = { value: 0 };

  private buildThings(): void {
    const material = new THREE.MeshStandardMaterial({ color: 0x5b4330, roughness: 0.9 });
    this.disposables.push(material);
    this.showThings(thingMeshes(this.level, material, null));
  }

  private showThings(meshes: THREE.InstancedMesh[]): void {
    for (const mesh of meshes) {
      mesh.castShadow = this.profile.shadows;
      mesh.receiveShadow = true;
      this.group.add(mesh);
    }
    this.things = meshes;
  }

  private async upgradeThings(assets: AssetLibrary): Promise<void> {
    const quality = surfaceQualityFor(this.profile);
    if (this.things.length === 0 || !quality.textures) return;
    const [shapes, material] = await Promise.all([assets.loadMeshes('/models/props/things.glb'), thingMaterial(quality.normalMap)]);
    if (shapes.size === 0 || !material || this.disposed) {
      material?.dispose();
      return;
    }
    this.disposables.push(material);
    for (const old of this.things) {
      old.removeFromParent();
      old.geometry.dispose();
      old.dispose();
    }
    this.showThings(thingMeshes(this.level, material, shapes));
    // Not before the lanterns they stand in, which are closed boxes until then.
    const candles = candleFlames(this.level);
    if (!candles) return;
    this.candles = candles.time;
    this.disposables.push(candles.mesh.geometry, candles.mesh.material);
    this.group.add(candles.mesh);
  }

  /** Decorative props: instanced, budgeted by quality tier, sorted so nearby ones survive culling. */
  private buildProps(): void {
    const byKind = this.propsByKind();

    const matrix = new THREE.Matrix4();
    const position = new THREE.Vector3();
    const quaternion = new THREE.Quaternion();
    const scale = new THREE.Vector3();
    const up = new THREE.Vector3(0, 1, 0);

    for (const [kind, props] of byKind) {
      if (isPlantKind(kind)) {
        this.buildPlants(kind, props);
        continue;
      }
      const geometry = propGeometry(kind);
      if (!geometry) continue;
      this.disposables.push(geometry);
      const budget = Math.min(props.length, this.profile.foliageBudget);
      // White, because `instanceColor` below carries each prop's own tint and three.js multiplies
      // it into the diffuse term.
      const material = createSurfaceMaterial(PROP_SURFACES[kind] ?? 'foliage', surfaceQualityFor(this.profile), {
        color: 0xffffff,
        detailOnly: true,
        flatShading: true,
      });
      this.disposables.push(material);
      const mesh = new THREE.InstancedMesh(geometry, material, budget);
      mesh.castShadow = this.profile.shadows && kind !== 'bush';
      mesh.receiveShadow = true;
      mesh.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(budget * 3), 3);

      const color = new THREE.Color();
      for (let i = 0; i < budget; i++) {
        const prop = props[i] as PropInstance;
        position.set(prop.position.x, prop.position.y, prop.position.z);
        quaternion.setFromAxisAngle(up, prop.yaw);
        scale.setScalar(prop.scale);
        matrix.compose(position, quaternion, scale);
        mesh.setMatrixAt(i, matrix);
        color.setHex(propColor(kind, prop.tint));
        mesh.setColorAt(i, color);
      }
      mesh.instanceMatrix.needsUpdate = true;
      if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
      // Tagged so `upgradeProps` can retire exactly the kind it replaced, and no other.
      mesh.userData.kind = kind;
      this.group.add(mesh);
      this.instanced.push(mesh);
      this.proceduralProps.push(mesh);
    }
  }

  /** Everything sawn and nailed, as one mesh of boards. See `Timber.ts`. */
  private buildTimber(boxes: readonly BoxCollider[], posts: readonly CylinderCollider[], iron: readonly BoxCollider[]): void {
    const geometry = timberGeometry(boxes, this.level.seed, posts, iron);
    const quality = surfaceQualityFor(this.profile);
    // The lowest tier has no textures: the mean of the grain's own colour instead.
    const wood = quality.textures ? timberMaterial(this.level.id, quality.normalMap) : null;
    const material = wood?.material ?? new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.86, metalness: 0, color: 0x8a6a48 });
    this.disposables.push(geometry, wood ?? material);
    const mesh = new THREE.Mesh(geometry, material);
    mesh.castShadow = this.profile.shadows;
    mesh.receiveShadow = true;
    mesh.userData.kind = 'timber';
    this.group.add(mesh);
  }

  /** Roofs, tanks and yard walls of corrugated iron. See `Iron.ts`. */
  private buildIron(boxes: readonly BoxCollider[], tanks: readonly CylinderCollider[]): void {
    const geometry = ironGeometry(boxes, tanks, treeDetailFor(this.profile.foliageBudget));
    const material = ironMaterial();
    this.disposables.push(geometry, material);
    const mesh = new THREE.Mesh(geometry, material);
    mesh.castShadow = this.profile.shadows;
    mesh.receiveShadow = true;
    mesh.userData.kind = 'iron';
    this.group.add(mesh);
  }

  /** The rock this map is made of. */
  private nativeStone(): SurfaceMaterial {
    return this.level.colliders.some((c) => c.surface.material === 'redRock') ? 'redRock' : 'rock';
  }

  /** Toadstools, wildflowers, crystals and stalagmites. See `Plants.ts`. */
  private buildPlants(kind: PlantKind, props: readonly PropInstance[]): void {
    const lite = treeDetailFor(this.profile.foliageBudget) === 'lite';
    // Stone that grew out of this floor is this floor's stone.
    const material = kind === 'stalagmite' ? this.material(this.nativeStone()) : plantMaterial(kind);
    if (kind !== 'stalagmite') this.disposables.push(material);
    const budget = Math.min(props.length, this.profile.foliageBudget);
    const matrix = new THREE.Matrix4();
    for (let v = 0; v < PLANT_VARIANTS; v++) {
      const list = props.slice(0, budget).filter((_, i) => i % PLANT_VARIANTS === v);
      if (list.length === 0) continue;
      const geometry = plantGeometry(kind, v, lite);
      this.disposables.push(geometry);
      const mesh = new THREE.InstancedMesh(geometry, material, list.length);
      mesh.castShadow = this.profile.shadows && kind !== 'flower';
      mesh.receiveShadow = true;
      mesh.userData.kind = kind;
      list.forEach((prop, i) => {
        matrix.makeRotationY(prop.yaw).scale(new THREE.Vector3(prop.scale, prop.scale, prop.scale));
        mesh.setMatrixAt(i, matrix.setPosition(prop.position.x, prop.position.y, prop.position.z));
      });
      this.group.add(mesh);
      this.instanced.push(mesh);
    }
  }

  /** The bounce pads: giant toadstools, each stretched to the cylinder players land on. */
  private buildPads(pads: readonly CylinderCollider[]): void {
    const lite = treeDetailFor(this.profile.foliageBudget) === 'lite';
    const material = plantMaterial('pad');
    this.disposables.push(material);
    this.fitToCylinders(pads, bouncePadGeometry(lite, this.level.id === 'glacier-world'), material, 'pad');
  }

  /** Termite mounds, of the earth they stand on. */
  private buildMounds(mounds: readonly CylinderCollider[]): void {
    const lite = treeDetailFor(this.profile.foliageBudget) === 'lite';
    const material = this.material('redEarth');
    for (let v = 0; v < PLANT_VARIANTS; v++) {
      const list = mounds.filter((_, i) => i % PLANT_VARIANTS === v);
      if (list.length > 0) this.fitToCylinders(list, moundGeometry(v, lite), material, 'mound');
    }
  }

  /** One unit-cylinder shape stretched to each collider: what is drawn is what is stood on. */
  private fitToCylinders(list: readonly CylinderCollider[], geometry: THREE.BufferGeometry, material: THREE.Material, kind: string): void {
    this.disposables.push(geometry);
    const mesh = new THREE.InstancedMesh(geometry, material, list.length);
    mesh.castShadow = this.profile.shadows;
    mesh.receiveShadow = true;
    mesh.userData.kind = kind;
    const matrix = new THREE.Matrix4();
    list.forEach((pad, i) => {
      // Turned by its own id, so a row of them is not one shape stamped again and again.
      matrix.makeRotationY(pad.id * 2.4).scale(new THREE.Vector3(pad.radius, pad.halfHeight, pad.radius));
      mesh.setMatrixAt(i, matrix.setPosition(pad.center.x, pad.center.y, pad.center.z));
    });
    this.group.add(mesh);
    this.instanced.push(mesh);
  }

  private buildCheckpoints(): void {
    const geometry = new THREE.TorusGeometry(1.6, 0.14, 10, 48);
    this.disposables.push(geometry);
    for (const checkpoint of this.level.checkpoints) {
      const material = new THREE.MeshBasicMaterial({
        color: checkpoint.finish ? 0xffd166 : 0x4cc9f0,
        transparent: true,
        opacity: 0.75,
      });
      this.disposables.push(material);
      const ring = new THREE.Mesh(geometry, material);
      ring.position.set(checkpoint.position.x, checkpoint.position.y + 1.6, checkpoint.position.z);
      ring.rotation.x = Math.PI / 2;
      ring.visible = false; // shown only in parkour
      this.group.add(ring);
      ring.userData.loose = true; // It spins, and is only there in a race.
      this.checkpointRings.push(ring);
    }
  }

  /** Parkour shows the route; other modes hide it so the map reads clean. */
  setCheckpointsVisible(visible: boolean, activeIndex = -1): void {
    this.checkpointRings.forEach((ring, index) => {
      ring.visible = visible;
      const material = ring.material as THREE.MeshBasicMaterial;
      material.opacity = index === activeIndex ? 0.95 : 0.35;
    });
  }

  /** `shower`: how much of one is overhead, for the wind that comes with it. */
  animate(time: number, shower = 0): void {
    blow(time, shower);
    for (let i = 0; i < this.checkpointRings.length; i++) {
      const ring = this.checkpointRings[i] as THREE.Mesh;
      if (!ring.visible) continue;
      ring.rotation.z = time * 0.7 + i;
    }

    this.candles.value = time;

    // Water moves by its own clock (`Water.ts`): it is the only surface on a map that does.
    for (const mat of this.waterMaterials) {
      const clock = mat.userData.waterTime as { value: number } | undefined;
      if (clock) clock.value = time;
    }
    this.ripples.update(time);
    if (this.leafWind) this.leafWind.value = time;
  }

  /** How far a camera must see to show the land beyond the map from anywhere on it. */
  get viewReach(): number {
    return this.distantLand.reach;
  }

  dispose(): void {
    // Read by `upgradeProps`, which can still be awaiting a download when a player leaves.
    this.disposed = true;
    for (const pack of this.packs ?? []) pack.dispose();
    this.distantLand.dispose();
    this.horizon?.geometry.dispose();
    (this.horizon?.material as THREE.Material | undefined)?.dispose();
    for (const mesh of this.instanced) mesh.dispose();
    for (const item of this.disposables) item.dispose();
    for (const dispose of this.cageDisposers) dispose();
    this.group.clear();
  }
}

function propGeometry(kind: string): THREE.BufferGeometry | null {
  switch (kind) {
    case 'tree':
      return new THREE.ConeGeometry(3.2, 9, 7, 1);
    case 'palm':
      return new THREE.ConeGeometry(2.4, 6, 5, 1);
    case 'bush':
      return new THREE.IcosahedronGeometry(0.9, 0);
    case 'rock':
    case 'boulder':
      return new THREE.DodecahedronGeometry(1, 0);
    case 'vine':
      return new THREE.CylinderGeometry(0.06, 0.06, 2.4, 4);
    case 'banner':
      return new THREE.PlaneGeometry(1.2, 1.8);
    case 'torch':
      return new THREE.CylinderGeometry(0.08, 0.08, 1.1, 4);
    default:
      return null;
  }
}

function propColor(kind: string, tint: number): number {
  switch (kind) {
    case 'tree':
    case 'palm':
    case 'bush':
      return PROP_TINTS[tint % PROP_TINTS.length] ?? 0x3f8f4a;
    case 'rock':
    case 'boulder':
      return 0x7b7f86;
    case 'vine':
      return 0x7a5230;
    case 'banner':
      return [0xef476f, 0xffd166, 0x06d6a0][tint % 3] ?? 0xffd166;
    default:
      return 0xcccccc;
  }
}

const UP = new THREE.Vector3(0, 1, 0);

function siteKey(x: number, z: number): string {
  return `${x.toFixed(3)},${z.toFixed(3)}`;
}

/** Where the level has a tree trunk, keyed by its ground position. */
function trunkSites(level: LevelDef): Set<string> {
  return new Set(level.colliders.filter(isTrunk).map((c) => siteKey(c.center.x, c.center.z)));
}

/** Where the level has a boulder collider, keyed by its ground position. */
function rockSphereSites(level: LevelDef): Set<string> {
  const sites = new Set<string>();
  for (const collider of level.colliders) {
    if (isBoulder(collider)) sites.add(siteKey(collider.center.x, collider.center.z));
  }
  return sites;
}

/** The model a fallen log is drawn with. Its siblings have root flares and stubs a box cannot follow. */
export const LOG_MODEL = 'log-scan';
/** The ice tower models, `serac-1` to `serac-3`, made by `tools/blender/serac.py`. */
export const SERAC_MODEL = 'serac';
export const SERAC_VARIANTS = 3;
/** The deepest `tools/blender/serac.py` cuts into a tower, as a share of its half width. */
const SERAC_CARVE = 0.34;

/**
 * An ice tower model fitted to the unit box (±1 on every axis, the shape `placeLogs` scales to a
 * collider's half extents), then split so every triangle has its own normal: glacial ice breaks
 * along planes, and the shared normals `fillUnitCube` computes made the facets melt into wax.
 */
export function fitSerac(source: THREE.BufferGeometry): THREE.BufferGeometry {
  const filled = fillUnitCube(source);
  const faceted = filled.index ? filled.toNonIndexed() : filled;
  if (faceted !== filled) filled.dispose();
  // How far each point is cut back from the tower's face: the ice there is deeper in, and bluer.
  const at = faceted.getAttribute('position');
  const hollow = Float32Array.from({ length: at.count }, (_, i) => Math.min(1, (1 - Math.max(Math.abs(at.getX(i)), Math.abs(at.getZ(i)))) / SERAC_CARVE));
  faceted.setAttribute(HOLLOW_ATTRIBUTE, new THREE.BufferAttribute(hollow, 1));
  faceted.computeVertexNormals();
  faceted.computeBoundingBox();
  faceted.computeBoundingSphere();
  return faceted;
}

/**
 * A log model normalised so its **body** spans ±1 on every axis: its length along X, the ground
 * it lies on to the top of its bark along Y, and its girth along Z. Scaled by a fallen log's half
 * extents it then lies in that log's box, top to top.
 *
 * Not the bounding box, which is what `fillUnitCube` fits: `log-1` carries a knot and a broken
 * stub that reach 1.03 m and ±0.58 m where the bark is at 0.96 m and ±0.48 m, so fitted by its
 * bounds the bark sat inside the box and a player stood on air over it. Nor the highest vertex
 * along each stretch, which was the first fit: those are the bumps, and the bark a foot meets is
 * below them — measured 1.5–11 % of the radius low on top and 5–21 % narrow at the sides.
 *
 * So the bark is found the way a player meets it: rays down onto the centreline, and in from both
 * sides at mid-height, at sixteen stations along the length. The median of each is the body, so a
 * stub under one ray cannot move it, and a regenerated model still fits.
 */
export function fitLogBody(source: THREE.BufferGeometry): THREE.BufferGeometry {
  const geometry = source.clone();
  geometry.computeBoundingBox();
  const box = geometry.boundingBox as THREE.Box3;
  const length = Math.max(box.max.x - box.min.x, 1e-6);
  const centreZ = (box.min.z + box.max.z) / 2;
  const bottom = box.min.y;
  const probe = new THREE.Mesh(geometry, new THREE.MeshBasicMaterial({ side: THREE.DoubleSide }));
  const ray = new THREE.Raycaster();
  const stations = Array.from({ length: 16 }, (_, k) => box.min.x + ((k + 0.5) / 16) * length);
  const median = (values: number[], fallback: number): number => {
    const sorted = [...values].sort((a, b) => a - b);
    return sorted.length ? (sorted[sorted.length >> 1] as number) : fallback;
  };

  const tops: number[] = [];
  for (const x of stations) {
    ray.set(new THREE.Vector3(x, box.max.y + 1, centreZ), new THREE.Vector3(0, -1, 0));
    const hit = ray.intersectObject(probe)[0];
    if (hit) tops.push(hit.point.y);
  }
  const top = median(tops, box.max.y);
  const middle = (bottom + top) / 2;
  const sides: number[] = [];
  const reach = box.max.z - box.min.z + 1;
  for (const x of stations) {
    for (const side of [-1, 1]) {
      ray.set(new THREE.Vector3(x, middle, centreZ + side * reach), new THREE.Vector3(0, 0, -side));
      const hit = ray.intersectObject(probe)[0];
      if (hit) sides.push(Math.abs(hit.point.z - centreZ));
    }
  }
  const halfWidth = median(sides, (box.max.z - box.min.z) / 2);
  (probe.material as THREE.Material).dispose();

  geometry.translate(-(box.min.x + box.max.x) / 2, -(bottom + top) / 2, -centreZ);
  geometry.scale(2 / length, 2 / Math.max(top - bottom, 1e-6), 1 / Math.max(halfWidth, 1e-6));
  geometry.computeBoundingBox();
  geometry.computeBoundingSphere();
  return geometry;
}

/**
 * A copy of `source` centred on the origin and stretched to fill [-1, 1] on every axis, so that
 * scaling it by a collider's half extents makes its extremes the box's. Vertex colours are
 * dropped: the collider's material colours it.
 */
export function fillUnitCube(source: THREE.BufferGeometry): THREE.BufferGeometry {
  const geometry = source.clone();
  geometry.deleteAttribute('color');
  geometry.computeBoundingBox();
  const box = geometry.boundingBox as THREE.Box3;
  const centre = box.getCenter(new THREE.Vector3());
  const size = box.getSize(new THREE.Vector3());
  geometry.translate(-centre.x, -centre.y, -centre.z);
  geometry.scale(2 / Math.max(size.x, 1e-6), 2 / Math.max(size.y, 1e-6), 2 / Math.max(size.z, 1e-6));
  // The prop files ship without normals (a renderer computes flat ones, and it is a third of the
  // bytes), which is right for a prop's material and wrong for this one: the collider material
  // blends its triplanar normal map by the *vertex* normal, falls back to "straight up" when there
  // is none, and so lit every face of the rock as the same flat top — measured as a uniformly
  // white blob under the lab's light and a black one in the game's canyon.
  geometry.computeVertexNormals();
  geometry.computeBoundingBox();
  geometry.computeBoundingSphere();
  return geometry;
}

/**
 * The matrix a collider is drawn with, for the unit box/sphere/cylinder geometry this renderer
 * instances. Exported so `collider-render-agreement.test.ts` checks the transform that is really
 * drawn against the physics, rather than a copy of it that could drift the way the two once had:
 * physics applied the mirror of this rotation, and 222 boxes collided somewhere else.
 */
export function colliderMatrix(
  collider: Collider,
  out = new THREE.Matrix4(),
  position = new THREE.Vector3(),
  quaternion = new THREE.Quaternion(),
  scale = new THREE.Vector3(),
): THREE.Matrix4 {
  position.set(collider.center.x, collider.center.y, collider.center.z);
  quaternion.setFromAxisAngle(UP, collider.kind === 'box' ? collider.yaw : 0);
  if (collider.kind === 'box') scale.set(collider.half.x * 2, collider.half.y * 2, collider.half.z * 2);
  else if (collider.kind === 'sphere') scale.setScalar(collider.radius);
  else if (collider.kind === 'cylinder') scale.set(collider.radius, collider.halfHeight * 2, collider.radius);
  // Terrain is its own mesh in world coordinates (`terrainGeometry`), never an instance of a unit shape.
  else return out.identity();
  return out.compose(position, quaternion, scale);
}
