import * as THREE from 'three';
import { currentPreset } from '../core/settings';
import { standIns } from '../render/standIns';
import { softPuffTexture } from './particles';

/* ISOTOPE ability visuals: radioactive and toxic. Sickly glowing green, hazard yellow, Cherenkov blue-white cores and
 * bubbling sludge. Every effect is pooled and built once (procedural shaders, no textures but the shared puff), posed
 * and faded per frame; nothing is allocated per frame.
 *   - sludgeMaterial: FALLOUT TRAIL puddles and Meltdown / NUKE fallout pools, an animated sludge decal (flowing toxic
 *     green, hazard-yellow veins, bubbles that swell and pop, a dark crusted rim that reads on white snow) drawn on
 *     the pooled GroundDiscs of combat/isotope.ts;
 *   - SprayJet: the RAD SPRAYER, one coherent glowing stream out of the nozzle (a bright tube) that fans into a mist
 *     sheet over the hit cone, streaks racing outward;
 *   - ToxicWaves: thick glowing ground wave bands (dark-green body, hazard-yellow leading edge, short wall);
 *   - Melts: Meltdown, a fresnel energy sphere that swells, pops into a toxic shockwave band, with a Cherenkov core flash;
 *   - NukeFx: the NUKE, a blinding (but bounded) flash that settles into a fresnel shock dome at NUKE_RADIUS, a real
 *     mushroom cloud (shaded, noise-billowed mesh stem + rolling toroidal cap, glowing from inside then cooling to
 *     grey and dissolving), a ground-hugging base surge ring and a charred crater with glowing cracks;
 *   - RadShimmer: a soft fresnel shimmer over every irradiated bot (stronger while a RAD DOSE soaks in).
 * Additive cores always sit on a solid (normal-blended) body so they read without bloom (MEDIUM / LOW), and no layer
 * covers the screen with additive white (the chase camera sits inside the NUKE dome). */

/* ------------------------------------------------------------------ palette */

/** Toxic green body, deep green shadow, dark olive crust, hazard yellow, Cherenkov blue-white, cloud greys. */
const TOX = 0x7dff2a;
const DEEP = 0x1f9a0c;
const CRUST = 0x18240a;
const HAZ = 0xf2e21b;
const CHER = 0xc8f0ff;
const SMOKE = 0x9aa08a;
const SMOKE_DARK = 0x3a4232;

/* ------------------------------------------------------------------ tuning */

/** RAD SPRAYER: fade in / out (1/s), the jet tube's length share of the reach, the hose sway (rad, Hz). */
const SPRAY_ATTACK = 14;
const SPRAY_RELEASE = 7;
const JET_SHARE = 0.42;
const SWAY = 0.07;
const SWAY_HZ = 1.7;
/** Wave bands pooled (Meltdown + NUKE blast + its afterflash pulses overlap). */
const WAVES = 8;
/** Meltdowns pooled (several plows can fire at once). */
const MELTS = 3;
/** Meltdown timing (s): the sphere swells to MELT_SWELL x R, pops at MELT_POP and fades by MELT_DUR. */
const MELT_POP = 0.11;
const MELT_DUR = 0.42;
const MELT_SWELL = 0.42;
/** NUKE timing (s): flash, the dome settling at NUKE_RADIUS and lingering, the cloud's rise / cooling / dissolve. */
const FLASH_DUR = 0.45;
const DOME_GROW = 0.5;
const DOME_DUR = 2.4;
const STEM_H = 5.4;
const STEM_RISE = 1.1;
const CAP_Y0 = 1.4;
const CAP_RISE = 1.4;
const CAP_S0 = 1.1;
const CAP_S1 = 2.5;
const CAP_S2 = 3.0;
const COOL_T0 = 0.45;
const COOL_T1 = 2.6;
const DISSOLVE_T0 = 3.2;
const DISSOLVE_T1 = 5.8;
const SURGE_DUR = 3.2;
/** Shimmer shells pooled. */
const SHIMMER_MAX = 32;

const _c = new THREE.Color();
const _m = new THREE.Matrix4();
const _q = new THREE.Quaternion();
const _s = new THREE.Vector3();
const _p = new THREE.Vector3();
const _e = new THREE.Euler();

/** Shared clock of every ISOTOPE shader (any live kit sets it from ctx.time). */
export const isoClock = { value: 0 };

let fxSeed = 0x2f6b1d;
/** Purely cosmetic randomness (0..1) for the ISOTOPE effects, from its own stream (mulberry32): the game's
 *  Math.random stream is left untouched, so seeded sims (the Duel) play out exactly as without these effects. */
export function fxRand(): number {
  fxSeed = (fxSeed + 0x6d2b79f5) | 0;
  let t = fxSeed;
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}

/** Run `build` with Math.random drawn from fxRand: three.js rolls Math.random for every new object's uuid, and the
 *  effects are built lazily (some resources cached once per page), so building them must not move a seeded sim's
 *  Math.random stream (the Duel balance sim seeds it per fight). */
export function withFxRandom<T>(build: () => T): T {
  const r = Math.random;
  Math.random = fxRand;
  try {
    return build();
  } finally {
    Math.random = r;
  }
}

const ease = (k: number) => 1 - (1 - Math.min(1, Math.max(0, k))) ** 3;
const clamp01 = (k: number) => Math.min(1, Math.max(0, k));

/* ------------------------------------------------------------------ GLSL */

const NOISE = /* glsl */ `
  float h2(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
  float n2(vec2 p) {
    vec2 i = floor(p), f = fract(p);
    vec2 u = f * f * (3.0 - 2.0 * f);
    return mix(mix(h2(i), h2(i + vec2(1, 0)), u.x), mix(h2(i + vec2(0, 1)), h2(i + vec2(1, 1)), u.x), u.y);
  }
  float h3(vec3 p) { p = fract(p * 0.3183099 + 0.1); p *= 17.0; return fract(p.x * p.y * p.z * (p.x + p.y + p.z)); }
  float n3(vec3 x) {
    vec3 i = floor(x), f = fract(x);
    f = f * f * (3.0 - 2.0 * f);
    return mix(mix(mix(h3(i), h3(i + vec3(1, 0, 0)), f.x), mix(h3(i + vec3(0, 1, 0)), h3(i + vec3(1, 1, 0)), f.x), f.y),
               mix(mix(h3(i + vec3(0, 0, 1)), h3(i + vec3(1, 0, 1)), f.x), mix(h3(i + vec3(0, 1, 1)), h3(i + vec3(1, 1, 1)), f.x), f.y), f.z);
  }
`;

const col = (hex: number) => ({ value: new THREE.Color(hex) });

/* ------------------------------------------------------------------ sludge (puddles, pools) */

/** Sludge decal on a GroundDisc (vertex xz = metres from the disc centre). `pool`: a Meltdown / NUKE fallout pool
 *  (brighter, glowing centre) rather than a trail puddle. Drive it with setSludge every frame it shows. */
