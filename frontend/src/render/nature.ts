import * as THREE from 'three';
import { groundH, riverX, DAM_Z, RESERVOIR_LEVEL, city } from '../sim/geo';
import { NX, NZ, X0, Z0, DX } from '../sim/water';
import { U, patch, NOISE, floodData, floodTex, BUMP } from './shared';
import { concrete } from './materials';
import { instanced } from './cityMesh';
import { Rng } from '../sim/rng';

/* ---------------- Flood, river and reservoir ---------------- */
const waterCode = {
  pars: `varying float vG;varying vec2 vFlow;uniform float uStorm;float wDepth,wFoam,wRough;vec3 wN;
    float ripple(vec2 p,float t){return vn(p*.9+vec2(t*.6,-t*.35))*.5+vn(p*2.3-vec2(t*.8,t*.5))*.28+vn(p*5.1+vec2(-t*1.1,t*.9))*.14;}
    float flowN(vec2 p,float s,float v){float a=fract(uTime*.3),b=fract(uTime*.3+.5);return mix(fbm(p*s-vFlow*a*v),fbm(p*s-vFlow*b*v+9.),abs(1.-2.*a));} // drifts with the current without stretching over time
    vec3 waveN(vec2 p,vec2 fl,float sp){ // flow-mapped animated normals: two phases cross-faded so the pattern drifts with the current
      float ph0=fract(uTime*.35),ph1=fract(uTime*.35+.5),w=abs(1.-2.*ph0);vec2 a=p-fl*ph0*7.,b=p-fl*ph1*7.+13.;float e=.18;vec2 g=vec2(0.);
      for(int i=0;i<2;i++){vec2 q=i==0?a:b;float k=i==0?1.-w:w;float h=ripple(q*.55,uTime);g+=k*vec2(ripple((q+vec2(e,0.))*.55,uTime)-h,ripple((q+vec2(0.,e))*.55,uTime)-h)/e;}
      float rp=0.;vec2 rg=vec2(0.);if(uWet>.3){vec2 c=floor(p*1.4),f=fract(p*1.4)-.5;float s=h21(c),t=fract(uTime*1.3+s*7.);vec2 o=(h22(c)-.5)*.5;float d=length(f-o);float r=sin(38.*(d-t*.45))*exp(-14.*abs(d-t*.45))*(1.-t);rg=normalize(f-o+1e-4)*r*.55;}
      return normalize(vec3(-(g*(.32+.5*sp)+rg*.35),1.).xzy);}`,
};
function waterMaterial(kind: 'flood' | 'lake') {
  const m = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.17, metalness: 0, transparent: true });
  return patch(m, 'water-' + kind, {
    vPars: `attribute float aG;varying float vG;varying vec2 vFlow;uniform sampler2D uFlood;uniform float uStorm;`,
    vMain: kind === 'flood'
      ? `{vec2 cu=(position.xz-vec2(${X0}.,${Z0}.))/vec2(${NX * DX}.,${NZ * DX}.);vec4 f=texture2D(uFlood,cu);transformed.y=f.r;vG=aG;vec2 px=1./vec2(${NX}.,${NZ}.);float dx=texture2D(uFlood,cu+vec2(px.x,0.)).r-texture2D(uFlood,cu-vec2(px.x,0.)).r,dz=texture2D(uFlood,cu+vec2(0.,px.y)).r-texture2D(uFlood,cu-vec2(0.,px.y)).r;vec2 s=-vec2(dx,dz);vFlow=length(s)>1e-4&&f.r>-30.?normalize(s)*min(1.6,f.b*.55):vec2(0.);
         float d=f.r-aG;float A=clamp(f.g*.05,0.,.16)*(1.+uStorm);transformed.y+=A*(sin(position.z*.21-uTime*2.2+position.x*.07)+.6*sin(position.x*.33+uTime*1.7))*smoothstep(.4,2.,d);}`
      // Gerstner waves on open water
      : `{vG=aG;vFlow=vec2(.1,.5);vec3 g=vec3(0.);for(int i=0;i<4;i++){float fi=float(i);vec2 d=normalize(vec2(sin(fi*2.1+.4),cos(fi*1.3)));float L=34./(1.+fi*.9),k=6.2831/L,a=.34/(1.+fi)*(1.+uStorm),p=k*(dot(d,position.xz)-sqrt(9.8/k)*uTime);g.xz+=d*a*.7*cos(p);g.y+=a*sin(p);}transformed+=g;}`,
    pars: waterCode.pars,
    color: `wDepth=vW.y-vG;if(wDepth<.015)discard;float sp=length(vFlow);{float dist=length(cameraPosition-vW);wN=waveN(vW.xz,vFlow,sp);wN=normalize(mix(wN,vec3(0.,1.,0.),smoothstep(25.,420.,dist)*.93));wRough=mix(.13,.3,smoothstep(40.,600.,dist));}
      vec3 mud=vec3(.105,.083,.055),deep=vec3(.02,.034,.034);vec3 wc=mix(mud,deep,${kind === 'flood' ? 'smoothstep(1.2,6.5,wDepth)*.75' : '.85'});wc*=.8+.5*flowN(vW.xz,.05,.5);
      float shore=smoothstep(.34,.02,wDepth);float fn=flowN(vW.xz,1.3,3.);wFoam=shore*smoothstep(.36,.6,fn)*.7+smoothstep(1.7,3.4,sp)*smoothstep(.42,.66,flowN(vW.xz,.45,2.))*.95;wFoam=clamp(wFoam,0.,1.);
      diffuseColor.rgb=mix(wc,vec3(.52,.5,.45),wFoam);diffuseColor.a=clamp(1.-exp(-wDepth*2.6)+wFoam*.5,.0,1.);`,
    rough: 'roughnessFactor=mix(wRough,.6,wFoam);',
    normal: 'normal=normalize((viewMatrix*vec4(wN,0.)).xyz);',
    emissive: `totalEmissiveRadiance+=diffuseColor.rgb*streetLight(vW,1.)*1.3;{float ca=pow(1.-abs(vn(vW.xz*1.1+uTime*.5)-vn(vW.xz*1.3-uTime*.45)),9.);totalEmissiveRadiance+=streetLight(vW,1.)*ca*.05*smoothstep(.9,.1,wDepth);}`,
    end: `{vec3 sp0=reflectedLight.directSpecular;float sl=dot(sp0,vec3(.33));outgoingLight-=sp0*(1.-1./(1.+sl*1.6))*.96;}{vec3 vd=normalize(vViewPosition);float fr=.02+.98*pow(1.-max(0.,dot(normal,vd)),5.);if(uReflectOn>.5){vec2 u=gl_FragCoord.xy/uRes;u.y=1.-u.y;u+=wN.xz*vec2(.055,.1);float near=smoothstep(9.,2.,abs(vW.y-uReflectY));vec3 r=min(texture2D(uReflect,u).rgb,vec3(9.));outgoingLight+=r*mix(.14,1.,fr)*near*(1.-wFoam);}diffuseColor.a=max(diffuseColor.a,min(1.,fr*1.6));}`,
  });
}
export class WaterField {
  mesh: THREE.Mesh; lake: THREE.Mesh; tail: THREE.Mesh; private target = new Float32Array(NX * NZ * 4); private peak = new Float32Array(NX * NZ).fill(-60); private first = true; private lakeY = RESERVOIR_LEVEL;
  constructor(root: THREE.Group) {
    this.target.set(floodData);
    const W = NX * DX, H = NZ * DX, g = new THREE.PlaneGeometry(W - DX, H - DX, NX * 2, NZ * 2).rotateX(-Math.PI / 2).translate(X0 + W / 2, 0, Z0 + H / 2); this.addG(g); this.mesh = new THREE.Mesh(g, waterMaterial('flood')); this.mesh.frustumCulled = false; this.mesh.receiveShadow = true; this.mesh.renderOrder = 2;
    const lg = new THREE.PlaneGeometry(1500, 1900, 90, 110).rotateX(-Math.PI / 2).translate(riverX(-1700), 0, DAM_Z - 953); this.addG(lg); this.lake = new THREE.Mesh(lg, waterMaterial('lake')); this.lake.position.y = RESERVOIR_LEVEL; this.lake.renderOrder = 2;
    // River continuing downstream beyond the simulated area
    const pos: number[] = [], idx: number[] = []; for (let i = 0; i <= 90; i++) { const z = 612 + i * 26, y = -z * 0.0035 - 3.9; for (const s of [-34, 34]) pos.push(riverX(z) + s, y, z); if (i) idx.push(i * 2 - 2, i * 2, i * 2 - 1, i * 2 - 1, i * 2, i * 2 + 1); } const tg = new THREE.BufferGeometry(); tg.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); tg.setIndex(idx); tg.computeVertexNormals(); tg.setAttribute('aG', new THREE.Float32BufferAttribute(new Array(pos.length / 3).fill(-20), 1)); this.tail = new THREE.Mesh(tg, waterMaterial('lake')); this.tail.renderOrder = 2;
    root.add(this.mesh, this.lake, this.tail);
  }
  private addG(g: THREE.BufferGeometry) { const p = g.attributes.position, a = new Float32Array(p.count); for (let i = 0; i < p.count; i++) a[i] = groundH(p.getX(i), p.getZ(i)); g.setAttribute('aG', new THREE.BufferAttribute(a, 1)); }
  /** h: depth, b: bed. Dry cells next to water borrow its surface so the shoreline follows the fine terrain, not the 10 m grid. */
  set(h: Float32Array, b: Float32Array, sp: Float32Array, reset = false) {
    const T = this.target, n = NX * NZ; if (reset) { this.peak.fill(-60); this.first = true; }
    for (let k = 0; k < n; k++) { const wet = h[k] > 0.05; T[k * 4] = wet ? b[k] + h[k] : -99; T[k * 4 + 1] = h[k]; T[k * 4 + 2] = sp[k]; if (wet && b[k] + h[k] > this.peak[k]) this.peak[k] = b[k] + h[k]; }
    for (let pass = 0; pass < 3; pass++) { const src = T.slice(); for (let j = 1; j < NZ - 1; j++) for (let i = 1; i < NX - 1; i++) { const k = j * NX + i; if (src[k * 4] > -90) continue; let s = 0, c = 0; for (const d of [-1, 1, -NX, NX, -NX - 1, NX + 1, NX - 1, 1 - NX]) { const v = src[(k + d) * 4]; if (v > -90) { s += v; c++; } } if (c) T[k * 4] = s / c - 0.03 * (pass + 1); } }
    for (let k = 0; k < n; k++) { if (T[k * 4] < -90) T[k * 4] = -60; T[k * 4 + 3] = this.peak[k]; }
    if (this.first) { floodData.set(T); this.first = false; floodTex.needsUpdate = true; }
  }
  update(dt: number, breached: boolean) {
    const k = 1 - Math.exp(-dt * 5), F = floodData, T = this.target; for (let i = 0; i < F.length; i++) { const d = T[i] - F[i]; F[i] += Math.abs(d) > 20 ? d : d * k; } floodTex.needsUpdate = true;
    this.lakeY += ((breached ? 24 : RESERVOIR_LEVEL) - this.lakeY) * dt * (breached ? 0.018 : 1); this.lake.position.y = this.lakeY;
  }
  surfaceAt(x: number, z: number) { const i = Math.floor((x - X0) / DX), j = Math.floor((z - Z0) / DX); if (i < 0 || j < 0 || i >= NX || j >= NZ) return -60; return floodData[(j * NX + i) * 4]; }
  depthAt(x: number, z: number) { const i = Math.floor((x - X0) / DX), j = Math.floor((z - Z0) / DX); if (i < 0 || j < 0 || i >= NX || j >= NZ) return 0; return floodData[(j * NX + i) * 4 + 1]; }
}

