# Plows

Pick your plow in the Garage. Every plow has the same base kit (slam, ram, dash strike, whirlwind) plus its own F
ability, a four-upgrade line in the Garage, and an **ultimate**. ARSENAL is the exception: it replaces the base kit
with magnets and lasers.

**⚙ Settings → Main attacks:** each vehicle can be switched from SPECIAL (its own SPACE / E) to SNOWBALL: it gets a
blade, plows snow into a ball, slams with a SPACE tap and whirls with E (the Classic's own SPACE adds a held
rush), and keeps its own F and ultimate.
It takes effect on the next run; the Duel always uses SPECIAL.

**Roles** (in Brawl Stars terms): BRUTUS is the close tank (El Primo), the Classic the close-range assassin (Nori),
VOLT-9 the true ranged pilot (Colt), ARSENAL the mid-range magnetic disruptor, ISOTOPE the specialist (zone, damage
over time, tank-buster) and REVENANT the hit-and-run reaper (dodge through a pack, chain it, reap it).

**Heaviness.** Every knockback, shove or pull a plow takes (bots' rams and attacks, boss shockwaves and the GRINDER's
auger suck-in, Brawl rivals, the Duel opponent's hits) is scaled by its weight: BRUTUS takes half, the Classic 80%,
ISOTOPE 85%, REVENANT 90% (none at all while PHASED), VOLT-9 and ARSENAL the full push (`PlowDef.knockResist`, `knockScale(kind)` in `src/config/plows.ts`).
A plow's own moves (dash, Saw Charge) are never scaled.

## Classic Plow

**The close-range assassin** (Brawl Stars: Nori): slam snow chunks out of them, then commit to a long charged rush that ends
in your ball slam. +15% HP and full slam damage. Past Packed Ice level 4, each further level adds another +5.5% damage
on the Classic (about +33% at Packed Ice 10, easing toward +66% at very high levels), so its slams and fire keep
up late game. It still plows snow into a ball: the ball grows as you plow and still shields frontal hits while held.

- **SPACE tap (let go within 0.2 s): SLAM.** The original ball slam, unchanged: the plow winds up, lunges and smashes
  the held snowball down ahead of the blade (needs a ball, else an error buzz; 0.5 s cooldown, a tap during it is kept;
  the ball is spent, Snow Reserve keeps its share; Slam Combo, Shatter Slam, Frost / Avalanche Core all apply). Every
  bot (or the other pilot) it hits packs one **❄ SNOW CHUNK** onto the blade (10 at most; ❄ pips under the snowball
  gauge). **Momentum:** a tap slam that lands gives +20% top speed for 1 s (refreshes, doesn't stack).
- **SPACE hold, then let go: PLOW RUSH.** Holding past the tap window charges the rush over ~1 s (V8 Engine, Nitro
  Dash and Mega Hopper shorten the charge a little, never below 0.55 s). While charging the plow keeps its full
  speed and steering (the line turns with it), its blade sparks, a glowing ring sits under it and an icy **line on the ground runs from the blade to the
  landing point** with a ring the size of the slam (the other pilot sees it too). Let go and the plow rushes there in a
  straight, committed line (no steering, 28 m/s): **1.5 m** at the smallest charge up to a **hard cap of 20 m** at full
  charge, at every upgrade level. It **ends in the ball slam**, and **the first bot or pilot it touches triggers the slam
  right there**
  (the old slam: zone and damage from the held ball, Snow Reserve, Slam Combo, Shatter Slam, Frost / Avalanche Core
  all apply; with no ball it is a small 0.6 m slam). **Cash-in:** the slam spends every snow chunk: zone x(1 + 0.05 n)
  and damage x(1 + 0.04 n) for n chunks (x1.5 / x1.4 at 10), shown as a big ❄×n AVALANCHE! from 5 (the rush slam
  itself packs no chunks). The rush also stops
  early (and slams there) at a wall or a big obstacle, or if it is launched up off a ramp lip. Off a deck edge it
  carries on through the drop.
- **Shared meter.** The rush and the SHIFT dash run on the same meter: a rush costs max(0.25, distance / 20) of a full
  charge (5 m or less = a quarter, 20 m = all of it), and the telegraph never runs past what the meter can pay for.
  With less than a quarter, holding SPACE gives one error buzz and no telegraph, and letting go **slams instead** (so
  SPACE never does nothing). A dash, a whirl or a jump during the hold drops the charge; while rushing, SHIFT and E
  wait.
- In the air SPACE is still the air slam.
- **Signature passive: STREAK** (`src/entities/combat/classicStreak.ts`; off in the online Duel, which keeps its
  balance). Every slam or rush slam that hits a bot the previous slam didn't adds a **STREAK** stack (max 4).
  Slamming the same bots again holds the streak but adds nothing, and **3.5 s without a new target drops every
  stack** (a grey fizzle puff and a small "streak lost"). Each stack: **+18% slam damage, +8% top speed** and **15% of
  the dash / rush meter back** when it's gained, so a rush into one bot pays for part of the rush into the next. At 4
  stacks the Classic is **ON STREAK**: its next slam (tap or rush end) is the **SHOCKWAVE FINISHER**, 2x the slam zone,
  +60% damage on top of the 4 stacks (x2.75 in all), 1.8x knockback outward, a forced 0.08 s hit-stop, a big screen
  shake and flash; it hits at least as hard as a ball of max(0.9 m, half the max ball radius), so a ball-less rush
  still lands a real one. Then the stacks reset to 0 (a finisher that hits nothing keeps them).
  - **Looks** (normal-blended solid colours with deep outline shades, so they read on white snow and at night): stack
    colours white, cyan, gold, hot red-orange. **Afterimages**: ghost copies of the hull silhouette (the merged shadow
    proxies, `plow/streakFx.ts`) left every 3 m (1 stack) down to 1.8 m (4) of travel, brighter and longer lived with
    stacks, a deep-coloured outline round each. The hull gets an **edge outline** and a **ground underglow ring** in the
    stack colour that pulse faster with stacks and dim as the window runs out. A new stack pops two rings and sparks at
    the target with a floating "STREAK x2 / x3 / x4". ON STREAK: embers and hot sparks off the blade and the flanks, and
    orange / gold arcs crackling round the hull. Every stacking slam sends a molten ground wave and a short flame wall out
    to the slam zone (hotter with stacks). The finisher: two molten waves (the outer one with a tall flame wall) out to
    the finisher zone, a white-hot dome flash, a ring of flame tongues and a cracked, glowing burn, ice shards and chunks
    flung out round the rim, "SHOCKWAVE!". PLOW RUSH: flames lick off the blade while it charges; while rushing it trails
    fire and embers off both blade edges.
  - **HUD**: a STREAK meter over the ability row, 4 pips filling in the stack colours, a bar that drains with the 3.5 s
    window (blinking in its last 30%), flashing hot "ON STREAK!" at 4; a white burst when the finisher spends it, a grey
    shake when it runs out.

**F: Inferno**, a free fire cone (10 m base reach, more with Inferno Exhaust) that burns bots and ends in a fireball.
Looks (`src/fx/FlameCone.ts`, `src/fx/fireFx.ts`): a streaky shader flame jet with a hot core and a soot shell, fire
billows, tongues and embers over it and scorch under it; in its last 0.45 s a fireball (white core, flame shell, smoke
trail) flies to the blast point, which goes off as a churning fire dome with a molten ground wave out to the blast
radius, flames round the rim and a charred scorch. Burning bots are wrapped in licking flames.

Line: Inferno Exhaust (hotter, faster fire), Shatter Slam (slams throw ice shards at bots around the impact), Snow
Reserve (keep part of your ball after a slam), Slam Combo (back-to-back slams hit harder, stacking up to 3 times; +24% per stack at level 3, +39% at level 8).

**Ultimate: FIRESTORM.** Fire damage fills the meter; when it's full, F fires a 360° fire nova (14 m) that leaves burning
ground. Looks: a flame wall and molten waves sweep out to the nova radius (stopping at deck edges), a fire mushroom
rises from the cast; the burning ground is magma-cracked rock that cools to char over its life (and fades 1.4 s after),
with flame patches, fire tornadoes and ember rain on it.

Vehicles switched to the SNOWBALL kit (⚙ Settings) keep the old SPACE: a tap slams the held ball.

## VOLT-9

In the Duel its attacks hit 1.8x as hard (its kit is built for crowds). **The true ranged pilot:** the Arc Lance
reaches 14 m, it backs off fast while firing (kiting), and in the Duel it is weak bumper to bumper.

No blade: a low, wide rover under a crackling coil tower. It doesn't plow snow or carry a snowball, though deep
snow still slows it down. +12% speed, +25% acceleration and +20% dash, +15% damage, but -5% HP.

- **SPACE (hold): Arc Lance.** Every 0.15 s an arc jumps from the tower to the nearest bot within 60° of the nose and
  14 m (+2.5 m per metre of Mega Hopper ball radius above 1.2 m: about 20 m late; it was 9 m), then **chains a long way**: 6 more hops (plus one per Chain Lightning arc), each to the
  nearest unhit bot within 8 m, the first hop at 60% damage and each one after keeping 90% of the one before. Every
  arc hit (any hop) has a 7% chance to **PARALYSE** the bot for 1.2 s (a stun; bosses half); a paralysed bot can't be
  paralysed again for 2.5 s after. **GROUNDED ARC:** when the locked bot is a boss, or has nothing within 8 m to chain to
  (a straggler), the arc grounds into it for 1.75x damage (2.6x on a boss) and faces only half its armour; on a boss the
  chain still runs on to its adds. Bots only (the Duel is unchanged). A grounded arc reads: a heavier white bolt
  that forks down through the bot into the floor, a lower buzz, and a **GROUNDED** pop (GROUNDED ×2.6 on a boss) with a
  deep zap when it first grounds, repeated at most every 1.6 s. A paralysed bot crackles with a blue-white outline of
  short arcs for as long as the lock lasts, so frozen bots read at a glance. It stays locked onto its target
  while that bot stays in reach. Overclock speeds the arc up. Past 9 m the bolt jitters wider so a 14-20 m shot still
  crackles.
  **Kiting:** while the lance fires, VOLT-9 reverses at up to 80% of its top speed (every other plow, and VOLT-9
  when not firing: 45%), so it can back off a diver and keep the lance on it.
  **Close-range penalty (Duel only):** an arc on an opponent whose gap is under 3 m hits for 0.6x, ramping linearly
  back to full at 5 m. The gap is bumper to bumper: centre-to-centre distance minus both hull radii (1.6 m each for
  plows). Bots take full damage at any range. On the Duel guest the bolt is drawn onto the opponent's hull (visual
  only; the host deals the damage).
- **E: Static Field.** An electrified field rides with the rover for 2.5 s (6.5 m, wider with Tesla Field). It pulses
  every 0.5 s, the first pulse a bigger burst: each pulse damages and stuns every bot inside for 0.7 s, so bots caught in
  it stay locked down while you drive through a pack. It recharges on the E timer (Whirlwind Turbine and Overclock
  shorten it).
- **F: Thunderclap.** A free lightning storm that costs a little HP. The self-shock escalates fast if you chain-spam
  it, and the meter over the F icon shows the next clap's cost.

Line: Chain Lightning (also adds Arc Lance hops: +1 per 2 arcs), Tesla Field (passive aura, and a wider Static Field),
Thunderclap (its damage also overcharges Arc Lance and Static Field), Battery Shield, Arc Lance (the primary's own
line: every level +10% arc damage, chain hops included, and +5% arcs per second, the rate tapering past level 5).
Packed Ice raises all of it.

**Ultimate: SUPERCELL.** Any damage fills the meter. Three waves of sky lightning hit everything within 18 m, with
no Overload backlash.

## BRUTUS

A wrecking mech: tracks, a hunched armoured torso, two piston fists and a flat buzzsaw on each front corner.
No blade, no snowball (snow still drags on the tracks). +35% HP and +20% damage, but -8% acceleration and -10% dash.

- **SPACE (hold): Wrecking Fist.** Punch, punch, finisher, one every 0.26 s with **no cooldown**: the combo loops for
  as long as you hold SPACE. The bot nearest the fist line takes the full hit, the rest of the fist's arc 35%. The
  finisher (both fists) hits 2.2x, stuns 0.5 s, hurls the bot away and sends a **shockwave** rolling 8 m on down a
  lane ahead, hitting every bot in it for a jab's damage and shoving it back. Fists reach 4 m past the hull.
  **Solid hits, not snowballs:** every jab that lands square **staggers** the bot (0.18 s stun, it reels back), punches
  crunch through frontal plates (Brute Dozer / Frostbyte front take 80% instead of 30% / 50%), and each landed jab gives
  a short meaty hit-stop with hot metal sparks, grit and dust at the contact point (no white puffs). In the Duel BRUTUS hits at 0.7x so it stays fair.
- **E: Saw Charge.** A 0.6 s forward charge (17 m/s) with both saws screaming: every bot around the nose is shredded
  every 0.1 s and flung aside. Recharge = the E (Whirlwind Turbine) cooldown.
- **F: Ground Pound**, a free leap you can't be hit during, then an AoE damage ring with knockback and stun.
- DASH (L-SHIFT) as everyone.

Upgrade mapping: Mega Hopper = bigger fists (reach and damage); Momentum = harder fists (grows with the square of
the level) plus rams / dash strikes scaled by speed; Buzzsaws = Saw Charge damage (+half its dps) and reach;
Whirlwind Turbine = Saw Charge damage and recharge; Iron Hide and Ground Pound unchanged.

Line: Ground Pound, Buzzsaws, Iron Hide, Momentum, Piston Fists (the primary's own line: every level +10% punch damage,
finisher and splash included, and +0.3 m fist reach, tapering past level 5), Spiked Hull (passive: bots within about
3.4 m of the mech take 7+ dps, x your damage mult, ticking every 0.3 s, and get shoved away; sparks on the hull show
it).

**Ultimate: EARTHQUAKE.** Any damage fills the meter. Three shockwaves roll out to 19 m (1.07x pound damage each, a little more as Ground Pound is upgraded).

## ISOTOPE ☢️

**The specialist:** zone control (Fallout Trail, Meltdown pools), damage over time (RAD DOSE) and tank-buster.

A long, low nuclear flatbed: a stubby armoured cab, a big glowing reactor capsule lying on the bed with control rods
bobbing out of it, twin cooling stacks, a spinning vent fan and a sprayer nozzle over the nose. No blade, no snowball
(deep snow still slows it). +5% speed and +20% HP; bots it irradiates glow green, take +30% damage from you
and burn (radiation damage every 0.5 s while it lasts, 3 s after the last dose, or for as long as a RAD DOSE is
still soaking in). **Tank-buster:** every burn tick also takes 0.5% of the target's max HP per second of burn, as true
damage on top (no damage mult, vulnerability or armour, no lifesteal). Bots count their max HP only up to 1500 (just
above the base campaign bosses, below THE DONALD / MEGAPLOW and Hard / Survival-scaled bosses), so a fresh run's boss
loses about 7.5 HP/s but a huge late boss doesn't melt; Duel plows count in full (BRUTUS's 540 HP burns ~2.7 HP/s,
ARSENAL's 360 ~1.8 HP/s; the Duel lands it unscaled, with the usual area-ability diminishing returns). Sim: ISOTOPE
1-target DPS fresh 80 -> 87, mid 363 -> 371, high 1799 -> 1806. **Lead lining:** a bot it has irradiated hits ISOTOPE 20% softer (bots only; Duel and Brawl
unchanged), so dosing a pack before wading into it pays off.

- **SPACE (hold): Rad Sprayer.** Every 0.12 s (faster with Overclock) the nozzle hoses a glowing cone (about 100°
  wide, 8.5 m + Mega Hopper reach). The nearest bot in it takes the full dose, every other bot in the cone 65%; all
  of them get irradiated. **RAD DOSE (extended radiation):** half of a spray hit lands on contact; the rest soaks
  in as a dose (x1.4 for the wait) that keeps burning long after you stop spraying or move on — a slice every 0.5 s
  (a fifth of what's left, plus a small floor), roughly 8-15 s of burn after a good soak — and the bot stays
  irradiated (+30% damage taken, base burn) while it carries a dose. Contagion: every burn leaks 20% into the nearest
  undosed bot within 3.5 m, so a dense pack keeps cooking. Half of the spray's damage counts toward Critical Mass.
  With lifesteal (Salvage, from Scrap Recycler) the dose's slice of each burn repairs the plow like a normal hit;
  the base radiation burn, puddles, pools and the aura still don't heal.
- **E: Fallout Trail.** For 4 s the reactor dumps coolant: a toxic puddle every 0.3 s behind you (about 2 m wide,
  3.5 s each) that doses and irradiates every bot driving through it and grips it for a moment (once per 0.3 s,
  overlaps don't stack). Recharge = the E
  (Whirlwind Turbine) cooldown.
- **F: Meltdown**, a free toxic blast that melts the snow and leaves a glowing fallout pool.
- DASH (L-SHIFT) as everyone.

Line: Meltdown (also overheats the reactor: Rad Sprayer and Fallout Trail hit harder, steeply at high levels),
Half-Life (bigger, hotter, longer pools and wider, hotter trail puddles), Rad Aura (passive radiation around you),
Chain Reaction (irradiated bots explode when wrecked, setting off their neighbours), Rad Sprayer (the primary's own
line: +25% spray dose per level for 3 levels, then +6% per level, splash included, and +0.5 m reach, tapering past
level 5).

Upgrade mapping: Packed Ice = all damage; Mega Hopper = Rad Sprayer reach; Whirlwind Turbine = Fallout Trail recharge
and heat; Snow Compactor = puddles linger longer (up to 2x); Avalanche Core = wider spray cone (about 120°); Frost Core = the
puddle sludge holds bots (0.6 s per tick).

**Ultimate: NUKE.** Radiation damage fills the ☢ Critical Mass bar; when it's full, F fires an instant huge blast
(2.6x Meltdown damage) and a giant fallout pool.

## ARSENAL 🎯

Not a plow at all: a futuristic magnetic / laser vehicle with no blade and no snowball (+10% speed, -10% HP). **Every
weapon hits bots 1.25x as hard** (Campaign, Survival, Brawl); in the Duel it fights at normal strength. Two huge rugged
off-road wheels carry the nose (armoured hubs, glowing cyan rims, they spin with the ground speed); there are no
wheels at the back: the rear hovers on a **gyro core**, three thin armoured rings nested like a gyroscope, each
spinning on its own axis round a small white-hot crystal, held in an armoured cradle between two short struts and
throwing faint light rings onto the snow. The rings spin up with speed and while the laser fires, and the rear
bobs gently. A sloped dark gunmetal hull sits between, with a low turret carrying the laser emitter (locked facing
forward, a flat cyan collar round its tip) and the repulsor lens in the nose. Snow slows it like any other
vehicle; DASH is shared. Its role is the **mid-range magnetic disruptor**: it wants the fight at the end of its laser
(~10 m), not in a brawler's face, and tugs targets around rather than shoving them away. It aims by steering:
the laser fires dead straight off the nose, no homing.

- **Space (hold): Mag Laser.** A rapid fire of **fat laser bolts**: while held, about 12 a second leave the nose
  emitter (faster with levels, a little faster with Overclock, 15 a second at most). Each bolt is **hitscan**, dead
  straight along the hull's heading (no homing, no spread): it hits instantly out to its reach (~10 m, more with levels
  and Mega Hopper), widening from about 1.6 m at the nose to about 5.6 m at full reach, so it is easy to aim (Whirlwind Turbine widens it more), and **pierces**: every bot on its line within that
  reach and height band takes one hit, and each is **tugged** toward ARSENAL (divided by the bot's mass, bosses barely;
  in the Duel a small pull on the other plow scaled by its heaviness like any push, BRUTUS half). A prop in the way
  breaks and stops the bolt; so does the ground. Bolt hits are direct hits (one armour check each; in the Duel they
  skip the i-frames, at the reduced 'round' scale). Each bolt is a short (~0.08 s) flash of a solid saturated-cyan beam
  with a dark navy outline and a white-hot core, a muzzle flash and an impact flash, so it reads on sunlit snow and at
  night alike; a quick zap per bolt and a meatier crackle on hits. Fresh, a bolt hits for 2.87 (+0.93 a level to 5,
  +0.47 after; x your damage mult, x1.4 on bots): 34.4 DPS on one target at 12 a second; its tug is ~2.9 m/s (2.5 on
  a plow in the Duel). In the Duel the other player sees your bolts too.
- **E: Mag Repulsor.** A magnetic wave bursts out of the nose across a 60° wedge (Snow Compactor widens it, 90° at
  most) and sweeps out to ~13 m in 0.3 s: a cyan arc wall racing over the snow, field-line streaks and a gyro flare.
  Every bot in the wedge takes one big hit as the front passes (full damage out to half its reach, 70% at the edge)
  and is flung away from you (bosses barely move). No aiming help, no lock: point
  the nose at the pack. In the Duel it shoves the other pilot a moderate amount and hits for 60% (one big hit gets no
  tick-by-tick diminishing returns).
- **F: Polarity Burst.** The gyro rings snap flat into one spinning disc and a cyan event horizon opens 16 m round a
  singularity point 4 m ahead. For about a second every bot inside is dragged toward it (bosses less), streaking in;
  then it collapses and detonates: a cyan shockwave hits everything in the clump and flings it outward. A lone bot
  takes missile count x missile damage (the old salvo's worth); with more caught each share is thinner but the total
  bigger.

Line: Mag Laser, Mag Repulsor, Polarity Burst, Energy Barrier (a recharging shield, since there's no ball to hide
behind), Scrap Magnet (passive: a magnetic field, 7 m and wider with levels, does a
trickle of damage to bots inside, about a quarter of Rad Aura before the PvE bonus. **Strip scrap:** the ring doesn't
depend on wrecking cannon fodder: every 20% of a target's max HP your weapons tear off (laser, repulsor, burst,
singularity) rips a shard off it, bosses every 6% (at most 2 per hit), and every bot you wreck sheds one too; the ring's
own shard hits and the field count at a quarter rate (a ring grinding a boss slowly tops itself up, but stays full only
while you fight). A shard torn off within 12 m flies in and orbits the vehicle 3.5 m out for 15 s, up to 4 + level
shards (12 at most); each shard that passes through a bot hits it, each bot at most every 0.4 s per shard; all of it
gets the 1.25x PvE bonus against bots. In the Duel the opponent sheds shards the same way.) The line ids are the old ones (armCannon,
armLaser, armMissiles, ...), so saved levels carry over.

The snowball lines still pay off: Packed Ice is the damage multiplier for every weapon, Mega Hopper adds laser
reach (+1.5 m per extra metre of max ball radius), Whirlwind Turbine makes the beam wider (+0.1 m per extra metre of
spin radius) and Snow Compactor widens the Mag Repulsor's wedge.

**Ultimate: SINGULARITY.** Any damage fills the meter. A black hole opens over the densest crowd within 40 m (or
12 m ahead when nothing is near): a true black core with a bright photon ring, gravitational lensing that bends the
arena behind it, and a tilted, swirling accretion disc. For 3 s it drags every bot within 40 m of it toward the core,
ever faster (bosses less), with small damage ticks and a building rumble; then it shrinks to a point and explodes:
a blinding flash (toned down with Reduce flashing), a huge shockwave, big damage to everything within 40 m (full
within 12 m, half at the rim, thinner shares the more it catches) and everything flung outward.

## PHANTOM 💀 (internal id `revenant`; it shipped as REVENANT)

**The hit-and-run reaper:** it dodges THROUGH a pack, chains it, and reaps it. Low HP (+12%, below the Classic's +15%),
+8% speed, no real ranged attack.

A spectral reaper-car: a low, sleek void-black core (a fixed colour, never repainted) with violet seams glowing
through it, wearing **floating armour plates** that take the Paint Shop colours (so any paint reads as armour over
the ghost), under a gloss-black bubble canopy with faint ghost faces drifting inside. Two wraith fins rise off the
tail trailing tattered violet ribbons that ripple harder at speed. It rolls on **hubless spectral ring wheels** with
floating rune rings. Two **wraith claws** wait in glowing rifts on the front corners of the hood (`vehicles/revenantClaws.ts`):
monstrous skeletal hands, a broad bony palm with spurs on its back and a spiked wrist, three long knuckled fingers and a
thumb, each ending in a hooked, scythe-curved glowing talon; behind the hand one thick ridged forearm bone with an
elbow spike, and no upper arm, only torn ectoplasm streaming back into the rift. Bones are near-black violet with a
bright rim and glowing cracks, the talons glow. Idle only the rifts glow (wisps lick out of them); SPACE held keeps the
claws half out, hooked and twitching, between rakes; the Paint Shop shows them raised.
A halo hovers over the canopy (the toll beacon: a ring of light on every toll) and **the Reliquary**, a soul cell
between two glowing emitter rings, floats behind it with the souls swirling inside (one wisp per soul). Slit
headlights spill purple ghostfire over a fanged grille; purple mist underglow. PHASED, the body dissolves translucent
with a glitchy scanline shimmer, a skeletal chassis frame shows inside it and ghostfire wisps trail behind. Every
effect is a solid violet with a dark edge, so it reads on sunlit snow as well as at night. No plow blade, no snowball.

**SOUL SIPHON (passive).** Every PHANTOM hit (REAP, MANIFEST, SOUL GRASP, SHADE bursts) repairs the plow by 6% of the
damage dealt (3% in the Duel; `REV_LIFESTEAL` / `REV_LIFESTEAL_DUEL` in combat/revenant.ts), on top of the Salvage Rig
perk. THE WILD HUNT's own damage doesn't heal.

**SOULS (0-10, the Reliquary; the 10-pip soul lantern over the ability row, the first 3 marked).** +1 a wreck (bosses
and Brawl rivals +2), +1 more if it was Haunted, +1 a bot PHASED through (3 a Phase at most). In the Duel, +1 per 10%
of the other pilot's max HP you deal. SOUL GRASP spends them; banked souls power THE WILD HUNT.

- **Passive: HAUNT.** A bot you phase through is Haunted for 6 s: a wavy purple ghost chain tethers it to you, a pale
  overlay and a skull wisp float over it, and it takes +25% damage from you. Wrecked while Haunted it drops a soul and
  rises as a **PHANTOM**: a short-lived translucent ghost copy that charges the nearest bot (14 m) once and bursts in
  ghostfire (3.5 m, 40 damage x your damage mult), so kills chain through a group (4 phantoms at a time at most).
- **SPACE (hold): REAP.** The wraith claws rake alternating left and right, 2.5 a second (Overclock speeds them up),
  across a 140° arc out to 7 m ahead: the claw on that side surges out, cocks back, rakes across low with its talons
  fanned wide (talon trails behind them) and snaps shut into a grab at the end of the stroke; its talon tips reach the
  end of the arc and the claws grow with the reach. Every third rake is a big Reap: the gap before it is 1.75x the
  normal one (`BIG_WIND`) while both claws rear back high beside the cab, then they crash across together, crossing in
  front of the nose; 20% wider, triple damage (`BIG_MULT`; the longer wait makes it exactly the old damage a second:
  1 + 1 + 3 over 0.4 + 0.4 + 0.7 s, against 1 + 1 + 2 over 1.2 s), and it hits Haunted bots twice. 8.6 damage a rake
  fresh (x your damage mult). Spectral claw gouges (a dark edge, a violet body, a hot core) tear across the arc ahead,
  two crossing sets on the big Reap. Only the nearest bot in the arc takes the full rake; the rest take 82%. In the
  Duel it hits the other pilot at 86% (one hit even on the big Reap).
- **E: PHASE.** 1.2 s spectral: +30% top speed, through bots, props and attacks (no damage taken, no pulls, tows or
  knockback). Every bot passed through is Haunted. On exit, **MANIFEST**: a ghostfire shockwave (5 m, 30 damage),
  +25% damage and +0.8 m for every soul taken in that Phase. Recharges in 6 s (Ectoplasm and Nitro Dash shorten it,
  never under 4 s).
- **F: SOUL GRASP (3 souls; greyed out under 3).** Spectral chains from the Reliquary yank every Haunted bot within
  20 m to you, hurt it (34) and stun it 1 s; with none Haunted they seize the nearest three and Haunt them. A short
  1.5 s recharge stops wreck-fed souls chain-casting it in a crowd. In the Duel the chains hold the other pilot 0.6 s.
- DASH (L-SHIFT) as everyone.

Line: Reaper's Claws (REAP damage and reach), Ectoplasm (MANIFEST damage and radius, PHASE recharge), Soul Chains
(SOUL GRASP damage, stun and reach; THE WILD HUNT scales with it, and it grows the ultimate meter like every plow's F
upgrade), Haunting (Haunt damage bonus and length, PHANTOM burst). Every ability is free at level 0.

Upgrade mapping: Packed Ice = all damage; Wide Blade = longer claws (+0.5 m per extra metre of blade); Nitro Dash =
a faster PHASE recharge; Whirlwind Turbine = a harder MANIFEST; Overclock = faster sweeps and recharges.

**Ultimate: THE WILD HUNT.** Any damage fills the ⚰️ meter (MANIFEST, phantom and Grasp bursts count at 34%, Reap hits
past the nearest target at 30%). F with the meter full: the beacon tolls three times and the arena darkens under a
purple fog; for 7 s you lead a stampede of 8 phantom hearses (+1 per banked soul, 18 at most): outlined, translucent
ghost copies of the hull that follow your exact path like a snake. You are PHASED the whole time, and anything on the
path is trampled by every rider that passes (1.7x Soul Chains damage a rider, each rider hits a bot at most every
0.5 s). At the end they all converge on you and ERUPT (10 m +0.3 m per soul spent; 4x Soul Chains damage +0.5x per
soul spent; the souls are consumed). In the Duel the riders hit the other pilot as they pass, under the usual Duel ultimate cap.

## Focus: which hits are SPACE / passive / ultimate and which are E / F

The two Garage **Focus** upgrades ([progression.md](progression.md#focus)) scale a plow's hits by kind:
🔮 Ability Focus boosts **E / F**, 🎯 Weapon Focus boosts **SPACE + passives + the ultimate**. Each hit is tagged
in its kit (`Focus` in `src/entities/combat/shared.ts`) and multiplied on top of the damage multiplier:

| Plow | SPACE / passive (🎯) | Ultimate (🎯) | E / F (🔮) | Neutral (no Focus) |
|---|---|---|---|---|
| Classic | ball slam (tap, PLOW RUSH, STREAK finisher), Shatter Slam shards, air slam | FIRESTORM nova, burning ground, storm burns | E whirlwind; F Inferno cone, fireball and its burns | rams, dash strikes, stomps |
| VOLT-9 | ARC LANCE; Tesla Field aura | SUPERCELL | E STATIC FIELD; F Thunderclap blast, sky strikes and electrified ground | Chain Lightning arcs (a share of a hit already scaled), rams, dash strikes, stomps, air slam |
| BRUTUS | Wrecking Fist jabs and finisher shockwave; Spiked Hull | EARTHQUAKE | E Saw Charge; F Ground Pound (also the air pound) | rams, dash strikes, stomps, air slam |
| ISOTOPE | RAD SPRAYER and its RAD DOSE; Rad Aura; Chain Reaction blasts | NUKE blast and its giant pool | E FALLOUT TRAIL puddles; F Meltdown blast and fallout pool | the base radiation burn and tank-buster slice, rams, dash strikes, stomps, air slam |
| ARSENAL | Mag Laser; Scrap Magnet field and shard ring | SINGULARITY | E Mag Repulsor; F Polarity Burst | rams, dash strikes, stomps |
| PHANTOM | Reaper's Claws; Haunting SHADE bursts | THE WILD HUNT riders and finale | E PHASE's MANIFEST; F SOUL GRASP | rams, dash strikes, stomps, air slam |

Cooldowns: Ability Focus shortens every time-based E / F recharge (Weapon Focus leaves them alone): the whirl / E charge
(Static Field, Saw Charge, Fallout Trail, Mag Repulsor), PHASE, Inferno, Thunderclap, Ground Pound, Meltdown,
Polarity Burst and SOUL GRASP's short recharge (its soul cost is unchanged). The floors still hold (0.35 s for
everything, 4 s for PHASE). On the **SNOWBALL** main-attack setting a vehicle's ball slam is a generic slam (neutral)
and its E whirl is an ability. The dash, the Classic's slam cooldown and the PLOW RUSH meter are untouched.

## Ultimates and the kill-cam

The ultimate meter sits under your HP bar, and the F button changes when it's full. An ultimate's own damage never
refills its meter. When one ultimate scores its 3rd kill within 4.5 s, the game drops into slow motion for about a
second, the camera swings out to frame the wreckage, and a banner shows the tally ("💥 x5 ULTIMATE WIPE"). This plays
in the Campaign, Survival and Brawl, never in the Tutorial or the Duel, and can be turned off in ⚙ Settings
(**Ultimate kill-cam**).
