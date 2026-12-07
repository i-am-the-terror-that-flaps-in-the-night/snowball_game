import { SPEED_LIMITS } from '../entities/plow/handling';
import { PLOWS, type PlowKind } from '../config/plows';
import './settings.css';
import type { GameContext } from '../core/types';
import { ACTIONS, DEFAULT_KEYS, RESERVED_KEYS, keyLabel, type Action } from '../core/input';
import { applyAudio, applyBindings, applyQuality, qualityLabel, saveSettings, settings, settingsUi, type Quality, type TimeOfDay } from '../core/settings';

function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls?: string, text?: string, parent?: HTMLElement): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  if (parent) parent.appendChild(e);
  return e;
}

export interface SettingsHooks {
  /** Wipe progress (Game refreshes stats). */
  onResetSave(): void;
  /** Save was replaced (reset / import) — refresh anything showing save state (mute buttons, coins). */
  onSaveChanged(): void;
  /** Overlay closed — key bindings may have changed, so on-screen key prompts should re-read them. */
  onClose?(): void;
}

const PAD_HELP = 'Left stick / d-pad drive & steer · RT/LT throttle · A slam · B / RB dash · X whirlwind · Y F-ability (Inferno / Thunderclap / Ground Pound) · START pause · menus: d-pad + A, B = back';

/**
 * Settings overlay (volume, screen shake, graphics quality + bloom, key rebinding, save export/import/reset).
 * Lives on top of whatever screen opened it (main menu or pause) and owns the keyboard while open.
 */
export class SettingsMenu {
  private ctx: GameContext;
  private hooks: SettingsHooks;
  private root: HTMLElement;
  private panel: HTMLElement;
  private keyBtns = new Map<Action, HTMLButtonElement>();
  private qualityBtns = new Map<Quality, HTMLButtonElement>();
  private flashBtns = new Map<boolean, HTMLButtonElement>();
  private bloomBtns = new Map<boolean, HTMLButtonElement>();
  private perfBtns = new Map<boolean, HTMLButtonElement>();
  private ultCamBtns = new Map<boolean, HTMLButtonElement>();
  private comedyBtns = new Map<boolean, HTMLButtonElement>();
  private camFxBtns = new Map<boolean, HTMLButtonElement>();
  private todBtns = new Map<TimeOfDay, HTMLButtonElement>();
  private limitBtns = new Map<number, HTMLButtonElement>();
  private assistBtns = new Map<boolean, HTMLButtonElement>();
  private speedFovBtns = new Map<boolean, HTMLButtonElement>();
  private kitBtns: { k: PlowKind; on: boolean; b: HTMLButtonElement }[] = [];
  private reduceShakeBtns = new Map<boolean, HTMLButtonElement>();
  private sliders: { input: HTMLInputElement; val: HTMLElement; get: () => number }[] = [];
  private padStatus!: HTMLElement;
  private keyMsg!: HTMLElement;
  private saveMsg!: HTMLElement;
  private saveBox!: HTMLTextAreaElement;
  private resetBtn!: HTMLButtonElement;
  private resetArmed = 0;
  private rebinding: Action | null = null;
  private returnFocus: HTMLElement | null = null;
  private padTimer: number | null = null;

  constructor(ctx: GameContext, parent: HTMLElement, hooks: SettingsHooks) {
    this.ctx = ctx;
    this.hooks = hooks;
    this.root = el('div', 'ss-screen ss-center ss-dim ss-settings', undefined, parent);
    this.root.setAttribute('aria-hidden', 'true');
    this.panel = el('div', 'ss-panel ss-glass ss-set-panel ss-icicles', undefined, this.root);
    this.build();
    // Capture phase on window: runs before Input / Game / UI key handlers so the overlay owns the keyboard.
    window.addEventListener('keydown', (e) => this.onKey(e), true);
  }

  get isOpen(): boolean {
    return settingsUi.open;
  }

  open(): void {
    if (settingsUi.open) return;
    settingsUi.open = true;
    this.returnFocus = document.activeElement as HTMLElement | null;
    this.refresh();
    this.saveMsg.textContent = '';
    this.keyMsg.textContent = '';
    this.root.classList.add('show');
    this.root.setAttribute('aria-hidden', 'false');
    this.panel.scrollTop = 0;
    setTimeout(() => this.panel.querySelector<HTMLElement>('[data-primary]')?.focus({ preventScroll: true }), 30);
    this.updatePad();
    this.padTimer = window.setInterval(() => this.updatePad(), 500);
  }

