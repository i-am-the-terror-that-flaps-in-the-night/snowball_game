import type { EnemyHandle, GameContext } from './types';
import { Bot, Vuln } from '../entities/enemies/Bot';
import { BEAT_MAX_CHARS } from '../config/lore';
import { ENEMIES, type EnemyType } from '../config/enemies';
import {
  BOSS_VOICES, CLAIMS, DEATH_LINES, DIALOG_GAP, EMOTES, HECKLES, LEAFLETS, OMEGA_SLIDES, SLIDE_GAP, TIPS, TWIN_ASSIST, TWIN_DIALOGS,
  TWIN_INTRO, TWIN_SNICKER, type BossCue, type EmoteKind, type Slide, type TwinDialog,
} from '../config/comedy';
import { Bubbles, type BubbleAnchor } from '../fx/Bubbles';
import { Flutters, OmegaSlides } from '../fx/comedyProps';

/**
 * The comedy layer (Settings > "Bot emotes & heckles"; purely cosmetic apart from the cowardly-minion flinch below).
 * Watches the fight through events + a light per-frame look at each bot, and turns what happens into:
 *  - BOSS HECKLES (config/comedy.ts HECKLES): speech bubbles keyed by a BossCue: intro, idle, landing a hit, taking a big
 *    one, a missed charge (left 'charge' with no hit), a wall slam (left 'charge' stunned), getting stunned / dizzy, a
 *    new phase, the player running low, the player wrecked, last words. Rate-limited per boss (CUE_GAP s; phase / death
 *    / partner lines always go) and globally (GLOBAL_GAP s). SLUSH & SLEET argue with each other (TWIN_DIALOGS).
 *  - MEGAPLOW Ω's SLIDE DECK (fx/comedyProps.ts OmegaSlides) over its head: phase decks, rotating every SLIDE_GAP s,
 *    with reaction slides when it lands or takes a hit.
 *  - EMOTES (EMOTES): bubbles over minions: spotting you, getting hit / stunned / frozen / launched / lava'd, a buddy
 *    wrecked nearby, your combo, the last bot standing, Snow Thieves making off with snow, Bulwarks blocking, the
 *    boss arriving, the whole arena celebrating your wreck. Per-bot cooldown EMOTE_CD s, global EMOTE_GAP s.
 *  - COWARDS: small minions in front of a huge held snowball (>= SCARED_BALL m) sometimes panic and run for SCARED_T s
 *    (Bot.scared; EnemyManager.step steers them). Never in the middle of an attack, never bosses.
 *  - LORE GAGS: a Scrapper's hit can slap a WHITEOUT leaflet onto the screen; a wrecked Rally Bot's hat drifts down;
 *    a wrecked Snow Thief leaves an apology card; a hit Snow Thief drops some of its stolen snow.
 *  - THE WRECK REPORT: what landed the last hit -> "cause of death", an insurance claim and a tip (results screen).
 * Off in the Duel; in Brawl only the event-driven emotes on rivals run (the Brawl chat does the talking).
 * PROTOCOL C bosses (echoes / headline / snow copies) never heckle: THE CHAIRMAN owns that stage.
 */

export const GLOBAL_GAP = 1.6;
export const CUE_GAP = 4;
export const IDLE_MIN = 10;
export const IDLE_MAX = 15;
export const INTRO_DELAY = 2.8;
export const EMOTE_CD = 2.4;
export const EMOTE_GAP = 0.18;
export const SCARED_BALL = 1.35;
export const SCARED_T = 1.15;
export const SCARED_CD = 6;
const SCARED_TYPES: ReadonlySet<EnemyType> = new Set<EnemyType>(['scrapper', 'thief', 'rallybot', 'slushling', 'gunner', 'spinner']);
/** States in which a bot is committed to an attack (it never panics out of these). */
const ATTACK_STATES: ReadonlySet<string> = new Set(['windup', 'ram', 'dart', 'dartWind', 'bash', 'bashWind', 'shove', 'shoveWind', 'cDash', 'spin', 'spinup', 'aim', 'pull', 'press']);
const LOW_HP_FRAC = 0.3;

