'use strict';
// ============================================================
//  nature.js — 自然材质与植被
//  地面 / 岩石 / 树皮都在世界坐标里逐像素求高度与颜色，没有贴图重复感；
//  落叶、草、蕨、碎石为实例化网格；太阳光叠加林冠光斑（海里则是焦散）
// ============================================================
const NAT = { time: { value: 0 }, track: { value: null } };

const NOISE3 = /* glsl */`
  float nh(vec3 p){ p=fract(p*.1031); p+=dot(p,p.zyx+31.32); return fract((p.x+p.y)*p.z); }
  float n3(vec3 p){ vec3 i=floor(p),f=fract(p); f=f*f*(3.-2.*f);
    return mix(mix(mix(nh(i),nh(i+vec3(1,0,0)),f.x),mix(nh(i+vec3(0,1,0)),nh(i+vec3(1,1,0)),f.x),f.y),
               mix(mix(nh(i+vec3(0,0,1)),nh(i+vec3(1,0,1)),f.x),mix(nh(i+vec3(0,1,1)),nh(i+vec3(1,1,1)),f.x),f.y),f.z); }
  float PX=0.; float lod(float fr){ return 1.-smoothstep(.18,.55,PX*fr); }
  float fb3(vec3 p){ return n3(p)*.5+n3(p*2.03+7.1)*.27+n3(p*4.1+3.3)*.15+n3(p*8.3+1.7)*.08; }`;

// 太阳光调制：shadow.radius 在 PCFSoft 下不被使用，这里借它传参（1..2 = 林冠光斑强度，>=100 = 水下焦散 + 时间）
(() => {
  const key = 'getDirectionalLightInfo( directionalLight, directLight );';
  const c = THREE.ShaderChunk.lights_fragment_begin;
  if (!c.includes(key)) { console.warn('Three.js 版本变化：光斑注入点未找到'); return; }
  THREE.ShaderChunk.lights_fragment_begin = c.replace(key, key + `
    #if defined( USE_SHADOWMAP ) && ( UNROLLED_LOOP_INDEX < NUM_DIR_LIGHT_SHADOWS )
      directLight.color *= sunMod( -vViewPosition, directLight.direction, directionalLightShadows[ i ].shadowRadius );
    #endif`);
  THREE.ShaderChunk.lights_pars_begin += `
    float smh(vec2 p){ vec3 q=fract(vec3(p.xyx)*.1031); q+=dot(q,q.yzx+33.33); return fract((q.x+q.y)*q.z); }
    float smn(vec2 p){ vec2 i=floor(p),f=fract(p); f=f*f*(3.-2.*f); return mix(mix(smh(i),smh(i+vec2(1,0)),f.x),mix(smh(i+vec2(0,1)),smh(i+vec2(1,1)),f.x),f.y); }
    float sunMod(vec3 vp, vec3 ld, float k){
      if(k<=1.0001) return 1.;
      mat3 iv=transpose(mat3(viewMatrix)); vec3 w=iv*vp+cameraPosition, L=iv*ld; vec2 q=w.xz-L.xz/max(L.y,.2)*w.y;
      if(k<50.){ float n=smn(q*.23)*.5+smn(q*.62+5.)*.32+smn(q*1.55+9.)*.18; return mix(1.,mix(.10,1.45,smoothstep(.40,.60,n)),k-1.); }
      float t=(k-100.)*.9; vec2 p=q*.55; float a=0.; mat2 m=mat2(.8,-.6,.6,.8);
      for(int i=0;i<3;i++){ p=m*p*1.25; float f=float(i); p+=vec2(sin(t*.5+p.y*1.3+f),cos(t*.43+p.x*1.2+f*2.))*.55; a+=pow(1.-abs(sin(p.x+sin(p.y))),7.); }
      return .55+a*1.15;
    }`;
})();

function patchProc(mat, key, glsl) {
  mat.onBeforeCompile = sh => {
    if (key === 'gdesert') sh.uniforms.uTrack = NAT.track;
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vWP; varying vec3 vWN; varying vec3 vOP; varying vec2 modelOff;')
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        vec4 wp0=vec4(position,1.); vec3 wn0=normal; vOP=position; modelOff=modelMatrix[3].xz;
        #ifdef USE_INSTANCING
          wp0=instanceMatrix*wp0; wn0=mat3(instanceMatrix)*wn0;
        #endif
        vWP=(modelMatrix*wp0).xyz; vWN=mat3(modelMatrix)*wn0;`);
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nvarying vec3 vWP; varying vec3 vWN; varying vec3 vOP; varying vec2 modelOff;\n' + SK_COMMON + NOISE3 + glsl)
      .replace('#include <map_fragment>', `#include <map_fragment>\n PX=max(length(dFdx(vWP)),length(dFdy(vWP))); { vec3 wn=normalize(vWN); vec3 q=${key === 'bark' ? 'vOP+n3(vec3(modelOff,1.))*7.' : 'vWP'}; float h=sH(q); skDH.xy=vec2(sH(q+dFdx(q))-h,sH(q+dFdy(q))-h); skRough=.95; sC(q,wn,h); diffuseColor.rgb*=skCol; }`)
      .replace('#include <roughnessmap_fragment>', 'float roughnessFactor=clamp(skRough,.05,1.);')
      .replace('#include <normal_fragment_maps>', 'normal=skPerturb(-vViewPosition,normal,skDH.xy,faceDirection);')
      .replace('#include <aomap_fragment>', 'reflectedLight.indirectDiffuse*=skAO; reflectedLight.directDiffuse*=mix(1.,skAO,.5); reflectedLight.indirectSpecular*=skAO;');
  };
  mat.customProgramCacheKey = () => 'proc-' + key;
  return mat;
}

