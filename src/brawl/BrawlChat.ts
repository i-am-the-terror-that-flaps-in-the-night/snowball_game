import { BRAWL_CHAT, CHAT_PLAYER_ALIAS, type ChatPool } from '../config/brawlChat';
import type { GameEvents } from '../core/events';

/* Snowdome Brawl fake lobby chat director: turns Brawl events into rival trash talk (lines in config/brawlChat.ts).
 * Purely cosmetic and DOM-free: ui/BrawlHud.ts feeds it the brawl events, the roster and the brawl clock, and draws
 * whatever update() returns. It never touches gameplay and never uses the match's gameplay randomness (it takes its
 * own rand, Math.random by default).
 *
 * Pacing: a token bucket (CHAT_BURST lines, one more every CHAT_RATE s) caps the long-run rate at one line per
 * CHAT_RATE s, with at least CHAT_MIN_GAP s between lines. Events queue a pending line (at most CHAT_QUEUE; when
 * full, a new line only gets in by bumping a lower-priority one); a line that waits more than CHAT_STALE s is
 * dropped. A spoken line can schedule a reply from a second rival CHAT_REPLY_DELAY s later. */

export const CHAT_RATE = 2.5;
export const CHAT_BURST = 2;
export const CHAT_MIN_GAP = 1;
export const CHAT_QUEUE = 4;
export const CHAT_STALE = 3.5;
export const CHAT_REPLY_DELAY = 1.2;
/** Quiet seconds before idle banter (random in this range). */
const IDLE_GAP: [number, number] = [7, 13];
/** Share of idle slots that are grey system gags, and the least seconds between two of them. */
const SYSTEM_CHANCE = 0.18;
const SYSTEM_GAP = 30;
/** Templates remembered (globally) so the same one doesn't come back soon. */
const RECENT = 10;

export interface ChatFighter {
  name: string;
  color: string;
  isPlayer: boolean;
  alive: boolean;
  kills?: number;
}

export interface ChatLine {
  /** 'say' = `speaker: text` in the speaker's colour; 'system' = a grey italic line with no speaker. */
  kind: 'say' | 'system';
  speaker: string;
  color: string;
  text: string;
}

export type ChatVars = Partial<Record<'killer' | 'victim' | 'name' | 'streak' | 'player', string | number>>;

/** Fills `{key}` placeholders; unknown keys are left as written. */
export function fillTemplate(template: string, vars: ChatVars): string {
  return template.replace(/\{(\w+)\}/g, (m, k: string) => {
    const v = vars[k as keyof ChatVars];
    return v === undefined ? m : String(v);
  });
}

interface Pending {
  pool: ChatPool;
  vars: ChatVars;
  /** Who says it: a rival's name, or null = a random rival (not in `avoid`). Ignored for the system pool. */
  speaker: string | null;
  avoid: string[];
  pri: number;
  /** Earliest time it may be said. */
  at: number;
  /** After the line is said: maybe a reply. */
  reply?: { chance: number; pool: ChatPool; speaker: string | null; avoid: string[]; vars?: ChatVars };
}

export class BrawlChat {
  private rand: () => number;
  private pools: Record<ChatPool, readonly string[]>;
  private roster: readonly ChatFighter[] = [];
  private queue: Pending[] = [];
  private now = 0;
  private tokens = CHAT_BURST;
  private lastSpokeAt = -99;
  private lastSpeaker = '';
  private lastText = '';
  private lastSystemAt = -99;
  private idleAt = 0;
  private recent: string[] = [];
  private said30 = false;
  private saidEnd = false;
  private running = false;
  /** The last shutdown's victim and when (its kill event follows in the same frame and is skipped). */
  private shutdownVictim = '';
  private shutdownAt = -99;

  constructor(opts: { rand?: () => number; pools?: Record<ChatPool, readonly string[]> } = {}) {
    this.rand = opts.rand ?? Math.random;
    this.pools = opts.pools ?? BRAWL_CHAT;
  }

  get active(): boolean {
    return this.running;
  }
  pendingCount(): number {
    return this.queue.length;
  }

  /** New match: forget everything, queue a couple of greetings over the countdown. */
  start(now: number, roster: readonly ChatFighter[]): void {
    this.stop();
    this.running = true;
    this.now = now;
    this.roster = roster;
    this.idleAt = now + this.idleGap();
    const greets = 2 + (this.rand() < 0.5 ? 1 : 0);
    const used: string[] = [];
    for (let i = 0; i < greets; i++) {
      const who = this.randomRival(used);
      if (!who) break;
      used.push(who.name);
      this.push({ pool: 'greet', vars: {}, speaker: who.name, avoid: [], pri: 1, at: now + 0.6 + i * 1.4 + this.rand() * 0.6 });
    }
  }

  stop(): void {
    this.running = false;
    this.queue.length = 0;
    this.tokens = CHAT_BURST;
    this.lastSpokeAt = -99;
    this.lastSystemAt = -99;
    this.lastSpeaker = '';
    this.lastText = '';
    this.recent.length = 0;
    this.said30 = false;
    this.saidEnd = false;
    this.shutdownAt = -99;
  }

