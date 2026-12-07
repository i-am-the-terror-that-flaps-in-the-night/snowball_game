// Headless motion-pass probe: node scripts/wreck-probe.mjs [outDir]
// (cloud containers: PW_EXE=/opt/pw-browsers/chromium node scripts/wreck-probe.mjs <outDir>; never `playwright install`)
// Drives window.__game (?debug) frame by frame (animation loop stopped, manual g.tick(1/60), the game's own render
// path) and captures frame sequences of docs/motion-pass.md parts 2-4: hit reactions on a Scrapper, a Brute and a
// boss, a kill that tumbles into an arena wall, a kill on a sloped terrain arena, a wreck sinking into lava and a big
// slam with white impact frames. Each sequence is saved as single frames plus a contact sheet (<name>-sheet.png).
// Checks: bots tilt / squash / go white when they should, a killed bot is gone from gameplay at once (queries, alive
// count, HP bar) while its wreck lives on, wrecks stay above the ground and inside the walls, burst within 0.8-1.6 s,
// the lava wreck sinks, the pool caps live wrecks (12, LOW 6), and Reduce flashing / Reduce camera shake apply.
// Fails on console errors or a failed check.
import { createServer } from 'vite';
import { chromium } from 'playwright';
import { mkdirSync, readFileSync } from 'node:fs';

const out = process.argv.slice(2).find((a) => !a.startsWith('--')) || '/tmp/wreck-probe';
mkdirSync(out, { recursive: true });
const port = 6600 + Math.floor(Math.random() * 100);
const server = await createServer({ root: process.cwd(), server: { port, strictPort: true, fs: { strict: false } }, logLevel: 'error' });
await server.listen();
const browser = await chromium.launch({
  ...(process.env.PW_EXE ? { executablePath: process.env.PW_EXE } : {}),
  args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'],
});
const errors = [];
const fails = [];
const log = (...a) => console.log(...a);
const W = 960;
const H = 540;
const page = await browser.newPage({ viewport: { width: W, height: H } });
page.on('pageerror', (e) => errors.push(e.message));
page.on('console', (m) => {
  if (m.type() === 'error') errors.push(m.text());
});
await page.goto(`http://localhost:${port}/?debug`, { waitUntil: 'load' });
await page.waitForTimeout(1500);

