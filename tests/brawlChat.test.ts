import { describe, expect, it } from 'vitest';
import { BrawlChat, CHAT_BURST, CHAT_RATE, CHAT_STALE, fillTemplate, type ChatFighter, type ChatLine } from '../src/brawl/BrawlChat';
import { BRAWL_CHAT, CHAT_PLAYER_ALIAS } from '../src/config/brawlChat';
import type { GameEvents } from '../src/core/events';

/** Small deterministic PRNG (mulberry32) so runs are repeatable. */
function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const roster = (): ChatFighter[] => [
  { name: 'YOU', color: '#ff9b2f', isPlayer: true, alive: true, kills: 0 },
  { name: 'SnowDaddy', color: '#e63946', isPlayer: false, alive: true, kills: 0 },
  { name: '[ICE]IceQueen', color: '#2a9df4', isPlayer: false, alive: true, kills: 0 },
  { name: 'DriftKing', color: '#2ecc71', isPlayer: false, alive: true, kills: 0 },
  { name: 'SlushPuppy', color: '#b45cff', isPlayer: false, alive: true, kills: 0 },
];

const kill = (killer: string, victim: string, over: Partial<GameEvents['brawlKill']> = {}): GameEvents['brawlKill'] => ({
  killer, killerColor: '#fff', victim, victimColor: '#fff', method: 'slam', killerIsPlayer: killer === 'YOU', victimIsPlayer: victim === 'YOU', ...over,
});

/** Run the chat for `secs` at 60 fps, calling `each(t)` every frame before update; returns every line said. */
function run(chat: BrawlChat, r: ChatFighter[], secs: number, each?: (t: number, frame: number) => void, t0 = 0): { t: number; line: ChatLine }[] {
  const out: { t: number; line: ChatLine }[] = [];
  const frames = Math.round(secs * 60);
  for (let f = 1; f <= frames; f++) {
    const t = t0 + f / 60;
    each?.(t, f);
    for (const line of chat.update(t, 300 - t, r)) out.push({ t, line });
  }
  return out;
}

describe('fillTemplate', () => {
  it('fills every known placeholder, repeats included, and leaves unknown ones alone', () => {
    expect(fillTemplate('{killer} ended {victim}\'s streak, clip it', { killer: 'A', victim: 'B' })).toBe('A ended B\'s streak, clip it');
    expect(fillTemplate('{name} has changed their name to {name}2', { name: 'SnowDaddy' })).toBe('SnowDaddy has changed their name to SnowDaddy2');
    expect(fillTemplate('{name} has {streak}', { name: 'X', streak: 5 })).toBe('X has 5');
    expect(fillTemplate('hi {nobody}', {})).toBe('hi {nobody}');
  });

  it('every template in the config uses only the documented placeholders', () => {
    const allowed = new Set(['killer', 'victim', 'name', 'streak', 'player']);
    for (const [pool, lines] of Object.entries(BRAWL_CHAT)) {
      expect(lines.length, pool).toBeGreaterThanOrEqual(5);
      for (const l of lines) for (const m of l.matchAll(/\{(\w+)\}/g)) expect(allowed.has(m[1]), `${pool}: ${l}`).toBe(true);
    }
  });
});

