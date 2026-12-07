/** Campaign / Survival results screen: stats, challenge report, daily card, loot, story outro and the next-step buttons. */
import { PROTOCOL_FINALE, protocolWaveLabel } from '../../config/protocol';
import type { GameContext, RunSummary, UIHandlers } from '../../core/types';
import { ZONES } from '../../config/zones';
import { CHAPTERS, EPILOGUE, HARD_CHAPTERS, HARD_EPILOGUE, ZONE_BEATS } from '../../config/lore';
import { activeDaily } from '../../meta/daily';
import { hardUnlocked, lastChallengeReport, lastProtocolReport } from '../../meta/challenges';
import { PROTOCOL_COSMETICS } from '../../meta/cosmetics';
import { protocolChallengeText } from '../../config/challenges';
import { renderDailyResult } from '../DailyResult';
import { renderLoot } from '../LootReveal';
import type { Story } from '../Story';
import { el, fmt, starsHtml, storyQuote, type BtnFn } from '../uiKit';
import { formatRunTime } from '../../meta/protocol';
import { PLOWS } from '../../config/plows';
import { PLOW_ORDER, plowArena } from '../unlocks';

export interface ResultDeps {
  ctx: GameContext;
  handlers: UIHandlers;
  resultPanel: HTMLElement;
  btn: BtnFn;
  story: Story;
  openGarage: (back: 'menu' | 'quit') => void;
}

