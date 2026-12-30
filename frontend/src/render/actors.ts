import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { adj, city, edgePoint, groundH } from '../sim/geo';
import { patch } from './shared';

/** Everyone on foot is one instanced mesh. Hips, knees, shoulders and elbows bend in the vertex shader, so 300 people cost one draw call. */
export enum Pose { Idle, Move, Wave, Hose, Kneel, Lie, Cheer, Carry, Watch }
export enum Kit { Civilian, Fire, Medic, Engineer }
const N = 340;

function body() {
  const parts: THREE.BufferGeometry[] = [];
  const add = (g: THREE.BufferGeometry, part: number, col: number, x = 0, y = 0, z = 0) => { g = g.index ? g.toNonIndexed() : g; g.deleteAttribute('uv'); g.translate(x, y, z); const n = g.attributes.position.count, a = new Float32Array(n * 2); for (let i = 0; i < n; i++) { a[i * 2] = part; a[i * 2 + 1] = col; } g.setAttribute('aPart', new THREE.BufferAttribute(a, 2)); parts.push(g); };
  const cap = (r: number, h: number, sx = 1, sz = 1) => new THREE.CapsuleGeometry(r, h, 2, 7).scale(sx, 1, sz), box = (w: number, h: number, d: number) => new THREE.BoxGeometry(w, h, d);
  add(cap(0.17, 0.3, 1.12, 0.78), 0, 0, 0, 1.22); add(cap(0.15, 0.08, 1.08, 0.85), 0, 2, 0, 0.98); add(new THREE.CylinderGeometry(0.05, 0.06, 0.1, 6), 1, 1, 0, 1.52);
  add(new THREE.SphereGeometry(0.115, 9, 7).scale(0.9, 1.12, 1), 1, 1, 0, 1.65, 0.01); add(new THREE.SphereGeometry(0.122, 9, 5, 0, 6.3, 0, 1.75).scale(0.95, 1.1, 1.05), 1, 6, 0, 1.67, -0.015);
  add(new THREE.SphereGeometry(0.155, 10, 5, 0, 6.3, 0, 1.6), 1, 3, 0, 1.67); add(new THREE.CylinderGeometry(0.2, 0.21, 0.025, 12).scale(1, 1, 1.12), 1, 3, 0, 1.675); // helmet
  add(box(0.36, 0.055, 0.29), 0, 5, 0, 1.12); add(box(0.375, 0.055, 0.3), 0, 5, 0, 1.3); add(new THREE.CapsuleGeometry(0.075, 0.3, 2, 6), 0, 4, 0, 1.24, -0.2); // reflective bands, air tank
  for (const s of [-1, 1]) {
    const L = s < 0 ? 0 : 1; add(cap(0.082, 0.3), 3 + L, 2, s * 0.095, 0.73); add(cap(0.066, 0.3), 5 + L, 2, s * 0.095, 0.29); add(box(0.1, 0.09, 0.26), 5 + L, 4, s * 0.095, 0.05, 0.05); add(box(0.15, 0.05, 0.15), 5 + L, 5, s * 0.095, 0.24);
    add(cap(0.058, 0.2), 7 + L, 0, s * 0.235, 1.3); add(cap(0.047, 0.18), 9 + L, 0, s * 0.235, 1.03); add(new THREE.SphereGeometry(0.05, 6, 5), 9 + L, 1, s * 0.235, 0.88);
  }
  const g = mergeGeometries(parts)!; g.computeBoundingSphere(); return g;
}
const VP = `attribute vec2 aPart;attribute vec4 aPose;attribute vec4 aJac;varying float vCol;varying vec4 vJac;varying float vSd;
  vec3 rx(vec3 p,float py,float pz,float a){float c=cos(a),s=sin(a);p.y-=py;p.z-=pz;return vec3(p.x,p.y*c-p.z*s+py,p.y*s+p.z*c+pz);}
  vec3 rz(vec3 p,float px,float py,float a){float c=cos(a),s=sin(a);p.x-=px;p.y-=py;return vec3(p.x*c-p.y*s+px,p.x*s+p.y*c+py,p.z);}
  void limb(inout vec3 p){float k=aPart.x,ps=floor(aPose.x+.5),ph=aPose.y,sp=aPose.z;float side=mod(k,2.)<.5?1.:-1.;if(k<2.5)side=0.;
    float hip=0.,knee=0.,sh=-.06,el=-.18,out_=.06,lean=0.,drop=0.;float w=ph+(side<0.?0.:3.14159);
    if(ps==1.||ps==7.){float A=clamp(sp*.24,.28,.95);hip=-sin(w)*A;knee=max(0.,cos(w))*A*1.5;sh=sin(w)*A*.95;el=-.35-min(1.2,sp*.24);lean=min(.22,sp*.04);drop=-abs(cos(ph))*.05*A;if(ps==7.){sh=-.75;el=-.75;}}
    else if(ps==2.){sh=-2.75+.35*sin(ph*2.+side);out_=.35+.3*sin(ph*2.2);el=-.25;}
    else if(ps==3.){hip=side<0.?-.5:.42;knee=side<0.?.5:.22;lean=.16;sh=side<0.?-1.15:-.75;el=side<0.?-.45:-1.05;out_=-.18;drop=.06;}
    else if(ps==4.){hip=side<0.?-1.45:.05;knee=side<0.?1.5:1.62;lean=.42;sh=-1.05+.3*sin(ph*1.7+side);el=-.55;drop=.43;}
    else if(ps==5.){hip=.02;sh=-.1;out_=.22;el=-.1;}
    else if(ps==6.){sh=-2.9;out_=.3;el=-.1;drop=-abs(sin(ph*1.6))*.16;}
    else if(ps==8.){sh=side<0.?-1.9:-.2;el=side<0.?-1.7:-.5;out_=.1;}
    else {sh+=.05*sin(ph*.35+side);}
    if(k>4.5&&k<6.5)p=rx(p,.52,0.,knee);if(k>2.5&&k<6.5)p=rx(p,.92,0.,hip);
    if(k>8.5)p=rx(p,1.17,0.,el);if(k>6.5){p=rx(p,1.42,0.,sh);p=rz(p,side*-.235,1.42,-side*out_);}
    if(k<2.5||k>6.5)p=rx(p,.95,0.,lean);p.y-=drop;
    if(ps==5.){p=vec3(p.x,p.z+.62,p.y-.85);}}`;