describe('BrawlChat', () => {
  it('greets at match start and the player never speaks', () => {
    const chat = new BrawlChat({ rand: rng(1) });
    const r = roster();
    chat.start(0, r);
    const lines = run(chat, r, 6);
    expect(lines.length).toBeGreaterThanOrEqual(2);
    const greets = new Set<string>(BRAWL_CHAT.greet);
    expect(greets.has(lines[0].line.text)).toBe(true);
    for (const { line } of lines) expect(line.speaker).not.toBe('YOU');
  });

  it('rate-limits a flood of events to about one line per CHAT_RATE seconds', () => {
    const chat = new BrawlChat({ rand: rng(7) });
    const r = roster();
    chat.start(0, r);
    const names = r.filter((f) => !f.isPlayer).map((f) => f.name);
    const secs = 120;
    const lines = run(chat, r, secs, (t, f) => {
      if (f % 3 === 0) {
        const k = names[f % names.length];
        const v = names[(f + 1) % names.length];
        chat.onKill(kill(k, v));
        chat.onKill(kill('YOU', v));
        chat.onStreak({ name: k, color: '#fff', count: 5, label: 'RAMPAGE', mult: 2, isPlayer: false });
      }
      void t;
    });
    expect(lines.length).toBeLessThanOrEqual(secs / CHAT_RATE + CHAT_BURST);
    expect(lines.length).toBeGreaterThan(secs / CHAT_RATE - 6);
    for (let i = 1; i < lines.length; i++) expect(lines[i].t - lines[i - 1].t).toBeGreaterThanOrEqual(0.99);
  });

  it('never says the same line twice in a row', () => {
    for (const seed of [2, 3, 4]) {
      const chat = new BrawlChat({ rand: rng(seed) });
      const r = roster();
      chat.start(0, r);
      const lines = run(chat, r, 400, (_t, f) => {
        if (f % 50 === 0) chat.onKill(kill('SnowDaddy', 'DriftKing'));
        if (f % 170 === 0) chat.onKill(kill('DriftKing', 'YOU'));
      });
      expect(lines.length).toBeGreaterThan(50);
      for (let i = 1; i < lines.length; i++) expect(lines[i].line.text).not.toBe(lines[i - 1].line.text);
    }
  });

  it('drops stale lines instead of saying them late', () => {
    const chat = new BrawlChat({ rand: () => 0 });
    const r = roster();
    chat.start(0, r);
    run(chat, r, 6); // greetings out of the way
    chat.onKill(kill('YOU', 'SnowDaddy'));
    expect(chat.pendingCount()).toBe(1);
    // The next frame comes long after: the kill reaction is stale and goes.
    const late = chat.update(6 + CHAT_STALE + 2, 280, r);
    expect(late.every((l) => !(BRAWL_CHAT.byPlayer as readonly string[]).includes(l.text.replace(CHAT_PLAYER_ALIAS, '{player}')))).toBe(true);
  });

  it('kill reactions come from the right fighter and name the player by alias', () => {
    const chat = new BrawlChat({ rand: () => 0 });
    const r = roster();
    chat.start(0, r);
    run(chat, r, 6);
    chat.onKill(kill('YOU', 'SnowDaddy'));
    const a = run(chat, r, 1, undefined, 6);
    expect(a.length).toBe(1);
    expect(a[0].line.speaker).toBe('SnowDaddy');
    expect(a[0].line.text).not.toContain('{');
    chat.onKill(kill('DriftKing', 'YOU'));
    const b = run(chat, r, 2, undefined, 7);
    expect(b[0].line.speaker).toBe('DriftKing');
    expect(b[0].line.text).not.toContain('YOU');
  });

  it('a shutdown replaces the kill talk for the same wreck and is said by a bystander', () => {
    const chat = new BrawlChat({ rand: () => 0 });
    const r = roster();
    chat.start(0, r);
    run(chat, r, 6);
    chat.onShutdown({ killer: 'SnowDaddy', victim: 'DriftKing', streak: 5, bonus: 0, killerIsPlayer: false });
    chat.onKill(kill('SnowDaddy', 'DriftKing'));
    expect(chat.pendingCount()).toBe(1);
    const out = run(chat, r, 1, undefined, 6);
    expect(out.length).toBe(1);
    expect(['SnowDaddy', 'DriftKing', 'YOU']).not.toContain(out[0].line.speaker);
    expect(out[0].line.text).not.toContain('{');
  });

  it('system gags are speakerless and stop() clears everything', () => {
    const chat = new BrawlChat({ rand: rng(11) });
    const r = roster();
    chat.start(0, r);
    const lines = run(chat, r, 900);
    const sys = lines.filter((l) => l.line.kind === 'system');
    expect(sys.length).toBeGreaterThan(0);
    for (const { line } of sys) {
      expect(line.speaker).toBe('');
      expect(line.text).not.toContain('{');
    }
    chat.onKill(kill('YOU', 'SnowDaddy'));
    chat.stop();
    expect(chat.pendingCount()).toBe(0);
    expect(chat.update(1000, 100, r)).toEqual([]);
  });
});
