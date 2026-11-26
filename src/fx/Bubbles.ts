import './bubbles.css';
import * as THREE from 'three';
import { settings } from '../core/settings';

/* The comedy layer's on-screen part: EMOTE bubbles (one emoji, or a short word, in a round white bubble over a bot's
 * head) and SPEECH bubbles (a boss heckle: name tag + one line). Both follow their anchor every frame (projected to
 * the screen after the camera moved), pop in, wiggle, and pop out. A pooled DOM overlay, no per-frame allocation.
 *
 *  - Emotes are capped (MAX_EMOTES live; one per anchor: a newer one replaces it) and hidden while their anchor is off
 *    screen or behind the camera. A word emote ("NOPE", "WHEE!") is the same bubble, wider.
 *  - Speech bubbles (MAX_SAY live, one per anchor) stay readable when their speaker is off screen: they clamp to the
 *    screen edge with an arrow pointing at the speaker instead of the tail.
 *  - Settings > Bot emotes & heckles OFF: nothing new shows (and clear() runs on every arena change anyway).
 */

/** Anything with a world position that a bubble can follow (a Bot, a Brawl rival, a plain object). */
export interface BubbleAnchor {
  readonly position: THREE.Vector3;
  readonly alive?: boolean;
  /** World height of the top of its head (falls back to position.y + `height`). */
  readonly topY?: number;
}

export type SayStyle = '' | 'ad' | 'gps' | 'grump';

interface Slot {
  el: HTMLDivElement;
  inner: HTMLDivElement;
  face: HTMLSpanElement | null;
  who: HTMLElement | null;
  line: HTMLSpanElement | null;
  anchor: BubbleAnchor | null;
  /** Fixed world point once the anchor dies (the bubble finishes where it was). */
  readonly at: THREE.Vector3;
  height: number;
  age: number;
  life: number;
  on: boolean;
  out: boolean;
  shown: boolean;
  /** Last written transform (skip identical writes). */
  kx: number;
  ky: number;
  ks: number;
  cls: string;
}

export const MAX_EMOTES = 14;
export const MAX_SAY = 4;
/** Default emote life (s) and speech life (s, plus a little per character so long lines stay up long enough). */
export const EMOTE_LIFE = 1.7;
export const SAY_LIFE = 2.4;
export const SAY_PER_CHAR = 0.035;
const OUT_T = 0.28;

const _p = new THREE.Vector3();

export class Bubbles {
  private readonly layer: HTMLDivElement;
  private readonly emotes: Slot[] = [];
  private readonly says: Slot[] = [];
  /** Lines said (probes / tests read it; capped). */
  readonly log: string[] = [];
  /** Emotes shown (probes read it; capped ring). */
  readonly emoteLog: string[] = [];

  constructor(private readonly camera: THREE.Camera) {
    const layer = document.createElement('div');
    layer.className = 'cm-layer';
    document.body.appendChild(layer);
    this.layer = layer;
    for (let i = 0; i < MAX_EMOTES; i++) this.emotes.push(this.slot('cm-emote', false));
    for (let i = 0; i < MAX_SAY; i++) this.says.push(this.slot('cm-say', true));
  }

  private slot(cls: string, say: boolean): Slot {
    const el = document.createElement('div');
    el.className = `cm-b ${cls}`;
    const inner = document.createElement('div');
    inner.className = 'cm-in';
    el.appendChild(inner);
    let face: HTMLSpanElement | null = null;
    let who: HTMLElement | null = null;
    let line: HTMLSpanElement | null = null;
    if (say) {
      who = document.createElement('b');
      who.className = 'cm-who';
      line = document.createElement('span');
      inner.append(who, line);
    } else {
      face = document.createElement('span');
      face.className = 'cm-face';
      inner.appendChild(face);
    }
    this.layer.appendChild(el);
    return { el, inner, face, who, line, anchor: null, at: new THREE.Vector3(), height: 2, age: 0, life: 0, on: false, out: false, shown: false, kx: NaN, ky: NaN, ks: NaN, cls };
  }