const GROUND_GLSL = {
  // 风成沙纹：迎风坡缓、背风坡陡，粗砂积在波谷
  desert: `
    uniform sampler2D uTrack; float trk(vec2 p){ vec2 u=p/80.+.5; return (u.x<0.||u.x>1.||u.y<0.||u.y>1.)?0.:texture2D(uTrack,vec2(u.x,1.-u.y)).a; }
    float rip(vec2 p,float f){ float w=n3(vec3(p*.16,1.))*7.+n3(vec3(p*.5,4.))*1.6; float a=(p.y*.95+p.x*.28)*f+w; return .5+.5*sin(a+.55*sin(a)); }
    float sH(vec3 q){ vec2 p=q.xz; float m=smoothstep(.25,.7,n3(vec3(p*.09,2.))), t=trk(p);
      return -t*.13+.16*t*(1.-t) + rip(p,9.)*mix(.014,.040,m)*lod(1.6)*(1.-t*.85) + rip(p*1.0+9.,27.)*.0035*lod(5.) + n3(vec3(p*24.,1.))*.0045*lod(24.) + n3(vec3(p*70.,3.))*.0022*lod(70.) + fb3(vec3(p*.8,0.))*.05; }
    void sC(vec3 q,vec3 n,float h){ vec2 p=q.xz; float r=rip(p,9.), g=n3(vec3(p*85.,7.)), b=fb3(vec3(p*.35,3.));
      skCol=mix(vec3(.50,.315,.165),vec3(.66,.455,.262),b); skCol*=mix(.80,1.06,r); skCol=mix(skCol,vec3(.30,.18,.10),(1.-r)*.22*lod(2.));
      skCol*=mix(1.,mix(.62,1.34,smoothstep(.15,.85,g)),lod(85.)*.75); if(g>.86) skCol=mix(skCol,vec3(.85,.80,.72),lod(85.)*.6);
      float t=trk(p); skCol*=1.-.20*t; skRough=.93; skAO=mix(.80,1.,mix(r,.8,t)); }`,
  forest: `
    float sH(vec3 q){ vec2 p=q.xz; float a=fb3(vec3(p*1.3,1.)); float rd=1.-abs(n3(vec3(p*2.6,5.))*2.-1.);
      return a*.16+rd*rd*.035+n3(vec3(p*11.,2.))*.022*lod(11.)+n3(vec3(p*34.,6.))*.010*lod(34.)+n3(vec3(p*90.,6.))*.004*lod(90.); }
    void sC(vec3 q,vec3 n,float h){ vec2 p=q.xz; float a=fb3(vec3(p*1.3,1.)), m=fb3(vec3(p*.23,8.)), g=n3(vec3(p*36.,3.));
      skCol=mix(vec3(.030,.019,.011),vec3(.105,.066,.036),a); skCol=mix(skCol,vec3(.16,.105,.06),smoothstep(.62,.9,g)*.6*lod(36.));
      float mo=smoothstep(.55,.68,m+(a-.5)*.25); skCol=mix(skCol,mix(vec3(.030,.055,.010),vec3(.10,.15,.030),g),mo*.85);
      skRough=mix(.78,.97,a); skAO=smoothstep(.12,.55,a)*.45+.55; }`,
  bamboo: `
    float sH(vec3 q){ vec2 p=q.xz; float a=fb3(vec3(p*1.5,1.)); return a*.13+n3(vec3(p*12.,2.))*.02*lod(12.)+n3(vec3(p*38.,6.))*.009*lod(38.)+n3(vec3(p*90.,6.))*.004*lod(90.); }
    void sC(vec3 q,vec3 n,float h){ vec2 p=q.xz; float a=fb3(vec3(p*1.5,1.)), m=fb3(vec3(p*.27,8.)), g=n3(vec3(p*36.,3.));
      skCol=mix(vec3(.040,.028,.014),vec3(.13,.090,.045),a); float mo=smoothstep(.46,.62,m+(a-.5)*.3); skCol=mix(skCol,mix(vec3(.035,.065,.012),vec3(.12,.18,.035),g),mo*.9);
      skRough=mix(.8,.97,a); skAO=smoothstep(.12,.55,a)*.4+.6; }`,
  sea: `
    float rip(vec2 p,float f){ float w=n3(vec3(p*.2,1.))*6.+n3(vec3(p*.7,4.))*1.3; return pow(.5+.5*sin((p.y*.9+p.x*.4)*f+w),1.5); }
    float sH(vec3 q){ vec2 p=q.xz; return rip(p,4.2)*.075*lod(1.)+n3(vec3(p*24.,1.))*.008*lod(24.)+n3(vec3(p*70.,3.))*.004*lod(70.); }
    void sC(vec3 q,vec3 n,float h){ vec2 p=q.xz; float r=rip(p,4.2), g=n3(vec3(p*80.,7.)); skCol=mix(vec3(.40,.36,.26),vec3(.66,.62,.48),r*.7+.3*g); skCol=mix(skCol,vec3(.24,.24,.14),smoothstep(.55,.75,fb3(vec3(p*.3,2.)))*.4); skAO=mix(.75,1.,r); skRough=.9; }`,
};
const ROCK_GLSL = (a, b, moss, lichen) => `
  float sH(vec3 p){ float r=fb3(p*1.5), cr=1.-smoothstep(0.,.06,abs(n3(p*1.1+4.)-.5)); return r*.20-cr*.035+n3(p*9.)*.030*lod(9.)+n3(p*27.)*.012*lod(27.)+n3(p*75.)*.005*lod(75.); }
  void sC(vec3 p,vec3 n,float h){ float r=fb3(p*1.5+2.), g=n3(p*30.), cr=1.-smoothstep(0.,.07,abs(n3(p*1.1+4.)-.5)); skCol=mix(${a},${b},r*.75+g*.25*lod(30.)); skCol*=1.-.5*cr;
    float li=smoothstep(.60,.68,fb3(p*2.7+9.)); skCol=mix(skCol,${lichen},li*.55); float mo=smoothstep(.42,.75,n.y+(fb3(p*2.2)-.5)*1.3-.12)*${moss}; skCol=mix(skCol,mix(vec3(.030,.055,.010),vec3(.11,.16,.030),g),mo);
    skRough=mix(.82,.97,mo); skAO=smoothstep(.15,.5,h/.2+.12)*.4+.6; }`;