/* ---------------- Dam: pre-fractured concrete blocks ---------------- */
export class Dam {
  mesh: THREE.InstancedMesh; private bodies: { i: number; p: THREE.Vector3; v: THREE.Vector3; q: THREE.Quaternion; w: THREE.Vector3; at: number; s: THREE.Vector3; rest: boolean }[] = []; private home: THREE.Matrix4[] = []; t = -1;
  constructor(root: THREE.Group) {
    const list: THREE.Matrix4[] = [], cx = riverX(DAM_Z), r = new Rng(3), cols = 34, rows = 13, H = 60, y0 = -8; const Y = new THREE.Vector3(0, 1, 0);
    for (let c = 0; c < cols; c++) for (let j = 0; j < rows; j++) {
      const a = (c + 0.5) / cols - 0.5, w = 290 / cols, h = H / rows, y = y0 + (j + 0.5) * h, x = cx + a * 290, thick = 22 - 14 * (j / rows), z = DAM_Z + 34 * (a * a * 4) - 8 + thick * 0.18; const p = new THREE.Vector3(x, y, z), q = new THREE.Quaternion().setFromAxisAngle(Y, -a * 0.75), s = new THREE.Vector3(w * 1.03, h * 1.005, thick); const i = list.length; list.push(new THREE.Matrix4().compose(p, q, s));
      const gap = Math.abs(a * 290 + 4) / (13 + j * 2.6 + r.range(-3, 3)); if (gap < 1 && j > 1) this.bodies.push({ i, p, v: new THREE.Vector3(), q, w: new THREE.Vector3(), at: gap * 2.2 + r.range(0, 0.9) + (rows - j) * 0.1, s, rest: false });
    }
    this.home = list; const g = new THREE.BoxGeometry(1, 1, 1, 2, 2, 2); { const p = g.attributes.position, rr = new Rng(4); void rr; p.needsUpdate = true; }
    this.mesh = instanced(g, concrete(0.05, 0x8f8b82), list); this.mesh.frustumCulled = false; root.add(this.mesh);
    const con = concrete(0.09, 0x9a968c); for (const s of [-1, 1]) { const t = new THREE.Mesh(new THREE.BoxGeometry(11, 20, 13), con); t.position.set(cx + s * 58, 56, DAM_Z + 1); t.castShadow = true; root.add(t); }
    for (let i = 0; i < 24; i++) { const a = (i + 0.5) / 24 - 0.5; if (Math.abs(a * 290 + 4) < 46) continue; const l = new THREE.Mesh(new THREE.SphereGeometry(0.5, 8, 6), new THREE.MeshBasicMaterial({ color: new THREE.Color(5, 3.4, 1.8) })); l.position.set(cx + a * 290, 55, DAM_Z + 34 * a * a * 4); root.add(l); }
  }
  reset() { this.t = -1; this.home.forEach((m, i) => this.mesh.setMatrixAt(i, m)); this.bodies.forEach(b => { this.home[b.i].decompose(b.p, b.q, b.s); b.v.set(0, 0, 0); b.rest = false; }); this.mesh.instanceMatrix.needsUpdate = true; }
  breach(skip = false) { if (this.t < 0) { this.t = skip ? 40 : 0; if (skip) { for (let i = 0; i < 90; i++) this.update(0.1, true); } } }
  update(dt: number, force = false) {
    if (this.t < 0) return; this.t += dt; if (this.t > 60 && !force) return; const m = new THREE.Matrix4(), dq = new THREE.Quaternion(), e = new THREE.Euler();
    for (const b of this.bodies) { if (this.t < b.at || b.rest) continue; if (b.v.lengthSq() === 0) { b.v.set(Math.sin(b.i * 12.9) * 7, 4 + 5 * Math.abs(Math.sin(b.i * 3.3)), 24 + 13 * Math.abs(Math.sin(b.i * 7.7))); b.w.set(Math.sin(b.i) * 1.6, Math.sin(b.i * 2) * 0.9, Math.sin(b.i * 5) * 1.6); } b.v.y -= 9.81 * dt; b.p.addScaledVector(b.v, dt); const g = groundH(b.p.x, b.p.z) + b.s.y * 0.35; if (b.p.y < g) { b.p.y = g; b.v.y *= -0.24; b.v.x *= 0.6; b.v.z *= 0.72; b.w.multiplyScalar(0.55); if (b.v.length() < 2) b.rest = true; } dq.setFromEuler(e.set(b.w.x * dt, b.w.y * dt, b.w.z * dt)); b.q.premultiply(dq); this.mesh.setMatrixAt(b.i, m.compose(b.p, b.q, b.s)); }
    this.mesh.instanceMatrix.needsUpdate = true;
  }
}

