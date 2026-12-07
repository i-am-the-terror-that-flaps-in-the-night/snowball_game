import { Terrain } from '../world/Terrain';
import * as THREE from 'three';
import { EventBus } from './events';
import { Input } from './input';
import { Progression, computeStatsFor } from './Progression';
import { AutoSampler, applyAllSettings, commitAutoQuality, renderHooks, reportAutoFrameTime, reportFrameCapMs, setBrawlPerf, settings, settingsUi } from './settings';
import { commitTimeOfDay, forceNight } from './timeOfDay';
import { ARENA, BRAWL_ARENA_HALF, CAMPAIGN_ARENA_HALF, DUEL_ARENA_HALF, setArenaHalfSize } from './types';
import type { BrawlDifficulty, EnemyHandle, GameContext, HudState, RadarState, RunSummary, UIHandlers } from './types';
import { BIOME_ZONE, BRAWL_ZONE, ZONES, pickBrawlZone } from '../config/zones';
import { TUTORIAL_ZONE, pickMenuZone } from './modeZones';
import { ARROW_MAX_BOTS } from '../ui/radarMath';
import { ENEMIES, type EnemyType } from '../config/enemies';
import { PLOWS } from '../config/plows';
import { SnowField } from '../world/SnowField';
import { Environment } from '../world/Environment';
import { Plow } from '../entities/Plow';
import { Combat } from '../entities/Combat';
import { EnemyManager } from '../entities/Enemies';
import { WaveDirector } from '../entities/Waves';
import { BrawlManager } from '../brawl/BrawlManager';
import { BIOME_EVERY, SurvivalManager, fullRepairCost, isMilestone, survivalBestFor, survivalUnlocked } from '../survival/SurvivalManager';
import { Pickups } from '../fx/Pickups';
import { Fx } from '../fx/Fx';
import { CameraRig } from '../fx/CameraRig';
import { Impact } from '../fx/impact';
import { AudioSystem } from '../audio/Audio';
import { UI } from '../ui/UI';
import { Tutorial } from '../ui/Tutorial';
import { FieldTips } from '../ui/fieldTips';
import { ChallengeTracker, hardCleared, hardPower, hardUnlocked, hardZone, recordHardClear } from '../meta/challenges';
import { Achievements } from '../meta/achievements';
import { installShadowProxies } from '../render/shadowProxy';
import { renderFrame } from '../render/post';
import { Warmup, webglBackend } from '../render/warmup';
import { PerfHud } from '../ui/perfHud';
import { donaldProps } from '../entities/enemies/donaldProps';
import { chairmanProps } from '../entities/enemies/chairmanProps';
import { ChairmanDirector } from './chairmanDirector';
import { ComedyDirector } from './comedyDirector';
import { WhiteoutDirector } from './whiteoutDirector';
import { whiteoutGiant } from '../world/protocol/WhiteoutGiant';
import { whiteoutEnding } from '../world/protocol/WhiteoutEnding';
import { whiteoutProps } from '../entities/enemies/whiteoutProps';
import { todaysDaily } from '../meta/daily';
import { equippedLook } from '../meta/cosmetics';
import { emitKillFx } from '../fx/killFx';
import { brawlLootSource, survivalLootChance, type LootDrop } from '../config/loot';
import { ULT_CAM_SECONDS, ULT_CAM_TOAST_DELAY, UltKillCam, ultCamLabel, ultCamWindow } from '../fx/ultCam';
import type { GameEvents, KillSource } from './events';
import { DuelManager, type DuelRole } from '../duel/DuelManager';
import { NO_TARGETS } from '../duel/opponent';
import { DUEL_ZONE, duelZoneFor } from '../config/duel';
import { hostRoom, joinRoom, type HostRoom, type LocalLinkOpts, type Transport, type TransportKind } from '../net/transport';
import { ROOM_CODE_LEN, cleanRoomCode } from '../ui/DuelUI';
import { NavGraph } from '../world/omega/nav';
import { OMEGA_NAV } from '../world/omega/layout';
import { PROTOCOL_NAV, deckWave } from '../world/protocol/layout';
import { ZONE_BEATS } from '../config/lore';
import { PROTOCOL_FINALE, PROTOCOL_INDEX, PROTOCOL_WAVES, PROTOCOL_ZONE, REVEAL_COUNTDOWN, protocolWaveLabel, protocolWaveZone, protocolZone, spendScale, waveBossCount } from '../config/protocol';
import { protocolRecordsRun, protocolSave, protocolSpent, protocolUnlocked, recordProtocolClear, recordProtocolWave, restoreCheckpoint, saveCheckpoint, takeCheckpoint } from '../meta/protocol';
import type { ProtocolCheckpoint } from './Progression';
import type { ZoneDef } from '../config/zones';

type State =
  | 'menu' | 'countdown' | 'playing' | 'shop' | 'paused' | 'wrecked' | 'gameover' | 'victory'
  | 'brawlCountdown' | 'brawl' | 'brawlOver' | 'tutorial' | 'duel';
type Mode = 'campaign' | 'brawl' | 'survival' | 'duel';
/** States where a DOM menu has focus (gamepad drives it via synthetic key events). */
const MENU_STATES = new Set<State>(['menu', 'shop', 'paused', 'gameover', 'victory', 'brawlOver']);

const COUNTDOWN_SECONDS = 3;
const BOSS_COUNTDOWN_SECONDS = 4;
/** Seconds of slow-motion wreck animation before the game-over screen. */
const WRECK_SECONDS = 1.6;
const COMBO_WINDOW = 2.5;
/* The Tutorial's Training Yard (TUTORIAL_ZONE) and the menu backdrop (pickMenuZone) live in ./modeZones. */

/** Boss intro subtitle: one boss -> its title; a pair (SLUSH & SLEET) -> one "NAME — title" line each. */
/** Per-run tallies (reset at every run / match start). */
interface RunTally {
  kills: number;
  coins: number;
  biggestBall: number;
  bestCombo: number;
  bossDefeated: boolean;
  killsBy: Record<KillSource, number>;
  damage: number;
  /** Campaign: HP lost since the boss round's FIGHT! (null until the boss round starts). */
  bossDamage: number | null;
  /** Longest single flight this run (s). */
  airtime: number;
  /** Kills on bots standing in lava (any finishing blow). */
  lavaKills: number;
  /** ctx.time when the run started (ctx.time only advances while the sim runs). */
  start: number;
  /** Gear loot dropped this run. */
  loot: LootDrop[];
}

function bossIntroTitle(types: EnemyType[]): string {
  const uniq = [...new Set(types)].filter((t) => ENEMIES[t].isBoss);
  if (uniq.length <= 1) return uniq.length ? ENEMIES[uniq[0]].title : '';
  return uniq.map((t) => `${ENEMIES[t].name} — ${ENEMIES[t].title}`).join('\n');
}

export class Game {
  readonly ctx: GameContext;
  private renderer: THREE.WebGLRenderer;
  private timer = new THREE.Timer();
  private state: State = 'menu';
  private pausedFrom: State = 'playing';
  private zoneIndex = 0;
  private roundIndex = 0;
  private countdown = 0;
  private lastCountdownInt = -1;
  private wreckT = 0;
  private combo = 0;
  private comboT = 0;
  private run: RunTally = this.newRun();
  /** Current campaign run is the arena's Hard mode; current Survival run is the Daily. */
  private hard = false;
  private daily = false;
  /** Current campaign run is PROTOCOL C (config/protocol.ts): its power-scaled base zone, the checkpoint taken at the
   *  current wave's start (RETRY WAVE n restores it), checkpoint retries used this run, and the kills the run started
   *  with (a retry restores earlier kills, already counted in totalKills). */
  private protocol = false;
  private protocolBase: ZoneDef = PROTOCOL_ZONE;
  /** Coins spent (upgrades + gear) the current PROTOCOL scaling is built from: only ever goes up within a run. */
  private protocolSpend = 0;
  private protocolCk: ProtocolCheckpoint | null = null;
  private protocolUses = 0;
  private protocolNavGraph: NavGraph | null = null;
  /** This PROTOCOL C run writes its records (clear, best time / wave, checkpoint, clear reward): false for a dev start
   *  (__game.startProtocol) without the unlock or past wave 1 without a checkpoint. */
  private protocolRecord = false;
  private protocolKills0 = 0;
  /** Sim time this attempt (a fresh start or a checkpoint retry) began: runFinished's duration, so lifetime play time
   *  never counts the waves before a checkpoint twice (run.start is rewound to keep the run clock going). */
  private protocolAttempt0 = 0;
  /** This PROTOCOL C attempt starts at THE WHITEOUT (a FINALE checkpoint retry / startProtocol(8)): wave 7's round with
   *  THE CHAIRMAN already down. */
  private protocolFinale = false;
  private hud: HudState;
  private mode: Mode = 'campaign';
  /** Ultimate kill-cam trigger (3+ kills from one ultimate -> slow-mo + camera swing). */
  private ultCam = new UltKillCam();
  /** Real seconds until the kill-cam banner shows (it waits a beat so the tally includes the same blast's kills). */
  private ultToastT = 0;
  private ultToastMin = 0;
  private campaignEnemies: EnemyManager;
  private brawlDifficulty: BrawlDifficulty = 'pro';
  /** Venues from the biome pools: a random one per Brawl match, one per Duel room code (config/zones, config/duel). */
  private brawlZone = BRAWL_ZONE;
  private duelZone = DUEL_ZONE;
  /** Main-menu backdrop (and the idle campaign zone): a random campaign biome per launch, arenas 1-5 only. */
  private menuZone = pickMenuZone(Math.random());
  /** Campaign / Survival radar (minimap + lost-bot arrows), filled in place every HUD update. */
  private radar: RadarState = { half: 30, me: { x: 0, y: 0, z: 0, heading: 0 }, blips: [], count: 0, obstacles: [], arrows: false };
  private radarQ: EnemyHandle[] = [];
  private survival: SurvivalManager;
  /** PROTOCOL C: THE CHAIRMAN's commentary from the box, the wave 7 reveal, the defeat hook (core/chairmanDirector.ts). */
  private chairman: ChairmanDirector;
  /** Comedy layer: bot emotes, boss heckles, Ω's slide deck, the lore gags and the wreck report (core/comedyDirector.ts). */
  readonly comedy: ComedyDirector;
  /** PROTOCOL C finale: THE WHITEOUT (core/whiteoutDirector.ts), started by THE CHAIRMAN's wreck. */
  private whiteout: WhiteoutDirector;
  private tutorial: Tutorial;
  /** Just-in-time onboarding tips in real runs (ui/fieldTips.ts). */
  private tips: FieldTips;
  private ui: UI;
  /** Online 1v1 duel (idle outside it). */
  readonly duel: DuelManager;
  private duelRoom: HostRoom | null = null;
  /** Bumped whenever the lobby closes, so a late connect / host result is ignored. */
  private duelAttempt = 0;
  /** ?duel=local -> BroadcastChannel (same browser); otherwise PeerJS. &lag= / &jitter= / &loss= simulate a network. */
  private duelKind: TransportKind = 'peer';
  private duelLink: LocalLinkOpts = {};
  /** Shader warm-up (render/warmup.ts); ?nowarm turns it (and the load-time warm set) off, for measuring. */
  private warmup: Warmup;
  /** Off-scene stand-ins for lazily created meshes (debris batches), compiled with every warm-up. */
  private warmExtras: THREE.Object3D[] = [];
  private warmIdleId = 0;
  /** AUTO quality: frame-time sample of the current arena (settings.ts). */
  private autoSampler = new AutoSampler();
  /** AUTO: the browser's frame cap, sampled once in the menu (never reset). */
  private capSampler = new AutoSampler();
  /** Debug performance readout (Settings › Performance readout, ?debug). */
  private perfHud: PerfHud;

