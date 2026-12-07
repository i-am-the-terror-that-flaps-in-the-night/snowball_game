import * as THREE from 'three';
import type { EnemyHandle, PlowAPI } from '../../core/types';
import { Focus, Kit, type AbilityDesc, type VehicleKit, Reach, WAVE_BAND, _p, _q, castOrigin, floorTop, waveFloor, type CastOrigin, type CombatHost } from './shared';
import { GroundDisc } from './groundDisc';
import { ultMeter } from './ultimates';
import { IsotopeFx, craterMaterial, fxRand, isoClock, withFxRandom, setSludge, sludgeMaterial } from '../../fx/isotopeFx';

/* Constant FX options for per-frame / per-hit paths (hoisted so they are not rebuilt per call; never mutated). */
const UPDATE_PUDDLES_BURST = { color: 0x7dff4a, count: 1, speed: 0.8, size: 0.14, gravity: -3, life: 0.6 };
const UPDATE_POOLS_BURST = { color: 0xb8ff6a, count: 1, speed: 1, size: 0.16, gravity: -3, life: 0.7 };
const UPDATE_AURA_BURST = { color: 0x5dff3a, count: 1, speed: 0.6, size: 0.18, gravity: -2.5, life: 0.6 };
const UPDATE_RADS_BURST = { color: 0xb8ff6a, count: 2, speed: 1.6, size: 0.12, gravity: -1.5, life: 0.55 };
const UPDATE_RADS_BURST_2 = { color: 0x7dff4a, count: 1, speed: 0.8, size: 0.16, gravity: -3, life: 0.5 };
/** The NUKE's green afterflashes: seconds after the blast, and their sparks. */
const NUKE_PULSES = [0.16, 0.38, 0.62, 0.9, 1.22, 1.58, 2.0, 2.45, 2.95];
const NUKE_PULSE_BURST = { color: 0x9dff5a, count: 8, speed: 12, size: 0.26, gravity: 1, life: 0.6 };
const UPDATE_RADS_BURST_3 = { color: 0x9dff5a, count: 16, speed: 9, size: 0.22, gravity: 2, life: 0.55 };
/** RAD SPRAYER droplets off the stream (speed set per tick from the reach), and the splash where it comes down
 *  (fx/isotopeFx.ts SprayJet draws the stream itself). */
const SPRAY_DROPS = { color: 0xc8ff5a, count: 4, speed: 18, size: 0.11, length: 0.05, gravity: 7, life: 0.4, spread: 0.3 };
const SPRAY_SPLASH_BURST = { color: 0x9dff5a, count: 3, speed: 2.6, size: 0.13, gravity: -6, life: 0.4 };
/** Meltdown: hot sparks and globs of sludge flung out of the pop. */
const MELT_SPARKS = { color: 0xeaff6a, count: 18, speed: 12, size: 0.16, gravity: -2, life: 0.55 };
const MELT_GLOBS = { color: 0x5dff2a, count: 16, speed: 8, size: 0.26, gravity: -11, life: 0.9 };
/** NUKE: debris sparks thrown out of the flash. */
const NUKE_SPARKS = { color: 0xeaffc0, count: 26, speed: 24, size: 0.3, gravity: 5, life: 0.7 };
/** Meltdown visual timing: the energy sphere pops (and its shockwave band leaves) this long after the cast. */
const MELT_POP_S = 0.08;
/** The NUKE crater: radius share of NUKE_RADIUS (inside the melted snow), heat decay (s). */
const CRATER_FRAC = 0.62;
const CRATER_COOL = 6;

/** Knockback scratch: damage() copies it synchronously and never keeps it. Never written from Combat.hitPlow (the
 *  Duel victim path), so it stays valid across the nested victim hit. */
const _kb = new THREE.Vector3();
/** Afterflash arc end (scratch). */
const _r = new THREE.Vector3();

/** ISOTOPE: irradiated bots take this much extra damage from the player; radiation lasts RAD_SECONDS after the
 *  last dose. Fallout pools tick every POOL_TICK; Chain Reaction blasts reach CHAIN_RADIUS. */
// Design floor from the user (stronger irradiation): balance ISOTOPE through damage numbers, not by lowering RAD_VULN
// below 1.3 or removing the radiation burn / the trail's grip.
export const RAD_VULN = 1.3;
/** Lead lining (ISOTOPE): hits from a bot it has irradiated hurt this much less (Combat.hitPlow; bots only, so never
 *  in Duel / Brawl). Rewards dosing the pack before wading into it. */
export const LEAD_LINING = 0.2;
const RAD_SECONDS = 3;
/** Radiation burns too: every RAD_TICK s an irradiated bot takes RAD_DPS x RAD_TICK (x damage mult x reactorBoost). */
const RAD_TICK = 0.5;
export const RAD_DPS = 5.5;
/** TANK-BUSTER (role rework: ISOTOPE is the specialist, zone + damage over time + tank-buster): every burn tick also
 *  takes TANK_BUSTER x RAD_TICK of the target's max HP (0.5% per second of burn), true damage on top of the burn
 *  (no damage mult, vulnerability or armour; no lifesteal). Bots count their max HP only up to TANK_BUSTER_BOT_HP:
 *  1500 sits just above the base campaign bosses (600-1100) and below THE DONALD / MEGAPLOW (2400-2600) and Hard /
 *  Survival-scaled bosses, so it is a real bite on a fresh run's boss (~7.5 HP/s) but a 1e5-HP late boss doesn't
 *  melt at 500 HP/s; past the early game, where the kit's own damage has grown, it fades to a few percent. Duel
 *  plows count in full (360-540 HP: BRUTUS, the biggest tank, loses ~2.7 HP/s of burn, ARSENAL ~1.8) and the
 *  Duel lands it as dealt (DamageOpts.hpShare). */
export const TANK_BUSTER = 0.005;
export const TANK_BUSTER_BOT_HP = 1500;
/** HP one burn tick of TANK-BUSTER takes off a target with `maxHp` (pvp: a Duel plow, counted in full). */
export const tankBusterTick = (maxHp: number, pvp: boolean): number =>
  TANK_BUSTER * RAD_TICK * Math.max(0, pvp ? maxHp : Math.min(maxHp, TANK_BUSTER_BOT_HP));
const POOL_TICK = 0.3;
const MAX_POOLS = 4;
const CHAIN_RADIUS = 4;
/** NUKE (ISOTOPE): Critical Mass fills from radiation damage dealt (this much on a fresh plow, see ultCharge); the
 *  next F arms a NUKE that goes off instantly — NUKE_DMG_MULT x Meltdown damage across NUKE_RADIUS, falling off to
 *  NUKE_RIM_FRAC at the edge, plus a giant fallout pool. */