interface Mem {
  cd: number;
  stun: boolean;
  freeze: boolean;
  air: boolean;
  lava: boolean;
  entered: boolean;
  spotted: boolean;
  flee: boolean;
  aim: boolean;
  block: number;
  scaredCd: number;
  idleT: number;
  launched: boolean;
  // bosses
  state: string;
  chargeHit: boolean;
  lineT: number;
  vuln: number;
  rage: boolean;
  lowSaid: boolean;
  /** Next idle heckle in (s). */
  heckleT: number;
}

/** A delayed beat: a line (`type` speaks `text` over `anchor`) or any other action (`fn`). Game time. */
interface Queued {
  t: number;
  type?: EnemyType;
  anchor?: BubbleAnchor;
  text?: string;
  /** Last words still go out after the speaker is wrecked (the bubble finishes where it fell). */
  last?: boolean;
  fn?: () => void;
}

const pick = <T,>(a: readonly T[]): T => a[(Math.random() * a.length) | 0];

export class ComedyDirector {
  readonly bubbles: Bubbles;
  readonly slides: OmegaSlides;
  readonly flutters: Flutters;
  private readonly mem = new WeakMap<EnemyHandle, Mem>();
  private readonly scan: EnemyHandle[] = [];
  private readonly near: EnemyHandle[] = [];
  private readonly queue: Queued[] = [];
  private globalT = 0;
  private emoteT = 0;
  private time = 0;
  private active = false;
  private brawl = false;
  private lowSaid = false;
  private lastBotSaid = false;
  private gloated = false;
  private recentKills: number[] = [];
  private leafletT = 0;
  private lastLine = new Map<EnemyType, string>();
  // Ω's deck
  private omega: Bot | null = null;
  private deck: 'p1' | 'p2' | 'p3' = 'p1';
  private slideI = 0;
  private slideT = 0;
  private reactT = 0;
  // the wreck report
  private lastHit: { type: EnemyType | 'lava'; name: string; t: number } | null = null;

  constructor(private readonly ctx: GameContext) {
    this.bubbles = new Bubbles(ctx.camera);
    this.slides = new OmegaSlides(ctx.scene);
    this.flutters = new Flutters(ctx.scene, (x, z) => {
      const c = this.ctx;
      return c.snow ? c.snow.topAt(x, z) : 0;
    });
    const ev = ctx.events;
    ev.on('bossSpawned', ({ enemy }) => this.onBossSpawned(enemy));
    ev.on('bossPhase', ({ enemy, label }) => this.onBossPhase(enemy, label));
    ev.on('bossDefeated', ({ enemy }) => this.onBossDefeated(enemy));
    ev.on('enemyHit', ({ enemy, damage }) => this.onEnemyHit(enemy, damage));
    ev.on('enemyKilled', ({ enemy }) => this.onEnemyKilled(enemy));
    ev.on('plowDamaged', ({ amount, attacker, cause }) => this.onPlowDamaged(amount, attacker, cause));
    ev.on('plowDestroyed', () => this.onPlowDestroyed());
    ev.on('roundStarted', () => {
      this.lastBotSaid = false;
      this.lowSaid = false;
    });
  }

  /** A run starts (campaign / survival / tutorial / PROTOCOL C: `brawl` false; Brawl: true; the Duel: never). */
  begin(brawl = false): void {
    this.clear();
    this.active = true;
    this.brawl = brawl;
  }

  /** Leaving play (menu, the Duel, arena teardown). */
  end(): void {
    this.clear();
    this.active = false;
  }

  clear(): void {
    this.bubbles.clear();
    this.slides.clear();
    this.flutters.clear();
    this.queue.length = 0;
    this.recentKills.length = 0;
    this.omega = null;
    this.lowSaid = false;
    this.lastBotSaid = false;
    this.gloated = false;
    this.lastHit = null;
    this.globalT = 0;
    this.emoteT = 0;
  }

  private get on(): boolean {
    return this.active && this.bubbles.enabled;
  }

  /* ------------------------------------------------------------------ per frame */

