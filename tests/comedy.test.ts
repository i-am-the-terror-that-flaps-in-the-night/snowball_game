import { describe, expect, it } from 'vitest';
import { BEAT_MAX_CHARS } from '../src/config/lore';
import {
  BOSS_VOICES, CLAIMS, DEATH_LINES, EMOTES, GEAR_QUIPS, HECKLES, LEAFLETS, OMEGA_SLIDES, TIPS, TWIN_ASSIST, TWIN_DIALOGS, TWIN_INTRO, TWIN_SNICKER,
} from '../src/config/comedy';
import { GEAR } from '../src/config/gear';
import { ENEMIES } from '../src/config/enemies';
import { wreckReport } from '../src/core/comedyDirector';

const CAMPAIGN_BOSSES = ['frostbyte', 'bulldoza', 'grinder', 'slush', 'sleet'] as const;

describe('comedy script', () => {
  it('every heckle fits a speech bubble', () => {
    const all: string[] = [];
    for (const book of Object.values(HECKLES)) for (const lines of Object.values(book!)) all.push(...lines!);
    for (const d of [...TWIN_DIALOGS, ...TWIN_INTRO]) all.push(...d.lines);
    all.push(...TWIN_ASSIST, ...TWIN_SNICKER);
    expect(all.length).toBeGreaterThan(150);
    for (const l of all) expect(l.length, l).toBeLessThanOrEqual(BEAT_MAX_CHARS);
    for (const l of all) expect(l.trim(), 'no empty lines').not.toBe('');
  });

  it('the campaign bosses react to everything that can happen in their fight', () => {
    for (const b of CAMPAIGN_BOSSES) {
      const book = HECKLES[b]!;
      expect(BOSS_VOICES[b], b).toBeTruthy();
      for (const cue of ['hit', 'hurt', 'stun', 'phase', 'low', 'gloat', 'death'] as const) expect(book[cue]?.length, `${b} ${cue}`).toBeGreaterThan(0);
    }
    // the solo bosses chat and introduce themselves; the twins argue instead
    for (const b of ['frostbyte', 'bulldoza', 'grinder'] as const) {
      expect(HECKLES[b]!.idle!.length).toBeGreaterThanOrEqual(6);
      expect(HECKLES[b]!.intro!.length).toBeGreaterThan(0);
      expect(HECKLES[b]!.miss!.length).toBeGreaterThan(0);
    }
    expect(TWIN_DIALOGS.length).toBeGreaterThanOrEqual(6);
    for (const d of TWIN_DIALOGS) expect(d.lines.length).toBeGreaterThanOrEqual(2);
  });

  it('emote pools are all non-empty and short', () => {
    for (const [k, pool] of Object.entries(EMOTES)) {
      expect(pool.length, k).toBeGreaterThan(0);
      for (const e of pool) expect(e.length, `${k}: ${e}`).toBeLessThanOrEqual(18);
    }
    expect(Object.keys(EMOTES).length).toBeGreaterThanOrEqual(25);
  });

  it('Ω has a slide deck per phase, with short bullets', () => {
    for (const k of ['p1', 'p2', 'p3'] as const) expect(OMEGA_SLIDES[k].length).toBeGreaterThanOrEqual(3);
    for (const deck of Object.values(OMEGA_SLIDES)) {
      for (const s of deck) {
        expect(s.title.length, s.title).toBeLessThanOrEqual(26);
        for (const b of s.bullets) expect(b.length, b).toBeLessThanOrEqual(24);
      }
    }
  });

  it('death lines exist for every campaign bot that can land a hit, and fall back with the name', () => {
    for (const t of Object.keys(ENEMIES)) {
      if (t === 'rival' || t === 'stormheart' || t === 'whiteout') continue;
      expect(DEATH_LINES[t as keyof typeof DEATH_LINES]?.length, t).toBeGreaterThan(0);
    }
    const r = wreckReport('grinder', 'THE GRINDER', () => 0);
    expect(r.cause).toBe(DEATH_LINES.grinder![0]);
    expect(CLAIMS).toContain(r.claim);
    expect(TIPS).toContain(r.tip);
    const any = wreckReport(null, 'a mystery', () => 0.99);
    expect(DEATH_LINES.any!.map((l) => l.replace('{name}', 'a mystery'))).toContain(any.cause);
    expect(wreckReport('lava', 'lava', () => 0).cause).toBe(DEATH_LINES.lava![0]);
  });

  it('leaflets, claims and tips are written; gear quips name real gear', () => {
    expect(LEAFLETS.length).toBeGreaterThanOrEqual(4);
    expect(CLAIMS.length).toBeGreaterThanOrEqual(5);
    expect(TIPS.length).toBeGreaterThanOrEqual(15);
    const ids = new Set(GEAR.map((g) => g.id));
    for (const id of Object.keys(GEAR_QUIPS)) expect(ids.has(id), id).toBe(true);
    for (const g of GEAR) expect(GEAR_QUIPS[g.id], `quip for ${g.id}`).toBeTruthy();
  });
});
