import * as THREE from 'three';
import { Shockwaves, addMat, paintMat, type ShockPalette } from '../entities/combat/arsenalFx';
import { standIns } from '../render/standIns';

/* VOLT-9 ability visuals that need more than bolts and the shared Fx batches:
 *   - THUNDERCLAP: a plasma dome that bursts out to the clap radius, its shell laced with a cellular web of electric
 *     veins (a procedural vein texture scrolled across it so the web crawls), over a blue-violet ground shockwave
 *     (the shared Shockwaves, re-tinted) whose band ends exactly on the hit radius.
 *   - STATIC FIELD: a crackling fence at the field's real radius that rides with the rover: a painted electric-blue
 *     band and a hot line on the ground, and a low vein-laced wall that flickers, turns and pops taller on each pulse.
 *   - ARC LANCE: an impact glow where the lance bites (a white-hot core in a cyan halo) over a painted blue ground
 *     glow, so the hit point reads on sunlit snow without bloom.
 * Every additive layer has a painted (normal-blend) partner in a saturated blue: additive cyan alone washes out to
 * white on snow and on the no-bloom path. Pooled: built once (lazily, by the kit), posed and faded per frame;
 * nothing is allocated per frame. No canvas: the vein texture is a DataTexture, so the headless sim can build it. */

/** Palette: saturated blue-violet for painted layers, cyan glow, white-hot cores. */
const DEEP = 0x1f3fe8;
const VIOLET = 0x4a2cff;
const CYAN = 0x7fdcff;
const HOT = 0xeaf9ff;
/** The Thunderclap / SUPERCELL ground shockwave colours. */
export const VOLT_SHOCK: ShockPalette = { band: DEEP, hot: HOT, wall: 0x4fb4ff, tint: 0x5f7cff };

/** Vein texture: size (px), cell sites, vein half-width (in F2 - F1 distance, texels) and sharpness. */
const VEIN_W = 128;
const VEIN_H = 64;
const VEIN_SITES = 46;
const VEIN_EDGE = 2.4;
const VEIN_POW = 1.6;

/** THUNDERCLAP dome: pool, life (s), grow time (s, ease-out from DOME_START x R), height (x R), vein tiling,
 *  vein crawl speed (texture offset / s) and peak opacities (additive veins, painted veins, soft glow shell). */
const DOMES = 2;
const DOME_LIFE = 0.62;
const DOME_GROW = 0.3;
const DOME_START = 0.2;
const DOME_H = 0.42;
const DOME_TILE = 4;
const VEIN_CRAWL = 1.6;
const DOME_VEIN = 1;
const DOME_PAINT = 0.55;
const DOME_GLOW = 0.4;

/** STATIC FIELD fence: wall height (m) at rest and on a pulse, vein tiling round the wall, turn speed (rad/s),
 *  fade in / out (s), pulse decay (1/s) and peak opacities (band, hot line, wall veins, painted wall veins). */
const FENCE_H = 1.5;
const FENCE_PULSE_H = 2.3;
const FENCE_TILE = 8;
/** Vertical vein tiling on the fence (keeps the cells about square on a ~1.5 m wall round a ~40 m rim). */
const FENCE_TILE_V = 0.45;
const FENCE_SPIN = 0.9;
const FENCE_IN = 0.12;
const FENCE_OUT = 0.3;
const PULSE_DECAY = 5;
const FENCE_BAND = 0.75;
const FENCE_LINE = 1;
const FENCE_VEIN = 1;
const FENCE_PAINT = 0.7;

/** ARC LANCE impact: pool, life (s), core / halo / ground glow radius (m). */
const IMPACTS = 8;
const IMPACT_LIFE = 0.2;
const IMPACT_CORE = 0.32;
const IMPACT_HALO = 0.95;
const IMPACT_POOL = 1.5;

/* ------------------------------------------------------------------ shared geometry / textures */

let veinData: Uint8Array | null = null;
/** A cellular web of electric veins (Worley F2 - F1 edges, wrapping in u), white with the veins in alpha. The pixels
 *  are computed once and shared; the texture object is made per VoltFx (no module-level three object: a three
 *  object's UUID draws Math.random, and a cache that only the first builder fills would make seeded sims differ
 *  run to run). */