  close(): void {
    if (!settingsUi.open) return;
    settingsUi.open = false;
    this.cancelRebind();
    this.root.classList.remove('show');
    this.root.setAttribute('aria-hidden', 'true');
    if (this.padTimer !== null) window.clearInterval(this.padTimer);
    this.padTimer = null;
    this.ctx.input.clear();
    const f = this.returnFocus;
    if (f && document.contains(f)) f.focus({ preventScroll: true });
    this.hooks.onClose?.();
  }

  /* ------------------------------------------------------------------ build */

  private btn(label: string, cls: string, onClick: () => void, parent: HTMLElement): HTMLButtonElement {
    const b = el('button', `ss-btn ${cls}`, undefined, parent);
    b.type = 'button';
    b.innerHTML = label;
    b.addEventListener('click', () => {
      this.ctx.audio?.play('click');
      onClick();
    });
    return b;
  }

  private section(title: string): HTMLElement {
    const sec = el('section', 'ss-set-sec', undefined, this.panel);
    el('h3', 'ss-h3', title, sec);
    return sec;
  }

  private slider(parent: HTMLElement, label: string, get: () => number, set: (v: number) => void): void {
    const row = el('label', 'ss-set-row', undefined, parent);
    el('span', 'ss-set-label', label, row);
    const input = el('input', 'ss-set-range', undefined, row);
    input.type = 'range';
    input.min = '0';
    input.max = '100';
    input.step = '5';
    const val = el('span', 'ss-set-val', '', row);
    input.addEventListener('input', () => {
      set(Number(input.value) / 100);
      val.textContent = `${input.value}%`;
      saveSettings();
    });
    this.sliders.push({ input, val, get });
  }

