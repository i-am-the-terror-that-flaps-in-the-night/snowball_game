// Headless onboarding probe: node scripts/onboarding-probe.mjs [outDir]
// A brand-new save, walked through the staged roster (ui/unlocks.ts): the menu's locked modes, the Garage's locked
// plows (a click on one must not switch), the plow tab's plain-words kit, a first clear of arena 1 (the NEW PLOW
// reveal + the modes it opens), then BRUTUS picked and its first-drive kit tip. Fails on console errors or a missed
// check.
import { createServer } from 'vite';
import { chromium } from 'playwright';
import { mkdirSync } from 'node:fs';

const out = process.argv.slice(2).find((a) => !a.startsWith('--')) || '/tmp/onboarding-probe';
mkdirSync(out, { recursive: true });
const port = 6700 + Math.floor(Math.random() * 100);
const server = await createServer({ root: process.cwd(), server: { port, strictPort: true }, logLevel: 'error' });
await server.listen();
const browser = await chromium.launch(process.env.PW_EXE ? { executablePath: process.env.PW_EXE } : {});
const errors = [];
const fails = [];
const log = (...a) => console.log(...a);
const page = await browser.newPage({ viewport: { width: 1400, height: 820 } });
page.on('pageerror', (e) => errors.push(e.message));
page.on('console', (m) => { if (m.type() === 'error' && !m.text().includes('GPU stall')) errors.push(m.text()); });
const check = (ok, what) => { if (!ok) fails.push(what); log(ok ? '  ok ' : '  FAIL', what); };
const ev = (fn, arg) => page.evaluate(fn, arg);
const shot = async (name) => { await page.waitForTimeout(300); await page.screenshot({ path: `${out}/${name}.png` }); log('  shot', name); };

try {
  // A brand-new browser: no save, tutorial skipped.
  await page.addInitScript(() => {
    if (!sessionStorage.getItem('probe-init')) {
      localStorage.clear();
      localStorage.setItem('snowplow-showdown-tutorial-done', '1');
      sessionStorage.setItem('probe-init', '1');
    }
  });
  await page.goto(`http://localhost:${port}/`, { waitUntil: 'load' });
  await page.waitForTimeout(1800);
  await page.addStyleTag({ content: '*,*::before,*::after{transition:none!important;animation-duration:0s!important;animation-delay:0s!important}' });

  log('fresh save: menu');
  await ev(() => window.__game.toMenu());
  const menu = await ev(() => {
    const t = (id) => document.querySelector(`.ss-tile[data-tile="${id}"]`);
    const locked = (id) => !!t(id)?.classList.contains('locked');
    t('brawl')?.click();
    const after = window.__game.ctx.ui.current;
    return { brawl: locked('brawl'), duel: locked('duel'), survival: locked('survival'), fight: locked('fight'), after, sub: t('brawl')?.querySelector('.ss-tile-sub')?.textContent };
  });
  check(menu.brawl && menu.duel && menu.survival && !menu.fight, `Brawl / Duel / Survival locked, Fight open (${JSON.stringify(menu)})`);
  check(menu.after === 'menu', 'a click on locked Brawl stays on the menu');
  await shot('01-menu-play');
  await page.click('.ss-hub-cat[data-cat="build"]');
  check(await ev(() => !!document.querySelector('.ss-tile[data-tile="paint"]')?.classList.contains('locked')), 'Paint Shop locked');
  await shot('02-menu-build');

  log('fresh save: garage');
  await ev(() => window.__game.ctx.ui.showGarage());
  const gar = await ev(() => {
    const cards = [...document.querySelectorAll('.ss-plow-card')];
    const locked = cards.filter((c) => c.classList.contains('locked')).length;
    document.querySelector('.ss-plow-card.ss-plow-brute')?.click();
    return { cards: cards.length, locked, plow: window.__game.ctx.progression.data.plow };
  });
  check(gar.cards === 6 && gar.locked === 5, `5 of 6 plows locked (${gar.locked}/${gar.cards})`);
  check(gar.plow === 'classic', 'a click on locked BRUTUS keeps the Classic');
  await shot('03-garage-locked');
  await page.click('.ss-tab.ss-tab-line');
  const kit = await ev(() => document.querySelectorAll('.ss-kit-row').length);
  check(kit === 4, `plow tab shows 4 kit rows (${kit})`);
  await shot('04-garage-plow-tab');

  log('first clear of arena 1');
  await ev(() => {
    const g = window.__game;
    g.startRun(0);
    for (let i = 0; i < 60 * 12 && g.state !== 'playing'; i++) g.tick(1 / 60);
    g.victory();
    for (let i = 0; i < 60 * 4; i++) g.tick(1 / 60);
  });
  await page.waitForTimeout(600);
  const rev = await ev(() => ({
    plow: document.querySelector('.ss-unlock-plow b')?.textContent ?? '',
    modes: document.querySelector('.ss-unlock-modes b')?.textContent ?? '',
    screen: window.__game.ctx.ui.current,
  }));
  check(/BRUTUS/.test(rev.plow), `results reveal the new plow (${rev.plow})`);
  check(/Brawl/.test(rev.modes), `results list the new modes (${rev.modes})`);
  await shot('05-results-reveal');
  await ev(() => document.querySelector('.ss-unlock-drive')?.click());
  check((await ev(() => window.__game.ctx.progression.data.plow)) === 'brute', 'DRIVE IT switches to BRUTUS');

  log('after the clear: menu + garage');
  await ev(() => window.__game.toMenu());
  const menu2 = await ev(() => ({
    brawl: document.querySelector('.ss-tile[data-tile="brawl"]')?.classList.contains('locked'),
    duel: document.querySelector('.ss-tile[data-tile="duel"]')?.classList.contains('locked'),
  }));
  check(menu2.brawl === false && menu2.duel === true, `Brawl opens, Duel still locked (${JSON.stringify(menu2)})`);
  await shot('06-menu-after');
  await ev(() => window.__game.ctx.ui.showGarage());
  const locked2 = await ev(() => document.querySelectorAll('.ss-plow-card.locked').length);
  check(locked2 === 4, `4 plows locked after arena 1 (${locked2})`);
  await page.click('.ss-tab.ss-tab-line');
  await shot('07-garage-brutus');

  log('BRUTUS first drive: kit tip');
  const tip = await ev(() => {
    const g = window.__game;
    g.startRun(0);
    for (let i = 0; i < 60 * 12 && g.state !== 'playing'; i++) g.tick(1 / 60);
    for (let i = 0; i < 60 * 5; i++) g.tick(1 / 60);
    return [...document.querySelectorAll('.ss-toast, [class*="toast"]')].map((t) => t.textContent).join(' | ');
  });
  check(/BRUTUS/.test(tip) && /WRECKING FIST/.test(tip), `BRUTUS SPACE tip shows (${tip.slice(0, 160)})`);
  await shot('08-brutus-tip');
} catch (e) {
  fails.push(String(e?.stack || e));
} finally {
  await browser.close();
  await server.close();
}
if (errors.length) fails.push(...errors.map((e) => `console: ${e}`));
log(fails.length ? `\nFAILED:\n - ${fails.join('\n - ')}` : '\nall good');
process.exit(fails.length ? 1 : 0);
