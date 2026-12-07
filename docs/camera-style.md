# Camera style

Always-on screen effects layered over the follow camera. They are purely visual (no gameplay or framing logic
depends on them) and switch off together in **Settings > Video > Camera effects**.

Code: `src/fx/cameraStyle.ts` (tuning, the shared `CAM_FX` state and pure helpers), `src/fx/CameraRig.ts`
(`updateStyle()` computes everything each frame) and `src/render/post.ts` (draws it).

| Effect | When | Where it draws |
|---|---|---|
| **Rush** | near top speed (70–92% of max, so a plow carrying a big ball still gets it): the camera drops 1.6 m, comes 1 m closer, aims a bit higher and widens 4° (the widening only with "Widen view at speed") | camera |
| **Speed lines** | with Rush, and in every dash: streaks race out from just below the screen centre | overlay, every quality |
| **Bank** | the camera rolls into hard turns (yaw rate × speed, capped at 4°); scaled down by the shake settings, never during the kill-cam | camera |
| **Colour split** | big FOV punches, impact kicks, heavy shakes and hard landings split the RGB channels radially; held through a hit-stop, gone in 0.3 s | output pass, HIGH only |
| **Focus blur** | slow-mo (boss kills, the round-clearing kill) and the ultimate kill-cam: a zoom blur away from the action (the shot, else the plow), slightly colder and darker at the edges | output pass, HIGH only |
| **Letterbox** | the same moments: black bars slide in top and bottom | overlay, every quality |

The jolt is driven by the camera's own inputs (`punchFov`, `kick`, `addShake`, `thump`), so anything that already
shakes the camera hard also splits the colours, independent of the shake slider. The player's smash-tier hits (the motion pass's `impact`
event, tier 3: the ones that flash the victim white) split them too. The slow-mo level comes from
`Impact.slowMoK` (hit-stops are excluded, so every small hit does not blur the screen).

Cost: nothing at rest. The overlay is one full-screen triangle while lines or bars show. The colour split and blur add
24 texture reads per pixel to the bloom output pass only while one of them is on. The overlay's program is compiled in
the shader warm-up (`compileBloomChain`), on every quality.

Testing: `tests/cameraStyle.test.ts` (rush band, bank caps, jolt mapping, easing, rest state) and
`node scripts/camera-probe.mjs [outDir]` (add `PW_EXE=/opt/pw-browsers/chromium` in the cloud container). The probe
screenshots cruise vs rush vs the setting off, a bank, a jolt, a boss-kill slow-mo, the kill-cam, and the no-bloom path.
