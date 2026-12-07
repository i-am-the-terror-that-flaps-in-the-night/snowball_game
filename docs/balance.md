# Balance pass

Numbers from the headless balance sim, `scripts/balance/sim.ts`. Run the report with:

```sh
npm run balance
```

It is a separate vitest config (`scripts/balance.config.ts`), so it is not part of `npm test`. A few invariants from
it do run in `npm test`: `tests/balance.test.ts`.

## What the sim measures

The sim builds the real `Combat` (every plow kit, the ultimates and the Duel damage path) on fake plows, with no
browser, and drives it at 60 Hz:

- **Rotation.** Every F ability goes off when it is ready, ARSENAL holds its SPACE weapon (now the Mag Laser) and fires its E (now the Mag Repulsor) on cooldown.
  The Plow drives slam, whirl and dash, and the sim has no snow field or driving, so these three are scheduled from an
  engagement model (`MELEE` in sim.ts). The blade gathers 5 m³/s of snow while fighting (about half the open-field
  rate) times Snow Compactor. You slam once the ball reaches 80% of max radius, whirl on every recharge holding a
  half-size ball, and land a dash strike on every second dash.
- **1-target DPS.** Sustained damage on one stationary bot 4.5 m ahead over 60 s, with the ultimate held back. The
  "vs plow mean" column compares against the mean of the four snowball plows (ARSENAL is compared, not averaged).
- **Cluster DPS.** The same, on 6 bots packed ahead of the plow.
- **Ult fill.** Average seconds of the full rotation to fill the meter, in two fights:
  - *fight*: five finite-HP bots in reach (80 / 200 / 500 HP per tier), each wrecked bot replaced 1 s later. Overkill
    counts for nothing, as in the game.
  - *boss*: one huge-HP target, where nothing is overkill (the damage-limited end).
- **Ult dmg.** Total damage of the ultimate plus its aftermath (fire field, burns, fallout pool) over 8 s on 8 bots
  spread 3 to 17 m around the plow, minus the same 8 s without it. Also how many of the 8 it touched.
- **Duel TTK.** The attacker runs the full rotation (ultimate used when full) against a parked, same-tier plow of each
  of the 5 kinds, 5.1 m ahead and facing it. Damage goes through the real `OpponentTarget` and the victim's
  `Combat.hitPlow`: DUEL_DAMAGE_SCALE, the Brawl hit cap, ability diminishing returns, i-frames, `direct`
  'round'/'beam', shields, Iron Hide and Second Wind. The table shows the average over the 5 defenders, and the
  fastest kill. The minigun line pads the victim's HP so it can't die, which is why the old numbers run past max HP.

**Tiers.** Fresh is every level 0 with no gear. Mid is Engine / Armor / Packed Ice / Hopper at 4, the plow's own line
at 3, and item level 3 commons and rares: Steel Wedge, Scrap Recycler, Turbine Fan, Pack Compactor, Repair Drone (the Adrenaline Shot before the gear reshape
below).
High is the core four at 10, the line at 8, and item level 8 legendaries and epics: Avalanche Blade, Phoenix Plating,
Jet Turbine, Overclock Chip, Repair Drone. Phoenix Plating gives everyone Second Wind at high tier. Duel TTKs there
include that 1.5 s save. With it turned off, the fastest high-tier kill is 4.2 s (ARSENAL vs VOLT-9).

**Multi-equip.** Gear is no longer one item per slot: every owned item can be equipped at once. The sim tiers still
wear five items (one per slot), so the tables below don't include a fully stacked plow. For reference, a Classic with
the high-tier core and line but all 16 items at ★8 (instead of five) gets: blade width 2.6 -> 4.6 m, damage taken
x1.0 -> x0.75, dash cooldown 1.25 -> 0.56 s, whirl cooldown 3.1 -> 1.3 s, whirl damage 10 -> 32, ram damage 14 -> 45,
15% lifesteal, Ice Shield and Frost on top of Avalanche. In the sim that is about +5 to 15% single-target DPS and +1
to 27% cluster DPS depending on the plow, and in a mirror where both duellists are fully stacked TTKs go up (more
armour and lifesteal), e.g. Brute 5.1 -> 8.7 s. The Duel catch-up already values every equipped item at cost (the
high-tier garage goes from about 100k to 140k), so a weaker garage still gets the whole gap in coins.

## Before

#### fresh

| plow | HP | 1-target DPS (vs plow mean) | cluster DPS | ult fill: fight / boss (s) | ult dmg, bots hit (vs mean) | duel TTK avg (vs mean) / min (s) |
|---|---|---|---|---|---|---|
| classic | 150 | 85 (+23%) | 368 | 17.5 / 12.1 | 3395, 6 (+38%) | 3.6 (-20%) / 2.9 |
| volt | 102 | 77 (+12%) | 301 | 9.2 / 12.0 | 2125, 8 (-14%) | 6.1 (+35%) / 6.0 |
| brute | 162 | 59 (-14%) | 256 | 12.5 / 17.1 | 2304, 8 (-6%) | 5.9 (+30%) / 2.9 |
| isotope | 132 | 55 (-20%) | 182 | 16.0 / 32.8 | 3376, 8 (+37%) | 5.3 (+16%) / 2.9 |
| arsenal | 108 | 134 (+94%) | 204 | 8.3 / 7.7 | 1100, 5 (-55%) | 1.8 (-61%) / 1.3 |

Duel minigun alone, 2 s held: 73 HP of a 150-HP Classic; 73 of a 108-HP ARSENAL mirror.

#### mid

| plow | HP | 1-target DPS (vs plow mean) | cluster DPS | ult fill: fight / boss (s) | ult dmg, bots hit (vs mean) | duel TTK avg (vs mean) / min (s) |
|---|---|---|---|---|---|---|
| classic | 325 | 468 (+16%) | 1852 | 4.8 / 1.8 | 18557, 6 (+63%) | 2.5 (-7%) / 2.2 |
| volt | 221 | 424 (+5%) | 2088 | 2.1 / 2.3 | 9715, 8 (-15%) | 3.1 (+13%) / 2.5 |
| brute | 351 | 398 (-1%) | 2038 | 1.9 / 2.5 | 9360, 8 (-18%) | 3.2 (+17%) / 2.9 |
| isotope | 286 | 322 (-20%) | 1487 | 2.1 / 3.6 | 14977, 8 (+31%) | 4.1 (+48%) / 3.2 |
| arsenal | 234 | 784 (+94%) | 1269 | 2.2 / 1.4 | 4360, 5 (-62%) | 0.8 (-71%) / 0.7 |

Duel minigun alone, 2 s held: 397 HP of a 325-HP Classic; 292 of a 234-HP ARSENAL mirror.

#### high

| plow | HP | 1-target DPS (vs plow mean) | cluster DPS | ult fill: fight / boss (s) | ult dmg, bots hit (vs mean) | duel TTK avg (vs mean) / min (s) |
|---|---|---|---|---|---|---|
| classic | 500 | 1312 (-31%) | 5529 | 1.5 / 0.8 | 50195, 6 (+71%) | 3.4 (+4%) / 3.2 |
| volt | 340 | 2638 (+39%) | 14781 | 0.7 / 0.5 | 24956, 8 (-15%) | 2.9 (-9%) / 2.6 |
| brute | 540 | 1546 (-18%) | 8828 | 0.8 / 1.2 | 23069, 8 (-22%) | 3.9 (+21%) / 3.4 |
| isotope | 440 | 2084 (+10%) | 12047 | 0.8 / 0.6 | 38095, 8 (+30%) | 3.9 (+21%) / 3.9 |
| arsenal | 360 | 4115 (+117%) | 11303 | 0.7 / 0.3 | 10644, 5 (-64%) | 2.0 (-37%) / 2.0 |

Duel minigun alone, 2 s held: 1109 HP of a 500-HP Classic; 867 of a 360-HP ARSENAL mirror.

## After

#### fresh

| plow | HP | 1-target DPS (vs plow mean) | cluster DPS | ult fill: fight / boss (s) | ult dmg, bots hit (vs mean) | duel TTK avg (vs mean) / min (s) |
|---|---|---|---|---|---|---|
| classic | 150 | 78 (+14%) | 334 | 24.1 / 17.0 | 2722, 6 (+10%) | 6.3 (-10%) / 4.8 |
| volt | 102 | 72 (+5%) | 275 | 24.1 / 32.1 | 2318, 8 (-6%) | 7.5 (+8%) / 6.3 |
| brute | 162 | 65 (-6%) | 287 | 25.0 / 30.0 | 2664, 8 (+8%) | 6.8 (-2%) / 6.2 |
| isotope | 132 | 60 (-13%) | 201 | 22.5 / 45.7 | 2592, 8 (+5%) | 6.8 (-2%) / 6.2 |
| arsenal | 108 | 64 (-7%) | 100 | 22.9 / 26.4 | 2040, 6 (-17%) | 7.3 (+5%) / 6.0 |

Duel minigun alone, 2 s held: 17 HP of a 150-HP Classic; 17 of a 108-HP ARSENAL mirror.

#### mid

| plow | HP | 1-target DPS (vs plow mean) | cluster DPS | ult fill: fight / boss (s) | ult dmg, bots hit (vs mean) | duel TTK avg (vs mean) / min (s) |
|---|---|---|---|---|---|---|
| classic | 325 | 429 (+14%) | 1692 | 23.0 / 9.7 | 11161, 6 (+9%) | 6.8 (-7%) / 6.0 |
| volt | 221 | 341 (-9%) | 1576 | 23.0 / 28.9 | 9804, 8 (-5%) | 8.0 (+10%) / 6.5 |
| brute | 351 | 403 (+8%) | 2069 | 14.2 / 18.7 | 9648, 8 (-6%) | 6.4 (-11%) / 5.9 |
| isotope | 286 | 327 (-13%) | 1514 | 12.9 / 22.8 | 12735, 8 (+24%) | 8.1 (+11%) / 7.0 |
| arsenal | 234 | 302 (-19%) | 501 | 25.9 / 23.5 | 8040, 6 (-22%) | 7.1 (-2%) / 6.3 |

Duel minigun alone, 2 s held: 48 HP of a 325-HP Classic; 0 of a 234-HP ARSENAL mirror.

#### high

