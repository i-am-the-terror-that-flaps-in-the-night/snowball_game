import * as THREE from 'three';
import type { SnowFieldAPI } from '../../core/types';
import type { Terrain } from '../../world/Terrain';
import { floorTop } from '../combat/shared';
import { currentPreset } from '../../core/settings';
import { FireSprites, K_EMBER, K_GLOW, K_PUFF, K_TONGUE } from '../../fx/fireFx';

/* The Classic Plow's SPACE kit visuals (world space, owned by the Plow): the PLOW RUSH telegraph (a ground line from the
 * blade to the landing point, a landing ring and a charge aura under the hull) and the blade fire (blaze: the blade
 * heats up while the rush charges, then streams flame trails off both blade edges while it rushes). It is
 * driven from plain numbers, so a Duel puppet replays them from its snapshot fields exactly like the host's plow. */

/** Telegraph strip segments (the line is draped over the floor / snow, one height sample per vertex pair). */
const SEG = 24;
const LINE_W = 0.55;
const LIFT = 0.12;
/** Blade fire (fx/fireFx.ts sprites, built on the first rush): billows a second off EACH blade edge while rushing,
 *  embers a second, flame tongues a second licking off a charging blade (x charge), the sprite cap, and the height of
 *  the trails above the floor (m: the blade's middle, clear of the hull's flanks). */
const BLAZE_RATE = 110;
const BLAZE_EMBER_RATE = 45;
const CHARGE_LICK_RATE = 16;
const BLAZE_CAP = 360;
const BLAZE_Y = 0.6;

const rnd = (a: number, b: number) => a + Math.random() * (b - a);

export class RushFx {
  private readonly lineGeo = new THREE.BufferGeometry();
  private readonly linePos = new Float32Array((SEG + 1) * 2 * 3);
  // Normal blending in saturated colours: additive white would vanish on the snow (the other pilot must read it).
  private readonly lineMat = new THREE.MeshBasicMaterial({ color: 0x2b9bff, transparent: true, opacity: 0, depthWrite: false, side: THREE.DoubleSide });
  private readonly line: THREE.Mesh;
  private readonly endMat = new THREE.MeshBasicMaterial({ color: 0x1a7fff, transparent: true, opacity: 0, depthWrite: false, side: THREE.DoubleSide });
  private readonly end: THREE.Mesh;
  private readonly auraMat = new THREE.MeshBasicMaterial({ color: 0x2b9bff, transparent: true, opacity: 0, depthWrite: false, side: THREE.DoubleSide });
  private readonly aura: THREE.Mesh;
  private time = 0;
  private fire: FireSprites | null = null;
  private blazeAcc = 0;
  private emberAcc = 0;
  private lickAcc = 0;

  constructor(private readonly scene: THREE.Scene) {
    this.lineGeo.setAttribute('position', new THREE.BufferAttribute(this.linePos, 3));
    const idx: number[] = [];
    for (let i = 0; i < SEG; i++) {
      const a = i * 2;
      idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
    }
    this.lineGeo.setIndex(idx);
    this.line = new THREE.Mesh(this.lineGeo, this.lineMat);
    this.line.frustumCulled = false;
    this.line.renderOrder = 3;
    this.line.visible = false;
    scene.add(this.line);

    const endGeo = new THREE.RingGeometry(0.82, 1, 40);
    endGeo.rotateX(-Math.PI / 2);
    this.end = new THREE.Mesh(endGeo, this.endMat);
    this.end.renderOrder = 3;
    this.end.visible = false;
    scene.add(this.end);

    const auraGeo = new THREE.RingGeometry(2.2, 2.9, 40);
    auraGeo.rotateX(-Math.PI / 2);
    this.aura = new THREE.Mesh(auraGeo, this.auraMat);
    this.aura.renderOrder = 3;
    this.aura.visible = false;
    scene.add(this.aura);
  }