export const NUKE_CHARGE_DMG = 1800;
const NUKE_RADIUS = 18;
const NUKE_DMG_MULT = 2.6;
const NUKE_RIM_FRAC = 0.35;
const NUKE_KNOCK = 26;

/** RAD SPRAYER (SPACE, hold): tick, damage per tick on the nearest bot in the cone (x damage mult x reactorBoost),
 *  share for the others in the cone, cone half angle (cos), reach (+ Mega Hopper: ball radius above the 1.2 m base),
 *  nozzle position on the hauler's nose (vehicles/isotope.ts), and the share of its damage that fills Critical Mass. */
const SPRAY_TICK = 0.12;
export const SPRAY_DAMAGE = 2.4; // ISOTOPE buff by request, mainly the Rad Sprayer: 1.6 -> 2.4
const SPRAY_SPLASH = 0.65; // ISOTOPE buff by request, mainly the Rad Sprayer: 0.55 -> 0.65
const SPRAY_COS = Math.cos(0.85); // ISOTOPE buff by request, mainly the Rad Sprayer: 0.75 -> 0.85 rad half angle (43 -> 49 deg)
/** Avalanche Core on the hauler: a wider spray cone (60 deg half angle). */
const SPRAY_COS_WIDE = Math.cos(1.05);
/** RAD SPRAYER leans on Meltdown's reactor overheat to this power (its own Rad Sprayer line does the rest). */
const SPRAY_REACTOR_EXP = 0.6; // ISOTOPE buff by request, mainly the Rad Sprayer: 0.8 -> 0.6 (power moved from high to fresh / mid)
export const sprayRange = (ballR: number) => 8.5 + 2 * Math.max(0, ballR - 1.2);
const NOZZLE_Y = 1.25;
const NOZZLE_Z = 2.3;
const SPRAY_CRIT = 0.5;
/** RAD DOSE: the sprayer's signature. Only SPRAY_DIRECT of a spray hit lands on contact; the rest soaks in as a dose
 *  (x DOSE_BONUS for the wait) that keeps burning long after the nozzle moves on: each RAD_TICK the bot loses
 *  dose/DOSE_TAU of it (plus a small floor so it always runs out), roughly 10-15 s of burn after a good soak. A dosed
 *  bot stays irradiated (vulnerable + the base burn) for as long as it carries a dose, and leaks DOSE_SPREAD of every
 *  burn into the nearest bot within DOSE_SPREAD_R m (contagion: a dense pack keeps cooking). The dose's share of each
 *  burn repairs the plow through lifesteal (Salvage), x DOSE_HEAL; the base burn does not. */
const SPRAY_DIRECT = 0.5; // ISOTOPE buff by request, mainly the Rad Sprayer: 0.35 -> 0.5 (more lands on contact)
const DOSE_BONUS = 1.4;
const DOSE_TAU = 5;
const DOSE_FLOOR = 0.6;
const DOSE_SPREAD = 0.2;
const DOSE_SPREAD_R = 3.5;
/** Share of a normal hit's lifesteal the RAD DOSE soak repays (1 = same, 0.5 = half). */
const DOSE_HEAL = 1;
/** FALLOUT TRAIL (E): seconds of trail, a puddle every TRAIL_DROP s (TRAIL_N pooled), each PUDDLE_LIFE s; damage tick
 *  and dps (Half-Life pool dps share), radius (Half-Life pool radius share). */
const TRAIL_SECONDS = 4;
const TRAIL_DROP = 0.3;
const TRAIL_N = 12;
const PUDDLE_LIFE = 3.5;
const TRAIL_TICK = 0.3;
/** Whirlwind Turbine levels (whirlDamage above its base 10) make the coolant hotter; Snow Compactor (collectRate
 *  above its base 0.12) makes it thicker, so puddles linger longer (up to 2x); Frost Core: the sludge holds bots. */
export const trailDps = (poolDps: number, whirlDamage = 10) => (22 + poolDps * 0.6) * Math.max(1, whirlDamage / 10);
export const puddleLife = (collectRate: number) => PUDDLE_LIFE * Math.min(2, Math.max(1, collectRate / 0.12));
const SLUDGE_HOLD = 0.6;
/** Every puddle grips: a bot dosed in one is held this long (Frost Core: SLUDGE_HOLD). */
const SLUDGE_GRIP = 0.3;
export const trailRadius = (poolR: number) => 1.6 + poolR * 0.12;
/** Meltdown upgrades overheat the whole reactor: RAD SPRAYER and FALLOUT TRAIL grow with Meltdown's base damage,
 *  slowly at first and steeply late (the early levels already pay off through Meltdown and its pools). */
export const reactorBoost = (meltDamage: number) => 1 + 1.0 * Math.max(0, meltDamage / 125 - 1) ** 2.5;
const _f = new THREE.Vector3();
const _d = new THREE.Vector3();

/** ISOTOPE: Meltdown + fallout pools, Rad Aura, radiation, Chain Reaction and the NUKE. */
export class IsotopeKit extends Kit implements VehicleKit {

  /* ---- REACTOR HAULER: SPACE RAD SPRAYER (hold) and E FALLOUT TRAIL (VehicleKit, see ./shared.ts) ---- */
  readonly primaryDesc: AbilityDesc = { icon: '☣️', label: 'SPRAY', hint: 'hold for RAD SPRAYER' };
  readonly secondaryDesc: AbilityDesc = { icon: '🟢', label: 'TRAIL', hint: 'FALLOUT TRAIL' };
  /** RAD SPRAYER: tick timer / count; is it spraying this frame (HUD / tests). */
  private sprayT = 0;
  private sprayN = 0;
  sprayOn = false;
  /** FALLOUT TRAIL: seconds of trail left, next drop timer, damage tick timer, bots dosed this tick. */
  trailT = 0;
  private dropT = 0;
  private trailTickT = 0;
  private trailDosed = new Set<number>();
  private puddles: { disc: GroundDisc; mat: THREE.ShaderMaterial; x: number; z: number; r: number; t: number; life: number; seed: number; from: CastOrigin }[] = [];

