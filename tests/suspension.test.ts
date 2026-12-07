import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import {
  MAX_FRAME,
  SUSPENSION,
  Suspension,
  type SuspensionTune,
  contactDy,
  groundClamp,
  scaledTune,
  softCap,
  suspensionTune,
  wheelLift,
} from '../src/entities/plow/suspension';

const KINDS = ['classic', 'volt', 'brute', 'isotope', 'arsenal', 'revenant'] as const;

/** Run `frames` steps of dt with constant inputs; returns the largest |pitch|, |roll|, |heave| of the output pose. */
function run(s: Suspension, t: SuspensionTune, frames: number, dt: number, aLong = 0, aLat = 0, aVert = 0, air = false) {
  let mp = 0;
  let mr = 0;
  let mh = 0;
  for (let i = 0; i < frames; i++) {
    s.step(t, dt, aLong, aLat, aVert, air);
    mp = Math.max(mp, Math.abs(s.outPitch(t)));
    mr = Math.max(mr, Math.abs(s.outRoll(t)));
    mh = Math.max(mh, Math.abs(s.outHeave(t)));
  }
  return { mp, mr, mh };
}

const finite = (s: Suspension) =>
  [s.heave, s.heaveV, s.pitch, s.pitchV, s.roll, s.rollV, s.aLong, s.aLat, s.aVert, s.air].every(Number.isFinite);

describe('suspension table', () => {
  it('has a slightly under-damped tuning for every plow', () => {
    for (const k of KINDS) {
      const t = SUSPENSION[k];
      expect(t, k).toBeTruthy();
      for (const z of [t.heaveZeta, t.tiltZeta]) {
        expect(z, k).toBeGreaterThan(0.2);
        expect(z, k).toBeLessThan(1); // overshoots (once) and settles
      }
      expect(t.heaveHz).toBeGreaterThan(0.5);
      expect(t.tiltHz).toBeGreaterThan(0.5);
      // Never seasick: angles stay small.
      expect(t.maxPitch).toBeLessThanOrEqual(0.2);
      expect(t.maxRoll).toBeLessThanOrEqual(0.2);
      expect(t.travel).toBeGreaterThan(0);
      expect(t.front).toBeGreaterThan(0);
      expect(t.rear).toBeLessThan(0);
    }
  });

  it('gives each plow its character', () => {
    const S = SUSPENSION;
    // BRUTUS heavy and slow, VOLT-9 twitchy, ARSENAL stiff, ISOTOPE soft, PHANTOM floaty (and hovering).
    expect(S.brute.heaveHz).toBeLessThan(S.classic.heaveHz);
    expect(S.brute.land).toBeGreaterThan(S.classic.land);
    expect(S.volt.heaveHz).toBeGreaterThan(S.classic.heaveHz);
    expect(S.arsenal.heaveHz).toBeGreaterThanOrEqual(S.volt.heaveHz);
    expect(S.arsenal.maxPitch).toBeLessThan(S.classic.maxPitch);
    expect(S.isotope.squat).toBeGreaterThan(S.classic.squat);
    expect(S.revenant.heaveHz).toBeLessThan(S.brute.heaveHz);
    expect(S.revenant.hover).toBeGreaterThan(0);
    expect(S.revenant.roll).toBeLessThan(0); // banks into turns
    expect(suspensionTune('nope')).toBe(S.classic);
    expect(suspensionTune(undefined)).toBe(S.classic);
  });

  it('scales a tuning onto another body', () => {
    const t = scaledTune(SUSPENSION.revenant, 0.5, 0.8, -0.7, 0.5);
    expect(t.hw).toBe(0.5);
    expect(t.front).toBe(0.8);
    expect(t.rear).toBe(-0.7);
    expect(t.hover).toBeUndefined();
    expect(t.travel).toBeCloseTo(SUSPENSION.revenant.travel * 0.5);
    expect(t.maxSink).toBeCloseTo(SUSPENSION.revenant.maxSink * 0.5);
    expect(t.heaveHz).toBe(SUSPENSION.revenant.heaveHz);
    expect(t.maxPitch).toBe(SUSPENSION.revenant.maxPitch);
  });
});