  /** Simulation tick (game time; pauses with the game). */
  update(dt: number): void {
    if (!this.active) return;
    this.time += dt;
    this.globalT -= dt;
    this.emoteT -= dt;
    this.leafletT -= dt;
    this.reactT -= dt;
    if (!this.on) return;
    for (let i = this.queue.length - 1; i >= 0; i--) {
      const q = this.queue[i];
      q.t -= dt;
      if (q.t > 0) continue;
      this.queue.splice(i, 1);
      if (q.fn) {
        q.fn();
        continue;
      }
      if (!q.anchor || !q.type || !q.text || (q.anchor.alive === false && !q.last)) continue;
      this.speak(q.type, q.anchor, q.text);
    }
    if (this.brawl) return;
    const ctx = this.ctx;
    const bots = ctx.enemies.query(0, 0, 1e4, this.scan);
    const plow = ctx.plow;
    const alive = !plow.dead;
    const ball = alive ? plow.heldBallRadius : 0;
    const fx = Math.sin(plow.heading);
    const fz = Math.cos(plow.heading);
    let minions = 0;
    let lone: Bot | null = null;
    for (const h of bots) {
      if (!(h instanceof Bot)) continue;
      const e = h;
      const m = this.memo(e);
      m.cd -= dt;
      m.scaredCd -= dt;
      if (e.isBoss) {
        this.watchBoss(e, m, dt);
        continue;
      }
      if (e.echo || e.snow) continue;
      minions++;
      lone = e;
      // gate exit
      if (!m.entered && !e.entering) {
        m.entered = true;
        if (Math.random() < (e.type === 'rallybot' ? 0.4 : 0.18)) this.emote(e, m, e.type === 'rallybot' ? 'rally' : 'arrive');
      }
      const dx = e.position.x - plow.position.x;
      const dz = e.position.z - plow.position.z;
      const d2 = dx * dx + dz * dz;
      if (!m.spotted && m.entered && alive && d2 < 14 * 14) {
        m.spotted = true;
        if (Math.random() < 0.3) this.emote(e, m, 'spot');
      }
      // status edges
      const stun = e.stun > 0;
      if (stun && !m.stun && Math.random() < 0.7) this.emote(e, m, 'stun', true);
      m.stun = stun;
      const fr = e.freeze > 0;
      if (fr && !m.freeze && Math.random() < 0.55) this.emote(e, m, 'freeze', true);
      m.freeze = fr;
      const lava = e.mat === 'lava' && !e.airborne;
      if (lava && !m.lava && Math.random() < 0.8) this.emote(e, m, 'lava', true);
      m.lava = lava;
      const air = e.airborne;
      if (air && !m.air && (e.vy > 5 || e.kvx * e.kvx + e.kvz * e.kvz > 60)) {
        m.launched = true;
        if (Math.random() < 0.45) this.emote(e, m, 'launch', true);
      } else if (!air && m.air && m.launched) {
        m.launched = false;
        if (Math.random() < 0.25) this.emote(e, m, 'land');
      }
      m.air = air;
      const flee = e.state === 'flee';
      if (flee && !m.flee && e.type === 'thief') this.emote(e, m, 'steal', true);
      m.flee = flee;
      const aim = e.state === 'aim';
      if (aim && !m.aim && Math.random() < 0.12) this.emote(e, m, 'aim');
      m.aim = aim;
      if (e.blockFxT > m.block + 0.1 && e.type === 'bulwark' && Math.random() < 0.45) this.emote(e, m, 'block');
      m.block = e.blockFxT;
      // on the boss leash / idle
      if (e.held) {
        m.idleT -= dt;
        if (m.idleT <= 0) {
          m.idleT = 6 + Math.random() * 6;
          if (Math.random() < 0.35) this.emote(e, m, e.type === 'rallybot' ? 'rally' : 'idle');
        }
      }
      // COWARDS: a huge ball in front of the plow, close by
      if (alive && ball >= SCARED_BALL && m.scaredCd <= 0 && SCARED_TYPES.has(e.type) && d2 < 10 * 10 && !e.entering && e.stun <= 0 && !ATTACK_STATES.has(e.state)) {
        const d = Math.sqrt(d2) || 1;
        if ((dx * fx + dz * fz) / d > 0.55) {
          m.scaredCd = SCARED_CD;
          if (Math.random() < 0.5 + Math.min(0.35, (ball - SCARED_BALL) * 0.4)) {
            e.scared = SCARED_T;
            this.emote(e, m, 'scared', true);
          } else m.scaredCd = 2;
        }
      }
    }
    // the last one standing
    if (minions === 1 && lone && !this.lastBotSaid && ctx.enemies.bosses.length === 0 && alive && ctx.waves.remaining === 0) {
      this.lastBotSaid = true;
      this.emote(lone, this.memo(lone), 'lastBot', true);
    }
  }

