/* Bot hit reactions and impact tiers (docs/motion-pass.md parts 2 and 4). Pure: no THREE, no allocation per hit or
 * per frame (tests/motionPass.test.ts).
 *
 * HitReact is a per-bot visual spring state (a few floats): a hit kicks it in the push direction (away from the
 * attacker) scaled by damage / mass, and the body tilts away and springs back (slightly under-damped: it overshoots
 * once and settles), recoils a little, squashes on heavy hits and shakes (a stagger) on big ones. The owner applies
 * the output to rig.body (EnemyManager.render) on top of its own pose; gameplay never reads it.
 *
 * impactTier() maps a hit to one of four strength tiers that drive the sparks, the squash / stagger, the hit-stop
 * and the white impact frames (impactFrames), and that the camera can read (the 'impact' event, core/events.ts). */

/** Impact tiers. */
export const TIER_TAP = 0;
export const TIER_HIT = 1;
export const TIER_HEAVY = 2;
export const TIER_SMASH = 3;

/* ------------------------------------------------------------------ tuning (docs/motion-pass.md "what's tuned where") */

/** Damage that gives a reaction of strength 1 on a mass-1 bot; heavier bots need damage x mass^MASS_EXP. */
export const REACT_DMG = 12;
export const MASS_EXP = 0.6;
/** Strength cap (one hit never throws the body further than this many "units"). */
export const MAX_STRENGTH = 2.5;
/** Spring frequency (Hz) of a mass-1 bot; heavier bots are slower (FREQ / mass^FREQ_EXP), and the damping ratio
 *  (under 1: overshoots once, then settles). */
export const FREQ = 3.4;
export const FREQ_EXP = 0.22;
export const ZETA = 0.34;
/** Tilt away from the hit (rad per strength unit) and its cap, minions / bosses. */
export const TILT_PER = 0.22;
export const TILT_MAX = 0.42;
export const TILT_MAX_BOSS = 0.14;
/** Positional recoil along the push (m per strength unit, x the bot's radius) and its cap (m). */
export const RECOIL_PER = 0.2;
export const RECOIL_MAX = 0.4;
export const RECOIL_MAX_BOSS = 0.3;
/** Squash on heavy hits (share of the height lost; the width bulges half as much), minions / bosses. */
export const SQUASH_HEAVY = 0.14;
export const SQUASH_SMASH = 0.22;
export const SQUASH_BOSS = 0.07;
/** Stagger shake (rad of jitter) on heavy / smash hits, its frequency (Hz) and decay (1/s). Bosses take half. */
export const SHAKE_HEAVY = 0.07;
export const SHAKE_SMASH = 0.12;
export const SHAKE_HZ = 9;
export const SHAKE_DECAY = 7;
/** Reduce camera shake: share of every body kick kept. */
export const REDUCED_KICK = 0.35;
/** Spring substep (s) and the longest frame simulated (a hitch beyond it is dropped). */
const SUB = 1 / 120;
const MAX_FRAME = 0.1;

/** Strength (0..MAX_STRENGTH) of a hit of `damage` on a bot of `mass`. */
export function reactStrength(damage: number, mass: number): number {
  if (!(damage > 0)) return 0;
  return Math.min(MAX_STRENGTH, damage / (REACT_DMG * Math.pow(Math.max(0.2, mass), MASS_EXP)));
}

/** Settings → body-kick scale: Reduce camera shake keeps REDUCED_KICK of every kick. */
export function bodyKickScale(s: { reduceShake: boolean }): number {
  return s.reduceShake ? REDUCED_KICK : 1;
}

export class HitReact {
  /** Tilt (rad, body x / z rotation), recoil (m, body-local x / z) and squash (share), each a spring (value + rate). */
  pitch = 0;
  pitchV = 0;
  roll = 0;
  rollV = 0;
  ox = 0;
  oxV = 0;
  oz = 0;
  ozV = 0;
  squash = 0;
  squashV = 0;
  /** Stagger: shake amplitude (rad, decaying) and its phase clock (s). */
  shake = 0;
  shakeT = 0;
  /** Output: stagger jitter this frame (yaw rad, sideways m); written by step(). */
  jitterYaw = 0;
  jitterX = 0;
  // tuning (configure)
  omega = 2 * Math.PI * FREQ;
  zeta = ZETA;
  tiltMax = TILT_MAX;
  recoilMax = RECOIL_MAX;
  radius = 1;
  boss = false;