await page.evaluate(async () => {
  const g = window.__game;
  const post = await import('/src/render/post.ts');
  g.renderer.setAnimationLoop(null);
  // every tick: the worst wreck clearance above the ground, the furthest a hull got past a wall, wall hits, lava sinks,
  // burst ages (wrecks/wreckBody.ts state, sampled after the whole tick)
  const { ARENA } = await import('/src/core/types.ts');
  const en = () => g.ctx.enemies;
  const world = { ground: (x, z, y) => en().wreckGround(x, z, y), minX: -1e4, maxX: 1e4, minZ: -1e4, maxZ: 1e4 };
  const ext = { minX: 0, maxX: 0, minZ: 0, maxZ: 0 };
  const watch = { minClear: Infinity, maxOver: -Infinity, wall: false, sank: false, lives: [], seen: new Set() };
  const tick0 = g.tick.bind(g);
  g.tick = (dt) => {
    tick0(dt);
    const pool = en().wrecks?.pool;
    if (!pool) return;
    for (const b of pool.bodies) {
      if (!b.active) continue;
      if (!b.sinking) watch.minClear = Math.min(watch.minClear, b.clearance(world));
      b.extent(ext);
      watch.maxOver = Math.max(watch.maxOver, ext.maxX - ARENA.maxX, ARENA.minX - ext.minX, ext.maxZ - ARENA.maxZ, ARENA.minZ - ext.minZ);
      if (b.wallHit) watch.wall = true;
      if (b.sinking) watch.sank = true;
      if (!watch.seen.has(b.seq)) {
        watch.seen.add(b.seq);
        watch.lives.push(b.life);
      }
    }
  };
  const cam = { on: false, x: 0, y: 0, z: 0, tx: 0, ty: 0, tz: 0, follow: null };
  // clean shots: no HUD / DOM overlays, no comedy bubbles
  const S = await import('/src/core/settings.ts');
  S.settings.comedy = false;
  const st = document.createElement('style');
  st.textContent = 'body > *:not(#app) { display: none !important; }';
  document.head.appendChild(st);
  window.__p = {
    cam,
    watch,
    resetWatch() { Object.assign(watch, { minClear: Infinity, maxOver: -Infinity, wall: false, sank: false, lives: [] }); },
    tick(s) { for (let i = 0; i < Math.round(s * 60); i++) g.tick(1 / 60); },
    until(fn, max = 30) { for (let i = 0; i < max * 60; i++) { if (fn()) return true; g.tick(1 / 60); } return false; },
    render() {
      const c = g.ctx.camera;
      if (cam.on) {
        // follow: the offsets are relative to the followed object (a bot, or its wreck root)
        const f = cam.follow;
        const fx = f ? f.x : 0;
        const fz = f ? f.z : 0;
        const fy = f ? f.y : 0;
        c.position.set(cam.x + fx, cam.y + fy, cam.z + fz);
        c.lookAt(cam.tx + fx, cam.ty + fy, cam.tz + fz);
        c.updateMatrixWorld();
      }
      post.renderFrame(g.renderer, g.ctx.scene, c);
    },
    tank() { g.ctx.stats.maxHp = 1e5; g.ctx.plow.applyStats(g.ctx.stats); g.ctx.plow.hp = 1e5; },
    quiet() { g.ctx.waves.clear(); for (const e of g.ctx.enemies.query(0, 0, 1e4)) g.ctx.enemies.dismiss?.(e); },
    spawn(type, x, z, heading = 0) {
      const e = g.ctx.enemies.spawn(type, x, z, { noGate: true, heading });
      e.entering = false;
      // a statue for the shot: no AI moves
      e.stun = 0;
      return e;
    },
    /** Freeze a bot's AI (it still renders and reacts). */
    hold(e) { e.stagger = 99; },
    /** Park the plow at (x, z) facing `h` (out of the way of the shot). */
    plowAt(x, z, h = 0) { const p = g.ctx.plow; p.position.set(x, p.position.y, z); p.heading = h; p.speed = 0; },
    vec(x, y, z) { return g.ctx.plow.position.clone().set(x, y, z); },
    hit(e, dmg, o = {}) {
      const kb = o.kb ? g.ctx.plow.position.clone().set(o.kb[0], 0, o.kb[1]) : undefined;
      const k = g.ctx.enemies.damage(e, dmg, { source: o.source ?? 'ram', fromX: o.from[0], fromZ: o.from[1], knockback: kb, ult: o.ult });
      if (e.alive) e.stagger = 99;
      return k;
    },
    wrecks() { return g.ctx.enemies.wreckCount; },
    /** Live wreck bodies (pool internals, for checks). */
    bodies() { return g.ctx.enemies.wrecks.pool.bodies.filter((b) => b.active); },
  };
});

const ev = (fn, arg) => page.evaluate(fn, arg);
const check = (ok, what) => {
  if (!ok) fails.push(what);
  log(ok ? '  ok  ' : '  FAIL', what);
};
const frame = async (path) => {
  await ev(() => window.__p.render());
  await page.screenshot({ path });
};
/** Capture `n` frames: frame 0 now (right after the hit), then `step` ticks between frames. Returns the paths. */
async function sequence(name, n, step = 1, every) {
  const paths = [];
  for (let i = 0; i < n; i++) {
    const p = `${out}/${name}-${String(i).padStart(2, '0')}.png`;
    await frame(p);
    if (every) await every(i);
    paths.push(p);
    await ev((k) => { for (let j = 0; j < k; j++) window.__game.tick(1 / 60); }, typeof step === 'function' ? step(i) : step);
  }
  return paths;
}
/** A contact sheet of frames (cols x rows, scaled), labelled with the frame index. */
async function sheet(name, paths, cols = 4, label = (i) => `f${i}`) {
  const sp = await browser.newPage({ viewport: { width: cols * 480, height: Math.ceil(paths.length / cols) * 270 } });
  const imgs = paths
    .map((p, i) => `<div style="position:relative;width:480px;height:270px;float:left"><img src="data:image/png;base64,${readFileSync(p).toString('base64')}" style="width:480px;height:270px;display:block"><span style="position:absolute;left:6px;top:4px;font:bold 16px sans-serif;color:#fff;text-shadow:0 0 3px #000,0 0 3px #000">${label(i)}</span></div>`)
    .join('');
  await sp.setContent(`<body style="margin:0;background:#111">${imgs}</body>`);
  await sp.screenshot({ path: `${out}/${name}-sheet.png` });
  await sp.close();
  log('  sheet', `${out}/${name}-sheet.png`);
}

