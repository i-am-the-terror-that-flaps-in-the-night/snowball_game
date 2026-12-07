import * as THREE from 'three';
import type { EnemyHandle, PlayerStats, PlowAPI } from '../../core/types';
import type { KillSource } from '../../core/events';
import { Focus, Kit, type AbilityDesc, type VehicleKit, Reach, _fwd, _q, waveFloor, floorTop, type CastOrigin } from './shared';
import { MOMENTUM_FIST } from '../../config/upgrades';
import { ultBlast, type UltScript } from './ultimates';
import { BruteFx } from '../../fx/bruteFx';

/* Constant FX options for per-frame / per-hit paths (hoisted so they are not rebuilt per call; never mutated). */
const SAW_TICK_BURST = { color: 0xffffff, count: 3, speed: 6, size: 0.14, gravity: 12, life: 0.35 };
/** Ground Pound / EARTHQUAKE particle layers under the mesh effects (bruteFx): snow thrown up, rock grit, dust. */
const POUND_SNOW = { color: 0xffffff, count: 26, speed: 13, size: 0.24, gravity: 18, life: 0.65 };
const POUND_GRIT = { color: 0x7a604a, count: 22, speed: 10, size: 0.16, gravity: 22, life: 0.6 };
const POUND_DUST = { count: 14, color: 0x8a7a68, size: 1.3, grow: 2.6, life: 1.1, speed: 9, up: 0.8, rise: 0.4, drag: 2.4, spread: 1.2, opacity: 0.6, radial: true };
const POUND_TAKEOFF = { count: 8, color: 0x9a8b7a, size: 0.8, grow: 2.2, life: 0.6, speed: 5, up: 0.2, rise: 0.3, drag: 3, spread: 0.6, opacity: 0.5, radial: true };
const QUAKE_DUST = { count: 3, color: 0x8a7a68, size: 1.4, grow: 2.4, life: 1.2, speed: 3, up: 1.2, rise: 0.5, drag: 2, spread: 1, opacity: 0.55 };
/** Saw centres on the mech (local m: side, height, ahead; vehicles/brute.ts SAW_POS) and the blade radius (SAW_R). */
const SAW_LX = 1.45;
const SAW_LY = 1.05;
const SAW_LZ = 1.45;
const SAW_BLADE_R = 0.95;
const UPDATE_SPIKES_BURST = { color: 0xffb347, count: 2, speed: 3, size: 0.12, gravity: 6, life: 0.25 };
const UPDATE_SPIKES_BURST_2 = { color: 0xffd27a, count: 4, speed: 5, size: 0.14, gravity: 8, life: 0.25 };

/** Knockback scratch for per-tick damage (Enemies.damage reads it immediately and never keeps it). */
const _kb = new THREE.Vector3();

/** EARTHQUAKE (BRUTUS): QUAKE_RINGS shockwaves rolling outward, each hitting the band it sweeps for QUAKE_MULT x
 *  pound damage + stun + knockback. */
const QUAKE_RINGS = [8, 13, 19] as const;
const QUAKE_GAP = 0.35;
const QUAKE_MULT = 1.07;
/** EARTHQUAKE leans a little harder on Ground Pound upgrades: x (poundDamage / QUAKE_BASE)^QUAKE_EXP (late ults keep pace). */
const QUAKE_BASE = 185;
const QUAKE_EXP = 0.2;
/** Ground Pound (F on BRUTUS): hop length (s) and peak height (m); damage falls off to this share at the rim. */
const POUND_HOP_SECONDS = 0.85;
const POUND_HOP_HEIGHT = 5;
const POUND_RIM_FRAC = 0.6;
/** The full leap telegraphs the slam, so it pays for it: untouchable while airborne, and the drop from height
 *  hits harder and wider. */
const POUND_LEAP_DMG = 1.3;
const POUND_LEAP_RADIUS = 1.2;
/** Dive speed (m/s) of a Ground Pound pressed while airborne (same as the air slam's). */
const AIR_POUND_DIVE = 28;
/* ---- WRECKING FIST (SPACE): seconds between punches, combo drop, finisher recovery, arm animation length. */
const FIST_GAP = 0.26;
const FIST_DROP = 0.9;
const FIST_RECOVER = 0;
const FIST_ANIM = 0.3;
/** Fist reach (m past the hull) and damage per jab (x fistSize, x Momentum line); the finisher hits FIST_FINISH x. */
export const FIST_REACH = 4;
const FIST_BASE = 4.8;
const FIST_FINISH = 2.2;
/** The finisher's SHOCKWAVE: a blast that rolls SHOCK_LEN m on past the fist, SHOCK_W m wide, hitting every bot in
 *  its path for SHOCK_MULT x a jab and shoving it away. */
const SHOCK_LEN = 8;
const SHOCK_W = 1.8;
const SHOCK_MULT = 1;
/** Bots beside the one the fist lands on take this share. */
const FIST_SPLASH = 0.35;
const FIST_KNOCK = 8;
/** Every jab that lands STAGGERS the bot it hits square (a short stun: it reels instead of shrugging it off), and the
 *  fist crunches through frontal plates (pierce) — solid hits, not a thrown snowball. */
