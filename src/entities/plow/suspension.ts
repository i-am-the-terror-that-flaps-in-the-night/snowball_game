import type { PlowKind } from '../../config/plows';

/*
 * Plow suspension (docs/motion-pass.md, part 1): a second-order spring-damper per axis on the visual body. Pure maths,
 * no three.js and no allocation per frame, so it unit-tests (tests/suspension.test.ts).
 *
 * Body space: +Z forward, +X left, +Y up (the plow's model space). Axes:
 *   heave  body height over its rest pose (m, + up; a landing pushes it down),
 *   pitch  rotation.x of the body (rad, + nose down: braking dives, throttle squats to -),
 *   roll   rotation.z of the body (rad, + raises the +X (left) side: a left turn rolls the body out to the right).
 * Each axis is x'' = w^2 (target - x) - 2 zeta w x' plus impulses: the targets come from the driving (longitudinal /
 * lateral acceleration, chassis bumps), the impulses from events (landings, hits, slams, dashes, ultimates). Slightly
 * under-damped, so a change overshoots once and settles. Outputs go through a soft cap (never past the per-plow limit)
 * and groundClamp (no footprint corner sinks more than the wheel travel, so nothing clips through the ground).
 */

export interface SuspensionTune {
  /** Natural frequency (Hz) and damping ratio (< 1 overshoots) of heave, and of pitch / roll. */
  heaveHz: number;
  heaveZeta: number;
  tiltHz: number;
  tiltZeta: number;
  /** Steady pitch per m/s^2 of forward acceleration (rad; the nose lifts) and of braking (rad; the nose dives). */
  squat: number;
  dive: number;
  /** Steady roll per m/s^2 of lateral acceleration (rad). Positive rolls the body out of the turn (a car); negative
   *  banks it into the turn (PHANTOM's hover). */
  roll: number;
  /** Heave per m/s^2 of the chassis' own vertical acceleration (bumps, crests, ramp toes); m / (m/s^2). */
  bump: number;
  /** Landing: heave speed (m/s, down) per m/s of touchdown speed, and nose-dip rate (rad/s) per m/s. */
  land: number;
  landPitch: number;
  /** Hit: tilt rate (rad/s) per m/s of knockback, away from the hit (the body leans along the shove). */
  shove: number;
  /** Kick (slam / dash / ult recoil): nose-up rate (rad/s) and heave speed (m/s, down) per unit kick. */
  kick: number;
  kickHeave: number;
  /** Caps on the outputs (soft: the approach to a cap is eased, never crossed). */
  maxPitch: number;
  maxRoll: number;
  maxSink: number;
  maxRise: number;
  /** How far a wheel / track can tuck up into its arch (m) and hang below its rest (m). */
  travel: number;
  droop: number;
  /** Contact footprint (body space): half track width, front / rear contact z. `rearSink` overrides the travel at the
   *  rear corners (ARSENAL hovers its rear on the gyro: that clearance, not a wheel, limits it). */
  hw: number;
  front: number;
  rear: number;
  rearSink?: number;
  /** PHANTOM: the body floats this high (m) over its wheels and bobs by `hoverBob` (m) at `hoverHz`. */
  hover?: number;
  hoverBob?: number;
  hoverHz?: number;
}

/* ------------------------------------------------------------------ the SUSPENSION table */

/** Shared wheel footprint (entities/plowModels.ts PLOW_WHEEL_POS: x +-0.95, z 1.45 / -1.25). */
const WHEELS = { hw: 0.95, front: 1.45, rear: -1.25 } as const;

/**
 * Per-plow tuning. Classic in between; VOLT-9 light and twitchy (quick, small); BRUTUS heavy and slow (low frequency,
 * big compression, little pitch); ISOTOPE soft with its load on the back (squats hard, slow to settle); ARSENAL stiff
 * (the gyro holds it level: small, fast); PHANTOM floaty (hovers, banks into turns, low damping).
 */
