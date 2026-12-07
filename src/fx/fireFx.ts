import * as THREE from 'three';
import { currentPreset } from '../core/settings';
import { standIns } from '../render/standIns';

/* The Classic Plow's fire kit visuals (Inferno cone + fireball, FIRESTORM, the slam's heat wave, the STREAK
 * SHOCKWAVE FINISHER, burning bots; the PLOW RUSH blade fire in entities/plow/rushFx.ts reuses FireSprites). Built
 * from shaped, layered fire instead of coloured chunks:
 *
 *   - FireSprites: ONE instanced quad batch (fixed cap, allocated once, hidden while empty) whose fragment shader draws
 *     every fire shape procedurally, like fx/frostFx.ts: licking flame TONGUES (vertical billboards anchored at their
 *     base), fire BILLOWS that cool from white-hot through orange and red to soot as they age, dark SMOKE, EMBER
 *     streaks, soft GLOW halos (the body of a hot core on the no-bloom path), a fireball CORE with licking edges, and
 *     flat SCORCH decals (a glowing cracked burn that chars to black). Premultiplied output with a per-sprite additive
 *     share: hot cores glow, the red / soot rims stay normal-blended so the fire keeps its colour over white snow.
 *   - MoltenRings: expanding ground waves, a white-hot leading edge over a molten orange band that cools to a sooty
 *     red toward the inside (the slam, the finisher, the fireball's blast, the FIRESTORM nova).
 *   - FlameWalls: an open cylinder of rising, swirling flame tongues (the FIRESTORM nova wall, the finisher's wall).
 *   - FireColumns: twisting fire tornadoes (narrow at the ground, flaring up) circling inside the burning ground.
 *   - FireDomes: a hemisphere of churning fire that rises, swells and dissolves into smoke (the fireball's blast
 *     dome, the FIRESTORM's mushroom cap).
 *   - heatDiscMaterial: the FIRESTORM burning ground (on combat/groundDisc.ts): magma cracks between charring plates,
 *     a burning rim, cooling to black char.
 *
 * Every colour comes from one heat ramp (soot -> deep red -> orange -> yellow -> white-hot), above display white at
 * the top for the HIGH bloom path; the shapes carry the look on MEDIUM / LOW. Nothing is allocated per frame; the
 * quality preset's fxScale (LOW: 0.5) thins the sprite counts. Pure visuals: no damage, no gameplay state. */

/* ------------------------------------------------------------------ tuning */

/** Sprite caps: the airborne batch (flames, billows, smoke, embers) and the ground batch (scorch decals). */
const MAX_AIR = 1400;
const MAX_GROUND = 48;
/** One-frame sprites (the travelling fireball's core and halo, blade glows) per frame. */
const MAX_IMM = 24;
/** Pool sizes of the mesh effects (several Classic plows can fire at once in a Brawl: each kit has its own). */
const N_RINGS = 6;
const N_WALLS = 5;
const N_DOMES = 4;
/** Angular samples of a FIRESTORM's reach mask (the nova stops at a deck edge, like its damage). */
const MASK_N = 32;

/** Inferno jet: billows a second (x fxScale), their speed as a share of the range per second, flame tongues licking
 *  the scorched ground, embers, soot puffs off the far end, and seconds between scorch decals under the cone. */
const JET_RATE = 75;
const JET_SPEED = 1.7;
const JET_LICK_RATE = 22;
const JET_EMBER_RATE = 36;
const JET_SOOT_RATE = 7;
const JET_SCORCH_EVERY = 0.16;

/** The fireball's flight (s before the blast: it leaves the blade and lands where the blast goes off) and its look:
 *  core / halo size (m), lob height (m), shell billows, smoke trail and embers a second. */
export const FIREBALL_LEAD = 0.45;
const FB_CORE = 1.2;
const FB_HALO = 3;
const FB_LOB = 1.3;
const FB_SHELL_RATE = 140;
const FB_SMOKE_RATE = 34;
const FB_EMBER_RATE = 50;

/** FIRESTORM: fire tornadoes (count, radius band as a share of the field radius, swirl round the centre rad/s, height
 *  m, top radius m), flame patches on the burning ground (inside, on the rim) and their tongues a second each, ember
 *  rain a second. */
const FS_COLUMNS = 5;
const FS_COL_IN = 0.38;
const FS_COL_OUT = 0.78;
const FS_SWIRL = 0.7;
const FS_COL_H = 7;
const FS_COL_TOP = 1.8;
const FS_PATCHES_IN = 16;
const FS_PATCHES_RIM = 12;
const FS_PATCH_RATE = 7;
const FS_EMBER_RATE = 46;
/** The nova: wall height (m) and life (s), the cast's mushroom cap rise (m) and life (s). */
const FS_WALL_H = 4.6;
const FS_WALL_DUR = 1.25;
const FS_CAP_RISE = 6;
const FS_CAP_DUR = 1.1;
/** A patch / column is off the cast level when its floor is this far (m) from it (a deck edge: see WAVE_BAND x 2). */
const OFF_LEVEL = 2.4;

/** Sprite kinds (the `kind` the fragment shader switches on). */
export const K_TONGUE = 0;
export const K_PUFF = 1;
export const K_SMOKE = 2;
export const K_EMBER = 3;
export const K_GLOW = 4;
export const K_CORE = 5;
export const K_SCORCH = 6;

/* ------------------------------------------------------------------ GLSL */

/** Noise, fbm and the heat ramp shared by every fire shader (also entities/plow/rushFx.ts via FireSprites). */
export const FIRE_GLSL = /* glsl */ `
float fHash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float fNoise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(fHash(i), fHash(i + vec2(1.0, 0.0)), f.x), mix(fHash(i + vec2(0.0, 1.0)), fHash(i + vec2(1.0, 1.0)), f.x), f.y);
}
float fFbm(vec2 p) {
  float v = 0.0, a = 0.5;
  for (int i = 0; i < 4; i++) { v += a * fNoise(p); p = p * 2.03 + vec2(1.7, 9.2); a *= 0.5; }
  return v;
}
vec2 fHash2(vec2 p) { return fract(sin(vec2(dot(p, vec2(127.1, 311.7)), dot(p, vec2(269.5, 183.3)))) * 43758.5453); }
// Distance to the nearest Voronoi cell border (F2 - F1): 0 on a crack between two plates.
float fCrack(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  float d1 = 8.0, d2 = 8.0;
  for (int y = -1; y <= 1; y++)
    for (int x = -1; x <= 1; x++) {
      vec2 g = vec2(float(x), float(y));
      vec2 r = g + fHash2(i + g) - f;
      float d = dot(r, r);
      if (d < d1) { d2 = d1; d1 = d; } else if (d < d2) d2 = d;
    }
  return sqrt(d2) - sqrt(d1);
}
// heat 0..1 -> linear fire colour: soot, deep red, orange, yellow, white-hot.
vec3 fireRamp(float h) {
  h = clamp(h, 0.0, 1.0);
  vec3 c = mix(vec3(0.035, 0.026, 0.024), vec3(0.42, 0.025, 0.006), smoothstep(0.0, 0.3, h));
  c = mix(c, vec3(1.0, 0.2, 0.012), smoothstep(0.24, 0.55, h));
  c = mix(c, vec3(1.0, 0.56, 0.08), smoothstep(0.52, 0.8, h));
  c = mix(c, vec3(1.0, 0.93, 0.7), smoothstep(0.8, 1.0, h));
  return c;
}
// HDR lift of the hottest parts (above display white: the bloom path glows there, the plain path clips).
vec3 fireHot(float h, float k) { return fireRamp(h) * (1.0 + k * h * h * h); }`;

const FOG_VERT = /* glsl */ `varying float vFogDepth;`;
const FOG_FRAG = /* glsl */ `
#ifdef USE_FOG
uniform vec3 fogColor;
uniform float fogNear;
uniform float fogFar;
uniform float fogDensity;
#endif
varying float vFogDepth;
vec3 fogged(vec3 c) {
#ifdef USE_FOG
  #ifdef FOG_EXP2
  float f = 1.0 - exp(-fogDensity * fogDensity * vFogDepth * vFogDepth);
  #else
  float f = smoothstep(fogNear, fogFar, vFogDepth);
  #endif
  return mix(c, fogColor, f);
#else
  return c;
#endif
}`;

/** Premultiplied output: `add` 0 = normal blend, 1 = additive (blendSrc One, blendDst OneMinusSrcAlpha). */
const OUT_FRAG = /* glsl */ `
  col = fogged(col);
  gl_FragColor = vec4(col, 1.0);
  #include <colorspace_fragment>
  gl_FragColor = vec4(gl_FragColor.rgb * a, a * (1.0 - add));`;

function premulMaterial(vert: string, frag: string, uniforms: Record<string, THREE.IUniform>, side: THREE.Side = THREE.DoubleSide): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    fog: true,
    side,
    transparent: true,
    depthWrite: false,
    depthTest: true,
    toneMapped: false,
    blending: THREE.CustomBlending,
    blendEquation: THREE.AddEquation,
    blendSrc: THREE.OneFactor,
    blendDst: THREE.OneMinusSrcAlphaFactor,
    blendSrcAlpha: THREE.OneFactor,
    blendDstAlpha: THREE.OneMinusSrcAlphaFactor,
    uniforms: THREE.UniformsUtils.merge([THREE.UniformsLib.fog, uniforms]),
    vertexShader: vert,
    fragmentShader: frag,
  });
}

/* ------------------------------------------------------------------ sprites */

