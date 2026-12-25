'use strict';
// ============================================================
//  head.js — 头部雕刻
//  1) 由解剖轮廓线（背中线、吻棱、颊部最宽处、唇线、下颌）逐截面放样
//  2) 沿法线雕出眼窝、眶上嵴、毒腺/颞肌隆起、鼻孔、颊窝、唇窝
//  3) 头盾与小鳞：在三维表面上布「线段种子」，按加权 Voronoi 划分，GPU 烘焙成颜色/高度图
//  头部坐标：x 左右、y 上下、z 前后（0 = 枕部与颈相接，1 = 吻端），原点即脊柱起点
// ============================================================
const HEADS = {
  // 菱斑响尾蛇：宽三角、头顶平、吻棱锐利、毒腺鼓胀
  crotalus: {
    zc: 0.84, qx: 0.52, qy: 0.5, eyeY: 0.66, nUp: 8,
    W: [[0, .55], [.1, .9], [.2, 1], [.33, .97], [.48, .82], [.62, .67], [.76, .57], [.88, .5], [1, .46]],
    T: [[0, .74], [.14, .84], [.32, .93], [.5, .99], [.62, 1], [.72, .93], [.84, .82], [1, .74]],
    C: [[0, .56], [.2, .56], [.4, .62], [.55, .78], [.65, .86], [.8, .84], [1, .76]],
    CH: [[0, .82], [.3, .86], [.52, .95], [.66, .97], [.82, .95], [1, .9]],
    WH: [[0, .22], [.3, .28], [.6, .3], [1, .34]], LW: [[0, .95], [.3, .93], [.7, .96], [1, .98]],
    lip: [[0, .02], [.14, .035], [.28, .01], [.45, -.022], [.65, -.016], [.85, .002], [1, -.004]],
    B: [[0, .9], [.16, 1], [.4, .9], [.7, .62], [.88, .5], [1, .44]], JW: 0.94, gland: 0.055, brow: 0.05, loreal: 0.028, groove: 0.012, lipBulge: 0.012,
  },
  cerastes: { base: 'crotalus', zc: 0.86, eyeY: 0.68, brow: 0.045, gland: 0.05, T: [[0, .74], [.14, .84], [.32, .95], [.5, 1], [.62, 1], [.72, .92], [.84, .78], [1, .7]] },
  // 竹叶青：长三角、颈极细、吻长
  trimeresurus: {
    base: 'crotalus', zc: 0.87, qx: 0.55, qy: 0.55, eyeY: 0.64,
    W: [[0, .46], [.1, .84], [.2, 1], [.34, .96], [.5, .78], [.64, .64], [.78, .54], [.9, .47], [1, .42]],
    T: [[0, .7], [.15, .88], [.34, .98], [.52, 1], [.64, .97], [.76, .86], [.88, .74], [1, .66]],
    gland: 0.05, brow: 0.035, loreal: 0.03,
  },
  // 缅甸蟒：长而方的吻、厚唇、颞肌两瓣
  python: {
    zc: 0.87, qx: 0.42, qy: 0.42, eyeY: 0.66, nUp: 8,
    W: [[0, .62], [.09, .88], [.2, 1], [.36, .95], [.52, .81], [.68, .69], [.82, .61], [.93, .56], [1, .53]],
    T: [[0, .84], [.14, .97], [.3, 1], [.46, .93], [.6, .9], [.72, .84], [.86, .74], [1, .66]],
    C: [[0, .6], [.2, .58], [.42, .6], [.58, .72], [.72, .78], [.88, .8], [1, .74]],
    CH: [[0, .84], [.3, .86], [.55, .92], [.75, .93], [1, .9]],
    WH: [[0, .24], [.3, .3], [.65, .34], [1, .36]], LW: [[0, .95], [.3, .95], [.7, .98], [1, 1]],
    lip: [[0, .015], [.13, .03], [.28, .008], [.45, -.016], [.7, -.012], [.88, .004], [1, .002]],
    B: [[0, .95], [.15, 1], [.4, .9], [.7, .68], [.9, .56], [1, .5]], JW: 0.95, gland: 0.03, brow: 0.018, loreal: 0.014, groove: 0.03, temporal: 0.03, lipBulge: 0.02,
  },
  // 眼镜蛇：厚实、吻钝圆、颈与头几乎同宽
  cobra: {
    zc: 0.82, qx: 0.55, qy: 0.52, eyeY: 0.62, nUp: 8,
    W: [[0, .84], [.12, .95], [.26, 1], [.42, .95], [.58, .85], [.74, .74], [.88, .66], [1, .6]],
    T: [[0, .9], [.18, .97], [.4, 1], [.6, .97], [.75, .9], [.88, .8], [1, .72]],
    C: [[0, .62], [.3, .64], [.6, .74], [.8, .76], [1, .72]],
    CH: [[0, .8], [.35, .84], [.62, .9], [.8, .9], [1, .87]],
    WH: [[0, .26], [.4, .32], [1, .36]], LW: [[0, .95], [.4, .95], [1, .98]],
    lip: [[0, .015], [.15, .03], [.32, .004], [.5, -.02], [.72, -.012], [.9, .004], [1, 0]],
    B: [[0, .95], [.18, 1], [.45, .86], [.75, .64], [.9, .54], [1, .48]], JW: 0.94, gland: 0.028, brow: 0.02, loreal: 0.01, groove: 0.008, lipBulge: 0.012,
  },
  // 玉米蛇：流线型长椭圆
  colubrid: {
    zc: 0.85, qx: 0.55, qy: 0.6, eyeY: 0.6, nUp: 8,
    W: [[0, .84], [.12, .93], [.26, 1], [.42, .95], [.58, .82], [.74, .69], [.88, .59], [1, .53]],
    T: [[0, .92], [.18, .97], [.42, 1], [.6, .97], [.74, .87], [.88, .74], [1, .64]],
    C: [[0, .62], [.3, .62], [.6, .72], [.8, .74], [1, .7]],
    CH: [[0, .8], [.35, .82], [.62, .88], [.8, .88], [1, .85]],
    WH: [[0, .24], [.4, .3], [1, .34]], LW: [[0, .95], [.4, .95], [1, .98]],
    lip: [[0, .015], [.14, .032], [.3, .006], [.5, -.016], [.72, -.01], [.9, .004], [1, 0]],
    B: [[0, .95], [.18, 1], [.45, .84], [.75, .6], [.9, .5], [1, .44]], JW: 0.93, gland: 0.014, brow: 0.018, loreal: 0.012, groove: 0.008, lipBulge: 0.01,
  },
  krait: {
    base: 'cobra', zc: 0.8, eyeY: 0.6, gland: 0.012, brow: 0.004, loreal: 0.004,
    W: [[0, .88], [.14, .97], [.3, 1], [.46, .95], [.6, .87], [.76, .76], [.88, .68], [1, .62]],
    T: [[0, .95], [.2, 1], [.45, 1], [.62, .94], [.78, .85], [.9, .76], [1, .7]],
  },
  seasnake: {
    base: 'cobra', zc: 0.8, eyeY: 0.66, gland: 0.01, brow: 0.004, loreal: 0.004,
    W: [[0, .92], [.14, .98], [.3, 1], [.46, .94], [.62, .84], [.78, .73], [.9, .64], [1, .58]],
    T: [[0, .95], [.2, 1], [.45, 1], [.62, .95], [.78, .84], [.9, .72], [1, .64]],
  },
};
function headShape(sp) {
  if (sp._hs) return sp._hs;
  let h = HEADS[sp.head.shape]; if (h.base) h = Object.assign({}, HEADS[h.base], h);
  h = Object.assign({}, h); for (const k of ['W', 'T', 'C', 'CH', 'WH', 'LW', 'lip', 'B']) h[k] = monoCurve(h[k]);
  return (sp._hs = h);
}
// 单调三次插值（比逐段 smoothstep 平顺：没有每个控制点处的“平台”）
function monoCurve(pts) {
  const n = pts.length, x = pts.map(p => p[0]), y = pts.map(p => p[1]), d = [], m = new Array(n);
  for (let i = 0; i < n - 1; i++) d.push((y[i + 1] - y[i]) / (x[i + 1] - x[i]));
  m[0] = d[0]; m[n - 1] = d[n - 2];
  for (let i = 1; i < n - 1; i++) m[i] = d[i - 1] * d[i] <= 0 ? 0 : 2 * d[i - 1] * d[i] / (d[i - 1] + d[i]);
  return t => {
    if (t <= x[0]) return y[0]; if (t >= x[n - 1]) return y[n - 1];
    let i = 0; while (t > x[i + 1]) i++;
    const h = x[i + 1] - x[i], s = (t - x[i]) / h, s2 = s * s, s3 = s2 * s;
    return (2 * s3 - 3 * s2 + 1) * y[i] + (s3 - 2 * s2 + s) * h * m[i] + (3 * s2 - 2 * s3) * y[i + 1] + (s3 - s2) * h * m[i + 1];
  };
}

