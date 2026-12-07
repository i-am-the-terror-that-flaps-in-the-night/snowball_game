// Headless VFX probe for VOLT-9 (and the ARSENAL / REVENANT polish pass):
//   PW_EXE=/opt/pw-browsers/chromium node scripts/volt-vfx-probe.mjs [outDir] [--plows volt,arsenal,revenant] [--low]
// Drives every ability of each plow through window.__game with scripted input (fixed 1/60 ticks, no animation loop)
// and screenshots it through the real frame renderer (render/post.ts renderFrame) from the chase camera: wind-up,
// peak and aftermath on HIGH (bloom), plus a peak shot on LOW (no bloom). Fails on console errors.
import { createServer } from 'vite';
import { chromium } from 'playwright';
import { mkdirSync } from 'node:fs';

const args = process.argv.slice(2);
const out = args.find((a) => !a.startsWith('--') && !/^[a-z,]+$/.test(a)) || '/tmp/volt-vfx-probe';
const plowArg = args.indexOf('--plows');
const PLOWS = plowArg >= 0 ? args[plowArg + 1].split(',') : ['volt', 'arsenal', 'revenant'];
const LOW_TOO = !args.includes('--no-low');
mkdirSync(out, { recursive: true });
const port = 6700 + Math.floor(Math.random() * 100);
const server = await createServer({ root: process.cwd(), server: { port, strictPort: true, fs: { strict: false } }, logLevel: 'error' });
await server.listen();
const browser = await chromium.launch(process.env.PW_EXE ? { executablePath: process.env.PW_EXE } : {});
const errors = [];
const log = (...a) => console.log(...a);
const page = await browser.newPage({ viewport: { width: 1280, height: 760 } });
page.on('pageerror', (e) => errors.push(e.message));
// A blocked off-site request (fonts, the sandbox proxy) is not a game error; a failed same-origin load is.
page.on('console', (m) => { if (m.type() === 'error' && !m.text().startsWith('Failed to load resource')) errors.push(m.text()); });
page.on('response', (r) => { if (r.status() >= 400 && r.url().includes(`localhost:${port}`)) errors.push(`${r.status()} ${r.url()}`); });
page.on('requestfailed', (r) => { if (r.url().includes(`localhost:${port}`)) errors.push(`request failed ${r.url()}`); });
page.on('response', (r) => { if (r.status() >= 400 && !r.url().includes(`localhost:${port}`)) log('  (off-site', r.status(), r.url().slice(0, 80) + ')'); });
await page.goto(`http://localhost:${port}/?debug`, { waitUntil: 'load' });
await page.waitForFunction(() => !!window.__game, null, { timeout: 30000 });
await page.waitForTimeout(1200);