  private build(): void {
    const p = this.panel;
    el('h2', 'ss-h2', 'SETTINGS', p);
    el('div', 'ss-sub', 'Saved on this device, separately from your progress.', p);

    const snd = this.section('🔊 Sound');
    const audio = () => applyAudio(this.ctx);
    this.slider(snd, 'Master', () => settings.master, (v) => ((settings.master = v), audio()));
    this.slider(snd, 'Music', () => settings.music, (v) => ((settings.music = v), audio()));
    this.slider(snd, 'Effects', () => settings.sfx, (v) => ((settings.sfx = v), audio()));

    const vid = this.section('🎥 Camera & graphics');
    this.slider(vid, 'Screen shake', () => settings.shake, (v) => (settings.shake = v));
    const rsRow = el('div', 'ss-set-row', undefined, vid);
    el('span', 'ss-set-label', 'Reduce screen shake', rsRow);
    const rsSeg = el('div', 'ss-set-seg', undefined, rsRow);
    for (const [on, label] of [[false, 'OFF'], [true, 'ON · landings, slams, hits']] as [boolean, string][]) {
      this.reduceShakeBtns.set(on, this.btn(label, 'ss-ice ss-small', () => {
        settings.reduceShake = on;
        saveSettings();
        this.refresh();
      }, rsSeg));
    }
    const qRow = el('div', 'ss-set-row', undefined, vid);
    el('span', 'ss-set-label', 'Quality', qRow);
    const seg = el('div', 'ss-set-seg', undefined, qRow);
    for (const [q, label] of [['low', 'LOW · fast'], ['medium', 'MEDIUM'], ['high', 'HIGH · shadows'], ['auto', 'AUTO']] as [Quality, string][]) {
      this.qualityBtns.set(q, this.btn(label, 'ss-ice ss-small', () => {
        settings.quality = q;
        applyQuality(this.ctx);
        saveSettings();
        this.refresh();
      }, seg));
    }
    el('div', 'ss-set-note', 'MEDIUM: smaller shadows, no bloom. LOW also trims particles, lights and the black-hole lens. Weather and crowd changes apply from the next arena. AUTO starts from your GPU and adjusts to your frame rate between arenas.', vid);
    const tRow = el('div', 'ss-set-row', undefined, vid);
    el('span', 'ss-set-label', 'Time of day', tRow);
    const tSeg = el('div', 'ss-set-seg', undefined, tRow);
    for (const [t, label] of [['day', 'DAY'], ['night', 'NIGHT · floodlights'], ['auto', 'AUTO']] as [TimeOfDay, string][]) {
      this.todBtns.set(t, this.btn(label, 'ss-ice ss-small', () => {
        settings.timeOfDay = t;
        saveSettings();
        this.refresh();
      }, tSeg));
    }
    el('div', 'ss-set-note', 'Applies from the next arena. NIGHT: dark skies, floodlights and a packed, glowing crowd. AUTO alternates night and day between arenas. Just looks: gameplay is the same.', vid);
    const bRow = el('div', 'ss-set-row', undefined, vid);
    el('span', 'ss-set-label', 'Bloom', bRow);
    const bSeg = el('div', 'ss-set-seg', undefined, bRow);
    for (const [on, label] of [[false, 'OFF'], [true, 'ON · HIGH only']] as [boolean, string][]) {
      this.bloomBtns.set(on, this.btn(label, 'ss-ice ss-small', () => {
        settings.bloom = on;
        applyQuality(this.ctx);
        saveSettings();
        this.refresh();
      }, bSeg));
    }

    const pRow = el('div', 'ss-set-row', undefined, vid);
    el('span', 'ss-set-label', 'Performance readout', pRow);
    const pSeg = el('div', 'ss-set-seg', undefined, pRow);
    for (const [on, label] of [[false, 'OFF'], [true, 'ON · FPS / draws']] as [boolean, string][]) {
      this.perfBtns.set(on, this.btn(label, 'ss-ice ss-small', () => {
        settings.perfHud = on;
        saveSettings();
        this.refresh();
      }, pSeg));
    }

    const fRow = el('div', 'ss-set-row', undefined, vid);
    el('span', 'ss-set-label', 'Flashes', fRow);
    const fSeg = el('div', 'ss-set-seg', undefined, fRow);
    for (const [on, label] of [[false, 'FULL'], [true, 'REDUCED']] as [boolean, string][]) {
      this.flashBtns.set(on, this.btn(label, 'ss-ice ss-small', () => {
        settings.reduceFlash = on;
        saveSettings();
        this.refresh();
      }, fSeg));
    }

    const uRow = el('div', 'ss-set-row', undefined, vid);
    el('span', 'ss-set-label', 'Ultimate kill-cam', uRow);
    const uSeg = el('div', 'ss-set-seg', undefined, uRow);
    for (const [on, label] of [[false, 'OFF'], [true, 'ON']] as [boolean, string][]) {
      this.ultCamBtns.set(on, this.btn(label, 'ss-ice ss-small', () => {
        settings.ultCam = on;
        saveSettings();
        this.refresh();
      }, uSeg));
    }
    const cRow = el('div', 'ss-set-row', undefined, vid);
    el('span', 'ss-set-label', 'Bot emotes & heckles', cRow);
    const cSeg = el('div', 'ss-set-seg', undefined, cRow);
    for (const [on, label] of [[false, 'OFF'], [true, 'ON']] as [boolean, string][]) {
      this.comedyBtns.set(on, this.btn(label, 'ss-ice ss-small', () => {
        settings.comedy = on;
        saveSettings();
        this.refresh();
      }, cSeg));
    }
    const cfRow = el('div', 'ss-set-row', undefined, vid);
    el('span', 'ss-set-label', 'Camera effects', cfRow);
    const cfSeg = el('div', 'ss-set-seg', undefined, cfRow);
    for (const [on, label] of [[false, 'OFF'], [true, 'ON']] as [boolean, string][]) {
      this.camFxBtns.set(on, this.btn(label, 'ss-ice ss-small', () => {
        settings.cameraFx = on;
        saveSettings();
        this.refresh();
      }, cfSeg));
    }

    const drv = this.section('🏁 Driving');
    el('div', 'ss-set-note', 'Speed limiter caps your cruising speed (acceleration and dashes stay full). Steering assist nudges you very slightly toward a bot or boss just ahead. Both are off in the online Duel.', drv);
    const lRow = el('div', 'ss-set-row', undefined, drv);
    el('span', 'ss-set-label', 'Speed limiter', lRow);
    const lSeg = el('div', 'ss-set-seg', undefined, lRow);
    for (const v of SPEED_LIMITS) {
      this.limitBtns.set(v, this.btn(`${Math.round(v * 100)}%`, 'ss-ice ss-small', () => {
        settings.speedLimit = v;
        saveSettings();
        this.refresh();
      }, lSeg));
    }
    const aRow = el('div', 'ss-set-row', undefined, drv);
    el('span', 'ss-set-label', 'Steering assist', aRow);
    const aSeg = el('div', 'ss-set-seg', undefined, aRow);
    for (const [on, label] of [[false, 'OFF'], [true, 'ON']] as [boolean, string][]) {
      this.assistBtns.set(on, this.btn(label, 'ss-ice ss-small', () => {
        settings.steerAssist = on;
        saveSettings();
        this.refresh();
      }, aSeg));
    }
    const vRow = el('div', 'ss-set-row', undefined, drv);
    el('span', 'ss-set-label', 'Widen view at speed', vRow);
    const vSeg = el('div', 'ss-set-seg', undefined, vRow);
    for (const [on, label] of [[false, 'OFF'], [true, 'ON']] as [boolean, string][]) {
      this.speedFovBtns.set(on, this.btn(label, 'ss-ice ss-small', () => {
        settings.speedFov = on;
        saveSettings();
        this.refresh();
      }, vSeg));
    }

    const kit = this.section('🚜 Main attacks');
    el('div', 'ss-set-note', "SPECIAL = each vehicle's own SPACE / E. SNOWBALL = plow snow, slam with a SPACE tap and whirl with E (F and the ultimate stay). Takes effect on the next run; the Duel always uses SPECIAL.", kit);
    for (const k of ['volt', 'brute', 'isotope', 'arsenal', 'revenant'] as const) {
      const row = el('div', 'ss-set-row', undefined, kit);
      el('span', 'ss-set-label', PLOWS[k].name, row);
      const seg = el('div', 'ss-set-seg', undefined, row);
      for (const [on, label] of [[false, 'SPECIAL'], [true, 'SNOWBALL']] as [boolean, string][]) {
        const b = this.btn(label, 'ss-ice ss-small', () => {
          if (on) settings.snowKit[k] = true;
          else delete settings.snowKit[k];
          saveSettings();
          this.refresh();
        }, seg);
        this.kitBtns.push({ k, on, b });
      }
    }

    const ctl = this.section('🎮 Controls');
    el('div', 'ss-set-note', 'Click a key, then press the new one. Arrow keys, right Shift and Esc keep working as alternates.', ctl);
    const grid = el('div', 'ss-set-keys', undefined, ctl);
    for (const a of ACTIONS) {
      const row = el('div', 'ss-set-keyrow', undefined, grid);
      el('span', 'ss-set-label', a.label, row);
      const b = this.btn('', 'ss-ice ss-small ss-set-key', () => this.startRebind(a.id), row);
      this.keyBtns.set(a.id, b);
    }
    const kRow = el('div', 'ss-set-actions', undefined, ctl);
    this.btn('↺ DEFAULT KEYS', 'ss-ice ss-small', () => {
      settings.keys = {};
      applyBindings(this.ctx);
      saveSettings();
      this.keyMsg.textContent = 'Keys reset to defaults.';
      this.refresh();
    }, kRow);
    this.keyMsg = el('span', 'ss-set-msg', '', kRow);
    this.padStatus = el('div', 'ss-set-pad', '', ctl);
    el('div', 'ss-set-note', PAD_HELP, ctl);

    const sav = this.section('💾 Save data');
    const sRow = el('div', 'ss-set-actions', undefined, sav);
    this.btn('📤 EXPORT', 'ss-ice ss-small', () => this.exportSave(), sRow);
    this.btn('📥 IMPORT', 'ss-ice ss-small', () => this.importSave(), sRow);
    this.resetBtn = this.btn('🗑 RESET PROGRESS', 'ss-ice ss-small ss-danger', () => this.onReset(), sRow);
    this.saveBox = el('textarea', 'ss-set-code', undefined, sav);
    this.saveBox.rows = 3;
    this.saveBox.spellcheck = false;
    this.saveBox.placeholder = 'Export puts your save code here (and on the clipboard). To import, paste a code here and press IMPORT.';
    this.saveMsg = el('div', 'ss-set-msg', '', sav);

    const foot = el('div', 'ss-panel-foot', undefined, p);
    this.btn('✔ DONE', 'ss-primary', () => this.close(), foot).dataset.primary = '1';
  }

