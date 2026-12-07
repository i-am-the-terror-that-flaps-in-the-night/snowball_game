import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Progression } from '../src/core/Progression';
import { COSMETICS, COSMETIC_BY_ID, COSMETIC_SLOTS, DEFAULT_COSMETICS, cosmeticsInSlot, type CosmeticSlot } from '../src/config/cosmetics';
import {
  buyCheck, buyCosmetic, cosmeticsState, equipCosmetic, equippedLook, isOwned, lockLabel, sanitizeCosmetics, unmetReqs,
} from '../src/meta/cosmetics';
import { FACTORY_PAINT, GOOGLY_EYES } from '../src/entities/plowModels';
import { PUPIL_REST_Y, stepPupil, type PupilState } from '../src/entities/plow/googly';

let store: Map<string, string>;

beforeEach(() => {
  store = new Map();
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => void store.set(k, String(v)),
    removeItem: (k: string) => void store.delete(k),
    clear: () => store.clear(),
  });
});
afterEach(() => vi.unstubAllGlobals());

function prog(coins: number): Progression {
  const p = new Progression();
  p.data.coins = coins;
  return p;
}

/** Grant `stars` campaign challenge stars and `ach` achievements. */
function grant(p: Progression, stars: number, ach: number): void {
  p.data.challenges = { z: Array.from({ length: stars }, (_, i) => `c${i}`) };
  p.data.achievements = Object.fromEntries(Array.from({ length: ach }, (_, i) => [`a${i}`, 1]));
}

const firstPaid = (slot: CosmeticSlot, gated = false) =>
  cosmeticsInSlot(slot).find((c) => c.price > 0 && !!c.req === gated)!;

describe('cosmetics catalog', () => {
  it('ids are unique', () => {
    expect(new Set(COSMETICS.map((c) => c.id)).size).toBe(COSMETICS.length);
    expect(COSMETIC_BY_ID.size).toBe(COSMETICS.length);
  });

  it('every slot has a free default plus paid items in the 150..2000 range', () => {
    for (const slot of COSMETIC_SLOTS) {
      const def = COSMETIC_BY_ID.get(DEFAULT_COSMETICS[slot])!;
      expect(def.slot).toBe(slot);
      expect(def.price).toBe(0);
      const paid = cosmeticsInSlot(slot).filter((c) => c.price > 0);
      expect(paid.length).toBeGreaterThanOrEqual(5);
      for (const c of paid) {
        expect(c.price).toBeGreaterThanOrEqual(150);
        expect(c.price).toBeLessThanOrEqual(2000);
      }
    }
  });

  it('gates stay reachable (15 stars exist, ~30 achievements)', () => {
    for (const c of COSMETICS) {
      expect(c.req?.stars ?? 0).toBeLessThanOrEqual(15);
      expect(c.req?.achievements ?? 0).toBeLessThanOrEqual(30);
    }
    expect(COSMETICS.some((c) => c.req?.stars)).toBe(true);
    expect(COSMETICS.some((c) => c.req?.achievements)).toBe(true);
  });
});

