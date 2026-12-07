import * as THREE from 'three';
import type { DamageOpts, EnemyHandle, EnemyManagerAPI, GameContext, SoundName } from '../core/types';
import { ARENA, ENEMY_GATES, GATE_WIDTH, PLOW_MASS } from '../core/types';
import { bodyBand, heightOk, waveHitPlow } from './combat/shared';
import {
  BULWARK_BLOCK, BULWARK_REAR_MULT, BULWARK_SHIELD_COS, ENEMIES, GUNNER_BOLT_KNOCK, GUNNER_BOLT_R, GUNNER_BOLT_RANGE,
  GUNNER_BOLT_SPEED, GUNNER_MAX_AIMING, GUNNER_RANGE_MAX, SPLIT_COUNT, SPLIT_KICK, type EnemyType,
  FENCE_CD, FENCE_DMG, FENCE_MAX, FENCE_THROW, TWIN_SEVER_BONUS, TWIN_SEVER_WINDOW, TWIN_TETHER_CD, TWIN_TETHER_DMG, TWIN_TETHER_THROW,
} from '../config/enemies';
import { Bot, MirrorMove, Vuln, type Host } from './enemies/Bot';
import {
  HpBars, MAGNET_TOP_Y, TWIN_PYLON_Y, createRig, debrisGeometry, debrisMaterials, debrisWarmMaterials, disposeRig, rollWheels,
} from './enemies/models';
import { DecalPool } from './enemies/decals';
import { MINION_AI, MOVE_COLOR, aroundAngle, clamp, initAI, orbit, resetAI, segDist, wrap } from './enemies/ai';
import { BOSS_AI } from './enemies/bosses';
import { ECHO_DMG, HEADLINE_CD, HEADLINE_DMG } from '../config/protocol';
import { donaldProps } from './enemies/donaldProps';
import { chairmanProps } from './enemies/chairmanProps';
import { chairmanDown } from './enemies/chairman';
import { applyHologram, holoTime, holoWarmSet, hologramMaterial, snowHologram } from './enemies/hologram';
import type { KillSource, KillWeapon } from '../core/events';
import type { BotNav } from '../core/types';
import { makeSurface } from '../world/Terrain';
import { detour } from '../world/omega/nav';
import {
  AIR_STEER, ICE_ACCEL, ICE_GRIP, LAVA_DPS, LAVA_OUT, LavaCache, SLOPE_PULL, V_LANDED, bonkCeiling, followRide, launchVert, rebaseRide, snowRide, stepVertical, steerLava,
} from '../world/terrainMotion';
import { settings } from '../core/settings';
import {
  SPARK_COUNT, SPARK_SPEED, TIER_HIT, TIER_SMASH, TIER_TAP, bodyKickScale, impactFrames, impactTier, reactStrength,
} from '../fx/hitReact';
import { impactWhiteWarm } from '../fx/impactFrames';
import { BotWrecks } from './enemies/wrecks';

/* EnemyManager: owns every bot (minions + bosses) of Snowplow Showdown.
 *  - spawning through ENEMY_GATES (bots drive in through the gate opening, then stay clamped inside ARENA)
 *  - per-type AI (enemies/ai.ts minions, enemies/bosses.ts bosses) with an attack-token system so at most
 *    2 minions (1 while a boss is alive) are winding up / attacking at once — others circle and strafe
 *  - motion integration with finite turn rates, knockback, wall clamping (+ wall-hit detection for charges)
 *  - bot-bot separation by mass, plow contact (separation, player rams, bot attack windows)
 *  - damage resolution: armor, Brute front plate, Bulwark plow-shield (area hits go round it), Frostbyte ball block +
 *    CLASH, vulnerability multipliers, freeze, knockback / mass, hit flash, minion HP bars, death explosions with
 *    flying debris, the Slushpile's split into slushlings
 *  - the Flurry Gunner's snowball bolts (a small pooled projectile set: flight, plow hits, walls / props / terrain)
 *  - the elites' links: Magnet Tower fences and Tether Twin tethers (pooled beams, plow crossing zaps), the twins'
 *    husk / revive / SEVERED, and the player-move cues the Mirror Plow copies
 *  - telegraph ground decals (charge stripes, warning rings) */

/* Constant FX options for per-frame / per-hit paths (hoisted so they are not rebuilt per call; never mutated). */
const WEAK_SPOT_BURST = { color: 0xffe14a, count: 10, speed: 6, size: 0.12, gravity: 10, life: 0.5 };
/** A Bulwark BLOCK: cyan sparks off the shield face. */
const SHIELD_BLOCK_BURST = { color: 0x9fe8ff, count: 18, speed: 10, size: 0.09, gravity: 20, life: 0.35 };
/** Gunner bolt: the powder trail it leaves while flying, and the splat when it hits something. */
const BOLT_TRAIL = { color: 0xe8f8ff, count: 1, speed: 0.6, size: 0.16, gravity: 1, life: 0.35 };
const BOLT_SPLAT = { color: 0xffffff, count: 16, speed: 6, size: 0.2, gravity: 12, life: 0.6 };
const BOLT_SPLAT_TINT = { color: 0x7fe6ff, count: 8, speed: 4, size: 0.1, gravity: 8, life: 0.4 };
/** A Slushpile bursting: grey slush + teal meltwater. */
const SPLIT_BURST = { color: 0xb6cad6, count: 26, speed: 8, size: 0.3, gravity: 14, life: 0.8 };
const SPLIT_BURST_TINT = { color: 0x3fd1a8, count: 12, speed: 6, size: 0.14, gravity: 12, life: 0.6 };
const HOT_STEAM_BURST = { color: 0xdfe6ee, count: 3, speed: 1.5, size: 0.3, gravity: -3, life: 0.8 };
/** A Storm Heart / snow copy shattering (Enemies.shatter); a snow copy pays SNOW_COPY_COINS (x zone coin mult). */
const SHATTER_SNOW = { color: 0xffffff, count: 40, speed: 9, size: 0.3, gravity: 14, life: 1.1 };
const SHATTER_ICE = { color: 0x9fe0ff, count: 26, speed: 11, size: 0.14, gravity: 16, life: 0.8 };
const SHATTER_GLINT = { color: 0x4ab8ff, count: 18, speed: 7, size: 0.1, gravity: 4, life: 0.6 };
const SNOW_COPY_COINS = 10;
/** Motion pass (docs/motion-pass.md): metal hit sparks (hot white cooling to orange; LOW quality halves the count via
 *  Fx.sparks), the smash streak, and the scratch payload of the 'impact' event (reused, never kept by listeners). */
const HIT_SPARKS = { count: 8, color: 0xff8a1a, speed: 10, spread: 0.7, size: 0.09, length: 0.06, gravity: 22, life: 0.4 };
const SMASH_STREAK = { count: 10, color: 0xfff1c0, speed: 24, spread: 0.12, size: 0.09, length: 0.08, gravity: 6, life: 0.3 };
const IMPACT_EVENT = { tier: 0, x: 0, y: 0, z: 0, dirX: 0, dirZ: 0, kill: false, boss: false, mine: true };
/** A kill this soon (s) after a hit launches the wreck along that hit. */
const HIT_MEMORY = 0.3;
/** Light hits throw sparks at most this often per bot (s). */
const TAP_SPARK_GAP = 0.06;
/** Bots whose defeat stays the old instant explosion (scripted defeats: THE CHAIRMAN, THE WHITEOUT's eye, Omega). */
const NO_TUMBLE: ReadonlySet<EnemyType> = new Set<EnemyType>(['chairman', 'whiteout', 'stormheart', 'omega']);
const _hd = new THREE.Vector3();

/** Knockback speed (m/s) above which a flying bot smashes a destructible prop (cf. Plow's PROP_SMASH_SPEED). */
const BOT_PROP_SMASH_SPEED = 6;
/** Speed (m/s) above which a bot mid-attack (a heavy / boss charge) ploughs through props. */
const BOT_PROP_CHARGE_SPEED = 8;
const FLASH_T = 0.12;
const ICE = new THREE.Color(0x8fd0ff);
const MAX_DEBRIS = 180;
/** When the last boss of a fight dies, its summoned adds power down: the first after POWER_DOWN_DELAY s, then one every
 *  POWER_DOWN_GAP s (a quick chain of explosions instead of a mop-up hunt round the arena). */
const POWER_DOWN_DELAY = 0.6;
/** Wreck debris shrinks away within this many metres of the camera. */
const DEBRIS_CAM_CLEAR = 3;
const _dm = new THREE.Matrix4();
const _dv = new THREE.Vector3();
const POWER_DOWN_GAP = 0.15;
/** Share of a bot's armour that rapid weapon hits (DamageOpts.direct: minigun rounds, laser ticks) still face. */
const DIRECT_ARMOR = 0.5;
const ENRAGE_COLOR: Partial<Record<EnemyType, number>> = { twinlink: 0xffb020, slush: 0xff2020, sleet: 0x2080ff, omega: 0xff1030, bulldoza: 0xff6a00, grinder: 0xff6a00, frostbyte: 0x40e0ff, donald: 0xffc400, chairman: 0xffc400 };

const _c = new THREE.Color();
const _ec = new THREE.Color();
/** Boss leash (ZoneDef.maxActiveBosses): an active echo is swapped for the longest-held one after LEASH_SWAP s in
 *  play (once it is between moves); a held boss circles the plow LEASH_R (+ a little per id) away. */
export const LEASH_SWAP = 9;
export const LEASH_R = 15;
/** Boss AI states where a boss is between moves (it can be put on hold without cutting an attack short). */
const BOSS_NEUTRAL = new Set(['approach', 'hunt', 'lineup', 'pin']);
/** An echo between moves (it can be put on hold without cutting an attack short). */
function leashNeutral(b: Bot): boolean {
  return b.echo && !b.entering && !b.atk && BOSS_NEUTRAL.has(b.state);
}
/** The boss held back longest, or null. */
function longestHeld(list: readonly Bot[]): Bot | null {
  let best: Bot | null = null;
  for (const b of list) if (b.held && (!best || b.leashT > best.leashT)) best = b;
  return best;
}
const _v = new THREE.Vector3();
/** Last-bot hunt: with this many campaign minions (or fewer) left, they stop wandering and drive at the player. */
export const HUNT_LEFT = 2;
/** ...from further than this (m); closer in, their normal attack AI takes over. */
export const HUNT_RANGE = 13;
/** Seconds of ice grip that linger after a bot leaves the ice. */
const BOT_ICE_LINGER = 0.4;

interface Debris {
  /** Transform only (not in the scene): drawn as an instance of the batch for its geometry + material. */
  obj: THREE.Object3D;
  geo: THREE.BufferGeometry;
  mat: THREE.Material;
  /** The batch for geo + mat, resolved at spawn so the per-frame sync needs no lookup. */
  batch: THREE.InstancedMesh | null;
  vx: number;
  vy: number;
  vz: number;
  rx: number;
  ry: number;
  rz: number;
  life: number;
  sx: number;
  sy: number;
  sz: number;
  /** Trails smoke while airborne (every other chunk). */
  smoke: boolean;
  active: boolean;
}

/** DamageOpts.pierce: share of a magnetic hit a frontal plate lets through. */
const PLATE_PIERCE = 0.8;
/** Bulwark rear vent: hits arriving within 60° of straight behind (cosine of the angle to its back). */
const REAR_COS = 0.5;
/** Gunner bolts alive at once (pool size; a shot past it is dropped). */
const MAX_BOLTS = 24;
/** Seconds between a bolt's trail puffs. */
const BOLT_TRAIL_GAP = 0.04;
/** A bolt hits the plow when its centre is within this height of the plow's body centre (feet + this). */
const BOLT_PLOW_MID = 0.9;
const BOLT_PLOW_BAND = 1.5;

/** A Flurry Gunner's snowball bolt in flight (pooled). */
interface Bolt {
  mesh: THREE.Mesh;
  owner: Bot;
  x: number;
  y: number;
  z: number;
  vx: number;
  vz: number;
  /** Metres of flight left. */
  left: number;
  trailT: number;
  active: boolean;
}
let _boltGeo: THREE.BufferGeometry | null = null;
let _beamGeo: THREE.BufferGeometry | null = null;
interface LinkBeam {
  mesh: THREE.Mesh;
  mat: THREE.MeshBasicMaterial;
}
const FENCE_COLOR = new THREE.Color(0x58b8ff);
const TWIN_COLOR = new THREE.Color(0xffb81a);
/** Dark sheath drawn round every link beam so it reads on white snow (BEAM_EDGE x the beam radius). */
const BEAM_EDGE_COLOR = new THREE.Color(0x0a1430);
const BEAM_EDGE = 1.9;
const FENCE_ZAP_BURST = { color: 0xcfe8ff, count: 22, speed: 9, size: 0.1, gravity: 6, life: 0.4 };
const TETHER_ZAP_BURST = { color: 0xffd23a, count: 18, speed: 8, size: 0.1, gravity: 6, life: 0.4 };
const TWIN_REVIVE_BURST = { color: 0xffd23a, count: 26, speed: 6, size: 0.16, gravity: -2, life: 0.8 };
const HUSK_SMOKE = { color: 0x2a2a30, count: 2, speed: 1.2, size: 0.4, gravity: -3, life: 1 };
let _boltMat: THREE.MeshStandardMaterial | null = null;

export class EnemyManager implements EnemyManagerAPI, Host {
  readonly ctx: GameContext;
  private list: Bot[] = [];
  private aliveN = 0;
  private nextId = 1;
  private bossList: Bot[] = [];
  /** Seconds until the next summoned add powers down after the last boss died (0 = none pending). */
  private powerDownT = 0;
  private decals: DecalPool;
  private debris: Debris[] = [];
  /** One pooled InstancedMesh per debris geometry + material, refilled from the active chunks (syncDebris). */
  private debrisBatches = new Map<string, THREE.InstancedMesh>();
  /** The same batches in creation order, iterated by syncDebris. */
  private debrisBatchList: THREE.InstancedMesh[] = [];
  private bars: HpBars;
  /** Camera orientation the HP bars were last billboarded to. */
  private barQ = new THREE.Quaternion();
  private attackers = 0;
  private thieves = 0;
  /** Gunners holding an aim slot (Host.tryVolley). */
  private aimers = 0;
  private bolts: Bolt[] = [];
  private nextTokenT = 0;
  /** Pooled link beams (fences / tethers / revive beams), filled per frame by links(). */
  private beams: LinkBeam[] = [];
  private beamN = 0;
  /** Seconds until a fence / tether can zap the plow again. */
  private fenceCd = 0;
  private tetherCd = 0;
  /** Player moves the Mirror Plow copies (Host.cueMove / cueT) and last frame's dash / whirl state (rising edges). */
  cueMove = 0;
  cueT = -1;
  private wasDashing = false;
  private wasWhirling = false;
  private lastSfx = new Map<string, number>();
  private plowAlive = true;
  private bossAlive = false;
  private depthFn = (x: number, z: number): number => (this.ctx.snow ? this.ctx.snow.getDepth(x, z) : 0);
  /** Top of the snow in world height: terrain ground + snow depth (flat arenas: just the depth). */
  private snowTopFn = (x: number, z: number): number => {
    const t = this.ctx.terrain;
    return (t && t.active ? t.ground(x, z) : 0) + this.depthFn(x, z);
  };
  // terrain scratch (no per-frame allocation)
  private surf = makeSurface();
  private debrisSurf = makeSurface();
  /** Tumbling wrecks (enemies/wrecks.ts): a killed bot's rig, until it bursts. */
  private wrecks: BotWrecks;
  private lava = new LavaCache();
  private lavaOut = { h: 0, v: 0 };
  private conv = { x: 0, z: 0 };
  private wallOut = { x: 0, z: 0 };
  private navOut = { x: 0, z: 0 };
  private detourOut = { x: 0, z: 0 };
  /** Last-bot hunt is on this frame (HUNT_LEFT or fewer minions alive). */
  private hunting = false;
  /**
   * Optional level routing (The Omega Works): when set, hunting bots on another level than the player steer for the
   * waypoint it returns instead of straight at the player. Arena code sets / clears it (world/omega/nav.ts NavGraph
   * satisfies BotNav); null everywhere else.
   */
  nav: BotNav | null = null;