const SPRITE_VERT = /* glsl */ `
attribute vec4 iPos;  // xyz, half width
attribute vec4 iDir;  // tongue: lean (xyz) + height; ember: direction + half length
attribute vec4 iMisc; // kind, life fraction, alpha, seed
attribute vec4 iExt;  // heat, additive share, spin, -
varying vec2 vP;
varying vec4 vMisc;
varying vec4 vExt;
${FOG_VERT}
void main() {
  vP = position.xy;
  vMisc = iMisc;
  vExt = iExt;
  float k = iMisc.x;
  vec4 mv;
  if (k < 0.5) {
    // Flame tongue: upright billboard (turns about the vertical only), base on the ground, tip leaning along iDir.
    vec3 right = normalize(vec3(viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0]));
    float v = position.y * 0.5 + 0.5;
    vec3 w = iPos.xyz + right * position.x * iPos.w + vec3(0.0, v * iDir.w, 0.0) + iDir.xyz * v * v;
    mv = viewMatrix * vec4(w, 1.0);
  } else if (k > 2.5 && k < 3.5) {
    // Ember: camera-facing streak along its motion.
    mv = viewMatrix * vec4(iPos.xyz, 1.0);
    vec2 a = (viewMatrix * vec4(iDir.xyz, 0.0)).xy;
    float l = length(a);
    a = l > 1e-4 ? a / l : vec2(0.0, 1.0);
    mv.xy += vec2(-a.y, a.x) * position.x * iPos.w + a * position.y * max(iDir.w, iPos.w);
  } else if (k > 5.5) {
    // Scorch: flat on the ground, turned by the spin.
    float c = cos(iExt.z), s = sin(iExt.z);
    vec2 o = mat2(c, s, -s, c) * position.xy * iPos.w;
    mv = viewMatrix * vec4(iPos.xyz + vec3(o.x, 0.0, o.y), 1.0);
  } else {
    mv = viewMatrix * vec4(iPos.xyz, 1.0);
    float c = cos(iExt.z), s = sin(iExt.z);
    mv.xy += mat2(c, s, -s, c) * position.xy * iPos.w;
    // Glows and cores sit a little toward the camera so the billows round them never swallow them.
    if (k > 3.5) mv.z += min(iPos.w * 0.6, 2.5);
  }
  vFogDepth = -mv.z;
  gl_Position = projectionMatrix * mv;
}`;

const SPRITE_FRAG = /* glsl */ `
uniform float uTime;
varying vec2 vP;
varying vec4 vMisc;
varying vec4 vExt;
${FIRE_GLSL}
${FOG_FRAG}
void main() {
  float kind = vMisc.x;
  float f = vMisc.y;
  float seed = vMisc.w;
  float heat = vExt.x;
  float add = vExt.y;
  vec2 p = vP;
  vec3 col;
  float a;
  if (kind < 0.5) {
    // Flame tongue: wide hot root, a licking, wavering body, a thin red-to-soot tip.
    float v = p.y * 0.5 + 0.5;
    float t = uTime * 2.6 + seed * 7.0;
    float x = p.x - (fNoise(vec2(v * 2.6 - t * 1.4, seed * 3.1)) - 0.5) * 0.9 * v;
    float n = fNoise(vec2(x * 2.2 + seed, v * 3.6 - t * 2.1));
    float w = pow(max(0.0, 1.0 - v), 0.75) * smoothstep(-0.1, 0.22, v) * (0.62 + 0.5 * n);
    float e = w - abs(x);
    if (e <= 0.0) discard;
    float core = smoothstep(0.0, 0.75, e / max(w, 1e-3));
    float h = heat * (1.05 - 0.75 * v) * (0.5 + 0.55 * core) + 0.12 * (n - 0.5);
    col = fireHot(h, 1.0);
    a = smoothstep(0.0, 0.1, e) * (1.0 - smoothstep(0.62, 1.0, v + 0.2 * n));
    add *= smoothstep(0.35, 0.8, h);
  } else if (kind < 1.5) {
    // Fire billow: a lumpy churning ball; hot heart, cooler rim.
    float r = length(p);
    float n = fFbm(p * 2.1 + vec2(seed * 5.0, seed - uTime * 1.6));
    float e = 0.6 + 0.34 * n - r;
    if (e <= 0.0) discard;
    float h = heat * (0.55 + 0.65 * smoothstep(0.0, 0.45, e)) + 0.14 * (n - 0.5);
    col = fireHot(h, 0.9);
    a = smoothstep(0.0, 0.16, e);
    add *= smoothstep(0.3, 0.75, h);
  } else if (kind < 2.5) {
    // Smoke: a dark lumpy billow, warm-lit from below while it is fresh.
    float r = length(p);
    float n = fFbm(p * 1.7 + vec2(seed * 3.0, -uTime * 0.5));
    float e = 0.55 + 0.38 * n - r;
    if (e <= 0.0) discard;
    col = mix(vec3(0.03, 0.026, 0.026), vec3(0.16, 0.14, 0.14), n) + fireRamp(heat) * heat * 0.5 * smoothstep(0.1, -0.5, p.y);
    a = smoothstep(0.0, 0.35, e) * 0.9;
    add = 0.0;
  } else if (kind < 3.5) {
    // Ember: a hot streak, bright head, cooling tail.
    float t = (1.0 - p.y) * 0.5;
    float hw = mix(1.0, 0.2, t);
    float e = hw - abs(p.x);
    float cap = 1.0 - smoothstep(0.7, 1.0, abs(p.y));
    if (e <= 0.0 || cap <= 0.0) discard;
    float h = heat * (0.9 - 0.4 * t);
    col = fireHot(h, 1.6);
    a = cap * smoothstep(0.0, 0.35, e / hw) * mix(1.0, 0.35, t);
  } else if (kind < 4.5) {
    // Glow: a soft halo (carries a hot core's brightness where there is no bloom).
    float r = length(p);
    if (r >= 1.0) discard;
    col = fireRamp(heat);
    a = pow(1.0 - r, 2.2);
  } else if (kind < 5.5) {
    // Fireball core: a white-hot heart, licking yellow-orange edges that churn round it.
    float r = length(p);
    float ang = atan(p.y, p.x);
    float n = fFbm(vec2(ang * 1.7 + seed, r * 2.5 - uTime * 4.5));
    float e = 0.7 + 0.26 * n - r;
    if (e <= 0.0) discard;
    float h = heat * mix(0.5, 1.06, smoothstep(0.0, 0.5, e));
    col = fireHot(h, 2.2);
    a = smoothstep(0.0, 0.08, e);
    add *= smoothstep(0.05, 0.35, e);
  } else {
    // Scorch: a cracked burn, glowing while hot, charring to black and fading out.
    float r = length(p);
    float n = fFbm(p * 2.6 + seed * 4.0);
    float e = 0.66 + 0.3 * n - r;
    if (e <= 0.0) discard;
    vec2 q = p * 3.2 + (vec2(fNoise(p * 4.0 + seed), fNoise(p * 4.0 - seed)) - 0.5) * 0.8 + seed;
    float crack = (1.0 - smoothstep(0.0, 0.05 + 0.1 * heat, fCrack(q))) * smoothstep(0.75, 0.2, r);
    float glow = heat * (crack * 0.95 + 0.55 * smoothstep(0.5, 0.0, r)) * (0.85 + 0.15 * sin(uTime * 9.0 + seed * 20.0 + r * 8.0));
    glow = clamp(glow, 0.0, 1.0);
    col = mix(vec3(0.03, 0.022, 0.02) + 0.05 * n, fireHot(0.42 + 0.58 * glow, 0.8), glow);
    a = smoothstep(0.0, 0.22, e) * (0.62 + 0.3 * n);
    add = 0.55 * glow;
  }
  a *= vMisc.z;
  if (a < 0.004) discard;
  ${OUT_FRAG}
}`;

let quadAttr: THREE.BufferAttribute | null = null;

/** The shared fire sprite material (both batches share the program; the ground batch only adds a polygon offset). */
function spriteMaterial(ground: boolean): THREE.ShaderMaterial {
  const m = premulMaterial(SPRITE_VERT, SPRITE_FRAG, { uTime: { value: 0 } });
  if (ground) {
    m.polygonOffset = true;
    m.polygonOffsetFactor = -2;
    m.polygonOffsetUnits = -4;
  }
  return m;
}

/**
 * A pooled batch of procedural fire sprites (see the file comment). emit() a particle (it lives `life` s, moves with
 * its velocity, gravity and drag, grows s0 -> s1 and cools heat h0 -> h1), draw() a one-frame sprite (call before
 * this frame's update()), update() once a frame.
 */
export class FireSprites {
  readonly mesh: THREE.Mesh;
  private readonly mat: THREE.ShaderMaterial;
  private readonly geo: THREE.InstancedBufferGeometry;
  private readonly aPos: THREE.InstancedBufferAttribute;
  private readonly aDir: THREE.InstancedBufferAttribute;
  private readonly aMisc: THREE.InstancedBufferAttribute;
  private readonly aExt: THREE.InstancedBufferAttribute;
  private readonly attrs: readonly THREE.InstancedBufferAttribute[];
  n = 0;
  private readonly cap: number;
  private readonly px: Float32Array; private readonly py: Float32Array; private readonly pz: Float32Array;
  private readonly vx: Float32Array; private readonly vy: Float32Array; private readonly vz: Float32Array;
  private readonly dx: Float32Array; private readonly dy: Float32Array; private readonly dz: Float32Array;
  private readonly len: Float32Array;
  private readonly age: Float32Array; private readonly life: Float32Array;
  private readonly s0: Float32Array; private readonly s1: Float32Array;
  private readonly h0: Float32Array; private readonly h1: Float32Array;
  private readonly add: Float32Array; private readonly alpha: Float32Array;
  private readonly grav: Float32Array; private readonly drag: Float32Array;
  private readonly seed: Float32Array; private readonly spin: Float32Array; private readonly spinV: Float32Array;
  private readonly kind: Uint8Array;
  /** One-frame sprites: kind, x, y, z, size, heat, add, alpha. */
  private readonly imm = new Float32Array(MAX_IMM * 8);
  private nImm = 0;
  private time = 0;

