import * as THREE from 'three';
import { city, groundH, type Building } from '../sim/geo';
import { U, NOISE } from './shared';
import { concrete } from './materials';
import { Rng } from '../sim/rng';

const quads = (n: number, extra: Record<string, [Float32Array, number]> = {}) => { const g = new THREE.InstancedBufferGeometry(), q = new THREE.PlaneGeometry(1, 1); g.index = q.index; g.setAttribute('position', q.attributes.position); g.setAttribute('uv', q.attributes.uv); const id = new Float32Array(n); for (let i = 0; i < n; i++) id[i] = i; g.setAttribute('aI', new THREE.InstancedBufferAttribute(id, 1)); for (const k in extra) g.setAttribute(k, new THREE.InstancedBufferAttribute(extra[k][0], extra[k][1]).setUsage(THREE.DynamicDrawUsage)); g.instanceCount = n; return g; };
const mesh = (g: THREE.BufferGeometry, m: THREE.Material, root: THREE.Object3D, order: number) => { const o = new THREE.Mesh(g, m); o.frustumCulled = false; o.renderOrder = order; root.add(o); return o; };
const BB = `vec4 mv=viewMatrix*vec4(p,1.);float cr=cos(rot),sr=sin(rot);mv.xy+=mat2(cr,sr,-sr,cr)*position.xy*sz;gl_Position=projectionMatrix*mv;`;

/** Pressurised water: a ballistic stream that breaks up into droplets, then mist and steam where it lands. */
export const MAXJ = 12;
export class Jets {
  a = { value: Array.from({ length: MAXJ }, () => new THREE.Vector4()) }; b = { value: Array.from({ length: MAXJ }, () => new THREE.Vector4()) }; mesh: THREE.Mesh; private n = 0;
  constructor(root: THREE.Object3D) {
    this.mesh = mesh(quads(MAXJ * 190), new THREE.ShaderMaterial({ side: THREE.DoubleSide, transparent: true, depthWrite: false, uniforms: { uTime: U.uTime, uA: this.a, uB: this.b, uFlash: U.uFlash }, vertexShader: `attribute float aI;varying vec2 vUv;varying float vA,vK,vS;uniform float uTime;uniform vec4 uA[${MAXJ}],uB[${MAXJ}];${NOISE}
      vec3 at(vec3 s,vec3 e,float arc,float t){return mix(s,e,t)+vec3(0.,arc*4.*t*(1.-t),0.);}
      void main(){vUv=uv;int j=int(mod(aI,${MAXJ}.)+.5);vec4 s=uA[j],e=uB[j];float r1=h11(aI*1.31+.2),r2=h11(aI*2.77+.6),r3=h11(aI*4.13+.4);vS=r1;float L=distance(s.xyz,e.xyz);
        if(s.w<.02){gl_Position=vec4(2.);return;}
        if(r3<.68){float t=fract(uTime*26./max(L,4.)+r1);vec3 p=at(s.xyz,e.xyz,e.w,t),q=at(s.xyz,e.xyz,e.w,min(1.,t+.03));vec3 j3=(vec3(r2,h11(aI*7.7),h11(aI*9.1))-.5)*(.12+t*t*1.7);p+=j3;q+=j3;vec4 mv=viewMatrix*vec4(p,1.),mq=viewMatrix*vec4(q,1.);vec2 d=normalize(mq.xy-mv.xy+1e-5);float w=.2+.75*t;mv.xy+=d*position.y*(1.5+2.2*t)+vec2(-d.y,d.x)*position.x*w;vA=s.w*(.42-.24*t);vK=0.;gl_Position=projectionMatrix*mv;}
        else{float t=fract(uTime*(.45+.3*r2)+r1);vec3 o=vec3(h11(aI*3.3)-.5,h11(aI*5.9)-.2,h11(aI*8.3)-.5);vec3 back=normalize(s.xyz-e.xyz);vec3 p=e.xyz+o*(1.+5.*t)+back*t*3.+vec3(0.,t*t*9.,0.);float sz=1.2+6.5*t,rot=r1*6.+t;vA=s.w*pow(1.-t,1.6)*smoothstep(0.,.1,t)*.2;vK=1.;${BB}}}`,
      fragmentShader: `varying vec2 vUv;varying float vA,vK,vS;uniform float uTime,uFlash;${NOISE}void main(){vec2 q=vUv-.5;float a=vK<.5?smoothstep(.5,.1,abs(q.x))*smoothstep(.5,.2,abs(q.y)):smoothstep(.5,.05,length(q)+.55*(fbm(vUv*3.5+vS*9.+uTime*.6)-.42));vec3 c=vK<.5?vec3(.5,.6,.7):vec3(.34,.36,.39);gl_FragColor=vec4(c*(1.+uFlash),a*vA);}` }), root, 8); this.mesh.name = 'jets';
  }
  begin() { this.n = 0; }
  add(s: THREE.Vector3, e: THREE.Vector3, power: number, arc?: number) { if (this.n >= MAXJ) return; const L = s.distanceTo(e); this.a.value[this.n].set(s.x, s.y, s.z, power); this.b.value[this.n++].set(e.x, e.y, e.z, arc ?? L * 0.13); }
  end() { for (let i = this.n; i < MAXJ; i++) this.a.value[i].w = 0; }
}