const VM = (n: boolean) => `{vCol=aPart.y;vJac=aJac;vSd=aPose.w;vec3 q=transformed;bool hid=(aPart.y==3.||aPart.y==5.)&&aJac.w<.5||aPart.y==6.&&aJac.w>.5&&aJac.w!=2.||aPart.y==3.&&aJac.w==2.||aPart.y==4.&&aPart.x<.5&&aJac.w!=1.;${n ? 'vec3 e=q+normal*.02;limb(e);' : ''}limb(q);${n ? 'vNormal=normalize(normalMatrix*mat3(instanceMatrix)*(e-q));' : ''}transformed=hid?vec3(0.):q;}`;
export class Crowd {
  mesh: THREE.InstancedMesh; n = 0; private pose: THREE.InstancedBufferAttribute; private jac: THREE.InstancedBufferAttribute; private m = new THREE.Matrix4(); private q = new THREE.Quaternion(); private p = new THREE.Vector3(); private s = new THREE.Vector3(); private up = new THREE.Vector3(0, 1, 0);
  constructor(root: THREE.Object3D) {
    const g = body(); this.pose = new THREE.InstancedBufferAttribute(new Float32Array(N * 4), 4); this.jac = new THREE.InstancedBufferAttribute(new Float32Array(N * 4), 4); this.pose.setUsage(THREE.DynamicDrawUsage); this.jac.setUsage(THREE.DynamicDrawUsage); g.setAttribute('aPose', this.pose); g.setAttribute('aJac', this.jac);
    const m = patch(new THREE.MeshStandardMaterial({ roughness: 0.82 }), 'crowd', { vPars: VP, vMain: VM(true), pars: 'varying float vCol;varying vec4 vJac;varying float vSd;', color: `{float k=vJac.w;vec3 skin=mix(vec3(.78,.55,.42),vec3(.27,.16,.1),h11(vSd*7.3));vec3 trouser=k<.5?mix(vec3(.05,.06,.09),vec3(.3,.27,.22),h11(vSd*3.1)):k<1.5?vec3(.1,.085,.06):k<2.5?vec3(.03,.12,.08):vec3(.06,.07,.1);
      vec3 c=vCol<.5?vJac.rgb:vCol<1.5?skin:vCol<2.5?trouser:vCol<3.5?(k<1.5?vec3(.75,.5,.04):vec3(.8)):vCol<4.5?vec3(.03):vCol<5.5?vec3(.75,.8,.45):mix(vec3(.02),vec3(.3,.18,.08),h11(vSd*9.1));diffuseColor.rgb=c;}`, emissive: `totalEmissiveRadiance+=diffuseColor.rgb*(streetLight(vW,1.)*2.2+.05);if(vCol>4.5&&vCol<5.5)totalEmissiveRadiance+=vec3(.5,.55,.3)*.8;` }) as THREE.MeshStandardMaterial;
    this.mesh = new THREE.InstancedMesh(g, m, N); this.mesh.customDepthMaterial = patch(new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking }), 'crowd-depth', { vPars: VP, vMain: VM(false) }); this.mesh.frustumCulled = false; this.mesh.castShadow = true; this.mesh.receiveShadow = true; this.mesh.count = 0; this.mesh.name = 'people'; root.add(this.mesh);
  }
  begin() { this.n = 0; }
  add(x: number, y: number, z: number, yaw: number, pose: Pose, phase: number, speed: number, jacket: number, kit: Kit, seed: number, scale = 1) {
    if (this.n >= N) return; const i = this.n++, c = KITC[kit] ?? jacket; const col = kit ? c : jacket; const s = scale * (0.95 + 0.1 * ((seed * 13.7) % 1));
    this.mesh.setMatrixAt(i, this.m.compose(this.p.set(x, y, z), this.q.setFromAxisAngle(this.up, yaw), this.s.set(s, s, s))); this.pose.setXYZW(i, pose, phase, speed, (seed * 7.77) % 1); this.jac.setXYZW(i, ((col >> 16) & 255) / 255, ((col >> 8) & 255) / 255, (col & 255) / 255, kit);
  }
  end() { this.mesh.count = this.n; this.mesh.instanceMatrix.needsUpdate = this.pose.needsUpdate = this.jac.needsUpdate = true; }
}
const KITC: Record<number, number> = { 1: 0x2a2116, 2: 0x0f5a3a, 3: 0xc2500c };
export const JACKETS = [0x7d2e1d, 0x2c4a68, 0x8a7a3c, 0x54304a, 0x365a47, 0x9b958a, 0x1d1f24, 0x6b4a33, 0xa8552c, 0x31363d];