  constructor(scene: THREE.Scene | null, cap: number, ground = false, order = 5) {
    this.cap = cap;
    const f = () => new Float32Array(cap);
    this.px = f(); this.py = f(); this.pz = f(); this.vx = f(); this.vy = f(); this.vz = f();
    this.dx = f(); this.dy = f(); this.dz = f(); this.len = f(); this.age = f(); this.life = f();
    this.s0 = f(); this.s1 = f(); this.h0 = f(); this.h1 = f(); this.add = f(); this.alpha = f();
    this.grav = f(); this.drag = f(); this.seed = f(); this.spin = f(); this.spinV = f();
    this.kind = new Uint8Array(cap);
    const g = (this.geo = new THREE.InstancedBufferGeometry());
    if (!quadAttr) quadAttr = new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0]), 3);
    g.setAttribute('position', quadAttr);
    g.setIndex([0, 1, 2, 0, 2, 3]);
    g.instanceCount = 0;
    const total = cap + MAX_IMM;
    const attr = (name: string): THREE.InstancedBufferAttribute => {
      const a = new THREE.InstancedBufferAttribute(new Float32Array(total * 4), 4);
      a.setUsage(THREE.DynamicDrawUsage);
      g.setAttribute(name, a);
      return a;
    };
    this.aPos = attr('iPos');
    this.aDir = attr('iDir');
    this.aMisc = attr('iMisc');
    this.aExt = attr('iExt');
    this.attrs = [this.aPos, this.aDir, this.aMisc, this.aExt];
    this.mat = spriteMaterial(ground);
    const mesh = (this.mesh = new THREE.Mesh(g, this.mat));
    mesh.frustumCulled = false;
    mesh.matrixAutoUpdate = false;
    mesh.renderOrder = order;
    mesh.visible = false;
    mesh.name = ground ? 'fx-fire-ground' : 'fx-fire';
    mesh.raycast = () => {};
    scene?.add(mesh);
  }

  /** fxScale-thinned count: LOW keeps half (probabilistic for the fractional part, so small counts still show). */
  static scaled(count: number): number {
    const v = count * currentPreset().fxScale;
    const whole = Math.floor(v);
    return whole + (Math.random() < v - whole ? 1 : 0);
  }

  private slot(): number {
    if (this.n < this.cap) return this.n++;
    let best = 0;
    let bf = -1;
    for (let k = 0; k < 6; k++) {
      const i = (Math.random() * this.cap) | 0;
      const f = this.age[i] / this.life[i];
      if (f > bf) {
        bf = f;
        best = i;
      }
    }
    return best;
  }

  /** A particle; returns its slot (for dir()). `grav` < 0 rises; `drag` per second; heat h0 -> h1 over its life. */
  emit(
    kind: number, x: number, y: number, z: number, vx: number, vy: number, vz: number, life: number,
    s0: number, s1: number, h0: number, h1: number, add: number, alpha: number, grav = 0, drag = 0,
  ): number {
    const i = this.slot();
    this.kind[i] = kind;
    this.px[i] = x; this.py[i] = y; this.pz[i] = z;
    this.vx[i] = vx; this.vy[i] = vy; this.vz[i] = vz;
    this.age[i] = 0; this.life[i] = Math.max(0.02, life);
    this.s0[i] = s0; this.s1[i] = s1; this.h0[i] = h0; this.h1[i] = h1;
    this.add[i] = add; this.alpha[i] = alpha; this.grav[i] = grav; this.drag[i] = drag;
    this.seed[i] = Math.random() * 6.283;
    this.spin[i] = Math.random() * 6.283;
    this.spinV[i] = (Math.random() - 0.5) * 2.4;
    this.dx[i] = 0; this.dy[i] = 0; this.dz[i] = 0; this.len[i] = 0;
    return i;
  }

  /** Tongue: lean of its tip (m, xyz) and height (m). Ember: streak half length (m; it follows its velocity). */
  dir(i: number, dx: number, dy: number, dz: number, len: number): void {
    this.dx[i] = dx; this.dy[i] = dy; this.dz[i] = dz; this.len[i] = len;
  }

  /** A sprite for this frame only (a travelling fireball's core and halo, a glowing blade). */
  draw(kind: number, x: number, y: number, z: number, size: number, heat: number, add: number, alpha: number): void {
    if (this.nImm >= MAX_IMM) return;
    const o = this.nImm++ * 8;
    const m = this.imm;
    m[o] = kind; m[o + 1] = x; m[o + 2] = y; m[o + 3] = z; m[o + 4] = size; m[o + 5] = heat; m[o + 6] = add; m[o + 7] = alpha;
  }

  update(dt: number): void {
    this.time += dt;
    this.mat.uniforms.uTime.value = this.time % 1000;
    const { px, py, pz, vx, vy, vz, dx, dy, dz, len, age, life, s0, s1, h0, h1, add, alpha, grav, drag, seed, spin, spinV, kind } = this;
    const P = this.aPos.array as Float32Array;
    const D = this.aDir.array as Float32Array;
    const M = this.aMisc.array as Float32Array;
    const E = this.aExt.array as Float32Array;
    let i = 0;
    while (i < this.n) {
      age[i] += dt;
      if (age[i] >= life[i]) {
        this.kill(i);
        continue;
      }
      const k = kind[i];
      const f = age[i] / life[i];
      const dr = Math.max(0, 1 - drag[i] * dt);
      vx[i] *= dr; vz[i] *= dr;
      vy[i] = vy[i] * dr - grav[i] * dt;
      px[i] += vx[i] * dt; py[i] += vy[i] * dt; pz[i] += vz[i] * dt;
      spin[i] += spinV[i] * dt;
      // Shape envelopes: tongues lick up and die back, billows swell, smoke breathes in, scorch fades slowly.
      let s = s0[i] + (s1[i] - s0[i]) * (k === K_PUFF || k === K_SMOKE ? 1 - (1 - f) * (1 - f) : f);
      let env: number;
      let l = len[i];
      if (k === K_TONGUE) {
        const grow = Math.min(1, f * 5);
        env = 1 - f * f;
        l *= grow * (1 - 0.45 * f * f);
        s *= 0.7 + 0.3 * grow;
      } else if (k === K_PUFF) env = Math.min(1, f * 12) * (1 - f) ** 1.1;
      else if (k === K_SMOKE) env = Math.min(1, f * 4) * (1 - f) ** 1.3;
      else if (k === K_GLOW) env = (1 - f) ** 2;
      else if (k === K_SCORCH) env = Math.min(1, f * 30) * Math.min(1, (1 - f) * 3);
      else env = 1 - f * f;
      let ddx = dx[i], ddy = dy[i], ddz = dz[i];
      if (k === K_EMBER) {
        const sp = Math.hypot(vx[i], vy[i], vz[i]);
        if (sp > 0.01) {
          ddx = vx[i] / sp; ddy = vy[i] / sp; ddz = vz[i] / sp;
        }
        l = len[i] * Math.min(1.6, 0.3 + sp * 0.08);
      }
      const h = i * 4;
      P[h] = px[i]; P[h + 1] = py[i]; P[h + 2] = pz[i]; P[h + 3] = s;
      D[h] = ddx; D[h + 1] = ddy; D[h + 2] = ddz; D[h + 3] = l;
      M[h] = k; M[h + 1] = f; M[h + 2] = alpha[i] * env; M[h + 3] = seed[i];
      E[h] = h0[i] + (h1[i] - h0[i]) * f; E[h + 1] = add[i]; E[h + 2] = spin[i]; E[h + 3] = 0;
      i++;
    }
    let n = this.n;
    const m = this.imm;
    for (let j = 0; j < this.nImm; j++) {
      const o = j * 8;
      const h = n * 4;
      P[h] = m[o + 1]; P[h + 1] = m[o + 2]; P[h + 2] = m[o + 3]; P[h + 3] = m[o + 4];
      D[h] = 0; D[h + 1] = 0; D[h + 2] = 0; D[h + 3] = 0;
      M[h] = m[o]; M[h + 1] = 0; M[h + 2] = m[o + 7]; M[h + 3] = (j * 1.37) % 6.283;
      E[h] = m[o + 5]; E[h + 1] = m[o + 6]; E[h + 2] = this.time * 1.7 + j; E[h + 3] = 0;
      n++;
    }
    this.nImm = 0;
    this.finish(n);
  }

  private finish(n: number): void {
    this.geo.instanceCount = n;
    this.mesh.visible = n > 0;
    if (n <= 0) return;
    for (const a of this.attrs) {
      a.clearUpdateRanges();
      a.addUpdateRange(0, n * 4);
      a.needsUpdate = true;
    }
  }

  clear(): void {
    this.n = 0;
    this.nImm = 0;
    this.finish(0);
  }

  private kill(i: number): void {
    const l = --this.n;
    if (i === l) return;
    this.kind[i] = this.kind[l];
    this.px[i] = this.px[l]; this.py[i] = this.py[l]; this.pz[i] = this.pz[l];
    this.vx[i] = this.vx[l]; this.vy[i] = this.vy[l]; this.vz[i] = this.vz[l];
    this.dx[i] = this.dx[l]; this.dy[i] = this.dy[l]; this.dz[i] = this.dz[l]; this.len[i] = this.len[l];
    this.age[i] = this.age[l]; this.life[i] = this.life[l]; this.s0[i] = this.s0[l]; this.s1[i] = this.s1[l];
    this.h0[i] = this.h0[l]; this.h1[i] = this.h1[l]; this.add[i] = this.add[l]; this.alpha[i] = this.alpha[l];
    this.grav[i] = this.grav[l]; this.drag[i] = this.drag[l];
    this.seed[i] = this.seed[l]; this.spin[i] = this.spin[l]; this.spinV[i] = this.spinV[l];
  }
}

