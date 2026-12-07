/* Cosmetic rigid body for tumbling wrecks (docs/motion-pass.md part 3, "Physics engine: Rapier? No").
 *
 * A wrecked bot's own rig is handed to one of these for 0.8-1.6 s: launched by the killing hit, it spins, bounces off
 * the terrain height field and the arena walls, skids to a stop, then the owner bursts it into debris. It is visual
 * only: nothing in gameplay reads it, wrecks never collide with each other, with props or with live bots.
 *
 * Model: a box hull (8 corner points round the centre of mass) with a scalar moment of inertia. Each substep
 * integrates gravity, then resolves every corner that is under the ground or past a wall with an impulse at that
 * corner (restitution + Coulomb friction), which is what turns a bounce into a tumble. Positional correction is
 * vertical for the ground (so the x / z of every corner, and so the ground height under it, are unchanged) and along
 * the axis for the walls, and a final pass guarantees no corner ends a step under the ground or outside the walls.
 * Bodies come to rest (sleep) once slow on the ground. Lava: sink() turns the ground off and lets it slide under.
 *
 * Pure (no THREE, no allocation after construction): tests/motionPass.test.ts. */

/** What a wreck bounces on: the surface height under (x, z) for a point at height y (terrain, decks, snow), and the
 *  arena walls (axis-aligned planes). */
export interface WreckWorld {
  ground(x: number, z: number, y: number): number;
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
}

/** m/s^2 (terrainMotion's GRAVITY, so wrecks fall like everything else). */
export const WRECK_GRAVITY = 24;
/** Bounciness on the ground / off the walls (share of the normal speed kept). */
export const WRECK_RESTITUTION = 0.34;
export const WALL_RESTITUTION = 0.5;
/** Coulomb friction (skid) on the ground and on the walls. */
export const WRECK_FRICTION = 0.5;
export const WALL_FRICTION = 0.25;
/** Contacts slower than this (m/s into the surface) don't bounce (no resting jitter). */
const REST_SPEED = 1.4;
/** Simulation substep (s) and the longest frame step simulated (a hitch beyond it is dropped). */
export const WRECK_SUBSTEP = 1 / 120;
const MAX_FRAME = 1 / 15;
/** Asleep after this long slow on the ground (linear m/s, angular rad/s). */
const SLEEP_V = 0.45;
const SLEEP_W = 0.8;
const SLEEP_T = 0.2;
/** Rolling resistance on the ground (angular damping, 1/s) and a little air drag on the spin. */
const GROUND_SPIN_DAMP = 2.2;
const AIR_SPIN_DAMP = 0.15;
/** Lava: sink speed (m/s), and how fast the slide and the spin die in the melt (1/s). */
export const SINK_SPEED = 1.1;
const SINK_DRAG = 5;
/** Slope normal: finite-difference step (m) on the height field. */
const SLOPE_H = 0.3;

export class WreckBody {
  active = false;
  /** Centre of mass, world (m) and velocity (m/s). */
  px = 0;
  py = 0;
  pz = 0;
  vx = 0;
  vy = 0;
  vz = 0;
  /** Orientation (unit quaternion) and angular velocity (rad/s, world). */
  qx = 0;
  qy = 0;
  qz = 0;
  qw = 1;
  wx = 0;
  wy = 0;
  wz = 0;
  /** Box half extents (m) and the height of the centre of mass above the model's feet (m). */
  hx = 0.5;
  hy = 0.5;
  hz = 0.5;
  comY = 0.5;
  /** Corner offsets from the centre of mass, body space (x, y, z per corner). */
  readonly hull = new Float64Array(24);
  invMass = 1;
  invInertia = 1;
  restitution = WRECK_RESTITUTION;
  friction = WRECK_FRICTION;
  /** Seconds since start, and when the owner bursts it (seconds). */
  age = 0;
  life = 1;
  /** Seconds slow on the ground (sleep timer) and asleep (no integration). */
  rest = 0;
  sleeping = false;
  /** Age (s) when it fell asleep. */
  settledAt = 0;
  /** Sinking into lava: no ground contact, sliding down; metres sunk so far. */
  sinking = false;
  sunk = 0;
  /** Last step's strongest contact: normal impulse (m/s of speed changed), where, and whether it was a wall. Reset each
   *  step(); the owner turns it into sparks / thuds. */
  impact = 0;
  cx = 0;
  cy = 0;
  cz = 0;
  wallHit = false;
  /** Touching the ground at the end of the last step. */
  grounded = false;
  /** Start order (pool recycling: the oldest finishes first). */
  seq = 0;
  /** The owner's payload (the bot / rival whose rig this is); never read here. */
  owner: unknown = null;

