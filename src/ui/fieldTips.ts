import type { EnemyHandle, GameContext } from '../core/types';
import { keyLabel, type Action } from '../core/input';
import { PLOWS, type PlowKind } from '../config/plows';
import { F_INFO } from './Tutorial';

/* Just-in-time tips (onboarding): the quick first tutorial only teaches drive / plow / slam; everything else is taught
 * the first time it becomes useful in a real run, one short radio-style tip at a time:
 *   dash (a few seconds in), whirlwind (two or more bots close), the F special (first time it is charged with a bot
 *   near), the ball shield (first blocked hit), air slam (first time airborne), the Garage (first round cleared).
 * Each tip shows once per browser (localStorage, like the tutorial flag; RESET SAVE does not replay them); the full
 * tutorial marks them all seen. At most one tip every TIP_GAP seconds. Campaign / Survival only (not the tutorial,
 * Brawl or the Duel).
 *
 * Every other plow teaches its own kit the same way the first time it is driven (the staged roster opens them one by
 * one, ui/unlocks.ts): its SPACE attack a few seconds in, its E when bots crowd you, its F when it is charged with a
 * bot near, and its ultimate the first time the meter fills (PlowDef.kit lines). Keyed per plow ('brute:space', ...),
 * so the full tutorial (the Classic's kit) doesn't mark them seen. */

const KEY = 'snowplow-showdown-tips';
const TIP_GAP = 14;
type BaseTip = 'dash' | 'whirl' | 'special' | 'shield' | 'air' | 'garage';
/** A plow's own kit tip (not the Classic: its kit is the base tips). */
type KitSlot = 'space' | 'e' | 'f' | 'ult';
export type TipId = BaseTip | `${Exclude<PlowKind, 'classic'>}:${KitSlot}`;
const ALL: BaseTip[] = ['dash', 'whirl', 'special', 'shield', 'air', 'garage'];
const KIT_SLOTS: readonly KitSlot[] = ['space', 'e', 'f', 'ult'];
/** Seconds into a run before a new plow's SPACE tip. */
const KIT_SPACE_AT = 3;

function load(): Set<string> {
  try {
    const v = localStorage.getItem(KEY);
    return new Set(v ? (v === 'all' ? ALL : v.split(',')) : []);
  } catch {
    return new Set(ALL);
  }
}

export class FieldTips {
  private seen = load();
  private gap = 4;
  private runT = 0;
  private queued: TipId[] = [];
  private readonly near: EnemyHandle[] = [];
  private unsub: (() => void)[] = [];

  constructor(private readonly ctx: GameContext) {
    this.unsub.push(
      ctx.events.on('plowDamaged', ({ blocked }) => {
        if (blocked > 0) this.want('shield');
      }),
      ctx.events.on('plowLaunched', () => this.want('air')),
    );
  }

  /** Every tip done (the full tutorial covers them all). */
  static markAllSeen(): void {
    try {
      localStorage.setItem(KEY, 'all');
    } catch {
      /* private mode: tips just show again */
    }
  }

  get allSeen(): boolean {
    return ALL.every((t) => this.seen.has(t)) && this.kitSeen();
  }

  /** The driven plow's kit tip id for `slot` (null on the Classic, whose kit is the base tips). */
  private kitId(slot: KitSlot): TipId | null {
    const k = this.ctx.stats.plowKind;
    return k === 'classic' || !PLOWS[k] ? null : (`${k}:${slot}` as TipId);
  }

  private kitSeen(): boolean {
    return KIT_SLOTS.every((s) => {
      const id = this.kitId(s);
      return !id || this.seen.has(id);
    });
  }

  /** A new run started. */
  resetRun(): void {
    this.runT = 0;
    this.queued.length = 0;
  }

  /** Ask for a tip (shown when the gap allows, if not seen yet). */
  want(id: TipId): void {
    if (!this.seen.has(id) && !this.queued.includes(id)) this.queued.push(id);
  }

  /** Per simulated frame while a campaign / Survival fight runs. */
  update(dt: number): void {
    if (this.allSeen) return;
    const { ctx } = this;
    this.runT += dt;
    this.gap -= dt;
    const plow = ctx.plow;
    if (!plow || plow.dead) return;
    // A new plow's kit comes first (its SPACE attack is how it fights at all).
    const kSpace = this.kitId('space');
    if (kSpace && this.runT > KIT_SPACE_AT) this.want(kSpace);
    if (this.runT > 8 && Math.abs(plow.speed) > 4) this.want('dash');
    const eId = this.kitId('e') ?? 'whirl';
    if (!this.seen.has(eId) && ctx.enemies.query(plow.position.x, plow.position.z, 9, this.near).filter((e) => e.alive).length >= 2) this.want(eId);
    const f = ctx.combat.flameReady;
    const fId = this.kitId('f') ?? 'special';
    if (f >= 1 && !this.seen.has(fId) && ctx.enemies.query(plow.position.x, plow.position.z, 16, this.near).length > 0) this.want(fId);
    const uId = this.kitId('ult');
    if (uId && !this.seen.has(uId) && ctx.combat.critMass >= 1) this.want(uId);
    if (this.gap > 0 || this.queued.length === 0) return;
    const id = this.queued.shift()!;
    if (this.seen.has(id)) return;
    this.show(id);
  }

  private key(a: Action): string {
    return keyLabel(this.ctx.input.keysFor(a)[0] ?? '?');
  }

  private show(id: TipId): void {
    const { ctx } = this;
    let text = '';
    switch (id) {
      case 'dash':
        text = `TIP · ${this.key('dash')}: DASH. Ram a bot mid-dash for a Dash Strike.`;
        break;
      case 'whirl':
        text = `TIP · Crowded? ${this.key('whirl')}: WHIRLWIND pulls bots in and blasts them away.`;
        break;
      case 'special': {
        const def = PLOWS[ctx.stats.plowKind];
        const info = F_INFO[def.fAbility];
        text = `TIP · ${this.key('ability')}: ${info ? info.title.toUpperCase() : 'SPECIAL'} is ready. Use it!`;
        break;
      }
      case 'shield':
        text = 'TIP · Your snowball blocked that! Face hits head-on while you hold a ball.';
        break;
      case 'air':
        text = `TIP · Airborne! Press ${this.key('slam')} in the air to dive into an AIR SLAM.`;
        break;
      case 'garage':
        text = 'TIP · Spend your coins: every upgrade makes the next round easier.';
        break;
      default: {
        // A plow's kit tip: 'brute:space' -> "BRUTUS · SPACE (hold): WRECKING FIST, ...".
        const [kind, slot] = id.split(':') as [PlowKind, KitSlot];
        const def = PLOWS[kind];
        if (!def) break;
        const key = slot === 'space' ? this.key('slam') : slot === 'e' ? this.key('whirl') : this.key('ability');
        const hold = def.kit[slot].startsWith('hold:');
        text = `${def.icon} ${def.name} · ${key}${hold ? ' (hold):' : ':'} ${hold ? def.kit[slot].slice(5).trim() : def.kit[slot]}`;
      }
    }
    if (text) ctx.ui.toast(text, 'radio');
    this.seen.add(id);
    this.gap = TIP_GAP;
    try {
      localStorage.setItem(KEY, [...this.seen].join(','));
    } catch {
      /* ignore */
    }
  }

  dispose(): void {
    for (const u of this.unsub) u();
    this.unsub = [];
  }
}
