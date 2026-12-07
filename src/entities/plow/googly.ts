import * as THREE from 'three';
import type { PlowKind } from '../../config/plows';
import { GOOGLY_EYES } from '../plowModels';

/* Paint Shop "Googly Eyes" decal: two real 3D googly eyes on the plow's roof (GOOGLY_EYES in plowModels.ts says
 * where, per plow). Each eyeball is a white sphere, squashed a little front to back, with a dark rim round its
 * waist and a loose black pupil on BOTH faces (so the chase camera behind the plow and the Paint Shop turntable both
 * get a pair). The pupils share one offset per eye, driven by a spring-damper: they sag to the bottom at rest, lag
 * and slosh with the body's acceleration and turning, jump on hits / landings and bounce off the rim. The two eyes
 * are tuned apart so they never quite agree. Purely visual; allocation-free per frame. */

/** Pupil cap half-angle (rad) and its travel from the face axis at full deflection: 0.5 + 0.6 keeps every pupil
 *  well inside its own face (they never reach the rim at the waist, nor the other face's pupil). */
const PUPIL_HALF = 0.5;
const PUPIL_TRAVEL = 0.6;
/** Eyeball depth along the plow (fraction of the radius): a little flat, like the real thing. */
const EYE_DEPTH = 0.82;
/** Eye centre height above the roof point, in radii (the rest is sunk into the panel). */
const EYE_RISE = 0.72;
/** Rest point of the loose pupil (normalised offset; the rim is at 1): it sags toward the bottom. */
export const PUPIL_REST_Y = -0.38;
/** Rim bounce (fraction of the outward speed kept, reversed). */
const RIM_BOUNCE = 0.45;
/** Body acceleration (m/s²) -> pupil drive (normalised offset / s²), the cap on the acceleration read, and the gain on
 *  yaw acceleration (rad/s²). */
const ACC_GAIN = 1.5;
const ACC_MAX = 45;
const YAW_GAIN = 0.9;
const YAW_ACC_MAX = 40;
/** A frame that moves the plow further than this (m) is a teleport / respawn: re-prime instead of reading it. */
const TELEPORT = 4;

export interface PupilState {
  x: number;
  y: number;
  vx: number;
  vy: number;
  /** Spring stiffness (1/s²) and damping (1/s). */
  k: number;
  c: number;
}

/** One step of a pupil: a spring-damper toward the rest point, pushed by (ax, ay) (normalised offset / s²), kept
 *  inside the rim (|offset| <= 1) with a bounce. Pure (tests/cosmetics.test.ts). */
export function stepPupil(s: PupilState, dt: number, ax: number, ay: number): void {
  s.vx += (-s.k * s.x - s.c * s.vx + ax) * dt;
  s.vy += (-s.k * (s.y - PUPIL_REST_Y) - s.c * s.vy + ay) * dt;
  s.x += s.vx * dt;
  s.y += s.vy * dt;
  const d2 = s.x * s.x + s.y * s.y;
  if (d2 > 1) {
    const d = Math.sqrt(d2);
    const nx = s.x / d;
    const ny = s.y / d;
    s.x = nx;
    s.y = ny;
    const vn = s.vx * nx + s.vy * ny;
    if (vn > 0) {
      s.vx -= (1 + RIM_BOUNCE) * vn * nx;
      s.vy -= (1 + RIM_BOUNCE) * vn * ny;
    }
  }
}

const _d = new THREE.Vector3();
const _Y = new THREE.Vector3(0, 1, 0);

/** Shared by every plow wearing the eyes (never disposed: a handful of small buffers). */
let shared: { eye: THREE.BufferGeometry; pupil: THREE.BufferGeometry; rim: THREE.BufferGeometry; white: THREE.Material; black: THREE.Material; rimMat: THREE.Material } | null = null;
function assets(): NonNullable<typeof shared> {
  return (shared ??= {
    eye: new THREE.SphereGeometry(1, 28, 18),
    // A cap around +Y on a sphere just outside the eyeball: it hugs the surface wherever it is turned.
    pupil: new THREE.SphereGeometry(1.018, 24, 5, 0, Math.PI * 2, 0, PUPIL_HALF),
    rim: new THREE.TorusGeometry(1, 0.075, 8, 40),
    white: new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.18, metalness: 0, emissive: 0xffffff, emissiveIntensity: 0.14 }),
    black: new THREE.MeshStandardMaterial({ color: 0x0b0c0f, roughness: 0.35, metalness: 0 }),
    rimMat: new THREE.MeshStandardMaterial({ color: 0x30343c, roughness: 0.4, metalness: 0.2 }),
  });
}

export class GooglyEyes {
  readonly group = new THREE.Group();
  private readonly eyes: THREE.Group[] = [];
  /** Per eye: [front pupil, back pupil]. */
  private readonly pupils: [THREE.Mesh, THREE.Mesh][] = [];
  readonly state: PupilState[] = [
    { x: 0, y: PUPIL_REST_Y, vx: 0, vy: 0, k: 50, c: 3.1 },
    { x: 0, y: PUPIL_REST_Y, vx: 0, vy: 0, k: 68, c: 3.9 },
  ];
  // Motion read from the plow's position / yaw between frames.
  private primed = false;
  private px = 0;
  private py = 0;
  private pz = 0;
  private pvx = 0;
  private pvy = 0;
  private pvz = 0;
  private pyaw = 0;
  private pw = 0;
  private idleT = 0;

