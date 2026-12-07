# Motion & weight pass

Status: BUILT. Part 1 (plow suspension) for all 6 plows, the Duel opponent and the Brawl rivals; parts 2-4 (bot hit
reactions, tumbling wrecks, impact frames), see "Built: parts 2-4" below. Visual only: no gameplay, hitbox, balance or
netcode change.

Goal: vehicles and bots stop moving like rigid toys. Weight comes from three things: a body that reacts to forces
(suspension), targets that react to being hit, and wrecks that tumble instead of popping. Impact frames sell the big
hits on top.

## What already exists (and why it still reads as "toy")

- Plow body (src/entities/plow/PlowVisuals.ts ~600-640): lean into turns (max 0.07-0.12 rad), pitch with acceleration
  (max 0.06 rad), a landing squash, slam rear-back / lunge pose, recoil kick, jitter. All FIRST-ORDER smoothing
  (`x += (target - x) * k`): the body eases to the target and stops, it never overshoots or rebounds, and the
  amounts are small. That is the "toy" read: real suspension springs past and settles.
- Wheels are an instanced set (PlowBase wheels): they roll, they never compress.
- Bots (src/entities/Enemies.ts): a hit flashes the paint (FLASH_T 0.12 s) and adds knockback velocity; the body
  itself never tilts, staggers or shakes.
- Wrecks (Enemies.kill ~1537 -> disposeRig ~1767): the bot vanishes at once and generic debris chunks fly
  (MAX_DEBRIS 180, pooled InstancedMeshes, smoke on half of them).
- Impact feel (src/fx/impact.ts): hit-stop (sim x0.04 for 35-160 ms per kind), slow-mo on final / boss kills,
  camera kicks, FOV punches, impact lights, a DOM flash on the nuke. Good foundation; missing is a per-target
  "impact frame" (the victim flashes white / frozen sparks) and stronger tiers.

## Physics engine: Rapier? No (for now)

Rapier (WASM) would add ~1.5-2 MB of download plus an async start before the menu, against the fast-load goal for
portals, and it would be a second physics world next to the game's own arcade physics (the plow, bots, terrain,
decks and the Duel all run on custom code that must stay authoritative). Everything this pass needs is cosmetic:
spring-dampers for bodies, and short-lived tumbling wrecks that only have to bounce on the terrain height field and
the arena walls. A small custom "cosmetic rigid body" (position, velocity, orientation quaternion, angular velocity,
gravity, 6-8 hull points sampled against ctx.terrain ground / snow top, restitution + friction, wall planes) covers
that in a few hundred lines with no download. Revisit Rapier only if wrecks must collide with each other and with
props (lazy-loaded, for that feature alone).

## The work

### 1. Plow suspension (all 6 plows, the Duel opponent, Brawl rivals)
- Replace the first-order lean / pitch / squash with a SECOND-ORDER spring-damper per axis on the visual body:
  heave (y), pitch, roll. Inputs: longitudinal acceleration (squat / dive), lateral acceleration
  (speed x yaw rate -> roll), landing vertical speed (compression), terrain bumps (snow depth / slope change), hits
  taken (a shove), slam / dash / ult kicks. Slightly under-damped so it overshoots once and settles.
- Per-plow tuning (a SUSPENSION table): BRUTUS heavy and slow (low frequency, big compression), VOLT-9 light and
  twitchy, ARSENAL stiff (gyro), ISOTOPE soft (heavy load on the back), PHANTOM floaty (it hovers a little),
  Classic in between.
- Wheels: per-wheel visual compression (each wheel instance offset up by its share of heave + pitch + roll), so
  wheels tuck into the arches on landings and hard turns. Tracks (BRUTUS) flex at the road wheels.
- Caps so it never clips through the ground or reads as seasickness; the camera does NOT follow the body roll.