/** Pedestrians who walk the pavements near the camera, run from fire and falling buildings, and stop to watch from a distance. */
interface Ped { e: number; t: number; dir: number; side: number; v: number; x: number; z: number; yaw: number; ph: number; seed: number; fear: number; stare: number }
export class Walkers {
  list: Ped[] = []; danger: { x: number; z: number; r: number }[] = [];
  constructor(n = 130) { for (let i = 0; i < n; i++) this.list.push({ e: -1, t: 0, dir: 1, side: 1, v: 1.2 + Math.random() * 0.5, x: 1e6, z: 0, yaw: 0, ph: Math.random() * 6, seed: Math.random(), fear: 0, stare: 0 }); }
  private near: number[] = []; private nearAt = -1;
  update(dt: number, time: number, c: Crowd, tx: number, tz: number, cam: THREE.Vector3, roads: number[] | undefined, depth: (x: number, z: number) => number) {
    if (time - this.nearAt > 0.5) { this.nearAt = time; this.near = city.edges.filter(e => { const p = edgePoint(e.id, 0.5); return !e.bridge && Math.hypot(p.x - tx, p.z - tz) < 210 && !(roads && (roads[e.id] < 0 || roads[e.id] > 0.12)); }).map(e => e.id); }
    if (!this.near.length) return;
    for (const p of this.list) {
      if (Math.hypot(p.x - tx, p.z - tz) > 260 || p.e < 0) { p.e = this.near[Math.floor(Math.random() * this.near.length)]; p.t = 0.1 + Math.random() * 0.8; p.dir = Math.random() < 0.5 ? 1 : -1; p.side = Math.random() < 0.5 ? 1 : -1; p.fear = 0; p.x = 0; p.z = 0; p.stare = 0; const q = this.at(p); p.x = q.x; p.z = q.z; }
      if (depth(p.x, p.z) > 0.25) { p.e = -1; continue; }
      let flee: { x: number; z: number; r: number } | null = null, watch: { x: number; z: number; r: number } | null = null; for (const d of this.danger) { const l = Math.hypot(d.x - p.x, d.z - p.z); if (l < d.r) flee = d; else if (l < d.r * 1.9) watch = d; }
      if (flee) p.fear = 3; p.fear = Math.max(0, p.fear - dt); let sp = 0, pose = Pose.Idle, yaw = p.yaw; const E = city.edges[p.e];
      if (watch && !p.fear && p.seed < 0.72) { pose = p.seed < 0.2 ? Pose.Watch : p.seed < 0.3 ? Pose.Wave : Pose.Idle; yaw = Math.atan2(watch.x - p.x, watch.z - p.z); }
      else {
        sp = p.fear ? 4.4 + p.seed : p.v; if (flee) { const a = this.at(p, 0.02), b = this.at(p); const away = (a.x - b.x) * (b.x - flee.x) + (a.z - b.z) * (b.z - flee.z); if (away < 0) p.dir *= -1; }
        p.t += p.dir * sp * dt / E.len; if (p.t > 0.94 || p.t < 0.06) { const n = p.dir > 0 ? E.b : E.a, o = adj[n].filter(a => a.edge !== p.e && !city.edges[a.edge].bridge && !(roads && (roads[a.edge] < 0 || roads[a.edge] > 0.12))); if (o.length) { const k = o[Math.floor(Math.random() * o.length)]; p.e = k.edge; p.dir = city.edges[k.edge].a === n ? 1 : -1; p.t = p.dir > 0 ? 0.065 : 0.935; } else p.dir *= -1; }
        const q = this.at(p), dx = q.x - p.x, dz = q.z - p.z, l = Math.hypot(dx, dz), m = Math.min(1, dt * (sp * 1.6) / Math.max(0.01, l)); p.x += dx * m; p.z += dz * m; if (l > 0.02) yaw = Math.atan2(dx, dz); pose = Pose.Move;
      }
      let d = yaw - p.yaw; d = Math.atan2(Math.sin(d), Math.cos(d)); p.yaw += d * Math.min(1, dt * 8); p.ph += dt * (sp ? 3.2 + sp * 1.9 : 2.2);
      if ((p.x - cam.x) ** 2 + (p.z - cam.z) ** 2 < 62500) c.add(p.x, groundH(p.x, p.z) + 0.3, p.z, p.yaw, pose, p.ph, sp, JACKETS[Math.floor(p.seed * 97) % JACKETS.length], Kit.Civilian, p.seed);
    }
  }
  private at(p: Ped, o = 0) { const E = city.edges[p.e], A = city.nodes[E.a], B = city.nodes[E.b], t = p.t + o * p.dir, off = (E.width / 2 + 1.5 + p.seed * 1.3) * p.side; return { x: A.x + (B.x - A.x) * t - (B.z - A.z) / E.len * off, z: A.z + (B.z - A.z) * t + (B.x - A.x) / E.len * off }; }
}