  /** SPACE (hold): every SPRAY_TICK s the nozzle on the hauler's nose hoses a glowing cone (SPRAY_COS half angle,
   *  sprayRange + Mega Hopper) that doses every bot in it: radiation damage, irradiated. The nearest takes full
   *  damage, the rest SPRAY_SPLASH of it. Meltdown upgrades overheat the reactor (reactorBoost). */
  primary(dt: number, held: boolean, _pressed: boolean): void {
    this.sprayT -= dt;
    this.sprayOn = held;
    if (!held || this.sprayT > 0) return;
    const st = this.b.stats;
    const tick = SPRAY_TICK * Math.max(0.4, st.cooldownMult || 1);
    this.sprayT = Math.max(0, this.sprayT + tick);
    const plow = this.b.plow;
    if (!plow || plow.dead) return;
    const ctx = this.ctx;
    const px = plow.position.x;
    const pz = plow.position.z;
    plow.getForward(_f);
    const floor = plow.surfaceY || 0;
    const range = sprayRange(st.maxBallRadius) + (st.sprayReach || 0);
    this.sprayN++;
    // The stream itself is drawn by the SprayJet (updateFx); here droplets fly off it and it splashes down at the end.
    _p.set(px + _f.x * NOZZLE_Z, floor + NOZZLE_Y, pz + _f.z * NOZZLE_Z);
    _d.set(_f.x, -0.12, _f.z);
    SPRAY_DROPS.speed = range * 2.2;
    ctx.fx.sparks(_p, _d, SPRAY_DROPS);
    if (this.sprayN % 2 === 0) {
      const a = (fxRand() - 0.5) * 0.9;
      const dd = range * (0.55 + fxRand() * 0.35);
      const sx = px + (_f.x * Math.cos(a) - _f.z * Math.sin(a)) * dd;
      const sz = pz + (_f.z * Math.cos(a) + _f.x * Math.sin(a)) * dd;
      _q.set(sx, floorTop(ctx.terrain, this.fxSnow, plow.position.y, sx, sz) + 0.2, sz);
      ctx.fx.burst(_q, SPRAY_SPLASH_BURST);
    }
    if (this.sprayN % 3 === 0) this.b.audio.play('whirlTick', { volume: 0.22, pitch: 0.55 + Math.random() * 0.1 });
    const cone = st.avalancheCore ? SPRAY_COS_WIDE : SPRAY_COS;
    const hits = this.collect(px, pz, range + 1, Reach.Body);
    let near: EnemyHandle | null = null;
    let nd = Infinity;
    let n = 0;
    for (let i = 0; i < hits.length; i++) {
      const e = hits[i];
      if (!e.alive) continue;
      const dx = e.position.x - px;
      const dz = e.position.z - pz;
      const d = Math.hypot(dx, dz) || 1e-3;
      if (d - e.radius > range || (dx * _f.x + dz * _f.z) / d < cone) continue;
      hits[n++] = e;
      if (d < nd) {
        nd = d;
        near = e;
      }
    }
    if (near) {
      const dmg = SPRAY_DAMAGE * reactorBoost(st.meltDamage) ** SPRAY_REACTOR_EXP * (st.sprayBoost || 1);
      for (let i = 0; i < n; i++) {
        const e = hits[i];
        const hp0 = e.hp;
        const share = dmg * (e === near ? 1 : SPRAY_SPLASH);
        // FOCUS: the Rad Sprayer is SPACE (primary), its RAD DOSE too (scaled here, so the burn doesn't scale it again).
        this.radHit(e, share * SPRAY_DIRECT, true, SPRAY_CRIT, 0, false, Focus.Primary);
        this.addDose(e, share * (1 - SPRAY_DIRECT) * DOSE_BONUS * this.focus(Focus.Primary));
        if (this.sprayN % 2 === 0) {
          _q.set(e.position.x, e.position.y + e.radius * 0.8, e.position.z);
          ctx.fx.burst(_q, { color: 0x9dff5a, count: 3, speed: 3, size: 0.1, gravity: -2, life: 0.4 });
          const dealt = Math.max(0, hp0 - Math.max(0, e.hp));
          if (e === near && dealt > 0 && this.sprayN % 6 === 0) ctx.fx.floatText(_q, `☣${Math.round(dealt * 3)}`, '#9dff5a', 0.75);
        }
      }
    }
    this.clearTargets();
  }

  /** E: FALLOUT TRAIL — for TRAIL_SECONDS the reactor dumps coolant: a toxic puddle every TRAIL_DROP s behind the
   *  hauler (Half-Life: wider, hotter) that doses bots driving through. Ticks the puddles every frame. */
  secondary(dt: number, _held: boolean, pressed: boolean): boolean {
    let fired = false;
    const plow = this.b.plow;
    if (pressed && plow && !plow.dead) {
      fired = true;
      this.trailT = TRAIL_SECONDS;
      this.dropT = 0;
      _q.set(plow.position.x, (plow.surfaceY || 0) + 1.2, plow.position.z);
      this.ctx.fx.smoke(_q, { count: 6, color: 0x7dff4a, additive: 0.4, size: 0.6, grow: 2.5, life: 0.7, speed: 3, up: 2, rise: 0.6, drag: 2, spread: 0.6, opacity: 0.6 });
      // The reactor vents: a small toxic band round the hauler.
      this.vis.set.waves.spawn(plow.position.x, this.waveY(plow.position.x, plow.position.z, 3.2, plow.surfaceY || 0), plow.position.z, 0.8, 3.2, 0.4, 0.5, 0.9, 0.8);
      this.b.audio.play('burst', { volume: 0.5, pitch: 0.6 });
      this.b.audio.play('steal', { volume: 0.4, pitch: 0.7 });
    }
    if (this.trailT > 0) {
      this.trailT -= dt;
      this.dropT -= dt;
      if (plow && !plow.dead && this.dropT <= 0) {
        this.dropT += TRAIL_DROP;
        plow.getForward(_f);
        const x = plow.position.x - _f.x * 1.9;
        const z = plow.position.z - _f.z * 1.9;
        this.layPuddle(x, z, trailRadius(this.b.stats.poolRadius), castOrigin(plow, this.trailFrom));
        _q.set(x, (plow.surfaceY || 0) + 0.5, z);
        this.ctx.fx.burst(_q, { color: 0x5dff2a, count: 2, speed: 1.5, size: 0.18, gravity: -6, life: 0.4 });
      }
    }
    this.updatePuddles(dt);
    return fired;
  }

  private readonly trailFrom: CastOrigin = { y: 0, deck: -1 };

