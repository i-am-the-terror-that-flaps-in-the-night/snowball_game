// Headless comedy-layer probe: node scripts/comedy-probe.mjs [outDir]
// Drives the comedy layer (core/comedyDirector.ts) through window.__game and screenshots it: minion emotes, a boss
// heckle (FROSTBYTE), the twins arguing, the leaflet gag, Rally Bot hats, MEGAPLOW Ω's slide deck, cowards fleeing a
// huge ball, and the wreck report on the results screen. Fails on console errors or if a beat never shows.
import { createServer } from 'vite';
import { chromium } from 'playwright';
import { mkdirSync } from 'node:fs';

const out = process.argv.slice(2).find((a) => !a.startsWith('--')) || '/tmp/comedy-probe';
mkdirSync(out, { recursive: true });
const port = 6500 + Math.floor(Math.random() * 100);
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

await page.evaluate(() => {
  const g = window.__game;
  g.renderer.setAnimationLoop(null);
  window.__p = {
    tick(s) { for (let i = 0; i < Math.round(s * 60); i++) g.tick(1 / 60); },
    until(fn, max = 30) { for (let i = 0; i < max * 60; i++) { if (fn()) return true; g.tick(1 / 60); } return false; },
    render() { g.renderer.render(g.ctx.scene, g.ctx.camera); },
    tank() { g.ctx.stats.maxHp = 1e5; g.ctx.plow.applyStats(g.ctx.stats); g.ctx.plow.hp = 1e5; },
    /** Stop the arena's own waves: only what the probe spawns. */
    quiet() { g.ctx.waves.clear(); for (const e of g.ctx.enemies.query(0, 0, 1e4)) g.ctx.enemies.dismiss?.(e); },
    spawn(type, x, z) { const e = g.ctx.enemies.spawn(type, x, z, { noGate: true }); e.entering = false; return e; },
  };
});
const shot = async (name) => { await page.evaluate(() => window.__p.render()); await page.screenshot({ path: `${out}/${name}.png` }); log('  shot', name); };
const ev = (fn, arg) => page.evaluate(fn, arg);
const check = (ok, what) => { if (!ok) fails.push(what); log(ok ? '  ok ' : '  FAIL', what); };

// ---- arena 1: minion emotes + FROSTBYTE
log('arena 1');
await ev(() => { window.__game.startRun(0); });
await ev(() => window.__p.until(() => window.__game.state === 'playing', 12));
await ev(() => { window.__p.quiet(); window.__p.tank(); });
const emoted = await ev(() => {
  const g = window.__game;
  const p = g.ctx.plow;
  p.position.set(0, 0, 0);
  p.heading = 0;
  const bots = [];
  const types = ['scrapper', 'brute', 'thief', 'spinner', 'gunner', 'scrapper'];
  types.forEach((t, i) => bots.push(window.__p.spawn(t, -10 + i * 4, 12 + (i % 2) * 3)));
  window.__p.tick(0.3);
  const c = g.comedy;
  // natural triggers: hits, a stun, a freeze, a launch
  g.ctx.enemies.damage(bots[0], 6, { source: 'slam' });
  g.ctx.enemies.damage(bots[1], 50, { source: 'slam', stunSeconds: 2 });
  g.ctx.enemies.damage(bots[3], 4, { freezeSeconds: 2 });
  g.ctx.enemies.launch(bots[4], 9);
  window.__p.tick(0.25);
  // a few more knocks so the random reactions show up
  for (let k = 0; k < 4; k++) {
    for (const b of bots) if (b.alive) g.ctx.enemies.damage(b, 2, { source: 'ram' });
    window.__p.tick(0.7);
  }
  return c.bubbles.emoteLog.slice();
});
log('  emotes so far:', emoted.join(' '));
check(emoted.length >= 2, 'minions emote on hits / stuns / launches');
await shot('01-emotes');

// a wreck nearby: buddies react, last words linger
await ev(() => {
  const g = window.__game;
  const bots = g.ctx.enemies.query(0, 0, 1e4);
  g.ctx.enemies.damage(bots[0], 999, { source: 'slam' });
  window.__p.tick(0.4);
});
await shot('02-ally-down');

// FROSTBYTE: intro, a hit on the player, a hurt line
const heckles = await ev(() => {
  const g = window.__game;
  window.__p.quiet();
  const b = window.__p.spawn('frostbyte', 0, 14);
  window.__p.tick(3.2);
  const before = g.comedy.bubbles.log.length;
  g.ctx.events.emit('plowDamaged', { amount: 12, blocked: 0, attacker: b });
  window.__p.tick(0.6);
  return { log: g.comedy.bubbles.log.slice(), before };
});
log('  lines:', heckles.log.join(' | '));
check(heckles.log.some((l) => l.startsWith('FROSTBYTE')), 'FROSTBYTE heckles');
await shot('03-frostbyte');

// the leaflet: Scrappers hit until one slaps the screen
const leaflet = await ev(() => {
  const g = window.__game;
  window.__p.quiet();
  const s = window.__p.spawn('scrapper', 3, 6);
  for (let i = 0; i < 40 && !document.querySelector('.cm-leaflet'); i++) {
    g.comedy['leafletT'] = 0;
    g.ctx.events.emit('plowDamaged', { amount: 3, blocked: 0, attacker: s });
  }
  window.__p.tick(0.05);
  return !!document.querySelector('.cm-leaflet');
});
check(leaflet, 'a Scrapper slaps a leaflet on the screen');
await page.waitForTimeout(700);
await shot('04-leaflet');
await ev(() => window.__p.tick(3));

