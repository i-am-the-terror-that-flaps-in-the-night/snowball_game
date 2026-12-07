import * as THREE from 'three';
import type { GameContext, SoundName } from '../../core/types';
import { currentPreset } from '../../core/settings';
import { WreckPool, type WreckBody, type WreckWorld } from '../../fx/wreckBody';
import { TIER_SMASH } from '../../fx/hitReact';
import type { Bot } from './Bot';

/* Tumbling wrecks for bots (docs/motion-pass.md part 3). On a kill the bot leaves gameplay at once (EnemyManager.kill:
 * events, coins, AI, HP bar, queries), but its rig stays in the scene and is handed to a pooled cosmetic rigid body
 * (fx/wreckBody.ts): launched along the killing hit, it spins, bounces off the terrain and the arena walls, skids,
 * chars and smokes, then the host bursts it into the usual debris + smoke and disposes the rig (0.8-1.6 s), or it
 * sinks into lava. MAX_WRECKS live (LOW quality: LOW_WRECKS); a new one past the cap bursts the oldest early.
 *
 * Launch tuning (per impact tier, minions / bosses) is in the tables below; bosses topple heavily rather than fly. */

/** Live wrecks (pool size) and the LOW-quality cap. */
export const MAX_WRECKS = 12;
export const LOW_WRECKS = 6;
/** Horizontal launch speed (m/s), upward speed (m/s) and tumble rate (rad/s) per impact tier. */
const LAUNCH = [3.5, 5, 7.5, 10.5];
const LIFT = [4.5, 5.5, 7, 8.5];
const SPIN = [5, 7, 10, 13];
const LAUNCH_BOSS = [1.6, 2, 2.8, 3.6];
const LIFT_BOSS = [2.6, 3, 3.6, 4.4];
const SPIN_BOSS = [1.4, 1.8, 2.4, 3];
/** Heavier minions fly less: launch and spin x (MASS_REF / mass)^MASS_EXP, clamped (bosses use their own tables). */
const MASS_REF = 1;
const MASS_EXP = 0.35;
const MASS_MIN = 0.55;
const MASS_MAX = 1.15;
/** Share of the bot's knockback velocity carried into the launch, and the launch speed cap (m/s). */
const KNOCK_CARRY = 0.3;
const LAUNCH_CAP = 15;
/** Burst time (s): minions MIN_LIFE + up to LIFE_RAND + LIFE_TIER per tier (capped at MAX_LIFE); bosses MAX_LIFE. */
const MIN_LIFE = 0.8;
const LIFE_RAND = 0.35;
const LIFE_TIER = 0.12;
const MAX_LIFE = 1.6;
/** A settled wreck bursts this long after it stopped (but never before MIN_LIFE). */
const SETTLED_BURST = 0.3;
/** Smoke trail puff interval (s) and the bounce strength (impulse, m/s) that throws sparks / thuds. */
const TRAIL_GAP = 0.05;
const BOUNCE_FX = 3;
/** Charring: share of the paint colour lost by the burst. */
const CHAR = 0.7;

export interface WreckHost {
  readonly ctx: GameContext;
  sfx(name: SoundName, volume?: number, pitch?: number, gap?: number): void;
  /** Is (x, z) in lava? */
  inLava(x: number, z: number): boolean;
  /** Surface height under (x, z) for a point at height y (terrain / decks + snow). */
  ground(x: number, z: number, y: number): number;
  /** The wreck is over at (x, y, z) (centre), moving (vx, vz), ground `gy` under it: burst it into debris + smoke
   *  (`sunk`: it went down in lava, just a fizzle; `silent`: arena cleared, no effects), then dispose the rig. */
  wreckDone(e: Bot, x: number, y: number, z: number, vx: number, vz: number, gy: number, sunk: boolean, silent: boolean): void;
}

const _p = new THREE.Vector3();
const _d = new THREE.Vector3();
const _root = { x: 0, y: 0, z: 0 };
const TRAIL = { count: 1, color: 0x2c2c32, size: 0.3, grow: 3, life: 0.9, speed: 0.3, up: 0.5, rise: 1, drag: 1.5, spread: 0.1, opacity: 0.6 };
const FLAME = { count: 1, color: 0xff7a1a, size: 0.25, grow: 2, life: 0.35, speed: 0.4, up: 0.8, rise: 1.2, drag: 1.5, spread: 0.15, opacity: 0.85, additive: 0.8 };
const SKID = { count: 1, color: 0xeef3f8, size: 0.35, grow: 2.6, life: 0.7, speed: 0.8, up: 0.7, rise: 0.2, drag: 2, spread: 0.3, opacity: 0.5 };
const BOUNCE_SPARKS = { count: 10, color: 0xff9a2a, speed: 9, spread: 0.6, size: 0.06, length: 0.04, gravity: 22, life: 0.35 };
const BOUNCE_SNOW = { color: 0xffffff, count: 8, speed: 4, size: 0.22, gravity: 14, life: 0.6 };
const STEAM = { count: 2, color: 0xdfe6ee, size: 0.5, grow: 3, life: 1.1, speed: 0.6, up: 1.5, rise: 1.5, drag: 1.2, spread: 0.4, opacity: 0.55 };
const LAVA_FIRE = { count: 2, color: 0xff6a10, size: 0.4, grow: 2.2, life: 0.5, speed: 0.8, up: 1.6, rise: 1.6, drag: 1.4, spread: 0.4, opacity: 0.9, additive: 0.85 };

