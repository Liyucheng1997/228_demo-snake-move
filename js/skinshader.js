'use strict';
// ============================================================
//  skinshader.js — 鳞片着色器
//  不用固定分辨率的鳞片贴图：片元着色器按「鳞列坐标 a × 腹鳞序号 b」解析地求出每一枚鳞片，
//  得到真实高度（覆瓦翘起、纵棱、鳞缝）、逐鳞颜色、粗糙度与遮蔽，镜头贴到多近都不会糊。
//  皮肤被撑开（兜帽、吞咽）时鳞片大小不变、间距变大，露出鳞间皮肤 —— 与真蛇一致。
// ============================================================
const SK_COMMON = /* glsl */`
  float skHash(vec2 p){ p=fract(p*vec2(.1031,.1030)+.137); p+=dot(p,p.yx+33.33); return fract((p.x+p.y)*p.x*7.13+p.y); }
  float skNoise(vec2 p){ vec2 i=floor(p),f=fract(p); f=f*f*(3.-2.*f);
    return mix(mix(skHash(i),skHash(i+vec2(1,0)),f.x),mix(skHash(i+vec2(0,1)),skHash(i+vec2(1,1)),f.x),f.y); }
  uniform float uXray; float skH0=0.; vec3 skDH=vec3(0.); float skAO=1.; float skRough=1.; float skDetail=1.; vec3 skCol=vec3(1.);
  // Mikkelsen 无参数化凹凸（保留世界尺度：高度与位置同单位，远近观感一致）
  vec3 skPerturb(vec3 sp, vec3 N, vec2 dH, float face){
    vec3 sx=dFdx(sp), sy=dFdy(sp); vec3 R1=cross(sy,N), R2=cross(N,sx);
    float det=dot(sx,R1)*face; vec3 g=sign(det)*(dH.x*R1+dH.y*R2);
    return normalize(abs(det)*N-g);
  }`;