async function arena(i) {
  await ev((k) => window.__game.startRun(k), i);
  await ev(() => window.__p.until(() => window.__game.state === 'playing', 15));
  await ev(() => {
    window.__p.quiet();
    window.__p.tank();
    window.__p.tick(0.2);
  });
}

/** Frame steps for the hit sequences: the first frames one tick apart (the impact frames), then 3 ticks. */
const bossStep = (i) => (i < 3 ? 1 : 3);
const bossT = (i) => (i <= 3 ? i : 3 + (i - 3) * 3);

// ------------------------------------------------------------------ 1. Coldboot Glacier: hit reactions
log('Coldboot Glacier: hit reactions');
await arena(0);

// Scrapper: a ram from its left side (its body tilts to the right, recoils, sparks on the left face)
const scr = await ev(() => {
  const p = window.__p;
  p.plowAt(-12, 0, Math.PI / 2);
  const e = p.spawn('scrapper', 0, 0, 0);
  p.tick(0.4);
  p.hold(e);
  p.cam.on = true;
  Object.assign(p.cam, { x: 0.6, y: 1.4, z: 4.2, tx: 0.3, ty: 0.45, tz: 0, follow: e.rig.root.position });
  p.hit(e, 12, { from: [-4, 0], kb: [10, 0] });
  return { roll: e.react.roll, rollV: e.react.rollV, sq: e.react.squash };
});
const scrPeak = { roll: 0 };
const scrPaths = await sequence('scrapper-hit', 12, 2, async () => {
  const r = await ev(() => { const re = window.__game.ctx.enemies.query(0, 0, 80)[0]?.react; return re ? Math.hypot(re.roll, re.pitch) : 0; });
  scrPeak.roll = Math.max(scrPeak.roll, Math.abs(r));
});
check(scrPeak.roll > 0.12, `Scrapper tilts away from a 12-dmg ram (peak roll ${scrPeak.roll.toFixed(3)} rad)`);
await sheet('scrapper-hit', scrPaths, 4, (i) => `t=${(i * 2) / 60 * 1000 | 0}ms`);

// Brute: a heavy side hit (squash + stagger)
await ev(() => window.__p.quiet());
const bru = await ev(() => {
  const p = window.__p;
  const e = p.spawn('brute', 0, 0, 0);
  p.tick(0.4);
  p.hold(e);
  Object.assign(p.cam, { x: 1.5, y: 2.6, z: 8, tx: 0, ty: 0.8, tz: 0, follow: e.rig.root.position });
  p.hit(e, 40, { from: [-5, 0], kb: [14, 0], source: 'slam' });
  return { sq: e.react.squash, shake: e.react.shake, tier: e.hitTier };
});
check(bru.sq > 0.08 && bru.shake > 0, `Brute squashes (${bru.sq.toFixed(3)}) and staggers on a heavy hit (tier ${bru.tier})`);
const bruPaths = await sequence('brute-hit', 12, bossStep);
await sheet('brute-hit', bruPaths, 4, (i) => `frame ${bossT(i)}`);

