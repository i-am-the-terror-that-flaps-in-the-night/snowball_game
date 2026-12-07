import * as THREE from 'three';
import type { GameContext } from '../core/types';
import type { KillDef } from '../config/cosmetics';
import type { Lightning } from './Lightning';

/* Paint Shop kill effects: an extra burst on top of the normal wreck when the player wrecks a bot or rival.
 * Built only from the pooled Fx particles / rings / float text and the Combat lightning pool, so a kill never
 * creates meshes. */

/* Constant FX options for per-frame / per-hit paths (hoisted so they are not rebuilt per call; never mutated). */
const EMIT_KILL_FX_BURST = { color: 0xffffff, count: 8, speed: 4, size: 0.12, gravity: 0, life: 0.5 };
const EMIT_KILL_FX_BURST_2 = { color: 0x9fe8ff, count: 26, speed: 10, size: 0.14, gravity: 10, life: 0.5 };
/** Sad Trombone: slow grey bits that sag off the wreck (low speed, light gravity, long life). */
const TROMBONE_DROOP = { color: 0x8a9099, count: 2, speed: 0.5, size: 0.2, gravity: 1.3, life: 2.2 };
/** At most one sad trombone per this many ms (the visual still plays on every kill). */
const TROMBONE_GAP_MS = 1200;
let lastTrombone = -Infinity;

const _p = new THREE.Vector3();
const _q = new THREE.Vector3();
const pick = (c: number[]) => c[(Math.random() * c.length) | 0];

/** `preview` (Paint Shop): the Combat lightning pool only animates in a run, so bolts become particle columns. */
export function emitKillFx(ctx: GameContext, kill: KillDef, at: THREE.Vector3, preview = false): void {
  const fx = ctx.fx;
  const c = kill.colors;
  _p.set(at.x, at.y + 1.4, at.z);
  switch (kill.style) {
    case 'confetti':
      for (const col of c) fx.burst(_p, { color: col, count: 9, speed: 9, size: 0.15, gravity: 7, life: 1.8 });
      fx.floatText(_p, 'WRECKED!', '#ffc531', 1);
      break;
    case 'snowflakes':
      for (const col of c) fx.burst(_p, { color: col, count: 12, speed: 5, size: 0.22, gravity: 1.2, life: 2.2 });
      _q.set(at.x, 0.05, at.z);
      fx.ring(_q, 4, 0xcff4ff);
      break;
    case 'coins':
      for (let i = 0; i < 3; i++) fx.burst(_p, { color: pick(c), count: 12, speed: 10, size: 0.2, gravity: 20, life: 1.3 });
      fx.burst(_p, EMIT_KILL_FX_BURST);
      fx.floatText(_p, '$$$', '#ffd23a', 1.1);
      ctx.audio.play('coin', { pitch: 1.3 });
      break;
    case 'pixel':
      for (const col of c) fx.burst(_p, { color: col, count: 8, speed: 7, size: 0.2, gravity: 0, life: 0.7 });
      fx.floatText(_p, 'K.O.', '#35ff6b', 1.2);
      break;
    case 'lightning': {
      const lightning = (ctx.combat as { lightning?: Lightning } | undefined)?.lightning;
      _q.set(at.x, at.y + 0.5, at.z);
      if (lightning && !preview) {
        for (let i = 0; i < 3; i++) {
          _p.set(at.x + (Math.random() - 0.5) * 3, at.y + 14, at.z + (Math.random() - 0.5) * 3);
          lightning.bolt(_p, _q, { life: 0.25, width: 0.16, jag: 0.6, color: pick(c) });
        }
      } else {
        for (let y = 0; y < 9; y += 0.6) {
          _p.set(at.x + (Math.random() - 0.5) * 0.5, at.y + y, at.z + (Math.random() - 0.5) * 0.5);
          fx.burst(_p, { color: pick(c), count: 2, speed: 0.6, size: 0.12, gravity: 0, life: 0.35 });
        }
      }
      _p.set(at.x, at.y + 1, at.z);
      fx.burst(_p, EMIT_KILL_FX_BURST_2);
      _q.y = 0.05;
      fx.ring(_q, 5, 0x9fe8ff);
      ctx.audio.play('zap', { volume: 0.8 });
      break;
    }
    case 'soul': {
      // The wreck's spirit rises, spirals up and darts into the player's plow (Fx.ghost animates it).
      _q.set(at.x, at.y + 0.2, at.z);
      if (fx.ghost) fx.ghost.soul(_q, ctx.plow ? ctx.plow.position : null);
      else for (const col of c) fx.burst(_p, { color: col, count: 8, speed: 2, size: 0.3, gravity: -4, life: 1.4 });
      _q.y = 0.05;
      fx.ring(_q, 3, 0xb04dff);
      ctx.audio.play('steal', { volume: 0.6, pitch: 0.7 });
      break;
    }
    case 'avalanche': {
      // A snowball rolls out of the wreck (away from the player), gathers the scrap, swells and implodes (fx/frostFx.ts).
      _q.set(at.x, at.y, at.z);
      const pl = ctx.plow?.position;
      let dx = pl ? at.x - pl.x : Math.random() - 0.5;
      let dz = pl ? at.z - pl.z : Math.random() - 0.5;
      if (Math.hypot(dx, dz) < 0.1) { dx = 0; dz = 1; }
      // Paint Shop sample: the wreck sits between the plow and the camera, so roll across the view instead.
      if (preview) { const t = dx; dx = dz; dz = -t; }
      if (fx.frost) fx.frost.avalanche(_q, dx, dz);
      else for (const col of c) fx.burst(_p, { color: col, count: 10, speed: 5, size: 0.25, gravity: 6, life: 1.2 });
      break;
    }
    case 'trombone': {
      // "womp womp": a muted-blue label, a few grey flakes drooping slowly off the wreck, and the sad trombone
      // (throttled: a multi-kill gets one trombone, not a brass section).
      fx.floatText(_p, 'womp womp', '#7f95b3', 1);
      for (let i = 0; i < 5; i++) {
        _q.set(at.x + (Math.random() - 0.5) * 1.6, at.y + 1.6 + Math.random() * 0.6, at.z + (Math.random() - 0.5) * 1.6);
        fx.burst(_q, TROMBONE_DROOP);
      }
      const now = performance.now();
      if (now - lastTrombone >= TROMBONE_GAP_MS) {
        lastTrombone = now;
        ctx.audio.play('sadTrombone', { volume: 0.6 });
      }
      break;
    }
    case 'participation':
      // A polite award: a small gold sparkle, the label and a golf clap.
      fx.floatText(_p, '🏅 YOU TRIED', '#ffd23a', 1);
      for (const col of c) fx.burst(_p, { color: col, count: 5, speed: 3, size: 0.1, gravity: 2, life: 0.55 });
      _q.set(at.x, 0.05, at.z);
      fx.ring(_q, 1.6, 0xffd23a);
      ctx.audio.play('politeClap', { volume: 0.7 });
      break;
    default:
      break;
  }
}