  /** Size the hull: a box of half extents (hx, hy, hz) whose centre of mass sits comY above the model's feet. */
  setBox(hx: number, hy: number, hz: number, comY = hy): void {
    this.hx = hx;
    this.hy = hy;
    this.hz = hz;
    this.comY = comY;
    const h = this.hull;
    let k = 0;
    for (let i = 0; i < 8; i++) {
      h[k++] = i & 1 ? hx : -hx;
      h[k++] = i & 2 ? hy : -hy;
      h[k++] = i & 4 ? hz : -hz;
    }
    // Solid box (unit mass), averaged over the three axes: I = (2/9)(hx^2 + hy^2 + hz^2).
    this.invMass = 1;
    this.invInertia = 1 / Math.max(1e-4, (2 / 9) * (hx * hx + hy * hy + hz * hz));
  }

  /** Launch: centre of mass at (x, y, z), yawed by `yaw` (rad, about +Y), with velocity v and spin w; bursts at `life` s. */
  start(x: number, y: number, z: number, yaw: number, vx: number, vy: number, vz: number, wx: number, wy: number, wz: number, life: number): void {
    this.active = true;
    this.px = x;
    this.py = y;
    this.pz = z;
    this.vx = vx;
    this.vy = vy;
    this.vz = vz;
    this.qx = 0;
    this.qy = Math.sin(yaw / 2);
    this.qz = 0;
    this.qw = Math.cos(yaw / 2);
    this.wx = wx;
    this.wy = wy;
    this.wz = wz;
    this.age = 0;
    this.life = life;
    this.rest = 0;
    this.sleeping = false;
    this.sinking = false;
    this.sunk = 0;
    this.impact = 0;
    this.wallHit = false;
    this.grounded = false;
    this.restitution = WRECK_RESTITUTION;
    this.friction = WRECK_FRICTION;
  }

  /** Start sinking (lava): the ground stops holding it up. */
  sink(): void {
    this.sinking = true;
    this.sleeping = false;
  }

  /** True once the burst time is reached (or it has sunk out of sight). */
  get done(): boolean {
    return this.age >= this.life || (this.sinking && this.sunk >= this.hy * 2 + 0.3);
  }

  /** Advance by `dt` seconds (fixed substeps; a hitch is clamped). */
  step(dt: number, world: WreckWorld): void {
    this.impact = 0;
    this.wallHit = false;
    if (!this.active || !(dt > 0)) return;
    this.age += dt;
    let left = Math.min(dt, MAX_FRAME);
    while (left > 1e-9) {
      const h = Math.min(WRECK_SUBSTEP, left);
      left -= h;
      this.substep(h, world);
    }
  }