function headDims(sp, scale = 1) {
  const H = sp.head;
  const hd = { hl: H.len * scale, hw: H.w * scale, top: H.top * scale, bot: H.bot * scale };
  hd.mouthY = (hd.bot - hd.top) / 2 * 0.6;
  hd.zh = hd.hl * 0.05;
  hd.rn = sp.radius * scale * sp.profile(0);
  hd.lip = hd.hw * 0.035; hd.th = hd.hw * 0.14;
  hd.depth = hd.bot;
  return hd;
}

// ---- 参数 t ∈ [0,1] ↔ 前后位置 z ----
const HT = 0.8;
function tToZ(hs, t) { return t < HT ? { z: t / HT * hs.zc, kx: 1, ky: 1 } : (a => ({ z: hs.zc + (1 - hs.zc) * Math.sin(a), kx: Math.pow(Math.max(0, Math.cos(a)), hs.qx), ky: Math.pow(Math.max(0, Math.cos(a)), hs.qy) }))((t - HT) / (1 - HT) * Math.PI / 2); }
function zToT(hs, z) { return z <= hs.zc ? z / hs.zc * HT : HT + (1 - HT) * Math.asin(clamp((z - hs.zc) / (1 - hs.zc), 0, 1)) / (Math.PI / 2); }

// 等弧长重采样二维折线
function resample2(pts, M) {
  const cum = [0]; for (let i = 1; i < pts.length; i++) cum.push(cum[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]));
  const L = cum[cum.length - 1] || 1e-9, out = []; let k = 1;
  for (let j = 0; j <= M; j++) {
    const s = L * j / M; while (k < pts.length - 1 && cum[k] < s) k++;
    const f = clamp((s - cum[k - 1]) / (cum[k] - cum[k - 1] || 1), 0, 1);
    out.push([lerp(pts[k - 1][0], pts[k][0], f), lerp(pts[k - 1][1], pts[k][1], f)]);
  }
  return out;
}
function crSpline(c, per = 14) { // 向心 Catmull-Rom
  const P = [[2 * c[0][0] - c[1][0], 2 * c[0][1] - c[1][1]], ...c, [2 * c[c.length - 1][0] - c[c.length - 2][0], 2 * c[c.length - 1][1] - c[c.length - 2][1]]], out = [];
  for (let i = 1; i < P.length - 2; i++) {
    const [p0, p1, p2, p3] = [P[i - 1], P[i], P[i + 1], P[i + 2]], dt = (a, b) => Math.max(1e-5, Math.sqrt(Math.hypot(a[0] - b[0], a[1] - b[1])));
    const t1 = dt(p0, p1), t2 = t1 + dt(p1, p2), t3 = t2 + dt(p2, p3);
    for (let k = 0; k < per; k++) {
      const t = lerp(t1, t2, k / per), r = [0, 0];
      for (let d = 0; d < 2; d++) {
        const a1 = p0[d] * (t1 - t) / t1 + p1[d] * t / t1, a2 = p1[d] * (t2 - t) / (t2 - t1) + p2[d] * (t - t1) / (t2 - t1), a3 = p2[d] * (t3 - t) / (t3 - t2) + p3[d] * (t - t2) / (t3 - t2);
        const b1 = a1 * (t2 - t) / t2 + a2 * t / t2, b2 = a2 * (t3 - t) / (t3 - t1) + a3 * (t - t1) / (t3 - t1);
        r[d] = b1 * (t2 - t) / (t2 - t1) + b2 * (t - t1) / (t2 - t1);
      }
      out.push(r);
    }
  }
  out.push(c[c.length - 1].slice());
  return out;
}
// 身体截面单位轮廓（半宽=1，上半高=1），上半或下半，等弧长
function bodyHalf(sp, w, h, upper, M, ridge = sp.section.ridge) {
  const sec = sp.section, n = 2 / (upper ? sec.up : sec.lo), pts = [];
  for (let k = 0; k <= 160; k++) {
    const a = Math.PI * k / 160, c = Math.cos(a), s = Math.sin(a);
    const x = w * sgnPow(c, n); let y = (upper ? h : -h * sec.belly) * Math.pow(Math.max(0, s), n);
    if (upper && ridge) y += ridge * h * Math.pow(Math.max(0, 1 - Math.abs(c) * 2.2), 2);
    pts.push([upper ? x : -x, y]);
  }
  return resample2(pts, M);
}