export class BotWrecks {
  readonly pool = new WreckPool(MAX_WRECKS);
  /** Per body (pool index): next trail puff (s), started outside the walls (entering a gate), was in lava. */
  private trailT = new Float32Array(MAX_WRECKS);
  private sizzled = new Uint8Array(MAX_WRECKS);
  private world: WreckWorld;
  private outside: WreckWorld;

  constructor(private readonly host: WreckHost, arena: { minX: number; maxX: number; minZ: number; maxZ: number }) {
    const ground = (x: number, z: number, y: number): number => host.ground(x, z, y);
    // the arena object is live (setArenaHalfSize mutates it): read the walls through getters
    this.world = {
      ground,
      get minX() { return arena.minX; },
      get maxX() { return arena.maxX; },
      get minZ() { return arena.minZ; },
      get maxZ() { return arena.maxZ; },
    };
    // a bot wrecked while still driving in through a gate (outside the walls): no walls for it
    this.outside = { ground, minX: -1e4, maxX: 1e4, minZ: -1e4, maxZ: 1e4 };
  }

  /** Wrecks live now. */
  get live(): number {
    return this.pool.live;
  }

  /**
   * Hand `e`'s rig to a wreck: launched along (dirX, dirZ) (unit, away from the killing hit) with impact `tier`.
   * The bot is already out of gameplay; its rig stays in the scene until the wreck is done.
   */
  start(e: Bot, dirX: number, dirZ: number, tier: number, outside: boolean): void {
    const cap = currentPreset().fxScale < 1 ? LOW_WRECKS : MAX_WRECKS;
    const b = this.pool.acquire(cap);
    if (b.active) this.finish(b, false); // the oldest bursts early
    const i = this.pool.bodies.indexOf(b);
    const rig = e.rig;
    const t = Math.max(0, Math.min(3, tier | 0));
    const boss = e.isBoss;
    // hull: the bot's footprint and most of its height
    const hy = Math.max(0.3, rig.height * 0.42);
    b.setBox(Math.max(0.35, e.radius * 0.8), hy, Math.max(0.4, e.radius * 0.92), hy);
    const yaw = e.heading + e.spinVis;
    const mk = boss ? 1 : Math.min(MASS_MAX, Math.max(MASS_MIN, Math.pow(MASS_REF / Math.max(0.2, e.mass), MASS_EXP)));
    let sp = (boss ? LAUNCH_BOSS : LAUNCH)[t] * mk * (0.85 + Math.random() * 0.3);
    let vx = dirX * sp + e.kvx * KNOCK_CARRY + e.vx * 0.2;
    let vz = dirZ * sp + e.kvz * KNOCK_CARRY + e.vz * 0.2;
    sp = Math.hypot(vx, vz);
    if (sp > LAUNCH_CAP) {
      vx *= LAUNCH_CAP / sp;
      vz *= LAUNCH_CAP / sp;
    }
    const vy = (boss ? LIFT_BOSS : LIFT)[t] * Math.sqrt(mk) * (0.85 + Math.random() * 0.3) + (e.vert.airborne ? Math.max(0, e.vert.vy) * 0.5 : 0);
    // tumble head over heels away from the hit (top rotates toward the push), plus a little roll and yaw
    const w = (boss ? SPIN_BOSS : SPIN)[t] * mk * (0.8 + Math.random() * 0.4);
    const side = (Math.random() - 0.5) * w * 0.5;
    const wx = dirZ * w + dirX * side;
    const wz = -dirX * w + dirZ * side;
    const wy = (Math.random() - 0.5) * (boss ? 1.5 : 6);
    const life = boss ? MAX_LIFE : Math.min(MAX_LIFE, MIN_LIFE + Math.random() * LIFE_RAND + t * LIFE_TIER);
    const p = e.position;
    b.start(p.x + e.hoverX, e.groundY + e.hoverY + hy, p.z + e.hoverZ, yaw, vx, vy, vz, wx, wy, wz, life);
    if (t >= TIER_SMASH) b.restitution *= 1.15;
    b.owner = e;
    b.fit(outside ? this.outside : this.world);
    this.trailT[i] = 0;
    this.sizzled[i] = outside ? 2 : 0;
    // neutral body pose (the hit reaction's offsets would ride along otherwise); the white frames keep running
    const body = rig.body;
    body.position.x = 0;
    body.position.z = 0;
    body.rotation.set(0, 0, 0);
    if (e.type !== 'slushpile') body.scale.set(1, 1, 1);
    e.react.reset();
    rig.crust.visible = false;
    rig.stars.visible = false;
    rig.barShow = false;
    if (rig.ball) rig.ball.visible = rig.ball.visible && e.ballR > 0.15;
    this.place(b, e);
  }

