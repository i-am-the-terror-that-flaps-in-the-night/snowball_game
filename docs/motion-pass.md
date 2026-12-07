# Motion & weight pass

Status: parts 2-4 (bot hit reactions, tumbling wrecks, impact frames) BUILT, see "Built: parts 2-4" below.
Part 1 (plow suspension) is separate work. Visual only: no gameplay, hitbox, balance or netcode change.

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