// COWARDS: a huge ball in front of the plow
const fled = await ev(() => {
  const g = window.__game;
  window.__p.quiet();
  const p = g.ctx.plow;
  p.position.set(0, 0, 0);
  p.heading = 0;
  // pack a huge held ball
  const pl = p;
  const bots = [0, 1, 2, 3, 4, 5].map((i) => window.__p.spawn(i % 2 ? 'thief' : 'scrapper', -6 + i * 2.4, 7 + (i % 3)));
  let fled = 0;
  for (let k = 0; k < 120; k++) {
    if (pl.heldBallRadius < 1.6) { g.ctx.stats.maxBallRadius = 2.5; pl.heldVolume = (4 / 3) * Math.PI * 1.8 ** 3; }
    g.tick(1 / 60);
    fled = Math.max(fled, bots.filter((b) => b.scared > 0).length);
  }
  return { fled, ball: pl.heldBallRadius };
});
log('  cowards:', JSON.stringify(fled));
check(fled.fled >= 1, 'small bots flee a huge snowball');
await shot('04b-cowards');

// ---- arena 4: the twins argue
log('arena 4 (twins)');
await ev(() => { window.__game.startRun(3); });
await ev(() => window.__p.until(() => window.__game.state === 'playing', 12));
const twins = await ev(() => {
  const g = window.__game;
  window.__p.quiet();
  window.__p.tank();
  const a = window.__p.spawn('slush', -6, 14);
  const b = window.__p.spawn('sleet', 6, 14);
  a.partner = a.partner ?? b;
  b.partner = b.partner ?? a;
  window.__p.tick(4.4);
  return g.comedy.bubbles.log.slice();
});
log('  twins:', twins.join(' | '));
check(twins.filter((l) => l.startsWith('SLUSH') || l.startsWith('SLEET')).length >= 2, 'SLUSH & SLEET argue');
await shot('05-twins');

// ---- arena 5: rally bot hats
log('arena 5 (hats)');
await ev(() => { window.__game.startRun(4); });
await ev(() => window.__p.until(() => window.__game.state === 'playing', 12));
await ev(() => {
  const g = window.__game;
  window.__p.quiet();
  window.__p.tank();
  const p = g.ctx.plow;
  p.position.set(0, 0, 0);
  p.heading = 0;
  const bots = [0, 1, 2].map((i) => window.__p.spawn('rallybot', -3 + i * 3, 8));
  window.__p.tick(0.2);
  for (const b of bots) g.ctx.enemies.damage(b, 999, { source: 'slam' });
  window.__p.tick(0.55);
});
await shot('06-hats');
await ev(() => {
  const g = window.__game;
  window.__p.tick(2.2);
  const cam = g.ctx.camera;
  cam.position.set(0, 3.2, 3.5);
  cam.lookAt(0, 0.2, 8.5);
  cam.updateMatrixWorld();
});
await shot('06b-hats-landed');

// ---- arena 6: Ω's slide deck
log('arena 6 (omega)');
await ev(() => { window.__game.startRun(5); });
await ev(() => window.__p.until(() => window.__game.state === 'playing', 15));
const slides = await ev(() => {
  const g = window.__game;
  window.__p.quiet();
  window.__p.tank();
  window.__p.spawn('omega', 0, 18);
  window.__p.tick(3.5);
  return { log: g.comedy.slides.log.slice(), visible: g.comedy.slides.root.visible };
});
log('  slides:', slides.log.join(' | '));
check(slides.visible && slides.log.length > 0, 'Ω shows a slide');
// frame Ω and its slide (a fixed camera in front of it; the deck turns to face it)
const frameOmega = () => ev(() => {
  const g = window.__game;
  const o = g.ctx.enemies.bosses[0];
  const cam = g.ctx.camera;
  const s = Math.sin(o.heading);
  const c = Math.cos(o.heading);
  cam.position.set(o.position.x + s * 17 + c * 5, o.position.y + 7, o.position.z + c * 17 - s * 5);
  cam.lookAt(o.position.x, o.position.y + 5.5, o.position.z);
  cam.updateMatrixWorld();
  g.comedy.render(0);
});
await frameOmega();
await shot('07-omega-slide');
await ev(() => {
  const g = window.__game;
  const o = g.ctx.enemies.bosses[0];
  g.ctx.enemies.damage(o, o.maxHp * 0.4, { source: 'slam' });
  window.__p.tick(3); // (the big hit's hit-stop / slow-mo plays out first)
});
await frameOmega();
const p2 = await ev(() => window.__game.comedy.slides.log.slice());
log('  slides:', p2.join(' | '));
check(p2.some((t) => /SLIDE 1[4-9]/.test(t)), 'Ω flips to its phase 2 deck');
await shot('08-omega-phase2');

// ---- the wreck report
log('wreck');
await ev(() => {
  const g = window.__game;
  const o = g.ctx.enemies.bosses[0];
  g.ctx.stats.maxHp = 100;
  g.ctx.plow.applyStats(g.ctx.stats);
  g.ctx.plow.hp = 5;
  g.ctx.combat.hitPlow(500, o.position.x, o.position.z, { attacker: o, unblockable: true, anyHeight: true });
  window.__p.tick(1.2);
});
await shot('09-gloat');
await ev(() => window.__p.until(() => window.__game.state === 'gameover', 10));
await page.waitForTimeout(900);
const wreck = await ev(() => document.querySelector('.ss-wreck')?.textContent ?? '');
log('  wreck:', wreck);
check(wreck.includes('CAUSE OF DEATH'), 'the results screen shows the cause of death');
await page.screenshot({ path: `${out}/10-results.png` });

await browser.close();
await server.close();
if (errors.length) log('console errors:\n  ' + errors.slice(0, 10).join('\n  '));
if (fails.length || errors.length) {
  log(`FAILED: ${fails.length} checks, ${errors.length} console errors`);
  process.exit(1);
}
log('comedy probe OK ->', out);