  /** After the camera moved this frame (any state): bubbles + props + Ω's deck follow their anchors. */
  render(dt: number): void {
    this.bubbles.update(dt);
    this.flutters.update(dt);
    const o = this.omega;
    if (o && this.on) {
      if (o.alive) this.slideTick(dt);
      this.slides.update(dt, o.position.x, o.topY, o.position.z, this.ctx.camera);
    } else this.slides.update(dt, 0, 0, 0, this.ctx.camera);
  }

  private memo(e: EnemyHandle): Mem {
    let m = this.mem.get(e);
    if (!m) {
      m = {
        cd: 0, stun: false, freeze: false, air: false, lava: false, entered: false, spotted: false, flee: false, aim: false, block: 0,
        scaredCd: 1, idleT: 4 + Math.random() * 6, launched: false,
        state: '', chargeHit: false, lineT: 0, vuln: 0, rage: false, lowSaid: false, heckleT: IDLE_MIN + Math.random() * (IDLE_MAX - IDLE_MIN),
      };
      this.mem.set(e, m);
    }
    return m;
  }

  /* ------------------------------------------------------------------ emotes */

  /** Pop an `kind` emote over `e` (per-bot cooldown + a global gap; `urgent` skips the global gap). */
  private emote(e: EnemyHandle, m: Mem, kind: EmoteKind, urgent = false): boolean {
    if (!this.on || m.cd > 0 || (!urgent && this.emoteT > 0)) return false;
    if (this.bubbles.speaking(e)) return false;
    m.cd = EMOTE_CD + Math.random() * 0.8;
    this.emoteT = EMOTE_GAP;
    return this.bubbles.emote(e, pick(EMOTES[kind]), { height: 2 });
  }

  /** A handful of bots near (x, z) emote `kind` (each with chance `p`, at most `max`). */
  private crowd(x: number, z: number, r: number, kind: EmoteKind, p: number, max: number, except?: EnemyHandle): void {
    const near = this.ctx.enemies.query(x, z, r, this.near);
    let n = 0;
    for (const e of near) {
      if (n >= max) break;
      if (e === except || e.isBoss || e.echo || Math.random() > p) continue;
      if (this.emote(e, this.memo(e), kind, true)) n++;
    }
  }

  /* ------------------------------------------------------------------ bosses */

  private voiced(e: EnemyHandle): boolean {
    return !!HECKLES[e.type] && !e.echo && !e.headline && !e.snow && !this.brawl;
  }

  private watchBoss(e: Bot, m: Mem, dt: number): void {
    if (!this.voiced(e)) return;
    m.lineT -= dt;
    // charge outcomes + stuns
    const st = e.state;
    if (st !== m.state) {
      if (m.state === 'charge') {
        if (e.stun > 0) this.heckle(e, 'wall');
        else if (!m.chargeHit) this.heckle(e, 'miss');
      }
      if (st === 'charge') m.chargeHit = false;
      if (st.endsWith('Wind') && Math.random() < 0.18) this.emote(e, m, 'bossWind');
      m.state = st;
    }
    const stun = e.stun > 0;
    if (stun && !m.stun && m.state !== 'charge') {
      if (!this.heckle(e, 'stun')) this.emote(e, m, 'bossStun', true);
    }
    m.stun = stun;
    if (e.vuln !== m.vuln) {
      if (e.vuln === Vuln.Dizzy || e.vuln === Vuln.Exposed) {
        if (!this.heckle(e, 'stun')) this.emote(e, m, 'bossStun', true);
      }
      m.vuln = e.vuln;
    }
    if (!m.lowSaid && e.hp < e.maxHp * 0.22) {
      m.lowSaid = true;
      this.emote(e, m, 'bossLow', true);
    }
    // idle chatter (twins argue instead)
    if (e.type === 'donald' || e.type === 'omega') return;
    m.heckleT -= dt;
    if (m.heckleT <= 0) {
      m.heckleT = IDLE_MIN + Math.random() * (IDLE_MAX - IDLE_MIN);
      if (this.ctx.plow.dead) return;
      if (e.type === 'slush' || e.type === 'sleet') {
        // only one of the pair starts a dialog; both need to be up
        const p = e.partner ?? this.ctx.enemies.bosses.find((o) => o.type === (e.type === 'slush' ? 'sleet' : 'slush') && o.alive);
        const twin = p instanceof Bot && p.alive ? p : null;
        if (twin && e.type === 'slush') this.dialog(pick(TWIN_DIALOGS), e, twin);
        else if (!twin) this.heckle(e, 'idle');
      } else this.heckle(e, 'idle');
    }
  }

