import * as THREE from 'three';

/** Most rings at once: every player a room holds. */
const MOST = 40;

/**
 * Everybody's role ring in one draw. Each was a mesh of its own, drawn even with nothing to say, and a full room
 * asked a headset for 48 draws of 36 triangles.
 *
 * An avatar still holds its ring: where it lies, how big it is, its colour and how clear (`Avatar.roleMark`). This
 * only copies them.
 */
export class RoleRings {
  readonly mesh: THREE.InstancedMesh<THREE.RingGeometry, THREE.MeshStandardMaterial>;
  private readonly colour = new THREE.InstancedBufferAttribute(new Float32Array(MOST * 4), 4);

  constructor() {
    const geometry = ringGeometry();
    this.colour.setUsage(THREE.DynamicDrawUsage);
    geometry.setAttribute('color', this.colour);
    this.mesh = new THREE.InstancedMesh(geometry, new THREE.MeshStandardMaterial({ ...RING_LOOK, vertexColors: true }), MOST);
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.mesh.frustumCulled = false;
    this.mesh.visible = false;
    this.mesh.name = 'role-rings';
  }

  update(rings: Iterable<THREE.Mesh | null>): void {
    let n = 0;
    for (const ring of rings) {
      const material = ring?.material as THREE.MeshStandardMaterial | undefined;
      if (!ring?.visible || !ring.parent?.visible || !material || material.opacity <= 0 || n >= MOST) continue;
      ring.updateWorldMatrix(true, false);
      this.mesh.setMatrixAt(n, ring.matrixWorld);
      const { r, g, b } = material.color;
      this.colour.setXYZW(n++, r, g, b, material.opacity);
    }
    this.mesh.count = n;
    this.mesh.visible = n > 0;
    if (n === 0) return;
    this.mesh.instanceMatrix.needsUpdate = true;
    this.colour.needsUpdate = true;
  }

  dispose(): void {
    this.mesh.geometry.dispose();
    this.mesh.material.dispose();
    this.mesh.dispose();
  }
}

export const ringGeometry = (): THREE.RingGeometry => new THREE.RingGeometry(0.42, 0.56, 18);
const RING_LOOK = { transparent: true, side: THREE.DoubleSide, flatShading: true, roughness: 0.82 } as const;