| plow | HP | 1-target DPS (vs plow mean) | cluster DPS | ult fill: fight / boss (s) | ult dmg, bots hit (vs mean) | duel TTK avg (vs mean) / min (s) |
|---|---|---|---|---|---|---|
| classic | 500 | 1354 (-5%) | 5676 | 27.2 / 14.5 | 27603, 6 (+9%) | 6.9 (-1%) / 6.3 |
| volt | 340 | 1603 (+12%) | 8254 | 26.7 / 26.3 | 24522, 8 (-3%) | 7.2 (+3%) / 5.4 |
| brute | 540 | 1531 (+7%) | 8743 | 22.8 / 23.2 | 22680, 8 (-11%) | 7.0 (0%) / 5.2 |
| isotope | 440 | 1227 (-14%) | 6888 | 21.6 / 27.7 | 32494, 8 (+28%) | 7.3 (+5%) / 6.7 |
| arsenal | 360 | 1372 (-4%) | 2499 | 31.9 / 24.3 | 19584, 6 (-23%) | 6.5 (-7%) / 5.7 |

Duel minigun alone, 2 s held: 88 HP of a 500-HP Classic; 0 of a 360-HP ARSENAL mirror.

## What changed and why

**ARSENAL was double everyone else's damage at every tier** (1-target +98% / +97% / +119%). Its minigun alone did
what another plow's whole F kit does, and missile count doubled with upgrades (4 to 8 at level 8, 10 max).

- Minigun 9 + 3.5/level dmg × 7 + 0.6/level rounds/s became 4 + 1.3/level × 6 + 0.4/level.
- Laser 120 + 40/level dps became 70 + 25/level, recharge 3 + 3e^-L/4 s became 5 + 2e^-L/4 s.
- Missiles 55 + 18/level became 34 + 11/level. Count is now 4 to 8, one more every 2.5 soft levels instead of 1.5.
  Recharge 3.5 + 3e^-L/4 became 5.5 + 2e^-L/4.
- Result: 7% / 19% / 4% under the snowball plows. It is ranged, so it should sit a little under them.

**Late game diverged (high-tier spread -30% to +37%).** Overclock (legendary) halves every cooldown. That nearly
doubles the cooldown-bound kits (Thunderclap, Meltdown pools) but not Inferno, whose 1.4 s of flame doesn't shrink.

- Inferno: burn dps 45 + 26/level became 40 + 30/level, recharge 2.5 + 3.5e^-L/4 became 3.2 + 2.8e^-L/8.
  Weaker fresh (+25% became +14%), less of a mid-game spike, and it keeps up late (-30% became -4%).
- Thunderclap: 70 + 30/level became 70 + 26/level, recharge 3 + 3e^-L/4 became 4.5 + 1.5e^-L/4. It is still 6 s
  fresh but no longer reaches 1.8 s with Overclock. Storm strikes went from 7 to 6.
- Meltdown: 110 + 40/level became 125 + 44/level, pool 22 + 12/level dps became 26 + 14/level. Overlapping fallout
  pools no longer stack. At high tier, four 10 s pools from a 2.3 s Meltdown were stacking 4× on one bot, which made
  the late game a pool-stacking contest. Now each bot takes one dose per tick.
- Ground Pound: 160 + 55/level became 185 + 50/level (BRUTUS was 13% under fresh).
- Result: within ±15% of the mean at every tier.

**Ultimate meters filled in seconds once upgraded** (mid 1.4 to 4.8 s, high 0.3 to 1.5 s). Each meter was a fixed
amount of damage, while damage dealt grows about 20× by the high tier.

