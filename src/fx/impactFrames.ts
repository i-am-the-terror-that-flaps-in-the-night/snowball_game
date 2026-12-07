import * as THREE from 'three';

/* Impact frames (docs/motion-pass.md part 4): on the strongest hits the victim's whole body draws in pure, unlit
 * white for a couple of rendered frames (an anime "impact frame"), while the hit-stop freezes the sparks around it.
 *
 * WhiteFrames swaps every opaque surface mesh of a rig to one shared unlit white material and back. Frames are counted
 * per tick() (one per rendered frame), not in sim time, so a hit-stop can't stretch them. The mesh list is collected
 * on the first trigger (one small array per rig, never per frame). Shadow-only proxies and see-through parts (glass,
 * ice crust, glows) keep their own materials. The material and its instanced twin are compiled at load
 * (impactWhiteWarm, in EnemyManager.warmSet). */

let _white: THREE.MeshBasicMaterial | null = null;

/** The shared unlit white (never disposed). */
export function impactWhiteMaterial(): THREE.MeshBasicMaterial {
  return (_white ??= new THREE.MeshBasicMaterial({ color: 0xffffff, name: 'impactWhite' }));
}

/** Warm-up stand-ins (render/warmup.ts): the white on a plain mesh and on an InstancedMesh (wheel sets), off-scene. */
export function impactWhiteWarm(): THREE.Object3D[] {
  const geo = new THREE.BoxGeometry(1, 1, 1);
  const im = new THREE.InstancedMesh(geo, impactWhiteMaterial(), 1);
  im.count = 1;
  return [new THREE.Mesh(geo, impactWhiteMaterial()), im];
}

export class WhiteFrames {
  private meshes: THREE.Mesh[] | null = null;
  private mats: (THREE.Material | THREE.Material[])[] = [];
  /** Rendered frames left in white (0 = off). */
  frames = 0;

  constructor(private readonly root: THREE.Object3D) {}

  get on(): boolean {
    return this.frames > 0;
  }

  /** Go white now (this frame counts) for `frames` rendered frames in all. */
  trigger(frames: number): void {
    if (frames <= 0) return;
    if (this.frames <= 0) this.swap(true);
    this.frames = Math.max(this.frames, frames);
  }

  /** Once per rendered frame, before the render: counts the white frames down and restores the paint after them. */
  tick(): void {
    if (this.frames <= 0) return;
    if (--this.frames <= 0) this.swap(false);
  }

  /** Back to the real materials now (a rig being reused or disposed). */
  restore(): void {
    if (this.frames > 0) {
      this.frames = 0;
      this.swap(false);
    }
  }

  private swap(white: boolean): void {
    if (!this.meshes) {
      this.meshes = [];
      this.root.traverse((o) => {
        const m = o as THREE.Mesh;
        if (!m.isMesh || Array.isArray(m.material)) return;
        const mat = m.material as THREE.Material;
        if (mat.colorWrite === false || mat.name === 'shadowProxy' || mat.transparent) return;
        this.meshes!.push(m);
      });
    }
    const w = impactWhiteMaterial();
    const list = this.meshes;
    if (white) {
      this.mats.length = list.length;
      for (let i = 0; i < list.length; i++) {
        this.mats[i] = list[i].material;
        list[i].material = w;
      }
    } else {
      for (let i = 0; i < list.length; i++) if (list[i].material === w) list[i].material = this.mats[i];
    }
  }
}
