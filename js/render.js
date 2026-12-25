'use strict';
// ============================================================
//  render.js — 渲染管线
//  场景(HDR + MSAA + 深度) → 环境遮蔽 → 景深 → 辉光 → 色调映射/暗角/颗粒
//  三档画质；连续掉帧时自动降档（用户手动选过档位后不再自动调整）
// ============================================================
const FS_VERT = 'varying vec2 vUv; void main(){ vUv=uv; gl_Position=vec4(position.xy,0.,1.); }';
const DEPTH_GLSL = `uniform sampler2D tDepth; uniform vec2 uNF; float lz(vec2 uv){ float d=textureLod(tDepth,uv,0.).x; return uNF.x*uNF.y/(uNF.y-d*(uNF.y-uNF.x)); }`;

const QUALITY = {
  high: { name: '高', pr: 2, msaa: 4, ao: true, dof: true, bloom: true, shadow: 4096 },
  mid: { name: '中', pr: 1.25, msaa: 4, ao: true, dof: true, bloom: true, shadow: 2048 },
  low: { name: '低', pr: 1, msaa: 2, ao: false, dof: false, bloom: false, shadow: 1024 },
};

class Renderer3D {
  constructor(renderer, scene, camera) {
    this.r = renderer; this.scene = scene; this.camera = camera; this.dofAmt = 1; this.focus = 10; this.auto = true; this.slow = 0;
    const mat = (fs, u) => new THREE.ShaderMaterial({ vertexShader: FS_VERT, fragmentShader: fs, uniforms: u, depthTest: false, depthWrite: false });
    const nf = { value: new THREE.Vector2(camera.near, camera.far) }, px = this.px = { value: new THREE.Vector2() };
    this.aoM = mat(DEPTH_GLSL + `
      uniform vec2 uPx; uniform float uTan,uAsp; varying vec2 vUv;
      vec3 vp(vec2 uv){ float z=lz(uv); return vec3((uv*2.-1.)*vec2(uAsp,1.)*uTan*z,-z); }
      float h1(vec2 p){ return fract(52.9829189*fract(dot(p,vec2(.06711056,.00583715)))); }
      void main(){ vec3 p=vp(vUv); if(-p.z>120.){ gl_FragColor=vec4(1.); return; }
        vec2 e=uPx*1.5; vec3 a=vp(vUv+vec2(e.x,0.))-p,b=p-vp(vUv-vec2(e.x,0.)),c=vp(vUv+vec2(0.,e.y))-p,d=p-vp(vUv-vec2(0.,e.y));
        vec3 n=normalize(cross(abs(a.z)<abs(b.z)?a:b,abs(c.z)<abs(d.z)?c:d));
        float R=clamp(-p.z*.055,.12,1.1), o=0., an=h1(gl_FragCoord.xy)*6.2832, rs=R/(-p.z*uTan*2.);
        for(int i=0;i<14;i++){ float f=(float(i)+.5)/14.; an+=2.39996; vec2 q=vUv+vec2(cos(an)/uAsp,sin(an))*rs*sqrt(f)*1.6; vec3 v=vp(q)-p; float l=length(v);
          o+=max(0.,dot(v,n)/max(l,1e-4)-.10)*smoothstep(R*1.7,R*.4,l); }
        gl_FragColor=vec4(vec3(clamp(1.-o/14.*2.1,0.,1.)),1.); }`, { tDepth: { value: null }, uNF: nf, uPx: px, uTan: { value: 1 }, uAsp: { value: 1 } });
    this.dofM = mat(DEPTH_GLSL + `
      uniform sampler2D tC,tAO; uniform vec2 uPx,uAOPx; uniform float uFocus,uApt,uMax,uUseAO,uUseDof; varying vec2 vUv;
      float coc(float z){ return clamp(abs(z-uFocus)/z*uApt,0.,1.)*uMax; }
      vec3 src(vec2 uv){ vec3 c=textureLod(tC,uv,0.).rgb; return (c.r>=0.&&c.g>=0.&&c.b>=0.)?min(c,vec3(24.)):vec3(0.); }
      float ao(vec2 uv){ float z=lz(uv),s=0.,w=0.; for(int x=-2;x<=1;x++)for(int y=-2;y<=1;y++){ vec2 q=uv+(vec2(x,y)+.5)*uAOPx; float k=exp(-abs(lz(q)-z)/(z*.012+.02)); s+=textureLod(tAO,q,0.).x*k; w+=k; } return s/max(w,1e-3); }
      void main(){ float z=lz(vUv); vec3 c=src(vUv);
        if(uUseDof>.5){ float cs=coc(z),tot=1.,rad=1.1,an=fract(52.98*fract(dot(gl_FragCoord.xy,vec2(.0671,.00584))))*6.28; vec3 acc=c;
          for(int i=0;i<90;i++){ if(rad>uMax) break; an+=2.39996; vec2 q=vUv+vec2(cos(an),sin(an))*uPx*rad; float sz=lz(q),s=coc(sz); if(sz>z) s=clamp(s,0.,cs*2.);
            float m=smoothstep(rad-.6,rad+.6,s); acc+=mix(acc/tot,src(q),m); tot+=1.; rad+=uMax*.052/ (rad/uMax*5.+.55); }
          c=acc/tot; }
        if(uUseAO>.5) c*=mix(1.,ao(vUv),.85*(1.-smoothstep(60.,110.,z))*(uUseDof>.5?1.-smoothstep(1.5,6.,coc(z)):1.));
        gl_FragColor=vec4(c,1.); }`, { tDepth: { value: null }, uNF: nf, tC: { value: null }, tAO: { value: null }, uPx: px, uAOPx: { value: new THREE.Vector2() }, uFocus: { value: 10 }, uApt: { value: 1 }, uMax: { value: 14 }, uUseAO: { value: 1 }, uUseDof: { value: 1 } });
    this.outM = mat(`uniform sampler2D tC; uniform float uT,uVig,uGrain,uSat; uniform vec3 uLift,uGain; varying vec2 vUv;
      void main(){ vec4 t=texture2D(tC,vUv); vec3 c=max(t.rgb,0.); vec2 d=vUv-.5; c*=1.-uVig*smoothstep(.12,.62,dot(d,d)*1.55); c*=uGain;
        gl_FragColor=vec4(c,1.);
        #include <tonemapping_fragment>
        vec3 o=gl_FragColor.rgb; float l=dot(o,vec3(.2126,.7152,.0722)); o=mix(vec3(l),o,uSat)+uLift*(1.-l);
        gl_FragColor.rgb=clamp(o,0.,1.);
        #include <colorspace_fragment>
        float g=fract(sin(dot(gl_FragCoord.xy+uT,vec2(12.9898,78.233)))*43758.5453); gl_FragColor.rgb+=(g-.5)*uGrain; }`,
      { tC: { value: null }, uT: { value: 0 }, uVig: { value: .38 }, uGrain: { value: .016 }, uSat: { value: 1.06 }, uLift: { value: new THREE.Vector3(.002, .003, .005) }, uGain: { value: new THREE.Vector3(1, 1, 1) } });
    this.outM.toneMapped = true;
    this.q = new ADDONS.FullScreenQuad(this.aoM);
    this.bloom = new ADDONS.UnrealBloomPass(new THREE.Vector2(256, 256), 0.16, 0.55, 1.0);
    this.setQuality('high', true);
  }
  setQuality(k, auto = false) {
    this.level = k; if (!auto) this.auto = false; const Q = this.Q = QUALITY[k];
    this.r.setPixelRatio(Math.min(devicePixelRatio, Q.pr));
    if (App.world) { const s = App.world.sun.shadow; if (s.mapSize.x !== Q.shadow) { s.mapSize.set(Q.shadow, Q.shadow); s.map?.dispose(); s.map = null; } }
    this.resize(innerWidth, innerHeight);
  }
  resize(w, h) {
    this.r.setSize(w, h); const s = this.r.getDrawingBufferSize(new THREE.Vector2()), W = s.x, H = s.y, hf = THREE.HalfFloatType;
    for (const k of ['main', 'ao', 'post']) this[k]?.dispose();
    this.main = new THREE.WebGLRenderTarget(W, H, { type: hf, samples: this.Q.msaa }); this.main.depthTexture = new THREE.DepthTexture(W, H, THREE.UnsignedIntType);
    this.ao = new THREE.WebGLRenderTarget(W >> 1, H >> 1, { type: THREE.UnsignedByteType, depthBuffer: false });
    this.post = new THREE.WebGLRenderTarget(W, H, { type: hf, depthBuffer: false });
    this.px.value.set(1 / W, 1 / H); this.dofM.uniforms.uAOPx.value.set(2 / W, 2 / H); this.dofM.uniforms.uMax.value = H / 1080 * 15; this.bloom.setSize(W, H);
  }
  /** 并行编译当前场景的着色器（显著缩短首次打开的等待） */
  async warm() {
    if (!this.r.extensions.has('KHR_parallel_shader_compile')) return;
    this.r.setRenderTarget(this.main); const p = this.r.compileAsync(this.scene, this.camera); this.r.setRenderTarget(null);
    await Promise.race([p.catch(() => {}), new Promise(r => setTimeout(r, 15000))]);
  }
  pass(m, rt) { this.q.material = m; this.r.setRenderTarget(rt); this.q.render(this.r); }
  render(dt = 0.016) {
    const { r, camera: c, Q } = this, u = this.dofM.uniforms;
    r.setRenderTarget(this.main); r.clear(); r.render(this.scene, c);
    const dep = this.main.depthTexture; this.aoM.uniforms.tDepth.value = u.tDepth.value = dep;
    if (Q.ao) { this.aoM.uniforms.uTan.value = Math.tan(THREE.MathUtils.degToRad(c.fov / 2)); this.aoM.uniforms.uAsp.value = c.aspect; this.pass(this.aoM, this.ao); }
    // 自动对焦；离得越近景深越浅（微距感）
    const want = this.focusFn ? this.focusFn() : c.position.distanceTo(App.controls.target); this.focus += (want - this.focus) * Math.min(1, dt * 6);
    u.tC.value = this.main.texture; u.tAO.value = this.ao.texture; u.uFocus.value = this.focus; u.uUseAO.value = Q.ao ? 1 : 0;
    u.uApt.value = this.dofAmt * clamp(3.2 / Math.max(.6, this.focus), .10, 1.15); u.uUseDof.value = Q.dof && this.dofAmt > .01 ? 1 : 0;
    this.pass(this.dofM, this.post);
    if (Q.bloom) this.bloom.render(r, null, this.post, 0, false);
    const o = this.outM.uniforms; o.tC.value = this.post.texture; o.uT.value = (o.uT.value + 1.7) % 97; this.pass(this.outM, null);
  }
  /** 连续约 1.5 秒低于 28 帧则降一档 */
  watch(raw) {
    if (!this.auto || document.hidden) return; this.slow = raw > .036 ? this.slow + raw : Math.max(0, this.slow - raw * 2);
    if (this.slow > 1.5) { this.slow = -2; const n = { high: 'mid', mid: 'low' }[this.level]; if (n) { this.setQuality(n, true); UI.syncSettings(); } }
  }
}