  // Host per-frame cache
  px = 0;
  pz = 0;
  pr = 1.6;
  plowBall = 0;
  ux = 0;
  uz = 1;
  time = 0;

  constructor(ctx: GameContext) {
    this.ctx = ctx;
    this.decals = new DecalPool(ctx.scene);
    this.bars = new HpBars(ctx.scene);
    this.wrecks = new BotWrecks(
      {
        ctx,
        sfx: (n, v, p, g) => this.sfx(n, v, p, g),
        inLava: (x, z) => this.lava.list.length > 0 && this.lava.hit(x, z),
        ground: (x, z, y) => this.wreckGround(x, z, y),
        wreckDone: (e, x, y, z, vx, vz, gy, sunk, silent) => this.wreckDone(e, x, y, z, vx, vz, gy, sunk, silent),
      },
      ARENA,
    );
    // What the Mirror Plow watches: slams and Plow Rushes, and each plow's F ability (by plow kind).
    ctx.events.on('slam', () => this.cue(MirrorMove.Ring));
    ctx.events.on('plowRush', () => this.cue(MirrorMove.Dash));
    ctx.events.on('ability', ({ nuke }) => {
      if (nuke) return;
      const k = ctx.stats.plowKind as string;
      this.cue(k === 'volt' ? MirrorMove.Beam : k === 'isotope' ? MirrorMove.Cone : k === 'brute' || k === 'arsenal' ? MirrorMove.Ring : MirrorMove.Dash);
    });
  }

  /** The player just used a move the Mirror Plow can copy. */
  private cue(m: number): void {
    this.cueMove = m;
    this.cueT = this.time;
  }

  /* ------------------------------------------------------------------ API */

  get bosses(): readonly EnemyHandle[] {
    return this.bossList;
  }

  aliveCount(): number {
    return this.aliveN;
  }

  /**
   * Spawn a bot at (x, z). `opts.y` = the height to spawn at (a deck top, e.g. an Omega Works hatch on the Assembly
   * Floor): the bot stands on the highest surface within a step of it. Default 0 = the ground (under any deck).
   */
  spawn(type: EnemyType, x: number, z: number, opts?: { hpMult?: number; heading?: number; y?: number; noGate?: boolean; echo?: boolean; headline?: boolean; snow?: boolean }): EnemyHandle {
    const ctx = this.ctx;
    const def = ENEMIES[type];
    const rig = createRig(type);
    const e = new Bot(this.nextId++, type, opts?.hpMult ?? 1, rig);
    e.position.set(x, 0, z);
    if (def.isBoss && opts?.echo) {
      e.echo = true;
      e.dmgOutMult = ECHO_DMG;
      // a translucent gold hologram (the program is compiled by every arena build's warm-up: hologram.ts)
      e.holo = hologramMaterial(e.id * 0.37);
      // THE WHITEOUT's snow copies: the same hologram in white (a uniform: same program)
      if (opts.snow) {
        e.snow = true;
        snowHologram(e.holo);
      }
      rig.owned.push(e.holo);
      applyHologram(rig.root, e.holo, [rig.crust, rig.stars]);
    } else if (def.isBoss && opts?.headline) {
      e.headline = true;
      e.dmgOutMult = HEADLINE_DMG;
    }

    let gi = -1;
    let best = 10 * 10;
    for (let i = 0; i < ENEMY_GATES.length && !opts?.noGate; i++) {
      const g = ENEMY_GATES[i];
      const d2 = (g.x - x) ** 2 + (g.z - z) ** 2;
      if (d2 < best) {
        best = d2;
        gi = i;
      }
    }
    e.gate = gi;
    e.entering = gi >= 0 && !this.inside(e);
    e.heading = opts?.heading ?? (gi >= 0 ? ENEMY_GATES[gi].heading : Math.atan2(-x, -z));
    e.desHeading = e.heading;
    initAI(e);
    if (type === 'sleet') e.cd3 = 3;
    if (type === 'slush' || type === 'sleet') {
      // SLUSH & SLEET pair up (several pairs can share a fight: PROTOCOL C's headline twins and their echoes)
      const other: EnemyType = type === 'slush' ? 'sleet' : 'slush';
      const mate = this.list.find((b) => b.alive && b.type === other && !b.partner && b.echo === e.echo);
      if (mate) {
        mate.partner = e;
        e.partner = mate;
      }
    }
    if (type === 'twinlink') {
      // pair with a waiting twin (spawned just before), else wait for the next one
      const mate = this.list.find((b) => b.alive && b.type === 'twinlink' && !b.partner);
      if (mate) {
        mate.partner = e;
        e.partner = mate;
        e.orbitDir = mate.orbitDir;
      }
    }
    // Feet on the surface at the spawn height (ground by default; flat arenas: 0) plus the snow ride (ground only):
    // resting on the visible snow top, pressed in a little (terrainMotion.snowRide).
    const terr = ctx.terrain;
    const sy = terr && terr.active ? terr.surfaceAt(x, z, opts?.y ?? 0, this.surf).y : 0;
    e.vert.surfaceY = sy;
    e.vert.deck = terr && terr.active ? this.surf.deck : -1;
    e.sink = e.vert.deck < 0 ? snowRide(this.depthFn(x, z)) : 0;
    e.vert.y = sy + e.sink;
    e.groundY = e.vert.y;
    e.position.y = e.groundY;
    rig.root.position.copy(e.position);
    rig.root.rotation.y = e.heading;
    ctx.scene.add(rig.root);
    this.list.push(e);
    this.aliveN++;
    if (gi >= 0) ctx.world?.openGate(gi);

    if (def.isBoss) {
      this.refreshBosses();
      ctx.events.emit('bossSpawned', { enemy: e, name: def.name, title: def.title });
      const fx = ctx.fx;
      if (fx) {
        const g = gi >= 0 ? ENEMY_GATES[gi] : null;
        _v.set(g ? g.x + Math.sin(g.heading) * 7 : x, 0.1, g ? g.z + Math.cos(g.heading) * 7 : z);
        fx.ring(_v, def.radius * 3, def.color);
        fx.ring(_v, def.radius * 1.8, 0xffffff);
        _v.y = 1;
        fx.burst(_v, { color: 0xffffff, count: 30, speed: 7, size: 0.3, gravity: 12, life: 1 });
        fx.shake(0.6);
      }
    }
    return e;
  }

  launch(enemy: EnemyHandle, vy: number): void {
    const e = enemy as Bot;
    if (!(e instanceof Bot) || !e.alive) return;
    launchVert(e.vert, vy);
  }

  pull(enemy: EnemyHandle, vx: number, vz: number, dt: number): void {
    const e = enemy as Bot;
    if (!(e instanceof Bot) || !e.alive || !(dt > 0) || !Number.isFinite(vx) || !Number.isFinite(vz)) return;
    // Steer the knockback velocity toward the pull (walls, decks, props and bot separation still apply in update) and
    // bleed the bot's own drive so it can't simply walk out of the pull.
    const k = 1 - Math.exp(-10 * dt);
    e.kvx += (vx - e.kvx) * k;
    e.kvz += (vz - e.kvz) * k;
    e.speed *= Math.exp(-6 * dt);
  }

  query(x: number, z: number, radius: number, out: EnemyHandle[] = []): EnemyHandle[] {
    out.length = 0;
    for (const e of this.list) {
      if (!e.alive || e.husk) continue;
      const r = radius + e.radius;
      const dx = e.position.x - x;
      const dz = e.position.z - z;
      if (dx * dx + dz * dz < r * r) out.push(e);
    }
    return out;
  }

  damage(enemy: EnemyHandle, amount: number, opts?: DamageOpts): boolean {
    const e = enemy as Bot;
    if (!e.alive || !(e instanceof Bot) || e.husk) return false;
    const ctx = this.ctx;
    // THE CHAIRMAN: untouchable while scripted (his descent, the defeat); THE WHITEOUT's eye while sealed (says so).
    if (e.scripted) {
      if (e.immuneLabel && e.blockFxT <= 0 && ctx.fx) {
        e.blockFxT = 0.5;
        _v.set(e.position.x, e.groundY + e.rig.height + 0.8, e.position.z);
        ctx.fx.floatText(_v, e.immuneLabel, '#9fdcff', 0.95);
      }
      return false;
    }
    if (opts?.ult && e.ultImmune) {
      if (e.blockFxT <= 0 && ctx.fx) {
        e.blockFxT = 0.4;
        _v.set(e.position.x, e.groundY + e.rig.height + 0.8, e.position.z);
        ctx.fx.floatText(_v, 'NO EFFECT', '#ffd24a', 0.9);
      }
      return false;
    }
    const src = opts?.source ?? 'other';
    const fromX = opts?.fromX ?? ctx.plow?.position.x ?? e.position.x;
    const fromZ = opts?.fromZ ?? ctx.plow?.position.z ?? e.position.z;
    let dx = fromX - e.position.x;
    let dz = fromZ - e.position.z;
    const dl = Math.hypot(dx, dz);
    if (dl > 1e-3) {
      dx /= dl;
      dz /= dl;
    }
    const facing = dl > 1e-3 ? Math.sin(e.heading + e.spinVis) * dx + Math.cos(e.heading + e.spinVis) * dz : 0;
    const front = facing > 0.5;
    let dmg = amount;
    let deflect = false;
    let rear = false;
    // Area damage goes round the Bulwark's shield and catches a wrecked Slushpile's slushlings (DamageOpts.area).
    const area = !!(opts?.area || opts?.ult || src === 'slam' || src === 'stomp' || src === 'airSlam');

    if (e.type === 'brute' && front) {
      dmg *= opts?.pierce ? PLATE_PIERCE : 0.3;
      deflect = true;
    } else if (e.type === 'frostbyte' && e.ballR >= 0.5) {
      if (src === 'slam') {
        this.clash(e, opts?.ballRadius ?? 0);
        if (e.stun <= 0) dmg *= 0.3;
      } else if (front) {
        dmg *= opts?.pierce ? PLATE_PIERCE : 0.5;
        deflect = true;
      }
    } else if (e.type === 'spinner' && e.state === 'spin' && src === 'ram') {
      dmg *= 0.3;
      deflect = true;
    } else if (e.type === 'bulwark' && !area) {
      // The plow-shield takes direct hits from its front 90°; area damage goes round it. Its rear vent is soft.
      if (facing > BULWARK_SHIELD_COS) {
        dmg *= opts?.pierce ? PLATE_PIERCE : 1 - BULWARK_BLOCK;
        deflect = true;
        e.glow = 1;
      } else if (facing < -REAR_COS) {
        dmg *= BULWARK_REAR_MULT;
        rear = true;
      }
    }

    // Rapid small hits (ARSENAL rounds, laser ticks) pierce part of the flat armour, which would otherwise gut them.
    dmg = Math.max(1, dmg - (opts?.direct || opts?.crackArmor ? e.def.armor * DIRECT_ARMOR : e.def.armor));
    let vm = 1;
    if (e.stun > 0) vm = Math.max(vm, e.stunMult);
    if (e.vulnT > 0 && e.vuln !== Vuln.None) vm = Math.max(vm, e.vulnMult);
    dmg *= vm * e.dmgTakenMult * e.guardMult;

    if (opts?.freezeSeconds && opts.freezeSeconds > 0) e.freeze = Math.max(e.freeze, opts.freezeSeconds);
    // Applied after the damage multiplier so the stunning hit itself gets no stun bonus; bosses shrug off half.
    if (opts?.stunSeconds && opts.stunSeconds > 0) {
      if (e.stun <= 0) e.stunMult = 1;
      e.stun = Math.max(e.stun, opts.stunSeconds * (e.isBoss ? 0.5 : 1));
    }
    const k = opts?.knockback;
    if (k) {
      let kx = k.x / e.mass;
      let kz = k.z / e.mass;
      const kl = Math.hypot(kx, kz);
      if (kl > 22) {
        kx *= 22 / kl;
        kz *= 22 / kl;
      }
      e.kvx += kx;
      e.kvz += kz;
    }
    e.hp -= dmg;
    // THE WHITEOUT's eye holds at its AVALANCHE share (only the giant snowball finishes it)
    if (e.hpFloor > 0 && e.hp < e.hpFloor) e.hp = e.hpFloor;
    e.flash = FLASH_T;
    if (e.reflect > 0) e.reflectPool += dmg * e.reflect;

    const fx = ctx.fx;
    if (deflect && fx) {
      const fwX = Math.sin(e.heading);
      const fwZ = Math.cos(e.heading);
      const shield = e.type === 'bulwark';
      const r = shield ? e.rig.front : e.radius;
      _v.set(e.position.x + fwX * r, e.groundY + e.rig.height * 0.4, e.position.z + fwZ * r);
      if (shield) fx.burst(_v, SHIELD_BLOCK_BURST);
      else fx.burst(_v, { color: e.type === 'frostbyte' ? 0xbff4ff : 0xffd24a, count: 16, speed: 9, size: 0.09, gravity: 20, life: 0.35 });
      if (e.blockFxT <= 0) {
        e.blockFxT = 0.25;
        this.sfx('block', 0.7, shield ? 1.25 : 1, 0.06);
        _v.y += 1.2;
        const text = e.type === 'spinner' ? 'SPINNING!' : opts?.pierce ? 'PIERCE' : shield ? 'BLOCK' : 'DEFLECT';
        fx.floatText(_v, text, opts?.pierce ? '#ffc46a' : '#9fd8ff', shield ? 0.85 : 0.7);
      }
    } else if (rear && fx) {
      _v.set(e.position.x - Math.sin(e.heading) * e.radius, e.groundY + e.rig.height * 0.45, e.position.z - Math.cos(e.heading) * e.radius);
      fx.burst(_v, WEAK_SPOT_BURST);
    } else if (vm > 1 && fx) {
      _v.set(e.position.x, e.groundY + e.rig.height * 0.7, e.position.z);
      fx.burst(_v, WEAK_SPOT_BURST);
    }

    // Big hits stagger minions (cancels their wind-up).
    if (!e.isBoss && e.hp > 0 && e.vuln === Vuln.None && amount >= (e.type === 'brute' || e.type === 'bulwark' ? 30 : 18) && !deflect) {
      e.stagger = 0.45;
      resetAI(this, e);
    }

    this.react(e, dmg, dl > 1e-3 ? -dx : 0, dl > 1e-3 ? -dz : 0, src, deflect, opts);

    ctx.events.emit('enemyHit', { enemy: e, damage: dmg });
    // THE CHAIRMAN does not just blow up: at 0 HP he plays his defeat (the PROTOCOL C button), then wrecks (wreck())
    if (e.hp <= 0 && e.type === 'chairman' && chairmanDown(this, e)) {
      e.hp = 1;
      return false;
    }
    if (e.hp <= 0) {
      e.hp = 0;
      this.kill(e, src, opts?.weapon, area ? amount : 0, opts);
      return true;
    }
    return false;
  }

