import type * as THREE from 'three';
import type { BrawlDifficulty, EnemyHandle } from './types';
import type { PlowKind } from '../config/plows';

/** How the player landed a killing blow (campaign / survival / tutorial; Brawl kills omit it).
 *  'stomp' = landing on a bot, 'airSlam' = the slam-while-airborne shockwave, 'lava' = a bot burned in lava. */
export type KillSource = 'slam' | 'ram' | 'whirl' | 'other' | 'stomp' | 'airSlam' | 'lava';
/** The weapon behind a hit, where trophies / challenge stars need more than its KillSource: 'arcLance' = VOLT-9's ARC
 *  LANCE (any hop), 'magLaser' / 'polarity' / 'singularity' = ARSENAL's Mag Laser bolts, Polarity Burst blast and
 *  SINGULARITY (pull ticks and collapse), 'radBurn' = ISOTOPE's radiation burn tick (RAD DOSE + TANK-BUSTER),
 *  'wildHunt' = REVENANT's WILD HUNT (rider tramples and the finale eruption). */
export type KillWeapon = 'arcLance' | 'magLaser' | 'polarity' | 'singularity' | 'radBurn' | 'wildHunt';

/** Cross-cutting game events. Modules call ctx.audio / ctx.fx directly for their own feedback;
 *  events exist so Game/UI can track stats and show toasts without modules knowing about each other. */