describe('spring stability', () => {
  it('stays finite and bounded at any frame rate, hitches included', () => {
    for (const k of KINDS) {
      const t = SUSPENSION[k];
      for (const dt of [1 / 240, 1 / 60, 1 / 20, 0.25, 3]) {
        const s = new Suspension();
        s.land(t, 25);
        s.shove(t, 40, -40);
        s.kick(t, 1.5);
        const m = run(s, t, 200, dt, 120, -120, 300);
        expect(finite(s), `${k} dt ${dt}`).toBe(true);
        expect(m.mp).toBeLessThan(t.maxPitch + 1e-9);
        expect(m.mr).toBeLessThan(t.maxRoll + 1e-9);
        // The state itself stays near its caps (bump stops at 1.4x).
        expect(Math.abs(s.pitch)).toBeLessThanOrEqual(1.4 * t.maxPitch + 1e-9);
        expect(Math.abs(s.roll)).toBeLessThanOrEqual(1.4 * t.maxRoll + 1e-9);
      }
    }
  });

  it('ignores garbage input', () => {
    const t = SUSPENSION.classic;
    const s = new Suspension();
    s.step(t, 1 / 60, Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY, false);
    s.step(t, Number.NaN, 1, 1, 1, false);
    s.step(t, -1, 1, 1, 1, false);
    s.step(t, 0, 1, 1, 1, false);
    expect(finite(s)).toBe(true);
  });

  it('integrates the same motion at 30, 60 and 144 fps', () => {
    const t = SUSPENSION.classic;
    const at = (fps: number) => {
      const s = new Suspension();
      s.land(t, 10);
      for (let i = 0; i < fps * 0.5; i++) s.step(t, 1 / fps, 0, 0, 0, false);
      return s.heave;
    };
    expect(at(30)).toBeCloseTo(at(60), 2);
    expect(at(144)).toBeCloseTo(at(60), 2);
  });

  it('caps a long frame to MAX_FRAME', () => {
    const t = SUSPENSION.classic;
    const a = new Suspension();
    const b = new Suspension();
    a.land(t, 10);
    b.land(t, 10);
    a.step(t, 5, 0, 0, 0, false);
    b.step(t, MAX_FRAME, 0, 0, 0, false);
    expect(a.heave).toBeCloseTo(b.heave, 9);
  });
});

describe('caps', () => {
  it('soft cap is identity below the knee, monotonic, and never reaches the cap', () => {
    expect(softCap(0.05, 0.15)).toBe(0.05);
    expect(softCap(-0.05, 0.15)).toBe(-0.05);
    let last = 0;
    for (let x = 0; x < 10; x += 0.01) {
      const y = softCap(x, 0.15);
      expect(y).toBeGreaterThanOrEqual(last);
      expect(y).toBeLessThanOrEqual(0.15); // (tanh rounds to 1 far out)
      expect(softCap(-x, 0.15)).toBeCloseTo(-y, 12);
      last = y;
    }
    expect(softCap(1, 0)).toBe(0);
  });

  it('a huge shove or kick throws the body to its cap, not past it', () => {
    for (const k of KINDS) {
      const t = SUSPENSION[k];
      const s = new Suspension();
      for (let i = 0; i < 10; i++) {
        s.shove(t, 1e4, 1e4);
        s.kick(t, 99);
        s.land(t, 1e3);
      }
      const m = run(s, t, 120, 1 / 60);
      expect(m.mp, k).toBeLessThan(t.maxPitch);
      expect(m.mr, k).toBeLessThan(t.maxRoll);
      expect(m.mh, k).toBeLessThan(Math.max(t.maxSink, t.maxRise));
    }
  });

  it('a steady hard turn and full throttle hold a moderate, steady lean', () => {
    const t = SUSPENSION.classic;
    const s = new Suspension();
    run(s, t, 240, 1 / 60, 0, 30);
    expect(s.outRoll(t)).toBeGreaterThan(0.05);
    expect(s.outRoll(t)).toBeLessThan(t.maxRoll);
    expect(Math.abs(s.rollV)).toBeLessThan(1e-3);
    const g = new Suspension();
    run(g, t, 240, 1 / 60, 25, 0);
    expect(g.outPitch(t)).toBeLessThan(-0.05); // squat: nose up
    const b = new Suspension();
    run(b, t, 240, 1 / 60, -25, 0);
    expect(b.outPitch(t)).toBeGreaterThan(0.05); // dive: nose down
  });

  it('scales kicks by the shake setting (0 = none)', () => {
    const t = SUSPENSION.volt;
    const s = new Suspension();
    s.land(t, 20, 0);
    s.shove(t, 10, 10, 0);
    s.kick(t, 1, 0);
    expect(s.heaveV).toBe(0);
    expect(s.pitchV).toBe(0);
    expect(s.rollV).toBe(0);
    const half = new Suspension();
    const full = new Suspension();
    half.kick(t, 1, 0.5);
    full.kick(t, 1, 1);
    expect(half.pitchV).toBeCloseTo(full.pitchV / 2);
  });
});