/* ------------------------------------------------------------------ surface shaders */

/** Vertex shader of the mesh effects: local position (rings / discs read xz, walls / domes the rest), view-space
 *  normal and view vector (the domes' rim), fog depth. */
const SURF_VERT = /* glsl */ `
varying vec3 vL;
varying vec2 vUv;
varying vec3 vN;
varying vec3 vV;
${FOG_VERT}
void main() {
  vL = position;
  vUv = uv;
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  vN = normalize(normalMatrix * normal);
  vV = -mv.xyz;
  vFogDepth = -mv.z;
  gl_Position = projectionMatrix * mv;
}`;

/** The reach mask (per-angle share of the radius the attack reaches: a deck edge cuts it). */
const MASK_GLSL = /* glsl */ `
uniform float uReach[${MASK_N}];
uniform float uK;
float reachMask(vec2 xz) {
  float ang = atan(xz.x, xz.y);
  if (ang < 0.0) ang += 6.2831853;
  float u = ang / 6.2831853 * ${MASK_N}.0;
  int i0 = int(floor(u)) % ${MASK_N};
  int i1 = (i0 + 1) % ${MASK_N};
  float r = mix(uReach[i0], uReach[i1], fract(u));
  return smoothstep(r + 0.03, r - 0.03, uK);
}`;

const RING_FRAG = /* glsl */ `
uniform float uTime;
uniform float uAlpha;
uniform float uHeat;
uniform float uWidth;
uniform float uSeed;
varying vec3 vL;
varying vec2 vUv;
varying vec3 vN;
varying vec3 vV;
${FIRE_GLSL}
${MASK_GLSL}
${FOG_FRAG}
void main() {
  vec2 xz = vL.xz;
  float r = length(xz);
  float ang = atan(xz.x, xz.y);
  float n = fFbm(vec2(ang * 7.0 + uSeed, r * 5.0 - uTime * 2.5));
  float d = (1.0 - r) / uWidth + 0.25 * (n - 0.5);
  if (d < -0.05 || d > 1.0) discard;
  // a white-hot leading edge, a molten band behind it cooling to sooty red, broken up by the noise
  float edge = 1.0 - smoothstep(0.0, 0.1 + 0.06 * n, abs(d - 0.02));
  float band = (1.0 - smoothstep(0.35, 1.0, d)) * smoothstep(-0.05, 0.03, d) * (0.55 + 0.6 * n);
  float h = uHeat * (0.74 - 0.72 * clamp(d, 0.0, 1.0)) * (0.7 + 0.45 * n);
  vec3 col = mix(fireHot(h, 0.8), fireHot(0.86 * uHeat, 0.9), edge);
  float a = clamp(max(band, edge), 0.0, 1.0) * uAlpha * reachMask(xz);
  float add = 0.08 + 0.5 * edge;
  ${OUT_FRAG}
}`;

const WALL_FRAG = /* glsl */ `
uniform float uTime;
uniform float uAlpha;
uniform float uHeat;
uniform float uSwirl;
uniform float uTwist;
uniform float uReps;
uniform float uFall;
uniform float uSeed;
uniform float uBands;
varying vec3 vL;
varying vec2 vUv;
varying vec3 vN;
varying vec3 vV;
${FIRE_GLSL}
${MASK_GLSL}
${FOG_FRAG}
void main() {
  float y = vUv.y;
  float x = vUv.x * uReps + y * uTwist + uTime * uSwirl + uSeed;
  float n = fFbm(vec2(x, y * 2.4 - uTime * 2.2));
  float n2 = fNoise(vec2(x * 2.7, y * 5.5 - uTime * 4.2));
  // licking tongues: the flame thins out with height and breaks up into separate tongues
  float tongue = n * 0.85 + n2 * 0.4 - y * uFall - 0.12;
  // spiral bands winding up a tornado (0 on the walls)
  tongue += uBands * (sin((vUv.x * 3.0 + y * uTwist * 0.5) * 6.2831853 - uTime * uSwirl * 3.0) * 0.5 + 0.1);
  if (tongue <= 0.0) discard;
  float h = uHeat * (1.05 - 0.7 * y) * (0.55 + 0.7 * smoothstep(0.0, 0.45, tongue));
  vec3 col = fireHot(h, 0.9);
  float a = smoothstep(0.0, 0.16, tongue) * smoothstep(0.0, 0.08, y) * uAlpha * reachMask(vL.xz);
  float add = 0.08 + 0.4 * smoothstep(0.6, 1.0, h);
  ${OUT_FRAG}
}`;

const DOME_FRAG = /* glsl */ `
uniform float uTime;
uniform float uAlpha;
uniform float uHeat;
uniform float uSeed;
varying vec3 vL;
varying vec2 vUv;
varying vec3 vN;
varying vec3 vV;
${FIRE_GLSL}
${FOG_FRAG}
void main() {
  float ang = atan(vL.x, vL.z);
  // churning lumps: two octave bands of noise rolling up the surface (seamless round it)
  vec2 cs = vec2(cos(ang), sin(ang));
  float n = 0.5 * (fFbm(vec2(cs.x * 3.0 + uSeed, vL.y * 3.4 - uTime * 1.3)) + fFbm(vec2(cs.y * 3.0 - uSeed, vL.y * 3.4 - uTime * 1.3 + 5.0)));
  float n2 = 0.5 * (fFbm(vec2(cs.x * 7.0, vL.y * 7.5 - uTime * 2.4) + 3.0) + fFbm(vec2(cs.y * 7.0, vL.y * 7.5 - uTime * 2.4) + 9.0));
  float lump = n * 0.75 + n2 * 0.5;
  float facing = abs(dot(normalize(vN), normalize(vV)));
  // dissolves into ragged holes as it dies
  float dis = lump + 0.12 - (1.0 - uAlpha) * 1.0;
  if (dis <= 0.0) discard;
  float h = uHeat * (0.1 + 1.05 * smoothstep(0.25, 0.8, lump)) * (1.0 - 0.25 * vL.y) * (0.8 + 0.3 * facing);
  vec3 col = fireHot(h, 0.9);
  // soft, ragged silhouette (no hard bubble rim): fades out where the surface turns edge-on
  float a = smoothstep(0.0, 0.12, dis) * (0.18 + 0.82 * smoothstep(0.32, 0.62, lump)) * smoothstep(0.05, 0.5, facing + 0.25 * (lump - 0.5)) * min(1.0, uAlpha * 1.6);
  float add = 0.06 + 0.35 * smoothstep(0.6, 1.0, h);
  ${OUT_FRAG}
}`;

const HEAT_DISC_FRAG = /* glsl */ `
uniform float uTime;
uniform float uAlpha;
uniform float uHeat;
uniform float uR;
varying vec3 vL;
varying vec2 vUv;
varying vec3 vN;
varying vec3 vV;
${FIRE_GLSL}
${FOG_FRAG}
void main() {
  vec2 p = vL.xz / uR;
  float r = length(p);
  float n = fFbm(p * 3.4 + 3.1);
  float edge = 1.0 - r + 0.07 * (n - 0.5);
  if (edge <= 0.0) discard;
  // magma cracks between charring plates; the rim is the flame front and burns hottest
  vec2 w = (vec2(fNoise(p * 5.0 + 2.0), fNoise(p * 5.0 - 4.0)) - 0.5) * 0.9;
  float big = fCrack(p * 5.5 + w);
  float fine = fCrack(p * 13.0 + w * 2.0 + 9.0);
  float crack = (1.0 - smoothstep(0.0, 0.05 + 0.07 * uHeat, big)) + 0.55 * (1.0 - smoothstep(0.0, 0.05 + 0.05 * uHeat, fine)) * uHeat;
  float flick = 0.75 + 0.25 * fNoise(p * 4.0 + vec2(uTime * 1.7, -uTime * 1.3));
  float rim = 1.0 - smoothstep(0.0, 0.1, edge);
  float glow = clamp(uHeat * (crack * 0.9 + 0.3 * (1.0 - r) + 0.8 * rim) * flick, 0.0, 1.0);
  vec3 col = mix(vec3(0.03, 0.022, 0.02) + 0.06 * n, fireHot(0.38 + 0.55 * glow, 0.7), glow);
  float a = smoothstep(0.0, 0.05, edge) * uAlpha * (0.5 + 0.38 * n + 0.3 * glow);
  float add = 0.5 * glow;
  ${OUT_FRAG}
}`;

const reachUniform = () => ({ value: new Array<number>(MASK_N).fill(2) });

/** The FIRESTORM burning ground's material (for the field's GroundDisc): set uR (m), uHeat 1 (fresh magma) -> 0
 *  (cold char), uAlpha and uTime each frame. */
export function heatDiscMaterial(): THREE.ShaderMaterial {
  const m = premulMaterial(SURF_VERT, HEAT_DISC_FRAG, { uTime: { value: 0 }, uAlpha: { value: 0 }, uHeat: { value: 1 }, uR: { value: 10 } }, THREE.FrontSide);
  m.polygonOffset = true;
  m.polygonOffsetFactor = -1;
  m.polygonOffsetUnits = -2;
  return m;
}

const ease3 = (k: number) => 1 - (1 - k) ** 3;

/* ------------------------------------------------------------------ rings */

/** Rings float this far over the ground they are spawned on (clear of the snow's bumps; polygon offset does the rest). */
const RING_LIFT = 0.1;

interface Ring { mesh: THREE.Mesh; mat: THREE.ShaderMaterial; t: number; dur: number; R: number; heat: number }

/** Expanding molten ground waves (see the file comment). */
class MoltenRings {
  private readonly rings: Ring[] = [];