await page.evaluate(async () => {
  const g = window.__game;
  g.renderer.setAnimationLoop(null);
  const post = await import('/src/render/post.ts');
  const set = await import('/src/core/settings.ts');
  window.__in = { down: new Set(), press: new Set() };
  const P = (window.__p = {
    post, set,
    tick(s) { for (let i = 0; i < Math.max(1, Math.round(s * 60)); i++) { g.tick(1 / 60); window.__in.press.clear(); } },
    until(fn, max = 30) { for (let i = 0; i < max * 60; i++) { if (fn()) return true; g.tick(1 / 60); } return false; },
    render() { post.renderFrame(g.renderer, g.ctx.scene, g.ctx.camera); },
    tank() { g.ctx.stats.maxHp = 1e5; g.ctx.plow.applyStats(g.ctx.stats); g.ctx.plow.hp = 1e5; },
    quiet() {
      g.ctx.waves.clear();
      g.ctx.enemies.clear();
      g.ctx.combat.clear?.();
    },
    wrapInput() {
      const inp = g.ctx.input;
      if (inp.__wrapped) return;
      const d = inp.isDown.bind(inp);
      const w = inp.wasPressed.bind(inp);
      inp.isDown = (k) => window.__in.down.has(k) || d(k);
      inp.wasPressed = (k) => window.__in.press.has(k) || w(k);
      Object.defineProperty(inp, 'throttle', { get: () => (window.__in.down.has('KeyW') ? 1 : 0), configurable: true });
      Object.defineProperty(inp, 'steer', { get: () => 0, configurable: true });
      inp.__wrapped = true;
    },
    press(k) { window.__in.press.add(k); },
    hold(k, on) { if (on) { window.__in.down.add(k); window.__in.press.add(k); } else window.__in.down.delete(k); },
    /** Plow at (0, z) facing +z, stopped; camera snapped behind it. */
    place(z = -14) { const p = g.ctx.plow; p.position.set(0, 0, z); p.heading = 0; p.speed = 0; g.ctx.cameraRig.snap(); },
    /** Stunned scrappers at [x, z] points (they stand still for the shot). */
    bots(pts, type = 'scrapper') {
      const out = [];
      for (const [x, z] of pts) {
        const e = g.ctx.enemies.spawn(type, x, z, { noGate: true });
        e.entering = false;
        e.hp = e.maxHp = 1e6;
        e.stun = 99;
        out.push(e);
      }
      return out;
    },
  });
  void P;
});

const shot = async (name) => {
  await page.evaluate(() => window.__p.render());
  await page.screenshot({ path: `${out}/${name}.png` });
  log('  shot', name);
};
const ev = (fn, arg) => page.evaluate(fn, arg);
/** Shader programs compiled so far: a jump at an ability's first use means its materials missed the warm-up. */
const programs = () => ev(() => window.__game.renderer.info.programs.length);
const warmed = [];

async function startAs(kind) {
  await ev((kind) => {
    const g = window.__game;
    const pr = g.ctx.progression;
    pr.data.plow = kind;
    g.startRun(0);
  }, kind);
  await ev(() => window.__p.until(() => window.__game.state === 'playing', 15));
  await ev(() => { const P = window.__p; P.wrapInput(); P.quiet(); P.tank(); window.__game.ctx.combat.critCharge = 0; });
}

/** A cluster of bots ahead (chains, fields, waves). */
const CLUSTER = [[-4, 0], [-1.5, 2], [1.5, -1], [4, 1.5], [0, 5], [-3, 7], [3, 7.5], [6, 4], [-6, 3]];

async function setScene(z = -14, pts = CLUSTER) {
  await ev(([z, pts]) => {
    const P = window.__p;
    P.quiet();
    window.__in.down.clear();
    P.place(z);
    P.bots(pts);
    P.tick(0.4);
  }, [z, pts]);
}