const SK_BODY = /* glsl */`
  uniform sampler2D uPat; uniform vec4 uS; /* rows, sV, vent(b), keel */ uniform vec4 uShape; /* 半宽 半长 尖锐度 起伏 */
  uniform vec3 uGap; uniform vec4 uLook; /* 斑点 鳞缘深浅 鳞面渐变 腹鳞光滑 */ uniform float uVert, uGhost, uScaleW, uRoughB;
  varying vec2 vBU; varying vec4 vRing; varying float vSt;
  float rowWarp(float a){ if(uVert<.5) return a; float m=uS.x*.5, d=a-m, c=.98, A=abs(d); return m+sign(d)*(A<c? A/(2.*c) : .5+(A-c)*(m-.5)/(m-c)); }
  float rowUnwarp(float a){ if(uVert<.5) return a; float m=uS.x*.5, d=a-m, c=.98, A=abs(d); return m+sign(d)*(A<.5? A*2.*c : c+(A-.5)*(m-c)/(m-.5)); }

  // 背鳞：返回高度；cid = 最上层鳞片编号，loc = 局部坐标(x,y,边缘距离)
  float dorsal(vec2 q, float st, out vec2 cid, out vec3 loc){
    float best=.0; cid=vec2(-9.); loc=vec3(0.,0.,0.);
    float i0=floor(q.x);
    for(int di=-1; di<=1; di++){
      float i=i0+float(di); if(i<0.||i>uS.x-.5) continue;
      float off=mod(i,2.)*.5; bool vr=uVert>.5&&abs(i+.5-uS.x*.5)<.4;
      float w=uShape.x, l=uShape.y; if(vr){ w=.56; l=.5; off=.25; }
      float da=(q.x-(i+.5))*pow(st,.62), j0=ceil(q.y-off-l);
      for(int dj=0; dj<=1; dj++){
        float j=j0+float(dj), db=q.y-(j+off);
        float x=abs(da)/w, y=max(db,0.)/l;
        float e=1.-pow(pow(x,uShape.z)+pow(y,2.2),1./2.);
        if(e<=0.) continue;
        float rn=skHash(vec2(i,j)), t=clamp((db+1.)/(1.+l),0.,1.);
        float h=.30+.62*t-.20*x*x*(1.-.35*y);
        h+=uS.w*.34*exp(-pow(da/.075,2.))*smoothstep(-.75,-.15,db)*(1.-smoothstep(l*.55,l*.98,db));
        h+=(rn-.5)*(.16*da+.10*db);
        h=mix(.16,h,smoothstep(0.,.13,e));
        if(h>best){ best=h; cid=vec2(i,j+off); loc=vec3(da/w,db,e); }
      }
    }
    return max(best,.12);
  }
  // 腹鳞：横跨腹面的宽板；泄殖孔之后成对交错（尾下鳞）
  float ventral(vec2 sb, out vec2 cid, out vec3 loc){
    float x=(1.-abs(sb.x))/(1.-uS.y)*sign(sb.x);         // 0 = 腹中线，±1 = 与背鳞交界
    float sub=step(uS.z,sb.y), side=sb.x>0.?1.:0.;
    float y=sb.y+.16*x*x+sub*(side*.5-.35*abs(x)*(1.-abs(x))), k=floor(y), f=y-k;
    float ex=mix(1.,smoothstep(0.,.10,abs(x)),sub);
    float h=(.24+.58*f)*(1.-smoothstep(.90,1.,f)*.85); h=mix(.12,h,ex*.9+.1);
    cid=vec2(-20.-side*sub,k); loc=vec3(x,f,min((1.-f)*2.,ex)); return h*.92;
  }
  float skinH(vec2 sb, float st, out vec2 cid, out vec3 loc, out float kind){
    float a=rowWarp((sb.x/uS.y*.5+.5)*uS.x); vec2 c2; vec3 l2; kind=0.;
    float h=.12; cid=vec2(-9.); loc=vec3(0.);
    if(a>-1.&&a<uS.x+1.) h=dorsal(vec2(a,sb.y),st,cid,loc);
    if(abs(sb.x)>uS.y-.004){ float v=ventral(sb,c2,l2); if(cid.x<-5.||v>h+.25){ h=v; cid=c2; loc=l2; kind=1.; } }
    if(cid.x<-5.&&cid.x>-10.) kind=2.;
    return h;
  }
  void skBody(){
    float s=(vBU.x-.5)*2.; vec2 sb=vec2(s,vRing.x); float st=max(vSt,.6);
    vec2 gx=dFdx(sb), gy=dFdy(sb); vec2 cpx=vec2(uS.x/uS.y*.5,1.);
    float fw=max(length(gx*cpx),length(gy*cpx)); skDetail=1.-smoothstep(.22,.62,fw);
    vec2 ux=dFdx(vBU), uy=dFdy(vBU);
    vec3 cont=textureGrad(uPat,vBU,ux,uy).rgb; vec3 col=cont*.90; float rough=uRoughB, ao=1.;
    float amp=vRing.z*uScaleW*uShape.w;
    if(skDetail>.003){
      vec2 cid,c1; vec3 loc,l1; float kind,k1;
      float h=skinH(sb,st,cid,loc,kind);
      float hx=skinH(sb+gx,st,c1,l1,k1), hy=skinH(sb+gy,st,c1,l1,k1), hf=skinH(sb-vec2(0.,.13),st,c1,l1,k1);
      skDH.xy=vec2(hx-h,hy-h)*amp*skDetail;
      float rn=skHash(cid+3.7);
      vec3 c; 
      if(kind<.5){
        float sc=(rowUnwarp(cid.x+.5)/uS.x*2.-1.)*uS.y;
        vec2 uvc=vec2(.5+sc*.5, vBU.y+(cid.y-sb.y)/max(vRing.y,1.));
        c=mix(textureGrad(uPat,uvc,ux*.5,uy*.5).rgb,cont,.16)*(.90+.20*rn);
        float t=clamp((loc.y+.55)/(uShape.y+.55),0.,1.);
        c*=mix(1.-uLook.z,1.06,smoothstep(0.,.55,t));                       // 鳞基较暗，向后缘变亮
        c*=1.-uLook.y*(1.-smoothstep(.02,.20,loc.z));                       // 鳞缘
        float g=skNoise(vec2(loc.x*7.+cid.x*13.,loc.y*9.+cid.y*7.));
        c*=1.-uLook.x*smoothstep(.62,.80,g)*.55; c*=.95+.10*skNoise(vec2(loc.x*22.+rn*40.,loc.y*5.)); // 斑点与纵向细纹
        rough=uRoughB*(.86+.30*rn)+.22*(1.-smoothstep(0.,.18,loc.z));
        if(uS.w>.5) rough+=.10*(1.-exp(-pow(loc.x*4.,2.)));
      } else if(kind<1.5){
        vec2 uvc=vec2(vBU.x, vBU.y+(cid.y+.5-sb.y)/max(vRing.y,1.));
        c=textureGrad(uPat,uvc,ux,uy).rgb*(.96+.08*rn)*mix(.80,1.03,smoothstep(0.,.4,loc.y));
        c*=1.-.45*smoothstep(.90,.995,loc.y); rough=mix(uRoughB,.30,uLook.w);
      } else { c=uGap*(.85+.3*skNoise(sb*vec2(uS.x*9.,40.))); rough=.75; }
      ao=1.-clamp((hf-h)*1.9,0.,.72); ao*=mix(.72,1.,smoothstep(.10,.42,h));
      col=mix(col,c,skDetail); ao=mix(.93,ao,skDetail);
    }
    if(uGhost>.5){ float e=clamp((1.-ao)*1.4,0.,1.); col=mix(vec3(.86,.82,.70),vec3(.62,.56,.42),e); }
    skCol=col; skAO=ao; skRough=clamp(rough,.12,1.);
  }`;