  constructor(container: HTMLElement, uiRoot: HTMLElement) {
    const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    renderer.setSize(window.innerWidth, window.innerHeight);
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFShadowMap;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.0;
    // Shader compile / link errors are checked (a blocking driver query at a program's first use) in dev only.
    renderer.debug.checkShaderErrors = !import.meta.env.PROD;
    container.appendChild(renderer.domElement);
    // Shadow-only proxy casters (render/shadowProxy.ts) need their stand-in visible during the shadow pass only.
    installShadowProxies(renderer);
    this.renderer = renderer;
    this.warmup = new Warmup(webglBackend(renderer));
    this.warmup.enabled = !new URLSearchParams(location.search).has('nowarm');
    this.perfHud = new PerfHud(uiRoot, renderer);

    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(60, window.innerWidth / window.innerHeight, 0.1, 500);
    const progression = new Progression();
    if (new URLSearchParams(location.search).has('debug')) progression.debugGrant();

    // Systems are constructed in order; constructors may only touch the "core" fields below.
    const ctx = {
      renderer,
      scene,
      camera,
      events: new EventBus(),
      input: new Input(),
      progression,
      stats: progression.computeStats(),
      zone: this.menuZone,
      terrain: new Terrain(),
      time: 0,
    } as GameContext;
    this.ctx = ctx;

    ctx.audio = new AudioSystem();
    ctx.audio.muted = progression.data.muted;
    applyAllSettings(ctx);
    ctx.cameraRig = new CameraRig(ctx);
    ctx.impact = new Impact(ctx);
    ctx.fx = new Fx(ctx);
    ctx.world = new Environment(ctx);
    ctx.snow = new SnowField(ctx);
    ctx.plow = new Plow(ctx);
    const combat = new Combat(ctx);
    ctx.combat = combat;
    this.campaignEnemies = new EnemyManager(ctx);
    ctx.enemies = this.campaignEnemies;
    const brawl = new BrawlManager(ctx);
    ctx.brawl = brawl;
    ctx.waves = new WaveDirector(ctx);
    this.survival = new SurvivalManager(ctx);
    this.chairman = new ChairmanDirector(ctx);
    this.comedy = new ComedyDirector(ctx);
    this.whiteout = new WhiteoutDirector(ctx);
    // THE CHAIRMAN's wreck starts THE WHITEOUT (wave 7 stays one round; the finale gets its own checkpoint)
    this.chairman.whiteout = (echoes) => this.whiteout.start(echoes, false);
    this.whiteout.onCheckpoint = () => {
      // (a FINALE retry took its checkpoint as it started: re-taking it here would bank the takeover's time into it)
      if (this.protocol && !this.protocolFinale) this.protocolCheckpoint(PROTOCOL_FINALE);
    };
    ctx.pickups = new Pickups(ctx);
    if (this.warmup.enabled) {
      // Warm set: effects otherwise built on first use (mid-fight) are built now, hidden or off-scene, so every
      // warm-up compiles their shaders: the ARSENAL black hole, THE DONALD's props, enemy and Brawl wreck debris.
      // Built before any scene setup draws gameplay RNG; only three's UUIDs draw Math.random here.
      combat.prewarm();
      donaldProps.prewarm(scene);
      chairmanProps.prewarm(scene);
      // THE WHITEOUT: the giant and its attack props, built hidden in the scene
      whiteoutGiant.prewarm(scene);
      whiteoutProps.prewarm(scene);
      this.whiteout.ball.prewarm(scene);
      whiteoutEnding.prewarm(scene);
      // (+ visible stand-ins of THE WHITEOUT's hidden visuals: a warm-up compiles only what is visible)
      this.warmExtras = [...combat.warmMeshes(), ...this.campaignEnemies.warmSet(), ...brawl.warmSet(), ...whiteoutGiant.warmMeshes(), ...whiteoutProps.warmMeshes(), ...this.whiteout.ball.warmMeshes(), ...whiteoutEnding.warmMeshes(), ...this.comedy.slides.warmMeshes(), ...this.comedy.flutters.warmMeshes()];
    }

    const handlers: UIHandlers = {
      onStartZone: (i, hard) => this.startRun(i, hard),
      onStartBrawl: (d) => this.startBrawl(d),
      onResume: () => this.resume(),
      onQuitToMenu: () => this.toMenu(),
      onStartSurvival: () => this.startSurvival(),
      onStartDaily: () => this.startSurvival(true),
      onStartTutorial: () => this.startTutorial(),
      onRetry: () => (this.mode === 'survival' ? this.startSurvival(this.daily) : this.protocol ? this.startProtocol(1) : this.startRun(this.zoneIndex, this.hard)),
      onStartProtocol: (resume) => {
        if (!protocolUnlocked(progression)) return;
        // the zone select's RESUME is the SAVED checkpoint (an import / reset since the last run may have changed it)
        this.protocolCk = null;
        this.startProtocol(1, !!resume);
      },
      onRetryCheckpoint: () => this.startProtocol(1, true),
      onResetSave: () => {
        progression.resetSave();
        this.refreshStats();
      },
      onToggleMute: () => this.toggleMute(),
      onOpenDuel: () => this.openDuelLobby(),
    };
    ctx.ui = this.ui = new UI(ctx, uiRoot, handlers);
    const qs = new URLSearchParams(location.search);
    if (qs.get('duel') === 'local') this.duelKind = 'local';
    const num = (k: string) => (qs.has(k) ? Math.max(0, Number(qs.get(k)) || 0) : undefined);
    this.duelLink = { lag: num('lag'), jitter: num('jitter'), loss: num('loss') };
    this.duel = new DuelManager(ctx, {
      ui: this.ui.duel,
      exit: (message) => {
        this.toMenu();
        if (message) {
          this.openDuelLobby();
          this.ui.duel.setStatus(message, 'error');
          ctx.audio.play('error');
        }
      },
      openGarage: (wallet, info) => this.ui.showDuelGarage(wallet, info),
      closeGarage: () => this.ui.hideDuelGarage(),
    });
    this.tips = new FieldTips(ctx);
    this.tutorial = new Tutorial(ctx, uiRoot, (next) => (next === 'arena' ? this.startRun(0) : this.toMenu()));
    // Meta progression: both only listen to ctx.events (runFinished etc.).
    new ChallengeTracker(ctx);
    // A PROTOCOL C dev start (protocolRecord false) earns no trophies, like it records no clear / stars.
    new Achievements(ctx, () => this.protocol && !this.protocolRecord);

    this.hud = this.blankHud();
    this.wireEvents();
    // Survival pit stop: purchases apply to the live plow straight away.
    progression.onChange(() => {
      if (this.state === 'shop' && this.mode === 'survival') this.applyLiveStats();
    });

    // Menu backdrop: a random campaign biome (this.menuZone).
    ctx.world.setZone(ctx.zone);
    ctx.snow.reset(ctx.zone);
    ctx.plow.applyStats(ctx.stats);
    ctx.plow.reset();

    window.addEventListener('resize', () => this.onResize());
    // Closing / reloading the tab mid-duel tells the opponent right away.
    window.addEventListener('pagehide', () => this.duel.end());
    // An online duel keeps simulating in a background tab (no animation frames there): best effort, since browsers
    // may throttle timers in hidden tabs. Catch-up is sub-stepped and capped at 1 s per wake-up.
    let bgTimer = 0;
    let bgLast = 0;
    document.addEventListener('visibilitychange', () => {
      clearInterval(bgTimer);
      bgTimer = 0;
      if (!document.hidden || this.state !== 'duel') return;
      bgLast = performance.now();
      bgTimer = window.setInterval(() => {
        if (this.state !== 'duel' || !document.hidden) {
          clearInterval(bgTimer);
          return;
        }
        const now = performance.now();
        let acc = Math.min(1, (now - bgLast) / 1000);
        bgLast = now;
        while (acc > 1e-4) {
          const step = Math.min(0.05, acc);
          this.tick(step);
          acc -= step;
        }
      }, 33);
    });
    const unlock = () => ctx.audio.unlock();
    window.addEventListener('pointerdown', unlock);
    window.addEventListener('keydown', unlock);
    window.addEventListener('keydown', (e) => {
      if (e.code === 'Escape' && this.state === 'tutorial') return this.tutorial.skip();
      if (ctx.input.matches('pause', e.code)) this.togglePause();
      if (e.code === 'KeyM') this.toggleMute();
    });

    // Handy for automated playtesting / debugging in the console.
    (window as unknown as { __game: Game }).__game = this;

    // Quality / Bloom changes rebuild shader programs: warm them again (and the new bloom chain).
    renderHooks.afterQuality = () => this.warmNow();
    this.toMenu();
    // a brand-new player: the QUICK tutorial (drive, plow, slam) straight into arena 1; FieldTips teaches the rest
    if (Tutorial.shouldAutoStart(progression)) this.startTutorial(true);
    this.timer.connect(document);
    renderer.setAnimationLoop((t) => this.frame(t));
  }

