// Classic Plow fire-kit VFX probe: PW_EXE=/opt/pw-browsers/chromium node scripts/classic-vfx-probe.mjs [outDir] [--tag=after]
// Boots Vite + headless Chromium, drives window.__game with manual ticks and renders through the real frame renderer
// (render/post.ts renderFrame: the HIGH bloom path, then one LOW pass) from the chase camera. Screenshots every Classic
// ability at a few moments: the Inferno cone, its fireball and explosion, the FIRESTORM (cast, nova, burning ground,
// aftermath), a tap SLAM, a STREAK stack pop and the SHOCKWAVE FINISHER, a PLOW RUSH (charge, mid-rush, end slam) and
// burning bots. Fails on console errors.
import { createServer } from 'vite';
import { chromium } from 'playwright';
import { mkdirSync } from 'node:fs';

const args = process.argv.slice(2);
const out = args.find((a) => !a.startsWith('--')) || '/tmp/classic-vfx-probe';
const tag = (args.find((a) => a.startsWith('--tag=')) || '--tag=after').slice(6);
mkdirSync(out, { recursive: true });
const port = 6100 + Math.floor(Math.random() * 400);
const server = await createServer({ root: process.cwd(), server: { port, strictPort: true, hmr: false, watch: null, fs: { strict: false } }, logLevel: 'error' });
await server.listen();
const browser = await chromium.launch({
  ...(process.env.PW_EXE ? { executablePath: process.env.PW_EXE } : {}),
  headless: true,
  args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
});
const errors = [];
const log = (...a) => console.log(...a);
const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
page.on('pageerror', (e) => errors.push(e.message));
page.on('console', (m) => { if (m.type() === 'error' && !m.text().includes('GPU stall')) errors.push(m.text()); });
await page.goto(`http://localhost:${port}/?debug`, { waitUntil: 'load' });
await page.waitForFunction(() => !!window.__game, null, { timeout: 60000 });
await page.waitForTimeout(1500);

await page.evaluate(async () => {
  const g = window.__game;
  g.renderer.setAnimationLoop(null);
  const post = await import('/src/render/post.ts');
  const set = await import('/src/core/settings.ts');
  const key = (type, code) => window.dispatchEvent(new KeyboardEvent(type, { code }));
  window.__p = {
    post, set,
    tick(s) { for (let i = 0; i < Math.max(1, Math.round(s * 60)); i++) g.tick(1 / 60); },
    until(fn, max = 30) { for (let i = 0; i < max * 60; i++) { if (fn()) return true; g.tick(1 / 60); } return false; },
    render() { post.renderFrame(g.renderer, g.ctx.scene, g.ctx.camera); },
    quiet() { g.ctx.waves.clear(); g.ctx.enemies.clear(); },
    down: (c) => key('keydown', c),
    up: (c) => key('keyup', c),
    tap(c) { key('keydown', c); g.tick(1 / 60); key('keyup', c); },
    classic() {
      const st = g.ctx.stats;
      st.plowKind = 'classic';
      st.maxHp = 1e5;
      g.ctx.plow.applyStats(st);
      g.ctx.plow.hp = 1e5;
      if (!(st.flameDps > 0)) st.flameDps = 40;
      if (!(st.flameRange > 0)) st.flameRange = 10;
      st.flameCooldown = 0.1;
    },
    /** Plow parked at (0, z) facing +z, stopped; fresh combat state. */
    place(z = -20) {
      const c = g.ctx;
      c.combat.clear();
      c.plow.reset();
      c.plow.position.set(0, 0, z);
      c.plow.heading = 0;
      c.plow.speed = 0;
      c.cameraRig.snap();
      this.classic();
    },
    ball(v = 5) { g.ctx.plow.heldVolume = v; },
    bots(list) {
      const out = [];
      for (const [x, z] of list) {
        const e = g.ctx.enemies.spawn('scrapper', x, z, { noGate: true });
        e.entering = false;
        e.stun = 99;
        e.hp = e.maxHp = 1e5;
        out.push(e);
      }
      return out;
    },
  };
  window.__slams = 0;
  g.ctx.events.on('slam', () => window.__slams++);
  g.startRun(0);
});
await page.evaluate(() => window.__p.until(() => window.__game.state === 'playing', 15));
await page.evaluate(() => {
  const g = window.__game;
  g.impact.enabled = false;
  window.__p.set.settings.ultCam = false;
  g.countdown = 0;
  window.__p.quiet();
});

let n = 0;
const shot = async (name) => {
  await page.evaluate(() => {
    const canvas = document.querySelector('canvas');
    for (const el of document.body.children) if (!el.contains(canvas)) el.style.visibility = 'hidden';
    window.__p.render();
  });
  const file = `${out}/${tag}-${String(n++).padStart(2, '0')}-${name}.png`;
  await page.screenshot({ path: file });
  log('  shot', file);
};
const ev = (fn, arg) => page.evaluate(fn, arg);
/** A shot from a fixed camera [x, y, z, lookX, lookY, lookZ] (relative to the plow), then the chase camera back. */
const shotCam = async (name, cam) => {
  await page.evaluate((cam) => {
    const g = window.__game;
    const c = g.ctx.camera;
    const p = g.ctx.plow.position;
    const keep = c.position.clone();
    const q = c.quaternion.clone();
    c.position.set(p.x + cam[0], p.y + cam[1], p.z + cam[2]);
    c.lookAt(p.x + cam[3], p.y + cam[4], p.z + cam[5]);
    c.updateMatrixWorld();
    const canvas = document.querySelector('canvas');
    for (const el of document.body.children) if (!el.contains(canvas)) el.style.visibility = 'hidden';
    window.__p.render();
    c.position.copy(keep);
    c.quaternion.copy(q);
  }, cam);
  const file = `${out}/${tag}-${String(n++).padStart(2, '0')}-${name}.png`;
  await page.screenshot({ path: file });
  log('  shot', file);
};