const FIST_STAGGER = 0.18;
const FIST_FINISH_KNOCK = 24;
const FIST_FINISH_STUN = 0.5;
/* ---- SAW CHARGE (E): length (s), push speed (m/s), damage tick, sideways fling (m/s), reach and damage per second. */
const CHARGE_T = 0.6;
const CHARGE_SPEED = 17;
const CHARGE_TICK = 0.1;
const CHARGE_FLING = 9;
const SAW_REACH = 3.2;
const SAW_BASE_DPS = 40;
/** Share of the Buzzsaws line's dps (stats.sawDps) the charge adds. */
const SAW_LINE = 0.5;
const NO_STOP = { stop: false } as const;
const _back = new THREE.Vector3();
/** Spiked Hull: damage tick (s) and outward shove (m/s) on bots in reach. */
const SPIKE_TICK = 0.3;
const SPIKE_KNOCK = 3;

/** Mega Hopper on BRUTUS: heavier fists (bigger reach and damage), from the ball-size stat. */
export function fistSize(st: PlayerStats): number {
  return Math.max(1, st.maxBallRadius / 1.2);
}
/** One jab's raw damage: base x Mega Hopper x Momentum line (the parked share of its at-speed bonus). */
export function fistDamage(st: PlayerStats): number {
  return FIST_BASE * fistSize(st) * (1 + MOMENTUM_FIST * st.momentum * st.momentum) * (st.fistBoost || 1);
}
/** Saw Charge reach (Buzzsaws line widens it) and damage per second (Whirlwind Turbine and Buzzsaws scale it). */
export function sawReach(st: PlayerStats): number {
  return Math.max(SAW_REACH, st.sawRadius * 0.8);
}
export function sawDps(st: PlayerStats): number {
  return (SAW_BASE_DPS * (st.whirlDamage / 10) + SAW_LINE * st.sawDps);
}
/** Punch animation: a fast snap out, a slower pull back (t = s since thrown, -1 idle). */
function armCurve(t: number): number {
  if (t < 0) return 0;
  const u = t / FIST_ANIM;
  return u < 0.3 ? u / 0.3 : Math.max(0, 1 - (u - 0.3) / 0.7) ** 2;
}
/** Iron Hide (BRUTUS) is at full strength from this share of top speed; parked it keeps IRON_HIDE_IDLE of it. */
const IRON_HIDE_SPEED = 0.7;
const IRON_HIDE_IDLE = 0.4;

/** Iron Hide (BRUTUS): armour that scales with speed. Returns `dmg` after it. */
export function ironHide(dmg: number, stats: PlayerStats, speed: number): number {
  if (stats.ironHide < 1) {
    const roll = THREE.MathUtils.clamp(Math.abs(speed) / (stats.maxSpeed * IRON_HIDE_SPEED), 0, 1);
    dmg *= 1 - (1 - stats.ironHide) * (IRON_HIDE_IDLE + (1 - IRON_HIDE_IDLE) * roll);
  }
  return dmg;
}

/** BRUTUS: Ground Pound, Buzzsaws and the EARTHQUAKE. */
export class BruteKit extends Kit implements UltScript, VehicleKit {

  /* ---- WRECKING MECH: SPACE WRECKING FIST, E SAW CHARGE (VehicleKit, see ./shared.ts) ---- */
  readonly primaryDesc: AbilityDesc = {
    icon: '👊',
    label: 'FIST',
    hint: 'hold for WRECKING FIST',
    ready: () => 1, // no recovery: the combo loops for as long as SPACE is held
  };
  readonly secondaryDesc: AbilityDesc = { icon: '🪚', label: 'SAWS', hint: 'SAW CHARGE' };
  /** Wrecking Fist: next punch in the combo (0, 1, 2 = the finisher), time to the next punch, combo drop timer,
   *  finisher recovery, and each arm's punch animation clock (s since thrown; -1 = idle). */
  private fistStep = 0;
  private fistT = 0;
  private fistIdle = 0;
  private fistRecover = 0;
  private armT = [-1, -1];
  /** Saw Charge time left (s), its damage tick clock and the saw heat 0..1 (spin + halo, eases off after). */
  chargeT = 0;
  private chargeTick = 0;
  private sawHeat = 0;
  private twist = 0;
  /** Mesh effects (cracks, rubble, dust walls, punch blasts, saw arcs), built on first use. */
  private fx3: BruteFx | null = null;

  private get vis(): BruteFx {
    if (!this.fx3) {
      const ctx = this.ctx;
      this.fx3 = new BruteFx(ctx.scene, (x, z, fromY) => floorTop(ctx.terrain, ctx.snow, fromY, x, z), ctx.fx);
    }
    return this.fx3;
  }