export function sludgeMaterial(pool: boolean): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      ...THREE.UniformsLib.fog,
      uTime: isoClock,
      uOpacity: { value: 0 },
      uR: { value: 1 },
      uSeed: { value: 0 },
      uAge: { value: 0 },
      uHot: { value: pool ? 1 : 0.45 },
      uHole: { value: 0 },
      uDark: col(CRUST),
      uDeep: col(DEEP),
      uTox: col(TOX),
      uHaz: col(HAZ),
    },
    vertexShader: /* glsl */ `
      #include <fog_pars_vertex>
      varying vec2 vL;
      void main() {
        vL = position.xz;
        vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
        gl_Position = projectionMatrix * mvPosition;
        #include <fog_vertex>
      }`,
    fragmentShader: /* glsl */ `
      #include <fog_pars_fragment>
      uniform float uTime, uOpacity, uR, uSeed, uAge, uHot, uHole;
      uniform vec3 uDark, uDeep, uTox, uHaz;
      varying vec2 vL;
      ${NOISE}
      void main() {
        vec2 p = vL / uR;
        float d = length(p);
        vec2 dir = p / max(d, 1e-4);
        // A splat: a wobbly blob edge that spreads out the moment it lands.
        float grow = 0.5 + 0.5 * smoothstep(0.0, 0.3, uAge);
        float e = (0.76 + 0.18 * n2(dir * 2.3 + uSeed) + 0.05 * n2(dir * 7.0 + uSeed * 1.7 + uTime * 0.5)) * grow;
        float blob = 1.0 - smoothstep(e - 0.05, e, d);
        if (blob <= 0.0) discard;
        // Flowing toxic green (metre scale, so every pool size reads the same).
        vec2 m = vL;
        float flow = n2(m * 0.9 + vec2(uTime * 0.25, -uTime * 0.18) + uSeed) * 0.6 + n2(m * 2.3 - vec2(uTime * 0.31, uTime * 0.12)) * 0.4;
        vec3 c = mix(uDeep, uTox, smoothstep(0.3, 0.8, flow));
        float vein = smoothstep(0.035, 0.0, abs(n2(m * 0.8 + uSeed * 3.0 + uTime * 0.08) - 0.5)) * smoothstep(0.35, 0.65, n2(m * 0.3 - uSeed));
        c = mix(c, uHaz * 1.15, vein * (0.2 + 0.35 * uHot));
        // Dark crusted rim (contrast on snow), about 0.5 m wide whatever the pool size.
        float crust = smoothstep(e - min(0.32, 0.6 / uR), e - 0.02, d);
        // Bubbles: one per 0.8 m cell (most cells), swelling, then popping into a ring.
        vec2 cell = m / 0.8;
        vec2 ci = floor(cell);
        vec2 cf = fract(cell);
        float hh = h2(ci + uSeed);
        float on = step(0.3, hh) * (1.0 - crust);
        vec2 bc = 0.3 + 0.4 * vec2(hh, h2(ci + 7.13));
        float ph = fract(uTime * (0.35 + 0.45 * hh) + hh * 3.7);
        float br = 0.06 + 0.2 * ph;
        float bd = length(cf - bc);
        float pop = smoothstep(0.84, 1.0, ph);
        float dome = smoothstep(br, br - 0.05, bd) * (1.0 - pop);
        float film = smoothstep(0.03, 0.0, abs(bd - br)) * (1.0 - pop);
        float ring = smoothstep(0.03, 0.0, abs(bd - br - pop * 0.16)) * pop * (1.0 - pop);
        float spec = smoothstep(0.045, 0.0, length(cf - bc - vec2(-0.4, 0.4) * br)) * dome;
        c = mix(c, uTox * 1.15 + 0.08, dome * 0.45 * on);
        c += (uHaz * 0.55 + 0.25) * (film + ring * 3.0) * on;
        c += vec3(0.85) * spec * on;
        c = mix(c, uDark, crust * 0.82);
        c += uTox * uHot * 0.3 * (1.0 - smoothstep(0.0, 0.65, d));
        // uHole: thinner in the middle (the NUKE pool lets its glowing crater show through).
        float a = blob * uOpacity * (0.86 + 0.14 * crust) * (1.0 - uHole * (1.0 - smoothstep(0.15, 0.7, d)));
        gl_FragColor = vec4(clamp(c, 0.0, 3.0), a);
        #include <colorspace_fragment>
        #include <fog_fragment>
      }`,
    transparent: true,
    depthWrite: false,
    toneMapped: false,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
    fog: true,
  });
}

/** Pose a sludge decal: opacity, radius (m), a per-pool seed and the seconds since it was laid. */
export function setSludge(m: THREE.ShaderMaterial, opacity: number, r: number, seed: number, age: number): void {
  const u = m.uniforms;
  u.uOpacity.value = opacity;
  u.uR.value = Math.max(0.1, r);
  u.uSeed.value = seed;
  u.uAge.value = age;
}

/** NUKE crater decal on a GroundDisc: charred black ground with soot rays and glowing cracks that cool from hazard
 *  yellow through toxic green (uHeat 1 -> 0), and a molten core. */
export function craterMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: { ...THREE.UniformsLib.fog, uTime: isoClock, uOpacity: { value: 0 }, uR: { value: 1 }, uSeed: { value: 0 }, uHeat: { value: 1 }, uTox: col(TOX), uHaz: col(HAZ) },
    vertexShader: /* glsl */ `
      #include <fog_pars_vertex>
      varying vec2 vL;
      void main() {
        vL = position.xz;
        vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
        gl_Position = projectionMatrix * mvPosition;
        #include <fog_vertex>
      }`,
    fragmentShader: /* glsl */ `
      #include <fog_pars_fragment>
      uniform float uTime, uOpacity, uR, uSeed, uHeat;
      uniform vec3 uTox, uHaz;
      varying vec2 vL;
      ${NOISE}
      void main() {
        vec2 p = vL / uR;
        float d = length(p);
        vec2 dir = p / max(d, 1e-4);
        float rays = n2(dir * 9.0 + uSeed);
        float edge = 0.7 + 0.22 * n2(dir * 3.0 + uSeed) + 0.12 * rays;
        float a = 1.0 - smoothstep(edge - 0.3, edge, d);
        if (a <= 0.0) discard;
        vec3 c = mix(vec3(0.018, 0.02, 0.012), vec3(0.11, 0.1, 0.06), smoothstep(0.25, 0.95, d) * (0.4 + 0.6 * rays));
        vec2 m = vL;
        // cracks: thin isolines of a coarse noise, broken up, plus finer ones near the core
        float cr = smoothstep(0.03, 0.0, abs(n2(m * 0.32 + uSeed) - 0.5)) * smoothstep(0.3, 0.6, n2(m * 0.21 - uSeed));
        cr += 0.6 * smoothstep(0.025, 0.0, abs(n2(m * 0.85 + uSeed * 2.0) - 0.5)) * (1.0 - smoothstep(0.1, 0.45, d));
        cr *= 1.0 - smoothstep(0.4 * edge, 0.9 * edge, d);
        float pulse = 0.7 + 0.3 * sin(uTime * 3.0 + n2(m * 0.2) * 6.0);
        vec3 hot = mix(uTox, uHaz, uHeat);
        float g = uHeat * pulse;
        c = mix(c, hot * (0.9 + 0.8 * g), clamp(cr * (0.25 + g), 0.0, 1.0));
        c += uTox * uHeat * 0.7 * (1.0 - smoothstep(0.0, 0.3, d));
        gl_FragColor = vec4(c, a * (0.55 + 0.45 * smoothstep(0.0, 0.6, 1.0 - d)) * uOpacity);
        #include <colorspace_fragment>
        #include <fog_fragment>
      }`,
    transparent: true,
    depthWrite: false,
    toneMapped: false,
    polygonOffset: true,
    polygonOffsetFactor: -1,
    polygonOffsetUnits: -1,
    fog: true,
  });
}

/* ------------------------------------------------------------------ shared building blocks */