  constructor() {
    const a = assets();
    this.group.name = 'googlyEyes';
    for (let i = 0; i < 2; i++) {
      const eye = new THREE.Group();
      const ball = new THREE.Group();
      ball.scale.set(1, 1, EYE_DEPTH);
      ball.add(new THREE.Mesh(a.eye, a.white), new THREE.Mesh(a.rim, a.rimMat));
      const front = new THREE.Mesh(a.pupil, a.black);
      const back = new THREE.Mesh(a.pupil, a.black);
      ball.add(front, back);
      eye.add(ball);
      this.group.add(eye);
      this.eyes.push(eye);
      this.pupils.push([front, back]);
    }
    this.place();
  }

  /** Mount on `parent` (the plow body) at `kind`'s roof spot. A fresh pair gets a shake so it shows off. */
  attach(parent: THREE.Object3D, kind: PlowKind): void {
    const m = GOOGLY_EYES[kind];
    this.group.position.set(m.at[0], m.at[1], m.at[2]);
    for (let i = 0; i < 2; i++) {
      this.eyes[i].position.set(i === 0 ? -m.sep : m.sep, m.r * EYE_RISE, 0);
      this.eyes[i].scale.setScalar(m.r);
    }
    if (this.group.parent !== parent) {
      parent.add(this.group);
      this.primed = false;
      this.kick(1.2);
    }
  }

  detach(): void {
    this.group.removeFromParent();
  }

  get attached(): boolean {
    return this.group.parent !== null;
  }

  /** Throw both pupils about (hits, landings, a fresh pair). `amount` ~0.3 (nudge) .. 1.5 (wild). */
  kick(amount: number): void {
    for (const s of this.state) {
      s.vx += (Math.random() - 0.5) * 16 * amount;
      s.vy += (Math.random() * 10 - 2.5) * amount;
    }
  }

  /** Paint Shop turntable: nothing moves the parked plow, so the eyes get a little nudge every couple of seconds. */
  idle(dt: number): void {
    this.idleT -= dt;
    if (this.idleT > 0) return;
    this.idleT = 1.3 + Math.random() * 1.7;
    this.kick(0.45);
  }

  /** Per frame: the plow root's world position and its yaw (rad) this frame; `jolt` adds a kick (hits / landings). */
  update(dt: number, x: number, y: number, z: number, yaw: number, jolt = 0): void {
    if (dt <= 0) return;
    if (!this.primed || Math.abs(x - this.px) + Math.abs(z - this.pz) > TELEPORT) {
      this.primed = true;
      this.px = x;
      this.py = y;
      this.pz = z;
      this.pvx = this.pvy = this.pvz = 0;
      this.pyaw = yaw;
      this.pw = 0;
    }
    const vx = (x - this.px) / dt;
    const vy = (y - this.py) / dt;
    const vz = (z - this.pz) / dt;
    let ax = (vx - this.pvx) / dt;
    let ay = (vy - this.pvy) / dt;
    let az = (vz - this.pvz) / dt;
    let dyaw = yaw - this.pyaw;
    dyaw = Math.atan2(Math.sin(dyaw), Math.cos(dyaw));
    const w = dyaw / dt;
    const alpha = Math.max(-YAW_ACC_MAX, Math.min(YAW_ACC_MAX, (w - this.pw) / dt));
    this.px = x;
    this.py = y;
    this.pz = z;
    this.pvx = vx;
    this.pvy = vy;
    this.pvz = vz;
    this.pyaw = yaw;
    this.pw = w;
    ax = Math.max(-ACC_MAX, Math.min(ACC_MAX, ax));
    ay = Math.max(-ACC_MAX, Math.min(ACC_MAX, ay));
    az = Math.max(-ACC_MAX, Math.min(ACC_MAX, az));
    // Into the body's frame: lateral (local +X) and forward (local +Z).
    const c = Math.cos(yaw);
    const s = Math.sin(yaw);
    const lat = ax * c - az * s;
    const fwd = ax * s + az * c;
    // The pupil lags the body: pushed against the lateral / vertical acceleration; speeding up sinks it, braking
    // throws it up; a yaw kick slings it sideways (the way the back face, the one the chase camera sees, would go).
    const dx = -lat * ACC_GAIN + alpha * YAW_GAIN;
    const dy = -ay * ACC_GAIN - fwd * ACC_GAIN * 0.5;
    if (jolt > 0) this.kick(jolt);
    const h = Math.min(dt, 0.05) / 2;
    for (const st of this.state) {
      stepPupil(st, h, dx, dy);
      stepPupil(st, h, dx, dy);
    }
    this.place();
  }

  /** Turn each pupil cap to its offset (front face +Z, back face -Z; the same body-frame offset on both). */
  private place(): void {
    for (let i = 0; i < 2; i++) {
      const s = this.state[i];
      const th = Math.min(1, Math.hypot(s.x, s.y)) * PUPIL_TRAVEL;
      const phi = Math.atan2(s.y, s.x);
      const st = Math.sin(th);
      _d.set(st * Math.cos(phi), st * Math.sin(phi), Math.cos(th));
      this.pupils[i][0].quaternion.setFromUnitVectors(_Y, _d);
      _d.z = -_d.z;
      this.pupils[i][1].quaternion.setFromUnitVectors(_Y, _d);
    }
  }
}