  /** True while the comedy layer is switched on (Settings). */
  get enabled(): boolean {
    return settings.comedy;
  }

  /** Is `anchor` showing an emote right now? */
  emoting(anchor: BubbleAnchor): boolean {
    for (const s of this.emotes) if (s.on && !s.out && s.anchor === anchor) return true;
    return false;
  }

  /** Is `anchor` saying something right now? */
  speaking(anchor: BubbleAnchor): boolean {
    for (const s of this.says) if (s.on && !s.out && s.anchor === anchor) return true;
    return false;
  }

  /** Pop an emote over `anchor`: one emoji, or a short WORD (all caps reads best). Replaces its current emote. */
  emote(anchor: BubbleAnchor, face: string, opts?: { life?: number; height?: number; force?: boolean }): boolean {
    if (!this.enabled && !opts?.force) return false;
    let s = this.find(this.emotes, anchor);
    if (!s) s = this.free(this.emotes);
    const word = face.length > 2 && !/\p{Extended_Pictographic}/u.test(face);
    s.cls = word ? 'cm-emote word' : 'cm-emote';
    if (s.face!.textContent !== face) s.face!.textContent = face;
    this.start(s, anchor, opts?.life ?? EMOTE_LIFE, opts?.height ?? 2);
    if (this.emoteLog.length >= 64) this.emoteLog.shift();
    this.emoteLog.push(face);
    return true;
  }

  /** A speech bubble over `anchor`: `who` (the name tag, in `color`) says `text`. Replaces its current line. */
  say(anchor: BubbleAnchor, who: string, text: string, opts?: { color?: string; style?: SayStyle; life?: number; height?: number; force?: boolean }): boolean {
    if (!this.enabled && !opts?.force) return false;
    let s = this.find(this.says, anchor);
    if (!s) s = this.free(this.says);
    s.cls = `cm-say${opts?.style ? ` ${opts.style}` : ''}`;
    s.who!.textContent = who;
    s.line!.textContent = text;
    s.inner.style.setProperty('--c', opts?.color ?? '#ffd24a');
    this.start(s, anchor, opts?.life ?? SAY_LIFE + text.length * SAY_PER_CHAR, opts?.height ?? 2.6);
    // a speaker stops emoting while it talks (the speech bubble sits where the emote was)
    const e = this.find(this.emotes, anchor);
    if (e) this.finish(e);
    if (this.log.length >= 64) this.log.shift();
    this.log.push(`${who}: ${text}`);
    return true;
  }

  private find(pool: Slot[], anchor: BubbleAnchor): Slot | null {
    for (const s of pool) if (s.on && s.anchor === anchor) return s;
    return null;
  }

  /** A free slot, else the one closest to the end of its life. */
  private free(pool: Slot[]): Slot {
    let best = pool[0];
    let left = Infinity;
    for (const s of pool) {
      if (!s.on) return s;
      const l = s.life - s.age;
      if (l < left) {
        left = l;
        best = s;
      }
    }
    return best;
  }

  private start(s: Slot, anchor: BubbleAnchor, life: number, height: number): void {
    s.anchor = anchor;
    s.at.copy(anchor.position);
    s.height = height;
    s.age = 0;
    s.life = life;
    s.on = true;
    s.out = false;
    s.kx = s.ky = s.ks = NaN;
    // restart the pop animation
    s.el.className = `cm-b ${s.cls}`;
    void s.el.offsetWidth;
    s.el.className = `cm-b ${s.cls} live`;
  }

  private finish(s: Slot): void {
    if (s.out) return;
    s.out = true;
    s.age = Math.max(s.age, s.life - OUT_T);
    s.el.className = `cm-b ${s.cls} out`;
  }

  /** Real-time tick, after the camera has moved this frame. */
  update(dt: number): void {
    const w = window.innerWidth;
    const h = window.innerHeight;
    this.step(this.emotes, dt, w, h, false);
    this.step(this.says, dt, w, h, true);
  }