describe('no ground clipping', () => {
  /** The world height of body-space point (x, 0, z) through three.js itself (body group: y = h, rotation (p, 0, r)). */
  const body = new THREE.Object3D();
  const v = new THREE.Vector3();
  function threeDy(h: number, p: number, r: number, x: number, z: number) {
    body.position.set(0, h, 0);
    body.rotation.set(p, 0, r);
    body.updateMatrixWorld(true);
    return v.set(x, 0, z).applyMatrix4(body.matrixWorld).y;
  }

  it('contactDy matches three.js', () => {
    for (const [h, p, r, x, z] of [
      [0, 0.1, 0, 1, 2],
      [0.05, -0.15, 0.12, -0.95, 1.45],
      [-0.1, 0.17, -0.15, 0.95, -1.25],
      [0, 0, 0.2, 1.2, 0],
    ]) {
      expect(contactDy(h, p, r, x, z)).toBeCloseTo(threeDy(h, p, r, x, z), 9);
    }
  });

  it('after the clamp every wheel reaches the ground and every corner stays above it', () => {
    for (const k of KINDS) {
      const t = SUSPENSION[k];
      for (let i = 0; i < 4000; i++) {
        // Any pose the outputs can produce (and beyond: the soft caps never quite reach these).
        const h = -t.maxSink + Math.random() * (t.maxSink + t.maxRise);
        const p = (Math.random() * 2 - 1) * t.maxPitch;
        const r = (Math.random() * 2 - 1) * t.maxRoll;
        const lift = groundClamp(t, h, p, r);
        expect(lift).toBeGreaterThanOrEqual(0);
        const H = h + lift;
        for (let c = 0; c < 4; c++) {
          const x = c & 1 ? t.hw : -t.hw;
          const rearC = c >= 2;
          const z = rearC ? t.rear : t.front;
          const sink = rearC && t.rearSink !== undefined ? t.rearSink : t.travel;
          // The hull corner never sinks past the travel...
          expect(contactDy(H, p, r, x, z), k).toBeGreaterThanOrEqual(-sink - 1e-9);
          if (rearC && t.rearSink !== undefined) continue; // (ARSENAL's long tail: no wheel back there)
          // ...and the wheel there, tucked by wheelLift, sits on the ground (y >= 0) without leaving it.
          const wl = wheelLift(t, H, p, r, x, z);
          expect(wl).toBeLessThanOrEqual(t.travel + 1e-9);
          expect(wl).toBeGreaterThanOrEqual(-t.droop - 1e-9);
          const wheelBottom = contactDy(H, p, r, x, z) + wl;
          expect(wheelBottom, k).toBeGreaterThanOrEqual(-1e-9);
          if (contactDy(H, p, r, x, z) <= t.droop) expect(wheelBottom).toBeCloseTo(0, 9);
        }
      }
    }
  });

  it('a flat pose needs no lift and no tuck', () => {
    const t = SUSPENSION.brute;
    expect(groundClamp(t, 0, 0, 0)).toBe(0);
    expect(wheelLift(t, 0, 0, 0, t.hw, t.front)).toBeCloseTo(0, 12);
  });

  it('the bump stop kills downward speed', () => {
    const s = new Suspension();
    s.heave = -0.3;
    s.heaveV = -2;
    s.bump(0.1);
    expect(s.heave).toBeCloseTo(-0.2);
    expect(s.heaveV).toBe(0);
  });
});