  /** `e` says a line for `cue` (rate-limited unless the cue always goes). Returns whether it spoke. */
  private heckle(e: EnemyHandle, cue: BossCue, delay = 0): boolean {
    if (!this.on || !this.voiced(e)) return false;
    const book = HECKLES[e.type];
    const lines = book?.[cue];
    if (!lines?.length) return false;
    const m = this.memo(e);
    const must = cue === 'phase' || cue === 'death' || cue === 'intro' || cue === 'gloat';
    if (!must && (m.lineT > 0 || this.globalT > 0)) return false;
    // don't repeat the last line it said
    let line = pick(lines);
    if (lines.length > 1 && line === this.lastLine.get(e.type)) line = pick(lines);
    this.lastLine.set(e.type, line);
    m.lineT = CUE_GAP;
    m.heckleT = Math.max(m.heckleT, 6);
    if (delay > 0) this.queue.push({ t: delay, type: e.type, anchor: e, text: line, last: cue === 'death' });
    else this.speak(e.type, e, line);
    return true;
  }

  /** Run `fn` `t` s of game time from now (cleared with the run). */
  private later(t: number, fn: () => void): void {
    this.queue.push({ t, fn });
  }

  private speak(type: EnemyType, anchor: BubbleAnchor, text: string): void {
    const v = BOSS_VOICES[type];
    const name = v?.name ?? ENEMIES[type].name;
    this.globalT = GLOBAL_GAP;
    this.bubbles.say(anchor, name, text.slice(0, BEAT_MAX_CHARS), { color: v?.color, style: v?.style || '', height: 3 });
  }

  /** Play a twin dialog: lines alternate between `a` (who speaks first per the dialog) and `b`. */
  private dialog(d: TwinDialog, a: Bot, b: Bot): void {
    const first = a.type === d.first ? a : b;
    const second = first === a ? b : a;
    d.lines.forEach((text, i) => {
      const who = i % 2 === 0 ? first : second;
      this.queue.push({ t: i * DIALOG_GAP + 0.01, type: who.type, anchor: who, text });
    });
    this.memo(a).heckleT = this.memo(b).heckleT = IDLE_MIN + d.lines.length * DIALOG_GAP;
    this.memo(a).lineT = this.memo(b).lineT = d.lines.length * DIALOG_GAP;
  }

  private onBossSpawned(e: EnemyHandle): void {
    if (!this.on) return;
    // the minions take notice
    this.crowd(e.position.x, e.position.z, 1e4, 'boss', 0.35, 2);
    if (e.type === 'omega' && !e.echo && e instanceof Bot) this.startDeck(e);
    if (!this.voiced(e)) return;
    if (e.type === 'slush' || e.type === 'sleet') {
      const b = e as Bot;
      // the pair links up as it spawns: start their opening squabble once the intro card has cleared
      const d = pick(TWIN_INTRO);
      if (b.type === 'slush') {
        this.later(INTRO_DELAY, () => {
          const twin = b.partner ?? this.ctx.enemies.bosses.find((o) => o.type === 'sleet' && o.alive);
          if (b.alive && twin instanceof Bot && twin.alive) this.dialog(d, b, twin);
          else this.heckle(b, 'idle');
        });
      }
      return;
    }
    this.heckle(e, 'intro', INTRO_DELAY);
  }

