// Headless ISOTOPE VFX probe: PW_EXE=/opt/pw-browsers/chromium node scripts/isotope-vfx-probe.mjs [outDir]
// Drives an ISOTOPE run through window.__game (manual ticks) and screenshots every ability through the real frame
// renderer (render/post.ts renderFrame) from the chase camera: RAD SPRAYER (held), FALLOUT TRAIL puddles, Meltdown
// (wind-up / peak / aftermath + its fallout pool), the NUKE (flash, dome, mushroom cloud, pulses, crater) and the
// radiation shimmer on dosed bots, on HIGH (bloom) and on LOW (no bloom). Fails on console errors, or if the NUKE
// frame whites out (mean luminance too high).
import { createServer } from 'vite';
import { chromium } from 'playwright';
import { mkdirSync } from 'node:fs';

const out = process.argv.slice(2).find((a) => !a.startsWith('--')) || '/tmp/isotope-vfx-probe';
mkdirSync(out, { recursive: true });
const port = 6700 + Math.floor(Math.random() * 100);
const server = await createServer({ root: process.cwd(), server: { port, strictPort: true, fs: { strict: false } }, logLevel: 'error' });
await server.listen();
const browser = await chromium.launch(process.env.PW_EXE ? { executablePath: process.env.PW_EXE } : {});
const errors = [];
const fails = [];
const log = (...a) => console.log(...a);
const page = await browser.newPage({ viewport: { width: 1280, height: 760 } });
page.on('pageerror', (e) => errors.push(e.message));
page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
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
    quality(q) { set.settings.quality = q; set.applyQuality(g.ctx); },
    tank() { g.ctx.stats.maxHp = 1e5; g.ctx.plow.applyStats(g.ctx.stats); g.ctx.plow.hp = 1e5; },
    quiet() { g.ctx.waves.clear(); for (const e of g.ctx.enemies.query(0, 0, 1e4)) g.ctx.enemies.dismiss?.(e); g.ctx.enemies.clear?.(); },
    kit() {
      const st = g.ctx.stats;
      Object.assign(st, { meltDamage: Math.max(60, st.meltDamage), meltRadius: Math.max(6, st.meltRadius), meltCooldown: Math.max(4, st.meltCooldown), poolDps: Math.max(10, st.poolDps), poolRadius: Math.max(3.5, st.poolRadius), poolSeconds: Math.max(6, st.poolSeconds) });
    },
    /** A pack of tough, stunned bots ahead of the plow. */
    pack(n = 6, d = 7) {
      const p = g.ctx.plow;
      const fx = Math.sin(p.heading), fz = Math.cos(p.heading);
      for (let i = 0; i < n; i++) {
        const s = (i - (n - 1) / 2) * 2.2;
        const e = g.ctx.enemies.spawn('scrapper', p.position.x + fx * (d + (i % 2) * 2) + fz * s, p.position.z + fz * (d + (i % 2) * 2) - fx * s, { hpMult: 50, noGate: true });
        e.stun = 99;
        e.entering = false;
      }
    },
    down: (c) => key('keydown', c),
    up: (c) => key('keyup', c),
    tap(c) { key('keydown', c); g.tick(1 / 60); key('keyup', c); },
    place(z = -24, x = 0) { const p = g.ctx.plow; p.position.set(x, 0, z); p.heading = 0; p.speed = 0; g.ctx.cameraRig.snap(); },
  };
});
const shot = async (name) => {
  const lum = await page.evaluate(() => {
    window.__p.render();
    const c = window.__game.renderer.domElement;
    const t = document.createElement('canvas');
    t.width = 160; t.height = 96;
    const x = t.getContext('2d');
    x.drawImage(c, 0, 0, 160, 96);
    const d = x.getImageData(0, 0, 160, 96).data;
    let s = 0, white = 0;
    for (let i = 0; i < d.length; i += 4) { const l = (0.3 * d[i] + 0.59 * d[i + 1] + 0.11 * d[i + 2]) / 255; s += l; if (l > 0.97) white++; }
    return { mean: s / (d.length / 4), white: white / (d.length / 4) };
  });
  await page.screenshot({ path: `${out}/${name}.png` });
  log('  shot', name, `lum ${lum.mean.toFixed(2)} white ${(lum.white * 100).toFixed(1)}%`);
  return lum;
};
const ev = (fn, arg) => page.evaluate(fn, arg);
const check = (ok, what) => { if (!ok) fails.push(what); log(ok ? '  ok ' : '  FAIL', what); };