function veinTexture(): THREE.DataTexture {
  const t = new THREE.DataTexture(veinData ??= veinPixels(), VEIN_W, VEIN_H, THREE.RGBAFormat);
  t.wrapS = THREE.RepeatWrapping;
  t.wrapT = THREE.RepeatWrapping;
  t.magFilter = THREE.LinearFilter;
  t.minFilter = THREE.LinearFilter;
  t.needsUpdate = true;
  return t;
}

function veinPixels(): Uint8Array {
  // Deterministic sites (no gameplay RNG drawn at load).
  let seed = 1337;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) - 1) / 2147483646;
  const sx = new Float32Array(VEIN_SITES);
  const sy = new Float32Array(VEIN_SITES);
  for (let i = 0; i < VEIN_SITES; i++) {
    sx[i] = rnd() * VEIN_W;
    sy[i] = rnd() * VEIN_H;
  }
  const data = new Uint8Array(VEIN_W * VEIN_H * 4);
  for (let y = 0; y < VEIN_H; y++)
    for (let x = 0; x < VEIN_W; x++) {
      let f1 = Infinity;
      let f2 = Infinity;
      for (let i = 0; i < VEIN_SITES; i++) {
        // Wrap in x (the texture goes round the dome / wall).
        let dx = Math.abs(x - sx[i]);
        if (dx > VEIN_W / 2) dx = VEIN_W - dx;
        const dy = y - sy[i];
        const d = Math.sqrt(dx * dx + dy * dy);
        if (d < f1) {
          f2 = f1;
          f1 = d;
        } else if (d < f2) f2 = d;
      }
      const v = Math.max(0, 1 - (f2 - f1) / VEIN_EDGE) ** VEIN_POW;
      const o = (y * VEIN_W + x) * 4;
      data[o] = data[o + 1] = data[o + 2] = 255;
      data[o + 3] = Math.round(255 * v);
    }
  return data;
}

/** Write a vertex alpha (RGBA colour attribute, white) from `alpha(x, y, z)`. */
function withAlpha(g: THREE.BufferGeometry, alpha: (x: number, y: number, z: number) => number): THREE.BufferGeometry {
  const pos = g.getAttribute('position');
  const col = new Float32Array(pos.count * 4);
  for (let i = 0; i < pos.count; i++) col.set([1, 1, 1, alpha(pos.getX(i), pos.getY(i), pos.getZ(i))], i * 4);
  g.setAttribute('color', new THREE.BufferAttribute(col, 4));
  return g;
}

/** A vein-mapped material (own texture so the tiling and crawl can differ; the pixels are shared). */
function veinMat(color: number, opacity: number, additive: boolean, tileU: number, tileV: number): THREE.MeshBasicMaterial {
  const map = veinTexture();
  map.repeat.set(tileU, tileV);
  return new THREE.MeshBasicMaterial({
    color,
    map,
    vertexColors: true,
    transparent: true,
    opacity,
    depthWrite: false,
    toneMapped: false,
    side: THREE.DoubleSide,
    blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending,
  });
}

/** Plain vertex-alpha material. */
function fadeMat(color: number, opacity: number, additive: boolean): THREE.MeshBasicMaterial {
  return new THREE.MeshBasicMaterial({
    color,
    vertexColors: true,
    transparent: true,
    opacity,
    depthWrite: false,
    toneMapped: false,
    side: THREE.DoubleSide,
    blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending,
  });
}

/** A flat ring in the XZ plane (outer radius 1), lifted off the ground with a polygon offset (no z-fighting). */
function flatRing(r0: number, mat: THREE.MeshBasicMaterial, seg = 96): THREE.Mesh {
  const g = new THREE.RingGeometry(r0, 1, seg);
  g.rotateX(-Math.PI / 2);
  mat.side = THREE.DoubleSide;
  mat.polygonOffset = true;
  mat.polygonOffsetFactor = -2;
  mat.polygonOffsetUnits = -2;
  return new THREE.Mesh(g, mat);
}

const opa = (m: THREE.Mesh, o: number) => ((m.material as THREE.MeshBasicMaterial).opacity = o);
const vmap = (m: THREE.Mesh) => (m.material as THREE.MeshBasicMaterial).map as THREE.Texture;

/* ------------------------------------------------------------------ pooled parts */