export function renderResult(ui: ResultDeps, sum: RunSummary, win: boolean): void {
  const p = ui.resultPanel;
  p.textContent = '';
  p.classList.toggle('win', win);
  p.classList.toggle('lose', !win);
  if (sum.protocol) return renderProtocolResult(ui, sum, win);
  el('div', 'ss-result-emoji', win ? '🏆' : sum.survival?.endedEarly ? '🏁' : '💥', p);
  el('h2', 'ss-h2 ss-result-title', win ? `${sum.bossName} DESTROYED!` : sum.survival?.endedEarly ? 'RUN BANKED!' : 'WRECKED!', p);
  el(
    'div',
    'ss-sub',
    win
      ? `${sum.zoneName} cleared! The arena is yours.`
      : sum.survival && sum.daily
        ? `${sum.survival.endedEarly ? 'Banked' : 'Scrapped on'} wave ${sum.survival.wave}. Same lineup all day, so retry and push your best!`
        : sum.survival
        ? `${sum.survival.endedEarly ? 'Banked' : 'Scrapped on'} wave ${sum.survival.wave}. ${sum.survival.newBest ? '🌟 NEW BEST!' : `Best: wave ${sum.survival.best}.`} Coins are kept, so upgrade and go again!`
        : `Your plow got scrapped in ${sum.zoneName}. Coins are kept, so upgrade and get back in there!`,
    p,
  );
  if (!win) renderWreck(p, sum);

  const grid = el('div', 'ss-stats', undefined, p);
  const stat = (icon: string, label: string, value: string, delay: number) => {
    const s = el('div', 'ss-stat', undefined, grid);
    s.style.animationDelay = `${delay}ms`;
    el('div', 'ss-stat-icon', icon, s);
    el('div', 'ss-stat-val', value, s);
    el('div', 'ss-stat-label', label, s);
  };
  if (sum.survival) stat('🌊', 'Waves cleared', `${sum.roundsCleared}`, 100);
  else stat('🏁', win ? 'Rounds cleared' : 'Rounds survived', `${sum.roundsCleared}/${sum.totalRounds}`, 100);
  stat('🤖', 'Bots scrapped', fmt(sum.kills), 180);
  stat('🔥', 'Best combo', sum.bestCombo >= 2 ? `x${sum.bestCombo}` : '—', 260);
  stat('⚪', 'Biggest ball', `${sum.biggestBall.toFixed(2)} m`, 340);
  stat('🪙', 'Coins earned', `+${fmt(sum.coinsEarned)}`, 420);
  if (!sum.survival) renderCampaignChallenges(p, sum);
  // ---- Survival (normal runs): this plow's record, then every plow's best wave.
  const sv = sum.survival;
  if (sv?.plow) {
    el('div', 'ss-sub', `${sv.plow.icon} ${sv.plow.name}: ${sv.plow.newBest ? `🌟 new plow best, wave ${sv.plow.best}!` : `best wave ${sv.plow.best}.`}`, p);
    const row = el('div', 'ss-sv-plowbests', undefined, p);
    for (const b of sv.plowBests ?? []) {
      const c = el('div', `ss-sv-plowbest${b.current ? ' on' : ''}`, `${b.icon} ${b.name} `, row);
      el('b', '', b.best > 0 ? `${b.best}` : '—', c);
    }
  }

  // ---- Daily Survival: date, modifier, wave vs today's best, last 7 days (ui/DailyResult.ts).
  const daily = sum.survival && sum.daily ? activeDaily() : null;
  if (daily && sum.survival) renderDailyResult(p, ui.ctx.progression, daily, sum.survival.wave, sum.survival.newBest);
  // ---- end Daily

  if (win && sum.clearReward > 0) {
    const r = el('div', 'ss-reward', undefined, p);
    el('span', 'ss-coin', undefined, r);
    el('span', '', `+${fmt(sum.clearReward)} ${sum.firstClear ? 'first-clear reward!' : 'clear reward'}`, r);
  }
  if (sum.loot?.length) renderLoot(p, sum.loot);
  // ---- Story: the chapter's ending after a campaign clear (the final arena adds the epilogue). A Hard clear after
  // MEGAPLOW Ω is beaten shows that arena's PROTOCOL B ending instead (all six adds the Hard epilogue).
  const zoneId = ui.ctx.zone?.id;
  const prog = ui.ctx.progression;
  const lastId = ZONES[ZONES.length - 1].id;
  const hardStory = !!sum.hard && prog.zoneRecord(lastId).cleared;
  const chapter = win && !sum.survival && zoneId ? (hardStory ? HARD_CHAPTERS : CHAPTERS)[zoneId] : undefined;
  if (chapter) {
    const box = el('div', 'ss-result-story', undefined, p);
    el('div', 'ss-result-story-h', hardStory ? '☠️ STORY · PROTOCOL B' : '📜 STORY', box);
    // The boss's last words first (config/lore.ts ZONE_BEATS), then the chapter ending.
    const beat = hardStory ? undefined : ZONE_BEATS[zoneId!];
    if (beat) storyQuote(box, beat.outro, ui.ctx.zone?.bossName ?? '');
    el('p', '', chapter.outro, box);
    const end = hardStory ? (ZONES.every((z) => prog.data.hardCleared?.[z.id] === true) ? HARD_EPILOGUE : '') : zoneId === lastId ? EPILOGUE : '';
    if (end) el('p', '', end, box).style.marginTop = '8px';
  }
  if (win && sum.unlockedZoneName) {
    const u = el('div', 'ss-unlock', undefined, p);
    el('span', '', '🔓 New arena unlocked: ', u);
    el('b', '', sum.unlockedZoneName, u);
  }
  if (win && sum.firstClear && !sum.hard && !sum.survival) unlockReveal(ui, ui.ctx.zone?.index ?? -1);

  const btns = el('div', 'ss-result-btns', undefined, p);
  if (win) {
    const nextIdx = (ui.ctx.zone?.index ?? 0) + 1;
    if (nextIdx < ZONES.length && ui.ctx.progression.isZoneUnlocked(nextIdx)) {
      // A Hard win carries on in Hard if the next arena has Hard open (it needs a normal clear first).
      const hard = !!sum.hard && hardUnlocked(ui.ctx.progression, nextIdx);
      ui.btn(hard ? 'NEXT ARENA · 💀 HARD ▶' : 'NEXT ARENA ▶', 'ss-primary ss-big', () => ui.handlers.onStartZone(nextIdx, hard), btns).dataset.primary = '1';
    } else if (nextIdx >= ZONES.length) {
      btns.before(el('div', 'ss-unlock', '🌟 Every arena conquered. You are the Snowplow Champion!'));
    }
  } else {
    ui.btn('↻ RETRY', 'ss-primary ss-big', () => ui.handlers.onRetry(), btns).dataset.primary = '1';
  }
  if (chapter && zoneId) ui.btn('📜 STORY', 'ss-ice', () => ui.story.open(hardStory ? 'hard' : 'story', zoneId), btns);
  const g = ui.btn('🔧 GARAGE', 'ss-ice', () => ui.openGarage('quit'), btns);
  const m = ui.btn('🏠 MAIN MENU', 'ss-ice', () => ui.handlers.onQuitToMenu(), btns);
  if (!btns.querySelector('[data-primary]')) (win ? m : g).dataset.primary = '1';
}

