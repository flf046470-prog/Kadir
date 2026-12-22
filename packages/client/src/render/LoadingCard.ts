import * as THREE from 'three';

const WIDTH = 1.5;
const HEIGHT = 0.42;
const CANVAS_W = 1024;
const CANVAS_H = 288;
/** How far in front of the player it hangs. */
const DISTANCE = 1.7;

/**
 * What a headset is shown between two worlds: darkness, and a line of text hanging in front of the
 * player.
 *
 * Building a map holds the page for seconds, and the page is what draws the headset's frames. The last
 * one was left standing in front of the player's eyes: the old world, following every turn of the
 * head. Dark with a few words in it, a held frame is a cut between two places instead. A scene of its
 * own, because the one with the world in it is the one that is not ready to be drawn.
 */
export class LoadingCard {
  readonly scene = new THREE.Scene();
  private readonly canvas = document.createElement('canvas');
  private readonly texture: THREE.CanvasTexture;
  private readonly mesh: THREE.Mesh;

  constructor() {
    this.scene.background = new THREE.Color(0x060a07);
    this.canvas.width = CANVAS_W;
    this.canvas.height = CANVAS_H;
    this.texture = new THREE.CanvasTexture(this.canvas);
    this.texture.colorSpace = THREE.SRGBColorSpace;
    this.mesh = new THREE.Mesh(
      new THREE.PlaneGeometry(WIDTH, HEIGHT),
      new THREE.MeshBasicMaterial({ map: this.texture, transparent: true, toneMapped: false }),
    );
    this.scene.add(this.mesh);
  }

  /** Say this, level in front of somebody whose eye is here and who is looking that way. */
  place(text: string, eye: THREE.Vector3, looking: THREE.Vector3): void {
    const context = this.canvas.getContext('2d');
    if (context) {
      context.clearRect(0, 0, CANVAS_W, CANVAS_H);
      context.textAlign = 'center';
      context.textBaseline = 'middle';
      context.fillStyle = '#f2bd66';
      context.font = '800 92px system-ui, sans-serif';
      context.fillText('Kangaroo Chase', CANVAS_W / 2, 104);
      context.fillStyle = 'rgba(242, 247, 240, 0.85)';
      context.font = '500 48px system-ui, sans-serif';
      context.fillText(text, CANVAS_W / 2, 208);
      this.texture.needsUpdate = true;
    }
    this.mesh.position.copy(cardPosition(eye, looking));
    this.mesh.lookAt(eye);
  }

  dispose(): void {
    this.texture.dispose();
    this.mesh.geometry.dispose();
    (this.mesh.material as THREE.Material).dispose();
  }
}

/** In front of the eye and level with it, whichever way up the head is held. */
export function cardPosition(eye: THREE.Vector3, looking: THREE.Vector3): THREE.Vector3 {
  const level = Math.hypot(looking.x, looking.z);
  // Straight up or straight down is no direction to put it in; the world's own forward will do.
  const x = level > 1e-3 ? looking.x / level : 0;
  const z = level > 1e-3 ? looking.z / level : 1;
  return new THREE.Vector3(eye.x + x * DISTANCE, eye.y, eye.z + z * DISTANCE);
}
