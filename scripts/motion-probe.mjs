// Headless motion & weight probe (docs/motion-pass.md, part 1: plow suspension): node scripts/motion-probe.mjs [outDir]
//   [--only=plows,brawl,duel] [--kinds=classic,volt,...]
// Drives the game through window.__game (?debug, render loop off, manual g.tick(1/60)) and, for every plow, captures
// frame-sequence sheets (one PNG per plow, a row per scenario): accelerating, braking, a hard turn, a landing off the
// dev ramp and taking a hit from the side; BRUTUS gets a track close-up, PHANTOM shows its hover. Each cell is
// labelled with the body pitch / roll / heave at that frame, and the per-scenario peaks are printed as a table (run
// it on an older build for a before / after comparison: it only uses long-standing game APIs). Then the Brawl rivals
// (a hit, a dash, a turn on a Classic / VOLT-9 / BRUTUS rival) and the online Duel opponent (two pages over the local
// transport: the guest's puppet of the host's plow must move its suspension). Checks (new build): the body moves
// clearly in every scenario, never past the caps, the wheels never sink into the ground, and it settles.
// PW_EXE=/opt/pw-browsers/chromium selects the browser binary.
import { createServer } from 'vite';
import { chromium } from 'playwright';
import { mkdirSync, writeFileSync } from 'node:fs';

const args = process.argv.slice(2);
const out = args.find((a) => !a.startsWith('--')) || '/tmp/motion-probe';
const ONLY = (args.find((a) => a.startsWith('--only=')) || '').slice(7).split(',').filter(Boolean);
const KINDS = ((args.find((a) => a.startsWith('--kinds=')) || '').slice(8) || 'classic,volt,brute,isotope,arsenal,revenant').split(',');
const want = (s) => !ONLY.length || ONLY.includes(s);
mkdirSync(out, { recursive: true });
const port = 7400 + Math.floor(Math.random() * 300);
const server = await createServer({ root: process.cwd(), server: { port, strictPort: true, fs: { strict: false } }, logLevel: 'error' });
await server.listen();
const launch = () => chromium.launch({
  ...(process.env.PW_EXE ? { executablePath: process.env.PW_EXE } : {}),
  args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
});
const errors = [];
const fails = [];
const check = (ok, what, detail = '') => {
  if (!ok) fails.push(`${what} ${detail}`);
  console.log(`  ${ok ? 'ok  ' : 'FAIL'} ${what} ${detail}`);
};
const savePng = (name, dataUrl) => {
  writeFileSync(`${out}/${name}.png`, Buffer.from(dataUrl.split(',')[1], 'base64'));
  console.log('  sheet', `${out}/${name}.png`);
};