  private onBossPhase(e: EnemyHandle, label: string): void {
    if (!this.on) return;
    if (e === this.omega) this.flipDeck(label.includes('3') ? 'p3' : 'p2');
    if (e.type === 'donald' || e.type === 'omega') return;
    if (this.heckle(e, 'phase', 0.9)) {
      const m = this.memo(e);
      m.cd = 0;
      this.emote(e, m, 'bossRage', true);
    }
  }

  private onBossDefeated(e: EnemyHandle): void {
    if (!this.on) return;
    this.heckle(e, 'death', 0.15);
    if (e === this.omega) {
      this.slides.show(OMEGA_SLIDES.death[0]);
      this.later(2.6, () => this.slides.hide());
    }
    this.crowd(e.position.x, e.position.z, 30, 'allyDown', 0.5, 3, e);
  }

  /* ------------------------------------------------------------------ Ω's deck */

  private startDeck(e: Bot): void {
    this.omega = e;
    this.deck = 'p1';
    this.slideI = 0;
    this.slideT = INTRO_DELAY;
    this.reactT = 0;
  }

  private flipDeck(deck: 'p2' | 'p3'): void {
    this.deck = deck;
    this.slideI = 0;
    this.slideT = 0.6;
    this.reactT = 0;
  }

  private slideTick(dt: number): void {
    if (this.reactT > 0) return;
    this.slideT -= dt;
    if (this.slideT > 0) return;
    this.slideT = SLIDE_GAP;
    const deck = OMEGA_SLIDES[this.deck];
    this.slides.show(deck[this.slideI++ % deck.length]);
  }

  private react(set: 'hit' | 'hurt' | 'gloat'): void {
    if (!this.omega?.alive && set !== 'gloat') return;
    if (this.reactT > -2 && set !== 'gloat') return; // one reaction slide every few seconds
    const s: Slide = pick(OMEGA_SLIDES[set]);
    this.slides.show(s);
    this.reactT = 3.2;
    this.slideT = 0.01;
  }

  /* ------------------------------------------------------------------ events */

  private onEnemyHit(e: EnemyHandle, dmg: number): void {
    if (!this.on || !e.alive) return;
    if (e.isBoss) {
      if (dmg >= e.maxHp * 0.045) {
        if (this.heckle(e, 'hurt')) {
          const twin = (e as Bot).partner;
          if (twin?.alive && Math.random() < 0.35) this.queue.push({ t: 1.5, type: twin.type, anchor: twin, text: pick(TWIN_SNICKER) });
        } else if (Math.random() < 0.3) this.emote(e, this.memo(e), 'bossRage');
        if (e === this.omega) this.react('hurt');
      }
      return;
    }
    const m = this.memo(e);
    if (e.type === 'thief' && this.ctx.fx) {
      // drops some of its stolen snow
      this.ctx.fx.burst(e.position, { color: 0xffffff, count: 10, speed: 4, size: 0.2, gravity: 14, life: 0.9 });
    }
    if (dmg >= e.maxHp * 0.4) {
      if (Math.random() < 0.5) this.emote(e, m, 'bigHurt', true);
    } else if (Math.random() < (this.brawl ? 0.18 : 0.3)) this.emote(e, m, 'hurt');
  }

  private onEnemyKilled(e: EnemyHandle): void {
    if (!this.on) return;
    const t = this.time;
    this.recentKills.push(t);
    while (this.recentKills.length && t - this.recentKills[0] > 1.4) this.recentKills.shift();
    if (e.isBoss) return;
    const top = e.topY ?? e.position.y + 1.5;
    if (e.type === 'rallybot') this.flutters.spawn('hat', e.position.x, top, e.position.z);
    if (e.type === 'thief') this.flutters.spawn('card', e.position.x, top, e.position.z);
    // last words (the bubble stays where it died)
    if (Math.random() < (this.brawl ? 0.25 : 0.16)) this.bubbles.emote(e, pick(EMOTES.wreck), { height: 2 });
    if (this.brawl) return;
    if (this.recentKills.length >= 3) {
      this.recentKills.length = 0;
      this.crowd(e.position.x, e.position.z, 16, 'combo', 0.6, 2, e);
    } else if (e.type === 'slushpile') this.crowd(e.position.x, e.position.z, 5, 'split', 0.45, 2, e);
    else this.crowd(e.position.x, e.position.z, 12, 'allyDown', 0.3, 1, e);
  }