// 单个截面：上颌自右唇→头顶→左唇；下颌自左唇→颏底→右唇
function jawRing(sp, hd, t, upper, M) {
  const hs = headShape(sp); let { z, kx, ky } = tToZ(hs, t);
  const lipY = hd.mouthY + (hs.lip(z) + (upper ? 0 : .011 * smoothstep(.03, .2, z))) * hd.hl, W = hd.hw * hs.W(z) * kx;
  let c;
  if (upper) {
    const H = (hd.top * hs.T(z) - lipY) * ky, C = hs.C(z), CH = hs.CH(z), lw = hs.LW(z);
    c = [[W * lw, 0], [W, H * hs.WH(z)], [W * lerp(1, C, .55), H * lerp(hs.WH(z), CH, .62)], [W * C, H * CH], [W * C * .5, H * lerp(CH, 1, .8)], [0, H]];
  } else {
    const H = -(hd.bot * hs.B(z) + lipY) * ky, lw = hs.LW(z) * 0.975;
    c = [[-W * lw, 0], [-W * hs.JW * .985, H * .34], [-W * .72, H * .8], [-W * .36, H * .97], [0, H]];
  }
  const full = c.concat(c.slice(0, -1).reverse().map(p => [-p[0], p[1]]));
  const ring = resample2(crSpline(full), M), q = smoothstep(0, upper ? 0.2 : 0.18, z), zz = z * (upper ? 1 : 0.982);
  const neck = q < 1 ? bodyHalf(sp, hd.rn, hd.rn, upper, M, 0) : null;
  return ring.map((p, j) => q < 1 ? [lerp(neck[j][0], p[0], q), lerp(neck[j][1], p[1] + lipY, q), zz * hd.hl] : [p[0], p[1] + lipY, zz * hd.hl]);
}

