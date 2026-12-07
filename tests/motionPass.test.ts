import { describe, expect, it } from 'vitest';
import { WreckBody, WreckPool, WRECK_SUBSTEP, type WreckWorld } from '../src/fx/wreckBody';
import {
  HitReact, REDUCED_KICK, SPARK_COUNT, TIER_HEAVY, TIER_HIT, TIER_SMASH, TIER_STOP, TIER_TAP, TILT_MAX, TILT_MAX_BOSS,
  bodyKickScale, impactFrames, impactTier, reactStrength,
} from '../src/fx/hitReact';
import { ENEMIES } from '../src/config/enemies';

/* Motion & weight pass (docs/motion-pass.md parts 2-4): the cosmetic rigid body, the hit-reaction spring, the impact
 * tiers and the settings that scale them. */

const flat: WreckWorld = { ground: () => 0, minX: -30, maxX: 30, minZ: -30, maxZ: 30 };
const bumpy: WreckWorld = {
  ground: (x, z) => 1.2 * Math.sin(x * 0.35) * Math.cos(z * 0.28) + 0.25 * Math.sin(x * 1.7 + z),
  minX: -30, maxX: 30, minZ: -30, maxZ: 30,
};
const slope: WreckWorld = { ground: (x) => x * 0.3, minX: -30, maxX: 30, minZ: -30, maxZ: 30 };

/** A seeded RNG so the random launches are reproducible. */
function rng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

function scrapperBody(): WreckBody {
  const b = new WreckBody();
  b.setBox(0.8, 0.45, 0.9, 0.45);
  return b;
}

