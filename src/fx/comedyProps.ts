import * as THREE from 'three';
import type { Slide } from '../config/comedy';
import { standIns } from '../render/standIns';

/* World-space props for the comedy layer (core/comedyDirector.ts):
 *  - OmegaSlides: MEGAPLOW Ω's hologram slide deck, hung over its head and turned to the camera. One canvas texture,
 *    redrawn only when the slide changes; the flip is a horizontal squash.
 *  - Flutters: small things that drift down and settle: a Rally Bot's "very nice hat" when it is wrecked, and the
 *    apology card a Snow Thief leaves behind. Pooled (FLUTTER_POOL each), no per-frame allocation.
 * Unlit materials (no light-count programs), compiled by the arena warm-up through warmMeshes(). */

const SLIDE_W = 6.4;
const SLIDE_H = 3.6;
const CW = 1024;
const CH = 576;
const PINK = '#ff4a7a';
const FLIP_T = 0.32;

export class OmegaSlides {
  readonly root = new THREE.Group();
  private readonly panel: THREE.Mesh;
  private readonly beam: THREE.Mesh;
  private readonly canvas: HTMLCanvasElement;
  private readonly g: CanvasRenderingContext2D | null;
  private readonly tex: THREE.CanvasTexture;
  private readonly mat: THREE.MeshBasicMaterial;
  private readonly beamMat: THREE.MeshBasicMaterial;
  private cur: Slide | null = null;
  private next: Slide | null = null;
  private flipT = 0;
  private fade = 0;
  private want = false;
  private time = 0;
  /** Slides shown (probes read it; capped). */
  readonly log: string[] = [];

  constructor(scene: THREE.Scene) {
    this.canvas = document.createElement('canvas');
    this.canvas.width = CW;
    this.canvas.height = CH;
    this.g = this.canvas.getContext('2d');
    this.tex = new THREE.CanvasTexture(this.canvas);
    this.tex.colorSpace = THREE.SRGBColorSpace;
    this.mat = new THREE.MeshBasicMaterial({ map: this.tex, transparent: true, opacity: 0, depthWrite: false, side: THREE.DoubleSide, toneMapped: false, fog: false });
    this.panel = new THREE.Mesh(new THREE.PlaneGeometry(SLIDE_W, SLIDE_H), this.mat);
    this.panel.renderOrder = 6;
    // the projector beam: a faint pink cone from Ω's head up to the slide
    this.beamMat = new THREE.MeshBasicMaterial({ color: 0xff4a7a, transparent: true, opacity: 0, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide, toneMapped: false, fog: false });
    const cone = new THREE.ConeGeometry(SLIDE_W * 0.4, 1.6, 4, 1, true);
    cone.rotateY(Math.PI / 4);
    cone.translate(0, -0.7, 0);
    this.beam = new THREE.Mesh(cone, this.beamMat);
    this.beam.renderOrder = 5;
    this.root.add(this.beam, this.panel);
    this.panel.position.y = SLIDE_H / 2 + 0.1;
    this.root.visible = false;
    this.root.name = 'omegaSlides';
    scene.add(this.root);
  }

  /** Show `slide` (flips over from the current one). */
  show(slide: Slide): void {
    this.want = true;
    if (this.cur === slide || this.next === slide) return;
    if (this.log.length >= 32) this.log.shift();
    this.log.push(slide.title);
    if (!this.cur || this.fade < 0.05) {
      this.cur = slide;
      this.draw(slide);
      this.flipT = 0;
      return;
    }
    this.next = slide;
    this.flipT = FLIP_T;
  }

  hide(): void {
    this.want = false;
  }

  get showing(): Slide | null {
    return this.want ? (this.next ?? this.cur) : null;
  }