const BARK_GLSL = `
  float ridg(vec3 p){ vec3 q=vec3(p.x*2.6,p.y*.42,p.z*2.6); float w=n3(p*.9)*1.2; float a=1.-abs(n3(q+w)*2.-1.), b=1.-abs(n3(q*2.1+3.+w)*2.-1.); return a*.65+b*.35; }
  float sH(vec3 p){ float r=ridg(p); return pow(r,1.6)*.17+n3(p*vec3(14.,5.,14.))*.022*lod(14.)+n3(p*40.)*.008*lod(40.); }
  void sC(vec3 p,vec3 n,float h){ float r=ridg(p), g=n3(p*vec3(20.,7.,20.)); skCol=mix(vec3(.030,.020,.014),vec3(.17,.125,.088),smoothstep(.25,.95,r)*.8+g*.2);
    float mo=smoothstep(.50,.75,fb3(p*vec3(.7,.35,.7)+3.)+ (n.y>.3?.25:0.) )*.9; skCol=mix(skCol,mix(vec3(.028,.05,.010),vec3(.10,.15,.03),g),mo); skRough=.95; skAO=smoothstep(.1,.7,r)*.6+.4; }`;

const natMats = {};
function groundMat(kind) { return natMats['g' + kind] || (natMats['g' + kind] = patchProc(new THREE.MeshStandardMaterial({ roughness: 1 }), 'g' + kind, GROUND_GLSL[kind])); }
function rockMat(kind) {
  const d = { gray: ['vec3(.095,.092,.085)', 'vec3(.29,.28,.26)', '.95', 'vec3(.30,.32,.24)'], red: ['vec3(.20,.085,.045)', 'vec3(.46,.24,.14)', '0.', 'vec3(.50,.36,.24)'], sea: ['vec3(.07,.09,.085)', 'vec3(.22,.24,.21)', '.35', 'vec3(.34,.20,.26)'] }[kind];
  return natMats['r' + kind] || (natMats['r' + kind] = patchProc(new THREE.MeshStandardMaterial({ roughness: 1 }), 'r' + kind, ROCK_GLSL(d[0], d[1], d[2], d[3])));
}
function barkMat() { return natMats.bark || (natMats.bark = patchProc(new THREE.MeshStandardMaterial({ roughness: 1 }), 'bark', BARK_GLSL)); }