describe('cosmetic rigid body (tumbling wrecks)', () => {
  it('never ends a step under the ground (flat, bumpy and sloped terrain, random launches)', () => {
    const r = rng(7);
    for (const world of [flat, bumpy, slope]) {
      for (let k = 0; k < 40; k++) {
        const b = scrapperBody();
        const x = (r() - 0.5) * 40;
        const z = (r() - 0.5) * 40;
        b.start(x, world.ground(x, z, 99) + 1 + r() * 2, z, r() * 6, (r() - 0.5) * 24, 3 + r() * 10, (r() - 0.5) * 24, (r() - 0.5) * 20, (r() - 0.5) * 20, (r() - 0.5) * 20, 3);
        let worst = Infinity;
        for (let i = 0; i < 180; i++) {
          b.step(1 / 60, world);
          worst = Math.min(worst, b.clearance(world));
          expect(Number.isFinite(b.px + b.py + b.pz + b.qw)).toBe(true);
        }
        expect(worst).toBeGreaterThan(-1e-6);
      }
    }
  });

  it('settles: comes to rest on the ground and sleeps within ~2.5 s', () => {
    const r = rng(11);
    for (let k = 0; k < 20; k++) {
      const b = scrapperBody();
      b.start(0, 1.5, 0, r() * 6, (r() - 0.5) * 14, 6 + r() * 6, (r() - 0.5) * 14, (r() - 0.5) * 16, (r() - 0.5) * 16, (r() - 0.5) * 16, 9);
      for (let i = 0; i < 150; i++) b.step(1 / 60, flat);
      expect(b.sleeping).toBe(true);
      expect(Math.hypot(b.vx, b.vy, b.vz)).toBeLessThan(1e-9);
      // resting on a face or an edge: the lowest corner touches the ground
      expect(b.clearance(flat)).toBeLessThan(0.02);
      expect(b.clearance(flat)).toBeGreaterThan(-1e-6);
      // quaternion stays unit
      expect(Math.hypot(b.qx, b.qy, b.qz, b.qw)).toBeCloseTo(1, 6);
    }
  });

  it('a launch tumbles: the spin turns the body over before it lands', () => {
    const b = scrapperBody();
    b.start(0, 1, 0, 0, 8, 7, 0, 0, 0, -12, 3);
    let maxTilt = 0;
    for (let i = 0; i < 60; i++) {
      b.step(1 / 60, flat);
      // body up axis (rotated +Y) y component: 1 upright, < 0 upside down
      const upY = 1 - 2 * (b.qx * b.qx + b.qz * b.qz);
      maxTilt = Math.max(maxTilt, Math.acos(Math.max(-1, Math.min(1, upY))));
    }
    expect(maxTilt).toBeGreaterThan(Math.PI / 2);
    expect(b.px).toBeGreaterThan(3); // carried along the launch
  });

  it('bounces off the arena walls and never leaves them', () => {
    for (const [vx, vz] of [[30, 0], [-30, 0], [0, 30], [0, -30], [25, 25]]) {
      const b = scrapperBody();
      b.start(Math.sign(vx) * 25, 1.5, Math.sign(vz) * 25, 0.4, vx, 4, vz, 3, 0, -3, 3);
      let hitWall = false;
      const ext = { minX: 0, maxX: 0, minZ: 0, maxZ: 0 };
      for (let i = 0; i < 90; i++) {
        b.step(1 / 60, flat);
        if (b.wallHit) hitWall = true;
        b.extent(ext);
        expect(ext.maxX).toBeLessThanOrEqual(flat.maxX + 1e-6);
        expect(ext.minX).toBeGreaterThanOrEqual(flat.minX - 1e-6);
        expect(ext.maxZ).toBeLessThanOrEqual(flat.maxZ + 1e-6);
        expect(ext.minZ).toBeGreaterThanOrEqual(flat.minZ - 1e-6);
      }
      expect(hitWall).toBe(true);
      // it came back off the wall (velocity reversed at some point: now heading inward or stopped)
      if (vx) expect(Math.sign(b.vx) !== Math.sign(vx) || Math.abs(b.vx) < 0.5).toBe(true);
      if (vz) expect(Math.sign(b.vz) !== Math.sign(vz) || Math.abs(b.vz) < 0.5).toBe(true);
    }
  });

  it('reports contact impacts (for sparks / thuds) and is substep-independent of the frame rate', () => {
    const a = scrapperBody();
    const b = scrapperBody();
    a.start(0, 3, 0, 0, 2, 0, 0, 0, 0, 0, 5);
    b.start(0, 3, 0, 0, 2, 0, 0, 0, 0, 0, 5);
    let hit = 0;
    for (let i = 0; i < 60; i++) {
      a.step(1 / 60, flat);
      hit = Math.max(hit, a.impact);
    }
    for (let i = 0; i < 120; i++) b.step(1 / 120, flat);
    expect(hit).toBeGreaterThan(2);
    expect(a.px).toBeCloseTo(b.px, 3);
    expect(a.py).toBeCloseTo(b.py, 3);
    expect(WRECK_SUBSTEP).toBeLessThanOrEqual(1 / 60);
  });

  it('a hitch is clamped (no tunnelling through the ground on a long frame)', () => {
    const b = scrapperBody();
    b.start(0, 2, 0, 0, 0, -40, 0, 0, 0, 0, 5);
    b.step(2, flat);
    expect(b.clearance(flat)).toBeGreaterThan(-1e-6);
  });

  it('sinks into lava: the ground stops holding it, then it is done', () => {
    const b = scrapperBody();
    b.start(0, 0.5, 0, 0, 3, 0, 0, 0, 0, 0, 10);
    for (let i = 0; i < 20; i++) b.step(1 / 60, flat);
    b.sink();
    for (let i = 0; i < 120 && !b.done; i++) b.step(1 / 60, flat);
    expect(b.done).toBe(true);
    expect(b.py).toBeLessThan(0);
    expect(b.age).toBeLessThan(3);
  });

  it('is done at its burst time', () => {
    const b = scrapperBody();
    b.start(0, 1, 0, 0, 0, 0, 0, 0, 0, 0, 1.2);
    for (let i = 0; i < 71; i++) b.step(1 / 60, flat);
    expect(b.done).toBe(false);
    for (let i = 0; i < 2; i++) b.step(1 / 60, flat);
    expect(b.done).toBe(true);
  });
});

