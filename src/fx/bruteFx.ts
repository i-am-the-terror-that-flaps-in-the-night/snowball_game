import * as THREE from 'three';
import type { FxAPI } from '../core/types';
import { currentPreset, scaleCount } from '../core/settings';
import { standIns } from '../render/standIns';

/* BRUTUS ability visuals: heavy, brutal, earth-shattering. Rock, dust, sparks and molten seams instead of coloured
 * confetti. Everything is pooled and built once (BruteKit builds it lazily on first use, or at the load-time warm-up);
 * nothing is allocated per frame. Ground pieces are DRAPED: every vertex is laid on the deck / snow top under it, so
 * cracks and rims ride over snow banks and slopes instead of vanishing under them.
 *   - Seams: one ring buffer of ground quads, glowing cracks that split open white-hot, cool through orange and deep
 *     red to a dark gouge and fade (Ground Pound / EARTHQUAKE crack webs, the finisher's lane fissure, Saw scoring).
 *     The seam shader does all the timing (birth, open, heat, fade) from per-vertex data: no per-frame CPU work.
 *   - Rubble: instanced rock / earth / ice slabs that heave up out of the ground, tumble, bounce once, settle and
 *     sink away (lit, flat-shaded, so they read as solid chunks on white snow).
 *   - DustWaves: a thick billowing dust wall racing out to the REAL hit radius, with a dark gouged band and a hot
 *     orange rim line at its foot (the crisp edge players read the hit area from).
 *   - PunchWaves: the Wrecking Fist's directional air-punch: a dust shock ring facing down the punch, a flared blast
 *     cone and a hot flash at the contact point.
 *   - Flashes: the impact dome of a pound / quake (a hot hemisphere round a white core).
 *   - PoundMarker: the Ground Pound landing reticle (hit radius + a ring closing in on it while BRUTUS is airborne).
 *   - SawGlow: Saw Charge's spinning white-hot cutting arcs round each saw, a spark fountain and scored grooves.
 * Colours: every layer that must read on sunlit snow is normal-blended and saturated or dark; hot cores are bright
 * (> 1, toneMapped off) so the bloom path glows on them, and they still read as solid orange without bloom. */

/** Surface top (deck or snow) at (x, z) on the level of feet height `fromY`. */
export type Ground = (x: number, z: number, fromY: number) => number;

/* ------------------------------------------------------------------ tuning */

/** Seams: ring-buffer size (quads), lift above the surface (m: over the arenas' own ice / scorch decals, which sit
 *  0.05 m up), and the height step (m) where a crack stops (a deck edge: cracks never pour down a cliff). */
const SEAM_QUADS = 2600;
const SEAM_LIFT = 0.08;
const SEAM_CLIFF = 2.2;
/** Points in one crack polyline before it is flushed (long cracks continue seamlessly). */
const SEAM_MAXP = 64;
/** Rubble cap (slabs alive at once, all kits' casts share it), gravity, and the first bounce's restitution. */
const RUBBLE_MAX = 150;
const RUBBLE_G = 26;
const RUBBLE_BOUNCE = 0.3;
/** Seconds a settled slab rests before sinking, and how long the sink takes. */
const RUBBLE_REST = 0.7;
const RUBBLE_SINK = 0.55;
/** Dust walls: pool size, columns round the wall, and the outward flare of its crest. */
const DUST_N = 6;
const DUST_COLS = 72;
const DUST_FLARE = 0.16;
/** Linear dust colours (bottom of the wall, its crest). */
const DUST_LO = new THREE.Color().setRGB(0.16, 0.12, 0.09);
const DUST_HI = new THREE.Color().setRGB(0.5, 0.42, 0.33);
/** Hot rim / glow colours (linear, > 1 = blooms on HIGH; clamps to a saturated orange without bloom). */
const HOT_RIM = new THREE.Color().setRGB(2.2, 0.62, 0.08);
const HOT_CORE = new THREE.Color().setRGB(2.6, 1.7, 0.75);
const GOUGE = new THREE.Color().setRGB(0.05, 0.035, 0.025);
/** Punch waves pool size; flashes pool size. */
const PUNCH_N = 8;
const FLASH_N = 4;
/** Saw arcs: spin (rad/s) and the share of a turn each glowing smear trails over. */
const SAW_SPIN = 38;
const SAW_TRAIL = 0.72;
/** Saw spark fountain (sparks / s per saw at full heat) and scoring groove life (s). */
const SAW_SPARK_RATE = 45;
const SCORE_LIFE = 1.7;

/* ------------------------------------------------------------------ scratch */

const _m = new THREE.Matrix4();
const _p = new THREE.Vector3();
const _s = new THREE.Vector3();
const _qt = new THREE.Quaternion();
const _eu = new THREE.Euler();
const _v = new THREE.Vector3();
const _dir = new THREE.Vector3();
const ZERO = new THREE.Matrix4().makeScale(0, 0, 0);

/* Hoisted particle options (never mutated). */
const SLAB_DUST = { count: 2, color: 0x8a7a68, size: 0.5, grow: 2.2, life: 0.7, speed: 1.6, up: 0.6, rise: 0.25, drag: 3, spread: 0.3, opacity: 0.55, radial: true };
const SAW_SPARK_A = { color: 0xffa030, count: 3, speed: 13, spread: 0.5, size: 0.08, length: 0.06, gravity: 16, life: 0.38 };
const SAW_SPARK_B = { color: 0xfff0b0, count: 2, speed: 16, spread: 0.3, size: 0.06, length: 0.08, gravity: 12, life: 0.26 };
/** The hot bite where a blade meets the ground: a short-lived glow puff every frame of the cut. */
const SAW_BITE = { count: 1, color: 0xff8a20, additive: 1, size: 0.45, grow: 1.6, life: 0.12, speed: 0, up: 0, rise: 0, drag: 0, spread: 0.1, opacity: 0.9 };
const SAW_GRIT = { color: 0x4a4038, count: 1, speed: 6, size: 0.08, gravity: 20, life: 0.4 };

/* ------------------------------------------------------------------ helpers */

const vMat = (color: THREE.Color | number, opacity: number, additive = false) => {
  const m = new THREE.MeshBasicMaterial({
    vertexColors: true,
    transparent: true,
    opacity,
    depthWrite: false,
    toneMapped: false,
    side: THREE.DoubleSide,
    blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending,
  });
  if (typeof color === 'number') m.color.setHex(color);
  else m.color.copy(color);
  return m;
};

/** Value noise + fog chunks shared by the custom shaders. */
const NOISE = /* glsl */ `
float bHash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float bNoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(bHash(i), bHash(i + vec2(1.0, 0.0)), f.x), mix(bHash(i + vec2(0.0, 1.0)), bHash(i + vec2(1.0, 1.0)), f.x), f.y);
}`;

/** Cos / sin tables for rings of `seg` segments (closed: seg + 1 entries). */
const trig = new Map<number, { c: Float32Array; s: Float32Array }>();
function ringTrig(seg: number): { c: Float32Array; s: Float32Array } {
  let t = trig.get(seg);
  if (!t) {
    t = { c: new Float32Array(seg + 1), s: new Float32Array(seg + 1) };
    for (let i = 0; i <= seg; i++) {
      const a = (i / seg) * Math.PI * 2;
      t.c[i] = Math.cos(a);
      t.s[i] = Math.sin(a);
    }
    trig.set(seg, t);
  }
  return t;
}

/** A flat ring strip laid on the ground: rows at radial offsets (m) from the ring radius, each with its own alpha
 *  (soft edges). Vertex positions are rewritten (draped) whenever it moves or grows. */
class DrapedRing {
  readonly mesh: THREE.Mesh;
  private readonly pos: THREE.BufferAttribute;
  constructor(
    private readonly seg: number,
    private readonly rows: readonly number[],
    alphas: readonly number[],
    mat: THREE.Material,
  ) {
    const nv = (seg + 1) * rows.length;
    const g = new THREE.BufferGeometry();
    this.pos = new THREE.BufferAttribute(new Float32Array(nv * 3), 3);
    this.pos.setUsage(THREE.DynamicDrawUsage);
    const col = new Float32Array(nv * 4);
    for (let r = 0; r < rows.length; r++) for (let i = 0; i <= seg; i++) col.set([1, 1, 1, alphas[r]], (r * (seg + 1) + i) * 4);
    const idx: number[] = [];
    for (let r = 0; r < rows.length - 1; r++)
      for (let i = 0; i < seg; i++) {
        const a = r * (seg + 1) + i;
        const b = a + seg + 1;
        idx.push(a, b, a + 1, a + 1, b, b + 1);
      }
    g.setAttribute('position', this.pos);
    g.setAttribute('color', new THREE.BufferAttribute(col, 4));
    g.setIndex(idx);
    this.mesh = new THREE.Mesh(g, mat);
    this.mesh.frustumCulled = false;
    this.mesh.visible = false;
  }