/** 上/下颌外表面网格（含雕刻）。返回 {P: Float32Array, NU, NV, feats, at(hx,hz)} */
function sculptJaw(sp, hd, upper, NU, NV) {
  const hs = headShape(sp), H = sp.head, S = hd.hl, W1 = NU + 1;
  const B = new Float32Array(W1 * (NV + 1) * 3);
  for (let i = 0; i <= NV; i++) { const r = jawRing(sp, hd, i / NV, upper, NU); for (let j = 0; j <= NU; j++) B.set(r[j], (i * W1 + j) * 3); }
  const sample = (A, hx, hz, out = new V3()) => {
    const u = clamp((1 - hx) / 2, 0, 1) * NU, v = zToT(hs, clamp(hz, 0, 1)) * NV, j = Math.min(NU - 1, u | 0), i = Math.min(NV - 1, v | 0), a = u - j, b = v - i;
    const g = (ii, jj, d) => A[(ii * W1 + jj) * 3 + d];
    const f = d => lerp(lerp(g(i, j, d), g(i, j + 1, d), a), lerp(g(i + 1, j, d), g(i + 1, j + 1, d), a), b);
    return out.set(f(0), f(1), f(2));
  };
  const at = (hx, hz) => sample(B, hx, hz);
  const feats = [];
  let eye = null;
  if (upper) {
    // 眼在颊面上的高度 → 弧长坐标
    const top = at(0, H.eyeZ).y, lip = at(1, H.eyeZ).y; let hx = 0.6;
    for (let k = 0; k <= 200; k++) { hx = 1 - k / 200; if (at(hx, H.eyeZ).y > lip + (top - lip) * hs.eyeY) break; }
    eye = { hx, hz: H.eyeZ };
    const r = H.eyeR / H.len * S;
    feats.push({ k: 'eye', p: at(hx, H.eyeZ), r });
    const nz = H.nostrilZ ?? 0.945, nx = H.nostrilX ?? 0.6;
    feats.push({ k: 'hole', p: at(nx, nz), r: hd.hw * 0.062, d: 0.95 });
    if (H.lorealPit) { const pz = lerp(H.eyeZ, nz, 0.5); feats.push({ k: 'hole', p: at(lerp(hx, nx, .5) + 0.09, pz), r: hd.hw * 0.085, d: 0.95 }); }
    if (H.labialPits) for (const z of [0.70, 0.78, 0.855, 0.92]) feats.push({ k: 'hole', p: at(0.9, z), r: hd.hw * 0.036, d: 0.85, sl: 1 });
  } else if (H.labialPits) for (const z of [0.42, 0.5, 0.58, 0.66]) feats.push({ k: 'hole', p: at(0.9, z), r: hd.hw * 0.034, d: 0.8, sl: 1 });
  const gl = at(0.72, 0.2), br = upper ? at(eye.hx - 0.17, H.eyeZ + 0.01) : null, lor = upper ? at(eye.hx + 0.04, lerp(H.eyeZ, 0.95, 0.45)) : null, tm = at(0.34, 0.26);
  const g3 = (p, c, sx, sy, sz) => Math.exp(-(((Math.abs(p.x) - c.x) / sx) ** 2 + ((p.y - c.y) / sy) ** 2 + ((p.z - c.z) / sz) ** 2));
  const P = new Float32Array(B.length), p = new V3(), n = new V3(), du = new V3(), dv = new V3(), get = (i, j, o) => o.fromArray(B, (clamp(i, 0, NV) * W1 + clamp(j, 0, NU)) * 3);
  const q0 = new V3(), q1 = new V3(), m = new V3();
  for (let i = 0; i <= NV; i++) for (let j = 0; j <= NU; j++) {
    get(i, j, p); get(i, j - 1, q0); get(i, j + 1, q1); du.subVectors(q1, q0); get(i - 1, j, q0); get(i + 1, j, q1); dv.subVectors(q1, q0);
    n.crossVectors(du, dv); if (n.lengthSq() < 1e-16) n.set(0, 0, 1); else n.normalize();
    if (n.dot(m.set(p.x, p.y - hd.mouthY, p.z - S * .5)) < 0 && i < NV * .7) n.negate();
    const z = p.z / S, hx = 1 - 2 * j / NU, ax = Math.abs(hx); let d = 0;
    const back = smoothstep(0, 0.12, z);
    d += hs.gland * S * g3(p, gl, .3 * S, .2 * S, .17 * S) * back * (upper ? 1 : .7);
    if (upper) {
      d += hs.brow * S * g3(p, br, .075 * S, .07 * S, .13 * S);
      d -= hs.loreal * S * g3(p, lor, .1 * S, .055 * S, .1 * S);
      if (hs.temporal) d += hs.temporal * S * g3(p, tm, .13 * S, .2 * S, .17 * S) * back;
      d -= hs.groove * S * Math.exp(-((p.x / (.05 * S)) ** 2)) * smoothstep(.06, .2, z) * (1 - smoothstep(.45, .62, z)) * smoothstep(.5, .1, ax);
    }
    d += hs.lipBulge * S * Math.exp(-(((ax - .9) / .09) ** 2)) * back * (1 - smoothstep(.95, 1, z));
    d += S * .0035 * (vnoise(p.x / S * 14 + 9, p.y / S * 14 + p.z / S * 14, 3) - .5) * back; // 肌肉的细微不平整
    for (const f of feats) {
      m.set(Math.abs(p.x) - f.p.x, p.y - f.p.y, p.z - f.p.z); if (f.sl) m.z *= 1.5;
      const e = m.length() / f.r;
      if (f.k === 'eye') { d += f.r * (.11 * Math.exp(-(((e - 1.24) / .20) ** 2)) - .85 * (1 - smoothstep(.80, 1.08, e))); }
      else d += f.r * (.16 * Math.exp(-(((e - 1.25) / .25) ** 2)) - f.d * (1 - smoothstep(.45, 1.05, e)));
    }
    // 吻端正中的“舌槽”：闭嘴时舌头从这里伸出
    P[(i * W1 + j) * 3] = p.x + n.x * d; P[(i * W1 + j) * 3 + 1] = p.y + n.y * d + (upper ? 1 : -.4) * hd.hw * .05 * Math.exp(-((p.x / (hd.hw * .10)) ** 2)) * smoothstep(.90, 1, z) * smoothstep(.55, 1, ax);
    P[(i * W1 + j) * 3 + 2] = p.z + n.z * d;
  }
  return { P, B, NU, NV, feats, eye, at, surf: (hx, hz) => sample(P, hx, hz) };
}