// 风：顶点随高度摆动（草、蕨、竹叶、海草共用）
function windy(mat, amp = 0.12, freq = 1.4, translucent = 0.35) {
  mat.onBeforeCompile = sh => {
    sh.uniforms.uT = NAT.time;
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nuniform float uT;')
      .replace('#include <project_vertex>', `vec4 mvPosition=vec4(transformed,1.);
        #ifdef USE_INSTANCING
          mvPosition=instanceMatrix*mvPosition;
        #endif
        { vec4 w=modelMatrix*mvPosition; float k=uv.y*uv.y*${amp.toFixed(3)}; float ph=w.x*.35+w.z*.28; w.x+=k*(sin(uT*${freq.toFixed(2)}+ph)+.4*sin(uT*${(freq * 2.7).toFixed(2)}+ph*3.)); w.z+=k*.7*cos(uT*${(freq * .8).toFixed(2)}+ph*1.3); mvPosition=viewMatrix*w; }
        gl_Position=projectionMatrix*mvPosition;`);
    // 逆光透射：叶片背光时仍透亮
    sh.fragmentShader = sh.fragmentShader.replace('#include <aomap_fragment>', `
      #if NUM_DIR_LIGHTS > 0
        reflectedLight.directDiffuse += diffuseColor.rgb*directionalLights[0].color*max(0.,dot(-normal,directionalLights[0].direction))*${(translucent / Math.PI).toFixed(3)};
      #endif`);
  };
  mat.customProgramCacheKey = () => `wind${amp}|${freq}|${translucent}`;
  return mat;
}

// ---------------------------------------------------------------- 叶片贴图（灰度明暗 + 叶脉，颜色由实例色给出）
function leafTex(kind) {
  const W = 256, H = 384, c = mkCanvas(W, H), g = c.getContext('2d'), r = mulberry32(kind.length * 31 + 7), cx = W / 2;
  const half = t => { // 半宽轮廓 t: 0 叶尖 → 1 叶柄
    const b = Math.pow(Math.sin(Math.PI * Math.pow(t, kind === 'long' ? .9 : .78)), kind === 'long' ? 1.1 : .8);
    if (kind === 'oak') return b * 92 * (1 - .34 * Math.pow(Math.abs(Math.sin(t * Math.PI * 4.2)), 1.5));
    if (kind === 'long') return b * 40;
    return b * 88 * (1 + .03 * Math.sin(t * 90));
  };
  const y0 = 10, y1 = H - 46, Y = t => lerp(y0, y1, t);
  g.beginPath(); g.moveTo(cx, y0); for (let i = 0; i <= 120; i++) { const t = i / 120; g.lineTo(cx + half(t), Y(t)); } for (let i = 120; i >= 0; i--) { const t = i / 120; g.lineTo(cx - half(t), Y(t)); } g.closePath();
  g.save(); g.clip();
  const gr = g.createLinearGradient(0, 0, W, 0); gr.addColorStop(0, '#b0b0b0'); gr.addColorStop(.46, '#f2f2f2'); gr.addColorStop(.5, '#9a9a9a'); gr.addColorStop(.54, '#e4e4e4'); gr.addColorStop(1, '#a8a8a8'); g.fillStyle = gr; g.fillRect(0, 0, W, H);
  for (let i = 0; i < 900; i++) { const l = r() < .5 ? 40 : 235; g.fillStyle = `rgba(${l},${l * .9 | 0},${l * .8 | 0},${.04 + r() * .10})`; g.beginPath(); g.ellipse(r() * W, r() * H, 2 + r() * 14, 2 + r() * 10, r() * 3, 0, TAU); g.fill(); }
  for (let i = 0; i < 12; i++) { g.fillStyle = `rgba(40,24,12,${.2 + r() * .4})`; g.beginPath(); g.arc(r() * W, r() * H, 1 + r() * 6, 0, TAU); g.fill(); }
  g.strokeStyle = 'rgba(255,245,215,.75)'; g.lineWidth = 2;
  const nv = kind === 'long' ? 0 : 9; for (let i = 1; i <= nv; i++) for (const s of [1, -1]) { const t = i / (nv + 1), y = Y(t) + 26; g.lineWidth = 1.7; g.beginPath(); g.moveTo(cx, y); g.quadraticCurveTo(cx + s * half(t) * .55, y - 16, cx + s * half(t) * 1.1, y - 50); g.stroke(); }
  if (kind === 'long') { g.lineWidth = .8; for (let x = -40; x < 40; x += 6) { g.beginPath(); g.moveTo(cx + x, y0); g.lineTo(cx + x, y1); g.stroke(); } }
  g.restore();
  g.strokeStyle = 'rgba(205,185,150,1)'; g.lineWidth = 4; g.beginPath(); g.moveTo(cx, y0 + 14); g.lineTo(cx, H - 4); g.stroke();
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8; return t;
}
// 卷曲的叶片网格（躺在 xz 平面，叶尖朝 -z）
function leafGeo(w, l, curl, bend, twist = 0) {
  const g = new THREE.PlaneGeometry(w, l, 4, 7); g.rotateX(-Math.PI / 2); const p = g.attributes.position;
  for (let i = 0; i < p.count; i++) { const x = p.getX(i) / w * 2, z = p.getZ(i) / l * 2; p.setY(i, curl * x * x * w + bend * z * z * l + twist * x * z * w + .02 * Math.sin(z * 7 + x * 3) * w); }
  g.computeVertexNormals(); return g;
}
function scatter(im, n, rnd, place) {
  const m = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler(), p = new V3(), s = new V3(), c = new THREE.Color();
  for (let i = 0; i < n; i++) { s.set(1, 1, 1); c.set(0xffffff); place(i, p, e, s, c); q.setFromEuler(e); m.compose(p, q, s); im.setMatrixAt(i, m); im.setColorAt(i, c); }
  im.instanceMatrix.needsUpdate = true; im.receiveShadow = true; im.frustumCulled = false; return im;
}
const discPt = (rnd, r0, r1) => { const a = rnd() * TAU, r = Math.sqrt(lerp(r0 * r0, r1 * r1, rnd())); return [Math.cos(a) * r, Math.sin(a) * r]; };