log('isotope run');
await ev(() => {
  const g = window.__game;
  window.__p.set.settings.ultCam = false;
  g.ctx.progression.setPlow('isotope');
  g.startRun(0);
});
await ev(() => window.__p.until(() => window.__game.state === 'playing', 12));
const kind = await ev(() => { const P = window.__p; P.quality('high'); P.quiet(); P.tank(); P.kit(); return window.__game.ctx.stats.plowKind; });
check(kind === 'isotope', `plow is ISOTOPE (${kind})`);

async function spray(tag) {
  await ev(() => { const P = window.__p; P.quiet(); P.place(-24); P.tick(0.2); P.pack(5, 6); P.tick(0.1); P.down('Space'); P.tick(0.12); });
  await shot(`${tag}spray-start`);
  await ev(() => window.__p.tick(0.5));
  const st = await ev(() => { const f = window.__game.ctx.combat.isotope.fx; return f ? { vis: f.set.spray.root.visible, on: f.set.spray.on } : null; });
  check(!!st && st.vis && st.on > 0.9, `${tag}RAD SPRAYER stream shows while held ${JSON.stringify(st)}`);
  await shot(`${tag}spray-held`);
  await ev(() => { window.__p.up('Space'); window.__p.tick(0.25); });
  await shot(`${tag}spray-dosed`);
}

async function trail(tag) {
  await ev(() => { const P = window.__p; P.quiet(); P.place(-30); P.tick(0.2); window.__game.ctx.plow.whirlCharge = 1; P.tap('KeyE'); P.down('KeyW'); P.tick(0.5); });
  await shot(`${tag}trail-laying`);
  await ev(() => { const P = window.__p; P.down("KeyA"); P.tick(0.35); P.up("KeyA"); P.tick(0.6); P.up('KeyW'); P.tick(0.4); });
  await shot(`${tag}trail-puddles`);
  await ev(() => { const P = window.__p; P.down('KeyS'); P.tick(0.5); P.up('KeyS'); P.tick(0.3); });
  await shot(`${tag}trail-puddles-close`);
}

async function melt(tag) {
  await ev(() => { const P = window.__p; P.quiet(); P.place(-24); P.tick(0.3); P.pack(6, 4.5); window.__game.ctx.combat.isotope.meltCharge = 1; window.__game.ctx.combat.critCharge = 0; P.tick(0.05); P.tap('KeyF'); });
  await shot(`${tag}melt-0.02`);
  await ev(() => window.__p.tick(0.1));
  await shot(`${tag}melt-0.12`);
  await ev(() => window.__p.tick(0.18));
  await shot(`${tag}melt-0.3`);
  await ev(() => window.__p.tick(1.2));
  await shot(`${tag}melt-pool`);
}

async function nuke(tag, all = true) {
  await ev(() => { const P = window.__p; P.quiet(); window.__game.ctx.combat.clear(); P.place(-22, -8); P.tick(0.3); P.pack(8, 9); window.__game.ctx.combat.critCharge = 1; P.tick(0.05); P.tap('KeyF'); });
  const l0 = await shot(`${tag}nuke-0.02`);
  check(l0.white < 0.35, `${tag}NUKE flash does not white out the screen (${(l0.white * 100).toFixed(0)}% white)`);
  const marks = all ? [0.12, 0.35, 0.8, 1.6, 2.8, 4.5, 7] : [0.4, 1.6];
  let t = 0.02;
  for (const m of marks) {
    await ev((s) => window.__p.tick(s), m - t);
    t = m;
    const l = await shot(`${tag}nuke-${m}`);
    check(l.white < 0.3, `${tag}NUKE at ${m}s not whited out (${(l.white * 100).toFixed(0)}% white)`);
  }
}

// --only=spray,trail,melt,nuke,low runs just those parts (iteration); default: everything.
const only = (process.argv.find((a) => a.startsWith('--only=')) || '').slice(7).split(',').filter(Boolean);
const want = (k) => !only.length || only.includes(k);
if (want('spray')) await spray('h-');
if (want('trail')) await trail('h-');
if (want('melt')) await melt('h-');
if (want('nuke')) await nuke('h-');

if (want('low')) {
log('LOW');
await ev(() => window.__p.quality('low'));
await spray('l-');
await melt('l-');
await nuke('l-', false);
await ev(() => window.__p.quality('high'));
}

check(errors.length === 0, `no console errors${errors.length ? ': ' + errors.slice(0, 5).join(' | ') : ''}`);
await browser.close();
await server.close();
if (fails.length) {
  log(`\n${fails.length} FAILED`);
  process.exit(1);
}
log('\nall good');
