'use strict';
// ============================================================
//  main.js — 应用状态、相机、主循环
// ============================================================
const App = {
  snake: null, sp: null, gait: 'serpentine', view: 'skin', thermal: false,
  preys: [], babies: [], bgs: [], activity: null, activityName: null,
  timeScale: 1, tsTarget: 1, userSpeed: 1, seasonLabel: null, denTemps: null,
  vitals: { temp: 25, hr: 30, met: 1, digest: null }, vitalsT: { temp: null, hr: null, met: 1 },

  bg(gen) { gen.next(0); this.bgs.push(gen); },

  *fade(to, dur = 0.8) {
    const el = $('fade'), from = +getComputedStyle(el).opacity;
    el.style.pointerEvents = to > 0 ? 'auto' : 'none';
    let e = 0;
    while (e < dur) { e += (yield) / Math.max(0.05, this.timeScale * this.userSpeed); el.style.opacity = lerp(from, to, Math.min(1, e / dur)); }
    el.style.opacity = to;
  },

  setTimeScale(k, label) { this.tsTarget = k; UI.timeBadge(label || null); },

  // ---------------------------------------------------------------- 物种
  async selectSpecies(id, first = false) {
    const sp = SPECIES_BY_ID[id];
    if (!sp) return;
    this._stopActivity();
    if (!_skinCache.has(id) || first) {
      $('busy').classList.add('show');
      $('busyMsg').textContent = `正在生成「${sp.name}」的鳞片与花纹…`;
      await new Promise(r => setTimeout(r, 40));
    }
    getSkin(sp);
    const W = this.world;
    W.getHab(sp.habitat);
    if (this.snake) this.snake.dispose();
    this.clearPrey(); this.clearBabies();
    for (const o of [...W.extras.children]) W.extras.remove(o);
    this.sp = sp;
    W.setHabitat(this.studio ? this._studioHab() : sp.habitat);
    W.setSeason('summer'); this.seasonLabel = null;
    W.setNight(!!sp.night);
    Sound.ambient(sp.night ? 'night' : sp.habitat);
    const s = this.snake = new Snake(sp, { world: W });
    this.scene.add(s.group);
    s.group.traverse(o => { if (o.isMesh) o.userData.temp = 0.3; });
    this.gait = sp.gait;
    this.placeSnakeHome();
    s.setView(this.view);
    this.loading = s; await this.pipe.warm();   // 编译期间暂停绘制，避免同步编译卡住界面
    if (this.snake !== s) return;
    this.loading = null; $('busy').classList.remove('show');
    if (this.thermal) this.setThermal(sp.habitat !== 'ocean', true);
    UI.setSpecies(sp);
    UI.info('物种', `${sp.name} · ${sp.en}`, sp.intro);
    const c = s.center(new V3());
    const dir = sp.habitat === 'ocean' ? new V3(0.6, 0.25, 0.75) : new V3(0.55, 0.62, 0.75);
    this.controls.target.copy(c);
    this.camera.position.copy(c).addScaledVector(dir.normalize(), clamp(s.L * 0.72, 7.5, 17));
    this.cam.set({ target: null, dist: null });
    this.startActivity(null, true);
    // 开场：先看头部特写，再拉开到全身
    const back = first ? 'full' : this.shotName || 'full';
    this.shot('head'); this.cam.snap = true;
    const tk = this._intro = {}; // 用户一旦动镜头或选了别的，开场运镜就作废
    if (back !== 'head') this.bg((function* () { yield* wait(1.9); if (App._intro === tk && !App.activityName) App.shot(back); })());
    UI.syncSettings();
  },

  _studioHab() { const h = this.world.getHab('studio'); h.water = this.sp.habitat === 'ocean'; return 'studio'; },
  setStudio(on, quiet) {
    if (!this.snake || on === !!this.studio) return;
    this.studio = on; this._stopActivity();
    if (on) { this.gaitBefore = this.gait; this.gait = this.sp.habitat === 'ocean' ? this.gait : 'idle'; if (this.thermal) this.setThermal(false); } else if (this.gaitBefore) this.gait = this.sp.gaits.includes(this.gaitBefore) || this.gaitBefore === 'idle' ? this.gaitBefore : this.sp.gait;
    this.world.setHabitat(on ? this._studioHab() : this.sp.habitat);
    this.placeSnakeHome(); this.cam.snap = true;
    if (!quiet) this.startActivity(null, true);
    this.shot(this.shotName || 'full'); UI.syncSettings();
  },
  setDim(on) { if (this.world.dim === on) return; this.world.dim = on; this.world.applyLighting(); },

  // ---------------------------------------------------------------- 镜头预设
  shot(name) {
    const s = this.snake; if (!s) return; this.shotName = name; this._intro = null;
    const hl = s.hd.hl, q = o => o.applyQuaternion(s.head.quaternion), hp = (x, y, z) => () => s.head.localToWorld(new V3(x, y, z));
    // 选没有被自己身体挡住的一侧
    const clear = sd => { const a = s.head.position, b = a.clone().addScaledVector(up(q(new V3(sd * .85, .38, .62))), hl * 3.1), p = new V3(); let m = 1e9; for (let i = s.indexOfT(.1); i < s.N; i += 2) for (const t of [.35, .7, 1]) m = Math.min(m, p.lerpVectors(a, b, t).distanceTo(s.spine[i]) - s.hh[i] * 1.6); return Math.min(m, hl); };
    const up = v => { v.y = Math.max(v.y, .12); return v.normalize(); };
    const now = Math.sign(q(new V3(1, 0, 0)).dot(new V3().subVectors(this.camera.position, s.head.position))) || 1, side = clear(now) >= clear(-now) - .01 ? now : -now;
    const e = s.sp._eye, eye = s.jawU.feats[0].p, iB = s.indexOfT(.38), iT = s.indexOfT(.95);
    const D = {
      full: [null, clamp(s.L * .72, 7.5, 17), new V3(.55, .62, .75)],
      head: [hp(0, 0, hl * .45), hl * 2.05, up(q(new V3(side * .85, .38, .62)))],
      front: [hp(0, 0, hl * .6), hl * 1.9, up(q(new V3(.10 * side, .16, 1)))],
      eye: [hp(side * eye.x, eye.y, eye.z), hl * .52, up(q(new V3(side * 1, .16, .34)))],
      top: [hp(0, 0, hl * .45), hl * 2.1, up(q(new V3(.02, 1, -.12)))],
      scales: [() => s.spine[iB].clone().addScaledVector(s.Y[iB], s.hh[iB] * .8), s.R * 4.2, up(s.X[iB].clone().multiplyScalar(-side).add(new V3(0, .85, 0)))],
      tail: [() => s.spine[iT].clone(), s.R * 9, up(s.X[iT].clone().multiplyScalar(side).add(new V3(0, .8, 0)))],
    }[name];
    this.cam.fly(...D);
    // 头部机位对焦在离镜头最近的那只眼睛上
    this.pipe.focusFn = ['head', 'front', 'eye'].includes(name) ? () => { const c = this.camera.position, d = sd => _d.set(sd * eye.x, eye.y, eye.z).applyMatrix4(s.head.matrixWorld).distanceTo(c); return Math.min(d(1), d(-1)); } : null;
    UI.syncSettings();
  },

  placeSnakeHome() {
    const s = this.snake, h = this.world.cur;
    const psi = rand(0, TAU);
    if (h.water) {
      s.groundMode = 'free';
      const p = h.center.clone(); p.y = (h.swimMin + h.swimMax) / 2;
      s.placeStraight(p, psi, 0.5);
    } else {
      s.groundMode = 'terrain';
      const p = h.center.clone().add(new V3(Math.sin(psi) * s.L * 0.3, 0, Math.cos(psi) * s.L * 0.3));
      s.placeStraight(p, psi, 0.7);
    }
  },

  // ---------------------------------------------------------------- 活动
  _stopActivity() {
    const it = this.activity;
    this.activity = null; this.activityName = null;
    if (it) {
      try { let r = it.return(); let n = 0; while (!r.done && n++ < 400) r = it.next(0.05); } catch (e) { console.error(e); }
    }
    $('fade').style.opacity = 0; $('fade').style.pointerEvents = 'none';
  },

  startActivity(name, quiet) {
    if (name && this.studio && !['tongue', 'defend'].includes(name)) this.setStudio(false, true);  // 需要自然场景的行为：离开影棚
    this._stopActivity();
    if (!this.snake) return;
    relaxSnake(0.8);
    this.clearPrey(); this.clearBabies();
    this.setTimeScale(1);
    UI.caption(null); UI.stages(null); UI.state(null); UI.autoStep(null);
    this.cam.set({ target: null, dist: null }); if (name) { this.shotName = 'full'; this.pipe.focusFn = null; }
    this.vitals.digest = null;
    this.activityName = name;
    this.activity = name ? ACTIVITIES[name]() : roam();
    try { this.activity.next(0); } catch (e) { console.error(e); this.activity = null; }
    UI.setActive(name);
    if (!name && !quiet) UI.info('运动', ...TXT.gait[this.world.cur.water ? 'swim' : this.gait]);
  },

  setGait(g) {
    if (!this.sp) return;
    if (g !== 'idle' && !this.sp.gaits.includes(g)) return;
    this.gait = g;
    UI.syncSettings();
    if (!this.activityName) this.startActivity(null);
    else UI.info('运动', ...TXT.gait[g]);
  },

  setView(v) {
    this.view = v;
    this.snake?.setView(v);
    UI.syncSettings();
    UI.info('解剖', ...TXT.view[v]);
  },

  setNight(v) {
    this.world.setNight(v);
    Sound.ambient(v ? 'night' : this.world.cur.id);
    if (this.thermal) this.setThermal(true, true);
    UI.syncSettings();
  },

  // ---------------------------------------------------------------- 红外视图
  _thermCache: new Map(),
  thermMat(temp, side) {
    const key = Math.round(temp * 20) + '|' + side;
    if (!this._thermCache.has(key)) {
      const stops = [[0, 0x05030f], [0.2, 0x2a0a5a], [0.4, 0x8a1a7a], [0.6, 0xe0402a], [0.78, 0xf8a020], [0.9, 0xffe060], [1, 0xfffff0]];
      let c = new THREE.Color(stops[0][1]);
      for (let i = 1; i < stops.length; i++) if (temp <= stops[i][0]) { const [a, ca] = stops[i - 1], [b, cb] = stops[i]; c = new THREE.Color(ca).lerp(new THREE.Color(cb), (temp - a) / (b - a)); break; } else c = new THREE.Color(stops[i][1]);
      this._thermCache.set(key, new THREE.MeshLambertMaterial({ color: c.clone().multiplyScalar(0.35), emissive: c, emissiveIntensity: 0.8, side }));
    }
    return this._thermCache.get(key);
  },
  applyThermal(root) {
    if (!this.thermal) return;
    root.traverse(o => {
      if (!(o.isMesh || o.isInstancedMesh) || o === this.world.sky) return;
      if (!o.userData.origMat) o.userData.origMat = o.material;
      let t = o.userData.temp, p = o.parent;
      while (t === undefined && p) { t = p.userData.temp; p = p.parent; }
      t = t ?? 0.12;
      const orig = o.userData.origMat;
      o.material = Array.isArray(orig) ? orig.map(m => this.thermMat(t, m.side)) : this.thermMat(t, orig.side);
    });
  },
  setThermal(on, force) {
    if (on && this.world.cur.water) on = false;
    if (on === this.thermal && !force) return;
    this.thermal = on;
    const sc = this.scene;
    if (on) {
      this.applyThermal(sc);
      sc.background = new THREE.Color(0x020208); sc.fog = new THREE.FogExp2(0x020208, 0.018);
      this.world.sky.visible = false; this.world.stars.visible = false; this.world.moon.visible = false;
      UI.info('感官', ...TXT.view.thermal);
    } else {
      sc.traverse(o => { if (o.userData.origMat) { o.material = o.userData.origMat; delete o.userData.origMat; } });
      this.world.applyLighting();
    }
    UI.syncSettings();
  },

  // ---------------------------------------------------------------- 猎物/幼蛇
  removePrey(p) { const i = this.preys.indexOf(p); if (i >= 0) this.preys.splice(i, 1); p.dispose(); },
  clearPrey() { for (const p of this.preys) p.dispose(); this.preys = []; },
  clearBabies() { for (const b of this.babies) b.dispose(); this.babies = []; },
  setSeasonLabel(l) { this.seasonLabel = l; },
};