const SK_HEAD = /* glsl */`
  uniform sampler2D uAlb, uHgt; uniform float uHAmp, uRoughB, uGhost; varying vec2 vBU;
  void skBody(){
    vec4 a=texture2D(uAlb,vBU); vec4 h=texture2D(uHgt,vBU); vec2 dx=dFdx(vBU),dy=dFdy(vBU);
    skDH.xy=vec2(texture2D(uHgt,vBU+dx).x-h.x, texture2D(uHgt,vBU+dy).x-h.x)*uHAmp;
    skCol=pow(a.rgb,vec3(2.2)); skAO=a.a; skRough=clamp(uRoughB*h.y*2.,.12,1.);
    if(uGhost>.5) skCol=mix(vec3(.62,.56,.42),vec3(.86,.82,.70),skAO);
  }`;

function patchSkin(mat, uniforms, pars, vtx) {
  uniforms.uXray = { value: 0 }; mat.userData.sk = uniforms;
  mat.onBeforeCompile = sh => {
    Object.assign(sh.uniforms, uniforms);
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\n' + vtx.pars)
      .replace('#include <begin_vertex>', '#include <begin_vertex>\n' + vtx.main);
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\n' + SK_COMMON + pars)
      .replace('#include <map_fragment>', 'skBody(); diffuseColor.rgb*=skCol;')
      .replace('#include <roughnessmap_fragment>', 'float roughnessFactor=clamp(roughness*skRough,.05,1.);')
      .replace('#include <normal_fragment_maps>', 'normal=skPerturb(-vViewPosition,normal,skDH.xy,faceDirection);')
      .replace('#include <clearcoat_normal_fragment_begin>', '#ifdef USE_CLEARCOAT\n vec3 clearcoatNormal=normalize(mix(nonPerturbedNormal,normal,.75));\n#endif')
      .replace('#include <opaque_fragment>', 'if(uXray>.5){ float fr=pow(1.-abs(dot(normalize(vViewPosition),nonPerturbedNormal)),2.4); diffuseColor.a=mix(.035,.62,fr); outgoingLight=mix(outgoingLight,vec3(.35,.75,.85)*(.25+fr),.7); }\n#include <opaque_fragment>')
      .replace('#include <aomap_fragment>', `
        reflectedLight.indirectDiffuse*=skAO; reflectedLight.indirectSpecular*=skAO*skAO; reflectedLight.directDiffuse*=mix(1.,skAO,.55); reflectedLight.directSpecular*=mix(1.,skAO,.85);
        #ifdef USE_CLEARCOAT
          clearcoatSpecularIndirect*=skAO; clearcoatSpecularDirect*=mix(1.,skAO,.8);
        #endif`);
  };
  const key = pars === SK_BODY ? 'sk-body' : 'sk-head';
  mat.customProgramCacheKey = () => key;
  return mat;
}
const VTX_BODY = {
  pars: 'attribute vec3 aRing; attribute float aSt; varying vec2 vBU; varying vec4 vRing; varying float vSt;',
  main: 'vBU=uv; vRing=vec4(aRing,0.); vSt=aSt;',
};
const VTX_HEAD = { pars: 'varying vec2 vBU;', main: 'vBU=uv;' };