  /** Lay the ring (radius `r` m) round (cx, cz) on the surface at the level of `fromY`. */
  set(cx: number, cz: number, fromY: number, r: number, ground: Ground, lift: number): void {
    const { c, s } = ringTrig(this.seg);
    const a = this.pos.array as Float32Array;
    const n = this.seg + 1;
    for (let i = 0; i <= this.seg; i++) {
      // One ground sample per spoke (rows are a few dm apart).
      const gx = cx + s[i] * r;
      const gz = cz + c[i] * r;
      const y = ground(gx, gz, fromY) + lift;
      for (let k = 0; k < this.rows.length; k++) {
        const rr = Math.max(0.01, r + this.rows[k]);
        const o = (k * n + i) * 3;
        a[o] = cx + s[i] * rr;
        a[o + 1] = y;
        a[o + 2] = cz + c[i] * rr;
      }
    }
    this.pos.needsUpdate = true;
  }
}

/* ------------------------------------------------------------------ SEAMS */

const SEAM_VERT = /* glsl */ `
attribute vec2 aPerp;
attribute vec4 aSeam; // side (-1 / 1), birth (s), life (s), heat (0..1)
uniform float uNow;
uniform float uClearAt;
varying vec4 vSeam;
#include <fog_pars_vertex>
void main() {
  float age = uNow - aSeam.y;
  // The crack splits open: a hairline at birth, full width ~0.12 s later.
  float open = smoothstep(0.0, 0.12, age);
  vec3 p = position + vec3(aPerp.x, 0.0, aPerp.y) * aSeam.x * (0.2 + 0.8 * open);
  // Seams born before the last clear() are dead.
  vSeam = vec4(aSeam.x, aSeam.y < uClearAt ? -1.0 : age, aSeam.z, aSeam.w);
  vec4 mvPosition = modelViewMatrix * vec4(p, 1.0);
  gl_Position = projectionMatrix * mvPosition;
  #include <fog_vertex>
}`;

const SEAM_FRAG = /* glsl */ `
varying vec4 vSeam;
#include <fog_pars_fragment>
void main() {
  float age = vSeam.y;
  float life = vSeam.z;
  if (age < 0.0 || age > life) discard;
  float k = age / life;
  float d = abs(vSeam.x);
  // Heat: white-hot flash as it splits, then cools over the first half of its life (molten -> orange -> deep red).
  float heat = vSeam.w * pow(clamp(1.0 - age / (life * 0.55), 0.0, 1.0), 1.5);
  float flash = vSeam.w * exp(-age * 12.0);
  float core = 1.0 - smoothstep(0.1, 0.48, d);
  float edge = 1.0 - smoothstep(0.5, 1.0, d);
  vec3 rock = vec3(0.022, 0.016, 0.012);
  // Saturated all the way up (a white-hot seam would vanish on white snow): deep red -> orange -> molten yellow.
  vec3 hot = mix(vec3(0.3, 0.012, 0.0), vec3(1.0, 0.16, 0.01), smoothstep(0.0, 0.45, heat));
  hot = mix(hot, vec3(1.0, 0.46, 0.07), smoothstep(0.55, 1.0, heat + flash));
  float glow = core * clamp(heat * 1.7 + flash, 0.0, 1.0);
  // Past 1 on the red channel only while hot: the bloom path glows on it, without bloom it clamps to orange.
  vec3 col = mix(rock, hot * (1.0 + 0.8 * (heat + flash)), glow);
  // Edge: a dark gouge shoulder either side of the glowing seam (reads on white snow); it thins as the seam cools.
  float shoulder = 0.6 + 0.3 * clamp(heat * 2.0, 0.0, 1.0);
  float a = max(edge * shoulder, glow) * (1.0 - smoothstep(0.55, 1.0, k));
  if (a < 0.004) discard;
  gl_FragColor = vec4(col, a);
  #include <colorspace_fragment>
  #include <fog_fragment>
}`;

/** Glowing ground seams in one ring buffer of quads (see the file comment). Build a seam with begin(), point()...,
 *  end(); crackWeb / laneFissure / groove compose them. */
export class Seams {
  readonly mesh: THREE.Mesh;
  private readonly mat: THREE.ShaderMaterial;
  private readonly aPos: THREE.BufferAttribute;
  private readonly aPerp: THREE.BufferAttribute;
  private readonly aSeam: THREE.BufferAttribute;
  private head = 0;
  private used = 0;
  private lo = Infinity;
  private hi = -1;
  private wrapped = false;
  /** Seam clock (s) and when the last live seam dies. */
  now = 0;
  private until = -1;
  // Polyline being built.
  private readonly px = new Float32Array(SEAM_MAXP);
  private readonly py = new Float32Array(SEAM_MAXP);
  private readonly pz = new Float32Array(SEAM_MAXP);
  private readonly pw = new Float32Array(SEAM_MAXP);
  private readonly pb = new Float32Array(SEAM_MAXP);
  private n = 0;
  private fromY = 0;
  private life = 1;
  private heat = 1;

  constructor(scene: THREE.Scene, private readonly ground: Ground) {
    const nv = SEAM_QUADS * 4;
    const g = new THREE.BufferGeometry();
    this.aPos = new THREE.BufferAttribute(new Float32Array(nv * 3), 3);
    this.aPerp = new THREE.BufferAttribute(new Float32Array(nv * 2), 2);
    this.aSeam = new THREE.BufferAttribute(new Float32Array(nv * 4), 4);
    for (const a of [this.aPos, this.aPerp, this.aSeam]) a.setUsage(THREE.DynamicDrawUsage);
    g.setAttribute('position', this.aPos);
    g.setAttribute('aPerp', this.aPerp);
    g.setAttribute('aSeam', this.aSeam);
    const idx = new Uint16Array(SEAM_QUADS * 6);
    for (let q = 0; q < SEAM_QUADS; q++) idx.set([q * 4, q * 4 + 2, q * 4 + 1, q * 4 + 1, q * 4 + 2, q * 4 + 3], q * 6);
    g.setIndex(new THREE.BufferAttribute(idx, 1));
    g.setDrawRange(0, 0);
    this.mat = new THREE.ShaderMaterial({
      uniforms: THREE.UniformsUtils.merge([THREE.UniformsLib.fog, { uNow: { value: 0 }, uClearAt: { value: -1 } }]),
      vertexShader: SEAM_VERT,
      fragmentShader: SEAM_FRAG,
      transparent: true,
      depthWrite: false,
      fog: true,
      side: THREE.DoubleSide,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -4,
    });
    this.mesh = new THREE.Mesh(g, this.mat);
    this.mesh.frustumCulled = false;
    // After the arenas' translucent ice decal (renderOrder 2), so a frozen pond never frosts the cracks over.
    this.mesh.renderOrder = 3;
    this.mesh.visible = false;
    scene.add(this.mesh);
  }

  /** Start a seam on the level of `fromY`: it lives `life` s and starts at `heat` (0 = a cold dark gouge). */
  begin(fromY: number, life: number, heat: number): void {
    this.n = 0;
    this.fromY = fromY;
    this.life = life;
    this.heat = heat;
  }

  /** Next point: half width `hw` m, born at seam time `birth` (it propagates point to point). */
  point(x: number, z: number, hw: number, birth: number): void {
    const y = this.ground(x, z, this.fromY);
    if (Math.abs(y - this.fromY) > SEAM_CLIFF) {
      this.end();
      return;
    }
    if (this.n >= SEAM_MAXP) this.flush(true);
    const i = this.n++;
    this.px[i] = x;
    this.py[i] = y + SEAM_LIFT;
    this.pz[i] = z;
    this.pw[i] = hw;
    this.pb[i] = birth;
  }

  end(): void {
    this.flush(false);
  }

  private flush(keepLast: boolean): void {
    const n = this.n;
    if (n >= 2) {
      const pos = this.aPos.array as Float32Array;
      const perp = this.aPerp.array as Float32Array;
      const seam = this.aSeam.array as Float32Array;
      for (let i = 0; i < n - 1; i++) {
        const q = this.head;
        this.head = (this.head + 1) % SEAM_QUADS;
        if (this.head === 0) this.wrapped = true;
        this.used = Math.max(this.used, q + 1);
        this.lo = Math.min(this.lo, q);
        this.hi = Math.max(this.hi, q);
        for (let e = 0; e < 2; e++) {
          const j = i + e;
          // Mitred tangent: average of the neighbouring segments.
          const a = Math.max(0, j - 1);
          const b = Math.min(n - 1, j + 1);
          let tx = this.px[b] - this.px[a];
          let tz = this.pz[b] - this.pz[a];
          const tl = Math.hypot(tx, tz) || 1;
          tx /= tl;
          tz /= tl;
          for (let side = 0; side < 2; side++) {
            const v = q * 4 + e * 2 + side;
            pos[v * 3] = this.px[j];
            pos[v * 3 + 1] = this.py[j];
            pos[v * 3 + 2] = this.pz[j];
            perp[v * 2] = -tz * this.pw[j];
            perp[v * 2 + 1] = tx * this.pw[j];
            seam[v * 4] = side ? 1 : -1;
            seam[v * 4 + 1] = this.pb[j];
            seam[v * 4 + 2] = this.life;
            seam[v * 4 + 3] = this.heat;
          }
        }
        this.until = Math.max(this.until, Math.max(this.pb[i], this.pb[i + 1]) + this.life);
      }
    }
    if (keepLast && n > 0) {
      this.px[0] = this.px[n - 1];
      this.py[0] = this.py[n - 1];
      this.pz[0] = this.pz[n - 1];
      this.pw[0] = this.pw[n - 1];
      this.pb[0] = this.pb[n - 1];
      this.n = 1;
    } else this.n = 0;
  }

