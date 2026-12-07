import * as THREE from 'three';
import type { EnemyHandle, PlowAPI } from '../../core/types';
import { Focus, Kit, type AbilityDesc, type VehicleKit, Reach, _p, _q, castOrigin, waveFloor, type CastOrigin } from './shared';
import { ultBlast, type UltScript } from './ultimates';
import { StormCloud } from '../../fx/stormCloud';
import { currentPreset, settings } from '../../core/settings';
import { VoltFx } from '../../fx/voltFx';

/* Constant FX options for per-frame / per-hit paths (hoisted so they are not rebuilt per call; never mutated). */
const PRIMARY_SPARKS = { color: 0x9fe8ff, count: 4, speed: 5, size: 0.06, length: 0.04, gravity: 10, life: 0.25 };
const PRIMARY_BURST = { color: 0x9fe8ff, count: 4, speed: 5, size: 0.08, gravity: 8, life: 0.25 };
const PRIMARY_SPARKS_2 = { color: 0xdff6ff, count: 14, speed: 7, size: 0.07, length: 0.06, gravity: 4, life: 0.4 };
const STATIC_PULSE_BURST = { color: 0xbff0ff, count: 6, speed: 6, size: 0.1, gravity: 8, life: 0.3 };
const CHAIN_LIGHTNING_BURST = { color: 0x9fe8ff, count: 8, speed: 6, size: 0.08, gravity: 10, life: 0.3 };
const UPDATE_STORM_BURST = { color: 0xbff0ff, count: 18, speed: 9, size: 0.1, gravity: 10, life: 0.4 };
/** Painted outline under VOLT-9's main bolts (Lightning `sheath`): electric blue, so they read on sunlit snow. */
const SHEATH = 0x2a4fe6;
/** ARC LANCE bite: a spark spray kicked back off the bot toward the rover (and up), blue-white. */
const ARC_SPRAY = { color: 0xcff4ff, count: 9, speed: 10, size: 0.07, length: 0.09, gravity: 9, life: 0.32, spread: 0.6 };
/** ARC LANCE: a scorch under the locked bot at most once per this many seconds (the decal pool is small and shared). */
const ARC_SCORCH_GAP = 0.9;
/** THUNDERCLAP visuals: branching ground arcs (main + fork, LOW quality: fewer), their bolt options, the sparks. */
const CLAP_ARCS = 9;
const CLAP_ARC = { life: 0.34, width: 0.34, jag: 1.1, color: 0x8fd8ff, sheath: SHEATH };
const CLAP_FORK = { life: 0.28, width: 0.2, jag: 0.7, color: 0x6fb8ff, sheath: SHEATH };
const CLAP_SKY = { life: 0.35, width: 0.7, jag: 2.2, color: 0x9fe8ff };
const CLAP_SPARKS = { color: 0x9fe8ff, count: 28, speed: 16, size: 0.08, length: 0.06, gravity: 8, life: 0.5 };
/** STATIC FIELD: the bolt from the coil tower to each bot it shocks. */
const STATIC_BOLT = { life: 0.24, width: 0.24, jag: 1.2, color: 0xa8e8ff, sheath: SHEATH };
/** STATIC FIELD visuals: arcs leaping between bots inside the field on a pulse (cap; only the first FIELD_LEAP_SCAN
 *  bots in it are paired, which bounds the work in a big crowd), and crackle along the fence. */
const FIELD_LEAPS = 6;
const FIELD_LEAP_SCAN = 16;
const FIELD_LEAP = { life: 0.22, width: 0.24, jag: 0.7, color: 0xbff0ff, sheath: SHEATH };
const FIELD_CRACKLE = { life: 0.12, width: 0.16, jag: 0.45, color: 0x8fd8ff, sheath: SHEATH };

/** Knockback scratch for per-tick damage (Enemies.damage reads it immediately and never keeps it). */
const _kb = new THREE.Vector3();

/** TESLA ROVER: height of the coil tower's top orb above the plow's floor (arc origin; vehicles/volt.ts). */
const TOWER_Y = 3.15;
/** ARC LANCE (SPACE, hold): tick, damage per tick (x damage mult) on the locked bot, chain hops / share / reach,
 *  aim cone (cos of the half angle off the nose) and reach (+ Mega Hopper: ball radius above the 1.2 m base). */
const ARC_TICK = 0.15;
// By request, VOLT-9's buff is mainly primary damage: the Arc Lance went 2.1 -> 2.7 (+29%) while Static Field went
// back to 14. VOLT trailed on Plaza / Omega Works and Hard, with boss rounds near 30 s; at 2.7 it clears in the pack
// (behind ARSENAL, still the top damage dealer) with ~19.5 s Hard bosses. 2.9 put it ahead of everyone on Hard Plaza.
export const ARC_DAMAGE = 2.7;
// Design from the user: the ARC LANCE is the chain weapon — it chains a ton and can paralyse.
const ARC_HOPS = 6;
const ARC_CHAIN_FRAC = 0.6;
/** Each hop past the first keeps this share of the hop before it (a long chain thins out but still bites). */
const ARC_HOP_DECAY = 0.9;
const ARC_CHAIN_R = 8;
/** GROUNDED ARC: when the locked bot is a boss, or has nothing within ARC_CHAIN_R to chain to (a straggler), the arc
 *  grounds into it: ARC_SOLO x damage, facing only half its flat armour (the chain weapon was weakest on lone,
 *  armoured targets; bosses always have adds around them, so they ground regardless and the chain still runs on). */
export const ARC_SOLO = 1.75;
/** On a boss the grounded arc hits harder still: ARC_BOSS x (instead of ARC_SOLO). VOLT-9's boss fights ran about
 *  twice as long as the other plows' (replicate Plaza / Omega Works runs): its sustained single-target damage was
 *  the lowest and its Thunderclap costs HP, so the lance has to carry the boss fight. */
export const ARC_BOSS = 2.6;
/** PARALYSIS: every arc hit (any hop) has PARA_CHANCE to lock the bot up for PARA_SECONDS (a stun); a paralysed bot
 *  can't be paralysed again for PARA_IMMUNE s after it wears off. */
const PARA_CHANCE = 0.07;
const PARA_SECONDS = 1.2;
const PARA_IMMUNE = 2.5;
/** Paralysed bots shown crackling at once (oldest dropped past this). */
const PARA_FX_MAX = 6;
/** GROUNDED pop text: at most once per this many seconds while the arc stays grounded. */
const GROUNDED_POP_GAP = 1.6;
const ARC_CONE = 0.5;
/** ARC LANCE reach (role rework: VOLT-9 is the true ranged pilot): 14 m base, + 2.5 m per metre of Mega Hopper ball
 *  radius above 1.2 m (~20 m late). Was 9 m. Measured centre to centre (plus the target's radius, Reach.Body). */
export const arcRange = (ballR: number) => 14 + 2.5 * Math.max(0, ballR - 1.2);
/** CLOSE-RANGE PENALTY: an arc hit on a target whose gap to the rover is under ARC_CLOSE_NEAR m deals ARC_CLOSE_MULT x
 *  (a human in the Duel) or ARC_CLOSE_MULT_BOT x (bots), ramping linearly back to x1 at ARC_CLOSE_FAR m. The gap is
 *  centre to centre minus both radii (rover hull 1.6 m + target radius), i.e. bumper to bumper. VOLT-9 is the true
 *  ranged pilot: a diver who reaches it has done the hard part, and a VOLT that lets bots swarm it loses damage, so it
 *  has to keep moving (by request: "force moving so that it doesn't get swarmed"). */
export const ARC_CLOSE_NEAR = 3;
export const ARC_CLOSE_FAR = 5;
export const ARC_CLOSE_MULT = 0.6;
export const ARC_CLOSE_MULT_BOT = 0.7;
export const arcCloseMult = (gap: number, near = ARC_CLOSE_MULT) =>
  gap <= ARC_CLOSE_NEAR ? near : gap >= ARC_CLOSE_FAR ? 1 : near + ((1 - near) * (gap - ARC_CLOSE_NEAR)) / (ARC_CLOSE_FAR - ARC_CLOSE_NEAR);
/** Sideways jitter of the tower bolt: ARC_JAG up to ARC_JAG_NEAR m, growing ARC_JAG_PER_M per metre past it (capped at
 *  ARC_JAG_MAX), so a 14-20 m bolt still crackles instead of reading as a straight line. */