  private onPlowDamaged(amount: number, attacker: EnemyHandle | undefined, cause: 'lava' | undefined): void {
    if (cause === 'lava') this.lastHit = { type: 'lava', name: 'lava', t: this.time };
    else if (attacker) this.lastHit = { type: attacker.type, name: ENEMIES[attacker.type]?.name ?? 'a bot', t: this.time };
    if (!this.on || this.brawl || amount <= 0) return;
    if (attacker?.isBoss) {
      const m = this.memo(attacker);
      if (m.state === 'charge') m.chargeHit = true;
      if (this.heckle(attacker, 'hit')) {
        const twin = (attacker as Bot).partner;
        if (twin?.alive && Math.random() < 0.35) this.queue.push({ t: 1.5, type: twin.type, anchor: twin, text: pick(TWIN_ASSIST) });
        if (attacker.type === 'frostbyte') this.ctx.audio.play('jingle', { volume: 0.55 });
      }
      if (attacker === this.omega) this.react('hit');
    } else if (attacker?.type === 'scrapper' && this.leafletT <= 0 && Math.random() < 0.3) {
      this.leafletT = 14;
      const l = pick(LEAFLETS);
      this.bubbles.leaflet(l.head, l.body, l.small);
      this.ctx.audio.play('click', { volume: 0.6, pitch: 0.6 });
    }
    const p = this.ctx.plow;
    if (!this.lowSaid && !p.dead && p.hp <= p.maxHp * LOW_HP_FRAC) {
      this.lowSaid = true;
      const boss = this.ctx.enemies.bosses.find((b) => this.voiced(b) && b.alive);
      if (boss) this.heckle(boss, 'low');
      this.crowd(p.position.x, p.position.z, 18, 'playerLow', 0.4, 2);
    }
  }

  private onPlowDestroyed(): void {
    if (!this.on || this.brawl || this.gloated) return;
    this.gloated = true;
    let d = 0.9;
    for (const b of this.ctx.enemies.bosses) {
      if (!b.alive || !this.voiced(b)) continue;
      this.heckle(b, 'gloat', d);
      d += 1.6;
      if (b === this.omega) this.react('gloat');
    }
    // the arena celebrates (staggered)
    const p = this.ctx.plow.position;
    const near = this.ctx.enemies.query(p.x, p.z, 40, this.near).filter((e) => !e.isBoss && !e.echo).slice(0, 7);
    near.forEach((e, i) => {
      this.later(0.3 + i * 0.26, () => {
        if (!e.alive) return;
        const m = this.memo(e);
        m.cd = 0;
        this.emote(e, m, 'gloat', true);
      });
    });
  }

  /* ------------------------------------------------------------------ the wreck report */

  /** Results-screen lines for the wreck that just happened (null if nothing hit the plow). Always available, even with
   *  the comedy setting off (it's text on the results screen, not an in-fight gag). */
  wreckReport(): { cause: string; claim: string; tip: string } {
    return wreckReport(this.lastHit?.type ?? null, this.lastHit?.name ?? 'something');
  }

  /** A random Road Crew tip (pause menu). */
  tip(): string {
    return pick(TIPS);
  }
}

/** Pure: the cause-of-death line for whatever landed the last hit (null = unknown), plus a claim and a tip. */
export function wreckReport(type: EnemyType | 'lava' | null, name: string, rnd: () => number = Math.random): { cause: string; claim: string; tip: string } {
  const pool = (type && DEATH_LINES[type]) || DEATH_LINES.any!;
  const at = <T,>(a: readonly T[]) => a[Math.min(a.length - 1, (rnd() * a.length) | 0)];
  const cause = at(pool).replace('{name}', name);
  return { cause, claim: at(CLAIMS), tip: at(TIPS) };
}