  /** Headless probes: stop / restart the render loop (tick() still advances the sim). */
  setLoop(on: boolean): void {
    this.renderer.setAnimationLoop(on ? (t) => this.frame(t) : null);
  }

  /** Hit-stop / slow-mo + impact visuals. Probes can turn the time scale off with `__game.impact.enabled = false`. */
  get impact(): GameContext['impact'] {
    return this.ctx.impact;
  }

  /* ------------------------------------------------------------------ flow */

  /** Switch arena size, enemy manager and venue between the campaign and Brawl mode. */
  private setMode(mode: Mode): void {
    const { ctx } = this;
    if (mode === this.mode) return;
    this.clearArena();
    this.mode = mode;
    setBrawlPerf(ctx, mode === 'brawl');
    setArenaHalfSize(mode === 'brawl' ? BRAWL_ARENA_HALF : mode === 'duel' ? DUEL_ARENA_HALF : CAMPAIGN_ARENA_HALF);
    this.ultCam.reset();
    this.ultToastT = 0;
    ctx.enemies = mode === 'brawl' ? ctx.brawl : mode === 'duel' ? NO_TARGETS : this.campaignEnemies;
    ctx.zone = mode === 'brawl' ? this.brawlZone : mode === 'survival' ? this.survival.zone : mode === 'duel' ? this.duelZone : this.menuZone;
    ctx.fx.clear();
    ctx.world.setZone(ctx.zone);
    ctx.snow.reset(ctx.zone);
  }

  private toMenu(): void {
    this.comedy.end();
    const { ctx } = this;
    if (this.duel.active) this.duel.end();
    this.closeDuelLobby();
    this.ui.setDuelHud(false);
    this.setMode('campaign');
    this.refreshStats();
    this.state = 'menu';
    this.tutorial.stop();
    this.clearArena();
    // Back from the Training Yard or The Omega Works (huge, heavy): re-dress the menu's campaign biome.
    if (ctx.zone === TUTORIAL_ZONE || ctx.zone.index >= 5) {
      setArenaHalfSize(CAMPAIGN_ARENA_HALF);
      setBrawlPerf(ctx, false);
      ctx.enemies.nav = null;
      ctx.zone = this.menuZone;
      ctx.fx.clear();
      ctx.world.setZone(ctx.zone);
      ctx.snow.reset(ctx.zone);
    }
    ctx.plow.reset();
    ctx.ui.setHudVisible(false);
    ctx.ui.showMainMenu();
    ctx.cameraRig.setMode('menu');
    ctx.audio.setEngine(0, 0);
    ctx.audio.setPlowing(0);
    ctx.audio.setMusic(true);
    this.warmIdle();
  }

  /* ------------------------------------------------------------------ shader warm-up (render/warmup.ts) */

  /** Compile everything the current scene (plus the warm set) needs, now: called at the end of every arena build.
   *  compile() runs here, synchronously; Game.frame holds its render back (never tick()) while programs finish. */
  private warmNow(): void {
    this.cancelWarmIdle();
    void this.warmup.warm(this.ctx.scene, this.ctx.camera, this.warmExtras, this.lightStates());
  }

  /** Light-count states the warm-up also compiles. Lit programs depend only on HOW MANY point lights are visible, so
   *  one state per reachable count is enough:
   *  - an Inferno flame shows its light (+1; the player's, and the Duel opponent's);
   *  - a plow's spawn-protection blink hides its body and so its beacon light (-1), only where spawn protection
   *    happens (Brawl and Duel respawns, the Training Yard, arenas that spawn the plow on a set point). */
  private lightStates(): (() => () => void)[] {
    const me = this.ctx.plow as Plow;
    const opp = this.duel.active ? this.duel.opponent : null;
    const oppCombat = this.duel.active ? this.duel.opponentCombat : null;
    const blinks = this.mode === 'brawl' || this.mode === 'duel' || this.state === 'tutorial' || !!this.ctx.zone.spawn;
    const ups: (() => () => void)[] = [() => (this.ctx.combat as Combat).flipFlameLightForWarmup()];
    if (oppCombat) ups.push(() => oppCombat.flipFlameLightForWarmup());
    const downs: (() => () => void)[] = [];
    if (blinks) {
      downs.push(() => me.flipBodyForWarmup());
      if (opp) downs.push(() => opp.flipBodyForWarmup());
    }
    // Every net change from -downs to +ups (0 is the base pass): apply the first k ups or the first k downs.
    const states: (() => () => void)[] = [];
    const combo = (flips: (() => () => void)[]) => () => {
      const undo = flips.map((f) => f());
      return () => {
        for (let i = undo.length - 1; i >= 0; i--) undo[i]();
      };
    };
    for (let k = 1; k <= ups.length; k++) states.push(combo(ups.slice(0, k)));
    for (let k = 1; k <= downs.length; k++) states.push(combo(downs.slice(0, k)));
    return states;
  }

  /** Menu: warm the backdrop when the browser is idle. */
  private warmIdle(): void {
    if (!this.warmup.enabled) return;
    this.cancelWarmIdle();
    const run = (): void => {
      this.warmIdleId = 0;
      if (this.state === 'menu') this.warmNow();
    };
    this.warmIdleId = typeof requestIdleCallback === 'function' ? requestIdleCallback(run, { timeout: 1000 }) : -window.setTimeout(run, 200);
  }

  private cancelWarmIdle(): void {
    const id = this.warmIdleId;
    this.warmIdleId = 0;
    if (id > 0) cancelIdleCallback(id);
    else if (id < 0) clearTimeout(-id);
  }

  /** Every arena start (before the arena is built): apply a pending AUTO quality decision, start a new sample. */
  private arenaStart(): void {
    this.protocol = false;
    this.protocolFinale = false;
    this.chairman.end();
    this.whiteout.end();
    commitAutoQuality(this.ctx);
    commitTimeOfDay();
    this.autoSampler.reset();
  }

  private clearArena(): void {
    const { ctx } = this;
    this.campaignEnemies.clear();
    ctx.brawl.clear();
    ctx.combat.clear();
    ctx.pickups.clear();
    ctx.waves.clear();
    ctx.impact.clear();
    this.whiteout.end();
    this.comedy.clear();
  }

  private newRun(): RunTally {
    // A new run / match never inherits a half-open kill-cam window or a pending banner.
    this.ultCam?.reset();
    this.ultToastT = 0;
    return {
      kills: 0, coins: 0, biggestBall: 0, bestCombo: 0, bossDefeated: false,
      killsBy: { slam: 0, ram: 0, whirl: 0, other: 0, stomp: 0, airSlam: 0, lava: 0 }, damage: 0, bossDamage: null, airtime: 0, lavaKills: 0, start: this.ctx?.time ?? 0, loot: [],
    };
  }

  /** `hard`: the arena's Hard mode (needs hardUnlocked). */
  /** The Omega Works' bot routing graph (built on first visit). */
  private omegaNav: NavGraph | null = null;

  startRun(zoneIndex: number, hard = false): void {
    this.comedy.begin();
    this.tips.resetRun();
    const { ctx } = this;
    if (!ctx.progression.isZoneUnlocked(zoneIndex)) return;
    if (hard && !hardUnlocked(ctx.progression, zoneIndex)) return;
    this.arenaStart();
    this.setMode('campaign');
    this.zoneIndex = zoneIndex;
    this.hard = hard;
    this.roundIndex = 0;
    this.run = this.newRun();
    this.combo = 0;
    ctx.zone = hard ? hardZone(ZONES[zoneIndex], hardPower((id) => ctx.progression.statLevel(id), ctx.progression.data.plow)) : ZONES[zoneIndex];
    this.refreshStats();
    this.clearArena();
    // Arena size before the world / snow are built (The Omega Works is 160 m across).
    setArenaHalfSize(ctx.zone.arenaHalf ?? CAMPAIGN_ARENA_HALF);
    setBrawlPerf(ctx, ctx.zone.theme === 'omega');
    // Level routing for bots (The Omega Works' decks / ramps / bridges); none on the flat arenas.
    ctx.enemies.nav = ctx.zone.theme === 'omega' ? (this.omegaNav ??= new NavGraph(OMEGA_NAV)) : null;
    ctx.fx.clear();
    ctx.world.setZone(ctx.zone);
    ctx.snow.reset(ctx.zone);
    ctx.plow.reset(ctx.zone.spawn);
    ctx.ui.hideOverlays();
    ctx.ui.setHudVisible(true);
    ctx.ui.toast(ctx.zone.name, 'big');
    // Story beat: Road Crew dispatch on the radio (normal mode only; Hard tells PROTOCOL B on the results screen).
    const beat = hard ? undefined : ZONE_BEATS[ctx.zone.id];
    if (beat) ctx.ui.toast(`📻 ${beat.intro}`, 'radio');
    ctx.cameraRig.setMode('follow');
    ctx.cameraRig.snap();
    this.beginCountdown();
    this.warmNow();
  }

