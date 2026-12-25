'use strict';
// ============================================================
//  world.js — 场景环境：天空/光照、四种栖息地 + 冬眠洞穴剖面、粒子、沙地足迹
// ============================================================

// ---------------------------------------------------------------- 粒子系统（逐粒子大小/透明度）
class Particles {
  constructor(max, { additive = false, depthWrite = false } = {}) {
    this.max = max;
    this.pos = new Float32Array(max * 3); this.col = new Float32Array(max * 3);
    this.size = new Float32Array(max); this.alpha = new Float32Array(max);
    this.data = Array.from({ length: max }, () => ({ life: 0 }));
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(this.pos, 3));
    geo.setAttribute('color', new THREE.BufferAttribute(this.col, 3));
    geo.setAttribute('aSize', new THREE.BufferAttribute(this.size, 1));
    geo.setAttribute('aAlpha', new THREE.BufferAttribute(this.alpha, 1));
    this.mat = new THREE.ShaderMaterial({
      uniforms: { uScale: { value: 600 } },
      vertexShader: `attribute float aSize; attribute float aAlpha; varying float vA; varying vec3 vC; uniform float uScale;
        void main(){ vA=aAlpha; vC=color; vec4 mv=modelViewMatrix*vec4(position,1.0); gl_PointSize=aSize*uScale/max(0.1,-mv.z); gl_Position=projectionMatrix*mv; }`,
      fragmentShader: `varying float vA; varying vec3 vC;
        void main(){ vec2 d=gl_PointCoord-0.5; float r=length(d); if(r>0.5) discard; float a=vA*smoothstep(0.5,0.12,r); gl_FragColor=vec4(vC,a);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
        }`,
      vertexColors: true, transparent: true, depthWrite, blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending,
    });
    this.points = new THREE.Points(geo, this.mat);
    this.points.frustumCulled = false;
    this.cursor = 0;
    for (let i = 0; i < max; i++) this.alpha[i] = 0;
  }
  emit(o) {
    let k = -1;
    for (let n = 0; n < this.max; n++) { const i = (this.cursor + n) % this.max; if (this.data[i].life <= 0) { k = i; break; } }
    if (k < 0) k = this.cursor;
    this.cursor = (k + 1) % this.max;
    const d = this.data[k];
    d.p = (d.p || new V3()).copy(o.p); d.v = (d.v || new V3()).copy(o.v || _a.set(0, 0, 0));
    d.c = (d.c || new THREE.Color()).set(o.c ?? 0xffffff);
    d.life = d.max = o.life ?? 2; d.s = o.size ?? 0.1; d.grow = o.grow ?? 0; d.drag = o.drag ?? 0; d.grav = o.grav ?? 0;
    d.a = o.alpha ?? 1; d.fn = o.fn || null; d.fade = o.fade ?? 0.3;
    return d;
  }
  update(dt) {
    for (let i = 0; i < this.max; i++) {
      const d = this.data[i];
      if (d.life <= 0) { this.alpha[i] = 0; continue; }
      d.life -= dt;
      if (d.fn) d.fn(d, dt);
      d.v.y -= d.grav * dt;
      d.v.multiplyScalar(Math.max(0, 1 - d.drag * dt));
      d.p.addScaledVector(d.v, dt);
      d.s += d.grow * dt;
      const age = 1 - d.life / d.max;
      this.alpha[i] = d.life > 0 ? d.a * smoothstep(0, 0.08, age) * smoothstep(0, d.fade * d.max, d.life) : 0;
      this.pos[i * 3] = d.p.x; this.pos[i * 3 + 1] = d.p.y; this.pos[i * 3 + 2] = d.p.z;
      this.col[i * 3] = d.c.r; this.col[i * 3 + 1] = d.c.g; this.col[i * 3 + 2] = d.c.b;
      this.size[i] = d.s;
    }
    const a = this.points.geometry.attributes;
    a.position.needsUpdate = a.color.needsUpdate = a.aSize.needsUpdate = a.aAlpha.needsUpdate = true;
  }
  clear() { for (const d of this.data) d.life = 0; }
}

// ---------------------------------------------------------------- 程序化贴图
function tileCanvas(n, draw) { const c = mkCanvas(n, n); draw(c.getContext('2d'), n); return c; }

function heightToNormal(hC, strength) {
  const W = hC.width, H = hC.height;
  const hd = hC.getContext('2d').getImageData(0, 0, W, H).data;
  const c = mkCanvas(W, H), g = c.getContext('2d'), img = g.createImageData(W, H), d = img.data;
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const xl = (x - 1 + W) % W, xr = (x + 1) % W, yu = (y - 1 + H) % H, yd = (y + 1) % H;
    const dx = (hd[(y * W + xr) * 4] - hd[(y * W + xl) * 4]) / 255 * strength;
    const dy = (hd[(yd * W + x) * 4] - hd[(yu * W + x) * 4]) / 255 * strength;
    const il = 1 / Math.sqrt(dx * dx + dy * dy + 1), k = (y * W + x) * 4;
    d[k] = (-dx * il * 0.5 + 0.5) * 255; d[k + 1] = (dy * il * 0.5 + 0.5) * 255; d[k + 2] = (il * 0.5 + 0.5) * 255; d[k + 3] = 255;
  }
  g.putImageData(img, 0, 0);
  return c;
}

function repTex(c, rep, srgb = true) {
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(rep, rep); t.anisotropy = 8;
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

// 在可平铺画布上绘制（自动处理边界环绕）
function wrapDraw(g, n, x, y, r, fn) {
  for (const ox of [0, -n, n]) for (const oy of [0, -n, n]) {
    if (x + ox < -r || x + ox > n + r || y + oy < -r || y + oy > n + r) continue;
    g.save(); g.translate(x + ox, y + oy); fn(g); g.restore();
  }
}

const _groundCache = {};
function groundTextures(kind) { return _groundCache[kind] || (_groundCache[kind] = _groundTextures(kind)); }
function _groundTextures(kind) {
  const n = 1024, rnd = mulberry32(kind.length * 77 + 5);
  const col = mkCanvas(n, n), hgt = mkCanvas(n, n);
  const gc = col.getContext('2d'), gh = hgt.getContext('2d');
  const img = gc.createImageData(n, n), himg = gh.createImageData(n, n);
  const pal = {
    forest: [[52, 38, 26], [84, 64, 42]], desert: [[214, 190, 148], [196, 168, 124]], bamboo: [[48, 40, 26], [74, 64, 40]],
    sea: [[206, 196, 160], [178, 168, 132]], den: [[92, 78, 54], [120, 104, 70]], snow: [[236, 240, 246], [214, 222, 234]],
  }[kind];
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
    const u = x / n * 8, v = y / n * 8;
    let f = fbmP(u, v, 8, 5, 3), h = 110 + f * 60;
    if (kind === 'desert' || kind === 'sea') {
      const w = fbmP(u * 0.6, v * 0.6, 4.8, 3, 9);
      const rip = Math.sin((y / n * 64 + w * 10) * TAU * (kind === 'sea' ? 0.5 : 1));
      h = 120 + rip * 45 + f * 30; f = f * 0.6 + (rip * 0.5 + 0.5) * 0.4;
      if (vnoiseP(u * 16, v * 16, 128, 4) > 0.83) f -= 0.5;
    }
    if (kind === 'snow') { h = 150 + f * 40; }
    const c = mixC(pal[0], pal[1], f);
    const k = (y * n + x) * 4;
    img.data[k] = c[0]; img.data[k + 1] = c[1]; img.data[k + 2] = c[2]; img.data[k + 3] = 255;
    himg.data[k] = himg.data[k + 1] = himg.data[k + 2] = h; himg.data[k + 3] = 255;
  }
  gc.putImageData(img, 0, 0); gh.putImageData(himg, 0, 0);

  const leaf = (count, colors, lw, lh, narrow) => {
    for (let i = 0; i < count; i++) {
      const x = rnd() * n, y = rnd() * n, a = rnd() * TAU, s = 0.6 + rnd() * 0.8;
      const c = colors[(rnd() * colors.length) | 0], l = 0.8 + rnd() * 0.4;
      const w = lw * s, h = lh * s;
      const shape = g => {
        g.rotate(a); g.beginPath();
        if (narrow) g.ellipse(0, 0, w * 0.18, h, 0, 0, TAU); else { g.moveTo(0, -h); g.quadraticCurveTo(w, -h * 0.2, 0, h); g.quadraticCurveTo(-w, -h * 0.2, 0, -h); }
      };
      wrapDraw(gc, n, x, y, h + 4, g => {
        shape(g); g.fillStyle = rgb(mulC(c, l)); g.shadowColor = 'rgba(0,0,0,0.5)'; g.shadowBlur = 4; g.fill(); g.shadowBlur = 0;
        g.strokeStyle = rgba(mulC(c, 0.6), 0.8); g.lineWidth = 1; g.beginPath(); g.moveTo(0, -h); g.lineTo(0, h * 1.1); g.stroke();
      });
      wrapDraw(gh, n, x, y, h + 4, g => { shape(g); g.fillStyle = `rgb(${150 + rnd() * 50 | 0},0,0)`; g.fillStyle = `rgb(${165 + (rnd() * 40 | 0)},${165},${165})`; g.fill(); });
    }
  };
  if (kind === 'forest') {
    for (let i = 0; i < 60; i++) { const x = rnd() * n, y = rnd() * n, r = 10 + rnd() * 30; wrapDraw(gc, n, x, y, r, g => { g.fillStyle = 'rgba(70,90,40,0.35)'; g.beginPath(); g.arc(0, 0, r, 0, TAU); g.fill(); }); }
    leaf(1100, [[122, 74, 34], [150, 104, 48], [104, 88, 42], [176, 122, 56], [74, 53, 32], [140, 60, 30]], 16, 24, false);
    for (let i = 0; i < 60; i++) { const x = rnd() * n, y = rnd() * n, a = rnd() * TAU, l = 20 + rnd() * 50; wrapDraw(gc, n, x, y, l, g => { g.rotate(a); g.strokeStyle = 'rgb(60,42,28)'; g.lineWidth = 2 + rnd() * 2; g.beginPath(); g.moveTo(0, 0); g.lineTo(l, 0); g.stroke(); }); wrapDraw(gh, n, x, y, l, g => { g.rotate(a); g.strokeStyle = '#c8c8c8'; g.lineWidth = 3; g.beginPath(); g.moveTo(0, 0); g.lineTo(l, 0); g.stroke(); }); }
  }
  if (kind === 'bamboo') {
    for (let i = 0; i < 80; i++) { const x = rnd() * n, y = rnd() * n, r = 12 + rnd() * 30; wrapDraw(gc, n, x, y, r, g => { g.fillStyle = 'rgba(60,96,40,0.4)'; g.beginPath(); g.arc(0, 0, r, 0, TAU); g.fill(); }); }
    leaf(1300, [[168, 138, 74], [140, 112, 60], [110, 130, 60], [190, 160, 90], [90, 70, 40]], 20, 34, true);
  }
  if (kind === 'desert') {
    for (let i = 0; i < 500; i++) { const x = rnd() * n, y = rnd() * n, r = 1 + rnd() * 3; const c = mixC([150, 120, 90], [90, 80, 70], rnd()); wrapDraw(gc, n, x, y, r, g => { g.fillStyle = rgb(c); g.beginPath(); g.arc(0, 0, r, 0, TAU); g.fill(); }); wrapDraw(gh, n, x, y, r, g => { g.fillStyle = '#e0e0e0'; g.beginPath(); g.arc(0, 0, r, 0, TAU); g.fill(); }); }
  }
  if (kind === 'sea') {
    for (let i = 0; i < 260; i++) { const x = rnd() * n, y = rnd() * n, r = 2 + rnd() * 5; wrapDraw(gc, n, x, y, r, g => { g.fillStyle = `rgba(245,240,225,0.8)`; g.beginPath(); g.ellipse(0, 0, r, r * 0.6, rnd() * 3, 0, TAU); g.fill(); }); }
  }
  if (kind === 'den') {
    for (let i = 0; i < 1600; i++) { const x = rnd() * n, y = rnd() * n, a = rnd() * TAU, l = 10 + rnd() * 25; const c = mixC([150, 130, 80], [110, 96, 60], rnd()); wrapDraw(gc, n, x, y, l, g => { g.rotate(a); g.strokeStyle = rgb(c); g.lineWidth = 1.5; g.beginPath(); g.moveTo(0, 0); g.quadraticCurveTo(l * 0.5, 3, l, 0); g.stroke(); }); }
  }
  return { map: col, normal: heightToNormal(hgt, 3) };
}

