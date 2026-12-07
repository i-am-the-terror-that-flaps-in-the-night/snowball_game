import { FX, ITEM_STATS, focusBlocker, upgradeSpent, REMOVED_UPGRADES, UPGRADES, UPGRADE_BY_ID, cooldown, PHASE_MIN_COOLDOWN, soft, ultPower, upgradeCost, type UpgradeDef, type UpgradeId } from '../config/upgrades';
import { GEAR_BY_ID, GEAR_MAX_LEVEL, GEAR_PRICE_REV, REMOVED_GEAR, REPRICED_GEAR, cleanEquipped, gearCost, gearLevels, gearSpent, type GearDef, type GearState } from '../config/gear';
import { ZONES } from '../config/zones';
import { LOOT_RULES, pickItem, resolveDrop, rollRarity, type LootDrop, type LootSource, type Rng } from '../config/loot';
import type { PlayerStats } from './types';
import { PLOWS, type PlowKind } from '../config/plows';
import { rushChargeTime } from '../entities/combat/classicRush';

const SAVE_KEY = 'snowplow-showdown-save-v2';

export interface ZoneRecord {
  cleared: boolean;
  bestRound: number;
}

/** PROTOCOL C run state at the start of a wave (meta/protocol.ts): what RETRY WAVE n restores. */
export interface ProtocolCheckpoint {
  /** Wave (1-based) the checkpoint was taken at. */
  wave: number;
  /** Plow HP as a fraction of max at that wave's start. */
  hpFrac: number;
  /** Run seconds (fights only) before this wave, kills and coins so far. */
  elapsed: number;
  kills: number;
  coins: number;
  /** Checkpoint retries used so far this run. */
  uses: number;
}

/** PROTOCOL C record (meta/protocol.ts). */
export interface ProtocolSave {
  cleared: boolean;
  clears: number;
  /** Best total run time (s, fights only), 0 = none yet. */
  bestTime: number;
  /** Highest wave reached. */
  bestWave: number;
  /** Cleared once without a checkpoint retry. */
  cleanClear: boolean;
  /** PROTOCOL C's own challenge stars (config/challenges.ts PROTOCOL_CHALLENGES ids; not in the campaign star total).
   *  Optional: saves from before stage 5 lack it (read as none). */
  stars?: string[];
  /** The current run's last wave-start checkpoint (kept across a quit / reload), null when none. */
  checkpoint: ProtocolCheckpoint | null;
}

/** Protocol C's highest checkpoint / best "wave": the finale (config/protocol.ts PROTOCOL_FINALE = 8, after its seven
 *  waves; repeated here to keep the save module free of it). */
const PROTOCOL_SAVE_WAVES = 8;
/** At most this many PROTOCOL C star ids are kept (there are five; a little headroom for later ones). */
const PROTOCOL_SAVE_MAX_STARS = 10;

/** Validate a stored / imported protocol record: well-formed fields survive, anything else falls back. */
export function sanitizeProtocol(raw: unknown): ProtocolSave | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const r = raw as Record<string, unknown>;
  const fin = (v: unknown, min: number, max: number, int = false) => {
    if (typeof v !== 'number' || !Number.isFinite(v)) return min;
    const x = Math.min(max, Math.max(min, v));
    return int ? Math.floor(x) : x;
  };
  let checkpoint: ProtocolCheckpoint | null = null;
  const c = r.checkpoint;
  if (c && typeof c === 'object' && !Array.isArray(c)) {
    const k = c as Record<string, unknown>;
    const wave = fin(k.wave, 0, PROTOCOL_SAVE_WAVES, true);
    const hpFrac = fin(k.hpFrac, 0, 1);
    if (wave >= 1 && hpFrac > 0) {
      checkpoint = {
        wave, hpFrac, elapsed: fin(k.elapsed, 0, 1e6), kills: fin(k.kills, 0, 1e6, true), coins: fin(k.coins, 0, 1e9, true), uses: fin(k.uses, 0, 1e4, true),
      };
    }
  }
  return {
    cleared: r.cleared === true,
    clears: fin(r.clears, 0, 1e6, true),
    bestTime: fin(r.bestTime, 0, 1e6),
    bestWave: fin(r.bestWave, 0, PROTOCOL_SAVE_WAVES, true),
    cleanClear: r.cleanClear === true,
    // (only when present: records from before the PROTOCOL C stars keep their exact shape)
    ...(Array.isArray(r.stars)
      ? { stars: [...new Set(r.stars.filter((id): id is string => typeof id === 'string' && /^[a-z0-9_]{1,24}$/.test(id)))].slice(0, PROTOCOL_SAVE_MAX_STARS) }
      : {}),
    checkpoint,
  };
}