  /** Per frame: follow the presenter (its feet at `x, z`, its head at `top`), face the camera. */
  update(dt: number, x: number, top: number, z: number, cam: THREE.Camera): void {
    this.time += dt;
    this.fade = Math.max(0, Math.min(1, this.fade + (this.want ? dt * 2.5 : -dt * 1.8)));
    if (this.fade <= 0) {
      this.root.visible = false;
      if (!this.want) {
        this.cur = null;
        this.next = null;
      }
      return;
    }
    this.root.visible = true;
    const r = this.root;
    r.position.set(x, top + 1.5 + Math.sin(this.time * 1.3) * 0.12, z);
    r.rotation.y = Math.atan2(cam.position.x - x, cam.position.z - z);
    let sx = 1;
    if (this.flipT > 0) {
      const before = this.flipT > FLIP_T / 2;
      this.flipT = Math.max(0, this.flipT - dt);
      if (before && this.flipT <= FLIP_T / 2 && this.next) {
        this.cur = this.next;
        this.next = null;
        this.draw(this.cur);
      }
      sx = Math.abs(this.flipT - FLIP_T / 2) / (FLIP_T / 2);
    }
    this.panel.scale.set(Math.max(0.02, sx), 1, 1);
    // hologram flicker
    const flick = 0.9 + 0.1 * Math.sin(this.time * 31) * Math.sin(this.time * 7.3);
    this.mat.opacity = this.fade * flick;
    this.beamMat.opacity = this.fade * 0.16 * flick;
  }

  private draw(s: Slide): void {
    const g = this.g;
    if (!g) return;
    g.clearRect(0, 0, CW, CH);
    // panel
    g.fillStyle = 'rgba(22, 6, 22, 0.82)';
    g.fillRect(8, 8, CW - 16, CH - 16);
    g.strokeStyle = PINK;
    g.lineWidth = 8;
    g.strokeRect(12, 12, CW - 24, CH - 24);
    // scanlines
    g.fillStyle = 'rgba(255, 120, 170, 0.06)';
    for (let y = 16; y < CH - 16; y += 6) g.fillRect(16, y, CW - 32, 2);
    // header bar
    g.fillStyle = PINK;
    g.fillRect(12, 12, CW - 24, 92);
    g.fillStyle = '#16060f';
    g.font = '900 54px Impact, "Arial Black", sans-serif';
    g.textBaseline = 'middle';
    g.fillText(s.title, 40, 60, CW - 200);
    g.font = '900 64px Impact, "Arial Black", sans-serif';
    g.textAlign = 'right';
    g.fillText('Ω', CW - 40, 62);
    g.textAlign = 'left';
    // bullets
    g.fillStyle = '#ffe4ef';
    g.font = '700 50px "Chakra Petch", "Segoe UI", sans-serif';
    let y = 170;
    for (const b of s.bullets) {
      g.fillStyle = PINK;
      g.fillRect(48, y - 9, 18, 18);
      g.fillStyle = '#ffe4ef';
      g.fillText(b, 88, y, s.chart ? 560 : CW - 140);
      y += 76;
    }
    // chart (right side)
    if (s.chart) this.chart(g, s.chart, 680, 150, 300, 300);
    // footer
    g.fillStyle = 'rgba(255, 200, 220, 0.6)';
    g.font = '700 24px "Chakra Petch", "Segoe UI", sans-serif';
    g.fillText('Ω WORKS — CONFIDENTIAL — DO NOT SHOW DRIVERS', 40, CH - 44);
    this.tex.needsUpdate = true;
  }