- New `PlayerStats.ultPower` = Packed Ice multiplier × (1 + 0.35 × the F-ability upgrade's level curve), 1 on a fresh
  plow. Every meter is now `base × ultPower / cooldownMult` (`ultCharge` in combat/ultimates.ts). It grows with the
  pilot, and with Overclock, which speeds up every ability and so the damage.
- Bases were re-tuned for about 25 s fresh in the five-bot fight: FIRESTORM 700 became 870, NUKE 900 became 1500,
  SUPERCELL 900 became 2300, EARTHQUAKE 900 became 1800, ORBITAL 1000 became 1700 (MISSILE STORM later dropped to 1200: it charges about 30% faster).
- Fight fills are now 21 to 32 s at every tier, except BRUTUS / ISOTOPE at mid (13 to 14 s: Buzzsaws and Rad Aura
  unlock and hit every bot in reach). Boss fills are 10 to 46 s. Everything is over the 12 s floor at high tier.
- Inferno is all burst and only fire fills the FIRESTORM meter, so the Classic sits furthest from its boss time (fight
  24 s, boss 17 s fresh).

**Ultimates weren't comparable.** Fresh: ORBITAL STRIKE 1100 next to FIRESTORM / NUKE ~3400. High: FIRESTORM 50k,
because it scaled with Inferno's burn dps, the steepest curve in the game.

- ORBITAL STRIKE marks 6 targets instead of 5, at 10× missile damage instead of 4× (missiles got much weaker).
- NUKE is 2.6× Meltdown (was 4×), and its pool lasts 1.5× pool time (was 2×).
- FIRESTORM uses its own storm dps = fresh burn dps × the Inferno part of `ultPower`, so it grows like the other
  ultimates. Its nova and burning ground (3 s, was 4) both run on storm dps, and so do the burns it lights.
- SUPERCELL is 1.2× clap damage per wave (was 1.1).
- Result: every ultimate within -23% to +28% of the tier mean. ORBITAL is single-target-ish, so it has the lowest total
  on a spread-out crowd.

**Duel kills were too fast and uneven** (ARSENAL 0.8 s average at mid, classic 2.2 s fastest). The minigun's
`direct: 'round'` skips i-frames and diminishing returns, and that fix for a real bug stays. Instead:

- DUEL_ROUND_SCALE = 0.8 (0.7 after the follow-up below) is applied to minigun rounds against a plow, on top of the rest. With the minigun nerf, 2 s of
  held fire takes 11 to 18% of a same-tier Classic (it was 49% to over 200%).
- DUEL_DAMAGE_SCALE went from 0.6 to 0.45. Ability diminishing returns kick in at 15% of max HP (was 20%) and decay
  over 2 s (was 1.5 s). Tick-heavy kits (Inferno burns, saws, laser, storms) shred a lone human the most.
- DUEL_POWER_DAMP = 0.4: PvP damage is divided by the attacker's `ultPower` ^ 0.4. Upgrades multiply damage about 20×
  on about 3× the HP, so without it a late-game duel ended in under 3 s. Both duelists have equal garages after the
  catch-up, so it does not favour either side.
- Result: average TTK 6.3 to 8.1 s at every tier, each plow within ±12% of the tier mean, fastest kill 4.8 s.

## Follow-up: after the gear reshape

The gear list was reshaped so each stat comes from exactly one item (see [progression.md](progression.md#gear)). That
took the free plating off Phoenix Plating and the nitro / whirl off Jet Turbine, so high-tier plows got a little
squishier and ARSENAL's fastest Duel kill dropped to 3.9 s (against VOLT-9), under the 4 s floor in
`tests/balance.test.ts`. ARSENAL was already the fastest killer at that tier, so DUEL_ROUND_SCALE went from 0.8 to
0.7 rather than putting plating back on a chassis item. The mid-tier sim loadout swaps the removed Adrenaline Shot
for the Repair Drone. Current numbers:

#### fresh

| plow | HP | 1-target DPS (vs plow mean) | cluster DPS | ult fill: fight / boss (s) | ult dmg, bots hit (vs mean) | duel TTK avg (vs mean) / min (s) |
|---|---|---|---|---|---|---|
| classic | 150 | 78 (+14%) | 334 | 24.1 / 17.0 | 2722, 6 (+10%) | 6.3 (-11%) / 4.8 |
| volt | 102 | 72 (+5%) | 275 | 24.1 / 32.1 | 2318, 8 (-6%) | 7.5 (+7%) / 6.3 |
| brute | 162 | 65 (-6%) | 287 | 25.0 / 30.0 | 2664, 8 (+8%) | 6.8 (-3%) / 6.2 |
| isotope | 132 | 60 (-13%) | 201 | 22.5 / 45.7 | 2592, 8 (+5%) | 6.8 (-3%) / 6.2 |
| arsenal | 108 | 64 (-7%) | 100 | 22.7 / 26.4 | 2040, 6 (-17%) | 7.8 (+11%) / 6.9 |

Duel minigun alone, 2 s held: 15 HP of a 150-HP Classic; 15 of a 108-HP ARSENAL mirror.

#### mid

| plow | HP | 1-target DPS (vs plow mean) | cluster DPS | ult fill: fight / boss (s) | ult dmg, bots hit (vs mean) | duel TTK avg (vs mean) / min (s) |
|---|---|---|---|---|---|---|
| classic | 325 | 436 (+15%) | 1716 | 23.4 / 9.7 | 11161, 6 (+9%) | 6.1 (-15%) / 5.2 |
| volt | 221 | 338 (-11%) | 1604 | 22.7 / 29.5 | 9804, 8 (-5%) | 8.4 (+18%) / 6.1 |
| brute | 351 | 409 (+8%) | 2093 | 13.9 / 18.7 | 9648, 8 (-6%) | 6.3 (-13%) / 5.9 |
| isotope | 286 | 333 (-12%) | 1541 | 13.0 / 22.8 | 12735, 8 (+24%) | 7.6 (+6%) / 6.3 |
| arsenal | 234 | 299 (-21%) | 498 | 26.0 / 23.9 | 8040, 6 (-22%) | 7.4 (+3%) / 6.7 |

Duel minigun alone, 2 s held: 42 HP of a 325-HP Classic; 0 of a 234-HP ARSENAL mirror.

#### high

| plow | HP | 1-target DPS (vs plow mean) | cluster DPS | ult fill: fight / boss (s) | ult dmg, bots hit (vs mean) | duel TTK avg (vs mean) / min (s) |
|---|---|---|---|---|---|---|
| classic | 500 | 1259 (-4%) | 5188 | 21.6 / 14.5 | 27603, 6 (+9%) | 7.2 (+3%) / 6.3 |
| volt | 340 | 1423 (+8%) | 8086 | 29.1 / 28.3 | 24522, 8 (-3%) | 7.4 (+5%) / 6.8 |
| brute | 540 | 1447 (+10%) | 8277 | 24.4 / 24.9 | 22680, 8 (-11%) | 6.6 (-6%) / 5.3 |
| isotope | 440 | 1136 (-14%) | 6398 | 20.3 / 27.7 | 32494, 8 (+28%) | 7.4 (+6%) / 6.3 |
| arsenal | 360 | 1353 (+3%) | 2480 | 32.4 / 24.7 | 19584, 6 (-23%) | 6.5 (-8%) / 5.6 |

Duel minigun alone, 2 s held: 86 HP of a 500-HP Classic; 0 of a 360-HP ARSENAL mirror.

## Current numbers (ARSENAL's PvE bonus cut to 1.5x)

The tables in the sections above predate the ARSENAL buff commits (cone blast, plate pierce, Mag Shotgun range / rate,
Repulsor cooldown). After those, with every ARSENAL weapon hitting bots 3x as hard (`PVE_MULT`), it out-damaged the
snowball plows about 3x on one target (+194% / +211% / +231% by tier) and doubled their ultimate damage. The bot sweep
(`scripts/omega-probe.mjs`) showed it in real runs too: fresh, it cleared The Omega Works in 72 s against 177-256 s for
the others, and at mid / high it finished most arenas 10-25% faster while barely getting hit.

`PVE_MULT` is now 1.5 (the Duel never used it), and the SINGULARITY meter's matching divisor (`PVE_ULT`,
`ultimates.ts`) went from 2.4 to 1.75 so it still fills in about 16 s fresh. ARSENAL keeps an edge on single targets
(no ball shield, no slam / whirl, less HP); its cluster damage is now in line with the others.

Damage alone barely moved its real clear times (wave pacing sets most of a run): the sweep showed its edge was
safety, killing from 11 m and reeling bots into point-blank, so it was rarely hit. The Mag Shotgun's base reach went
11 m -> 8 m (full damage still to 6 m). One ARSENAL-only sweep after both changes, against the other four plows:
fresh it now clears arenas 1-4 at the fast end of the pack (Rust Basin 66 s vs 77-100 s; it was 47 s), mid it is
level on the Plaza / Omega Works (54 / 49 s vs 55-80 / 50-81 s) and ~15% quicker on Rust Basin / Thermal Divide, high
it is level everywhere. It still clears the last two arenas fresh in ~90 s against the others' 3-4 minutes, but
nobody plays those without upgrades.

The distinct-primaries pass (Rad Dose, Arc Lance chains + paralysis, Wrecking Fist stagger, Magnetic Reel, strip
scrap) left the sim's numbers unchanged: its dummies have 10M HP and stand still, so lingering doses, reels and shed
shards barely register.

#### fresh

| plow | HP | 1-target DPS (vs plow mean) | cluster DPS | ult fill: fight / boss (s) | ult dmg, bots hit (vs mean) | duel TTK avg (vs mean) / min (s) |
| classic | 150 | 78 (+5%) | 334 | 24.1 / 17.0 | 2722, 6 (-13%) | 6.3 (-7%) / 4.8 |
| volt | 102 | 67 (-10%) | 272 | 20.7 / 39.4 | 2832, 8 (-9%) | 6.1 (-10%) / 4.7 |
| brute | 162 | 82 (+10%) | 333 | 20.7 / 27.1 | 2850, 8 (-8%) | 6.7 (-1%) / 5.7 |
| isotope | 132 | 71 (-5%) | 248 | 22.5 / 39.9 | 2908, 8 (-7%) | 7.7 (+14%) / 7.0 |
| arsenal | 108 | 114 (+52%) | 358 | 15.9 / 18.7 | 4256, 8 (+37%) | 7.0 (+4%) / 5.5 |

#### mid

| plow | HP | 1-target DPS (vs plow mean) | cluster DPS | ult fill: fight / boss (s) | ult dmg, bots hit (vs mean) | duel TTK avg (vs mean) / min (s) |
| classic | 325 | 436 (+21%) | 1716 | 23.4 / 9.7 | 11161, 6 (-9%) | 6.1 (-13%) / 5.2 |
| volt | 221 | 291 (-19%) | 1490 | 20.5 / 38.3 | 11166, 8 (-9%) | 7.2 (+3%) / 5.8 |
| brute | 351 | 412 (+14%) | 1747 | 19.3 / 21.4 | 11127, 8 (-9%) | 6.1 (-13%) / 5.9 |
| isotope | 286 | 305 (-15%) | 1338 | 15.8 / 30.7 | 10846, 8 (-11%) | 9.1 (+29%) / 8.3 |
| arsenal | 234 | 568 (+57%) | 2139 | 17.1 / 15.9 | 16773, 8 (+37%) | 6.6 (-6%) / 5.6 |

#### high

| plow | HP | 1-target DPS (vs plow mean) | cluster DPS | ult fill: fight / boss (s) | ult dmg, bots hit (vs mean) | duel TTK avg (vs mean) / min (s) |
| classic | 500 | 1259 (-15%) | 5188 | 21.6 / 14.5 | 27603, 6 (-8%) | 7.2 (+9%) / 6.3 |
| volt | 340 | 1433 (-4%) | 7497 | 26.4 / 33.1 | 27874, 8 (-8%) | 7.3 (+10%) / 6.7 |
| brute | 540 | 1673 (+12%) | 7323 | 27.3 / 24.9 | 28048, 8 (-7%) | 5.3 (-21%) / 5.1 |
| isotope | 440 | 1591 (+7%) | 7736 | 26.1 / 30.1 | 26451, 8 (-12%) | 7.3 (+9%) / 6.6 |
| arsenal | 360 | 2472 (+66%) | 7611 | 26.0 / 16.8 | 40855, 8 (+35%) | 6.2 (-7%) / 6.0 |

The four snowball plows sit within about ±20% of each other and every Duel kill takes at least 4.7 s (floor 4 s).

## Follow-up: Hard mode sweep, reel removed, grounded arc, Hard scaling

A Hard sweep (mid / high garages, every arena) after the ARSENAL nerfs showed three things:

- **ARSENAL was still the safest plow on Hard** (fastest on every arena at mid, usually 0 HP lost) thanks to the
  Magnetic Reel pinning bots in front of its nose. The reel is gone: a point-blank blast shoves again, a far one
  nudges. On the rerun it takes real damage (434 HP on Hard Plaza at mid, was 0).
- **VOLT-9 crawled through big bosses** (51-56 s on the Plaza / Omega Works Hard bosses at mid, others 22-40 s): its
  2.1-damage arc ticks were eaten by boss armour 6-8. GROUNDED ARC: on a boss, or on a bot with nothing to chain to,
  the arc does 1.75x and faces half armour (bots only; Duel unchanged). The sim's lone dummy always counts as
  grounded, so VOLT's single-target row reads +19% / +26% / +39% by tier (its `balance.test.ts` match-ARSENAL band
  is 25% instead of 18% for that reason).
- **Hard barely bit a late-game garage** (18-56 s clears, bosses in 1-16 s, about the same as normal). Hard now
  scales with the pilot past mid-game (see [modes.md](modes.md)): a late-game garage faces about x1.75 bot HP and
  x1.4 bot damage on top of Hard's own. On the rerun the late-game Plaza / Omega Works Hard clears went from about 50 s
  to 60-79 s, bosses took about twice as long, and HP lost roughly doubled.

## Correction: the sweeps' autopilot never fired three primaries

Until commit `4f80f0f`, `scripts/omega-probe.mjs` only pressed SPACE when it held a snowball (0.5 m+), so in every
sweep before it VOLT-9, BRUTUS and ISOTOPE never used their Arc Lance, Wrecking Fist or Rad Sprayer (ARSENAL had its
own branch and always fired). Read the earlier sweep numbers in this file with that in mind:

- ARSENAL's lead in the sweeps was overstated: it was the only vehicle shooting. Its PvE-bonus cut still stands on the
  balance sim's evidence (3x everyone else, with every weapon firing).
- VOLT-9's "slow bosses" were mostly the autopilot not attacking; the GROUNDED ARC buff was made on that evidence.

With the autopilot fixed (normal mode, mid garage, one run each) the five plows clear every arena within a few
seconds of each other (Plaza 51-63 s, Omega Works 49-62 s), and on Hard (mid and high garage, 60 runs, no errors)
the late arenas take 69-92 s at mid with bosses at 20-31 s, and 47-60 s at high with bosses at 8-14 s.

Replicate runs (3 per plow, Plaza / Omega Works, mid) separated noise from signal: BRUTUS's slow first Plaza run was
noise, but VOLT-9 was the slowest in every run, its boss fights about twice as long as the Classic's or ARSENAL's.
The Arc Lance only locks a boss inside a 60° cone within 9 m, and THE DONALD and Ω charge, leap and climb, so
VOLT-9 got a BOSS LOCK (wide cone and a 3 m hold on bosses; see [plows.md](plows.md)).

## Follow-up: VOLT-9 buff

VOLT-9 had the lowest HP (0.85x) and the lowest crowd damage at fresh / mid of the five, trailed on Plaza / Omega
Works (normal and Hard), and its boss rounds ran ~30 s on Hard. By request the buff is **mainly primary (Arc Lance)
damage**, and VOLT is not meant to be the top late-game damage dealer (ARSENAL is). Final buff:

- HP 0.85x -> 0.95x.
- Arc Lance chain hops at 60% of the arc (was 50%).
- Arc Lance 2.1 -> 2.7 damage per 0.15 s tick (+29%, chain hops and GROUNDED ARC included).
- Static Field pulse back to 14 (an interim 18 was reverted: the buff belongs on the primary).

Sim (`npm run balance`, fresh / mid / high; before = Arc 2.1, Static 18): HP 114 / 247 / 380; 1-target 83 -> 87 /
387 -> 423 / 2034 -> 2337; cluster 304 -> 284 / 1642 -> 1629 / 7999 -> 8789; ult fill (fight) 20.5 -> 19.4 / 19.1 ->
19.2 / 26.1 -> 26.0 s; fastest Duel kill 4.4 -> 5.3 / 6.0 -> 6.0 / 6.8 -> 6.5 s (floor 4 s; the Static Field was most
of VOLT's fresh Duel burst). ARSENAL stays the top single-target plow at every tier (114 / 568 / 2472).

The sim's lone dummy always gets the GROUNDED ARC (1.75x), so VOLT's table 1-target figure (+36% at high) overstates
it. The report now also prints VOLT with a second bot near the dummy (no grounding, as on a typical bot in a wave):
72 / 287 / 1488 (was 71 / 285 / 1354), at or below ARSENAL's duel-equivalent (76 / 379 / 1648). `tests/balance.test.ts`
measures VOLT that way, so it is back on the same 18% band against ARSENAL as BRUTUS / ISOTOPE (it had 25% for the
lone-dummy artifact), and the spread no longer drags Classic out of the 25% band. VOLT's fresh ult floor is 19 s (was
20): the stronger lance also fills SUPERCELL a little faster (19.4 s).

Sweeps (mid, current autopilot; VOLT 1 run on normal, 2 on Hard; others from the reference sweeps), clear / boss:

| arena | VOLT before | VOLT now | others |
|---|---|---|---|
| a3 normal | 41.3 / 6.0 | 39.6 / 3.1 | classic 37.2, arsenal 37.7, isotope 39.8, brute 46.6 |
| Plaza normal | 64.9 / 19.5 | 59.9 / 16.7 | arsenal ~52, isotope ~54, classic ~57, brute ~58 |
| Omega Works normal | 70.4 / 21.6 | 53.5 / 12.0 | isotope ~51, brute ~51, arsenal ~53, classic ~54 |
| Plaza Hard | 88.8 / 30.1 | 72.8 / 19.4 | arsenal 69.3, isotope 70.5, brute 74.4, classic 80.7 |
| Omega Works Hard | 86.2 / 30.8 | 72.7 / 19.6 | arsenal 70.2, brute 71.1, isotope 81.6, classic 92.0 |

VOLT is now in the pack on Hard and on most normal arenas, still behind ARSENAL on every clear time; on normal Plaza it is last, about 5 s back (single runs there swing 5-10 s). Its boss rounds are now the fastest on Hard, by a few seconds, as the boss-fight
plow. Arc 2.5 left it 6-9 s behind on Omega Works; 2.9 put it ahead of everyone on Hard Plaza.

## Follow-up: Classic buff

The Classic was the weakest plow late: at high it had the lowest single-target (1259, -27%) and cluster DPS (5188),
and it was the slowest plow in the Hard sweeps. By request the buff leans on its primary, the **slam**. Pure slam
multipliers do nothing at high, though: there a full ball takes ~160 s to fill, so the sim lands no slams, and more snow
supply breaks the 4 s Duel floor at fresh. A flat `slamMult` raise was ruled out too (x1.1 already puts mid at +18%,
x1.35 breaks the Duel floor). Final buff:

- New `PlowDef.iceGrowth` (Classic 0.055): each Packed Ice level past `ICE_GROWTH_KNEE = 4` adds 5.5% to the Classic's
  slam-damage stat (`damageMult`, which like Packed Ice and `slamMult` also scales its fire) and its `ultPower`,
  through `soft(levels past 4, 6)`: linear for 6 levels (x1.33 at Packed Ice 10), then easing
  toward +12 levels (x1.66) and never past it. The sim's fresh and mid builds
  are at or below the knee, so only high changes.
- Slam Combo per stack: `0.12 + 0.03 * grow(L, 5)` -> `0.12 + 0.04 * grow(L, 5)` (L3 21% -> 24%, L8 32% -> 39%). The
  sim doesn't model it, but slams and other basic attacks are 25-32% of the Classic's real damage.

Sim (`npm run balance`, Classic, before -> after): fresh and mid rows unchanged (150 HP, 78 (-1%) / 334; 325 HP,
436 (+11%) / 1716). High: 1-target 1259 (-27%) -> 1663 (-9%; about +3% on the honest VOLT figure the tests use),
level with BRUTUS 1673 and ahead of ISOTOPE 1591; cluster 5188 -> 6880 (still last, BRUTUS 7323); ult fill (fight /
boss) 21.6 / 14.5 -> 28.6 / 14.5 s (the meter scales with `ultPower`); FIRESTORM 27603 -> 36712, still under ARSENAL's
40855; Duel TTK 7.3 / 6.8 -> 6.7 / 6.3 s (floor 4 s). `tests/balance.test.ts` passes without band changes. An
`iceGrowth` of 0.035 left the Classic last at high (1516); 0.08 made it the top single-target plow at high on the honest
figures and tied ARSENAL's ult (40852), with no sweep gain over 0.055.

Sweeps (Classic, 1 run per cell; others from the reference sweeps), clear / boss / HP lost:

| arena | Classic before | Classic now | others |
|---|---|---|---|
| Plaza Hard high | 54.5 / 10.6 / 271 | 52.1 / 6.1 / 20 | isotope 47.0, volt 47.4 (pre-buff), brute 51.6, arsenal 53.6 |
| Omega Works Hard high | 58.5 / 10.8 / 197 | 52.3 / 8.8 / 97 | brute 49.6, isotope 54.5, volt 54.8 (pre-buff), arsenal 59.9 |
| Plaza Hard mid | 80.7 / - / 677 | 80.6 / 24.9 / 733 | arsenal 69.3, isotope 70.5, volt ~72.8, brute 74.4 |
| Omega Works Hard mid | 92.0 | 88.6 / 28.4 / 390 | arsenal 70.2, brute 71.1, volt ~72.7, isotope 81.6 |
| a3 normal mid | 37.2 | 42.3 / 3.7 / 32 | arsenal 37.7, volt 39.6, isotope 39.8, brute 46.6 |
| Plaza normal mid | 54.4-59.3 | 60.1 / 10.4 / 130 | arsenal 50-53, isotope 51.5-55.5, brute 55.8-62.9, volt ~59.9 |
| Omega Works normal mid | 51.1-56.4 | 53.3 / 13.0 / 87 | isotope ~49, arsenal 50-57.6, brute 47-62, volt ~53.5 |

At high the Classic moves from last to the middle of the pack (2nd on Hard Omega Works, the quickest boss on Hard
Plaza), fastest at clear time nowhere. The mid rows are unchanged mechanically (apart from Combo), so their differences
are run-to-run noise (~5 s): **Hard mid is not fixed**, the Classic is still the slowest there. A knee of 3 would add
about +5% at mid, but mid is already +11% (report) / +19% (honest), so that needs a multi-run Hard-mid probe first. The
Packed Ice shop label still shows only the shared multiplier, so it understates the Classic past level 4.

## Follow-up: ISOTOPE buff

ISOTOPE had the lowest mid single-target (305, -23%) and cluster DPS (1338) of the five, the slowest mid Duel (9.1 s),
and in bot sweeps it took the most damage of any plow (Hard Plaza mid 641 HP lost and a death; Hard Omega Works mid
81.6 s, the slowest bar the Classic). By request the buff is **mainly its primary, the Rad Sprayer** (as for VOLT-9),
and passing ARSENAL is allowed. Final buff:

- Rad Sprayer damage per 0.12 s tick 1.6 -> 2.4; splash on the other bots in the cone 55% -> 65%.
- Cone half angle 0.75 -> 0.85 rad (43° -> 49°), so it reaches bots sitting about 45° off the nose.
- Reactor (Meltdown) scaling exponent 0.8 -> 0.6: less of the sprayer's power comes from high-level Meltdown, more
  from the base, which shifts it from high toward fresh / mid.
- Half of each spray hit lands on contact (was 35%; the rest is still the RAD DOSE). Real 200-HP bots die faster (the
  slow dose was only ~2% of the damage actually dealt in sweeps) and more of the damage feeds lifesteal.
- Rad Sprayer line (`isoSpray`): `1 + 0.1 * grow(L, 5)` -> `1 + 0.25 * grow(L, 3, 0.25)` (x1.75 at L3, x2.06 at L8;
  was x1.3 / x1.68).
- One secondary change: HP 1.1x -> 1.2x (it brawls inside ~6 m with no shield, range or damage reduction).

Sim (`npm run balance`, ISOTOPE, before -> after, both on top of the Classic buff):

| tier | HP | 1-target DPS | cluster DPS | ult fill fight / boss (s) | Duel TTK avg / min (s) |
|---|---|---|---|---|---|
| fresh | 132 -> 144 | 71 (-11%) -> 80 (-2%) | 248 -> 320 | 22.5 / 39.9 -> 21.8 / 36.0 | 7.7 / 7.0 -> 7.8 / 7.0 |
| mid | 286 -> 312 | 305 (-23%) -> 363 (-11%) | 1338 -> 1697 | 15.8 / 30.7 -> 16.0 / 27.3 | 9.1 / 8.3 -> 9.0 / 8.6 |
| high | 440 -> 480 | 1591 (-12%) -> 1799 (-4%) | 7736 -> 8969 | 26.1 / 30.1 -> 28.7 / 27.8 | 7.4 / 6.6 -> 7.4 / 7.0 |

ISOTOPE is off the bottom of mid single-target (now inside the 25% band) and of cluster DPS at every tier (mid ahead of
VOLT's 1644; high now the best cluster figure, 8969). It stays below ARSENAL on single-target everywhere (+32..+40%) and
keeps the slowest mid Duel; its fastest Duel kill is 7.0 s or more (floor 4 s). NUKE is untouched (26451 at high).
`tests/balance.test.ts` passes without band changes. Smaller variants: spray 2.2 / direct 0.45 / no line or HP change
left mid at -18% and still last, and cost a little at high (the flatter reactor exponent); adding the line reshape and 65% splash gave -13% but no survivability.

Sweeps (ISOTOPE, 1 run per cell after; before = reference sweeps), clear / boss / HP lost:

| arena | ISOTOPE before | ISOTOPE now | others (clear) |
|---|---|---|---|
| a3 normal mid | 39.8 / 7.3 / 77 | 43.8 / 7.3 / 70 | classic 37.2, arsenal 37.7, volt 41.3, brute 46.6 |
| Plaza normal mid | ~53.7 / - / ~272 | 53.0 / 12.9 / 331 | arsenal ~51.6, classic ~56.6, brute ~59.7, volt ~64 |
| Omega Works normal mid | ~50.2 / - / ~178 | 46.1 / 12.0 / 181 | brute best 47.3, arsenal ~52.4, classic ~53.2, volt ~67.7 |
| Plaza Hard mid | 70.5 / 23.6 / 641, 1 death | 69.9 / 25.7 / 725, 1 death | arsenal 69.3, brute 74.4, classic 80.7, volt 88.8 |
| Plaza Hard high | 47.0 / 10.5 / 249 | 44.0 / 9.0 / 114 | volt 47.4, brute 51.6, arsenal 53.6, classic 54.5 |
| Omega Works Hard mid | 81.6 / 24.8 / 459 | 75.1 / 27.5 / 525 | arsenal 70.2, brute 71.1, volt 86.2, classic 92.0 |
| Omega Works Hard high | 54.5 / - / 213 | 46.0 / 8.8 / 125 | brute 49.6, volt 54.8, classic 58.5, arsenal 59.9 |

("others" are pre-buff VOLT / Classic reference runs.) ISOTOPE is now the fastest clear on Omega Works normal mid and on
both Hard high arenas, ties ARSENAL on Hard Plaza mid and is no longer near last on Hard Omega Works mid. a3 looks like
noise (single runs swing ~5 s). At high its damage taken roughly halves, since bots die sooner. **Mid survivability is
not fixed**: it still loses the most HP on every mid run and still dies once on Hard Plaza mid; the +10% HP only makes
that a smaller share of its pool. Possible follow-ups (code, not numbers): let the dose soak heal too, or teach the bot
autopilot to hold spray range. If the high tier proves too hot, spray 2.2 gives about -11% at mid and 0% at high.

**Dose lifesteal (by request).** The RAD DOSE now heals through lifesteal: the dose's share of each 0.5 s burn repays
`DOSE_HEAL` = 1 x lifesteal (same as a normal hit); the base burn, trail, pools and aura still don't heal. In the probe
tiers only mid has lifesteal (Scrap Recycler 3 = 6%); high has no Scrap Recycler, so high is unchanged by construction.
`npm run balance` rows and bands are identical (it measures damage, and the duel defender is parked). Hard sweeps, 3 runs:
Plaza mid 68.9 s / 771 HP lost (725 / 811 / 776), still 1 death every run; Omega Works mid 66.0 s / 391 HP lost, 0 deaths
(reference ~74 s / ~774 and ~70 s / ~400). That is within noise: real 200-HP bots die before their dose burns off (the
dose is ~2% of damage dealt), so the heal adds only a few HP per run. A half-strength variant (0.5) measured the same.
**Mid survivability is still not fixed.** Bigger levers, not swept: heal on the whole burn (base + dose), let pools /
aura / trail heal, or more Salvage at mid; the first two grow with crowd size and would want a per-second heal cap
(today the only cap is max HP). Dose healing is bounded by the total dose (at most 1.25x the spray, with contagion).

**Lead lining (by request, the structural fix).** Hits from a bot ISOTOPE has irradiated deal 20% less
(`LEAD_LINING`, applied in `Combat.hitPlow` after the garage damage reduction; bots only, so Duel / Brawl and the sim
rows are unchanged). Hard sweeps, 3 runs, HP lost before (dose-heal reference) -> after:

| arena | mid | high |
|---|---|---|
| Plaza Hard | 771 -> 622 (594 / 629 / 643), still 1 death every run | 264 -> 307 (238 / 275 / 408) |
| Omega Works Hard | 391 -> 368, 0 deaths | 155 -> 150 |

Mid Plaza, the worst cell, drops about 19%, so nearly all of its damage comes from bots it has dosed; the Plaza mid death
stays (622 lost is still about two full 312-HP pools). High is noise (one 408 outlier; the other two runs sit
at or under the reference). Clear times unchanged (Plaza mid 69.4 s, Omega mid 69.6 s, high 45.7 / 52.6 s). If the
death should go too, 30% is the next step; past that it starts to make ISOTOPE the tank it was never meant to be.

## Follow-up: Duel ultimates and the shrunk Snowdome

**Ultimates never fired in a Duel.** A round deals ~100-350 HP, but the off-line meters (`ultCharge`) need ~1200-2700
damage fresh and ~20x that late, and Duel damage is scaled down, power-damped and capped. In the Duel the meter is now
sized in the opponent's HP (`ultMeter` in combat/ultimates.ts): `DUEL_ULT_CHARGE` (2.5) x their max HP, ISOTOPE x0.65,
BRUTUS x1.25, Overclock / sqrt(cooldownMult) (`src/config/duel.ts`). It carries over between the rounds of a match.
Ultimate damage on a human is soft-capped at `DUEL_ULT_HP_CAP` (35%) of max HP per ultimate (`DamageOpts.ult`,
duel/opponent.ts). `npm run duel2` now reports, per tier, the first ultimate in continuous fighting (meters kept through
wrecks): fresh 35-45 s (Classic 59 s: only fire charges it), mid 34-38 s, high 31-35 s; before, 0 of 15 fights per plow
filled it at mid / high. One ultimate takes 20-42% of a parked same-tier plow without a Battery Shield (VOLT-9's shield
soaks most of it once upgraded); before the cap they took 50-90%.

**Arena.** The Duel moved from the 90 m Frostbite Yard to the Brawl Snowdome shrunk to 120 m, spawns 50 m apart. The
two-way sim only models one line (start distance, walls), so it cannot show what cover and room to strafe give the
ranged plows.

## Follow-up: Duel balance at high

**Problem.** In the real online Duel at a high garage the win rates were far apart (request: VOLT-9, ARSENAL and
ISOTOPE too low). Measured with `scripts/duel-matrix.mjs` (real duels in the browser over the BroadcastChannel
transport, both sides driven by the game's AutoPilot, the same tier on both sides, sides swapped half the time, six
venues of the shrunk Snowdome after the fountain fix): ARSENAL won 10% at high, the Classic 70%; the gap was 60-71
points at every tier. Duel only: campaign, Survival and Brawl balance is unchanged.

**Levers** (`src/config/duel.ts`, applied in `OpponentTarget.damage`, `src/duel/opponent.ts`, before the hit caps; a
missing entry is x1; they do not depend on the garage tier):

| vehicle | `DUEL_KIND_DAMAGE` (hits it deals) | `DUEL_KIND_TAKEN` (hits it takes) | why |
|---|---|---|---|
| Classic | 0.92 (was 1) | 1 | topped every tier; its `DUEL_ULT_KIND_CHARGE` is the same 0.92, so FIRESTORM does not come later |
| VOLT-9 | 1.8 (unchanged) | 0.77 (was 1) | ~75% of the others' HP; won its trades only when they were short |
| BRUTUS | 0.62 (was 0.7) | 1.15 (was 1) | the most HP, won most trades up close even after the damage trim |
| ISOTOPE | 1 | 0.9 (was 1) | fell furthest once the others were evened out (it wants range the fight never gives it) |
| ARSENAL | 0.85 (was 0.78) | 0.62 (was 1) | ~70% of the others' HP; 0.85 is the most damage that keeps the minigun alone under a fifth of a same-tier Classic in 2 s (tests/balance.test.ts), so the rest is toughness |

`DUEL_KIND_TAKEN` is an effective-HP lever: the HP bar, the 60% hit cap and the ultimate cap stay on the real max HP,
and the attacker's Duel ultimate meter is sized in the victim's max HP x its `DUEL_KIND_TAKEN`
(`OpponentTarget.duelFoeMaxHp`), so a tougher skin does not also delay the opponent's ultimate. A test pins that both
tables change Duel damage but not one PvE stat, DPS or meter (tests/balance.test.ts, "Duel-only balance levers").

**AutoPilot** (`src/duel/plumbing.ts`, used by the matrix and the probes, not by players): it held SPACE within 9 m for
every plow, so the ranged primaries (Arc Lance, Rad Sprayer, Mag Shotgun: 12-17 m late) never fired at their reach.
It now holds SPACE within each kit's real reach (`autoHoldRange`: `arcRange`, `sprayRange` + Spray Reach,
`tankGunRange`, the Wrecking Fist's reach; the Classic keeps 9 m), keeps hunting instead of wandering for snow while
the foe is within that reach, and fires ARSENAL's Mag Repulsor (E) when facing within 90% of its wave's reach instead
of as a 5.5 m whirl. Both runs below are the shipped change set (levers + AutoPilot) against the old build.

**Results** (win % with draws as half, W-L-D over all non-mirror rounds; baseline = 9491eea, the old constants and
AutoPilot; high 12 rounds per pairing = 48 rounds per plow, fresh / mid 8 = 32):

| plow | fresh: before | fresh: after | mid: before | mid: after | high: before | high: after |
|---|---|---|---|---|---|---|
| Classic | 84% (27-5-0) | 48% (14-15-3) | 88% (28-4-0) | 70% (19-6-7) | 70% (30-11-7) | 45% (15-20-13) |
| VOLT-9 | 55% (17-14-1) | 61% (19-12-1) | 39% (12-19-1) | 47% (14-16-2) | 42% (16-24-8) | 38% (11-23-14) |
| BRUTUS | 41% (13-19-0) | 34% (11-21-0) | 53% (16-14-2) | 30% (9-22-1) | 63% (27-15-6) | 63% (27-15-6) |
| ISOTOPE | 58% (18-13-1) | 55% (16-13-3) | 44% (13-17-2) | 39% (11-18-3) | 66% (24-9-15) | 59% (18-9-21) |
| ARSENAL | 13% (4-28-0) | 52% (16-15-1) | 27% (7-22-3) | 64% (18-9-5) | 10% (3-41-4) | 46% (17-21-10) |
| spread | 71 points | 27 points | 61 points | 40 points | 60 points | 25 points |

High, final matrix (row vs column win %):

| | Classic | VOLT-9 | BRUTUS | ISOTOPE | ARSENAL |
|---|---|---|---|---|---|
| **Classic** | - | 63% | 21% | 46% | 50% |
| **VOLT-9** | 38% | - | 29% | 33% | 50% |
| **BRUTUS** | 79% | 71% | - | 42% | 58% |
| **ISOTOPE** | 54% | 67% | 58% | - | 58% |
| **ARSENAL** | 50% | 50% | 42% | 42% | - |

How it got there (high, 12 rounds per pairing, overall win %; every run is the new AutoPilot except the baseline):

| run | Classic dmg | VOLT-9 taken | BRUTUS dmg / taken | ISOTOPE taken | ARSENAL dmg / taken | Classic | VOLT-9 | BRUTUS | ISOTOPE | ARSENAL |
|---|---|---|---|---|---|---|---|---|---|---|
| baseline | 1 | 1 | 0.7 / 1 | 1 | 0.78 / 1 | 70 | 42 | 63 | 66 | 10 |
| 1 | 0.85 | 0.85 | 0.7 / 1 | 1 | 0.78 / 0.7 | 31 | 42 | 71 | 61 | 45 |
| 2 | 0.92 | 0.75 | 0.62 / 1 | 1 | 0.78 / 0.7 | 48 | 52 | 66 | 56 | 28 |
| 3 | 0.92 | 0.8 | 0.62 / 1.1 | 1 | 0.85 / 0.62 | 43 | 44 | 60 | 52 | 51 |
| 4 | 0.92 | 0.8 | 0.62 / 1.1 | 0.9 | 0.85 / 0.62 | 38 | 42 | 68 | 58 | 45 |
| 5 (final) | 0.92 | 0.77 | 0.62 / 1.15 | 0.9 | 0.85 / 0.62 | 45 | 38 | 63 | 59 | 46 |

Run 3 had ISOTOPE at 30% at mid (8 rounds), hence its x0.9 in run 4 (mid: 50%).

**Reading it.** One overall rate over 48 rounds is good to about +-14 points (95%), one cell to about +-28, so runs 3-5
differ mostly by noise. Pooled over those three high runs (360 rounds): Classic 42%, VOLT-9 41%, BRUTUS 64%, ISOTOPE
57%, ARSENAL 47%. So at high every vehicle is within 35-65% and the spread fell from 60 to 25 points; ARSENAL went
from 10% to ~47%; ISOTOPE is lower than its 66% baseline (expected while ARSENAL and the rest came up) but above 50%;
VOLT-9 is about where it was (~41% vs 42%). VOLT-9 now loses few rounds outright but draws many (14 of 48 at high):
its rounds run long (25 s on average) because the tougher skin does not speed its kills, and a time-out at even HP
counts half. The next lever if VOLT-9 should rise further is its damage (1.8 -> ~1.9), not its toughness. BRUTUS is
the one still above the band's centre at high and below it at mid / fresh: its strength grows with the tier
(fist size, saws), which a tier-independent factor cannot follow. The Classic stays strongest at mid (70%) for the
same reason in reverse. Rounds at high now last ~20-25 s (were ~11-16 s); 12 of 120 high rounds timed out at 90 s.

**PvE unchanged.** The `npm run balance` tables show the same HP, 1-target, cluster, ult fill and ult damage columns
except VOLT-9's, which move by up to 2% (cluster DPS 292 -> 289 fresh, 1637 -> 1665 mid, 8772 -> 8846 high; ult fill
within 0.5 s; "with a bot near" 71 -> 71, 295 -> 290, 1505 -> 1522): the report draws every Thunderclap roll from one
seeded `Math.random` stream, and the duel TTK column is computed first in each row, so a Duel constant shifts which
rolls VOLT-9's storm gets. With the old Duel constants restored the report prints the old build's tables exactly, and the
new test computes the PvE numbers with the levers at extreme values and requires them unchanged. The duel TTK column
moved as intended.

**Tier-scaled factors (follow-up).** A second high pass (VOLT-9 deals x1.8 -> x1.95, BRUTUS x0.62 -> x0.56) evened high
out (12 rounds/pairing: ISOTOPE 60, BRUTUS 53, ARSENAL 49, VOLT-9 48, Classic 40; spread 20) but sank BRUTUS early
(fresh / mid 27%, spreads 42 / 45). BRUTUS grows strongest with upgrades, so one flat factor can't fit every tier: the
factors now ease from fresh-garage values (`DUEL_KIND_DAMAGE_FRESH`: VOLT-9 x1.8, BRUTUS x0.75;
`DUEL_KIND_TAKEN_FRESH`: BRUTUS x1) to the late tables by log(ultPower) / log(10) (`duelKindFactor`; mid is about 60%
of the way, high fully late). Real browser matrix, 8 rounds/pairing:

| plow | fresh | mid | high |
|---|---|---|---|
| ISOTOPE | 59 | 41 | 58 |
| Classic | 58 | 63 | 42 |
| VOLT-9 | 55 | 48 | 50 |
| BRUTUS | 45 | 34 | 64 |
| ARSENAL | 33 | 64 | 36 |
| spread (points) | 26 | 30 | 28 |

High uses the same values as the 12-round run above (its 28 vs 20 is sample noise; pooled 20 rounds/pairing: BRUTUS
~57, ISOTOPE ~59, VOLT-9 ~49, ARSENAL ~44, Classic ~41). Against the first pass (spreads 27 / 40 / 25) fresh holds, mid
improves and high is at least as even, with VOLT-9 near 50% at every tier.

**Light pass (by request, not re-measured).** Small nudges from the matchup tables above: the Classic deals x0.97 late
(was 0.92: it was weakest at high and lost ~80% to BRUTUS) but x0.9 fresh (it led fresh / mid); BRUTUS deals x0.78
fresh (was 0.75: 34% at mid) and takes x1.18 late (was 1.15); ARSENAL takes x0.6 late (was 0.62) and x0.58 fresh
(33% at fresh). VOLT-9 and ISOTOPE unchanged. Each step is a few percent of one side's damage, inside the matrix's noise
for a single run; re-run `scripts/duel-matrix.mjs` when convenient to confirm.

## Follow-up: Classic role rework (close-range assassin)

The Classic's SPACE became a tap BLADE SWIPE (16 x damage mult, ~100° to 3.5 m, packs a snow chunk per hit, max 10,
+20% speed for 1 s) and a held PLOW RUSH (1.5-20 m, shares the dash meter at max(0.25, d / 20), ends in the old ball
slam, which cashes the chunks in for x(1 + 0.05 n) zone and x(1 + 0.04 n) damage). Its HP went from x1.25 to x1.15
and Inferno's base reach from 8.5 to 10 m (`src/entities/combat/classicRush.ts`, docs/plows.md). The headless sim
(`scripts/balance/sim.ts`, `duel2.ts`) still schedules the Classic's damage as timed slams: it does not model the
swipe, the rush or the chunks yet, so its Classic rows (and the Duel factors tuned on them) predate the rework. The
minigun invariant in `tests/balance.test.ts` is now measured against the Classic's HP at its old x1.25, the same
absolute cap as before. Re-tune with the browser matrix (`scripts/duel-matrix.mjs`, whose AutoPilot slams up close
and charges / releases rushes) once the other vehicles' reworks land.