/** Coloured light on the ground and glare in the air from sirens, cutters and lamps. */
const MAXP = 110;
export class Pools {
  private p = new Float32Array(MAXP * 4); private c = new Float32Array(MAXP * 4); private g: THREE.InstancedBufferGeometry; private n = 0; mesh: THREE.Mesh;
  constructor(root: THREE.Object3D) {
    this.g = quads(MAXP, { aP: [this.p, 4], aC: [this.c, 4] }); this.mesh = mesh(this.g, new THREE.ShaderMaterial({ transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, uniforms: {}, vertexShader: 'attribute vec4 aP,aC;varying vec2 v;varying vec4 c;void main(){v=uv-.5;c=aC;if(aC.w<.5){vec4 m=viewMatrix*vec4(aP.xyz+vec3(position.x,0.,-position.y)*aP.w,1.);m.xyz*=1.-min(.05,.7/length(m.xyz));gl_Position=projectionMatrix*m;}else{vec4 m=viewMatrix*vec4(aP.xyz,1.);m.xy+=position.xy*aP.w*vec2(aC.w>1.5?3.2:1.,1.);m.z+=1.2;gl_Position=projectionMatrix*m;}}', fragmentShader: 'varying vec2 v;varying vec4 c;void main(){float d=length(v)*2.;float a=c.w<.5?pow(max(0.,1.-d),1.7):pow(max(0.,1.-d),4.)*1.3+max(0.,1.-abs(v.y)*34.)*pow(max(0.,1.-abs(v.x)*2.),3.)*.7;gl_FragColor=vec4(c.rgb*a,1.);}' }), root, 8); (this.mesh.material as THREE.Material).side = THREE.DoubleSide;
  }
  begin() { this.n = 0; }
  private put(x: number, y: number, z: number, s: number, r: number, g: number, b: number, k: number, mode: number) { if (this.n >= MAXP || k < 0.01) return; const i = this.n++ * 4; this.p.set([x, y, z, s], i); this.c.set([r * k, g * k, b * k, mode], i); }
  ground(x: number, y: number, z: number, s: number, r: number, g: number, b: number, k: number) { this.put(x, y, z, s, r, g, b, k, 0); }
  glare(x: number, y: number, z: number, s: number, r: number, g: number, b: number, k: number) { this.put(x, y, z, s, r, g, b, k, 1); }
  end() { this.g.instanceCount = this.n; this.g.attributes.aP.needsUpdate = this.g.attributes.aC.needsUpdate = true; }
}