  private layPuddle(x: number, z: number, r: number, from: CastOrigin): void {
    let pd = this.puddles.find((p) => p.t <= 0);
    if (!pd) pd = this.puddles.reduce((a, b) => (a.t < b.t ? a : b));
    pd.x = x;
    pd.z = z;
    pd.r = r;
    pd.t = pd.life = puddleLife(this.b.stats.collectRate);
    pd.seed = fxRand() * 40;
    pd.from.y = from.y;
    pd.from.deck = from.deck;
    pd.disc.place(this.ctx.terrain, x, z, r, from.y, from.deck, 0.05, this.b.snow);
  }

  /** Puddles: fade, bubble, and every TRAIL_TICK dose each bot standing in one (once per tick, overlaps don't stack). */
  private updatePuddles(dt: number): void {
    const ctx = this.ctx;
    this.trailTickT -= dt;
    const tick = this.trailTickT <= 0;
    if (tick) {
      this.trailTickT += TRAIL_TICK;
      if (this.trailTickT < 0) this.trailTickT = 0;
      this.trailDosed.clear();
    }
    const st = this.b.stats;
    const dmg = trailDps(st.poolDps, st.whirlDamage) * reactorBoost(st.meltDamage) * TRAIL_TICK;
    for (let k = 0; k < this.puddles.length; k++) {
      const pd = this.puddles[k];
      if (pd.t <= 0) continue;
      pd.t -= dt;
      if (pd.t <= 0) {
        pd.disc.hide();
        continue;
      }
      setSludge(pd.mat, 0.9 * Math.min(1, pd.t / 0.6, (pd.life - pd.t) / 0.1 + 0.4), pd.r, pd.seed, pd.life - pd.t);
      if (!tick) continue;
      if (Math.random() < 0.4) {
        _q.set(pd.x + (Math.random() - 0.5) * pd.r, pd.from.y + 0.25, pd.z + (Math.random() - 0.5) * pd.r);
        // Fewer motes now the sludge bubbles itself (fxRand: the game's random stream stays as it was).
        if (fxRand() < 0.4) ctx.fx.burst(_q, UPDATE_PUDDLES_BURST);
      }
      const hits = this.b.enemies.query(pd.x, pd.z, pd.r, this.buf);
      for (let i = 0; i < hits.length; i++) {
        const e = hits[i];
        if (!e.alive || this.trailDosed.has(e.id) || !this.reaches(e, Reach.Wave, pd.from)) continue;
        this.trailDosed.add(e.id);
        this.radHit(e, dmg, false, SPRAY_CRIT, st.frostCore ? SLUDGE_HOLD : SLUDGE_GRIP, false, Focus.Ability);
      }
    }
  }

  /** Meltdown recharge 0..1. */
  meltCharge = 1;
  /** Fallout pools (pooled glowing discs draped over the floor). `from`: the floor the pool was cast on; the pool only
   *  doses bots standing on that floor (not one flying over it or on a deck above), whatever the plow does since. */
  private pools: { disc: GroundDisc; mat: THREE.ShaderMaterial; x: number; z: number; r: number; t: number; life: number; tickT: number; seed: number; from: CastOrigin; ult: boolean }[] = [];
  /** Irradiated bots -> seconds of radiation left. */
  readonly rads = new Map<EnemyHandle, number>();
  /** RAD DOSE still soaking in, per bot (raw damage, before damage mult / vulnerability). */
  readonly doses = new Map<EnemyHandle, number>();
  /** Radiation burn tick timer. */
  private radBurnT = 0;
  /** Chain Reaction blasts queued by irradiated wrecks. */
  readonly chainQueue: { x: number; y: number; z: number }[] = [];
  private radFxT = 0;
  private auraT = 0;
  private buf: EnemyHandle[] = [];
  /** When each bot last took a pool tick (ctx.time). */
  private poolHitAt = new Map<EnemyHandle, number>();
  /** Where the NUKE went off, and the floor it went off on (detonate reads them). */
  private nukeX = 0;
  private nukeZ = 0;
  private readonly nukeFrom: CastOrigin = { y: 0, deck: -1 };
  private readonly meltFrom: CastOrigin = { y: 0, deck: -1 };
  /** Seconds since the NUKE went off (-1 = none), and the next green afterflash in NUKE_PULSES. */
  private nukePulseT = -1;
  private nukePulseI = 0;

  constructor(h: CombatHost) {
    super(h);
    // Fallout pools and trail puddles: bubbling sludge decals (fx/isotopeFx.ts), normal-blended with a dark crust so
    // they read on white snow (an additive glow vanishes there); one shader program for all of them.
    for (let i = 0; i < MAX_POOLS; i++) {
      const mat = sludgeMaterial(true);
      this.pools.push({ disc: new GroundDisc(h.ctx.scene, mat), mat, x: 0, z: 0, r: 1, t: 0, life: 1, tickT: 0, seed: 0, from: { y: 0, deck: -1 }, ult: false });
    }
    for (let i = 0; i < TRAIL_N; i++) {
      const mat = sludgeMaterial(false);
      this.puddles.push({ disc: new GroundDisc(h.ctx.scene, mat), mat, x: 0, z: 0, r: 1, t: 0, life: 1, seed: 0, from: { y: 0, deck: -1 } });
    }
  }

  // Visuals (lazily built on first use so non-ISOTOPE pilots never pay for them): the spray stream, wave bands, the
  // Meltdown sphere, the NUKE (flash, dome, mushroom cloud, surge), the radiation shimmer and the NUKE crater.
  private fx: { set: IsotopeFx; crater: { disc: GroundDisc; mat: THREE.ShaderMaterial; t: number; life: number } } | null = null;

  private get vis() {
    if (!this.fx) {
      this.fx = withFxRandom(() => {
        const mat = craterMaterial();
        const disc = new GroundDisc(this.ctx.scene, mat);
        // Under the fallout pool laid on top of it.
        disc.mesh.renderOrder = 1;
        return { set: new IsotopeFx(this.ctx.scene), crater: { disc, mat, t: 0, life: 1 } };
      });
    }
    return this.fx;
  }

  /** Build the effects now (hidden) so the load-time warm-up compiles them (render/warmup.ts). */
  prewarm(): void {
    void this.vis;
  }

  /** Visible off-scene stand-ins of the hidden ISOTOPE effects (Game's warm set): one sludge decal of each kind and
   *  the crater share their programs with the rest. */
  warmMeshes(): THREE.Object3D[] {
    const v = this.vis;
    return v.set.warmMeshes([this.pools[0].disc.mesh, this.puddles[0].disc.mesh, v.crater.disc.mesh]);
  }