  private substep(h: number, world: WreckWorld): void {
    if (this.sleeping) {
      // the ground can still change under a resting wreck (snow drifts in): keep it on top
      this.guarantee(world);
      return;
    }
    // integrate
    if (this.sinking) {
      const k = Math.exp(-SINK_DRAG * h);
      this.vx *= k;
      this.vz *= k;
      this.wx *= k;
      this.wy *= k;
      this.wz *= k;
      // ease from whatever it fell with into a steady sink
      this.vy += (-SINK_SPEED - this.vy) * Math.min(1, 6 * h);
      this.sunk += -this.vy * h;
    } else {
      this.vy -= WRECK_GRAVITY * h;
      const k = Math.exp(-(this.grounded ? GROUND_SPIN_DAMP : AIR_SPIN_DAMP) * h);
      this.wx *= k;
      this.wy *= k;
      this.wz *= k;
    }
    this.px += this.vx * h;
    this.py += this.vy * h;
    this.pz += this.vz * h;
    this.integrateRotation(h);

    // contacts
    let grounded = false;
    for (let c = 0; c < 8; c++) {
      this.corner(c);
      const rx = _rx;
      const ry = _ry;
      const rz = _rz;
      // walls
      let x = this.px + rx;
      if (x > world.maxX) {
        this.wall(rx, ry, rz, -1, 0, 0);
        this.px -= x - world.maxX;
      } else if (x < world.minX) {
        this.wall(rx, ry, rz, 1, 0, 0);
        this.px += world.minX - x;
      }
      const z = this.pz + rz;
      if (z > world.maxZ) {
        this.wall(rx, ry, rz, 0, 0, -1);
        this.pz -= z - world.maxZ;
      } else if (z < world.minZ) {
        this.wall(rx, ry, rz, 0, 0, 1);
        this.pz += world.minZ - z;
      }
      if (this.sinking) continue;
      // ground
      x = this.px + rx;
      const y = this.py + ry;
      const wz = this.pz + rz;
      const g = world.ground(x, wz, this.py + this.hy);
      if (y < g) {
        // slope normal from the height field (flat arenas: straight up)
        const gx = (world.ground(x + SLOPE_H, wz, this.py + this.hy) - world.ground(x - SLOPE_H, wz, this.py + this.hy)) / (2 * SLOPE_H);
        const gz = (world.ground(x, wz + SLOPE_H, this.py + this.hy) - world.ground(x, wz - SLOPE_H, this.py + this.hy)) / (2 * SLOPE_H);
        const nl = Math.hypot(gx, 1, gz);
        const j = this.resolve(rx, ry, rz, -gx / nl, 1 / nl, -gz / nl, this.restitution, this.friction);
        if (j > this.impact) {
          this.impact = j;
          this.cx = x;
          this.cy = g;
          this.cz = wz;
          this.wallHit = false;
        }
        this.py += g - y;
        grounded = true;
      }
    }
    this.grounded = grounded;
    this.guarantee(world);

    // sleep
    if (grounded && !this.sinking) {
      const v2 = this.vx * this.vx + this.vy * this.vy + this.vz * this.vz;
      const w2 = this.wx * this.wx + this.wy * this.wy + this.wz * this.wz;
      if (v2 < SLEEP_V * SLEEP_V && w2 < SLEEP_W * SLEEP_W) {
        this.rest += h;
        if (this.rest >= SLEEP_T) {
          this.sleeping = true;
          this.settledAt = this.age;
          this.vx = this.vy = this.vz = 0;
          this.wx = this.wy = this.wz = 0;
        }
      } else this.rest = 0;
    } else this.rest = 0;
  }

  /** Lift / shift a freshly started body clear of the ground and the walls (a bot on a slope starts with its downhill
   *  corners in the air and its uphill ones in the ground). */
  fit(world: WreckWorld): void {
    this.guarantee(world);
  }