/** Fresnel energy shell (additive): a glowing rim, an optional filled core and crawling energy cells. */
function shellMaterial(rim: number, core: number): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: { uTime: isoClock, uRim: col(rim), uIn: col(core), uPow: { value: 2.5 }, uCore: { value: 0 }, uCrackle: { value: 0.5 }, uOpacity: { value: 0 } },
    vertexShader: /* glsl */ `
      varying vec3 vN;
      varying vec3 vV;
      varying vec3 vObj;
      void main() {
        vObj = position;
        vec4 mv = modelViewMatrix * vec4(position, 1.0);
        vN = normalize(normalMatrix * normal);
        vV = -mv.xyz;
        gl_Position = projectionMatrix * mv;
      }`,
    fragmentShader: /* glsl */ `
      uniform float uTime, uPow, uCore, uCrackle, uOpacity;
      uniform vec3 uRim, uIn;
      varying vec3 vN;
      varying vec3 vV;
      varying vec3 vObj;
      ${NOISE}
      void main() {
        float f = 1.0 - abs(dot(normalize(vN), normalize(vV)));
        float rim = pow(f, uPow);
        float cells = smoothstep(0.07, 0.0, abs(n3(vObj * 3.5 + vec3(0.0, uTime * 1.7, uTime * 0.6)) - 0.5));
        vec3 c = uIn * uCore * (1.0 - rim) + uRim * (rim + cells * uCrackle);
        float a = clamp(rim + uCore * (1.0 - rim) + cells * uCrackle * 0.5, 0.0, 1.0) * uOpacity;
        gl_FragColor = vec4(c, a);
      }`,
    transparent: true,
    depthWrite: false,
    toneMapped: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
  });
}

function glowSprite(color: number): THREE.Sprite {
  const s = new THREE.Sprite(new THREE.SpriteMaterial({ alphaMap: softPuffTexture(), color, transparent: true, opacity: 0, depthWrite: false, blending: THREE.AdditiveBlending, toneMapped: false }));
  s.renderOrder = 6;
  s.visible = false;
  return s;
}

/* ------------------------------------------------------------------ RAD SPRAYER */

/** The RAD SPRAYER: a coherent glowing stream leaving the nozzle (a tapered bright tube with a hot additive core) that
 *  fans into a mist sheet over the cone, its streaks racing outward and splashing down at the reach. The hose sways
 *  a little. set() every frame (on / off fades it). */
export class SprayJet {
  readonly root = new THREE.Group();
  private readonly fan: THREE.Mesh;
  private readonly fanMat: THREE.ShaderMaterial;
  private readonly jet: THREE.Mesh;
  private readonly jetCore: THREE.Mesh;
  private readonly jetMat: THREE.ShaderMaterial;
  private readonly coreMat: THREE.ShaderMaterial;
  private readonly glow: THREE.Sprite;
  private on = 0;

  constructor(scene: THREE.Scene) {
    // Fan sheet: a (u, v) grid, shaped in the vertex shader (u: out from the nozzle, v: across the cone).
    const fanGeo = new THREE.PlaneGeometry(1, 2, 24, 16);
    fanGeo.translate(0.5, 0, 0);
    this.fanMat = new THREE.ShaderMaterial({
      uniforms: { uTime: isoClock, uRange: { value: 8 }, uHalf: { value: 0.85 }, uNozY: { value: 1.25 }, uNozZ: { value: 2.3 }, uEndY: { value: 0.3 }, uSway: { value: 0 }, uOn: { value: 0 }, uTox: col(TOX), uHaz: col(HAZ), uDeep: col(DEEP) },
      vertexShader: /* glsl */ `
        uniform float uRange, uHalf, uNozY, uNozZ, uEndY, uSway;
        varying vec2 vUv;
        void main() {
          float u = position.x;
          float v = position.y;
          float ang = v * uHalf + uSway * u;
          float r = u * (uRange - uNozZ);
          // arcs down from the nozzle to just over the ground, the middle of the sheet bulged up (the stream)
          float y = mix(uNozY, uEndY, pow(u, 0.75)) + (1.0 - v * v) * 0.5 * sin(3.14159 * min(1.0, u * 1.1)) * (1.0 - 0.5 * u);
          vec3 p = vec3(sin(ang) * r, y, uNozZ + cos(ang) * r);
          vUv = vec2(u, v);
          gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
        }`,
      fragmentShader: /* glsl */ `
        uniform float uTime, uOn;
        uniform vec3 uTox, uHaz, uDeep;
        varying vec2 vUv;
        ${NOISE}
        void main() {
          float u = vUv.x;
          float v = vUv.y;
          // The coherent jet down the middle, a few streamlets wandering across the cone, a thin mist between them;
          // slugs of fluid pulse outward along all of it.
          float core = exp(-v * v * 10.0);
          float mist = 1.0 - v * v;
          float rib = smoothstep(0.45, 0.78, n2(vec2(v * 4.5 + 2.0, u * 1.4 - uTime * 1.6)));
          float s1 = n2(vec2(v * 9.0, u * 6.0 - uTime * 7.5));
          float s2 = n2(vec2(v * 21.0 + 3.0, u * 13.0 - uTime * 12.0));
          float streak = smoothstep(0.3, 0.85, s1 * 0.6 + s2 * 0.4);
          float slug = 0.65 + 0.35 * sin(u * 26.0 - uTime * 34.0 + s1 * 3.0);
          float head = smoothstep(0.02, 0.12, u);
          float tail = 1.0 - smoothstep(0.74, 1.0, u);
          float body = max(core * (0.8 + 0.4 * streak), rib * (0.55 + 0.6 * streak)) + mist * (0.2 + 0.35 * streak);
          float a = body * slug * head * tail * uOn * 2.3;
          // deep green body (reads on white snow), toxic green streams, hazard-yellow / white-hot down the jet
          vec3 c = mix(uDeep * 0.8, uTox, smoothstep(0.1, 0.9, max(core, streak * rib)));
          c = mix(c, uHaz, core * streak * 0.4);
          c += vec3(0.25, 0.3, 0.2) * core * (1.0 - u);
          gl_FragColor = vec4(c, clamp(a, 0.0, 0.92));
          #include <colorspace_fragment>
        }`,
      transparent: true,
      depthWrite: false,
      toneMapped: false,
      side: THREE.DoubleSide,
    });
    this.fan = new THREE.Mesh(fanGeo, this.fanMat);
    this.fan.frustumCulled = false;
    this.fan.renderOrder = 4;
    // Jet: a tapered tube along +Z (unit length), a solid green sheath and an additive Cherenkov-white core.
    const jetGeo = new THREE.CylinderGeometry(0.35, 1, 1, 14, 6, true);
    jetGeo.rotateX(-Math.PI / 2);
    jetGeo.translate(0, 0, 0.5);
    const jetShader = (core: boolean) =>
      new THREE.ShaderMaterial({
        uniforms: { uTime: isoClock, uOn: { value: 0 }, uC: col(core ? CHER : TOX), uC2: col(core ? HAZ : DEEP) },
        vertexShader: /* glsl */ `
          varying vec3 vObj;
          varying vec3 vN;
          varying vec3 vV;
          void main() {
            vObj = position;
            vec4 mv = modelViewMatrix * vec4(position, 1.0);
            vN = normalize(normalMatrix * normal);
            vV = -mv.xyz;
            gl_Position = projectionMatrix * mv;
          }`,
        fragmentShader: /* glsl */ `
          uniform float uTime, uOn;
          uniform vec3 uC, uC2;
          varying vec3 vObj;
          varying vec3 vN;
          varying vec3 vV;
          ${NOISE}
          void main() {
            float z = vObj.z;
            float ang = atan(vObj.y, vObj.x);
            float s = n2(vec2(ang * 1.6, z * 7.0 - uTime * 16.0)) * 0.6 + n2(vec2(ang * 3.0 + 4.0, z * 15.0 - uTime * 24.0)) * 0.4;
            float facing = abs(dot(normalize(vN), normalize(vV)));
            float body = ${core ? 'pow(facing, 1.5)' : '0.35 + 0.65 * facing'};
            float a = body * (0.55 + 0.45 * smoothstep(0.3, 0.8, s)) * smoothstep(0.0, 0.08, z) * (1.0 - smoothstep(0.55, 1.0, z)) * uOn;
            vec3 c = mix(uC2, uC, smoothstep(0.25, 0.75, s));
            gl_FragColor = vec4(c, clamp(a, 0.0, 1.0) * ${core ? '0.85' : '0.9'});
            ${core ? '' : '#include <colorspace_fragment>'}
          }`,
        transparent: true,
        depthWrite: false,
        toneMapped: false,
        blending: core ? THREE.AdditiveBlending : THREE.NormalBlending,
      });
    this.jetMat = jetShader(false);
    this.coreMat = jetShader(true);
    this.jet = new THREE.Mesh(jetGeo, this.jetMat);
    this.jetCore = new THREE.Mesh(jetGeo, this.coreMat);
    this.jet.renderOrder = 4;
    this.jetCore.renderOrder = 5;
    this.jet.frustumCulled = this.jetCore.frustumCulled = false;
    this.glow = glowSprite(TOX);
    this.root.add(this.fan, this.jet, this.jetCore, this.glow);
    this.root.visible = false;
    scene.add(this.root);
  }