  constructor(scene: THREE.Scene) {
    const geo = new THREE.RingGeometry(0.45, 1, 128, 1);
    geo.rotateX(-Math.PI / 2);
    for (let i = 0; i < N_RINGS; i++) {
      const mat = premulMaterial(SURF_VERT, RING_FRAG, { uTime: { value: 0 }, uAlpha: { value: 0 }, uHeat: { value: 1 }, uWidth: { value: 0.3 }, uSeed: { value: 0 }, uReach: reachUniform(), uK: { value: 0 } });
      mat.polygonOffset = true;
      mat.polygonOffsetFactor = -2;
      mat.polygonOffsetUnits = -4;
      const mesh = new THREE.Mesh(geo, mat);
      mesh.renderOrder = 3;
      mesh.frustumCulled = false;
      mesh.visible = false;
      scene.add(mesh);
      this.rings.push({ mesh, mat, t: 0, dur: 1, R: 1, heat: 1 });
    }
  }

  /** A wave on the ground at (x, y, z) out to R m over `dur` s; `width` = the molten band as a share of the radius;
   *  `reach` = a reach mask (null: all round). */
  spawn(x: number, y: number, z: number, R: number, dur: number, heat: number, width: number, reach: Float32Array | null): void {
    let w = this.rings[0];
    for (const v of this.rings) {
      if (!v.mesh.visible) {
        w = v;
        break;
      }
      if (v.t / v.dur > w.t / w.dur) w = v;
    }
    w.t = 0;
    w.dur = dur;
    w.R = R;
    w.heat = heat;
    w.mesh.position.set(x, y + RING_LIFT, z);
    w.mesh.visible = true;
    const u = w.mat.uniforms;
    u.uWidth.value = Math.min(0.55, width);
    u.uSeed.value = Math.random() * 50;
    const arr = u.uReach.value as number[];
    for (let i = 0; i < MASK_N; i++) arr[i] = reach ? reach[i] : 2;
    this.step(w, 0, 0);
  }

  private step(w: Ring, dt: number, time: number): void {
    w.t += dt;
    const k = w.t / w.dur;
    if (k >= 1) {
      w.mesh.visible = false;
      return;
    }
    const e = ease3(k);
    w.mesh.scale.setScalar(Math.max(0.05, w.R * e));
    const u = w.mat.uniforms;
    u.uTime.value = time;
    u.uK.value = e;
    u.uAlpha.value = Math.min(1, (1 - k) * 2.2) * Math.min(1, k * 25 + 0.2);
    u.uHeat.value = w.heat * (1 - 0.45 * k);
  }

  update(dt: number, time: number): void {
    for (const w of this.rings) if (w.mesh.visible) this.step(w, dt, time);
  }

  clear(): void {
    for (const w of this.rings) w.mesh.visible = false;
  }

  get root(): THREE.Object3D {
    return this.rings[0].mesh;
  }
}

/* ------------------------------------------------------------------ walls / columns */

function wallMaterial(): THREE.ShaderMaterial {
  return premulMaterial(SURF_VERT, WALL_FRAG, {
    uTime: { value: 0 }, uAlpha: { value: 0 }, uHeat: { value: 1 }, uSwirl: { value: 0.1 }, uTwist: { value: 0 }, uReps: { value: 9 },
    uFall: { value: 1.1 }, uSeed: { value: 0 }, uBands: { value: 0 }, uReach: reachUniform(), uK: { value: 0 },
  });
}

interface Wall { mesh: THREE.Mesh; mat: THREE.ShaderMaterial; t: number; dur: number; R: number; H: number; heat: number; grow: number }

/** Expanding rings of rising flame (see the file comment). */
class FlameWalls {
  private readonly walls: Wall[] = [];

  constructor(scene: THREE.Scene) {
    const geo = new THREE.CylinderGeometry(1, 1, 1, 96, 3, true);
    geo.translate(0, 0.5, 0);
    for (let i = 0; i < N_WALLS; i++) {
      const mat = wallMaterial();
      const mesh = new THREE.Mesh(geo, mat);
      mesh.renderOrder = 4;
      mesh.frustumCulled = false;
      mesh.visible = false;
      scene.add(mesh);
      this.walls.push({ mesh, mat, t: 0, dur: 1, R: 1, H: 1, heat: 1, grow: 0.3 });
    }
  }

  /** A flame wall round (x, y, z) sweeping out to R m in `grow` x `dur` s, H m tall, then burning down. */
  spawn(x: number, y: number, z: number, R: number, H: number, dur: number, grow: number, heat: number, reach: Float32Array | null): void {
    let w = this.walls[0];
    for (const v of this.walls) {
      if (!v.mesh.visible) {
        w = v;
        break;
      }
      if (v.t / v.dur > w.t / w.dur) w = v;
    }
    Object.assign(w, { t: 0, dur, R, H, heat, grow });
    w.mesh.position.set(x, y - 0.25, z);
    w.mesh.visible = true;
    const u = w.mat.uniforms;
    u.uSeed.value = Math.random() * 40;
    u.uReps.value = Math.max(6, Math.round(R * 1.6));
    u.uSwirl.value = 0.35;
    const arr = u.uReach.value as number[];
    for (let i = 0; i < MASK_N; i++) arr[i] = reach ? reach[i] : 2;
    this.step(w, 0, 0);
  }

  private step(w: Wall, dt: number, time: number): void {
    w.t += dt;
    const k = w.t / w.dur;
    if (k >= 1) {
      w.mesh.visible = false;
      return;
    }
    const e = ease3(Math.min(1, k / w.grow));
    const r = Math.max(0.1, w.R * e);
    // rises with the sweep, then burns down from the top
    const hk = Math.min(1, k / (w.grow * 0.6)) * (1 - Math.max(0, (k - w.grow) / (1 - w.grow)) ** 1.5);
    w.mesh.scale.set(r, Math.max(0.05, w.H * hk), r);
    const u = w.mat.uniforms;
    u.uTime.value = time;
    u.uK.value = e;
    u.uAlpha.value = Math.min(1, (1 - k) * 3);
    u.uHeat.value = w.heat * (1 - 0.35 * k);
  }

  update(dt: number, time: number): void {
    for (const w of this.walls) if (w.mesh.visible) this.step(w, dt, time);
  }

  clear(): void {
    for (const w of this.walls) w.mesh.visible = false;
  }

  get root(): THREE.Object3D {
    return this.walls[0].mesh;
  }
}

/** Twisting fire tornadoes: an outer flame funnel and a hotter, tighter inner one per column. Posed each frame. */
class FireColumns {
  readonly outer: THREE.Mesh[] = [];
  readonly inner: THREE.Mesh[] = [];
  private readonly mats: THREE.ShaderMaterial[] = [];

  constructor(scene: THREE.Scene) {
    const geo = new THREE.CylinderGeometry(1, 0.18, 1, 28, 10, true);
    geo.translate(0, 0.5, 0);
    for (let i = 0; i < FS_COLUMNS; i++) {
      for (let l = 0; l < 2; l++) {
        const mat = wallMaterial();
        const u = mat.uniforms;
        u.uTwist.value = l ? 2.6 : 1.8;
        u.uReps.value = l ? 3 : 4;
        u.uSwirl.value = l ? 1.7 : 1.1;
        u.uFall.value = l ? 0.95 : 0.85;
        u.uBands.value = l ? 0.12 : 0.32;
        u.uSeed.value = i * 3.7 + l;
        const mesh = new THREE.Mesh(geo, mat);
        mesh.renderOrder = 4 + l;
        mesh.frustumCulled = false;
        mesh.visible = false;
        scene.add(mesh);
        (l ? this.inner : this.outer).push(mesh);
        this.mats.push(mat);
      }
    }
  }

  /** Column `i` at (x, y, z), `grow` 0..1 (height / girth), `heat`, spun to `spin` rad. */
  pose(i: number, x: number, y: number, z: number, grow: number, heat: number, spin: number, time: number): void {
    const o = this.outer[i];
    const n = this.inner[i];
    const on = grow > 0.02;
    o.visible = n.visible = on;
    if (!on) return;
    const H = FS_COL_H * (0.35 + 0.65 * grow);
    const R = FS_COL_TOP * (0.4 + 0.6 * grow);
    o.position.set(x, y - 0.2, z);
    n.position.copy(o.position);
    o.scale.set(R, H, R);
    n.scale.set(R * 0.55, H * 0.8, R * 0.55);
    o.rotation.y = spin;
    n.rotation.y = -spin * 1.3;
    const uo = this.mats[i * 2].uniforms;
    const ui = this.mats[i * 2 + 1].uniforms;
    uo.uTime.value = ui.uTime.value = time;
    uo.uAlpha.value = Math.min(1, grow * 1.4);
    ui.uAlpha.value = Math.min(1, grow * 1.4);
    uo.uHeat.value = heat * 0.78;
    ui.uHeat.value = heat;
  }

  clear(): void {
    for (const m of this.outer) m.visible = false;
    for (const m of this.inner) m.visible = false;
  }
}

/* ------------------------------------------------------------------ domes */

interface Dome { mesh: THREE.Mesh; mat: THREE.ShaderMaterial; t: number; dur: number; r0: number; r1: number; sy: number; y0: number; rise: number; heat: number }

/** Rising, swelling hemispheres of fire that dissolve into smoke (see the file comment). */
class FireDomes {
  private readonly domes: Dome[] = [];

  constructor(scene: THREE.Scene) {
    const geo = new THREE.SphereGeometry(1, 40, 16, 0, Math.PI * 2, 0, Math.PI * 0.5);
    for (let i = 0; i < N_DOMES; i++) {
      const mat = premulMaterial(SURF_VERT, DOME_FRAG, { uTime: { value: 0 }, uAlpha: { value: 0 }, uHeat: { value: 1 }, uSeed: { value: 0 } });
      const mesh = new THREE.Mesh(geo, mat);
      mesh.renderOrder = 4;
      mesh.frustumCulled = false;
      mesh.visible = false;
      scene.add(mesh);
      this.domes.push({ mesh, mat, t: 0, dur: 1, r0: 1, r1: 1, sy: 1, y0: 0, rise: 0, heat: 1 });
    }
  }