  update(dt: number): void {
    this.now += dt;
    this.mat.uniforms.uNow.value = this.now;
    const live = this.now < this.until;
    this.mesh.visible = live;
    if (this.hi >= 0) {
      const lo = this.wrapped ? 0 : this.lo;
      const hi = this.wrapped ? SEAM_QUADS - 1 : this.hi;
      for (const a of [this.aPos, this.aPerp, this.aSeam]) {
        a.clearUpdateRanges();
        a.addUpdateRange(lo * 4 * a.itemSize, (hi - lo + 1) * 4 * a.itemSize);
        a.needsUpdate = true;
      }
      this.mesh.geometry.setDrawRange(0, this.used * 6);
      this.lo = Infinity;
      this.hi = -1;
      this.wrapped = false;
    }
  }

  clear(): void {
    this.until = -1;
    this.mat.uniforms.uClearAt.value = this.now + 1e-4;
    this.mesh.visible = false;
  }

  /* ---- composed seams ---- */

  private readonly mainA = new Float32Array(32);
  private readonly br = new Float32Array(48 * 5);

  /**
   * A radial crack web round (cx, cz): `mains` jagged cracks from r0 out to about r1, forking side branches, broken
   * concentric web arcs at the `web` radii (shares of r1) and, with `rim`, a jagged fissure ring right at r1 (the hit
   * edge). It propagates outward from r0 at `speed` m/s, starting at seam time `birth0`.
   */
  crackWeb(cx: number, cz: number, fromY: number, r0: number, r1: number, birth0: number, speed: number, o: CrackOpts): void {
    const mains = Math.min(32, o.mains);
    const base = Math.random() * Math.PI * 2;
    const step = o.step ?? 0.85;
    let nb = 0;
    this.begin(fromY, o.life, o.heat);
    for (let m = 0; m < mains; m++) {
      const a0 = base + ((m + (Math.random() - 0.5) * 0.55) / mains) * Math.PI * 2;
      this.mainA[m] = a0;
      let r = r0 * (0.75 + Math.random() * 0.5) + 0.05;
      let x = cx + Math.sin(a0) * r;
      let z = cz + Math.cos(a0) * r;
      const reach = r1 * (o.rim ? 0.9 + Math.random() * 0.1 : 0.78 + Math.random() * 0.22);
      const span = Math.max(0.5, reach - r);
      let dir = a0;
      this.begin(fromY, o.life, o.heat);
      this.point(x, z, o.hw, birth0 + Math.max(0, r - r0) / speed);
      let guard = 0;
      while (r < reach && guard++ < 60) {
        const radial = Math.atan2(x - cx, z - cz);
        dir += (Math.random() - 0.5) * 0.9;
        let off = dir - radial;
        off = Math.atan2(Math.sin(off), Math.cos(off));
        dir = radial + Math.max(-0.45, Math.min(0.45, off));
        const st = step * (0.7 + Math.random() * 0.6);
        x += Math.sin(dir) * st;
        z += Math.cos(dir) * st;
        r = Math.hypot(x - cx, z - cz);
        const u = Math.min(1, (r - r0) / span);
        const w = o.hw * (1 - 0.6 * u);
        const birth = birth0 + Math.max(0, r - r0) / speed;
        this.point(x, z, w, birth);
        if (nb < 48 && u > 0.12 && u < 0.85 && Math.random() < o.branch) {
          const k = nb++ * 5;
          this.br[k] = x;
          this.br[k + 1] = z;
          this.br[k + 2] = dir + (Math.random() < 0.5 ? -1 : 1) * (0.45 + Math.random() * 0.5);
          this.br[k + 3] = w * 0.65;
          this.br[k + 4] = birth;
        }
      }
      this.end();
    }
    // Side branches: short forks peeling off the mains.
    for (let b = 0; b < nb; b++) {
      const k = b * 5;
      let x = this.br[k];
      let z = this.br[k + 1];
      let dir = this.br[k + 2];
      const w = this.br[k + 3];
      const birth = this.br[k + 4];
      const len = (1 + Math.random() * 1.6) * (o.branchLen ?? 1);
      this.begin(fromY, o.life, o.heat * 0.85);
      this.point(x, z, w, birth);
      for (let d = 0; d < len; ) {
        const st = 0.45 + Math.random() * 0.35;
        d += st;
        dir += (Math.random() - 0.5) * 0.7;
        x += Math.sin(dir) * st;
        z += Math.cos(dir) * st;
        this.point(x, z, w * (1 - (0.7 * d) / len), birth + d / speed);
      }
      this.end();
    }
    // Web arcs between neighbouring mains.
    if (o.web)
      for (const share of o.web) {
        const rr = r1 * share;
        if (rr <= r0 + 0.5) continue;
        for (let m = 0; m < mains; m++) {
          if (Math.random() > 0.55) continue;
          const a0 = this.mainA[m];
          let a1 = this.mainA[(m + 1) % mains];
          if (a1 < a0) a1 += Math.PI * 2;
          const r = rr * (0.9 + Math.random() * 0.2);
          const segs = Math.max(2, Math.ceil(((a1 - a0) * r) / 0.75));
          const birth = birth0 + (r - r0) / speed + 0.04;
          this.begin(fromY, o.life, o.heat * 0.7);
          for (let s = 0; s <= segs; s++) {
            const a = a0 + ((a1 - a0) * s) / segs;
            const rj = r + (s > 0 && s < segs ? (Math.random() - 0.5) * 0.35 : 0);
            this.point(cx + Math.sin(a) * rj, cz + Math.cos(a) * rj, o.hw * 0.42, birth + s * 0.012);
          }
          this.end();
        }
      }
    // Rim fissure: a jagged, broken ring right at r1.
    if (o.rim) this.rimFissure(cx, cz, fromY, r1, birth0 + (r1 - r0) / speed, o.hw * o.rim, o.life, o.heat);
  }

  /** A jagged ring fissure at radius r (gaps here and there), born all round at `birth`. */
  rimFissure(cx: number, cz: number, fromY: number, r: number, birth: number, hw: number, life: number, heat: number): void {
    const segs = Math.max(24, Math.ceil((Math.PI * 2 * r) / 0.8));
    const a0 = Math.random() * Math.PI * 2;
    this.begin(fromY, life, heat);
    for (let s = 0; s <= segs; s++) {
      if (Math.random() < 0.08 && this.n > 3) {
        this.end();
        this.begin(fromY, life, heat);
        continue;
      }
      const a = a0 + (s / segs) * Math.PI * 2;
      const rj = r + (Math.random() - 0.5) * 0.3;
      this.point(cx + Math.sin(a) * rj, cz + Math.cos(a) * rj, hw * (0.75 + Math.random() * 0.5), birth + Math.random() * 0.03);
    }
    this.end();
  }

  /** A fissure tearing `len` m down a lane from (x0, z0) along (fx, fz), `halfW` m either side for its forks. */
  laneFissure(x0: number, z0: number, fx: number, fz: number, fromY: number, len: number, halfW: number, birth0: number, speed: number, hw: number, life: number): void {
    const sx = fz;
    const sz = -fx;
    let lat = 0;
    let nb = 0;
    this.begin(fromY, life, 1);
    for (let d = 0; d <= len; d += 0.5) {
      lat = Math.max(-0.45, Math.min(0.45, lat + (Math.random() - 0.5) * 0.5));
      const x = x0 + fx * d + sx * lat;
      const z = z0 + fz * d + sz * lat;
      const birth = birth0 + d / speed;
      this.point(x, z, hw * (1 - (0.55 * d) / len), birth);
      if (nb < 48 && d > 0.6 && Math.random() < 0.3) {
        const k = nb++ * 5;
        this.br[k] = x;
        this.br[k + 1] = z;
        this.br[k + 2] = Math.random() < 0.5 ? -1 : 1;
        this.br[k + 3] = d;
        this.br[k + 4] = birth;
      }
    }
    this.end();
    // Forks out to the lane's edges (the shockwave's width).
    for (let b = 0; b < nb; b++) {
      const k = b * 5;
      let x = this.br[k];
      let z = this.br[k + 1];
      const side = this.br[k + 2];
      const birth = this.br[k + 4];
      this.begin(fromY, life, 0.85);
      this.point(x, z, hw * 0.6, birth);
      const n = 2 + Math.floor(Math.random() * 2);
      for (let i = 1; i <= n; i++) {
        const out = (halfW * i) / n;
        x += fx * (0.25 + Math.random() * 0.35) + sx * side * (out / i);
        z += fz * (0.25 + Math.random() * 0.35) + sz * side * (out / i);
        this.point(x, z, hw * 0.6 * (1 - i / (n + 1)), birth + (i * 0.4) / speed);
      }
      this.end();
    }
  }