// Boss: FROSTBYTE takes a big slam (smash: white frames, less tilt)
await ev(() => window.__p.quiet());
const boss = await ev(() => {
  const p = window.__p;
  const e = p.spawn('frostbyte', 0, 0, 0);
  p.tick(0.6);
  p.hold(e);
  Object.assign(p.cam, { x: 3, y: 4, z: 12, tx: 0, ty: 1.5, tz: 0, follow: e.rig.root.position });
  p.hit(e, 90, { from: [-6, 2], kb: [20, -6], source: 'slam' });
  return { tier: e.hitTier, white: e.white.on, hp: e.hp };
});
check(boss.tier === 3 && boss.white, `boss smash: tier ${boss.tier}, white impact frame ${boss.white}`);
const bossWhite = [];
const bossPaths = await sequence('boss-hit', 12, bossStep, async (i) => {
  if (i < 3) bossWhite.push(await ev(() => window.__game.ctx.enemies.bosses[0]?.white.on ?? false));
});
log('  boss white per frame:', bossWhite.join(' '));
check(bossWhite[0] === true && bossWhite[1] === true && bossWhite[2] === false, 'boss white frames last 2 rendered frames');
await sheet('boss-hit', bossPaths, 4, (i) => `frame ${bossT(i)}${i < 2 ? ' (impact frame)' : ''}`);

// Big slam kill with impact frames (frame by frame, the hit-stop freezes the sparks)
await ev(() => window.__p.quiet());
const slam = await ev(() => {
  const p = window.__p;
  const e = p.spawn('brute', 2, -2, 0.6);
  p.tick(0.4);
  p.hold(e);
  Object.assign(p.cam, { x: 1.5, y: 3, z: 9, tx: 2.5, ty: 0.8, tz: 0, follow: null });
  Object.assign(p.cam, { x: p.cam.x + 2, z: p.cam.z - 2, tx: p.cam.tx + 2, tz: p.cam.tz - 2 });
  const killed = p.hit(e, 400, { from: [-4, -2], kb: [24, 0], source: 'slam' });
  const g = window.__game;
  return {
    killed,
    alive: e.alive,
    inQuery: g.ctx.enemies.query(2, -2, 3).includes(e),
    aliveCount: g.ctx.enemies.aliveCount(),
    bar: e.rig.barShow,
    wrecks: p.wrecks(),
    white: e.white.on,
    tier: e.hitTier,
  };
});
check(slam.killed && !slam.alive && !slam.inQuery && slam.aliveCount === 0 && !slam.bar, 'a wrecked bot is gone from gameplay at once (alive, query, count, HP bar)');
check(slam.wrecks === 1 && slam.white && slam.tier === 3, `...while its wreck lives on (wrecks ${slam.wrecks}, white ${slam.white}, tier ${slam.tier})`);
const slamPaths = await sequence('slam-kill', 16, 1);
await sheet('slam-kill', slamPaths, 4, (i) => `frame ${i}`);

// ------------------------------------------------------------------ 2. a kill that tumbles into the wall
log('Wall tumble');
await ev(() => window.__p.quiet());
const wall = await ev(() => {
  const p = window.__p;
  const g = window.__game;
  const A = g.ctx.terrain ? 0 : 0;
  const mx = (window.__arena = (g.ctx.enemies.wallDist(0, 0, 1, 0, 1e4)));
  const x = mx - 3.5;
  p.plowAt(x - 12, 2, Math.PI / 2);
  const e = p.spawn('scrapper', x, 2, 1.2);
  p.tick(0.3);
  p.hold(e);
  Object.assign(p.cam, { x: x - 8, y: 4, z: 10, tx: x + 1, ty: 0.6, tz: 2, follow: null });
  p.hit(e, 200, { from: [x - 3, 2.3], kb: [30, 0], source: 'slam' });
  return { wall: mx + A };
});
log('  wall at x =', wall.wall.toFixed(1));
await ev(() => window.__p.resetWatch());
const wallPaths = await sequence('wall-tumble', 16, 6);
const ww = await ev(() => ({ ...window.__p.watch, seen: 0 }));
check(ww.wall, 'the wreck hits the arena wall');
check(ww.maxOver <= 1e-3, `...and never passes through it (max over ${ww.maxOver.toFixed(4)} m)`);
check(ww.minClear > -1e-3, `wreck stays above the ground (min clearance ${ww.minClear.toFixed(4)} m)`);
check(ww.lives.length === 1 && ww.lives[0] >= 0.8 && ww.lives[0] <= 1.6, `bursts within 0.8-1.6 s (life ${ww.lives.map((l) => l.toFixed(2)).join(', ')} s)`);
const gone = await ev(() => window.__p.wrecks());
check(gone === 0, 'the wreck has burst (rig disposed) by the end');
await sheet('wall-tumble', wallPaths, 4, (i) => `t=${(i * 6) / 60 * 1000 | 0}ms`);