  clear(): void {
    this.wrecks.clear();
    for (const e of this.list) if (e.alive) this.removeVisual(e);
    this.list.length = 0;
    this.aliveN = 0;
    this.powerDownT = 0;
    this.bossList.length = 0;
    this.syncBars();
    this.decals.clear();
    donaldProps.clear(this.ctx);
    chairmanProps.clear(this.ctx);
    for (const d of this.debris) d.active = false;
    this.syncDebris();
    for (const b of this.bolts) this.dropBolt(b);
    this.beamN = 0;
    for (const b of this.beams) b.mesh.visible = false;
    this.cueMove = 0;
    this.cueT = -1;
    this.attackers = 0;
    this.thieves = 0;
    this.aimers = 0;
    this.nextTokenT = 0;
    this.lastSfx.clear();
  }

  update(dt: number): void {
    const ctx = this.ctx;
    const plow = ctx.plow;
    this.time += dt;
    holoTime.value = this.time;
    // The last boss is down: its summoned adds power down one after another (no mop-up hunt round the arena).
    if (this.powerDownT > 0 && (this.powerDownT -= dt) <= 0) {
      const next = this.list.find((b) => b.alive && b.summoned);
      if (next) {
        this.kill(next);
        this.powerDownT = POWER_DOWN_GAP;
      }
    }
    this.px = plow.position.x;
    this.pz = plow.position.z;
    this.pr = plow.radius;
    this.plowBall = plow.heldBallRadius;
    this.plowAlive = !plow.dead;
    if (plow.dashing && !this.wasDashing) this.cue(MirrorMove.Dash);
    if (plow.whirling && !this.wasWhirling) this.cue(MirrorMove.Ring);
    this.wasDashing = plow.dashing;
    this.wasWhirling = plow.whirling;
    this.fenceCd -= dt;
    this.tetherCd -= dt;

    // recount tokens (robust against any missed release)
    let att = 0;
    let th = 0;
    let aim = 0;
    this.bossAlive = false;
    for (const e of this.list) {
      if (!e.alive) continue;
      if (e.token) att++;
      if (e.thiefToken) th++;
      if (e.volley) aim++;
      if (e.isBoss) this.bossAlive = true;
    }
    this.attackers = att;
    this.thieves = th;
    this.aimers = aim;
    let minions = 0;
    for (const e of this.list) if (e.alive && !e.isBoss) minions++;
    this.leash(dt);
    // Only the true stragglers: nothing left to spawn in this round.
    const pending = ctx.waves ? ctx.waves.remaining - this.aliveN : 0;
    this.hunting = minions > 0 && minions <= HUNT_LEFT && this.plowAlive && pending <= 0;
    this.lava.sync(ctx.terrain);

    const n = this.list.length;
    for (let i = 0; i < n; i++) {
      const e = this.list[i];
      if (e.alive) this.step(e, dt);
    }
    this.separate();
    this.plowContact();
    this.links();
    this.updateBolts(dt);
    this.barQ.copy(ctx.camera.quaternion);
    for (let i = 0; i < this.list.length; i++) {
      const e = this.list[i];
      if (e.alive) this.render(e, dt);
    }
    this.syncBars();
    this.wrecks.update(dt);
    this.updateDebris(dt);
    donaldProps.update(this, dt);
    chairmanProps.update(this, dt);
    this.decals.update(dt, this.snowTopFn);

    // compact
    let j = 0;
    for (let i = 0; i < this.list.length; i++) {
      const e = this.list[i];
      if (e.alive) this.list[j++] = e;
    }
    this.list.length = j;
  }

  /* ------------------------------------------------------------------ Host services */

  dist(e: Bot): number {
    const dx = this.px - e.position.x;
    const dz = this.pz - e.position.z;
    const d = Math.sqrt(dx * dx + dz * dz);
    if (d > 1e-4) {
      this.ux = dx / d;
      this.uz = dz / d;
    } else {
      this.ux = Math.sin(e.heading);
      this.uz = Math.cos(e.heading);
    }
    return d;
  }

  tryToken(e: Bot): boolean {
    if (e.token || e.isBoss) return true;
    const max = this.bossAlive ? 1 : 2;
    if (this.attackers >= max || this.time < this.nextTokenT) return false;
    e.token = true;
    this.attackers++;
    this.nextTokenT = this.time + 0.45;
    return true;
  }

  tryThiefToken(e: Bot): boolean {
    if (e.thiefToken) return true;
    if (this.thieves >= 1) return false;
    e.thiefToken = true;
    this.thieves++;
    return true;
  }

  tryVolley(e: Bot): boolean {
    if (e.volley) return true;
    if (this.aimers >= GUNNER_MAX_AIMING) return false;
    e.volley = true;
    this.aimers++;
    return true;
  }

  shoot(e: Bot, x: number, y: number, z: number, dx: number, dz: number): void {
    let b: Bolt | null = null;
    for (const o of this.bolts) if (!o.active) {
      b = o;
      break;
    }
    if (!b) {
      if (this.bolts.length >= MAX_BOLTS) return;
      _boltGeo ??= new THREE.IcosahedronGeometry(GUNNER_BOLT_R, 1);
      _boltMat ??= new THREE.MeshStandardMaterial({ color: 0xf4fbff, roughness: 0.6, emissive: 0x7fe6ff, emissiveIntensity: 0.9, flatShading: true });
      const mesh = new THREE.Mesh(_boltGeo, _boltMat);
      mesh.castShadow = true;
      mesh.visible = false;
      this.ctx.scene.add(mesh);
      b = { mesh, owner: e, x: 0, y: 0, z: 0, vx: 0, vz: 0, left: 0, trailT: 0, active: false };
      this.bolts.push(b);
    }
    const l = Math.hypot(dx, dz) || 1;
    b.owner = e;
    b.x = x;
    b.y = y;
    b.z = z;
    b.vx = (dx / l) * GUNNER_BOLT_SPEED;
    b.vz = (dz / l) * GUNNER_BOLT_SPEED;
    b.left = GUNNER_BOLT_RANGE;
    b.trailT = 0;
    b.active = true;
    b.mesh.visible = true;
    b.mesh.position.set(x, y, z);
  }

  releaseToken(e: Bot): void {
    if (e.volley) {
      e.volley = false;
      this.aimers = Math.max(0, this.aimers - 1);
    }
    if (e.token) {
      e.token = false;
      this.attackers = Math.max(0, this.attackers - 1);
    }
    if (e.thiefToken) {
      e.thiefToken = false;
      this.thieves = Math.max(0, this.thieves - 1);
    }
  }

  stripe(e: Bot, x: number, z: number, dx: number, dz: number, len: number, w: number, color: number, alpha: number): void {
    if (!e.dStripe) e.dStripe = this.decals.stripe();
    const d = e.dStripe;
    d.x = x;
    d.z = z;
    d.dx = dx;
    d.dz = dz;
    d.len = Math.max(0.5, len);
    d.w = w;
    d.mat.color.setHex(color);
    d.mat.opacity = clamp(alpha, 0, 1);
  }

  ring(e: Bot, x: number, z: number, r: number, fill: number, color: number, alpha: number): void {
    if (!e.dRing) e.dRing = this.decals.ring(false);
    if (!e.dFill) e.dFill = this.decals.ring(true);
    const o = e.dRing;
    o.x = x;
    o.z = z;
    o.r0 = Math.max(0, r - 0.4);
    o.r1 = r;
    o.mat.color.setHex(color);
    o.mat.opacity = clamp(alpha, 0, 1);
    const f = e.dFill;
    f.x = x;
    f.z = z;
    f.r0 = 0;
    f.r1 = Math.max(0.05, r * clamp(fill, 0, 1));
    f.mat.color.setHex(color);
    f.mat.opacity = clamp(alpha * 0.4, 0, 1);
  }

  clearTele(e: Bot): void {
    e.dStripe = this.decals.release(e.dStripe);
    e.dRing = this.decals.release(e.dRing);
    e.dFill = this.decals.release(e.dFill);
  }

  spawnAtGate(type: EnemyType, gi: number): void {
    const g = ENEMY_GATES[gi % ENEMY_GATES.length];
    const def = ENEMIES[type];
    const lat = (Math.random() - 0.5) * Math.max(0, GATE_WIDTH - 2 * def.radius - 0.6);
    const fx = Math.sin(g.heading);
    const fz = Math.cos(g.heading);
    const back = 1 + Math.random() * 2;
    const e = this.spawn(type, g.x + fz * lat - fx * back, g.z - fx * lat - fz * back, { hpMult: this.ctx.zone.enemyHpMult, heading: g.heading }) as Bot;
    e.summoned = true;
  }

  bossPhase(e: Bot, label: string): void {
    const ctx = this.ctx;
    ctx.events.emit('bossPhase', { enemy: e, name: e.def.name, label });
    this.sfx('roar', 1, e.radius > 2.8 ? 0.75 : 1, 0.3);
    const fx = ctx.fx;
    fx.shake(0.8);
    _v.set(e.position.x, e.groundY + 0.1, e.position.z);
    fx.ring(_v, e.radius * 3.2, ENRAGE_COLOR[e.type] ?? 0xff3030);
    _v.y += e.rig.height * 0.6;
    fx.burst(_v, { color: ENRAGE_COLOR[e.type] ?? 0xff3030, count: 30, speed: 8, size: 0.16, gravity: 8, life: 0.8 });
    fx.floatText(_v.set(e.position.x, e.groundY + e.rig.height + 1.2, e.position.z), label, '#ff6a5a', 1.3);
  }

  /** The first living bot of `type` (several can share a fight in PROTOCOL C: pair / owner logic must not rely on it;
   *  twins use Bot.partner, THE DONALD's props their owner). */
  findBoss(type: EnemyType): Bot | null {
    for (const e of this.list) if (e.alive && e.type === type) return e;
    return null;
  }

  /**
   * Boss leash (ZoneDef.maxActiveBosses, PROTOCOL C): at most `max` bosses fight at once. Headlines always fight; the
   * newest echoes over the cap are held back (once between moves), a freed slot goes to the longest-held echo, and an
   * echo that has fought LEASH_SWAP s swaps with the longest-held one, so every echo gets its turn.
   */
  private leash(dt: number): void {
    const max = this.ctx.zone?.maxActiveBosses;
    const list = this.bossList;
    if (!max) return;
    let active = 0;
    for (const b of list) {
      b.leashT += dt;
      if (!b.held && !b.fixed) active++;
    }
    for (let i = list.length - 1; i >= 0 && active > max; i--) {
      const b = list[i];
      if (b.held || b.fixed || !leashNeutral(b)) continue;
      this.hold(b, true);
      active--;
    }
    while (active < max) {
      const b = longestHeld(list);
      if (!b) break;
      this.hold(b, false);
      active++;
    }
    const inn = longestHeld(list);
    if (!inn || inn.leashT < 3) return;
    let out: Bot | null = null;
    for (const b of list) if (!b.held && !b.fixed && leashNeutral(b) && b.leashT >= LEASH_SWAP && (!out || b.leashT > out.leashT)) out = b;
    if (!out) return;
    this.hold(out, true);
    this.hold(inn, false);
  }

  private hold(b: Bot, on: boolean): void {
    b.held = on;
    b.leashT = 0;
    if (on) {
      resetAI(this, b);
      this.label(b, 'ON HOLD', '#ffd257', 0.9);
    } else {
      b.cd = Math.max(b.cd, 1.0);
      this.label(b, 'BACK IN!', '#ffd257', 1.0);
    }
  }

  hitPlow(e: Bot, dmg: number, opts?: { knockback?: number; unblockable?: boolean; fromX?: number; fromZ?: number }): number {
    if (!this.plowAlive) return 0;
    const combat = this.ctx.combat;
    if (!combat) return 0;
    return combat.hitPlow(dmg * e.dmgOutMult * (this.ctx.zone.enemyDmgMult ?? 1), opts?.fromX ?? e.position.x, opts?.fromZ ?? e.position.z, {
      knockback: opts?.knockback,
      unblockable: opts?.unblockable,
      attacker: e,
    });
  }

  sfx(name: SoundName, volume = 1, pitch = 1, gap = 0.05): void {
    const last = this.lastSfx.get(name);
    if (last !== undefined && this.time - last < gap && this.time >= last) return;
    this.lastSfx.set(name, this.time);
    this.ctx.audio?.play(name, { volume, pitch });
  }

  label(e: Bot, text: string, color: string, size = 1): void {
    _v.set(e.position.x, e.groundY + e.rig.height + 0.9, e.position.z);
    this.ctx.fx?.floatText(_v, text, color, size);
  }

  sparks(e: Bot, color: number, count: number): void {
    const r = e.radius;
    _v.set(
      e.position.x + (Math.random() - 0.5) * r * 1.4,
      e.groundY + e.rig.height * (0.35 + Math.random() * 0.5),
      e.position.z + (Math.random() - 0.5) * r * 1.4,
    );
    this.ctx.fx?.burst(_v, { color, count, speed: 5, size: 0.08, gravity: 18, life: 0.4 });
  }

  fxAt(x: number, y: number, z: number, color: number, count: number, speed: number, size: number, gravity: number, life: number): void {
    _v.set(x, y, z);
    this.ctx.fx?.burst(_v, { color, count, speed, size, gravity, life });
  }

  wallDist(x: number, z: number, dx: number, dz: number, max: number): number {
    let t = max;
    if (dx > 1e-4) t = Math.min(t, (ARENA.maxX - x) / dx);
    else if (dx < -1e-4) t = Math.min(t, (ARENA.minX - x) / dx);
    if (dz > 1e-4) t = Math.min(t, (ARENA.maxZ - z) / dz);
    else if (dz < -1e-4) t = Math.min(t, (ARENA.minZ - z) / dz);
    return Math.max(0.5, t);
  }