/** 立体落叶层 */
function leafLitter(hf, rnd, o) {
  const g = new THREE.Group();
  o.kinds.forEach(([kind, w, l, n, pal], idx) => {
    const mat = new THREE.MeshStandardMaterial({ map: leafTex(kind), alphaTest: .45, side: THREE.DoubleSide, roughness: .72 });
    const im = new THREE.InstancedMesh(leafGeo(w, l, .16 + .1 * idx, .05, .10), mat, n), cols = pal.map(c => new THREE.Color(c));
    scatter(im, n, rnd, (i, p, e, s, c) => {
      const near = i < n * .72, [x, z] = discPt(rnd, 0, near ? o.r * .62 : o.r * 1.5), k = .6 + rnd() * .75;
      p.set(x, hf(x, z) + .02 + rnd() * .05, z); e.set((rnd() - .5) * .5, rnd() * TAU, (rnd() - .5) * .5); s.set(k, k * (rnd() < .3 ? -.6 : 1) * (.5 + rnd()), k);
      c.copy(cols[(rnd() * cols.length) | 0]).multiplyScalar(.55 + rnd() * .75);
    });
    im.castShadow = true; g.add(im);
  });
  return g;
}

/** 弯曲草叶：每株多片，实例化 */
function grassField(n, r0, r1, rnd, hf, pal, h0, h1, o = {}) {
  const S = 6, B = o.blades || 9, pos = [], uv = [], idx = [];
  for (let b = 0; b < B; b++) {
    const a = rnd() * TAU, lean = .15 + rnd() * .75, h = .55 + rnd() * .45, w = (o.w || .035) * (.7 + rnd() * .6), ox = (rnd() - .5) * .35, oz = (rnd() - .5) * .35, dx = Math.cos(a), dz = Math.sin(a), base = pos.length / 3;
    for (let k = 0; k <= S; k++) { const t = k / S, ww = w * (1 - Math.pow(t, 1.8)), f = lean * t * t * h, y = h * t * (1 - lean * .35 * t); pos.push(ox + dx * f - dz * ww, y, oz + dz * f + dx * ww, ox + dx * f + dz * ww, y, oz + dz * f - dx * ww); uv.push(0, t, 1, t); if (k) { const i = base + k * 2; idx.push(i - 2, i - 1, i, i - 1, i + 1, i); } }
  }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); g.setIndex(idx); g.computeVertexNormals();
  const c = mkCanvas(8, 128), x = c.getContext('2d'), gr = x.createLinearGradient(0, 128, 0, 0); gr.addColorStop(0, '#3a3a30'); gr.addColorStop(.35, '#a8a898'); gr.addColorStop(1, '#ffffff'); x.fillStyle = gr; x.fillRect(0, 0, 8, 128); x.fillStyle = 'rgba(0,0,0,.25)'; x.fillRect(3, 0, 1, 128);
  const tex = new THREE.CanvasTexture(c); tex.colorSpace = THREE.SRGBColorSpace;
  const mat = windy(new THREE.MeshStandardMaterial({ map: tex, side: THREE.DoubleSide, roughness: .65 }), o.wind ?? .10, o.freq ?? 1.5, .5), cols = pal.map(v => new THREE.Color(v));
  const im = new THREE.InstancedMesh(g, mat, n), clumps = Array.from({ length: Math.ceil(n / 7) }, () => discPt(rnd, r0, r1));
  scatter(im, n, rnd, (i, p, e, s, col) => { const c0 = clumps[(rnd() * clumps.length) | 0], x = c0[0] + (rnd() - .5) * 2.2, z = c0[1] + (rnd() - .5) * 2.2, h = lerp(h0, h1, rnd()); p.set(x, hf(x, z) - .03, z); e.set(0, rnd() * TAU, 0); s.set(h * .9 + .15, h, h * .9 + .15); col.copy(cols[(rnd() * cols.length) | 0]).multiplyScalar(.75 + rnd() * .5); });
  im.castShadow = true; return im;
}