// pool cap: 14 kills at once -> 12 live (oldest burst early); LOW -> 6
await ev(() => window.__p.quiet());
await ev(() => window.__p.resetWatch());
const cap = await ev(() => {
  const p = window.__p;
  const g = window.__game;
  const bots = [];
  for (let i = 0; i < 14; i++) bots.push(p.spawn('scrapper', -12 + (i % 7) * 4, -6 + Math.floor(i / 7) * 5, 0));
  p.tick(0.1);
  for (const b of bots) p.hit(b, 500, { from: [b.position.x, b.position.z - 3], kb: [0, 12] });
  return p.wrecks();
});
check(cap === 12, `14 kills at once: ${cap} live wrecks (cap 12)`);
await ev(() => window.__p.tick(2));
const cw = await ev(() => ({ minClear: window.__p.watch.minClear, maxOver: window.__p.watch.maxOver, lives: window.__p.watch.lives }));
check(cw.minClear > -1e-3 && cw.maxOver <= 1e-3, `14 wrecks: above the ground (${cw.minClear.toFixed(4)}) and inside the walls (${cw.maxOver.toFixed(4)})`);
check(cw.lives.every((l) => l >= 0.8 && l <= 1.6), `14 wrecks: burst times ${Math.min(...cw.lives).toFixed(2)}-${Math.max(...cw.lives).toFixed(2)} s`);
check((await ev(() => window.__p.wrecks())) === 0, 'all of them burst (rigs disposed)');

// ------------------------------------------------------------------ 3. terrain arena: Inferno Quarry pit + lava
log('Inferno Quarry: slope tumble + lava sink');
await arena(1);
const slope = await ev(() => {
  const p = window.__p;
  const g = window.__game;
  const t = g.ctx.terrain;
  // the pit rim (dome at 0, -1, r 8.5): knock a Brute down into the pit from the rim
  const x = 0;
  const z = 7.6;
  p.plowAt(0, 16, Math.PI);
  const e = p.spawn('brute', x, z, Math.PI);
  p.tick(0.5);
  p.hold(e);
  Object.assign(p.cam, { x: 10, y: 5, z: 10, tx: 0, ty: -0.8, tz: 3, follow: null });
  p.hit(e, 400, { from: [0.5, 11], kb: [0, -16], source: 'slam' });
  return { ground: t.active, y0: e.groundY, rim: t.ground(x, z), pit: t.ground(0, -1) };
});
log(`  terrain ${slope.ground}, rim ${slope.rim.toFixed(2)} m, pit ${slope.pit.toFixed(2)} m`);
await ev(() => window.__p.resetWatch());
let slopeLow = Infinity;
const slopePaths = await sequence('terrain-tumble', 16, 4, async () => {
  const y = await ev(() => window.__p.bodies()[0]?.py ?? null);
  if (y !== null) slopeLow = Math.min(slopeLow, y);
});
const tw = await ev(() => ({ minClear: window.__p.watch.minClear }));
check(tw.minClear > -1e-3, `terrain wreck stays above the ground (min clearance ${tw.minClear.toFixed(4)} m)`);
check(slopeLow < slope.y0, `...and tumbles down the slope (lowest centre ${slopeLow.toFixed(2)} m < start feet ${slope.y0.toFixed(2)} m)`);
await sheet('terrain-tumble', slopePaths, 4, (i) => `t=${(i * 4) / 60 * 1000 | 0}ms`);

