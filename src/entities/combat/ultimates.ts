import * as THREE from 'three';
import type { KillWeapon } from '../../core/events';
import type { EnemyManagerAPI, PlayerStats, PlowAPI } from '../../core/types';
import { DUEL_ULT_CHARGE, DUEL_ULT_KIND_CHARGE } from '../../config/duel';
import { Focus, Reach, _p, _q, _tip, castOrigin, focusMult, type CastOrigin, type CombatHost, type UltKind } from './shared';

/** Knockback scratch: damage() copies it synchronously and never keeps it. Never written from Combat.hitPlow (the
 *  Duel victim path), so it stays valid across the nested victim hit. */
const _kb = new THREE.Vector3();
/** An ultimate's sky bolt onto each bot it hits (SUPERCELL): long-lived and wide, white-hot core. */
const ULT_BOLT = { life: 0.5, width: 0.6, jag: 1.8, color: 0xbff0ff };

/** Ultimates for VOLT-9 / BRUTUS / ARSENAL / REVENANT (ISOTOPE has the NUKE, the Classic the FIRESTORM): any damage you deal
 *  fills the meter (this much fills it on a fresh plow, see ultCharge). While an ultimate and its aftermath play out,
 *  nothing refills it. */
/** ARSENAL's meter needs this much more damage against bots (its hits there are PVE_MULT x; overkill on dying bots
 *  is not counted, so it's below PVE_MULT): tuned so the SINGULARITY fills in about 20 s fresh (the faster charge asked for). */
const PVE_ULT = 1.56;
const ULT_CHARGE = { volt: 2700, brute: 2100, arsenal: 1200, revenant: 2000 } as const;
/** Off-line (not the Duel) all damage and every wreck count: every hit fills the meter (the Classic / ISOTOPE meters
 *  too, not only fire / radiation), each wreck adds ULT_KILL of a full meter (a boss ULT_KILL_BOSS), and meters are
 *  divided by PVE_ULT_RATE (1: the extra sources alone roughly halve the fill time, ~11-15 s fresh in the sim's
 *  pack). The Duel keeps its own tuning (config/duel.ts). */
export const PVE_ULT_RATE = 1;
export const ULT_KILL = 0.015;
export const ULT_KILL_BOSS = 0.15;
/** Off-line, damage on a BOSS fills these meters faster (x this): their damage comes in many small single-target
 *  hits, so on one big target they filled 2-3x slower than the Classic's (sim: VOLT-9 ~35 s, ISOTOPE / REVENANT
 *  ~28 s against ~11 s, fresh). Crowd fights, where wrecks feed every meter, are unchanged. */
export const BOSS_ULT_FEED: Partial<Record<string, number>> = { volt: 1.4, isotope: 1.25, revenant: 1.25 };
const ULT_NAME = { volt: '⚡ SUPERCELL', brute: '🌍 EARTHQUAKE', arsenal: '🌀 SINGULARITY', revenant: '⚰️ THE WILD HUNT' } as const;
/** Damage that fills an ultimate meter of base size `base` (its size on a fresh plow). Damage dealt grows with every
 *  upgrade, so the meter grows with the pilot's power and with Overclock (faster abilities, more damage): it takes
 *  about as long to fill at every stage of the game. */
export const ultCharge = (st: PlayerStats, base: number) => (base * Math.max(1, st.ultPower || 1)) / Math.min(1, st.cooldownMult || 1);

/** The meter size a pilot actually fills: ultCharge off-line; in the online Duel (pvp, its targets the opponent's
 *  plow: duel/opponent.ts OpponentTarget) DUEL_ULT_CHARGE x the opponent's max HP instead (x DUEL_ULT_KIND_CHARGE, and
 *  / sqrt(cooldownMult) for Overclock; config/duel.ts). */
export function ultMeter(b: { readonly stats: PlayerStats; readonly pvp?: boolean; readonly enemies: EnemyManagerAPI }, base: number): number {
  const foe = b.pvp ? (b.enemies as { duelFoeMaxHp?: number }).duelFoeMaxHp : undefined;
  // Weapon Focus charges every meter faster: a smaller meter (ultChargeMult, 1 without it).
  const rate = b.stats.ultChargeMult || 1;
  if (!foe || !(foe > 0)) return ultCharge(b.stats, base) / (b.pvp ? 1 : PVE_ULT_RATE) / rate;
  const st = b.stats;
  return (DUEL_ULT_CHARGE * (DUEL_ULT_KIND_CHARGE[st.plowKind] ?? 1) * foe) / Math.sqrt(Math.min(1, st.cooldownMult || 1)) / rate;
}

/** One plow's ultimate, driven by Ultimates. */
export interface UltScript {
  /** Opening fx from (x, z); returns how long the meter stays locked (s). */
  ultStart(x: number, z: number, plow: PlowAPI): number;
  /** Advance to `t` s in; true once the ultimate is over. `from`: the floor under the plow when it was cast (ground
   *  waves that roll out over several seconds judge height from it, not from the plow's live height). */
  ultTick(t: number, dt: number, x: number, z: number, from: CastOrigin): boolean;
}

/** The SUPERCELL / EARTHQUAKE / SINGULARITY meter and timeline (the shared meter lives on the host). */
export class Ultimates {
  /** Elapsed time (-1 = none), centre, and how long the meter stays locked. */
  private t = -1;
  private kind: UltKind = 'volt';
  private x = 0;
  private z = 0;
  private readonly from: CastOrigin = { y: 0, deck: -1 };
  private lock = 0;

