import * as THREE from 'three';
import type { GameContext, SoundName } from '../core/types';
import { currentPreset, settings } from '../core/settings';
import { WreckPool, type WreckBody, type WreckWorld } from '../fx/wreckBody';
import { SPARK_COUNT, SPARK_SPEED, TIER_HIT, TIER_SMASH, TIER_TAP, impactFrames, impactTier } from '../fx/hitReact';
import { WhiteFrames } from '../fx/impactFrames';
import type { Rival } from './rival';
import { RIVAL_R, type Method } from './shared';

/* Snowdome Brawl: the motion pass (docs/motion-pass.md parts 2-4) for rival plows.
 *  - hits: metal sparks at the hit point, white impact frames on smashes and the 'impact' event (tiers from
 *    fx/hitReact.ts impactTier). Rivals get no body kick: a live plow's body motion belongs to the plow suspension.
 *  - wrecks: a killed rival's vehicle body tumbles as a cosmetic rigid body (fx/wreckBody.ts) launched along the
 *    killing hit, bounces off the terrain and the walls, chars and smokes, then the host bursts it into the old wreck
 *    explosion (or it sinks into lava). The rival is out of the match at once (kill feed, respawn timer, AI); only the
 *    body outlives it. The rig root stays put at the death spot with no rotation (Rival.position IS the root's
 *    position) and the body moves in root space; the body pose, paint and root visibility are restored when it ends.
 * Launch tuning is in the tables below (rivals are heavier than most bots and tumble rather than fly). */

/** Live rival wrecks (a lobby is at most 7 rivals) and the LOW-quality cap. */
export const MAX_RIVAL_WRECKS = 8;
export const LOW_RIVAL_WRECKS = 6;
/** Horizontal launch speed (m/s), upward speed (m/s) and tumble rate (rad/s) per impact tier. */
const LAUNCH = [3.2, 4.4, 6.5, 9];
const LIFT = [4.4, 5, 6.4, 7.8];
const SPIN = [4.5, 6, 8.5, 11];
/** Share of the rival's knockback velocity carried into the launch, and the launch speed cap (m/s). */
const KNOCK_CARRY = 0.3;
const LAUNCH_CAP = 14;
/** Burst time (s): MIN_LIFE + up to LIFE_RAND + LIFE_TIER per tier, capped at MAX_LIFE; settled wrecks burst
 *  SETTLED_BURST after they stopped. */
const MIN_LIFE = 0.9;
const LIFE_RAND = 0.35;
const LIFE_TIER = 0.12;
const MAX_LIFE = 1.6;
const SETTLED_BURST = 0.3;
/** A kill this soon (s) after a hit launches along that hit. */
const HIT_MEMORY = 0.3;
/** Sparks / bounce effects only this close to the camera (m), like the rest of Brawl's effects. */
const FX_NEAR = 60;
const TRAIL_GAP = 0.05;
const BOUNCE_FX = 3;
const CHAR = 0.7;

export interface RivalWreckHost {
  readonly ctx: GameContext;
  /** Positional sound (BrawlBase.sfx). */
  sfx(name: SoundName, x: number, z: number, vol?: number, pitch?: number): void;
  inLava(x: number, z: number): boolean;
  /** Surface under (x, z) for a point at height y (terrain / decks + the snow ride). */
  ground(x: number, z: number, y: number): number;
  /** Is (x, z) close enough to the camera for effects? */
  near(x: number, z: number, d: number): boolean;
  /** The wreck is over at (x, y, z) over ground gy: the old wreck explosion (`sunk`: a lava fizzle). */
  burst(r: Rival, x: number, y: number, z: number, gy: number, vx: number, vz: number, sunk: boolean): void;
}

interface HitMemo {
  dirX: number;
  dirZ: number;
  tier: number;
  at: number;
}