await ev(() => window.__p.quiet());
const lava = await ev(() => {
  const p = window.__p;
  const g = window.__game;
  // north-west lava river: from (-27, -16.5) to (-16.5, -27), r 1.8; knock a scrapper into its middle
  const cx = -21.75;
  const cz = -21.75;
  const x = cx + 1.1;
  const z = cz + 1.1;
  p.plowAt(x + 8, z + 8, -Math.PI * 0.75);
  const e = p.spawn('scrapper', x, z, 0);
  p.tick(0.3);
  p.hold(e);
  Object.assign(p.cam, { x: cx + 7, y: 4.5, z: cz + 7, tx: cx, ty: 0, tz: cz, follow: null });
  e.hp = 4;
  p.hit(e, 8, { from: [x + 2, z + 2], kb: [-3, -3] });
  return { lava: g.ctx.terrain.materialAt(cx, cz) };
});
log('  material at the river:', lava.lava);
await ev(() => window.__p.resetWatch());
const lavaPaths = await sequence('lava-sink', 16, 5);
check(await ev(() => window.__p.watch.sank), 'a wreck knocked into lava sinks');
await sheet('lava-sink', lavaPaths, 4, (i) => `t=${(i * 5) / 60 * 1000 | 0}ms`);

// ------------------------------------------------------------------ 4. settings: Reduce flashing / Reduce camera shake, LOW cap
log('Settings');
const st = await ev(async () => {
  const p = window.__p;
  const S = await import('/src/core/settings.ts');
  p.quiet();
  S.settings.reduceFlash = true;
  S.settings.reduceShake = true;
  const e = p.spawn('brute', 0, 8, 0);
  p.tick(0.2);
  p.hold(e);
  p.hit(e, 60, { from: [-4, 8], source: 'slam' });
  const white = e.white.on;
  let peak = 0;
  for (let i = 0; i < 30; i++) {
    window.__game.tick(1 / 60);
    peak = Math.max(peak, Math.abs(e.react.roll));
  }
  S.settings.reduceFlash = false;
  S.settings.reduceShake = false;
  p.quiet();
  const f = p.spawn('brute', 0, 8, 0);
  p.tick(0.2);
  p.hold(f);
  p.hit(f, 60, { from: [-4, 8], source: 'slam' });
  const white2 = f.white.on;
  let peak2 = 0;
  for (let i = 0; i < 30; i++) {
    window.__game.tick(1 / 60);
    peak2 = Math.max(peak2, Math.abs(f.react.roll));
  }
  // LOW quality: 6 live wrecks
  p.quiet();
  p.tick(2);
  S.settings.quality = 'low';
  S.applyQuality(window.__game.ctx);
  const bots = [];
  for (let i = 0; i < 9; i++) bots.push(p.spawn('scrapper', -12 + i * 3, 0, 0));
  p.tick(0.1);
  for (const b of bots) p.hit(b, 500, { from: [b.position.x, -3], kb: [0, 12] });
  const low = p.wrecks();
  S.settings.quality = 'high';
  S.applyQuality(window.__game.ctx);
  return { white, peak, white2, peak2, low };
});
check(!st.white && st.white2, `Reduce flashing removes the white frames (${st.white} vs ${st.white2})`);
check(st.peak < st.peak2 * 0.5 && st.peak > 0, `Reduce camera shake scales the body kick (${st.peak.toFixed(3)} vs ${st.peak2.toFixed(3)} rad)`);
check(st.low === 6, `LOW quality: ${st.low} live wrecks (cap 6)`);