  constructor(
    private readonly h: CombatHost,
    private readonly scripts: Record<UltKind, UltScript>,
  ) {}

  get idle(): boolean {
    return this.t < 0;
  }

  /** Damage you deal fills the VOLT-9 / BRUTUS / ARSENAL ultimate meter. */
  feed(dealt: number): void {
    const h = this.h;
    const kind = h.b.stats.plowKind;
    if (kind !== 'volt' && kind !== 'brute' && kind !== 'arsenal' && kind !== 'revenant') return;
    if (this.lock > 0 || this.t >= 0) return;
    const was = h.crit;
    // ARSENAL's PvE damage bonus doesn't speed its meter up: it charges as in the Duel.
    const pve = kind === 'arsenal' && !h.b.pvp ? PVE_ULT : 1;
    // REVENANT's multi-hit area bursts count at a share (it hits many bots per swing; it would fill twice as fast).
    const share = h.ultFeedShare;
    h.crit = Math.min(1, h.crit + (dealt * share) / pve / ultMeter(h.b, ULT_CHARGE[kind]));
    if (was < 1 && h.crit >= 1 && h.b.local) {
      h.ctx.ui.toast(`${ULT_NAME[kind]} READY · F`, 'info');
      h.b.audio.play('charge', { pitch: 0.7, volume: 0.6 });
    }
  }

  /** A wreck adds `frac` of a full meter (VOLT-9 / BRUTUS / ARSENAL / REVENANT; not while an ultimate plays out). */
  feedFrac(frac: number): void {
    const h = this.h;
    const kind = h.b.stats.plowKind;
    if (kind !== 'volt' && kind !== 'brute' && kind !== 'arsenal' && kind !== 'revenant') return;
    if (this.lock > 0 || this.t >= 0 || frac <= 0) return;
    const was = h.crit;
    h.crit = Math.min(1, h.crit + frac);
    if (was < 1 && h.crit >= 1 && h.b.local) {
      h.ctx.ui.toast(`${ULT_NAME[kind]} READY · F`, 'info');
      h.b.audio.play('charge', { pitch: 0.7, volume: 0.6 });
    }
  }

  start(kind: UltKind, plow: PlowAPI): void {
    const h = this.h;
    h.crit = 0;
    h.b.events.emit('ability', { nuke: true });
    h.b.plow?.bodyKick?.(true); // the hull kicks (suspension)
    this.kind = kind;
    this.t = 0;
    this.x = plow.position.x;
    this.z = plow.position.z;
    castOrigin(plow, this.from);
    h.ctx.ui.toast(h.b.local ? `${ULT_NAME[kind]}!` : `INCOMING ${ULT_NAME[kind]}!`, 'big');
    this.lock = this.scripts[kind].ultStart(this.x, this.z, plow);
    // Dark smoke and wreck smolder run light for the whole show (THE WILD HUNT rides ~7.5 s).
    h.ctx.fx.hush?.(this.lock);
  }

  update(dt: number): void {
    if (this.lock > 0) this.lock -= dt;
    if (this.t < 0) return;
    this.t += dt;
    if (this.scripts[this.kind].ultTick(this.t, dt, this.x, this.z, this.from)) this.t = -1;
  }

  clear(): void {
    this.t = -1;
    this.lock = 0;
  }
}

/** Ultimate blast: hit every bot whose centre is between `inner` and `R` of (x, z). Returns how many. */
export function ultBlast(
  h: CombatHost,
  x: number,
  z: number,
  inner: number,
  R: number,
  dmg: number,
  o: { knock: number; stun?: number; freeze?: number; text: string; color: string; bolt?: boolean; reach?: Reach; from?: CastOrigin; weapon?: KillWeapon },
): number {
  h.smashProps(x, z, R);
  // Height rule (combat/shared.ts): ground quakes pass reach Wave (judged from their cast floor `from`); sky bolts hit
  // anything (default).
  const hits = h.collect(x, z, R, o.reach ?? Reach.Any, o.from);
  let n = 0;
  for (let i = 0; i < hits.length; i++) {
    const e = hits[i];
    if (!e.alive) continue;
    const dx = e.position.x - x;
    const dz = e.position.z - z;
    const d = Math.hypot(dx, dz);
    if (d + e.radius < inner) continue;
    const nd = d || 1;
    if (o.bolt) {
      // From the storm deck (fx/stormCloud.ts, ~6 m up), not from far above the camera.
      _p.set(e.position.x + (Math.random() - 0.5) * 3, e.position.y + 6, e.position.z + (Math.random() - 0.5) * 3);
      _q.set(e.position.x, e.position.y + e.radius, e.position.z);
      h.lightning.bolt(_p, _q, ULT_BOLT);
    }
    const hp0 = e.hp;
    const killed = h.b.enemies.damage(e, dmg * h.b.stats.damageMult * focusMult(h.b.stats, Focus.Ult) * h.hitMult(e), {
      source: 'other',
      knockback: _kb.set((dx / nd) * o.knock, 0, (dz / nd) * o.knock),
      stunSeconds: o.stun,
      freezeSeconds: o.freeze,
      fromX: x,
      fromZ: z,
      ult: true,
      weapon: o.weapon,
    });
    const dealt = Math.max(0, hp0 - Math.max(0, e.hp));
    h.onPlayerHit(dealt, killed, e, false, false);
    if (dealt > 0) {
      _tip.set(e.position.x, e.position.y + e.radius + 1.3, e.position.z);
      h.ctx.fx.floatText(_tip, `${o.text}${Math.round(dealt)}`, o.color, 1.2);
    }
    n++;
  }
  h.clearTargets();
  return n;
}