// ---------------------------------------------------------------- 相机控制
class CamCtl {
  constructor(camera, controls) { this.camera = camera; this.controls = controls; this.target = null; this.dist = null; this.dir = null; this.snap = false; this.flyT = 0; }
  /** 飞到某个机位：到位后松手，用户可自由环绕，但仍跟随目标 */
  fly(target, dist, dir) { this.target = target; this.dist = null; this.dir = null; this.fd = dist; this.fv = dir.clone().normalize(); this.flyT = 2.2; this.tight = !!target; this.prevT = null; }
  set(o) { this.flyT = 0; this.tight = false; this.target = o.target ?? null; this.dist = o.dist ?? null; this.dir = o.dir ?? null; if (o.snap) this.snap = true; }
  update(dt) {
    const s = App.snake; if (!s) return;
    const c = this.controls, cam = this.camera;
    let want;
    if (this.target) want = typeof this.target === 'function' ? this.target() : this.target;
    else want = s.center(_d).lerp(s.head.position, 0.5);
    want = _e.copy(want);
    if (this.tight) { // 特写：目标自身的位移全额跟随，只对剩余偏差做缓动，蛇动得再快也不脱靶
      if (this.prevT && this.prevT.distanceTo(want) < 2) { _c.subVectors(want, this.prevT); c.target.add(_c); cam.position.add(_c); }
      (this.prevT ||= new V3()).copy(want);
    } else this.prevT = null;
    const k = this.snap ? 1 : 1 - Math.exp(-dt * (this.tight ? 6 : 2.6));
    const delta = _a.subVectors(want, c.target).multiplyScalar(k);
    c.target.add(delta); cam.position.add(delta);
    const off = _b.subVectors(cam.position, c.target);
    let len = off.length();
    const dd = typeof this.dist === 'function' ? this.dist() : this.dist;
    if (dd) { len = this.snap ? dd : lerp(len, dd, 1 - Math.exp(-dt * 1.6)); }
    if (this.flyT > 0) { // 球面插值：不会从蛇身中间穿过
      this.flyT -= dt; const kk = this.snap ? 1 : 1 - Math.exp(-dt * 3.2), A = new THREE.Spherical().setFromVector3(off), B = new THREE.Spherical().setFromVector3(this.fv);
      A.theta += angleDelta(A.theta, B.theta) * kk; A.phi = lerp(A.phi, B.phi, kk); len = lerp(len, this.fd, kk); off.setFromSpherical(A);
    }
    if (this.dir) {
      const d = typeof this.dir === 'function' ? this.dir() : this.dir;
      off.normalize().lerp(d, this.snap ? 1 : 1 - Math.exp(-dt * 1.4));
    }
    off.setLength(len);
    // 不钻入地下
    const gy = App.world.heightAt(c.target.x + off.x, c.target.z + off.z);
    const lift = clamp(len * .12, .06, .4); if (c.target.y + off.y < gy + lift) off.y = gy + lift - c.target.y;
    if (App.world.cur?.water) off.y = Math.min(off.y, App.world.cur.surfY - .8 - c.target.y);
    cam.position.copy(c.target).add(off);
    this.snap = false;
    // 挡在镜头与蛇之间的树干、竹竿暂时隐去
    const T = c.target, dx = T.x - cam.position.x, dz = T.z - cam.position.z, l2 = dx * dx + dz * dz || 1;
    for (const o of App.world.cur?.occluders || []) {
      const ox = o.x - cam.position.x, oz = o.z - cam.position.z, t = clamp((ox * dx + oz * dz) / l2, 0, .82);
      o.m.visible = Math.hypot(ox - dx * t, oz - dz * t) > o.r + .5;
    }
  }
}