**Player correction: the tap is the slam, not a swipe.** "They're not swipes, they're slams like the OG plow": the
BLADE SWIPE is gone. A SPACE tap is the original ball slam again (wind-up, lunge, ball spent, 0.5 s cooldown), and
every bot / opponent a tap slam hits packs the snow chunk (+20% speed for 1 s when it lands). The hold is still the
PLOW RUSH that cashes the chunks in. The sim's Classic model tap-slams (Combat.tapSlam) every slam cycle and turns the
slam into a rush slam once it holds 5 chunks and the meter pays a short rush (MELEE.RUSH_CHUNKS).

## Role rework: VOLT-9 true ranged, ISOTOPE tank-buster

`npm run balance`, before -> after (1-target DPS / cluster DPS / duel TTK avg):

| plow | fresh | mid | high |
|---|---|---|---|
| volt | 87 / 293 / 7.0 -> 88 / 286 / 7.2 | 421 / 1650 / 8.3 -> 417 / 1662 / 8.8 | 2327 / 8765 / 7.7 -> 2365 / 8832 / 8.0 |
| isotope | 80 / 320 / 8.5 -> 87 / 365 / 8.4 | 363 / 1697 / 9.9 -> 371 / 1742 / 9.7 | 1799 / 8969 / 8.2 -> 1806 / 9014 / 8.1 |