  /** Snow depth for effect placement only: a bound snow that is a stand-in (a headless sim's stub) reads as bare
   *  ground, so the VFX never break a simulation. */
  private readonly fxSnow = {
    getDepth: (x: number, z: number): number => {
      const d: unknown = this.b.snow?.getDepth(x, z);
      return typeof d === 'number' ? d : 0;
    },
  };

  private get live(): boolean {
    return this.b.stats.plowKind === 'isotope' && !this.b.stats.snowKit;
  }

  /** Height for a flat wave band of radius R round (x, z) cast from feet height fromY: the highest floor top (snow
   *  included) at the centre and round its outer ring, so the band lies on the snow instead of under it. */
  private waveY(x: number, z: number, R: number, fromY: number): number {
    const t = this.ctx.terrain;
    const snow = this.fxSnow;
    let y = floorTop(t, snow, fromY, x, z);
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * Math.PI * 2;
      for (let k = 0; k < 2; k++) {
        const r = R * (k ? 0.95 : 0.7);
        const fy = floorTop(t, snow, fromY, x + Math.sin(a) * r, z + Math.cos(a) * r);
        // past a deck edge (a much lower floor) does not count
        if (Math.abs(fy - fromY) < 2.5) y = Math.max(y, fy);
      }
    }
    return Math.min(y, fromY + 1.5);
  }

  /** Every frame (from updatePools, which always runs): the shader clock, the spray stream, waves / Meltdown / NUKE and
   *  the crater's cooling. */
  private updateFx(dt: number): void {
    isoClock.value = this.ctx.time;
    const plow = this.b.plow;
    const spray = this.sprayOn && this.live && !!plow && !plow.dead;
    if (!this.fx && !spray) return;
    const v = this.vis;
    if (plow) {
      plow.getForward(_f);
      const st = this.b.stats;
      const range = sprayRange(st.maxBallRadius) + (st.sprayReach || 0);
      const fy = plow.position.y;
      const endY = floorTop(this.ctx.terrain, this.fxSnow, fy, plow.position.x + _f.x * range * 0.85, plow.position.z + _f.z * range * 0.85) - fy + 0.3;
      v.set.spray.set(dt, spray, plow.position.x, fy, plow.position.z, Math.atan2(_f.x, _f.z), range, st.avalancheCore ? 1.05 : 0.85, NOZZLE_Y, NOZZLE_Z, Math.max(0.3, Math.min(NOZZLE_Y, endY)), this.ctx.time);
    } else v.set.spray.hide();
    v.set.update(dt);
    const cr = v.crater;
    if (cr.t > 0) {
      cr.t -= dt;
      if (cr.t <= 0) cr.disc.hide();
      else {
        const age = cr.life - cr.t;
        cr.mat.uniforms.uOpacity.value = Math.min(1, age / 0.15, cr.t / 1.5);
        cr.mat.uniforms.uHeat.value = Math.max(0.12, 1 - age / CRATER_COOL);
      }
    }
  }

  /** Lay a fallout pool (a free disc, else the oldest) of radius r on the cast floor `from` at (x, z). */
  private layPool(x: number, z: number, r: number, life: number, from: CastOrigin, ult = false): void {
    let pl = this.pools.find((p) => p.t <= 0);
    if (!pl) pl = this.pools.reduce((a, b) => (a.t < b.t ? a : b));
    pl.x = x;
    pl.z = z;
    pl.r = r;
    pl.life = pl.t = life;
    pl.tickT = 0;
    pl.ult = ult;
    pl.seed = fxRand() * 40;
    pl.from.y = from.y;
    pl.from.deck = from.deck;
    // After the cast's melt: the pool lies on the snow left at its rim.
    pl.disc.place(this.ctx.terrain, x, z, r, from.y, from.deck, 0.06, this.b.snow);
  }

  /** Dose a bot: (re)start its radiation timer. */
  private irradiate(e: EnemyHandle): void {
    if (e.alive) this.rads.set(e, RAD_SECONDS);
  }

  /** Soak a RAD DOSE into a bot (it burns off over the next several seconds, see updateRads). */
  addDose(e: EnemyHandle, amount: number): void {
    if (!e.alive || amount <= 0) return;
    this.irradiate(e);
    this.doses.set(e, (this.doses.get(e) ?? 0) + amount);
  }

  /** Radiation damage to one bot (player credit, irradiates it). `kind`: the FOCUS kind of the hit (an `ult` hit is
   *  always Ult). */
  private radHit(e: EnemyHandle, amount: number, heal = false, critFrac = 1, freezeSeconds = 0, ult = false, kind: Focus = Focus.Neutral): void {
    if (!e.alive) return;
    this.irradiate(e);
    const hp0 = e.hp;
    const killed = this.b.enemies.damage(e, amount * this.b.stats.damageMult * this.focus(ult ? Focus.Ult : kind) * this.hitMult(e), { source: 'other', fromX: e.position.x, fromZ: e.position.z, freezeSeconds: freezeSeconds || undefined, ult: ult || undefined });
    const dealt = Math.max(0, hp0 - Math.max(0, e.hp));
    this.h.crit = Math.min(1, this.h.crit + (dealt * critFrac) / ultMeter(this.b, NUKE_CHARGE_DMG));
    this.h.ultFed = true;
    if (ult) this.h.ultBlock = true;
    this.onPlayerHit(dealt, killed, e, false, heal);
  }

  /** Meltdown (F on ISOTOPE): a toxic blast around the plow that leaves a fallout pool behind. */
  updateMeltdown(dt: number): void {
    const ctx = this.ctx;
    const st = this.b.stats;
    const plow = this.b.plow;
    if (st.meltDamage <= 0 || !plow || plow.dead) return;
    if (this.meltCharge < 1) this.meltCharge = Math.min(1, this.meltCharge + (st.meltCooldown > 0 ? dt / st.meltCooldown : 1));
    if (!this.b.input.wasPressed('KeyF')) return;
    if (this.h.crit >= 1) return this.armNuke(plow);
    if (this.meltCharge < 1) {
      this.b.audio.play('error');
      return;
    }
    this.meltCharge = 0;
    this.b.events.emit('ability', { nuke: false });
    this.b.plow?.bodyKick?.(false); // the hull kicks (suspension)
    const px = plow.position.x;
    const pz = plow.position.z;
    const R = st.meltRadius;
    // Fx start on the floor under the plow (0 on flat arenas).
    const from = castOrigin(plow, this.meltFrom);
    const top = from.y;
    // A fresnel energy sphere swells round the hauler and pops into a toxic shockwave band out to R (fx/isotopeFx.ts),
    // flinging hot sparks and globs of sludge.
    const v = this.vis.set;
    v.melts.spawn(px, top, pz, R);
    v.waves.spawn(px, this.waveY(px, pz, R, top), pz, R * 0.35, R, 0.5, 0.42, 1.8, 1, MELT_POP_S);
    _q.set(px, top + 1, pz);
    ctx.fx.burst(_q, MELT_SPARKS);
    ctx.fx.burst(_q, MELT_GLOBS);
    this.shake(0.7);
    this.impactHit('meltdown', _q.set(px, top + 1, pz));
    this.b.audio.play('thud', { pitch: 0.7 });
    this.b.audio.play('zap', { volume: 0.6, pitch: 0.5 });
    this.smashProps(px, pz, R);
    const hits = this.collect(px, pz, R, Reach.Wave);
    for (let i = 0; i < hits.length; i++) {
      const e = hits[i];
      if (!e.alive) continue;
      const d = Math.hypot(e.position.x - px, e.position.z - pz);
      const fall = 1 - 0.4 * Math.min(1, d / R);
      const hp0 = e.hp;
      this.radHit(e, st.meltDamage * fall, true, 1, 0, false, Focus.Ability);
      const dealt = Math.max(0, hp0 - Math.max(0, e.hp));
      _q.set(e.position.x, e.position.y + e.radius + 1.2, e.position.z);
      if (dealt > 0) ctx.fx.floatText(_q, `☢${Math.round(dealt)}`, '#9dff5a', 1.1);
    }
    this.clearTargets();
    // Fallout pool. The blast melts the snow, so the pool sits on bare ground.
    this.b.snow.melt(px, pz, st.poolRadius, 1);
    this.layPool(px, pz, st.poolRadius, st.poolSeconds, from);
  }

  /** Critical Mass full + F: the NUKE goes off right where the plow stands. */
  private armNuke(plow: PlowAPI): void {
    this.h.crit = 0;
    this.b.events.emit('ability', { nuke: true });
    this.b.plow?.bodyKick?.(true); // the hull kicks (suspension)
    this.nukeX = plow.position.x;
    this.nukeZ = plow.position.z;
    castOrigin(plow, this.nukeFrom);
    this.ctx.ui.toast(this.b.local ? '☢ NUKE!' : '☢ INCOMING NUKE!', 'big');
    this.detonate();
  }

  private detonate(): void {
    const ctx = this.ctx;
    const st = this.b.stats;
    const px = this.nukeX;
    const pz = this.nukeZ;
    const R = NUKE_RADIUS;
    const top = this.nukeFrom.y;
    this.smashProps(px, pz, R);
    // Flash, shockwave rings, a rising stem and a mushroom cap, all from the floor it went off on: everything glows
    // radioactive green (a white-hot core, then green light, green rings and a green-lit cloud).
    // A blinding (bounded) Cherenkov flash that settles into a fresnel shock dome at NUKE_RADIUS, a real mushroom
    // cloud (a rising stem into a rolling toroidal cap, glowing from inside, cooling to grey), a ground-hugging base
    // surge and thick wave bands out to the blast radius (fx/isotopeFx.ts); the crater and the giant fallout pool are
    // laid after the melt (below).
    const v = this.vis.set;
    const wy = this.waveY(px, pz, R, top);
    v.nuke.spawn(px, top, pz, R, wy - top);
    v.waves.spawn(px, wy, pz, R * 0.15, R, 0.85, 0.42, 4, 1);
    v.waves.spawn(px, this.waveY(px, pz, R * 0.55, top), pz, 0.5, R * 0.55, 0.42, 0.55, 2.2, 0.9);
    _q.set(px, top + 0.6, pz);
    ctx.fx.burst(_q, NUKE_SPARKS);
    ctx.fx.smoke(_q, { count: 18, color: 0xb8c8a0, size: 1.6, grow: 2.6, life: 2, speed: 17, up: 1, rise: 0.4, drag: 1.8, spread: 2, opacity: 0.7, radial: true });
    // Then the green afterflashes (updateNukePulses).
    this.nukePulseT = 0;
    this.nukePulseI = 0;
    this.shake(1.8);
    this.impactHit('nuke', _q.set(px, top + 2, pz));
    this.b.audio.play('explosion');
    this.b.audio.play('thud', { pitch: 0.45 });
    this.b.audio.play('boss', { volume: 0.6, pitch: 0.6 });
    this.b.snow.melt(px, pz, R * 0.6, 1);
    // The NUKE's blast reaches higher than a ground wave (BLAST_BAND).
    const hits = this.collect(px, pz, R, Reach.Blast);
    for (let i = 0; i < hits.length; i++) {
      const e = hits[i];
      if (!e.alive) continue;
      let dx = e.position.x - px;
      let dz = e.position.z - pz;
      const d = Math.hypot(dx, dz) || 1;
      dx /= d;
      dz /= d;
      const fall = 1 - (1 - NUKE_RIM_FRAC) * Math.min(1, d / R);
      this.irradiate(e);
      const hp0 = e.hp;
      const killed = this.b.enemies.damage(e, st.meltDamage * NUKE_DMG_MULT * fall * st.damageMult * this.focus(Focus.Ult) * this.hitMult(e), {
        source: 'other',
        knockback: _kb.set(dx * NUKE_KNOCK * fall, 0, dz * NUKE_KNOCK * fall),
        fromX: px,
        fromZ: pz,
        ult: true,
      });
      const dealt = Math.max(0, hp0 - Math.max(0, e.hp));
      this.onPlayerHit(dealt, killed, e, false);
      _q.set(e.position.x, e.position.y + e.radius + 1.4, e.position.z);
      if (dealt > 0) ctx.fx.floatText(_q, `☢${Math.round(dealt)}`, '#eaff6a', 1.4);
    }
    this.clearTargets();
    // A huge fallout pool that lingers, on a charred crater with glowing cracks.
    this.layPool(px, pz, R * 0.55, st.poolSeconds * 1.5, this.nukeFrom, true);
    const cr = this.vis.crater;
    cr.t = cr.life = Math.max(CRATER_COOL + 2, st.poolSeconds * 1.5);
    cr.mat.uniforms.uR.value = R * CRATER_FRAC;
    cr.mat.uniforms.uSeed.value = fxRand() * 40;
    cr.mat.uniforms.uOpacity.value = 0;
    cr.disc.place(ctx.terrain, px, pz, R * CRATER_FRAC, top, this.nukeFrom.deck, 0.035, this.b.snow);
  }

  /** The NUKE's green afterflashes (visual only): the pooled impact light re-fired green, a green glow puff in the
   *  cap, a green ring racing out over the ground, green sparks and a crackle of green arcs round the cloud. */
  private updateNukePulses(dt: number): void {
    if (this.nukePulseT < 0) return;
    this.nukePulseT += dt;
    const ctx = this.ctx;
    const px = this.nukeX;
    const pz = this.nukeZ;
    const top = this.nukeFrom.y;
    while (this.nukePulseI < NUKE_PULSES.length && this.nukePulseT >= NUKE_PULSES[this.nukePulseI]) {
      const i = this.nukePulseI++;
      const k = 1 - i / NUKE_PULSES.length;
      const a = i * 2.4;
      _q.set(px, top + 4.6 + (i % 3) * 0.6, pz);
      this.impactHit('nukePulse', _q, 0.6 + 0.6 * k);
      // The cloud lights up from inside, and a thick wave band rolls out over the ground.
      const v = this.vis.set;
      v.nuke.pulse(0.5 + 0.5 * k);
      ctx.fx.burst(_q, NUKE_PULSE_BURST);
      // Arcs crackling from the cap out to its rim.
      for (let j = 0; j < 2; j++) {
        const b = a + j * Math.PI;
        _p.set(px + Math.sin(b) * 1.2, top + 4.8, pz + Math.cos(b) * 1.2);
        _r.set(px + Math.sin(b + 0.6) * (4 + 2 * k), top + 2.6 + Math.random() * 3, pz + Math.cos(b + 0.6) * (4 + 2 * k));
        this.lightning.bolt(_p, _r, { life: 0.16, width: 0.24, jag: 1.1, color: 0x9dff5a });
      }
      const r = NUKE_RADIUS * (0.45 + 0.5 * (1 - k));
      v.waves.spawn(px, this.waveY(px, pz, r, top), pz, NUKE_RADIUS * 0.12, r, 0.75, 0.3, 1.2 * k, 0.55 + 0.45 * k);
    }
    if (this.nukePulseI >= NUKE_PULSES.length) this.nukePulseT = -1;
  }

  /** Fallout pools: glow, bubble and dose every bot standing in them. */
  updatePools(dt: number): void {
    const ctx = this.ctx;
    const st = this.b.stats;
    this.updateNukePulses(dt);
    this.updateFx(dt);
    let active = false;
    for (const pl of this.pools) {
      if (pl.t <= 0) continue;
      active = true;
      pl.t -= dt;
      if (pl.t <= 0) {
        pl.disc.hide();
        continue;
      }
      const fade = Math.min(1, pl.t / 0.8, (pl.life - pl.t) / 0.25 + 0.2);
      setSludge(pl.mat, 0.9 * fade, pl.r, pl.seed, pl.life - pl.t);
      pl.mat.uniforms.uHole.value = pl.ult ? 0.7 : 0;
      pl.tickT -= dt;
      if (pl.tickT > 0) continue;
      pl.tickT = POOL_TICK;
      const a = Math.random() * Math.PI * 2;
      const rr = Math.sqrt(Math.random()) * pl.r;
      const bx = pl.x + Math.sin(a) * rr;
      const bz = pl.z + Math.cos(a) * rr;
      const by = waveFloor(ctx.terrain, pl.from.y, bx, bz);
      // No bubbles past a deck edge (floor far below the cast level), where the pool doesn't reach.
      if (fxRand() < 0.5 && Math.abs(by - pl.from.y) <= 2 * WAVE_BAND) {
        _q.set(bx, by + 0.3, bz);
        ctx.fx.burst(_q, UPDATE_POOLS_BURST);
      }
      if (st.poolDps <= 0 || st.meltDamage <= 0) continue;
      const hits = this.b.enemies.query(pl.x, pl.z, pl.r, this.buf);
      for (let i = 0; i < hits.length; i++) {
        // Overlapping pools don't stack: one dose per bot per tick.
        const e = hits[i];
        // Ground pool: only bots standing on the floor it was cast on (height judged from that floor, not the plow).
        if (!this.reaches(e, Reach.Wave, pl.from)) continue;
        if (ctx.time - (this.poolHitAt.get(e) ?? -1) < POOL_TICK * 0.9) continue;
        this.poolHitAt.set(e, ctx.time);
        this.radHit(e, st.poolDps * POOL_TICK, false, 1, 0, pl.ult, Focus.Ability);
      }
    }
    if (!active && this.poolHitAt.size) this.poolHitAt.clear();
  }

  /** Rad Aura (ISOTOPE): passive radiation that doses every bot near the plow. */
  updateAura(dt: number): void {
    const ctx = this.ctx;
    const st = this.b.stats;
    const plow = this.b.plow;
    if (st.auraDps <= 0 || !plow || plow.dead) return;
    this.auraT -= dt;
    if (this.auraT > 0) return;
    const TICK = 0.4;
    this.auraT = TICK;
    const R = st.auraRadius;
    for (let i = 0; i < 3; i++) {
      const a = Math.random() * Math.PI * 2;
      const rr = R * (0.4 + Math.random() * 0.6);
      _q.set(plow.position.x + Math.sin(a) * rr, (plow.surfaceY || 0) + 0.4, plow.position.z + Math.cos(a) * rr);
      ctx.fx.burst(_q, UPDATE_AURA_BURST);
    }
    const hits = this.b.enemies.query(plow.position.x, plow.position.z, R, this.buf);
    for (let i = 0; i < hits.length; i++) if (this.reaches(hits[i], Reach.Body)) this.radHit(hits[i], st.auraDps * TICK, false, 1, 0, false, Focus.Primary);
  }

  /** Radiation timers + the green glow over irradiated bots; Chain Reaction blasts from irradiated wrecks. */
  updateRads(dt: number): void {
    const ctx = this.ctx;
    this.radFxT -= dt;
    const glow = this.radFxT <= 0;
    if (glow) this.radFxT = 0.25;
    // Radiation burn: every RAD_TICK s each irradiated bot takes RAD_DPS (player credit, fills Critical Mass like
    // every radiation hit; the base burn has no lifesteal, the RAD DOSE soak on top of it does, x DOSE_HEAL).
    this.radBurnT -= dt;
    const burn = this.radBurnT <= 0 && this.rads.size > 0;
    if (this.radBurnT <= 0) this.radBurnT += RAD_TICK;
    if (burn) {
      const st = this.b.stats;
      const amt = RAD_DPS * RAD_TICK * reactorBoost(st.meltDamage);
      const floor = DOSE_FLOOR * RAD_TICK * reactorBoost(st.meltDamage) ** SPRAY_REACTOR_EXP * (st.sprayBoost || 1);
      for (const [e] of this.rads) {
        if (!e.alive) continue;
        // RAD DOSE: burn off a slice of what has soaked in; leak some of it into the nearest neighbour.
        let dose = this.doses.get(e) ?? 0;
        let soak = 0;
        if (dose > 0) {
          soak = Math.min(dose, dose * (RAD_TICK / DOSE_TAU) + floor);
          dose -= soak;
          if (dose > floor * 0.1) {
            this.doses.set(e, dose);
            this.rads.set(e, Math.max(this.rads.get(e) ?? 0, RAD_TICK * 2.5));
          } else this.doses.delete(e);
          // Contagion only seeds a bot that isn't already carrying a dose (no ping-pong between two neighbours).
          const nb = soak * DOSE_SPREAD >= floor * 0.25 ? this.nearestOther(e, DOSE_SPREAD_R) : null;
          if (nb && !this.doses.has(nb)) this.addDose(nb, soak * DOSE_SPREAD);
        }
        const hp0 = e.hp;
        const mult = st.damageMult * this.hitMult(e);
        // TANK-BUSTER: a slice of max HP on top. Bots take it inside the burn (one hit, one armour check); the Duel
        // lands it as its own hpShare hit so the Duel's damage scaling doesn't shrink a %-of-HP hit.
        const pvp = !!this.b.pvp;
        const tb = tankBusterTick(e.maxHp, pvp);
        const total = (amt + soak) * mult + (pvp ? 0 : tb);
        const burnOpts = { source: 'other', weapon: 'radBurn', fromX: e.position.x, fromZ: e.position.z, direct: 'beam' } as const;
        let killed = this.b.enemies.damage(e, total, burnOpts);
        if (pvp && tb > 0 && !killed && e.alive) killed = this.b.enemies.damage(e, tb, { ...burnOpts, hpShare: true });
        const dealt = Math.max(0, hp0 - Math.max(0, e.hp));
        // Lifesteal: only the RAD DOSE soak's share of the hit (never the base burn or the tank-buster slice).
        const healMult = soak > 0 ? (DOSE_HEAL * soak * mult) / ((amt + soak) * mult + tb) : 0;
        if (dealt > 0) this.h.crit = Math.min(1, this.h.crit + (dealt * SPRAY_CRIT) / ultMeter(this.b, NUKE_CHARGE_DMG));
        this.h.ultFed = true;
        this.onPlayerHit(dealt, killed, e, false, soak > 0, healMult);
        if (soak > 0 && dealt > 0 && glow) {
          _q.set(e.position.x, e.position.y + e.radius + 0.9, e.position.z);
          ctx.fx.floatText(_q, `☣${Math.round(dealt)}`, '#7dff4a', 0.6);
        }
      }
    }
    // Radiation shimmer over every irradiated bot (stronger while a dose soaks in).
    const shimmer = this.rads.size ? this.vis.set.shimmer : this.fx?.set.shimmer;
    shimmer?.begin();
    for (const [e, t] of this.rads) {
      const left = t - dt;
      if (left <= 0 || !e.alive) {
        this.rads.delete(e);
        this.doses.delete(e);
        continue;
      }
      this.rads.set(e, left);
      shimmer?.add(e.position.x, e.position.y, e.position.z, e.radius, (this.doses.has(e) ? 1 : 0.55) * Math.min(1, left / 0.5));
      if (glow) {
        // A heavy dose glows hotter: a sickly halo of extra motes.
        if (this.doses.has(e)) {
          _q.set(e.position.x, e.position.y + e.radius * 0.6, e.position.z);
          ctx.fx.burst(_q, UPDATE_RADS_BURST);
        }
        _q.set(e.position.x + (Math.random() - 0.5) * e.radius, e.position.y + e.radius * 1.3, e.position.z + (Math.random() - 0.5) * e.radius);
        ctx.fx.burst(_q, UPDATE_RADS_BURST_2);
      }
    }
    shimmer?.end();
    if (this.chainQueue.length === 0) return;
    const st = this.b.stats;
    // Detach the queue first: blasts queued while these are processed (chain kills) run next frame.
    const queued = this.chainQueue.splice(0, this.chainQueue.length);
    for (const c of queued) {
      _q.set(c.x, c.y + 0.6, c.z);
      this.vis.set.waves.spawn(c.x, this.waveY(c.x, c.z, CHAIN_RADIUS, c.y), c.z, 0.5, CHAIN_RADIUS, 0.4, 0.5, 1.2, 0.85);
      ctx.fx.burst(_q, UPDATE_RADS_BURST_3);
      this.b.audio.play('thud', { volume: 0.5, pitch: 1.3 });
      if (st.chainBlast <= 0) continue;
      const hits = this.b.enemies.query(c.x, c.z, CHAIN_RADIUS, this.buf);
      for (let i = 0; i < hits.length; i++) this.radHit(hits[i], st.chainBlast, false, 1, 0, false, Focus.Primary);
    }
  }

  /** The nearest other live bot within r m of e (RAD DOSE contagion), or null. */
  private nearestOther(e: EnemyHandle, r: number): EnemyHandle | null {
    const near = this.b.enemies.query(e.position.x, e.position.z, r, this.buf);
    let best: EnemyHandle | null = null;
    let bd = Infinity;
    for (let i = 0; i < near.length; i++) {
      const o = near[i];
      if (o === e || !o.alive) continue;
      const d = Math.hypot(o.position.x - e.position.x, o.position.z - e.position.z);
      if (d < bd) {
        bd = d;
        best = o;
      }
    }
    return best;
  }

  clear(): void {
    if (this.fx) {
      this.fx.set.clear();
      this.fx.crater.t = 0;
      this.fx.crater.disc.hide();
    }
    this.meltCharge = 1;
    this.nukePulseT = -1;
    this.rads.clear();
    this.doses.clear();
    this.chainQueue.length = 0;
    this.poolHitAt.clear();
    for (const pl of this.pools) {
      pl.t = 0;
      pl.disc.hide();
    }
    this.trailT = 0;
    this.sprayOn = false;
    this.trailDosed.clear();
    for (const pd of this.puddles) {
      pd.t = 0;
      pd.disc.hide();
    }
  }
}