interface Dome {
  root: THREE.Group;
  veins: THREE.Mesh;
  paint: THREE.Mesh;
  glow: THREE.Mesh;
  t: number;
  R: number;
}

interface Impact {
  root: THREE.Group;
  core: THREE.Mesh;
  halo: THREE.Mesh;
  pool: THREE.Mesh;
  poolHot: THREE.Mesh;
  t: number;
  big: number;
}

/** All of one VOLT-9's dedicated meshes (one per kit: bots and remote plows each get their own). */
export class VoltFx {
  /** Thunderclap / SUPERCELL ground shockwaves (blue-violet). */
  readonly shock: Shockwaves;
  private readonly domes: Dome[] = [];
  private readonly impacts: Impact[] = [];
  /** STATIC FIELD fence. */
  private readonly fence = new THREE.Group();
  private readonly fBand: THREE.Mesh;
  private readonly fLine: THREE.Mesh;
  private readonly fWall: THREE.Mesh;
  private readonly fPaint: THREE.Mesh;
  /** Fence state: shown 0..1, pulse 0..1, base radius (m), seconds since last posed, was the pulse the first. */
  private fOn = 0;
  private fPulse = 0;
  private fR = 6.5;
  private fSeen = 99;
  private fFirst = false;
  private nextImpact = 0;

  constructor(scene: THREE.Scene) {
    this.shock = new Shockwaves(scene, 4, VOLT_SHOCK);

    // Hemisphere y 0..1 (scaled to the dome): veins brightest low on the shell, a soft glow rising from the rim.
    const hemi = () => new THREE.SphereGeometry(1, 48, 14, 0, Math.PI * 2, 0, Math.PI / 2);
    const veinGeo = withAlpha(hemi(), (_x, y) => 0.25 + 0.75 * (1 - y) ** 1.3);
    const glowGeo = withAlpha(hemi(), (_x, y) => (1 - y) ** 2.4);
    for (let i = 0; i < DOMES; i++) {
      const root = new THREE.Group();
      const paint = new THREE.Mesh(veinGeo, veinMat(VIOLET, DOME_PAINT, false, DOME_TILE, DOME_TILE * 0.5));
      const veins = new THREE.Mesh(veinGeo, veinMat(CYAN, DOME_VEIN, true, DOME_TILE, DOME_TILE * 0.5));
      const glow = new THREE.Mesh(glowGeo, fadeMat(0x4f9cff, DOME_GLOW, true));
      paint.renderOrder = 5;
      glow.renderOrder = 6;
      veins.renderOrder = 7;
      root.add(paint, glow, veins);
      for (const m of root.children) m.frustumCulled = false;
      root.visible = false;
      scene.add(root);
      this.domes.push({ root, veins, paint, glow, t: 0, R: 1 });
    }

    // Fence: ground band + hot line, and a vein wall (open cylinder y 0..1) that fades out upward.
    this.fBand = flatRing(0.93, paintMat(DEEP, FENCE_BAND));
    this.fLine = flatRing(0.985, addMat(HOT, FENCE_LINE));
    const wallGeo = new THREE.CylinderGeometry(1, 1, 1, 72, 3, true);
    wallGeo.translate(0, 0.5, 0);
    withAlpha(wallGeo, (_x, y) => (1 - y) ** 1.1);
    this.fPaint = new THREE.Mesh(wallGeo, veinMat(VIOLET, FENCE_PAINT, false, FENCE_TILE, FENCE_TILE_V));
    this.fWall = new THREE.Mesh(wallGeo, veinMat(CYAN, FENCE_VEIN, true, FENCE_TILE, FENCE_TILE_V));
    this.fBand.renderOrder = 2;
    this.fLine.renderOrder = 3;
    this.fPaint.renderOrder = 5;
    this.fWall.renderOrder = 6;
    this.fence.add(this.fBand, this.fLine, this.fPaint, this.fWall);
    for (const m of this.fence.children) m.frustumCulled = false;
    this.fence.visible = false;
    scene.add(this.fence);

    // Impacts: white-hot core, cyan halo, a painted blue ground glow with a hot centre (radial vertex alpha).
    const ball = new THREE.SphereGeometry(1, 14, 10);
    const disc = withAlpha(new THREE.CircleGeometry(1, 32).rotateX(-Math.PI / 2), (x, _y, z) => (1 - Math.min(1, Math.hypot(x, z))) ** 1.6);
    for (let i = 0; i < IMPACTS; i++) {
      const root = new THREE.Group();
      const core = new THREE.Mesh(ball, addMat(0xffffff, 1));
      const halo = new THREE.Mesh(ball, addMat(0x3f8cff, 0.4));
      const pmat = fadeMat(DEEP, 0.7, false);
      pmat.polygonOffset = true;
      pmat.polygonOffsetFactor = pmat.polygonOffsetUnits = -2;
      const pool = new THREE.Mesh(disc, pmat);
      const hmat = fadeMat(CYAN, 0.9, true);
      hmat.polygonOffset = true;
      hmat.polygonOffsetFactor = hmat.polygonOffsetUnits = -3;
      const poolHot = new THREE.Mesh(disc, hmat);
      pool.renderOrder = 2;
      poolHot.renderOrder = 3;
      halo.renderOrder = 7;
      core.renderOrder = 8;
      root.add(pool, poolHot, halo, core);
      for (const m of root.children) m.frustumCulled = false;
      root.visible = false;
      scene.add(root);
      this.impacts.push({ root, core, halo, pool, poolHot, t: 0, big: 1 });
    }
  }