  private step(pool: Slot[], dt: number, w: number, h: number, clamp: boolean): void {
    for (const s of pool) {
      if (!s.on) continue;
      s.age += dt;
      if (s.age >= s.life) {
        s.on = false;
        s.anchor = null;
        if (s.shown) {
          s.el.style.display = 'none';
          s.shown = false;
        }
        continue;
      }
      const a = s.anchor;
      if (a && a.alive !== false) s.at.set(a.position.x, a.topY ?? a.position.y + s.height, a.position.z);
      else if (a) s.anchor = null; // dead: finish where it was
      if (!s.out && s.age >= s.life - OUT_T) this.finish(s);
      _p.copy(s.at);
      _p.y += clamp ? 0.5 : 0.35;
      _p.project(this.camera);
      const behind = _p.z > 1;
      let x = (_p.x * 0.5 + 0.5) * w;
      let y = (-_p.y * 0.5 + 0.5) * h;
      let edge = false;
      if (clamp) {
        // keep the line readable: clamp to a margin, flip when behind the camera
        if (behind) {
          x = w - x;
          y = h - 40;
        }
        const mx = Math.min(170, w * 0.3);
        const cx = Math.max(mx, Math.min(w - mx, x));
        const cy = Math.max(96, Math.min(h - 30, y));
        edge = behind || cx !== x || cy !== y;
        if (edge) {
          const ax = x - cx;
          const ay = y - cy;
          s.who!.dataset.arrow = Math.abs(ax) > Math.abs(ay) ? (ax < 0 ? '◀' : '▶') : ay < 0 ? '▲' : '▼';
        }
        x = cx;
        y = cy;
      } else if (behind || x < -40 || x > w + 40 || y < -40 || y > h + 60) {
        if (s.shown) {
          s.el.style.display = 'none';
          s.shown = false;
        }
        continue;
      }
      if (!s.shown) {
        s.el.style.display = 'block';
        s.shown = true;
      }
      if (clamp && s.el.classList.contains('edge') !== edge) s.el.classList.toggle('edge', edge);
      // far bubbles shrink a little
      const dist = s.at.distanceTo(this.camera.position);
      const k = Math.round(Math.max(0.62, Math.min(1.08, 26 / Math.max(1, dist))) * 50) / 50;
      const rx = Math.round(x);
      const ry = Math.round(y);
      if (rx !== s.kx || ry !== s.ky || k !== s.ks) {
        s.kx = rx;
        s.ky = ry;
        s.ks = k;
        s.el.style.transform = `translate3d(${rx}px,${ry}px,0) scale(${k})`;
      }
    }
  }

  /** A Scrapper's leaflet slapped onto the windscreen (DOM; peels off by itself). */
  leaflet(head: string, body: string, small: string): void {
    if (!this.enabled) return;
    if (this.layer.querySelectorAll('.cm-leaflet').length >= 2) return;
    const d = document.createElement('div');
    d.className = 'cm-leaflet';
    const r = (Math.random() - 0.5) * 18;
    d.style.left = `${18 + Math.random() * 46}%`;
    d.style.top = `${14 + Math.random() * 34}%`;
    d.style.setProperty('--r', `${r.toFixed(1)}deg`);
    d.style.setProperty('--r0', `${(r * 4).toFixed(1)}deg`);
    d.style.setProperty('--fx', `${((Math.random() - 0.5) * 30).toFixed(0)}vw`);
    const o = document.createElement('span');
    o.className = 'cm-omega';
    o.textContent = 'Ω';
    const b = document.createElement('b');
    b.textContent = head;
    const i = document.createElement('i');
    i.textContent = body;
    const sm = document.createElement('small');
    sm.textContent = small;
    d.append(o, b, i, sm);
    d.addEventListener('animationend', () => d.remove());
    this.layer.appendChild(d);
  }

  clear(): void {
    for (const s of [...this.emotes, ...this.says]) {
      s.on = false;
      s.anchor = null;
      if (s.shown) {
        s.el.style.display = 'none';
        s.shown = false;
      }
    }
    for (const l of Array.from(this.layer.querySelectorAll('.cm-leaflet'))) l.remove();
  }
}