/* In-page helpers: arena, scripted input, cameras, frame capture into a contact sheet, pose sampling. */
async function setup(page) {
  await page.evaluate(async () => {
    const g = window.__game;
    const c = g.ctx;
    g.setLoop(false);
    window.__dev = await import('/src/world/devTerrain.ts');
    try {
      window.__sus = await import('/src/entities/plow/suspension.ts');
    } catch {
      window.__sus = null; // an older build (before the suspension)
    }
    window.__in = { t: 0, s: 0, press: new Set() };
    const deg = (r) => (r * 180) / Math.PI;
    const W = 400;
    const H = 225;
    const M = {
      deg,
      arena(zi) {
        g.startRun(zi);
        c.ui.hideOverlays();
        g.beginCountdown();
        g.countdown = 1e9;
        g.impact.enabled = false;
        c.enemies.clear();
        c.waves.clear();
        const inp = c.input;
        Object.defineProperty(inp, 'throttle', { get: () => window.__in.t, configurable: true });
        Object.defineProperty(inp, 'steer', { get: () => window.__in.s, configurable: true });
        if (!inp.__wrapped) {
          const orig = inp.wasPressed.bind(inp);
          inp.wasPressed = (k) => window.__in.press.has(k) || orig(k);
          inp.__wrapped = true;
        }
        for (const el of document.body.children) if (!el.contains(g.renderer.domElement)) el.style.visibility = 'hidden';
      },
      load(def) { c.terrain.load(def ?? {}); c.snow.reset(c.zone); c.world.resetProps(false, false); M.bare(); },
      /** Clear the snow (the hull and its wheels show; no held ball builds up). */
      bare() { for (let i = 0; i < 4; i++) c.snow.collectDisc(0, 0, 400, 1); c.plow.heldVolume = 0; },
      kind(k) {
        c.stats.plowKind = k;
        c.stats.maxHp = 1e5;
        c.plow.applyStats(c.stats);
      },
      place(x, z, heading, speed = 0) {
        const p = c.plow;
        p.reset();
        p.heading = heading;
        p.position.x = x;
        p.position.z = z;
        p.speed = speed;
        p.hp = p.maxHp;
        p.spawnProt = 0;
        c.cameraRig.snap();
      },
      tick(n = 1) { for (let i = 0; i < n; i++) g.tick(1 / 60); },
      /** Pose of a plow-like (body group, object group, heading). */
      pose(body) { return { p: body.rotation.x, r: body.rotation.z, h: body.position.y }; },
      /** The plow's body pose (PHANTOM: heave over its hover). */
      plowPose() {
        const q = M.pose(c.plow.body);
        const S = window.__sus;
        if (S && c.plow.sus) q.h -= c.plow.sus.hoverY(S.suspensionTune(c.plow.kind));
        return q;
      },
      /** Lowest wheel / ring / track bottom relative to the plow's feet (m; negative = into the ground). */
      wheelClear() {
        const p = c.plow;
        p.object.updateMatrixWorld(true);
        const feet = p.position.y;
        let lo = Infinity;
        const kind = p.kind;
        const R = 0.48;
        if (kind === 'classic' || kind === 'volt' || kind === 'isotope') {
          const im = p.wheelMeshes[0];
          const m = new im.matrixWorld.constructor();
          const v = p.position.clone();
          for (let i = 0; i < 4; i++) {
            im.getMatrixAt(i, m);
            v.set(0, 0, 0).applyMatrix4(m).applyMatrix4(im.matrixWorld);
            lo = Math.min(lo, v.y - R - feet);
          }
        } else if (kind === 'brute' && p.tracks) {
          const v = p.position.clone();
          for (const [x, z] of [[-1.18, 1.5], [1.18, 1.5], [-1.18, -1.3], [1.18, -1.3]]) {
            v.set(x, 0, z).applyMatrix4(p.tracks.matrixWorld);
            lo = Math.min(lo, v.y - feet);
          }
        }
        return lo;
      },
      /** A camera beside (side) / behind (rear) / low by the tracks (track) of a target {x, y, z, heading}. */
      view(cam, t, mode) {
        const s = Math.sin(t.heading);
        const co = Math.cos(t.heading);
        if (mode === 'side') {
          // Left side (+X local = (cos h, -sin h)), slightly ahead, a little above the hull.
          cam.position.set(t.x + co * 9 + s * 0.6, t.y + 1.3, t.z - s * 9 + co * 0.6);
          cam.lookAt(t.x + s * 0.4, t.y + 0.9, t.z + co * 0.4);
        } else if (mode === 'track') {
          cam.position.set(t.x + co * 4.6 + s * 1.2, t.y + 0.55, t.z - s * 4.6 + co * 1.2);
          cam.lookAt(t.x, t.y + 0.55, t.z);
        } else {
          cam.position.set(t.x - s * 9.5, t.y + 2.3, t.z - co * 9.5);
          cam.lookAt(t.x, t.y + 1.0, t.z);
        }
        cam.updateMatrixWorld();
      },
      sheet: null,
      startSheet(cols, rows, title) {
        const cv = document.createElement('canvas');
        cv.width = cols * W;
        cv.height = rows * H + 28;
        const x = cv.getContext('2d');
        x.fillStyle = '#111';
        x.fillRect(0, 0, cv.width, cv.height);
        x.fillStyle = '#fff';
        x.font = 'bold 18px sans-serif';
        x.fillText(title, 8, 20);
        M.sheet = { cv, x };
      },
      /** Render the target with a camera mode into cell (col, row), labelled. */
      cell(col, row, t, mode, label, fov = 32) {
        const cam = c.camera.clone();
        cam.fov = fov;
        cam.aspect = W / H;
        cam.updateProjectionMatrix();
        M.view(cam, t, mode);
        g.renderer.render(c.scene, cam);
        const { x } = M.sheet;
        const y0 = 28 + row * H;
        x.drawImage(g.renderer.domElement, col * W, y0, W, H);
        x.fillStyle = 'rgba(0,0,0,0.55)';
        x.fillRect(col * W, y0, W, 20);
        x.fillStyle = '#fff';
        x.font = '13px monospace';
        x.fillText(label, col * W + 4, y0 + 14);
        x.strokeStyle = '#333';
        x.strokeRect(col * W, y0, W, H);
      },
      endSheet() { const d = M.sheet.cv.toDataURL('image/png'); M.sheet = null; return d; },
      target() { const p = c.plow; return { x: p.position.x, y: p.position.y, z: p.position.z, heading: p.heading }; },
    };
    window.__M = M;
  });
}