const ARC_JAG = 1.0;
const ARC_JAG_NEAR = 9;
const ARC_JAG_PER_M = 0.07;
const ARC_JAG_MAX = 1.8;
const arcJag = (d: number) => Math.min(ARC_JAG_MAX, ARC_JAG + ARC_JAG_PER_M * Math.max(0, d - ARC_JAG_NEAR));
/** STATIC FIELD (E): a lingering electrified field that rides with the rover for STATIC_SECONDS, pulsing every
 *  STATIC_PULSE s: each pulse deals STATIC_DAMAGE (x damage mult) and stuns for STATIC_STUN to everything inside the
 *  radius (+ Tesla Field reach above its 4.5 m base). The first pulse is a bigger burst (STATIC_FIRST x). */
// Design from the user: Static Field stays a lingering, pulsing stun field; balance it through STATIC_DAMAGE / stun
// numbers, not by turning it back into a single ring.
export const STATIC_DAMAGE = 14;
/** STATIC FIELD leans only lightly on the coil (coilBoost to this power): an area stun, kept flat late. */
const STATIC_COIL_EXP = 0.2;
const STATIC_STUN = 0.7;
const STATIC_SECONDS = 2.5;
const STATIC_PULSE = 0.5;
const STATIC_FIRST = 1.6;
export const staticRadius = (fieldR: number) => 6.5 + Math.max(0, fieldR - 4.5);
/** Thunderclap upgrades overcharge the whole coil: ARC LANCE and STATIC FIELD grow with the clap's base damage. */
const coilBoost = (clapDamage: number) => Math.max(1, clapDamage / 36);
/** ARC LANCE leans harder on the coil than the field does: coilBoost to this power (balance: single-target DPS late). */
const ARC_COIL_EXP = 1.15;
/** Rover hull radius (Plow.radius) for the close-range gap when the bound plow doesn't say. */
const HULL_R = 1.6;
const _f = new THREE.Vector3();
const _r = new THREE.Vector3();

/** SUPERCELL (VOLT-9): SUPERCELL_WAVES waves of sky strikes on every bot within SUPERCELL_RADIUS, SUPERCELL_GAP s
 *  apart, each SUPERCELL_MULT x clap damage + a long shock. No Overload backlash. */
const SUPERCELL_RADIUS = 18;
const SUPERCELL_WAVES = 3;
const SUPERCELL_GAP = 0.5;
const SUPERCELL_MULT = 2.85;
/** SUPERCELL also leans a little on the coil (coilBoost to this power) so late ults keep pace with the others. */
const SUPERCELL_COIL_EXP = 0.12;
/** SUPERCELL visuals (no damage): the storm cloud's life (s), the window its constant cosmetic strikes fall in, and
 *  the gap between them (s, random in [min, min + spread]; LOW quality: double). */
const SC_CLOUD_SECONDS = 3.3;
const SC_STRIKES_UNTIL = 2.7;
const SC_STRIKE_GAP = 0.04;
const SC_STRIKE_SPREAD = 0.05;
const SC_BOLT = { life: 0.5, width: 0.5, jag: 1.8, color: 0xa8e8ff };
const SC_BOLT_2 = { life: 0.45, width: 0.42, jag: 1.6, color: 0xd2f4ff };
const SC_INNER = { life: 0.22, width: 0.32, jag: 1.4, color: 0xc8ecff };
const SC_FORK = { life: 0.35, width: 0.2, jag: 0.9, color: 0x7fd0ff };
/** Cosmetic strikes keep this far (m, ground distance) from the viewing camera, so no bolt fills the screen. */
const SC_CAM_CLEAR = 9;
const SC_SPARKS = { color: 0x9fe8ff, count: 8, speed: 9, size: 0.07, length: 0.05, gravity: 8, life: 0.4 };
/** Share of strikes (cosmetic and wave) that leave a light scorch decal. */
const SC_SCORCH_CHANCE = 0.12;
/** A strike's ground glow pool (additive, flat, short) and a lingering blue haze over it. */
const SC_POOL = { count: 1, color: 0x8fdcff, additive: 1, size: 1.4, grow: 1.9, life: 0.45, speed: 0, up: 0, rise: 0, drag: 0, spread: 0, opacity: 0.95 };
const SC_HAZE = { count: 2, color: 0x6fb8ff, additive: 0.6, size: 0.9, grow: 2.4, life: 0.8, speed: 1.5, up: 1.4, rise: 0.8, drag: 1.5, spread: 0.6, opacity: 0.5 };
/** Thunderclap storm: duration, extra sky strikes (each = share of clap damage), field dps share. */
const STORM_SECONDS = 2.5;
const STORM_STRIKES = 6;
const STORM_STRIKE_FRAC = 0.4;
const STORM_FIELD_FRAC = 0.25;
/** Thunderclap backlash: a flat shock to the pilot, squared by Overload heat. Each clap adds 1 heat, which bleeds
 *  off at 1 per CLAP_HEAT_DECAY seconds, so a clap every ~3s costs CLAP_BACKLASH but chain-spamming (Overclock at
 *  0 cooldown) escalates fast: 6 → 15 → 29 → 47 → 69 → 96 at one clap per second. */
const CLAP_BACKLASH = 6;
const CLAP_HEAT_DECAY = 2.5;

/** VOLT-9: Thunderclap + storm + Overload, Tesla Field, Chain Lightning, Battery Shield and the SUPERCELL. */
export class VoltKit extends Kit implements UltScript, VehicleKit {

  /* ---- TESLA ROVER: SPACE ARC LANCE (hold) and E STATIC FIELD (VehicleKit, see ./shared.ts) ---- */
  readonly primaryDesc: AbilityDesc = { icon: '⚡', label: 'ARC', hint: 'hold for ARC LANCE' };
  readonly secondaryDesc: AbilityDesc = { icon: '💫', label: 'FIELD', hint: 'STATIC FIELD' };
  /** ARC LANCE: tick timer, the locked bot (kept while it stays in reach), and scratch for the chain hops. */
  private arcT = 0;
  private arcN = 0;
  private arcLock: EnemyHandle | null = null;
  private arcBuf: EnemyHandle[] = [];
  private arcHit = new Set<number>();
  /** PARALYSIS: bot id -> ctx.time it can be paralysed again. */
  private paraReady = new Map<number, number>();
  /** PARALYSIS readability: bots crackling with a blue-white outline until ctx.time `until`. */
  private paraFx: { e: EnemyHandle; until: number; t: number }[] = [];
  /** GROUNDED cue: was the last arc tick grounded (into a boss or a lone bot), the bot it grounded into, and when
   *  the last pop text showed. */
  private groundedOn = false;
  private groundedTgt: EnemyHandle | null = null;
  private groundedPopAt = -999;
  /** Is the lance firing this frame (HUD / tests). */
  arcOn = false;
  /** ctx.time of the lance's last scorch decal. */
  private arcScorchAt = -999;
  /** Dedicated meshes (plasma dome, field fence, impact glows): built on first use (prewarm builds them at load). */
  private vfx: VoltFx | null = null;
  private get vis(): VoltFx {
    return (this.vfx ??= new VoltFx(this.ctx.scene));
  }