  /** One straight groove segment (Saw Charge scoring). */
  groove(x0: number, z0: number, x1: number, z1: number, fromY: number, hw: number, birth: number, life: number, heat: number): void {
    this.begin(fromY, life, heat);
    this.point(x0, z0, hw, birth);
    this.point(x1, z1, hw, birth + 0.01);
    this.end();
  }
}

export interface CrackOpts {
  mains: number;
  /** Half width (m) at the root of a main crack. */
  hw: number;
  life: number;
  heat: number;
  /** Chance per step to fork a branch. */
  branch: number;
  branchLen?: number;
  /** Mean step (m) between crack points. */
  step?: number;
  /** Web-arc radii as shares of r1. */
  web?: readonly number[];
  /** Rim fissure at r1, its half width as a share of hw (0 / absent = none). */
  rim?: number;
}

/* ------------------------------------------------------------------ RUBBLE */

interface Slab {
  x: number; y: number; z: number;
  vx: number; vy: number; vz: number;
  ax: number; ay: number; az: number;
  wx: number; wy: number; wz: number;
  sx: number; sy: number; sz: number;
  r: number; g: number; b: number;
  delay: number;
  t: number;
  fromY: number;
  /** 0 = flying, 1 = bounced once, 2 = settled (rest timer in `rest`). */
  phase: number;
  rest: number;
  dust: boolean;
}

/** Rock / earth / ice palettes (sRGB hex). */
const ROCK = [0x7a6a5c, 0x8c7a68, 0x6a5c50, 0x9a8672, 0x5a4e45];
const ICE = [0xc4e2f2, 0xdcedf6, 0xeef4f8, 0xaed3ea];

/** Instanced slabs of ground (see the file comment). */
export class Rubble {
  readonly mesh: THREE.InstancedMesh;
  private readonly slabs: Slab[] = [];
  private n = 0;
  private readonly col = new THREE.Color();

  constructor(scene: THREE.Scene, private readonly ground: Ground, private readonly fx: FxAPI) {
    // A chunky, irregular dodecahedron: every corner nudged (same nudge for a shared corner, so faces stay closed).
    const geo = new THREE.DodecahedronGeometry(1, 0);
    const p = geo.getAttribute('position');
    for (let i = 0; i < p.count; i++) {
      const x = p.getX(i);
      const y = p.getY(i);
      const z = p.getZ(i);
      const h = Math.abs(Math.sin(x * 12.9898 + y * 78.233 + z * 37.719) * 43758.5453) % 1;
      const k = 0.78 + 0.4 * h;
      p.setXYZ(i, x * k, y * (0.85 + 0.3 * h), z * k);
    }
    geo.computeVertexNormals();
    // A touch of self-light so shaded faces stay rock-brown instead of going black against the snow.
    const mat = new THREE.MeshLambertMaterial({ color: 0xffffff, flatShading: true, emissive: 0x1e1a17 });
    this.mesh = new THREE.InstancedMesh(geo, mat, RUBBLE_MAX);
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.mesh.setColorAt(0, this.col.set(0xffffff));
    this.mesh.instanceColor!.setUsage(THREE.DynamicDrawUsage);
    this.mesh.count = 0;
    this.mesh.frustumCulled = false;
    // No shadow pass: an instanced depth program is not part of the warm-up (and the slabs live under a second).
    this.mesh.castShadow = false;
    this.mesh.visible = false;
    scene.add(this.mesh);
    for (let i = 0; i < RUBBLE_MAX; i++)
      this.slabs.push({ x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, ax: 0, ay: 0, az: 0, wx: 0, wy: 0, wz: 0, sx: 1, sy: 1, sz: 1, r: 1, g: 1, b: 1, delay: 0, t: 0, fromY: 0, phase: 0, rest: 0, dust: false });
  }

  /**
   * A slab heaving up out of the ground at (x, z) after `delay` s: size `size` m (flattened into a slab), launched
   * `vy` m/s up and (vx, vz) out, tumbling. `ice`: share of ice / frozen-crust slabs (the rest are rock and earth).
   * `y0`: start height instead of buried under the surface.
   */
  heave(x: number, z: number, fromY: number, size: number, delay: number, vx: number, vy: number, vz: number, ice: number, y0 = NaN): void {
    let s: Slab;
    if (this.n < RUBBLE_MAX) s = this.slabs[this.n++];
    else {
      // Full: recycle the oldest settled slab, else skip.
      let best = -1;
      for (let i = 0; i < this.n; i++) if (this.slabs[i].phase === 2 && (best < 0 || this.slabs[i].rest > this.slabs[best].rest)) best = i;
      if (best < 0) return;
      s = this.slabs[best];
    }
    const flat = 0.32 + Math.random() * 0.3;
    s.sx = size * (0.8 + Math.random() * 0.5);
    s.sy = size * flat;
    s.sz = size * (0.7 + Math.random() * 0.5);
    s.x = x;
    s.z = z;
    s.fromY = fromY;
    // Buried, ready to heave out of the surface (or thrown from y0: debris knocked off a target).
    s.y = Number.isNaN(y0) ? this.ground(x, z, fromY) - s.sy * 0.9 : y0;
    s.vx = vx;
    s.vy = vy;
    s.vz = vz;
    // Tipped up like a lifted paving slab, spinning.
    s.ax = (Math.random() - 0.5) * 0.8;
    s.ay = Math.random() * Math.PI * 2;
    s.az = (Math.random() - 0.5) * 0.8;
    const spin = 3 + Math.random() * 7;
    s.wx = (Math.random() - 0.5) * spin;
    s.wy = (Math.random() - 0.5) * spin * 0.5;
    s.wz = (Math.random() - 0.5) * spin;
    this.col.setHex(Math.random() < ice ? ICE[(Math.random() * ICE.length) | 0] : ROCK[(Math.random() * ROCK.length) | 0]);
    s.r = this.col.r;
    s.g = this.col.g;
    s.b = this.col.b;
    s.delay = delay;
    s.t = 0;
    s.phase = 0;
    s.rest = 0;
    s.dust = size > 0.38 && Math.random() < 0.55;
  }

  update(dt: number): void {
    if (this.n === 0) {
      this.mesh.visible = false;
      return;
    }
    const cols = this.mesh.instanceColor!.array as Float32Array;
    for (let i = 0; i < this.n; i++) {
      const s = this.slabs[i];
      if (s.delay > 0) {
        s.delay -= dt;
        this.mesh.setMatrixAt(i, ZERO);
        continue;
      }
      s.t += dt;
      let k = 1;
      if (s.phase < 2) {
        s.vy -= RUBBLE_G * dt;
        s.x += s.vx * dt;
        s.y += s.vy * dt;
        s.z += s.vz * dt;
        s.ax += s.wx * dt;
        s.ay += s.wy * dt;
        s.az += s.wz * dt;
        if (s.vy < 0) {
          const floor = this.ground(s.x, s.z, s.fromY);
          if (s.y - s.sy * 0.45 <= floor) {
            if (s.phase === 0 && s.vy < -3) {
              // One hard bounce: it bites, kicks a puff of dust, loses most of its spin and slide.
              s.phase = 1;
              s.y = floor + s.sy * 0.45;
              s.vy = -s.vy * RUBBLE_BOUNCE;
              s.vx *= 0.45;
              s.vz *= 0.45;
              s.wx *= 0.35;
              s.wy *= 0.35;
              s.wz *= 0.35;
              if (s.dust) this.fx.smoke(_p.set(s.x, floor + 0.15, s.z), SLAB_DUST);
            } else {
              s.phase = 2;
              s.y = floor + s.sy * 0.2;
              // Settle flat-ish onto the snow.
              s.ax *= 0.25;
              s.az *= 0.25;
            }
          }
        }
        if (s.t > 4) s.phase = 2;
      } else {
        s.rest += dt;
        if (s.rest > RUBBLE_REST) {
          const u = (s.rest - RUBBLE_REST) / RUBBLE_SINK;
          if (u >= 1) {
            // Swap-remove.
            const last = this.slabs[--this.n];
            this.slabs[this.n] = s;
            this.slabs[i] = last;
            i--;
            continue;
          }
          s.y -= dt * 0.9;
          k = 1 - u * u;
        }
      }
      _qt.setFromEuler(_eu.set(s.ax, s.ay, s.az));
      _m.compose(_p.set(s.x, s.y, s.z), _qt, _s.set(s.sx * k, s.sy * k, s.sz * k));
      this.mesh.setMatrixAt(i, _m);
      cols[i * 3] = s.r;
      cols[i * 3 + 1] = s.g;
      cols[i * 3 + 2] = s.b;
    }
    this.mesh.count = this.n;
    this.mesh.visible = this.n > 0;
    this.mesh.instanceMatrix.needsUpdate = true;
    this.mesh.instanceColor!.needsUpdate = true;
  }