/** 蕨：羽状复叶贴图 + 弯曲的叶轴 */
function fernTex() {
  const W = 512, H = 1024, c = mkCanvas(W, H), g = c.getContext('2d'), cx = W / 2, N = 24;
  for (let i = N; i >= 0; i--) {
    const t = i / N, y = lerp(H - 90, 22, t), len = (W * .47) * Math.pow(Math.sin(Math.PI * Math.min(1, .20 + t * .80)), .85) * (1 - t * .25) + 6;
    for (const s of [1, -1]) {
      const n = Math.max(3, Math.round(len / 13)), ang = -.30 - t * .35;
      for (let k = 0; k < n; k++) { // 二回小羽片
        const f = k / n, px = cx + s * f * len * Math.cos(ang), py = y + f * len * Math.sin(ang), sz = 20 * (1 - f * .72) * (1 - t * .5) + 4, lum = 150 + 70 * f + 25 * Math.sin(i * 7 + k * 3);
        for (const q of [1, -1]) { g.save(); g.translate(px, py); g.rotate(s * (ang * -1) * 0 + q * 1.05 + (s > 0 ? ang : Math.PI - ang)); g.fillStyle = `rgb(${lum * .92 | 0},${lum | 0},${lum * .75 | 0})`; g.beginPath(); g.ellipse(sz * .55, 0, sz * .62, sz * .27, 0, 0, TAU); g.fill(); g.restore(); }
      }
      g.strokeStyle = 'rgb(150,160,95)'; g.lineWidth = 2.2; g.beginPath(); g.moveTo(cx, y); g.lineTo(cx + s * len * Math.cos(ang), y + len * Math.sin(ang)); g.stroke();
    }
  }
  g.strokeStyle = 'rgb(150,135,85)'; g.lineWidth = 6; g.beginPath(); g.moveTo(cx, H); g.lineTo(cx, 16); g.stroke();
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8; return t;
}
function fernField(n, r0, r1, rnd, hf, pal, avoid = []) {
  const pos = [], uv = [], idx = [], F = 11, S = 12;
  for (let f = 0; f < F; f++) {
    const a = f / F * TAU + (rnd() - .5) * .5, L = .75 + rnd() * .45, up = .75 + rnd() * .5, w = .24 * L; let y = .02, r = .03, pit = up; const sx = -Math.sin(a), sz = Math.cos(a), base = pos.length / 3;
    for (let k = 0; k <= S; k++) { const t = k / S; const px = Math.cos(a) * r, pz = Math.sin(a) * r, dr = .05 * Math.sin(t * 9 + f); for (const s of [-1, 0, 1]) { pos.push(px + sx * s * w + dr * sx * .3, y + (s ? .055 * L : 0) * (1 - t * .5), pz + sz * s * w + dr * sz * .3); uv.push((s + 1) / 2, t); } if (k) for (const o of [0, 1]) { const i = base + k * 3 + o; idx.push(i - 3, i - 2, i, i - 2, i + 1, i); } y += Math.sin(pit) * L / S; r += Math.cos(pit) * L / S; pit -= (1.5 + .5 * f / F) / S; }
  }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); g.setIndex(idx); g.computeVertexNormals();
  const im = new THREE.InstancedMesh(g, windy(new THREE.MeshStandardMaterial({ map: fernTex(), alphaTest: .4, side: THREE.DoubleSide, roughness: .85, envMapIntensity: .55 }), .07, 1.1, .7), n), cols = pal.map(c => new THREE.Color(c));
  scatter(im, n, rnd, (i, p, e, s, c) => { let x, z, k = 0; do [x, z] = discPt(rnd, r0, r1); while (avoid.some(a => Math.hypot(x - a.x, z - a.z) < a.r) && k++ < 12); const sc = 1.7 + rnd() * 1.8; p.set(x, hf(x, z) - .05, z); e.set((rnd() - .5) * .2, rnd() * TAU, (rnd() - .5) * .2); s.setScalar(sc); c.copy(cols[(rnd() * cols.length) | 0]).multiplyScalar(.7 + rnd() * .5); });
  im.castShadow = true; return im;
}