  /** SPACE (hold): every ARC_TICK s an arc from the coil tower locks onto the nearest bot ahead (within ARC_CONE of
   *  the nose, ARC_RANGE + Mega Hopper reach) and chains on to ARC_HOPS (+ Chain Lightning arcs) more nearby. */
  primary(dt: number, held: boolean, _pressed: boolean): void {
    this.arcT -= dt;
    this.arcOn = held;
    if (this.b.plow) this.b.plow.voltArc = held && !this.b.plow.dead; // tower FX (vehicles/volt.ts)
    if (!held) {
      this.arcLock = null;
      this.groundedOn = false;
      return;
    }
    if (this.arcT > 0) return;
    // Overclock speeds the arc up like every other ability.
    const tick = (ARC_TICK * Math.max(0.4, this.b.stats.cooldownMult || 1)) / (this.b.stats.arcRate || 1);
    this.arcT += tick;
    if (this.arcT < 0) this.arcT = 0;
    const plow = this.b.plow;
    if (!plow || plow.dead) return;
    const ctx = this.ctx;
    const st = this.b.stats;
    const px = plow.position.x;
    const pz = plow.position.z;
    plow.getForward(_f);
    const range = arcRange(st.maxBallRadius);
    const top = (plow.surfaceY || 0) + TOWER_Y;
    _p.set(px - _f.x * 0.3, top, pz - _f.z * 0.3);
    // Lock: keep the last bot while it stays alive, in reach and in a slightly wider cone; else the nearest ahead.
    const near = this.collect(px, pz, range, Reach.Body);
    let tgt: EnemyHandle | null = null;
    let bd = Infinity;
    for (let i = 0; i < near.length; i++) {
      const e = near[i];
      if (!e.alive) continue;
      const dx = e.position.x - px;
      const dz = e.position.z - pz;
      const d = Math.hypot(dx, dz) || 1e-3;
      const cos = (dx * _f.x + dz * _f.z) / d;
      if (e === this.arcLock && cos > ARC_CONE - 0.25) {
        tgt = e;
        break;
      }
      if (cos > ARC_CONE && d < bd) {
        bd = d;
        tgt = e;
      }
    }
    this.clearTargets();
    this.arcLock = tgt;
    this.arcN++;
    if (!tgt) {
      // Duel guest: nothing is hit locally (the host decides), but the bolt should still strike the opponent's hull
      // when it is in reach and ahead, not fizzle into the snow in front of it (visual only: no damage, no lock).
      const foe = this.guestFoe(px, pz, range);
      if (foe) {
        _q.set(foe.position.x, foe.position.y + foe.radius * 0.9, foe.position.z);
        const jag = arcJag(Math.hypot(foe.position.x - px, foe.position.z - pz));
        this.lightning.bolt(_p, _q, { life: tick * 1.1, width: 0.6, jag, color: 0x9fe8ff, sheath: SHEATH });
        this.lightning.bolt(_p, _q, { life: tick * 0.7, width: 0.26, jag: jag * 1.6, color: 0x3f8cff });
        this.arcBite(foe, px, pz, 1);
        if (this.arcN % 2 === 0) this.b.audio.play('zap', { volume: 0.3, pitch: 1.25 + Math.random() * 0.25 });
        this.groundedOn = false;
        return;
      }
      // Nothing in reach: the arc fizzles into the snow ahead so the weapon still reads.
      const a = (Math.random() - 0.5) * 0.8;
      const r = range * (0.45 + Math.random() * 0.3);
      const fx = Math.sin(a) * _f.z + Math.cos(a) * _f.x;
      const fz = Math.cos(a) * _f.z - Math.sin(a) * _f.x;
      _q.set(px + fx * r, (plow.surfaceY || 0) + 0.1, pz + fz * r);
      this.lightning.bolt(_p, _q, { life: tick * 0.8, width: 0.16, jag: 0.9, color: 0x6fc8ff });
      ctx.fx.sparks(_q, null, PRIMARY_SPARKS);
      if (this.arcN % 3 === 0) this.b.audio.play('zap', { volume: 0.18, pitch: 1.6 + Math.random() * 0.3 });
      this.groundedOn = false;
      return;
    }
    const dmg = ARC_DAMAGE * st.damageMult * coilBoost(st.clapDamage) ** ARC_COIL_EXP * (st.arcBoost || 1) * this.focus(Focus.Primary);
    this.arcHit.clear();
    let src = tgt;
    let hit: EnemyHandle | null = tgt;
    const hops = ARC_HOPS + st.chainCount;
    const frac = ARC_CHAIN_FRAC + st.chainFrac * 0.5;
    // GROUNDED ARC: a boss, or nothing near the target to chain to (bots only: a Duel opponent is always alone).
    let solo = !this.b.pvp;
    const grounded = solo && tgt.isBoss;
    const around = this.b.enemies.query(tgt.position.x, tgt.position.z, ARC_CHAIN_R, this.arcBuf);
    for (let i = 0; i < around.length && solo && !grounded; i++) if (around[i].alive && around[i] !== tgt) solo = false;
    for (let hop = 0; hop <= hops && hit; hop++) {
      this.arcHit.add(hit.id);
      _q.set(hit.position.x, hit.position.y + hit.radius * 0.9, hit.position.z);
      // Bumper-to-bumper gap from the rover to this hit (Duel close-range penalty; bolt jitter on long shots).
      const cd = Math.hypot(hit.position.x - px, hit.position.z - pz);
      if (hop === 0) {
        const jag = arcJag(cd);
        // A cyan glow channel (white-hot core inside), a wilder blue sheath round it; the grounded arc is fatter.
        // (Saturated even when grounded: a white glow ribbon this wide blooms into a blob that hides the bot.)
        this.lightning.bolt(_p, _q, { life: tick * 1.1, width: solo ? (grounded ? 0.9 : 0.78) : 0.6, jag, color: solo ? 0x7fd0ff : 0x9fe8ff, sheath: SHEATH });
        this.lightning.bolt(_p, _q, { life: tick * 0.7, width: solo ? 0.34 : 0.26, jag: jag * 1.6, color: 0x3f8cff });
        this.arcBite(hit, px, pz, solo ? (grounded ? 1.6 : 1.35) : 1);
        if (solo) this.groundCue(hit, tick, grounded);
      } else {
        _r.set(src.position.x, src.position.y + src.radius * 0.9, src.position.z);
        this.lightning.bolt(_r, _q, { life: tick * 1.1, width: 0.32, jag: 0.8, color: 0x9fe8ff, sheath: SHEATH });
        if (hop <= 2) this.vis.impact(_q, this.snowTop(hit.position.x, hit.position.y, hit.position.z, 0), 0.6);
      }
      if (hop > 0) ctx.fx.burst(_q, PRIMARY_BURST);
      const hp0 = hit.hp;
      // PARALYSIS roll (not on a bot still immune from its last one).
      let para = 0;
      if (Math.random() < PARA_CHANCE && ctx.time >= (this.paraReady.get(hit.id) ?? 0)) {
        para = PARA_SECONDS;
        this.paraReady.set(hit.id, ctx.time + PARA_SECONDS + PARA_IMMUNE);
        if (this.paraReady.size > 64) for (const [id, t] of this.paraReady) if (t < ctx.time) this.paraReady.delete(id);
      }
      let share = hop === 0 ? (grounded ? ARC_BOSS : solo ? ARC_SOLO : 1) : frac * ARC_HOP_DECAY ** (hop - 1);
      share *= arcCloseMult(cd - (plow.radius ?? HULL_R) - hit.radius, this.b.pvp ? ARC_CLOSE_MULT : ARC_CLOSE_MULT_BOT);
      const killed = this.b.enemies.damage(hit, dmg * share * this.hitMult(hit), {
        source: 'other',
        weapon: 'arcLance',
        fromX: px,
        fromZ: pz,
        stunSeconds: para || undefined,
        crackArmor: solo || undefined,
      });
      if (para && !killed) {
        this.markParalysed(hit, hit.isBoss ? para * 0.5 : para);
        ctx.fx.floatText(_q, 'PARALYZED', '#bff0ff', 0.85);
        ctx.fx.sparks(_q, null, PRIMARY_SPARKS_2);
        this.lightning.bolt(_q, _r.set(_q.x, _q.y + 2.2, _q.z), { life: 0.3, width: 0.2, jag: 1.4, color: 0xdff6ff });
      }
      const dealt = Math.max(0, hp0 - Math.max(0, hit.hp));
      this.onPlayerHit(dealt, killed, hit, false, true);
      if (dealt > 0 && hop === 0 && this.arcN % 4 === 0) ctx.fx.floatText(_q, `⚡${Math.round(dealt * 4)}`, '#9fe8ff', 0.75);
      // Next hop: the nearest unhit bot within ARC_CHAIN_R of this one.
      src = hit;
      hit = null;
      if (hop === hops) break;
      const next = this.b.enemies.query(src.position.x, src.position.z, ARC_CHAIN_R, this.arcBuf);
      let nd = Infinity;
      for (let i = 0; i < next.length; i++) {
        const e = next[i];
        if (!e.alive || this.arcHit.has(e.id)) continue;
        const d = Math.hypot(e.position.x - src.position.x, e.position.z - src.position.z);
        if (d < nd) {
          nd = d;
          hit = e;
        }
      }
    }
    if (!solo) this.groundedOn = false;
    // A grounded arc buzzes lower and heavier than a chain.
    if (this.arcN % 2 === 0) this.b.audio.play('zap', solo ? { volume: 0.42, pitch: 0.8 + Math.random() * 0.15 } : { volume: 0.3, pitch: 1.25 + Math.random() * 0.25 });
  }