export interface SaveData {
  version: 1;
  coins: number;
  upgrades: Partial<Record<UpgradeId, number>>;
  /** Number of zones the player may enter (>= 1). */
  unlockedZones: number;
  zones: Record<string, ZoneRecord>;
  totalKills: number;
  totalCoinsEarned: number;
  muted: boolean;
  /** Brawl mode records. */
  brawlMatches: number;
  brawlWins: number;
  brawlBestStreak: number;
  brawlBestKills: number;
  /** Selected starter plow. */
  plow: PlowKind;
  /** Survival mode: highest wave reached (optional — older saves lack it). */
  survivalBestWave?: number;
  /** Survival mode: highest wave reached per plow (normal runs; SurvivalManager.recordSurvivalPlow). */
  survivalBestByPlow?: Partial<Record<PlowKind, number>>;
  // ---- Meta progression (all optional: older saves lack them). Owned by src/meta/*.
  /** Cosmetics (config/cosmetics.ts): owned item ids and the equipped item id per slot. */
  cosmetics?: { owned: string[]; equipped: Record<string, string> };
  /** Campaign challenges (meta/challenges.ts): zone id -> completed challenge ids (1 star each). */
  challenges?: Record<string, string[]>;
  /** Hard-mode campaign clears: zone id -> true. */
  hardCleared?: Record<string, boolean>;
  /** Achievements (meta/achievements.ts): id -> 1 once unlocked. */
  achievements?: Record<string, number>;
  /** Lifetime counters for achievements and the stats page (meta/achievements.ts), e.g. slams, bossKills. */
  lifetime?: Record<string, number>;
  /** Daily Survival (meta/daily.ts): day key 'YYYY-MM-DD' -> best wave that day. */
  dailyBest?: Record<string, number>;
  /** Gear (config/gear.ts): owned item levels and the equipped item ids (any number). */
  gear?: GearState;
  /** Gear price cuts already refunded (GEAR_PRICE_REV); missing = an older save. */
  gearPrices?: number;
  /** PROTOCOL C (meta/protocol.ts): clear, best time, best wave, the live run's checkpoint. */
  protocol?: ProtocolSave;
  /** Staged plow roster (ui/unlocks.ts plowUnlocked): 1 on every save made or loaded since it shipped. A stored save
   *  without it predates the roster. */
  roster?: number;
  /** Every plow open regardless of arena clears: a save that already had progress before the staged roster shipped
   *  (nothing is taken away from it). */
  rosterOpen?: boolean;
}

/** Roster rule version (SaveData.roster). */
export const ROSTER_V = 1;

/** A stored save had played before (any kill, coin, brawl or clear): used to open the full roster on old saves. */
function hadProgress(p: Partial<SaveData>): boolean {
  const zones = p.zones && typeof p.zones === 'object' ? Object.values(p.zones) : [];
  return (p.totalKills ?? 0) > 0 || (p.totalCoinsEarned ?? 0) > 0 || (p.brawlMatches ?? 0) > 0 || zones.some((z) => z?.cleared === true);
}

/** Stamp the roster version; a save from before the staged roster with progress keeps every plow open. */
function migrateRoster(d: SaveData, stored: Partial<SaveData>): void {
  if (stored.roster === undefined && hadProgress(stored)) d.rosterOpen = true;
  else d.rosterOpen = stored.rosterOpen === true ? true : undefined;
  if (!d.rosterOpen) delete d.rosterOpen;
  d.roster = ROSTER_V;
}

function freshSave(): SaveData {
  return { version: 1, coins: 0, upgrades: {}, unlockedZones: 1, zones: {}, totalKills: 0, totalCoinsEarned: 0, muted: false, brawlMatches: 0, brawlWins: 0, brawlBestStreak: 0, brawlBestKills: 0, plow: 'classic', gearPrices: GEAR_PRICE_REV, roster: ROSTER_V };
}

const EXPORT_PREFIX = 'SPS1:';

/** Upgrade ids that were replaced: old saves carry their levels over to the new upgrade. */
const RENAMED_UPGRADES: Record<string, UpgradeId> = { vitality: 'lastStand' };

function migrateUpgrades<T>(ups: Record<string, T>): Record<string, T> {
  const out = { ...ups };
  for (const [from, to] of Object.entries(RENAMED_UPGRADES)) {
    if (!(from in out)) continue;
    if (!(to in out)) out[to] = out[from];
    delete out[from];
  }
  return out;
}

/** Stats that became gear (ITEM_STATS) or were cut (REMOVED_UPGRADES), and cut gear items (REMOVED_GEAR): old
 *  saves get every coin they spent on them back, once (the levels / items are deleted as they're refunded). */
function refundItemStats(d: SaveData): void {
  for (const id of ITEM_STATS) {
    const n = d.upgrades[id] ?? 0;
    for (let l = 0; l < Math.min(n, 999); l++) d.coins += upgradeCost(UPGRADE_BY_ID[id], l);
    delete d.upgrades[id];
  }
  const ups = d.upgrades as Record<string, number | undefined>;
  for (const [id, curve] of Object.entries(REMOVED_UPGRADES)) {
    const n = ups[id];
    if (typeof n === 'number' && Number.isFinite(n)) for (let l = 0; l < Math.min(n, 999); l++) d.coins += upgradeCost(curve as UpgradeDef, l);
    delete ups[id];
  }
}