  /** Tune for a bot of `mass` and collision `radius` (bosses react less: lower caps). */
  configure(mass: number, radius: number, boss: boolean): this {
    this.omega = (2 * Math.PI * FREQ) / Math.pow(Math.max(0.2, mass), FREQ_EXP);
    this.zeta = ZETA;
    this.boss = boss;
    this.radius = radius;
    this.tiltMax = boss ? TILT_MAX_BOSS : TILT_MAX;
    this.recoilMax = boss ? RECOIL_MAX_BOSS : RECOIL_MAX;
    return this;
  }

  /**
   * A hit pushing the bot along body-local (lx, lz) (unit, away from the attacker) with `strength` (reactStrength)
   * and impact `tier`; `scale` = bodyKickScale (Reduce camera shake).
   */
  kick(lx: number, lz: number, strength: number, tier: number, scale = 1): void {
    const s = Math.max(0, strength) * scale;
    if (!(s > 0)) return;
    const l = Math.hypot(lx, lz);
    if (l > 1e-6) {
      lx /= l;
      lz /= l;
    } else {
      lx = 0;
      lz = -1;
    }
    // Peak of an under-damped spring kicked from rest ~ v0 / omega * PEAK: aim the kick at the wanted amplitude.
    const v = this.omega / PEAK;
    const tilt = Math.min(this.tiltMax * scale, s * TILT_PER);
    // top of the body moves away from the hit: +rot.x leans the top to +z, -rot.z leans it to +x
    this.pitchV += lz * tilt * v;
    this.rollV -= lx * tilt * v;
    const rec = Math.min(this.recoilMax * scale, s * RECOIL_PER * this.radius);
    this.oxV += lx * rec * v;
    this.ozV += lz * rec * v;
    if (tier >= TIER_HEAVY) {
      const sq = (this.boss ? SQUASH_BOSS : tier >= TIER_SMASH ? SQUASH_SMASH : SQUASH_HEAVY) * scale;
      // squash at once (it reads in a still), then spring back through a little stretch
      this.squash = Math.max(this.squash, sq);
      this.squashV = Math.min(this.squashV, 0);
      const sh = (tier >= TIER_SMASH ? SHAKE_SMASH : SHAKE_HEAVY) * (this.boss ? 0.5 : 1) * scale;
      if (sh > this.shake) {
        this.shake = sh;
        this.shakeT = 0;
      }
    }
    this.clampState();
  }

  /** Advance the springs by `dt` (s). */
  step(dt: number): void {
    if (!(dt > 0)) return;
    let left = Math.min(dt, MAX_FRAME);
    const w2 = this.omega * this.omega;
    const c = 2 * this.zeta * this.omega;
    // the squash spring is a little stiffer (a quick pop back)
    const sw2 = w2 * 1.8;
    const sc = c * Math.sqrt(1.8);
    while (left > 1e-9) {
      const h = Math.min(SUB, left);
      left -= h;
      // semi-implicit Euler (stable for omega * h < 2; omega * SUB stays < 0.3)
      this.pitchV += (-w2 * this.pitch - c * this.pitchV) * h;
      this.pitch += this.pitchV * h;
      this.rollV += (-w2 * this.roll - c * this.rollV) * h;
      this.roll += this.rollV * h;
      this.oxV += (-w2 * this.ox - c * this.oxV) * h;
      this.ox += this.oxV * h;
      this.ozV += (-w2 * this.oz - c * this.ozV) * h;
      this.oz += this.ozV * h;
      this.squashV += (-sw2 * this.squash - sc * this.squashV) * h;
      this.squash += this.squashV * h;
    }
    if (this.shake > 0) {
      this.shakeT += dt;
      this.shake *= Math.exp(-SHAKE_DECAY * Math.min(dt, MAX_FRAME));
      if (this.shake < 1e-3) this.shake = 0;
    }
    const ph = this.shakeT * SHAKE_HZ * Math.PI * 2;
    this.jitterYaw = this.shake * Math.sin(ph);
    this.jitterX = this.shake * Math.sin(ph * 1.37 + 1.1) * this.radius * 0.6;
    this.clampState();
    if (!this.active) this.reset();
  }

  /** Anything still moving / displaced. */
  get active(): boolean {
    return (
      this.shake > 0 ||
      Math.abs(this.pitch) + Math.abs(this.roll) + Math.abs(this.squash) > 1e-4 ||
      Math.abs(this.ox) + Math.abs(this.oz) > 1e-4 ||
      Math.abs(this.pitchV) + Math.abs(this.rollV) + Math.abs(this.oxV) + Math.abs(this.ozV) + Math.abs(this.squashV) > 1e-3
    );
  }