describe('wreck pool', () => {
  it('is built up front and caps live wrecks', () => {
    const pool = new WreckPool(12);
    expect(pool.bodies.length).toBe(12);
    const used = new Set<WreckBody>();
    for (let i = 0; i < 12; i++) {
      const b = pool.acquire(12);
      expect(b.active).toBe(false);
      b.start(0, 1, 0, 0, 0, 0, 0, 0, 0, 0, 2);
      used.add(b);
    }
    expect(used.size).toBe(12);
    expect(pool.live).toBe(12);
    // full: the next acquire hands back a live one (the caller finishes it early)
    expect(pool.acquire(12).active).toBe(true);
  });

  it('recycles the oldest first', () => {
    const pool = new WreckPool(12);
    const order: WreckBody[] = [];
    for (let i = 0; i < 6; i++) {
      const b = pool.acquire(6);
      b.start(0, 1, 0, 0, 0, 0, 0, 0, 0, 0, 2);
      order.push(b);
    }
    // LOW quality: 6 live; the 7th takes the oldest, the 8th the next oldest
    const a = pool.acquire(6);
    expect(a).toBe(order[0]);
    a.start(0, 1, 0, 0, 0, 0, 0, 0, 0, 0, 2);
    expect(pool.acquire(6)).toBe(order[1]);
    expect(pool.live).toBe(6);
  });

  it('a finished wreck frees its slot (no recycling while there is room)', () => {
    const pool = new WreckPool(4);
    const bs = [0, 1, 2, 3].map(() => {
      const b = pool.acquire(4);
      b.start(0, 1, 0, 0, 0, 0, 0, 0, 0, 0, 2);
      return b;
    });
    bs[2].active = false;
    expect(pool.acquire(4)).toBe(bs[2]);
    // the cap never exceeds the pool size
    for (const b of bs) b.active = true;
    expect(pool.acquire(99).active).toBe(true);
  });
});

describe('hit-reaction spring', () => {
  it('kicks the body away from the hit, overshoots once and settles', () => {
    const r = new HitReact().configure(0.6, 0.9, false);
    // pushed toward body +z: the top leans to +z (positive pitch)
    r.kick(0, 1, 1, TIER_HIT);
    let peak = 0;
    let undershoot = 0;
    for (let i = 0; i < 120; i++) {
      r.step(1 / 60);
      peak = Math.max(peak, r.pitch);
      undershoot = Math.min(undershoot, r.pitch);
    }
    expect(peak).toBeGreaterThan(0.12);
    expect(peak).toBeLessThanOrEqual(TILT_MAX * 1.25);
    expect(undershoot).toBeLessThan(0); // springs past rest
    expect(undershoot).toBeGreaterThan(-peak * 0.6); // ...but only once, damped
    expect(r.active).toBe(false);
    expect(r.pitch).toBe(0);
  });

  it('is stable for any frame time and any pile of hits', () => {
    const rand = rng(3);
    for (const dt of [1 / 240, 1 / 60, 1 / 30, 0.1, 0.5, 3]) {
      const r = new HitReact().configure(0.5 + rand() * 10, 1, rand() < 0.3);
      for (let i = 0; i < 400; i++) {
        if (i % 7 === 0) r.kick(rand() - 0.5, rand() - 0.5, rand() * 3, (rand() * 4) | 0);
        r.step(dt);
        for (const v of [r.pitch, r.roll, r.ox, r.oz, r.squash, r.jitterYaw]) {
          expect(Number.isFinite(v)).toBe(true);
          expect(Math.abs(v)).toBeLessThan(1);
        }
      }
      for (let i = 0; i < 600; i++) r.step(1 / 60);
      expect(r.active).toBe(false);
    }
  });

  it('heavier bots react less, and bosses less still (but visibly)', () => {
    const peakFor = (mass: number, boss: boolean, dmg: number) => {
      const r = new HitReact().configure(mass, 1, boss);
      r.kick(1, 0, reactStrength(dmg, mass), TIER_HIT);
      let p = 0;
      for (let i = 0; i < 90; i++) {
        r.step(1 / 60);
        p = Math.max(p, Math.abs(r.roll));
      }
      return p;
    };
    expect(peakFor(ENEMIES.scrapper.mass, false, 10)).toBeGreaterThan(peakFor(ENEMIES.brute.mass, false, 10));
    expect(peakFor(ENEMIES.brute.mass, false, 20)).toBeGreaterThan(peakFor(ENEMIES.chairman.mass, true, 20));
    const boss = peakFor(ENEMIES.bulldoza.mass, true, 200);
    const chairman = peakFor(ENEMIES.chairman.mass, true, 40);
    expect(boss).toBeLessThanOrEqual(TILT_MAX_BOSS * 1.25);
    expect(chairman).toBeGreaterThan(0.02);
  });

  it('heavy hits squash and stagger; light ones do not', () => {
    const light = new HitReact().configure(1, 1, false);
    light.kick(1, 0, 1, TIER_HIT);
    expect(light.squash).toBe(0);
    expect(light.shake).toBe(0);
    const heavy = new HitReact().configure(1, 1, false);
    heavy.kick(1, 0, 2, TIER_HEAVY);
    expect(heavy.squash).toBeGreaterThan(0.1);
    expect(heavy.shake).toBeGreaterThan(0);
    heavy.step(1 / 60);
    expect(Math.abs(heavy.jitterYaw) + Math.abs(heavy.jitterX)).toBeGreaterThan(0);
  });

  it('Reduce camera shake scales the body kicks', () => {
    expect(bodyKickScale({ reduceShake: false })).toBe(1);
    expect(bodyKickScale({ reduceShake: true })).toBe(REDUCED_KICK);
    const peak = (scale: number) => {
      const r = new HitReact().configure(1, 1, false);
      r.kick(0, 1, 1.5, TIER_SMASH, scale);
      const sq = r.squash;
      let p = 0;
      for (let i = 0; i < 60; i++) {
        r.step(1 / 60);
        p = Math.max(p, r.pitch);
      }
      return { p, sq };
    };
    const full = peak(1);
    const calm = peak(bodyKickScale({ reduceShake: true }));
    expect(calm.p).toBeCloseTo(full.p * REDUCED_KICK, 2);
    expect(calm.sq).toBeCloseTo(full.sq * REDUCED_KICK, 6);
  });
});