function barkTexture(base = [92, 70, 50]) {
  const c = mkCanvas(256, 512), g = c.getContext('2d');
  g.fillStyle = rgb(base); g.fillRect(0, 0, 256, 512);
  const r = mulberry32(9);
  for (let i = 0; i < 260; i++) {
    const x = r() * 256, w = 2 + r() * 6, l = mixC(base, r() > 0.5 ? [30, 22, 16] : [150, 130, 110], r() * 0.6);
    g.strokeStyle = rgb(l); g.lineWidth = w; g.beginPath(); g.moveTo(x, 0);
    for (let y = 0; y <= 512; y += 32) g.lineTo(x + (r() - 0.5) * 8, y);
    g.stroke();
  }
  const t = new THREE.CanvasTexture(c); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.colorSpace = THREE.SRGBColorSpace; return t;
}

function makeRockGeo(seed, flat = 0.65, detail = 24) {
  let g = new THREE.IcosahedronGeometry(1, detail); g.deleteAttribute('uv'); g.deleteAttribute('normal'); g = ADDONS.BufferGeometryUtils.mergeVertices(g, 1e-4);
  const p = g.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
    const d = 1 + 0.28 * (vnoise(x * 1.3 + seed, y * 1.3 + z, seed) + vnoise(z * 1.3, x * 1.3 + seed * 0.3, seed + 1) - 1)
      + 0.10 * (vnoise(x * 3.7 + z * 2, y * 3.7, seed + 2) - 0.5) + 0.05 * (vnoise(x * 9 + z * 5, y * 9 - z * 4, seed + 4) - 0.5);
    p.setXYZ(i, x * d, y * d * flat, z * d);
  }
  g.computeVertexNormals();
  return g;
}