  /** Every frame: fade toward `want`, pose on the plow (feet at (x, floor, z), heading) with the cone's reach /
   *  half angle, the nozzle's height / forward offset and the height (above the feet) where the stream comes down
   *  (over the snow ahead: the plow rides in its own cleared track). */
  set(dt: number, want: boolean, x: number, floor: number, z: number, heading: number, range: number, half: number, nozY: number, nozZ: number, endY: number, t: number): void {
    this.on = want ? Math.min(1, this.on + dt * SPRAY_ATTACK) : Math.max(0, this.on - dt * SPRAY_RELEASE);
    if (this.on <= 0) {
      this.root.visible = false;
      return;
    }
    this.root.visible = true;
    const sway = SWAY * Math.sin(t * Math.PI * 2 * SWAY_HZ) + SWAY * 0.5 * Math.sin(t * 9.3);
    this.root.position.set(x, floor, z);
    this.root.rotation.set(0, heading, 0);
    const u = this.fanMat.uniforms;
    u.uRange.value = range;
    u.uHalf.value = half;
    u.uNozY.value = nozY;
    u.uNozZ.value = nozZ;
    u.uEndY.value = endY;
    u.uSway.value = sway;
    u.uOn.value = this.on;
    // Jet: from the nozzle, pitched down toward the ground at JET_SHARE of the reach.
    const len = Math.max(1, (range - nozZ) * JET_SHARE);
    const drop = Math.atan2(nozY - (nozY + (endY + 0.25 - nozY) * JET_SHARE ** 0.75), len);
    this.jet.position.set(0, nozY, nozZ);
    this.jet.rotation.set(drop, sway * 0.6, 0);
    this.jet.scale.set(0.42, 0.42, len);
    this.jetCore.position.copy(this.jet.position);
    this.jetCore.rotation.copy(this.jet.rotation);
    this.jetCore.scale.set(0.22, 0.22, len * 0.92);
    this.jetMat.uniforms.uOn.value = this.coreMat.uniforms.uOn.value = this.on;
    this.glow.visible = true;
    this.glow.position.set(0, nozY + 0.05, nozZ + 0.15);
    this.glow.scale.setScalar(1.3 + 0.2 * Math.sin(t * 31));
    this.glow.material.opacity = 0.55 * this.on;
  }

  hide(): void {
    this.on = 0;
    this.root.visible = false;
  }
}

/* ------------------------------------------------------------------ ground wave bands */

interface Wave {
  root: THREE.Group;
  band: THREE.Mesh;
  bandMat: THREE.ShaderMaterial;
  glow: THREE.Mesh;
  glowMat: THREE.ShaderMaterial;
  wall: THREE.Mesh;
  wallMat: THREE.ShaderMaterial;
  t: number;
  dur: number;
  r0: number;
  R: number;
  wallH: number;
  bright: number;
}

/** Shader of a wave band (uMode 0: the solid body, 1: the additive leading-edge glow). Unit ring, xz plane. */
function bandMaterial(glow: boolean): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: { uTime: isoClock, uMode: { value: glow ? 1 : 0 }, uOpacity: { value: 0 }, uThick: { value: 0.3 }, uR: { value: 10 }, uSeed: { value: 0 }, uDeep: col(CRUST), uTox: col(TOX), uHaz: col(HAZ) },
    vertexShader: /* glsl */ `
      varying vec2 vP;
      void main() {
        vP = position.xz;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }`,
    fragmentShader: /* glsl */ `
      uniform float uTime, uMode, uOpacity, uThick, uR, uSeed;
      uniform vec3 uDeep, uTox, uHaz;
      varying vec2 vP;
      ${NOISE}
      void main() {
        float r = length(vP);
        vec2 dir = vP / max(r, 1e-4);
        float rr = r + (n2(dir * 3.0 + uSeed) - 0.5) * 0.035 + (n2(dir * 11.0 - uSeed + uTime * 2.0) - 0.5) * 0.015;
        float k = 1.0 - (1.0 - rr) / uThick;
        if (k <= 0.0 || rr > 1.0) discard;
        float aa = 1.0 - smoothstep(1.0 - 0.25 / uR, 1.0, rr);
        float edge = pow(k, 7.0);
        float body = pow(k, 1.8);
        float ripple = 0.72 + 0.28 * sin((1.0 - rr) * uR * 2.4 - uTime * 9.0);
        vec3 c;
        float a;
        if (uMode < 0.5) {
          c = mix(uDeep, uTox, smoothstep(0.15, 0.9, body));
          c = mix(c, uHaz, edge);
          a = (0.2 + 0.8 * body) * ripple * aa * uOpacity;
        } else {
          c = mix(uTox, uHaz, edge);
          a = (edge * 0.9 + body * 0.12) * aa * uOpacity;
        }
        gl_FragColor = vec4(c, clamp(a, 0.0, 1.0));
        ${'#include <colorspace_fragment>'}
      }`,
    transparent: true,
    depthWrite: false,
    toneMapped: false,
    side: THREE.DoubleSide,
    blending: glow ? THREE.AdditiveBlending : THREE.NormalBlending,
    polygonOffset: true,
    polygonOffsetFactor: -3,
    polygonOffsetUnits: -3,
  });
}

/** Thick glowing toxic wave bands racing out over the ground: a dark-green body trailing a hazard-yellow leading
 *  edge (ripples running through it, a ragged noisy front), an additive glow on the edge and a short translucent wall. */
export class ToxicWaves {
  private readonly waves: Wave[] = [];