  /** Build the effects now (hidden) so the load-time warm-up compiles them (render/warmup.ts). */
  prewarm(): void {
    void this.vis;
  }

  /** Visible off-scene stand-ins of the hidden effects (Game's warm set). */
  warmMeshes(): THREE.Object3D[] {
    return this.vis.warmMeshes();
  }

  /** SPACE (held): punch, punch, FINISHER; the combo drops after FIST_DROP s without a punch. */
  primary(dt: number, held: boolean, pressed: boolean): void {
    const plow = this.b.plow;
    this.fistT = Math.max(0, this.fistT - dt);
    if (this.fistRecover > 0) this.fistRecover = Math.max(0, this.fistRecover - dt);
    if ((this.fistIdle += dt) > FIST_DROP) this.fistStep = 0;
    for (let i = 0; i < 2; i++) if (this.armT[i] >= 0 && (this.armT[i] += dt) > FIST_ANIM) this.armT[i] = -1;
    if (plow && !plow.dead && (held || pressed) && this.fistT <= 0 && this.fistRecover <= 0 && this.chargeT <= 0) this.punch(plow);
    this.pose(dt, plow);
  }

  /** E: SAW CHARGE — a short forward charge, both saws screaming, shredding everything it drives through. */
  secondary(dt: number, _held: boolean, pressed: boolean): boolean {
    const plow = this.b.plow;
    if (!plow || plow.dead) {
      this.chargeT = 0;
      return false;
    }
    let fired = false;
    if (pressed && this.chargeT <= 0) {
      fired = true;
      this.chargeT = CHARGE_T;
      this.chargeTick = 0;
      this.fistStep = 0;
      plow.getForward(_fwd);
      if (!this.puppet) plow.push(_fwd.x * CHARGE_SPEED, _fwd.z * CHARGE_SPEED, false);
      plow.bodyKick?.(false); // the charge squats the hull
      this.b.audio.play('dash', { pitch: 0.55, volume: 0.8 });
      this.b.audio.play('whirl', { pitch: 1.6, volume: 0.6 });
      this.shake(0.25);
    }
    if (this.chargeT > 0) {
      this.chargeT -= dt;
      plow.getForward(_fwd);
      // Hold the charge speed against the push decay (Plow: pushVel *= exp(-6.5 dt)).
      if (!this.puppet && this.chargeT > 0) {
        const k = CHARGE_SPEED * (1 - Math.exp(-6.5 * dt));
        plow.push(_fwd.x * k, _fwd.z * k, false);
      }
      this.chargeTick -= dt;
      if (this.chargeTick <= 0) {
        this.chargeTick += CHARGE_TICK;
        this.sawTick(plow);
      }
    }
    return fired;
  }