describe('buying and equipping', () => {
  it('a fresh save owns and wears only the free defaults', () => {
    const p = prog(0);
    expect(cosmeticsState(p).equipped).toEqual(DEFAULT_COSMETICS);
    for (const c of COSMETICS) expect(isOwned(p, c.id)).toBe(c.price === 0);
    const look = equippedLook(p);
    expect(look.paint.body).toBeNull();
    expect(look.decal.style).toBeNull();
    expect(look.trail.style).toBeNull();
    expect(look.blade.style).toBeNull();
    expect(look.horn.sound).toBeNull();
    expect(look.kill.style).toBeNull();
  });

  it('buy deducts the price, adds the item, equips it and saves', () => {
    const item = firstPaid('paint');
    const p = prog(item.price + 10);
    const seen = vi.fn();
    p.onChange(seen);
    expect(buyCosmetic(p, item.id)).toBe(true);
    expect(p.coins).toBe(10);
    expect(isOwned(p, item.id)).toBe(true);
    expect(cosmeticsState(p).equipped.paint).toBe(item.id);
    expect(seen).toHaveBeenCalledTimes(1);
    expect(new Progression().data.cosmetics?.owned).toContain(item.id); // persisted
    // Owned items can't be bought twice.
    expect(buyCheck(p, item.id)).toBe('owned');
    expect(buyCosmetic(p, item.id)).toBe(false);
    expect(p.coins).toBe(10);
  });

  it('buy fails when poor', () => {
    const item = firstPaid('trail');
    const p = prog(item.price - 1);
    expect(buyCheck(p, item.id)).toBe('poor');
    expect(buyCosmetic(p, item.id)).toBe(false);
    expect(p.coins).toBe(item.price - 1);
    expect(isOwned(p, item.id)).toBe(false);
  });

  it('buy fails while locked, even with coins, and works once the gate is met', () => {
    const item = firstPaid('paint', true);
    const p = prog(100000);
    expect(unmetReqs(p, item).length).toBeGreaterThan(0);
    expect(lockLabel(p, item)).toMatch(/0\//);
    expect(buyCheck(p, item.id)).toBe('locked');
    expect(buyCosmetic(p, item.id)).toBe(false);
    expect(p.coins).toBe(100000);
    grant(p, 15, 30);
    expect(lockLabel(p, item)).toBeNull();
    expect(buyCosmetic(p, item.id)).toBe(true);
    expect(p.coins).toBe(100000 - item.price);
  });

  it('every gated item is locked until its own requirement', () => {
    // (PROTOCOL C exclusives have their own gate: tests/protocolRewards.test.ts)
    for (const c of COSMETICS.filter((x) => x.req && !x.req.protocol)) {
      const p = prog(100000);
      grant(p, (c.req!.stars ?? 0) - (c.req!.stars ? 1 : 0), (c.req!.achievements ?? 0) - (c.req!.achievements ? 1 : 0));
      expect(buyCheck(p, c.id)).toBe('locked');
      grant(p, c.req!.stars ?? 0, c.req!.achievements ?? 0);
      expect(buyCheck(p, c.id)).toBe('ok');
    }
  });

  it('equip requires ownership; defaults are always equippable', () => {
    const item = firstPaid('decal');
    const p = prog(100000);
    expect(equipCosmetic(p, item.id)).toBe(false);
    expect(cosmeticsState(p).equipped.decal).toBe(DEFAULT_COSMETICS.decal);
    expect(buyCosmetic(p, item.id)).toBe(true);
    expect(equipCosmetic(p, DEFAULT_COSMETICS.decal)).toBe(true);
    expect(cosmeticsState(p).equipped.decal).toBe(DEFAULT_COSMETICS.decal);
    expect(equipCosmetic(p, item.id)).toBe(true);
    expect(cosmeticsState(p).equipped.decal).toBe(item.id);
    expect(equipCosmetic(p, 'nope')).toBe(false);
  });

  it('slots are independent', () => {
    const p = prog(100000);
    const paint = firstPaid('paint');
    const trail = firstPaid('trail');
    buyCosmetic(p, paint.id);
    buyCosmetic(p, trail.id);
    expect(cosmeticsState(p).equipped).toEqual({ ...DEFAULT_COSMETICS, paint: paint.id, trail: trail.id });
    const blade = firstPaid('blade');
    const horn = firstPaid('horn');
    const kill = firstPaid('kill');
    for (const c of [blade, horn, kill]) expect(buyCosmetic(p, c.id)).toBe(true);
    expect(cosmeticsState(p).equipped).toEqual({ paint: paint.id, decal: DEFAULT_COSMETICS.decal, trail: trail.id, blade: blade.id, horn: horn.id, kill: kill.id });
    const look = equippedLook(p);
    expect(look.blade.id).toBe(blade.id);
    expect(look.horn.sound).toBe((horn as { sound: string }).sound);
    expect(look.kill.id).toBe(kill.id);
  });
});

describe('sanitizing saves', () => {
  it('garbage falls back to defaults', () => {
    for (const raw of [undefined, null, 42, 'x', [], { owned: 'x', equipped: 7 }, { owned: [1, null, {}], equipped: [] }]) {
      expect(sanitizeCosmetics(raw)).toEqual({ owned: [], equipped: { ...DEFAULT_COSMETICS } });
    }
  });

  it('drops unknown ids, duplicates, free defaults and unowned / wrong-slot equips', () => {
    const paint = firstPaid('paint');
    const decal = firstPaid('decal');
    const trail = firstPaid('trail');
    const s = sanitizeCosmetics({
      owned: [paint.id, paint.id, 'ghost_item', DEFAULT_COSMETICS.paint, decal.id],
      equipped: { paint: paint.id, decal: trail.id, trail: trail.id, extra: paint.id },
    });
    expect(s.owned).toEqual([paint.id, decal.id]);
    // decal slot held a trail id; trail isn't owned -> both fall back.
    expect(s.equipped).toEqual({ ...DEFAULT_COSMETICS, paint: paint.id });
  });

  it('an old save without the blade / horn / kill slots loads with their defaults', () => {
    const paint = firstPaid('paint');
    const trail = firstPaid('trail');
    const s = sanitizeCosmetics({ owned: [paint.id, trail.id], equipped: { paint: paint.id, decal: DEFAULT_COSMETICS.decal, trail: trail.id } });
    expect(s.equipped).toEqual({ ...DEFAULT_COSMETICS, paint: paint.id, trail: trail.id });
    const p = prog(0);
    p.data.cosmetics = { owned: [paint.id], equipped: { paint: paint.id } } as never;
    const look = equippedLook(p);
    expect(look.paint.id).toBe(paint.id);
    expect(look.blade.id).toBe(DEFAULT_COSMETICS.blade);
    expect(look.horn.id).toBe(DEFAULT_COSMETICS.horn);
    expect(look.kill.id).toBe(DEFAULT_COSMETICS.kill);
  });

  it('a wrong-slot id in a new slot falls back', () => {
    const blade = firstPaid('blade');
    const s = sanitizeCosmetics({ owned: [blade.id], equipped: { horn: blade.id, kill: blade.id, blade: blade.id } });
    expect(s.equipped).toEqual({ ...DEFAULT_COSMETICS, blade: blade.id });
  });

  it('a tampered import never equips unowned items or breaks the save', () => {
    const p = prog(0);
    const gold = COSMETICS.find((c) => c.slot === 'paint' && c.req)!;
    const res = p.importSave(JSON.stringify({ ...p.data, cosmetics: { owned: ['x'.repeat(100), 'zzz'], equipped: { paint: gold.id, decal: 5 } } }));
    expect(res.ok).toBe(true);
    expect(cosmeticsState(p).equipped).toEqual(DEFAULT_COSMETICS);
    expect(equippedLook(p).paint.id).toBe(DEFAULT_COSMETICS.paint);
  });

  it('a clean import round-trips the collection', () => {
    const p = prog(100000);
    const decal = firstPaid('decal');
    buyCosmetic(p, decal.id);
    const code = p.exportSave();
    const q = prog(0);
    expect(q.importSave(code).ok).toBe(true);
    expect(isOwned(q, decal.id)).toBe(true);
    expect(cosmeticsState(q).equipped.decal).toBe(decal.id);
  });
});

describe('joke cosmetics', () => {
  it('are in the catalog, in their slots, cheapest first like the rest of the shop', () => {
    const want: [string, CosmeticSlot, string][] = [
      ['decal_googly', 'decal', 'googly'], ['decal_student', 'decal', 'student'],
      ['horn_duck', 'horn', 'hornDuck'], ['horn_kazoo', 'horn', 'hornKazoo'],
      ['kill_trombone', 'kill', 'trombone'], ['kill_participation', 'kill', 'participation'],
    ];
    for (const [id, slot, kind] of want) {
      const c = COSMETIC_BY_ID.get(id)!;
      expect(c.slot).toBe(slot);
      expect('style' in c ? c.style : (c as { sound: string }).sound).toBe(kind);
    }
    for (const slot of COSMETIC_SLOTS) {
      const prices = cosmeticsInSlot(slot).map((c) => c.price);
      expect(prices).toEqual([...prices].sort((a, b) => a - b));
    }
  });

  it('googly eyes have a mount on every plow', () => {
    for (const kind of Object.keys(FACTORY_PAINT) as (keyof typeof FACTORY_PAINT)[]) {
      const m = GOOGLY_EYES[kind];
      expect(m.r).toBeGreaterThan(0.1);
      expect(m.sep).toBeGreaterThanOrEqual(m.r); // the two eyes don't overlap
    }
  });

  it('googly pupils never leave the eye and settle back to the bottom', () => {
    const s: PupilState = { x: 0, y: PUPIL_REST_Y, vx: 0, vy: 0, k: 50, c: 3.1 };
    for (let i = 0; i < 600; i++) {
      stepPupil(s, 1 / 120, Math.sin(i * 0.3) * 400, Math.cos(i * 0.17) * 400);
      expect(Math.hypot(s.x, s.y)).toBeLessThanOrEqual(1 + 1e-9);
    }
    s.vx += 40;
    for (let i = 0; i < 1200; i++) stepPupil(s, 1 / 120, 0, 0);
    expect(Math.abs(s.x)).toBeLessThan(0.01);
    expect(s.y).toBeCloseTo(PUPIL_REST_Y, 2);
  });
});