  /** A dome at (x, y, z) swelling r0 -> r1 m (height x `sy`) and rising `rise` m over `dur` s, cooling from `heat`. */
  spawn(x: number, y: number, z: number, r0: number, r1: number, sy: number, rise: number, dur: number, heat: number): void {
    let d = this.domes[0];
    for (const v of this.domes) {
      if (!v.mesh.visible) {
        d = v;
        break;
      }
      if (v.t / v.dur > d.t / d.dur) d = v;
    }
    Object.assign(d, { t: 0, dur, r0, r1, sy, y0: y, rise, heat });
    d.mesh.position.set(x, y, z);
    d.mesh.rotation.y = Math.random() * 6.28;
    d.mat.uniforms.uSeed.value = Math.random() * 30;
    d.mesh.visible = true;
    this.step(d, 0, 0);
  }

  private step(d: Dome, dt: number, time: number): void {
    d.t += dt;
    const k = d.t / d.dur;
    if (k >= 1) {
      d.mesh.visible = false;
      return;
    }
    const e = ease3(Math.min(1, k * 1.6));
    const r = d.r0 + (d.r1 - d.r0) * e;
    d.mesh.scale.set(r, r * d.sy, r);
    d.mesh.position.y = d.y0 + d.rise * (1 - (1 - k) ** 2);
    const u = d.mat.uniforms;
    u.uTime.value = time;
    u.uAlpha.value = (1 - k) ** 1.3;
    u.uHeat.value = d.heat * (1 - 0.85 * k ** 0.7);
  }

  update(dt: number, time: number): void {
    for (const d of this.domes) if (d.mesh.visible) this.step(d, dt, time);
  }

  clear(): void {
    for (const d of this.domes) d.mesh.visible = false;
  }

  get root(): THREE.Object3D {
    return this.domes[0].mesh;
  }
}

/* ------------------------------------------------------------------ the kit's effects */

/** Floor height under (x, z) for an effect cast from the floor at `fromY` (combat/shared.ts waveFloor). */
export type FireFloor = (x: number, z: number, fromY: number) => number;

const rnd = (a: number, b: number) => a + Math.random() * (b - a);

/**
 * Every Classic fire effect for one kit (combat/classic.ts builds it lazily on first use). The kit calls the effect
 * methods at the moments of its abilities and update() once a frame; nothing here touches gameplay.
 */
export class FireFx {
  readonly air: FireSprites;
  readonly ground: FireSprites;
  private readonly rings: MoltenRings;
  private readonly walls: FlameWalls;
  private readonly domes: FireDomes;
  private readonly cols: FireColumns;
  private time = 0;
  /** Inferno jet emit accumulators and the scorch timer. */
  private jetAcc = 0;
  private lickAcc = 0;
  private emberAcc = 0;
  private sootAcc = 0;
  private scorchT = 0;
  private fbAcc = 0;
  /** FIRESTORM state: centre, cast floor, field radius, time left, the reach mask, patches (x, y, z,
   *  rim flag; NaN y = off the level), tornado angles / radius shares and emit accumulators. */
  private sx = 0;
  private sy = 0;
  private sz = 0;
  private sR = 0;
  private sT = 0;
  private sClock = 0;
  private readonly reach = new Float32Array(MASK_N);
  private readonly patch = new Float32Array((FS_PATCHES_IN + FS_PATCHES_RIM) * 4);
  private readonly patchAcc = new Float32Array(FS_PATCHES_IN + FS_PATCHES_RIM);
  private readonly colA = new Float32Array(FS_COLUMNS);
  private readonly colR = new Float32Array(FS_COLUMNS);
  private readonly colAcc = new Float32Array(FS_COLUMNS);
  private rainAcc = 0;

  constructor(scene: THREE.Scene, private readonly floor: FireFloor) {
    this.ground = new FireSprites(scene, MAX_GROUND, true, 2);
    this.rings = new MoltenRings(scene);
    this.walls = new FlameWalls(scene);
    this.cols = new FireColumns(scene);
    this.domes = new FireDomes(scene);
    this.air = new FireSprites(scene, MAX_AIR, false, 5);
  }

  /* ---------------------------------------------------------------- Inferno */

  /**
   * One frame of the Inferno jet from the blade tip (x, groundY, z) along (fx, fz), `range` m, half-angle `half`
   * (rad): fire billows racing down the cone and cooling to red and soot, tongues licking up off the scorched ground
   * under it, embers, soot off the far end and charred patches left behind.
   */
  coneJet(dt: number, tx: number, ty: number, tz: number, fx: number, fz: number, range: number, half: number): void {
    const air = this.air;
    const sc = currentPreset().fxScale;
    const spread = Math.tan(half) * 0.8;
    const sp = range * JET_SPEED;
    this.jetAcc += dt * JET_RATE * sc;
    while (this.jetAcc >= 1) {
      this.jetAcc -= 1;
      const side = (Math.random() * 2 - 1) * spread;
      const up = (Math.random() * 2 - 1) * spread * 0.45 + 0.08;
      const v = sp * rnd(0.75, 1.1);
      const hot = Math.random();
      air.emit(K_PUFF, tx + fx * 0.5, ty + 0.95, tz + fz * 0.5, (fx + fz * side) * v, up * v, (fz - fx * side) * v,
        rnd(0.42, 0.6), rnd(0.3, 0.45), range * rnd(0.16, 0.24), 1.02 - 0.1 * hot, 0.14, 0.32, 0.95, -2, 1.6);
    }
    this.lickAcc += dt * JET_LICK_RATE * sc;
    while (this.lickAcc >= 1) {
      this.lickAcc -= 1;
      const k = rnd(0.25, 0.95) * range;
      const side = (Math.random() * 2 - 1) * k * Math.tan(half) * 0.7;
      const x = tx + fx * k + fz * side;
      const z = tz + fz * k - fx * side;
      const i = air.emit(K_TONGUE, x, this.floor(x, z, ty) + 0.05, z, fx * 1.5, 0, fz * 1.5, rnd(0.3, 0.5), rnd(0.35, 0.6), rnd(0.45, 0.7), 0.95, 0.75, 0.3, 0.95);
      air.dir(i, fx * 0.6, 0, fz * 0.6, rnd(1.1, 2.1));
    }
    this.emberAcc += dt * JET_EMBER_RATE * sc;
    while (this.emberAcc >= 1) {
      this.emberAcc -= 1;
      const k = rnd(0.2, 0.9) * range;
      const side = (Math.random() * 2 - 1) * k * spread;
      const i = air.emit(K_EMBER, tx + fx * k + fz * side, ty + rnd(0.6, 2), tz + fz * k - fx * side,
        fx * rnd(4, 9) + rnd(-2, 2), rnd(2, 6), fz * rnd(4, 9) + rnd(-2, 2), rnd(0.35, 0.65), 0.05, 0.03, 1, 0.55, 1, 1, -3, 1.5);
      air.dir(i, 0, 0, 0, 0.22);
    }
    this.sootAcc += dt * JET_SOOT_RATE * sc;
    while (this.sootAcc >= 1) {
      this.sootAcc -= 1;
      const k = range * rnd(0.8, 1.05);
      const side = (Math.random() * 2 - 1) * k * spread * 0.6;
      air.emit(K_SMOKE, tx + fx * k + fz * side, ty + rnd(1.8, 2.6), tz + fz * k - fx * side, fx * 2, rnd(1.5, 2.5), fz * 2,
        rnd(1, 1.4), rnd(0.9, 1.2), rnd(2.4, 3.2), 0.6, 0, 0, 0.55, -0.6, 0.8);
    }
    this.scorchT -= dt;
    if (this.scorchT <= 0) {
      this.scorchT = JET_SCORCH_EVERY;
      const k = range * rnd(0.3, 0.75);
      const side = (Math.random() * 2 - 1) * k * Math.tan(half) * 0.4;
      const x = tx + fx * k + fz * side;
      const z = tz + fz * k - fx * side;
      this.scorch(x, this.floor(x, z, ty), z, rnd(1.2, 1.9), 2.6, 0.75);
    }
  }

  /** A flat burn at (x, y, z): `size` m, `life` s, glowing from `heat` down to a black char. */
  scorch(x: number, y: number, z: number, size: number, life: number, heat: number): void {
    this.ground.emit(K_SCORCH, x, y + 0.05, z, 0, 0, 0, life, size, size * 1.08, heat, 0, 0.5, 0.92);
  }