  /** THUNDERCLAP at (x, floorY, z) with hit radius R: the plasma dome and the ground shockwave (band ends at R). */
  clap(x: number, floorY: number, z: number, R: number, reduceFlash = false): void {
    let d = this.domes.find((v) => !v.root.visible);
    if (!d) d = this.domes.reduce((a, b) => (a.t > b.t ? a : b));
    d.t = 0;
    d.R = R;
    d.root.position.set(x, floorY + 0.05, z);
    d.root.rotation.y = Math.random() * Math.PI * 2;
    d.root.visible = true;
    this.poseDome(d);
    this.shock.reduceFlash = reduceFlash;
    // The band runs with the dome's foot (same ease, a touch longer) and stops on R.
    this.shock.spawn(x, floorY, z, R, { dur: 0.5, flashR: 1.8, flashY: 1.6, wallH: 2.4 });
    this.shock.spawn(x, floorY, z, R * 0.62, { dur: 0.36 });
  }

  /** A SUPERCELL wave: a ground shockwave out to `R` (no flash ball: the sky strikes are the light). */
  wave(x: number, floorY: number, z: number, R: number): void {
    this.shock.spawn(x, floorY, z, R, { dur: 0.7, wallH: 1.6 });
  }

  /** STATIC FIELD: pose the fence round the rover this frame (radius R m, the field's real hit radius). */
  field(x: number, floorY: number, z: number, R: number): void {
    // Height eased (the snow under a moving rover steps as it samples new ground); snapped when it first shows.
    const y = floorY + 0.1;
    this.fence.position.set(x, this.fOn > 0 ? this.fence.position.y + (y - this.fence.position.y) * 0.25 : y, z);
    this.fR = R;
    this.fSeen = 0;
  }

  /** STATIC FIELD pulse: the fence pops taller and brighter (`first`: the opening burst, bigger). */
  fieldPulse(first: boolean): void {
    this.fPulse = 1;
    this.fFirst = first;
  }

  /** ARC LANCE bite at `p` (the bolt's end on the bot); `floorY` under it; `big` scales it (a grounded arc). */
  impact(p: THREE.Vector3, floorY: number, big = 1): void {
    const m = this.impacts[this.nextImpact];
    this.nextImpact = (this.nextImpact + 1) % IMPACTS;
    m.t = 0;
    m.big = big;
    m.root.position.set(p.x, floorY, p.z);
    m.core.position.y = m.halo.position.y = Math.max(0.3, p.y - floorY);
    m.root.visible = true;
    this.poseImpact(m);
  }

  update(dt: number): void {
    this.shock.update(dt);
    const crawl = (dt * VEIN_CRAWL) / DOME_TILE;
    for (const d of this.domes) {
      if (!d.root.visible) continue;
      d.t += dt;
      if (d.t >= DOME_LIFE) {
        d.root.visible = false;
        continue;
      }
      vmap(d.veins).offset.x += crawl;
      vmap(d.veins).offset.y -= crawl * 0.7;
      vmap(d.paint).offset.copy(vmap(d.veins).offset);
      this.poseDome(d);
    }
    for (const m of this.impacts) {
      if (!m.root.visible) continue;
      m.t += dt;
      if (m.t >= IMPACT_LIFE) {
        m.root.visible = false;
        continue;
      }
      this.poseImpact(m);
    }
    this.updateFence(dt);
  }