/** Campaign results: HARD badge under the emoji, then the arena's five challenges (✓ met this run,
 *  NEW for first-time stars, ★ already owned) and the star coin bonus. */
function renderCampaignChallenges(p: HTMLElement, sum: RunSummary): void {
  if (sum.hard) p.querySelector('.ss-result-emoji')?.after(el('div', 'ss-hard-badge', '💀 HARD MODE'));
  const rep = lastChallengeReport();
  if (!rep) return;
  const box = el('div', `ss-chal-result ${rep.newStars ? 'has-new' : ''}`, undefined, p);
  const head = el('div', 'ss-chal-result-head', undefined, box);
  el('span', 'ss-chal-result-stars', undefined, head).innerHTML = starsHtml(rep.stars, rep.results.filter((r) => r.isNew).length, rep.results.length);
  el('span', 'ss-chal-result-title', 'CHALLENGES', head);
  if (rep.bonus > 0) el('span', 'ss-chal-result-bonus', `+${fmt(rep.bonus)} 🪙 star bonus`, head);
  else if (!rep.won) el('span', 'ss-chal-result-hint', 'Clear the arena to earn stars', head);
  rep.results.forEach((r, i) => {
    const row = el('div', `ss-chal-row ${r.met ? 'met' : ''} ${r.isNew ? 'new' : ''} ${r.owned ? 'owned' : ''}`, undefined, box);
    row.style.animationDelay = `${520 + i * 110}ms`;
    el('span', 'ss-chal-row-mark', r.met ? '✓' : r.owned ? '★' : r.def.icon, row);
    const tx = el('span', 'ss-chal-row-text', undefined, row);
    el('b', '', r.def.name, tx);
    el('small', '', r.def.goal, tx);
    if (!r.met && !r.owned && r.def.tip) el('small', 'ss-chal-row-tip', `💡 ${r.def.tip}`, tx);
    if (r.isNew) el('span', 'ss-chal-row-new', 'NEW ★', row);
    else if (r.owned) el('span', 'ss-chal-row-owned', '★', row);
  });
}