  /** One punch of the combo: the bot straight ahead takes the full hit, the rest of the fist's arc a share. */
  private punch(plow: PlowAPI): void {
    const ctx = this.ctx;
    const st = this.b.stats;
    const step = this.fistStep;
    const fin = step === 2;
    this.fistStep = fin ? 0 : step + 1;
    this.fistIdle = 0;
    this.fistT = FIST_GAP;
    if (fin && FIST_RECOVER > 0) this.fistRecover = FIST_RECOVER;
    if (fin) this.armT[0] = this.armT[1] = 0;
    else this.armT[step] = 0;
    plow.getForward(_fwd);
    // Kept in locals: a hit on a Duel opponent runs the victim's Combat.hitPlow, which rewrites the shared _fwd.
    const fwx = _fwd.x;
    const fwz = _fwd.z;
    const reach = FIST_REACH * fistSize(st) + (st.fistReach || 0);
    const cx = plow.position.x + fwx * (plow.radius + reach * 0.5);
    const cz = plow.position.z + fwz * (plow.radius + reach * 0.5);
    const R = reach * (fin ? 0.9 : 0.8);
    const dmg = fistDamage(st) * (fin ? FIST_FINISH : 1);
    const hits = this.collect(cx, cz, R, Reach.Body);
    // Primary: the bot nearest the fist line.
    let best: EnemyHandle | null = null;
    let bestD = Infinity;
    for (let i = 0; i < hits.length; i++) {
      const e = hits[i];
      if (!e.alive) continue;
      const d = Math.hypot(e.position.x - cx, e.position.z - cz);
      if (d < bestD) {
        bestD = d;
        best = e;
      }
    }
    let landed = false;
    for (let i = 0; i < hits.length; i++) {
      const e = hits[i];
      if (!e.alive || this.puppet) continue;
      const share = e === best ? 1 : FIST_SPLASH;
      const knock = fin ? FIST_FINISH_KNOCK : FIST_KNOCK;
      const hp0 = e.hp;
      const killed = this.b.enemies.damage(e, dmg * share * st.damageMult * this.focus(Focus.Primary) * this.hitMult(e), {
        source: 'ram',
        knockback: _kb.set(fwx * knock * share, 0, fwz * knock * share),
        stunSeconds: fin ? FIST_FINISH_STUN : e === best ? FIST_STAGGER : undefined,
        pierce: true,
        // Rapid jabs crack armour: half the flat armour, like ARSENAL's rounds (a full-armour jab did ~1-2 to a dozer).
        crackArmor: true,
        fromX: plow.position.x,
        fromZ: plow.position.z,
      });
      const dealt = Math.max(0, hp0 - Math.max(0, e.hp));
      this.onPlayerHit(dealt, killed, e);
      landed = true;
      if (e === best) {
        // Contact point: the face of the bot the fist hits.
        _q.set(e.position.x - fwx * e.radius * 0.8, e.position.y + e.radius * 0.7, e.position.z - fwz * e.radius * 0.8);
        this.fistImpact(_q, fin, fwx, fwz);
        this.impactHit('punch', _q, fin ? 1.4 : 1);
      }
      if (dealt > 0) {
        _q.set(e.position.x, e.position.y + e.radius + 1, e.position.z);
        ctx.fx.floatText(_q, `👊${Math.round(dealt)}`, fin ? '#ffb020' : '#ffe2b8', fin ? 1.25 : 0.9);
      }
    }
    this.clearTargets();
    if (fin) this.shockwave(plow, cx, cz, reach, dmg / FIST_FINISH, fwx, fwz);
    // Fist FX: an air-punch blast down the fist line (at the bot's face when it lands, with chunks knocked off it; at
    // the fist's reach on a whiff); a landed jab also throws sparks + grit (fistImpact). The finisher craters the
    // ground (bruteFx: cracks to the fist's hit radius R, a fissure tearing down the shockwave lane, slabs popping up
    // along it). No white puffs: nothing that reads as snowballs.
    const floor = plow.surfaceY || 0;
    const heading = Math.atan2(fwx, fwz);
    if (landed && best) _q.set(best.position.x - fwx * best.radius * 0.8, best.position.y + best.radius * 0.7, best.position.z - fwz * best.radius * 0.8);
    else _q.set(plow.position.x + fwx * (plow.radius + reach * 0.75), floor + 1.3, plow.position.z + fwz * (plow.radius + reach * 0.75));
    this.vis.jab(_q, heading, fin, landed, floor);
    if (fin) this.vis.finisher(cx, cz, floor, R, fwx, fwz, SHOCK_LEN, SHOCK_W);
    _q.set(cx, floor + 1, cz);
    if (fin) {
      _q.y = floor + 0.1;
      ctx.fx.smoke(_q, { count: 8, color: 0x8a7f72, size: 1.1, grow: 2.4, life: 0.8, speed: 6, up: 0.6, rise: 0.4, drag: 2.2, spread: 0.8, opacity: 0.6, radial: true });
      this.shake(landed ? 0.55 : 0.35);
      if (!landed) this.impactHit('pound', _q, 0.3, NO_STOP);
      this.b.audio.play('slam', { pitch: 0.7 });
      if (landed) this.b.audio.play('thud', { pitch: 0.9, volume: 0.9 });
    } else {
      if (!landed) ctx.fx.smoke(_q, { count: 2, color: 0x9a9088, size: 0.4, grow: 1.6, life: 0.3, speed: 4, up: 0, rise: 0.2, drag: 3, spread: 0.3, opacity: 0.35 });
      if (landed) this.shake(0.2);
      if (landed) {
        this.b.audio.play('thud', { pitch: 1.05 + step * 0.12, volume: 0.75 });
        this.b.audio.play('ram', { pitch: 0.8 + step * 0.1, volume: 0.5 });
      } else this.b.audio.play('dash', { pitch: 1.8, volume: 0.25 });
    }
  }

  /** Where a fist lands: hot metal sparks spraying back off the hull, dark grit and a dust puff, a warm flash. */
  private fistImpact(at: THREE.Vector3, fin: boolean, fwx: number, fwz: number): void {
    const fx = this.ctx.fx;
    _back.set(-fwx, 0.35, -fwz);
    fx.sparks(at, _back, { color: 0xffb040, count: fin ? 22 : 12, speed: fin ? 13 : 9, spread: 0.9, size: 0.07, length: 0.08, gravity: 14, life: 0.32 });
    fx.sparks(at, _back, { color: 0xfff0c0, count: fin ? 8 : 4, speed: fin ? 16 : 11, spread: 0.5, size: 0.05, length: 0.1, gravity: 10, life: 0.2 });
    fx.burst(at, { color: 0x3a3632, count: fin ? 10 : 5, speed: fin ? 8 : 5, size: 0.12, gravity: 20, life: 0.45 });
    fx.smoke(at, { count: fin ? 4 : 2, color: 0x8a7f72, size: fin ? 0.9 : 0.55, grow: 2, life: 0.45, speed: 2.5, up: 0.4, rise: 0.3, drag: 3, spread: 0.4, opacity: 0.45 });
  }