  private refresh(): void {
    for (const s of this.sliders) {
      const v = Math.round(s.get() * 100);
      s.input.value = String(v);
      s.val.textContent = `${v}%`;
    }
    for (const [q, b] of this.qualityBtns) b.classList.toggle('ss-set-on', settings.quality === q);
    this.qualityBtns.get('auto')!.textContent = settings.quality === 'auto' ? qualityLabel() : 'AUTO';
    for (const [on, b] of this.flashBtns) b.classList.toggle('ss-set-on', settings.reduceFlash === on);
    for (const [on, b] of this.bloomBtns) b.classList.toggle('ss-set-on', settings.bloom === on);
    for (const [on, b] of this.perfBtns) b.classList.toggle('ss-set-on', settings.perfHud === on);
    for (const [t, b] of this.todBtns) b.classList.toggle('ss-set-on', settings.timeOfDay === t);
    for (const [on, b] of this.ultCamBtns) b.classList.toggle('ss-set-on', settings.ultCam === on);
    for (const [on, b] of this.comedyBtns) b.classList.toggle('ss-set-on', settings.comedy === on);
    for (const [on, b] of this.camFxBtns) b.classList.toggle('ss-set-on', settings.cameraFx === on);
    for (const [v, b] of this.limitBtns) b.classList.toggle('ss-set-on', settings.speedLimit === v);
    for (const [on, b] of this.assistBtns) b.classList.toggle('ss-set-on', settings.steerAssist === on);
    for (const [on, b] of this.speedFovBtns) b.classList.toggle('ss-set-on', settings.speedFov === on);
    for (const { k, on, b } of this.kitBtns) b.classList.toggle('ss-set-on', !!settings.snowKit[k] === on);
    for (const [on, b] of this.reduceShakeBtns) b.classList.toggle('ss-set-on', settings.reduceShake === on);
    for (const a of ACTIONS) {
      const b = this.keyBtns.get(a.id)!;
      const keys = this.ctx.input.keysFor(a.id);
      b.textContent = keys.length ? keys.map(keyLabel).join(' / ') : '—';
      b.classList.toggle('ss-set-custom', !!settings.keys[a.id]);
      b.classList.remove('ss-set-listen');
    }
  }