  /** Height for a flat ground visual centred on (x, z) on the floor at `floor`: the top of the snow (or deck) there,
   *  the highest of the centre and 8 points at 0.6 r (a flat band would sink into the deeper snow round a plowed
   *  track). Visual only. */
  private snowTop(x: number, floor: number, z: number, r: number): number {
    let y = this.topAt(x, floor, z);
    if (r > 0)
      for (let i = 0; i < 8; i++) {
        const a = (i / 8) * Math.PI * 2;
        y = Math.max(y, this.topAt(x + Math.sin(a) * r * 0.6, floor, z + Math.cos(a) * r * 0.6));
      }
    return y;
  }

  /** floorTop (shared.ts) for visuals: a snow depth that is not a finite number (a stub) counts as none. */
  private topAt(x: number, floor: number, z: number): number {
    const t = this.ctx.terrain;
    const f = waveFloor(t, floor, x, z);
    if (t && t.active && t.heightDeck >= 0) return f;
    const d = this.b.snow ? this.b.snow.getDepth(x, z) : 0;
    return f + (Number.isFinite(d) ? d : 0);
  }

  /** ARC LANCE bite on hop 0 (`_q` = the hit point; kept): the impact glow, a spark spray kicked back toward the rover
   *  at (px, pz), and now and then a scorch under the bot. `big`: a grounded arc bites bigger. */
  private arcBite(e: EnemyHandle, px: number, pz: number, big: number): void {
    const ctx = this.ctx;
    this.vis.impact(_q, this.snowTop(e.position.x, e.position.y, e.position.z, 0), big);
    const dx = px - e.position.x;
    const dz = pz - e.position.z;
    const d = Math.hypot(dx, dz) || 1;
    _r.set(dx / d, 0.7, dz / d).normalize();
    ctx.fx.sparks(_q, _r, ARC_SPRAY);
    if (ctx.time - this.arcScorchAt >= ARC_SCORCH_GAP) {
      this.arcScorchAt = ctx.time;
      _r.set(e.position.x, e.position.y, e.position.z);
      ctx.fx.scorch(_r, e.radius * 1.1 * big, 0.55);
    }
  }

  /** Duel guest only (pvp, not authoritative): the opponent's hull when it is within `range` and ARC_CONE of the nose,
   *  for the bolt visual (the guest's targets are empty; the host deals the damage). Else null. */
  private guestFoe(px: number, pz: number, range: number): EnemyHandle | null {
    const foe = this.b.pvp && !this.b.authoritative ? this.b.visualFoe : null;
    if (!foe || !foe.alive) return null;
    const dx = foe.position.x - px;
    const dz = foe.position.z - pz;
    const d = Math.hypot(dx, dz) || 1e-3;
    if (d > range + foe.radius) return null;
    return (dx * _f.x + dz * _f.z) / d > ARC_CONE ? foe : null;
  }

  /** GROUNDED ARC cue (hop 0 into a boss or a lone bot, `_q` = the hit point): the arc forks down through the bot into
   *  the floor, and on a fresh ground (or every GROUNDED_POP_GAP s) a GROUNDED pop with a deep zap. */
  private groundCue(e: EnemyHandle, tick: number, boss: boolean): void {
    const ctx = this.ctx;
    const floorY = e.position.y + 0.05;
    for (let i = 0; i < 2; i++) {
      const a = Math.random() * Math.PI * 2;
      const r = e.radius * (0.9 + Math.random() * 0.6);
      _r.set(e.position.x + Math.sin(a) * r, floorY, e.position.z + Math.cos(a) * r);
      this.lightning.bolt(_q, _r, { life: tick * 0.9, width: 0.2, jag: 0.6, color: 0x9fe8ff });
    }
    const fresh = !this.groundedOn || this.groundedTgt !== e;
    this.groundedOn = true;
    this.groundedTgt = e;
    if (!fresh && ctx.time - this.groundedPopAt < GROUNDED_POP_GAP) return;
    this.groundedPopAt = ctx.time;
    _r.set(e.position.x, e.position.y + e.radius * 2 + 1.2, e.position.z);
    ctx.fx.floatText(_r, boss ? 'GROUNDED ×2.6' : 'GROUNDED', '#ffffff', boss ? 1.05 : 0.9);
    _r.set(e.position.x, floorY + 0.06, e.position.z);
    ctx.fx.ring(_r, e.radius * 1.8, 0x9fe8ff);
    ctx.fx.sparks(_r, null, PRIMARY_SPARKS_2);
    if (fresh) {
      this.b.audio.play('zap', { volume: 0.7, pitch: 0.55 });
      this.b.audio.play('thunder', { volume: 0.25, pitch: 1.6 });
    }
  }

  /** PARALYSIS readability: keep `e` crackling for `seconds` (see updateParalysis). */
  private markParalysed(e: EnemyHandle, seconds: number): void {
    const until = this.ctx.time + seconds;
    const cur = this.paraFx.find((p) => p.e === e);
    if (cur) {
      cur.until = Math.max(cur.until, until);
      return;
    }
    if (this.paraFx.length >= PARA_FX_MAX) this.paraFx.shift();
    this.paraFx.push({ e, until, t: 0 });
  }

  /** PARALYSIS readability: a paralysed bot wears a flickering blue-white outline of short arcs round its body (plus
   *  a spark now and then) for as long as the lock lasts, so frozen bots read at a glance. */
  updateParalysis(dt: number): void {
    const list = this.paraFx;
    const now = this.ctx.time;
    for (let i = list.length - 1; i >= 0; i--) {
      const p = list[i];
      const e = p.e;
      if (!e.alive || now >= p.until) {
        list.splice(i, 1);
        continue;
      }
      p.t -= dt;
      if (p.t > 0) continue;
      p.t = 0.06 + Math.random() * 0.04;
      const r = e.radius * 1.05;
      const cy = e.position.y + e.radius * 0.9;
      const a = Math.random() * Math.PI * 2;
      const b = a + 0.8 + Math.random() * 1.4;
      _p.set(e.position.x + Math.sin(a) * r, cy + (Math.random() - 0.3) * r, e.position.z + Math.cos(a) * r);
      _q.set(e.position.x + Math.sin(b) * r, cy + (Math.random() - 0.3) * r, e.position.z + Math.cos(b) * r);
      this.lightning.bolt(_p, _q, { life: 0.09, width: 0.12, jag: 0.35 * r, color: 0xdff6ff });
      if (Math.random() < 0.35) this.ctx.fx.sparks(_q, null, PRIMARY_SPARKS);
    }
  }

  /** E: STATIC FIELD — a shock ring bursts out of the coil tower: damage + a short stun on every bot within
   *  STATIC_RADIUS (+ Tesla Field reach), lightning to each. A puppet replays the visuals. */
  secondary(dt: number, _held: boolean, pressed: boolean): boolean {
    const plow = this.b.plow;
    let fired = false;
    if (pressed && plow && !plow.dead) {
      fired = true;
      this.staticT = STATIC_SECONDS;
      this.staticPulseT = 0;
      this.staticFirst = true;
      this.b.audio.play('zap', { pitch: 0.75 });
      this.b.audio.play('zap', { pitch: 1.3, volume: 0.6 });
      this.shake(0.3);
    }
    if (this.staticT > 0) {
      this.staticT -= dt;
      this.staticPulseT -= dt;
      if (!plow || plow.dead) this.staticT = 0;
      else {
        // The fence rides with the rover at the field's real radius (what the pulses hit).
        const R = staticRadius(this.b.stats.fieldRadius);
        const floor = plow.surfaceY || 0;
        this.vis.field(plow.position.x, this.snowTop(plow.position.x, floor, plow.position.z, R), plow.position.z, R);
        if (this.staticPulseT <= 0) {
          this.staticPulseT += STATIC_PULSE;
          this.vis.fieldPulse(this.staticFirst);
          this.staticPulse(plow.position.x, plow.position.z, floor, this.staticFirst);
          this.staticFirst = false;
        } else if (Math.random() < dt * 20) {
          // Between pulses: arcs crawl along the fence (a short hop round the rim), now and then one off the tower.
          const a = Math.random() * Math.PI * 2;
          const px = plow.position.x;
          const pz = plow.position.z;
          let bx = px + Math.sin(a) * R;
          let bz = pz + Math.cos(a) * R;
          if (Math.random() < 0.25) {
            _p.set(px, floor + TOWER_Y, pz);
            _q.set(bx, waveFloor(this.ctx.terrain, floor, bx, bz) + 0.15, bz);
            this.lightning.bolt(_p, _q, { life: 0.12, width: 0.14, jag: 1.0, color: 0x6fc8ff });
          } else {
            _p.set(bx, waveFloor(this.ctx.terrain, floor, bx, bz) + 0.2 + Math.random() * 0.9, bz);
            const b = a + (Math.random() < 0.5 ? -1 : 1) * (0.35 + Math.random() * 0.4);
            bx = px + Math.sin(b) * R;
            bz = pz + Math.cos(b) * R;
            _q.set(bx, waveFloor(this.ctx.terrain, floor, bx, bz) + 0.15 + Math.random() * 0.6, bz);
            this.lightning.bolt(_p, _q, FIELD_CRACKLE);
          }
        }
      }
    }
    if (plow) plow.voltField = this.staticT > 0 ? 1 : 0; // emitter rods out (vehicles/volt.ts)
    return fired;
  }