// ---------------------------------------------------------------- 启动
window.startApp = async function () {
  const msg = $('loadMsg');
  const renderer = new THREE.WebGLRenderer({ antialias: false, powerPreference: 'high-performance' });
  renderer.setSize(innerWidth, innerHeight);
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.0;
  $('app').appendChild(renderer.domElement);
  const labelRenderer = new ADDONS.CSS2DRenderer();
  labelRenderer.setSize(innerWidth, innerHeight);
  labelRenderer.domElement.className = 'labels';
  $('app').appendChild(labelRenderer.domElement);

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(45, innerWidth / innerHeight, 0.03, 900);
  camera.position.set(14, 10, 18);
  const controls = new ADDONS.OrbitControls(camera, renderer.domElement);
  controls.enableDamping = true; controls.dampingFactor = 0.08;
  controls.minDistance = 0.25; controls.maxDistance = 90;
  controls.maxPolarAngle = Math.PI * 0.94;
  const pmrem = new THREE.PMREMGenerator(renderer);

  Object.assign(App, { renderer, pmrem, scene, camera, controls, labelRenderer });
  App.cam = new CamCtl(camera, controls);
  msg.textContent = '正在构建环境…';
  await new Promise(r => setTimeout(r, 30));
  App.world = new World(renderer, scene, camera);
  App.pipe = new Renderer3D(renderer, scene, camera);
  UI.init();
  msg.textContent = '正在生成蛇皮纹理…';
  await new Promise(r => setTimeout(r, 30));
  const start = new URLSearchParams(location.search).get('sp') || 'rattlesnake';
  await App.selectSpecies(SPECIES_BY_ID[start] ? start : 'rattlesnake', true);
  $('loader').classList.add('hide');

  const onResize = () => {
    camera.aspect = innerWidth / innerHeight; camera.updateProjectionMatrix();
    App.pipe.resize(innerWidth, innerHeight); labelRenderer.setSize(innerWidth, innerHeight);
    const sc = innerHeight * renderer.getPixelRatio() / (2 * Math.tan(THREE.MathUtils.degToRad(camera.fov / 2)));
    for (const p of [App.world.fx, App.world.dust, App.world.weather]) p.mat.uniforms.uScale.value = sc;
  };
  addEventListener('resize', onResize); onResize();
  renderer.domElement.addEventListener('pointerdown', () => { App.cam.flyT = 0; App._intro = null; });
  renderer.domElement.addEventListener('wheel', () => { App.cam.flyT = 0; App._intro = null; }, { passive: true });
  addEventListener('keydown', e => {
    if (e.ctrlKey || e.metaKey || e.altKey || /INPUT|TEXTAREA/.test(e.target.tagName) && e.target.type !== 'range') return;
    const n = ['full', 'head', 'front', 'eye', 'top', 'scales', 'tail'][+e.key - 1];
    if (n) App.shot(n); else if (e.key === 'h' || e.key === 'H') document.body.classList.toggle('clean'); else if (e.key === 'p' || e.key === 'P') Exporter.photo();
  });

  const clock = new THREE.Clock();
  let hudT = 0, frame = 0;
  App.tick = (raw, draw = true) => {
    if (App.loading) return;
    frame++;
    App.timeScale = damp(App.timeScale, App.tsTarget, 12, raw);
    const dt = raw * App.timeScale * App.userSpeed;
    const s = App.snake;
    App.bgs = App.bgs.filter(g => { try { return !g.next(dt).done; } catch (e) { console.error(e); return false; } });
    if (App.activity) {
      try { const r = App.activity.next(dt); if (r.done) App.startActivity(null); }
      catch (e) { console.error(e); App.activity = null; App.startActivity(null); }
    }
    if (s) {
      s.pupil = damp(s.pupil, App.world.night || App.world.cur?.id === 'den' ? 0.95 : App.thermal ? 0.6 : 0.2, 2, raw);
      s.update(dt);
      for (const p of App.preys) p.update(dt);
      for (const b of App.babies) b.update(dt);
      if (App.world.cur?.tracks && frame % 3 === 0 && s.motor.type !== 'sidewind') {
        for (let i = 2; i < s.N; i += 6) {
          const p = s.spine[i];
          if (p.y - App.world.heightAt(p.x, p.z) - s.hb[i] < 0.04 * s.R + 0.01) App.world.stampTrack(p.x, p.z, s.ww[i] * 0.9);
        }
      }
      // 生命体征：变温动物体温随环境
      const V = App.vitals, T = App.vitalsT;
      const air = App.world.airTemp();
      const tT = T.temp ?? clamp(air + (App.world.cur?.id === 'desert' ? -2 : 1), 4, 33);
      V.temp = damp(V.temp, tT, 0.8, dt);
      V.hr = damp(V.hr, T.hr ?? (6 + V.temp * 1.15) * (T.met > 2 ? 1.6 : 1), 1, dt);
      V.met = damp(V.met, T.met ?? 1, 1, dt);
      App.world.update(dt, App.controls.target);
    }
    App.cam.update(raw);
    controls.update();
    if (draw) { App.pipe.dofAmt = App.view === 'skin' && !App.thermal && App.world.cur?.id !== 'den' ? 1 : 0; App.pipe.render(raw); labelRenderer.render(scene, camera); }
    hudT -= raw; if (hudT <= 0) { hudT = 0.15; UI.hud(); }
  };
  // 调试：App.run(秒) 以固定步长推进模拟（页面不可见时 rAF 不触发）
  App.run = (sec, step = 1 / 30) => { for (let t = 0; t < sec; t += step) App.tick(step, t + step >= sec); };
  const loop = () => { requestAnimationFrame(loop); const raw = clock.getDelta(); App.pipe.watch(raw); App.tick(Math.min(raw, 0.05)); };
  loop();
};

window.addEventListener('error', e => { const m = $('loadMsg'); if (m && !$('loader').classList.contains('hide')) m.textContent = '出错：' + e.message; });