  /** Finisher SHOCKWAVE: rolls on SHOCK_LEN m past the fist, hitting each bot in the lane once. */
  /** (fx, fz): the punch's forward, captured before its hits (see punch). */
  private shockwave(plow: PlowAPI, cx: number, cz: number, reach: number, jab: number, fx: number, fz: number): void {
    const ctx = this.ctx;
    const st = this.b.stats;
    const ex = cx + fx * SHOCK_LEN * 0.5;
    const ez = cz + fz * SHOCK_LEN * 0.5;
    const hits = this.collect(ex, ez, SHOCK_LEN * 0.5 + SHOCK_W, Reach.Body);
    const near = reach * 0.9;
    for (let i = 0; i < hits.length; i++) {
      const e = hits[i];
      if (!e.alive || this.puppet) continue;
      const dx = e.position.x - cx;
      const dz = e.position.z - cz;
      const along = dx * fx + dz * fz;
      const side = Math.abs(dx * fz - dz * fx);
      // Past the fist's own blast, inside the lane.
      if (Math.hypot(dx, dz) < near || along < 0 || along > SHOCK_LEN || side > SHOCK_W + e.radius) continue;
      const hp0 = e.hp;
      const killed = this.b.enemies.damage(e, jab * SHOCK_MULT * st.damageMult * this.focus(Focus.Primary) * this.hitMult(e), {
        source: 'ram',
        knockback: _kb.set(fx * 12, 0, fz * 12),
        fromX: plow.position.x,
        fromZ: plow.position.z,
      });
      const dealt = Math.max(0, hp0 - Math.max(0, e.hp));
      this.onPlayerHit(dealt, killed, e);
    }
    this.clearTargets();
    // Rock grit + dust kicked up along the lane (the fissure and the slabs are bruteFx's, see punch).
    for (let k = 1; k <= 4; k++) {
      _q.set(cx + fx * k * 2, (plow.surfaceY || 0) + 0.3, cz + fz * k * 2);
      ctx.fx.burst(_q, { color: 0x4a4038, count: 4, speed: 6, size: 0.14, gravity: 18, life: 0.45 });
      ctx.fx.smoke(_q, { count: 2, color: 0x8a7f72, size: 0.8, grow: 2, life: 0.6, speed: 2, up: 1.5, rise: 0.4, drag: 2, spread: 0.6, opacity: 0.5 });
    }
  }

  /** Saw Charge damage tick: every bot around the front of the hull is shredded and flung aside. */
  private sawTick(plow: PlowAPI): void {
    const ctx = this.ctx;
    const st = this.b.stats;
    plow.getForward(_fwd);
    const R = sawReach(st);
    const cx = plow.position.x + _fwd.x * (plow.radius * 0.8);
    const cz = plow.position.z + _fwd.z * (plow.radius * 0.8);
    const dmg = sawDps(st) * CHARGE_TICK;
    const hits = this.collect(cx, cz, R, Reach.Body);
    let any = false;
    for (let i = 0; i < hits.length; i++) {
      const e = hits[i];
      if (!e.alive || this.puppet) continue;
      const dx = e.position.x - plow.position.x;
      const dz = e.position.z - plow.position.z;
      // Flung off to whichever side of the nose it is on.
      const side = dx * _fwd.z - dz * _fwd.x >= 0 ? 1 : -1;
      const hp0 = e.hp;
      const killed = this.b.enemies.damage(e, dmg * st.damageMult * this.focus(Focus.Ability) * this.hitMult(e), {
        source: 'other',
        knockback: _kb.set(_fwd.z * side * CHARGE_FLING + _fwd.x * 3, 0, -_fwd.x * side * CHARGE_FLING + _fwd.z * 3),
        fromX: plow.position.x,
        fromZ: plow.position.z,
      });
      const dealt = Math.max(0, hp0 - Math.max(0, e.hp));
      this.onPlayerHit(dealt, killed, e, false);
      any = true;
      _q.set(e.position.x, e.position.y + 0.6, e.position.z);
      ctx.fx.burst(_q, { color: Math.random() < 0.5 ? 0xffd040 : 0xfff2b0, count: 8, speed: 9, size: 0.07, gravity: 14, life: 0.3 });
      if (dealt > 0) {
        _q.y = e.position.y + e.radius + 1;
        ctx.fx.floatText(_q, `🪚${Math.round(dealt)}`, '#ffd040', 0.75);
      }
    }
    this.clearTargets();
    // Snow thrown off both saws while charging (the continuous spark fountain is bruteFx's, see sawFx).
    for (const sx of [-1, 1]) {
      _q.set(plow.position.x + _fwd.x * 1.5 + _fwd.z * sx * 1.45, (plow.surfaceY || 0) + 1, plow.position.z + _fwd.z * 1.5 - _fwd.x * sx * 1.45);
      ctx.fx.burst(_q, SAW_TICK_BURST);
    }
    this.b.audio.play('whirlTick', { volume: any ? 0.5 : 0.3, pitch: 1.8 });
  }