  /** Final pass: shift the body so no corner is under the ground or past a wall (positional only, no impulse). */
  private guarantee(world: WreckWorld): void {
    let dx = 0;
    let dz = 0;
    for (let c = 0; c < 8; c++) {
      this.corner(c);
      const x = this.px + _rx;
      const z = this.pz + _rz;
      if (x > world.maxX) dx = Math.min(dx, world.maxX - x);
      else if (x < world.minX) dx = Math.max(dx, world.minX - x);
      if (z > world.maxZ) dz = Math.min(dz, world.maxZ - z);
      else if (z < world.minZ) dz = Math.max(dz, world.minZ - z);
    }
    this.px += dx;
    this.pz += dz;
    if (this.sinking) return;
    let dy = 0;
    for (let c = 0; c < 8; c++) {
      this.corner(c);
      const x = this.px + _rx;
      const z = this.pz + _rz;
      const pen = world.ground(x, z, this.py + this.hy) - (this.py + _ry);
      if (pen > dy) dy = pen;
    }
    this.py += dy;
  }

  private wall(rx: number, ry: number, rz: number, nx: number, ny: number, nz: number): void {
    const j = this.resolve(rx, ry, rz, nx, ny, nz, WALL_RESTITUTION, WALL_FRICTION);
    if (j > this.impact) {
      this.impact = j;
      this.cx = this.px + rx;
      this.cy = this.py + ry;
      this.cz = this.pz + rz;
      this.wallHit = true;
    }
  }

  /** Impulse at body offset r against unit normal n: restitution e, friction mu. Returns the normal impulse. */
  private resolve(rx: number, ry: number, rz: number, nx: number, ny: number, nz: number, e: number, mu: number): number {
    const iM = this.invMass;
    const iI = this.invInertia;
    // contact point velocity: v + w x r
    let cvx = this.vx + (this.wy * rz - this.wz * ry);
    let cvy = this.vy + (this.wz * rx - this.wx * rz);
    let cvz = this.vz + (this.wx * ry - this.wy * rx);
    const vn = cvx * nx + cvy * ny + cvz * nz;
    if (vn >= 0) return 0;
    const ee = vn > -REST_SPEED ? 0 : e;
    // r x n
    let ax = ry * nz - rz * ny;
    let ay = rz * nx - rx * nz;
    let az = rx * ny - ry * nx;
    const j = (-(1 + ee) * vn) / (iM + iI * (ax * ax + ay * ay + az * az));
    this.vx += j * nx * iM;
    this.vy += j * ny * iM;
    this.vz += j * nz * iM;
    this.wx += iI * j * ax;
    this.wy += iI * j * ay;
    this.wz += iI * j * az;
    // friction (Coulomb, capped at mu * j)
    cvx = this.vx + (this.wy * rz - this.wz * ry);
    cvy = this.vy + (this.wz * rx - this.wx * rz);
    cvz = this.vz + (this.wx * ry - this.wy * rx);
    const vn2 = cvx * nx + cvy * ny + cvz * nz;
    let tx = cvx - vn2 * nx;
    let ty = cvy - vn2 * ny;
    let tz = cvz - vn2 * nz;
    const vt = Math.hypot(tx, ty, tz);
    if (vt > 1e-6) {
      tx /= vt;
      ty /= vt;
      tz /= vt;
      ax = ry * tz - rz * ty;
      ay = rz * tx - rx * tz;
      az = rx * ty - ry * tx;
      const jt = Math.min(vt / (iM + iI * (ax * ax + ay * ay + az * az)), mu * j);
      this.vx -= jt * tx * iM;
      this.vy -= jt * ty * iM;
      this.vz -= jt * tz * iM;
      this.wx -= iI * jt * ax;
      this.wy -= iI * jt * ay;
      this.wz -= iI * jt * az;
    }
    return j;
  }

  /** q += 0.5 * h * (0, w) * q, renormalised. */
  private integrateRotation(h: number): void {
    const { wx, wy, wz } = this;
    let { qx, qy, qz, qw } = this;
    const k = 0.5 * h;
    const nx = qx + k * (wx * qw + wy * qz - wz * qy);
    const ny = qy + k * (wy * qw + wz * qx - wx * qz);
    const nz = qz + k * (wz * qw + wx * qy - wy * qx);
    const nw = qw - k * (wx * qx + wy * qy + wz * qz);
    const l = Math.hypot(nx, ny, nz, nw) || 1;
    qx = nx / l;
    qy = ny / l;
    qz = nz / l;
    qw = nw / l;
    this.qx = qx;
    this.qy = qy;
    this.qz = qz;
    this.qw = qw;
  }