const _p = new THREE.Vector3();
const _d = new THREE.Vector3();
const _root = { x: 0, y: 0, z: 0 };
const IMPACT_EVENT = { tier: 0, x: 0, y: 0, z: 0, dirX: 0, dirZ: 0, kill: false, boss: false, mine: false };
const HIT_SPARKS = { count: 8, color: 0xff8a1a, speed: 10, spread: 0.7, size: 0.09, length: 0.06, gravity: 22, life: 0.4 };
const SMASH_STREAK = { count: 10, color: 0xfff1c0, speed: 24, spread: 0.12, size: 0.09, length: 0.08, gravity: 6, life: 0.3 };
const TRAIL = { count: 1, color: 0x2c2c32, size: 0.5, grow: 3, life: 0.9, speed: 0.3, up: 0.5, rise: 1, drag: 1.5, spread: 0.1, opacity: 0.6 };
const FLAME = { count: 1, color: 0xff7a1a, size: 0.3, grow: 2, life: 0.35, speed: 0.4, up: 0.8, rise: 1.2, drag: 1.5, spread: 0.15, opacity: 0.85, additive: 0.8 };
const SKID = { count: 1, color: 0xeef3f8, size: 0.4, grow: 2.6, life: 0.7, speed: 0.8, up: 0.7, rise: 0.2, drag: 2, spread: 0.3, opacity: 0.5 };
const BOUNCE_SPARKS = { count: 10, color: 0xff9a2a, speed: 9, spread: 0.6, size: 0.06, length: 0.04, gravity: 22, life: 0.35 };
const BOUNCE_SNOW = { color: 0xffffff, count: 8, speed: 4, size: 0.22, gravity: 14, life: 0.6 };
const STEAM = { count: 2, color: 0xdfe6ee, size: 0.5, grow: 3, life: 1.1, speed: 0.6, up: 1.5, rise: 1.5, drag: 1.2, spread: 0.4, opacity: 0.55 };
const LAVA_FIRE = { count: 2, color: 0xff6a10, size: 0.45, grow: 2.2, life: 0.5, speed: 0.8, up: 1.6, rise: 1.6, drag: 1.4, spread: 0.4, opacity: 0.9, additive: 0.85 };

export class RivalWrecks {
  readonly pool = new WreckPool(MAX_RIVAL_WRECKS);
  private readonly whites = new WeakMap<Rival, WhiteFrames>();
  private readonly memo = new WeakMap<Rival, HitMemo>();
  /** White frames running now (ticked once per update until they end). */
  private readonly flashing: WhiteFrames[] = [];
  /** Per body (pool index): next trail puff (s), in lava, the paint colour / emissive to restore. */
  private readonly trailT = new Float32Array(MAX_RIVAL_WRECKS);
  private readonly sunk = new Uint8Array(MAX_RIVAL_WRECKS);
  private readonly baseColor = Array.from({ length: MAX_RIVAL_WRECKS }, () => new THREE.Color());
  private readonly baseEmissive = Array.from({ length: MAX_RIVAL_WRECKS }, () => new THREE.Color());
  private readonly world: WreckWorld;
  private time = 0;

  constructor(private readonly host: RivalWreckHost, arena: { minX: number; maxX: number; minZ: number; maxZ: number }) {
    this.world = {
      ground: (x, z, y) => host.ground(x, z, y),
      get minX() { return arena.minX; },
      get maxX() { return arena.maxX; },
      get minZ() { return arena.minZ; },
      get maxZ() { return arena.maxZ; },
    };
  }

  get live(): number {
    return this.pool.live;
  }

  /**
   * A hit of `dmg` on `r` from (fromX, fromZ) (knockback (kx, kz) as a fallback direction): sparks, white frames on a
   * smash, the 'impact' event (`mine`: the player's hit). `kill`: the hit wrecked it. Remembered for the wreck launch.
   */
  hit(r: Rival, dmg: number, fromX: number, fromZ: number, kx: number, kz: number, method: Method, kill: boolean, mine: boolean): void {
    const p = r.position;
    let dx = p.x - fromX;
    let dz = p.z - fromZ;
    let dl = Math.hypot(dx, dz);
    if (dl < 1e-3) {
      dx = kx;
      dz = kz;
      dl = Math.hypot(dx, dz);
    }
    if (dl < 1e-3) {
      dx = -Math.sin(r.heading);
      dz = -Math.cos(r.heading);
      dl = 1;
    }
    dx /= dl;
    dz /= dl;
    const source = method === 'slam' || method === 'pound' ? 'slam' : method;
    const tier = impactTier({ damage: dmg, maxHp: r.maxHp, mass: r.mass, isBoss: false, kill, source });
    let m = this.memo.get(r);
    if (!m) this.memo.set(r, (m = { dirX: 0, dirZ: 0, tier: 0, at: -1 }));
    m.dirX = dx;
    m.dirZ = dz;
    m.tier = tier;
    m.at = this.time;
    _p.set(p.x - dx * RIVAL_R * 0.9, p.y + r.rig.height * 0.45, p.z - dz * RIVAL_R * 0.9);
    const fx = this.host.ctx.fx;
    if (fx && this.host.near(p.x, p.z, FX_NEAR)) {
      _d.set(-dx, 0.55, -dz);
      HIT_SPARKS.count = Math.round(SPARK_COUNT[tier] * 1.2);
      HIT_SPARKS.speed = SPARK_SPEED[tier];
      fx.sparks(_p, _d, HIT_SPARKS);
      if (tier >= TIER_SMASH) fx.sparks(_p, _d.set(dx, 0.12, dz), SMASH_STREAK);
      const frames = impactFrames(tier, settings);
      if (frames > 0) this.flash(r, frames);
    }
    const ev = IMPACT_EVENT;
    ev.tier = tier;
    ev.x = _p.x;
    ev.y = _p.y;
    ev.z = _p.z;
    ev.dirX = dx;
    ev.dirZ = dz;
    ev.kill = kill;
    ev.mine = mine;
    this.host.ctx.events.emit('impact', ev);
  }

