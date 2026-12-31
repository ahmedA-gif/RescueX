import * as THREE from 'three';
import { adj, city, groundH, roadH } from '../sim/geo';
import { HALF, WIDE } from '../sim/traffic';
import type { Role } from '../sim/types';
import { Rng } from '../sim/rng';
import { lamps } from './shared';
import { carGeometry } from './vehicles';

/** Civilian traffic. Cars keep their lane and a gap, take junctions in turn, pull over for a siren, turn round at an incident and never share space with a crew. */
export interface Crew { x: number; z: number; th: number; role: Role; edge: number; s: number; dir: number; moving: boolean }
interface Car { e: number; s: number; dir: number; lat: number; v: number; top: number; x: number; y: number; z: number; h: number; k: number; hide: boolean; fl: boolean; wait: number; next: number; jit: number; i: number }
const MOVING = 64, PARKED = 120, LEN = 4.5, NODE = 11, paints = [0x20242a, 0xb9bcc0, 0x7a1f1c, 0x24425e, 0xd8d5cc, 0x4a4d50, 0x6d5a33, 0x101214];
const laneAt = (e: number) => (city.edges[e].width > 14 ? 3.9 : 2.6), wrap = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));
export class Cars {
  private go: Car[] = []; private still: (Car & { hx: number; hz: number; hh: number })[] = []; private a: THREE.InstancedMesh[] = []; private b: THREE.InstancedMesh[] = []; private lanes = new Map<number, Car[]>(); private node = new Map<number, { i: number; t: number }>(); private r = new Rng(21); private dirty = true; private slow = 0;
  meshes: THREE.InstancedMesh[] = [];
  constructor(root: THREE.Object3D) {
    const r = this.r, roads = city.edges.filter(e => !e.bridge && e.len > 60); const posts = new Map<number, { s: number; side: number }[]>(); for (const l of lamps()) { const L = posts.get(l.edge) ?? []; L.push({ s: l.t * city.edges[l.edge].len, side: l.side }); posts.set(l.edge, L); }
    for (let i = 0; i < MOVING; i++) { const E = r.pick(city.edges.filter(e => e.len > 60)), c = this.blank(i, E.id, r.range(16, E.len - 16), r.chance(0.5) ? 1 : -1); if (this.go.some(o => o.e === c.e && o.dir === c.dir && Math.abs(o.s - c.s) < 12)) { i--; continue; } this.go.push(c); }
    // Kerb-side parking: half on the pavement, clear of lamp posts and of each other.
    for (let n = 0; this.still.length < PARKED && n < 4000; n++) { const E = r.pick(roads), c = this.blank(this.still.length, E.id, r.range(17, E.len - 17), r.chance(0.5) ? 1 : -1); if (this.still.some(o => o.e === c.e && o.dir === c.dir && Math.abs(o.s - c.s) < 6.2) || (posts.get(c.e) ?? []).some(l => l.side === c.dir && Math.abs(l.s - c.s) < 3.4)) continue; c.lat = E.width / 2 + 0.35; const p = this.spot(c); this.still.push(Object.assign(c, { hx: p.x, hz: p.z, hh: p.h, x: p.x, z: p.z, h: p.h })); }
    for (const p of carGeometry()) for (const [set, n, moving] of [[this.a, MOVING, true], [this.b, PARKED, false]] as const) { if (p.light && !moving) continue; const m = new THREE.InstancedMesh(p.geo, p.mat, n); m.frustumCulled = false; m.castShadow = p.tint; m.receiveShadow = false; if (p.tint) for (let i = 0; i < n; i++) m.setColorAt(i, new THREE.Color(paints[(i * 7 + (moving ? 0 : 3)) % paints.length])); set.push(m); this.meshes.push(m); root.add(m); }
  }
  private blank(i: number, e: number, s: number, dir: number): Car { const c = { e, s, dir, lat: laneAt(e), v: 8, top: 8 + this.r.next() * 4, x: 0, y: 0, z: 0, h: 0, k: 1, hide: false, fl: false, wait: 0, next: -1, jit: this.r.next(), i }; const p = this.spot(c); return Object.assign(c, { x: p.x, z: p.z, h: p.h }); }
  private spot(c: { e: number; s: number; dir: number; lat: number }) { const E = city.edges[c.e], A = city.nodes[E.a], B = city.nodes[E.b], dx = (B.x - A.x) / E.len, dz = (B.z - A.z) / E.len; return { x: A.x + dx * c.s - dz * c.dir * c.lat, z: A.z + dz * c.s + dx * c.dir * c.lat, h: Math.atan2(dx * c.dir, dz * c.dir) }; }
  reset() { for (const c of [...this.go, ...this.still]) { c.fl = c.hide = false; c.k = 1; c.wait = 0; } for (const c of this.still) { c.x = c.hx; c.z = c.hz; c.h = c.hh; } this.node.clear(); this.dirty = true; }
  private touches(c: Car, u: Crew, pad = 0) { const f = Math.sin(u.th), g = Math.cos(u.th), dx = c.x - u.x, dz = c.z - u.z, along = Math.abs(dx * f + dz * g), side = Math.abs(dx * g - dz * f), q = Math.abs(Math.cos(c.h - u.th)), p = Math.sqrt(1 - q * q); return along < HALF[u.role] + 2.2 * q + 0.95 * p + pad && side < WIDE[u.role] + 0.95 * q + 2.2 * p + pad * 0.3; }
  /** Is there a civilian car in the way of a crew here? The crew then keeps to the middle of the road. */
  beside(x: number, z: number, r: number) { for (const c of this.go) if (!c.hide && (c.x - x) ** 2 + (c.z - z) ** 2 < r * r) return true; return false; }