/** PROTOCOL C's own five stars (meta/challenges.ts ProtocolStarTracker), laid out like the campaign's challenge box. */
function renderProtocolStars(p: HTMLElement, cleared: boolean): void {
  const rep = lastProtocolReport();
  if (!rep) return;
  const box = el('div', `ss-chal-result ss-protocol-stars ${rep.newStars ? 'has-new' : ''}`, undefined, p);
  const head = el('div', 'ss-chal-result-head', undefined, box);
  el('span', 'ss-chal-result-stars', undefined, head).innerHTML = starsHtml(rep.stars, rep.results.filter((r) => r.isNew).length, rep.results.length);
  el('span', 'ss-chal-result-title', 'PROTOCOL C STARS', head);
  if (rep.bonus > 0) el('span', 'ss-chal-result-bonus', `+${fmt(rep.bonus)} 🪙 star bonus`, head);
  else if (!rep.won) el('span', 'ss-chal-result-hint', 'Clear PROTOCOL C to earn stars', head);
  rep.results.forEach((r, i) => {
    const t = protocolChallengeText(r.def, cleared);
    const row = el('div', `ss-chal-row ${r.met ? 'met' : ''} ${r.isNew ? 'new' : ''} ${r.owned ? 'owned' : ''}`, undefined, box);
    row.style.animationDelay = `${520 + i * 110}ms`;
    el('span', 'ss-chal-row-mark', r.met ? '✓' : r.owned ? '★' : t.icon, row);
    const tx = el('span', 'ss-chal-row-text', undefined, row);
    el('b', '', t.name, tx);
    el('small', '', t.goal, tx);
    if (!r.met && !r.owned && t.tip) el('small', 'ss-chal-row-tip', `💡 ${t.tip}`, tx);
    if (r.isNew) el('span', 'ss-chal-row-new', 'NEW ★', row);
    else if (r.owned) el('span', 'ss-chal-row-owned', '★', row);
  });
}

/** PROTOCOL C results (config/protocol.ts): waves, run time vs best, checkpoint retries; a loss offers RETRY WAVE n
 *  (the wave-start checkpoint) before a full restart. Its own screen: the campaign's finale / story logic is not used. */
function renderProtocolResult(ui: ResultDeps, sum: RunSummary, win: boolean): void {
  const p = ui.resultPanel;
  const pr = sum.protocol!;
  el('div', 'ss-result-emoji', win ? '🏆' : '💥', p);
  el('div', 'ss-hard-badge ss-protocol-badge', '▣ PROTOCOL C', p);
  el('h2', 'ss-h2 ss-result-title', win ? 'PROTOCOL C CLEARED!' : 'WRECKED!', p);
  el('div', 'ss-sub', win
    ? `All ${sum.totalRounds} waves down in ${formatRunTime(pr.time)}.${pr.newBest ? ' 🌟 NEW BEST TIME!' : ` Best: ${formatRunTime(pr.bestTime)}.`}`
    : `${pr.wave >= PROTOCOL_FINALE ? 'Scrapped by THE WHITEOUT.' : `Scrapped on wave ${pr.wave} of ${sum.totalRounds}.`}${pr.checkpointWave && pr.checkpointWave > 1 ? ` The checkpoint keeps your plow as it was when ${pr.checkpointWave >= PROTOCOL_FINALE ? 'the finale' : `wave ${pr.checkpointWave}`} started.` : ''}`, p);
  if (!win) renderWreck(p, sum);
  const grid = el('div', 'ss-stats', undefined, p);
  const stat = (icon: string, label: string, value: string, delay: number) => {
    const s = el('div', 'ss-stat', undefined, grid);
    s.style.animationDelay = `${delay}ms`;
    el('div', 'ss-stat-icon', icon, s);
    el('div', 'ss-stat-val', value, s);
    el('div', 'ss-stat-label', label, s);
  };
  stat('☠', win ? 'Waves cleared' : 'Waves survived', `${sum.roundsCleared}/${sum.totalRounds}`, 100);
  stat('⏱', 'Run time', formatRunTime(pr.time), 180);
  stat('🤖', 'Bosses + bots scrapped', fmt(sum.kills), 260);
  stat('↺', 'Checkpoint retries', String(pr.uses), 340);
  stat('🪙', 'Coins earned', `+${fmt(sum.coinsEarned)}`, 420);
  if (win && sum.clearReward > 0) {
    const r = el('div', 'ss-reward', undefined, p);
    el('span', 'ss-coin', undefined, r);
    el('span', '', `+${fmt(sum.clearReward)} ${sum.firstClear ? 'first-clear reward!' : 'clear reward'}`, r);
  }
  // The first clear unlocks the PROTOCOL C exclusives in the Paint Shop (meta/protocol.ts recordProtocolClear).
  if (win && sum.firstClear) {
    const ex = el('div', 'ss-reward ss-protocol-exclusive', undefined, p);
    el('span', '', `🎨 Paint Shop exclusives unlocked: ${PROTOCOL_COSMETICS.map((c) => c.name).join(' · ')}`, ex);
  }
  renderProtocolStars(p, ui.ctx.progression.data.protocol?.cleared === true);
  if (sum.loot?.length) renderLoot(p, sum.loot);
  const btns = el('div', 'ss-result-btns', undefined, p);
  // (wave 1's checkpoint is a plain restart: offering it as RETRY WAVE 1 would only spend a checkpoint use)
  if (!win && pr.checkpointWave && pr.checkpointWave > 1) {
    ui.btn(`↺ RETRY ${protocolWaveLabel(pr.checkpointWave)}`, 'ss-primary ss-big', () => ui.handlers.onRetryCheckpoint?.(), btns).dataset.primary = '1';
    ui.btn('↻ RESTART RUN', 'ss-ice', () => ui.handlers.onRetry(), btns);
  } else if (!win) {
    ui.btn('↻ RETRY', 'ss-primary ss-big', () => ui.handlers.onRetry(), btns).dataset.primary = '1';
  }
  const g = ui.btn('🔧 GARAGE', 'ss-ice', () => ui.openGarage('quit'), btns);
  const m = ui.btn('🏠 MAIN MENU', 'ss-ice', () => ui.handlers.onQuitToMenu(), btns);
  if (!btns.querySelector('[data-primary]')) (win ? m : g).dataset.primary = '1';
}