/** A message in flight: a line of light from the sender to each receiver, with a bright head. */
const MAXA = 48;
export class Arcs {
  private s = new Float32Array(MAXA * 4); private e = new Float32Array(MAXA * 4).fill(-99); private c = new Float32Array(MAXA * 3); private g = new THREE.InstancedBufferGeometry(); private i = 0; mesh: THREE.Mesh;
  constructor(root: THREE.Object3D) {
    const pos: number[] = [], idx: number[] = []; for (let i = 0; i <= 40; i++) { pos.push(i / 40, -1, 0, i / 40, 1, 0); if (i) idx.push(i * 2 - 2, i * 2 - 1, i * 2, i * 2 - 1, i * 2 + 1, i * 2); } this.g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); this.g.setIndex(idx); this.g.setAttribute('aS', new THREE.InstancedBufferAttribute(this.s, 4)); this.g.setAttribute('aE', new THREE.InstancedBufferAttribute(this.e, 4)); this.g.setAttribute('aC', new THREE.InstancedBufferAttribute(this.c, 3)); this.g.instanceCount = MAXA;
    this.mesh = mesh(this.g, new THREE.ShaderMaterial({ transparent: true, depthWrite: false, depthTest: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending, uniforms: { uTime: U.uTime, uRes: U.uRes }, vertexShader: 'attribute vec4 aS,aE;attribute vec3 aC;varying vec3 c;varying float a,s;uniform float uTime;uniform vec2 uRes;vec3 P(float u){float L=distance(aS.xyz,aE.xyz);return mix(aS.xyz,aE.xyz,u)+vec3(0.,L*.9*u*(1.-u),0.);}void main(){float u=position.x,t=(uTime-aE.w)/aS.w;c=aC;s=position.y;vec4 p=projectionMatrix*viewMatrix*vec4(P(u),1.),q=projectionMatrix*viewMatrix*vec4(P(u+.01),1.);if(t<0.||t>1.6||p.w<.1){gl_Position=vec4(2.);return;}vec2 d=normalize((q.xy/q.w-p.xy/p.w)*uRes+1e-4);float h=min(t*1.25,1.3);float k=smoothstep(h-.55,h,u)*step(u,h);a=(k*k*1.5+step(u,h)*.12)*(1.-smoothstep(1.1,1.6,t));p.xy+=vec2(-d.y,d.x)*position.y*(2.+3.*smoothstep(h-.06,h,u))/uRes*p.w;gl_Position=p;}', fragmentShader: 'varying vec3 c;varying float a,s;void main(){gl_FragColor=vec4(c*a*(1.-s*s)*1.6,1.);}' }), root, 25); this.mesh.name = 'arcs';
  }
  send(a: THREE.Vector3, b: THREE.Vector3, color: string, secs = 1.1) { const i = this.i++ % MAXA, c = new THREE.Color(color); this.s.set([a.x, a.y, a.z, secs], i * 4); this.e.set([b.x, b.y, b.z, U.uTime.value], i * 4); this.c.set([c.r, c.g, c.b], i * 3); for (const k of ['aS', 'aE', 'aC']) this.g.attributes[k].needsUpdate = true; }
}

/** Explosions: a rolling fireball that cools from white to orange to black smoke. */
const MAXB = 4, BN = 85;
export class Fireballs {
  private u = { value: Array.from({ length: MAXB }, () => new THREE.Vector4(0, 0, 0, -99)) }; private s = { value: new Float32Array(MAXB).fill(10) }; private i = 0; mesh: THREE.Mesh;
  constructor(root: THREE.Object3D) {
    this.mesh = mesh(quads(MAXB * BN), new THREE.ShaderMaterial({ transparent: true, depthWrite: false, blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor, uniforms: { uTime: U.uTime, uB: this.u, uS: this.s }, vertexShader: `attribute float aI;varying vec2 vUv;varying float vT,vS;uniform float uTime,uS[${MAXB}];uniform vec4 uB[${MAXB}];${NOISE}void main(){vUv=uv;int j=int(mod(aI,${MAXB}.)+.5);vec4 b=uB[j];float r1=h11(aI*1.7+.3),r2=h11(aI*3.1+.7),r3=h11(aI*5.3+.1);float t=(uTime-b.w)/(1.5+2.6*r1);vT=t;vS=r2;if(t<0.||t>1.){gl_Position=vec4(2.);return;}float S=uS[j];vec3 d=normalize(vec3(r2-.5,r1*.9-.15,r3-.5));float R=S*(1.-exp(-t*5.))*(.35+.65*r3);vec3 p=b.xyz+d*R+vec3(0.,S*1.1*t*t+S*.5*t,0.);float sz=S*(.32+.75*sqrt(t))*(.7+.6*r2),rot=r1*6.3+t*(r2-.5)*3.;${BB}}`,
      fragmentShader: `varying vec2 vUv;varying float vT,vS;uniform float uTime;${NOISE}void main(){float n=fbm(vUv*3.2+vS*11.+vT*.8),d=length(vUv-.5);float a=smoothstep(.5,.12,d+.42*(n-.45));float heat=clamp(1.25-vT*2.4+(n-.5)*1.1,0.,1.);vec3 hot=mix(vec3(1.6,.22,.03),vec3(9.,5.2,2.),heat*heat);float al=a*(1.-smoothstep(.55,1.,vT))*.75;vec3 smoke=vec3(.035,.032,.03)+.05*n;gl_FragColor=vec4((hot*heat*1.3+smoke*(1.-heat))*al,al*mix(.95,.45,heat));}` }), root, 9);
  }
  boom(p: THREE.Vector3, size: number) { const i = this.i++ % MAXB; this.u.value[i].set(p.x, p.y, p.z, U.uTime.value); this.s.value[i] = size; }
}