async function volt(tag) {
  log('VOLT-9', tag);
  // ---- ARC LANCE: hold SPACE into a cluster (chains), then into a lone bot (grounded)
  await setScene(-14);
  await shot(`${tag}volt-idle`);
  const p0 = await programs();
  await ev(() => { window.__p.hold('Space', true); window.__p.tick(0.08); });
  await shot(`${tag}volt-arc-a`);
  await ev(() => window.__p.tick(0.35));
  await shot(`${tag}volt-arc-b`);
  await ev(() => { window.__p.hold('Space', false); window.__p.tick(0.5); });
  await setScene(-14, [[0, -2]]);
  await ev(() => { window.__p.hold('Space', true); window.__p.tick(0.3); });
  await shot(`${tag}volt-arc-grounded`);
  await ev(() => { window.__p.hold('Space', false); window.__p.tick(0.6); });

  // ---- STATIC FIELD: E
  await setScene(-6, [[-4, -6], [3, -4], [5, -8], [-2, -1], [1, 2]]);
  await ev(() => { window.__p.press('KeyE'); window.__p.tick(1 / 60); window.__p.tick(1 / 60); });
  await shot(`${tag}volt-field-a`);
  await ev(() => window.__p.tick(0.25));
  await shot(`${tag}volt-field-b`);
  await ev(() => window.__p.tick(0.3));
  await shot(`${tag}volt-field-c`);
  await ev(() => window.__p.tick(2.2));

  // ---- THUNDERCLAP: F
  await setScene(-6, [[-4, -6], [3, -4], [5, -8], [-2, -1], [1, 2], [-6, -2]]);
  await ev(() => { window.__game.ctx.combat.critCharge = 0; window.__p.press('KeyF'); window.__p.tick(1 / 60); window.__p.tick(1 / 60); });
  await shot(`${tag}volt-clap-a`);
  await ev(() => window.__p.tick(0.15));
  await shot(`${tag}volt-clap-b`);
  await ev(() => window.__p.tick(0.12));
  await shot(`${tag}volt-clap-b2`);
  await ev(() => window.__p.tick(0.58));
  await shot(`${tag}volt-clap-c`);
  await ev(() => window.__p.tick(2.5));
  warmed.push(`${tag}VOLT arc / field / clap: programs ${p0} -> ${await programs()}`);

  // ---- SUPERCELL: ult
  await setScene(-4, [[-6, 2], [5, 4], [0, 8], [-3, 12], [8, 10], [-9, 6]]);
  await ev(() => { window.__game.ctx.combat.critCharge = 1; window.__p.press('KeyF'); window.__p.tick(0.1); });
  await shot(`${tag}volt-ult-a`);
  await ev(() => window.__p.tick(0.6));
  await shot(`${tag}volt-ult-b`);
  await ev(() => window.__p.tick(1.2));
  await shot(`${tag}volt-ult-c`);
  await ev(() => window.__p.tick(3));
}

async function arsenal(tag) {
  log('ARSENAL', tag);
  await setScene(-14);
  // The Mag Laser's bolts live 0.1 s: step a frame at a time until one is on screen.
  await ev(() => { window.__p.hold('Space', true); window.__p.tick(0.5); window.__p.until(() => window.__game.ctx.combat.arsenal.laserFx.bolts.some((b) => b.t < 0.03), 1); });
  await shot(`${tag}arsenal-laser`);
  await ev(() => { window.__p.hold('Space', false); window.__p.tick(0.6); });
  // MAG REPULSOR: a forward wedge, so the bots stand ahead of the nose.
  await setScene(-8, [[-2.5, -3], [0, -2], [2.5, -3], [-1.5, 0.5], [1.5, 1]]);
  await ev(() => { window.__p.press('KeyE'); window.__p.tick(0.05); });
  await shot(`${tag}arsenal-repulse-a`);
  await ev(() => window.__p.tick(0.1));
  await shot(`${tag}arsenal-repulse-b`);
  await ev(() => window.__p.tick(0.15));
  await shot(`${tag}arsenal-repulse-c`);
  await ev(() => window.__p.tick(1.5));
  await setScene(-6, [[-4, -6], [3, -4], [5, -8], [-2, -1], [1, 2]]);
  await ev(() => { window.__game.ctx.combat.critCharge = 0; window.__p.press('KeyF'); window.__p.tick(0.1); });
  await shot(`${tag}arsenal-burst-a`);
  await ev(() => window.__p.tick(0.5));
  await shot(`${tag}arsenal-burst-b`);
  await ev(() => window.__p.tick(1.5));
  await shot(`${tag}arsenal-burst-c`);
  await setScene(-4, [[-6, 2], [5, 4], [0, 8], [-3, 12], [8, 10], [-9, 6]]);
  await ev(() => { window.__game.ctx.combat.critCharge = 1; window.__p.press('KeyF'); window.__p.tick(0.3); });
  await shot(`${tag}arsenal-ult-a`);
  await ev(() => window.__p.tick(1.5));
  await shot(`${tag}arsenal-ult-b`);
  await ev(() => window.__p.tick(1.3));
  await shot(`${tag}arsenal-ult-c`);
  await ev(() => window.__p.tick(0.25));
  await shot(`${tag}arsenal-ult-d`);
  await ev(() => window.__p.tick(4));
}