  clear(): void {
    this.n = 0;
    this.mesh.count = 0;
    this.mesh.visible = false;
  }

  /** Warm-up stand-in with an instance colour (the program variant the live mesh uses). */
  standIn(): THREE.Object3D {
    const m = new THREE.InstancedMesh(this.mesh.geometry, this.mesh.material, 1);
    m.setMatrixAt(0, _m.identity());
    m.setColorAt(0, this.col.set(0xffffff));
    return m;
  }
}

/* ------------------------------------------------------------------ DUST WAVES */

const DUST_VERT = /* glsl */ `
varying vec2 vUv;
#include <fog_pars_vertex>
void main() {
  vUv = uv;
  vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
  gl_Position = projectionMatrix * mvPosition;
  #include <fog_vertex>
}`;

const DUST_FRAG = /* glsl */ `
uniform vec3 uLo;
uniform vec3 uHi;
uniform float uOpacity;
uniform float uTime;
uniform float uSeed;
uniform float uCols;
varying vec2 vUv;
${NOISE}
#include <fog_pars_fragment>
void main() {
  // Billows: two octaves of value noise scrolling up the wall; the crest is ragged, the foot thick.
  float u = vUv.x * uCols;
  float n = bNoise(vec2(u + uSeed, vUv.y * 2.2 - uTime * 1.4)) * 0.65 + bNoise(vec2(u * 2.3 - uSeed, vUv.y * 4.5 - uTime * 2.3)) * 0.35;
  float crest = 0.5 + 0.5 * n;
  float a = (1.0 - smoothstep(crest - 0.38, crest, vUv.y)) * smoothstep(0.0, 0.06, vUv.y) * (0.7 + 0.7 * n);
  a *= uOpacity;
  if (a < 0.004) discard;
  vec3 c = mix(uLo, uHi, clamp(vUv.y * 0.9 + n * 0.45, 0.0, 1.0));
  gl_FragColor = vec4(c, min(1.0, a));
  #include <colorspace_fragment>
  #include <fog_fragment>
}`;

interface Wave {
  wall: THREE.Mesh;
  wallPos: THREE.BufferAttribute;
  mat: THREE.ShaderMaterial;
  band: DrapedRing;
  hot: DrapedRing;
  on: boolean;
  t: number;
  x: number; z: number; fromY: number;
  r0: number; r1: number;
  dur: number; linger: number; h: number;
}

const WALL_ROWS = 5;

/** Billowing dust walls racing out to a radius, with a gouged band + hot rim line at the foot. */
export class DustWaves {
  private readonly waves: Wave[] = [];

  constructor(scene: THREE.Scene, private readonly ground: Ground) {
    const base = new THREE.ShaderMaterial({
      uniforms: THREE.UniformsUtils.merge([
        THREE.UniformsLib.fog,
        { uLo: { value: DUST_LO }, uHi: { value: DUST_HI }, uOpacity: { value: 1 }, uTime: { value: 0 }, uSeed: { value: 0 }, uCols: { value: 12 } },
      ]),
      vertexShader: DUST_VERT,
      fragmentShader: DUST_FRAG,
      transparent: true,
      depthWrite: false,
      fog: true,
      side: THREE.DoubleSide,
    });
    const bandMat = vMat(GOUGE, 0.8);
    const hotMat = vMat(HOT_RIM, 1);
    const nv = (DUST_COLS + 1) * WALL_ROWS;
    const idx: number[] = [];
    for (let r = 0; r < WALL_ROWS - 1; r++)
      for (let i = 0; i < DUST_COLS; i++) {
        const a = r * (DUST_COLS + 1) + i;
        const b = a + DUST_COLS + 1;
        idx.push(a, b, a + 1, a + 1, b, b + 1);
      }
    const uv = new Float32Array(nv * 2);
    for (let r = 0; r < WALL_ROWS; r++) for (let i = 0; i <= DUST_COLS; i++) uv.set([i / DUST_COLS, r / (WALL_ROWS - 1)], (r * (DUST_COLS + 1) + i) * 2);
    for (let k = 0; k < DUST_N; k++) {
      const g = new THREE.BufferGeometry();
      const wallPos = new THREE.BufferAttribute(new Float32Array(nv * 3), 3);
      wallPos.setUsage(THREE.DynamicDrawUsage);
      g.setAttribute('position', wallPos);
      g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
      g.setIndex(idx);
      const mat = base.clone();
      mat.uniforms.uLo.value = DUST_LO;
      mat.uniforms.uHi.value = DUST_HI;
      const wall = new THREE.Mesh(g, mat);
      wall.frustumCulled = false;
      wall.visible = false;
      wall.renderOrder = 4;
      const band = new DrapedRing(DUST_COLS, [-0.75, -0.3, 0.05], [0, 1, 0], bandMat);
      const hot = new DrapedRing(DUST_COLS, [-0.2, -0.06, 0.08], [0, 1, 0], hotMat);
      band.mesh.renderOrder = 3;
      hot.mesh.renderOrder = 4;
      scene.add(wall, band.mesh, hot.mesh);
      this.waves.push({ wall, wallPos, mat, band, hot, on: false, t: 0, x: 0, z: 0, fromY: 0, r0: 0, r1: 1, dur: 0.3, linger: 0.6, h: 2 });
    }
  }

  /** A wave from radius r0 to r1 (m) round (x, z) in `dur` s, `h` m tall, lingering `linger` s at r1. */
  spawn(x: number, z: number, fromY: number, r0: number, r1: number, dur: number, h: number, linger = 0.65): void {
    let w = this.waves.find((v) => !v.on);
    if (!w) w = this.waves.reduce((a, b) => (a.t > b.t ? a : b));
    w.on = true;
    w.t = 0;
    w.x = x;
    w.z = z;
    w.fromY = fromY;
    w.r0 = r0;
    w.r1 = r1;
    w.dur = dur;
    w.linger = linger;
    w.h = h;
    w.mat.uniforms.uSeed.value = Math.random() * 100;
    // Whole billows round the wall (the noise has to tile where u wraps).
    w.mat.uniforms.uCols.value = Math.max(6, Math.round((Math.PI * 2 * r1) / 1.6));
    w.wall.visible = w.band.mesh.visible = w.hot.mesh.visible = true;
    this.step(w, 0);
  }

  private step(w: Wave, dt: number): void {
    w.t += dt;
    const life = w.dur + w.linger;
    if (w.t >= life) {
      w.on = false;
      w.wall.visible = w.band.mesh.visible = w.hot.mesh.visible = false;
      return;
    }
    const k = Math.min(1, w.t / w.dur);
    const e = 1 - (1 - k) ** 2.4;
    const after = Math.max(0, (w.t - w.dur) / w.linger);
    const r = w.r0 + (w.r1 - w.r0) * e;
    // The rim marks the hit edge exactly; the dust keeps rolling a little past it as it thins.
    w.band.set(w.x, w.z, w.fromY, r, this.ground, 0.085);
    w.hot.set(w.x, w.z, w.fromY, r, this.ground, 0.1);
    const bandA = (1 - after) ** 1.2;
    const hotA = k < 1 ? 1 : (1 - after) ** 2;
    // Band / hot materials are shared by every wave: each wave fades through its own vertex alpha.
    this.fadeRows(w.band, bandA);
    this.fadeRows(w.hot, hotA);
    const wr = r + 0.9 * after;
    const h = w.h * (0.35 + 0.65 * Math.min(1, w.t / (w.dur * 0.6))) * (1 + 0.35 * after);
    const { c, s } = ringTrig(DUST_COLS);
    const a = w.wallPos.array as Float32Array;
    const n = DUST_COLS + 1;
    for (let i = 0; i <= DUST_COLS; i++) {
      const gy = this.ground(w.x + s[i] * wr, w.z + c[i] * wr, w.fromY) - 0.2;
      for (let j = 0; j < WALL_ROWS; j++) {
        const v = j / (WALL_ROWS - 1);
        const rr = wr * (1 + DUST_FLARE * v * v) + 0.15 * v;
        const o = (j * n + i) * 3;
        a[o] = w.x + s[i] * rr;
        a[o + 1] = gy + v * h;
        a[o + 2] = w.z + c[i] * rr;
      }
    }
    w.wallPos.needsUpdate = true;
    w.mat.uniforms.uTime.value = w.t;
    w.mat.uniforms.uOpacity.value = 0.95 * (1 - after) ** 1.4;
  }