  constructor(scene: THREE.Scene, n = WAVES) {
    const ringGeo = new THREE.RingGeometry(0.35, 1, 128, 3);
    ringGeo.rotateX(-Math.PI / 2);
    const wallGeo = new THREE.CylinderGeometry(1, 1, 1, 96, 1, true);
    wallGeo.translate(0, 0.5, 0);
    for (let i = 0; i < n; i++) {
      const root = new THREE.Group();
      root.visible = false;
      const bandMat = bandMaterial(false);
      const glowMat = bandMaterial(true);
      const band = new THREE.Mesh(ringGeo, bandMat);
      const glow = new THREE.Mesh(ringGeo, glowMat);
      const wallMat = new THREE.ShaderMaterial({
        uniforms: { uTime: isoClock, uOpacity: { value: 0 }, uSeed: { value: i * 1.7 }, uTox: col(TOX), uHaz: col(HAZ) },
        vertexShader: /* glsl */ `
          varying vec3 vObj;
          void main() {
            vObj = position;
            gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
          }`,
        fragmentShader: /* glsl */ `
          uniform float uTime, uOpacity, uSeed;
          uniform vec3 uTox, uHaz;
          varying vec3 vObj;
          ${NOISE}
          void main() {
            float ang = atan(vObj.z, vObj.x);
            float s = n2(vec2(ang * 9.0 + uSeed, vObj.y * 2.0 - uTime * 3.0));
            float a = pow(1.0 - vObj.y, 1.8) * (0.35 + 0.65 * s) * uOpacity;
            gl_FragColor = vec4(mix(uTox, uHaz, (1.0 - vObj.y) * s), clamp(a, 0.0, 1.0));
            #include <colorspace_fragment>
          }`,
        transparent: true,
        depthWrite: false,
        toneMapped: false,
        side: THREE.DoubleSide,
      });
      const wall = new THREE.Mesh(wallGeo, wallMat);
      band.renderOrder = 3;
      glow.renderOrder = 4;
      wall.renderOrder = 4;
      band.frustumCulled = glow.frustumCulled = wall.frustumCulled = false;
      root.add(band, glow, wall);
      scene.add(root);
      this.waves.push({ root, band, bandMat, glow, glowMat, wall, wallMat, t: 1, dur: 1, r0: 0, R: 1, wallH: 0, bright: 1 });
    }
  }

  /** A band on the floor at (x, y, z) racing from r0 out to R m over `dur` s (after `delay` s); `thick`: its trailing
   *  glow as a share of the radius; `wallH`: its wall height (0 = none); `bright`: opacity scale. */
  spawn(x: number, y: number, z: number, r0: number, R: number, dur: number, thick: number, wallH: number, bright = 1, delay = 0): void {
    let w = this.waves[0];
    for (const v of this.waves) {
      if (!v.root.visible && v.t >= v.dur) {
        w = v;
        break;
      }
      if (v.t / v.dur > w.t / w.dur) w = v;
    }
    w.t = -delay;
    w.dur = dur;
    w.r0 = r0;
    w.R = R;
    w.wallH = wallH;
    w.bright = bright;
    w.root.position.set(x, y + 0.07, z);
    w.bandMat.uniforms.uThick.value = w.glowMat.uniforms.uThick.value = Math.min(0.65, thick);
    w.bandMat.uniforms.uSeed.value = w.glowMat.uniforms.uSeed.value = fxRand() * 50;
    w.root.visible = false;
  }

  update(dt: number): void {
    for (const w of this.waves) {
      if (w.t >= w.dur) continue;
      w.t += dt;
      if (w.t < 0) continue;
      const k = w.t / w.dur;
      if (k >= 1) {
        w.root.visible = false;
        continue;
      }
      w.root.visible = true;
      const r = Math.max(0.05, w.r0 + (w.R - w.r0) * ease(k * 1.15));
      const fade = (k < 0.08 ? k / 0.08 : 1) * (1 - clamp01((k - 0.45) / 0.55)) ** 1.3;
      w.band.scale.setScalar(r);
      w.glow.scale.setScalar(r);
      w.bandMat.uniforms.uR.value = w.glowMat.uniforms.uR.value = r;
      w.bandMat.uniforms.uOpacity.value = 0.92 * fade * w.bright;
      w.glowMat.uniforms.uOpacity.value = fade * w.bright;
      w.wall.visible = w.wallH > 0;
      w.wall.scale.set(r, Math.max(0.01, w.wallH * (1 - 0.55 * k)), r);
      w.wallMat.uniforms.uOpacity.value = 0.55 * fade * w.bright;
    }
  }

  get roots(): THREE.Object3D[] {
    return [this.waves[0].root];
  }

  clear(): void {
    for (const w of this.waves) {
      w.t = w.dur;
      w.root.visible = false;
    }
  }
}

/* ------------------------------------------------------------------ Meltdown */

interface Melt {
  root: THREE.Group;
  shell: THREE.Mesh;
  shellMat: THREE.ShaderMaterial;
  core: THREE.Mesh;
  coreMat: THREE.ShaderMaterial;
  halo: THREE.Sprite;
  t: number;
  R: number;
}

/** Meltdown: a fresnel energy sphere that swells round the plow, crackling, then pops (racing out to the blast radius
 *  and fading) with a Cherenkov-white core flash and a soft green halo; the caller adds the shockwave band. */
export class Melts {
  private readonly melts: Melt[] = [];

  constructor(scene: THREE.Scene, sph: THREE.BufferGeometry) {
    for (let i = 0; i < MELTS; i++) {
      const root = new THREE.Group();
      root.visible = false;
      const shellMat = shellMaterial(TOX, DEEP);
      const coreMat = shellMaterial(TOX, CHER);
      coreMat.uniforms.uPow.value = 1.2;
      coreMat.uniforms.uCore.value = 0.9;
      coreMat.uniforms.uCrackle.value = 0;
      const shell = new THREE.Mesh(sph, shellMat);
      const core = new THREE.Mesh(sph, coreMat);
      shell.renderOrder = 5;
      core.renderOrder = 6;
      const halo = glowSprite(TOX);
      halo.visible = true;
      root.add(shell, core, halo);
      scene.add(root);
      this.melts.push({ root, shell, shellMat, core, coreMat, halo, t: MELT_DUR, R: 1 });
    }
  }

  spawn(x: number, floor: number, z: number, R: number): void {
    let m = this.melts[0];
    for (const v of this.melts) if (v.t > m.t) m = v;
    m.t = 0;
    m.R = R;
    m.root.position.set(x, floor + 0.9, z);
    this.pose(m);
  }

  private pose(m: Melt): void {
    const t = m.t;
    if (t >= MELT_DUR) {
      m.root.visible = false;
      return;
    }
    m.root.visible = true;
    const R = m.R;
    // Swell (ease out) to MELT_SWELL x R, a beat of crackling, then pop out to R and fade.
    let s: number;
    let op: number;
    if (t < MELT_POP) {
      s = R * MELT_SWELL * (0.25 + 0.75 * ease(t / MELT_POP));
      op = 0.9;
    } else {
      const k = (t - MELT_POP) / (MELT_DUR - MELT_POP);
      s = R * (MELT_SWELL + (1.05 - MELT_SWELL) * ease(k * 1.4));
      op = 0.9 * (1 - k) ** 1.6;
    }
    m.shell.scale.set(s, s * 0.8, s);
    m.shellMat.uniforms.uOpacity.value = op;
    m.shellMat.uniforms.uPow.value = t < MELT_POP ? 2.2 : 2.2 + 4 * ((t - MELT_POP) / (MELT_DUR - MELT_POP));
    m.shellMat.uniforms.uCrackle.value = t < MELT_POP ? 0.9 : 0.3;
    // Core: a bright Cherenkov ball, biggest at the pop.
    const pk = t < MELT_POP ? t / MELT_POP : Math.max(0, 1 - (t - MELT_POP) / 0.2);
    const cs = 0.4 + 1.1 * pk;
    m.core.visible = pk > 0.01;
    m.core.scale.setScalar(cs);
    m.coreMat.uniforms.uOpacity.value = 0.85 * pk;
    m.halo.scale.setScalar(2.5 + R * 0.6 * pk);
    m.halo.material.opacity = 0.55 * pk;
  }

  update(dt: number): void {
    for (const m of this.melts) {
      if (m.t >= MELT_DUR) continue;
      m.t += dt;
      this.pose(m);
    }
  }

