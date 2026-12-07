/** Starter plows. Picked in the Garage; all are free, opened one per cleared arena on a new save (ui/unlocks.ts). Each multiplies the shared garage stats and has its own
 *  exclusive upgrade line (Classic: the 'classic' category, Inferno fire on F; VOLT-9: the 'volt' category, Thunderclap on F;
 *  BRUTUS: the 'brute' category, Ground Pound on F; ISOTOPE: the 'isotope' category, Meltdown on F; REVENANT: the
 *  'revenant' category, Soul Grasp on F). */
export type PlowKind = 'classic' | 'volt' | 'brute' | 'isotope' | 'arsenal' | 'revenant';

export interface PlowDef {
  id: PlowKind;
  name: string;
  icon: string;
  tagline: string;
  /** Short perks / drawbacks: the picker card's tooltip and the Garage plow tab's MORE list (the full numbers). */
  traits: string[];
  /** Onboarding (the Garage plow tab's summary, the first-drive field tips): one line on how it plays, and one line
   *  per key. Plain words, no numbers: the traits carry the detail. */
  pitch: string;
  kit: { space: string; e: string; f: string; ult: string };
  hpMult: number;
  speedMult: number;
  accelMult: number;
  dashPowerMult: number;
  slamMult: number;
  /** Packed Ice levels past ICE_GROWTH_KNEE add this much to this plow's damage mult (the whole kit: slam, fire,
   *  whirl) and its ult power, eased by soft(): see Progression.computeStatsFor. */
  iceGrowth?: number;
  /** What F does with this plow. */
  fAbility: 'fire' | 'zap' | 'pound' | 'meltdown' | 'missiles' | 'grasp';
  /** Not a snowplow (every kind but the Classic): no blade, never plows snow or holds a ball, and SPACE / E are the
   *  vehicle's own abilities (combat/shared.ts VehicleKit.primary / secondary) instead of slam / whirlwind. */
  noBall?: boolean;
  /** HEAVINESS: share of every knockback / shove / pull this plow takes (1 = full, 0.5 = half). Bots' rams, boss
   *  shockwaves and pulls, Duel hits and pulls all scale by it (knockScale). Heavy chassis shrug off being moved. */
  knockResist: number;
}

/** Share of a knockback, shove or pull a plow of this kind takes (PlowDef.knockResist; 1 for an unknown kind). Every
 *  source that moves a plow scales by it: Combat.hitPlow (bots, Brawl rivals, the Duel opponent), boss pulls
 *  (enemies/bosses.ts), and any Duel pull on the other plow (ARSENAL's laser). */
export function knockScale(kind: PlowKind | undefined): number {
  const k = kind ? PLOWS[kind]?.knockResist : undefined;
  return k ?? 1;
}

/** SPACE / E are the vehicle's own kit (not slam / whirlwind): a non-Classic kind not switched to the snowball kit. */
export function isVehicle(st: { plowKind: PlowKind; snowKit?: boolean }): boolean {
  return !!PLOWS[st.plowKind]?.noBall && !st.snowKit;
}