  /** Per-wave fade of a draped ring: its rows' alpha is scaled through the colour attribute (the material is shared). */
  private fadeRows(ring: DrapedRing, a: number): void {
    const col = ring.mesh.geometry.getAttribute('color') as THREE.BufferAttribute;
    const arr = col.array as Float32Array;
    const n = arr.length / 4;
    const per = n / 3;
    // Rows are [edge, middle, edge]: only the middle row carries alpha.
    for (let i = per; i < per * 2; i++) arr[i * 4 + 3] = a;
    col.needsUpdate = true;
  }

  update(dt: number): void {
    for (const w of this.waves) if (w.on) this.step(w, dt);
  }

  clear(): void {
    for (const w of this.waves) {
      w.on = false;
      w.wall.visible = w.band.mesh.visible = w.hot.mesh.visible = false;
    }
  }

  roots(): THREE.Object3D[] {
    const w = this.waves[0];
    return [w.wall, w.band.mesh, w.hot.mesh];
  }
}

/* ------------------------------------------------------------------ PUNCH WAVES */

interface Punch {
  root: THREE.Group;
  ring: THREE.Mesh;
  ringHot: THREE.Mesh;
  cone: THREE.Mesh;
  flash: THREE.Mesh;
  flashCore: THREE.Mesh;
  on: boolean;
  t: number;
  dur: number;
  size: number;
}

/** Open cone along +Z (apex at 0, mouth radius 1 at z = 1), alpha fading toward both ends. */
function coneGeometry(): THREE.BufferGeometry {
  const g = new THREE.CylinderGeometry(1, 0.16, 1, 20, 4, true);
  g.rotateX(Math.PI / 2);
  g.translate(0, 0, 0.5);
  const p = g.getAttribute('position');
  const col = new Float32Array(p.count * 4);
  for (let i = 0; i < p.count; i++) {
    const z = p.getZ(i);
    const a = Math.min(1, z / 0.25) * (1 - z) ** 1.3;
    col.set([1, 1, 1, a], i * 4);
  }
  g.setAttribute('color', new THREE.BufferAttribute(col, 4));
  return g;
}

/** Ring in the XY plane (faces +Z: down the punch), alpha soft at both edges. */
function softRing(r0: number, r1: number, seg: number): THREE.BufferGeometry {
  const g = new THREE.RingGeometry(r0, r1, seg, 2);
  const p = g.getAttribute('position');
  const col = new Float32Array(p.count * 4);
  const mid = (r0 + r1) / 2;
  for (let i = 0; i < p.count; i++) {
    const r = Math.hypot(p.getX(i), p.getY(i));
    col.set([1, 1, 1, 1 - Math.abs(r - mid) / ((r1 - r0) / 2)], i * 4);
  }
  g.setAttribute('color', new THREE.BufferAttribute(col, 4));
  return g;
}

/** The Wrecking Fist's air punch (see the file comment). */
export class PunchWaves {
  private readonly list: Punch[] = [];

  constructor(scene: THREE.Scene) {
    const ringGeo = softRing(0.55, 1, 40);
    const hotGeo = softRing(0.82, 0.98, 40);
    const cone = coneGeometry();
    const sph = new THREE.SphereGeometry(1, 14, 10);
    const dust = vMat(0x9a7c5c, 0.85);
    const hot = vMat(HOT_RIM, 1);
    const coneMat = vMat(0xc9ae8c, 0.6);
    const flashMat = new THREE.MeshBasicMaterial({ color: HOT_RIM, transparent: true, opacity: 0.9, depthWrite: false, toneMapped: false });
    const coreMat = new THREE.MeshBasicMaterial({ color: HOT_CORE, transparent: true, opacity: 1, depthWrite: false, toneMapped: false });
    for (let i = 0; i < PUNCH_N; i++) {
      const root = new THREE.Group();
      root.visible = false;
      const ring = new THREE.Mesh(ringGeo, dust);
      const ringHot = new THREE.Mesh(hotGeo, hot);
      const c = new THREE.Mesh(cone, coneMat);
      const flash = new THREE.Mesh(sph, flashMat.clone());
      const flashCore = new THREE.Mesh(sph, coreMat.clone());
      ring.renderOrder = 5;
      ringHot.renderOrder = 6;
      c.renderOrder = 4;
      flash.renderOrder = 6;
      flashCore.renderOrder = 7;
      root.add(c, ring, ringHot, flash, flashCore);
      for (const m of root.children) m.frustumCulled = false;
      scene.add(root);
      this.list.push({ root, ring, ringHot, cone: c, flash, flashCore, on: false, t: 0, dur: 0.2, size: 1 });
    }
  }

  /** A punch blast at `at`, facing `heading`; `size` 1 = a jab, ~2 = the finisher. */
  spawn(at: THREE.Vector3, heading: number, size: number): void {
    let p = this.list.find((v) => !v.on);
    if (!p) p = this.list.reduce((a, b) => (a.t / a.dur > b.t / b.dur ? a : b));
    p.on = true;
    p.t = 0;
    p.size = size;
    p.dur = 0.16 + 0.07 * size;
    p.root.position.copy(at);
    p.root.rotation.set(0, heading, 0);
    p.root.visible = true;
    this.step(p, 0);
  }

  private step(p: Punch, dt: number): void {
    p.t += dt;
    const k = p.t / p.dur;
    if (k >= 1) {
      p.on = false;
      p.root.visible = false;
      return;
    }
    const e = 1 - (1 - k) ** 2.5;
    const fade = (1 - k) ** 1.3;
    const r = p.size * (0.35 + 1.25 * e);
    const fwd = p.size * 1.3 * e;
    p.ring.position.z = p.ringHot.position.z = fwd;
    p.ring.scale.setScalar(r);
    p.ringHot.scale.setScalar(r * 0.97);
    (p.ring.material as THREE.MeshBasicMaterial).opacity = 0.85 * fade;
    (p.ringHot.material as THREE.MeshBasicMaterial).opacity = fade;
    const len = p.size * (0.6 + 2.6 * e);
    p.cone.position.z = -0.3 * p.size;
    p.cone.scale.set(r * 0.85, r * 0.85, len);
    (p.cone.material as THREE.MeshBasicMaterial).opacity = 0.6 * fade;
    const fk = Math.min(1, p.t / 0.09);
    p.flash.visible = p.flashCore.visible = fk < 1;
    if (fk < 1) {
      p.flash.scale.setScalar(p.size * (0.35 + 0.45 * fk));
      p.flashCore.scale.setScalar(p.size * (0.2 + 0.2 * fk));
      (p.flash.material as THREE.MeshBasicMaterial).opacity = 0.85 * (1 - fk);
      (p.flashCore.material as THREE.MeshBasicMaterial).opacity = 1 - fk * fk;
    }
  }

  update(dt: number): void {
    for (const p of this.list) if (p.on) this.step(p, dt);
  }

  clear(): void {
    for (const p of this.list) {
      p.on = false;
      p.root.visible = false;
    }
  }

  roots(): THREE.Object3D[] {
    return [this.list[0].root];
  }
}

/* ------------------------------------------------------------------ FLASHES */

interface Flash { root: THREE.Group; dome: THREE.Mesh; core: THREE.Mesh; on: boolean; t: number; dur: number; r: number }

/** Hemisphere whose alpha fades toward its crown (a hot ground burst, not a ball). */
function domeGeometry(): THREE.BufferGeometry {
  const g = new THREE.SphereGeometry(1, 28, 10, 0, Math.PI * 2, 0, Math.PI / 2);
  const p = g.getAttribute('position');
  const col = new Float32Array(p.count * 4);
  for (let i = 0; i < p.count; i++) col.set([1, 1, 1, (1 - p.getY(i)) ** 1.6], i * 4);
  g.setAttribute('color', new THREE.BufferAttribute(col, 4));
  return g;
}

/** Impact domes: a hot orange hemisphere round a white-hot core, popping out and fading in a blink. */
export class Flashes {
  private readonly list: Flash[] = [];

  constructor(scene: THREE.Scene) {
    const geo = domeGeometry();
    for (let i = 0; i < FLASH_N; i++) {
      const root = new THREE.Group();
      root.visible = false;
      const dome = new THREE.Mesh(geo, vMat(HOT_RIM, 0.7));
      const core = new THREE.Mesh(geo, vMat(HOT_CORE, 1));
      dome.renderOrder = 6;
      core.renderOrder = 7;
      root.add(dome, core);
      for (const m of root.children) m.frustumCulled = false;
      scene.add(root);
      this.list.push({ root, dome, core, on: false, t: 0, dur: 0.3, r: 1 });
    }
  }