  towPlow(dirX: number, dirZ: number, frac: number, dt: number): void {
    if (!this.plowAlive) return;
    (this.ctx.plow as { tow?(dx: number, dz: number, f: number, dt: number): void }).tow?.(dirX, dirZ, frac, dt);
  }

  wreck(e: Bot): void {
    if (!e.alive) return;
    e.hp = 0;
    this.kill(e, 'other');
  }

  /** Remove a bot without a kill (no events, no coins, no kill credit): a flash where it stood (gold, or `color`). */
  dismiss(enemy: EnemyHandle, color = 0xffd257): void {
    const e = enemy as Bot;
    if (!(e instanceof Bot) || !e.alive) return;
    e.alive = false;
    this.aliveN = Math.max(0, this.aliveN - 1);
    this.releaseToken(e);
    this.removeVisual(e);
    if (e.isBoss) this.refreshBosses();
    const fx = this.ctx.fx;
    if (fx) {
      _v.set(e.position.x, e.groundY + e.rig.height * 0.5, e.position.z);
      fx.burst(_v, { color, count: 30, speed: 7, size: 0.16, gravity: 4, life: 1.0 });
      fx.burst(_v, { color: 0xffffff, count: 16, speed: 5, size: 0.3, gravity: 8, life: 0.8 });
    }
  }

  revive(e: Bot, hpFrac: number): void {
    if (!e.alive || !e.husk) return;
    e.husk = false;
    e.hp = Math.max(1, Math.round(e.maxHp * hpFrac));
    e.flash = FLASH_T * 3;
    e.downAt = -1;
    resetAI(this, e);
    this.label(e, 'REVIVED!', '#ffd23a', 0.95);
    this.sfx('heal', 0.6, 1.1, 0.1);
    _v.set(e.position.x, e.groundY + 0.1, e.position.z);
    this.ctx.fx.ring(_v, 3.2, 0xffd23a);
    _v.y += 1;
    this.ctx.fx.burst(_v, TWIN_REVIVE_BURST);
  }

  /* ------------------------------------------------------------------ internals */

  /** Elite links, once per frame after motion: Magnet Tower FENCES (any two anchored, not overheated towers within
   *  FENCE_MAX) and Tether Twin TETHERS (a live pair, neither a husk) are drawn as pooled beams and zap + throw the plow
   *  when it touches the line; a twin channelling a revive draws its beam to the husk. */
  private links(): void {
    this.beamN = 0;
    const L = this.list;
    const t = this.time;
    for (let i = 0; i < L.length; i++) {
      const a = L[i];
      if (!a.alive) continue;
      if (a.type === 'magnet' && a.anchored && a.state === 'pull') {
        for (let j = i + 1; j < L.length; j++) {
          const b = L[j];
          if (!b.alive || b.type !== 'magnet' || !b.anchored || b.state !== 'pull') continue;
          if (Math.hypot(b.position.x - a.position.x, b.position.z - a.position.z) > FENCE_MAX) continue;
          const y = MAGNET_TOP_Y - 0.86;
          this.beam(a.position.x, a.groundY + y, a.position.z, b.position.x, b.groundY + y, b.position.z, 0.14 + 0.06 * Math.sin(t * 40 + i), FENCE_COLOR);
          this.beam(a.position.x, a.groundY + 0.7, a.position.z, b.position.x, b.groundY + 0.7, b.position.z, 0.12 + 0.05 * Math.sin(t * 33 + j), FENCE_COLOR);
          if (this.fenceCd <= 0 && this.lineZap(a, b, FENCE_DMG, FENCE_THROW)) this.fenceCd = FENCE_CD;
        }
      } else if (a.type === 'twinlink' && a.partner && a.partner.alive && a.id < a.partner.id) {
        const b = a.partner;
        if (a.husk || b.husk) {
          const r = a.husk ? b : a;
          const h = a.husk ? a : b;
          if (r.state === 'revive' && r.channel > 0) {
            this.beam(r.position.x, r.groundY + TWIN_PYLON_Y, r.position.z, h.position.x, h.groundY + 0.8, h.position.z, 0.16 + 0.08 * Math.sin(t * 30), TWIN_COLOR);
          }
          continue;
        }
        this.beam(a.position.x, a.groundY + TWIN_PYLON_Y, a.position.z, b.position.x, b.groundY + TWIN_PYLON_Y, b.position.z, 0.1 + 0.03 * Math.sin(t * 25 + a.id), TWIN_COLOR);
        if (this.tetherCd <= 0 && this.lineZap(a, b, TWIN_TETHER_DMG, TWIN_TETHER_THROW)) this.tetherCd = TWIN_TETHER_CD;
      }
    }
    for (let i = this.beamN; i < this.beams.length; i++) this.beams[i].mesh.visible = false;
  }

  /** The plow touching the line between bots `a` and `b` takes `dmg` and is thrown off the line at `throwV`. */
  private lineZap(a: Bot, b: Bot, dmg: number, throwV: number): boolean {
    if (!this.plowAlive) return false;
    const dx = b.position.x - a.position.x;
    const dz = b.position.z - a.position.z;
    const len = Math.hypot(dx, dz);
    if (len < 1) return false;
    const s = segDist(this.px, this.pz, a.position.x, a.position.z, dx / len, dz / len, len);
    if (s.along <= a.radius || s.along >= len - b.radius || s.d > this.pr * 0.75) return false;
    const cx = a.position.x + (dx / len) * s.along;
    const cz = a.position.z + (dz / len) * s.along;
    this.hitPlow(a, dmg, { knockback: throwV, unblockable: true, fromX: cx, fromZ: cz });
    _v.set(cx, this.ctx.plow.position.y + 1, cz);
    this.ctx.fx.burst(_v, a.type === 'magnet' ? FENCE_ZAP_BURST : TETHER_ZAP_BURST);
    this.sfx('zap', 0.6, a.type === 'magnet' ? 1.2 : 1.6, 0.1);
    return true;
  }

  /** Draw one link beam from (x0, y0, z0) to (x1, y1, z1), radius `r`: a bright core inside a dark sheath. */
  private beam(x0: number, y0: number, z0: number, x1: number, y1: number, z1: number, r: number, color: THREE.Color): void {
    this.beamMesh(x0, y0, z0, x1, y1, z1, r * BEAM_EDGE, BEAM_EDGE_COLOR, 0.55, 3);
    this.beamMesh(x0, y0, z0, x1, y1, z1, r, color, 1, 4);
  }