  /**
   * Telegraph for a rush being charged: `charge` 0..1 (< 0 hides it), the line from the blade tip (tx, tz) along the
   * heading for `dist` m, the landing ring sized `ringR`, the aura round the hull at (px, pz). Heights follow the floor
   * of the plow's level (feet `y`).
   */
  telegraph(dt: number, charge: number, dist: number, ringR: number, heading: number, px: number, pz: number, tx: number, tz: number, y: number, terrain: Terrain | undefined, snow: SnowFieldAPI | null | undefined): void {
    this.time += dt;
    if (charge < 0 || dist <= 0) {
      this.line.visible = this.end.visible = this.aura.visible = false;
      return;
    }
    const fx = Math.sin(heading);
    const fz = Math.cos(heading);
    const rx = fz * LINE_W * 0.5;
    const rz = -fx * LINE_W * 0.5;
    const p = this.linePos;
    for (let i = 0; i <= SEG; i++) {
      const k = (i / SEG) * dist;
      const x = tx + fx * k;
      const z = tz + fz * k;
      const h = floorTop(terrain, snow, y, x, z) + LIFT;
      const o = i * 6;
      p[o] = x - rx;
      p[o + 1] = h;
      p[o + 2] = z - rz;
      p[o + 3] = x + rx;
      p[o + 4] = h;
      p[o + 5] = z + rz;
    }
    (this.lineGeo.getAttribute('position') as THREE.BufferAttribute).needsUpdate = true;
    this.lineGeo.computeBoundingSphere();
    const pulse = 0.5 + 0.5 * Math.sin(this.time * (8 + 10 * charge));
    this.line.visible = true;
    this.lineMat.opacity = 0.35 + 0.35 * charge + 0.15 * pulse;
    // Full charge: hazard yellow (the rush will go the whole 20 m / as far as the meter pays).
    const full = charge >= 1;
    this.lineMat.color.setHex(full ? 0xffc21a : 0x2b9bff);
    this.endMat.color.setHex(full ? 0xffb000 : 0x1a7fff);
    const ex = tx + fx * dist;
    const ez = tz + fz * dist;
    this.end.visible = true;
    this.end.position.set(ex, floorTop(terrain, snow, y, ex, ez) + LIFT, ez);
    this.end.scale.setScalar(Math.max(0.8, ringR) * (1 + 0.06 * pulse));
    this.endMat.opacity = 0.5 + 0.3 * charge + 0.2 * pulse;
    this.aura.visible = true;
    this.aura.position.set(px, floorTop(terrain, snow, y, px, pz) + LIFT, pz);
    this.aura.scale.setScalar(0.8 + 0.25 * charge + 0.04 * pulse);
    this.auraMat.opacity = 0.25 + 0.4 * charge * (0.6 + 0.4 * pulse);
    this.auraMat.color.setHex(full ? 0xffc21a : 0x2b9bff);
  }

  /**
   * Blade fire, every frame (own plow and Duel puppet alike): `charge` 0..1 while a rush charges (< 0: not charging),
   * `rushing` while it rushes; blade tip (tx, ty, tz) on the floor, `heading`, blade width `bladeW` m. Charging, the
   * blade glows hotter with the charge and flames lick up off it; rushing, it is white-hot and both edges stream
   * flame trails (billows left in the air behind the plow, cooling from white-hot to soot) and embers.
   */
  blaze(dt: number, charge: number, rushing: boolean, tx: number, ty: number, tz: number, heading: number, bladeW: number): void {
    if (!this.fire) {
      if (charge < 0 && !rushing) return;
      this.fire = new FireSprites(this.scene, BLAZE_CAP);
    }
    const f = this.fire;
    if (rushing || charge > 0.05) {
      const fx = Math.sin(heading);
      const fz = Math.cos(heading);
      // the blade's right (+) / left (-) edge
      const rx = fz;
      const rz = -fx;
      const hw = bladeW * 0.5;
      const y = ty + BLAZE_Y;
      const sc = currentPreset().fxScale;
      const k = rushing ? 1 : charge;
      // the blade glowing: halos along it (hotter with the charge)
      for (let i = -1; i <= 1; i++) f.draw(K_GLOW, tx + rx * hw * i * 0.8, y, tz + rz * hw * i * 0.8, rushing ? 1.5 : 0.8 + 0.6 * k, 0.55 + 0.45 * k, 1, rushing ? 0.8 : 0.3 + 0.4 * k);
      if (rushing) {
        this.blazeAcc += dt * BLAZE_RATE * sc;
        while (this.blazeAcc >= 1) {
          this.blazeAcc -= 1;
          for (let side = -1; side <= 1; side += 2) {
            const ex = tx + rx * hw * side - fx * rnd(0, 0.4);
            const ez = tz + rz * hw * side - fz * rnd(0, 0.4);
            const out = rnd(0.5, 2.2) * side;
            f.emit(K_PUFF, ex, y + rnd(-0.15, 0.25), ez, -fx * rnd(1, 3) + rx * out, rnd(0.8, 2.2), -fz * rnd(1, 3) + rz * out,
              rnd(0.28, 0.4), rnd(0.4, 0.5), rnd(1, 1.4), 1.05, 0.12, 0.32, 1, -3, 2);
          }
        }
        this.emberAcc += dt * BLAZE_EMBER_RATE * sc;
        while (this.emberAcc >= 1) {
          this.emberAcc -= 1;
          const side = Math.random() < 0.5 ? -1 : 1;
          const i = f.emit(K_EMBER, tx + rx * hw * side, y, tz + rz * hw * side, -fx * rnd(5, 10) + rx * side * rnd(1, 4), rnd(1, 4), -fz * rnd(5, 10) + rz * side * rnd(1, 4),
            rnd(0.3, 0.55), 0.06, 0.04, 1, 0.55, 1, 1, 6, 1);
          f.dir(i, 0, 0, 0, 0.25);
        }
      } else {
        this.lickAcc += dt * CHARGE_LICK_RATE * k * sc;
        while (this.lickAcc >= 1) {
          this.lickAcc -= 1;
          const s = rnd(-1, 1) * hw;
          const i = f.emit(K_TONGUE, tx + rx * s, ty + 0.35, tz + rz * s, 0, 0, 0, rnd(0.22, 0.34), rnd(0.25, 0.4), 0.3, 0.75 + 0.25 * k, 0.6, 0.5, 0.9);
          f.dir(i, -fx * 0.3, 0, -fz * 0.3, 0.5 + 0.8 * k);
        }
      }
    }
    f.update(dt);
  }

  hide(): void {
    this.line.visible = this.end.visible = this.aura.visible = false;
    this.fire?.clear();
  }
}