  spawn(x: number, y: number, z: number, r: number, dur = 0.28): void {
    let f = this.list.find((v) => !v.on);
    if (!f) f = this.list.reduce((a, b) => (a.t / a.dur > b.t / b.dur ? a : b));
    f.on = true;
    f.t = 0;
    f.dur = dur;
    f.r = r;
    f.root.position.set(x, y, z);
    f.root.visible = true;
    this.step(f, 0);
  }

  private step(f: Flash, dt: number): void {
    f.t += dt;
    const k = f.t / f.dur;
    if (k >= 1) {
      f.on = false;
      f.root.visible = false;
      return;
    }
    const e = 1 - (1 - k) ** 3;
    f.dome.scale.set(f.r * (0.45 + 0.55 * e), f.r * (0.55 + 0.25 * e), f.r * (0.45 + 0.55 * e));
    f.core.scale.set(f.r * 0.42 * (0.6 + 0.4 * e), f.r * 0.5, f.r * 0.42 * (0.6 + 0.4 * e));
    (f.dome.material as THREE.MeshBasicMaterial).opacity = 0.75 * (1 - k) ** 1.5;
    (f.core.material as THREE.MeshBasicMaterial).opacity = (1 - k) ** 2.5;
  }

  update(dt: number): void {
    for (const f of this.list) if (f.on) this.step(f, dt);
  }

  clear(): void {
    for (const f of this.list) {
      f.on = false;
      f.root.visible = false;
    }
  }

  roots(): THREE.Object3D[] {
    return [this.list[0].root];
  }
}

/* ------------------------------------------------------------------ SAW GLOW */

/** Two glowing smears round a unit circle in XZ (one per half turn), alpha bright at the head, trailing off. */
function arcGeometry(r0: number, r1: number): THREE.BufferGeometry {
  const seg = 28;
  const pos: number[] = [];
  const col: number[] = [];
  const idx: number[] = [];
  for (let h = 0; h < 2; h++) {
    const base = pos.length / 3;
    for (let i = 0; i <= seg; i++) {
      const u = i / seg;
      const a = h * Math.PI - u * SAW_TRAIL * Math.PI;
      const alpha = (1 - u) ** 1.6;
      for (const r of [r0, r1]) {
        pos.push(Math.sin(a) * r, 0, Math.cos(a) * r);
        col.push(1, 1, 1, alpha);
      }
      if (i < seg) {
        const v = base + i * 2;
        idx.push(v, v + 1, v + 2, v + 1, v + 3, v + 2);
      }
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 4));
  g.setIndex(idx);
  return g;
}

interface SawArc { hot: THREE.Mesh; core: THREE.Mesh; lastX: number; lastZ: number; has: boolean; spark: number }

/** Saw Charge: spinning cutting arcs round each saw, a spark fountain and scored grooves (drawn via Seams). */
export class SawGlow {
  private readonly arcs: SawArc[] = [];
  private spin = 0;

  constructor(scene: THREE.Scene) {
    const hotGeo = arcGeometry(0.84, 1.22);
    const coreGeo = arcGeometry(0.96, 1.08);
    for (let i = 0; i < 2; i++) {
      const hot = new THREE.Mesh(hotGeo, vMat(HOT_RIM, 1));
      const core = new THREE.Mesh(coreGeo, vMat(HOT_CORE, 1));
      hot.renderOrder = 5;
      core.renderOrder = 6;
      for (const m of [hot, core]) {
        m.frustumCulled = false;
        m.visible = false;
        scene.add(m);
      }
      this.arcs.push({ hot, core, lastX: 0, lastZ: 0, has: false, spark: 0 });
    }
  }

  /** Pose saw i's arcs on its world centre (x, y, z) for this frame: blade radius r, `heat` 0..1, `side` -1 left / 1 right. */
  pose(dt: number, i: number, x: number, y: number, z: number, heading: number, r: number, heat: number, side: number): void {
    const a = this.arcs[i];
    const on = heat > 0.03;
    a.hot.visible = a.core.visible = on;
    if (!on) return;
    if (i === 0) this.spin += dt * SAW_SPIN;
    // Mirror-image spin: both saws throw toward the hull's centre line at the front.
    const ang = heading + side * this.spin;
    for (const m of [a.hot, a.core]) {
      m.position.set(x, y, z);
      m.rotation.set(0, ang, 0);
      m.scale.set(r * side, 1, r);
    }
    (a.hot.material as THREE.MeshBasicMaterial).opacity = 0.9 * heat;
    (a.core.material as THREE.MeshBasicMaterial).opacity = heat;
  }

  /** Spark fountain + scoring for saw i at ground point (gx, gz): emits while `cutting`. */
  cut(dt: number, i: number, gx: number, gz: number, fromY: number, gy: number, fwx: number, fwz: number, side: number, cutting: boolean, seams: Seams, fx: FxAPI): void {
    const a = this.arcs[i];
    if (!cutting) {
      a.has = false;
      return;
    }
    if (a.has) {
      const d = Math.hypot(gx - a.lastX, gz - a.lastZ);
      if (d > 0.25) {
        seams.groove(a.lastX, a.lastZ, gx, gz, fromY, 0.21, seams.now, SCORE_LIFE, 1);
        // A thinner tooth groove just inboard.
        const ix = -fwz * side * 0.32;
        const iz = fwx * side * 0.32;
        seams.groove(a.lastX + ix, a.lastZ + iz, gx + ix, gz + iz, fromY, 0.07, seams.now, SCORE_LIFE * 0.8, 0.8);
        a.lastX = gx;
        a.lastZ = gz;
      }
    } else {
      a.has = true;
      a.lastX = gx;
      a.lastZ = gz;
    }
    a.spark += dt * SAW_SPARK_RATE * currentPreset().fxScale;
    // Thrown back, out and up off the cutting edge (a grinder against the ground).
    _dir.set(-fwx * 0.75 - fwz * side * 0.55, 0.55, -fwz * 0.75 + fwx * side * 0.55);
    _v.set(gx, gy + 0.2, gz);
    fx.smoke(_v, SAW_BITE);
    while (a.spark >= 1) {
      a.spark -= 1;
      fx.sparks(_v, _dir, Math.random() < 0.7 ? SAW_SPARK_A : SAW_SPARK_B);
      if (Math.random() < 0.25) fx.burst(_v, SAW_GRIT);
    }
  }

  clear(): void {
    for (const a of this.arcs) {
      a.hot.visible = a.core.visible = false;
      a.has = false;
    }
  }

  roots(): THREE.Object3D[] {
    return [this.arcs[0].hot, this.arcs[0].core];
  }
}

/* ------------------------------------------------------------------ POUND MARKER */

/** Ground Pound landing reticle: the hit radius (dark band + hot line) and a thin ring closing in on it. */
export class PoundMarker {
  private readonly band: DrapedRing;
  private readonly line: DrapedRing;
  private readonly closing: DrapedRing;
  private posed = false;

  constructor(scene: THREE.Scene, private readonly ground: Ground) {
    this.band = new DrapedRing(72, [-0.6, -0.25, 0.05], [0, 0.55, 0], vMat(GOUGE, 1));
    this.line = new DrapedRing(72, [-0.14, -0.04, 0.06], [0, 1, 0], vMat(HOT_RIM, 1));
    this.closing = new DrapedRing(72, [-0.1, 0, 0.1], [0, 1, 0], vMat(HOT_RIM, 1));
    this.band.mesh.renderOrder = 3;
    this.line.mesh.renderOrder = 4;
    this.closing.mesh.renderOrder = 4;
    scene.add(this.band.mesh, this.line.mesh, this.closing.mesh);
  }

  /** Show it round (x, z) for leap progress u (0..1). Call every frame while airborne; it hides itself otherwise. */
  pose(x: number, z: number, fromY: number, R: number, u: number): void {
    this.posed = true;
    const k = Math.min(1, u * 1.6);
    this.band.set(x, z, fromY, R, this.ground, 0.085);
    this.line.set(x, z, fromY, R, this.ground, 0.1);
    this.closing.set(x, z, fromY, R * (1 + 0.55 * (1 - u) ** 1.5), this.ground, 0.1);
    (this.band.mesh.material as THREE.MeshBasicMaterial).opacity = 0.75 * k;
    (this.line.mesh.material as THREE.MeshBasicMaterial).opacity = 0.45 + 0.55 * u * u;
    (this.closing.mesh.material as THREE.MeshBasicMaterial).opacity = 0.9 * k * (1 - 0.6 * u);
    this.band.mesh.visible = this.line.mesh.visible = this.closing.mesh.visible = true;
  }

  update(): void {
    if (!this.posed) this.band.mesh.visible = this.line.mesh.visible = this.closing.mesh.visible = false;
    this.posed = false;
  }

  clear(): void {
    this.posed = false;
    this.band.mesh.visible = this.line.mesh.visible = this.closing.mesh.visible = false;
  }

  roots(): THREE.Object3D[] {
    return [this.band.mesh, this.line.mesh];
  }
}