- VOLT-9's Arc Lance reach 9 -> 14 m barely moves its PvE numbers (the dummies stand inside 9 m); its Duel TTK rises a
  little because the parked victim sits inside the new 3-5 m close-range penalty (x0.6-1, Duel only).
- ISOTOPE's tank-buster (0.5% of max HP per second of burn, bots counted up to 1500 HP) adds ~7 DPS on a big target:
  +9% fresh, +2% mid, +0.4% high on one target. The cluster gain (+14% fresh) is a dummy artefact: every sim dummy has
  1e7 HP, so all eight count the full 1500 HP; real pack bots have 30-140 HP and gain under 1 HP/s each. Boss ult fill
  (fresh) 36.0 -> 33.2 s. Duel: BRUTUS loses ~2.7 HP/s of burn, ARSENAL ~1.8 HP/s.

## Follow-up: ARSENAL Mag Discs replace the Mag Shotgun

ARSENAL's role moved from a close-range blaster to a **mid-range magnetic disruptor**: SPACE is now the Mag Discs (a
steady cycle of homing discs that fly out to ~10 m and boomerang back, hitting both ways, the return leg tugging the
target in), the Mag Repulsor's reach went from 11 to 13 m. The disc numbers were set so ARSENAL's PvE damage did not
move: same sim, same seed, 30 s windows, before (shotgun, b6ebefc) and after (discs):