  /** Static Field: seconds left, next pulse timer, is the next pulse the opening burst. */
  staticT = 0;
  private staticPulseT = 0;
  private staticFirst = false;

  /** Kit-owned scratch for values that must survive a damage() call: onPlayerHit can run chainLightning (writes the
   *  shared _p / _q), and in a Duel the victim's Combat.hitPlow writes the shared scratch too. */
  private readonly boltFrom = new THREE.Vector3();
  private readonly hitAt = new THREE.Vector3();

  /** One Static Field pulse round the rover: ring + bolts to the edge, damage and a stun to every bot inside. */
  private staticPulse(px: number, pz: number, floor: number, first: boolean): void {
    const ctx = this.ctx;
    const st = this.b.stats;
    const R = staticRadius(st.fieldRadius);
    _q.set(px, floor + 0.12, pz);
    ctx.fx.ring(_q, R, 0x7fdcff);
    if (first) {
      ctx.fx.ring(_q, R * 0.55, 0x4f8cff);
      ctx.fx.sparks(_q, null, { color: 0x9fe8ff, count: 26, speed: 13, size: 0.07, length: 0.05, gravity: 8, life: 0.4 });
    }
    const from = this.boltFrom.set(px, floor + TOWER_Y, pz);
    // (fewer tower-to-rim bolts than before the fence: the fence shows the rim now)
    for (let i = 0; i < (first ? 6 : 3); i++) {
      const a = (i / (first ? 6 : 3)) * Math.PI * 2 + Math.random() * 0.8;
      const bx = px + Math.sin(a) * R;
      const bz = pz + Math.cos(a) * R;
      _q.set(bx, waveFloor(ctx.terrain, floor, bx, bz) + 0.15, bz);
      this.lightning.bolt(from, _q, { life: 0.2, width: 0.2, jag: 1.0, color: 0x6fc8ff });
    }
    if (!first) this.b.audio.play('zap', { pitch: 1.1 + Math.random() * 0.2, volume: 0.4 });
    const dmg = STATIC_DAMAGE * (first ? STATIC_FIRST : 1) * st.damageMult * coilBoost(st.clapDamage) ** STATIC_COIL_EXP * this.focus(Focus.Ability);
    const hits = this.collect(px, pz, R, Reach.Body);
    this.fieldLeaps(hits);
    for (let i = 0; i < hits.length; i++) {
      const e = hits[i];
      if (!e.alive) continue;
      const at = this.hitAt.set(e.position.x, e.position.y + e.radius, e.position.z);
      this.lightning.bolt(from, at, STATIC_BOLT);
      this.vis.impact(at, this.snowTop(e.position.x, e.position.y, e.position.z, 0), 0.7);
      ctx.fx.burst(at, STATIC_PULSE_BURST);
      const hp0 = e.hp;
      const killed = this.b.enemies.damage(e, dmg * this.hitMult(e), { source: 'other', freezeSeconds: STATIC_STUN, fromX: px, fromZ: pz });
      const dealt = Math.max(0, hp0 - Math.max(0, e.hp));
      this.onPlayerHit(dealt, killed, e, true, true);
      if (dealt > 0) ctx.fx.floatText(at, `💫${Math.round(dealt)}`, '#bff0ff', 0.8);
    }
    this.clearTargets();
  }

  /** STATIC FIELD pulse: arcs leap from each bot in the field to its nearest neighbour in it (each pair once, at
   *  most FIELD_LEAPS), so a packed field reads as one crackling net. Visual only. */
  private fieldLeaps(hits: EnemyHandle[]): void {
    let n = 0;
    const m = Math.min(hits.length, FIELD_LEAP_SCAN);
    for (let i = 0; i < m && n < FIELD_LEAPS; i++) {
      const a = hits[i];
      if (!a.alive) continue;
      let best = -1;
      let bd = Infinity;
      for (let j = 0; j < m; j++) {
        const b = hits[j];
        if (j === i || !b.alive) continue;
        const d = (b.position.x - a.position.x) ** 2 + (b.position.z - a.position.z) ** 2;
        if (d < bd) {
          bd = d;
          best = j;
        }
      }
      // Not across the whole field (ARC_CHAIN_R at most), and each pair once (skip it when the partner, earlier in
      // the list, already leapt here as its own nearest).
      if (best < 0 || bd > ARC_CHAIN_R * ARC_CHAIN_R || (best < i && this.nearestIs(hits, best, i))) continue;
      const b = hits[best];
      _p.set(a.position.x, a.position.y + a.radius * 0.9, a.position.z);
      _q.set(b.position.x, b.position.y + b.radius * 0.9, b.position.z);
      this.lightning.bolt(_p, _q, FIELD_LEAP);
      n++;
    }
  }

  /** Is hits[j] the nearest live bot to hits[i] (fieldLeaps' pair de-duplication)? */
  private nearestIs(hits: EnemyHandle[], i: number, j: number): boolean {
    const a = hits[i];
    const dj = (hits[j].position.x - a.position.x) ** 2 + (hits[j].position.z - a.position.z) ** 2;
    for (let k = 0; k < Math.min(hits.length, FIELD_LEAP_SCAN); k++) {
      if (k === i || k === j || !hits[k].alive) continue;
      if ((hits[k].position.x - a.position.x) ** 2 + (hits[k].position.z - a.position.z) ** 2 < dj) return false;
    }
    return true;
  }

  /** Thunderclap recharge 0..1, stored Overload heat and when it was stored (heatNow bleeds it off since). */
  clapCharge = 1;
  clapHeat = 0;
  lastClapAt = -999;
  /** Battery Shield charge and its recharge delay. */
  shield = 0;
  private shieldDelay = 0;
  private fieldT = 0;
  private idleArcT = 0;
  private chainReadyAt = 0;
  private chainBuf: EnemyHandle[] = [];
  private chainHit = new Set<number>();
  /** Thunderclap storm: time left (snapshot field), centre, strikes left and timers. */
  stormT = 0;
  private stormX = 0;
  private stormZ = 0;
  /** The floor the Thunderclap was cast on: the electrified ground judges height from it (not the plow's live height). */
  private readonly stormFrom: CastOrigin = { y: 0, deck: -1 };
  private stormStrikes = 0;
  private stormStrikeT = 0;
  private stormTickT = 0;
  private ultStep = 0;
  /** SUPERCELL visuals: the cloud (built lazily; prewarm builds it at load), time since the cast (-1 idle), centre,
   *  cast floor and the next cosmetic strike. */
  private cloud: StormCloud | null = null;
  private scT = -1;
  private scX = 0;
  private scZ = 0;
  private readonly scFrom: CastOrigin = { y: 0, deck: -1 };
  private scNext = 0;