  private beamMesh(x0: number, y0: number, z0: number, x1: number, y1: number, z1: number, r: number, color: THREE.Color, opacity: number, order: number): void {
    let b = this.beams[this.beamN];
    if (!b) {
      _beamGeo ??= (() => {
        const g = new THREE.CylinderGeometry(1, 1, 1, 6, 1, true);
        g.rotateX(Math.PI / 2);
        g.translate(0, 0, 0.5);
        return g;
      })();
      const mat = new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.9, depthWrite: false });
      const mesh = new THREE.Mesh(_beamGeo, mat);
      mesh.frustumCulled = false;
      this.ctx.scene.add(mesh);
      b = { mesh, mat };
      this.beams.push(b);
    }
    this.beamN++;
    const m = b.mesh;
    m.visible = true;
    m.position.set(x0, y0, z0);
    _v.set(x1, y1, z1);
    m.lookAt(_v);
    m.scale.set(r, r, Math.max(0.01, _v.distanceTo(m.position)));
    m.renderOrder = order;
    b.mat.color.copy(color);
    b.mat.opacity = opacity;
  }

  /** Link beams drawn this frame (tests / probes). */
  get linkCount(): number {
    return this.beamN;
  }

  private refreshBosses(): void {
    this.bossList.length = 0;
    for (const e of this.list) if (e.alive && e.isBoss) this.bossList.push(e);
  }

  private inside(e: Bot): boolean {
    const r = e.radius;
    const p = e.position;
    return p.x >= ARENA.minX + r && p.x <= ARENA.maxX - r && p.z >= ARENA.minZ + r && p.z <= ARENA.maxZ - r;
  }

  private step(e: Bot, dt: number): void {
    e.stateT -= dt;
    // A PROTOCOL headline is ready for its next move sooner (the cooldowns between moves run fast; wind-ups and
    // telegraphs keep their length). cd3 also times THE GRINDER's spin damage ticks: not during the spin.
    const cdk = e.headline ? HEADLINE_CD : 1;
    e.cd -= dt * cdk;
    e.cd2 -= dt * cdk;
    e.cd3 -= e.state === 'spin' ? dt : dt * cdk;
    e.retargetT -= dt;
    e.sparkT -= dt;
    e.flash -= dt;
    e.ramCd -= dt;
    e.atkHitCd -= dt;
    e.blockFxT -= dt;
    e.hitT -= dt;
    if (e.freeze > 0) e.freeze = Math.max(0, e.freeze - dt);
    if (e.stun > 0) e.stun = Math.max(0, e.stun - dt);
    if (e.stagger > 0) e.stagger -= dt;
    if (e.vulnT > 0) {
      e.vulnT -= dt;
      if (e.vulnT <= 0) {
        e.vuln = Vuln.None;
        e.vulnMult = 1;
      }
    }
    e.turnRate = e.baseTurn;
    e.accel = e.baseAccel;
    e.routed = false;
    if (e.fixed) {
      // THE WHITEOUT's Hearts / eye: no AI, no motion, no lava (their director places them)
      e.speed = e.desSpeed = e.vx = e.vz = e.kvx = e.kvz = e.ivx = e.ivz = 0;
      e.stun = e.stagger = 0;
      e.entering = false;
      return;
    }

    // Lava burns bots too (LAVA_DPS, no armour); a lava death is credited as a 'lava' kill.
    if (e.mat === 'lava' && !e.vert.airborne && !e.entering) {
      e.hp -= LAVA_DPS * dt;
      e.burnT -= dt;
      if (e.burnT <= 0) {
        e.burnT = 0.35;
        e.flash = FLASH_T * 0.6;
        this.fxAt(e.position.x, e.groundY + 0.4, e.position.z, 0xff6a1a, 4, 2.5, 0.12, -4, 0.45);
        this.sfx('lavaBurn', 0.35, 1.1, 0.3);
      }
      if (e.hp <= 0) {
        e.hp = 0;
        this.kill(e, 'lava');
        return;
      }
    }

    if (e.scripted) {
      // a scripted sequence (THE CHAIRMAN's descent / defeat) plays out whatever the plow does
      BOSS_AI[e.type]?.(this, e, dt);
    } else if (e.entering) {
      const g = ENEMY_GATES[e.gate];
      e.desHeading = g.heading;
      e.desSpeed = Math.max(4.5, e.def.speed);
      e.turnRate = 3;
    } else if (!this.plowAlive) {
      if (e.taunt === 0) resetAI(this, e);
      e.taunt += dt;
      orbit(this, e, 8.5 + (e.id % 3), e.def.speed * 0.4, dt);
    } else if (e.stun > 0 || e.stagger > 0) {
      e.desSpeed = 0;
      e.accel = 14;
      e.windup = 0;
      e.jitter = 0;
    } else if (e.held) {
      // on the boss leash: circle well away from the plow, no attacks
      e.taunt = 0;
      orbit(this, e, LEASH_R + (e.id % 3) * 1.5, e.def.speed * 0.55, dt);
      e.cd = Math.max(e.cd, 1.2);
    } else {
      e.taunt = 0;
      const ai = e.isBoss ? BOSS_AI[e.type] : MINION_AI[e.type];
      ai?.(this, e, dt);
      e.desSpeed *= e.spdMult;
      if (this.hunting && !e.isBoss) this.hunt(e);
      else if (this.nav && !e.isBoss) this.route(e);
      else if (this.nav && e.isBoss && (e.echo || e.type !== 'omega')) this.routeBoss(e);
      if (e.scared > 0 && !e.isBoss) {
        // comedy layer: running away from a huge snowball (no attack wind-ups while it panics)
        e.desHeading = Math.atan2(e.position.x - this.ctx.plow.position.x, e.position.z - this.ctx.plow.position.z);
        e.desSpeed = e.def.speed * 1.1;
        e.turnRate = Math.max(e.turnRate, 5);
        e.windup = 0;
      }
    }
    if (e.scared > 0) e.scared = Math.max(0, e.scared - dt);
    e.wallHit = false;
    const terr = this.ctx.terrain;
    const air = e.vert.airborne;
    // Lava: steer around it (stop while turning away); knocked in, drive out by the shortest way (nearest edge). Not
    // while knocked flying (that is how bots end up in it); stunned / staggered bots only turn (no throttle).
    if (this.lava.list.length && !air && !e.entering && e.kvx * e.kvx + e.kvz * e.kvz < 16) {
      const look = e.radius + 1.5 + Math.abs(e.speed) * 0.35;
      const lo = this.lavaOut;
      const brake = e.accel * 1.5 * (e.ice > 0 ? 1 - (1 - ICE_ACCEL) * e.ice : 1) * (e.freeze > 0 ? 0.5 : 1);
      const k = steerLava(this.lava, e.position.x, e.position.z, e.heading, e.speed, e.desHeading, e.desSpeed, look, e.radius * 0.8, e.id & 1 ? 1 : -1, Math.max(3, e.def.speed * 0.8), brake, ARENA.maxX - e.radius, lo);
      e.desHeading = wrap(lo.h);
      if (e.stun <= 0 && e.stagger <= 0) e.desSpeed = lo.v;
      if (k === LAVA_OUT) e.turnRate = Math.max(e.turnRate, e.baseTurn);
    }

    // integrate
    const fm = e.freeze > 0 ? 0.5 : 1;
    const dh = wrap(e.desHeading - e.heading);
    const mt = e.turnRate * dt * fm * (air ? AIR_STEER : 1);
    e.heading = wrap(e.heading + clamp(dh, -mt, mt));
    // zone.enemySpeedMult: Survival wave modifiers (Blizzard slogs, Overdrive races); unset everywhere else.
    const target = e.desSpeed * fm * (this.ctx.zone.enemySpeedMult ?? 1);
    const s = Math.sin(e.heading);
    const c = Math.cos(e.heading);
    if (!air) {
      // No traction in the air (speed carries); less on ice.
      const a = e.accel * dt * (Math.abs(target) < Math.abs(e.speed) ? 1.5 : 1) * (e.ice > 0 ? 1 - (1 - ICE_ACCEL) * e.ice : 1);
      e.speed += clamp(target - e.speed, -a, a);
      // Slopes: gravity along the slope (faster downhill, slower uphill).
      if (terr.active && (e.gx !== 0 || e.gz !== 0)) {
        e.speed += ((-terr.gravity * SLOPE_PULL * (e.gx * s + e.gz * c)) / Math.sqrt(1 + e.gx * e.gx + e.gz * e.gz)) * dt;
      }
    }
    if (air) {
      // keep the heading velocity it took off with
    } else if (e.ice > 0) {
      const k = 1 - Math.exp(-(ICE_GRIP + (1 - e.ice) * 30) * dt);
      e.ivx += (s * e.speed - e.ivx) * k;
      e.ivz += (c * e.speed - e.ivz) * k;
    } else {
      e.ivx = s * e.speed;
      e.ivz = c * e.speed;
    }
    e.vx = e.ivx + e.kvx;
    e.vz = e.ivz + e.kvz;
    e.position.x += e.vx * dt;
    e.position.z += e.vz * dt;
    if (!air && terr.conveyors.length) {
      terr.conveyorAt(e.position.x, e.position.z, e.vert.deck, this.conv);
      e.position.x += this.conv.x * dt;
      e.position.z += this.conv.z * dt;
    }
    const kd = Math.exp(-(3.5 - 2.6 * e.ice) * dt);
    e.kvx *= kd;
    e.kvz *= kd;
    this.clampPos(e, true);
    // THE DONALD and THE CHAIRMAN bulldoze through their own walls (DonaldProps smashes them)
    if (!e.entering && e.type !== 'donald' && e.type !== 'chairman') this.pushOutObstacles(e);
    if (terr.decks.length) this.pushOutDecks(e);
  }

  /** Last-bot hunt: a straggler far from the player drops its wander / orbit and drives straight at them (via the
   *  zone's level routing when one is set and the player is on another level). Close in, its own AI attacks. */
  private hunt(e: Bot): void {
    if (e.entering || e.atk || e.windup > 0 || e.state === 'flee' || e.stun > 0 || e.stagger > 0) return;
    if (e.husk || e.anchored || e.state === 'revive') return;
    const d = Math.hypot(this.px - e.position.x, this.pz - e.position.z);
    // A Flurry Gunner at its standoff ring is not a straggler: only hunt it in from well beyond the ring.
    if (d < (e.type === 'gunner' ? GUNNER_RANGE_MAX + 3 : HUNT_RANGE)) return;
    let tx = this.px;
    let tz = this.pz;
    const plow = this.ctx.plow;
    if (this.nav && this.nav.next(e.position.x, e.position.z, e.vert.deck, tx, tz, plow.deck, this.navOut)) {
      tx = this.navOut.x;
      tz = this.navOut.z;
    }
    e.desHeading = Math.atan2(tx - e.position.x, tz - e.position.z);
    e.desSpeed = Math.max(4.5, e.def.speed) * e.spdMult;
  }

  /** Level routing (The Omega Works): a minion whose player is on another level (up on a deck, under it, across a
   *  bridge) heads for the zone's next waypoint (a ramp, round a deck) instead of driving into the deck side. Same
   *  level: its own AI is untouched. */
  private route(e: Bot): void {
    if (e.entering || e.state === 'flee' || e.stun > 0 || e.stagger > 0 || e.vert.airborne) return;
    const plow = this.ctx.plow;
    if (!this.nav!.next(e.position.x, e.position.z, e.vert.deck, this.px, this.pz, plow.deck, this.navOut)) return;
    e.desHeading = Math.atan2(this.navOut.x - e.position.x, this.navOut.z - e.position.z);
    e.desSpeed = Math.max(e.desSpeed, Math.max(4.5, e.def.speed) * 0.85 * e.spdMult);
  }

  /** Level routing for bosses (PROTOCOL C's gold decks; MEGAPLOW Ω's headline routes itself): between moves, a boss
   *  whose plow is on another level heads up the next ramp (or off the deck), and one whose straight line to the plow
   *  (or to that ramp) is walled off by a slab / ramp side goes round it, instead of grinding against the deck side.
   *  While routed it holds its next move (cd-gated attacks would only hit the deck wall); mid-attack / winding up it
   *  is left alone. */
  private routeBoss(e: Bot): void {
    if (e.entering || e.atk || e.windup > 0 || e.stun > 0 || e.stagger > 0 || e.vert.airborne || !BOSS_NEUTRAL.has(e.state)) return;
    const plow = this.ctx.plow;
    const o = this.navOut;
    const leveled = this.nav!.next(e.position.x, e.position.z, e.vert.deck, this.px, this.pz, plow.deck, o);
    if (!leveled) {
      o.x = this.px;
      o.z = this.pz;
    }
    // the ground "region" has the decks standing in it: go round a slab / ramp side that walls off the straight line
    const round = detour(this.ctx.terrain, e.position.x, e.position.z, e.vert.y, e.rig.height, e.radius, o.x, o.z, this.detourOut);
    if (!leveled && !round) return;
    if (round) {
      o.x = this.detourOut.x;
      o.z = this.detourOut.z;
    }
    e.routed = true;
    e.desHeading = Math.atan2(o.x - e.position.x, o.z - e.position.z);
    e.desSpeed = Math.max(e.desSpeed, Math.max(4.5, e.def.speed) * 0.85 * e.spdMult);
    e.turnRate = Math.max(e.turnRate, 1.6);
    // THE CHAIRMAN's moves are ranged (lobs, beams, the paper storm, walls): routing never holds them, so a plow
    // parked on a deck he cannot climb (he is too wide for the ramps) still gets the full fight
    if (e.type === 'chairman') return;
    e.cd = Math.max(e.cd, 0.4);
    e.cd2 = Math.max(e.cd2, 0.4);
  }

  /** Deck sides (The Omega Works): push the bot out of any deck it cannot step onto. */
  private pushOutDecks(e: Bot): void {
    const t = this.ctx.terrain;
    const p = e.position;
    const d = t.wallAt(p.x, p.z, e.vert.y, e.rig.height, e.radius);
    if (!d) return;
    t.pushOut(d, p.x, p.z, e.radius, this.wallOut);
    const nx = this.wallOut.x - p.x;
    const nz = this.wallOut.z - p.z;
    p.x = this.wallOut.x;
    p.z = this.wallOut.z;
    const n = Math.hypot(nx, nz) || 1;
    const into = -(e.vx * nx + e.vz * nz) / n;
    if (into > 4) this.flagWall(e, nx / n, nz / n);
    const kin = (e.kvx * nx + e.kvz * nz) / n;
    if (kin < 0) {
      e.kvx -= (kin * nx) / n * 1.3;
      e.kvz -= (kin * nz) / n * 1.3;
    }
  }

  /** Vertical motion + the surface under the bot (world/terrainMotion.ts); runs before drawing, after contacts. */
  private vertical(e: Bot, dt: number): void {
    const t = this.ctx.terrain;
    const v = e.vert;
    const p = e.position;
    const s = this.surf;
    const code = stepVertical(t, v, p.x, p.z, e.sink, dt, s);
    bonkCeiling(t, v, p.x, p.z, e.rig.height);
    e.gx = s.gx;
    e.gz = s.gz;
    if (!v.airborne) {
      e.mat = s.material;
      if (s.material === 'ice') e.ice = 1;
      else if (e.ice > 0) e.ice = Math.max(0, e.ice - dt / BOT_ICE_LINGER);
    }
    if (code === V_LANDED) {
      this.ctx.events.emit('enemyLanded', { enemy: e, impact: v.impact });
      const k = Math.min(1, v.impact / 18);
      this.fxAt(p.x, v.surfaceY + 0.2, p.z, 0xffffff, 6 + Math.round(12 * k * (e.isBoss ? 2 : 1)), 3 + 4 * k, 0.24, 12, 0.6);
      if (this.near(p.x, p.z)) this.sfx('land', 0.25 + 0.5 * k * (e.isBoss ? 1.5 : 1), e.isBoss ? 0.7 : 1.05, 0.08);
    }
  }

  /** Close enough to the player to bother with a sound. */
  private near(x: number, z: number): boolean {
    const dx = x - this.px;
    const dz = z - this.pz;
    return dx * dx + dz * dz < 45 * 45;
  }

  /** Solid circle obstacles (THE DONALD's walls / podium, destructible props): push the bot out. A bot that is
   *  flying from a knockback or charging (a heavy / boss mid-attack) smashes a destructible prop instead; only the
   *  knocked-back case drops coins (the player sent it there). */
  private pushOutObstacles(e: Bot): void {
    const world = this.ctx.world;
    const obs = world?.obstacles;
    if (!obs || obs.length === 0) return;
    const p = e.position;
    const knocked = e.kvx * e.kvx + e.kvz * e.kvz > BOT_PROP_SMASH_SPEED * BOT_PROP_SMASH_SPEED;
    // a boss routing up to the plow's level (routeBoss) shoves through crates rather than stalling behind one
    const charging = (!!e.atk && e.speed > BOT_PROP_CHARGE_SPEED) || e.routed;
    for (let i = 0; i < obs.length; i++) {
      const o = obs[i];
      const dx = p.x - o.x;
      const dz = p.z - o.z;
      const min = o.r + e.radius;
      const d2 = dx * dx + dz * dz;
      if (d2 >= min * min) continue;
      // breakObstacle splices it out of `obs`: step back so the next obstacle isn't skipped.
      if (o.breakable && (knocked || charging) && world!.breakObstacle(o, knocked)) {
        i--;
        continue;
      }
      const d = Math.sqrt(d2) || 1e-3;
      p.x = o.x + (dx / d) * min;
      p.z = o.z + (dz / d) * min;
    }
  }

  private clampPos(e: Bot, detect: boolean): void {
    const p = e.position;
    if (e.entering) {
      const g = ENEMY_GATES[e.gate];
      const fx = Math.sin(g.heading);
      const fz = Math.cos(g.heading);
      const ox = p.x - g.x;
      const oz = p.z - g.z;
      const lat = ox * fz - oz * fx;
      const lim = Math.max(0, GATE_WIDTH / 2 - e.radius * 0.85);
      if (Math.abs(lat) > lim) {
        const k = clamp(lat, -lim, lim) - lat;
        p.x += fz * k;
        p.z -= fx * k;
      }
      const along = ox * fx + oz * fz;
      if (along < -8) {
        p.x -= fx * (along + 8);
        p.z -= fz * (along + 8);
      }
      if (this.inside(e)) {
        e.entering = false;
        e.orbitA = aroundAngle(this, e);
      }
      return;
    }
    const r = e.radius;
    const minX = ARENA.minX + r;
    const maxX = ARENA.maxX - r;
    const minZ = ARENA.minZ + r;
    const maxZ = ARENA.maxZ - r;
    const th = 4;
    if (p.x < minX) {
      p.x = minX;
      if (detect && e.vx < -th) this.flagWall(e, 1, 0);
      if (e.kvx < 0) e.kvx = -e.kvx * 0.3;
    } else if (p.x > maxX) {
      p.x = maxX;
      if (detect && e.vx > th) this.flagWall(e, -1, 0);
      if (e.kvx > 0) e.kvx = -e.kvx * 0.3;
    }
    if (p.z < minZ) {
      p.z = minZ;
      if (detect && e.vz < -th) this.flagWall(e, 0, 1);
      if (e.kvz < 0) e.kvz = -e.kvz * 0.3;
    } else if (p.z > maxZ) {
      p.z = maxZ;
      if (detect && e.vz > th) this.flagWall(e, 0, -1);
      if (e.kvz > 0) e.kvz = -e.kvz * 0.3;
    }
  }

  private flagWall(e: Bot, nx: number, nz: number): void {
    e.wallHit = true;
    e.wallNx = nx;
    e.wallNz = nz;
  }

  private separate(): void {
    const L = this.list;
    const n = L.length;
    for (let i = 0; i < n; i++) {
      const a = L[i];
      if (!a.alive) continue;
      for (let j = i + 1; j < n; j++) {
        const b = L[j];
        if (!b.alive) continue;
        let dx = b.position.x - a.position.x;
        let dz = b.position.z - a.position.z;
        const rr = a.radius + b.radius;
        const d2 = dx * dx + dz * dz;
        if (d2 >= rr * rr) continue;
        let d = Math.sqrt(d2);
        if (d < 1e-4) {
          dx = Math.random() - 0.5;
          dz = Math.random() - 0.5;
          d = Math.hypot(dx, dz);
        }
        const nx = dx / d;
        const nz = dz / d;
        const pen = rr - Math.min(d, rr);
        // a fixed target (THE WHITEOUT's Hearts / eye) never gives way
        if (a.fixed && b.fixed) continue;
        const wa = a.fixed ? 0 : b.fixed ? 1 : b.mass / (a.mass + b.mass);
        const wb = 1 - wa;
        a.position.x -= nx * pen * wa;
        a.position.z -= nz * pen * wa;
        b.position.x += nx * pen * wb;
        b.position.z += nz * pen * wb;
        // charging heavies bowl minions aside
        if (a.atk && a.speed > 8 && !b.isBoss && b.hitT <= 0) {
          b.hitT = 0.3;
          b.kvx += (nx * 10) / b.mass;
          b.kvz += (nz * 10) / b.mass;
        }
        if (b.atk && b.speed > 8 && !a.isBoss && a.hitT <= 0) {
          a.hitT = 0.3;
          a.kvx -= (nx * 10) / a.mass;
          a.kvz -= (nz * 10) / a.mass;
        }
      }
    }
    for (let i = 0; i < n; i++) if (L[i].alive && !L[i].fixed) this.clampPos(L[i], false);
  }

  private plowContact(): void {
    const ctx = this.ctx;
    const plow = ctx.plow;
    const pfx = Math.sin(plow.heading);
    const pfz = Math.cos(plow.heading);
    const pr = plow.radius;
    // PHASED (REVENANT): the hearse is a ghost; bots neither shove it nor land contact attacks, and it rams nothing.
    if (plow.phased) return;
    for (let i = 0; i < this.list.length; i++) {
      const e = this.list[i];
      if (!e.alive || (e.scripted && e.hoverY > 0.3)) continue;
      let dx = e.position.x - plow.position.x;
      let dz = e.position.z - plow.position.z;
      const rr = e.radius + pr;
      const d2 = dx * dx + dz * dz;

      // bot attack window: contact (with a little reach) deals damage
      if (e.atk && this.plowAlive && e.atkHitCd <= 0 && d2 < (rr + 0.35) * (rr + 0.35)) {
        e.atkHits++;
        e.atkHitCd = e.atkRepeat > 0 ? e.atkRepeat : 99;
        this.hitPlow(e, e.atkDmg, { knockback: e.atkKnock, unblockable: e.atkUnblock });
        if (e.atkSteal > 0 && plow.heldBallRadius > 0) {
          const vol = plow.stealSnow(e.atkSteal);
          if (vol > 0) {
            if (e.type === 'thief') {
              e.carry += vol;
              e.stole = true;
            } else e.ballVol += vol;
            this.sfx('steal', 0.9, 1, 0.1);
            this.label(e, 'SNOW STOLEN!', '#7fe8ff', 0.9);
            _v.set(plow.position.x + pfx * 2.2, 1.2, plow.position.z + pfz * 2.2);
            ctx.fx.burst(_v, { color: 0xffffff, count: 18, speed: 5, size: 0.22, gravity: 10, life: 0.7 });
          }
        }
        if (!e.alive) continue;
      }

      if (d2 >= rr * rr) continue;
      // Different heights (a boss coming down from a leap, a bot under a deck the plow is on): no shove, no ram.
      if (!heightOk(e.position.y, plow.position.y, bodyBand(e.radius))) continue;
      let d = Math.sqrt(d2);
      if (d < 1e-3) {
        dx = pfx;
        dz = pfz;
        d = 1;
      }
      const nx = dx / d;
      const nz = dz / d;
      const pen = rr - Math.min(d, rr);
      const we = e.fixed ? 0 : PLOW_MASS / (PLOW_MASS + e.mass);
      const wp = 1 - we;
      e.position.x += nx * pen * we;
      e.position.z += nz * pen * we;
      plow.position.x -= nx * pen * wp;
      plow.position.z -= nz * pen * wp;
      this.px = plow.position.x;
      this.pz = plow.position.z;

      // player ram: the plow's front faces the bot and it's moving
      if (this.plowAlive && e.ramCd <= 0 && plow.speed > 3) {
        const dot = pfx * nx + pfz * nz;
        if (dot > 0.55) {
          const closing = plow.speed * dot - (e.vx * nx + e.vz * nz);
          if (closing > 1.5) {
            e.ramCd = 0.4;
            ctx.combat.playerRam(e, closing);
            if (!plow.dashing) plow.speed *= clamp(1 - e.mass / (e.mass + PLOW_MASS), 0.15, 0.75);
          }
        }
      }
      if (e.alive && !e.fixed) this.clampPos(e, false);
    }
  }

  /** Frostbyte's ball meets the player's slammed ball: both shatter. */
  private clash(e: Bot, playerR: number): void {
    const ctx = this.ctx;
    const R = e.ballR;
    const fwX = Math.sin(e.heading);
    const fwZ = Math.cos(e.heading);
    const bx = e.position.x + fwX * (e.rig.front + R * 0.9);
    const bz = e.position.z + fwZ * (e.rig.front + R * 0.9);
    _v.set(bx, e.groundY + R, bz);
    ctx.fx.burst(_v, { color: 0xffffff, count: 50, speed: 10, size: 0.35, gravity: 12, life: 1.1 });
    ctx.fx.burst(_v, { color: 0x9feaff, count: 24, speed: 8, size: 0.18, gravity: 8, life: 0.8 });
    _v.y = e.groundY + 0.1;
    ctx.fx.ring(_v, R * 3 + 2, 0xbff4ff);
    ctx.fx.shake(0.7);
    this.sfx('clash', 1, 1, 0.1);
    ctx.snow?.addSnow(bx, bz, R * 1.6, e.ballVol * 0.5);
    if (playerR > R) {
      e.stun = 1.5;
      e.stunMult = 1.5;
      resetAI(this, e);
      this.label(e, 'CLASH! STUNNED', '#ffe14a', 1.2);
      this.sfx('stun', 0.9, 1, 0.1);
    } else {
      const diff = 18 * (R * R - playerR * playerR) + 6;
      this.hitPlow(e, diff, { knockback: 12 });
      this.label(e, 'CLASH!', '#ff8a7a', 1.2);
    }
    e.ballVol = 0;
    e.ballR = 0;
  }

  /** Wreck a bot. `areaAmt` > 0: it was finished by area damage (raw `areaAmt`, `areaOpts`), which a Slushpile's
   *  slushlings are caught in too (split). */
  private kill(e: Bot, source: KillSource = 'other', weapon?: KillWeapon, areaAmt = 0, areaOpts?: DamageOpts): void {
    const ctx = this.ctx;
    const def = e.def;
    // Tether Twins: the first of a pair to go down only drops as a HUSK for its partner to revive.
    const twin = e.type === 'twinlink' ? e.partner : null;
    if (twin && !e.husk && twin.alive && !twin.husk) {
      this.down(e);
      return;
    }
    e.alive = false;
    this.aliveN = Math.max(0, this.aliveN - 1);
    this.releaseToken(e);
    // Motion pass: the rig tumbles as a wreck and bursts later (enemies/wrecks.ts); scripted defeats and the
    // shattering kinds keep the instant explosion. Gameplay is done with the bot either way.
    const tumble = !NO_TUMBLE.has(e.type) && !e.snow;
    if (tumble) this.toWreck(e);
    else this.removeVisual(e);
    if (e.isBoss) {
      this.refreshBosses();
      if (!this.bossList.length && this.list.some((b) => b.alive && b.summoned)) this.powerDownT = POWER_DOWN_DELAY;
    }
    if (e.type === 'stormheart' || e.snow) {
      // THE WHITEOUT's Storm Hearts and snow copies shatter into ice and powder (no fire, no wreck, no boss toast)
      this.shatter(e);
      const coins = Math.round((e.snow ? SNOW_COPY_COINS : def.coins) * ctx.zone.coinMult);
      ctx.events.emit('enemyKilled', { enemy: e, coins, source, weapon });
      if (coins > 0) ctx.pickups?.spawnCoins(e.position.clone(), coins);
      return;
    }

    const fx = ctx.fx;
    const p = e.position;
    if (tumble) this.killPop(e);
    else this.explode(e, p.x, e.groundY + e.rig.height * 0.5, p.z, e.groundY, e.vx, e.vz, true);

    // drop carried snow
    const snow = ctx.snow;
    if (snow) {
      if (e.carry > 0.01) snow.addSnow(p.x, p.z, 2.5, e.carry);
      if (e.ballVol > 0.01) snow.addSnow(p.x, p.z, Math.max(1.5, e.ballR * 1.6), e.ballVol * 0.7);
    }

    const coins = Math.round(def.coins * ctx.zone.coinMult);
    // Standing in lava when it died (lava burn, or a hit that finished it in the lava): a "kill in lava".
    const inLava = e.mat === 'lava' && !e.vert.airborne;
    ctx.events.emit('enemyKilled', { enemy: e, coins, source, inLava: inLava || source === 'lava' || undefined, weapon });
    if (e.isBoss) ctx.events.emit('bossDefeated', { enemy: e, name: e.displayName });
    ctx.pickups?.spawnCoins(p.clone(), coins);
    if (e.type === 'slushpile') this.split(e, areaAmt, areaOpts);
    // The other twin was a husk: it goes down for good too. Both within TWIN_SEVER_WINDOW s: SEVERED! bonus coins.
    if (twin && twin.alive && twin.husk) {
      const severed = this.time - twin.downAt <= TWIN_SEVER_WINDOW;
      twin.husk = false;
      this.kill(twin, source, weapon);
      if (severed) {
        _v.set((p.x + twin.position.x) / 2, e.groundY + e.rig.height + 1.2, (p.z + twin.position.z) / 2);
        fx.floatText(_v, 'SEVERED!', '#ffd23a', 1.25);
        ctx.pickups?.spawnCoins(_v.clone().setY(e.groundY + 0.5), Math.round(def.coins * TWIN_SEVER_BONUS * ctx.zone.coinMult));
        this.sfx('streak', 0.8, 1.1, 0.1);
      }
    }
  }

  /** Ice and powder where a Storm Heart / snow copy stood. */
  private shatter(e: Bot): void {
    const fx = this.ctx.fx;
    const p = e.position;
    _v.set(p.x, e.groundY + e.rig.height * 0.55, p.z);
    fx.burst(_v, SHATTER_SNOW);
    fx.burst(_v, SHATTER_ICE);
    if (e.type === 'stormheart') fx.burst(_v, SHATTER_GLINT);
    _v.y = e.groundY + 0.2;
    fx.powder(_v, { size: 1.2 + e.radius * 0.45, color: 0xeaf6ff });
    fx.ring(_v, e.radius * 2.8, 0x9fe0ff);
    fx.shake(e.type === 'stormheart' ? 0.5 : 0.3);
    this.sfx('clash', 0.9, e.type === 'stormheart' ? 0.7 : 1.1, 0.05);
  }

  /** A Tether Twin wrecked while its partner stands: it drops as a smoking HUSK (alive for the wave count, untargetable,
   *  takes no damage) until its partner revives it or goes down too. */
  private down(e: Bot): void {
    e.husk = true;
    e.hp = 0;
    e.downAt = this.time;
    e.endAtk();
    this.clearTele(e);
    this.releaseToken(e);
    e.windup = 0;
    e.glow = 0;
    e.stun = 0;
    e.rig.barShow = false;
    const fx = this.ctx.fx;
    _v.set(e.position.x, e.groundY + e.rig.height * 0.5, e.position.z);
    fx.burst(_v, { color: e.def.color, count: 14, speed: 6, size: 0.14, gravity: 16, life: 0.7 });
    fx.burst(_v, { color: 0xffa23a, count: 10, speed: 8, size: 0.1, gravity: 14, life: 0.4 });
    fx.shake(0.15);
    this.label(e, 'DOWN! KILL ITS TWIN', '#ffd23a', 0.85);
    this.sfx('kill', 0.6, 1.4, 0.05);
  }

  /** A wrecked Slushpile bursts into SPLIT_COUNT slushlings, kicked outward from where it died (same hp scaling as the
   *  pile, so Hard mode / Survival waves carry over). They are fresh wave bots: aliveCount() covers them. Finished by
   *  area damage (`areaAmt` > 0), the same hit lands on each slushling as it bursts out (player attacks snapshot their
   *  targets before the split, so they would miss the minis otherwise). */
  private split(e: Bot, areaAmt = 0, areaOpts?: DamageOpts): void {
    const p = e.position;
    const hpMult = e.maxHp / e.def.hp;
    const a0 = Math.random() * Math.PI * 2;
    for (let i = 0; i < SPLIT_COUNT; i++) {
      const a = a0 + (i / SPLIT_COUNT) * Math.PI * 2;
      const s = Math.sin(a);
      const c = Math.cos(a);
      const m = this.spawn('slushling', p.x + s * e.radius * 0.6, p.z + c * e.radius * 0.6, { hpMult, heading: a, y: e.vert.surfaceY, noGate: true }) as Bot;
      m.entering = false;
      m.kvx = s * SPLIT_KICK + e.vx * 0.3;
      m.kvz = c * SPLIT_KICK + e.vz * 0.3;
      m.cd = 0.9 + i * 0.35;
      m.orbitA = a;
      this.clampPos(m, false);
      if (areaAmt > 0) this.damage(m, areaAmt, areaOpts);
    }
    const fx = this.ctx.fx;
    _v.set(p.x, e.groundY + e.rig.height * 0.5, p.z);
    fx.burst(_v, SPLIT_BURST);
    fx.burst(_v, SPLIT_BURST_TINT);
    _v.y = e.groundY + e.rig.height + 0.9;
    fx.floatText(_v, 'SPLIT!', '#7fe8cf', 0.9);
  }

  /* ------------------------------------------------------------------ gunner bolts */

  /** Fly every live bolt: it pops on the plow (a ranged hit: no body band, blockable by the ball shield from the
   *  front, see waveHitPlow), on an arena wall, a prop / obstacle, rising ground or a deck side, or at the end of
   *  its reach. */
  private updateBolts(dt: number): void {
    const ctx = this.ctx;
    const plow = ctx.plow;
    const t = ctx.terrain;
    const obs = ctx.world?.obstacles;
    const hitR = this.pr + GUNNER_BOLT_R;
    for (let i = 0; i < this.bolts.length; i++) {
      const b = this.bolts[i];
      if (!b.active) continue;
      const x0 = b.x;
      const z0 = b.z;
      b.x += b.vx * dt;
      b.z += b.vz * dt;
      b.left -= GUNNER_BOLT_SPEED * dt;
      b.mesh.position.set(b.x, b.y, b.z);
      b.mesh.rotation.x += dt * 9;
      let pop = b.left <= 0;
      // the plow: closest approach along this frame's segment (a fast frame can't tunnel through it)
      if (!pop && this.plowAlive) {
        const sx = b.x - x0;
        const sz = b.z - z0;
        const sl = sx * sx + sz * sz;
        const k = sl > 1e-8 ? clamp(((this.px - x0) * sx + (this.pz - z0) * sz) / sl, 0, 1) : 1;
        const cx = x0 + sx * k - this.px;
        const cz = z0 + sz * k - this.pz;
        if (cx * cx + cz * cz < hitR * hitR && Math.abs(b.y - (plow.position.y + BOLT_PLOW_MID)) < BOLT_PLOW_BAND) {
          const from = 1 / GUNNER_BOLT_SPEED;
          waveHitPlow(ctx, b.owner, b.owner.def.ramDamage, { knockback: GUNNER_BOLT_KNOCK, fromX: b.x - b.vx * from, fromZ: b.z - b.vz * from });
          pop = true;
        }
      }
      if (!pop && (b.x < ARENA.minX || b.x > ARENA.maxX || b.z < ARENA.minZ || b.z > ARENA.maxZ)) pop = true;
      if (!pop && obs) {
        for (let j = 0; j < obs.length; j++) {
          const o = obs[j];
          const r = o.r + GUNNER_BOLT_R;
          if ((b.x - o.x) ** 2 + (b.z - o.z) ** 2 < r * r) {
            pop = true;
            break;
          }
        }
      }
      if (!pop && t.active && (t.ground(b.x, b.z) > b.y - GUNNER_BOLT_R || (t.decks.length && t.wallAt(b.x, b.z, b.y - GUNNER_BOLT_R, GUNNER_BOLT_R * 2, GUNNER_BOLT_R)))) pop = true;
      if (pop) {
        _v.set(b.x, b.y, b.z);
        ctx.fx.burst(_v, BOLT_SPLAT);
        ctx.fx.burst(_v, BOLT_SPLAT_TINT);
        if (this.near(b.x, b.z)) this.sfx('hit', 0.3, 1.5, 0.05);
        this.dropBolt(b);
        continue;
      }
      if ((b.trailT -= dt) <= 0) {
        b.trailT = BOLT_TRAIL_GAP;
        ctx.fx.burst(b.mesh.position, BOLT_TRAIL);
      }
    }
  }

  private dropBolt(b: Bolt): void {
    b.active = false;
    b.mesh.visible = false;
  }

  /** Gunner bolts in flight (tests / probes). */
  get boltsInFlight(): number {
    let n = 0;
    for (const b of this.bolts) if (b.active) n++;
    return n;
  }

  private removeVisual(e: Bot): void {
    e.endAtk();
    this.clearTele(e);
    const scene = this.ctx.scene;
    scene.remove(e.rig.root);
    disposeRig(e.rig);
    if (e.rig.barShow) {
      e.rig.barShow = false;
      this.syncBars();
    }
  }

  /** Rebuild the HP bar batch from every live minion's last bar state. */
  private syncBars(): void {
    const bars = this.bars;
    bars.begin();
    for (const e of this.list) if (e.alive && e.rig.barShow) bars.add(e.rig.barPos, this.barQ, e.rig.barFill);
    bars.end();
  }

  /* ------------------------------------------------------------------ rendering */

  private render(e: Bot, dt: number): void {
    const rig = e.rig;
    const t = this.time;
    const p = e.position;
    const v = e.vert;
    const gy = v.deck < 0 ? snowRide(this.depthFn(p.x, p.z)) : 0; // decks carry no snow
    const s0 = e.sink;
    e.sink = followRide(s0, gy, dt, 8, e.sinkStep);
    e.sinkStep = e.sink - s0;
    const surfY = v.surfaceY;
    const deck = v.deck;
    this.vertical(e, dt);
    // A grounded step onto / off a deck: keep the feet where they were and let them settle (no pop).
    if (v.deck !== deck && !v.airborne) {
      e.sink = rebaseRide(e.sink, v.surfaceY - surfY, v.deck < 0 ? snowRide(this.depthFn(p.x, p.z)) : 0);
      v.y = v.surfaceY + e.sink;
    }
    e.groundY = p.y = e.vert.y;

    // visual spin (spinner / grinder / sleet swipe); merge back into heading when it stops
    if (e.spinRate > 0.4) e.spinVis = wrap(e.spinVis + e.spinRate * dt);
    else if (e.spinVis !== 0) {
      e.heading = wrap(e.heading + e.spinVis);
      e.desHeading = e.heading;
      e.spinVis = 0;
    }
    e.spinRate *= Math.exp(-3 * dt);

    rig.root.position.set(p.x + e.hoverX, e.groundY + e.hoverY, p.z + e.hoverZ);
    rig.root.rotation.y = e.heading + e.spinVis;
    // THE WHITEOUT's eye: no mesh (the giant draws it), no crust / stars / puffs
    if (e.type === 'whiteout') {
      rig.crust.visible = rig.stars.visible = false;
      return;
    }

    const body = rig.body;
    let by = Math.sin(t * 9 + e.bob) * 0.025 * (1 + Math.min(1, Math.abs(e.speed) * 0.1));
    if (e.type === 'thief') by += 0.45 + Math.sin(t * 3 + e.bob) * 0.08 + Math.min(0.3, e.carry * 0.04);
    if (!this.plowAlive && !e.entering) by += Math.abs(Math.sin(t * 7 + e.bob)) * (e.isBoss ? 0.35 : 0.28);
    if (e.jitter > 0) {
      body.position.x = Math.sin(t * 71 + e.bob) * e.jitter * e.radius;
      by += Math.sin(t * 53) * e.jitter * 0.5;
    } else body.position.x = 0;
    body.position.y = by;
    if (e.type === 'slushpile') {
      // the heap wobbles like jelly, harder while it winds up a belly-flop
      const w = Math.sin(t * 7 + e.bob) * 0.035 * (1 + e.windup * 3);
      body.scale.set(1 + w, 1 - w, 1 + w);
    }
    body.rotation.x = -e.windup * 0.06 + clamp(e.speed * 0.004, -0.04, 0.06) * (e.type === 'thief' ? 4 : 1);
    if (e.type === 'magnet') {
      // anchor legs slide down to the ground as it plants
      if (rig.lift) rig.lift.position.y = 0.9 + (1 - e.rear) * 0.45;
    } else if (rig.lift) rig.lift.rotation.x = -e.rear * 0.42;
    if (e.type === 'twinlink') {
      // a husk slumps on its side and smokes
      body.rotation.z = e.husk ? 0.32 : 0;
      if (e.husk) body.position.y = by - 0.12;
      if (e.husk && (e.puffT -= dt * 3) <= 0) {
        e.puffT = 0.5;
        _v.set(p.x, e.groundY + rig.height * 0.7, p.z);
        this.ctx.fx.burst(_v, HUSK_SMOKE);
      }
    }
    if (e.type === 'mirror' && rig.glow) {
      // the recording halo takes the colour of the move being copied (magenta idle)
      rig.glow.emissive.setHex(MOVE_COLOR[e.mimic] ?? MOVE_COLOR[0]);
      rig.glow.color.copy(rig.glow.emissive);
    }

    // Motion pass: the hit reaction (tilt away from the hit, recoil, squash, stagger shake) on top of the pose above,
    // and the white impact frames (counted per rendered frame). THE CHAIRMAN's tower lists on its own in its defeat
    // (body.rotation.z): it takes the pitch, recoil and squash only.
    e.white.tick();
    const re = e.react;
    re.step(dt);
    body.rotation.x += re.pitch;
    if (e.type !== 'chairman') {
      body.rotation.z = (e.type === 'twinlink' && e.husk ? 0.32 : 0) + re.roll;
      body.rotation.y = re.jitterYaw;
    }
    body.position.x += re.ox + re.jitterX;
    body.position.z = re.oz;
    const sq = re.squash;
    if (e.type === 'slushpile') body.scale.set(body.scale.x * (1 + sq * 0.5), body.scale.y * (1 - sq), body.scale.z * (1 + sq * 0.5));
    else body.scale.set(1 + sq * 0.5, 1 - sq, 1 + sq * 0.5);
    if (e.hitSparkT > 0) e.hitSparkT -= dt;

    const roll = e.speed * dt;
    rollWheels(rig, roll);
    for (const o of rig.spinY) o.rotation.y += e.sawRate * dt * ((o.userData.dir as number) ?? 1);
    for (const o of rig.spinZ) o.rotation.z += e.augerRate * dt;

    // eyes: flash rapidly during wind-ups, blink while taunting
    if (rig.eye) {
      let k = 1 + Math.sin(t * 2.5 + e.bob) * 0.12;
      if (e.windup > 0) k = 1 + (Math.sin(t * 38) > 0 ? 1.6 : 0.3) * (0.4 + e.windup);
      if (e.disabled) k = 0.35 + 0.3 * (Math.sin(t * 9) > 0 ? 1 : 0);
      if (!this.plowAlive) k = Math.sin(t * 5 + e.bob) > 0.2 ? 1.6 : 0.2;
      if (e.type === 'thief' && e.carry > 0.05) k *= 1.4;
      if (e.husk) k = 0.05;
      rig.eye.emissiveIntensity = rig.eyeBase * k;
    }
    if (rig.glow) {
      let gi = rig.glowBase + Math.max(e.glow, e.windup) * 3.2;
      if (e.type === 'omega') {
        gi = 1.2 + Math.sin(t * (e.enraged ? 11 : 3)) * (e.enraged ? 0.9 : 0.35) + e.windup * 2;
        if (e.vuln === Vuln.Exposed) gi = 5 + Math.sin(t * 24) * 2;
      } else if (e.vuln === Vuln.Overheat) gi = 3 + Math.sin(t * 16);
      rig.glow.emissiveIntensity = gi;
    }

    // paint: hit flash, overheated/exposed red glow, enrage glow, dizzy flicker, freeze tint
    const fl = e.flash > 0 ? e.flash / FLASH_T : 0;
    _c.setRGB(fl * 0.9, fl * 0.9, fl * 0.9);
    if (e.vuln === Vuln.Overheat) _c.r += 0.6 + 0.25 * Math.sin(t * 14);
    if (e.vuln === Vuln.Exposed) _c.r += 0.3 + 0.15 * Math.sin(t * 20);
    if (e.enraged) {
      _ec.setHex(ENRAGE_COLOR[e.type] ?? 0xff2020).multiplyScalar(0.16 + 0.1 * Math.sin(t * 8));
      _c.add(_ec);
    }
    if (e.holo) {
      // hologram: flash on hits, flicker (a slow breath + rare hard glitches), brighter on the leash / winding up
      const u = e.holo.uniforms;
      const glitch = Math.sin(t * 23 + e.id * 3) > 0.93 ? 1 : 0;
      u.uFlash.value = e.white.on ? 1.5 : fl * 0.9;
      u.uBoost.value = (e.held ? 0.15 : 0) + 0.12 * Math.sin(t * 5 + e.id) + glitch * 0.6 + Math.max(e.windup, e.glow) * 0.6 + (e.enraged ? 0.3 : 0) + (e.acquired > 0 ? 0.55 + 0.2 * Math.sin(t * 7) : 0);
      u.uAlpha.value = (e.held ? 0.7 : 1) * (glitch ? 0.55 : 1) * (e.freeze > 0 ? 0.6 : 1);
      u.uBase.value = e.position.y;
    }
    if ((e.stun > 0 || e.vuln === Vuln.Dizzy) && Math.sin(t * 12) > 0) {
      _c.r += 0.12;
      _c.g += 0.1;
    }
    if (e.windup > 0.5 && !e.isBoss) _c.r += (e.windup - 0.5) * 0.4;
    const frozen = e.freeze > 0;
    if (frozen) _c.b += 0.25;
    for (let i = 0; i < rig.paint.length; i++) {
      const m = rig.paint[i];
      m.emissive.copy(_c);
      if (frozen) m.color.copy(rig.paintBase[i]).lerp(ICE, 0.55);
      else if (e.husk) m.color.copy(rig.paintBase[i]).multiplyScalar(0.3);
      else m.color.copy(rig.paintBase[i]);
    }
    rig.crust.visible = frozen;

    const dizzy = e.stun > 0 || e.vuln === Vuln.Dizzy;
    rig.stars.visible = dizzy;
    if (dizzy) {
      rig.stars.rotation.y += dt * 5;
      rig.stars.position.y = rig.height + 0.35 + Math.sin(t * 6) * 0.08;
    }

    // Frostbyte's ball rides in front of its blade
    if (rig.ball) {
      const R = e.ballR;
      rig.ball.visible = R > 0.15;
      if (rig.ball.visible) {
        rig.ball.position.set(0, R * 0.95, rig.front + R * 0.9);
        rig.ball.scale.setScalar(R);
        e.ballRoll += (e.speed * dt) / Math.max(0.3, R);
        rig.ball.rotation.x = e.ballRoll;
      }
      if (rig.ballMat) rig.ballMat.emissiveIntensity = 0.05 + (e.state === 'slamWind' ? e.windup * 1.8 * (0.7 + 0.3 * Math.sin(t * 30)) : 0);
    } else if (rig.tank) {
      const loaded = e.carry > 0.05;
      rig.tank.scale.setScalar(loaded ? Math.min(0.33, 0.1 + Math.cbrt(e.carry) * 0.11) : 0.05);
      if (rig.ballMat) rig.ballMat.emissiveIntensity = loaded ? 0.6 + 0.4 * Math.sin(t * 6) : 0.1;
    }

    // minion HP bar
    if (rig.bar) {
      rig.barShow = e.hp < e.maxHp && !e.husk;
      if (rig.barShow) {
        rig.barPos.set(p.x, e.groundY + rig.height + (e.type === 'thief' ? 0.95 : 0.5), p.z);
        rig.barFill = e.hp / e.maxHp;
      }
    }

    // exhaust puffs (thicker + darker while revving), steam when overheated / dizzy
    const fx = this.ctx.fx;
    e.puffT -= dt * (1 + e.windup * 5 + Math.abs(e.speed) * 0.08);
    if (e.puffT <= 0 && fx) {
      e.puffT = e.isBoss ? 0.32 : 0.55;
      const st = rig.stacks;
      const ch = Math.cos(e.heading);
      const sh = Math.sin(e.heading);
      const rev = e.windup > 0.25;
      for (let i = 0; i < st.length; i += 3) {
        const lx = st[i];
        const lz = st[i + 2];
        _v.set(p.x + lx * ch + lz * sh, e.groundY + st[i + 1], p.z - lx * sh + lz * ch);
        fx.burst(_v, { color: rev ? 0x2a2a30 : 0x70747c, count: rev ? 3 : 1, speed: rev ? 2 : 1, size: (e.isBoss ? 0.45 : 0.2) * (rev ? 1.4 : 1), gravity: -2.5, life: 0.9 });
      }
      if (e.vuln === Vuln.Overheat || e.vuln === Vuln.Exposed) {
        _v.set(p.x, e.groundY + rig.height * 0.9, p.z);
        fx.burst(_v, HOT_STEAM_BURST);
      }
    }
    if (dizzy && e.sparkT <= 0) {
      e.sparkT = 0.2;
      this.sparks(e, 0xffd24a, 3);
    }
  }


  /* ------------------------------------------------------------------ motion pass (docs/motion-pass.md 2-4) */

  /** The visual side of a hit of `dmg` pushing the bot along (px, pz) (unit, away from the attacker; 0, 0 = no
   *  direction): the body kick (enemies' HitReact spring, mass-scaled), metal sparks at the hit point, white impact
   *  frames on smashes and the 'impact' event (the camera can read the tier). Remembers the hit for a wreck launch.
   *  Gameplay never reads any of it. */
  private react(e: Bot, dmg: number, px: number, pz: number, src: KillSource, deflect: boolean, opts?: DamageOpts): void {
    if (e.fixed || e.type === 'whiteout') return;
    const kill = e.hp <= 0 && e.type !== 'chairman';
    const tier = impactTier({ damage: dmg, maxHp: e.maxHp, mass: e.mass, isBoss: e.isBoss, kill, source: src, ult: !!opts?.ult, direct: !!opts?.direct, deflect });
    let dx = px;
    let dz = pz;
    if (dx === 0 && dz === 0) {
      // no attacker position: knocked back from the front
      dx = -Math.sin(e.heading);
      dz = -Math.cos(e.heading);
    }
    e.hitDirX = dx;
    e.hitDirZ = dz;
    e.hitTier = tier;
    e.hitAt = this.time;
    // body-local push: local +z is world (sin h, cos h), local +x is (cos h, -sin h)
    const h = e.heading + e.spinVis;
    const ch = Math.cos(h);
    const sh = Math.sin(h);
    e.react.kick(dx * ch - dz * sh, dx * sh + dz * ch, reactStrength(dmg, e.mass) * (deflect ? 0.5 : 1), tier, bodyKickScale(settings));
    const fx = this.ctx.fx;
    const r = e.radius * 0.9;
    _v.set(e.position.x - dx * r, e.groundY + e.rig.height * (e.isBoss ? 0.35 : 0.45), e.position.z - dz * r);
    if (fx && (tier > TIER_TAP || e.hitSparkT <= 0)) {
      e.hitSparkT = TAP_SPARK_GAP;
      // on the face toward the attacker, flying back at it and up (hot white cooling to orange)
      _hd.set(-dx, 0.55, -dz);
      // bigger bots throw more (a boss hit is a shower)
      HIT_SPARKS.count = Math.round(SPARK_COUNT[tier] * (0.8 + e.radius * 0.25));
      HIT_SPARKS.speed = SPARK_SPEED[tier];
      fx.sparks(_v, _hd, HIT_SPARKS);
      // smash: a short directional streak along the push
      if (tier >= TIER_SMASH) fx.sparks(_v, _hd.set(dx, 0.12, dz), SMASH_STREAK);
    }
    const frames = impactFrames(tier, settings);
    if (frames > 0) e.white.trigger(frames);
    const ev = IMPACT_EVENT;
    ev.tier = tier;
    ev.x = _v.x;
    ev.y = _v.y;
    ev.z = _v.z;
    ev.dirX = dx;
    ev.dirZ = dz;
    ev.kill = kill;
    ev.boss = e.isBoss;
    ev.mine = true;
    this.ctx.events.emit('impact', ev);
  }

  /** A killed bot's rig becomes a tumbling wreck: launched along the killing hit (or its knockback, or a small pop). */
  private toWreck(e: Bot): void {
    e.endAtk();
    this.clearTele(e);
    if (e.rig.barShow) {
      e.rig.barShow = false;
      this.syncBars();
    }
    let dx = e.hitDirX;
    let dz = e.hitDirZ;
    let tier = e.hitTier;
    if (this.time - e.hitAt > HIT_MEMORY || (dx === 0 && dz === 0)) {
      const kl = Math.hypot(e.kvx, e.kvz);
      if (kl > 1) {
        dx = e.kvx / kl;
        dz = e.kvz / kl;
        tier = TIER_HIT;
      } else {
        const a = Math.random() * Math.PI * 2;
        dx = Math.sin(a);
        dz = Math.cos(a);
        tier = TIER_TAP;
      }
    }
    this.wrecks.start(e, dx, dz, tier, e.entering || !this.inside(e));
  }

  /** The kill moment of a tumbling wreck (the big burst comes when the wreck is done): sparks, a puff, the sound. */
  private killPop(e: Bot): void {
    const fx = this.ctx.fx;
    const big = e.isBoss ? 2.2 : 1;
    _v.set(e.position.x, e.groundY + e.rig.height * 0.5, e.position.z);
    fx.burst(_v, { color: 0xffa23a, count: Math.round(12 * big), speed: 10 * Math.sqrt(big), size: 0.1, gravity: 16, life: 0.45 });
    fx.burst(_v, { color: 0xffffff, count: Math.round(10 * big), speed: 5 * Math.sqrt(big), size: 0.26 * big, gravity: 12, life: 0.8 });
    fx.burst(_v, { color: 0x3a3a40, count: Math.round(5 * big), speed: 2.5, size: 0.35 * big, gravity: -3, life: 1 });
    if (e.isBoss) {
      fx.shake(0.7);
      this.sfx('explosion', 0.8, 0.9, 0);
      this.sfx('bossDefeated', 1, 1, 0);
    } else {
      fx.shake(clamp(0.06 + e.radius * 0.06, 0.08, 0.25));
      this.sfx('kill', 0.9, 1.15 - e.radius * 0.15, 0.03);
    }
  }

  /** The wreck explosion: debris chunks, colour / snow / spark bursts, fireball, scorch, smoulder, shake and impact
   *  light, centred at (x, cy, z) over ground `gy`. `atKill`: the instant kill (old sounds); else a wreck bursting. */
  private explode(e: Bot, x: number, cy: number, z: number, gy: number, vx: number, vz: number, atKill: boolean): void {
    const ctx = this.ctx;
    const fx = ctx.fx;
    const def = e.def;
    const h = e.rig.height;
    this.spawnDebris(e, x, z, gy, vx, vz);
    _v.set(x, cy, z);
    const big = e.isBoss ? 2.2 : 1;
    fx.burst(_v, { color: def.color, count: Math.round(18 * big + e.radius * 6), speed: 8 * Math.sqrt(big), size: 0.16 * big, gravity: 18, life: 0.9 });
    fx.burst(_v, { color: 0xffffff, count: Math.round(22 * big), speed: 6 * Math.sqrt(big), size: 0.3 * big, gravity: 12, life: 1.0 });
    fx.burst(_v, { color: 0xffa23a, count: Math.round(14 * big), speed: 10 * Math.sqrt(big), size: 0.1, gravity: 16, life: 0.45 });
    fx.burst(_v, { color: 0x3a3a40, count: Math.round(8 * big), speed: 3, size: 0.4 * big, gravity: -3, life: 1.2 });
    fx.fireball(_v, (0.6 + e.radius * 0.4) * big);
    _v.y = gy + 0.1;
    fx.ring(_v, e.radius * 2.5, 0xffd27a);
    fx.scorch(_v, (1.2 + e.radius * 1.1) * big);
    fx.smolder(_v, { scale: (0.6 + e.radius * 0.35) * big, seconds: e.isBoss ? 3 : 2.5 });
    if (e.isBoss) {
      fx.ring(_v, e.radius * 4.5, def.color);
      _v.y = gy + h * 0.8;
      fx.burst(_v, { color: def.accent, count: 50, speed: 14, size: 0.2, gravity: 14, life: 1.3 });
      fx.burst(_v, { color: 0xffe14a, count: 40, speed: 9, size: 0.14, gravity: 6, life: 1.4 });
      fx.shake(1.4);
      ctx.impact.hit('bossKill', _v, 1, { stop: false });
      this.sfx('explosion', 1, 0.8, 0);
      if (atKill) this.sfx('bossDefeated', 1, 1, 0);
    } else {
      fx.shake(clamp(0.12 + e.radius * 0.12, 0.15, 0.45));
      ctx.impact.hit('wreck', _v.set(x, cy, z), 0.6 + e.radius * 0.3, atKill ? undefined : { stop: false });
      if (atKill) this.sfx('kill', 0.9, 1.15 - e.radius * 0.15, 0.03);
      else this.sfx('explosion', 0.45, 1.25 - e.radius * 0.15, 0.05);
    }
  }

  /** A wreck is done (enemies/wrecks.ts): burst it (or fizzle it out in lava), then drop and dispose the rig. */
  private wreckDone(e: Bot, x: number, y: number, z: number, vx: number, vz: number, gy: number, sunk: boolean, silent: boolean): void {
    this.ctx.scene.remove(e.rig.root);
    disposeRig(e.rig);
    if (silent) return;
    const fx = this.ctx.fx;
    if (sunk) {
      _v.set(x, gy + 0.3, z);
      fx.burst(_v, { color: 0xff6a10, count: 14, speed: 6, size: 0.12, gravity: 14, life: 0.5 });
      fx.burst(_v, { color: 0x2a2a30, count: 6, speed: 2, size: 0.5, gravity: -3, life: 1.4 });
      fx.fireball(_v, 0.5 + e.radius * 0.3);
      this.sfx('burst', 0.7, 0.6, 0.05);
      return;
    }
    this.explode(e, x, y, z, gy, vx, vz, false);
  }

  /** What a wreck bounces on: the deck / terrain surface under (x, z) for a point at height y, plus the snow ride on
   *  the ground layer (where bots and debris rest). */
  private wreckGround(x: number, z: number, y: number): number {
    const t = this.ctx.terrain;
    let h = 0;
    let deck = -1;
    if (t && t.active) {
      h = t.decks.length ? t.heightAt(x, z, y) : t.ground(x, z);
      deck = t.decks.length ? t.heightDeck : -1;
    }
    return deck >= 0 ? h : h + snowRide(this.depthFn(x, z));
  }

  /** Live tumbling wrecks (probes / debug). */
  get wreckCount(): number {
    return this.wrecks.live;
  }

  /* ------------------------------------------------------------------ debris */

  /** Debris chunks of `e` round (x, z), ground `gy`, carrying a share of its velocity (vx, vz). */
  private spawnDebris(e: Bot, x: number, z: number, gy: number, vx: number, vz: number): void {
    const mats = debrisMaterials(e.type, e.echo);
    const n = e.isBoss ? 24 : 6 + Math.round(e.radius * 3);
    const h = e.rig.height;
    const pow = e.isBoss ? 1.6 : 1;
    for (let i = 0; i < n; i++) {
      const d = this.acquireDebris();
      if (!d) break;
      d.geo = debrisGeometry(i);
      d.mat = mats[i % mats.length];
      d.batch = this.debrisBatch(d.geo, d.mat);
      const s = e.radius * (0.16 + Math.random() * 0.22);
      d.sx = s * (0.6 + Math.random());
      d.sy = s * (0.4 + Math.random() * 0.6);
      d.sz = s * (0.6 + Math.random());
      d.obj.scale.set(d.sx, d.sy, d.sz);
      const a = Math.random() * Math.PI * 2;
      const rr = Math.random() * e.radius * 0.8;
      d.obj.position.set(x + Math.sin(a) * rr, gy + 0.3 + Math.random() * h * 0.7, z + Math.cos(a) * rr);
      const sp = (3 + Math.random() * 6) * pow;
      d.vx = Math.sin(a) * sp + vx * 0.3;
      d.vz = Math.cos(a) * sp + vz * 0.3;
      d.vy = (5 + Math.random() * 7) * pow;
      d.rx = (Math.random() - 0.5) * 14;
      d.ry = (Math.random() - 0.5) * 14;
      d.rz = (Math.random() - 0.5) * 14;
      d.life = 1.6 + Math.random() * 1.4;
      d.smoke = (i & 1) === 0;
      d.active = true;
    }
    this.syncDebris();
  }

  private acquireDebris(): Debris | null {
    for (const d of this.debris) if (!d.active) return d;
    if (this.debris.length >= MAX_DEBRIS) return null;
    const d: Debris = { obj: new THREE.Object3D(), geo: debrisGeometry(0), mat: debrisMaterials('scrapper')[0], batch: null, vx: 0, vy: 0, vz: 0, rx: 0, ry: 0, rz: 0, life: 0, sx: 1, sy: 1, sz: 1, smoke: false, active: false };
    this.debris.push(d);
    return d;
  }

  private updateDebris(dt: number): void {
    for (const d of this.debris) {
      if (!d.active) continue;
      const m = d.obj;
      d.life -= dt;
      if (d.life <= 0) {
        d.active = false;
        continue;
      }
      d.vy -= 22 * dt;
      const y0 = m.position.y - d.sy * 0.5;
      m.position.x += d.vx * dt;
      m.position.y += d.vy * dt;
      m.position.z += d.vz * dt;
      const t = this.ctx.terrain;
      let g: number;
      if (t.decks.length) {
        // Decks: chunks land on the deck under them (queried from before the move); snow only on the ground.
        t.surfaceAt(m.position.x, m.position.z, y0, this.debrisSurf);
        g = this.debrisSurf.y + (this.debrisSurf.deck < 0 ? snowRide(this.depthFn(m.position.x, m.position.z)) : 0) + d.sy * 0.5;
      } else g = (t.active ? t.ground(m.position.x, m.position.z) : 0) + snowRide(this.depthFn(m.position.x, m.position.z)) + d.sy * 0.5;
      if (m.position.y < g) {
        m.position.y = g;
        if (d.vy < 0) d.vy *= -0.32;
        d.vx *= 0.55;
        d.vz *= 0.55;
        d.rx *= 0.6;
        d.ry *= 0.6;
        d.rz *= 0.6;
      }
      m.rotation.x += d.rx * dt;
      m.rotation.y += d.ry * dt;
      m.rotation.z += d.rz * dt;
      // Burning chunks trail smoke while they fly.
      if (d.smoke && d.life > 0.9 && Math.random() < dt * 9) {
        this.ctx.fx.smoke(m.position, { count: 1, color: 0x2a2a2e, size: 0.22 + d.sx * 0.3, grow: 3, life: 0.9, speed: 0.3, up: 0.4, rise: 0.8, drag: 1.5, spread: 0, opacity: 0.55 });
      }
      if (d.life < 0.5) {
        const k = d.life / 0.5;
        m.scale.set(d.sx * k, d.sy * k, d.sz * k);
      }
    }
    this.syncDebris();
  }

  /** Warm-up set (render/warmup.ts): off-scene stand-ins for the debris batches the first kill creates, one
   *  InstancedMesh per debris material kind (configured like debrisBatch), never added to the scene. */
  warmSet(): THREE.Object3D[] {
    const debris = debrisWarmMaterials().map((m, i) => {
      const b = new THREE.InstancedMesh(debrisGeometry(i), m, 1);
      b.castShadow = true;
      b.count = 0;
      return b;
    });
    // + PROTOCOL C's echo hologram (plain + instanced variants: hologram.ts) and THE CHAIRMAN's rig (its own canvas
    // textures and materials; a spare instance that is never added to the scene)
    const chair: THREE.Object3D[] = [];
    createRig('chairman').root.traverse((o) => {
      if ((o as THREE.Mesh).isMesh) chair.push(o);
    });
    // + THE WHITEOUT's Storm Heart (its crystal / plinth materials)
    createRig('stormheart').root.traverse((o) => {
      if ((o as THREE.Mesh).isMesh) chair.push(o);
    });
    // + the white impact frames' material (plain and instanced: fx/impactFrames.ts)
    return [...debris, ...holoWarmSet(), ...chair, ...impactWhiteWarm()];
  }

  /** Write every active chunk's transform into its batch; empty batches are hidden, the rest get a fresh bounding
   *  sphere so both passes still frustum-cull them. */
  /** The pooled batch for a geometry + material, created (and added to the scene) on first use. */
  private debrisBatch(geo: THREE.BufferGeometry, mat: THREE.Material): THREE.InstancedMesh {
    const key = geo.uuid + mat.uuid;
    let b = this.debrisBatches.get(key);
    if (!b) {
      b = new THREE.InstancedMesh(geo, mat, MAX_DEBRIS);
      b.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      b.castShadow = true;
      b.count = 0;
      b.visible = false;
      this.ctx.scene.add(b);
      this.debrisBatches.set(key, b);
      this.debrisBatchList.push(b);
    }
    return b;
  }

  private syncDebris(): void {
    const batches = this.debrisBatchList;
    for (let i = 0; i < batches.length; i++) batches[i].count = 0;
    const cam = this.ctx.camera?.position;
    const debris = this.debris;
    for (let i = 0; i < debris.length; i++) {
      const d = debris[i];
      if (!d.active) continue;
      const b = d.batch!;
      d.obj.updateMatrix();
      // A wreck piece flung past the camera (black tyres, treads) would cover the screen: shrink it to nothing
      // within DEBRIS_CAM_CLEAR m of the lens.
      const cd = cam ? d.obj.position.distanceTo(cam) : Infinity;
      if (cd < DEBRIS_CAM_CLEAR) {
        _dm.copy(d.obj.matrix).scale(_dv.setScalar(Math.max(1e-3, (cd - 0.5) / (DEBRIS_CAM_CLEAR - 0.5))));
        b.setMatrixAt(b.count++, _dm);
      } else b.setMatrixAt(b.count++, d.obj.matrix);
    }
    for (let i = 0; i < batches.length; i++) {
      const b = batches[i];
      b.visible = b.count > 0;
      if (!b.visible) continue;
      b.instanceMatrix.needsUpdate = true;
      b.computeBoundingSphere();
    }
  }
}