  private updatePad(): void {
    const pads = navigator.getGamepads ? Array.from(navigator.getGamepads()).filter((g) => g && g.connected) : [];
    this.padStatus.textContent = pads.length
      ? `🎮 Gamepad connected: ${pads[0]!.id.replace(/\s*\(.*$/, '')}`
      : '🎮 No gamepad detected. Plug one in and press any button.';
    this.padStatus.classList.toggle('on', pads.length > 0);
  }

  /* ------------------------------------------------------------------ key rebinding */

  private startRebind(a: Action): void {
    this.cancelRebind();
    this.rebinding = a;
    const b = this.keyBtns.get(a)!;
    b.textContent = 'PRESS A KEY…';
    b.classList.add('ss-set-listen');
    this.keyMsg.textContent = 'Esc cancels.';
  }

  private cancelRebind(): void {
    if (!this.rebinding) return;
    this.rebinding = null;
    this.refresh();
  }

  private bind(a: Action, code: string): void {
    const primaryOf = (x: Action) => settings.keys[x] ?? DEFAULT_KEYS[x][0];
    const old = primaryOf(a);
    // Swap with whichever action held this key, so no action is ever left unbound.
    for (const o of ACTIONS) {
      if (o.id !== a && primaryOf(o.id) === code) {
        settings.keys[o.id] = old;
        this.keyMsg.textContent = `Swapped: ${o.label} is now ${keyLabel(old)}.`;
      }
    }
    settings.keys[a] = code;
    // Drop overrides that equal the default to keep the stored map minimal.
    for (const o of ACTIONS) if (settings.keys[o.id] === DEFAULT_KEYS[o.id][0]) delete settings.keys[o.id];
    applyBindings(this.ctx);
    saveSettings();
    this.rebinding = null;
    this.refresh();
    this.keyBtns.get(a)!.focus({ preventScroll: true });
  }

