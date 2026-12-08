// Headless camera-style probe: node scripts/camera-probe.mjs [outDir]
// Drives the follow camera's style layer (fx/cameraStyle.ts) through window.__game and screenshots it through the real
// frame renderer (render/post.ts renderFrame): RUSH at top speed (lower camera + speed lines) vs the setting off, the
// camera staying level through a hard turn (no bank roll), the colour split on a big hit, the slow-mo focus blur + letterbox on a boss kill, the kill-cam,
// and the overlay on the no-bloom path (MEDIUM / LOW). Fails on console errors or if an effect never shows.
import { createServer } from 'vite';
import { chromium } from 'playwright';
import { mkdirSync } from 'node:fs';

const out = process.argv.slice(2).find((a) => !a.startsWith('--')) || '/tmp/camera-probe';
mkdirSync(out, { recursive: true });
const port = 6600 + Math.floor(Math.random() * 100);
const server = await createServer({ root: process.cwd(), server: { port, strictPort: true }, logLevel: 'error' });
await server.listen();
const browser = await chromium.launch(process.env.PW_EXE ? { executablePath: process.env.PW_EXE } : {});
const errors = [];
const fails = [];
const log = (...a) => console.log(...a);
const page = await browser.newPage({ viewport: { width: 1400, height: 820 } });
page.on('pageerror', (e) => errors.push(e.message));
page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
await page.goto(`http://localhost:${port}/?debug`, { waitUntil: 'load' });
await page.waitForTimeout(1500);

await page.evaluate(async () => {
  const g = window.__game;
  g.renderer.setAnimationLoop(null);
  const post = await import('/src/render/post.ts');
  const style = await import('/src/fx/cameraStyle.ts');
  const set = await import('/src/core/settings.ts');
  const key = (type, code) => window.dispatchEvent(new KeyboardEvent(type, { code }));
  window.__p = {
    post, style, set,
    tick(s) { for (let i = 0; i < Math.round(s * 60); i++) g.tick(1 / 60); },
    until(fn, max = 30) { for (let i = 0; i < max * 60; i++) { if (fn()) return true; g.tick(1 / 60); } return false; },
    render() { post.renderFrame(g.renderer, g.ctx.scene, g.ctx.camera); },
    tank() { g.ctx.stats.maxHp = 1e5; g.ctx.plow.applyStats(g.ctx.stats); g.ctx.plow.hp = 1e5; },
    quiet() { g.ctx.waves.clear(); for (const e of g.ctx.enemies.query(0, 0, 1e4)) g.ctx.enemies.dismiss?.(e); },
    down: (c) => key('keydown', c),
    up: (c) => key('keyup', c),
    /** Camera roll (rad): how far the camera's right axis tips out of the horizontal. */
    roll() { const e = g.ctx.camera.matrixWorld.elements; return Math.asin(Math.max(-1, Math.min(1, e[1]))); },
    fx() { return { ...style.CAM_FX }; },
    /** Plow at the back of the arena facing +z, stopped. */
    place(z = -30) { const p = g.ctx.plow; p.position.set(0, 0, z); p.heading = 0; p.speed = 0; g.ctx.cameraRig.snap(); },
  };
});
const shot = async (name) => { await page.evaluate(() => window.__p.render()); await page.screenshot({ path: `${out}/${name}.png` }); log('  shot', name); };
const ev = (fn, arg) => page.evaluate(fn, arg);
const check = (ok, what) => { if (!ok) fails.push(what); log(ok ? '  ok ' : '  FAIL', what); };

log('arena 1');
await ev(() => { window.__game.startRun(0); });
await ev(() => window.__p.until(() => window.__game.state === 'playing', 12));
await ev(() => { window.__p.quiet(); window.__p.tank(); });

// ---- baseline: cruising slowly
const base = await ev(() => {
  const P = window.__p;
  P.place(-34);
  P.down('KeyW');
  P.tick(0.35);
  P.up('KeyW');
  P.tick(0.3);
  return { fx: P.fx(), camY: window.__game.ctx.camera.position.y };
});
await shot('00-cruise');

// ---- RUSH: flat out down the arena
const rush = await ev(() => {
  const g = window.__game;
  const P = window.__p;
  P.place(-34);
  P.down('KeyW');
  let peak = 0;
  for (let i = 0; i < 60 * 3.2; i++) { g.tick(1 / 60); peak = Math.max(peak, P.style.CAM_FX.speed); }
  const r = { fx: P.fx(), peak, camY: g.ctx.camera.position.y - g.ctx.plow.position.y, speed: g.ctx.plow.speed / g.ctx.stats.maxSpeed };
  return r;
});
log('  rush:', JSON.stringify({ speed: rush.speed.toFixed(2), lines: rush.fx.speed.toFixed(2), camUp: rush.camY.toFixed(2) }));
check(rush.peak > 0.5, 'speed lines at top speed');
await shot('01-rush');
// same moment with the setting off (before / after)
await ev(() => {
  const P = window.__p;
  P.set.settings.cameraFx = false;
  P.tick(0.05);
});
const off = await ev(() => ({ fx: window.__p.fx(), camY: window.__game.ctx.camera.position.y - window.__game.ctx.plow.position.y }));
check(off.fx.speed === 0, 'Camera effects OFF clears the speed lines');
await shot('01b-rush-off');
await ev(() => { window.__p.set.settings.cameraFx = true; window.__p.up('KeyW'); window.__p.tick(0.6); });