  /**
   * Hand a killed rival's body to a wreck (launched along its killing hit, or its knockback, or a small pop).
   * Returns false when it is too far from the camera to bother: the caller bursts it at once as before.
   */
  start(r: Rival): boolean {
    const p = r.position;
    if (!this.host.near(p.x, p.z, 90)) return false;
    this.release(r);
    const cap = currentPreset().fxScale < 1 ? LOW_RIVAL_WRECKS : MAX_RIVAL_WRECKS;
    const b = this.pool.acquire(cap);
    if (b.active) this.finish(b, false); // the oldest bursts early
    const i = this.pool.bodies.indexOf(b);
    const m = this.memo.get(r);
    let dx: number;
    let dz: number;
    let t: number;
    if (m && this.time - m.at <= HIT_MEMORY) {
      dx = m.dirX;
      dz = m.dirZ;
      t = m.tier;
    } else {
      const kl = Math.hypot(r.kvx, r.kvz);
      if (kl > 1) {
        dx = r.kvx / kl;
        dz = r.kvz / kl;
        t = TIER_HIT;
      } else {
        const a = Math.random() * Math.PI * 2;
        dx = Math.sin(a);
        dz = Math.cos(a);
        t = TIER_TAP;
      }
    }
    t = Math.max(0, Math.min(3, t | 0));
    const rig = r.rig;
    const hy = Math.max(0.4, rig.height * 0.38);
    b.setBox(RIVAL_R * 0.7, hy, RIVAL_R, hy);
    let sp = LAUNCH[t] * (0.85 + Math.random() * 0.3);
    let vx = dx * sp + r.kvx * KNOCK_CARRY;
    let vz = dz * sp + r.kvz * KNOCK_CARRY;
    sp = Math.hypot(vx, vz);
    if (sp > LAUNCH_CAP) {
      vx *= LAUNCH_CAP / sp;
      vz *= LAUNCH_CAP / sp;
    }
    const vy = LIFT[t] * (0.85 + Math.random() * 0.3) + (r.vert.airborne ? Math.max(0, r.vert.vy) * 0.5 : 0);
    const w = SPIN[t] * (0.8 + Math.random() * 0.4);
    const side = (Math.random() - 0.5) * w * 0.5;
    const life = Math.min(MAX_LIFE, MIN_LIFE + Math.random() * LIFE_RAND + t * LIFE_TIER);
    b.start(p.x, p.y + hy, p.z, r.heading, vx, vy, vz, dz * w + dx * side, (Math.random() - 0.5) * 4, -dx * w + dz * side, life);
    if (t >= TIER_SMASH) b.restitution *= 1.15;
    b.owner = r;
    b.fit(this.world);
    this.trailT[i] = 0;
    this.sunk[i] = 0;
    this.baseColor[i].copy(rig.paint.color);
    this.baseEmissive[i].copy(rig.paint.emissive);
    // the root stays at the death spot, unrotated; the body carries the whole pose
    rig.root.rotation.set(0, 0, 0);
    rig.root.visible = true;
    rig.tornado.visible = false;
    rig.glow.visible = false;
    if (r.volt) r.volt.telegraph.visible = false;
    if (r.brute) {
      r.brute.telegraph.visible = false;
      r.brute.fill.visible = false;
    }
    rig.body.scale.set(1, 1, 1);
    this.place(b, r);
    return true;
  }