export interface GameEvents {
  /** inLava: the bot was standing in lava when it died, whatever finished it (lava kills, see LIFE.killsLava).
   *  weapon: the finishing blow's DamageOpts.weapon (campaign / survival bots only; Brawl and the Duel never set it). */
  enemyKilled: { enemy: EnemyHandle; coins: number; source?: KillSource; inLava?: boolean; weapon?: KillWeapon };
  enemyHit: { enemy: EnemyHandle; damage: number };
  /** Motion pass (docs/motion-pass.md): the visual strength of a hit on a bot / Brawl rival. tier 0 tap, 1 hit,
   *  2 heavy (squash + stagger), 3 smash (white impact frames, longer hit-stop; fx/hitReact.ts impactTier). (x, y, z) =
   *  the hit point, (dirX, dirZ) = the push (unit, away from the attacker), kill = the killing blow, mine = the
   *  player's own hit (Brawl rival-vs-rival hits: false). Visual only; the payload object is reused: read it, don't keep it. */
  impact: { tier: number; x: number; y: number; z: number; dirX: number; dirZ: number; kill: boolean; boss: boolean; mine: boolean };
  /** The player slammed their snowball. */
  slam: { hits: number; radius: number; position: THREE.Vector3; zoneMult?: number };
  /** The player fired their F ability (Inferno, Thunderclap, Ground Pound, Meltdown, Soul Grasp; `nuke` = ISOTOPE's NUKE). */
  ability: { nuke: boolean };
  /** The Classic Plow's PLOW RUSH ended in its slam, hitting `hits` bots / opponents (challenge stars count them). */
  plowRush: { hits: number };
  /** One slam / whirl hit `count` (>= 3) bots. */
  strike: { count: number; position: THREE.Vector3 };
  /** attacker: the bot / boss that landed it (Combat.hitPlow callers that name one); cause 'lava': the plow's own lava burn. */
  plowDamaged: { amount: number; blocked: number; attacker?: EnemyHandle; cause?: 'lava' };
  plowDestroyed: Record<string, never>;
  /** The player's plow left the ground at speed (m/s) and has been in the air long enough to count as a jump. */
  plowLaunched: { x: number; z: number; speed: number };
  /** The player's plow touched down after a real flight: impact = downward speed (m/s), airTime = flight seconds. */
  plowLanded: { x: number; y: number; z: number; impact: number; airTime: number };
  /** A bot / Brawl rival touched down after a flight (impact = downward speed, m/s). */
  enemyLanded: { enemy: EnemyHandle; impact: number };
  coinCollected: { amount: number };
  bossSpawned: { enemy: EnemyHandle; name: string; title: string };
  /** A boss entered a new phase / enraged (e.g. "ENRAGED!", "PHASE 2"). */
  bossPhase: { enemy: EnemyHandle; name: string; label: string };
  bossDefeated: { enemy: EnemyHandle; name: string };
  roundStarted: { round: number; total: number; boss: boolean };
  /** PROTOCOL C finale (THE WHITEOUT, build stage 4): the player's AVALANCHE snowball hit the storm. `fullSize` = the
   *  ball was at its full finale size; `attempt` = 1 for the first throw of this run, 2 for the second, ... Read by the
   *  achievements ("Snowball's Chance") and the PROTOCOL C star "Avalanche Season" (meta/challenges.ts
   *  ProtocolStarTracker: met when a run's attempt-1 hit has fullSize). Nothing emits it before the finale lands. */
  avalancheHit: { fullSize: boolean; attempt: number };
  /** A campaign run, Survival run or Brawl match ended. Game emits it AFTER recording the result in the save.
   *  Not emitted for the Tutorial. */
  runFinished: {
    mode: 'campaign' | 'survival' | 'brawl';
    plow: PlowKind;
    /** Campaign: arena cleared (boss beaten). Brawl: 1st place. Survival: always false. */
    won: boolean;
    kills: number;
    /** Player kills by finishing blow (campaign / survival only; Brawl kills count as 'other'). */
    killsBy: Record<KillSource, number>;
    coins: number;
    bestCombo: number;
    biggestBall: number;
    /** Longest single flight this run (s). */
    airtime?: number;
    /** Kills on bots standing in lava, by any finishing blow (killsBy.lava only counts the lava's own burn). */
    lavaKills?: number;
    /** Seconds from the first countdown to the end, excluding pauses and shops. */
    duration: number;
    /** HP lost this run (after armor / shields). */
    damageTaken: number;
    /** PROTOCOL C run (mode 'campaign', no zoneIndex: arena challenges never judge it). */
    protocol?: boolean;
    /** PROTOCOL C: THE AVALANCHE landed at full size on its first throw this run (the finale may set it directly
     *  instead of emitting 'avalancheHit'; either one counts for the star). */
    avalancheFirstTry?: boolean;
    /** PROTOCOL C: the run did not play every wave in one go (a checkpoint retry, or a dev start past wave 1): its
     *  damageTaken covers only part of it, so it never counts as a clean clear. */
    partial?: boolean;
    /** PROTOCOL C: a dev start (__game.startProtocol past wave 1, or without the unlock) that records nothing: no
     *  clear, stars, trophies or campaign-win counters. */
    devStart?: boolean;
    /** Campaign: arena index, rounds cleared, Hard mode. */
    zoneIndex?: number;
    roundsCleared?: number;
    hard?: boolean;
    /** Campaign: HP lost during the boss round (after armor / shields); undefined if the boss round never started. */
    bossDamage?: number;
    /** Survival: wave reached, and whether this was the Daily run. */
    wave?: number;
    daily?: boolean;
    /** Brawl: placement (1 = win), best streak, lobby. */
    placement?: number;
    bestStreak?: number;
    brawlDifficulty?: BrawlDifficulty;
  };
  // ---- Brawl mode
  /** Kill feed entry. */
  brawlKill: {
    killer: string;
    killerColor: string;
    victim: string;
    victimColor: string;
    /** 'zap' = VOLT-9 lightning (Thunderclap etc.), 'pound' = BRUTUS Ground Pound. */
    method: 'slam' | 'ram' | 'dash' | 'whirl' | 'wall' | 'zap' | 'pound' | 'other';
    killerIsPlayer: boolean;
    victimIsPlayer: boolean;
  };
  /** A fighter reached a streak tier (3, 5, 8, 12 ...). */
  brawlStreak: { name: string; color: string; count: number; label: string; mult: number; isPlayer: boolean };
  /** Someone ended a streak of >= 3. */
  brawlShutdown: { killer: string; victim: string; streak: number; bonus: number; killerIsPlayer: boolean };
}

type Handler<T> = (payload: T) => void;

export class EventBus {
  private handlers = new Map<keyof GameEvents, Set<Handler<any>>>();

  on<K extends keyof GameEvents>(type: K, fn: Handler<GameEvents[K]>): () => void {
    let set = this.handlers.get(type);
    if (!set) {
      set = new Set();
      this.handlers.set(type, set);
    }
    set.add(fn);
    return () => set!.delete(fn);
  }

  emit<K extends keyof GameEvents>(type: K, payload: GameEvents[K]): void {
    const set = this.handlers.get(type);
    if (!set) return;
    for (const fn of set) fn(payload);
  }
}