  /** Chain Lightning: a hit on `from` arcs to the nearest other bots (hop by hop). `heal` is inherited from the
   *  triggering hit (arcs off a Thunderclap don't feed Salvage Rig either). */
  chainLightning(from: EnemyHandle, dealt: number, heal = true): void {
    const ctx = this.ctx;
    const st = this.b.stats;
    if (ctx.time < this.chainReadyAt) return;
    this.chainReadyAt = ctx.time + 0.2;
    this.chainHit.clear();
    this.chainHit.add(from.id);
    let src = from;
    const dmg = Math.max(6 * st.damageMult, dealt * st.chainFrac);
    for (let hop = 0; hop < st.chainCount; hop++) {
      const near = this.b.enemies.query(src.position.x, src.position.z, 9, this.chainBuf);
      let best: EnemyHandle | null = null;
      let bd = Infinity;
      for (const e of near) {
        if (!e.alive || this.chainHit.has(e.id)) continue;
        const d = Math.hypot(e.position.x - src.position.x, e.position.z - src.position.z);
        if (d < bd) {
          bd = d;
          best = e;
        }
      }
      if (!best) break;
      this.chainHit.add(best.id);
      _p.set(src.position.x, src.position.y + src.radius + 0.6, src.position.z);
      _q.set(best.position.x, best.position.y + best.radius + 0.6, best.position.z);
      this.lightning.bolt(_p, _q, { life: 0.22, width: 0.3 });
      const hp0 = best.hp;
      const killed = this.b.enemies.damage(best, dmg * this.hitMult(best), { source: 'other', freezeSeconds: 0.4, fromX: best.position.x, fromZ: best.position.z });
      const d2 = Math.max(0, hp0 - Math.max(0, best.hp));
      this.onPlayerHit(d2, killed, best, false, heal);
      if (d2 > 0) ctx.fx.floatText(_q, `⚡${Math.round(d2)}`, '#7fdcff', 0.8);
      ctx.fx.burst(_q, CHAIN_LIGHTNING_BURST);
      src = best;
    }
    if (this.chainHit.size > 1) this.b.audio.play('zap', { pitch: 1.1 });
  }

  /** Tesla Field: passive shock aura around the plow. */
  updateField(dt: number): void {
    const st = this.b.stats;
    const plow = this.b.plow;
    if (st.fieldDps <= 0 || !plow || plow.dead) return;
    const R = st.fieldRadius;
    // Idle crackle so the field reads even with nobody in it.
    this.idleArcT -= dt;
    if (this.idleArcT <= 0) {
      this.idleArcT = 0.12 + Math.random() * 0.2;
      const a = Math.random() * Math.PI * 2;
      const r = R * (0.5 + Math.random() * 0.5);
      const top = plow.surfaceY || 0;
      _p.set(plow.position.x, top + 1.6, plow.position.z);
      _q.set(plow.position.x + Math.sin(a) * r, top + 0.15, plow.position.z + Math.cos(a) * r);
      this.lightning.bolt(_p, _q, { life: 0.1, width: 0.12, jag: 0.5, color: 0x3fa8ff });
    }
    this.fieldT -= dt;
    if (this.fieldT > 0) return;
    const TICK = 0.4;
    this.fieldT = TICK;
    const hits = this.b.enemies.query(plow.position.x, plow.position.z, R, this.chainBuf);
    let any = false;
    for (let i = 0; i < hits.length; i++) {
      const e = hits[i];
      if (!e.alive) continue;
      any = true;
      _p.set(plow.position.x, (plow.surfaceY || 0) + 1.8, plow.position.z);
      _q.set(e.position.x, e.position.y + e.radius * 0.8, e.position.z);
      this.lightning.bolt(_p, _q, { life: 0.14, width: 0.18 });
      const hp0 = e.hp;
      const killed = this.b.enemies.damage(e, st.fieldDps * st.damageMult * TICK * this.focus(Focus.Primary) * this.hitMult(e), { source: 'other', fromX: e.position.x, fromZ: e.position.z });
      this.onPlayerHit(Math.max(0, hp0 - Math.max(0, e.hp)), killed, e, false, false);
    }
    if (any) this.b.audio.play('zap', { volume: 0.35, pitch: 1.4 });
  }

  /** Thunderclap (F on VOLT-9): lightning blast around the plow — damage, shock-slow and knockback. */
  updateClap(dt: number): void {
    // VOLT-9's dedicated meshes (dome, fence, impact glows) age here: Combat runs updateClap every frame.
    this.vfx?.update(dt);
    const ctx = this.ctx;
    const st = this.b.stats;
    const plow = this.b.plow;
    if (st.clapDamage <= 0 || !plow) return;
    if (this.clapCharge < 1) this.clapCharge = Math.min(1, this.clapCharge + (st.clapCooldown > 0 ? dt / st.clapCooldown : 1));
    if (!this.b.input.wasPressed('KeyF') || plow.dead) return;
    if (this.h.crit >= 1 && this.h.ultIdle) return this.h.startUlt('volt', plow);
    if (this.clapCharge < 1) {
      this.b.audio.play('error');
      return;
    }
    this.clapCharge = 0;
    this.b.events.emit('ability', { nuke: false });
    this.b.plow?.bodyKick?.(false); // the hull kicks (suspension)
    this.clapBacklash(plow);
    const R = st.clapRadius;
    const px = plow.position.x;
    const pz = plow.position.z;
    // Sky strike onto the plow, then the plasma dome bursts out to the clap radius over a ground shockwave whose
    // band ends on R, with branching arcs racing out along the floor (the floor under the plow; 0 on flat arenas).
    const top = castOrigin(plow, this.stormFrom).y;
    _p.set(px, top + 26, pz);
    _q.set(px, top + 1.2, pz);
    this.lightning.bolt(_p, _q, CLAP_SKY);
    _q.set(px, top + 0.1, pz);
    this.vis.clap(px, this.snowTop(px, top, pz, R), pz, R, settings.reduceFlash);
    ctx.fx.sparks(_q, null, CLAP_SPARKS);
    ctx.fx.scorch(_q, Math.min(4, R * 0.3), 0.6);
    this.groundArcs(px, top, pz, R);
    this.shake(0.8);
    this.impactHit('clap', _q.set(px, top + 1, pz));
    this.b.audio.play('thunder');
    this.smashProps(px, pz, R);
    const hits = this.collect(px, pz, R, Reach.Wave);
    for (let i = 0; i < hits.length; i++) {
      const e = hits[i];
      if (!e.alive) continue;
      let dx = e.position.x - px;
      let dz = e.position.z - pz;
      const d = Math.hypot(dx, dz) || 1;
      dx /= d;
      dz /= d;
      _p.set(px, top + 2, pz);
      const at = this.hitAt.set(e.position.x, e.position.y + e.radius, e.position.z);
      this.lightning.bolt(_p, at, { life: 0.3, width: 0.35 });
      const hp0 = e.hp;
      const killed = this.b.enemies.damage(e, st.clapDamage * st.damageMult * this.focus(Focus.Ability) * this.hitMult(e), {
        source: 'other',
        knockback: _kb.set(dx * 14, 0, dz * 14),
        freezeSeconds: st.clapStun,
        fromX: px,
        fromZ: pz,
        area: true,
      });
      const dealt = Math.max(0, hp0 - Math.max(0, e.hp));
      this.onPlayerHit(dealt, killed, e, true, false);
      if (dealt > 0) ctx.fx.floatText(at, `⚡${Math.round(dealt)}`, '#bff0ff', 1.15);
    }
    this.clearTargets();
    // The storm: a volley of extra sky strikes across the area, then an electrified field.
    this.stormX = px;
    this.stormZ = pz;
    this.stormT = STORM_SECONDS;
    this.stormStrikes = STORM_STRIKES;
    this.stormStrikeT = 0.12;
    this.stormTickT = 0.25;
  }

  /** THUNDERCLAP ground arcs: CLAP_ARCS (LOW quality: fewer) jagged bolts racing out along the floor from the rover
   *  to the clap radius, each throwing a fork off to the side partway out. Visual only. */
  private groundArcs(px: number, top: number, pz: number, R: number): void {
    const n = currentPreset().fxScale < 1 ? Math.ceil(CLAP_ARCS * 0.6) : CLAP_ARCS;
    const t = this.ctx.terrain;
    for (let i = 0; i < n; i++) {
      const a = (i / n) * Math.PI * 2 + Math.random() * 0.5;
      const s = Math.sin(a);
      const c = Math.cos(a);
      _p.set(px + s * 1.6, top + 0.35, pz + c * 1.6);
      const bx = px + s * R;
      const bz = pz + c * R;
      _q.set(bx, waveFloor(t, top, bx, bz) + 0.2, bz);
      this.lightning.bolt(_p, _q, CLAP_ARC);
      // The fork: from 40-65% of the way out, veering 25-45 deg off, ~40% of R long (kept inside the radius).
      const k = 0.4 + Math.random() * 0.25;
      _r.lerpVectors(_p, _q, k);
      const b = a + (Math.random() < 0.5 ? -1 : 1) * (0.45 + Math.random() * 0.35);
      const L = Math.min(R * (1 - k) * 0.9, R * 0.4);
      const fx = _r.x + Math.sin(b) * L;
      const fz = _r.z + Math.cos(b) * L;
      _f.set(fx, waveFloor(t, top, fx, fz) + 0.2, fz);
      this.lightning.bolt(_r, _f, CLAP_FORK);
    }
  }

