# Comedy layer

The story text (`src/config/lore.ts`) was always funny. This layer puts the jokes into the fights themselves. It is
purely cosmetic, apart from the cowardly-minion flinch below, and can be switched off in **Settings > Video > Bot emotes
& heckles**.

Code: `src/core/comedyDirector.ts` (decides what happens), `src/fx/Bubbles.ts` + `src/fx/bubbles.css` (the on-screen
bubbles and the leaflet), `src/fx/comedyProps.ts` (Ω's slide deck, falling hats and apology cards), and all the writing
in `src/config/comedy.ts`.

## Boss heckles

Campaign bosses talk in speech bubbles that follow them on screen. When a speaker is off screen, its bubble clamps to
the screen edge with an arrow pointing at it. Lines are keyed to what just happened (`BossCue`):

| Cue | When |
|---|---|
| intro | the fight starts (after the boss card) |
| idle | every 10 to 15 s of nothing |
| hit / hurt | it lands a hit on you / takes one worth 4.5% of its HP |
| miss / wall | a charge ends without touching you / it charges into a wall |
| stun | it gets stunned, dizzy or its core exposed |
| phase | a new phase or an enrage |
| low | your plow drops under 30% HP (once a round) |
| gloat / death | you're wrecked / its last words |

- **FROSTBYTE** reads ads ("This beating is brought to you by Project WHITEOUT") and plays a jingle sting when it hits you.
- **BULLDOZA** grumbles about its warranty.
- **THE GRINDER** talks only in sat-nav ("In 200 metres, turn into the plow." / "Recalculating...").
- **SLUSH & SLEET** argue with each other instead of with you (`TWIN_DIALOGS`), chip in on each other's hits, and the
  survivor's enrage line is "...I never even liked SLEET."
- **THE DONALD** and **MEGAPLOW Ω** keep their own taunt rotations; the layer adds hit / hurt / low / gloat / death lines.
- **MEGAPLOW Ω** presents a hologram slide deck over its head (`OMEGA_SLIDES`): one deck per phase, a slide every 11 s,
  and reaction slides when it lands or takes a hit ("SLIDE 14: WHY YOU LOSE", "SLIDE 15: Q&A (no questions)").

Limits: 4 s between one boss's lines (phase, death, intro and gloat always go), 1.6 s between any two bosses' lines.
PROTOCOL C echoes never heckle (THE CHAIRMAN owns that stage).

## Emotes

Minions pop round emote bubbles (an emoji, or a short word such as "NOPE") over their heads. The pools are in `EMOTES`:
spotting you, getting hit / stunned / frozen / launched / lava'd, landing, a buddy wrecked nearby ("NOT KEVIN!"), your
3-kill combo, the last bot standing ("JUST ME?"), a Snow Thief getting away with snow ("YOINK"), a Bulwark blocking,
Slushlings splitting off, the boss arriving ("LOOK BUSY"), bots idling on the boss leash, the whole arena celebrating
your wreck, and last words that stay where the bot was wrecked. Bosses get wind-up, stun, rage and low-HP emotes.
In Brawl only the hit and wreck emotes run (the Brawl chat does the talking).

Limits: one emote per bot every 2.4 to 3.2 s, at most 14 on screen, 0.18 s apart (reactions to something that just
happened skip that gap).

## Cowards

Small minions (Scrappers, Snow Thieves, Rally Bots, Slushlings, Flurry Gunners, Buzzsaws) within 10 m in front of you
while you hold a snowball of 1.35 m or more sometimes panic: they run straight away for 1.15 s and shout about it.
Never bosses, never mid-attack, at most once every 6 s per bot. It is the only part of the layer that touches the
simulation (`Bot.scared`, steered in `EnemyManager.step`), and it switches off with the setting.

## Lore gags

- A Scrapper's hit sometimes slaps a WHITEOUT leaflet onto your windscreen (at most once every 14 s).
- A wrecked Rally Bot's "very nice hat" pops off and drifts down; a wrecked Snow Thief leaves a "SORRY" card.
- A Snow Thief drops some of its stolen snow when you hit it.

## After a wreck

The results screen names the **cause of death** from whatever landed the last hit (`DEATH_LINES`, using the attacker
that `plowDamaged` now carries, or lava), plus an insurance claim and a Road Crew tip. The pause menu shows a tip too,
and Garage gear cards carry a line of dry flavor text (`GEAR_QUIPS`).

## Testing

- `tests/comedy.test.ts`: every line fits a bubble, every campaign boss covers its cues, every bot type has a death line,
  the slide bullets stay short, gear quips name real gear.
- `node scripts/comedy-probe.mjs [outDir]` (add `PW_EXE=/opt/pw-browsers/chromium` in the cloud container): walks
  arenas 1, 4, 5 and 6 headless and screenshots the emotes, FROSTBYTE heckling, the twins arguing, the leaflet, the
  cowards, the hats, Ω's slides before and after phase 2, the gloat, and the results screen.