  /** Drive the mech's arms / saws (Plow.bruteRig; absent on scripted plows). */
  private pose(dt: number, plow: PlowAPI | undefined): void {
    const rig = (plow as unknown as { bruteRig?: { pose(dt: number, l: number, r: number, saw: number, twist: number): void } | null } | undefined)?.bruteRig;
    const target = this.chargeT > 0 ? 1 : 0;
    this.sawHeat += (target - this.sawHeat) * Math.min(1, dt * (target ? 10 : 2.5));
    if (plow && (this.sawHeat > 0.03 || this.fx3)) this.sawFx(dt, plow);
    if (!rig) return;
    const l = armCurve(this.armT[0]);
    const r = armCurve(this.armT[1]);
    const tw = (r - l) * 0.35;
    this.twist += (tw - this.twist) * Math.min(1, dt * 18);
    rig.pose(dt, l, r, this.sawHeat, this.twist);
  }

  /** Saw Charge visuals: white-hot cutting arcs spinning round both saws, and while charging a spark fountain off each
   *  blade and scored grooves left in the ground behind it (bruteFx SawGlow). */
  private sawFx(dt: number, plow: PlowAPI): void {
    const v = this.vis;
    const h = plow.heading;
    const sh = Math.sin(h);
    const ch = Math.cos(h);
    const floor = plow.surfaceY || 0;
    const y = plow.position.y + ((plow as unknown as { hop?: number }).hop || 0) + SAW_LY;
    // Cutting while the blades are down (a bump off the snow is fine; a real launch is not).
    const cutting = this.chargeT > 0 && plow.position.y - floor < 0.6;
    for (let i = 0; i < 2; i++) {
      const side = i === 0 ? -1 : 1;
      // Local (side x, ahead z) to world: x' = x cos h + z sin h, z' = -x sin h + z cos h.
      const lx = side * SAW_LX;
      const x = plow.position.x + lx * ch + SAW_LZ * sh;
      const z = plow.position.z - lx * sh + SAW_LZ * ch;
      v.saws.pose(dt, i, x, y, z, h, SAW_BLADE_R, this.sawHeat, side);
      // The outer front of the blade bites the ground.
      const ox = side * (SAW_LX + SAW_BLADE_R * 0.45);
      const oz = SAW_LZ + SAW_BLADE_R * 0.5;
      const gx = plow.position.x + ox * ch + oz * sh;
      const gz = plow.position.z - ox * sh + oz * ch;
      v.saws.cut(dt, i, gx, gz, floor, floor, sh, ch, side, cutting, v.seams, this.ctx.fx);
    }
  }

  /** Ground Pound recharge 0..1 and the hop timer (-1 = grounded). */
  poundCharge = 1;
  poundT = -1;
  /** Ground Pound pressed while airborne: the plow dives and the pound lands as a bigger crater (combat/air.ts). */
  private airPound = false;
  private ultStep = 0;

  /** Passive Buzzsaws are gone (the saws only cut during SAW CHARGE, E); kept for Combat's update order, it now steps
   *  the mesh effects (once they exist). */
  updateSaws(dt: number): void {
    if (this.fx3) this.fx3.update(dt);
  }

  /** Spiked Hull (BRUTUS passive): every SPIKE_TICK s, bots within spikeRadius of the mech take spikeDps x SPIKE_TICK
   *  (x damage mult) and get shoved outward; sparks on the hull ring show the reach. */
  private spikeT = 0;
  private spikeFxT = 0;
  updateSpikes(dt: number): void {
    const st = this.b.stats;
    const plow = this.b.plow;
    if (st.spikeDps <= 0 || !plow || plow.dead) return;
    const ctx = this.ctx;
    const R = st.spikeRadius;
    const px = plow.position.x;
    const pz = plow.position.z;
    const y = (plow.surfaceY || 0) + 0.6;
    if ((this.spikeFxT -= dt) <= 0) {
      this.spikeFxT = 0.15;
      const a = Math.random() * Math.PI * 2;
      _q.set(px + Math.sin(a) * plow.radius * 1.1, y, pz + Math.cos(a) * plow.radius * 1.1);
      ctx.fx.burst(_q, UPDATE_SPIKES_BURST);
    }
    if ((this.spikeT -= dt) > 0) return;
    this.spikeT = SPIKE_TICK;
    if (this.puppet) return;
    const hits = this.collect(px, pz, R, Reach.Body);
    let any = false;
    for (let i = 0; i < hits.length; i++) {
      const e = hits[i];
      if (!e.alive) continue;
      const dx = e.position.x - px;
      const dz = e.position.z - pz;
      const d = Math.hypot(dx, dz) || 1;
      const hp0 = e.hp;
      const killed = this.b.enemies.damage(e, st.spikeDps * SPIKE_TICK * st.damageMult * this.focus(Focus.Primary) * this.hitMult(e), {
        source: 'other',
        knockback: _kb.set((dx / d) * SPIKE_KNOCK, 0, (dz / d) * SPIKE_KNOCK),
        fromX: px,
        fromZ: pz,
      });
      this.onPlayerHit(Math.max(0, hp0 - Math.max(0, e.hp)), killed, e, false, false);
      _q.set(px + (dx / d) * plow.radius, y, pz + (dz / d) * plow.radius);
      ctx.fx.burst(_q, UPDATE_SPIKES_BURST_2);
      any = true;
    }
    if (any) this.b.audio.play('whirlTick', { volume: 0.25, pitch: 1.5 });
  }