  get roots(): THREE.Object3D[] {
    return [this.melts[0].root];
  }

  clear(): void {
    for (const m of this.melts) {
      m.t = MELT_DUR;
      m.root.visible = false;
    }
  }
}

/* ------------------------------------------------------------------ NUKE: mushroom cloud */

/** Billowing cloud material (opaque, shaded): vertices pushed out along the normal by 3D noise that rolls round the
 *  torus tube (uMode 0, the cap's rim) or rises (uMode 1, stem / dome); the displaced surface is re-normalled (finite
 *  differences) so the billows catch a fixed sun and shade their folds. Grey-olive smoke that glows toxic green from
 *  inside (underside and folds) while hot, white-hot Cherenkov at the start (uHeat), dissolving with a glowing edge.
 *  uFreq: billows per unit of the (scaled) mesh. */
function cloudMaterial(mode: number, seed: number): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      ...THREE.UniformsLib.fog,
      uTime: isoClock,
      uMode: { value: mode },
      uSeed: { value: seed },
      uBillow: { value: 0.35 },
      uFreq: { value: 1 },
      uFlow: { value: 0.8 },
      uGlow: { value: 1 },
      uHeat: { value: 0 },
      uDissolve: { value: 0 },
      uSmoke: col(SMOKE),
      uShade: col(SMOKE_DARK),
      uGlowC: col(TOX),
      uHotC: col(CHER),
    },
    vertexShader: /* glsl */ `
      #include <fog_pars_vertex>
      uniform float uTime, uMode, uSeed, uBillow, uFreq, uFlow;
      varying vec3 vN;
      varying vec3 vObj;
      varying float vCav;
      ${NOISE}
      float D(vec3 p) {
        vec3 q;
        if (uMode < 0.5) {
          // torus (ring radius 1 in xz): the point re-posed on a tube rolled by -uTime * uFlow (up the inside, out over
          // the top, down the outside)
          float rr = length(p.xz);
          vec2 dir = p.xz / max(rr, 1e-4);
          float a = atan(p.y, rr - 1.0) - uTime * uFlow;
          q = 2.4 * vec3(dir.x * (1.0 + 0.55 * cos(a)), 0.55 * sin(a), dir.y * (1.0 + 0.55 * cos(a)));
        } else {
          q = p * 2.2 + vec3(0.0, -uTime * uFlow, 0.0);
        }
        q = q * uFreq + uSeed;
        // billowy (cauliflower) profile: three octaves, rounded tops
        float d = n3(q) * 0.55 + n3(q * 2.2 + 7.0) * 0.3 + n3(q * 4.6 + 3.0) * 0.15;
        return smoothstep(0.15, 0.85, d);
      }
      void main() {
        vec3 n = normal;
        vec3 t = normalize(cross(n, abs(n.y) < 0.95 ? vec3(0.0, 1.0, 0.0) : vec3(1.0, 0.0, 0.0)));
        vec3 b = cross(n, t);
        float e = 0.03;
        float d0 = D(position);
        vec3 p0 = position + n * (d0 - 0.45) * uBillow;
        vec3 p1 = position + t * e;
        p1 += n * (D(p1) - 0.45) * uBillow;
        vec3 p2 = position + b * e;
        p2 += n * (D(p2) - 0.45) * uBillow;
        vec3 dn = normalize(cross(p1 - p0, p2 - p0));
        if (dot(dn, n) < 0.0) dn = -dn;
        vCav = d0;
        vObj = position;
        vec3 sc = vec3(length(modelMatrix[0].xyz), length(modelMatrix[1].xyz), length(modelMatrix[2].xyz));
        vN = normalize(mat3(modelMatrix) * (dn / (sc * sc)));
        vec4 mvPosition = modelViewMatrix * vec4(p0, 1.0);
        gl_Position = projectionMatrix * mvPosition;
        #include <fog_vertex>
      }`,
    fragmentShader: /* glsl */ `
      #include <fog_pars_fragment>
      uniform float uTime, uSeed, uGlow, uHeat, uDissolve;
      uniform vec3 uSmoke, uShade, uGlowC, uHotC;
      varying vec3 vN;
      varying vec3 vObj;
      varying float vCav;
      ${NOISE}
      void main() {
        float dn = n3(vObj * 3.3 + uSeed + vec3(0.0, uTime * 0.3, 0.0)) * 0.7 + vCav * 0.3;
        if (dn < uDissolve) discard;
        vec3 N = normalize(vN);
        float sun = clamp(dot(N, normalize(vec3(0.35, 0.85, 0.25))), 0.0, 1.0);
        float lit = clamp(0.12 + 0.68 * sun + 0.2 * (0.5 + 0.5 * N.y), 0.0, 1.0);
        float ao = 0.5 + 0.65 * smoothstep(0.2, 0.75, vCav);
        vec3 c = mix(uShade, uSmoke, lit) * ao;
        float under = clamp(-N.y * 0.9 + 0.15, 0.0, 1.0);
        float fold = 1.0 - smoothstep(0.22, 0.5, vCav);
        float g = uGlow * pow(max(under, fold), 1.3);
        c = mix(c, uGlowC * (0.75 + 0.35 * fold), clamp(g * 0.9, 0.0, 0.92));
        c = mix(c, uHotC * (0.85 + 0.25 * fold), clamp(uHeat, 0.0, 1.0));
        c += uGlowC * smoothstep(uDissolve + 0.06, uDissolve, dn) * step(0.001, uDissolve) * 0.7;
        gl_FragColor = vec4(clamp(c, 0.0, 1.6), 1.0);
        #include <colorspace_fragment>
        #include <fog_fragment>
      }`,
    toneMapped: false,
    fog: true,
  });
}

/** One puff billboard around the cap (soft edges over the shaded mesh). */
interface Puff {
  s: THREE.Sprite;
  a: number;
  ring: number;
  dy: number;
  size: number;
}

/** The NUKE: flash, shock dome, mushroom cloud (stem, rolling toroidal cap + dome, soft puffs), base surge, crater. */
export class NukeFx {
  private readonly root = new THREE.Group();
  private readonly cloud = new THREE.Group();
  private readonly stem: THREE.Mesh;
  private readonly cap: THREE.Mesh;
  private readonly dome: THREE.Mesh;
  private readonly surge: THREE.Mesh;
  private readonly mats: THREE.ShaderMaterial[];
  private readonly surgeMat: THREE.ShaderMaterial;
  private readonly flash: THREE.Mesh;
  private readonly flashMat: THREE.ShaderMaterial;
  private readonly shock: THREE.Mesh;
  private readonly shockMat: THREE.ShaderMaterial;
  private readonly halo: THREE.Sprite;
  private readonly capGlow: THREE.Sprite;
  private readonly puffs: Puff[] = [];
  private t = -1;
  private R = 18;
  private pulseK = 0;