  /**
   * This frame of the Inferno fireball, `u` 0..1 of its flight from the blade tip (ax, ay, az) to the blast point
   * (bx, by, bz) (ground heights): a white-hot core and halo lobbed along an arc, a shell of licking billows peeling
   * off it, a smoke trail and embers.
   */
  fireballFly(dt: number, u: number, ax: number, ay: number, az: number, bx: number, by: number, bz: number): void {
    const air = this.air;
    const e = u * u * (3 - 2 * u);
    const x = ax + (bx - ax) * e;
    const z = az + (bz - az) * e;
    const y = ay + 1.05 + (by + 1.4 - ay - 1.05) * e + Math.sin(Math.PI * u) * FB_LOB;
    let dx = bx - ax;
    let dz = bz - az;
    const d = Math.hypot(dx, dz) || 1;
    dx /= d;
    dz /= d;
    const grow = 0.55 + 0.45 * Math.min(1, u * 2.5);
    air.draw(K_GLOW, x, y, z, FB_HALO * grow, 0.85, 1, 0.6);
    air.draw(K_CORE, x, y, z, FB_CORE * grow, 1, 0.75, 1);
    const sc = currentPreset().fxScale;
    this.fbAcc += dt * FB_SHELL_RATE * sc;
    while (this.fbAcc >= 1) {
      this.fbAcc -= 1;
      const ox = rnd(-0.5, 0.5) * grow;
      const oy = rnd(-0.45, 0.45) * grow;
      const oz = rnd(-0.5, 0.5) * grow;
      air.emit(K_PUFF, x + ox, y + oy, z + oz, ox * 3 - dx * 4, oy * 3 + 1.2, oz * 3 - dz * 4, rnd(0.18, 0.3), 0.5 * grow, 0.95 * grow, 1, 0.35, 0.4, 1, -3, 2);
    }
    if (Math.random() < dt * FB_SMOKE_RATE * sc) {
      air.emit(K_SMOKE, x - dx * 0.7, y + 0.2, z - dz * 0.7, -dx * 1.5, 1.2, -dz * 1.5, rnd(0.7, 1), 0.45, rnd(1.2, 1.6), 0.7, 0, 0, 0.6, -0.8, 1);
    }
    if (Math.random() < dt * FB_EMBER_RATE * sc) {
      const i = air.emit(K_EMBER, x, y, z, -dx * rnd(3, 6) + rnd(-3, 3), rnd(0, 4), -dz * rnd(3, 6) + rnd(-3, 3), rnd(0.3, 0.5), 0.05, 0.03, 1, 0.6, 1, 1, 4, 1);
      this.air.dir(i, 0, 0, 0, 0.2);
    }
  }

  /** The fireball's blast at (x, groundY, z), radius R: a churning fire dome, a molten ground wave to R, billows,
   *  a rising fire column turning to smoke, embers, flames licking round the rim and a scorch that chars. */
  explosion(x: number, y: number, z: number, R: number): void {
    const air = this.air;
    this.domes.spawn(x, y, z, 1.1, R * 0.72, 0.9, 0.5, 0.8, 0.95);
    this.rings.spawn(x, y, z, R, 0.42, 1, 0.34, null);
    air.emit(K_GLOW, x, y + 1.3, z, 0, 0, 0, 0.26, R * 1.1, R * 1.5, 0.9, 0.7, 1, 0.4);
    const nb = FireSprites.scaled(16);
    for (let k = 0; k < nb; k++) {
      const a = (k / nb) * Math.PI * 2 + rnd(-0.2, 0.2);
      const v = rnd(5, 9);
      air.emit(K_PUFF, x, y + rnd(0.6, 1.4), z, Math.sin(a) * v, rnd(1, 4), Math.cos(a) * v, rnd(0.55, 0.85), rnd(0.7, 1), rnd(1.6, 2.3), 1.05, 0.12, 0.3, 1, -2.5, 3.2);
    }
    const nc = FireSprites.scaled(7);
    for (let k = 0; k < nc; k++) {
      air.emit(K_PUFF, x + rnd(-0.6, 0.6), y + 1, z + rnd(-0.6, 0.6), rnd(-1, 1), rnd(5, 9), rnd(-1, 1), rnd(0.8, 1.1), rnd(0.9, 1.2), rnd(2, 2.6), 1, 0.05, 0.3, 1, -1, 2);
    }
    const ns = FireSprites.scaled(7);
    for (let k = 0; k < ns; k++) {
      air.emit(K_SMOKE, x + rnd(-1, 1), y + rnd(1.5, 3), z + rnd(-1, 1), rnd(-1.2, 1.2), rnd(2.5, 4.5), rnd(-1.2, 1.2), rnd(1.4, 2), rnd(1, 1.4), rnd(3, 4.2), 0.7, 0, 0, 0.7, -0.4, 1.2);
    }
    this.embers(x, y + 1, z, 36, 9, 17);
    this.tongueRing(x, y, z, R * 0.55, R * 0.95, 12, 1.4, 2.6);
    this.scorch(x, y, z, R * 0.9, 4.5, 1);
  }

  /** A burst of `n` embers flung out and up from (x, y, z) at speed lo..hi. */
  private embers(x: number, y: number, z: number, n: number, lo: number, hi: number): void {
    const c = FireSprites.scaled(n);
    for (let k = 0; k < c; k++) {
      const a = Math.random() * Math.PI * 2;
      const v = rnd(lo, hi);
      const up = rnd(0.25, 0.95);
      const i = this.air.emit(K_EMBER, x, y, z, Math.sin(a) * v * (1 - up * 0.5), v * up, Math.cos(a) * v * (1 - up * 0.5), rnd(0.5, 1), 0.07, 0.04, 1, 0.5, 1, 1, 9, 0.8);
      this.air.dir(i, 0, 0, 0, 0.3);
    }
  }

  /** `n` flame tongues licking up between radius r0 and r1 round (x, y, z), height h0..h1 m (on the floor there). */
  private tongueRing(x: number, y: number, z: number, r0: number, r1: number, n: number, h0: number, h1: number): void {
    const c = FireSprites.scaled(n);
    for (let k = 0; k < c; k++) {
      const a = (k / c) * Math.PI * 2 + rnd(-0.25, 0.25);
      const r = rnd(r0, r1);
      const px = x + Math.sin(a) * r;
      const pz = z + Math.cos(a) * r;
      const py = this.floor(px, pz, y);
      if (Math.abs(py - y) > OFF_LEVEL) continue;
      const i = this.air.emit(K_TONGUE, px, py + 0.05, pz, 0, 0, 0, rnd(0.55, 0.9), rnd(0.5, 0.8), rnd(0.6, 0.9), 1, 0.7, 0.32, 1);
      this.air.dir(i, Math.sin(a) * 0.5, 0, Math.cos(a) * 0.5, rnd(h0, h1));
    }
  }

  /* ---------------------------------------------------------------- slams */

  /** A slam's heat wave at (x, groundY, z) out to `zone` m; `heat` 0..1 (the STREAK stacks warm it up). */
  slamWave(x: number, y: number, z: number, zone: number, heat: number): void {
    this.rings.spawn(x, y, z, zone * 1.05, 0.34 + 0.06 * heat, 0.55 + 0.45 * heat, 0.3 + 0.1 * heat, null);
    this.walls.spawn(x, y, z, zone * 1.05, 0.8 + 1.4 * heat, 0.42, 0.5, 0.6 + 0.4 * heat, null);
    if (heat > 0.5) this.scorch(x, y, z, zone * 0.55, 1.8, heat * 0.8);
    this.embers(x, y + 0.5, z, 6 + Math.round(14 * heat), 5, 9 + 5 * heat);
    if (heat > 0.7) this.tongueRing(x, y, z, zone * 0.6, zone, 6, 0.8, 1.4);
  }

  /** The STREAK SHOCKWAVE FINISHER at (x, groundY, z), slam zone `zone`: two molten waves (the outer one with a
   *  flame wall), a white-hot dome flash, a ring of flame tongues, embers and a cracked burn. */
  finisher(x: number, y: number, z: number, zone: number): void {
    this.rings.spawn(x, y, z, zone * 1.75, 0.9, 1, 0.24, null);
    this.rings.spawn(x, y, z, zone, 0.5, 1, 0.45, null);
    this.walls.spawn(x, y, z, zone * 1.75, 3, 0.95, 0.42, 1, null);
    this.domes.spawn(x, y, z, 0.6, zone * 0.55, 1, 0.3, 0.45, 1);
    this.air.emit(K_GLOW, x, y + 1.3, z, 0, 0, 0, 0.3, zone * 1.3, zone * 1.8, 0.9, 0.7, 1, 0.4);
    this.embers(x, y + 0.8, z, 50, 10, 19);
    this.tongueRing(x, y, z, zone * 0.7, zone * 1.1, 16, 1.4, 2.6);
    this.scorch(x, y, z, zone * 0.85, 4, 1);
  }

  /* ---------------------------------------------------------------- burning */

  /** Flames licking up a burning bot (body at (x, y, z), `radius`), called at a steady rate by the kit. */
  burnLick(x: number, y: number, z: number, radius: number): void {
    const a = Math.random() * Math.PI * 2;
    const r = Math.random() * radius * 0.75;
    const i = this.air.emit(K_TONGUE, x + Math.sin(a) * r, y + rnd(0.15, radius * 0.9), z + Math.cos(a) * r, rnd(-0.4, 0.4), 1.2, rnd(-0.4, 0.4),
      rnd(0.32, 0.5), rnd(0.32, 0.5), rnd(0.4, 0.55), 1, 0.7, 0.3, 1);
    this.air.dir(i, rnd(-0.3, 0.3), 0, rnd(-0.3, 0.3), rnd(0.9, 1.6));
    if (Math.random() < 0.3) {
      const j = this.air.emit(K_EMBER, x, y + radius, z, rnd(-2, 2), rnd(3, 6), rnd(-2, 2), rnd(0.4, 0.7), 0.05, 0.03, 1, 0.55, 1, 1, -2, 1);
      this.air.dir(j, 0, 0, 0, 0.18);
    }
  }

  /** A small hot billow streaming off a blade (ON STREAK), drifting (vx, vy, vz). */
  lick(x: number, y: number, z: number, vx: number, vy: number, vz: number, size: number): void {
    this.air.emit(K_PUFF, x, y, z, vx, vy, vz, rnd(0.22, 0.34), size * 0.6, size, 1.02, 0.2, 0.35, 1, -4, 2);
  }

  /* ---------------------------------------------------------------- FIRESTORM */