  /**
   * PROTOCOL C (config/protocol.ts): the seven-wave boss rush. `resume`: restart from the last wave-start checkpoint
   * (this run's, else the saved one) with its HP / kills / time, counting a checkpoint use. Callable at any `wave`
   * from the console for testing (`__game.startProtocol(5)`); the zone select only opens it once unlocked
   * (meta/protocol.ts protocolUnlocked).
   */
  startProtocol(wave = 1, resume = false): void {
    this.comedy.begin();
    const { ctx } = this;
    const p = ctx.progression;
    const ck = resume ? (this.protocolCk ?? protocolSave(p).checkpoint) : null;
    // wave PROTOCOL_FINALE (8): THE WHITEOUT straight away (wave 7's round, THE CHAIRMAN already down)
    const w = ck ? ck.wave : Math.max(1, Math.min(PROTOCOL_FINALE, Math.round(wave) || 1));
    const round = Math.min(PROTOCOL_WAVES, w);
    this.arenaStart();
    forceNight(); // PROTOCOL C is always at night
    this.setMode('campaign');
    this.protocol = true;
    // a retry from this session's checkpoint keeps the attempt's own rule (a dev run stays a dev run)
    const fromMemory = resume && !!this.protocolCk;
    this.protocolRecord = fromMemory ? this.protocolRecord && protocolUnlocked(p) : protocolRecordsRun(protocolUnlocked(p), w, !!ck);
    this.zoneIndex = PROTOCOL_INDEX;
    this.hard = false;
    this.roundIndex = round - 1;
    this.protocolFinale = w >= PROTOCOL_FINALE;
    this.run = this.newRun();
    this.combo = 0;
    // Enemy HP / damage follow the coins spent on upgrades + gear (config/protocol.ts spendScale).
    this.protocolSpend = protocolSpent(p);
    this.protocolBase = protocolZone(spendScale(this.protocolSpend));
    ctx.zone = protocolWaveZone(this.protocolBase, round);
    this.refreshStats();
    this.clearArena();
    setArenaHalfSize(CAMPAIGN_ARENA_HALF);
    setBrawlPerf(ctx, false);
    this.protocolNav(round);
    ctx.fx.clear();
    ctx.world.setZone(ctx.zone);
    ctx.snow.reset(ctx.zone);
    ctx.plow.reset();
    this.protocolUses = 0;
    this.protocolKills0 = 0;
    this.protocolAttempt0 = ctx.time;
    if (ck) {
      const r = restoreCheckpoint(ck, ctx.plow.maxHp, ctx.time);
      ctx.plow.hp = r.hp;
      this.run.kills = this.protocolKills0 = r.kills;
      this.run.coins = r.coins;
      this.run.start = r.start;
      this.protocolUses = r.uses;
    }
    ctx.ui.hideOverlays();
    ctx.ui.setHudVisible(true);
    ctx.ui.toast(ck ? `PROTOCOL C · RETRY ${protocolWaveLabel(w)}` : 'PROTOCOL C', 'big');
    ctx.cameraRig.setMode('follow');
    ctx.cameraRig.snap();
    this.protocolCheckpoint(w);
    this.beginCountdown();
    this.warmNow();
  }

  /** PROTOCOL C: snapshot the run at this wave's start (memory + save) for RETRY WAVE n (`wave` PROTOCOL_FINALE: THE
   *  WHITEOUT starting, RETRY FINALE). */
  private protocolCheckpoint(wave = this.roundIndex + 1): void {
    const { ctx } = this;
    this.protocolCk = takeCheckpoint({
      wave, hp: ctx.plow.hp, maxHp: ctx.plow.maxHp, time: ctx.time, start: this.run.start,
      kills: this.run.kills, coins: this.run.coins, uses: this.protocolUses,
    });
    if (this.protocolRecord) saveCheckpoint(ctx.progression, this.protocolCk);
  }

  /** PROTOCOL C: bot routing up the gold decks on the waves that have them (world/protocol/layout.ts PROTOCOL_NAV). */
  private protocolNav(wave: number): void {
    this.ctx.enemies.nav = deckWave(wave) ? (this.protocolNavGraph ??= new NavGraph(PROTOCOL_NAV)) : null;
  }

  /** PROTOCOL C between waves: "restructure" the arena for wave `wave` (its floor, decor and snow), the plow back on
   *  its spawn with its HP (Survival's switchBiome precedent). Runs while the shop is up. */
  private protocolRestructure(wave: number): void {
    const { ctx } = this;
    // Re-read the spend each wave (never lower): coins held back or a Focus RESPEC'd before the run and bought back in
    // the wave shop still count from the next wave on.
    const spend = protocolSpent(ctx.progression);
    if (spend > this.protocolSpend) {
      this.protocolSpend = spend;
      this.protocolBase = protocolZone(spendScale(spend));
    }
    ctx.zone = protocolWaveZone(this.protocolBase, wave);
    this.protocolNav(wave);
    ctx.fx.clear();
    ctx.world.setZone(ctx.zone);
    ctx.snow.reset(ctx.zone);
    const hp = ctx.plow.hp;
    ctx.plow.reset();
    ctx.plow.hp = Math.min(ctx.plow.maxHp, hp);
    this.warmNow();
  }

  startBrawl(difficulty: BrawlDifficulty): void {
    this.comedy.begin(true);
    const { ctx } = this;
    this.brawlDifficulty = difficulty;
    this.brawlZone = pickBrawlZone(Math.random());
    this.arenaStart();
    this.setMode('brawl');
    if (ctx.zone !== this.brawlZone) {
      // rematch (already in Brawl mode): re-dress the dome for the new venue
      ctx.zone = this.brawlZone;
      ctx.world.setZone(ctx.zone);
    } else ctx.world.syncTimeOfDay?.();
    this.run = this.newRun();
    this.combo = 0;
    this.refreshStats();
    this.clearArena();
    ctx.fx.clear();
    ctx.snow.reset(ctx.zone);
    ctx.world.resetProps(true, false);
    ctx.brawl.start(difficulty);
    ctx.ui.hideOverlays();
    ctx.ui.setHudVisible(true);
    ctx.ui.toast('SNOWDOME BRAWL', 'big');
    ctx.cameraRig.setMode('follow');
    ctx.cameraRig.snap();
    this.state = 'brawlCountdown';
    this.countdown = COUNTDOWN_SECONDS + 1;
    this.lastCountdownInt = -1;
    ctx.ui.toast('Everyone hunts everyone. Streaks multiply your coins!', 'info');
    this.warmNow();
  }

  /** Guided onboarding in arena 1 with training bots (see Tutorial). Replayable from the main menu. */
  startTutorial(quick = false): void {
    this.comedy.begin();
    const { ctx } = this;
    this.arenaStart();
    this.setMode('campaign');
    this.zoneIndex = 0;
    this.hard = false;
    this.roundIndex = 0;
    this.run = this.newRun();
    this.combo = 0;
    ctx.zone = TUTORIAL_ZONE;
    this.refreshStats();
    // The lessons are about plowing a snowball and slamming it: ARSENAL has neither, so training uses the Classic.
    if (PLOWS[ctx.stats.plowKind].noBall) {
      ctx.stats = computeStatsFor(ctx.progression.effectiveLevels(), 'classic');
      ctx.plow.applyStats(ctx.stats);
    }
    this.clearArena();
    ctx.fx.clear();
    ctx.world.setZone(ctx.zone);
    ctx.snow.reset(ctx.zone);
    ctx.plow.reset();
    ctx.ui.hideOverlays();
    ctx.ui.setHudVisible(true);
    ctx.ui.toast('TRAINING YARD', 'big');
    ctx.cameraRig.setMode('follow');
    ctx.cameraRig.snap();
    ctx.input.clear();
    this.state = 'tutorial';
    this.tutorial.start(quick);
    this.warmNow();
  }

  /** Endless Survival: campaign bots in one arena, scaling waves, a boss every 5 (see SurvivalManager).
   *  `daily`: today's seeded Daily run with its modifier (meta/daily.ts). */
  startSurvival(daily = false): void {
    this.comedy.begin();
    const { ctx } = this;
    if (!survivalUnlocked(ctx.progression)) return;
    this.arenaStart();
    this.setMode('survival');
    this.daily = daily;
    this.roundIndex = 0;
    this.run = this.newRun();
    this.combo = 0;
    this.survival.reset(daily ? todaysDaily() : null);
    ctx.world.syncTimeOfDay?.();
    this.refreshStats();
    this.clearArena();
    ctx.fx.clear();
    ctx.snow.reset(ctx.zone);
    ctx.plow.reset();
    ctx.ui.hideOverlays();
    ctx.ui.setHudVisible(true);
    ctx.ui.toast(this.survival.title, 'big');
    // Garage scaling (SurvivalManager.survivalPowerScale): say so, so tougher bots read as a rule, not a bug.
    const pw = this.survival.power;
    if (pw.hp > 1.001) ctx.ui.toast(`🔧 Big garage: bots +${Math.round((pw.hp - 1) * 100)}% HP, +${Math.round((pw.dmg - 1) * 100)}% damage`, 'info');
    ctx.cameraRig.setMode('follow');
    ctx.cameraRig.snap();
    this.beginCountdown();
    this.warmNow();
  }

  /** Survival wave cleared: bonus + patch-up, then a short breather into the next wave. */
  private survivalWaveCleared(): void {
    const { ctx } = this;
    ctx.pickups.collectAll();
    ctx.combat.clear(true);
    const sv = this.survival;
    const bossWave = sv.isBossWave;
    if (bossWave) this.run.bossDefeated = true;
    const bonus = sv.waveCleared();
    this.run.coins += bonus;
    ctx.audio.play('roundClear');
    ctx.ui.toast(`WAVE ${sv.wave} CLEARED! +${bonus}`, 'good');
    // Milestone (every 10th wave): its coins + repair were paid by waveCleared; its gear roll is guaranteed and
    // replaces the boss-wave roll.
    const ms = sv.milestone;
    if (ms) {
      this.run.coins += ms.coins;
      ctx.ui.toast(`🏆 MILESTONE · WAVE ${ms.wave}! +${ms.coins}${ms.healed >= 1 ? ` · +${Math.round(ms.healed)} HP` : ''}`, 'big');
    }
    const loot = ms
      ? ctx.progression.rollLoot('survivalMilestone')
      : bossWave ? ctx.progression.rollLoot('survivalBoss', Math.random, survivalLootChance(sv.wave)) : null;
    if (loot) this.run.loot.push(loot);
    this.openSurvivalShop(loot);
  }