  /** The clap shocks its own pilot: flat damage squared by Overload heat, bypassing the Battery Shield, i-frames
   *  and Second Wind. Can't kill on its own (stops at 1 HP) but leaves spammers fragile. */
  private clapBacklash(plow: PlowAPI): void {
    const ctx = this.ctx;
    this.clapHeat = this.heatNow();
    this.lastClapAt = ctx.time;
    const dmg = Math.min(plow.hp - 1, CLAP_BACKLASH * (1 + this.clapHeat) ** 2);
    this.clapHeat += 1;
    if (dmg <= 0) return;
    plow.damage(dmg);
    _q.set(plow.position.x, (plow.surfaceY || 0) + 3.2, plow.position.z);
    ctx.fx.floatText(_q, `-${Math.round(dmg)} ⚡OVERLOAD`, this.clapHeat > 1.5 ? '#ff7a5a' : '#ffd27a', 0.95);
  }

  /** Overload heat right now: the stored heat minus what has bled off since the last clap. */
  heatNow(): number {
    return Math.max(0, this.clapHeat - (this.ctx.time - this.lastClapAt) / CLAP_HEAT_DECAY);
  }

  get overloadHeat(): number {
    return this.b.stats.plowKind === 'volt' && this.b.stats.clapDamage > 0 ? this.heatNow() : -1;
  }

  get overloadCost(): number {
    if (this.overloadHeat < 0) return 0;
    const plow = this.b.plow;
    return Math.max(0, Math.min(plow.hp - 1, CLAP_BACKLASH * (1 + this.heatNow()) ** 2));
  }

  /** After a Thunderclap: sky strikes rain down over the radius, and the ground stays electrified. */
  updateStorm(dt: number): void {
    if (this.stormT <= 0) return;
    const ctx = this.ctx;
    const st = this.b.stats;
    this.stormT -= dt;
    const R = st.clapRadius;
    // (the storm is the Thunderclap's aftermath: an F ability for FOCUS)
    const dmgBase = st.clapDamage * st.damageMult * this.focus(Focus.Ability);
    // Sky strikes: each one hammers a 3.5m circle. Prefer landing on bots inside the storm.
    this.stormStrikeT -= dt;
    if (this.stormStrikes > 0 && this.stormStrikeT <= 0) {
      this.stormStrikes--;
      this.stormStrikeT = 0.14;
      const near = this.b.enemies.query(this.stormX, this.stormZ, R, this.chainBuf);
      let sx: number;
      let sz: number;
      if (near.length && Math.random() < 0.75) {
        const t = near[Math.floor(Math.random() * near.length)];
        sx = t.position.x + (Math.random() - 0.5) * 1.5;
        sz = t.position.z + (Math.random() - 0.5) * 1.5;
      } else {
        const a = Math.random() * Math.PI * 2;
        const r = Math.sqrt(Math.random()) * R;
        sx = this.stormX + Math.sin(a) * r;
        sz = this.stormZ + Math.cos(a) * r;
      }
      const sy = waveFloor(ctx.terrain, this.stormFrom.y, sx, sz);
      _p.set(sx + (Math.random() - 0.5) * 4, sy + 24, sz + (Math.random() - 0.5) * 4);
      _q.set(sx, sy + 0.2, sz);
      this.lightning.bolt(_p, _q, { life: 0.3, width: 0.55, jag: 1.8, color: 0x9fe8ff });
      ctx.fx.ring(_q, 3.5, 0x7fdcff);
      ctx.fx.burst(_q, UPDATE_STORM_BURST);
      this.b.audio.play('zap', { pitch: 0.7 + Math.random() * 0.3 });
      const hits = this.b.enemies.query(sx, sz, 3.5, this.chainBuf);
      for (let i = 0; i < hits.length; i++) {
        const e = hits[i];
        if (!e.alive) continue;
        const hp0 = e.hp;
        const killed = this.b.enemies.damage(e, dmgBase * STORM_STRIKE_FRAC * this.hitMult(e), { source: 'other', freezeSeconds: 0.6, fromX: sx, fromZ: sz, area: true });
        const d = Math.max(0, hp0 - Math.max(0, e.hp));
        this.onPlayerHit(d, killed, e, false, false);
        _q.set(e.position.x, e.position.y + e.radius + 1, e.position.z);
        if (d > 0) ctx.fx.floatText(_q, `⚡${Math.round(d)}`, '#bff0ff', 0.95);
      }
    }
    // Electrified ground: arcs crawl across it and zap everything inside.
    if (Math.random() < dt * 20) {
      const a = Math.random() * Math.PI * 2;
      const r = Math.random() * R;
      const ax = this.stormX + Math.sin(a) * r;
      const az = this.stormZ + Math.cos(a) * r;
      const b = a + (Math.random() - 0.5) * 1.5;
      const bx = ax + Math.sin(b) * 3;
      const bz = az + Math.cos(b) * 3;
      _p.set(ax, waveFloor(ctx.terrain, this.stormFrom.y, ax, az) + 0.15, az);
      _q.set(bx, waveFloor(ctx.terrain, this.stormFrom.y, bx, bz) + 0.15, bz);
      this.lightning.bolt(_p, _q, { life: 0.12, width: 0.14, jag: 0.6, color: 0x3fa8ff });
    }
    this.stormTickT -= dt;
    if (this.stormTickT <= 0) {
      this.stormTickT = 0.5;
      const hits = this.b.enemies.query(this.stormX, this.stormZ, R, this.chainBuf);
      for (let i = 0; i < hits.length; i++) {
        const e = hits[i];
        // Electrified ground: only bots standing on the floor the clap was cast on.
        if (!e.alive || !this.reaches(e, Reach.Wave, this.stormFrom)) continue;
        const hp0 = e.hp;
        const killed = this.b.enemies.damage(e, dmgBase * STORM_FIELD_FRAC * 0.5 * this.hitMult(e), { source: 'other', freezeSeconds: 0.6, fromX: e.position.x, fromZ: e.position.z });
        this.onPlayerHit(Math.max(0, hp0 - Math.max(0, e.hp)), killed, e, false, false);
        _p.set(this.stormX, this.stormFrom.y + 0.3, this.stormZ);
        _q.set(e.position.x, e.position.y + e.radius * 0.6, e.position.z);
        this.lightning.bolt(_p, _q, { life: 0.12, width: 0.16, jag: 0.8, color: 0x3fa8ff });
      }
    }
  }

  /** Battery Shield recharge (3s after the last hit, 25% of capacity per second). */
  updateShield(dt: number): void {
    const max = this.b.stats.shieldMax;
    if (max <= 0) {
      this.shield = 0;
      return;
    }
    if (this.shield > max) this.shield = max;
    if (this.shieldDelay > 0) this.shieldDelay -= dt;
    else if (this.shield < max) this.shield = Math.min(max, this.shield + max * 0.25 * dt);
  }