  /** Ground Pound (F on BRUTUS): the plow hops, then slams down — a snow shockwave that damages, stuns and hurls
   *  every bot in the ring outward. */
  updatePound(dt: number): void {
    const ctx = this.ctx;
    const st = this.b.stats;
    const plow = this.b.plow;
    // Plow keeps its body pose private; the hop height goes through a narrow duck-typed view.
    const hopper = plow as unknown as { hop: number } | undefined;
    if (st.poundDamage <= 0 || !plow || plow.dead) {
      if (this.poundT >= 0 && hopper) hopper.hop = 0;
      this.poundT = -1;
      this.airPound = false;
      return;
    }
    if (this.poundT >= 0) {
      this.poundT += dt;
      // A full leap: launch, hang at the top, then a hard accelerating slam back down.
      const u = Math.min(1, this.poundT / POUND_HOP_SECONDS);
      const rise = 0.6;
      hopper!.hop = POUND_HOP_HEIGHT * (u < rise ? 1 - (1 - u / rise) ** 2 : 1 - ((u - rise) / (1 - rise)) ** 2.6);
      // Landing reticle: the slam's real radius under the plow, a ring closing in on it as BRUTUS comes down.
      if (u < 1) this.vis.poundLeap(plow.position.x, plow.position.z, plow.surfaceY || 0, st.poundRadius * POUND_LEAP_RADIUS, u);
      if (u >= 1) {
        hopper!.hop = 0;
        this.poundT = -1;
        this.poundImpact(plow);
      }
      return;
    }
    if (this.poundCharge < 1) this.poundCharge = Math.min(1, this.poundCharge + (st.poundCooldown > 0 ? dt / st.poundCooldown : 1));
    if (!this.b.input.wasPressed('KeyF')) return;
    if (this.h.crit >= 1 && this.h.ultIdle) return this.h.startUlt('brute', plow);
    if (this.poundCharge < 1 || this.airPound) {
      this.b.audio.play('error');
      return;
    }
    this.poundCharge = 0;
    this.b.events.emit('ability', { nuke: false });
    this.b.plow?.bodyKick?.(false); // the hull kicks (suspension)
    if (plow.airborne) {
      // Already flying (ramp / crest): no hop, dive straight down; the landing is a bigger crater (AirKit).
      this.airPound = true;
      plow.dive(AIR_POUND_DIVE);
      this.b.audio.play('airSlam', { pitch: 0.8 });
      return;
    }
    this.poundT = 0;
    _q.set(plow.position.x, (plow.surfaceY || 0) + 0.1, plow.position.z);
    ctx.fx.burst(_q, { color: 0xffffff, count: 10, speed: 4, size: 0.2, gravity: 10, life: 0.4 });
    ctx.fx.smoke(_q, POUND_TAKEOFF);
    this.b.audio.play('dash', { volume: 0.5, pitch: 0.6 });
  }

  /** An air pound is waiting for touchdown: take it (AirKit calls this on landing). */
  takeAirPound(): boolean {
    const p = this.airPound;
    this.airPound = false;
    return p;
  }