  /**
   * The FIRESTORM cast at (x, groundY, z): blast radius R (the nova wall and ground wave sweep out to it, stopping at
   * a deck edge like the damage), a mushroom of fire (a ground dome, a rising stem and cap), a flash and embers; then
   * for `seconds` the burning ground (field radius fieldR): flame patches, fire tornadoes and ember rain.
   */
  stormCast(x: number, y: number, z: number, R: number, fieldR: number, seconds: number): void {
    const air = this.air;
    this.sx = x;
    this.sy = y;
    this.sz = z;
    this.sR = fieldR;
    this.sT = seconds;
    this.sClock = 0;
    this.rainAcc = 0;
    // Reach mask: how far out each spoke stays on the cast level.
    for (let i = 0; i < MASK_N; i++) {
      const a = (i / MASK_N) * Math.PI * 2;
      let reach = 2;
      for (let s = 1; s <= 10; s++) {
        const k = (s / 10) * 1.05;
        const fy = this.floor(x + Math.sin(a) * R * k, z + Math.cos(a) * R * k, y);
        if (Math.abs(fy - y) > OFF_LEVEL) {
          reach = k - 0.08;
          break;
        }
      }
      this.reach[i] = reach;
    }
    this.walls.spawn(x, y, z, R, FS_WALL_H, FS_WALL_DUR, 0.34, 1, this.reach);
    this.rings.spawn(x, y, z, R, 0.5, 1, 0.16, this.reach);
    this.rings.spawn(x, y, z, R * 0.6, 0.38, 1, 0.3, this.reach);
    // The mushroom: a squat ground dome, a cap rising off the top, the stem of billows between them.
    this.domes.spawn(x, y, z, 1.5, 4.8, 0.6, 0, 0.6, 0.88);
    this.domes.spawn(x, y + 1.5, z, 1.4, 4.4, 0.62, FS_CAP_RISE, FS_CAP_DUR, 0.92);
    air.emit(K_GLOW, x, y + 2, z, 0, 0, 0, 0.3, 7, 11, 0.85, 0.65, 1, 0.3);
    const ns = FireSprites.scaled(14);
    for (let k = 0; k < ns; k++) {
      air.emit(K_PUFF, x + rnd(-0.8, 0.8), y + rnd(0.5, 2), z + rnd(-0.8, 0.8), rnd(-1, 1), rnd(6, 13), rnd(-1, 1), rnd(0.8, 1.1), rnd(1, 1.3), rnd(1.8, 2.6), 1.05, 0.15, 0.32, 1, 2, 1.2);
    }
    const nr = FireSprites.scaled(18);
    for (let k = 0; k < nr; k++) {
      const a = (k / nr) * Math.PI * 2;
      const v = rnd(9, 14);
      air.emit(K_PUFF, x, y + 0.8, z, Math.sin(a) * v, rnd(0.5, 2), Math.cos(a) * v, rnd(0.5, 0.8), 0.9, rnd(1.8, 2.5), 1, 0.15, 0.3, 1, -1, 2.4);
    }
    const nm = FireSprites.scaled(8);
    for (let k = 0; k < nm; k++) {
      air.emit(K_SMOKE, x + rnd(-2, 2), y + rnd(5, 8), z + rnd(-2, 2), rnd(-1.5, 1.5), rnd(1.5, 3), rnd(-1.5, 1.5), rnd(1.8, 2.4), rnd(1.6, 2.2), rnd(4, 5.5), 0.8, 0, 0, 0.6, -0.3, 0.8);
    }
    this.embers(x, y + 1.5, z, 90, 10, 22);
    // Flame patches on the burning ground (fixed for the field's life: their floor is sampled once).
    const np = FS_PATCHES_IN + FS_PATCHES_RIM;
    for (let p = 0; p < np; p++) {
      const rim = p >= FS_PATCHES_IN;
      const a = rim ? ((p - FS_PATCHES_IN) / FS_PATCHES_RIM) * Math.PI * 2 + rnd(-0.15, 0.15) : Math.random() * Math.PI * 2;
      const r = rim ? fieldR * rnd(0.88, 0.97) : fieldR * Math.sqrt(rnd(0.02, 0.8));
      const px = x + Math.sin(a) * r;
      const pz = z + Math.cos(a) * r;
      const py = this.floor(px, pz, y);
      const o = p * 4;
      this.patch[o] = px;
      this.patch[o + 1] = Math.abs(py - y) > OFF_LEVEL ? NaN : py;
      this.patch[o + 2] = pz;
      this.patch[o + 3] = rim ? 1 : 0;
      this.patchAcc[p] = Math.random();
    }
    for (let i = 0; i < FS_COLUMNS; i++) {
      this.colA[i] = (i / FS_COLUMNS) * Math.PI * 2 + rnd(-0.3, 0.3);
      this.colR[i] = rnd(FS_COL_IN, FS_COL_OUT);
      this.colAcc[i] = 0;
    }
  }

  /** The burning ground, every frame while it lasts (and a short burn-down after). */
  private stormUpdate(dt: number): void {
    if (this.sT <= -0.6) return;
    this.sT -= dt;
    this.sClock += dt;
    const t = this.sClock;
    const live = this.sT > 0;
    const fade = live ? Math.min(1, this.sT / 0.8, t / 0.25 + 0.3) : 0;
    const sc = currentPreset().fxScale;
    const air = this.air;
    const { sx, sy, sz, sR } = this;
    // Flame patches: tongues licking up out of the ground, taller on the rim (the fire front).
    if (live) {
      const np = FS_PATCHES_IN + FS_PATCHES_RIM;
      for (let p = 0; p < np; p++) {
        const o = p * 4;
        const py = this.patch[o + 1];
        if (py !== py) continue;
        const rim = this.patch[o + 3] > 0;
        this.patchAcc[p] += dt * FS_PATCH_RATE * fade * sc * (rim ? 1.2 : 1);
        while (this.patchAcc[p] >= 1) {
          this.patchAcc[p] -= 1;
          const px = this.patch[o] + rnd(-0.9, 0.9);
          const pz = this.patch[o + 2] + rnd(-0.9, 0.9);
          const i = air.emit(K_TONGUE, px, py + 0.05, pz, 0.3, 0, 0.15, rnd(0.45, 0.8), rnd(0.45, 0.75), rnd(0.55, 0.85), 1, 0.65, 0.32, 1);
          air.dir(i, rnd(-0.3, 0.5), 0, rnd(-0.3, 0.4), rim ? rnd(2, 3.4) : rnd(1.2, 2.5));
        }
      }
      // Ember rain: sparks drifting down out of the storm, and more swept up off the burning ground.
      this.rainAcc += dt * FS_EMBER_RATE * fade * sc;
      while (this.rainAcc >= 1) {
        this.rainAcc -= 1;
        const a = Math.random() * Math.PI * 2;
        const r = Math.sqrt(Math.random()) * sR * 1.1;
        const ex = sx + Math.sin(a) * r;
        const ez = sz + Math.cos(a) * r;
        const fall = Math.random() < 0.55;
        const i = fall
          ? air.emit(K_EMBER, ex, sy + rnd(6, 11), ez, rnd(-1.5, 1.5), rnd(-6, -3), rnd(-1.5, 1.5), rnd(1, 1.6), 0.07, 0.05, 1, 0.55, 1, 1, 3, 0.2)
          : air.emit(K_EMBER, ex, sy + rnd(0.3, 1.2), ez, rnd(-1.5, 1.5), rnd(4, 8), rnd(-1.5, 1.5), rnd(0.7, 1.2), 0.06, 0.04, 1, 0.5, 1, 1, -1, 0.6);
        air.dir(i, 0, 0, 0, 0.3);
      }
    }
    // Fire tornadoes circling the centre: they spin up at the cast and collapse as the ground burns out.
    const grow = live ? Math.min(1, t / 0.45) * Math.min(1, this.sT / 0.5 + 0.15) : Math.max(0, 0.15 + this.sT / 0.6 * 0.15);
    for (let c = 0; c < FS_COLUMNS; c++) {
      const a = this.colA[c] + t * FS_SWIRL;
      const r = this.colR[c] * sR;
      const x = sx + Math.sin(a) * r;
      const z = sz + Math.cos(a) * r;
      const y = this.floor(x, z, sy);
      if (Math.abs(y - sy) > OFF_LEVEL) {
        this.cols.pose(c, x, y, z, 0, 0, 0, this.time);
        continue;
      }
      this.cols.pose(c, x, y, z, grow, 1, t * 5 + c, this.time);
      if (!live) continue;
      // fire spiralling up round its foot, and a hot glow at its base
      this.colAcc[c] += dt * 16 * fade * sc;
      while (this.colAcc[c] >= 1) {
        this.colAcc[c] -= 1;
        const s = t * 9 + Math.random() * 6.28;
        air.emit(K_PUFF, x + Math.sin(s) * 0.6, y + rnd(0.2, 1.2), z + Math.cos(s) * 0.6, Math.cos(s) * 3, rnd(6, 10), -Math.sin(s) * 3,
          rnd(0.5, 0.8), 0.45, rnd(1, 1.5), 1, 0.12, 0.3, 0.95, -2, 1);
      }
      air.draw(K_GLOW, x, y + 0.8, z, 2.4 * grow, 0.75, 1, 0.3 * fade);
    }
  }

  /* ---------------------------------------------------------------- frame */

  update(dt: number): void {
    this.time += dt;
    const time = this.time % 1000;
    this.stormUpdate(dt);
    this.rings.update(dt, time);
    this.walls.update(dt, time);
    this.domes.update(dt, time);
    this.air.update(dt);
    this.ground.update(dt);
  }

  /** Visible off-scene stand-ins of every (hidden) fire mesh for the shader warm-up (render/standIns.ts). */
  warmMeshes(): THREE.Object3D[] {
    return standIns([this.air.mesh, this.ground.mesh, this.rings.root, this.walls.root, this.domes.root, this.cols.outer[0]]);
  }

  clear(): void {
    this.sT = -1;
    this.air.clear();
    this.ground.clear();
    this.rings.clear();
    this.walls.clear();
    this.domes.clear();
    this.cols.clear();
  }
}