/* ================================================================== plows */
const peaks = {};
if (want('plows')) {
  const browser = await launch();
  const page = await browser.newPage({ viewport: { width: 960, height: 540 } });
  page.on('pageerror', (e) => errors.push(`[pageerror] ${e.message}`));
  page.on('console', (m) => { if (m.type() === 'error' && !m.text().includes('GPU stall')) errors.push(`[console] ${m.text()}`); });
  await page.goto(`http://localhost:${port}/?debug`, { waitUntil: 'load' });
  await page.waitForFunction(() => !!window.__game, null, { timeout: 30000 });
  await setup(page);
  await page.evaluate(() => window.__M.arena(0));
  for (const kind of KINDS) {
    console.log(`\n== ${kind}`);
    const res = await page.evaluate((kind) => {
      const M = window.__M;
      const g = window.__game;
      const c = g.ctx;
      const p = c.plow;
      const I = window.__in;
      const fmt = (q) => `p${M.deg(q.p).toFixed(1)} r${M.deg(q.r).toFixed(1)} h${(q.h * 100).toFixed(0)}cm`;
      const rows = 5 + (kind === 'brute' ? 1 : 0);
      M.startSheet(4, rows, `${kind.toUpperCase()}  rows: accelerate (side) | brake (side) | hard left turn (rear) | ramp landing (side) | hit from the left (rear)${kind === 'brute' ? ' | track close-up' : ''}`);
      const stats = {};
      const track = (name) => (stats[name] = { minP: 0, maxP: 0, maxR: 0, minH: 0, maxH: 0, minClear: Infinity, settle: 0 });
      const sample = (st) => {
        const q = M.plowPose();
        st.minP = Math.min(st.minP, q.p);
        st.maxP = Math.max(st.maxP, q.p);
        st.maxR = Math.max(st.maxR, Math.abs(q.r));
        st.minH = Math.min(st.minH, q.h);
        st.maxH = Math.max(st.maxH, q.h);
        st.minClear = Math.min(st.minClear, M.wheelClear());
        return q;
      };
      /** Run `frames` ticks with input (t, s), sampling; capture cells at the given frame indices. */
      const run = (st, frames, t, s, shots, row, mode, tag) => {
        I.t = t;
        I.s = s;
        let col = 0;
        for (let f = 0; f <= frames; f++) {
          if (f > 0) M.tick(1);
          const q = sample(st);
          if (shots.includes(f)) M.cell(col++, row, M.target(), mode, `${tag} +${(f / 60).toFixed(2)}s ${fmt(q)}`);
        }
        I.t = I.s = 0;
      };
      M.kind(kind);
      M.load({});
      // 1. Accelerate from rest (side view).
      M.place(0, 10, Math.PI / 2);
      M.tick(30);
      run(track('accel'), 36, 1, 0, [0, 8, 16, 36], 0, 'side', 'gas');
      // 2. Brake from full speed (side view).
      M.place(-30, 10, Math.PI / 2, c.stats.maxSpeed);
      I.t = 1;
      M.tick(45);
      run(track('brake'), 40, -1, 0, [0, 8, 16, 40], 1, 'side', 'brake');
      // settle: coast to rest, then how long until the body is still
      I.t = 0;
      M.tick(60);
      // 3. Hard left turn at speed (rear view).
      M.place(-30, -10, Math.PI / 2, c.stats.maxSpeed);
      I.t = 1;
      M.tick(45);
      run(track('turn'), 42, 1, 1, [0, 14, 26, 42], 2, 'rear', 'turn');
      // 4. Ramp landing (side view): drive the dev ramp, cells around the touchdown.
      M.load(window.__dev.DEV_TERRAIN);
      const r = window.__dev.DEV_FEATURES.ramp;
      M.place(r.x, r.toeZ + 10, Math.PI);
      const st4 = track('land');
      I.t = 1;
      let wasAir = false;
      let landF = -1;
      const air = [];
      for (let f = 0; f < 400; f++) {
        M.tick(1);
        if (p.airborne) wasAir = true;
        if (wasAir && !p.airborne) sample(st4);
        if (p.airborne) air.push(f);
        if (wasAir && !p.airborne && landF < 0) {
          landF = f;
          break;
        }
      }
      st4.landed = landF >= 0;
      // the frame before touchdown was captured as the last air frame: show the hull in the air via a replay of the pose
      M.cell(0, 3, M.target(), 'side', `land +0.00s ${fmt(M.plowPose())}`);
      let col = 1;
      for (let f = 1; f <= 24; f++) {
        M.tick(1);
        const q = sample(st4);
        if (f === 3 || f === 8 || f === 24) M.cell(col++, 3, M.target(), 'side', `land +${(f / 60).toFixed(2)}s ${fmt(q)}`);
        if (kind === 'brute' && (f === 3 || f === 8)) M.cell(f === 3 ? 0 : 1, 5, M.target(), 'track', `tracks land +${(f / 60).toFixed(2)}s ${fmt(q)}`, 40);
      }
      I.t = 0;
      if (kind === 'brute') {
        // tracks at rest, and mid hard turn
        M.load({});
        M.place(0, 10, Math.PI / 2);
        M.tick(60);
        M.cell(2, 5, M.target(), 'track', `tracks rest ${fmt(M.plowPose())}`, 40);
        I.t = 1;
        I.s = 1;
        p.speed = c.stats.maxSpeed;
        M.tick(28);
        M.cell(3, 5, M.target(), 'track', `tracks turning ${fmt(M.plowPose())}`, 40);
        I.t = I.s = 0;
      }
      // 5. A hit from the left (rear view), parked.
      M.load({});
      M.place(10, 0, 0);
      M.tick(60);
      const st5 = track('hit');
      const left = { x: p.position.x + Math.cos(p.heading) * 3, z: p.position.z - Math.sin(p.heading) * 3 };
      M.cell(0, 4, M.target(), 'rear', `hit before ${fmt(sample(st5))}`);
      c.combat.hitPlow(25, left.x, left.z, { knockback: 9 });
      // Settling: frames after the hit until |pitch|, |roll| < 0.004 rad and |heave| < 1 cm for good (20 frames).
      col = 1;
      let still = 0;
      let settleF = -1;
      for (let f = 1; f <= 240; f++) {
        M.tick(1);
        const q = sample(st5);
        if (f === 4 || f === 10 || f === 22) M.cell(col++, 4, M.target(), 'rear', `hit +${(f / 60).toFixed(2)}s ${fmt(q)}`);
        const quiet = Math.abs(q.p) < 0.004 && Math.abs(q.r) < 0.004 && Math.abs(q.h) < 0.01;
        still = quiet ? still + 1 : 0;
        if (still >= 20 && settleF < 0) settleF = f - 19;
        if (settleF >= 0 && f > 30) break;
      }
      st5.settle = settleF;
      // PHANTOM: hover gap at rest (ring bottoms above the feet).
      let hover = null;
      if (kind === 'revenant') hover = p.body.position.y;
      const sheet = M.endSheet();
      return { stats, sheet, hover };
    }, kind);
    savePng(`${KINDS.indexOf(kind) + 1}-${kind}`, res.sheet);
    peaks[kind] = res.stats;
    const d = (r) => ((r * 180) / Math.PI).toFixed(1);
    for (const [k, s] of Object.entries(res.stats)) {
      console.log(`  ${k.padEnd(6)} pitch ${d(s.minP).padStart(6)}..${d(s.maxP).padStart(5)} deg  roll ${d(s.maxR).padStart(5)} deg  heave ${(s.minH * 100).toFixed(1).padStart(6)}..${(s.maxH * 100).toFixed(1).padStart(5)} cm  wheel clear ${Number.isFinite(s.minClear) ? (s.minClear * 100).toFixed(1) + ' cm' : '-'}${k === 'hit' ? `  settles in ${s.settle} frames` : ''}`);
    }
    // Checks (the new suspension): clear motion in each scenario, within caps, no clipping.
    const S = res.stats;
    const isNew = await page.evaluate(() => !!window.__game.ctx.plow.sus);
    if (isNew) {
      const cap = 0.2;
      check(S.accel.minP < -0.035, `${kind}: throttle squats the nose up`, `${d(S.accel.minP)} deg`);
      check(S.brake.maxP > 0.03, `${kind}: braking dives the nose`, `${d(S.brake.maxP)} deg`);
      check(S.turn.maxR > 0.035, `${kind}: a hard turn rolls the body`, `${d(S.turn.maxR)} deg`);
      check(S.land.landed && S.land.minH < -0.04, `${kind}: the landing compresses`, `${(S.land.minH * 100).toFixed(1)} cm`);
      check(S.hit.maxR > 0.03, `${kind}: a side hit shoves the body`, `${d(S.hit.maxR)} deg`);
      check(S.hit.settle >= 0 && S.hit.settle < 120, `${kind}: settles within 2 s of a hit`, `${S.hit.settle} frames`);
      const maxAng = Math.max(...Object.values(S).map((s) => Math.max(-s.minP, s.maxP, s.maxR)));
      check(maxAng < cap, `${kind}: never past ${d(cap)} deg`, `${d(maxAng)} deg`);
      const clear = Math.min(...Object.values(S).map((s) => s.minClear));
      if (Number.isFinite(clear)) check(clear > -0.02, `${kind}: wheels / tracks never sink into the ground`, `${(clear * 100).toFixed(1)} cm`);
      if (kind === 'revenant') check(res.hover > 0.05, 'PHANTOM hovers over its rings', `${(res.hover * 100).toFixed(0)} cm`);
    }
  }
  writeFileSync(`${out}/peaks.json`, JSON.stringify(peaks, null, 1));
  await browser.close();
}