| tier | 1-target DPS before / after | cluster DPS before / after |
|---|---|---|
| fresh | 114 / 113 (-1%) | 353 / 346 (-2%) |
| mid | 581 / 575 (-1%) | 2204 / 2151 (-2%) |
| high | 2500 / 2578 (+3%) | 7714 / 7738 (+0%) |

How it got there: per-disc damage 4.3 (+1.4 a level to 5, +0.7 after; x damage mult, x1.5 PvE), 4 discs/s (+0.25 a
level, tapering), and the shape of the stream. A thin, single-file stream only matched the shotgun on one target (a
disc hits it twice); on a cluster it fell 25% short, because the shotgun's cone hit every bot in it with the whole
blast. Three levers closed that without touching the single-target number: the discs fan out a little (0 / ±8° /
±15° in turn), each has a 1 m magnetic hit radius, and the return leg sweeps twice as wide (it drags back what the way
out missed). Overclock only speeds the cycle up by cooldownMult^0.25 (18% more discs at the high tier's -48%): at full
cooldown strength the high tier ran 7% over the shotgun.

Duel: the discs stay 'round' hits (skip i-frames, DUEL_ROUND_SCALE). The discs alone in 2 s of held fire take 10 /
12 / 16% of a same-tier Classic (fresh / mid / high; the shotgun took 12 / 15 / 20%, the cap in tests/balance.test.ts
is 20%): a stream ramps up where a blast front-loaded. Time to kill a parked plow (full rotation) barely moved: e.g.
at high vs Classic / VOLT-9 / BRUTUS / ISOTOPE / ARSENAL 5.9 / 6.1 / 5.9 / 5.9 / 8.4 s (was 6.0 / 6.5 / 6.0 / 6.0 /
8.3). The return tug in the Duel is scaled by the victim's heaviness like every push (knockScale: BRUTUS 0.5, Classic 0.8, ISOTOPE 0.85; integration replaced the builder's tug-only table). The real
matrix (scripts/duel-matrix.mjs) has not been re-run for the discs: the kept range now matters more there than in
this parked-target sim.

## Follow-up: ARSENAL Mag Laser replaces the Mag Discs

By request ("the disks didn't work out"): SPACE is now the **Mag Laser**, ~12 fat hitscan bolts a second dead straight
off the nose (no homing, no spread), out to the same reach, ~1.6 m wide, piercing every target on the line once per
bolt and tugging it in. Same DPS and pull per second as the discs: they did 10 discs/s, each hitting a target twice, so
a bolt hits for 2 x the old disc hit x 10/12 and tugs with the old return tug x 10/12 (3.5 m/s / bot mass, bosses x0.2;
Duel 3). The rate is 12 + 0.7 x soft(L, 5) a second, x cooldownMult^-0.25 (Overclock), capped at 15: the discs' pool of
18 held their real late-garage rate to about that, and without the cap the high tier ran 9% over them. `npm run
balance`, same seed, before (discs, 5e97844) and after (laser):