  /* ------------------------------------------------------------------ events */

  onKill(e: GameEvents['brawlKill']): void {
    if (!this.running) return;
    if (this.shutdownAt === this.now && this.shutdownVictim === e.victim) return;
    const r = this.rand();
    const victimVars: ChatVars = { killer: this.nameOf(e.killer, e.killerIsPlayer), victim: this.nameOf(e.victim, e.victimIsPlayer) };
    if (e.victimIsPlayer) {
      if (e.killer) {
        if (r < 0.85) this.push({ pool: 'wreckedPlayer', vars: victimVars, speaker: e.killer, avoid: [], pri: 3, at: this.now + 0.3, reply: { chance: 0.3, pool: 'playerDown', speaker: null, avoid: [e.killer] } });
      } else if (r < 0.6) {
        this.push({ pool: 'playerSelfWreck', vars: victimVars, speaker: null, avoid: [], pri: 2, at: this.now + 0.4 });
      }
      return;
    }
    if (e.killerIsPlayer) {
      if (r < 0.8) this.push({ pool: 'byPlayer', vars: victimVars, speaker: e.victim, avoid: [], pri: 3, at: this.now + 0.4, reply: { chance: 0.3, pool: 'byPlayerReply', speaker: null, avoid: [e.victim] } });
      return;
    }
    if (!e.killer) {
      if (r < 0.35) this.push({ pool: 'selfWreck', vars: victimVars, speaker: e.victim, avoid: [], pri: 1, at: this.now + 0.4 });
      return;
    }
    // Rival vs rival: only some of them, or the chat would be nothing but kill talk.
    if (r >= 0.45) return;
    if (this.rand() < 0.55) {
      this.push({ pool: 'victim', vars: victimVars, speaker: e.victim, avoid: [], pri: 2, at: this.now + 0.4, reply: { chance: 0.4, pool: 'killer', speaker: e.killer, avoid: [] } });
    } else {
      this.push({ pool: 'killer', vars: victimVars, speaker: e.killer, avoid: [], pri: 2, at: this.now + 0.3, reply: { chance: 0.4, pool: 'victim', speaker: e.victim, avoid: [] } });
    }
  }

  onStreak(e: GameEvents['brawlStreak']): void {
    if (!this.running) return;
    if (this.rand() >= (e.isPlayer ? 0.85 : 0.65)) return;
    const vars: ChatVars = { name: this.nameOf(e.name, e.isPlayer), streak: e.count };
    this.push({
      pool: 'streak', vars, speaker: null, avoid: [e.name], pri: e.isPlayer ? 3 : 2, at: this.now + 0.5,
      reply: e.isPlayer ? undefined : { chance: 0.35, pool: 'streakBrag', speaker: e.name, avoid: [] },
    });
  }

  onShutdown(e: GameEvents['brawlShutdown']): void {
    if (!this.running) return;
    if (this.rand() >= 0.75) return;
    const victimIsPlayer = this.isPlayer(e.victim);
    const vars: ChatVars = { killer: this.nameOf(e.killer, e.killerIsPlayer), victim: this.nameOf(e.victim, victimIsPlayer), streak: e.streak };
    const reply: Pending['reply'] = victimIsPlayer
      ? { chance: 0.35, pool: 'playerDown', speaker: null, avoid: [e.killer] }
      : { chance: 0.35, pool: 'victim', speaker: e.victim, avoid: [], vars: { killer: vars.killer } };
    this.push({ pool: 'shutdown', vars, speaker: null, avoid: [e.killer, e.victim], pri: 4, at: this.now + 0.5, reply });
    // The kill event for the same wreck follows right away (same frame): the shutdown line replaces its kill talk.
    this.shutdownVictim = e.victim;
    this.shutdownAt = this.now;
  }

  /* ------------------------------------------------------------------ per frame */

