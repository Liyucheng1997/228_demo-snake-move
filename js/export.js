'use strict';
// ============================================================
//  export.js — 截图与模型导出
//  GLB 导出会把着色器里的程序化鳞片烘焙成颜色/法线贴图，可直接用于 Blender、Unity 等软件
// ============================================================
const Exporter = {
  download(blob, name) { const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 5000); },

  photo() {
    const P = App.pipe, pr = App.renderer.getPixelRatio();
    App.renderer.setPixelRatio(Math.min(3, Math.max(2, pr * 1.5))); P.resize(innerWidth, innerHeight); P.render(0);
    App.renderer.domElement.toBlob(b => this.download(b, `${App.sp.name}_${Date.now() % 1e6}.png`), 'image/png');
    App.renderer.setPixelRatio(pr); P.resize(innerWidth, innerHeight);
  },

  // 在 UV 空间里渲染一遍网格，得到颜色图与切线空间法线图
  bakeUV(geo, uniforms, pars, vtx, W, H) {
    const r = App.renderer, mk = mode => new THREE.ShaderMaterial({
      uniforms: Object.assign({}, uniforms, { uMode: { value: mode } }), side: THREE.DoubleSide, depthTest: false,
      vertexShader: `${vtx.pars}\nvarying vec3 vPw; void main(){ ${vtx.main} vPw=position; gl_Position=vec4(uv*2.-1.,0.,1.); }`,
      fragmentShader: `uniform float uMode; varying vec3 vPw; ${SK_COMMON}${pars}
        void main(){ skBody(); if(uMode<.5){ gl_FragColor=vec4(pow(clamp(skCol*mix(1.,skAO,.6),0.,1.),vec3(1./2.2)),1.); return; }
          vec3 n=normalize(vec3(-skDH.x/max(length(dFdx(vPw)),1e-6), skDH.y/max(length(dFdy(vPw)),1e-6),1.)); gl_FragColor=vec4(n*.5+.5,1.); }`,
    });
    const rt = new THREE.WebGLRenderTarget(W, H, { depthBuffer: false }), cam = new THREE.Camera(), out = [], tm = r.toneMapping; r.toneMapping = THREE.NoToneMapping;
    for (const mode of [0, 1]) {
      const m = new THREE.Mesh(geo, mk(mode)); m.frustumCulled = false; const sc = new THREE.Scene(); sc.add(m);
      r.setRenderTarget(rt); r.setClearColor(0x000000, 0); r.clear(); r.render(sc, cam);
      const buf = new Uint8Array(W * H * 4); r.readRenderTargetPixels(rt, 0, 0, W, H, buf);
      for (let i = 3; i < buf.length; i += 4) buf[i] = 255;
      const c = mkCanvas(W, H); c.getContext('2d').putImageData(new ImageData(new Uint8ClampedArray(buf.buffer), W, H), 0, 0);
      const t = new THREE.CanvasTexture(c); t.flipY = false; t.userData.mimeType = 'image/jpeg'; if (!mode) t.colorSpace = THREE.SRGBColorSpace; out.push(t); m.material.dispose();
    }
    r.setRenderTarget(null); r.toneMapping = tm; rt.dispose(); return { map: out[0], normalMap: out[1] };
  },

  irisTex(sp) {
    const N = 256, c = mkCanvas(N, N), g = c.getContext('2d'), im = g.createImageData(N, N), a = C(sp.eye.iris), b = C(sp.eye.iris2);
    for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
      const u = (x + .5) / N * 2 - 1, v = 1 - (y + .5) / N * 2, r = Math.hypot(u, v), an = Math.atan2(v, u), k = (y * N + x) * 4;
      let col = mixC(a, b, clamp(vnoiseP((an / TAU + .5) * 40, r * 5, 40, 3) * .9 + r * .4 - .3, 0, 1));
      const pd = sp.eye.pupil === 'slit' ? Math.abs(u) - .13 * Math.pow(Math.max(0, 1 - (v / .7) ** 2), .75) : r - .36; if (pd < 0) col = [5, 5, 5];
      col = mulC(col, 1 - .9 * smoothstep(.68, .86, r)); im.data[k] = col[0]; im.data[k + 1] = col[1]; im.data[k + 2] = col[2]; im.data[k + 3] = 255;
    }
    g.putImageData(im, 0, 0); const t = new THREE.CanvasTexture(c); t.flipY = false; t.colorSpace = THREE.SRGBColorSpace; return t;
  },

  async glb() {
    const s = App.snake, sp = App.sp, root = new THREE.Group(); root.name = sp.latin;
    s.group.updateMatrixWorld(true);
    const clean = (g, keep = ['position', 'normal', 'uv']) => { const o = new THREE.BufferGeometry(); for (const k of keep) if (g.attributes[k]) o.setAttribute(k, new THREE.BufferAttribute(g.attributes[k].array.slice(), g.attributes[k].itemSize)); if (g.index) o.setIndex(g.index.clone()); return o; };
    const add = (name, geo, mat, m4) => { const m = new THREE.Mesh(geo, mat); m.name = name; m.applyMatrix4(m4); root.add(m); return m; };
    const skin = t => new THREE.MeshStandardMaterial({ map: t.map, normalMap: t.normalMap, roughness: sp.scales.rough, side: THREE.DoubleSide });
    const max = Math.min(8192, App.renderer.capabilities.maxTextureSize);
    add('body', clean(s.bodyGeo), skin(this.bakeUV(s.bodyGeo, s.skinMat.userData.sk, SK_BODY, VTX_BODY, 2048, max)), s.body.matrixWorld);
    add('head', clean(s.upperMesh.geometry), skin(this.bakeUV(s.upperMesh.geometry, s.headMat.userData.sk, SK_HEAD, VTX_HEAD, 2048, 2048)), s.upperMesh.matrixWorld);
    add('jaw', clean(s.lowerMesh.geometry), skin(this.bakeUV(s.lowerMesh.geometry, s.jawMat.userData.sk, SK_HEAD, VTX_HEAD, 2048, 1024)), s.lowerMesh.matrixWorld);
    const mouth = new THREE.MeshStandardMaterial({ color: sp.mouth, roughness: .4, side: THREE.DoubleSide });
    add('palate', clean(s.palate.geometry), mouth, s.palate.matrixWorld); add('mouth_floor', clean(s.mouthFloor.geometry), mouth, s.mouthFloor.matrixWorld);
    const iris = new THREE.MeshStandardMaterial({ map: this.irisTex(sp), roughness: .08 });
    s.upper.traverse(o => { if (o.material !== s.eyeMat) return; const g = clean(o.geometry), p = g.attributes.position, uv = new Float32Array(p.count * 2), R = sp.head.eyeR * s.scale; for (let i = 0; i < p.count; i++) { const fr = p.getZ(i) > 0 ? 1 : 1.4; uv[i * 2] = clamp(.5 + p.getX(i) / R * .5 * fr, .01, .99); uv[i * 2 + 1] = clamp(.5 - p.getY(i) / R * .5 * fr, .01, .99); } g.setAttribute('uv', new THREE.BufferAttribute(uv, 2)); add('eye', g, iris, o.matrixWorld); });
    if (s.rattle) for (const m of s.rattleSegs) add('rattle', clean(m.geometry), new THREE.MeshStandardMaterial({ color: m.material.color.clone(), roughness: .5 }), m.matrixWorld);
    const c = s.center(new V3()); for (const m of root.children) m.position.sub(new V3(c.x, 0, c.z));
    const buf = await new ADDONS.GLTFExporter().parseAsync(root, { binary: true, maxTextureSize: max });
    root.traverse(o => { if (o.isMesh) { o.geometry.dispose(); o.material.map?.dispose(); o.material.normalMap?.dispose(); o.material.dispose(); } });
    return new Blob([buf], { type: 'model/gltf-binary' });
  },
};