  /** Between-wave PIT STOP: the sim is frozen (state 'shop') until NEXT WAVE, then the breather countdown runs. */
  private openSurvivalShop(loot: LootDrop | null = null): void {
    const { ctx } = this;
    const sv = this.survival;
    const wave = sv.wave;
    const repairCost = fullRepairCost(wave);
    const mini = sv.miniBossAt(wave + 1);
    // The wave clear may have moved the run to its next biome (SurvivalManager.switchBiome): a new arena.
    this.warmNow();
    this.state = 'shop';
    ctx.audio.setEngine(0, 0);
    ctx.audio.setPlowing(0);
    this.updateHud();
    ctx.ui.showSurvivalShop({
      cleared: wave,
      nextBoss: sv.bossNameFor(wave + 1),
      nextSpecial: sv.specialFor(wave + 1),
      nextModifier: sv.modifierFor(wave + 1),
      nextMilestone: isMilestone(wave + 1),
      nextMiniBoss: mini ? ENEMIES[mini].name : null,
      milestone: sv.milestone,
      repairCost,
      loot,
      canRepair: () => ctx.plow.hp < ctx.plow.maxHp - 0.5,
      onRepair: () => {
        if (ctx.plow.hp >= ctx.plow.maxHp - 0.5 || !ctx.progression.spend(repairCost)) return false;
        ctx.plow.hp = ctx.plow.maxHp;
        this.updateHud();
        return true;
      },
      onContinue: () => {
        if (this.state !== 'shop' || this.mode !== 'survival') return;
        this.applyLiveStats();
        ctx.ui.hideOverlays();
        ctx.input.clear();
        this.beginCountdown();
      },
      onEndRun: () => {
        if (this.state !== 'shop' || this.mode !== 'survival') return;
        ctx.ui.hideOverlays();
        this.survivalOver(true);
      },
    });
  }

  /** Recompute stats mid-run (Survival pit stop): max-HP gains also heal by the delta. */
  private applyLiveStats(): void {
    const { ctx } = this;
    const plow = ctx.plow;
    const oldHp = plow.hp;
    const oldMax = plow.maxHp;
    this.refreshStats();
    plow.hp = Math.min(plow.maxHp, Math.max(0, oldHp + Math.max(0, plow.maxHp - oldMax)));
    this.updateHud();
  }

  /** Run over: wrecked, or `endedEarly` when the player banks it from the pit stop. */
  private survivalOver(endedEarly = false): void {
    const { ctx } = this;
    const sv = this.survival;
    this.state = 'gameover';
    const newBest = sv.finish(this.run.kills);
    this.emitRunFinished({ mode: 'survival', won: false, wave: sv.wave, daily: this.daily });
    ctx.audio.play(endedEarly ? 'roundClear' : 'gameOver');
    ctx.ui.setHudVisible(false);
    ctx.ui.showGameOver({
      ...this.summaryBase(sv.cleared),
      totalRounds: sv.wave,
      firstClear: false,
      clearReward: 0,
      unlockedZoneName: null,
      survival: { wave: sv.wave, best: sv.best, newBest, endedEarly, ...this.plowRecords() },
      loot: this.run.loot,
    });
  }

  /** Survival results: the run plow's record and every plow's best wave (normal runs; the Daily has its own card). */
  private plowRecords(): { plow?: { name: string; icon: string; best: number; newBest: boolean }; plowBests?: { name: string; icon: string; best: number; current: boolean }[] } {
    const rec = this.survival.plowRecord;
    if (!rec) return {};
    const p = this.ctx.progression;
    const def = PLOWS[rec.plow];
    return {
      plow: { name: def.name, icon: def.icon, best: rec.best, newBest: rec.newBest },
      plowBests: Object.values(PLOWS).map((d) => ({ name: d.name, icon: d.icon, best: survivalBestFor(p, d.id), current: d.id === rec.plow })),
    };
  }

  private brawlOver(): void {
    const { ctx } = this;
    const result = ctx.brawl.result;
    this.state = 'brawlOver';
    ctx.audio.setEngine(0, 0);
    ctx.audio.setPlowing(0);
    if (!result) return this.toMenu();
    ctx.progression.recordBrawl(result.placement, result.kills, result.bestStreak);
    const src = brawlLootSource(result.placement);
    const loot = src ? ctx.progression.rollLoot(src) : null;
    this.emitRunFinished({
      mode: 'brawl', won: result.placement === 1, kills: result.kills, placement: result.placement,
      bestStreak: result.bestStreak, brawlDifficulty: this.brawlDifficulty,
    });
    ctx.audio.play(result.placement === 1 ? 'victory' : 'gameOver');
    ctx.ui.setHudVisible(false);
    ctx.ui.showBrawlResults({ ...result, loot });
  }

  private get isBossRound(): boolean {
    return !!this.ctx.zone.rounds[this.roundIndex]?.boss;
  }

  private beginCountdown(): void {
    const { ctx } = this;
    this.state = 'countdown';
    // Destructible props stand back up every round / wave (campaign + Survival only).
    ctx.world.resetProps(this.mode === 'campaign' || this.mode === 'survival', true);
    this.lastCountdownInt = -1;
    if (this.mode === 'survival') {
      const sv = this.survival;
      this.countdown = sv.nextWave();
      const boss = sv.boss;
      const mini = sv.miniBoss;
      const head = isMilestone(sv.wave) ? `🏆 MILESTONE · Wave ${sv.wave}` : `Wave ${sv.wave}`;
      if (boss || mini) {
        // Boss wave and / or milestone: the lineup's bosses (a milestone's mini-boss joins a few seconds in).
        const types = sv.lineupBosses;
        const sub = bossIntroTitle(types);
        const name = boss ? boss.name + (mini ? ` + ${ENEMIES[mini].name}` : '') : ENEMIES[mini!].name;
        ctx.ui.bossIntro(name, types.length > 1 ? `${head}\n${sub}` : `${head} · ${sub}`);
        ctx.audio.play('boss');
      } else {
        const sp = sv.special;
        const mod = sv.modifier;
        if (sp) {
          // A modifier riding a special wave gets a line of its own under the special's blurb.
          ctx.ui.bossIntro(`${sp.icon} ${sp.name}`, `${head} · ${sp.blurb}${mod ? `\n+ ${mod.icon} ${mod.name}: ${mod.blurb}` : ''}`);
          ctx.audio.play('boss');
        } else if (mod) {
          ctx.ui.bossIntro(`${mod.icon} ${mod.name}`, `${head} · ${mod.blurb}`);
          ctx.audio.play('boss');
        } else ctx.ui.toast(`${head} incoming…`, 'info');
      }
    } else if (this.isBossRound && this.protocol) {
      this.countdown = BOSS_COUNTDOWN_SECONDS;
      const w = this.roundIndex + 1;
      const { echoes } = waveBossCount(w);
      const more = echoes ? ` · + ${echoes} ECHO${echoes > 1 ? 'ES' : ''}` : '';
      if (this.protocolFinale) {
        // FINALE retry: straight into THE WHITEOUT (the giant's own card comes as its eye opens)
        this.countdown = BOSS_COUNTDOWN_SECONDS;
        ctx.ui.bossIntro('PROTOCOL C', 'FINALE · THE STORM IS STILL HERE');
        ctx.audio.play('boss');
        return;
      }
      if (w >= PROTOCOL_WAVES) {
        // THE REVEAL: a longer countdown while the boardroom box lights up; THE CHAIRMAN's own card comes as he lands
        this.countdown = REVEAL_COUNTDOWN;
        ctx.ui.bossIntro('PROTOCOL C', `FINAL WAVE · THE BOARD WILL SEE YOU NOW${more}`);
      } else ctx.ui.bossIntro(ctx.zone.bossName, `PROTOCOL C · WAVE ${w}/${PROTOCOL_WAVES}${more}`);
      ctx.audio.play('boss');
      this.chairman.begin(w);
    } else if (this.isBossRound) {
      this.countdown = BOSS_COUNTDOWN_SECONDS;
      ctx.ui.bossIntro(ctx.zone.bossName, bossIntroTitle(ctx.zone.rounds[this.roundIndex].groups.map((g) => g.type)));
      ctx.audio.play('boss');
    } else {
      this.countdown = COUNTDOWN_SECONDS;
      ctx.ui.toast(`Round ${this.roundIndex + 1} — plow up a snowball!`, 'info');
    }
  }

  private startRound(): void {
    const { ctx } = this;
    this.state = 'playing';
    ctx.waves.start(ctx.zone, this.roundIndex);
    if (this.protocol && this.protocolFinale) {
      // FINALE retry: wave 7's round without its spawns; THE WHITEOUT holds the round open until it is beaten
      ctx.waves.cancel?.();
      this.whiteout.start([], true);
    } else if (this.protocol) this.chairman.fight();
    this.ultCam.reset();
    if (this.mode === 'campaign' && this.isBossRound) this.run.bossDamage = 0;
    ctx.events.emit('roundStarted', { round: this.roundIndex + 1, total: ctx.zone.rounds.length, boss: this.isBossRound });
    ctx.audio.play('roundStart');
    const label = this.mode === 'survival' ? `WAVE ${this.survival.wave}` : `ROUND ${this.roundIndex + 1}`;
    ctx.ui.toast(this.isBossRound ? 'FIGHT!' : label, 'big');
  }

  private roundCleared(): void {
    if (this.mode === 'campaign') this.tips.want('garage');
    const { ctx } = this;
    if (this.mode === 'survival') return this.survivalWaveCleared();
    ctx.pickups.collectAll();
    const bonus = Math.round((15 + 10 * this.roundIndex) * ctx.zone.coinMult);
    ctx.progression.addCoins(bonus);
    this.run.coins += bonus;
    ctx.combat.clear(true);
    ctx.audio.play('roundClear');
    if (this.roundIndex >= ctx.zone.rounds.length - 1) {
      this.victory();
      return;
    }
    this.state = 'shop';
    ctx.audio.setEngine(0, 0);
    ctx.audio.setPlowing(0);
    // PROTOCOL C restructures the arena for the next wave while the shop is up.
    if (this.protocol) this.protocolRestructure(this.roundIndex + 2);
    ctx.ui.showShop(this.roundIndex + 2, ctx.zone.rounds.length, () => {
      this.refreshStats();
      ctx.plow.hp = Math.min(ctx.plow.maxHp, ctx.plow.hp + ctx.stats.repairFraction * ctx.plow.maxHp);
      ctx.ui.hideOverlays();
      this.roundIndex++;
      if (this.protocol) this.protocolCheckpoint();
      this.beginCountdown();
    });
  }