  update(dt: number, t: number, roads: number[] | undefined, crews: Crew[], shut: { x: number; z: number; r: number }[], cam: THREE.Vector3, surface: (x: number, z: number) => number) {
    const L = this.lanes; L.forEach(l => (l.length = 0)); for (const c of this.go) { const k = c.e * 2 + (c.dir > 0 ? 1 : 0); let l = L.get(k); if (!l) L.set(k, (l = [])); l.push(c); }
    const closed = (e: number) => { if (roads && (roads[e] < 0 || roads[e] > 0.16)) return true; const E = city.edges[e], A = city.nodes[E.a], B = city.nodes[E.b], x = (A.x + B.x) / 2, z = (A.z + B.z) / 2; return shut.some(q => (q.x - x) ** 2 + (q.z - z) ** 2 < (q.r + 34) ** 2); };
    for (const c of this.go) {
      const E = city.edges[c.e]; if (c.hide || c.k < 1) { c.k += (c.hide ? -1 : 1) * dt * 3.2; if (c.k >= 1) c.k = 1; if (c.k <= 0) { c.k = 0; if (this.again(c, cam, closed)) { c.hide = false; c.k = 0.01; } } }
      if (c.fl) { this.float(c, dt, t, surface); continue; }
      const rest = c.dir > 0 ? E.len - c.s : c.s, lane = laneAt(c.e); let want = c.top, lat = lane, stop = false;
      for (const o of L.get(c.e * 2 + (c.dir > 0 ? 1 : 0)) ?? []) if (o !== c && !o.hide) { const d = (o.s - c.s) * c.dir; if (d > 0 && d < 24) { want = Math.min(want, Math.max(0, (d - LEN - 3) * 0.9)); if (d < LEN + 2) stop = true; } }
      for (const u of crews) if (u.edge === c.e) {
        const d = (u.s - c.s) * c.dir; if (u.dir === c.dir) { if (u.moving && d < 6 && d > -45) { lat = lane + 1.15; want = Math.min(want, 4); } else if (d > 0 && d < 26) { want = Math.min(want, Math.max(0, d - HALF[u.role] - 7)); if (d < HALF[u.role] + 8) stop = true; } } else if (u.moving && d > 0 && d < 45) { lat = lane + 0.9; want = Math.min(want, 5); }
      }
      const here = closed(c.e); if (here || stop) c.wait += dt; else if (c.v > 2) c.wait = 0;
      if (rest < NODE + 9) { // one car in a junction at a time, and never in front of a siren
        const n = c.dir > 0 ? E.b : E.a, N = city.nodes[n], q = this.node.get(n); if (c.next < 0) { const opt = adj[n].filter(a => a.edge !== c.e && !closed(a.edge)); c.next = opt.length ? opt[Math.floor(this.r.next() * opt.length)].edge : -2; }
        const X = c.next >= 0 ? city.edges[c.next] : null, nd = X ? (X.a === n ? 1 : -1) : 0, full = X && (L.get(c.next * 2 + (nd > 0 ? 1 : 0)) ?? []).some(o => (nd > 0 ? o.s : X.len - o.s) < 17), siren = crews.some(u => (u.x - N.x) ** 2 + (u.z - N.z) ** 2 < 900);
        if (c.next === -2) { if (rest < NODE + 2) this.turn(c, crews); } else if ((q && q.i !== c.i && q.t > t) || full || siren) { want = Math.min(want, Math.max(0, (rest - NODE - 1) * 1.1)); if (siren && rest > NODE) lat = lane + 0.9; } else { this.node.set(n, { i: c.i, t: t + 1.6 }); want = Math.min(want, 6.5); if (rest < 5.5 && X) { c.e = c.next; c.dir = nd; c.s = nd > 0 ? 5.5 : X.len - 5.5; c.next = -1; } }
      } else c.next = -1;
      if (c.wait > 1.6 && rest > NODE + 4 && c.s > 14 && c.s < E.len - 14) this.turn(c, crews);
      c.v += Math.max(-9 * dt, Math.min(4 * dt, want - c.v)); if (stop && want <= 0.01) c.v = Math.max(0, c.v - 14 * dt); c.s += c.dir * Math.max(0, c.v) * dt; c.lat += Math.max(-3.2 * dt, Math.min(3.2 * dt, lat - c.lat));
      const p = this.spot(c), k = Math.min(1, dt * 6); c.x += (p.x - c.x) * k; c.z += (p.z - c.z) * k; c.h += wrap(p.h - c.h) * Math.min(1, dt * 5);
      const br = city.edges[c.e].bridge, gr = br ? roadH(c.e, c.s / city.edges[c.e].len) + 0.05 : groundH(c.x, c.z) + 0.17; c.y = c.y ? c.y + (gr - c.y) * Math.min(1, dt * 8) : gr; if (!br && surface(c.x, c.z) - gr > 0.55) c.fl = true; if (roads && br && roads[c.e] < 0) c.hide = true;
      if (!c.hide) { for (const u of crews) if ((u.x - c.x) ** 2 + (u.z - c.z) ** 2 < 144 && this.touches(c, u)) { c.hide = true; break; } if (!c.hide) for (const o of this.go) if (o.i < c.i && !o.hide && (o.x - c.x) ** 2 + (o.z - c.z) ** 2 < 9) { c.hide = true; break; } }
    }
    this.write(this.a, this.go, cam, true);
    // Parked cars only need attention when something reaches them.
    this.slow -= dt; const look = this.slow <= 0; if (look) this.slow = 0.3; let moved = false;
    for (const c of this.still) { const wet = roads && roads[c.e] > 0.12; if (look && !c.fl && wet && surface(c.x, c.z) - groundH(c.x, c.z) > 0.7) c.fl = true; if (c.fl) { this.float(c, dt, t, surface); moved = true; if (look && !wet && surface(c.x, c.z) < groundH(c.x, c.z) + 0.05) c.hide = true; } if (look && !c.hide && crews.some(u => !u.moving && this.touches(c, u, 0.1))) c.hide = true; if (c.hide || c.k < 1) { c.k = Math.max(0, Math.min(1, c.k + (c.hide ? -1 : 1) * dt * 1.6)); moved = true; if (c.k <= 0 && look && !wet) { c.fl = false; c.x = c.hx; c.z = c.hz; c.h = c.hh; if (!crews.some(u => this.touches(c, u, 1)) && !shut.some(q => (q.x - c.x) ** 2 + (q.z - c.z) ** 2 < q.r * q.r)) { c.hide = false; c.k = 0.01; } } } if (!c.fl) c.y = groundH(c.x, c.z) + 0.22; }
    if (moved || this.dirty) { this.dirty = false; this.write(this.b, this.still, cam, false); }
  }
  private turn(c: Car, crews: Crew[]) { const o = this.lanes.get(c.e * 2 + (c.dir > 0 ? 0 : 1)) ?? []; if (o.some(q => Math.abs(q.s - c.s) < 11) || crews.some(u => u.edge === c.e && u.dir !== c.dir && Math.abs(u.s - c.s) < 14)) { if (c.wait > 7) c.hide = true; return; } c.dir *= -1; c.lat = -c.lat; c.v = 1; c.wait = 0; c.next = -1; }
  /** Put a car that had to disappear back on a quiet street, out of sight. */
  private again(c: Car, cam: THREE.Vector3, closed: (e: number) => boolean) { const E = city.edges[Math.floor(this.r.next() * city.edges.length)]; if (E.bridge || E.len < 60 || closed(E.id)) return false; const s = 20 + this.r.next() * (E.len - 40), dir = this.r.next() < 0.5 ? 1 : -1; if (this.go.some(o => o !== c && o.e === E.id && Math.abs(o.s - s) < 13)) return false; const q = { e: E.id, s, dir, lat: laneAt(E.id) }, p = this.spot(q); if ((p.x - cam.x) ** 2 + (p.z - cam.z) ** 2 < 150 * 150) return false; Object.assign(c, q, { x: p.x, z: p.z, h: p.h, y: 0, v: 5, fl: false, wait: 0, next: -1 }); return true; }
  private float(c: Car, dt: number, t: number, surface: (x: number, z: number) => number) { const gr = groundH(c.x, c.z) + 0.17, w = surface(c.x, c.z), dep = w - gr, up = dep > 0.5; if (up) { const v = 0.9 * Math.min(1, dep); c.x += dt * v * 0.25 * Math.sin(c.jit * 9); c.z += dt * v; c.h += dt * 0.1 * (c.jit * 2 - 1); } const y = up ? w - 0.55 : gr; c.y += (y - c.y) * Math.min(1, dt * 4); if (c.i < MOVING && !up && dep < 0.05 && this.go[c.i] === c) c.hide = true; void t; }
  private m = new THREE.Matrix4(); private q = new THREE.Quaternion(); private e = new THREE.Euler(); private p = new THREE.Vector3(); private o = new THREE.Vector3();
  private write(set: THREE.InstancedMesh[], list: Car[], cam: THREE.Vector3, cull: boolean) {
    for (let i = 0; i < list.length; i++) { const c = list[i], far = cull && (c.x - cam.x) ** 2 + (c.z - cam.z) ** 2 > 360000, k = far ? 0 : c.k, roll = c.fl ? 0.1 * (c.jit * 2 - 1) : 0; this.m.compose(this.p.set(c.x, c.y, c.z), this.q.setFromEuler(this.e.set(c.fl ? 0.1 : 0, c.h, roll, 'YXZ')), this.o.set(k, k, k)); for (const im of set) im.setMatrixAt(i, this.m); }
    for (const im of set) im.instanceMatrix.needsUpdate = true;
  }
  /** For tests in the browser: how many visible cars overlap a crew or another car. */
  audit(crews: Crew[]) { let n = 0; for (const c of this.go) if (c.k > 0.5) { for (const u of crews) if (this.touches(c, u, -0.15)) n++; for (const o of this.go) if (o.i < c.i && o.k > 0.5 && (o.x - c.x) ** 2 + (o.z - c.z) ** 2 < 4) n++; } return n; }
}