export const SUSPENSION: Readonly<Record<PlowKind, Readonly<SuspensionTune>>> = {
  classic: {
    heaveHz: 1.9, heaveZeta: 0.42, tiltHz: 1.6, tiltZeta: 0.45,
    squat: 0.0085, dive: 0.0045, roll: 0.0058, bump: 0.012,
    land: 0.14, landPitch: 0.02, shove: 0.34, kick: 1.2, kickHeave: 0.35,
    maxPitch: 0.17, maxRoll: 0.15, maxSink: 0.16, maxRise: 0.08,
    travel: 0.15, droop: 0.12, ...WHEELS,
  },
  volt: {
    heaveHz: 2.6, heaveZeta: 0.4, tiltHz: 2.3, tiltZeta: 0.42,
    squat: 0.0075, dive: 0.004, roll: 0.0048, bump: 0.01,
    land: 0.12, landPitch: 0.025, shove: 0.38, kick: 1.4, kickHeave: 0.3,
    maxPitch: 0.15, maxRoll: 0.14, maxSink: 0.12, maxRise: 0.07,
    travel: 0.12, droop: 0.1, ...WHEELS,
  },
  brute: {
    heaveHz: 1.25, heaveZeta: 0.38, tiltHz: 1.15, tiltZeta: 0.5,
    squat: 0.0058, dive: 0.0036, roll: 0.0036, bump: 0.014,
    land: 0.18, landPitch: 0.012, shove: 0.22, kick: 0.85, kickHeave: 0.55,
    maxPitch: 0.11, maxRoll: 0.1, maxSink: 0.2, maxRise: 0.07,
    travel: 0.2, droop: 0.06, hw: 1.18, front: 1.55, rear: -1.35,
  },
  isotope: {
    heaveHz: 1.45, heaveZeta: 0.36, tiltHz: 1.3, tiltZeta: 0.38,
    squat: 0.0105, dive: 0.004, roll: 0.0062, bump: 0.013,
    land: 0.16, landPitch: 0.01, shove: 0.34, kick: 1.1, kickHeave: 0.42,
    maxPitch: 0.18, maxRoll: 0.16, maxSink: 0.17, maxRise: 0.08,
    travel: 0.16, droop: 0.12, ...WHEELS,
  },
  arsenal: {
    heaveHz: 2.7, heaveZeta: 0.5, tiltHz: 2.6, tiltZeta: 0.55,
    squat: 0.0055, dive: 0.0034, roll: 0.003, bump: 0.008,
    land: 0.1, landPitch: 0.02, shove: 0.24, kick: 1.0, kickHeave: 0.25,
    maxPitch: 0.11, maxRoll: 0.09, maxSink: 0.1, maxRise: 0.06,
    travel: 0.1, droop: 0.08, hw: 1.24, front: 1.2, rear: -2.6, rearSink: 0.12,
  },
  revenant: {
    heaveHz: 1.0, heaveZeta: 0.32, tiltHz: 0.95, tiltZeta: 0.36,
    squat: 0.0075, dive: 0.005, roll: -0.0062, bump: 0.01,
    land: 0.13, landPitch: 0.015, shove: 0.34, kick: 1.0, kickHeave: 0.3,
    maxPitch: 0.16, maxRoll: 0.17, maxSink: 0.14, maxRise: 0.1,
    travel: 0.14, droop: 0.06, hw: 1.06, front: 1.45, rear: -1.25,
    hover: 0.12, hoverBob: 0.035, hoverHz: 0.55,
  },
};

/** Tuning for a kind (the Classic for anything unknown). */
export function suspensionTune(kind: PlowKind | string | undefined): Readonly<SuspensionTune> {
  return (kind && SUSPENSION[kind as PlowKind]) || SUSPENSION.classic;
}

/** A kind's tuning on a different body (the Brawl rivals: their own footprint, `k` x the size): the same frequencies
 *  and angles, lengths scaled by k, no hover, no special rear clearance. Allocates: call once per rig. */
export function scaledTune(base: Readonly<SuspensionTune>, hw: number, front: number, rear: number, k: number): SuspensionTune {
  return {
    ...base, hw, front, rear, rearSink: undefined, hover: undefined, hoverBob: undefined, hoverHz: undefined,
    travel: base.travel * k, droop: base.droop * k, maxSink: base.maxSink * k, maxRise: base.maxRise * k,
    land: base.land * k, kickHeave: base.kickHeave * k, bump: base.bump * k,
  };
}

/* ------------------------------------------------------------------ helpers */

/** Largest step (s) the integrator takes; a frame is split into equal substeps no longer than this. */
export const MAX_SUBSTEP = 1 / 120;
/** Frames longer than this (a tab hitch) are integrated as this long. */
export const MAX_FRAME = 0.1;
/** Input clamps: raw acceleration samples (m/s^2) before smoothing, and the smoothed value. */
const RAW_ACC = 140;
const MAX_ACC = 45;
/** Smoothing time constant (s) of the acceleration inputs (a one-frame speed jump reads as a short, strong push). */
const ACC_TAU = 0.05;
/** Share of a cap below which the soft cap is the identity. */
const KNEE = 0.6;

/** A raw acceleration sample, clamped (NaN / infinity read as 0). */
function clampRaw(a: number): number {
  return a > RAW_ACC ? RAW_ACC : a < -RAW_ACC ? -RAW_ACC : Number.isFinite(a) ? a : 0;
}

