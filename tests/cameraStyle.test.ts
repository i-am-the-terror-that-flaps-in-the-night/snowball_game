import { describe, expect, it } from 'vitest';
import {
  CAM_FX, STYLE, aberrFromKick, aberrFromPunch, aberrFromShake, aberrFromThump, approach, bankTarget, camFxActive, restCamFx, rushTarget,
} from '../src/fx/cameraStyle';

describe('camera style', () => {
  it('rush only builds near top speed and is full at it', () => {
    expect(rushTarget(0)).toBe(0);
    expect(rushTarget(0.5)).toBe(0);
    expect(rushTarget(STYLE.rushFrom)).toBe(0);
    expect(rushTarget(1)).toBe(1);
    expect(rushTarget(1.3)).toBe(1);
    expect(rushTarget(-1)).toBe(1); // reversing flat out counts too
    const mid = rushTarget((STYLE.rushFrom + STYLE.rushFull) / 2);
    expect(mid).toBeGreaterThan(0.3);
    expect(mid).toBeLessThan(0.7);
  });

  it('banks into the turn, scaled by speed and capped', () => {
    expect(bankTarget(0, 1)).toBe(0);
    expect(bankTarget(2, 0)).toBe(0);
    expect(bankTarget(1, 1)).toBeGreaterThan(0);
    expect(bankTarget(-1, 1)).toBeLessThan(0);
    expect(bankTarget(100, 1)).toBe(STYLE.bankMax);
    expect(bankTarget(-100, 1)).toBe(-STYLE.bankMax);
    expect(Math.abs(bankTarget(1, 0.5))).toBeLessThan(Math.abs(bankTarget(1, 1)));
  });

  it('colour split: big hits only, never above 1', () => {
    expect(aberrFromShake(0.2)).toBe(0);
    expect(aberrFromShake(0.8)).toBeGreaterThan(0);
    expect(aberrFromShake(50)).toBe(1);
    expect(aberrFromThump(5)).toBe(0);
    expect(aberrFromThump(15)).toBeGreaterThan(0);
    expect(aberrFromThump(500)).toBeLessThanOrEqual(0.8);
    expect(aberrFromPunch(10, 10)).toBeCloseTo(STYLE.aberrPunch);
    expect(aberrFromPunch(-20, 10)).toBeLessThanOrEqual(1);
    expect(aberrFromKick(0)).toBe(0);
    expect(aberrFromKick(-1)).toBe(0);
    expect(aberrFromKick(5)).toBe(1);
  });

  it('approach eases at separate in / out rates and lands exactly', () => {
    let v = 0;
    for (let i = 0; i < 600; i++) v = approach(v, 1, 5, 1, 1 / 60);
    expect(v).toBe(1);
    const up = approach(0, 1, 6, 1, 0.1);
    const down = 1 - approach(1, 0, 6, 1, 0.1);
    expect(up).toBeGreaterThan(down);
    expect(approach(0.5, 0.5, 1, 1, 0.1)).toBe(0.5);
  });

  it('rest clears every effect and nothing draws at rest', () => {
    CAM_FX.speed = 0.7;
    CAM_FX.letterbox = 1;
    CAM_FX.aberration = 1;
    CAM_FX.focusBlur = 1;
    CAM_FX.focusX = 0.2;
    expect(camFxActive()).toBe(true);
    restCamFx();
    expect(CAM_FX).toMatchObject({ speed: 0, letterbox: 0, aberration: 0, focusBlur: 0, focusX: 0.5, focusY: 0.5 });
    expect(camFxActive()).toBe(false);
  });
});