/* ------------------------------------------------------------------ BRUTUS facade */

/** Ground Pound look: crack propagation speed (m/s) and the dust wall's time to reach the rim (s). */
const POUND_CRACK_SPEED = 42;
const POUND_WAVE_T = 0.3;
/** EARTHQUAKE: crack speed and each ring's dust wall time. */
const QUAKE_CRACK_SPEED = 55;
const QUAKE_WAVE_T = 0.3;
/** Finisher lane fissure speed (m/s). */
const LANE_SPEED = 34;

/** Every BRUTUS effect, one per kit (built lazily by BruteKit). */
export class BruteFx {
  readonly seams: Seams;
  readonly rubble: Rubble;
  readonly dust: DustWaves;
  readonly punches: PunchWaves;
  readonly flashes: Flashes;
  readonly saws: SawGlow;
  readonly marker: PoundMarker;

  constructor(scene: THREE.Scene, ground: Ground, fx: FxAPI) {
    this.seams = new Seams(scene, ground);
    this.rubble = new Rubble(scene, ground, fx);
    this.dust = new DustWaves(scene, ground);
    this.punches = new PunchWaves(scene);
    this.flashes = new Flashes(scene);
    this.saws = new SawGlow(scene);
    this.marker = new PoundMarker(scene, ground);
  }

  update(dt: number): void {
    this.seams.update(dt);
    this.rubble.update(dt);
    this.dust.update(dt);
    this.punches.update(dt);
    this.flashes.update(dt);
    this.marker.update();
  }

  clear(): void {
    this.seams.clear();
    this.rubble.clear();
    this.dust.clear();
    this.punches.clear();
    this.flashes.clear();
    this.saws.clear();
    this.marker.clear();
  }

  /** Visible off-scene stand-ins of every (hidden) program for the shader warm-up. */
  warmMeshes(): THREE.Object3D[] {
    return [
      ...standIns([this.seams.mesh, ...this.dust.roots(), ...this.punches.roots(), ...this.flashes.roots(), ...this.saws.roots(), ...this.marker.roots()]),
      this.rubble.standIn(),
    ];
  }

  /** Slabs heaving out of the ground in the band r0..r1 round (x, z), following a front moving at `speed` m/s. */
  private heaveBand(x: number, z: number, fromY: number, r0: number, r1: number, n: number, speed: number, size: number, lift: number): void {
    const count = scaleCount(n, currentPreset().fxScale);
    for (let i = 0; i < count; i++) {
      const a = Math.random() * Math.PI * 2;
      const r = r0 + (r1 - r0) * Math.sqrt(Math.random());
      const sx = Math.sin(a);
      const sz = Math.cos(a);
      const s = size * (0.5 + Math.random() * 0.7);
      const out = 1 + Math.random() * 2.5;
      this.rubble.heave(x + sx * r, z + sz * r, fromY, s, Math.max(0, r - r0) / speed, sx * out, lift * (0.65 + Math.random() * 0.6), sz * out, 0.35);
    }
  }

  /** The leap telegraph (call every frame of the hop). */
  poundLeap(x: number, z: number, fromY: number, R: number, u: number): void {
    this.marker.pose(x, z, fromY, R, u);
  }

  /** GROUND POUND lands: the ground shatters out to the hit radius R. `big`: the air pound's crater. */
  pound(x: number, z: number, fromY: number, R: number, big: boolean): void {
    const now = this.seams.now;
    this.seams.crackWeb(x, z, fromY, 0.9, R, now, POUND_CRACK_SPEED, {
      mains: Math.round(9 + R * 0.25),
      hw: big ? 0.3 : 0.24,
      life: 2.8,
      heat: 1,
      branch: 0.2,
      web: [0.38, 0.68],
      rim: 0.8,
      step: 0.8,
    });
    this.dust.spawn(x, z, fromY, 1.2, R, POUND_WAVE_T, 2.3 + R * 0.06, 0.75);
    this.flashes.spawn(x, fromY, z, big ? 4.2 : 3.4, 0.3);
    this.heaveBand(x, z, fromY, 1.6, R * 0.95, big ? 36 : 30, R / POUND_WAVE_T, 0.72, 7);
    // A ring of heavier slabs right where the plow lands.
    const inner = scaleCount(7, currentPreset().fxScale);
    for (let i = 0; i < inner; i++) {
      const a = (i / inner) * Math.PI * 2 + Math.random() * 0.4;
      const r = 2.3 + Math.random() * 0.8;
      this.rubble.heave(x + Math.sin(a) * r, z + Math.cos(a) * r, fromY, 0.65 + Math.random() * 0.3, 0, Math.sin(a) * 2.5, 5 + Math.random() * 2.5, Math.cos(a) * 2.5, 0.3);
    }
  }

  /** EARTHQUAKE cast: a molten crater splits open round BRUTUS. */
  quakeStart(x: number, z: number, fromY: number): void {
    this.seams.crackWeb(x, z, fromY, 0.6, 6, this.seams.now, 30, { mains: 8, hw: 0.32, life: 3.6, heat: 1, branch: 0.25, web: [0.55], rim: 0.9, step: 0.75 });
    this.flashes.spawn(x, fromY, z, 3.2, 0.35);
  }

  /** EARTHQUAKE ring `i`: the shockwave sweeps the band inner..R, the ground shattering under it. */
  quakeRing(x: number, z: number, fromY: number, inner: number, R: number, i: number): void {
    const now = this.seams.now;
    const r0 = Math.max(1.5, inner);
    this.seams.crackWeb(x, z, fromY, r0, R, now, QUAKE_CRACK_SPEED, {
      mains: Math.round(10 + R * 0.55),
      hw: 0.25 + i * 0.025,
      life: 3 - i * 0.25,
      heat: 1,
      branch: 0.22,
      branchLen: 1.3,
      web: i === 0 ? [0.55] : undefined,
      rim: 1,
      step: 1.05,
    });
    this.dust.spawn(x, z, fromY, r0, R, QUAKE_WAVE_T, 3 + i * 0.7, 0.9);
    this.heaveBand(x, z, fromY, r0, R * 0.97, 10 + R * 1.2, (R - r0) / QUAKE_WAVE_T, 0.62 + i * 0.08, 6.5 + i * 0.5);
  }

  /** A Wrecking Fist jab (or the finisher, `fin`) at `at`, punching along `heading`. Debris flies from where it lands. */
  jab(at: THREE.Vector3, heading: number, fin: boolean, landed: boolean, fromY: number): void {
    this.punches.spawn(at, heading, fin ? 2.1 : landed ? 1.15 : 0.8);
    if (!landed) return;
    const fwx = Math.sin(heading);
    const fwz = Math.cos(heading);
    const n = scaleCount(fin ? 9 : 4, currentPreset().fxScale);
    for (let i = 0; i < n; i++) {
      // Chunks knocked off the target, flying on down the punch.
      const sp = 4 + Math.random() * 6;
      const side = (Math.random() - 0.5) * 6;
      this.rubble.heave(at.x, at.z, fromY, 0.14 + Math.random() * 0.2, 0, fwx * sp + fwz * side, 3 + Math.random() * 5, fwz * sp - fwx * side, 0.25, at.y);
    }
  }

  /** The finisher's crater at (cx, cz) (radius R) and its shockwave tearing `len` m on down the lane. */
  finisher(cx: number, cz: number, fromY: number, R: number, fwx: number, fwz: number, len: number, halfW: number): void {
    const now = this.seams.now;
    this.seams.crackWeb(cx, cz, fromY, 0.4, R, now, 30, { mains: 8, hw: 0.28, life: 2.2, heat: 1, branch: 0.22, rim: 0.75, step: 0.6 });
    this.seams.laneFissure(cx + fwx * R * 0.6, cz + fwz * R * 0.6, fwx, fwz, fromY, len + R * 0.4, halfW, now + 0.04, LANE_SPEED, 0.36, 2.4);
    this.dust.spawn(cx, cz, fromY, 0.6, R, 0.2, 1.5, 0.45);
    this.flashes.spawn(cx, fromY, cz, 2.2, 0.22);
    // Slabs pop up along the lane as the shockwave passes, thrown out to its sides.
    const n = scaleCount(Math.round(len * 1.6), currentPreset().fxScale);
    for (let i = 0; i < n; i++) {
      const d = R * 0.5 + Math.random() * (len + R * 0.3);
      const lat = (Math.random() - 0.5) * 2 * halfW;
      const out = (lat >= 0 ? 1 : -1) * (1 + Math.random() * 2.5);
      this.rubble.heave(cx + fwx * d + fwz * lat, cz + fwz * d - fwx * lat, fromY, 0.5 + Math.random() * 0.45, d / LANE_SPEED, fwx * 2 + fwz * out, 6 + Math.random() * 4, fwz * 2 - fwx * out, 0.35);
    }
  }
}