/* ---------------- Sky ---------------- */
export class Sky {
  mesh: THREE.Mesh; mat: THREE.ShaderMaterial; sun = new THREE.Vector3(0.45, 0.28, -0.5).normalize();
  constructor() {
    this.mat = new THREE.ShaderMaterial({ side: THREE.BackSide, depthWrite: false, fog: false, uniforms: { uTime: U.uTime, uFlash: U.uFlash, uSun: { value: this.sun }, uMode: { value: 0 }, uStormy: { value: 0.75 }, uVol: { value: 0 }, uEnv: { value: 0 } },
      vertexShader: 'varying vec3 vD;void main(){vD=position;vec4 p=projectionMatrix*mat4(mat3(modelViewMatrix))*vec4(position,1.);gl_Position=p.xyww;}',
      fragmentShader: `precision highp float;varying vec3 vD;uniform float uTime,uFlash,uMode,uStormy,uVol,uEnv;uniform vec3 uSun;${NOISE}
      vec3 scatter(vec3 d,vec3 s){float mu=dot(d,s),h=max(d.y,0.);vec3 bR=vec3(5.8,13.5,33.1)*.03,bM=vec3(.6);float od=1./(h+.12);float sd=1./(max(s.y,0.)+.09);float pr=.0597*(1.+mu*mu),g=.78,pm=.1194*(1.-g*g)/pow(1.+g*g-2.*g*mu,1.5);vec3 ext=exp(-(bR*.35+bM*.05)*(od*.5+sd*.62));vec3 ins=(bR*pr*1.5+bM*pm*.55)*od;return ins*ext*3.;}
      float cl(vec2 p){float n=fbm(p);n+=.5*fbm(p*2.7+uTime*.012)-.22;return n;}
      float dens(vec3 p){float n=vn(p.xz*.0011+uTime*.004)*.6+vn(p.xz*.003+p.y*.004)*.3+vn(p.xz*.009+vec2(p.y*.01,uTime*.03))*.14;return smoothstep(.62-.32*uStormy,.95-.2*uStormy,n)*smoothstep(700.,860.,p.y)*smoothstep(1500.,1100.,p.y);}
      void main(){vec3 d=normalize(vD);vec3 c;float night=uMode<.5?.62:uMode<1.5?1.:0.;
        vec3 day=scatter(d,uSun);vec3 dusk=mix(vec3(.018,.03,.055),vec3(.008,.014,.032),smoothstep(0.,.6,d.y));float hz=exp(-6.*abs(d.y-.02));dusk+=vec3(.17,.085,.05)*hz*pow(max(0.,dot(normalize(vec3(d.x,0.,d.z)),normalize(vec3(uSun.x,0.,uSun.z)))*.5+.5),4.)*(uMode<.5?1.:.12);dusk+=day*(uMode<.5?.016:.004);dusk+=vec3(.035,.055,.09)*hz;
        c=uMode>1.5?day*vec3(.55,.6,.68)*.55:dusk;
        if(night>.3&&d.y>.02&&uEnv<.5){vec2 sp=d.xz/(d.y+.35)*120.;float s=h21(floor(sp));c+=vec3(.9,.95,1.)*step(.985,s)*smoothstep(.16,.02,length(fract(sp)-.5))*2.*(.5+.5*sin(uTime*3.+s*90.))*.5*smoothstep(.05,.35,d.y)*(1.-uStormy);}
        float md=dot(d,uSun);if(uMode<1.5)c+=vec3(.75,.82,.95)*(smoothstep(.99955,.9997,md)*2.5+.06*pow(max(md,0.),220.));else c+=vec3(1.,.9,.7)*pow(max(md,0.),600.)*4.;
        if(d.y>.0){
          if(uVol>.5&&uEnv<.5){vec3 ro=vec3(0.),p;float T=1.;vec3 L=vec3(0.);float t0=720./max(d.y,.03),t1=1450./max(d.y,.03),st=(t1-t0)/18.;float j=h21(gl_FragCoord.xy+fract(uTime))*st;for(int i=0;i<18;i++){p=d*(t0+j+st*float(i));float den=dens(p);if(den>.01){float sh=dens(p+uSun*130.)+.6*dens(p+uSun*280.);vec3 li=(uMode>1.5?vec3(.75,.74,.72):vec3(.075,.092,.125))*exp(-sh*1.8)+(uMode>1.5?vec3(.18,.2,.24):vec3(.012,.016,.024));li+=vec3(.6,.7,1.)*uFlash*exp(-length(p.xz-vec2(-900.,-1600.))*.0006)*1.8;float a=1.-exp(-den*st*.006);L+=T*a*li;T*=1.-a;if(T<.03)break;}}float f=smoothstep(.02,.16,d.y);c=mix(c,c*T+L,f);}
          else{vec2 p=d.xz/(d.y+.16)*1.25+uTime*.006;float n=cl(p);float k=smoothstep(.78-.5*uStormy,1.05-.3*uStormy,n);float sh=cl(p+uSun.xz*.14)-n;vec3 cc=uMode>1.5?mix(vec3(.33,.35,.38),vec3(.72),.5-sh*1.6):mix(vec3(.011,.015,.023),vec3(.052,.062,.085),clamp(.45-sh*2.2,0.,1.));cc+=vec3(.16,.07,.03)*hz*(uMode<.5?.8:0.);cc+=vec3(.55,.65,1.)*uFlash*(.15+n*.8)*pow(max(0.,dot(normalize(d.xz),normalize(vec2(-.5,-.85)))*.5+.5),2.);c=mix(c,cc,k*smoothstep(.0,.14,d.y));}}
        else c=mix(c,uMode>1.5?vec3(.16,.17,.18):vec3(.012,.014,.018),smoothstep(0.,-.12,d.y));
        gl_FragColor=vec4(clamp(c,0.,40.),1.);}` });
    this.mesh = new THREE.Mesh(new THREE.SphereGeometry(10, 40, 24), this.mat); this.mesh.frustumCulled = false; this.mesh.renderOrder = -10;
  }
}
/** Branching lightning bolt built on demand. */
export class Lightning {
  line: THREE.Mesh; private m = new THREE.MeshBasicMaterial({ color: new THREE.Color(7, 8.5, 12), transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide }); private life = 0; next = 6; constructor(root: THREE.Object3D) { this.line = new THREE.Mesh(new THREE.BufferGeometry(), this.m); this.line.frustumCulled = false; this.line.visible = false; root.add(this.line); }
  strike(at?: THREE.Vector3) {
    const a = 3.6 + Math.random() * 2.2, e = at ?? new THREE.Vector3(Math.cos(a) * 1300, 130, Math.sin(a) * 1300 - 100), pos: number[] = [], idx: number[] = []; const seg = (p: THREE.Vector3, q: THREE.Vector3, w: number, n: number, br: number) => { let c = p.clone(); for (let i = 1; i <= n; i++) { const t = i / n, d = p.clone().lerp(q, t).add(new THREE.Vector3((Math.random() - 0.5) * 60 * (1 - t * 0.6), (Math.random() - 0.5) * 20, (Math.random() - 0.5) * 60 * (1 - t * 0.6))); const b = pos.length / 3, r = w * (1 - t * 0.6); pos.push(c.x - r, c.y, c.z, c.x + r, c.y, c.z, d.x - r, d.y, d.z, d.x + r, d.y, d.z, c.x, c.y, c.z - r, c.x, c.y, c.z + r, d.x, d.y, d.z - r, d.x, d.y, d.z + r); idx.push(b, b + 1, b + 2, b + 1, b + 3, b + 2, b + 4, b + 5, b + 6, b + 5, b + 7, b + 6); if (br && Math.random() < 0.28) seg(d, d.clone().add(new THREE.Vector3((Math.random() - 0.5) * 420, -120 - Math.random() * 160, (Math.random() - 0.5) * 420)), w * 0.45, 6, br - 1); c = d; } };
    seg(e.clone().add(new THREE.Vector3((Math.random() - 0.5) * 260, 760, 0)), e, 2.4, 16, 1); const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setIndex(idx); this.line.geometry.dispose(); this.line.geometry = g; this.line.visible = true; this.life = 0.55;
  }
  update(dt: number, on: boolean, calm: boolean) { this.next -= dt; if (on && this.next < 0) { this.next = 7 + Math.random() * 13; this.strike(); } this.life -= dt; const f = Math.max(0, this.life / 0.55), k = f <= 0 ? 0 : calm ? f * 0.35 : f * f * (this.life > 0.38 && this.life < 0.43 ? 0.25 : 1); U.uFlash.value = k; this.m.opacity = f; if (this.life <= 0) this.line.visible = false; }
}