/** A dust front that rolls outward along the streets when a structure comes down. */
const MAXD = 6, DN = 130;
export class DustWalls {
  private u = { value: Array.from({ length: MAXD }, () => new THREE.Vector4(0, 0, 0, -99)) }; private s = { value: new Float32Array(MAXD).fill(30) }; private i = 0; mesh: THREE.Mesh;
  constructor(root: THREE.Object3D) {
    this.mesh = mesh(quads(MAXD * DN), new THREE.ShaderMaterial({ transparent: true, depthWrite: false, uniforms: { uTime: U.uTime, uD: this.u, uS: this.s, uFlash: U.uFlash, uNight: U.uNight }, vertexShader: `attribute float aI;varying vec2 vUv;varying float vT,vS,vH,vK;uniform float uTime,uS[${MAXD}];uniform vec4 uD[${MAXD}];${NOISE}void main(){vUv=uv;int j=int(mod(aI,${MAXD}.)+.5);vec4 b=uD[j];float r1=h11(aI*1.7+.3),r2=h11(aI*3.1+.7),r3=h11(aI*5.3+.1);float t=(uTime-b.w-r1*1.6)/(7.+5.*r2);vT=t;vS=r2;if(t<0.||t>1.){gl_Position=vec4(2.);return;}float S=uS[j],a=aI*2.399;float R=S*(.15+1.25*r3)*(1.-exp(-t*6.));float hgt=(r3<.35?S*.75*(1.-exp(-t*4.))*r1:2.+S*.16*r1)*(1.+t);vH=hgt/S;vec3 p=b.xyz+vec3(cos(a)*R,hgt,sin(a)*R)+vec3(14.,0.,5.)*t*t;vK=smoothstep(6.,38.,distance(p,cameraPosition));float sz=S*(.22+.55*sqrt(t)),rot=r1*6.3+t*(r2-.5)*2.;${BB}}`,
      fragmentShader: `varying vec2 vUv;varying float vT,vS,vH,vK;uniform float uFlash,uNight;${NOISE}void main(){float n=fbm(vUv*3.4+vS*13.+vT*.7),d=length(vUv-.5);float a=smoothstep(.5,.1,d+.45*(n-.45))*smoothstep(0.,.04,vT)*pow(1.-vT,1.5);vec3 c=mix(vec3(.13,.115,.1),vec3(.4,.34,.27),n)*mix(1.6,.5,uNight);gl_FragColor=vec4(c+uFlash*.25,a*.6*vK);}` }), root, 7);
  }
  roll(x: number, y: number, z: number, size: number) { const i = this.i++ % MAXD; this.u.value[i].set(x, y, z, U.uTime.value); this.s.value[i] = size; }
}

/** The mound a collapsed building leaves: broken slabs, columns and bricks. */
const RB = 10, RN = 130;
export class Rubble {
  mesh: THREE.InstancedMesh; private slots = new Map<number, number>(); private home: THREE.Matrix4[] = [];
  constructor(root: THREE.Object3D) { this.mesh = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), concrete(0.21, 0xd8cdbd), RB * RN); this.mesh.frustumCulled = false; this.mesh.castShadow = this.mesh.receiveShadow = true; const z = new THREE.Matrix4().makeScale(0, 0, 0); for (let i = 0; i < RB * RN; i++) { this.mesh.setMatrixAt(i, z); this.home.push(z); } root.add(this.mesh); }
  static height(b: Building) { return Math.min(6.5, 2.2 + b.h * 0.1); }
  set(b: Building, k: number) {
    let s = this.slots.get(b.id); if (s === undefined) { const used = new Set(this.slots.values()); s = 0; while (used.has(s) && s < RB - 1) s++; this.slots.set(b.id, s); const r = new Rng(b.id + 5), H = Rubble.height(b), c = Math.cos(b.rot), n = Math.sin(b.rot); for (let i = 0; i < RN; i++) { const q = Math.sqrt(r.next()), a = r.next() * 6.283, u = Math.cos(a) * q * b.w * 0.62, v = Math.sin(a) * q * b.d * 0.68, top = H * (1 - q * q) * r.range(0.55, 1), slab = r.chance(0.3); const e = new THREE.Euler(r.range(-0.7, 0.7), r.range(0, 6), r.range(-0.7, 0.7)), S = slab ? new THREE.Vector3(r.range(3, 6.5), 0.32, r.range(2, 4.5)) : r.chance(0.3) ? new THREE.Vector3(0.55, 0.55, r.range(2, 5)) : new THREE.Vector3(r.range(0.7, 2.3), r.range(0.5, 1.6), r.range(0.7, 2.2)); const x = b.x + u * c + v * n, z = b.z - u * n + v * c; this.home[s * RN + i] = new THREE.Matrix4().compose(new THREE.Vector3(x, groundH(x, z) + top + 0.2, z), new THREE.Quaternion().setFromEuler(e), S); } }
    const m = new THREE.Matrix4(); for (let i = 0; i < RN; i++) { m.copy(this.home[s * RN + i]); m.elements[13] -= (1 - k) * 9; this.mesh.setMatrixAt(s * RN + i, m); } this.mesh.instanceMatrix.addUpdateRange(s * RN * 16, RN * 16); this.mesh.instanceMatrix.needsUpdate = true;
  }
  free(b: Building) { if (!this.slots.has(b.id)) return; this.set(b, -1); this.slots.delete(b.id); }
  reset() { this.slots.clear(); const z = new THREE.Matrix4().makeScale(0, 0, 0); for (let i = 0; i < RB * RN; i++) this.mesh.setMatrixAt(i, z); this.mesh.instanceMatrix.clearUpdateRanges(); this.mesh.instanceMatrix.needsUpdate = true; }
}