function grassGeometry(count, area, avoidR, rnd, hf, colors, hmin = 0.3, hmax = 0.9) {
  const pos = [], col = [];
  for (let i = 0; i < count; i++) {
    const clumpX = (rnd() - 0.5) * area, clumpZ = (rnd() - 0.5) * area;
    if (Math.hypot(clumpX, clumpZ) < avoidR) continue;
    for (let b = 0; b < 8; b++) {
      const x = clumpX + (rnd() - 0.5) * 0.8, z = clumpZ + (rnd() - 0.5) * 0.8, y = hf(x, z);
      const h = hmin + rnd() * (hmax - hmin), a = rnd() * TAU, w = 0.035 + rnd() * 0.03, bend = (rnd() - 0.2) * 0.5;
      const dx = Math.cos(a) * w, dz = Math.sin(a) * w, bx = Math.sin(a) * bend * h, bz = Math.cos(a) * bend * h;
      const c = colors[(rnd() * colors.length) | 0];
      pos.push(x - dx, y, z - dz, x + dx, y, z + dz, x + bx, y + h, z + bz);
      const cb = mulC(c, 0.55), ct = mulC(c, 1.1);
      for (const cc of [cb, cb, ct]) col.push(...cc.map(v => (clamp(v, 0, 255) / 255) ** 2.2));
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  g.computeVertexNormals();
  return g;
}

// ================================================================ World
class World {
  constructor(renderer, scene, camera) {
    this.renderer = renderer; this.scene = scene; this.camera = camera;
    this.night = false; this.season = 'summer'; this.time = 0;
    this.habs = {}; this.cur = null;
    this.sunDir = new V3(0.45, 0.8, 0.35).normalize();
    this._lights(); this._sky();
    this.fx = new Particles(900, { additive: true });
    this.dust = new Particles(700);
    this.weather = new Particles(3000);
    scene.add(this.fx.points, this.dust.points, this.weather.points);
    this.extras = new THREE.Group(); scene.add(this.extras);
    this._leaves();
    this.weatherKind = null;
    this.snowCover = 0;
  }

  _lights() {
    const s = this.scene;
    this.hemi = new THREE.HemisphereLight(0xcfe3ff, 0x4a4030, 0.9); s.add(this.hemi);
    const sun = this.sun = new THREE.DirectionalLight(0xfff1d6, 3);
    sun.castShadow = true;
    sun.shadow.mapSize.set(4096, 4096);
    sun.shadow.bias = -0.00012; sun.shadow.normalBias = 0.012;
    sun.shadow.camera.near = 10; sun.shadow.camera.far = 110;
    s.add(sun, sun.target);
    this.fill = new THREE.DirectionalLight(0x9ab8ff, 0.4); s.add(this.fill);
    this.setShadowSize(14);
  }
  setShadowSize(h) { const c = this.sun.shadow.camera; c.left = c.bottom = -h; c.right = c.top = h; c.updateProjectionMatrix(); }

  _sky() {
    this.skyU = {
      top: { value: new THREE.Color() }, horizon: { value: new THREE.Color() }, bottom: { value: new THREE.Color() },
      sunDir: { value: this.sunDir }, sunCol: { value: new THREE.Color(1, 0.95, 0.85) }, sunAmt: { value: 1 },
    };
    Object.assign(this.skyU, { uKind: { value: 0 }, uCloud: { value: 0 }, uEnv: { value: 0 } });
    const m = new THREE.ShaderMaterial({
      uniforms: this.skyU, side: THREE.BackSide, depthWrite: false, fog: false,
      vertexShader: `varying vec3 vD; void main(){ vD=position; vec4 p=projectionMatrix*modelViewMatrix*vec4(position,1.0); gl_Position=p.xyww; }`,
      fragmentShader: SKY_FS,
    });
    this.envScene = new THREE.Scene(); this.envScene.add(new THREE.Mesh(new THREE.SphereGeometry(50, 48, 32), new THREE.ShaderMaterial({ uniforms: this.skyU, side: THREE.BackSide, depthWrite: false, vertexShader: `varying vec3 vD; void main(){ vD=position; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.0); }`, fragmentShader: SKY_FS })));
    this.sky = new THREE.Mesh(new THREE.SphereGeometry(400, 32, 16), m);
    this.sky.renderOrder = -10;
    this.scene.add(this.sky);
    const sp = [], r = mulberry32(2);
    for (let i = 0; i < 1500; i++) { const u = r() * TAU, v = r() * 0.9 + 0.05; const y = v, rr = Math.sqrt(1 - y * y); sp.push(Math.cos(u) * rr * 380, y * 380, Math.sin(u) * rr * 380); }
    const sg = new THREE.BufferGeometry(); sg.setAttribute('position', new THREE.Float32BufferAttribute(sp, 3));
    this.stars = new THREE.Points(sg, new THREE.PointsMaterial({ color: 0xffffff, size: 1.3, sizeAttenuation: false, fog: false, transparent: true, opacity: 0.85 }));
    this.stars.visible = false;
    this.scene.add(this.stars);
    this.moon = new THREE.Mesh(new THREE.SphereGeometry(8, 24, 16), new THREE.MeshBasicMaterial({ color: 0xf0f0e0, fog: false }));
    this.moon.visible = false; this.scene.add(this.moon);
  }

  _leaves() {
    const geo = new THREE.PlaneGeometry(0.28, 0.2);
    const m = new THREE.MeshStandardMaterial({ side: THREE.DoubleSide, roughness: 0.8 });
    this.leafIM = new THREE.InstancedMesh(geo, m, 160);
    this.leafData = [];
    const cols = [0xc86a28, 0xd89a38, 0xa04a20, 0xe0b048, 0x8a5a2a];
    for (let i = 0; i < 160; i++) { this.leafIM.setColorAt(i, new THREE.Color(cols[i % 5])); this.leafData.push({ p: new V3(0, -99, 0), r: new V3(), w: new V3(rand(-2, 2), rand(-2, 2), rand(-2, 2)) }); }
    this.leafIM.visible = false; this.leafIM.castShadow = true;
    this.scene.add(this.leafIM);
  }

  /** 用当前天空重新生成环境反射：鳞片与眼睛映出的就是所处的环境 */
  bakeEnv() {
    const u = this.skyU; u.uEnv.value = 1; const rt = App.pmrem.fromScene(this.envScene, 0.02, 0.1, 100); u.uEnv.value = 0;
    this.envRT?.dispose(); this.envRT = rt; this.scene.environment = rt.texture;
  }

  heightAt(x, z) { return this.cur ? this.cur.heightAt(x, z) : 0; }

  // ============================================================ 栖息地
  getHab(id) {
    if (!this.habs[id]) {
      const b = { forest: () => this._forest(), desert: () => this._desert(), bamboo: () => this._bamboo(), ocean: () => this._ocean(), studio: () => this._studio() }[id];
      this.habs[id] = b();
      this.habs[id].group.visible = false;
      this.scene.add(this.habs[id].group);
    }
    return this.habs[id];
  }

  setHabitat(id, habObj) {
    const h = habObj || this.getHab(id);
    for (const k in this.habs) if (this.habs[k] !== h) this.habs[k].group.visible = false;
    if (this.den && this.den !== h) this.den.group.visible = false;
    h.group.visible = true;
    this.cur = h;
    this.clearTracks();
    this.applyLighting();
  }

  _terrain(hf, kind, size = 170, seg = 260) {
    const g = new THREE.PlaneGeometry(size, size, seg, seg); g.rotateX(-Math.PI / 2);
    const p = g.attributes.position;
    for (let i = 0; i < p.count; i++) { // 网格向中心加密
      const w = v => Math.sign(v) * Math.pow(Math.abs(v) / (size / 2), 1.5) * size / 2, x = w(p.getX(i)), z = w(p.getZ(i)); p.setXYZ(i, x, hf(x, z), z);
    }
    g.computeVertexNormals();
    const m = new THREE.Mesh(g, groundMat(kind)); m.receiveShadow = true; m.userData.temp = 0.18;
    return m;
  }

  _bumps(list) {
    return (x, z) => {
      let h = 0;
      for (const b of list) { const d = Math.hypot((x - b.x) / b.sx, (z - b.z) / b.sz); if (d < 1) h = Math.max(h, b.h * smoothstep(1, b.flat, d)); }
      return h;
    };
  }

  _rock(parent, x, z, sx, sy, sz, tex, seed, hf, sink = 0.3) {
    const m = new THREE.Mesh(makeRockGeo(seed), tex);
    m.scale.set(sx, sy, sz); m.position.set(x, hf(x, z) - sy * sink, z); m.rotation.y = seed;
    m.castShadow = m.receiveShadow = true; m.userData.temp = 0.25;
    parent.add(m); return m;
  }

  _forest() {
    const g = new THREE.Group(), rnd = mulberry32(11);
    const baskRock = { x: 9, z: -7, sx: 4.2, sz: 3.2, h: 0.9, flat: 0.55 };
    const bump = this._bumps([baskRock]);
    const hf = (x, z) => { const r = Math.hypot(x, z); return (fbm(x * 0.035, z * 0.035, 3, 1) - 0.5) * 3.2 * smoothstep(14, 34, r) + (fbm(x * 0.12, z * 0.12, 2, 2) - 0.5) * 0.4 + bump(x, z); };
    g.add(this._terrain(hf, 'forest'));
    const rt = rockMat('gray');
    const br = this._rock(g, baskRock.x, baskRock.z, baskRock.sx * 1.02, 1.3, baskRock.sz * 1.02, rt, 3.3, (x, z) => hf(x, z) - baskRock.h, 0.3);
    br.userData.temp = 0.55;
    const obstacles = [], occluders = [];
    for (let i = 0; i < 16; i++) {
      const a = rnd() * TAU, r = 16 + rnd() * 30, x = Math.cos(a) * r, z = Math.sin(a) * r, s = 0.8 + rnd() * 2.2;
      this._rock(g, x, z, s * 1.3, s, s, rt, i * 1.7, hf); obstacles.push({ x, z, r: s * 1.3 });
    }
    for (const [x, z, a, l, r] of [[-12, 8, 0.6, 9, 0.7], [15, 12, -0.3, 7, 0.55], [-6, -17, 1.4, 10, 0.8]]) {
      const lg = new THREE.CylinderGeometry(r, r * 1.12, l, 40, 40); const p = lg.attributes.position;
      for (let i = 0; i < p.count; i++) { const k = 1 + .12 * (vnoise(p.getX(i) * 2 + x, p.getY(i) * .8 + p.getZ(i), 3) - .5); p.setX(i, p.getX(i) * k); p.setZ(i, p.getZ(i) * k); } lg.computeVertexNormals();
      const log = new THREE.Mesh(lg, barkMat());
      log.rotation.set(0, a, Math.PI / 2); log.position.set(x, hf(x, z) + r * 0.7, z);
      log.castShadow = log.receiveShadow = true; g.add(log);
      obstacles.push({ x, z, r: l * 0.45 });
    }
    for (let i = 0; i < 26; i++) {
      const a = rnd() * TAU, r = 21 + rnd() * 42, x = Math.cos(a) * r, z = Math.sin(a) * r, rr = 0.8 + rnd() * 1.3;
      const t = new THREE.Mesh(trunkGeo(rr, 42, i * 1.7), barkMat());
      t.position.set(x, hf(x, z) - .4, z); t.castShadow = t.receiveShadow = true; g.add(t);
      obstacles.push({ x, z, r: rr * 1.9 }); occluders.push({ m: t, x, z, r: rr * 1.7 });
    }
    g.add(fernField(60, 17, 46, rnd, hf, [0x8fb24a, 0x6f9a3c, 0xa6bf58]));
    g.add(grassField(1100, 8, 44, rnd, hf, [0x8aa04a, 0x6f8c3a, 0xa8a860], .35, 1.05));
    g.add(leafLitter(hf, rnd, { r: 28, kinds: [['ovate', .62, .95, 3000, [0x8a5a30, 0xa6713a, 0x6b4526, 0xb98a4e, 0x7a4a28]], ['oak', .72, 1.05, 2200, [0x7d5430, 0x94623a, 0x5e3f26, 0xa4804e, 0x8c4a26]]] }));
    g.add(twigs(260, 26, rnd, hf, 0x5c4632, .8, 2.6), pebbles(260, 26, rnd, hf, rockMat('gray'), .05, .28));
    const mush = new THREE.MeshStandardMaterial({ color: 0xc8a070, roughness: 0.7 }), stem = new THREE.MeshStandardMaterial({ color: 0xeee0c8 });
    for (let i = 0; i < 14; i++) {
      const x = (rnd() - 0.5) * 40, z = (rnd() - 0.5) * 40; if (Math.hypot(x, z) < 6) continue;
      const s = 0.15 + rnd() * 0.2, y = hf(x, z);
      const st = new THREE.Mesh(new THREE.CylinderGeometry(s * 0.25, s * 0.3, s * 1.4, 8), stem); st.position.set(x, y + s * 0.7, z); g.add(st);
      const cp = new THREE.Mesh(new THREE.SphereGeometry(s, 14, 8, 0, TAU, 0, Math.PI / 2), mush); cp.position.set(x, y + s * 1.3, z); cp.scale.y = 0.6; g.add(cp);
    }
    return {
      id: 'forest', group: g, occluders, heightAt: hf, roam: 22, center: new V3(0, 0, 0), obstacles,
      spots: { bask: new V3(baskRock.x, 0, baskRock.z), rub: { x: 16, z: -3 }, nest: new V3(-5, 0, 4) },
      sky: { top: 0x5f93d0, horizon: 0xd6e4e0, bottom: 0x3a4230, fog: 0xbfd0c4, near: 45, far: 150 },
      light: { sun: 5.2, hemi: 0.25, sunCol: 0xffe2b8 }, env: 1.0,
    };
  }

  _desert() {
    const g = new THREE.Group(), rnd = mulberry32(21);
    const baskRock = { x: -9, z: 6, sx: 3.8, sz: 2.8, h: 0.8, flat: 0.5 };
    const bump = this._bumps([baskRock]);
    const hf = (x, z) => {
      const r = Math.hypot(x, z);
      const dune = (Math.sin(x * 0.075 + fbm(x * 0.02, z * 0.02, 2, 4) * 5) * 0.5 + 0.5) * 3.2 * smoothstep(12, 36, r);
      return dune + (fbm(x * 0.05, z * 0.05, 3, 6) - 0.5) * 0.9 + bump(x, z);
    };
    this._trackLayer();
    g.add(this._terrain(hf, 'desert'));
    const rt = rockMat('red');
    const br = this._rock(g, baskRock.x, baskRock.z, baskRock.sx * 1.02, 1.1, baskRock.sz * 1.02, rt, 5.1, (x, z) => hf(x, z) - baskRock.h, 0.3);
    br.userData.temp = 0.7;
    const obstacles = [];
    for (let i = 0; i < 14; i++) {
      const a = rnd() * TAU, r = 15 + rnd() * 30, x = Math.cos(a) * r, z = Math.sin(a) * r, s = 0.7 + rnd() * 2.5;
      this._rock(g, x, z, s * 1.4, s * 0.9, s, rt, i * 2.3, hf); obstacles.push({ x, z, r: s * 1.4 });
    }
    // 仙人掌（萨瓜罗）
    const cactMat = new THREE.MeshStandardMaterial({ color: 0x5c7a4a, roughness: 0.75 });
    const ribbed = (r, h) => {
      const geo = new THREE.CylinderGeometry(r, r, h, 144, 8);
      const p = geo.attributes.position;
      for (let i = 0; i < p.count; i++) { const x = p.getX(i), z = p.getZ(i), a = Math.atan2(z, x), k = 1 + 0.10 * Math.pow(Math.abs(Math.cos(a * 9)), .7) - .05; p.setX(i, x * k); p.setZ(i, z * k); }
      geo.computeVertexNormals(); return geo;
    };
    for (let i = 0; i < 6; i++) {
      const a = rnd() * TAU, r = 18 + rnd() * 30, x = Math.cos(a) * r, z = Math.sin(a) * r, h = 5 + rnd() * 5, cr = 0.45 + rnd() * 0.2;
      const c = new THREE.Group(); c.position.set(x, hf(x, z), z);
      const t = new THREE.Mesh(ribbed(cr, h), cactMat); t.position.y = h / 2; c.add(t);
      const cap = new THREE.Mesh(new THREE.SphereGeometry(cr * 1.05, 24, 12, 0, TAU, 0, Math.PI / 2), cactMat); cap.position.y = h; c.add(cap);
      for (let k = 0; k < 2; k++) {
        const sd = k ? -1 : 1, ay = h * (0.35 + rnd() * 0.25), ah = 1.5 + rnd() * 2;
        const curve = new THREE.CatmullRomCurve3([new V3(0, ay, 0), new V3(sd * 1.2, ay - 0.2, 0), new V3(sd * 1.5, ay + 0.6, 0), new V3(sd * 1.5, ay + ah, 0)]);
        c.add(new THREE.Mesh(new THREE.TubeGeometry(curve, 20, cr * 0.65, 16), cactMat));
        const ac = new THREE.Mesh(new THREE.SphereGeometry(cr * 0.66, 16, 8, 0, TAU, 0, Math.PI / 2), cactMat); ac.position.set(sd * 1.5, ay + ah, 0); c.add(ac);
      }
      c.rotation.y = rnd() * TAU; c.traverse(o => { if (o.isMesh) o.castShadow = true; }); g.add(c);
      obstacles.push({ x, z, r: 2 });
    }
    const sh = shrubField(26, 11, 46, rnd, hf); g.add(sh); for (const o of sh.userData.pts) obstacles.push(o);
    g.add(grassField(420, 9, 44, rnd, hf, [0xd8c078, 0xc4a860, 0xb09a5c], .3, .8, { blades: 12, w: .02, wind: .07 }));
    g.add(pebbles(900, 30, rnd, hf, new THREE.MeshStandardMaterial({ roughness: .9 }), .035, .22, [0xa88664, 0x8c6a50, 0xc0a080, 0x6e5a4a]), twigs(60, 26, rnd, hf, 0x9a8468, .6, 1.8, .028));
    return {
      id: 'desert', group: g, heightAt: hf, roam: 22, center: new V3(0, 0, 0), obstacles, tracks: true,
      spots: { bask: new V3(baskRock.x, 0, baskRock.z), rub: { x: 17, z: 4 }, nest: new V3(5, 0, -4) },
      sky: { top: 0x3a78d0, horizon: 0xf0dcc0, bottom: 0x8a7050, fog: 0xead8b8, near: 55, far: 170 },
      light: { sun: 4.3, hemi: 0.15, sunCol: 0xffe6c0 }, env: .85,
    };
  }

  _bamboo() {
    const g = new THREE.Group(), rnd = mulberry32(31);
    const hf = (x, z) => { const r = Math.hypot(x, z); return (fbm(x * 0.04, z * 0.04, 3, 7) - 0.5) * 2.6 * smoothstep(12, 30, r) + (fbm(x * 0.13, z * 0.13, 2, 8) - 0.5) * 0.35; };
    g.add(this._terrain(hf, 'bamboo'));
    const c = mkCanvas(64, 256), cg = c.getContext('2d');
    const grd = cg.createLinearGradient(0, 0, 64, 0);
    grd.addColorStop(0, '#4f7a2c'); grd.addColorStop(0.5, '#86a846'); grd.addColorStop(1, '#4a7028');
    cg.fillStyle = grd; cg.fillRect(0, 0, 64, 256);
    cg.fillStyle = 'rgba(230,236,200,0.55)'; cg.fillRect(0, 232, 64, 10);
    cg.fillStyle = '#3c5a20'; cg.fillRect(0, 246, 64, 10);
    for (let i = 0; i < 40; i++) { cg.fillStyle = `rgba(40,70,20,${Math.random() * 0.2})`; cg.fillRect(Math.random() * 64, 0, 2, 256); }
    const btex = new THREE.CanvasTexture(c); btex.wrapS = btex.wrapT = THREE.RepeatWrapping; btex.colorSpace = THREE.SRGBColorSpace;
    const obstacles = [], occluders = [];
    const stalk = (x, z, r, h) => {
      const t = btex.clone(); t.needsUpdate = true; t.repeat.set(1, h / 1.8);
      const m = new THREE.Mesh(new THREE.CylinderGeometry(r, r * 1.05, h, 16, 1), new THREE.MeshStandardMaterial({ map: t, roughness: 0.55 }));
      m.position.set(x, hf(x, z) + h / 2 - 0.2, z); m.castShadow = true; m.receiveShadow = true; g.add(m);
      obstacles.push({ x, z, r: r + 0.4 }); occluders.push({ m, x, z, r });
      return m;
    };
    const perchStalk = new V3(3, 0, -5);
    stalk(perchStalk.x, perchStalk.z, 0.32, 38);
    for (let i = 0; i < 70; i++) {
      const a = rnd() * TAU, r = 9 + rnd() * 45, x = Math.cos(a) * r, z = Math.sin(a) * r;
      const n = 1 + (rnd() * 4 | 0);
      for (let k = 0; k < n; k++) stalk(x + (rnd() - 0.5) * 2, z + (rnd() - 0.5) * 2, 0.2 + rnd() * 0.2, 30 + rnd() * 15);
    }
    // 叶片
    const lc = mkCanvas(64, 256), lg = lc.getContext('2d');
    lg.fillStyle = '#5a8a30'; lg.beginPath(); lg.moveTo(32, 0); lg.quadraticCurveTo(64, 128, 32, 256); lg.quadraticCurveTo(0, 128, 32, 0); lg.fill();
    lg.strokeStyle = '#3a6a20'; lg.lineWidth = 2; lg.beginPath(); lg.moveTo(32, 4); lg.lineTo(32, 250); lg.stroke();
    const ltex = new THREE.CanvasTexture(lc); ltex.colorSpace = THREE.SRGBColorSpace;
    const leafIM = new THREE.InstancedMesh(new THREE.PlaneGeometry(0.28, 1.1), new THREE.MeshStandardMaterial({ map: ltex, alphaTest: 0.4, side: THREE.DoubleSide, roughness: 0.6 }), 900);
    const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler();
    for (let i = 0; i < 900; i++) {
      const a = rnd() * TAU, r = 6 + rnd() * 40;
      const x = Math.cos(a) * r, z = Math.sin(a) * r, y = hf(x, z) + 2.5 + rnd() * 9;
      e.set(rnd() * 1.2 - 0.3, rnd() * TAU, rnd() * 0.8); q.setFromEuler(e);
      m4.compose(new V3(x, y, z), q, new V3(1, 1, 1)); leafIM.setMatrixAt(i, m4);
      leafIM.setColorAt(i, new THREE.Color().setHSL(0.24 + rnd() * 0.06, 0.5, 0.3 + rnd() * 0.2));
    }
    leafIM.castShadow = true; g.add(leafIM);
    // 栖枝：从竹竿横伸出的一根细竹枝
    const by = 2.7, b0 = new V3(perchStalk.x, hf(perchStalk.x, perchStalk.z) + by, perchStalk.z), b1 = b0.clone().add(new V3(11, 0.5, 2));
    const br = 0.17;
    const brMesh = new THREE.Mesh(new THREE.CylinderGeometry(br * 0.8, br, b0.distanceTo(b1), 14), new THREE.MeshStandardMaterial({ map: btex, roughness: 0.6 }));
    brMesh.position.copy(b0).lerp(b1, 0.5);
    brMesh.quaternion.setFromUnitVectors(UP, new V3().subVectors(b1, b0).normalize());
    brMesh.castShadow = brMesh.receiveShadow = true; g.add(brMesh);
    for (let i = 0; i < 26; i++) {
      const f = 0.3 + (i / 26) * 0.7, p = b0.clone().lerp(b1, f);
      const lm = new THREE.Mesh(new THREE.PlaneGeometry(0.3, 1.1), new THREE.MeshStandardMaterial({ map: ltex, alphaTest: 0.4, side: THREE.DoubleSide, color: 0xa8d080 }));
      lm.position.copy(p).add(new V3(0, (i % 2 ? -0.5 : 0.45), (i % 3 - 1) * 0.35)); lm.rotation.set((i % 2 ? 2.6 : 0.4), rnd() * 3, rnd() - 0.5); g.add(lm);
    }
    g.add(fernField(56, 10.5, 40, rnd, hf, [0x8fb84a, 0x78a83c, 0xa8c458]));
    g.add(grassField(700, 6, 36, rnd, hf, [0x8fb04a, 0x78a040, 0xb0b868], .3, .9));
    g.add(leafLitter(hf, rnd, { r: 26, kinds: [['long', .50, 1.25, 5200, [0xb89a5c, 0xa08048, 0xc8b078, 0x8c7040, 0x9aa050]]] }));
    g.add(twigs(140, 24, rnd, hf, 0x8a7a50, .8, 2.6), pebbles(160, 24, rnd, hf, rockMat('gray'), .05, .26));
    const rt = rockMat('gray');
    for (let i = 0; i < 10; i++) { const a = rnd() * TAU, r = 12 + rnd() * 25, s = 0.6 + rnd() * 1.4; this._rock(g, Math.cos(a) * r, Math.sin(a) * r, s * 1.3, s, s, rt, i * 3.1, hf); }
    return {
      id: 'bamboo', group: g, occluders, heightAt: hf, roam: 16, center: new V3(2, 0, 3), obstacles,
      perch: { stalk: new V3(perchStalk.x, hf(perchStalk.x, perchStalk.z), perchStalk.z), stalkR: 0.32, b0, b1, r: br },
      spots: { bask: new V3(-6, 0, 6), rub: { x: -9, z: -6 }, nest: new V3(-4, 0, 6) },
      sky: { top: 0x88aec8, horizon: 0xd6e6d4, bottom: 0x405030, fog: 0xbcd0bc, near: 22, far: 95 },
      light: { sun: 4.6, hemi: 0.25, sunCol: 0xfff0cc }, env: 1.05,
    };
  }

  _ocean() {
    const g = new THREE.Group(), rnd = mulberry32(41);
    const hf = (x, z) => (fbm(x * 0.04, z * 0.04, 3, 3) - 0.5) * 3 + (fbm(x * 0.2, z * 0.2, 2, 5) - 0.5) * 0.3;
    g.add(this._terrain(hf, 'sea'));
    const surfY = 15;
    // 水面
    const wc = mkCanvas(256, 256), wg = wc.getContext('2d'), wi = wg.createImageData(256, 256);
    for (let y = 0; y < 256; y++) for (let x = 0; x < 256; x++) { const h = fbmP(x / 32, y / 32, 8, 4, 6) * 255; const k = (y * 256 + x) * 4; wi.data[k] = wi.data[k + 1] = wi.data[k + 2] = h; wi.data[k + 3] = 255; }
    wg.putImageData(wi, 0, 0);
    this.waterN = repTex(heightToNormal(wc, 6), 12, false);
    const water = new THREE.Mesh(new THREE.PlaneGeometry(420, 420), new THREE.MeshPhysicalMaterial({ color: 0x7fd0e0, normalMap: this.waterN, normalScale: new THREE.Vector2(0.6, 0.6), roughness: 0.05, transparent: true, opacity: 0.72, side: THREE.DoubleSide, envMapIntensity: 1.5 }));
    water.rotation.x = -Math.PI / 2; water.position.y = surfY; g.add(water);
    // 光束：两端与边缘都渐隐的片状光
    const rc = mkCanvas(64, 128), rx = rc.getContext('2d'), ri = rx.createImageData(64, 128);
    for (let y = 0; y < 128; y++) for (let x = 0; x < 64; x++) { const a = Math.pow(Math.sin(Math.PI * (x + .5) / 64), 2) * Math.pow(1 - y / 128, 1.3) * smoothstep(0, .06, y / 128), k = (y * 64 + x) * 4; ri.data[k] = ri.data[k + 1] = ri.data[k + 2] = 255 * a; ri.data[k + 3] = 255; } rx.putImageData(ri, 0, 0);
    const rayT = new THREE.CanvasTexture(rc);
    this.rays = [];
    for (let i = 0; i < 22; i++) {
      const r = new THREE.Mesh(new THREE.PlaneGeometry(1.5 + rnd() * 3, surfY * 1.25), new THREE.MeshBasicMaterial({ map: rayT, color: 0x9fe8ff, transparent: true, opacity: 0.1, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, fog: false }));
      r.position.set(rand(-25, 25), surfY * .48, rand(-25, 25)); r.rotation.set(.12, rnd() * TAU, .22); r.userData.noCast = true;
      g.add(r); this.rays.push(r);
    }
    // 珊瑚
    const obstacles = [];
    const coralCols = [0xe06a5a, 0xf0a040, 0xb05ab0, 0xf2d0a0, 0x60b0a0, 0xe87aa0];
    const branch = (parent, p, dir, len, r, depth, mat) => {
      const end = p.clone().addScaledVector(dir, len);
      const m = new THREE.Mesh(new THREE.CylinderGeometry(r * 0.75, r, len, 7), mat);
      m.position.copy(p).lerp(end, 0.5); m.quaternion.setFromUnitVectors(UP, dir); parent.add(m);
      if (depth <= 0) { const tip = new THREE.Mesh(new THREE.SphereGeometry(r * 0.8, 8, 6), mat); tip.position.copy(end); parent.add(tip); return; }
      for (let k = 0; k < 2 + (rnd() * 2 | 0); k++) {
        const nd = dir.clone().add(new V3(rnd() - 0.5, rnd() * 0.3, rnd() - 0.5).multiplyScalar(1.1)).normalize();
        branch(parent, end, nd, len * 0.75, r * 0.72, depth - 1, mat);
      }
    };
    for (let i = 0; i < 26; i++) {
      const a = rnd() * TAU, r = 9 + rnd() * 30, x = Math.cos(a) * r, z = Math.sin(a) * r;
      const grp = new THREE.Group(); grp.position.set(x, hf(x, z) - 0.1, z);
      const mat = new THREE.MeshStandardMaterial({ color: coralCols[i % coralCols.length], roughness: 0.7, emissive: coralCols[i % coralCols.length], emissiveIntensity: 0.08 });
      if (i % 3 === 0) { const b = new THREE.Mesh(makeRockGeo(i, 0.7), mat); b.scale.setScalar(0.8 + rnd()); b.position.y = 0.3; grp.add(b); }
      else branch(grp, new V3(0, 0, 0), UP.clone(), 0.9 + rnd() * 0.6, 0.18, 3, mat);
      grp.traverse(o => { if (o.isMesh) o.castShadow = true; }); g.add(grp);
      obstacles.push({ x, z, r: 1.5 });
    }
    const rt = rockMat('sea');
    for (let i = 0; i < 12; i++) { const a = rnd() * TAU, r = 14 + rnd() * 30, s = 1 + rnd() * 2.5; const x = Math.cos(a) * r, z = Math.sin(a) * r; this._rock(g, x, z, s * 1.4, s, s * 1.1, rt, i * 1.3, hf); obstacles.push({ x, z, r: s * 1.4 }); }
    g.add(grassField(900, 5, 40, rnd, hf, [0x5f8a34, 0x789c40, 0x4c7430], .8, 2.2, { blades: 7, w: .05, wind: .5, freq: .8 }));
    g.add(pebbles(500, 30, rnd, hf, new THREE.MeshStandardMaterial({ roughness: .8 }), .04, .22, [0xe8e0cc, 0xb8a890, 0xd8b8a0, 0x8c9088]));
    this.kelp = [];
    const kelpMat = new THREE.MeshStandardMaterial({ color: 0x6f7a2a, side: THREE.DoubleSide, roughness: 0.55 });
    for (let i = 0; i < 34; i++) {
      const a = rnd() * TAU, r = 12 + rnd() * 30, x = Math.cos(a) * r, z = Math.sin(a) * r, h = 5 + rnd() * 7;
      const geo = new THREE.PlaneGeometry(0.62, h, 4, 40); geo.translate(0, h / 2, 0); const p = geo.attributes.position;
      for (let k = 0; k < p.count; k++) { const u = p.getX(k) / .31, y = p.getY(k); p.setX(k, p.getX(k) * (.55 + .45 * Math.sin(Math.PI * Math.min(1, y / h + .12)))); p.setZ(k, Math.sin(y * 4 + u) * .10 * Math.abs(u) + u * u * .08); } geo.computeVertexNormals();
      const m = new THREE.Mesh(geo, kelpMat); m.position.set(x, hf(x, z), z); m.rotation.y = rnd() * 3; m.castShadow = true;
      m.userData.base = geo.attributes.position.array.slice(); m.userData.ph = rnd() * 6;
      g.add(m); this.kelp.push(m);
    }
    // 鱼群
    this.fish = new THREE.InstancedMesh(fishGeo(), new THREE.MeshPhysicalMaterial({ vertexColors: true, metalness: 0.25, roughness: 0.32, side: THREE.DoubleSide, clearcoat: .4 }), 40); this.fish.castShadow = true;
    this.fishData = Array.from({ length: 40 }, () => ({ o: new V3(rand(-3, 3), rand(-1.5, 1.5), rand(-3, 3)), ph: rnd() * TAU }));
    g.add(this.fish);
    return {
      id: 'ocean', group: g, heightAt: hf, roam: 20, center: new V3(0, 0, 0), obstacles, water: true, surfY,
      swimMin: 2.5, swimMax: 11, spots: { bask: new V3(0, 0, 0), rub: { x: 10, z: -8 }, nest: new V3(0, 0, 0) },
      sky: { top: 0x0e5a78, horizon: 0x1a7890, bottom: 0x06304a, fog: 0x0f5d73, density: 0.028 },
      light: { sun: 3.0, hemi: 0.7, sunCol: 0xd8f4ff }, env: 1.2,
    };
  }

  // 影棚：深色无缝背景 + 三点布光，专看模型
  _studio() {
    const g = new THREE.Group();
    const c = mkCanvas(512, 512), x = c.getContext('2d'), gr = x.createRadialGradient(256, 256, 0, 256, 256, 256); gr.addColorStop(0, '#5a5b5c'); gr.addColorStop(.16, '#4a4b4c'); gr.addColorStop(.42, '#232425'); gr.addColorStop(1, '#101112'); x.fillStyle = gr; x.fillRect(0, 0, 512, 512);
    const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace;
    const f = new THREE.Mesh(new THREE.CircleGeometry(60, 96), new THREE.MeshStandardMaterial({ map: t, roughness: .62 })); f.rotation.x = -Math.PI / 2; f.receiveShadow = true; g.add(f);
    return { id: 'studio', studio: true, group: g, heightAt: () => 0, roam: 9, center: new V3(0, 0, 0), obstacles: [], spots: {}, surfY: 60, swimMin: 2.5, swimMax: 5,
      sky: { top: 0x4a525c, horizon: 0x1a1e23, bottom: 0x0b0d10, fog: 0x17191b, near: 9, far: 40 }, light: { sun: 4.6, hemi: 0.35, sunCol: 0xfff0e0 }, env: 1.5 };
  }

  // 沙地足迹层
  _trackLayer() { // 足迹写进一张图，由沙地材质当作真实凹陷来渲染
    const n = 2048;
    this.trackC = mkCanvas(n, n); this.trackG = this.trackC.getContext('2d');
    this.trackTex = new THREE.CanvasTexture(this.trackC); this.trackTex.generateMipmaps = false; this.trackTex.minFilter = THREE.LinearFilter;
    this.trackS = 80; this.trackN = n; NAT.track.value = this.trackTex;
  }
  stampTrack(x, z, r) {
    if (!this.cur?.tracks || !this.trackG) return;
    const n = this.trackN, S = this.trackS;
    const u = (x + S / 2) / S * n, v = (z + S / 2) / S * n, rr = Math.max(2, r / S * n);
    const g = this.trackG;
    const grd = g.createRadialGradient(u, v, 0, u, v, rr);
    grd.addColorStop(0, 'rgba(255,255,255,0.22)'); grd.addColorStop(0.65, 'rgba(255,255,255,0.13)'); grd.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = grd; g.beginPath(); g.arc(u, v, rr, 0, TAU); g.fill();
    this.trackDirty = true;
  }
  clearTracks() { if (this.trackG) { this.trackG.clearRect(0, 0, this.trackN, this.trackN); this.trackDirty = true; } }

  // ============================================================ 冬眠洞穴（剖面）
  buildDen(snake) {
    if (this.den) { this.scene.remove(this.den.group); this.den.group.traverse(o => { if (o.isMesh) o.geometry.dispose(); }); this.den.labels?.forEach(d => d.remove()); }
    const L = snake.L, R = snake.R;
    const spacing = 2 * R * 1.1, rMin = Math.max(2.4 * R, 0.4);
    const r0 = Math.sqrt(L * 0.9 * spacing / Math.PI + rMin * rMin);
    const chW = r0 * 1.3 + 0.4, chH = Math.max(R * 5, r0 * 0.6), chD = r0 * 1.2;
    const Wb = Math.max(22, chW * 7), Hb = Math.max(9, chH * 4.2), Db = Math.max(14, chD * 3);
    const z0 = 3, floorY = -Hb * 0.74, frostY = -Hb * 0.3;
    const xE = -Wb * 0.28, xC = Wb * 0.14;
    const tR = R * 1.7;
    const g = new THREE.Group();
    // 隧道路径（前剖面内）
    const tctrl = [new V3(xE, tR * 0.2, z0), new V3(xE + Wb * 0.04, -Hb * 0.16, z0), new V3(xE - Wb * 0.02, -Hb * 0.36, z0), new V3(xE + Wb * 0.1, -Hb * 0.55, z0), new V3(xC - chW * 0.95, floorY + tR * 0.9, z0)];
    const tunnel = new THREE.CatmullRomCurve3(tctrl);
    // 前剖面贴图
    const pxu = 1024 / Wb, cw = 1024, ch = Math.round(Hb * pxu);
    const fc = mkCanvas(cw, ch), fg2 = fc.getContext('2d');
    const X = x => (x + Wb / 2) * pxu, Y = y => -y * pxu;
    const img = fg2.createImageData(cw, ch);
    for (let y = 0; y < ch; y++) for (let x = 0; x < cw; x++) {
      const d = y / pxu, f = fbm(x / 60, y / 60, 3, 4);
      let c = d < Hb * 0.12 ? [58, 42, 28] : d < Hb * 0.5 ? mixC([98, 74, 50], [120, 92, 62], f) : mixC([140, 110, 76], [110, 100, 90], smoothstep(Hb * 0.7, Hb, d));
      c = mulC(c, 0.85 + f * 0.3);
      const k = (y * cw + x) * 4; img.data[k] = c[0]; img.data[k + 1] = c[1]; img.data[k + 2] = c[2]; img.data[k + 3] = 255;
    }
    fg2.putImageData(img, 0, 0);
    const r = mulberry32(5);
    for (let i = 0; i < 90; i++) { const x = r() * cw, y = (0.2 + r() * 0.8) * ch, s = 3 + r() * 14; fg2.fillStyle = rgb(mixC([130, 125, 115], [90, 86, 80], r())); fg2.beginPath(); fg2.ellipse(x, y, s * 1.4, s, r() * 3, 0, TAU); fg2.fill(); }
    fg2.strokeStyle = 'rgba(60,40,24,0.8)';
    for (let i = 0; i < 14; i++) { let x = r() * cw, y = 0; fg2.lineWidth = 2 + r() * 3; fg2.beginPath(); fg2.moveTo(x, y); for (let k = 0; k < 10; k++) { x += (r() - 0.5) * 30; y += 10 + r() * 20; fg2.lineTo(x, y); } fg2.stroke(); }
    fg2.setLineDash([14, 10]); fg2.strokeStyle = 'rgba(140,200,255,0.9)'; fg2.lineWidth = 3;
    fg2.beginPath(); fg2.moveTo(0, Y(frostY)); fg2.lineTo(cw, Y(frostY)); fg2.stroke(); fg2.setLineDash([]);
    fg2.fillStyle = 'rgba(200,230,255,0.25)'; fg2.fillRect(0, 0, cw, Y(frostY));
    // 洞穴边缘阴影 + 挖空
    const tpts = tunnel.getSpacedPoints(80);
    const cutShapes = (w, style) => {
      fg2.strokeStyle = style; fg2.fillStyle = style; fg2.lineWidth = w; fg2.lineCap = 'round';
      fg2.beginPath(); tpts.forEach((p, i) => i ? fg2.lineTo(X(p.x), Y(p.y)) : fg2.moveTo(X(p.x), Y(p.y))); fg2.stroke();
      fg2.beginPath(); fg2.ellipse(X(xC), Y(floorY), chW * pxu + w / 2, chH * pxu + w / 2, 0, Math.PI, TAU); fg2.fill();
      fg2.fillRect(X(xC) - chW * pxu - w / 2, Y(floorY) - 1, chW * pxu * 2 + w, w / 2);
    };
    cutShapes(tR * 2 * pxu + 14, 'rgba(30,20,12,0.85)');
    fg2.globalCompositeOperation = 'destination-out';
    cutShapes(tR * 2 * pxu, '#000');
    fg2.globalCompositeOperation = 'source-over';
    const ftex = new THREE.CanvasTexture(fc); ftex.colorSpace = THREE.SRGBColorSpace;
    const front = new THREE.Mesh(new THREE.PlaneGeometry(Wb, Hb), new THREE.MeshStandardMaterial({ map: ftex, alphaTest: 0.5, roughness: 1, side: THREE.DoubleSide }));
    front.position.set(0, -Hb / 2, z0); g.add(front);
    const soilTex = repTex(groundTextures('den').map, 3);
    const soilMat = new THREE.MeshStandardMaterial({ color: 0x6a5238, roughness: 1, side: THREE.BackSide });
    const tube = new THREE.Mesh(new THREE.TubeGeometry(tunnel, 80, tR, 14), soilMat); tube.receiveShadow = true; g.add(tube);
    const dome = new THREE.Mesh(new THREE.SphereGeometry(1, 40, 16, 0, TAU, 0, Math.PI / 2), soilMat);
    dome.scale.set(chW, chH, chD); dome.position.set(xC, floorY, z0); g.add(dome);
    const floor = new THREE.Mesh(new THREE.CircleGeometry(1, 40, 0, Math.PI), new THREE.MeshStandardMaterial({ color: 0x5a4430, roughness: 1 }));
    floor.rotation.x = -Math.PI / 2; floor.scale.set(chW, chD, 1); floor.position.set(xC, floorY + 0.01, z0); floor.receiveShadow = true; g.add(floor);
    // 侧/后壁
    const sideC = mkCanvas(256, 256), sg = sideC.getContext('2d'); sg.drawImage(fc, 0, 0, 256, 256);
    const sideMat = new THREE.MeshStandardMaterial({ color: 0x5a4632, roughness: 1 });
    for (const [w, x, z, ry] of [[Db, -Wb / 2, z0 - Db / 2, -Math.PI / 2], [Db, Wb / 2, z0 - Db / 2, Math.PI / 2], [Wb, 0, z0 - Db, Math.PI]]) {
      const m = new THREE.Mesh(new THREE.PlaneGeometry(w, Hb), sideMat); m.position.set(x, -Hb / 2, z); m.rotation.y = ry; g.add(m);
    }
    // 顶面（入口缺口）
    const tc = mkCanvas(512, 512), tg = tc.getContext('2d');
    tg.drawImage(groundTextures('den').map, 0, 0, 512, 512);
    tg.globalCompositeOperation = 'destination-out';
    tg.beginPath(); tg.arc((xE + Wb / 2) / Wb * 512, 512, tR * 1.05 / Wb * 512, 0, TAU); tg.fill();
    tg.globalCompositeOperation = 'source-over';
    const ttex = new THREE.CanvasTexture(tc); ttex.colorSpace = THREE.SRGBColorSpace;
    const top = new THREE.Mesh(new THREE.PlaneGeometry(Wb, Db), new THREE.MeshStandardMaterial({ map: ttex, alphaTest: 0.5, roughness: 1 }));
    top.rotation.x = -Math.PI / 2; top.position.set(0, 0, z0 - Db / 2); top.receiveShadow = true; g.add(top);
    // 积雪层
    const sc = mkCanvas(512, 512), sgc = sc.getContext('2d');
    sgc.drawImage(groundTextures('snow').map, 0, 0, 512, 512);
    sgc.globalCompositeOperation = 'destination-out';
    sgc.beginPath(); sgc.arc((xE + Wb / 2) / Wb * 512, 512, tR * 1.5 / Wb * 512, 0, TAU); sgc.fill();
    const stex = new THREE.CanvasTexture(sc); stex.colorSpace = THREE.SRGBColorSpace;
    this.snowMat = new THREE.MeshStandardMaterial({ map: stex, transparent: true, opacity: 0, roughness: 0.8, depthWrite: false });
    const snow = new THREE.Mesh(new THREE.PlaneGeometry(Wb, Db), this.snowMat);
    snow.rotation.x = -Math.PI / 2; snow.position.set(0, 0.05, z0 - Db / 2); snow.receiveShadow = true; g.add(snow);
    const snowEdge = new THREE.Mesh(new THREE.BoxGeometry(Wb, 0.25, 0.02), this.snowMat); snowEdge.position.set(0, -0.08, z0 + 0.01); g.add(snowEdge);
    // 入口石块、枯树、草
    const rt = rockMat('gray');
    const hfTop = () => 0;
    for (let i = 0; i < 5; i++) { const a = Math.PI + i / 4 * Math.PI; this._rock(g, xE + Math.cos(a) * tR * 2.8, z0 + Math.sin(a) * tR * 2.4 - 0.2, 0.6 + (i % 2) * 0.4, 0.5, 0.6, rt, i * 2.2, hfTop, 0.2); }
    this._rock(g, xE - tR * 4, z0 - Db * 0.4, 1.6, 1.0, 1.4, rt, 9, hfTop, 0.3);
    const bark = barkTexture([80, 70, 60]);
    for (const [x, z, h] of [[Wb * 0.3, z0 - Db * 0.6, 12], [-Wb * 0.38, z0 - Db * 0.7, 14], [Wb * 0.05, z0 - Db * 0.85, 11]]) {
      const tr = new THREE.Group(); tr.position.set(x, 0, z);
      const bm = new THREE.MeshStandardMaterial({ map: bark, roughness: 1 });
      const trunk = new THREE.Mesh(new THREE.CylinderGeometry(0.25, 0.45, h, 10), bm); trunk.position.y = h / 2; tr.add(trunk);
      for (let k = 0; k < 7; k++) { const bl = 2 + r() * 3; const b = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.14, bl, 6), bm); const a = r() * TAU, y = h * (0.45 + r() * 0.5); b.position.set(Math.cos(a) * bl * 0.4, y + bl * 0.3, Math.sin(a) * bl * 0.4); b.rotation.set(Math.sin(a) * 0.9, 0, -Math.cos(a) * 0.9); tr.add(b); }
      tr.traverse(o => { if (o.isMesh) o.castShadow = true; }); g.add(tr);
    }
    g.add(new THREE.Mesh(grassGeometry(260, Wb * 0.95, 0, r, () => 0, [[150, 130, 80], [130, 110, 70]], 0.2, 0.6).translate(0, 0, z0 - Db / 2), new THREE.MeshStandardMaterial({ vertexColors: true, side: THREE.DoubleSide })));
    const base = new THREE.Mesh(new THREE.PlaneGeometry(400, 400), new THREE.MeshStandardMaterial({ color: 0x2a2e30, roughness: 1 }));
    base.rotation.x = -Math.PI / 2; base.position.y = -Hb - 0.02; base.receiveShadow = true; g.add(base);
    // 标签
    const CSS2DObject = ADDONS.CSS2DObject;
    const labels = [];
    const lab = (txt, p, cls = '') => { const d = document.createElement('div'); d.className = 'lbl den ' + cls; d.innerHTML = txt; const o = new CSS2DObject(d); o.position.copy(p); g.add(o); labels.push(d); return d; };
    this.denLabels = {
      surf: lab('地表 <b id="tSurf">—</b>', new V3(Wb * 0.32, 0.6, z0 + 0.3)),
      frost: lab('冻土线 · 其上土壤会冻结', new V3(-Wb * 0.42, frostY + 0.35, z0 + 0.2), 'frost'),
      den: lab('越冬洞穴 <b id="tDen">—</b>', new V3(xC + chW * 0.7, floorY + chH + 0.4, z0 + 0.3)),
    };
    this.scene.add(g);
    g.visible = false;
    const heightAt = (x, z) => (Math.abs(x) < Wb / 2 && z < z0 + 0.01 && z > z0 - Db) ? 0 : -Hb;
    this.den = {
      id: 'den', group: g, heightAt, roam: 8, center: new V3(xE, 0, z0 - 4), obstacles: [], labels,
      tunnel, xE, xC, z0, floorY, chW, chH, chD, r0, rMin, spacing, tR, Wb, Hb, Db, frostY,
      spots: {}, sky: { top: 0x8b9bb0, horizon: 0xcfd8e0, bottom: 0x40464c, fog: 0xc6ced6, near: 60, far: 180 },
      light: { sun: 1.3, hemi: 1.0, sunCol: 0xf0f4ff },
    };
    return this.den;
  }

  // ============================================================ 光照 / 天空
  applyLighting() {
    const h = this.cur; if (!h) return;
    const s = h.sky, nt = this.night && !['ocean', 'den', 'studio'].includes(h.id), wet = h.water && !h.studio;
    const aut = this.season === 'autumn', win = this.season === 'winter';
    const col = c => new THREE.Color(c);
    let top = col(s.top), hor = col(s.horizon), bot = col(s.bottom), fog = col(s.fog);
    if (aut) { hor.lerp(col(0xe8c8a0), 0.5); fog.lerp(col(0xd8c0a0), 0.4); }
    if (win) { top.lerp(col(0x9aa8ba), 0.6); hor.lerp(col(0xdde4ea), 0.6); fog.lerp(col(0xd0d8e0), 0.6); }
    if (nt) { top = col(0x03060f); hor = col(0x16223a); bot = col(0x05070a); fog = col(0x0c1420); }
    this.skyU.top.value.copy(top); this.skyU.horizon.value.copy(hor); this.skyU.bottom.value.copy(bot);
    this.skyU.sunAmt.value = nt || wet ? 0 : 1;
    this.sky.visible = !wet && !h.studio;
    this.skyU.uKind.value = { forest: 1, desert: 2, bamboo: 3 }[h.id] || 0; this.skyU.uCloud.value = nt || h.water || h.studio ? 0 : 1;
    this.stars.visible = nt; this.moon.visible = nt;
    if (wet) { this.scene.fog = new THREE.FogExp2(fog, s.density); this.scene.background = fog; }
    else { this.scene.fog = new THREE.Fog(fog, s.near * (nt ? 0.6 : 1), s.far * (nt ? 0.7 : 1)); this.scene.background = h.studio ? fog : null; }
    const L = h.light;
    this.sun.intensity = nt ? 3.2 : L.sun * (aut ? 0.8 : win ? 0.7 : 1);
    this.sun.color.set(nt ? 0x8aa8ff : aut ? 0xffd8a8 : L.sunCol);
    this.hemi.intensity = nt ? 1.5 : L.hemi;
    this.hemi.color.set(nt ? 0x4a6090 : wet ? 0x8fdcf0 : 0xcfe3ff);
    this.hemi.groundColor.set(nt ? 0x101418 : wet ? 0x20405a : 0x4a4030);
    this.fill.intensity = nt ? 1.1 : h.studio ? 1.0 : 0.4;
    this.sunDir.set(aut || win ? 0.6 : 0.45, aut || win ? 0.45 : 0.8, 0.35).normalize();
    if (nt) this.moon.position.copy(this.sunDir).multiplyScalar(350);
    this.renderer.toneMappingExposure = nt ? 1.25 : 1.0;
    this.dapple = nt ? 0 : { forest: .85, bamboo: .75 }[h.id] || 0;
    if (win || aut) this.dapple *= .4;
    this.scene.environmentIntensity = nt ? 5 : h.env ?? 1;
    const k = this.dim ? .22 : 1; this.sun.intensity *= k; this.hemi.intensity *= k; this.fill.intensity *= this.dim ? .5 : 1; this.scene.environmentIntensity *= this.dim ? .3 : 1; if (this.scene.fog) this.scene.fog.color.multiplyScalar(k);
    this.skyU.top.value.multiplyScalar(k); this.skyU.horizon.value.multiplyScalar(k); this.skyU.bottom.value.multiplyScalar(k);
    this.bakeEnv();
  }
  setNight(v) { this.night = v; this.applyLighting(); }
  setSeason(s) { this.season = s; this.applyLighting(); this.leafIM.visible = s === 'autumn'; if (s !== 'autumn') this.leafData.forEach(d => d.p.y = -99); }
  setWeather(kind) { this.weatherKind = kind; }

  airTemp() {
    const h = this.cur?.id;
    let t = { forest: 27, desert: 33, bamboo: 25, ocean: 27, den: -6 }[h] ?? 25;
    if (this.season === 'autumn') t -= 14; if (this.season === 'winter') t -= 26; if (this.season === 'spring') t -= 10;
    if (this.night && h !== 'ocean') t -= h === 'desert' ? 16 : 7;
    return t;
  }

  update(dt, focus) {
    this.time += dt; NAT.time.value = this.time;
    const c = focus;
    this.sun.shadow.radius = this.cur?.water && !this.cur.studio ? 100 + this.time % 900 : 1 + (this.dapple || 0);
    // 阴影范围随镜头远近收放（近景时阴影精度更高），并对齐到阴影贴图像素，避免移动时边缘闪动
    const want = clamp(this.camera.position.distanceTo(c) * 1.25 + 1.5, 4, 24); if (!(want < this.shSize && want > this.shSize * .62)) { this.shSize = want * 1.22; this.setShadowSize(this.shSize); }
    const px = 2 * this.shSize / this.sun.shadow.mapSize.x, ax = _a.crossVectors(this.sunDir, UP).normalize(), ay = _b.crossVectors(ax, this.sunDir), sx = Math.round(c.dot(ax) / px) * px - c.dot(ax), sy = Math.round(c.dot(ay) / px) * px - c.dot(ay);
    this.sun.target.position.copy(c).addScaledVector(ax, sx).addScaledVector(ay, sy); this.sun.position.copy(this.sun.target.position).addScaledVector(this.sunDir, 60);
    this.fill.position.copy(c).add(new V3(-30, 20, -20));
    this.sky.position.copy(this.camera.position); this.stars.position.copy(this.camera.position);
    if (this.moon.visible) this.moon.position.copy(this.camera.position).addScaledVector(this.sunDir, 350);
    this.fx.update(dt); this.dust.update(dt); this.weather.update(dt);
    if (this.trackDirty && (this._tk = (this._tk || 0) + 1) % 3 === 0) { this.trackTex.needsUpdate = true; this.trackDirty = false; }
    const h = this.cur;
    if (h?.water && !h.studio) {
      this.waterN.offset.set(this.time * 0.01, this.time * 0.007);
      for (const r of this.rays) r.material.opacity = 0.09 + 0.07 * Math.sin(this.time * 0.6 + r.position.x);
      for (const k of this.kelp) {
        const p = k.geometry.attributes.position, b = k.userData.base;
        for (let i = 0; i < p.count; i++) { const y = b[i * 3 + 1]; p.setX(i, b[i * 3] + Math.sin(this.time * 0.8 + k.userData.ph + y * 0.3) * y * 0.08); p.setZ(i, b[i * 3 + 2] + Math.cos(this.time * 0.6 + k.userData.ph + y * 0.25) * y * 0.06); }
        p.needsUpdate = true;
      }
      const m4 = new THREE.Matrix4(), q = new THREE.Quaternion();
      const t = this.time * 0.15;
      for (let i = 0; i < this.fishData.length; i++) {
        const d = this.fishData[i], a = t + d.ph * 0.05;
        const p = new V3(Math.cos(a) * 14, 8 + Math.sin(a * 2) * 1.5, Math.sin(a) * 14).add(d.o).add(new V3(0, Math.sin(this.time * 2 + d.ph) * 0.2, 0));
        const dir = new V3(-Math.sin(a), 0, Math.cos(a));
        q.setFromUnitVectors(new V3(0, 0, 1), dir);
        m4.compose(p, q, new V3(1, 1, 1)); this.fish.setMatrixAt(i, m4);
      }
      this.fish.instanceMatrix.needsUpdate = true;
      if (Math.random() < 0.3) this.weather.emit({ p: new V3(c.x + rand(-15, 15), rand(0, 4), c.z + rand(-15, 15)), v: new V3(0, rand(0.6, 1.4), 0), c: 0xdff6ff, life: 8, size: rand(0.04, 0.1), alpha: 0.5, fn: (d, dt) => { d.v.x = Math.sin(d.p.y * 3) * 0.1; if (d.p.y > h.surfY) d.life = 0; } });
    }
    if (this.weatherKind === 'snow') {
      for (let i = 0; i < 12; i++) this.weather.emit({ p: new V3(c.x + rand(-25, 25), c.y + rand(12, 16), c.z + rand(-20, 18)), v: new V3(rand(-0.3, 0.3), -rand(1.2, 2), rand(-0.3, 0.3)), c: 0xffffff, life: 10, size: rand(0.06, 0.13), alpha: 0.9, fn: (d) => { d.v.x = Math.sin(this.time + d.p.y) * 0.4; if (d.p.y < this.heightAt(d.p.x, d.p.z) + 0.05) d.life = Math.min(d.life, 0.3); } });
    }
    if (this.leafIM.visible) {
      const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler();
      for (let i = 0; i < this.leafData.length; i++) {
        const d = this.leafData[i];
        const gy = this.heightAt(d.p.x, d.p.z);
        if (d.p.y < gy - 50 || d.p.distanceTo(c) > 40) d.p.set(c.x + rand(-22, 22), c.y + rand(5, 16), c.z + rand(-22, 22));
        if (d.p.y > gy + 0.03) { d.p.y -= dt * 0.9; d.p.x += Math.sin(this.time * 1.3 + i) * dt * 0.6; d.r.addScaledVector(d.w, dt); }
        e.set(d.r.x, d.r.y, d.r.z); q.setFromEuler(e);
        m4.compose(d.p, q, new V3(1, 1, 1)); this.leafIM.setMatrixAt(i, m4);
      }
      this.leafIM.instanceMatrix.needsUpdate = true;
    }
  }
}