// ------------------------------------------------------------------ 5. Snowdome Brawl: a rival plow's hit + tumbling wreck
log('Brawl: rival hit + wreck');
await ev(() => {
  const g = window.__game;
  g.startBrawl('pro');
  window.__p.until(() => g.ctx.brawl.active, 15);
  window.__p.tank();
});
const rv = await ev(() => {
  const p = window.__p;
  const g = window.__game;
  const b = g.ctx.brawl;
  b.active = false; // rivals idle
  for (const r of b.rivals) { r.position.set(-80, 0, 80 - (r.id % 10) * 3); r.speed = 0; r.kvx = r.kvz = 0; r.stunT = 99; }
  const r = b.rivals[0];
  b.placeRival(r, 4, 0, -Math.PI / 2);
  r.protectT = 0;
  r.stunT = 99;
  p.plowAt(-10, 0, Math.PI / 2);
  p.tick(0.3);
  p.cam.on = true;
  Object.assign(p.cam, { x: -7, y: 4, z: 9, tx: 4, ty: 0.8, tz: 0, follow: null });
  // a plain hit first (sparks, the impact event), then the kill
  let ev1 = null;
  const off = g.ctx.events.on('impact', (e) => { ev1 = { ...e }; });
  b.damage(r, 20, { source: 'ram', fromX: 1, fromZ: 0 });
  off();
  p.tick(0.5);
  r.hp = 8;
  const killed = b.damage(r, 90, { source: 'slam', fromX: 1, fromZ: 0.5, knockback: p.vec(20, 0, 4) });
  const w = b.wrecks;
  return { ev1, killed, alive: r.alive, visible: r.rig.root.visible, live: w.live, white: w.whites.get(r)?.on ?? false, tier: w.memo.get(r)?.tier };
});
check(rv.ev1 && rv.ev1.mine && rv.ev1.tier >= 1, `a rival hit emits 'impact' (tier ${rv.ev1?.tier}, mine ${rv.ev1?.mine})`);
check(rv.killed && !rv.alive && rv.visible && rv.live === 1, `a killed rival is out of the match while its wreck lives on (wrecks ${rv.live})`);
check(rv.white && rv.tier === 3, `rival kill slam: tier ${rv.tier}, white impact frame ${rv.white}`);
await ev(() => window.__p.resetWatch());
const rvPaths = await sequence('brawl-wreck', 16, (i) => (i < 3 ? 1 : 6));
const rw = await ev(() => {
  const b = window.__game.ctx.brawl;
  const r = b.rivals[0];
  window.__p.until(() => b.wrecks.live === 0, 1);
  return { ...window.__p.watch, seen: 0, live: b.wrecks.live, visible: r.rig.root.visible, bodyY: r.rig.body.position.y, q: r.rig.body.quaternion.w };
});
check(rw.minClear > -1e-3 && rw.maxOver <= 1e-3, `rival wreck stays above the ground (${rw.minClear.toFixed(4)}) and inside the walls (${rw.maxOver.toFixed(4)})`);
check(rw.live === 0 && !rw.visible && rw.bodyY === 0 && rw.q === 1, `the rival wreck burst and its rig is back to rest, hidden until respawn (live ${rw.live}, visible ${rw.visible}, body y ${rw.bodyY}, qw ${rw.q})`);
const resp = await ev(() => {
  const g = window.__game;
  const b = g.ctx.brawl;
  const r = b.rivals[0];
  window.__p.until(() => r.alive, 6);
  return { alive: r.alive, visible: r.rig.root.visible, paint: r.rig.paint.color.getHexString() };
});
check(resp.alive, `the rival respawns after its wreck (paint #${resp.paint})`);
await sheet('brawl-wreck', rvPaths, 4, (i) => `frame ${i < 3 ? i : 3 + (i - 3) * 6}`);

await browser.close();
await server.close();
if (errors.length) log('console errors:\n  ' + errors.slice(0, 10).join('\n  '));
if (fails.length || errors.length) {
  log(`FAILED: ${fails.length} checks, ${errors.length} console errors`);
  process.exit(1);
}
log('wreck probe: all checks passed');