  constructor(scene: THREE.Scene, sph: THREE.BufferGeometry) {
    const stemGeo = new THREE.CylinderGeometry(0.55, 1, 1, 24, 14, true);
    stemGeo.translate(0, 0.5, 0);
    const torusGeo = new THREE.TorusGeometry(1, 0.55, 24, 64);
    torusGeo.rotateX(Math.PI / 2);
    const domeGeo = new THREE.SphereGeometry(1, 40, 24);
    const surgeGeo = new THREE.TorusGeometry(1, 0.085, 12, 160);
    surgeGeo.rotateX(Math.PI / 2);
    const stemMat = cloudMaterial(1, 3.1);
    stemMat.uniforms.uFlow.value = 1.6;
    stemMat.uniforms.uBillow.value = 0.5;
    stemMat.uniforms.uFreq.value = 1.8;
    const capMat = cloudMaterial(0, 7.7);
    capMat.uniforms.uBillow.value = 0.3;
    capMat.uniforms.uFreq.value = 2.4;
    const domeMat = cloudMaterial(1, 1.3);
    domeMat.uniforms.uBillow.value = 0.26;
    domeMat.uniforms.uFreq.value = 2.2;
    domeMat.uniforms.uFlow.value = 0.5;
    this.surgeMat = cloudMaterial(0, 5.2);
    this.surgeMat.uniforms.uBillow.value = 0.11;
    // Pale dust, not the cap's dark smoke.
    this.surgeMat.uniforms.uSmoke.value.setHex(0xd2d6c4);
    this.surgeMat.uniforms.uShade.value.setHex(0x7e8670);
    this.surgeMat.uniforms.uFreq.value = 5;
    this.surgeMat.uniforms.uFlow.value = 1.4;
    this.mats = [stemMat, capMat, domeMat];
    this.stem = new THREE.Mesh(stemGeo, stemMat);
    this.cap = new THREE.Mesh(torusGeo, capMat);
    this.dome = new THREE.Mesh(domeGeo, domeMat);
    this.surge = new THREE.Mesh(surgeGeo, this.surgeMat);
    for (const m of [this.stem, this.cap, this.dome, this.surge]) m.frustumCulled = false;
    this.capGlow = glowSprite(TOX);
    this.capGlow.visible = true;
    const puffMap = softPuffTexture();
    for (let i = 0; i < 14; i++) {
      const s = new THREE.Sprite(new THREE.SpriteMaterial({ alphaMap: puffMap, color: SMOKE, transparent: true, opacity: 0, depthWrite: false, toneMapped: false }));
      s.renderOrder = 5;
      const top = i >= 10;
      this.puffs.push({ s, a: (i / 10) * Math.PI * 2 + (i % 2) * 0.3, ring: top ? 0.45 : 1.15, dy: top ? 0.55 : -0.05 + (i % 3) * 0.12, size: top ? 1.7 : 1.35 });
      this.cloud.add(s);
    }
    this.cloud.add(this.stem, this.cap, this.dome, this.capGlow);
    // Flash core + halo, and the fresnel shock dome that settles at the blast radius.
    this.flashMat = shellMaterial(TOX, CHER);
    this.flashMat.uniforms.uPow.value = 1.1;
    this.flashMat.uniforms.uCore.value = 0.6;
    this.flashMat.uniforms.uCrackle.value = 0;
    this.flash = new THREE.Mesh(sph, this.flashMat);
    this.flash.renderOrder = 7;
    this.shockMat = shellMaterial(TOX, DEEP);
    this.shockMat.uniforms.uPow.value = 3.2;
    this.shock = new THREE.Mesh(sph, this.shockMat);
    this.shock.renderOrder = 6;
    this.halo = glowSprite(TOX);
    this.halo.visible = true;
    this.root.add(this.cloud, this.surge, this.flash, this.shock, this.halo);
    this.root.visible = false;
    scene.add(this.root);
  }

  /** The surge's height above the floor (the snow top round the blast). */
  private surgeY = 0.3;

  /** Detonate at (x, floor, z) with blast radius R; `snowY`: height of the snow top round it above the floor. */
  spawn(x: number, floor: number, z: number, R: number, snowY = 0): void {
    this.t = 0;
    this.surgeY = snowY + 0.25;
    this.R = R;
    this.pulseK = 0;
    this.root.position.set(x, floor, z);
    const seed = fxRand() * 20;
    for (let i = 0; i < this.mats.length; i++) this.mats[i].uniforms.uSeed.value = seed + i * 3.3;
    this.root.visible = true;
    this.update(0);
  }

  /** An afterflash: the cloud lights up from inside (k 0..1). */
  pulse(k: number): void {
    this.pulseK = Math.max(this.pulseK, k);
  }

  get active(): boolean {
    return this.t >= 0;
  }

  update(dt: number): void {
    if (this.t < 0) return;
    this.t += dt;
    const t = this.t;
    if (t > DISSOLVE_T1 + 0.2) {
      this.t = -1;
      this.root.visible = false;
      return;
    }
    this.pulseK = Math.max(0, this.pulseK - dt * 3.5);
    const lo = currentPreset().fxScale < 1;
    // Flash: a white-hot Cherenkov ball that blooms out and collapses into the stem within FLASH_DUR (bounded: never
    // past ~5 m, so the chase camera is never inside it).
    const fk = t / FLASH_DUR;
    this.flash.visible = fk < 1;
    if (fk < 1) {
      const s = 1.2 + 3 * Math.sin(Math.min(1, fk * 2.2) * Math.PI * 0.5) * (1 - fk * 0.6);
      this.flash.position.set(0, 1.4 + fk * 1.5, 0);
      this.flash.scale.setScalar(s);
      this.flashMat.uniforms.uOpacity.value = (1 - fk) ** 2 * 0.6;
    }
    this.halo.position.set(0, 2.2, 0);
    const hk = clamp01(1 - t / 0.6);
    this.halo.scale.setScalar(5 + 8 * (1 - hk));
    this.halo.material.opacity = 0.22 * hk * hk;
    // Shock dome: out to R in DOME_GROW, a thin fresnel shell lingering at R (the blast area), fading by DOME_DUR.
    const dk = t / DOME_DUR;
    this.shock.visible = dk < 1;
    if (dk < 1) {
      const r = this.R * (0.2 + 0.8 * ease(t / DOME_GROW));
      this.shock.scale.set(r, r * 0.62, r);
      this.shockMat.uniforms.uOpacity.value = (t < 0.08 ? t / 0.08 : 1) * 0.75 * (1 - dk) ** 1.2;
      this.shockMat.uniforms.uCrackle.value = 0.35 * (1 - dk);
    }
    // Mushroom cloud.
    const rise = ease(t / STEM_RISE);
    const stemH = STEM_H * rise;
    const capY = CAP_Y0 + (STEM_H - CAP_Y0 + 0.3) * ease(t / CAP_RISE) + 0.12 * Math.max(0, t - CAP_RISE);
    const capS = t < CAP_RISE ? CAP_S0 + (CAP_S1 - CAP_S0) * ease(t / CAP_RISE) : CAP_S1 + (CAP_S2 - CAP_S1) * clamp01((t - CAP_RISE) / (DISSOLVE_T1 - CAP_RISE));
    const stemW = 0.6 + 0.3 * rise;
    this.stem.scale.set(stemW, Math.max(0.05, stemH - capS * 0.2), stemW);
    this.cap.position.set(0, capY, 0);
    this.cap.scale.set(capS, capS * 0.95, capS);
    this.dome.position.set(0, capY + capS * 0.28, 0);
    this.dome.scale.set(capS * 1.02, capS * 0.62, capS * 1.02);
    const heat = clamp01(1 - t / 0.22);
    const cool = clamp01((t - COOL_T0) / (COOL_T1 - COOL_T0));
    const glow = 1.05 * (1 - cool) ** 1.4 + 0.14 + this.pulseK * 0.8;
    const dis = clamp01((t - DISSOLVE_T0) / (DISSOLVE_T1 - DISSOLVE_T0));
    for (const m of this.mats) {
      m.uniforms.uHeat.value = heat * 0.4;
      m.uniforms.uGlow.value = glow;
      m.uniforms.uDissolve.value = dis * 1.02;
    }
    // The stem glows hottest and fades first.
    this.mats[0].uniforms.uGlow.value = glow * 1.15;
    this.mats[0].uniforms.uDissolve.value = clamp01(dis * 1.3);
    this.capGlow.position.set(0, capY - capS * 0.15, 0);
    this.capGlow.scale.set(capS * 3.4, capS * 2.2, 1);
    this.capGlow.material.opacity = clamp01(0.14 * (1 - cool) + 0.22 * this.pulseK) * (1 - dis);
    // Puffs: soft edges round the cap rim and its top, coloured with the cooling cloud.
    for (let i = 0; i < this.puffs.length; i++) {
      const p = this.puffs[i];
      const show = !lo || i % 2 === 0;
      p.s.visible = show;
      if (!show) continue;
      const a = p.a + t * 0.25;
      p.s.position.set(Math.sin(a) * capS * p.ring, capY + capS * p.dy, Math.cos(a) * capS * p.ring);
      p.s.scale.setScalar(capS * p.size * (0.85 + 0.15 * Math.sin(t * 1.3 + i)));
      const m = p.s.material;
      m.color.setHex(SMOKE).lerp(_c.setHex(TOX), clamp01(glow * 0.45 * (p.dy < 0.3 ? 1 : 0.5)));
      m.opacity = 0.75 * clamp01(t / 0.3) * (1 - dis);
    }
    // Base surge: a low rolling ring racing out along the ground, dissolving as it slows.
    const sk = t / SURGE_DUR;
    this.surge.visible = sk < 1;
    if (sk < 1) {
      const r = 2 + this.R * 0.8 * ease(sk * 1.6);
      this.surge.position.set(0, this.surgeY, 0);
      this.surge.scale.set(r, 6 + 4 * (1 - sk), r);
      const su = this.surgeMat.uniforms;
      su.uGlow.value = 0.7 * (1 - sk) ** 2 + 0.08 + this.pulseK * 0.3;
      su.uHeat.value = heat * 0.4;
      su.uDissolve.value = clamp01((sk - 0.04) / 0.8) ** 0.7 * 1.02;
    }
  }