const SHAPES = { // 半宽(列距) 半长(鳞距) 尖锐度 —— 决定鳞片轮廓
  round: [0.66, 0.56, 2.1], smooth: [0.68, 0.66, 1.75], keeled: [0.63, 0.76, 1.6], granular: [0.58, 0.46, 2.6],
};

function bodyMaterial(sp, skin, scale, o = {}) {
  const sc = sp.scales, sh = SHAPES[sc.shape];
  const mat = new THREE.MeshPhysicalMaterial(Object.assign({
    roughness: 1, metalness: 0, clearcoat: sc.clearcoat, clearcoatRoughness: sc.ccRough ?? 0.3,
    iridescence: sc.irid, iridescenceIOR: 1.45, iridescenceThicknessRange: [300, 420], envMapIntensity: 1,
  }, o));
  return patchSkin(mat, {
    uPat: { value: skin.pattern }, uS: { value: new THREE.Vector4(sc.rows, sc.sV, skin.bVent, sc.keel) },
    uShape: { value: new THREE.Vector4(sh[0], sh[1], sh[2], 0.17 * sc.bump) },
    uGap: { value: new THREE.Color(...sc.gap.map(v => (v / 255) ** 2.2)) },
    uLook: { value: new THREE.Vector4(sc.speckle ?? 0.1, sc.edge ?? 0.3, sc.shade ?? 0.32, sc.bellyGloss ?? 0.8) },
    uVert: { value: sc.vertebral ? 1 : 0 }, uGhost: { value: o.transparent ? 1 : 0 },
    uScaleW: { value: TAU * sc.sV / sc.rows }, uRoughB: { value: sc.rough },
  }, SK_BODY, VTX_BODY);
}
function headMaterial(sp, tex, scale, o = {}) {
  const sc = sp.scales;
  const mat = new THREE.MeshPhysicalMaterial(Object.assign({
    roughness: 1, metalness: 0, clearcoat: sc.clearcoat * 0.9, clearcoatRoughness: sc.ccRough ?? 0.3,
    iridescence: sc.irid * 0.6, iridescenceIOR: 1.45, iridescenceThicknessRange: [300, 420], envMapIntensity: 1,
  }, o));
  return patchSkin(mat, {
    uAlb: { value: tex.alb.texture }, uHgt: { value: tex.hgt.texture }, uHAmp: { value: scale }, uRoughB: { value: sc.rough },
    uGhost: { value: o.transparent ? 1 : 0 },
  }, SK_HEAD, VTX_HEAD);
}