function pebbles(n, r1, rnd, hf, mat, s0, s1, pal) {
  const im = new THREE.InstancedMesh(makeRockGeo(4.4, .62, 2), mat, n), cols = (pal || [0xffffff]).map(c => new THREE.Color(c));
  scatter(im, n, rnd, (i, p, e, s, c) => { const [x, z] = discPt(rnd, 0, r1), k = lerp(s0, s1, Math.pow(rnd(), 3)); p.set(x, hf(x, z) + k * .12, z); e.set(rnd() * .5, rnd() * TAU, rnd() * .5); s.set(k * (.8 + rnd() * .6), k * (.6 + rnd() * .4), k); c.copy(cols[(rnd() * cols.length) | 0]).multiplyScalar(.7 + rnd() * .6); });
  im.castShadow = true; return im;
}
function twigs(n, r1, rnd, hf, color, len0, len1, th = .035) {
  const c = new THREE.CatmullRomCurve3([new V3(-.5, 0, 0), new V3(-.2, .05, .05), new V3(.12, .02, -.05), new V3(.5, .07, .03)]), a = new THREE.TubeGeometry(c, 14, th, 6), b = new THREE.TubeGeometry(new THREE.CatmullRomCurve3([new V3(.02, .03, -.03), new V3(.16, .09, .12), new V3(.27, .10, .24)]), 8, th * .6, 5);
  const im = new THREE.InstancedMesh(ADDONS.BufferGeometryUtils.mergeGeometries([a, b]), new THREE.MeshStandardMaterial({ color, roughness: .9 }), n);
  scatter(im, n, rnd, (i, p, e, s, c) => { const [x, z] = discPt(rnd, 0, r1), k = lerp(len0, len1, rnd()); p.set(x, hf(x, z) + .05, z); e.set(rnd() * .4, rnd() * TAU, (rnd() - .5) * .2); s.set(k, .6 + k * .35, .6 + k * .35); c.setScalar(.6 + rnd() * .7); });
  im.castShadow = true; return im;
}
// 荒漠灌木：从基部丛生的细枝 + 小叶
function shrubField(n, r0, r1, rnd, hf) {
  const parts = [], lp = [], lu = [], li = [], br = (p, d, L, r, dep) => {
    const e = p.clone().addScaledVector(d, L), mid = p.clone().lerp(e, .5).add(new V3(rnd() - .5, rnd() * .3, rnd() - .5).multiplyScalar(L * .22)); parts.push(new THREE.TubeGeometry(new THREE.CatmullRomCurve3([p, mid, e]), 4, r, 4));
    if (dep) for (let k = 0; k < 3; k++) br(p.clone().lerp(e, .55 + .2 * k + rnd() * .05), d.clone().add(new V3(rnd() - .5, rnd() * .5, rnd() - .5).multiplyScalar(1.3)).normalize(), L * .62, r * .6, dep - 1);
    if (dep < 2) for (let k = 0; k < 12; k++) { const q = p.clone().lerp(e, .25 + rnd() * .8), a = new V3(rnd() - .5, rnd() * .8, rnd() - .5).normalize().multiplyScalar(.055), b = new V3().crossVectors(a, new V3(rnd(), rnd(), rnd())).normalize().multiplyScalar(.022), i = lp.length / 3; for (const v of [q, q.clone().add(a).add(b), q.clone().addScaledVector(a, 2), q.clone().add(a).sub(b)]) { lp.push(v.x, v.y, v.z); lu.push(.5, .3 + v.y * .4); } li.push(i, i + 1, i + 2, i, i + 2, i + 3); }
  };
  for (let i = 0; i < 9; i++) { const a = i / 9 * TAU + rnd(); br(new V3(Math.cos(a) * .06, 0, Math.sin(a) * .06), new V3(Math.cos(a) * .75, .8 + rnd() * .5, Math.sin(a) * .75).normalize(), .62 + rnd() * .3, .017, 2); }
  const lg = new THREE.BufferGeometry(); lg.setAttribute('position', new THREE.Float32BufferAttribute(lp, 3)); lg.setAttribute('uv', new THREE.Float32BufferAttribute(lu, 2)); lg.setIndex(li); lg.computeVertexNormals();
  const g = new THREE.Group(), pl = Array.from({ length: n }, () => [discPt(rnd, r0, r1), rnd() * TAU, 1.2 + rnd() * 1.4]);
  for (const [geo, mat] of [[ADDONS.BufferGeometryUtils.mergeGeometries(parts), new THREE.MeshStandardMaterial({ color: 0x7a6248, roughness: .95 })], [lg, windy(new THREE.MeshStandardMaterial({ color: 0x8c9a58, roughness: .7, side: THREE.DoubleSide }), .04, 2, .4)]]) {
    const im = new THREE.InstancedMesh(geo, mat, n); scatter(im, n, rnd, (i, p, e, s, c) => { const [[x, z], a, k] = pl[i]; p.set(x, hf(x, z) - .04, z); e.set(0, a, 0); s.setScalar(k); c.setScalar(.8 + (i % 5) * .08); }); im.castShadow = true; g.add(im);
  }
  g.userData.pts = pl.map(([[x, z], , k]) => ({ x, z, r: k * .7 })); return g;
}
// 树干：根部外扩、轻微弯曲
function trunkGeo(r, h, seed, flare = 1.9) {
  const g = new THREE.CylinderGeometry(r * .72, r, h, 40, 40); g.translate(0, h / 2, 0); const p = g.attributes.position;
  for (let i = 0; i < p.count; i++) { const x = p.getX(i), y = p.getY(i), z = p.getZ(i), a = Math.atan2(z, x), t = y / h, root = Math.exp(-y / (r * 1.5)); const k = 1 + (flare - 1) * root * (.55 + .75 * Math.pow(.5 + .5 * Math.cos(a * 5 + seed), 2)) + .06 * (vnoise(a * 2 + seed, y * .7, 3) - .5); p.setXYZ(i, x * k + Math.sin(t * 3 + seed) * r * .5 * t, y, z * k + Math.cos(t * 2.2 + seed) * r * .5 * t); }
  g.computeVertexNormals(); return g;
}