/** Soft cap: x below KNEE x cap passes through, above it eases toward the cap (never reaching it). */
export function softCap(x: number, cap: number): number {
  if (!(cap > 0)) return 0;
  const a = Math.abs(x);
  const k = KNEE * cap;
  if (a <= k) return x;
  const r = cap - k;
  return Math.sign(x) * (k + r * Math.tanh((a - k) / r));
}

/** Soft cap with different limits below (-lo) and above (+hi) zero. */
export function softCap2(x: number, lo: number, hi: number): number {
  return x < 0 ? softCap(x, lo) : softCap(x, hi);
}

/** Height change (m, + up) of the body-space point (x, 0, z) under a body pose (heave h, pitch p, roll r) applied as
 *  three.js does for an Euler 'XYZ' rotation (roll first, then pitch) on a translated group. */
export function contactDy(h: number, p: number, r: number, x: number, z: number): number {
  return h + x * Math.sin(r) * Math.cos(p) - z * Math.sin(p);
}

/**
 * Ground clamp: the extra lift (m, >= 0) the body needs so that no footprint corner of `t` sinks more than its travel
 * (the rear corners: `rearSink` when given). With the lift added to the heave, every wheel stays on or above the
 * ground once it has tucked up its full travel.
 */
export function groundClamp(t: Readonly<SuspensionTune>, h: number, p: number, r: number): number {
  let need = 0;
  for (let i = 0; i < 4; i++) {
    const x = i & 1 ? t.hw : -t.hw;
    const rearC = i >= 2;
    const z = rearC ? t.rear : t.front;
    const sink = rearC && t.rearSink !== undefined ? t.rearSink : t.travel;
    const d = contactDy(h, p, r, x, z) + sink;
    if (d < 0) need = Math.max(need, -d);
  }
  return need;
}

/** A wheel's tuck (m, + up into the arch) at body-space (x, z) for a body pose: what keeps it on the ground, within
 *  [-droop, travel]. */
export function wheelLift(t: Readonly<SuspensionTune>, h: number, p: number, r: number, x: number, z: number): number {
  const d = -contactDy(h, p, r, x, z);
  return d > t.travel ? t.travel : d < -t.droop ? -t.droop : d;
}

/* ------------------------------------------------------------------ the spring state */

/** One body's suspension state (a few floats; allocate once per plow / rival). */
export class Suspension {
  heave = 0;
  heaveV = 0;
  pitch = 0;
  pitchV = 0;
  roll = 0;
  rollV = 0;
  /** Smoothed longitudinal / lateral / vertical chassis acceleration (m/s^2). */
  aLong = 0;
  aLat = 0;
  aVert = 0;
  /** 0..1 eased "in the air" (wheels hang at full droop). */
  air = 0;
  /** Seconds of hover bob (PHANTOM). */
  bobT = 0;

  reset(): void {
    this.heave = this.heaveV = this.pitch = this.pitchV = this.roll = this.rollV = 0;
    this.aLong = this.aLat = this.aVert = 0;
    this.air = 0;
  }

  /** At rest with nothing moving (lets callers skip uploads). */
  get settled(): boolean {
    return Math.abs(this.heave) + Math.abs(this.pitch) + Math.abs(this.roll) < 1e-5 &&
      Math.abs(this.heaveV) + Math.abs(this.pitchV) + Math.abs(this.rollV) < 1e-4 && this.air < 1e-3;
  }

