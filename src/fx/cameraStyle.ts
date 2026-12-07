/**
 * Camera style: the always-on screen effects that sit on top of the follow camera (fx/CameraRig.ts).
 *
 * - RUSH: holding near top speed (or dashing) drops the camera lower and closer, widens the view a touch and draws
 *   speed lines streaking out from the middle of the screen.
 * - BANK: the camera rolls into hard turns.
 * - JOLT: big hits (FOV punches, impact kicks, heavy shakes, hard landings) split the colour channels for a moment
 *   (chromatic aberration, HIGH quality / the bloom path only).
 * - FOCUS: slow-mo and the ultimate kill-cam blur the screen radially away from the action and slide in letterbox
 *   bars (the blur on HIGH only; the bars everywhere).
 *
 * CameraRig computes the values every frame into CAM_FX; render/post.ts reads them (the colour split + blur inside its
 * output pass, the speed lines + bars in an overlay drawn on every quality). Settings > Video > Camera effects turns
 * the whole layer off (CAM_FX then stays at rest). Pure helpers here so they unit-test.
 */

/** What the renderer reads this frame. All 0 = no effect (and no extra passes). */
export const CAM_FX = {
  /** Speed-line strength 0..1. */
  speed: 0,
  /** Colour-split strength 0..1. */
  aberration: 0,
  /** Radial focus blur 0..1 (slow-mo / kill-cam). */
  focusBlur: 0,
  /** Screen point (0..1 uv, y up) the blur and the speed lines centre on. */
  focusX: 0.5,
  focusY: 0.5,
  /** Letterbox bars 0..1. */
  letterbox: 0,
  /** Seconds, for the speed-line scroll (real time). */
  time: 0,
};

export type CamFx = typeof CAM_FX;

/** Tuning. */
export const STYLE = {
  /** Speed share of top speed where RUSH starts building, and where it is full. */
  rushFrom: 0.7,
  rushFull: 0.92,
  /** Rates (1/s) RUSH eases in / out at. */
  rushIn: 2.2,
  rushOut: 3.5,
  /** At full RUSH: metres lower, metres closer, metres the aim lifts, extra FOV (deg). */
  rushDrop: 1.6,
  rushCloser: 1.0,
  rushLookUp: 0.5,
  rushFov: 4,
  /** Dash share of the speed lines (a dash always shows them). */
  dashLines: 0.85,
  /** Bank: radians of roll per (rad/s of yaw x speed share), and its cap (~4 degrees). */
  bankPer: 0.05,
  bankMax: 0.07,
  /** Rate (1/s) the roll follows its target. */
  bankRate: 5,
  /** Colour split: decay per second (1 -> 0 in 0.3 s), and the input mapping. */
  aberrDecay: 3.3,
  /** Strength from an FOV punch of PUNCH_MAX degrees. */
  aberrPunch: 0.9,
  /** Strength per metre of impact kick. */
  aberrKick: 0.75,
  /** Shakes below this intensity don't split; above, strength per unit of shake. */
  aberrShakeFrom: 0.45,
  aberrShake: 0.55,
  /** Landing speed (m/s) where a thump starts to split, and strength per m/s above it. */
  aberrThumpFrom: 9,
  aberrThump: 0.05,
  /** Strength on the player's smash-tier hits (the motion pass's 'impact' event, tier 3), and on a boss. */
  aberrSmash: 0.55,
  aberrSmashBoss: 0.75,
  /** Focus blur / letterbox rates (1/s) in / out. */
  focusIn: 7,
  focusOut: 3,
  barsIn: 6,
  barsOut: 2.5,
};

/** RUSH target 0..1 from the speed share of top speed (|speed| / maxSpeed). */
export function rushTarget(speedFrac: number): number {
  const u = (Math.abs(speedFrac) - STYLE.rushFrom) / (STYLE.rushFull - STYLE.rushFrom);
  return u <= 0 ? 0 : u >= 1 ? 1 : u * u * (3 - 2 * u);
}

/** Camera roll target (rad) from the plow's yaw rate (rad/s) and speed share; capped at bankMax either way. */
export function bankTarget(yawRate: number, speedFrac: number): number {
  const s = Math.min(1.2, Math.abs(speedFrac));
  const r = yawRate * s * STYLE.bankPer;
  return r > STYLE.bankMax ? STYLE.bankMax : r < -STYLE.bankMax ? -STYLE.bankMax : r;
}

/** Colour-split strength for an FOV punch of `degrees` (cap `max` degrees). */
export function aberrFromPunch(degrees: number, max: number): number {
  return Math.min(1, (Math.abs(degrees) / max) * STYLE.aberrPunch);
}

/** ...for an impact kick of `metres`. */
export function aberrFromKick(metres: number): number {
  return Math.min(1, Math.max(0, metres) * STYLE.aberrKick);
}

/** ...for a camera shake of `intensity` (small shakes: none). */
export function aberrFromShake(intensity: number): number {
  return intensity <= STYLE.aberrShakeFrom ? 0 : Math.min(1, (intensity - STYLE.aberrShakeFrom) * STYLE.aberrShake + 0.2);
}

/** ...for a landing at `speed` m/s (soft landings: none). */
export function aberrFromThump(speed: number): number {
  return speed <= STYLE.aberrThumpFrom ? 0 : Math.min(0.8, (speed - STYLE.aberrThumpFrom) * STYLE.aberrThump + 0.15);
}

/** Ease `cur` toward `target` at `inRate` going up and `outRate` going down (1/s, exponential). */
export function approach(cur: number, target: number, inRate: number, outRate: number, dt: number): number {
  const k = 1 - Math.exp(-(target > cur ? inRate : outRate) * dt);
  const v = cur + (target - cur) * k;
  return Math.abs(v - target) < 1e-4 ? target : v;
}

/** Reset the shared state (menus, a turned-off setting). */
export function restCamFx(fx: CamFx = CAM_FX): void {
  fx.speed = 0;
  fx.aberration = 0;
  fx.focusBlur = 0;
  fx.letterbox = 0;
  fx.focusX = 0.5;
  fx.focusY = 0.5;
}

/** True when any effect would draw this frame (render/post.ts skips the extra work otherwise). */
export function camFxActive(fx: CamFx = CAM_FX): boolean {
  return fx.speed > 0.005 || fx.letterbox > 0.002;
}