#### Built (part 1)
- `src/entities/plow/suspension.ts` (pure, no three.js; tests in `tests/suspension.test.ts`): the `SUSPENSION` table,
  the `Suspension` spring state (heave / pitch / roll, each a second-order spring-damper, semi-implicit Euler in
  substeps of at most 1/120 s, frames capped at 0.1 s), soft caps (identity up to 0.6 x cap, then tanh toward it),
  bump stops at 1.4 x cap, `groundClamp` (lifts the body so no footprint corner sinks past the wheel travel) and
  `wheelLift` (each wheel's tuck, within [-droop, travel]). Inputs are low-passed (0.05 s) and clamped.
- `src/entities/plow/PlowVisuals.ts` (updateVisuals): replaces the old first-order lean / pitch / squash. Inputs:
  forward acceleration (speed change), lateral acceleration (speed x heading rate; wheeled plows roll OUT of a turn,
  PHANTOM banks in), the chassis' vertical acceleration on the ground (bumps, snow, slopes), plus impulses:
  landings (`PlowMotion.landFx` -> `sus.land`), hits (`Plow.push` -> `shoveBody`, the shove in body space; the Duel
  puppet shoves on an HP drop from the snapshot's push), kicks (the rising edge of `kick`: slam, dash, wall hit,
  Dash Strike, prop smash, ceiling bonk) and ultimates / abilities (`bodyKick(nuke)` after every `emit('ability')`
  in `src/entities/combat/*`). The slam rear-back / lunge pose and jitter stay on top. On the ground the hull's
  terrain tilt lag (a nose-first touchdown) counts against the wheels too, so a landing never buries the nose.
- Wheels: per-wheel tuck + counter-camber (wheels stay level while the body rolls) on the shared instanced wheels,
  ARSENAL's gyro wheels (`setWheelLift`), PHANTOM's ring wheels (`setWheelLift`, the runes ride along). In the air
  the wheels hang at full droop. BRUTUS's track units are their own group (`BruteVehicleParts.tracks`) with a shear
  matrix: the bottom run stays planted, the top run follows the fenders. Classic's blade floats up (<= 0.22 m) when
  the nose dives so it never digs in. PHANTOM floats 0.12 m with a slow bob.
- Settings > Reduce camera shake scales every impulse (`kick.ts`: `kickScale()` = clamp(shakeScale(), 0, 1)).
- The camera follows `plow.position` / heading only: it never sees the body pose.
- Brawl rivals (`src/brawl/BrawlVisuals.ts` animate, `models.ts` RivalRig.tune / setPose, `rival.ts`): the same
  spring per rival, tuning from the rig's plow kind scaled onto its own footprint (`scaledTune`); hits shove
  (`hurtRival` -> `shoveRival`), dash / slam / VOLT clap kick, landings and ground pounds compress. Only rivals within
  70 m of the camera (40 m on LOW quality) step; the rest rest.
- No per-frame allocation (state is a few floats per body; wheel lifts in preallocated arrays).
- Probe: `PW_EXE=/opt/pw-browsers/chromium node scripts/motion-probe.mjs <outDir> [--only=plows,brawl,duel]` writes a
  contact sheet per plow (accelerate, brake, hard turn, ramp landing, hit; BRUTUS also a track close-up), one for
  the Brawl rivals and a Duel guest shot, prints the peak angles and checks them. It also runs on older builds for a
  before / after comparison.

Tuning (`SUSPENSION` in `suspension.ts`; Hz = natural frequency, zeta = damping ratio; squat / dive / roll in rad per
m/s^2; caps in rad and m):

| plow | heave Hz / zeta | tilt Hz / zeta | squat | dive | roll | land | shove | kick | max pitch / roll | sink / rise | travel |
|---|---|---|---|---|---|---|---|---|---|---|---|
| Classic | 1.9 / 0.42 | 1.6 / 0.45 | 0.0085 | 0.0045 | 0.0058 | 0.14 | 0.34 | 1.2 | 0.17 / 0.15 | 0.16 / 0.08 | 0.15 |
| VOLT-9 (light, twitchy) | 2.6 / 0.4 | 2.3 / 0.42 | 0.0075 | 0.004 | 0.0048 | 0.12 | 0.38 | 1.4 | 0.15 / 0.14 | 0.12 / 0.07 | 0.12 |
| BRUTUS (heavy, slow) | 1.25 / 0.38 | 1.15 / 0.5 | 0.0058 | 0.0036 | 0.0036 | 0.18 | 0.22 | 0.85 | 0.11 / 0.10 | 0.20 / 0.07 | 0.20 |
| ISOTOPE (soft, loaded rear) | 1.45 / 0.36 | 1.3 / 0.38 | 0.0105 | 0.004 | 0.0062 | 0.16 | 0.34 | 1.1 | 0.18 / 0.16 | 0.17 / 0.08 | 0.16 |
| ARSENAL (stiff gyro) | 2.7 / 0.5 | 2.6 / 0.55 | 0.0055 | 0.0034 | 0.003 | 0.10 | 0.24 | 1.0 | 0.11 / 0.09 | 0.10 / 0.06 | 0.10 |
| PHANTOM (floaty, hovers) | 1.0 / 0.32 | 0.95 / 0.36 | 0.0075 | 0.005 | -0.0062 | 0.13 | 0.34 | 1.0 | 0.16 / 0.17 | 0.14 / 0.10 | 0.14 |

Measured on bare ground (probe, peaks): throttle squat 4.4-8.9 deg, brake dive 5.7-8.5 deg, hard-turn roll
4.3-9.3 deg, landing compression 4-15 cm then one rebound, a 9 m/s hit 3.6-9.9 deg of roll, settling in
0.4-2 s (PHANTOM slowest). Before: about 2.5 deg of pitch, a 6.8 deg lean into turns, about 1 deg on a hit, and
up to 45 cm of the nose buried in the ground on a nose-first landing.

### 2. Bot hit reactions (built)
- Per-bot visual spring state (a few floats, no allocation): on damage, an impulse in the hit direction scaled by
  damage / mass -> the body tilts away and springs back, a short positional recoil, a squash on heavy hits, a brief
  stagger shake on big hits; bosses react less (mass) but still visibly.
- Metal sparks at the hit point (existing Fx bursts, a hot-white -> orange spark preset), plus a small dent pop:
  a loose panel / antenna wobble on the light bots where a part already exists.
- Applied to rig.body (the group that already carries the body); animated parts (spinY, lift, ball) unaffected.

### 3. Tumbling wrecks (built)
- On a kill the bot's own body is handed to a pool of cosmetic rigid bodies (about 12 live; the oldest finishes
  early): launched by the killing hit (direction + strength), spins, bounces off the terrain and walls, skids,
  then bursts into the existing debris chunks + smoke after 0.8-1.6 s (or sinks into lava).