/* ================================================================== Brawl rivals */
if (want('brawl')) {
  console.log('\n== brawl rivals');
  const browser = await launch();
  const page = await browser.newPage({ viewport: { width: 960, height: 540 } });
  page.on('pageerror', (e) => errors.push(`[pageerror] ${e.message}`));
  page.on('console', (m) => { if (m.type() === 'error' && !m.text().includes('GPU stall')) errors.push(`[console] ${m.text()}`); });
  await page.goto(`http://localhost:${port}/?debug`, { waitUntil: 'load' });
  await page.waitForFunction(() => !!window.__game, null, { timeout: 30000 });
  await setup(page);
  const res = await page.evaluate(() => {
    const M = window.__M;
    const g = window.__game;
    const c = g.ctx;
    g.startBrawl('pro');
    for (let i = 0; i < 260; i++) g.tick(1 / 60);
    for (const el of document.body.children) if (!el.contains(g.renderer.domElement)) el.style.visibility = 'hidden';
    const b = c.brawl;
    const picks = [];
    for (const k of ['classic', 'volt', 'brute']) {
      const r = b.rivals.find((x) => x.rig.plow === k && x.alive);
      if (r) picks.push(r);
    }
    // Park everyone far off; the player too.
    c.stats.maxHp = 1e5;
    c.plow.applyStats(c.stats);
    c.plow.position.set(60, 0, 60);
    b.rivals.forEach((r, i) => { r.position.set(-70 + (i % 5) * 8, 0, -70 + Math.floor(i / 5) * 8); r.speed = 0; r.kvx = r.kvz = 0; });
    const steer = b.steer;
    const think = b.think;
    let T = null;
    let H = 0;
    let S = 0;
    b.think = function (r, dt) { if (r === T) return; return think.call(this, r, dt); };
    b.steer = function (r, dt) { if (r === T) { r.desH = H; r.desSpeed = S; return; } return steer.call(this, r, dt); };
    const fmt = (q) => `p${M.deg(q.p).toFixed(1)} r${M.deg(q.r).toFixed(1)} h${(q.h * 100).toFixed(0)}cm`;
    M.startSheet(4, picks.length, 'BRAWL RIVALS  per row: rest | accelerating (side) | hard turn (rear) | hit from the left (rear)');
    const out = [];
    picks.forEach((r, row) => {
      T = r;
      r.position.set(0, 0, row * 25 - 25);
      r.heading = Math.PI / 2;
      r.speed = 0;
      r.protectT = 0;
      r.hp = r.maxHp = 1e5;
      H = r.heading;
      S = 0;
      // The game camera follows the player and far rivals rest (BrawlBase.near): keep the (hidden) player behind it.
      c.plow.position.set(r.position.x - 16, 0, r.position.z);
      c.plow.object.visible = false;
      for (let i = 0; i < 60; i++) g.tick(1 / 60);
      const tg = () => ({ x: r.position.x, y: r.position.y, z: r.position.z, heading: r.heading });
      const st = { minP: 0, maxP: 0, maxR: 0, minH: 0 };
      const smp = () => { const q = M.pose(r.rig.body); st.minP = Math.min(st.minP, q.p); st.maxP = Math.max(st.maxP, q.p); st.maxR = Math.max(st.maxR, Math.abs(q.r)); st.minH = Math.min(st.minH, q.h); return q; };
      M.cell(0, row, tg(), 'side', `${r.rig.plow} rest ${fmt(smp())}`);
      S = 30;
      let q;
      for (let i = 0; i < 10; i++) { g.tick(1 / 60); q = smp(); }
      M.cell(1, row, tg(), 'side', `${r.rig.plow} gas ${fmt(q)}`);
      for (let i = 0; i < 40; i++) { g.tick(1 / 60); smp(); }
      H = r.heading + Math.PI * 0.9;
      for (let i = 0; i < 16; i++) { g.tick(1 / 60); q = smp(); }
      M.cell(2, row, tg(), 'rear', `${r.rig.plow} turn ${fmt(q)}`);
      S = 0;
      H = r.heading;
      for (let i = 0; i < 90; i++) { g.tick(1 / 60); smp(); }
      const lx = r.position.x + Math.cos(r.heading) * 3;
      const lz = r.position.z - Math.sin(r.heading) * 3;
      const st0 = st.maxR;
      st.maxR = 0;
      b.hurtRival(r, 5, null, 'ram', -Math.cos(r.heading) * 14, Math.sin(r.heading) * 14, false, lx, lz);
      for (let i = 0; i < 6; i++) { g.tick(1 / 60); q = smp(); }
      M.cell(3, row, tg(), 'rear', `${r.rig.plow} hit ${fmt(q)}`);
      out.push({ kind: r.rig.plow, minP: st.minP, maxP: st.maxP, turnRoll: st0, hitRoll: st.maxR });
    });
    b.think = think;
    b.steer = steer;
    delete b.think;
    delete b.steer;
    return { out, sheet: M.endSheet(), isNew: !!(picks[0] && picks[0].sus) };
  });
  savePng('7-brawl-rivals', res.sheet);
  for (const o of res.out) {
    const d = (r) => ((r * 180) / Math.PI).toFixed(1);
    console.log(`  ${o.kind.padEnd(8)} pitch ${d(o.minP)}..${d(o.maxP)} deg  turn roll ${d(o.turnRoll)} deg  hit roll ${d(o.hitRoll)} deg`);
    if (res.isNew) {
      check(o.minP < -0.02 || o.maxP > 0.02, `rival ${o.kind}: driving pitches the body`);
      check(o.hitRoll > 0.02, `rival ${o.kind}: a hit shoves the body`, `${d(o.hitRoll)} deg`);
    }
  }
  check(res.out.length >= 2, 'brawl: found Classic / VOLT-9 / BRUTUS rivals', res.out.map((o) => o.kind).join(','));
  await browser.close();
}