  /** The pound shockwave around the plow. `rMult` / `dMult` scale radius / damage on top of the leap bonus (the air
   *  pound's crater); `source` credits the kills. */
  poundImpact(plow: PlowAPI, rMult = 1, dMult = 1, source: KillSource = 'other'): void {
    const ctx = this.ctx;
    const st = this.b.stats;
    const R = st.poundRadius * POUND_LEAP_RADIUS * rMult;
    const px = plow.position.x;
    const pz = plow.position.z;
    // The ground shatters out to the hit radius R (bruteFx): a molten crack web with a fissure ring right at R, a
    // dust wall racing out to it (hot rim line at its foot), slabs of rock and ice heaving up and tumbling, an impact
    // dome and a scorched crater. Particles add snow thrown up, rock grit and a rolling dust cloud.
    const top = plow.surfaceY || 0;
    this.vis.pound(px, pz, top, R, rMult > 1);
    _q.set(px, top + 0.1, pz);
    ctx.fx.scorch(_q, Math.min(4.5, R * 0.3), 0.9);
    ctx.fx.burst(_q, POUND_SNOW);
    ctx.fx.burst(_q, POUND_GRIT);
    ctx.fx.smoke(_q, POUND_DUST);
    this.shake(rMult > 1 ? 1.2 : 0.9);
    this.impactHit('pound', _q.set(px, top + 0.5, pz), rMult);
    this.b.audio.play('thud');
    this.smashProps(px, pz, R);
    const hits = this.collect(px, pz, R, Reach.Wave);
    for (let i = 0; i < hits.length; i++) {
      const e = hits[i];
      if (!e.alive) continue;
      let dx = e.position.x - px;
      let dz = e.position.z - pz;
      const d = Math.hypot(dx, dz);
      if (d < 1e-3) {
        plow.getForward(_fwd);
        dx = _fwd.x;
        dz = _fwd.z;
      } else {
        dx /= d;
        dz /= d;
      }
      const fall = 1 - (1 - POUND_RIM_FRAC) * Math.min(1, d / R);
      const hp0 = e.hp;
      const killed = this.b.enemies.damage(e, st.poundDamage * POUND_LEAP_DMG * dMult * st.damageMult * fall * this.focus(Focus.Ability) * this.hitMult(e), {
        source,
        knockback: _kb.set(dx * st.poundKnock * fall, 0, dz * st.poundKnock * fall),
        stunSeconds: st.poundStun,
        fromX: px,
        fromZ: pz,
        area: true,
      });
      const dealt = Math.max(0, hp0 - Math.max(0, e.hp));
      this.onPlayerHit(dealt, killed, e);
      _q.set(e.position.x, e.position.y + e.radius + 1.2, e.position.z);
      if (dealt > 0) ctx.fx.floatText(_q, `💥${Math.round(dealt)}`, killed ? '#fff3a0' : '#ffd23a', 1.15);
    }
    this.clearTargets();
  }

  /** EARTHQUAKE ring i: a shockwave sweeping from the last ring's radius out to this one, cracking the ground. Rings
   *  roll out over a second from a fixed centre: they judge height from the floor it was cast on (`from`), not from
   *  where the plow is now (driving off a ramp after casting does not lift the quake off the ground). */
  private quakeRing(i: number, x: number, z: number, from: CastOrigin): void {
    const ctx = this.ctx;
    const st = this.b.stats;
    const R = QUAKE_RINGS[i];
    const inner = i > 0 ? QUAKE_RINGS[i - 1] - 1 : 0;
    const top = from.y;
    this.b.snow?.melt(x, z, R, 0.15);
    // Rolling fissure wave (bruteFx): the band it sweeps cracks open molten with a fissure ring at R, a dust wall rolls
    // out to R and slabs heave up behind it. Particles: snow and rock thrown off the rim, dust left hanging.
    this.vis.quakeRing(x, z, top, inner, R, i);
    const n = Math.round(R * 0.9);
    for (let k = 0; k < n; k++) {
      const a = (k / n) * Math.PI * 2 + Math.random() * 0.3;
      const qx = x + Math.sin(a) * R;
      const qz = z + Math.cos(a) * R;
      _q.set(qx, waveFloor(ctx.terrain, top, qx, qz) + 0.3, qz);
      ctx.fx.burst(_q, { color: Math.random() < 0.4 ? 0xffffff : 0x4a4038, count: 4, speed: 7, size: 0.26, gravity: 20, life: 0.6 });
      if (k % 3 === 0) ctx.fx.smoke(_q, QUAKE_DUST);
    }
    this.shake(1 - i * 0.15);
    this.impactHit('pound', _q.set(x, top + 0.5, z), 1 - i * 0.2);
    this.b.audio.play('thud', { pitch: 0.75 - i * 0.1 });
    ultBlast(this.h, x, z, inner, R, st.poundDamage * QUAKE_MULT * Math.max(1, st.poundDamage / QUAKE_BASE) ** QUAKE_EXP, { knock: st.poundKnock * 1.2, stun: st.poundStun, text: '🌍', color: '#ffd23a', reach: Reach.Wave, from });
  }

  ultStart(x: number, z: number, plow: PlowAPI): number {
    this.ultStep = 0;
    _q.set(x, (plow.surfaceY || 0) + 0.12, z);
    this.ctx.fx.burst(_q, { color: 0x4a4038, count: 30, speed: 6, size: 0.4, gravity: 14, life: 0.8 });
    this.ctx.fx.scorch(_q, 5, 1);
    this.vis.quakeStart(x, z, plow.surfaceY || 0);
    this.b.audio.play('roar', { pitch: 0.6, volume: 0.8 });
    return QUAKE_RINGS.length * QUAKE_GAP + 1;
  }

  ultTick(t: number, _dt: number, x: number, z: number, from: CastOrigin): boolean {
    while (this.ultStep < QUAKE_RINGS.length && t >= this.ultStep * QUAKE_GAP) this.quakeRing(this.ultStep++, x, z, from);
    return this.ultStep >= QUAKE_RINGS.length;
  }

  /** Re-arm the pound and drop out of any leap. */
  clear(): void {
    this.fx3?.clear();
    this.poundCharge = 1;
    if (this.poundT >= 0 && this.b.plow) this.b.plow.hop = 0;
    this.poundT = -1;
    this.airPound = false;
  }
}