  private chart(g: CanvasRenderingContext2D, kind: NonNullable<Slide['chart']>, x: number, y: number, w: number, h: number): void {
    g.strokeStyle = 'rgba(255, 228, 239, 0.7)';
    g.lineWidth = 4;
    g.beginPath();
    g.moveTo(x, y);
    g.lineTo(x, y + h);
    g.lineTo(x + w, y + h);
    g.stroke();
    if (kind === 'pie') {
      const cx = x + w / 2;
      const cy = y + h / 2;
      g.fillStyle = PINK;
      g.beginPath();
      g.arc(cx, cy, h * 0.42, 0, Math.PI * 2);
      g.fill();
      g.fillStyle = '#ffe4ef';
      g.beginPath();
      g.moveTo(cx, cy);
      g.arc(cx, cy, h * 0.42, -0.06, 0.06);
      g.closePath();
      g.fill();
      return;
    }
    const pts = kind === 'up' ? [0.1, 0.2, 0.15, 0.45, 0.4, 0.95] : kind === 'down' ? [0.9, 0.7, 0.75, 0.4, 0.3, 0.04] : [0.5, 0.52, 0.49, 0.5, 0.51, 0.5];
    // bars
    g.fillStyle = 'rgba(255, 74, 122, 0.35)';
    const bw = w / pts.length;
    pts.forEach((p, i) => g.fillRect(x + i * bw + 8, y + h - p * h, bw - 16, p * h));
    // line + arrow
    g.strokeStyle = PINK;
    g.lineWidth = 9;
    g.beginPath();
    pts.forEach((p, i) => {
      const px = x + i * bw + bw / 2;
      const py = y + h - p * h;
      if (i === 0) g.moveTo(px, py);
      else g.lineTo(px, py);
    });
    g.stroke();
  }

  clear(): void {
    this.want = false;
    this.fade = 0;
    this.cur = null;
    this.next = null;
    this.root.visible = false;
  }

  warmMeshes(): THREE.Object3D[] {
    return standIns([this.root]);
  }
}

/* ------------------------------------------------------------------ flutters */

export const FLUTTER_POOL = 6;
const FLUTTER_LIFE = 5;

interface Flutter {
  mesh: THREE.Object3D;
  on: boolean;
  age: number;
  vx: number;
  vy: number;
  vz: number;
  spin: number;
  sway: number;
  /** Fall speed cap (m/s): the card floats, the hat drifts. */
  fall: number;
  landed: boolean;
}

export type FlutterKind = 'hat' | 'card';

export class Flutters {
  private readonly hats: Flutter[] = [];
  private readonly cards: Flutter[] = [];
  private readonly roots: THREE.Object3D[] = [];

  constructor(scene: THREE.Scene, private readonly groundAt: (x: number, z: number) => number) {
    // the Rally Bot's cap: red crown + brim, white front panel
    const red = new THREE.MeshBasicMaterial({ color: 0xd8202c, fog: true });
    const white = new THREE.MeshBasicMaterial({ color: 0xf2f2f4, fog: true });
    const crown = new THREE.SphereGeometry(0.34, 12, 6, 0, Math.PI * 2, 0, Math.PI / 2);
    crown.scale(1, 0.75, 1.05);
    const brim = new THREE.CylinderGeometry(0.3, 0.3, 0.04, 12, 1, false, -Math.PI / 2, Math.PI);
    brim.scale(1, 1, 1.4);
    brim.translate(0, 0.01, 0.22);
    const front = new THREE.PlaneGeometry(0.34, 0.16);
    front.translate(0, 0.14, 0.35);
    front.rotateX(-0.25);
    // the apology card: a folded white card with a printed "SORRY"
    const cardTex = makeCardTexture();
    const cardMat = new THREE.MeshBasicMaterial({ map: cardTex, side: THREE.DoubleSide, fog: true });
    const cardGeo = new THREE.PlaneGeometry(0.62, 0.42);
    for (let i = 0; i < FLUTTER_POOL; i++) {
      const hat = new THREE.Group();
      hat.add(new THREE.Mesh(crown, red), new THREE.Mesh(brim, red), new THREE.Mesh(front, white));
      hat.visible = false;
      scene.add(hat);
      this.hats.push(blank(hat, 2.2));
      const card = new THREE.Mesh(cardGeo, cardMat);
      card.visible = false;
      scene.add(card);
      this.cards.push(blank(card, 0.9));
      this.roots.push(hat, card);
    }
  }