/** The pointer inside the world: a frame that glides from building to building, a ring on the street, and a searchlight that trails the hand. */
export class WorldCursor {
  group = new THREE.Group(); light = new THREE.SpotLight(0xdcebff, 0, 900, 0.085, 0.65, 1.15); private bars: THREE.InstancedMesh; private ring: THREE.Mesh; private c = new THREE.Vector3(); private s = new THREE.Vector3(10, 10, 10); private rot = 0; private aim = new THREE.Vector3(); private g = new THREE.Vector3(); private k = 0; private mat: THREE.MeshBasicMaterial; hit: { x: number; y: number; z: number; b: Building | null } | null = null; on = true; beam: THREE.Mesh; color = new THREE.Color(0xffffff);
  constructor(root: THREE.Object3D) {
    this.mat = new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, depthWrite: false }); this.bars = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), this.mat, 24); this.bars.frustumCulled = false; this.bars.renderOrder = 12;
    this.ring = new THREE.Mesh(new THREE.RingGeometry(0.86, 1, 56).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, depthWrite: false, side: THREE.DoubleSide })); this.ring.renderOrder = 12;
    const cone = new THREE.ConeGeometry(1, 1, 28, 1, true); cone.translate(0, -0.5, 0); this.beam = new THREE.Mesh(cone, new THREE.ShaderMaterial({ transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending, uniforms: { k: { value: 0 } }, vertexShader: 'varying float h;varying vec3 n,v;void main(){h=-position.y;vec4 m=modelViewMatrix*vec4(position,1.);n=normalMatrix*normal;v=-m.xyz;gl_Position=projectionMatrix*m;}', fragmentShader: 'varying float h;varying vec3 n,v;uniform float k;void main(){float e=pow(abs(dot(normalize(n),normalize(v))),1.5);gl_FragColor=vec4(vec3(.55,.68,.85)*k*e*smoothstep(0.,.25,h)*(1.-h*.8),1.);}' })); this.beam.frustumCulled = false; this.beam.renderOrder = 7; this.beam.name = 'volumetric';
    this.group.add(this.bars, this.ring); root.add(this.group, this.light, this.light.target, this.beam);
  }
  update(dt: number, cam: THREE.PerspectiveCamera, night: boolean, surface: (x: number, z: number) => number) {
    const h = this.on ? this.hit : null; this.k += ((h ? 1 : 0) - this.k) * Math.min(1, dt * 7); this.group.visible = this.k > 0.02; const e = 1 - Math.exp(-dt * 11), slow = 1 - Math.exp(-dt * 4.2);
    if (h) { this.g.set(h.x, h.y, h.z); this.aim.lerp(this.g, this.k < 0.08 ? 1 : slow); if (h.b) { const b = h.b; this.c.lerp(new THREE.Vector3(b.x, b.base + b.h / 2, b.z), e); this.s.lerp(new THREE.Vector3(b.w + 1.4, b.h + 1, b.d + 1.4), e); let d = b.rot - this.rot; d = Math.atan2(Math.sin(d), Math.cos(d)); this.rot += d * e; } }
    const show = h?.b ? 1 : 0; this.mat.opacity += (show * 0.9 - this.mat.opacity) * e; this.mat.color.copy(this.color).multiplyScalar(1.6); const m = new THREE.Matrix4(), q = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), this.rot), p = new THREE.Vector3(), w = Math.max(0.14, cam.position.distanceTo(this.c) * 0.0022); let i = 0;
    for (const x of [-1, 1]) for (const y of [-1, 1]) for (const z of [-1, 1]) for (let a = 0; a < 3; a++) { const L = Math.min(a === 1 ? this.s.y * 0.24 : 5, (a === 0 ? this.s.x : a === 1 ? this.s.y : this.s.z) * 0.3); p.set(x * this.s.x / 2 - (a === 0 ? x * L / 2 : 0), y * this.s.y / 2 - (a === 1 ? y * L / 2 : 0), z * this.s.z / 2 - (a === 2 ? z * L / 2 : 0)).applyQuaternion(q).add(this.c); this.bars.setMatrixAt(i++, m.compose(p, q, new THREE.Vector3(a === 0 ? L : w, a === 1 ? L : w, a === 2 ? L : w))); } this.bars.instanceMatrix.needsUpdate = true;
    const y = Math.max(groundH(this.aim.x, this.aim.z), surface(this.aim.x, this.aim.z)) + 0.6, r = Math.max(2.2, cam.position.distanceTo(this.aim) * 0.022); this.ring.position.set(this.aim.x, y, this.aim.z); this.ring.scale.setScalar(r * (1 + 0.07 * Math.sin(U.uTime.value * 4))); (this.ring.material as THREE.MeshBasicMaterial).opacity = this.k * (h?.b ? 0 : 0.75);
    // Searchlight hangs above and beside the camera, like a helicopter following the pointer
    const o = new THREE.Vector3().subVectors(cam.position, this.aim); o.y = 0; o.normalize().multiplyScalar(60).applyAxisAngle(new THREE.Vector3(0, 1, 0), 0.9).add(this.aim); o.y = this.aim.y + 170; this.light.position.lerp(o, this.k < 0.08 ? 1 : 1 - Math.exp(-dt * 1.6)); this.light.target.position.copy(this.aim); this.light.intensity = night ? 9000 * this.k : 0;
    const d = new THREE.Vector3().subVectors(this.aim, this.light.position), L = d.length(); this.beam.position.copy(this.light.position); this.beam.quaternion.setFromUnitVectors(new THREE.Vector3(0, -1, 0), d.normalize()); this.beam.scale.set(L * 0.075, L, L * 0.075); (this.beam.material as THREE.ShaderMaterial).uniforms.k.value = night ? 0.05 * this.k : 0;
  }
}