async function revenant(tag) {
  log('REVENANT', tag);
  await setScene(-8, [[-2, -4], [2, -5], [0, -3], [3, -2], [-3, -2]]);
  await ev(() => { window.__p.hold('Space', true); window.__p.tick(0.4); });
  await shot(`${tag}revenant-reap-a`);
  await ev(() => window.__p.tick(1.2));
  await shot(`${tag}revenant-reap-b`);
  await ev(() => { window.__p.hold('Space', false); window.__p.tick(0.5); });
  // PHASE: through a line of bots, then the MANIFEST finish.
  await setScene(-14, [[0, -6], [0.6, -2], [-0.6, 2], [0, 6]]);
  await ev(() => { window.__p.press('KeyE'); window.__p.hold('KeyW', true); });
  await ev(() => window.__p.tick(0.4));
  await shot(`${tag}revenant-phase-a`);
  await ev(() => window.__p.until(() => !window.__game.ctx.combat.revenant.phaseT || window.__game.ctx.combat.revenant.phaseT <= 0, 6));
  await shot(`${tag}revenant-manifest-a`);
  await ev(() => window.__p.tick(0.12));
  await shot(`${tag}revenant-manifest-b`);
  await ev(() => window.__p.tick(0.2));
  await shot(`${tag}revenant-manifest-c`);
  await ev(() => { window.__p.hold('KeyW', false); window.__p.tick(0.8); });
  // SOUL GRASP: haunted bots, full souls.
  await setScene(-8, [[-4, 0], [3, 2], [6, -2], [-6, 3], [0, 6]]);
  await ev(() => {
    const c = window.__game.ctx.combat.revenant;
    for (const e of window.__game.ctx.enemies.query(0, 0, 100)) c.haunt(e);
    c.souls = 10;
    window.__game.ctx.combat.critCharge = 0;
    window.__p.press('KeyF');
    window.__p.tick(0.1);
  });
  await shot(`${tag}revenant-grasp-a`);
  await ev(() => window.__p.tick(0.4));
  await shot(`${tag}revenant-grasp-b`);
  await ev(() => window.__p.tick(1.5));
  // WILD HUNT: ult
  await setScene(-8, [[-6, 2], [5, 4], [0, 8], [-3, 12], [8, 10], [-9, 6]]);
  await ev(() => { window.__game.ctx.combat.revenant.souls = 10; window.__game.ctx.combat.critCharge = 1; window.__p.press('KeyF'); window.__p.tick(0.3); });
  await shot(`${tag}revenant-ult-a`);
  await ev(() => window.__p.tick(1.5));
  await shot(`${tag}revenant-ult-b`);
  await ev(() => window.__p.tick(2.5));
  await shot(`${tag}revenant-ult-c`);
  await ev(() => window.__p.until(() => window.__game.ctx.combat.revenant.huntT < 0, 6));
  await shot(`${tag}revenant-ult-d`);
  await ev(() => window.__p.tick(0.2));
  await shot(`${tag}revenant-ult-e`);
}

const RUN = { volt, arsenal, revenant };
for (const kind of PLOWS) {
  await startAs(kind);
  await RUN[kind]('');
}
if (LOW_TOO) {
  await ev(() => { const P = window.__p; P.set.settings.quality = 'low'; P.set.applyQuality(window.__game.ctx); });
  for (const kind of PLOWS) {
    await startAs(kind);
    await RUN[kind]('low-');
  }
}

await browser.close();
await server.close();
for (const w of warmed) log(' ', w);
if (errors.length) {
  log('console errors:\n  ' + [...new Set(errors)].slice(0, 12).join('\n  '));
  log(`FAILED: ${errors.length} console errors`);
  process.exit(1);
}
log('volt vfx probe OK ->', out);