/** Gear price cuts (REPRICED_GEAR): pay owners the difference between what their item levels cost then and cost
 *  now, once per GEAR_PRICE_REV. Call after cleanGear. */
function refundRepricedGear(d: SaveData): void {
  if ((d.gearPrices ?? 0) >= GEAR_PRICE_REV) return;
  for (const [id, lvl] of Object.entries(d.gear?.owned ?? {})) {
    const def = GEAR_BY_ID[id];
    const old = REPRICED_GEAR[id];
    if (!def || !old) continue;
    const diff = gearSpent({ cost: old } as GearDef, lvl) - gearSpent(def, lvl);
    if (diff > 0) d.coins += diff;
  }
  d.gearPrices = GEAR_PRICE_REV;
}

/** Refund + drop gear items that no longer exist (call on the RAW gear before cleanGear filters them out). */
function refundRemovedGear(d: SaveData, raw: unknown): void {
  const owned = raw && typeof raw === 'object' ? (raw as { owned?: unknown }).owned : undefined;
  if (!owned || typeof owned !== 'object') return;
  for (const [id, lv] of Object.entries(owned as Record<string, unknown>)) {
    const old = REMOVED_GEAR[id];
    if (!old || typeof lv !== 'number' || !Number.isFinite(lv) || lv < 1) continue;
    d.coins += gearSpent(old as GearDef, Math.min(GEAR_MAX_LEVEL, Math.floor(lv)));
  }
}

function cleanGear(raw: unknown): GearState {
  const out: GearState = { owned: {}, equipped: [] };
  if (!raw || typeof raw !== 'object') return out;
  const r = raw as Record<string, unknown>;
  if (r.owned && typeof r.owned === 'object') {
    for (const [id, lv] of Object.entries(r.owned as Record<string, unknown>)) {
      if (GEAR_BY_ID[id] && typeof lv === 'number' && Number.isFinite(lv) && lv >= 1) out.owned[id] = Math.min(GEAR_MAX_LEVEL, Math.floor(lv));
    }
  }
  // Multi-equip: a string[] now; older saves hold one id per slot ({ slot: id }), which reads as that list.
  out.equipped = cleanEquipped(r.equipped, out.owned);
  return out;
}

/** Open every arena up to the highest cleared one. `unlockedZones` is a prefix count, so an arena reorder can leave a
 *  cleared arena past it: a pre-Plaza save that cleared Omega had 5 unlocked (the cap then), and the 5 <-> 6 swap
 *  moved Omega to slot 6 (docs/level-overhaul.md "Swaps and saves"). A one-line migration, not a schema change. */
function openClearedArenas(d: SaveData): void {
  const zones = d.zones && typeof d.zones === 'object' ? d.zones : {};
  const hi = ZONES.reduce((m, z, i) => (zones[z.id]?.cleared === true ? i : m), -1);
  const cur = typeof d.unlockedZones === 'number' && Number.isFinite(d.unlockedZones) ? d.unlockedZones : 1;
  d.unlockedZones = Math.max(cur, Math.min(ZONES.length, hi + 1));
}