  /**
   * Advance by dt. `aLong`: forward acceleration (m/s^2, + speeding up); `aLat`: lateral acceleration toward +X (m/s^2;
   * speed x yaw rate); `aVert`: the chassis' vertical acceleration (m/s^2; 0 in the air); `airborne`: no ground
   * contact (no driving forces, the wheels hang).
   */
  step(t: Readonly<SuspensionTune>, dt: number, aLong: number, aLat: number, aVert: number, airborne: boolean): void {
    if (!(dt > 0)) return;
    const d = Math.min(dt, MAX_FRAME);
    const k = 1 - Math.exp(-d / ACC_TAU);
    if (airborne) {
      this.aLong += (0 - this.aLong) * k;
      this.aLat += (0 - this.aLat) * k;
      this.aVert += (0 - this.aVert) * k;
    } else {
      this.aLong += (clampRaw(aLong) - this.aLong) * k;
      this.aLat += (clampRaw(aLat) - this.aLat) * k;
      this.aVert += (clampRaw(aVert) - this.aVert) * k;
    }
    this.air += ((airborne ? 1 : 0) - this.air) * Math.min(1, d * (airborne ? 6 : 20));
    const al = Math.max(-MAX_ACC, Math.min(MAX_ACC, this.aLong));
    const at = Math.max(-MAX_ACC, Math.min(MAX_ACC, this.aLat));
    const av = Math.max(-MAX_ACC, Math.min(MAX_ACC, this.aVert));
    // Targets: throttle squats (nose up, -), braking dives (+); a turn rolls; a bump presses the body down.
    const pitchT = al >= 0 ? -al * t.squat : -al * t.dive;
    const rollT = at * t.roll;
    const heaveT = -av * t.bump;
    const wh = 2 * Math.PI * t.heaveHz;
    const wt = 2 * Math.PI * t.tiltHz;
    const n = Math.max(1, Math.ceil(d / MAX_SUBSTEP));
    const h = d / n;
    for (let i = 0; i < n; i++) {
      this.heaveV += (wh * wh * (heaveT - this.heave) - 2 * t.heaveZeta * wh * this.heaveV) * h;
      this.heave += this.heaveV * h;
      this.pitchV += (wt * wt * (pitchT - this.pitch) - 2 * t.tiltZeta * wt * this.pitchV) * h;
      this.pitch += this.pitchV * h;
      this.rollV += (wt * wt * (rollT - this.roll) - 2 * t.tiltZeta * wt * this.rollV) * h;
      this.roll += this.rollV * h;
    }
    // Bump stops: the state never winds up far past its cap (a stop kills the speed into it).
    this.heave = stop(this, 'heave', 'heaveV', -1.4 * t.maxSink, 1.4 * t.maxRise);
    this.pitch = stop(this, 'pitch', 'pitchV', -1.4 * t.maxPitch, 1.4 * t.maxPitch);
    this.roll = stop(this, 'roll', 'rollV', -1.4 * t.maxRoll, 1.4 * t.maxRoll);
    if (t.hover) this.bobT += d;
  }

  /** Touchdown at `speed` m/s (down): compress, dip the nose. `scale`: kick strength (Settings: reduce shake). */
  land(t: Readonly<SuspensionTune>, speed: number, scale = 1): void {
    const v = Math.max(0, Math.min(25, speed)) * scale;
    this.heaveV -= v * t.land;
    this.pitchV += v * t.landPitch;
    this.air = 0;
  }

  /** A hit shoving the hull at (lx, lz) m/s in body space (+X left, +Z forward): the body leans along the shove. */
  shove(t: Readonly<SuspensionTune>, lx: number, lz: number, scale = 1): void {
    const g = t.shove * scale;
    // Limit a single shove (a huge knockback still only throws the body to its cap).
    const m = Math.hypot(lx, lz);
    const f = m > 16 ? 16 / m : 1;
    this.pitchV += lz * f * g;
    this.rollV -= lx * f * g;
    this.heaveV -= Math.min(16, m) * g * 0.12;
  }

  /** Recoil kick of `amount` (0..1+): slams, dashes, wall hits, ultimates. Nose up and a press down. */
  kick(t: Readonly<SuspensionTune>, amount: number, scale = 1): void {
    const a = Math.max(0, Math.min(1.5, amount)) * scale;
    this.pitchV -= a * t.kick;
    this.heaveV -= a * t.kickHeave;
  }

  /** The capped output pose (body space; the hover is separate: hoverY). */
  outHeave(t: Readonly<SuspensionTune>): number {
    return softCap2(this.heave, t.maxSink, t.maxRise);
  }
  /** PHANTOM's float over its wheels (with its slow bob); 0 for the rest. The wheels float with the body. */
  hoverY(t: Readonly<SuspensionTune>): number {
    return t.hover ? t.hover + (t.hoverBob ?? 0) * Math.sin(this.bobT * 2 * Math.PI * (t.hoverHz ?? 0.5)) : 0;
  }
  outPitch(t: Readonly<SuspensionTune>): number {
    return softCap(this.pitch, t.maxPitch);
  }
  outRoll(t: Readonly<SuspensionTune>): number {
    return softCap(this.roll, t.maxRoll);
  }

  /** The ground clamp lifted the body by `lift` m: a bump stop (no more speed down into the ground). */
  bump(lift: number): void {
    if (lift > 0) {
      this.heave += lift;
      if (this.heaveV < 0) this.heaveV = 0;
    }
  }
}

function stop(s: Suspension, x: 'heave' | 'pitch' | 'roll', v: 'heaveV' | 'pitchV' | 'rollV', lo: number, hi: number): number {
  const val = s[x];
  if (val < lo) {
    if (s[v] < 0) s[v] = 0;
    return lo;
  }
  if (val > hi) {
    if (s[v] > 0) s[v] = 0;
    return hi;
  }
  return val;
}