- Big hits (slams, ultimates, Dash Strikes) launch further; bosses keep their scripted defeats (THE CHAIRMAN /
  THE WHITEOUT sequences, Omega's collapse) untouched.
- The rig is disposed when the wreck bursts instead of at the kill (kill events, coins, AI and HP bars are
  unchanged: only the visual outlives the bot).

### 4. Impact frames (built)
- On the strongest hits (boss hits, slams on big targets, kill shots, ult finishers): 1-2 frames where the victim
  flashes pure white (its paint / eye materials), sparks and debris freeze for the hit-stop, and a short
  directional streak; strength tiers mapped from damage. Existing hit-stop / slow-mo kept, tuned per tier.
- Respect Settings: Reduce camera shake scales the body kicks; Reduce flashing removes the white frames.

## Rules
- Visual only: no change to positions used by gameplay, hitboxes, AI, knockback physics or the Duel's network state
  (both sides animate locally from the same events).
- No per-frame allocation; pools sized up front; LOW quality: fewer live wrecks (6) and sparks (fxScale).
- Warm-up: the spark preset and the wreck pool are built at load.

## Stages
1. Sample (Classic + Scrapper + Brute on Coldboot Glacier): plow suspension, bot hit reactions, tumbling wrecks,
   impact frames. Deliverable: a frame-sequence sheet / short animated capture of driving, cornering, a landing,
   a slam and a kill, before vs after.
2. Rollout: every plow (tuning table), every bot / boss (mass-scaled reactions), Brawl rivals, the Duel opponent.
3. Polish: tuning by feel, LOW-quality check, tests (spring stability, no ground clipping, pool limits, settings).

## Built: parts 2-4

What players see: bots tilt away from a hit, recoil and spring back (one overshoot), squash on heavy hits and stagger
on the biggest ones, with metal sparks off the face that was hit. A killed bot's body launches along the killing hit,
tumbles, bounces off the terrain and the walls, skids, chars and smokes, then bursts into the old debris + smoke
0.8-1.6 s later (or sinks into lava with fire and steam). The strongest hits turn the victim pure white for 2 rendered
frames while the hit-stop freezes the sparks around it. Brawl rival plows get the sparks, impact frames and tumbling
wrecks too, but no live body kick (a live plow's body motion belongs to part 1).

### Where it lives / where to tune
- `src/fx/hitReact.ts` (pure): the bot body spring (`HitReact`: pitch, roll, recoil x/z, squash, stagger shake;
  semi-implicit, 1/120 s substeps, under-damped ZETA 0.34) and the impact tiers.
  - Strength per hit: `REACT_DMG`, `MASS_EXP`, `MAX_STRENGTH` (damage / mass^0.6, capped).
  - Spring: `FREQ` / `FREQ_EXP` (heavier and bigger bots ring slower), `ZETA`.
  - Amounts: `TILT_PER` / `TILT_MAX` / `TILT_MAX_BOSS`, `RECOIL_PER` / `RECOIL_MAX` / `RECOIL_MAX_BOSS`,
    `SQUASH_HEAVY` / `SQUASH_SMASH` / `SQUASH_BOSS`, `SHAKE_HEAVY` / `SHAKE_SMASH` / `SHAKE_HZ` / `SHAKE_DECAY`.
  - `impactTier()`: 0 tap, 1 hit, 2 heavy (squash + stagger), 3 smash (white frames). Heavy at 25+ damage, a third of
    a minion's HP, or a slam / stomp / ult of 12+; smash on boss hits of 45+, slams of 30+ on mass >= `BIG_MASS`,
    ults of 40+ and kill shots that were heavy anyway. `TIER_STOP` (extra hit-stop per tier), `SPARK_COUNT` /
    `SPARK_SPEED` (sparks per tier).
  - `REDUCED_KICK`: the body kick scale with Settings > Reduce camera shake. `impactFrames()` returns 0 with Reduce
    flashing.
- `src/fx/wreckBody.ts` (pure): the cosmetic rigid body (box hull of 8 corners, quaternion + angular velocity,
  impulse contacts with restitution + Coulomb friction against the terrain height field and the four arena walls,
  a no-clip guarantee pass, sleep, lava sink) and `WreckPool` (fixed size, oldest-first recycling). Feel:
  `WRECK_GRAVITY`, `WRECK_RESTITUTION`, `WALL_RESTITUTION`, `WRECK_FRICTION`, `WALL_FRICTION`, `GROUND_SPIN_DAMP`,
  `AIR_SPIN_DAMP`, `SINK_SPEED`.
- `src/fx/impactFrames.ts`: `WhiteFrames` swaps a rig's opaque meshes to one shared unlit white for N rendered frames
  (counted per frame, so a hit-stop can't stretch them; glass, glows and shadow proxies keep their materials). The
  material is in `EnemyManager.warmSet()` (plain + instanced) for the shader warm-up.
- `src/entities/enemies/wrecks.ts`: bot wrecks. `MAX_WRECKS` 12 / `LOW_WRECKS` 6 (fxScale < 1); launch tables per
  tier `LAUNCH` / `LIFT` / `SPIN` (minions, scaled by (1 / mass)^0.35) and `LAUNCH_BOSS` / `LIFT_BOSS` / `SPIN_BOSS`
  (bosses topple heavily); `MIN_LIFE` / `LIFE_RAND` / `LIFE_TIER` / `MAX_LIFE` (burst time), `SETTLED_BURST`, `CHAR`
  (paint lost to charring), trail / skid / bounce effect presets.
- `src/entities/Enemies.ts`: `react()` (the hit: spring kick in body space, sparks `HIT_SPARKS` / `SMASH_STREAK`,
  white frames, the `impact` event), `toWreck()` / `killPop()` / `explode()` / `wreckDone()` (the kill moment and the
  burst; `explode` is the old kill explosion, now at the wreck's position), and the pose layer in `render()`.
  `NO_TUMBLE`: THE CHAIRMAN, THE WHITEOUT (+ its storm heart) and OMEGA keep their scripted defeats; shattering snow
  copies keep the shatter. A wrecked bot is out of gameplay at the kill (alive count, queries, AI, HP bar, events and
  coins are unchanged); only the rig outlives it.
- `src/brawl/rivalWreck.ts`: Brawl rivals (`RivalWrecks`: hit sparks, white frames, `impact` event, wrecks;
  `MAX_RIVAL_WRECKS` 8 / LOW 6, its own `LAUNCH` / `LIFT` / `SPIN`). The rig root stays at the death spot (it IS the
  rival's position) and the vehicle body tumbles in root space; body pose, paint and visibility are restored at the
  burst, before the respawn. Far from the camera (> 90 m) a rival still blows up at once as before.
- `src/fx/impact.ts`: listens to `impact` and adds the per-tier hit-stop (`TIER_STOP`) for the player's own hits.

### For the camera
`GameEvents.impact` (src/core/events.ts): `{ tier, x, y, z, dirX, dirZ, kill, boss, mine }`, emitted for every hit on
a bot or Brawl rival (payload reused). A camera kick / FOV punch per tier can listen to it; nothing in the camera
reads it yet.

### Not done
- The Duel opponent: it is the other player's networked `Plow` (src/entities/plow, host-authoritative hit / death
  events), so a wreck or white frames would mean taking over the plow's own visuals and netcode-driven state. Left out.
- The "dent pop" (loose panel / antenna wobble on light bots).

### Checks
- `tests/motionPass.test.ts`: no ground clipping (flat, bumpy, sloped), settling / sleep, tumbling, wall bounces and
  containment, frame-rate independence, hitch clamp, lava sink, burst time, pool cap + oldest-first recycling, spring
  overshoot / settle / stability across dt, mass and boss scaling, squash / stagger, reduced kick, tiers, settings.
- `scripts/wreck-probe.mjs` (`PW_EXE=/opt/pw-browsers/chromium node scripts/wreck-probe.mjs <outDir>`): frame
  sequences + contact sheets of Scrapper / Brute / boss hits, a slam kill with impact frames, a wall tumble, a slope
  tumble into the Quarry pit, a lava sink and a Brawl rival wreck, with checks (gameplay removal, clearance, walls,
  burst times, caps 12 / LOW 6, Reduce flashing / Reduce camera shake).