  get roots(): THREE.Object3D[] {
    return [this.root];
  }

  clear(): void {
    this.t = -1;
    this.root.visible = false;
  }
}

/* ------------------------------------------------------------------ radiation shimmer */

/** A soft fresnel shimmer over every irradiated bot (instanced, immediate mode: begin(), add() per bot, end()):
 *  a crawling green haze that wobbles, stronger while a RAD DOSE soaks in. */
export class RadShimmer {
  private readonly mesh: THREE.InstancedMesh;
  private readonly k: THREE.InstancedBufferAttribute;
  private n = 0;

  constructor(scene: THREE.Scene) {
    const geo = new THREE.IcosahedronGeometry(1, 3);
    this.k = new THREE.InstancedBufferAttribute(new Float32Array(SHIMMER_MAX), 1);
    this.k.setUsage(THREE.DynamicDrawUsage);
    geo.setAttribute('aK', this.k);
    const mat = new THREE.ShaderMaterial({
      uniforms: { uTime: isoClock, uTox: col(TOX), uHaz: col(HAZ) },
      vertexShader: /* glsl */ `
        attribute float aK;
        uniform float uTime;
        varying vec3 vN;
        varying vec3 vV;
        varying vec3 vObj;
        varying float vK;
        ${NOISE}
        void main() {
          vec3 seed = instanceMatrix[3].xyz;
          float w = n3(position * 2.0 + seed + vec3(0.0, -uTime * 2.5, 0.0));
          vec3 p = position * (1.0 + (w - 0.5) * 0.22);
          vec4 wp = modelMatrix * instanceMatrix * vec4(p, 1.0);
          vN = normalize(mat3(modelMatrix * instanceMatrix) * normal);
          vV = cameraPosition - wp.xyz;
          vObj = position + seed * 0.37;
          vK = aK;
          gl_Position = projectionMatrix * viewMatrix * wp;
        }`,
      fragmentShader: /* glsl */ `
        uniform float uTime;
        uniform vec3 uTox, uHaz;
        varying vec3 vN;
        varying vec3 vV;
        varying vec3 vObj;
        varying float vK;
        ${NOISE}
        void main() {
          float f = 1.0 - abs(dot(normalize(vN), normalize(vV)));
          float rim = pow(f, 2.2);
          float s = n3(vObj * 3.0 + vec3(0.0, -uTime * 3.0, 0.0));
          float flick = 0.75 + 0.25 * sin(uTime * 17.0 + vObj.x * 9.0);
          float a = (rim * (0.45 + 0.55 * s) + smoothstep(0.62, 0.8, s) * 0.2) * vK * flick;
          gl_FragColor = vec4(mix(uTox, uHaz, s * s * 0.6), clamp(a, 0.0, 1.0));
        }`,
      transparent: true,
      depthWrite: false,
      toneMapped: false,
      blending: THREE.AdditiveBlending,
    });
    this.mesh = new THREE.InstancedMesh(geo, mat, SHIMMER_MAX);
    this.mesh.count = 0;
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 5;
    this.mesh.visible = false;
    scene.add(this.mesh);
  }

  begin(): void {
    this.n = 0;
  }

  /** A shimmer round a bot (feet at (x, y, z), body radius r), strength k 0..1. */
  add(x: number, y: number, z: number, r: number, k: number): void {
    if (this.n >= SHIMMER_MAX) return;
    const s = r * 1.25;
    _p.set(x, y + r * 0.75, z);
    _s.set(s, s * 0.95, s);
    _m.compose(_p, _q.setFromEuler(_e.set(0, 0, 0)), _s);
    this.mesh.setMatrixAt(this.n, _m);
    this.k.setX(this.n, k);
    this.n++;
  }

  end(): void {
    const lo = currentPreset().fxScale < 1;
    this.mesh.count = lo ? 0 : this.n;
    this.mesh.visible = this.mesh.count > 0;
    if (this.mesh.visible) {
      this.mesh.instanceMatrix.needsUpdate = true;
      this.k.needsUpdate = true;
    }
  }

  /** One live instance for the shader warm-up (standIns copies a single instance). */
  get roots(): THREE.Object3D[] {
    return [this.mesh];
  }

  clear(): void {
    this.n = 0;
    this.mesh.count = 0;
    this.mesh.visible = false;
  }
}

/* ------------------------------------------------------------------ the kit's set */

/** Every pooled ISOTOPE effect (built lazily by combat/isotope.ts, once per kit). */
export class IsotopeFx {
  readonly spray: SprayJet;
  readonly waves: ToxicWaves;
  readonly melts: Melts;
  readonly nuke: NukeFx;
  readonly shimmer: RadShimmer;

  constructor(scene: THREE.Scene) {
    const sph = new THREE.SphereGeometry(1, 32, 20);
    this.spray = new SprayJet(scene);
    this.waves = new ToxicWaves(scene);
    this.melts = new Melts(scene, sph);
    this.nuke = new NukeFx(scene, sph);
    this.shimmer = new RadShimmer(scene);
  }

  update(dt: number): void {
    this.waves.update(dt);
    this.melts.update(dt);
    this.nuke.update(dt);
  }

  /** Visible off-scene stand-ins of every (hidden) effect for the shader warm-up. */
  warmMeshes(extra: readonly THREE.Object3D[]): THREE.Object3D[] {
    const out = standIns([this.spray.root, ...this.waves.roots, ...this.melts.roots, ...this.nuke.roots, ...this.shimmer.roots, ...extra]);
    // stand-ins are drawn by the warm-up compile only: give each a sane pose
    for (const o of out) o.position.set(0, -50, 0);
    return out;
  }

  clear(): void {
    this.spray.hide();
    this.waves.clear();
    this.melts.clear();
    this.nuke.clear();
    this.shimmer.clear();
  }
}