describe('impact tiers', () => {
  const scrapper = { maxHp: 30, mass: 0.6, isBoss: false };
  const brute = { maxHp: 90, mass: 3, isBoss: false };
  const boss = { maxHp: 650, mass: 6, isBoss: true };

  it('maps damage to tap / hit / heavy / smash', () => {
    expect(impactTier({ ...brute, damage: 2, kill: false })).toBe(TIER_TAP);
    expect(impactTier({ ...brute, damage: 10, kill: false })).toBe(TIER_HIT);
    expect(impactTier({ ...brute, damage: 30, kill: false })).toBe(TIER_HEAVY);
    expect(impactTier({ ...scrapper, damage: 12, kill: false })).toBe(TIER_HEAVY); // 40% of a scrapper
  });

  it('smash: boss hits, slams on big targets, kill shots, ult finishers', () => {
    expect(impactTier({ ...boss, damage: 30, kill: false })).toBe(TIER_HEAVY);
    expect(impactTier({ ...boss, damage: 50, kill: false })).toBe(TIER_SMASH);
    expect(impactTier({ ...brute, damage: 35, kill: false, source: 'slam' })).toBe(TIER_SMASH);
    expect(impactTier({ ...scrapper, damage: 35, kill: false, source: 'slam' })).toBe(TIER_HEAVY); // light target
    expect(impactTier({ ...scrapper, damage: 30, kill: true, source: 'slam' })).toBe(TIER_SMASH);
    expect(impactTier({ ...scrapper, damage: 3, kill: true, source: 'ram' })).toBeLessThan(TIER_HEAVY); // a chip finish is no smash
    expect(impactTier({ ...scrapper, damage: 5, kill: true, ult: true })).toBe(TIER_SMASH);
  });

  it('rapid fire stays light; deflected hits stay light', () => {
    expect(impactTier({ ...brute, damage: 6, kill: false, direct: true })).toBe(TIER_TAP);
    expect(impactTier({ ...scrapper, damage: 12, kill: false, direct: true })).toBe(TIER_HIT);
    expect(impactTier({ ...brute, damage: 9, kill: false, deflect: true })).toBe(TIER_TAP);
  });

  it('tiers rise with damage (monotonic)', () => {
    for (const t of [scrapper, brute, boss]) {
      let last = -1;
      for (let d = 0; d <= 200; d += 1) {
        const tier = impactTier({ ...t, damage: d, kill: false });
        expect(tier).toBeGreaterThanOrEqual(last);
        last = tier;
      }
    }
  });

  it('white frames on smashes only; Reduce flashing removes them', () => {
    expect(impactFrames(TIER_SMASH, { reduceFlash: false })).toBe(2);
    expect(impactFrames(TIER_HEAVY, { reduceFlash: false })).toBe(0);
    expect(impactFrames(TIER_SMASH, { reduceFlash: true })).toBe(0);
  });

  it('per-tier tables grow with the tier', () => {
    for (let t = 1; t < 4; t++) {
      expect(SPARK_COUNT[t]).toBeGreaterThan(SPARK_COUNT[t - 1]);
      expect(TIER_STOP[t]).toBeGreaterThanOrEqual(TIER_STOP[t - 1]);
    }
  });

  it('strength scales with damage / mass and is capped', () => {
    expect(reactStrength(0, 1)).toBe(0);
    expect(reactStrength(10, 0.6)).toBeGreaterThan(reactStrength(10, 3));
    expect(reactStrength(1e6, 1)).toBe(2.5);
  });
});