  /* ------------------------------------------------------------------ save data */

  private exportSave(): void {
    const code = this.ctx.progression.exportSave();
    this.saveBox.value = code;
    this.saveBox.select();
    const done = (ok: boolean) => (this.saveMsg.textContent = ok ? '✔ Save code copied to clipboard.' : 'Save code is in the box: copy it somewhere safe.');
    if (navigator.clipboard?.writeText) navigator.clipboard.writeText(code).then(() => done(true), () => done(false));
    else done(false);
  }

  private importSave(): void {
    const res = this.ctx.progression.importSave(this.saveBox.value);
    if (!res.ok) {
      this.saveMsg.textContent = `✖ ${res.error}`;
      this.ctx.audio?.play('error');
      return;
    }
    this.afterSaveReplaced();
    this.saveMsg.textContent = `✔ Save loaded: ${Math.floor(this.ctx.progression.coins).toLocaleString('en-US')} coins.`;
    this.ctx.audio?.play('buy');
  }

  private onReset(): void {
    const now = performance.now();
    if (now - this.resetArmed < 3000) {
      this.resetArmed = 0;
      this.resetBtn.innerHTML = '🗑 RESET PROGRESS';
      this.resetBtn.classList.remove('armed');
      this.hooks.onResetSave();
      this.afterSaveReplaced();
      this.saveMsg.textContent = 'Progress wiped. Fresh plow, fresh snow.';
      return;
    }
    this.resetArmed = now;
    this.resetBtn.innerHTML = '⚠ CLICK AGAIN TO WIPE';
    this.resetBtn.classList.add('armed');
    this.saveMsg.textContent = 'This deletes coins, upgrades and unlocked arenas. Export first if unsure.';
    setTimeout(() => {
      if (this.resetArmed === now) {
        this.resetArmed = 0;
        this.resetBtn.innerHTML = '🗑 RESET PROGRESS';
        this.resetBtn.classList.remove('armed');
      }
    }, 3000);
  }

  private afterSaveReplaced(): void {
    const { ctx } = this;
    ctx.stats = ctx.progression.computeStats();
    ctx.plow.applyStats(ctx.stats);
    ctx.audio.muted = ctx.progression.data.muted;
    this.hooks.onSaveChanged();
  }

  /* ------------------------------------------------------------------ keyboard */

  private onKey(e: KeyboardEvent): void {
    if (!settingsUi.open) return;
    e.stopImmediatePropagation();
    const code = e.code;
    if (this.rebinding) {
      e.preventDefault();
      if (code === 'Escape') return this.cancelRebind();
      if (!code || RESERVED_KEYS.has(code)) {
        this.keyMsg.textContent = `${keyLabel(code || '?')} is reserved.`;
        return;
      }
      return this.bind(this.rebinding, code);
    }
    if (code === 'Escape') {
      e.preventDefault();
      return this.close();
    }
    const a = document.activeElement as HTMLElement | null;
    if (a instanceof HTMLTextAreaElement) return; // typing / pasting a save code
    if (a instanceof HTMLInputElement && a.type === 'range' && (code === 'ArrowLeft' || code === 'ArrowRight')) {
      e.preventDefault();
      a.value = String(Math.min(100, Math.max(0, Number(a.value) + (code === 'ArrowRight' ? 5 : -5))));
      a.dispatchEvent(new Event('input'));
      return;
    }
    if (code === 'Enter' || code === 'NumpadEnter') {
      if (a instanceof HTMLButtonElement && this.panel.contains(a)) {
        e.preventDefault();
        if (!e.repeat) a.click();
      }
      return;
    }
    const nav: Record<string, number> = { ArrowDown: 1, ArrowRight: 1, ArrowUp: -1, ArrowLeft: -1, Tab: e.shiftKey ? -1 : 1 };
    const dir = nav[code];
    if (!dir) return;
    e.preventDefault();
    const items = Array.from(this.panel.querySelectorAll<HTMLElement>('button, input, textarea')).filter((x) => x.offsetParent !== null);
    if (!items.length) return;
    let i = items.indexOf(a as HTMLElement);
    i = i < 0 ? (dir > 0 ? 0 : items.length - 1) : (i + dir + items.length) % items.length;
    items[i].focus();
    items[i].scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }
}