// ------------------------------------------------------------------ 头盾与小鳞的种子
function headSeeds(sp, J, upper, colorAt) {
  const H = sp.head, e = J.eye || sp._eye, hl = H.len, type = H.scales, seeds = [];
  const add = (a, b, w, o = {}) => {
    for (const m of o.mir === 0 ? [1] : [1, -1]) {
      const A = J.surf(a[0] * m, a[1]).divideScalar(hl), Bp = J.surf(b[0] * m, b[1]).divideScalar(hl);
      const hx = (o.cx ?? (a[0] + b[0]) / 2) * m, hz = (a[1] + b[1]) / 2;
      seeds.push({ a: A, b: Bp, w, hgt: o.hgt ?? .008, keel: o.keel || 0, small: o.small || 0, c: mulC(colorAt(hx, hz), .94 + .12 * hash2(seeds.length, 5, 7)) });
    }
  };
  const c1 = { mir: 0 };
  const scR = { plates: .030, mixed: .026, granular: .0235 }[type];
  if (upper) {
    const nl = H.labials || { plates: 7, mixed: 11, granular: 14 }[type];
    for (let i = 0; i < nl; i++) { const z = lerp(.17, .945, Math.pow((i + .5) / nl, .92)); add([.985, z], [.86, z + .006], .30 / nl + .004, { hgt: .010 }); } // 上唇鳞
    add([-.05, .985], [.05, .985], .046, c1);                                                  // 吻鳞
    const ring = type === 'plates' ? 0 : type === 'mixed' ? 11 : 13;                           // 眶周鳞环
    if (ring) {
      const E = J.feats[0], C0 = E.p.clone();
      for (let k = 0; k < ring; k++) {
        const an = k / ring * TAU, t = new V3(0, Math.sin(an), Math.cos(an)).multiplyScalar(E.r * 1.38);
        // 在 (hx,hz) 上找最接近的点
        const hz = clamp(e.hz + t.z / hl / 1, 0, .96); let best = 1e9, bx = e.hx; for (let x = e.hx - .4; x < 1; x += .015) { const p = J.surf(x, hz), d = Math.abs(p.y - (C0.y + t.y)); if (d < best) { best = d; bx = x; } }
        if (type === 'granular' && Math.sin(an) > .45) continue;                               // 上方由眶上鳞占据
        add([bx, hz], [bx, hz], E.r / hl * .42, { hgt: .006, cx: Math.min(bx, .74) });
      }
    }
    if (type === 'plates') {
      add([.10, .925], [.22, .92], .034);                                                      // 鼻间鳞
      add([.12, .845], [.30, .83], .045);                                                      // 前额鳞
      add([0, .775], [0, .63], .052, c1);                                                      // 额鳞
      add([e.hx - .22, e.hz + .085], [e.hx - .20, e.hz - .10], .038, { hgt: .011 });            // 眶上鳞
      add([.15, .50], [.23, .27], .082);                                                       // 顶鳞
      add([.50, .955], [.52, .95], .026); add([.62, .895], [.60, .89], .028);                   // 鼻鳞
      add([.60, .82], [.60, .80], .028);                                                       // 颊鳞
      add([e.hx - .05, e.hz + .135], [e.hx + .07, e.hz + .13], .024);                           // 眶前鳞
      add([e.hx - .08, e.hz - .125], [e.hx - .06, e.hz - .125], .022); add([e.hx + .09, e.hz - .11], [e.hx + .10, e.hz - .11], .022); // 眶后鳞
      add([.52, .44], [.54, .37], .040); add([.66, .40], [.67, .34], .036); add([.50, .28], [.52, .22], .040); add([.66, .24], [.67, .19], .036); // 颞鳞
    } else if (type === 'mixed') {
      add([.09, .935], [.18, .935], .032); add([.11, .865], [.26, .855], .040); add([.10, .775], [.22, .765], .036);
      add([.06, .69], [.07, .62], .034); add([e.hx - .24, e.hz + .07], [e.hx - .22, e.hz - .08], .032, { hgt: .010 });
      add([.45, .945], [.50, .93], .030); add([.48, .875], [.5, .86], .026); add([.36, .81], [.38, .79], .026); add([.1, .54], [.12, .5], .028);
    } else {
      add([.08, .945], [.15, .945], .022); add([.26, .90], [.30, .88], .026); add([.33, .82], [.35, .79], .024);   // 鼻间鳞、吻棱鳞
      add([.48, .955], [.50, .945], .024); add([.62, .905], [.60, .89], .024);                                    // 鼻鳞
      add([e.hx - .20, e.hz + .10], [e.hx - .19, e.hz - .09], .036, { hgt: .012 });                               // 眶上鳞
    }
  } else {
    const nl = { plates: 8, mixed: 13, granular: 14 }[type];
    for (let i = 0; i < nl; i++) { const z = lerp(.16, .95, Math.pow((i + .5) / nl, .92)); add([.985, z], [.84, z], .30 / nl + .003, { hgt: .010 }); } // 下唇鳞
    add([-.03, .985], [.03, .985], .040, c1);                                                  // 颏鳞
    add([.13, .88], [.17, .74], .036); add([.13, .66], [.18, .55], .034);                      // 颏片
  }
  // 小鳞铺满其余表面：错列排布；枕部的大小过渡到颈部背鳞
  const big = seeds.slice(), sc = sp.scales, neckR = TAU * sp.radius * sp.profile(0) * sc.sV / sc.rows / hl * .52;
  const p = new V3(), dA = new V3(), ab = new V3();
  for (let hz = -.0, row = 0; hz < .97; row++) {
    const r = lerp(neckR, scR, smoothstep(0, .2, hz)) * (type === 'granular' ? lerp(1, .82, smoothstep(.5, .85, hz)) : 1);
    let len = 0; const pr = J.surf(1, hz), nx = new V3(); for (let k = 1; k <= 24; k++) { J.surf(1 - k / 12, hz).clone(); nx.copy(J.surf(1 - k / 12, hz)); len += nx.distanceTo(pr); pr.copy(nx); } len /= hl;
    const n = Math.max(3, Math.round(len / (r * 1.86)));
    for (let k = 0; k <= n; k++) {
      const hx = 1 - 2 * (k + (row & 1 ? .5 : 0)) / n; if (hx < -1) continue;
      const jx = (hash2(row, k, 3) - .5) * .25 / n * 2, jz = (hash2(row, k, 9) - .5) * r * .25;
      const x = clamp(hx + jx, -1, 1), z = clamp(hz + jz, 0, .98);
      p.copy(J.surf(x, z)).divideScalar(hl); let ok = true;
      for (const s of big) { ab.subVectors(s.b, s.a); const t = clamp(dA.subVectors(p, s.a).dot(ab) / Math.max(1e-9, ab.lengthSq()), 0, 1); if (dA.addScaledVector(ab, -t).length() - s.w < r * .62) { ok = false; break; } }
      if (!ok) continue;
      const a = J.surf(x, Math.min(.985, z + r * .55)).divideScalar(hl), b = J.surf(x, Math.max(0, z - r * .55)).divideScalar(hl);
      seeds.push({ a, b, w: r * .9, hgt: r * (type === 'granular' ? .34 : .24), keel: type === 'granular' ? sc.keel * (1 - smoothstep(.55, .85, z)) : 0, small: 1, c: mulC(colorAt(x, z), .90 + .2 * hash2(row, k, 4)) });
    }
    hz += r * 1.62;
  }
  return seeds;
}