  /** Step every live wreck (sim dt: a hit-stop freezes them too). */
  update(dt: number): void {
    const bodies = this.pool.bodies;
    const fx = this.host.ctx.fx;
    for (let i = 0; i < bodies.length; i++) {
      const b = bodies[i];
      if (!b.active) continue;
      const e = b.owner as Bot;
      e.white.tick();
      b.step(dt, this.sizzled[i] === 2 ? this.outside : this.world);
      this.place(b, e);
      const k = Math.min(1, b.age / b.life);
      this.char(e, k);
      // lava: once it touches down in it, it sinks
      if (!b.sinking && b.grounded && this.sizzled[i] !== 2 && this.host.inLava(b.px, b.pz)) {
        b.sink();
        this.sizzled[i] = 1;
        this.host.sfx('burst', 0.6, 0.7, 0.08);
        _p.set(b.px, b.py, b.pz);
        fx.smoke(_p, STEAM);
        fx.smoke(_p, LAVA_FIRE);
      }
      // trail: smoke (+ a lick of flame) while it flies; fire + steam while it sinks
      if ((this.trailT[i] -= dt) <= 0) {
        this.trailT[i] = TRAIL_GAP;
        _p.set(b.px, b.py + b.hy * 0.6, b.pz);
        if (b.sinking) {
          _p.y = Math.max(_p.y, this.host.ground(b.px, b.pz, b.py + 2) + 0.1);
          fx.smoke(_p, LAVA_FIRE);
          if (Math.random() < 0.5) fx.smoke(_p, STEAM);
        } else if (!b.sleeping || Math.random() < 0.35) {
          TRAIL.size = 0.22 + e.radius * 0.2;
          fx.smoke(_p, TRAIL);
          if (Math.random() < 0.6) fx.smoke(_p, FLAME);
        }
      }
      // bounces: sparks + snow off the ground, sparks off the walls, a thud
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
        if (b.wallHit) {
          this.host.sfx('wallHit', 0.35 + 0.4 * s, 1.2 - e.radius * 0.1, 0.06);
          if (s > 0.5) fx.shake(0.12 * s);
        } else this.host.sfx('thud', 0.25 + 0.35 * s, 1.3 - e.radius * 0.12, 0.06);
      }
      // skid: powder off the ground while it slides
      if (b.grounded && !b.sinking && b.vx * b.vx + b.vz * b.vz > 4 && Math.random() < 0.6) {
        _p.set(b.px, this.host.ground(b.px, b.pz, b.py) + 0.1, b.pz);
        fx.smoke(_p, SKID);
      }
      if (b.done || (b.sleeping && b.age >= Math.max(MIN_LIFE, b.settledAt + SETTLED_BURST))) this.finish(b, false);
    }
  }

  /** Burst / dispose every live wreck now (arena cleared: no effects). */
  clear(): void {
    for (const b of this.pool.bodies) if (b.active) this.finish(b, true);
  }

  private finish(b: WreckBody, silent: boolean): void {
    const e = b.owner as Bot;
    b.active = false;
    b.owner = null;
    e.white.restore();
    const gy = this.host.ground(b.px, b.pz, b.py + b.hy);
    this.host.wreckDone(e, b.px, b.py, b.pz, b.vx, b.vz, gy, b.sinking, silent);
  }

  /** Rig root from the body: the feet origin under the centre of mass, the body's orientation. */
  private place(b: WreckBody, e: Bot): void {
    b.rootPosition(_root);
    const root = e.rig.root;
    root.position.set(_root.x, _root.y, _root.z);
    root.quaternion.set(b.qx, b.qy, b.qz, b.qw);
  }

  /** Scorch the paint as it burns (k: 0 at the kill .. 1 at the burst), eyes out, glow out. */
  private char(e: Bot, k: number): void {
    const rig = e.rig;
    const keep = 1 - CHAR * Math.min(1, k * 1.4);
    const hot = Math.max(0, 1 - k * 2.5);
    for (let j = 0; j < rig.paint.length; j++) {
      const m = rig.paint[j];
      m.color.copy(rig.paintBase[j]).multiplyScalar(keep);
      // a hot glow right after the kill that cools off, and a faint ember flicker after
      m.emissive.setRGB(0.55 * hot + 0.08 * Math.random() * k, 0.18 * hot, 0.02 * hot);
    }
    if (rig.eye) rig.eye.emissiveIntensity = k < 0.12 && Math.random() < 0.5 ? rig.eyeBase : 0.02;
    if (rig.glow) rig.glow.emissiveIntensity = 0.05;
    if (e.holo) {
      const u = e.holo.uniforms;
      u.uAlpha.value = Math.max(0.15, 1 - k * 0.8) * (Math.random() < 0.15 ? 0.5 : 1);
      u.uBoost.value = 0.3 * (1 - k);
      u.uFlash.value = e.white.on ? 1.5 : 0;
      u.uBase.value = e.rig.root.position.y;
    }
  }
}