/** Validate an imported save: every field type-checked and clamped; unknown keys dropped. Null if unusable. */
function sanitizeSave(raw: unknown): SaveData | null {
  if (!raw || typeof raw !== 'object') return null;
  const p = raw as Record<string, unknown>;
  if (p.version !== 1) return null;
  const num = (v: unknown, min = 0, max = Number.MAX_SAFE_INTEGER) =>
    typeof v === 'number' && isFinite(v) ? Math.min(max, Math.max(min, Math.floor(v))) : min;
  if (typeof p.coins !== 'number' || !isFinite(p.coins) || p.coins < 0) return null;
  const out = freshSave();
  out.coins = num(p.coins);
  if (p.upgrades && typeof p.upgrades === 'object') {
    for (const [id, lv] of Object.entries(migrateUpgrades(p.upgrades as Record<string, unknown>))) {
      const def = UPGRADE_BY_ID[id as UpgradeId];
      if (def && typeof lv === 'number') out.upgrades[id as UpgradeId] = num(lv, 0, def.maxLevel);
      // Cut upgrades are kept just long enough for refundItemStats to pay them back.
      else if (REMOVED_UPGRADES[id] && typeof lv === 'number') (out.upgrades as Record<string, number>)[id] = num(lv, 0, 999);
    }
  }
  out.unlockedZones = num(p.unlockedZones, 1, ZONES.length);
  if (p.zones && typeof p.zones === 'object') {
    for (const z of ZONES) {
      const r = (p.zones as Record<string, unknown>)[z.id] as Partial<ZoneRecord> | undefined;
      if (r && typeof r === 'object') out.zones[z.id] = { cleared: r.cleared === true, bestRound: num(r.bestRound, 0, 999) };
    }
  }
  openClearedArenas(out);
  out.totalKills = num(p.totalKills);
  out.totalCoinsEarned = num(p.totalCoinsEarned);
  out.muted = p.muted === true;
  out.brawlMatches = num(p.brawlMatches);
  out.brawlWins = Math.min(out.brawlMatches, num(p.brawlWins));
  out.brawlBestStreak = num(p.brawlBestStreak);
  out.brawlBestKills = num(p.brawlBestKills);
  out.plow = typeof p.plow === 'string' && PLOWS[p.plow as PlowKind] ? (p.plow as PlowKind) : 'classic';
  if (p.survivalBestWave !== undefined) out.survivalBestWave = num(p.survivalBestWave, 0, 9999);
  // Meta progression: only well-formed entries survive.
  const strList = (v: unknown) => (Array.isArray(v) ? [...new Set(v.filter((x): x is string => typeof x === 'string' && x.length <= 64))] : []);
  const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
  const numMap = (v: unknown, max = Number.MAX_SAFE_INTEGER) => {
    const m: Record<string, number> = {};
    if (isObj(v)) for (const [k, x] of Object.entries(v)) if (typeof x === 'number' && isFinite(x)) m[k] = num(x, 0, max);
    return m;
  };
  if (isObj(p.cosmetics)) {
    const equipped: Record<string, string> = {};
    if (isObj(p.cosmetics.equipped)) for (const [k, x] of Object.entries(p.cosmetics.equipped)) if (typeof x === 'string') equipped[k] = x;
    out.cosmetics = { owned: strList(p.cosmetics.owned), equipped };
  }
  if (isObj(p.challenges)) {
    out.challenges = {};
    for (const [k, x] of Object.entries(p.challenges)) out.challenges[k] = strList(x);
  }
  if (isObj(p.hardCleared)) {
    out.hardCleared = {};
    for (const [k, x] of Object.entries(p.hardCleared)) if (x === true) out.hardCleared[k] = true;
  }
  if (p.achievements !== undefined) out.achievements = numMap(p.achievements, 1);
  if (p.lifetime !== undefined) out.lifetime = numMap(p.lifetime);
  if (p.dailyBest !== undefined) out.dailyBest = numMap(p.dailyBest, 9999);
  if (isObj(p.survivalBestByPlow)) {
    const m = numMap(p.survivalBestByPlow, 9999);
    out.survivalBestByPlow = {};
    for (const k of Object.keys(m)) if (PLOWS[k as PlowKind]) out.survivalBestByPlow[k as PlowKind] = m[k];
  }
  if (p.gear !== undefined) {
    refundRemovedGear(out, p.gear);
    out.gear = cleanGear(p.gear);
  }
  if (p.protocol !== undefined) out.protocol = sanitizeProtocol(p.protocol);
  // An imported save without the field predates the price cuts (freshSave's default must not mask that).
  out.gearPrices = typeof p.gearPrices === 'number' && Number.isFinite(p.gearPrices) ? Math.max(0, Math.floor(p.gearPrices)) : 0;
  migrateRoster(out, { roster: typeof p.roster === 'number' ? p.roster : undefined, rosterOpen: p.rosterOpen === true, totalKills: out.totalKills, totalCoinsEarned: out.totalCoinsEarned, brawlMatches: out.brawlMatches, zones: out.zones });
  refundRepricedGear(out);
  refundItemStats(out);
  return out;
}

/** Persistent meta-progression: coins, upgrade levels, unlocked zones. Saved to localStorage. */
export class Progression {
  data: SaveData;
  private listeners = new Set<() => void>();

  constructor() {
    this.data = this.load();
  }

  private load(): SaveData {
    try {
      const raw = localStorage.getItem(SAVE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as SaveData;
        if (parsed && parsed.version === 1) {
          const d: SaveData = { ...freshSave(), ...parsed, upgrades: migrateUpgrades(parsed.upgrades ?? {}) };
          // A stored save without the field predates the price cuts (freshSave's default must not mask that).
          d.gearPrices = parsed.gearPrices ?? 0;
          if (d.gear) {
            refundRemovedGear(d, d.gear);
            d.gear = cleanGear(d.gear);
          }
          refundRepricedGear(d);
          refundItemStats(d);
          openClearedArenas(d);
          migrateRoster(d, parsed);
          if (d.protocol !== undefined) d.protocol = sanitizeProtocol(d.protocol);
          return d;
        }
      }
    } catch {
      /* corrupted save — start fresh */
    }
    return freshSave();
  }

  save(): void {
    try {
      localStorage.setItem(SAVE_KEY, JSON.stringify(this.data));
    } catch {
      /* storage unavailable */
    }
  }