  /** Advance to `now` (brawl clock, s) and return the lines said this frame (usually none). `timeLeft` drives the
   *  last-30-seconds and end-of-match lines, and so does a fighter one kill short of `killTarget`. */
  update(now: number, timeLeft: number, roster: readonly ChatFighter[], killTarget = Infinity): ChatLine[] {
    const out: ChatLine[] = [];
    if (!this.running) return out;
    const dt = Math.max(0, now - this.now);
    this.now = now;
    this.roster = roster;
    this.tokens = Math.min(CHAT_BURST, this.tokens + dt / CHAT_RATE);

    if (!this.said30 && timeLeft <= 30 && timeLeft > 12) {
      this.said30 = true;
      this.push({ pool: 'last30', vars: {}, speaker: null, avoid: [], pri: 3, at: now });
    }
    let top = 0;
    for (const f of roster) top = Math.max(top, f.kills ?? 0);
    if (!this.saidEnd && ((timeLeft <= 9 && timeLeft > 0) || top >= killTarget - 1)) {
      this.saidEnd = true;
      this.said30 = true;
      this.push({ pool: 'end', vars: {}, speaker: null, avoid: [], pri: 3, at: now, reply: { chance: 0.8, pool: 'end', speaker: null, avoid: [] } });
    }

    // Stale lines go; an idle line fills a long silence.
    const q = this.queue;
    for (let i = q.length - 1; i >= 0; i--) if (now - q[i].at > CHAT_STALE) q.splice(i, 1);
    if (!q.length && now >= this.idleAt && now - this.lastSpokeAt >= IDLE_GAP[0]) {
      const sys = now - this.lastSystemAt >= SYSTEM_GAP && this.rand() < SYSTEM_CHANCE;
      this.push({ pool: sys ? 'system' : 'idle', vars: {}, speaker: null, avoid: [], pri: 0, at: now });
      this.idleAt = now + this.idleGap();
    }

    if (this.tokens < 1 || now - this.lastSpokeAt < CHAT_MIN_GAP) return out;
    let best = -1;
    for (let i = 0; i < q.length; i++) {
      if (q[i].at > now) continue;
      if (best < 0 || q[i].pri > q[best].pri || (q[i].pri === q[best].pri && q[i].at < q[best].at)) best = i;
    }
    if (best < 0) return out;
    const p = q.splice(best, 1)[0];
    const line = this.say(p);
    if (line) {
      out.push(line);
      this.tokens -= 1;
      this.lastSpokeAt = now;
      this.idleAt = Math.max(this.idleAt, now + this.idleGap());
      const rp = p.reply;
      if (rp && this.rand() < rp.chance) {
        const avoid = line.kind === 'say' ? [...rp.avoid, line.speaker] : rp.avoid;
        this.push({ pool: rp.pool, vars: rp.vars ?? p.vars, speaker: rp.speaker, avoid, pri: p.pri, at: now + CHAT_REPLY_DELAY });
      }
    }
    return out;
  }

  /* ------------------------------------------------------------------ internals */

  private push(p: Pending): void {
    const q = this.queue;
    if (q.length >= CHAT_QUEUE) {
      let worst = 0;
      for (let i = 1; i < q.length; i++) if (q[i].pri < q[worst].pri || (q[i].pri === q[worst].pri && q[i].at < q[worst].at)) worst = i;
      if (q[worst].pri >= p.pri) return; // equal priority: keep the older lines (they are nearly due)
      q.splice(worst, 1);
    }
    q.push(p);
  }

  /** Resolve speaker + text for a pending line; null if nobody can say it. */
  private say(p: Pending): ChatLine | null {
    const system = p.pool === 'system';
    let speaker: ChatFighter | null = null;
    if (!system) {
      if (p.speaker) speaker = this.roster.find((f) => f.name === p.speaker && !f.isPlayer) ?? null;
      if (!speaker) speaker = this.randomRival(p.avoid);
      if (!speaker) return null;
    }
    const vars: ChatVars = { player: CHAT_PLAYER_ALIAS, ...p.vars };
    if (vars.name === undefined) {
      const subject = this.randomRival(speaker ? [speaker.name] : []);
      vars.name = subject ? subject.name : CHAT_PLAYER_ALIAS;
    }
    const text = this.pickText(p.pool, vars);
    if (text === null) return null;
    this.lastText = text;
    if (speaker) this.lastSpeaker = speaker.name;
    if (system) this.lastSystemAt = this.now;
    return { kind: system ? 'system' : 'say', speaker: speaker ? speaker.name : '', color: speaker ? speaker.color : '', text };
  }

  /** A template from the pool, avoiding recently used ones and never the last line said. */
  private pickText(pool: ChatPool, vars: ChatVars): string | null {
    const all = this.pools[pool];
    if (!all.length) return null;
    let cands = all.filter((t) => !this.recent.includes(t));
    if (!cands.length) cands = all.slice();
    for (let tries = 0; tries < 6 && cands.length; tries++) {
      const i = Math.floor(this.rand() * cands.length);
      const t = cands[i];
      const text = fillTemplate(t, vars);
      if (text !== this.lastText) {
        this.recent.push(t);
        if (this.recent.length > RECENT) this.recent.shift();
        return text;
      }
      cands.splice(i, 1);
    }
    return null;
  }

  /** A random rival (never the player), preferring ones that are alive and didn't just speak. */
  private randomRival(avoid: readonly string[]): ChatFighter | null {
    const ok = (f: ChatFighter): boolean => !f.isPlayer && !avoid.includes(f.name);
    let list = this.roster.filter((f) => ok(f) && f.alive && f.name !== this.lastSpeaker);
    if (!list.length) list = this.roster.filter((f) => ok(f) && f.name !== this.lastSpeaker);
    if (!list.length) list = this.roster.filter(ok);
    return list.length ? list[Math.floor(this.rand() * list.length)] : null;
  }

  private isPlayer(name: string): boolean {
    return this.roster.some((f) => f.isPlayer && f.name === name);
  }

  private nameOf(name: string, isPlayer: boolean): string {
    return isPlayer ? CHAT_PLAYER_ALIAS : name;
  }

  private idleGap(): number {
    return IDLE_GAP[0] + this.rand() * (IDLE_GAP[1] - IDLE_GAP[0]);
  }
}