/** After a wreck: the cause of death (whatever landed the last hit), an insurance claim and a Road Crew tip. */
function renderWreck(p: HTMLElement, sum: RunSummary): void {
  const w = sum.wreck;
  if (!w || sum.survival?.endedEarly) return;
  const box = el('div', 'ss-wreck', undefined, p);
  const cause = el('div', 'ss-wreck-cause', undefined, box);
  el('b', '', 'CAUSE OF DEATH ', cause);
  el('span', '', w.cause, cause);
  el('div', 'ss-wreck-claim', w.claim, box);
  el('div', 'ss-wreck-tip', `💡 Tip: ${w.tip}`, box);
}

/** A first arena clear on the staged roster (ui/unlocks.ts): the plow it opens, with a DRIVE IT button, and the modes
 *  it opens on the menu. A first clear happens once per save, so this shows once (again after RESET SAVE). Old saves
 *  with every plow already open (rosterOpen) see nothing. */
function unlockReveal(ui: ResultDeps, arena: number): void {
  const prog = ui.ctx.progression;
  if (arena < 0 || prog.data.rosterOpen) return;
  const p = ui.resultPanel;
  const kind = PLOW_ORDER.find((k) => plowArena(k) === arena);
  if (kind) {
    const def = PLOWS[kind];
    const box = el('div', 'ss-unlock ss-unlock-plow', undefined, p);
    el('span', 'ss-unlock-plow-icon', def.icon, box);
    const txt = el('span', 'ss-unlock-plow-txt', undefined, box);
    el('span', 'ss-unlock-plow-h', 'NEW PLOW UNLOCKED', txt);
    el('b', '', def.name, txt);
    el('span', 'ss-unlock-plow-tag', def.tagline, txt);
    const drive = ui.btn(prog.data.plow === kind ? '✓ DRIVING' : 'DRIVE IT ▶', 'ss-ice ss-unlock-drive', () => {
      prog.setPlow(kind);
      ui.ctx.stats = prog.computeStats();
      ui.ctx.plow.applyStats(ui.ctx.stats);
      drive.textContent = '✓ DRIVING';
    }, box, 'buy');
  }
  const modes = arena === 0 ? 'Brawl · Survival · Daily · Paint Shop' : arena === 1 ? 'Online Duel' : '';
  if (modes) {
    const u = el('div', 'ss-unlock ss-unlock-modes', undefined, p);
    el('span', '', '🔓 New on the menu: ', u);
    el('b', '', modes, u);
  }
}