// ---------------------------------------------------------------- 眼
// 角膜 + 折射后的虹膜平面：从侧面看，瞳孔会像真眼一样有纵深
function eyeMaterial(sp) {
  const e = sp.eye, c = h => new THREE.Color(h);
  const u = {
    uPup: { value: 0.2 }, uSlit: { value: e.pupil === 'slit' ? 1 : 0 }, uCloud: { value: 0 },
    uI1: { value: c(e.iris) }, uI2: { value: c(e.iris2) }, uI3: { value: c(e.iris3 ?? e.iris) }, uBar: { value: e.bar ?? 0 },
  };
  const mat = new THREE.MeshPhysicalMaterial({ roughness: 0.42, clearcoat: 1, clearcoatRoughness: 0.03, envMapIntensity: 1, specularIntensity: 0.25 });
  mat.userData.u = u;
  mat.onBeforeCompile = sh => {
    Object.assign(sh.uniforms, u);
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vL; varying vec3 vE;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvL=normalize(position); vE=(inverse(modelMatrix)*vec4(cameraPosition,1.)).xyz-position;');
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\n' + SK_COMMON + `
      varying vec3 vL; varying vec3 vE; uniform float uPup,uSlit,uCloud,uBar; uniform vec3 uI1,uI2,uI3;
      vec3 eyeCol(){
        vec3 n=normalize(vL), v=-normalize(vE), r=refract(v,n,1./1.38);
        float zi=.60, t=(zi-n.z)/min(r.z,-.05); vec2 p=(n+r*max(t,0.)).xy/.80;
        if(n.z<zi) p=n.xy/.80; float rho=length(p), an=atan(p.y,p.x);
        float fib=skNoise(vec2(an*15.,rho*3.))*.55+skNoise(vec2(an*42.+7.,rho*6.))*.45;
        float spk=smoothstep(.55,.8,skNoise(p*17.+3.));
        vec3 c=mix(uI1,uI2,clamp(fib*.95+rho*.45-.35,0.,1.)); c=mix(c,uI2*.45,spk*.45);
        c=mix(c,uI2*.5,uBar*(1.-smoothstep(.12,.34,abs(p.y+p.x*.25)+.06*fib)));
        float pd; float ew=.02+.02*skNoise(vec2(p.y*22.,1.));
        if(uSlit>.5){ float hw=mix(.055,.52,uPup), hh=mix(.80,.74,uPup); float y=clamp(abs(p.y)/hh,0.,1.); pd=abs(p.x)-hw*pow(1.-y*y,.75)*step(abs(p.y),hh); }
        else pd=rho-mix(.34,.62,uPup);
        c=mix(c,uI3*1.25,(1.-smoothstep(.02,.11,pd))*.65);                 // 瞳孔缘的亮环
        c*=smoothstep(-.005,ew,pd);
        c*=1.-smoothstep(.80,1.02,rho)*.92; c*=1.35;
        return mix(c,vec3(.42,.52,.60)*(.8+.3*fib),uCloud*.88);
      }`).replace('#include <map_fragment>', 'diffuseColor.rgb=eyeCol();');
  };
  return mat;
}

// 口腔黏膜：湿润、有细小血管与褶皱
function mouthMaterial(sp) {
  const mat = new THREE.MeshPhysicalMaterial({ color: sp.mouth, roughness: 0.42, clearcoat: 0.7, clearcoatRoughness: 0.22, side: THREE.DoubleSide, sheen: 0.4, sheenColor: new THREE.Color(0xff9a90), sheenRoughness: 0.6 });
  const gape = mat.userData.gape = { value: 0 };
  mat.onBeforeCompile = sh => {
    sh.uniforms.uGape = gape;
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nvarying vec2 vM; varying vec3 vMP;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvM=uv; vMP=position;');
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\n' + SK_COMMON + `varying vec2 vM; varying vec3 vMP; uniform float uGape;
      float mH(vec2 p){ return skNoise(p*vec2(26.,9.))*.6+skNoise(p*vec2(60.,24.))*.4; }`)
      .replace('#include <map_fragment>', `
        float n1=skNoise(vM*vec2(7.,5.)), ves=1.-smoothstep(.0,.07,abs(skNoise(vM*vec2(11.,8.)+n1*1.5)-.5));
        diffuseColor.rgb*=mix(vec3(1.06,1.02,1.),vec3(.86,.66,.64),n1*.7); diffuseColor.rgb=mix(diffuseColor.rgb,vec3(.55,.10,.10),ves*.16);
        diffuseColor.rgb*=mix(.32,1.,smoothstep(.02,.42,vM.y)); diffuseColor.rgb=mix(diffuseColor.rgb,vec3(.045,.030,.026),smoothstep(.945,.975,vM.y)); diffuseColor.rgb*=mix(.06,1.,smoothstep(.01,.12,uGape)); /* 闭嘴时唇缝应当是暗的 */`)
      .replace('#include <normal_fragment_maps>', `{ vec2 dx=dFdx(vM),dy=dFdy(vM); float h=mH(vM); float L=length(dFdx(vViewPosition))/max(length(dx),1e-5);
        normal=skPerturb(-vViewPosition,normal,vec2(mH(vM+dx)-h,mH(vM+dy)-h)*.012*min(L,4.),faceDirection); }`);
  };
  mat.customProgramCacheKey = () => 'sk-mouth';
  return mat;
}