function floatTex(arr, w, h) { const t = new THREE.DataTexture(arr, w, h, THREE.RGBAFormat, THREE.FloatType); t.minFilter = t.magFilter = THREE.NearestFilter; t.needsUpdate = true; return t; }

const BAKE_FS = /* glsl */`
  precision highp float; precision highp sampler2D;
  uniform sampler2D uPos,uSeed,uIdx,uPat; uniform vec2 uPN; uniform vec4 uF[14]; uniform int uNF; uniform int uMode; uniform float uIN, uAmp; uniform vec3 uGapC; uniform float uEdge,uSpk; varying vec2 vUv;
  ${SK_COMMON.split('float skH0')[0]}
  vec3 P(vec2 uv){ vec2 q=uv*uPN; ivec2 i=ivec2(min(floor(q),uPN-1.)); vec2 f=q-vec2(i);
    #define T(x,y) texelFetch(uPos,i+ivec2(x,y),0).xyz
    return mix(mix(T(0,0),T(1,0),f.x),mix(T(0,1),T(1,1),f.x),f.y); }
  void main(){
    vec3 p=P(vUv); ivec2 g=ivec2(min(floor(vUv*uIN),uIN-1.));
    float d1=9.,d2=9.; int id=0; vec3 L1=vec3(0.); vec4 A1,B1; float along=0.;
    for(int k=0;k<4;k++){ vec4 ix=texelFetch(uIdx,ivec2(g.x*4+k,g.y),0);
      for(int c=0;c<4;c++){ int s=int(ix[c]+.5); vec4 A=texelFetch(uSeed,ivec2(s,0),0),B=texelFetch(uSeed,ivec2(s,1),0);
        vec3 ab=B.xyz-A.xyz, ap=p-A.xyz; float t=dot(ap,ab)/max(dot(ab,ab),1e-9), tc=clamp(t,0.,1.); vec3 r=ap-ab*tc; float d=length(r)-A.w;
        if(d<d1){ d2=d1; d1=d; id=s; A1=A; B1=B; L1=ap-ab*t; along=t; } else if(d<d2) d2=d; } }
    vec4 C=texelFetch(uSeed,ivec2(id,2),0); float w=A1.w, e=(d2-d1)*.5, small=C.a; float keel=floor(B1.w)/100., hgt=fract(B1.w);
    float bv=mix(min(.30*w,.010),.42*w,small), pl=smoothstep(0.,bv,e);
    float x=clamp(e/max(w,.004),0.,1.);
    float h=hgt*mix(pl*(.86+.14*smoothstep(0.,.6,x)), 1.-pow(1.-min(x*1.15,1.),2.2), small);
    float lat=length(L1)/w; h+=keel*hgt*1.1*exp(-lat*lat*26.)*smoothstep(0.,.35,x);
    h+=small*hgt*.55*clamp(along-.3,-1.,1.)*pl;                       // 覆瓦：后缘翘起
    float ao=mix(.42,1.,smoothstep(0.,bv*.9,e)), rn=skHash(vec2(float(id),3.));
    vec3 pat=texture2D(uPat,vUv).rgb, col=mix(C.rgb,pat,mix(.42,.18,small));
    col*=mix(1.-uEdge*.9,1.,smoothstep(0.,bv*1.4,e)); col=mix(uGapC,col,smoothstep(.0,.0016,e));
    float gr=skNoise(vUv*vec2(420.,360.)); col*=1.-uSpk*.7*smoothstep(.60,.82,gr); col*=.94+.12*skNoise(vUv*vec2(900.,800.));
    float ro=.5*(.82+.3*rn)+.12*(1.-pl);
    for(int k=0;k<uNF;k++){ vec4 f=uF[k]; vec3 m=vec3(abs(p.x)-f.x,p.y-f.y,p.z-f.z); float q=length(m)/abs(f.w);
      if(f.w>0.){ float in1=1.-smoothstep(.55,1.02,q); col=mix(col,vec3(.05,.035,.03),in1*.95); h*=1.-in1; ao*=1.-.6*in1; }
      else { float in1=1.-smoothstep(.98,1.09,q); col=mix(col,vec3(.05,.042,.038),in1); h*=1.-in1; } }
    if(uMode==0) gl_FragColor=vec4(pow(clamp(col,0.,1.),vec3(1./2.2)),ao); else gl_FragColor=vec4(h,ro,ao,1.);
  }`;

