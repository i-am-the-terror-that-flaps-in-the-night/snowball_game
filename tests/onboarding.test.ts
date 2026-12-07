import { describe, expect, it, vi, beforeEach } from 'vitest';
import { Progression } from '../src/core/Progression';
import { ZONES } from '../src/config/zones';
import { DAY_MOODS, NEUTRAL_GRADE, moodKey } from '../src/config/arenaLooks';

const store = new Map<string, string>();
beforeEach(() => {
  store.clear();
  vi.stubGlobal('localStorage', { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => store.set(k, v), removeItem: (k: string) => store.delete(k) });
});

describe('gradual Garage unlocks', () => {
  it('hides Gear until arena 1 is cleared and Focus until arena 2, unless already owned', async () => {
    const { garageUnlocks, freshGarage, announceOnce } = await import('../src/ui/unlocks');
    const p = new Progression();
    expect(garageUnlocks(p)).toEqual({ gear: false, focus: false });
    expect(freshGarage(p)).toBe(true);
    p.data.zones[ZONES[0].id] = { cleared: true, bestRound: 3 };
    expect(garageUnlocks(p)).toEqual({ gear: true, focus: false });
    p.data.zones[ZONES[1].id] = { cleared: true, bestRound: 4 };
    expect(garageUnlocks(p).focus).toBe(true);
    const q = new Progression();
    q.data.upgrades.focusWeapon = 1;
    expect(garageUnlocks(q).focus).toBe(true);
    expect(freshGarage(q)).toBe(false);
    expect(announceOnce('gear')).toBe(true);
    expect(announceOnce('gear')).toBe(false);
  });
});

describe('staged plow roster and modes', () => {
  const SAVE_KEY = 'snowplow-showdown-save-v2';

  it('a new save drives the Classic only; each cleared arena opens the next plow', async () => {
    const { PLOW_ORDER, plowUnlocked, plowLockText, modeUnlocks } = await import('../src/ui/unlocks');
    const p = new Progression();
    expect(PLOW_ORDER.filter((k) => plowUnlocked(p, k))).toEqual(['classic']);
    expect(plowLockText('brute')).toBe(`Clear ${ZONES[0].name}`);
    expect(modeUnlocks(p)).toEqual({ brawl: false, survival: false, duel: false, paint: false });
    for (let i = 0; i < PLOW_ORDER.length - 1; i++) {
      p.data.zones[ZONES[i].id] = { cleared: true, bestRound: 3 };
      expect(PLOW_ORDER.filter((k) => plowUnlocked(p, k))).toEqual(PLOW_ORDER.slice(0, i + 2));
      if (i === 0) expect(modeUnlocks(p)).toEqual({ brawl: true, survival: true, duel: false, paint: true });
      if (i === 1) expect(modeUnlocks(p).duel).toBe(true);
    }
  });

  it('never locks a plow already driven or upgraded', async () => {
    const { plowUnlocked } = await import('../src/ui/unlocks');
    const p = new Progression();
    p.data.plow = 'revenant';
    expect(plowUnlocked(p, 'revenant')).toBe(true);
    const brute = (await import('../src/config/upgrades')).UPGRADES.find((u) => u.plowOnly === 'brute')!;
    p.data.upgrades[brute.id] = 1;
    expect(plowUnlocked(p, 'brute')).toBe(true);
    expect(plowUnlocked(p, 'arsenal')).toBe(false);
  });

  it('an old save that had played keeps every plow and mode; an old empty save gets the staged roster', async () => {
    const { PLOW_ORDER, plowUnlocked, modeUnlocks } = await import('../src/ui/unlocks');
    const old = { version: 1, coins: 50, upgrades: {}, unlockedZones: 1, zones: {}, totalKills: 12, totalCoinsEarned: 80, muted: false, brawlMatches: 0, brawlWins: 0, brawlBestStreak: 0, brawlBestKills: 0, plow: 'classic' };
    store.set(SAVE_KEY, JSON.stringify(old));
    const p = new Progression();
    expect(p.data.rosterOpen).toBe(true);
    expect(PLOW_ORDER.every((k) => plowUnlocked(p, k))).toBe(true);
    expect(modeUnlocks(p).duel).toBe(true);
    // Saved again and reloaded: still open (the roster version is stamped, rosterOpen kept).
    p.save();
    expect(new Progression().data.rosterOpen).toBe(true);

    store.set(SAVE_KEY, JSON.stringify({ ...old, coins: 0, totalKills: 0, totalCoinsEarned: 0 }));
    const q = new Progression();
    expect(q.data.rosterOpen).toBeUndefined();
    expect(plowUnlocked(q, 'volt')).toBe(false);
    // A new save that later plays and reloads stays staged.
    q.data.totalKills = 40;
    q.save();
    expect(new Progression().data.rosterOpen).toBeUndefined();
  });

  it('every plow has a plain-words pitch and a line per key', async () => {
    const { PLOWS } = await import('../src/config/plows');
    for (const d of Object.values(PLOWS)) {
      expect(d.pitch.length, d.id).toBeGreaterThan(20);
      for (const k of ['space', 'e', 'f', 'ult'] as const) expect(d.kit[k].length, `${d.id} ${k}`).toBeGreaterThan(10);
    }
  });
});

describe('arena moods', () => {
  it('every day mood has a low sun, a positive grade and haze inside the fog range', () => {
    for (const [k, m] of Object.entries(DAY_MOODS)) {
      expect(m.sunElev, k).toBeGreaterThan(10);
      expect(m.sunElev, k).toBeLessThan(35);
      expect(m.fogNear, k).toBeLessThan(m.fogFar);
      expect(m.grade.contrast, k).toBeGreaterThanOrEqual(1);
      expect(m.grade.vignette, k).toBeLessThan(0.5);
    }
    expect(moodKey('glacier', 'lake')).toBe('glacier');
    expect(moodKey(null, 'omega')).toBe('omega');
    expect(NEUTRAL_GRADE.contrast).toBe(1);
  });
});