  /** Step the wrecks and the white frames (sim dt: a hit-stop freezes the wrecks; frames count per call). */
  update(dt: number): void {
    this.time += dt;
    const fl = this.flashing;
    for (let i = fl.length - 1; i >= 0; i--) {
      fl[i].tick();
      if (!fl[i].on) {
        fl[i] = fl[fl.length - 1];
        fl.pop();
      }
    }
    const bodies = this.pool.bodies;
    const fx = this.host.ctx.fx;
    for (let i = 0; i < bodies.length; i++) {
      const b = bodies[i];
      if (!b.active) continue;
      const r = b.owner as Rival;
      b.step(dt, this.world);
      this.place(b, r);
      this.char(r, i, Math.min(1, b.age / b.life));
      if (!b.sinking && b.grounded && this.host.inLava(b.px, b.pz)) {
        b.sink();
        this.sunk[i] = 1;
        this.host.sfx('burst', b.px, b.pz, 0.6, 0.7);
        _p.set(b.px, b.py, b.pz);
        fx.smoke(_p, STEAM);
        fx.smoke(_p, LAVA_FIRE);
      }
      if ((this.trailT[i] -= dt) <= 0) {
        this.trailT[i] = TRAIL_GAP;
        _p.set(b.px, b.py + b.hy * 0.6, b.pz);
        if (b.sinking) {
          _p.y = Math.max(_p.y, this.host.ground(b.px, b.pz, b.py + 2) + 0.1);
          fx.smoke(_p, LAVA_FIRE);
          if (Math.random() < 0.5) fx.smoke(_p, STEAM);
        } else if (!b.sleeping || Math.random() < 0.35) {
          fx.smoke(_p, TRAIL);
          if (Math.random() < 0.6) fx.smoke(_p, FLAME);
        }
      }
      if (b.impact > BOUNCE_FX) {
        const s = Math.min(1, b.impact / 12);
        _p.set(b.cx, b.cy + 0.1, b.cz);
        BOUNCE_SPARKS.count = Math.round(6 + 14 * s);
        BOUNCE_SPARKS.speed = 6 + 8 * s;
        _d.set(b.wallHit ? b.vx : 0, 1, b.wallHit ? b.vz : 0);
        fx.sparks(_p, _d, BOUNCE_SPARKS);
        if (!b.wallHit && !b.sinking) {
          BOUNCE_SNOW.count = Math.round(4 + 10 * s);
          fx.burst(_p, BOUNCE_SNOW);
        }
        this.host.sfx(b.wallHit ? 'wallHit' : 'thud', b.px, b.pz, 0.3 + 0.4 * s, 1);
        if (b.wallHit && s > 0.5) fx.shake(0.1 * s);
      }
      if (b.grounded && !b.sinking && b.vx * b.vx + b.vz * b.vz > 4 && Math.random() < 0.6) {
        _p.set(b.px, this.host.ground(b.px, b.pz, b.py) + 0.1, b.pz);
        fx.smoke(_p, SKID);
      }
      if (b.done || (b.sleeping && b.age >= Math.max(MIN_LIFE, b.settledAt + SETTLED_BURST))) this.finish(b, false);
    }
  }

  /** End `r`'s wreck now, if it has one (respawn), without effects. */
  release(r: Rival): void {
    for (const b of this.pool.bodies) if (b.active && b.owner === r) this.finish(b, true);
  }

  /** End every wreck and white frame now, without effects (the match is torn down). */
  clear(): void {
    for (const b of this.pool.bodies) if (b.active) this.finish(b, true);
    for (const w of this.flashing) w.restore();
    this.flashing.length = 0;
    this.time = 0;
  }

  private flash(r: Rival, frames: number): void {
    let w = this.whites.get(r);
    if (!w) this.whites.set(r, (w = new WhiteFrames(r.rig.root)));
    if (!w.on) this.flashing.push(w);
    w.trigger(frames);
  }

  private finish(b: WreckBody, silent: boolean): void {
    const r = b.owner as Rival;
    const i = this.pool.bodies.indexOf(b);
    b.active = false;
    b.owner = null;
    const gy = this.host.ground(b.px, b.pz, b.py + b.hy);
    // the burst's debris takes the charred paint (BrawlCombat clones it), then the rig goes back to how it was
    if (!silent) this.host.burst(r, b.px, b.py, b.pz, gy, b.vx, b.vz, b.sinking);
    this.whites.get(r)?.restore();
    const rig = r.rig;
    rig.body.position.set(0, 0, 0);
    rig.body.quaternion.identity();
    rig.paint.color.copy(this.baseColor[i]);
    rig.paint.emissive.copy(this.baseEmissive[i]);
    rig.paint.emissiveIntensity = 0;
    if (!r.alive) rig.root.visible = false;
  }

  /** The body from the wreck: its feet origin under the centre of mass, in root space (the root is unrotated). */
  private place(b: WreckBody, r: Rival): void {
    b.rootPosition(_root);
    const root = r.rig.root.position;
    r.rig.body.position.set(_root.x - root.x, _root.y - root.y, _root.z - root.z);
    r.rig.body.quaternion.set(b.qx, b.qy, b.qz, b.qw);
  }

  /** Scorch the paint as it burns (k: 0 at the kill .. 1 at the burst), beacon out. */
  private char(r: Rival, i: number, k: number): void {
    const rig = r.rig;
    const hot = Math.max(0, 1 - k * 2.5);
    rig.paint.color.copy(this.baseColor[i]).multiplyScalar(1 - CHAR * Math.min(1, k * 1.4));
    rig.paint.emissive.setRGB(0.55 * hot + 0.08 * Math.random() * k, 0.18 * hot, 0.02 * hot);
    rig.paint.emissiveIntensity = 1;
    rig.beacon.emissiveIntensity = k < 0.12 && Math.random() < 0.5 ? 1.5 : 0;
  }
}