async function abilities(suffix) {
  // ---- Inferno: the cone, the fireball forming / flying, the explosion, the aftermath (+ burning bots)
  await ev(() => { const P = window.__p; P.quiet(); P.place(-20); P.bots([[-1.5, -12], [1.8, -13.5], [0, -10.5]]); P.tick(0.2); P.tap('KeyF'); P.tick(0.35); });
  await shot(`inferno-cone${suffix}`);
  await ev(() => window.__p.tick(0.85));
  await shot(`inferno-fireball${suffix}`);
  await ev(() => window.__p.until(() => window.__game.ctx.combat.classic.flameT <= 0, 3));
  await ev(() => window.__p.tick(0.08));
  await shot(`inferno-explosion${suffix}`);
  await ev(() => window.__p.tick(0.35));
  await shot(`inferno-explosion-late${suffix}`);
  await ev(() => window.__p.tick(0.9));
  await shot(`inferno-aftermath-burning${suffix}`);

  // ---- FIRESTORM: cast, nova peak, burning ground, aftermath
  await ev(() => { const P = window.__p; P.quiet(); P.place(-20); P.bots([[6, -14], [-7, -24], [3, -28]]); P.tick(0.2); window.__game.ctx.combat.critCharge = 1; P.tap('KeyF'); P.tick(0.05); });
  await shot(`firestorm-cast${suffix}`);
  await ev(() => window.__p.tick(0.3));
  await shot(`firestorm-nova${suffix}`);
  await ev(() => window.__p.tick(0.8));
  await shot(`firestorm-field${suffix}`);
  if (!suffix) await shotCam('firestorm-field-side', [-17, 4, -10, 0, 2.5, 0]);
  await ev(() => window.__p.tick(1.2));
  await shot(`firestorm-field-late${suffix}`);
  await ev(() => window.__p.tick(1.0));
  await shot(`firestorm-aftermath${suffix}`);
}

log('HIGH');
await abilities('');

// ---- tap SLAM (first stack) and a STREAK stack pop
// (two stacks already: the wave runs warmer with the stacks)
await ev(() => { const P = window.__p; P.quiet(); P.place(-20); P.bots([[0, -16.5], [1.5, -16]]); P.ball(5); P.tick(0.3); const c = window.__game.ctx.combat.classic; c.streak.stacks = 2; c.streak.t = 0; window.__s0 = window.__slams; P.tap('Space'); });
await ev(() => window.__p.until(() => window.__slams > window.__s0, 1.5));
await ev(() => window.__p.tick(0.12));
await shot('slam-impact');
await ev(() => window.__p.tick(0.16));
await shot('slam-late');

// ---- SHOCKWAVE FINISHER: ON STREAK, then a tap slam
await ev(() => {
  const P = window.__p;
  P.quiet(); P.place(-20);
  const c = window.__game.ctx.combat.classic;
  c.streak.stacks = 4;
  c.streak.t = 0;
  P.bots([[0, -16.5], [2, -15.5]]);
  P.ball(5);
  P.tick(0.4);
});
await shot('onstreak');
await ev(() => { const P = window.__p; window.__s0 = window.__slams; P.tap('Space'); P.until(() => window.__slams > window.__s0, 1.5); P.tick(0.05); });
await shot('finisher-impact');
await ev(() => window.__p.tick(0.25));
await shot('finisher-peak');
await ev(() => window.__p.tick(0.5));
await shot('finisher-late');

// ---- PLOW RUSH: charge, mid-rush, end slam
await ev(() => { const P = window.__p; P.quiet(); P.place(-24); window.__game.ctx.plow.dashCharge = 1; P.ball(5); P.bots([[0, -2]]); P.tick(0.2); P.down('Space'); P.tick(1.3); });
await shot('rush-charge');
await ev(() => { const P = window.__p; P.up('Space'); P.tick(0.25); });
await shot('rush-mid');
await ev(() => window.__p.until(() => !window.__game.ctx.plow.rushing, 2));
await ev(() => window.__p.tick(0.06));
await shot('rush-slam');

// ---- LOW quality (no bloom): the fire kit again
log('LOW');
await ev(() => { const P = window.__p; P.set.settings.quality = 'low'; P.set.applyQuality(window.__game.ctx); });
await abilities('-low');

await browser.close();
await server.close();
if (errors.length) {
  log('console errors:\n  ' + errors.slice(0, 10).join('\n  '));
  log(`FAILED: ${errors.length} console errors`);
  process.exit(1);
}
log('classic vfx probe OK ->', out);
