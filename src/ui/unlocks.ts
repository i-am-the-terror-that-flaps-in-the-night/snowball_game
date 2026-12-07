import { ZONES } from '../config/zones';
import { UPGRADES } from '../config/upgrades';
import type { PlowKind } from '../config/plows';
import type { Progression } from '../core/Progression';

/* Gradual unlocks (onboarding): the Garage reveals its deeper systems as the player gets there, instead of all at
 * once on the first visit. Only the UI is gated (nothing is taken away from a save that already uses a system):
 *   - GEAR tab: after the first arena is cleared (or once any item is owned);
 *   - FOCUS cards: after the second arena is cleared (or once a Focus level is owned).
 * The duel garage always shows everything. Each reveal is announced once per browser (a "NEW" toast).
 *
 * The same goes for the plow roster and the menu's modes (the first session is one plow, one mode, three verbs):
 *   - PLOWS: a new save drives the Classic only; each cleared arena opens the next plow (PLOW_ORDER, simplest kit
 *     first). A save that had already played before the staged roster keeps every plow (SaveData.rosterOpen), and a
 *     plow already driven or upgraded is never locked;
 *   - MODES: Brawl, Survival, Daily and the Paint Shop open after the first arena; the online Duel after the second.
 *     Locked tiles stay on the menu, dimmed, with what opens them. */

const KEY = 'snowplow-showdown-unlocks';

export interface GarageUnlocks {
  gear: boolean;
  focus: boolean;
}

export function garageUnlocks(p: Progression): GarageUnlocks {
  const cleared = (i: number) => p.zoneRecord(ZONES[i].id).cleared || p.data.unlockedZones > i + 1;
  const ownsGear = Object.keys(p.data.gear?.owned ?? {}).length > 0;
  const ownsFocus = p.level('focusAbility') > 0 || p.level('focusWeapon') > 0;
  return { gear: cleared(0) || ownsGear, focus: cleared(1) || ownsFocus };
}

/** Arena `i` (0-based) cleared, or passed (a later one is open). */
function clearedArena(p: Progression, i: number): boolean {
  const z = ZONES[i];
  return !!z && (p.zoneRecord(z.id).cleared || p.data.unlockedZones > i + 1);
}

/** The order the roster opens in: the Classic, then one plow per cleared arena (simplest kit first; REVENANT, the
 *  plow with no snowball, last). */
export const PLOW_ORDER: readonly PlowKind[] = ['classic', 'brute', 'isotope', 'volt', 'arsenal', 'revenant'];

/** The arena (0-based) whose clear opens `kind`, or -1 (the Classic: always open). */
export function plowArena(kind: PlowKind): number {
  return PLOW_ORDER.indexOf(kind) - 1;
}

/** Plow-only upgrades already bought for `kind` (a save that used a plow never loses it). */
function usedPlow(p: Progression, kind: PlowKind): boolean {
  if (p.data.plow === kind) return true;
  if ((p.data.survivalBestByPlow?.[kind] ?? 0) > 0) return true;
  return UPGRADES.some((u) => u.plowOnly === kind && (p.data.upgrades[u.id] ?? 0) > 0);
}

/** May the player pick `kind` in the Garage? */
export function plowUnlocked(p: Progression, kind: PlowKind): boolean {
  const i = plowArena(kind);
  return i < 0 || p.data.rosterOpen === true || clearedArena(p, i) || usedPlow(p, kind);
}

/** What opens a locked plow, for its card: "Clear Coldboot Glacier". */
export function plowLockText(kind: PlowKind): string {
  const z = ZONES[plowArena(kind)];
  return z ? `Clear ${z.name}` : '';
}

export interface ModeUnlocks {
  brawl: boolean;
  /** Survival and Daily (SurvivalManager.survivalUnlocked: the same first-arena rule). */
  survival: boolean;
  duel: boolean;
  paint: boolean;
}

/** Menu modes the player has reached (old saves with every plow open also get every mode). */
export function modeUnlocks(p: Progression): ModeUnlocks {
  const open = p.data.rosterOpen === true;
  const first = open || clearedArena(p, 0) || p.data.brawlMatches > 0;
  return { brawl: first, survival: clearedArena(p, 0), duel: open || clearedArena(p, 1), paint: first };
}

/** What opens a locked mode, for its tile. */
export function modeLockText(what: keyof ModeUnlocks): string {
  const z = ZONES[what === 'duel' ? 1 : 0];
  return `Locked · clear ${z.name}`;
}

/** True the first time `what` is seen unlocked (then remembered). */
export function announceOnce(what: string): boolean {
  try {
    const seen = new Set((localStorage.getItem(KEY) ?? '').split(',').filter(Boolean));
    if (seen.has(what)) return false;
    seen.add(what);
    localStorage.setItem(KEY, [...seen].join(','));
    return true;
  } catch {
    return false;
  }
}

/** No upgrade bought yet (a brand-new garage): the first purchase gets a nudge. */
export function freshGarage(p: Progression): boolean {
  return Object.values(p.data.upgrades ?? {}).every((v) => !v);
}