describe('settling', () => {
  for (const k of KINDS) {
    it(`${k}: a landing compresses, rebounds once and settles within 2.5 s`, () => {
      const t = SUSPENSION[k];
      const s = new Suspension();
      s.land(t, 12);
      const hs: number[] = [];
      for (let i = 0; i < 150; i++) {
        s.step(t, 1 / 60, 0, 0, 0, false);
        hs.push(s.heave);
      }
      const min = Math.min(...hs);
      expect(min).toBeLessThan(k === 'arsenal' ? -0.025 : -0.04); // a hard compression (ARSENAL: stiff gyro)
      // It springs past rest (under-damped)...
      const after = hs.slice(hs.indexOf(min));
      expect(Math.max(...after)).toBeGreaterThan(0.002);
      // ...but less than the compression (no seasick bounce).
      expect(Math.max(...after)).toBeLessThan(-min * 0.6);
      expect(Math.abs(s.heave)).toBeLessThan(0.004);
      expect(Math.abs(s.pitch)).toBeLessThan(0.004);
    });

    it(`${k}: a shove and a kick settle within 2.5 s`, () => {
      const t = SUSPENSION[k];
      const s = new Suspension();
      s.shove(t, -9, 4);
      s.kick(t, 1.25);
      let peak = 0;
      for (let i = 0; i < 150; i++) {
        s.step(t, 1 / 60, 0, 0, 0, false);
        peak = Math.max(peak, Math.abs(s.outRoll(t)));
      }
      expect(peak).toBeGreaterThan(0.03);
      expect(Math.abs(s.roll)).toBeLessThan(0.004);
      expect(Math.abs(s.pitch)).toBeLessThan(0.004);
      expect(Math.abs(s.heave)).toBeLessThan(0.004);
    });
  }

  it('reset() rests and settled reports it', () => {
    const t = SUSPENSION.classic;
    const s = new Suspension();
    s.kick(t, 1);
    s.step(t, 1 / 60, 0, 0, 0, true);
    expect(s.settled).toBe(false);
    s.reset();
    expect(s.settled).toBe(true);
  });

  it('in the air the wheels hang and driving forces fade', () => {
    const t = SUSPENSION.classic;
    const s = new Suspension();
    run(s, t, 60, 1 / 60, 25, 25);
    run(s, t, 90, 1 / 60, 25, 25, 0, true);
    expect(s.air).toBeGreaterThan(0.95);
    expect(Math.abs(s.aLong)).toBeLessThan(0.1);
    expect(Math.abs(s.pitch)).toBeLessThan(0.01);
    expect(Math.abs(s.roll)).toBeLessThan(0.01);
  });

  it('PHANTOM hovers with a slow bob; the rest sit on their wheels', () => {
    const t = SUSPENSION.revenant;
    const s = new Suspension();
    const ys: number[] = [];
    for (let i = 0; i < 240; i++) {
      s.step(t, 1 / 60, 0, 0, 0, false);
      ys.push(s.hoverY(t));
    }
    expect(Math.min(...ys)).toBeGreaterThan(0.05);
    expect(Math.max(...ys) - Math.min(...ys)).toBeGreaterThan(0.03);
    expect(new Suspension().hoverY(SUSPENSION.classic)).toBe(0);
  });
});