  reset(): void {
    this.pitch = this.pitchV = this.roll = this.rollV = 0;
    this.ox = this.oxV = this.oz = this.ozV = 0;
    this.squash = this.squashV = 0;
    this.shake = this.shakeT = 0;
    this.jitterYaw = this.jitterX = 0;
  }

  /** Caps so stacked hits never fold the body over (x1.25 the single-hit caps). */
  private clampState(): void {
    const t = this.tiltMax * 1.25;
    const r = this.recoilMax * 1.25;
    if (this.pitch > t) this.pitch = t;
    else if (this.pitch < -t) this.pitch = -t;
    if (this.roll > t) this.roll = t;
    else if (this.roll < -t) this.roll = -t;
    if (this.ox > r) this.ox = r;
    else if (this.ox < -r) this.ox = -r;
    if (this.oz > r) this.oz = r;
    else if (this.oz < -r) this.oz = -r;
    if (this.squash > 0.3) this.squash = 0.3;
    else if (this.squash < -0.12) this.squash = -0.12;
  }
}

/** Peak displacement of a spring with damping ratio ZETA kicked from rest at velocity v0, as a share of v0 / omega. */
const PEAK = (() => {
  const wd = Math.sqrt(1 - ZETA * ZETA);
  const tPeak = Math.atan2(wd, ZETA) / wd; // in units of 1 / omega
  return Math.exp(-ZETA * tPeak) * Math.sin(wd * tPeak) / wd;
})();

/* ------------------------------------------------------------------ impact tiers */

export interface TierInput {
  /** Damage dealt (after armour / multipliers). */
  damage: number;
  maxHp: number;
  mass: number;
  isBoss: boolean;
  /** The hit wrecked it. */
  kill: boolean;
  /** Kill credit (KillSource): 'slam' / 'airSlam' / 'stomp' count as big hits. */
  source?: string;
  /** An ultimate's damage. */
  ult?: boolean;
  /** Rapid weapon fire (DamageOpts.direct): taps unless big. */
  direct?: boolean;
  /** Bounced off a plate / shield. */
  deflect?: boolean;
}

/** Heavy targets: slams on these are smashes. */
export const BIG_MASS = 2.5;

/** Map a hit to a tier: 0 tap, 1 hit, 2 heavy (squash, stagger), 3 smash (white impact frames, longer hit-stop). */
export function impactTier(i: TierInput): number {
  const dmg = Math.max(0, i.damage);
  const frac = i.maxHp > 0 ? dmg / i.maxHp : 0;
  const big = i.source === 'slam' || i.source === 'airSlam' || i.source === 'stomp' || !!i.ult;
  if (i.deflect) return dmg >= 25 ? TIER_HIT : TIER_TAP;
  let t = dmg >= 8 || frac >= 0.12 ? TIER_HIT : TIER_TAP;
  if (i.direct && dmg < 15 && !i.kill) return t > TIER_TAP && dmg >= 10 ? TIER_HIT : TIER_TAP;
  if (dmg >= 25 || (!i.isBoss && frac >= 0.35) || (big && dmg >= 12)) t = TIER_HEAVY;
  // the strongest hits: boss hits, slams on big targets, kill shots by heavy hits, ult finishers
  if (i.isBoss && dmg >= 45) t = TIER_SMASH;
  if (big && i.mass >= BIG_MASS && dmg >= 30) t = TIER_SMASH;
  if (i.ult && dmg >= 40) t = TIER_SMASH;
  if (i.kill && (t >= TIER_HEAVY || i.ult)) t = TIER_SMASH;
  return t;
}

/** White impact frames for a tier (smash: 2 rendered frames; Reduce flashing: none). */
export function impactFrames(tier: number, s: { reduceFlash: boolean }): number {
  if (s.reduceFlash) return 0;
  return tier >= TIER_SMASH ? 2 : 0;
}

/** Hit-stop (s) a tier asks for on top of the existing kill / boss-hit stops (fx/impact.ts): smash holds the white
 *  frames and the frozen sparks; heavy a short beat. */
export const TIER_STOP = [0, 0, 0.045, 0.075] as const;

/** Metal sparks at the hit point per tier: count, speed (m/s); LOW quality halves the count (Fx.sparks fxScale). */
export const SPARK_COUNT = [4, 8, 14, 22] as const;
export const SPARK_SPEED = [7, 10, 13, 16] as const;