  private victory(): void {
    if (this.protocol) return this.protocolVictory();
    const { ctx } = this;
    this.state = 'victory';
    this.run.bossDefeated = true;
    // Hard mode never changes unlocks; it records its own clear (meta/challenges.ts) and pays its own reward.
    const firstClear = ctx.progression.recordRun(this.zoneIndex, ctx.zone.rounds.length, !this.hard, this.run.kills) && !this.hard;
    const firstHard = this.hard && !hardCleared(ctx.progression, this.zoneIndex);
    const reward = this.hard
      ? recordHardClear(ctx.progression, this.zoneIndex)
      : firstClear ? ctx.zone.clearReward : Math.round(ctx.zone.clearReward * 0.4);
    ctx.progression.addCoins(reward);
    this.run.coins += reward;
    const loot = ctx.progression.rollLoot(this.hard ? (firstHard ? 'hard' : 'hardRepeat') : firstClear ? 'bossFirst' : 'boss');
    if (loot) this.run.loot.push(loot);
    const next = ZONES[this.zoneIndex + 1];
    const summary: RunSummary = {
      ...this.summaryBase(ctx.zone.rounds.length),
      firstClear,
      clearReward: reward,
      unlockedZoneName: firstClear && next ? next.name : null,
      loot: this.run.loot,
    };
    this.emitRunFinished({ mode: 'campaign', won: true, zoneIndex: this.zoneIndex, roundsCleared: ctx.zone.rounds.length, hard: this.hard });
    ctx.audio.setEngine(0, 0);
    ctx.audio.setPlowing(0);
    ctx.audio.play('victory');
    ctx.ui.setHudVisible(false);
    ctx.ui.showVictory(summary);
  }

  /** PROTOCOL C cleared: the clear + best time (meta/protocol.ts), its coin reward, Hard-grade loot. */
  private protocolVictory(): void {
    const { ctx } = this;
    this.state = 'victory';
    this.run.bossDefeated = true;
    const time = Math.max(0, ctx.time - this.run.start);
    const p = ctx.progression;
    // A dev start (protocolRecord false) records nothing and pays nothing: the summary only.
    const rec = this.protocolRecord
      ? recordProtocolClear(p, time, this.protocolUses)
      : { firstClear: false, reward: 0, newBest: false, bestTime: protocolSave(p).bestTime };
    this.protocolCk = null;
    p.data.totalKills += Math.max(0, this.run.kills - this.protocolKills0);
    if (rec.reward > 0) {
      p.addCoins(rec.reward);
      this.run.coins += rec.reward;
      const loot = p.rollLoot(rec.firstClear ? 'protocol' : 'protocolRepeat');
      if (loot) this.run.loot.push(loot);
    }
    const summary: RunSummary = {
      ...this.summaryBase(ctx.zone.rounds.length),
      firstClear: rec.firstClear,
      clearReward: rec.reward,
      unlockedZoneName: null,
      loot: this.run.loot,
      protocol: { wave: PROTOCOL_WAVES, time, bestTime: rec.bestTime, newBest: rec.newBest, uses: this.protocolUses, checkpointWave: null },
    };
    this.emitRunFinished({ mode: 'campaign', won: true, protocol: true, devStart: !this.protocolRecord, partial: this.protocolPartial(), roundsCleared: ctx.zone.rounds.length, duration: Math.max(0, ctx.time - this.protocolAttempt0) });
    ctx.audio.setEngine(0, 0);
    ctx.audio.setPlowing(0);
    ctx.audio.play('victory');
    ctx.ui.setHudVisible(false);
    ctx.ui.showVictory(summary);
  }

  /** PROTOCOL C: this attempt did not play every wave from wave 1 (a checkpoint retry or a dev start). */
  private protocolPartial(): boolean {
    return this.protocolUses > 0 || !this.protocolRecord;
  }

  /** PROTOCOL C wrecked: keep the best wave; the results screen offers RETRY WAVE n (the checkpoint). */
  private protocolGameOver(): void {
    const { ctx } = this;
    this.state = 'gameover';
    const p = ctx.progression;
    // a death in THE WHITEOUT counts as reaching the finale (PROTOCOL_FINALE)
    const wave = this.whiteout.active || this.protocolFinale ? PROTOCOL_FINALE : this.roundIndex + 1;
    if (this.protocolRecord) recordProtocolWave(p, wave);
    p.data.totalKills += Math.max(0, this.run.kills - this.protocolKills0);
    this.protocolKills0 = this.run.kills;
    p.commit();
    this.emitRunFinished({ mode: 'campaign', won: false, protocol: true, devStart: !this.protocolRecord, partial: this.protocolPartial(), roundsCleared: this.roundIndex, duration: Math.max(0, ctx.time - this.protocolAttempt0) });
    ctx.audio.play('gameOver');
    ctx.ui.setHudVisible(false);
    const time = Math.max(0, ctx.time - this.run.start);
    ctx.ui.showGameOver({
      ...this.summaryBase(this.roundIndex), firstClear: false, clearReward: 0, unlockedZoneName: null,
      protocol: { wave, time, bestTime: protocolSave(p).bestTime, newBest: false, uses: this.protocolUses, checkpointWave: this.protocolCk?.wave ?? null },
    });
  }

  private wrecked(): void {
    this.state = 'wrecked';
    this.wreckT = WRECK_SECONDS;
    this.ctx.audio.setEngine(0, 0);
    this.ctx.audio.setPlowing(0);
    this.ctx.audio.play('explosion');
    this.ctx.fx.shake(1.2);
    this.ctx.ui.toast('WRECKED!', 'big');
  }

  private gameOver(): void {
    const { ctx } = this;
    if (this.mode === 'survival') return this.survivalOver();
    if (this.protocol) return this.protocolGameOver();
    this.state = 'gameover';
    ctx.progression.recordRun(this.zoneIndex, this.roundIndex, false, this.run.kills);
    this.emitRunFinished({ mode: 'campaign', won: false, zoneIndex: this.zoneIndex, roundsCleared: this.roundIndex, hard: this.hard });
    ctx.audio.play('gameOver');
    ctx.ui.setHudVisible(false);
    ctx.ui.showGameOver({ ...this.summaryBase(this.roundIndex), firstClear: false, clearReward: 0, unlockedZoneName: null });
  }

  /** Emit runFinished with this run's tallies (call after the result is recorded, before the results screen). */
  private emitRunFinished(extra: Partial<GameEvents['runFinished']> & Pick<GameEvents['runFinished'], 'mode' | 'won'>): void {
    const { ctx, run } = this;
    ctx.events.emit('runFinished', {
      plow: ctx.stats.plowKind,
      kills: run.kills,
      killsBy: { ...run.killsBy },
      coins: run.coins,
      bestCombo: run.bestCombo,
      biggestBall: run.biggestBall,
      airtime: run.airtime,
      lavaKills: run.lavaKills,
      duration: Math.max(0, ctx.time - run.start),
      damageTaken: run.damage,
      bossDamage: run.bossDamage ?? undefined,
      ...extra,
    });
  }

  private summaryBase(roundsCleared: number) {
    return {
      hard: this.mode === 'campaign' && this.hard,
      daily: this.mode === 'survival' && this.daily,
      // Hard runs: the results screen has its own 💀 HARD MODE badge, so use the plain arena name.
      zoneName: this.mode === 'campaign' && this.hard ? ZONES[this.zoneIndex].name : this.ctx.zone.name,
      bossName: this.ctx.zone.bossName,
      roundsCleared,
      totalRounds: this.ctx.zone.rounds.length,
      bossDefeated: this.run.bossDefeated,
      coinsEarned: this.run.coins,
      kills: this.run.kills,
      bestCombo: this.run.bestCombo,
      biggestBall: this.run.biggestBall,
      airtime: this.run.airtime,
      wreck: this.ctx.plow.dead ? this.comedy.wreckReport() : undefined,
    };
  }

  private togglePause(): void {
    if (this.state === 'duel') return this.toggleDuelMenu();
    if (this.state === 'playing' || this.state === 'countdown' || this.state === 'brawl' || this.state === 'brawlCountdown' || this.state === 'tutorial') {
      this.pausedFrom = this.state;
      this.state = 'paused';
      this.ctx.audio.setEngine(0, 0);
      this.ctx.audio.setPlowing(0);
      this.ctx.ui.showPause();
    } else if (this.state === 'paused') {
      this.resume();
    }
  }

  private resume(): void {
    if (this.state === 'duel') {
      if (this.duel.menuOpen) this.toggleDuelMenu();
      return;
    }
    if (this.state !== 'paused') return;
    this.state = this.pausedFrom;
    this.ctx.ui.hideOverlays();
    this.ctx.input.clear();
  }

  private toggleMute(): void {
    const a = this.ctx.audio;
    a.muted = !a.muted;
    this.ctx.progression.setMuted(a.muted);
    this.ctx.ui.toast(a.muted ? 'Sound off' : 'Sound on', 'info');
  }

  private refreshStats(): void {
    const { ctx } = this;
    ctx.stats = ctx.progression.computeStats();
    if (this.mode === 'survival') this.survival.adjustStats(ctx.stats);
    ctx.stats.snowKit = !!settings.snowKit[ctx.stats.plowKind];
    ctx.plow.applyStats(ctx.stats);
  }

  /** Kill-cam only in single-player fights (not the Tutorial, not the networked Duel) and when the setting is on. */
  private ultCamAllowed(): boolean {
    return settings.ultCam && this.mode !== 'duel' && (this.state === 'playing' || this.state === 'brawl');
  }