| tier | 1-target DPS before / after | cluster DPS before / after | ult fill fight / boss (s) before / after | Duel: laser alone 2 s vs Classic |
|---|---|---|---|---|
| fresh | 113 / 113 | 312 / 261 (-16%) | 17.7 / 18.7 -> 26.8 / 18.7 | 16 -> 18 HP |
| mid | 564 / 565 | 2020 / 1666 (-18%) | 17.4 / 16.0 -> 21.6 / 16.0 | 38 -> 48 HP |
| high | 2351 / 2347 | 6552 / 5943 (-9%) | 22.9 / 17.9 -> 25.1 / 17.9 | 71 -> 84 HP |

Single target matches. The cluster drop is the shape: the sim's dummies at (+-2.5, 6) and (+-3, 3) sit off the nose,
where the discs' return leg (a 2 m sweep each side, homing back to the emitter) caught them and a straight 1.6 m beam
does not; aim by steering. The Duel 2-second number rises because a hitscan bolt lands from the first frame where a
disc spent its first ~1 s flying out and back; the steady rate is the same (fresh 9.1 vs 9.2 HP/s, high 42 vs 44), and
it stays under the 20% cap in tests/balance.test.ts (12 / 15 / 17%).

## Follow-up: the Classic's STREAK passive

The Classic's signature passive (docs/plows.md, `src/entities/combat/classicStreak.ts`): each slam or rush slam on a
bot the last slam didn't hit adds a stack (max 4, all dropped after 3.5 s without a new target): +18% slam damage,
+8% top speed and 15% of the dash / rush meter back per stack; the slam after the 4th is the SHOCKWAVE FINISHER (2x
zone, x1.6 on top of the stacks, 1.8x knockback, hitting as at least a max(0.9 m, half-max) ball). Off in the online
Duel. `npm run balance`, same seed, before -> after:

- The standard rows don't move: 1-target 79 / 438 / 1663 and cluster 278 / 1719 / 6838 (fresh / mid / high), ult
  fill and Duel TTK identical. The single dummy is never a new target, and the cluster's slams always land on the
  same packed group, which only holds a streak (VOLT-9's rows wobble by 1-2% only because the report now draws more
  seeded random numbers in between).
- A new line measures what the passive is for, ring play (`spreadDps`): five bots 6+ m apart, every ball slam on the
  next bot and the dash meter spent on short ball-less rushes from bot to bot (at most one a second) instead of dash
  strikes. With vs without the passive: **fresh 191 -> 220 (+15%), mid 1361 -> 1972 (+45%), high 6172 -> 9932
  (+61%)**. The gain grows with the tier because the finisher's 2x zone (x1.5 more with Avalanche Core) catches the
  whole spread pack once the ball is big, and the stacks multiply the Shatter Slam shards too. High ring play
  (9932) sits just above ISOTOPE's packed-cluster 9014, the top of that column. The fresh gain is smaller because fire
  is most of a fresh Classic's damage.
- The finisher's ball floor was added after a first pass: without it a finisher fired from a ball-less rush (the
  0.6 m slam) was worth ~50 damage and ring play gained only +7% at high. At 0.75 of the max ball the high tier ran
  +129%, so it was trimmed to half the max ball (with the 0.9 m minimum for a fresh plow).
- Not modelled: the +8% a stack top speed and the meter refund buy time and position, not damage, in this sim.

## Follow-up: REVENANT (the sixth plow)

REVENANT (docs/plows.md) joined the sim (`KINDS`, its line `revReap` / `revPhase` / `revGrasp` / `revHaunt`). The sim
parks every plow, so its engagement model adds one rule: while a PHASE runs, every bot within 7.5 m and ~60° of the
nose counts as passed through (Haunted, a soul each, 3 a Phase), as driving through the pack would. Its targets: single
target mid-pack, clusters high (Phase -> Grasp -> Reap and the phantom chains), the ultimate top-tier area, low HP.
`npm run balance`, same seed (other plows unchanged):

| tier | HP | 1-target DPS (vs mean) | cluster DPS | ult fill: fight / boss (s) | ult dmg, bots hit (vs mean) | duel TTK avg / min (s) |
|---|---|---|---|---|---|---|
| fresh | 134 | 74 (-11%) | 441 (top; ISOTOPE 365) | 20.9 / 29.9 | 3835, 8 (+17%) | 9.2 / 8.8 |
| mid | 291 | 359 (-11%) | 2349 (top; BRUTUS 1747) | 28.1 / 26.0 | 14438, 8 (+14%) | 9.9 / 8.0 |
| high | 448 | 1760 (-4%) | 11168 (top; ISOTOPE 9014) | 38.9 / 23.7 | 34517, 8 (+6%) | 7.3 / 5.8 |

- **HP:** `hpMult` 1.12, below the Classic's 1.15. With neutral Duel factors it is the least that keeps ISOTOPE's NUKE
  under the 45% ultimate cap on a parked REVENANT (tests/balance.test.ts).
- **REAP growth** 3.1 -> 4.4 a level (8.6 fresh): at 3.1 the mid / high single target sat at -24% of the mean, on the
  edge of the 25% band. The Duel didn't want the extra: at full strength REAP won 97-99% of the high-tier stand-and-
  trade fights in `npm run duel2` (the scythe is a blade hit, so no area diminishing returns, and the Haunted foe takes
  +25%), so in the Duel it hits a pilot at 80% (`DUEL_REAP` in combat/revenant.ts). The Duel factor tables stay at 1.
- **Ultimate meter:** MANIFEST, phantom and Grasp bursts feed it at 34% (`BURST_ULT_SHARE`) and REAP hits past the
  nearest target at 30% (`REAP_ULT_SPLASH`): at full share the bursts that chain through a pack filled it in a few
  seconds of a crowded fight. 0.34 is the most that keeps the fresh fight fill over the 20 s floor (20.9 s); the high
  tier fills slower than the others (39 s; its bots die to the bursts, which count at a third). The boss fill is in
  line (24-30 s).
- **THE WILD HUNT** trample 1.4 -> 1.6x Soul Chains damage a rider: top-tier area (fresh / mid the best ultimate
  after ARSENAL's PvE-boosted one, high within 6% of the Classic's FIRESTORM). On a parked same-tier Duel plow it takes
  20-32% (the Duel ultimate cap applies).
- `npm run duel2` (40 fights a pair), REVENANT's score vs the other five, movement / stand 3 m / stand 6 m: fresh
  37 / 47 / 52%, mid 23 / 50 / 48%, high 48 / 90 / 72% (mean 52%). Its first Duel ultimate comes 30-39 s into
  continuous fighting. (The sim's matrices swing hard per matchup at every tier: ARSENAL scores 96% in the mid
  movement model.)

## Follow-up: crowd REVENANT, ARSENAL's PvE bonus, boss-fight meters, FIRESTORM reach

Moderate fixes reasoned from the sim's report, no full sweep. The tests' invariants (tests/balance.test.ts) all hold.

| change | before -> after | why |
|---|---|---|
| REAP on the other bots in the arc (`REAP_SPLASH_DMG`) | 100% -> 82% (nearest bot still 100%) | REVENANT's cluster DPS sat +27% / +41% / +42% over the next plow (fresh / mid / high); now about +11% / +25% / +17%, still the top crowd plow. Single target and the Duel (one pilot) unchanged. |
| SHADE burst (`phantomDamage`) | 40 + 13/level -> 36 + 11.5 | the kill-chaining shades are crowd damage the parked sim can't see (its dummies don't die); -10% |
| REAP in the Duel (`DUEL_REAP`) | 0.8 -> 0.86 | REVENANT was the slowest Duel killer fresh / mid (+26-27% TTK) |
| THE WILD HUNT trample (`HUNT_TRAMPLE`) | 1.6 -> 1.7x Soul Chains | keeps its ultimate top-tier (within 10% of the best) after FIRESTORM's reach below |
| ARSENAL `PVE_MULT` | 1.4 -> 1.25 (`PVE_ULT` 1.75 -> 1.56, same meter fill) | single target still +29% / +31% / +20%, ultimate +19-26%; now roughly +15% / +17% / +7% |
| Boss damage feeds the meter (`BOSS_ULT_FEED`, off-line) | x1 -> VOLT-9 x1.4, ISOTOPE / REVENANT x1.25 | on one big target their meters filled in ~35 s (VOLT-9) and ~28 s against the Classic's ~11 s; now ~25 s / ~23 s. Crowd fights unchanged. (The sim's dummies aren't bosses, so its fill numbers don't show this.) |
| FIRESTORM radius / nova multiplier | 13 m / 3 -> 14 m / 2.85 | it reached 6 of the sim's 8 spread bots (the others reach all 8); now 7. Fresh ultimate 2722 -> 2971. |

Bosses (base HP, before the arena's `enemyHpMult`): BULLDOZA 650 -> 900 HP and 120 -> 140 coins (it had less
effective HP than arena 1's FROSTBYTE: 780 vs 800, and paid less), THE DONALD 2600 -> 2200 (the twins -> DONALD step
was 2.6x), MEGAPLOW Ω 2400 -> 2700 HP and 400 -> 480 coins (the final boss was only 5% over DONALD and paid less).
Effective boss HP by arena is now 800 / 1080 / 1595 / 2100 (pair) / 4620 / 6480. PROTOCOL C pins its own boss HP
(`PROTOCOL_HP`), so it is unaffected; Survival's boss waves use base HP and move the same way.

## Limits of the model

- The dummies have no armour. In the game, armour comes off each hit (minimum 1), so many-small-hit weapons lose more
  against armoured bots and bosses than the table shows. The minigun nerf cut damage per round to 4 (from 9), which
  against flat armour 3 to 8 would have left 1 per round, so minigun rounds and laser ticks (`DamageOpts.direct`) now
  face only half a bot's armour (Enemies, DIRECT_ARMOR). That keeps them about as effective against armour, relative
  to their raw damage, as before the nerf. Burn and pool ticks still face full armour.
- Slam, whirl and dash come from the engagement model above, not from real driving. They are 10 to 30% of each snowball
  plow's damage, and they are the same model for all four.
