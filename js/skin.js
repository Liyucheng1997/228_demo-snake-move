'use strict';
// ============================================================
//  skin.js — 每个物种的「皮肤资源」：花纹图、腹鳞分布表、头部烘焙贴图
//  花纹图只记录颜色分布；单枚鳞片的形状与高度由 skinshader.js 在 GPU 上逐像素求出
// ============================================================
const PAT_W = 256, PAT_H = 1536, BN = 1024;
const _skinCache = new Map();

function getSkin(sp) {
  if (!_skinCache.has(sp.id)) _skinCache.set(sp.id, buildSkin(sp));
  return _skinCache.get(sp.id);
}

// 腹鳞序号 b(v)：每一斜行背鳞对应一枚腹鳞；体径越细鳞片越短，数目与真实物种一致
function buildRingTable(sp) {
  const cum = new Float32Array(BN + 1);
  for (let i = 0; i < BN; i++) cum[i + 1] = cum[i] + 1 / Math.pow(Math.max(0.3, sp.profile((i + .5) / BN)), 0.7);
  const at = v => { const x = clamp(v, 0, 1) * BN, i = Math.min(BN - 1, x | 0); return lerp(cum[i], cum[i + 1], x - i); };
  const k = sp.scales.ventrals / at(sp.vent);
  return { b: v => at(v) * k, db: v => { const i = Math.min(BN - 1, clamp(v, 0, 1) * BN | 0); return (cum[i + 1] - cum[i]) * k * BN; }, bVent: Math.round(sp.scales.ventrals) };
}

function buildPattern(sp, ring) {
  const W = PAT_W, H = PAT_H, L = sp.length, R = sp.radius, sV = sp.scales.sV, d = new Uint8Array(W * H * 4);
  for (let y = 0; y < H; y++) {
    const v = (y + .5) / H, r = Math.max(.05, sp.profile(v)) * R, k = Math.floor(ring.b(v));
    for (let x = 0; x < W; x++) {
      const s = ((x + .5) / W - .5) * 2, as = Math.abs(s);
      const c = as > sV ? sp.belly(v, k, Math.sign(s) * (1 - as) / (1 - sV)) : sp.body(s * Math.PI * r, v * L, s, v, r, R, L);
      const i = (y * W + x) * 4; d[i] = clamp(c[0], 0, 255); d[i + 1] = clamp(c[1], 0, 255); d[i + 2] = clamp(c[2], 0, 255); d[i + 3] = 255;
    }
  }
  const t = new THREE.DataTexture(d, W, H, THREE.RGBAFormat);
  t.colorSpace = THREE.SRGBColorSpace; t.wrapS = THREE.RepeatWrapping; t.generateMipmaps = true;
  t.minFilter = THREE.LinearMipmapLinearFilter; t.magFilter = THREE.LinearFilter; t.anisotropy = 8; t.needsUpdate = true;
  return t;
}

function buildSkin(sp) {
  const ring = buildRingTable(sp), head = buildHeadSkin(sp);
  return { ring, bVent: ring.bVent, pattern: buildPattern(sp, ring), upper: head.upper, lower: head.lower, model: head.model };
}