let _bake = null;
function bakeHead(sp, J, seeds, colorAt, W, H) {
  const hl = sp.head.len, N = 64, K = 16, ns = seeds.length;
  // 位置图（以头长为单位）
  const pw = J.NU + 1, ph = J.NV + 1, pa = new Float32Array(pw * ph * 4);
  for (let i = 0; i < pw * ph; i++) { pa[i * 4] = J.P[i * 3] / hl; pa[i * 4 + 1] = J.P[i * 3 + 1] / hl; pa[i * 4 + 2] = J.P[i * 3 + 2] / hl; }
  const lin = v => Math.pow(clamp(v / 255, 0, 1), 2.2);
  const sa = new Float32Array(ns * 3 * 4);
  seeds.forEach((s, i) => { sa.set([s.a.x, s.a.y, s.a.z, s.w], i * 4); sa.set([s.b.x, s.b.y, s.b.z, Math.floor(s.keel * 100) + Math.min(.99, s.hgt)], (ns + i) * 4); sa.set([lin(s.c[0]), lin(s.c[1]), lin(s.c[2]), s.small], (2 * ns + i) * 4); });
  // 每个 uv 小格预选最近的 16 枚种子
  const ia = new Float32Array(N * N * K), p = new V3(), dist = new Float32Array(ns), order = new Uint16Array(K);
  const hs = headShape(sp), sx = new Float32Array(ns * 7); seeds.forEach((s, i) => { const o = i * 7; sx[o] = s.a.x; sx[o + 1] = s.a.y; sx[o + 2] = s.a.z; sx[o + 3] = s.b.x - s.a.x; sx[o + 4] = s.b.y - s.a.y; sx[o + 5] = s.b.z - s.a.z; sx[o + 6] = 1 / Math.max(1e-9, sx[o + 3] ** 2 + sx[o + 4] ** 2 + sx[o + 5] ** 2); });
  for (let gy = 0; gy < N; gy++) for (let gx = 0; gx < N; gx++) {
    J.surf(1 - 2 * (gx + .5) / N, tToZ(hs, (gy + .5) / N).z).divideScalar(hl).toArray(dist, 0); p.fromArray(dist, 0);
    let cnt = 0;
    for (let i = 0; i < ns; i++) {
      const o = i * 7, ax = p.x - sx[o], ay = p.y - sx[o + 1], az = p.z - sx[o + 2]; let t = (ax * sx[o + 3] + ay * sx[o + 4] + az * sx[o + 5]) * sx[o + 6]; t = t < 0 ? 0 : t > 1 ? 1 : t;
      const d = Math.hypot(ax - sx[o + 3] * t, ay - sx[o + 4] * t, az - sx[o + 5] * t) - seeds[i].w; dist[i] = d;
      if (cnt < K || d < dist[order[cnt - 1]]) { let k = cnt < K ? cnt++ : K - 1; while (k > 0 && dist[order[k - 1]] > d) { order[k] = order[k - 1]; k--; } order[k] = i; }
    }
    for (let k = 0; k < K; k++) ia[(gy * N + gx) * K + k] = order[Math.min(k, cnt - 1)];
  }
  // 逐像素花纹（低频）
  const L = 160, da = new Uint8Array(L * L * 4);
  for (let y = 0; y < L; y++) { const z = tToZ(hs, (y + .5) / L).z; for (let x = 0; x < L; x++) { const c = colorAt(1 - 2 * (x + .5) / L, z), k = (y * L + x) * 4; da[k] = c[0]; da[k + 1] = c[1]; da[k + 2] = c[2]; da[k + 3] = 255; } }
  const pat = new THREE.DataTexture(da, L, L, THREE.RGBAFormat); pat.colorSpace = THREE.SRGBColorSpace; pat.minFilter = pat.magFilter = THREE.LinearFilter; pat.needsUpdate = true;

  if (!_bake) {
    _bake = new THREE.ShaderMaterial({ depthTest: false, depthWrite: false, vertexShader: 'varying vec2 vUv; void main(){ vUv=uv; gl_Position=vec4(position.xy,0.,1.); }', fragmentShader: BAKE_FS,
      uniforms: { uPos: {}, uSeed: {}, uIdx: {}, uPat: {}, uPN: { value: new THREE.Vector2() }, uF: { value: Array.from({ length: 14 }, () => new THREE.Vector4()) }, uNF: { value: 0 }, uMode: { value: 0 }, uIN: { value: N }, uAmp: { value: 1 }, uGapC: { value: new THREE.Color() }, uEdge: { value: .3 }, uSpk: { value: .1 } } });
    _bake._q = new ADDONS.FullScreenQuad(_bake);
  }
  const u = _bake.uniforms, r = App.renderer, tmp = [floatTex(pa, pw, ph), floatTex(sa, ns, 3), floatTex(ia, N * 4, N), pat];
  [u.uPos.value, u.uSeed.value, u.uIdx.value, u.uPat.value] = tmp; u.uPN.value.set(pw - 1, ph - 1); u.uNF.value = J.feats.length;
  J.feats.forEach((f, i) => u.uF.value[i].set(f.p.x / hl, f.p.y / hl, f.p.z / hl, (f.k === 'eye' ? -1 : 1) * f.r / hl));
  u.uGapC.value.setRGB(...sp.scales.gap.map(lin)); u.uEdge.value = sp.scales.edge ?? .3; u.uSpk.value = sp.scales.speckle ?? .1;
  const mk = type => { const t = new THREE.WebGLRenderTarget(W, H, { type, generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter, magFilter: THREE.LinearFilter, anisotropy: 8, depthBuffer: false }); return t; };
  const alb = mk(THREE.UnsignedByteType), hgt = mk(THREE.HalfFloatType), old = r.getRenderTarget(), tm = r.toneMapping; r.toneMapping = THREE.NoToneMapping;
  u.uMode.value = 0; r.setRenderTarget(alb); _bake._q.render(r); u.uMode.value = 1; r.setRenderTarget(hgt); _bake._q.render(r);
  r.setRenderTarget(old); r.toneMapping = tm; tmp.forEach(t => t.dispose());
  return { alb, hgt };
}