export const PLOWS: Record<PlowKind, PlowDef> = {
  classic: {
    id: 'classic',
    name: 'Classic Plow',
    icon: '🚜',
    tagline: 'The close-range assassin: run rings round them, slam a new bot every time to build a STREAK, then rush in and SHOCKWAVE the lot.',
    pitch: 'Build a snowball, slam a new bot every time to stack STREAK, then finish with a SHOCKWAVE.',
    kit: {
      space: 'tap: SLAM your snowball · hold + release: PLOW RUSH into the pack',
      e: 'WHIRLWIND: pull nearby bots in, then blast them away',
      f: 'INFERNO: a cone of fire that ends in a fireball',
      ult: 'FIRESTORM: fire damage fills the 🔥 bar; full, F sets the whole area ablaze',
    },
    traits: [
      '+15% HP · sturdy: takes 20% less knockback · full slam damage, +5.5% more per Packed Ice level past 4',
      'SPACE tap: SLAM your snowball, as always; every bot it hits packs a ❄ snow chunk (max 10), and a slam that lands gives +20% speed for 1 s',
      'SPACE hold + release: PLOW RUSH, 1.5-20 m in a straight line (shares the dash meter), ending in your ball slam (at the first bot it touches); the chunks cash in for +5% radius / +4% damage each',
      'STREAK (passive): every slam or rush that hits a bot your last one didn\'t adds a stack (max 4, gone after 3.5 s without a new one): +18% damage, +8% top speed and 15% of the dash meter back each · at 4 you are ON STREAK: the next slam is a SHOCKWAVE (2x radius, +60% damage, huge knockback) · off in the Duel',
      'F: Inferno fire cone (10 m) + fireball finisher (free) · fire damage builds FIRESTORM: full = 360° fire nova on F',
    ],
    hpMult: 1.15,
    speedMult: 1,
    accelMult: 1,
    dashPowerMult: 1,
    slamMult: 1,
    // Classic buff (by request, mainly slam): +5.5% damage per Packed Ice level past 4: x1.33 at Packed Ice 10, easing
    // toward x1.66 at very high levels (soft(), never past +12 levels).
    // Sim high-tier 1-target 1259 -> 1663, cluster 5188 -> 6880; fresh / mid unchanged (docs/balance.md).
    iceGrowth: 0.055,
    fAbility: 'fire',
    knockResist: 0.8, // heavy pro plow: a diver that shouldn't bounce off its target
  },
  volt: {
    id: 'volt',
    name: 'VOLT-9',
    icon: '⚡',
    tagline: 'A quick, twitchy rover under a crackling coil tower. No blade, all voltage.',
    pitch: 'Fast and fragile: hit from range, keep moving, never park next to a bot.',
    kit: {
      space: 'hold: ARC LANCE, lightning that chains through a crowd',
      e: 'STATIC FIELD: a stun field that rides with you for a moment',
      f: 'THUNDERCLAP: a lightning blast around you (costs a little HP)',
      ult: 'SUPERCELL: damage fills the bar; full, F calls three waves of sky lightning',
    },
    traits: ['True ranged: the Arc Lance reaches 14 m (~20 m late) and you reverse at 80% speed while it fires', 'Duel: the lance hits 40% softer bumper to bumper (full again 5 m out): keep your distance', '+12% speed, +25% acceleration, +20% dash', '+15% damage (overcharged coils), -5% HP', 'SPACE (hold): Arc Lance chains lightning through up to 7 bots, can PARALYSE, and grounds into lone bots for 1.75x, bosses for 2.6x · E: Static Field, a pulsing stun field that rides with you for 2.5 s', 'F: Thunderclap storm (free, costs HP) · damage builds SUPERCELL: 3 waves of sky lightning'],
    hpMult: 0.95,
    speedMult: 1.12,
    accelMult: 1.25,
    dashPowerMult: 1.2,
    slamMult: 1.15,
    fAbility: 'zap',
    noBall: true,
    knockResist: 1,
  },
  brute: {
    id: 'brute',
    name: 'BRUTUS',
    icon: '🦏',
    tagline: 'Tracked wrecking mech. Two piston fists, two buzzsaws, no patience.',
    pitch: 'A heavy brawler: get in close, keep punching, shrug off the hits.',
    kit: {
      space: 'hold: WRECKING FIST, a nonstop punch combo',
      e: 'SAW CHARGE: buzzsaws out, rip through everything in a line',
      f: 'GROUND POUND: a shockwave that hammers every bot around you',
      ult: 'EARTHQUAKE: damage fills the bar; full, F rolls three shockwaves out',
    },
    traits: ['+35% HP, +20% damage', 'Heavy: takes half knockback and pull', '-8% acceleration, -10% dash', 'SPACE (hold): rapid Wrecking Fist combo, no cooldown: every landed jab staggers and cracks armour; E: Saw Charge', 'F: Ground Pound shockwave (free)', 'Damage builds EARTHQUAKE: full = 3 rolling shockwaves'],
    hpMult: 1.35,
    speedMult: 1,
    accelMult: 0.92,
    dashPowerMult: 0.9,
    slamMult: 1.2,
    fAbility: 'pound',
    noBall: true,
    knockResist: 0.5, // the close tank: half knockback, so it stays in your face
  },
  isotope: {
    id: 'isotope',
    name: 'ISOTOPE',
    icon: '☢️',
    tagline: 'A nuclear flatbed with a glowing reactor on its back. No blade; everything it hoses glows, then falls apart.',
    pitch: 'Poison the field: soak bots in radiation and let it burn while you move on.',
    kit: {
      space: 'hold: RAD SPRAYER, a toxic hose; dosed bots glow, burn and take more damage',
      e: 'FALLOUT TRAIL: lay toxic puddles that grip and burn',
      f: 'MELTDOWN: a toxic blast around you that leaves a glowing pool',
      ult: 'NUKE: radiation damage fills the ☢ bar; full, F drops a nuke',
    },
    traits: ['Specialist: zone control, damage over time and tank-buster', 'Irradiated bots take +30% damage, burn, and hit you 20% softer (lead lining)', 'Tank-buster: radiation burn also eats 0.5% of max HP per second (bots counted up to 1500 HP; the bigger the plow, the harder it burns)', '+5% speed, +20% HP', 'SPACE (hold): Rad Sprayer soaks bots in a RAD DOSE that burns for 8-15 s and spreads · E: Fallout Trail of gripping toxic puddles for 4 s', 'F: Meltdown blast + fallout pool (free) · radiation builds Critical Mass: full = NUKE on F'],
    hpMult: 1.2, // ISOTOPE buff by request (secondary to the Rad Sprayer): 1.1 -> 1.2
    speedMult: 1.05,
    accelMult: 1,
    dashPowerMult: 1,
    slamMult: 1,
    fAbility: 'meltdown',
    noBall: true,
    knockResist: 0.85, // lead-lined reactor: a little ballast
  },
  arsenal: {
    id: 'arsenal',
    name: 'ARSENAL',
    icon: '🎯',
    tagline: 'Two giant front wheels, a hovering gyro core and a magnetic laser emitter on the nose. No blade, no snowball: a mid-range disruptor that keeps the fight at the end of its beam.',
    pitch: 'Keep them at the end of your beam: pin bots with the laser, shove them back, pull them in.',
    kit: {
      space: 'hold: MAG LASER, a piercing beam that tugs bots toward you',
      e: 'MAG REPULSOR: a forward wave, a big hit and a big shove',
      f: 'POLARITY BURST: drag every bot nearby into one point, then detonate',
      ult: 'SINGULARITY: damage fills the bar; full, F opens a black hole',
    },
    traits: ['No snowball: SPACE = Mag Laser (hold: ~12 fat laser bolts a second straight off the nose, out to ~10 m, piercing every bot in line and tugging them in)', 'E = Mag Repulsor (forward wave, big hit + knockback) · F = Polarity Burst', '+10% speed, -10% HP', 'Damage builds SINGULARITY: a black hole that swallows the fight, 40 m pull'],
    hpMult: 0.9,
    speedMult: 1.1,
    accelMult: 1.1,
    dashPowerMult: 1,
    slamMult: 1,
    fAbility: 'missiles',
    noBall: true,
    knockResist: 1,
  },
  revenant: {
    id: 'revenant',
    name: 'PHANTOM',
    icon: '💀',
    tagline: 'A spectral reaper-car: floating armour, twin wraith claws and a reliquary of stolen souls. It reaps the living and leads the dead.',
    pitch: 'Haunt them, steal their souls, then reap the pile.',
    kit: {
      space: 'hold: REAP, wraith claws rake both sides; every third swing is a big one',
      e: 'PHASE: go spectral through bots (nothing touches you), then a ghostfire blast',
      f: 'SOUL GRASP: spend 3 souls; chains yank every Haunted bot to you',
      ult: 'THE WILD HUNT: damage fills the ⚰️ bar; full, F rides out with spectral riders',
    },
    traits: [
      'Specialist: a hit-and-run reaper. Haunt bots by phasing THROUGH them, then reap the pack; base HP (the Classic has +15%), +8% speed, no real ranged attack',
      'SOULS (0-10, the Reliquary): +1 a wreck (bosses / rivals +2), +1 a bot phased through (max 3 a Phase) · Duel: +1 per 10% of the foe\'s HP you deal',
      'SOUL SIPHON (passive): every hit you land repairs you by 6% of the damage dealt (3% in the Duel; not THE WILD HUNT)',
      'HAUNT (passive): a bot you phase through is chained to you for 6 s and takes +25% damage from you; wrecked while Haunted it drops a soul and rises as a SHADE that charges the nearest bot and bursts in ghostfire',
      'SPACE (hold): REAP, wraith claws rake left and right (~2.5 a second, 7 m, 140°); every third is a big Reap after a longer wind-up (both claws, wider, triple damage, hits Haunted bots twice)',
      'E: PHASE, 1.2 s spectral (+30% speed, nothing touches you, no pulls or knockback), then MANIFEST: a ghostfire shockwave that grows with the souls taken in the Phase',
      'F: SOUL GRASP (3 souls): chains yank every Haunted bot within 20 m to you and stun it 1 s · damage builds THE WILD HUNT: 7 s phased at the head of 8 spectral riders (+1 per banked soul)',
    ],
    hpMult: 1.12, // below the Classic (1.15): with neutral Duel factors, the least that keeps ISOTOPE's NUKE under 45% of it (tests/balance.test.ts)
    speedMult: 1.08,
    accelMult: 1.05,
    dashPowerMult: 1.1,
    slamMult: 1,
    fAbility: 'grasp',
    noBall: true,
    knockResist: 0.9, // an armoured hull, a little ballast; Phase ignores knockback altogether
  },
};