/* ---------------- GPU particles ---------------- */
const quadGeo = (n: number) => { const g = new THREE.InstancedBufferGeometry(); const q = new THREE.PlaneGeometry(1, 1); g.index = q.index; g.setAttribute('position', q.attributes.position); g.setAttribute('uv', q.attributes.uv); const id = new Float32Array(n); for (let i = 0; i < n; i++) id[i] = i; g.setAttribute('aI', new THREE.InstancedBufferAttribute(id, 1)); g.instanceCount = n; return g; };
export const MAXF = 14;
export class FireFX {
  src = { value: Array.from({ length: MAXF }, () => new THREE.Vector4(0, -500, 0, 0)) }; box = { value: Array.from({ length: MAXF }, () => new THREE.Vector4(8, 8, 0, 10)) }; band = { value: Array.from({ length: MAXF }, () => new THREE.Vector2(0, 8)) }; private next = 0; smoke: THREE.Mesh; flame: THREE.Mesh; ember: THREE.Mesh;
  constructor(root: THREE.Group) {
    const vs = (body: string) => `attribute float aI;varying vec2 vUv;varying float vA;varying float vS;varying vec3 vC;uniform float uTime;uniform vec4 uSrc[${MAXF}],uBox[${MAXF}];uniform vec2 uBand[${MAXF}];${NOISE}
      vec3 wall(vec4 s,vec4 b,vec2 y,float r1,float r2,float r3,float out_){float P=b.x+b.y;float side=r1<b.x/P?0.:1.;float sg=r2<.5?-1.:1.;float f=fract(r2*2.)-.5;float cell=3.1;vec2 l=side<.5?vec2((floor(f*b.x*2./cell)+.5)*cell,sg*(b.y+out_)):vec2(sg*(b.x+out_),(floor(f*b.y*2./cell)+.5)*cell);l=clamp(l,-b.xy-out_,b.xy+out_);float h=y.x+(floor(r3*(y.y-y.x)/3.4)+.55)*3.4;return vec3(s.x+l.x*cos(b.z)+l.y*sin(b.z),s.y+h,s.z-l.x*sin(b.z)+l.y*cos(b.z));}
      vec3 roof(vec4 s,vec4 b,float r1,float r2){vec2 l=(vec2(r1,r2)-.5)*1.7*b.xy;return vec3(s.x+l.x*cos(b.z)+l.y*sin(b.z),s.y+b.w,s.z-l.x*sin(b.z)+l.y*cos(b.z));}
      void main(){vUv=uv;int n=int(mod(aI,${MAXF}.)+.5);vec4 s=uSrc[n],b=uBox[n];vec2 y=uBand[n];float r1=h11(aI*1.7+.3),r2=h11(aI*3.1+.7),r3=h11(aI*5.3+.1),r4=h11(aI*7.9+.5);vS=r1;vec3 p;float sz;vec2 asp=vec2(1.);float rot=0.;bool top=b.w-y.y<7.;${body}vC=p;vec4 mv=viewMatrix*vec4(p,1.);vec2 q=mat2(cos(rot),sin(rot),-sin(rot),cos(rot))*position.xy*asp;mv.xy+=q*sz;gl_Position=s.w<.01?vec4(2.,2.,2.,1.):projectionMatrix*mv;}`;
    const mk = (n: number, v: string, f: string, blend: THREE.Blending, o = 5) => { const m = new THREE.Mesh(quadGeo(n), new THREE.ShaderMaterial({ transparent: true, depthWrite: false, blending: blend, uniforms: { uTime: U.uTime, uSrc: this.src, uBox: this.box, uBand: this.band, uFlash: U.uFlash, uNight: U.uNight }, vertexShader: vs(v), fragmentShader: `varying vec2 vUv;varying float vA;varying float vS;varying vec3 vC;uniform float uTime,uFlash,uNight;${NOISE}void main(){${f}}` })); m.frustumCulled = false; m.renderOrder = o; root.add(m); return m; };
    // Smoke pours from the windows and the roof, joins into one leaning column, and is lit from below
    this.smoke = mk(MAXF * 74, `float t=fract(uTime*(.026+.016*r2)+r1);p=(r4<.45&&!top)||r4<.25?wall(s,b,y,r2,r3,h11(aI*2.3),1.5):roof(s,b,r2,r3);if(!top&&r4>=.45)p.y=s.y+min(b.w,y.y+4.);float H=t*(95.+110.*s.w);vec2 cu=vec2(vn(p.xz*.02+vec2(t*3.,0.))-.5,vn(p.zx*.02+vec2(0.,t*3.+4.))-.5);p.y+=H;p.xz+=cu*60.*t+vec2(70.,24.)*t*t;sz=(5.+46.*t)*(.7+.6*r3);rot=r1*6.+t*2.*(r2-.5);vA=smoothstep(0.,.06,t)*pow(1.-t,1.3)*min(1.,s.w*1.4);vS=t;`, `vec2 q=vUv-.5;float d=length(q);float n=fbm(vUv*3.+vS*2.+vC.xz*.01);float a=smoothstep(.5,.08,d+.32*(n-.45));vec3 c=mix(vec3(.018,.017,.017),vec3(.085,.08,.08),n);c+=vec3(1.5,.42,.07)*pow(1.-vS,11.)*n*2.2;c+=vec3(.2,.24,.33)*uFlash*n;gl_FragColor=vec4(c,a*vA*.72);`, THREE.NormalBlending, 6);
    this.flame = mk(MAXF * 96, `float sp=.5+.55*r2,t=fract(uTime*sp+r1);float cyc=floor(uTime*sp+r1);float q1=h11(aI*2.1+cyc*.37),q2=h11(aI*4.7+cyc*.61),q3=h11(aI*6.1+cyc*.83);bool on=r4<.25+.85*s.w;if(r3<(top?.45:.12)){p=roof(s,b,q1,q2);p.y+=t*12.*s.w-1.;sz=(4.+8.*q3)*(.4+.8*s.w);}else{p=wall(s,b,y,q1,q2,q3*.999,.5+1.3*t);p.y+=t*5.5*(.5+s.w)-.4;sz=(2.6+3.4*r3)*(.5+.7*s.w);}sz*=1.-.45*t;asp=vec2(.8,1.5);vA=on?smoothstep(0.,.14,t)*(1.-t):0.;vS=r1+cyc;`, `vec2 u=vUv;float n=fbm(vec2(u.x*3.2+vS*17.,u.y*2.4-uTime*2.7));float n2=fbm(vec2(u.x*7.+vS*3.,u.y*4.-uTime*4.6));float sh=1.-length((u-vec2(.5,.36))*vec2(2.3,1.45));float f=smoothstep(.2,.9,sh+(n-.5)*1.45+(n2-.5)*.6-u.y*.35);vec3 c=mix(vec3(1.7,.17,.015),vec3(4.2,1.55,.26),f);c=mix(c,vec3(7.,4.6,1.9),pow(f,4.));gl_FragColor=vec4(c*f*vA*1.05,f*vA);`, THREE.AdditiveBlending, 7);
    this.ember = mk(MAXF * 46, `float t=fract(uTime*(.14+.14*r2)+r1);p=r4<.5?wall(s,b,y,r2,r3,h11(aI*2.3),1.):roof(s,b,r2,r3);p.y+=t*70.;p.x+=sin(uTime*1.7+aI)*6.*t+42.*t*t;p.z+=cos(uTime*1.3+aI*2.)*6.*t+14.*t*t;sz=.26+.42*r3;vA=(1.-t)*s.w;`, `float d=length(vUv-.5);gl_FragColor=vec4(vec3(8.,2.5,.4)*smoothstep(.5,.1,d)*vA*(.6+.4*sin(uTime*20.+vS*60.)),1.);`, THREE.AdditiveBlending, 7);
  }
  /** Position on the ground, half size, rotation, height, burning band, and a shader slot that remembers the soot afterwards. */
  set(f: FireAt[]) {
    this.src.value.forEach((v, k) => { const q = f[k]; if (q) { v.set(q.x, q.y, q.z, q.i); this.box.value[k].set(q.w / 2, q.d / 2, q.rot, q.h); this.band.value[k].set(q.lo, q.hi); } else v.w = 0; });
    const B = U.uBurn.value, T = U.uBurnTop.value; B.forEach(v => (v.y = 0)); for (const q of f) { if (q.seed < 0) continue; let i = B.findIndex(v => v.x === q.seed); if (i < 0) i = B.findIndex(v => v.x < 0); if (i < 0) i = this.next++ % B.length; if (B[i].x !== q.seed) { B[i].set(q.seed, 0, 0, q.lo); T[i] = q.hi; } B[i].y = q.i; B[i].z = Math.min(1, Math.max(B[i].z, q.i * 0.95)); T[i] = Math.max(T[i], q.hi); }
  }
  clear() { U.uBurn.value.forEach(v => v.set(-1, 0, 0, 0)); this.src.value.forEach(v => (v.w = 0)); }
}
export interface FireAt { x: number; y: number; z: number; i: number; w: number; d: number; rot: number; h: number; lo: number; hi: number; seed: number }
/** Spray, plunging water and mist at the dam breach and along fast fronts. */
export class SprayFX {
  power = { value: 0 }; mesh: THREE.Mesh; fall: THREE.Mesh;
  constructor(root: THREE.Group) {
    const cx = riverX(DAM_Z) - 4; const m = new THREE.ShaderMaterial({ transparent: true, depthWrite: false, uniforms: { uTime: U.uTime, uPow: this.power, uC: { value: new THREE.Vector3(cx, 30, DAM_Z + 6) }, uFlash: U.uFlash }, vertexShader: `attribute float aI;varying vec2 vUv;varying float vA,vS;uniform float uTime,uPow;uniform vec3 uC;${NOISE}void main(){vUv=uv;float r1=h11(aI*1.3+.2),r2=h11(aI*2.9+.4),r3=h11(aI*4.7+.9);float t=fract(uTime*(.16+.07*r2)+r1);vec3 p;float sz;if(mod(aI,3.)<1.){float T=t*4.2;p=uC+vec3((r2-.5)*42.,(r3-.6)*28.,0.)+vec3((r3-.5)*9.*T,3.*T-4.9*T*T,(17.+11.*r2)*T);p.y=max(p.y,1.+r3*4.);sz=4.+17.*t;}else{p=vec3(uC.x+(r2-.5)*(60.+90.*t),2.+t*(26.+40.*r3)*uPow,uC.z+30.+r3*130.+t*50.);sz=20.+52.*t;}vS=r1;vA=smoothstep(0.,.1,t)*(1.-t)*uPow;vec4 mv=viewMatrix*vec4(p,1.);float a=r1*6.+t;mv.xy+=mat2(cos(a),sin(a),-sin(a),cos(a))*position.xy*sz;gl_Position=uPow<.02?vec4(2.):projectionMatrix*mv;}`, fragmentShader: `varying vec2 vUv;varying float vA,vS;uniform float uTime,uFlash;${NOISE}void main(){float d=length(vUv-.5),n=fbm(vUv*4.+vS*20.+uTime*.3);float a=smoothstep(.5,.05,d+.4*(n-.45));gl_FragColor=vec4(mix(vec3(.13,.145,.155),vec3(.4,.43,.45),n)+uFlash*.35,a*vA*.42);}` });
    this.mesh = new THREE.Mesh(quadGeo(900), m); this.mesh.frustumCulled = false; this.mesh.renderOrder = 6; root.add(this.mesh);
    // Sheet of water pouring through the gap
    const g = new THREE.PlaneGeometry(1, 1, 24, 40), p = g.attributes.position; for (let i = 0; i < p.count; i++) { const u = p.getX(i), v = 0.5 - p.getY(i); const T = v * 3.1; p.setXYZ(i, cx + u * (46 + v * 34), Math.max(33 - 4.9 * T * T + 2 * T, 0.6), DAM_Z - 5 + T * 25); } g.computeVertexNormals();
    this.fall = new THREE.Mesh(g, new THREE.ShaderMaterial({ transparent: true, side: THREE.DoubleSide, depthWrite: false, uniforms: { uTime: U.uTime, uPow: this.power, uFlash: U.uFlash }, vertexShader: `varying vec2 vUv;uniform float uTime;${NOISE}void main(){vUv=uv;vec3 p=position;p.y+=(vn(vec2(p.x*.2,uv.y*9.+uTime*3.))-.5)*6.*(1.-uv.y);gl_Position=projectionMatrix*viewMatrix*vec4(p,1.);}`, fragmentShader: `varying vec2 vUv;uniform float uTime,uPow,uFlash;${NOISE}void main(){float n=fbm(vec2(vUv.x*22.,vUv.y*7.+uTime*3.2)),n2=fbm(vec2(vUv.x*60.,vUv.y*12.+uTime*5.));float e=smoothstep(0.,.12,vUv.x)*smoothstep(1.,.88,vUv.x);vec3 c=mix(vec3(.07,.075,.065),vec3(.5,.53,.54),smoothstep(.35,.75,n*.6+n2*.5+(1.-vUv.y)*.22));gl_FragColor=vec4(c+uFlash*.3,e*uPow*(.75+.25*n));}` })); this.fall.frustumCulled = false; this.fall.renderOrder = 5; root.add(this.fall);
  }
}
export class Rain {
  mesh: THREE.LineSegments; amount = { value: 1 };
  constructor(root: THREE.Group, n = 9000) {
    const p = new Float32Array(n * 6), e = new Float32Array(n * 2); for (let i = 0; i < n; i++) { const x = Math.random(), y = Math.random(), z = Math.random(); p.set([x, y, z, x, y, z], i * 6); e[i * 2 + 1] = 1; } const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(p, 3)); g.setAttribute('aE', new THREE.BufferAttribute(e, 1));
    this.mesh = new THREE.LineSegments(g, new THREE.ShaderMaterial({ transparent: true, depthWrite: false, uniforms: { uTime: U.uTime, uA: this.amount, uFlash: U.uFlash }, vertexShader: `attribute float aE;varying float vA;uniform float uTime,uA;void main(){vec3 B=vec3(110.,70.,110.);vec3 p=position*B;p.y-=uTime*(46.+14.*position.x);p.x+=uTime*6.;vec3 o=cameraPosition-B*.5;p=mod(p-o,B)+o;p.y+=aE*1.35;p.x-=aE*.16;float d=distance(p,cameraPosition);vA=smoothstep(55.,18.,d)*smoothstep(1.5,6.,d)*uA;gl_Position=projectionMatrix*viewMatrix*vec4(p,1.);}`, fragmentShader: `varying float vA;uniform float uFlash;void main(){gl_FragColor=vec4(vec3(.55,.62,.7)*(1.+uFlash*2.),vA*.12);}` })); this.mesh.frustumCulled = false; this.mesh.renderOrder = 8; root.add(this.mesh);
  }
}
/** One-shot sparks and dust for explosions, collapses and electrical faults. */
export class BurstFX {
  private n = 520; private mesh: THREE.InstancedMesh; private list: { p: THREE.Vector3; v: THREE.Vector3; life: number; max: number; hot: boolean }[] = []; private i = 0; dust: { m: THREE.Sprite; v: THREE.Vector3; life: number }[] = []; private tex: THREE.Texture;
  constructor(private root: THREE.Group) { const m = new THREE.MeshBasicMaterial({ color: 0xffffff }); this.mesh = new THREE.InstancedMesh(new THREE.BoxGeometry(0.16, 0.16, 1.6), m, this.n); this.mesh.frustumCulled = false; const z = new THREE.Matrix4().makeScale(0, 0, 0); for (let i = 0; i < this.n; i++) { this.mesh.setMatrixAt(i, z); this.mesh.setColorAt(i, new THREE.Color(1, 1, 1)); this.list.push({ p: new THREE.Vector3(), v: new THREE.Vector3(), life: 0, max: 1, hot: true }); } root.add(this.mesh); const c = document.createElement('canvas'); c.width = c.height = 128; const g = c.getContext('2d')!, G = g.createRadialGradient(64, 64, 4, 64, 64, 64); G.addColorStop(0, 'rgba(190,178,160,.75)'); G.addColorStop(1, 'rgba(120,110,100,0)'); g.fillStyle = G; g.fillRect(0, 0, 128, 128); this.tex = new THREE.CanvasTexture(c); }
  burst(p: THREE.Vector3, n: number, speed: number, hot = true) { for (let k = 0; k < n; k++) { const q = this.list[this.i = (this.i + 1) % this.n]; q.p.copy(p); q.v.set(Math.random() - 0.5, Math.random() * 1.1, Math.random() - 0.5).normalize().multiplyScalar(speed * (0.35 + Math.random())); q.life = q.max = 0.9 + Math.random() * 1.7; q.hot = hot; } }
  cloud(p: THREE.Vector3, n: number, size: number) { for (let i = 0; i < n; i++) { const m = new THREE.Sprite(new THREE.SpriteMaterial({ map: this.tex, transparent: true, depthWrite: false, opacity: 0.5, color: 0x6d675e })); m.position.copy(p).add(new THREE.Vector3((Math.random() - 0.5) * size, Math.random() * size * 0.3, (Math.random() - 0.5) * size)); m.scale.setScalar(size * 0.6); m.renderOrder = 6; this.root.add(m); this.dust.push({ m, v: new THREE.Vector3((Math.random() - 0.5) * 6, 2 + Math.random() * 3, (Math.random() - 0.5) * 6), life: 1 }); } }
  update(dt: number) { const m = new THREE.Matrix4(), q = new THREE.Quaternion(), f = new THREE.Vector3(0, 0, 1), s = new THREE.Vector3(), c = new THREE.Color(); let any = false; this.list.forEach((b, i) => { if (b.life <= 0) return; any = true; b.life -= dt; b.v.y -= 14 * dt; b.p.addScaledVector(b.v, dt); const g = groundH(b.p.x, b.p.z) + 0.1; if (b.p.y < g) { b.p.y = g; b.v.y *= -0.35; b.v.x *= 0.6; b.v.z *= 0.6; } const k = Math.max(0, b.life / b.max); m.compose(b.p, q.setFromUnitVectors(f, b.v.clone().normalize()), s.set(1, 1, 1).multiplyScalar(k > 0 ? 0.4 + k : 0)); this.mesh.setMatrixAt(i, m); this.mesh.setColorAt(i, b.hot ? c.setRGB(9 * k, 4.5 * k * k, 1.6 * k * k) : c.setRGB(0.12, 0.11, 0.1)); }); if (any) { this.mesh.instanceMatrix.needsUpdate = true; this.mesh.instanceColor!.needsUpdate = true; } this.dust = this.dust.filter(d => { d.life -= dt * 0.24; d.m.position.addScaledVector(d.v, dt); d.m.scale.addScalar(dt * 9); (d.m.material as THREE.SpriteMaterial).opacity = Math.max(0, d.life) * 0.42; if (d.life <= 0) { this.root.remove(d.m); (d.m.material as THREE.Material).dispose(); return false; } return true; }); }
}
void BUMP; void city;