- The duel victim is parked and never fights back, dodges, dashes or blocks with a ball. Real duels run longer. The
  numbers compare plows; they don't predict round length.
- Thunderclap's storm strikes and other effects roll `Math.random`. The report and the tests seed it, so runs repeat
  exactly.

## PROTOCOL C (stage-5 balance pass)

Goal: a hard but beatable ~12-20 min final run for a pilot who has just cleared every arena on Hard, and still a real
fight for a heavily upgraded one. Enemy HP / damage keep the spend scale (`config/protocol.ts` `spendScale`: x1 at
`SPEND_REF` 30,000 coins spent on upgrades + gear, HP ^0.5, damage ^0.3, floored at 0.8 / 0.85; capped at 1.4 / 1.3 since the HP-cap pass: `PROTOCOL_HP_CAP`, THE WHITEOUT 100k at most, every other boss below it).

**Tools.** `scripts/protocol-probe.mjs` (built on `omega-probe.mjs`): the campaign sweep autopilot plays the whole rush
headless (waves 1-7 and THE WHITEOUT, no purchases in the shop, a death revived in place and counted) with a sim garage,
and logs each wave's time and HP lost, wave 6's echo sweep, THE CHAIRMAN's time from landing, the finale's phases,
staggers and Avalanche bursts. `node scripts/protocol-probe.mjs --tiers mid,unlock,high --plows classic,volt,brute,isotope,arsenal`.
`npm run balance` prints the per-wave HP / single-target DPS estimate (`scripts/balance/protocol-report.md`), now with
an **unlock** garage (`TIER_DEF.unlock`: core 7, line 6, five rares at item level 5; 22-25k coins in one plow; not in
the main report's tiers).

**SPEND_REF stays 30,000.** One clean pass of all six arenas on normal and Hard with their stars pays ~46k coins
(kills x coinMult, clear rewards, star bonuses; loot, achievements and replays on top), and the unlock garage costs
22-25k in one plow (protocolSpent counts every line and every owned item, so a real save sits nearer 30k). The probe
agrees: the high garage (~100k, k 1.82) clears in about the unlock garage's time (before and after), so the scale
itself was right; the HP it scaled was not.

**What was wrong (before, autopilot, one run per plow, REVENANT excluded: see the limits below).**

| garage | total (fights) | w1 | w2 | w3 | w4 | w5 | w6 | w7 (CHAIRMAN) | finale |
|---|---|---|---|---|---|---|---|---|---|
| mid (6k, k 0.80) | 231-290 s | 6-9 | 8-9 | 14 | 20-22 | 28 | 34-37 | 23-53 (20-51 from landing) | 82-135 |
| unlock (22-25k, k 0.85-0.91) | 190-223 s | 4-5 | 7-8 | 13-14 | 20-21 | 27 | 33-44 | 15-22 (12-19) | 53-96 |
| high (100k, k 1.82-1.88) | 180-219 s | 4-7 | 7-9 | 13-14 | 20-21 | 26-27 | 33-36 | 16-22 (13-19) | 62-93 |

- Waves 2-6 ended the moment their last echo walked in (6 + 6 s per echo): the headline (home HP x max(1.6, 1.8 x
  1.15): FROSTBYTE ~1.7k, Ω ~12k at k 1) died in seconds and the echoes (x0.35 home: 270-2,000 HP) in one hit.
- THE CHAIRMAN (16.4k) lasted 12-19 s: none of his big moves came round twice.
- THE WHITEOUT: a Storm Heart (468 HP at k 1) broke in under a second, so a cycle of Hearts took 5-15 s, and one
  STAGGER (8 s at x1.6, with the ultimate saved from wave 7) took the eye (16.4k) from ~90% to 25%: one cycle, then
  THE AVALANCHE. The finale's fight part was ~15-25 s.

**Changes.**

| number | before | after | why |
|---|---|---|---|
| headline HP (`PROTOCOL_HP`, in-game HP at k 1) | home HP x max(1.6, 2.07): FROSTBYTE 1.7k, BULLDOZA 1.6k, GRINDER 3.3k, SLUSH & SLEET 4.3k, DONALD 11.3k, Ω 11.9k | FROSTBYTE 34k, BULLDOZA 40k, GRINDER 48k, SLUSH & SLEET 58k (pair), DONALD 54k, Ω 74k | a ramp from ~30 s to ~60 s per wave for the unlock autopilot; THE DONALD kept below Ω (wave 5 is the deadliest wave: 1-6 non-dodging deaths at mid / high) |
| THE CHAIRMAN HP | Ω headline x1.1 = 16.4k | 78k (`PROTOCOL_HP.chairman`) | a ~50-85 s fight (median ~70 s at unlock / high) so his moves come round 2-3 times; still the run's biggest bar |
| echo HP (`ECHO_HP`) | x0.35 home HP (270-2,000) | 6% of their own headline HP (2.0-4.4k; wave 6's five ~10k) | echoes now take a few seconds each: they matter in the fight and in the wave 6 sweep star |
| Storm Heart HP (`WO.HEART_HP`) | x1 (468 at k 1) | x4 (1,870) | 2-4 s of fire per Heart at unlock instead of <1 s; travelling between them still takes most of a cycle |
| crash chip (`WO.CRASH_CHIP`, new) | - | 5% of the eye's max HP when it crashes onto the stand | with the Hearts' 3% each every cycle moves the bar 14-20% on its own: a weak garage needs a cycle or two more, never forever |
| eye HP (`WO.EYE_HP_K`) | x1.0 THE CHAIRMAN (16.4k) | x1.3 THE CHAIRMAN (101k) | three cycles for the unlock / high garages (two for ARSENAL), up from one |
| STAGGER window / bonus (`WO.STAGGER_T` / `EYE_STAGGER`) | 8 s / x1.6 | 7 s / x1.3 | one stagger with the ultimate held from wave 7 no longer ends the fight; the window is still the big damage moment |
| shard / sweep damage (`WO.SHARD_DMG` / `SWEEP_DMG`) | 20 / 28 | 24 / 34 | the finale cost the unlock autopilot 10-100 HP; now it lasts 2-3 cycles and the escalation should bite |
| attack gap calm .. furious (`WO.GAP`) | 3.4 .. 1.7 s | 3.0 .. 1.5 s | as above |
| Avalanche growth (`AV.GROW`) | 0.034 m per m | 0.030 | ~70 m of deep snow to full size (was ~61): the autopilot's best push was 13 s, too quick next to the 45-90 s target |
| wave 4 star (`PROTOCOL_STAR_HP`) | under 60 HP | under 100 HP | wave 4 now lasts ~40 s (was ~20 s); 100 HP is about a quarter of an unlock plow's HP; the non-dodging autopilot loses 2-510 there |
| CHAIRMAN star (`PROTOCOL_STAR_CHAIRMAN_S`) | 90 s from landing | 100 s | his fight went from 12-19 s to a median ~70 s on the autopilot (47-88 s); a human who dodges is slower |
| echo sweep star, Avalanche star, no-retry star | 30 s / first try / no retry | unchanged | the autopilot sweeps wave 6 in 24-38 s (one 52 s), so 30 s is already demanding; the other two are skill checks |
| SPEND_REF | 30,000 | 30,000 | see above |

THE CHAIRMAN's move cadence is unchanged: the longer fight (rather than shorter cooldowns) is what lets every big move
come round two or three times, and wave 7 already costs the non-dodging autopilot the most HP of the run.

HUD: in the finale the round panel reads "N Storm Hearts left" / "Hit the eye!" / "Roll the ball into the eye" instead
of a bot count (the eye, Hearts and snow copies are bots), and the plow's own 1.0-1.6 m snowball tier reads "Landslide"
instead of "Avalanche" during THE AVALANCHE.

**After (autopilot, one run per plow; waves 6-7 rerun after the Ω / CHAIRMAN swap to 74k / 78k).**

| garage | total (fights) | w1 | w2 | w3 | w4 | w5 | w6 | w7 | CHAIRMAN from landing | finale (staggers) | Avalanche (bursts) |
|---|---|---|---|---|---|---|---|---|---|---|---|
| mid | 627-993 s (mean 870) | 41-96 | 52-76 | 41-100 | 49-95 | 59-116 | 97-155 | 111-180 | 109-177 | 158-253 (3) | 25-96 (0) |
| unlock | 354-575 s (mean 449) | 21-39 | 21-35 | 22-45 | 25-49 | 28-49 | 40-63 | 50-85 | 47-82 | 94-264 (2-3) | 17-168 (0-1) |
| high | 381-527 s (mean 466) | 25-43 | 22-41 | 26-46 | 28-52 | 33-61 | 38-78 | 54-91 | 51-88 | 101-196 (2-3) | 16-105 (0) |

- The unlock autopilot needs ~7.5 min of fighting (shops excluded, as the best time). It locks on perfectly, fires
  every ability on cooldown and never dodges, so a human with the same garage is slower; at 1.5-2x that is the
  12-15 min target. The finale is ~2 min on the autopilot (3-4 min for a human on a well-upgraded plow).
- Mid's waves 6-7 and totals are from the sweep before the swap (Ω 80k, THE CHAIRMAN 72k).
- Danger: the autopilot face-tanks everything. Unlock garage: 0-1 deaths a run (waves 5 and 7). High garage: 5-16
  deaths a run, nearly all in waves 5 and 7 (damage x1.44 on top of Hard's x1.5): the heavily upgraded plow gets a
  real fight. The finale costs either 10-180 HP.
- Stars on the autopilot: wave 6 sweep 24-38 s (one 52 s; 30 s is demanding), THE CHAIRMAN 47-88 s (100 s), wave 4
  HP 2-830 (100 HP; only ARSENAL's kiting gets under), Avalanche at full size first try in all but one run per sweep.

**Limits.**
- One run per plow per garage; wave times swing ~+-20% between plows and runs.
- REVENANT is out of the tables: the sweep autopilot does not play its kit (before the change it already took 528 s at
  mid and 2-6x every other plow per wave), so its numbers measure the autopilot, not the plow.
- A mid garage (6k spent, at the 0.8 floor) takes ~14.5 min on the autopilot with 3-13 deaths (waves 5 and 7), i.e.
  likely 20-30 min and several retries for a human. That is the floor's doing (a thrifty pilot faces x0.8 HP with
  roughly a third of the unlock garage's damage); lowering `SPEND_HP_RANGE[0]` would shorten it.
- The Avalanche times are the autopilot's waypoint loop (it never misses the ball, never lets a gust carry it); the
  45-90 s human target is an estimate from that.