/** Fast ray and segment tests against the city, using a coarse grid of building footprints. */
const G = 24, grid = new Map<number, Building[]>(); const key = (x: number, z: number) => (Math.floor(x / G) + 500) * 2000 + Math.floor(z / G) + 500;
for (const b of city.buildings) { const r = Math.hypot(b.w, b.d) / 2; for (let x = Math.floor((b.x - r) / G); x <= Math.floor((b.x + r) / G); x++) for (let z = Math.floor((b.z - r) / G); z <= Math.floor((b.z + r) / G); z++) { const k = key(x * G + 1, z * G + 1); grid.set(k, [...(grid.get(k) ?? []), b]); } }
export const gone = new Set<number>();
export const inside = (b: Building, x: number, z: number, pad = 0) => { const dx = x - b.x, dz = z - b.z, c = Math.cos(b.rot), s = Math.sin(b.rot); return Math.abs(dx * c - dz * s) < b.w / 2 + pad && Math.abs(dx * s + dz * c) < b.d / 2 + pad; };
export function buildingAt(x: number, y: number, z: number, pad = 0) { for (const b of grid.get(key(x, z)) ?? []) if (!gone.has(b.id) && y < b.base + b.h + pad && inside(b, x, z, pad)) return b; return null; }
export function clear(a: THREE.Vector3, b: THREE.Vector3, skip?: number) { const L = a.distanceTo(b), n = Math.ceil(L / 4); for (let i = 0; i <= n; i++) { const t = i / n, x = a.x + (b.x - a.x) * t, y = a.y + (b.y - a.y) * t, z = a.z + (b.z - a.z) * t, q = buildingAt(x, y, z, i < n * 0.12 ? 3 : 1); if ((q && q.id !== skip) || y < groundH(x, z) + 0.6) return false; } return true; }