/* ================================================================== Duel opponent (puppet) */
if (want('duel')) {
  console.log('\n== duel opponent');
  const browser = await launch();
  const context = await browser.newContext({ viewport: { width: 960, height: 540 } });
  const open = async (tag) => {
    const pg = await context.newPage();
    pg.on('pageerror', (e) => errors.push(`[${tag}] ${e.message}`));
    pg.on('console', (m) => { if (m.type() === 'error' && !m.text().includes('GPU stall')) errors.push(`[${tag}] ${m.text()}`); });
    await pg.goto(`http://localhost:${port}/?duel=local&debug`, { waitUntil: 'load' });
    await pg.waitForTimeout(900);
    await pg.evaluate(() => window.__game.setLoop(false));
    return pg;
  };
  const host = await open('host');
  const guest = await open('guest');
  const run = async (secs, slice = 4) => {
    for (let f = 0; f < Math.round(secs * 60); f += slice) {
      await host.evaluate((n) => { for (let i = 0; i < n; i++) window.__game.tick(1 / 60); }, slice);
      await guest.evaluate((n) => { for (let i = 0; i < n; i++) window.__game.tick(1 / 60); }, slice);
    }
  };
  const st = (pg) => pg.evaluate(() => window.__game.duel.debugState());
  await host.evaluate(() => { const p = window.__game.ctx.progression; p.data.plow = 'brute'; Object.assign(window.__game.duel.cfg, { garageSeconds: 30, roundSeconds: 40, betweenRounds: 1.5 }); });
  await guest.evaluate(() => { window.__game.ctx.progression.data.plow = 'volt'; });
  const code = await host.evaluate(async () => { window.__game.openDuelLobby(); return window.__game.hostDuel(); });
  await guest.evaluate(async (c) => { window.__game.openDuelLobby(); return window.__game.joinDuel(c); }, code);
  for (let i = 0; i < 40; i++) { const [a, b] = await Promise.all([st(host), st(guest)]); if (a.phase === 'garage' && b.phase === 'garage') break; await run(0.1); await host.waitForTimeout(5); }
  await host.evaluate(() => window.__game.duel.setReady());
  await guest.evaluate(() => window.__game.duel.setReady());
  for (let i = 0; i < 40; i++) { const [a, b] = await Promise.all([st(host), st(guest)]); if (a.phase === 'fight' && b.phase === 'fight') break; await run(0.25); await host.waitForTimeout(5); }
  const phase = (await st(guest)).phase;
  check(phase === 'fight', 'duel: both in the fight', phase);
  await Promise.all([host, guest].map((p) => p.evaluate(() => (window.__game.duel.autopilot = true))));
  await guest.evaluate(() => {
    const opp = window.__game.duel.opponent;
    window.__dm = { maxP: 0, maxR: 0, minH: 0, n: 0 };
    const tick = window.__game.tick.bind(window.__game);
    window.__game.tick = (dt) => {
      tick(dt);
      if (!opp || opp.dead) return;
      const b = opp.body;
      const m = window.__dm;
      m.maxP = Math.max(m.maxP, Math.abs(b.rotation.x));
      m.maxR = Math.max(m.maxR, Math.abs(b.rotation.z));
      m.minH = Math.min(m.minH, b.position.y);
      m.n++;
    };
  });
  await run(6);
  const dm = await guest.evaluate(() => window.__dm);
  const d = (r) => ((r * 180) / Math.PI).toFixed(1);
  console.log(`  guest's puppet of the host (BRUTUS): max pitch ${d(dm.maxP)} deg, max roll ${d(dm.maxR)} deg, min heave ${(dm.minH * 100).toFixed(1)} cm over ${dm.n} frames`);
  const isNew = await guest.evaluate(() => !!window.__game.duel.opponent?.sus);
  if (isNew) check(dm.maxP > 0.02 || dm.maxR > 0.02, 'duel: the opponent puppet moves on its suspension');
  // Screenshot from the guest: its own chase camera on the fight.
  await guest.evaluate(() => { for (const el of document.body.children) if (!el.contains(window.__game.renderer.domElement)) el.style.visibility = 'hidden'; window.__game.renderer.render(window.__game.ctx.scene, window.__game.ctx.camera); });
  await guest.screenshot({ path: `${out}/8-duel-guest.png` });
  console.log('  shot', `${out}/8-duel-guest.png`);
  await browser.close();
}

await server.close();
if (errors.length) {
  console.log('\nERRORS');
  for (const e of errors.slice(0, 20)) console.log('  ', e);
}
if (fails.length) {
  console.log(`\nFAILED ${fails.length}`);
  for (const f of fails) console.log('  ', f);
}
console.log(errors.length || fails.length ? '\nmotion-probe: FAIL' : '\nmotion-probe: all clear');
process.exit(errors.length || fails.length ? 1 : 0);