  /** Corner `c` rotated into world orientation (offset from the centre of mass) -> _rx, _ry, _rz. */
  private corner(c: number): void {
    const h = this.hull;
    rotate(this.qx, this.qy, this.qz, this.qw, h[c * 3], h[c * 3 + 1], h[c * 3 + 2]);
  }

  /** World position of the model's feet origin (the rig root): centre of mass minus the rotated COM offset -> out. */
  rootPosition(out: { x: number; y: number; z: number }): void {
    rotate(this.qx, this.qy, this.qz, this.qw, 0, -this.comY, 0);
    out.x = this.px + _rx;
    out.y = this.py + _ry;
    out.z = this.pz + _rz;
  }

  /** Lowest corner's clearance above the ground (m; negative = under it). Tests / probes. */
  clearance(world: WreckWorld): number {
    let best = Infinity;
    for (let c = 0; c < 8; c++) {
      this.corner(c);
      const x = this.px + _rx;
      const z = this.pz + _rz;
      const d = this.py + _ry - world.ground(x, z, this.py + this.hy);
      if (d < best) best = d;
    }
    return best;
  }

  /** World x / z extent of the hull (tests: inside the walls). */
  extent(out: { minX: number; maxX: number; minZ: number; maxZ: number }): void {
    out.minX = out.minZ = Infinity;
    out.maxX = out.maxZ = -Infinity;
    for (let c = 0; c < 8; c++) {
      this.corner(c);
      const x = this.px + _rx;
      const z = this.pz + _rz;
      if (x < out.minX) out.minX = x;
      if (x > out.maxX) out.maxX = x;
      if (z < out.minZ) out.minZ = z;
      if (z > out.maxZ) out.maxZ = z;
    }
  }
}

let _rx = 0;
let _ry = 0;
let _rz = 0;
/** Rotate (x, y, z) by the unit quaternion q -> _rx, _ry, _rz (v + 2w(u x v) + 2u x (u x v)). */
function rotate(qx: number, qy: number, qz: number, qw: number, x: number, y: number, z: number): void {
  const tx = 2 * (qy * z - qz * y);
  const ty = 2 * (qz * x - qx * z);
  const tz = 2 * (qx * y - qy * x);
  _rx = x + qw * tx + (qy * tz - qz * ty);
  _ry = y + qw * ty + (qz * tx - qx * tz);
  _rz = z + qw * tz + (qx * ty - qy * tx);
}

/** Live wreck slots, all built up front. acquire() hands out a free body, or, with `cap` already live, the OLDEST live
 *  one (still active: the caller finishes it early, then restarts it). */
export class WreckPool {
  readonly bodies: WreckBody[] = [];
  private seq = 0;

  constructor(readonly max: number) {
    for (let i = 0; i < max; i++) this.bodies.push(new WreckBody());
  }

  get live(): number {
    let n = 0;
    for (const b of this.bodies) if (b.active) n++;
    return n;
  }

  /** A body to start a wreck in (cap: live wrecks allowed, at most `max`). If it is still active, the caller must
   *  finish its old wreck first. Its `seq` is stamped so later acquires see it as the newest. */
  acquire(cap: number): WreckBody {
    const lim = Math.max(1, Math.min(this.max, Math.floor(cap)));
    let live = 0;
    let free: WreckBody | null = null;
    let oldest: WreckBody | null = null;
    for (const b of this.bodies) {
      if (!b.active) {
        free ??= b;
        continue;
      }
      live++;
      if (!oldest || b.seq < oldest.seq) oldest = b;
    }
    const body = live < lim && free ? free : oldest ?? this.bodies[0];
    body.seq = ++this.seq;
    return body;
  }
}
