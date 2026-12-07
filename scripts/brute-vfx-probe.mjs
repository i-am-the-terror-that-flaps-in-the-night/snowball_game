// BRUTUS VFX probe: PW_EXE=/opt/pw-browsers/chromium node scripts/brute-vfx-probe.mjs [outDir]
// Drives BRUTUS's kit through window.__game (manual ticks) and screenshots each ability through the real frame renderer
// (render/post.ts renderFrame) from the chase camera: Ground Pound (leap, impact, peak, aftermath), Wrecking Fist (jab,
// finisher, its lane shockwave), Saw Charge (mid-charge, the scoring left behind) and the EARTHQUAKE (each ring, the
// aftermath), on HIGH (bloom) and a couple on LOW (no bloom). Fails on console errors.
import { createServer } from 'vite';
import { chromium } from 'playwright';
import { mkdirSync, realpathSync } from 'node:fs';

const out = process.argv.slice(2).find((a) => !a.startsWith('--')) || '/tmp/brute-vfx-probe';
const only = process.argv.find((a) => a.startsWith('--only='))?.slice(7).split(',');
mkdirSync(out, { recursive: true });
const port = 6700 + Math.floor(Math.random() * 100);
const server = await createServer({ root: process.cwd(), server: { port, strictPort: true, fs: { allow: [process.cwd(), realpathSync('node_modules')] } }, logLevel: 'error' });
await server.listen();
const browser = await chromium.launch(process.env.PW_EXE ? { executablePath: process.env.PW_EXE } : {});
const errors = [];
const log = (...a) => console.log(...a);
const page = await browser.newPage({ viewport: { width: 1280, height: 760 } });
page.on('pageerror', (e) => errors.push(e.message));
// External resources (web fonts) the sandbox's proxy refuses are not the game's errors: only same-origin loads count.
const external = new Set();
page.on('response', (r) => { if (r.status() >= 400 && !r.url().startsWith(`http://localhost:${port}`)) external.add(r.url()); });
page.on('console', (m) => {
  if (m.type() !== 'error') return;
  const url = m.location()?.url || '';
  if (/Failed to load resource/.test(m.text()) && url && !url.startsWith(`http://localhost:${port}`)) return;
  errors.push(m.text() + (url ? ` (${url})` : ''));
});
await page.goto(`http://localhost:${port}/?debug`, { waitUntil: 'load' });
await page.waitForTimeout(1500);

await page.evaluate(async () => {
  const g = window.__game;
  g.renderer.setAnimationLoop(null);
  const post = await import('/src/render/post.ts');
  const set = await import('/src/core/settings.ts');
  const key = (type, code) => window.dispatchEvent(new KeyboardEvent(type, { code }));
  window.__p = {
    post, set,
    tick(s) { for (let i = 0; i < Math.round(s * 60); i++) g.tick(1 / 60); },
    until(fn, max = 30) { for (let i = 0; i < max * 60; i++) { if (fn()) return true; g.tick(1 / 60); } return false; },
    render() { post.renderFrame(g.renderer, g.ctx.scene, g.ctx.camera); },
    /** Render from a high camera `back` m behind / `up` m above the plow, looking `ahead` m in front of it. */
    overview(back = 9, up = 14, ahead = 2) {
      const cam = g.ctx.camera.clone();
      const p = g.ctx.plow;
      const s = Math.sin(p.heading), c = Math.cos(p.heading);
      cam.position.set(p.position.x - s * back, p.position.y + up, p.position.z - c * back);
      cam.lookAt(p.position.x + s * ahead, p.position.y, p.position.z + c * ahead);
      cam.updateMatrixWorld();
      post.renderFrame(g.renderer, g.ctx.scene, cam);
    },
    tank() { g.ctx.stats.maxHp = 1e5; g.ctx.plow.applyStats(g.ctx.stats); g.ctx.plow.hp = 1e5; },
    quiet() { g.ctx.waves.clear(); for (const e of g.ctx.enemies.query(0, 0, 1e4)) g.ctx.enemies.dismiss?.(e); g.ctx.enemies.clear?.(); },
    down: (c) => key('keydown', c),
    up: (c) => key('keyup', c),
    tap(c) { key('keydown', c); g.tick(1 / 60); key('keyup', c); },
    place(x = 0, z = -12, h = 0) { const p = g.ctx.plow; p.position.set(x, 0, z); p.heading = h; p.speed = 0; g.ctx.cameraRig.snap(); },
    /** Sturdy stunned bots (they stay put and soak the hits) at plow-relative (side, ahead) spots. */
    bots(spots, type = 'scrapper') {
      const p = g.ctx.plow;
      const s = Math.sin(p.heading), c = Math.cos(p.heading);
      for (const [side, fwd] of spots) {
        const e = g.ctx.enemies.spawn(type, p.position.x + s * fwd - c * side, p.position.z + c * fwd + s * side, { noGate: true });
        e.entering = false;
        e.maxHp = e.hp = 1e6;
        e.stun = 99;
      }
    },
    stats() { const st = g.ctx.stats; return { kind: st.plowKind, pound: st.poundDamage, R: st.poundRadius, cd: st.poundCooldown }; },
  };
});
const shot = async (name) => {
  if (only && !only.some((o) => name.includes(o))) return;
  await page.evaluate(() => window.__p.render());
  await page.screenshot({ path: `${out}/${name}.png` });
  log('  shot', name);
};
const ev = (fn, arg) => page.evaluate(fn, arg);
/** A shot from a high overview camera (see __p.overview). */
const overview = async (name, back, up, ahead) => {
  if (only && !only.some((o) => name.includes(o))) return;
  await page.evaluate(([b, u, a]) => window.__p.overview(b, u, a), [back, up, ahead]);
  await page.screenshot({ path: `${out}/${name}.png` });
  log('  shot', name);
};