// ---------------------------------------------------------------- 天空（可见天幕与环境反射共用）
const SKY_FS = /* glsl */`
  uniform vec3 top,horizon,bottom,sunDir,sunCol; uniform float sunAmt,uKind,uCloud,uEnv; varying vec3 vD; ${NOISE3}
  void main(){ vec3 d=normalize(vD); float h=d.y; vec3 sd=normalize(sunDir); float s=max(dot(d,sd),0.);
    vec3 c=h>0.?mix(horizon,top,pow(h,.55)):mix(horizon,bottom,pow(-h,.35));
    if(h>.02&&uCloud>0.){ vec2 p=d.xz/(h+.12)*1.1; float n=fb3(vec3(p,1.))*.75+fb3(vec3(p*3.1,4.))*.25; float cl=smoothstep(.50,.78,n)*smoothstep(.02,.22,h)*uCloud; vec3 cc=mix(horizon*.92,vec3(1.18,1.14,1.08)*sunCol,smoothstep(.5,.95,n)*.6+.3*s); c=mix(c,cc,cl); }
    c+=sunCol*(pow(s,1400.)*14.*(1.-uEnv)+pow(s,60.)*.35+pow(s,8.)*.14)*sunAmt;
    float az=atan(d.z,d.x);
    if(uKind>.5){ // 远景剪影：随高度隐入雾中
      vec3 far=horizon;
      for(int i=0;i<3;i++){ float f=float(i), e; vec3 p=vec3(cos(az),sin(az),f*3.);
        if(uKind<1.5){ e=.30-.075*f+.10*fb3(p*(5.+f*3.))+.07*n3(p*(34.+f*16.)); float tr=n3(vec3(az*(26.+f*14.),h*.6,f+2.)); float lf=fb3(vec3(az*(9.+f*6.),h*9.,f*2.)); far=horizon*mix(vec3(.96,1.,.90),vec3(.34,.42,.26),(.10+.17*f)+.20*smoothstep(.60,.74,tr)*(.5+.5*f)+.34*smoothstep(.35,.75,lf)*smoothstep(.0,.22,h)); }
        else if(uKind<2.5){ float m=n3(p*(2.2+f)); e=.015+.085*smoothstep(.48,.56,m)*(1.-.28*f)+.018*n3(p*11.); far=horizon*mix(vec3(1.),vec3(.46,.26,.20),.42+.22*f); }
        else { e=.52-.1*f+.16*n3(p*(26.+f*22.)); far=horizon*mix(vec3(.80,.92,.70),vec3(.18,.32,.10),.20+.20*f+.45*smoothstep(.45,.7,n3(vec3(az*(48.+f*22.),h*.7,f))))*(1.-.3*n3(vec3(az*60.,h*22.,f))); }
        c=mix(c,far,smoothstep(e+.012,e-.012,h)*step(-.08,h)); } }
    gl_FragColor=vec4(c,1.);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }`;

// 鱼：纺锤形身体 + 背鳍尾鳍，沿体长轻摆
function fishGeo() {
  const pos = [], col = [], idx = [], S = 14, R = 10, hl = t => .115 * Math.pow(Math.sin(Math.PI * Math.min(1, .06 + t * .92)), .8) * (1 - t * .25);
  for (let i = 0; i <= S; i++) { const t = i / S, h = hl(t); for (let j = 0; j <= R; j++) { const a = j / R * TAU, y = Math.sin(a) * h, x = Math.cos(a) * h * .45; pos.push(x, y, .32 - t * .56); const u = Math.sin(a) * .5 + .5, c = mixC([235, 240, 238], [58, 96, 118], smoothstep(.45, .85, u)); const s = Math.abs(u - .55) < .08 ? 1.35 : 1; col.push(...c.map(v => Math.pow(v / 255, 2.2) * s)); } }
  for (let i = 0; i < S; i++) for (let j = 0; j < R; j++) { const a = i * (R + 1) + j, b = a + R + 1; idx.push(a, b, a + 1, b, b + 1, a + 1); }
  const fin = pts => { const k = pos.length / 3; for (const p of pts) { pos.push(0, p[1], p[0]); col.push(.45, .50, .30); } for (let i = 1; i < pts.length - 1; i++) idx.push(k, k + i, k + i + 1); };
  fin([[-.22, 0], [-.40, .13], [-.35, 0], [-.40, -.13]]); fin([[.12, .10], [-.02, .17], [-.12, .07]]); fin([[.0, -.09], [-.10, -.14], [-.14, -.05]]);
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3)); g.setIndex(idx); g.computeVertexNormals(); return g;
}