  /** Subscribe to coin / upgrade changes (UI refresh). Returns an unsubscribe fn. */
  onChange(fn: () => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  private changed(): void {
    this.save();
    for (const fn of this.listeners) fn();
  }

  /** Save + notify listeners after a meta module (src/meta/*) edits `data` directly. */
  commit(): void {
    this.changed();
  }

  get coins(): number {
    return this.data.coins;
  }

  addCoins(n: number): void {
    if (n <= 0) return;
    this.data.coins += Math.round(n);
    this.data.totalCoinsEarned += Math.round(n);
    this.changed();
  }

  /** Spend coins on a one-off purchase (e.g. Survival's Full Repair). False if unaffordable. */
  spend(n: number): boolean {
    n = Math.round(n);
    if (n <= 0 || this.data.coins < n) return false;
    this.data.coins -= n;
    this.changed();
    return true;
  }

  level(id: UpgradeId): number {
    return this.data.upgrades[id] ?? 0;
  }

  isMaxed(id: UpgradeId): boolean {
    return this.level(id) >= UPGRADE_BY_ID[id].maxLevel;
  }

  /** Cost of the next level, or Infinity if maxed. */
  cost(id: UpgradeId): number {
    if (this.isMaxed(id)) return Infinity;
    return upgradeCost(UPGRADE_BY_ID[id], this.level(id));
  }

  canBuy(id: UpgradeId): boolean {
    return !this.isMaxed(id) && !this.focusLock(id) && this.data.coins >= this.cost(id);
  }

  /** FOCUS exclusivity: the rival focus that blocks buying `id` (it owns levels), or null. */
  focusLock(id: UpgradeId): UpgradeId | null {
    return focusBlocker(id, (r) => this.level(r));
  }

  /** Coins a RESPEC of `id` would refund (every coin spent on its levels); 0 when it can't be respecced. */
  respecRefund(id: UpgradeId): number {
    const def = UPGRADE_BY_ID[id];
    if (!def?.exclusiveWith) return 0;
    return upgradeSpent(def, this.level(id));
  }

  /** RESPEC a FOCUS upgrade (Garage, outside runs): refund every coin spent on its levels and set it back to 0, which
   *  unlocks the other focus. Refunded coins are not counted as earned. False when there is nothing to respec. */
  respec(id: UpgradeId): boolean {
    const def = UPGRADE_BY_ID[id];
    if (!def?.exclusiveWith || this.level(id) <= 0) return false;
    this.data.coins += this.respecRefund(id);
    delete this.data.upgrades[id];
    this.changed();
    return true;
  }

  buy(id: UpgradeId): boolean {
    if (!this.canBuy(id)) return false;
    this.data.coins -= this.cost(id);
    this.data.upgrades[id] = this.level(id) + 1;
    this.changed();
    return true;
  }

  /* ---------------------------------------------------------------- gear */

  get gear(): GearState {
    const g = (this.data.gear ??= { owned: {}, equipped: [] });
    // Tolerate an old one-per-slot map assigned at runtime (tests, a duel commit from an older build).
    if (!Array.isArray(g.equipped)) g.equipped = cleanEquipped(g.equipped, g.owned);
    return g;
  }

  /** Item level (0 = not owned). */
  itemLevel(id: string): number {
    return this.data.gear?.owned[id] ?? 0;
  }

  /** Price to buy (level 0) or level up an item; Infinity at max. */
  itemCost(id: string): number {
    const def = GEAR_BY_ID[id];
    return def ? gearCost(def, this.itemLevel(id)) : Infinity;
  }

  canBuyItem(id: string): boolean {
    return this.data.coins >= this.itemCost(id);
  }

  /** Buy an item (auto-equipped when it's new) or raise its level. */
  buyItem(id: string): boolean {
    const def = GEAR_BY_ID[id];
    if (!def || !this.canBuyItem(id)) return false;
    this.data.coins -= this.itemCost(id);
    const g = this.gear;
    const fresh = !this.itemLevel(id);
    g.owned[id] = this.itemLevel(id) + 1;
    if (fresh && !g.equipped.includes(id)) g.equipped.push(id);
    this.changed();
    return true;
  }

  isEquipped(id: string): boolean {
    return !!GEAR_BY_ID[id] && !!this.data.gear && this.gear.equipped.includes(id);
  }

  /** Equip an owned item (alongside everything else equipped), or take it off if it's already equipped. */
  toggleEquip(id: string): boolean {
    if (!GEAR_BY_ID[id] || !this.itemLevel(id)) return false;
    const g = this.gear;
    const i = g.equipped.indexOf(id);
    if (i >= 0) g.equipped.splice(i, 1);
    else g.equipped.push(id);
    this.changed();
    return true;
  }

  /**
   * Roll gear loot from `source` (config/loot.ts) and apply it: a new item (auto-equipped), +1
   * item level, or coins for a ★10 item. `chance` overrides the source's own (Survival scales it by wave). Returns
   * the drop, or null when the roll misses. Saves.
   */
  rollLoot(source: LootSource, rnd: Rng = Math.random, chance = LOOT_RULES[source].chance): LootDrop | null {
    if (rnd() >= chance) return null;
    const def = pickItem(rollRarity(LOOT_RULES[source].weights, rnd), rnd);
    const drop = resolveDrop(source, def, this.itemLevel(def.id));
    const g = this.gear;
    if (drop.outcome === 'coins') {
      this.data.coins += drop.coins;
      this.data.totalCoinsEarned += drop.coins;
    } else {
      if (drop.outcome === 'new' && !g.equipped.includes(def.id)) g.equipped.push(def.id);
      g.owned[def.id] = drop.level;
    }
    this.changed();
    return drop;
  }

  /** Garage levels + equipped gear: what the plow actually fights with. */
  effectiveLevels(): Partial<Record<UpgradeId, number>> {
    const out: Partial<Record<UpgradeId, number>> = { ...this.data.upgrades };
    for (const [id, n] of Object.entries(gearLevels(this.data.gear)) as [UpgradeId, number][]) {
      out[id] = Math.min(UPGRADE_BY_ID[id].maxLevel, (out[id] ?? 0) + n);
    }
    return out;
  }

  /** Effective level of one stat (Garage + gear). */
  statLevel(id: UpgradeId): number {
    return this.effectiveLevels()[id] ?? 0;
  }

  isZoneUnlocked(index: number): boolean {
    return index < this.data.unlockedZones;
  }

  zoneRecord(id: string): ZoneRecord {
    return this.data.zones[id] ?? { cleared: false, bestRound: 0 };
  }

  /** Record a finished run. Returns whether this was the first clear of the zone. */
  recordRun(zoneIndex: number, roundsCleared: number, cleared: boolean, kills: number): boolean {
    const zone = ZONES[zoneIndex];
    const rec = this.zoneRecord(zone.id);
    const firstClear = cleared && !rec.cleared;
    this.data.zones[zone.id] = { cleared: rec.cleared || cleared, bestRound: Math.max(rec.bestRound, roundsCleared) };
    if (cleared) this.data.unlockedZones = Math.max(this.data.unlockedZones, Math.min(ZONES.length, zoneIndex + 2));
    this.data.totalKills += kills;
    this.changed();
    return firstClear;
  }

  /** Record a finished brawl (coins are awarded live by the BrawlManager, not here). */
  recordBrawl(placement: number, kills: number, bestStreak: number): void {
    this.data.brawlMatches++;
    if (placement === 1) this.data.brawlWins++;
    this.data.brawlBestStreak = Math.max(this.data.brawlBestStreak, bestStreak);
    this.data.brawlBestKills = Math.max(this.data.brawlBestKills, kills);
    this.data.totalKills += kills;
    this.changed();
  }

  get plow(): PlowKind {
    return PLOWS[this.data.plow] ? this.data.plow : 'classic';
  }

  setPlow(kind: PlowKind): void {
    if (this.data.plow === kind) return;
    this.data.plow = kind;
    this.changed();
  }

  setMuted(m: boolean): void {
    this.data.muted = m;
    this.save();
  }

  resetSave(): void {
    this.data = freshSave();
    this.changed();
  }

  /** Portable save code: "SPS1:" + base64(JSON). */
  exportSave(): string {
    const bytes = new TextEncoder().encode(JSON.stringify(this.data));
    let bin = '';
    for (const b of bytes) bin += String.fromCharCode(b);
    return EXPORT_PREFIX + btoa(bin);
  }

  /** Load a save code (or raw JSON). Validates and sanitizes; on failure the current save is untouched. */
  importSave(text: string): { ok: true } | { ok: false; error: string } {
    let parsed: unknown;
    try {
      let s = text.trim();
      if (!s) return { ok: false, error: 'Paste a save code first.' };
      if (!s.startsWith('{')) {
        if (s.startsWith(EXPORT_PREFIX)) s = s.slice(EXPORT_PREFIX.length);
        const bin = atob(s.replace(/\s+/g, ''));
        s = new TextDecoder().decode(Uint8Array.from(bin, (c) => c.charCodeAt(0)));
      }
      parsed = JSON.parse(s);
    } catch {
      return { ok: false, error: "That doesn't look like a Snowplow Showdown save code." };
    }
    const data = sanitizeSave(parsed);
    if (!data) return { ok: false, error: 'Save code is damaged or from an unknown version.' };
    this.data = data;
    this.changed();
    return { ok: true };
  }

  computeStats(): PlayerStats {
    return computeStatsFor(this.effectiveLevels(), this.plow);
  }


  /** The secret duel-lobby code: +`n` coins (not counted as earned, so no coin trophies or lifetime stats). */
  secretGrant(n: number): void {
    this.data.coins += Math.round(n);
    this.changed();
  }

  /** Debug helper (?debug in URL): lots of coins and every arena unlocked. */
  debugGrant(): void {
    this.data.coins += 100000;
    this.data.unlockedZones = ZONES.length;
    this.changed();
  }

  static get upgrades() {
    return UPGRADES;
  }
}

/** Each plow's F-ability upgrade (its ultimate meter grows with it, see ultPower). */
const F_UPGRADE: Record<PlowKind, UpgradeId> = { classic: 'inferno', volt: 'voltClap', brute: 'brutePound', isotope: 'isoMeltdown', arsenal: 'armMissiles', revenant: 'revGrasp' };

/** Stats for a garage given as upgrade levels + the driven plow. Pure: the save's computeStats and the Duel host
 *  (which computes BOTH players' stats from the levels they bring) share it. */
export function computeStatsFor(levels: Partial<Record<UpgradeId, number>>, plowKind: PlowKind): PlayerStats {
  const plow = PLOWS[plowKind] ?? PLOWS.classic;
  // Plow-exclusive upgrades only count while driving that plow.
  const L = (id: UpgradeId) => {
    const only = UPGRADE_BY_ID[id].plowOnly;
    if (only && only !== plow.id) return 0;
    const v = levels[id] ?? 0;
    return Number.isFinite(v) ? Math.max(0, Math.min(UPGRADE_BY_ID[id].maxLevel, Math.floor(v))) : 0;
  };
  const cd = FX.cooldownMult(L('overclock'));
  // FOCUS: one or the other. A garage holding both (a tampered save / Duel profile) gets neither.
  let fA = L('focusAbility');
  let fW = L('focusWeapon');
  if (fA > 0 && fW > 0) fA = fW = 0;
  // Pure bonuses: the side you did not focus is left as it is.
  const abilityDmgMult = fA ? FX.focusDmg(fA) : 1;
  const primaryDmgMult = fW ? FX.focusDmg(fW) : 1;
  const abilityCdMult = fA ? FX.focusCd(fA) : 1;
  // E / F recharges: Overclock x Focus (the MIN_COOLDOWN / PHASE_MIN_COOLDOWN floors still apply after both).
  const acd = cd * abilityCdMult;
  const fire = plow.fAbility === 'fire';
  const arsenal = plow.id === 'arsenal';
  const rev = plow.id === 'revenant';
  // Classic buff (late-game slam damage): Packed Ice levels past the knee add plow.iceGrowth each (soft: linear to +6,
  // then easing toward +12: x1.33 at Packed Ice 10, never past x1.66). Fresh / mid builds sit at or below the knee, so only high-tier builds change.
  const ICE_GROWTH_KNEE = 4;
  const iceL = L('packedIce');
  const plowIce = 1 + (plow.iceGrowth ?? 0) * soft(Math.max(0, iceL - ICE_GROWTH_KNEE), 6);
  return {
    plowKind: plow.id,
    chainCount: FX.chainCount(L('voltChain')),
    chainFrac: FX.chainFrac(L('voltChain')),
    fieldRadius: FX.fieldRadius(L('voltField')),
    fieldDps: FX.fieldDps(L('voltField')),
    clapRadius: FX.clapRadius(L('voltClap')),
    clapDamage: plow.id === 'volt' ? FX.clapDamage(L('voltClap')) : 0,
    clapStun: FX.clapStun(L('voltClap')),
    clapCooldown: cooldown(FX.clapCooldown(L('voltClap')), acd),
    shieldMax: arsenal ? FX.barrier(L('armBarrier')) : FX.shieldMax(L('voltCell')),
    gunDamage: arsenal ? FX.gunDamage(L('armCannon')) : 0,
    gunRate: FX.gunRate(L('armCannon')),
    gunRange: FX.gunRange(L('armCannon')),
    laserDps: arsenal ? FX.laserDps(L('armLaser')) : 0,
    laserRange: FX.laserRange(L('armLaser')),
    missileCount: FX.missileCount(L('armMissiles')),
    missileDamage: arsenal ? FX.missileDamage(L('armMissiles')) : 0,
    missileCooldown: cooldown(FX.missileCooldown(L('armMissiles')), acd),
    poundRadius: FX.poundRadius(L('brutePound')),
    poundDamage: plow.id === 'brute' ? FX.poundDamage(L('brutePound')) : 0,
    poundStun: FX.poundStun(L('brutePound')),
    poundKnock: FX.poundKnock(L('brutePound')),
    poundCooldown: cooldown(FX.poundCooldown(L('brutePound')), acd),
    momentum: FX.momentum(L('bruteMomentum')),
    sawRadius: FX.sawRadius(L('bruteSaws')),
    sawDps: plow.id === 'brute' ? FX.sawDps(L('bruteSaws')) : 0,
    meltRadius: FX.meltRadius(L('isoMeltdown')),
    meltDamage: plow.id === 'isotope' ? FX.meltDamage(L('isoMeltdown')) : 0,
    meltCooldown: cooldown(FX.meltCooldown(L('isoMeltdown')), acd),
    poolRadius: FX.poolRadius(L('isoHalfLife')),
    poolDps: FX.poolDps(L('isoHalfLife')),
    poolSeconds: FX.poolSeconds(L('isoHalfLife')),
    auraRadius: FX.auraRadius(L('isoAura')),
    auraDps: plow.id === 'isotope' ? FX.auraDps(L('isoAura')) : 0,
    chainBlast: plow.id === 'isotope' ? FX.chainBlast(L('isoChain')) : 0,
    arcBoost: FX.arcBoost(L('voltArc')),
    arcRate: FX.arcRate(L('voltArc')),
    fistBoost: FX.fistBoost(L('bruteFist')),
    fistReach: FX.fistReach(L('bruteFist')),
    sprayBoost: FX.sprayBoost(L('isoSpray')),
    sprayReach: FX.sprayReach(L('isoSpray')),
    spikeRadius: FX.spikeRadius(L('bruteSpikes')),
    spikeDps: plow.id === 'brute' ? FX.spikeDps(L('bruteSpikes')) : 0,
    scrapRadius: FX.scrapRadius(L('armMagnet')),
    scrapDps: arsenal ? FX.scrapDps(L('armMagnet')) : 0,
    scrapMax: arsenal ? FX.scrapMax(L('armMagnet')) : 0,
    scrapHit: arsenal ? FX.scrapHit(L('armMagnet')) : 0,
    // REVENANT: Wide Blade lengthens the claws, Nitro Dash shortens the Phase recharge (as it does the dash's).
    reapDamage: rev ? FX.reapDamage(L('revReap')) : 0,
    reapReach: FX.reapReach(L('revReap')) + 0.5 * Math.max(0, FX.bladeWidth(L('blade')) - FX.bladeWidth(0)),
    manifestDamage: FX.manifestDamage(L('revPhase')),
    manifestRadius: FX.manifestRadius(L('revPhase')),
    phaseCooldown: Math.max(PHASE_MIN_COOLDOWN, cooldown(FX.phaseCooldown(L('revPhase')) * (0.6 + 0.4 * (FX.dashCooldown(L('nitro')) / FX.dashCooldown(0))), acd)),
    graspDamage: FX.graspDamage(L('revGrasp')),
    graspStun: FX.graspStun(L('revGrasp')),
    graspRange: FX.graspRange(L('revGrasp')),
    hauntVuln: FX.hauntVuln(L('revHaunt')),
    hauntSeconds: FX.hauntSeconds(L('revHaunt')),
    phantomDamage: FX.phantomDamage(L('revHaunt')),
    maxSpeed: FX.maxSpeed(L('engine')) * plow.speedMult,
    accel: FX.accel(L('engine')) * plow.accelMult,
    turnRate: FX.turnRate(L('engine')),
    bladeWidth: FX.bladeWidth(L('blade')),
    collectRate: FX.collectRate(L('compactor')),
    maxBallRadius: FX.maxBallRadius(L('hopper')),
    damageMult: FX.damageMult(iceL) * plow.slamMult * plowIce,
    ramDamage: FX.ramDamage(L('ramSpikes')),
    maxHp: FX.maxHp(L('armor')) * plow.hpMult,
    damageTaken: FX.damageTaken(L('plating')),
    ironHide: FX.ironHide(L('bruteHide')),
    repairFraction: FX.repairFraction(L('repairKit')),
    hpRegen: FX.hpRegen(L('repairKit')),
    dashCooldown: cooldown(FX.dashCooldown(L('nitro')), cd),
    dashPower: FX.dashPower(L('nitro')) * plow.dashPowerMult,
    whirlRadius: FX.whirlRadius(L('whirl')),
    whirlDamage: FX.whirlDamage(L('whirl')),
    // ARSENAL's E is the laser: its recharge rides on the whirl charge.
    whirlCooldown: cooldown(arsenal ? FX.laserCooldown(L('armLaser')) : FX.whirlCooldown(L('whirl')), acd),
    snowRegen: FX.snowRegen(L('snowMachine')),
    magnetRadius: FX.magnetRadius(L('magnet')),
    shieldBlock: L('iceShield') > 0 ? 0.75 : 0.4,
    lifesteal: FX.lifesteal(L('salvage')),
    secondWindCd: FX.secondWindCd(L('secondWind')),
    killRecharge: FX.killRecharge(L('adrenaline')),
    lastStand: FX.lastStand(L('lastStand')),
    shardFrac: FX.shardFrac(L('classicShatter')),
    shardReach: FX.shardReach(L('classicShatter')),
    reserveFrac: FX.reserveFrac(L('classicReserve')),
    comboStep: FX.comboStep(L('classicCombo')),
    rushChargeTime: rushChargeTime(L('engine'), L('nitro'), L('hopper'), soft),
    flameRange: FX.flameRange(L('inferno')),
    flameDps: fire ? FX.flameDps(L('inferno')) : 0,
    // Inferno is free on the Classic Plow (level 0 = base fire); the upgrade only strengthens it.
    flameCooldown: cooldown(FX.flameCooldown(L('inferno')), acd),
    cooldownMult: cd,
    ultPower: ultPower(iceL, L(F_UPGRADE[plow.id])) * plowIce,
    abilityDmgMult,
    primaryDmgMult,
    ultDmgMult: primaryDmgMult,
    abilityCdMult,
    ultChargeMult: fW ? FX.focusUlt(fW) : 1,
    frostCore: L('frostCore') > 0,
    avalancheCore: L('avalancheCore') > 0,
  };
}