  private wireEvents(): void {
    const { events, ui } = this.ctx;
    events.on('ability', ({ nuke }) => {
      if (nuke && this.ultCamAllowed()) this.ultCam.onUlt(ultCamWindow(this.ctx.stats.plowKind));
    });
    events.on('enemyKilled', ({ enemy, source, inLava }) => {
      // Paint Shop kill effect (player kills only: Brawl emits this just for the player's kills).
      const kill = equippedLook(this.ctx.progression).kill;
      if (kill.style) emitKillFx(this.ctx, kill, enemy.position);
      this.run.kills++;
      this.run.killsBy[source ?? 'other']++;
      if (inLava) this.run.lavaKills++;
      // Final-kill slow-mo: a boss, or the kill that clears a campaign round / Survival wave.
      if (this.mode !== 'brawl' && this.state === 'playing' && (enemy.isBoss || this.ctx.waves.done)) this.ctx.impact.slowMo();
      const shot = this.ultCam.onKill(enemy.position.x, enemy.position.z, enemy.position.y);
      if (shot && this.ultCamAllowed()) {
        this.ctx.impact.slowMo(ULT_CAM_SECONDS);
        this.ctx.cameraRig.cinematic(shot.x, shot.z, ULT_CAM_SECONDS, this.ctx.terrain.active ? shot.y : undefined);
        this.ultToastT = ULT_CAM_TOAST_DELAY;
        this.ultToastMin = shot.kills;
      }
    });
    events.on('plowDamaged', ({ amount }) => {
      this.run.damage += amount;
      if (this.run.bossDamage !== null) this.run.bossDamage += amount;
    });
    events.on('plowLanded', ({ airTime }) => (this.run.airtime = Math.max(this.run.airtime, airTime)));
    events.on('coinCollected', ({ amount }) => (this.run.coins += amount));
    events.on('enemyHit', () => {
      this.combo = this.comboT > 0 ? this.combo + 1 : 1;
      this.comboT = COMBO_WINDOW;
      this.run.bestCombo = Math.max(this.run.bestCombo, this.combo);
    });
    events.on('strike', ({ count }) => {
      // Brawl economy is kills/streaks/shutdowns only (keeps the results breakdown exact).
      // Tutorial pays nothing either.
      if (this.mode === 'brawl' || this.state === 'tutorial') return void ui.toast(`STRIKE! x${count}`, 'info');
      const bonus = Math.round(count * 4 * this.ctx.zone.coinMult);
      this.ctx.progression.addCoins(bonus);
      this.run.coins += bonus;
      ui.toast(`STRIKE! x${count} +${bonus}`, 'big');
    });
    events.on('bossPhase', ({ name, label }) => ui.toast(`${name}: ${label}`, 'bad'));
    events.on('bossDefeated', ({ name }) => ui.toast(`${name} DESTROYED!`, 'big'));
  }

  /* ------------------------------------------------------------------ loop */

  private frame(t: number): void {
    this.timer.update(t);
    const rawDt = this.timer.getDelta();
    const dt = Math.min(rawDt, 0.05);
    // Gamepad: menus get synthetic arrow/Enter/Esc keys; Start toggles pause (not under the settings overlay).
    const input = this.ctx.input;
    input.menuNav = MENU_STATES.has(this.state) || settingsUi.open || this.ui.duel.lobbyOpen || (this.state === 'duel' && this.duelMenuUp());
    input.poll();
    if (input.padPause && !settingsUi.open) this.togglePause();
    this.tick(dt);
    // While a fresh warm-up's programs finish compiling (at most WARM_GATE_MS), keep the last frame on screen instead
    // of blocking on them; the simulation and countdowns above never wait.
    const held = this.warmup.holdRender(performance.now());
    const hud = this.perfHud.on;
    if (hud) this.perfHud.begin();
    if (!held) renderFrame(this.renderer, this.ctx.scene, this.ctx.camera);
    if (hud) this.perfHud.end(rawDt * 1000, performance.now(), !held);
    else this.perfHud.hide();
    // AUTO quality: sample real frame times of live play (after the countdown, never while paused or warming up).
    if (settings.quality === 'auto' && !held && (this.state === 'playing' || this.state === 'brawl') && !document.hidden) {
      const median = this.autoSampler.push(rawDt * 1000);
      if (median !== null) reportAutoFrameTime(median);
    }
    // ...measured against the browser's frame cap, sampled while the menu (a light scene) is up.
    if (settings.quality === 'auto' && !held && this.state === 'menu' && !document.hidden) {
      const cap = this.capSampler.push(rawDt * 1000);
      if (cap !== null) reportFrameCapMs(cap);
    }
  }

  /** Advance the simulation by dt seconds without rendering (also used by headless playtests). */
  tick(dt: number): void {
    if (this.ultToastT > 0 && this.ultCamAllowed() && (this.ultToastT -= dt) <= 0) this.ctx.ui.toast(ultCamLabel(Math.max(this.ultToastMin, this.ultCam.kills)), 'big');
    if (this.state === 'duel') {
      this.tickDuel(dt);
      return;
    }
    if (this.state === 'brawl' || this.state === 'brawlCountdown') {
      this.tickBrawl(dt);
      return;
    }
    const { ctx, state } = this;
    const active = state === 'playing' || state === 'countdown' || state === 'wrecked' || state === 'tutorial';

    // Hit-stop / final-kill slow-mo (fx/impact.ts). Countdowns and the wreck timer below stay on real `dt`.
    const timeScale = active ? ctx.impact.step(dt) : 1;
    if (active) {
      // Slow-motion while the wreck animation plays.
      const simDt = (state === 'wrecked' ? dt * 0.35 : dt) * timeScale;
      ctx.time += simDt;
    ctx.terrain.update(simDt);
      ctx.plow.update(simDt);
      ctx.snow.update(simDt);
      if (state === 'playing') {
        ctx.waves.update(simDt);
        if (this.mode === 'campaign' || this.mode === 'survival') this.tips.update(simDt);
      }
      ctx.enemies.update(simDt);
      ctx.combat.update(simDt);
      ctx.pickups.update(simDt);
      this.comedy.update(simDt);
      if (this.protocol) this.whiteout.update(simDt);
      this.ultCam.update(simDt);

      if (this.comboT > 0) {
        this.comboT -= simDt;
        if (this.comboT <= 0) this.combo = 0;
      }

      if (state === 'tutorial') {
        this.tutorial.update(simDt); // handles its own wrecks; no waves / round flow
      } else if (state === 'wrecked') {
        this.wreckT -= dt;
        if (this.wreckT <= 0) this.gameOver();
      } else if (ctx.plow.dead) {
        this.wrecked();
      } else if (state === 'countdown') {
        this.countdown -= dt;
        const n = Math.ceil(this.countdown);
        if (n !== this.lastCountdownInt && n > 0 && n <= 3) ctx.audio.play('countdown');
        this.lastCountdownInt = n;
        if (this.countdown <= 0) this.startRound();
      } else if (ctx.waves.done && !ctx.impact.holding && !this.whiteout.holding) {
        // The clearing kill's slow-mo plays out before the shop / next wave. PROTOCOL C: THE WHITEOUT holds wave 7
        // open until it is beaten (core/whiteoutDirector.ts).
        this.roundCleared();
      }

      if (this.state === 'playing' || this.state === 'countdown' || this.state === 'tutorial') {
        const speedFrac = Math.min(1, Math.abs(ctx.plow.speed) / ctx.stats.maxSpeed);
        ctx.audio.setEngine(ctx.input.throttle, speedFrac);
      }
      if (this.state !== 'menu') this.updateHud();
    }

    if (this.protocol && active) this.chairman.update(dt);
    ctx.fx.update(dt * timeScale);
    ctx.impact.update(dt);
    ctx.world.update(dt);
    ctx.cameraRig.update(dt);
    if (this.protocol) {
      this.chairman.camera(dt);
      this.whiteout.camera(dt);
    }
    this.comedy.render(dt);
    ctx.input.endFrame();
  }

  private tickBrawl(dt: number): void {
    const { ctx } = this;
    const counting = this.state === 'brawlCountdown';
    // Hit-stop scales the sim; the countdown and the match clock stay on real time.
    const timeScale = ctx.impact.step(dt);
    const simDt = dt * timeScale;
    ctx.time += simDt;
    ctx.terrain.update(simDt);
    ctx.plow.update(simDt);
    ctx.snow.update(simDt);
    ctx.enemies.update(simDt);
    ctx.brawl.tickClock(dt - simDt);
    ctx.combat.update(simDt);
    ctx.pickups.update(simDt);
    this.comedy.update(simDt);
    this.ultCam.update(simDt);
    if (this.comboT > 0) {
      this.comboT -= simDt;
      if (this.comboT <= 0) this.combo = 0;
    }
    if (counting) {
      this.countdown -= dt;
      const n = Math.ceil(this.countdown);
      if (n !== this.lastCountdownInt && n > 0 && n <= 3) ctx.audio.play('countdown');
      this.lastCountdownInt = n;
      if (this.countdown <= 0) {
        this.state = 'brawl';
        ctx.brawl.activate();
        ctx.audio.play('roundStart');
        ctx.ui.toast('BRAWL!', 'big');
      }
    } else if (ctx.brawl.over) {
      this.brawlOver();
    }
    if (this.state === 'brawl' || this.state === 'brawlCountdown') {
      const speedFrac = Math.min(1, Math.abs(ctx.plow.speed) / ctx.stats.maxSpeed);
      ctx.audio.setEngine(ctx.plow.dead ? 0 : ctx.input.throttle, speedFrac);
      this.updateHud();
    }
    ctx.fx.update(simDt);
    ctx.impact.update(dt);
    ctx.world.update(dt);
    ctx.cameraRig.update(dt);
    this.comedy.render(dt);
    ctx.input.endFrame();
  }

  /* ------------------------------------------------------------------ online duel */

  /** Main menu DUEL: the HOST / JOIN lobby. */
  openDuelLobby(): void {
    const ui = this.ui.duel;
    this.duelAttempt++;
    ui.openLobby({
      onHost: () => void this.hostDuel(),
      onJoin: (code) => void this.joinDuel(code),
      onSecret: () => {
        this.ctx.progression.secretGrant(100000);
        this.ctx.audio.play('coin');
        return '💰 Secret code accepted: +100,000 coins!';
      },
      onCancel: () => {
        this.ctx.audio.play('click');
        this.closeDuelLobby();
      },
    });
    if (this.duelKind === 'local') ui.setStatus('LOCAL test mode (?duel=local): both players in this browser.', 'info');
  }

  private closeDuelLobby(): void {
    this.duelAttempt++;
    this.duelRoom?.cancel();
    this.duelRoom = null;
    this.ui.duel.closeLobby();
  }