  private poseDome(d: Dome): void {
    const k = d.t / DOME_LIFE;
    const g = Math.min(1, d.t / DOME_GROW);
    const r = d.R * (DOME_START + (1 - DOME_START) * (1 - (1 - g) ** 3));
    d.root.scale.set(r, r * DOME_H * (0.6 + 0.4 * g), r);
    // Bright through the burst, a flicker as it holds, then gone.
    const fade = k < 0.45 ? 1 : Math.max(0, 1 - (k - 0.45) / 0.55) ** 1.5;
    const flick = 0.75 + 0.25 * Math.random();
    opa(d.veins, DOME_VEIN * fade * flick);
    opa(d.paint, DOME_PAINT * fade);
    opa(d.glow, DOME_GLOW * fade * (1.4 - 0.4 * g));
  }

  private poseImpact(m: Impact): void {
    const k = m.t / IMPACT_LIFE;
    const f = (1 - k) ** 1.2;
    const flick = 0.8 + 0.4 * Math.random();
    m.core.scale.setScalar(IMPACT_CORE * m.big * flick * (1 - 0.4 * k));
    m.halo.scale.setScalar(IMPACT_HALO * m.big * (0.8 + 0.4 * k));
    m.pool.scale.setScalar(IMPACT_POOL * m.big * (0.85 + 0.3 * k));
    m.poolHot.scale.setScalar(IMPACT_POOL * 0.55 * m.big);
    opa(m.core, f);
    opa(m.halo, 0.4 * f * flick);
    opa(m.pool, 0.7 * f);
    opa(m.poolHot, 0.8 * f * flick);
  }

  private updateFence(dt: number): void {
    this.fSeen += dt;
    const want = this.fSeen < 0.1;
    this.fOn = want ? Math.min(1, this.fOn + dt / FENCE_IN) : Math.max(0, this.fOn - dt / FENCE_OUT);
    this.fPulse = Math.max(0, this.fPulse - dt * PULSE_DECAY);
    if (this.fOn <= 0) {
      this.fence.visible = false;
      return;
    }
    this.fence.visible = true;
    const p = this.fPulse * (this.fFirst ? 1.3 : 1);
    // The pulse snaps the fence out from just inside the radius; at rest it sits exactly on it.
    const R = this.fR * (1 - 0.06 * this.fPulse * this.fPulse);
    this.fBand.scale.setScalar(R);
    this.fLine.scale.setScalar(R);
    const h = FENCE_H + (FENCE_PULSE_H - FENCE_H) * Math.min(1, p) * (this.fFirst ? 1.2 : 1);
    this.fWall.scale.set(R, h, R);
    this.fPaint.scale.set(R, h, R);
    this.fWall.rotation.y = this.fPaint.rotation.y += dt * FENCE_SPIN;
    const map = vmap(this.fWall);
    map.offset.y -= dt * 0.9;
    map.offset.x += dt * 0.15;
    vmap(this.fPaint).offset.copy(map.offset);
    const flick = 0.7 + 0.3 * Math.random();
    const on = this.fOn;
    opa(this.fBand, FENCE_BAND * on * (0.8 + 0.2 * p));
    opa(this.fLine, FENCE_LINE * on * Math.min(1, flick + p));
    opa(this.fWall, FENCE_VEIN * on * Math.min(1.3, flick * (0.75 + 0.6 * p)));
    opa(this.fPaint, FENCE_PAINT * on * (0.8 + 0.3 * p));
  }

  /** Visible off-scene stand-ins of every hidden material here (Game's warm set). */
  warmMeshes(): THREE.Object3D[] {
    return standIns([this.domes[0].root, this.impacts[0].root, this.fence]);
  }

  clear(): void {
    this.shock.clear();
    for (const d of this.domes) d.root.visible = false;
    for (const m of this.impacts) m.root.visible = false;
    this.fence.visible = false;
    this.fOn = 0;
    this.fPulse = 0;
    this.fSeen = 99;
  }
}