function buildHeadSkin(sp) {
  const hd = headDims(sp), L = sp.length, R = sp.radius, out = {};
  const up = sculptJaw(sp, hd, true, 128, 150); sp._eye = up.eye;
  const lo = sculptJaw(sp, hd, false, 96, 120);
  for (const [k, J] of [['upper', up], ['lower', lo]]) {
    const colorAt = (hx, hz) => { // 枕部颜色渐变到其后方身体的花纹
      const v = clamp((0.16 - hz) * sp.head.len / L * .2, 0, 1), r = R * sp.profile(0), s = k === 'upper' ? hx * .5 : Math.sign(hx || 1) * (1 - Math.abs(hx) * .5);
      const nk = Math.abs(s) > sp.scales.sV ? sp.belly(v, 0, Math.sign(s) * (1 - Math.abs(s)) / (1 - sp.scales.sV)) : sp.body(s * Math.PI * r, v * L, s, v, r, R, L);
      return mixC(nk, k === 'upper' ? sp.headCol(hx, hz, sp._eye) : sp.chin(hx, hz), smoothstep(0, .16, hz));
    };
    J.seeds = headSeeds(sp, J, k === 'upper', colorAt);
    out[k] = bakeHead(sp, J, J.seeds, colorAt, 2048, k === 'upper' ? 2048 : 1024);
  }
  out.model = { up, lo };
  return out;
}