  /** Pop one out at (x, y, z), thrown up and sideways. */
  spawn(kind: FlutterKind, x: number, y: number, z: number): void {
    const pool = kind === 'hat' ? this.hats : this.cards;
    let f = pool.find((p) => !p.on);
    if (!f) f = pool.reduce((a, b) => (a.age > b.age ? a : b));
    f.on = true;
    f.age = 0;
    f.landed = false;
    const a = Math.random() * Math.PI * 2;
    const s = kind === 'hat' ? 2.4 : 1.6;
    f.vx = Math.cos(a) * s;
    f.vz = Math.sin(a) * s;
    f.vy = kind === 'hat' ? 7.5 : 5;
    f.spin = (Math.random() - 0.5) * 9;
    f.sway = Math.random() * 6;
    f.mesh.position.set(x, y, z);
    f.mesh.rotation.set(0, a, 0);
    f.mesh.scale.setScalar(1);
    f.mesh.visible = true;
  }

  update(dt: number): void {
    this.step(this.hats, dt, true);
    this.step(this.cards, dt, false);
  }

  private step(pool: Flutter[], dt: number, hat: boolean): void {
    for (const f of pool) {
      if (!f.on) continue;
      f.age += dt;
      const m = f.mesh;
      if (f.age >= FLUTTER_LIFE) {
        f.on = false;
        m.visible = false;
        continue;
      }
      if (!f.landed) {
        f.vy = Math.max(-f.fall, f.vy - 14 * dt);
        const drag = Math.exp(-1.6 * dt);
        f.vx *= drag;
        f.vz *= drag;
        // leaf-like sway while falling
        const sw = f.vy < 0 ? Math.sin(f.age * 3.2 + f.sway) * (hat ? 1.2 : 2.2) : 0;
        m.position.x += (f.vx + sw) * dt;
        m.position.y += f.vy * dt;
        m.position.z += f.vz * dt;
        m.rotation.y += f.spin * dt;
        m.rotation.z = hat ? Math.sin(f.age * 4 + f.sway) * 0.35 : Math.sin(f.age * 3.2 + f.sway) * 0.9;
        m.rotation.x = hat ? Math.cos(f.age * 3 + f.sway) * 0.3 : -Math.PI / 2 + Math.cos(f.age * 2.6) * 0.7;
        const gy = this.groundAt(m.position.x, m.position.z) + 0.03;
        if (m.position.y <= gy && f.vy < 0) {
          m.position.y = gy;
          f.landed = true;
          m.rotation.z = 0;
          m.rotation.x = hat ? 0 : -Math.PI / 2;
        }
      }
      // shrink away at the end
      const left = FLUTTER_LIFE - f.age;
      if (left < 0.6) m.scale.setScalar(Math.max(0.01, left / 0.6));
    }
  }

  clear(): void {
    for (const f of [...this.hats, ...this.cards]) {
      f.on = false;
      f.mesh.visible = false;
    }
  }

  warmMeshes(): THREE.Object3D[] {
    return standIns(this.roots);
  }
}

function blank(mesh: THREE.Object3D, fall: number): Flutter {
  return { mesh, on: false, age: 0, vx: 0, vy: 0, vz: 0, spin: 0, sway: 0, fall, landed: false };
}

function makeCardTexture(): THREE.Texture {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 172;
  const g = c.getContext('2d');
  if (g) {
    g.fillStyle = '#fbf7ea';
    g.fillRect(0, 0, 256, 172);
    g.strokeStyle = '#cbbf9a';
    g.lineWidth = 6;
    g.strokeRect(6, 6, 244, 160);
    g.fillStyle = '#2e3a59';
    g.textAlign = 'center';
    g.font = '900 54px Impact, "Arial Black", sans-serif';
    g.fillText('SORRY', 128, 78);
    g.font = '700 22px "Segoe UI", sans-serif';
    g.fillText('for the snow :(', 128, 116);
    g.fillText('— a Snow Thief', 128, 146);
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}