// ---- BANK: a hard turn at speed
const bank = await ev(() => {
  const g = window.__game;
  const P = window.__p;
  P.place(-34);
  P.down('KeyW');
  P.tick(1.6);
  P.down('KeyD');
  let peak = 0;
  for (let i = 0; i < 40; i++) { g.tick(1 / 60); peak = Math.max(peak, Math.abs(P.roll())); }
  return { peak, now: P.roll() };
});
log('  roll in a hard turn (deg):', (bank.peak * 180 / Math.PI).toFixed(2));
check(bank.peak < 0.01, 'camera stays level through a hard turn');
await shot('02-turn');
await ev(() => { window.__p.up('KeyD'); window.__p.up('KeyW'); window.__p.tick(0.8); });

// ---- JOLT: a big hit splits the colour channels
const jolt = await ev(() => {
  const g = window.__game;
  const P = window.__p;
  P.place(-10);
  P.tick(0.2);
  g.ctx.cameraRig.punchFov(10);
  g.ctx.cameraRig.addShake(0.9);
  P.tick(1 / 60);
  return P.fx();
});
log('  jolt aberration:', jolt.aberration.toFixed(2));
check(jolt.aberration > 0.5, 'big hit splits the colours');
await shot('03-jolt');
const decayed = await ev(() => { window.__p.tick(0.6); return window.__p.fx().aberration; });
check(decayed === 0, 'colour split decays');

// ---- FOCUS: boss kill slow-mo -> blur + letterbox
const slow = await ev(() => {
  const g = window.__game;
  const P = window.__p;
  P.quiet();
  P.place(-6);
  const b = g.ctx.enemies.spawn('frostbyte', 0, 6, { noGate: true });
  b.entering = false;
  P.tick(0.5);
  g.ctx.enemies.damage(b, 1e6, { source: 'slam' });
  let peakBars = 0;
  let peakBlur = 0;
  for (let i = 0; i < 24; i++) { g.tick(1 / 60); const f = P.style.CAM_FX; peakBars = Math.max(peakBars, f.letterbox); peakBlur = Math.max(peakBlur, f.focusBlur); }
  return { fx: P.fx(), peakBars, peakBlur };
});
log('  slow-mo:', JSON.stringify({ bars: slow.peakBars.toFixed(2), blur: slow.peakBlur.toFixed(2) }));
check(slow.peakBars > 0.5 && slow.peakBlur > 0.5, 'boss-kill slow-mo: focus blur + letterbox');
await shot('04-slowmo');
const after = await ev(() => { window.__p.tick(2.5); return window.__p.fx(); });
check(after.letterbox < 0.05 && after.focusBlur < 0.05, 'bars and blur leave after the slow-mo');

// ---- the ultimate kill-cam
await ev(() => {
  const g = window.__game;
  const P = window.__p;
  P.place(-8);
  for (let i = 0; i < 4; i++) { const e = g.ctx.enemies.spawn('scrapper', -4 + i * 2.5, 6, { noGate: true }); e.entering = false; }
  P.tick(0.3);
  g.ctx.impact.slowMo(1.1);
  g.ctx.cameraRig.cinematic(0, 6, 1.1);
  P.tick(0.5);
});
await shot('05-killcam');
await ev(() => window.__p.tick(2));

// ---- the overlay without bloom (MEDIUM / LOW path)
await ev(() => {
  const g = window.__game;
  const P = window.__p;
  P.post.configureBloom(g.renderer, false, false);
  P.quiet();
  P.place(-34);
  P.down('KeyW');
  P.tick(3);
});
const nb = await ev(() => window.__p.fx().speed);
check(nb > 0.5, 'speed lines on the no-bloom path');
await shot('06-rush-nobloom');
await ev(() => {
  const g = window.__game;
  const P = window.__p;
  P.up('KeyW');
  g.ctx.impact.slowMo(1.2);
  P.tick(0.3);
});
await shot('07-bars-nobloom');

await browser.close();
await server.close();
log('  cruise camUp vs rush camUp:', (base.camY).toFixed(2), rush.camY.toFixed(2), 'off:', off.camY.toFixed(2));
if (errors.length) log('console errors:\n  ' + errors.slice(0, 10).join('\n  '));
if (fails.length || errors.length) {
  log(`FAILED: ${fails.length} checks, ${errors.length} console errors`);
  process.exit(1);
}
log('camera probe OK ->', out);