  /** Open a room and wait for a guest. Resolves with the room code (null on failure). */
  async hostDuel(): Promise<string | null> {
    const ui = this.ui.duel;
    const attempt = this.duelAttempt;
    this.duelRoom?.cancel();
    this.duelRoom = null;
    ui.setStatus(this.duelKind === 'local' ? 'Opening a local room…' : 'Opening a room on the PeerJS server…');
    try {
      const room = await hostRoom(this.duelKind, null, this.duelLink);
      if (attempt !== this.duelAttempt) {
        room.cancel();
        return null;
      }
      this.duelRoom = room;
      ui.showHosting(room.code);
      ui.setStatus(this.duelKind === 'local' ? 'Local room: open this page in another tab with ?duel=local and JOIN.' : 'Room open. Send the code to your friend.', 'ok');
      room.waitForGuest().then(
        (t) => {
          if (attempt === this.duelAttempt) this.beginDuel(t, 'host', room.code);
          else t.close();
        },
        (e: Error & { code?: string }) => {
          if (e.code !== 'cancelled' && attempt === this.duelAttempt) ui.setStatus(e.message, 'error');
        },
      );
      return room.code;
    } catch (e) {
      if (attempt === this.duelAttempt) ui.setStatus((e as Error).message, 'error');
      return null;
    }
  }

  /** Join a room by code. */
  async joinDuel(raw: string): Promise<boolean> {
    const ui = this.ui.duel;
    const code = cleanRoomCode(raw);
    if (code.length !== ROOM_CODE_LEN) {
      ui.setStatus(`Room codes are ${ROOM_CODE_LEN} letters.`, 'error');
      return false;
    }
    const attempt = this.duelAttempt;
    ui.setStatus(`Connecting to ${code}…`);
    try {
      const t = await joinRoom(this.duelKind, code, this.duelLink);
      if (attempt !== this.duelAttempt) {
        t.close();
        return false;
      }
      this.beginDuel(t, 'guest', code);
      return true;
    } catch (e) {
      if (attempt === this.duelAttempt) ui.setStatus((e as Error).message, 'error');
      return false;
    }
  }

  private beginDuel(t: Transport, role: DuelRole, code: string): void {
    this.comedy.end();
    const { ctx } = this;
    this.duelRoom = null;
    this.duelAttempt++;
    this.ui.duel.closeLobby();
    this.tutorial.stop();
    this.duelZone = duelZoneFor(code);
    this.arenaStart();
    this.setMode('duel');
    ctx.world.syncTimeOfDay?.();
    this.run = this.newRun();
    this.combo = 0;
    this.state = 'duel';
    ctx.ui.hideOverlays();
    ctx.ui.setHudVisible(true);
    this.ui.setDuelHud(true);
    ctx.cameraRig.setMode('menu');
    ctx.audio.setMusic(true);
    ctx.input.clear();
    this.duel.begin(t, role, code);
    // Duel arena + the opponent's plow (and its beacon light) are in the scene now.
    this.warmNow();
    // No toast: it would sit on the duel garage strip's READY button. The garage itself says we're connected.
    ctx.audio.play('buy');
  }

  /** A DOM menu has focus in the duel (the gamepad then drives it as arrow keys). */
  private duelMenuUp(): boolean {
    const p = this.duel.phase;
    return this.duel.menuOpen || p === 'lobby' || p === 'garage' || p === 'results';
  }

  /** Pause in a duel: a menu over the RUNNING match (online: nothing freezes). */
  private toggleDuelMenu(): void {
    const d = this.duel;
    if (!d.menuOpen) {
      if (d.phase === 'lobby' || d.phase === 'garage' || d.phase === 'results') return;
      d.menuOpen = true;
      this.ctx.ui.showPause(true);
    } else {
      d.menuOpen = false;
      this.ctx.ui.hideOverlays();
      this.ctx.input.clear();
    }
  }

  private tickDuel(dt: number): void {
    const { ctx } = this;
    // Impact visuals only: an online match never hit-stops.
    ctx.impact.step(dt);
    ctx.time += dt;
    ctx.terrain.update(dt);
    this.duel.update(dt);
    if (this.state === 'duel') {
      const fight = this.duel.phase === 'fight' && !this.duel.menuOpen;
      const speedFrac = Math.min(1, Math.abs(ctx.plow.speed) / Math.max(1, ctx.stats.maxSpeed));
      ctx.audio.setEngine(fight && !ctx.plow.dead ? ctx.input.throttle : 0, speedFrac);
      this.updateHud();
    }
    ctx.fx.update(dt);
    ctx.impact.update(dt);
    ctx.world.update(dt);
    ctx.cameraRig.update(dt);
    ctx.input.endFrame();
  }

  private blankHud(): HudState {
    return {
      zoneName: '', round: 1, totalRounds: 1, bossRound: false, enemiesRemaining: 0, plowHp: 1, plowMaxHp: 1,
      ballRadius: 0, ballMaxRadius: 1, coins: 0, dashReady: 1, whirlReady: -1, flameReady: -1, fAbility: 'fire', shield: -1, snowFraction: 1, bosses: [], combo: 0, countdown: 0, brawl: null,
    };
  }

  private updateHud(): void {
    const { ctx, hud } = this;
    hud.zoneName = ctx.zone.name;
    hud.round = this.roundIndex + 1;
    hud.totalRounds = ctx.zone.rounds.length;
    hud.bossRound = this.isBossRound;
    hud.enemiesRemaining = this.state === 'countdown' ? 0 : ctx.waves.remaining;
    hud.plowHp = ctx.plow.hp;
    hud.plowMaxHp = ctx.plow.maxHp;
    hud.ballRadius = ctx.plow.heldBallRadius;
    hud.ballMaxRadius = ctx.stats.maxBallRadius;
    hud.coins = ctx.progression.coins;
    hud.dashReady = ctx.plow.dashReady;
    hud.whirlReady = ctx.plow.whirlReady;
    hud.abilities = ctx.combat.abilityHud ?? null;
    hud.flameReady = ctx.combat.flameReady;
    hud.fAbility = PLOWS[ctx.stats.plowKind].fAbility;
    hud.shield = ctx.combat.shieldFrac;
    hud.critMass = ctx.combat.critMass;
    hud.chunks = ctx.combat.chunks ?? -1;
    hud.souls = ctx.combat.souls ?? -1;
    hud.streak = ctx.combat.streak ?? -1;
    hud.streakLeft = ctx.combat.streakLeft ?? 0;
    hud.overload = ctx.combat.overloadHeat;
    hud.overloadCost = ctx.combat.overloadCost;
    hud.snowFraction = ctx.snow.totalSnowFraction();
    hud.avalanche = this.protocol ? this.whiteout.ballHud : null;
    hud.roundNote = this.protocol ? this.whiteout.roundNote : '';
    hud.bosses = ctx.enemies.bosses.map((b) => ({
      name: b.snow ? `SNOW ${ENEMIES[b.type].name}` : b.echo ? `ECHO ${ENEMIES[b.type].name}` : ENEMIES[b.type].name,
      title: b.snow ? 'Snow copy' : b.echo ? 'Echo' : b.headline && b.type !== 'chairman' ? `PROTOCOL · ${ENEMIES[b.type].title}` : ENEMIES[b.type].title,
      hp: b.hp, maxHp: b.maxHp, type: b.type, echo: !!b.echo, held: !!b.held,
    }));
    hud.combo = this.combo;
    const counting = this.state === 'countdown' || this.state === 'brawlCountdown';
    hud.countdown = counting ? Math.max(0, this.countdown) : this.state === 'duel' ? this.duel.countdown : 0;
    hud.brawl = this.mode === 'brawl' ? ctx.brawl.hud() : null;
    hud.survival = this.mode === 'survival' ? this.survival.hud() : null;
    if (hud.survival) {
      // Biome rotation: waves left in this arena (1 = last one here) and where the next block is fought. Once a wave
      // is cleared (the pit stop) count from the coming wave: a block's last clear has already re-dressed the world.
      const sv = this.survival;
      const w = Math.max(1, sv.cleared >= sv.wave ? sv.wave + 1 : hud.survival.wave);
      const k = BIOME_EVERY - ((w - 1) % BIOME_EVERY);
      hud.survival.arenaIn = k;
      hud.survival.nextArena = BIOME_ZONE[sv.biomeFor(w + k)]?.name;
    }
    hud.radar = this.fillRadar();
    hud.hideRound = this.state === 'tutorial' || (this.state === 'paused' && this.pausedFrom === 'tutorial');
    if (hud.brawl) {
      hud.zoneName = ctx.zone.name;
      hud.bossRound = false;
      hud.enemiesRemaining = 0;
    }
    if (this.state === 'tutorial') {
      hud.zoneName = 'TRAINING YARD';
      hud.enemiesRemaining = ctx.enemies.aliveCount();
      hud.bossRound = false;
    }
    this.run.biggestBall = Math.max(this.run.biggestBall, hud.ballRadius);
    ctx.ui.updateHud(hud);
  }

  /** Campaign / Survival radar: living bots (pooled blips), the player, obstacles; arrows when 1..3 bots are left. */
  private fillRadar(): RadarState | null {
    const { ctx } = this;
    if (this.mode !== 'campaign' && this.mode !== 'survival') return null;
    const st = this.state === 'paused' ? this.pausedFrom : this.state;
    if (st !== 'playing' && st !== 'countdown' && st !== 'wrecked' && st !== 'shop') return null;
    const r = this.radar;
    const p = ctx.plow.position;
    r.half = ARENA.maxX;
    r.me.x = p.x;
    r.me.y = p.y;
    r.me.z = p.z;
    r.me.heading = ctx.plow.heading;
    r.obstacles = ctx.world.obstacles;
    const list = ctx.enemies.query(0, 0, ARENA.maxX * 4 + 40, this.radarQ);
    let n = 0;
    for (let i = 0; i < list.length; i++) {
      const e = list[i];
      if (!e.alive) continue;
      let b = r.blips[n];
      if (!b) b = r.blips[n] = { x: 0, y: 0, z: 0, boss: false };
      b.x = e.position.x;
      b.y = e.position.y;
      b.z = e.position.z;
      b.boss = e.isBoss;
      n++;
    }
    r.count = n;
    const left = ctx.waves.remaining;
    r.arrows = this.state === 'playing' && n > 0 && left > 0 && left <= ARROW_MAX_BOTS;
    // THE CHAIRMAN's QUARTERLY REPORTS paper storm scrambles the map
    r.scramble = this.protocol ? chairmanProps.scramble : 0;
    return r;
  }

  private onResize(): void {
    const w = window.innerWidth;
    const h = window.innerHeight;
    this.ctx.camera.aspect = w / h;
    this.ctx.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h);
  }
}