  /** SUPERCELL wave: sky strikes on every bot in range (+ a few bare-ground strikes for show), ground rings. */
  private supercellWave(i: number, x: number, z: number, from: CastOrigin): void {
    const ctx = this.ctx;
    const st = this.b.stats;
    const top = from.y;
    const cloud = this.storm;
    cloud.sheet();
    for (let k = 0; k < 6; k++) {
      const a = Math.random() * Math.PI * 2;
      const rr = Math.sqrt(Math.random()) * SUPERCELL_RADIUS;
      const qx = x + Math.sin(a) * rr;
      const qz = z + Math.cos(a) * rr;
      const cam = ctx.camera;
      if (cam && Math.hypot(cam.position.x - qx, cam.position.z - qz) < SC_CAM_CLEAR) continue;
      _q.set(qx, waveFloor(ctx.terrain, top, qx, qz) + 0.2, qz);
      this.skyStrike(cloud.strikeAt(qx, qz, _p), _q, k % 2 ? SC_BOLT_2 : SC_BOLT);
    }
    _q.set(x, top + 0.12, z);
    ctx.fx.ring(_q, SUPERCELL_RADIUS * (0.4 + 0.3 * i), 0xbff0ff);
    // A blue-violet shockwave per wave, the last one out to the full SUPERCELL radius.
    this.vis.wave(x, this.snowTop(x, top, z, SUPERCELL_RADIUS * 0.5), z, SUPERCELL_RADIUS * (0.4 + 0.3 * i));
    this.shake(0.7);
    this.impactHit('clap', _q.set(x, top + 1, z));
    this.b.audio.play('thunder', { pitch: 0.85 + 0.15 * i });
    ultBlast(this.h, x, z, 0, SUPERCELL_RADIUS, st.clapDamage * SUPERCELL_MULT * coilBoost(st.clapDamage) ** SUPERCELL_COIL_EXP, { knock: 8, freeze: st.clapStun * 1.5, text: '⚡', color: '#bff0ff', bolt: true });
  }

  /** The SUPERCELL's storm cloud (built on first use). */
  private get storm(): StormCloud {
    return (this.cloud ??= Object.assign(new StormCloud(this.ctx.scene), { camera: this.ctx.camera ?? null }));
  }

  /** Build the storm cloud and the dedicated meshes now (hidden) so the load-time warm-up compiles them
   *  (render/warmup.ts). */
  prewarm(): void {
    void this.storm;
    void this.vis;
  }

  /** Visible off-scene stand-ins of the hidden dome / fence / impact materials (Game's warm set). */
  warmMeshes(): THREE.Object3D[] {
    return this.vis.warmMeshes();
  }

  /** One visual sky strike from `a` (under the cloud) to the ground at `b`: the bolt, a fork, sparks, a glow pool,
   *  haze and (sometimes) a light scorch. No damage. */
  private skyStrike(a: THREE.Vector3, b: THREE.Vector3, bolt: { life: number; width: number; jag: number; color: number }): void {
    const fx = this.ctx.fx;
    this.lightning.bolt(a, b, bolt);
    if (Math.random() < 0.45) {
      // A fork off the main channel, two thirds of the way down, to the ground nearby.
      _r.lerpVectors(a, b, 0.6 + Math.random() * 0.15);
      _f.set(b.x + (Math.random() - 0.5) * 7, b.y, b.z + (Math.random() - 0.5) * 7);
      this.lightning.bolt(_r, _f, SC_FORK);
    }
    fx.sparks(b, null, SC_SPARKS);
    _r.set(b.x, b.y + 0.15, b.z);
    fx.smoke(_r, SC_POOL);
    fx.smoke(_r, SC_HAZE);
    // Only some strikes scorch: the decal pool is small (24, oldest evicted) and the wrecks' scorches must survive.
    if (Math.random() < SC_SCORCH_CHANCE) fx.scorch(b, 1.1 + Math.random() * 0.6, 0.5);
  }

  /** SUPERCELL visuals, every frame: the cloud, and a constant rain of cosmetic strikes (half on bots in range) while
   *  the damage waves (ultTick) land on schedule. Pure show: nothing here deals damage. */
  updateSupercellFx(dt: number): void {
    if (this.scT < 0) return;
    const cloud = this.storm;
    this.scT += dt;
    cloud.update(dt);
    if (this.scT >= SC_CLOUD_SECONDS || !cloud.active) {
      this.scT = -1;
      cloud.clear();
      return;
    }
    if (this.scT > SC_STRIKES_UNTIL) return;
    this.scNext -= dt;
    const low = currentPreset().fxScale < 1;
    let guard = 3;
    while (this.scNext <= 0 && guard-- > 0) {
      this.scNext += (SC_STRIKE_GAP + Math.random() * SC_STRIKE_SPREAD) * (low ? 2 : 1);
      let sx: number;
      let sz: number;
      const near = Math.random() < 0.5 ? this.b.enemies.query(this.scX, this.scZ, SUPERCELL_RADIUS, this.chainBuf) : null;
      if (near && near.length) {
        const e = near[Math.floor(Math.random() * near.length)];
        sx = e.position.x + (Math.random() - 0.5) * 2;
        sz = e.position.z + (Math.random() - 0.5) * 2;
      } else {
        const a = Math.random() * Math.PI * 2;
        const rr = Math.sqrt(Math.random()) * SUPERCELL_RADIUS;
        sx = this.scX + Math.sin(a) * rr;
        sz = this.scZ + Math.cos(a) * rr;
      }
      const cam = this.ctx.camera;
      if (cam && Math.hypot(cam.position.x - sx, cam.position.z - sz) < SC_CAM_CLEAR) continue;
      _q.set(sx, waveFloor(this.ctx.terrain, this.scFrom.y, sx, sz) + 0.2, sz);
      this.skyStrike(cloud.strikeAt(sx, sz, _p), _q, Math.random() < 0.5 ? SC_BOLT : SC_BOLT_2);
      if (Math.random() < 0.3) this.b.audio.play('zap', { pitch: 0.55 + Math.random() * 0.3, volume: 0.35 });
      // Lightning crawling through the cloud itself (cloud to cloud), lighting it from inside.
      if (Math.random() < (low ? 0.25 : 0.4)) {
        cloud.innerArc(_r, _f);
        this.lightning.bolt(_r, _f, SC_INNER);
      }
    }
  }

  /** Battery Shield soaks damage before HP (hitPlow, after armour). Returns what gets through. */
  soak(dmg: number): number {
    const ctx = this.ctx;
    const plow = this.b.plow;
    if (this.shield > 0 && dmg > 0) {
      const soak = Math.min(this.shield, dmg);
      this.shield -= soak;
      dmg -= soak;
      _q.set(plow.position.x, (plow.surfaceY || 0) + 2.6, plow.position.z);
      ctx.fx.burst(_q, { color: 0x7fdcff, count: 10, speed: 5, size: 0.12, gravity: 4, life: 0.4 });
      if (soak >= 3) ctx.fx.floatText(_q, `🔋${Math.round(soak)}`, '#7fdcff', 0.75);
      if (this.shield <= 0) this.b.audio.play('zap', { pitch: 0.6 });
    }
    if (this.b.stats.shieldMax > 0) this.shieldDelay = 3;
    return dmg;
  }

  ultStart(x: number, z: number, plow: PlowAPI): number {
    this.ultStep = 0;
    // The storm cloud rolls in overhead and strikes keep falling under it for SC_CLOUD_SECONDS (visual only).
    castOrigin(plow, this.scFrom);
    this.scX = x;
    this.scZ = z;
    this.scT = 0;
    this.scNext = 0.08;
    this.storm.start(x, this.scFrom.y, z, SUPERCELL_RADIUS + 3, SC_CLOUD_SECONDS, currentPreset().fxScale);
    _q.set(x, (plow.surfaceY || 0) + 0.12, z);
    this.ctx.fx.ring(_q, SUPERCELL_RADIUS, 0x2fb8ff);
    this.ctx.fx.ring(_q, SUPERCELL_RADIUS * 0.5, 0xbff0ff);
    this.b.audio.play('thunder', { pitch: 0.7 });
    return SUPERCELL_WAVES * SUPERCELL_GAP + 1;
  }

  ultTick(t: number, _dt: number, x: number, z: number, from: CastOrigin): boolean {
    while (this.ultStep < SUPERCELL_WAVES && t >= this.ultStep * SUPERCELL_GAP) this.supercellWave(this.ultStep++, x, z, from);
    return this.ultStep >= SUPERCELL_WAVES;
  }

  clear(): void {
    this.staticT = 0;
    this.paraReady.clear();
    this.paraFx.length = 0;
    this.groundedOn = false;
    this.groundedTgt = null;
    this.clapCharge = 1;
    this.clapHeat = 0;
    this.lastClapAt = -999;
    this.stormT = 0;
    this.stormStrikes = 0;
    this.scT = -1;
    this.cloud?.clear();
    this.vfx?.clear();
    this.shield = this.b.stats.shieldMax;
    this.shieldDelay = 0;
    this.arcLock = null;
    this.arcOn = false;
    this.arcT = 0;
    if (this.b.plow) this.b.plow.voltArc = false; // KITING reverse speed ends with the lance
  }
}