log('BRUTUS, arena 1');
await ev(() => {
  const pr = window.__game.ctx.progression;
  pr.setPlow('brute');
  pr.commit?.();
  window.__p.set.settings.quality = 'high';
  window.__p.set.applyQuality(window.__game.ctx);
  window.__game.startRun(0);
});
await ev(() => window.__p.until(() => window.__game.state === 'playing', 15));
await ev(() => { window.__p.quiet(); window.__p.tank(); });
log('  stats', JSON.stringify(await ev(() => window.__p.stats())));

const reset = (spots, at = [0, -12]) => ev(([spots, at]) => {
  const P = window.__p;
  const g = window.__game;
  g.ctx.combat.clear();
  P.quiet();
  P.place(at[0], at[1], 0);
  P.tick(0.4);
  P.bots(spots);
  P.tick(0.1);
}, [spots, at]);

async function groundPound(tag) {
  await reset([[-5, 6], [4, 8], [0, 10], [-8, -2], [7, 1]]);
  await ev(() => window.__p.tap('KeyF'));
  await ev(() => window.__p.tick(0.45));
  await shot(`${tag}pound-1-leap`);
  await ev(() => window.__p.until(() => window.__game.ctx.combat.brute.poundT < 0, 2));
  await ev(() => window.__p.tick(2 / 60));
  await shot(`${tag}pound-2-impact`);
  await ev(() => window.__p.tick(0.18));
  await shot(`${tag}pound-3-peak`);
  await ev(() => window.__p.tick(0.45));
  await shot(`${tag}pound-4-settle`);
  await overview(`${tag}pound-4b-overview`, 16, 22, 0);
  await ev(() => window.__p.tick(0.9));
  await shot(`${tag}pound-5-after`);
}

async function fist(tag) {
  await reset([[0, 5.2], [1.6, 6], [0.5, 10], [-0.8, 13]]);
  await ev(() => { window.__p.down('Space'); window.__p.tick(3 / 60); });
  await shot(`${tag}fist-1-jab`);
  await ev(() => window.__p.until(() => window.__game.ctx.combat.brute.fistStep === 0, 2));
  await ev(() => window.__p.tick(3 / 60));
  await shot(`${tag}fist-2-finisher`);
  await ev(() => window.__p.tick(0.14));
  await shot(`${tag}fist-3-lane`);
  await ev(() => { window.__p.up('Space'); window.__p.tick(0.5); });
  await shot(`${tag}fist-4-after`);
}

async function saw(tag) {
  // Off the frozen pond (driving over its lip launches the plow, and airborne saws don't cut).
  await reset([[-3.4, 5], [3.6, 7.5], [-3.2, 10]], [14, -26]);
  await ev(() => window.__p.tap('KeyE'));
  await ev(() => window.__p.tick(0.15));
  await shot(`${tag}saw-1-start`);
  await ev(() => window.__p.tick(0.2));
  await shot(`${tag}saw-2-mid`);
  await ev(() => window.__p.tick(0.5));
  await shot(`${tag}saw-3-after`);
  await overview(`${tag}saw-4-grooves`, -4, 11, -9);
}

async function quake(tag) {
  await reset([[-6, 6], [5, 9], [0, 14], [-10, 3], [10, 12], [-14, 15], [3, -6]]);
  await ev(() => { window.__game.ctx.combat.critCharge = 1; window.__p.tap('KeyF'); });
  await ev(() => window.__p.tick(0.06));
  await shot(`${tag}quake-1-ring1`);
  await ev(() => window.__p.tick(0.38));
  await shot(`${tag}quake-2-ring2`);
  await ev(() => window.__p.tick(0.38));
  await shot(`${tag}quake-3-ring3`);
  await ev(() => window.__p.tick(0.3));
  await shot(`${tag}quake-4-roll`);
  await overview(`${tag}quake-4b-overview`, 22, 30, 0);
  await ev(() => window.__p.tick(1.2));
  await shot(`${tag}quake-5-after`);
}

// Shader warm-up: BRUTUS's effects are in the load-time warm set (Combat.warmMeshes), so using them must not compile
// new programs. Render once, let the arena's async warm-up finish, then list the programs the first pound adds.
// Shadow-pass depth programs are ignored: the game compiles one there already without any of these effects.
const programs = () => ev(() => { window.__p.render(); return window.__game.renderer.info.programs.length; });
const programNames = (from) => ev((from) => window.__game.renderer.info.programs.slice(from).map((p) => `${p.name} ${p.cacheKey.slice(0, 100)}`), from);
await programs();
await page.waitForTimeout(2500);
const prog0 = await programs();
await groundPound('a-');
const fresh = (await programNames(prog0)).filter((n) => !/^\s*(depth|distance),/.test(n));
log(`  new shader programs at the first Ground Pound: ${fresh.length}${fresh.length ? '\n    ' + fresh.join('\n    ') : ''}`);
if (fresh.length) errors.push(`first Ground Pound compiled ${fresh.length} new shader program(s)`);
await fist('b-');
await saw('c-');
await quake('d-');

log('LOW quality (no bloom)');
await ev(() => { window.__p.set.settings.quality = 'low'; window.__p.set.applyQuality(window.__game.ctx); window.__p.tick(0.2); });
await groundPound('e-low-');
await quake('f-low-');

await browser.close();
await server.close();
if (external.size) log('  (ignored external load failures: ' + [...external].slice(0, 3).join(', ') + ')');
if (errors.length) {
  log('console errors:\n  ' + errors.slice(0, 10).join('\n  '));
  log(`FAILED: ${errors.length} console errors`);
  process.exit(1);
}
log('brute vfx probe OK ->', out);
