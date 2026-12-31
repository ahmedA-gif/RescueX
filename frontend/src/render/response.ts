import * as THREE from 'three';
import { city, edgePoint, groundH } from '../sim/geo';
import type { Snapshot } from '../sim/sim';
import type { Role } from '../sim/types';
import { Crowd, JACKETS, Kit, Pose } from './actors';
import { Jets, Pools, Rubble } from './fx';
import type { BurstFX } from './nature';
import type { Unit } from './vehicles';

/** Turns what the simulation says about each crew into people doing that job at the right building. It never feeds back into the simulation. */
type Em = Snapshot['emergencies'][0]; type Ag = Snapshot['agents'][0]; export type Live = Unit & { role: Role; th: number; alive: boolean; sp: number };
export interface Site { fx: number; fz: number; nx: number; nz: number; tx: number; tz: number; y: number; h: number; b: number }
interface Man { x: number; z: number; gx: number; gz: number; face: [number, number]; pose: Pose; kit: Kit; job: 'hose' | 'entry' | 'pump' | 'medic' | 'dig' | 'weld' | 'stand'; ph: number; seed: number; yaw: number; there: number; hide: number; leg: number }
interface Scene { id: string; kind: string; em: string; s: Site; men: Man[]; hoses: THREE.Mesh[]; age: number; off: number; role: Role; hoseAt: number }
interface Mover { pts: [number, number, number][]; i: number; x: number; y: number; z: number; yaw: number; ph: number; sp: number; seed: number; jacket: number; helper: boolean; end: Pose; stay: number; done?: () => void }

export function siteOf(e: { x: number; z: number; edge: number; et: number; building?: number }): Site {
  const K = edgePoint(e.edge, e.et), b = e.building !== undefined ? city.buildings[e.building] : null; let fx = e.x, fz = e.z;
  if (b) { const dx = K.x - b.x, dz = K.z - b.z, c = Math.cos(b.rot), s = Math.sin(b.rot), u = Math.max(-b.w / 2, Math.min(b.w / 2, dx * c - dz * s)), v = Math.max(-b.d / 2, Math.min(b.d / 2, dx * s + dz * c)); fx = b.x + u * c + v * s; fz = b.z - u * s + v * c; }
  let nx = K.x - fx, nz = K.z - fz; if (Math.hypot(nx, nz) < 0.5) { const E = city.edges[e.edge], A = city.nodes[E.a], B = city.nodes[E.b]; nx = -(B.z - A.z) / E.len; nz = (B.x - A.x) / E.len; } const L = Math.hypot(nx, nz) || 1; nx /= L; nz /= L; if (!b) { const k = Math.min(L * 0.5, 14); fx += nx * k; fz += nz * k; }
  return { fx, fz, nx, nz, tx: -nz, tz: nx, y: groundH(fx, fz) + 0.25, h: b?.h ?? 9, b: b?.id ?? -1 };
}
const hoseMat = () => new THREE.MeshStandardMaterial({ color: 0xb9a878, roughness: 0.75 });

export class Response {
  scenes = new Map<string, Scene>(); movers: Mover[] = []; private seen = new Map<string, { inside: number; out: number }>(); private lying = new Map<string, number>(); private snap: Snapshot | null = null; private mat = hoseMat(); private last = new Map<string, Em>();
  constructor(private root: THREE.Object3D, private crowd: Crowd, private jets: Jets, private pools: Pools, private burst: BurstFX, private water: (x: number, z: number) => number) {}
  reset() { this.scenes.forEach(s => s.hoses.forEach(h => this.drop(h))); this.scenes.clear(); this.movers = []; this.seen.clear(); this.lying.clear(); this.last.clear(); this.snap = null; }
  private drop(h: THREE.Mesh) { h.geometry.dispose(); this.root.remove(h); }
  apply(s: Snapshot, units: Map<string, Live>, jump: boolean) {
    this.snap = s; for (const e of s.emergencies) this.last.set(e.id, e);
    for (const a of s.agents) {
      const u = units.get(a.id); if (!u) continue; const at = a.alive && a.state === 'WORKING' && a.kind && a.em && a.kind !== 'meet' && a.kind !== 'rescue', sc = this.scenes.get(a.id);
      if (sc && (!at || sc.em !== a.em || sc.kind !== a.kind)) { if (!sc.off) sc.off = 0.001; if (at || a.speed > 3) { sc.hoses.forEach(h => this.drop(h)); this.scenes.delete(a.id); } }
      if (at && !this.scenes.has(a.id)) { const e = this.last.get(a.em!); if (e) this.scenes.set(a.id, this.stage(a, u, e)); }
    }
    // People leaving a building, or being carried out of it
    for (const e of s.emergencies) {
      const now = { inside: e.waiting - e.out, out: e.out }, was = this.seen.get(e.id); this.seen.set(e.id, now); if (!was || jump) { if (e.out && !this.lying.has(e.id)) this.lying.set(e.id, e.out); continue; }
      const st = siteOf(e); const left = was.inside - now.inside;
      if ((e.kind === 'fire' || e.kind === 'rubble') && left > 0) for (let i = 0; i < Math.min(left, 4); i++) { const hurt = now.out > was.out - 1 && i < now.out - was.out + (was.out > now.out ? 1 : 0); hurt ? this.carry(e.id, st, now.out) : this.escape(st); }
      if (now.out < (this.lying.get(e.id) ?? 0)) this.lying.set(e.id, now.out);
    }
  }
  private door(s: Site): [number, number, number] { const lift = s.b >= 0 && this.snap?.fallen.includes(s.b) ? 1.6 : 0; return [s.fx - s.nx * (lift ? 3 : 0.4), s.y + lift, s.fz - s.nz * (lift ? 3 : 0.4)]; }
  spot(s: Site, i: number): [number, number, number] { const x = s.fx + s.nx * 3.4 + s.tx * (8 + i * 1.9), z = s.fz + s.nz * 3.4 + s.tz * (8 + i * 1.9); return [x, groundH(x, z) + 0.3, z]; }
  private mover(o: Partial<Mover> & { pts: Mover['pts'] }) { const p = o.pts[0]; if (this.movers.length < 40) this.movers.push({ i: 1, x: p[0], y: p[1], z: p[2], yaw: 0, ph: Math.random() * 6, sp: 3.6, seed: Math.random(), jacket: JACKETS[Math.floor(Math.random() * JACKETS.length)], helper: false, end: Pose.Cheer, stay: 6, ...o }); }
  private escape(s: Site) { const d = this.door(s), k = -13 - Math.random() * 7, a: [number, number, number] = [s.fx + s.nx * 4.5, s.y, s.fz + s.nz * 4.5], b: [number, number, number] = [s.fx + s.nx * (3 + Math.random() * 2) + s.tx * k, s.y, s.fz + s.nz * 4 + s.tz * k]; b[1] = groundH(b[0], b[2]) + 0.3; this.mover({ pts: [d, a, b], stay: 14, end: Math.random() < 0.5 ? Pose.Idle : Pose.Cheer }); }
  private carry(id: string, s: Site, n: number) { this.mover({ pts: [this.door(s), [s.fx + s.nx * 3.6, s.y, s.fz + s.nz * 3.6], this.spot(s, Math.max(0, n - 1))], sp: 2.1, helper: true, stay: 0, done: () => this.lying.set(id, Math.max(this.lying.get(id) ?? 0, n)) }); }

  private stage(a: Ag, u: Live, e: Em): Scene {
    let s = siteOf(e); const g = u.group.position, men: Man[] = []; if (a.kind === 'clear_road') { const f = Math.sin(u.th), q = Math.cos(u.th), fx = g.x + f * 10, fz = g.z + q * 10; s = { fx, fz, nx: -f, nz: -q, tx: q, tz: -f, y: groundH(fx, fz) + 0.25, h: 4, b: -1 }; } const side = (g.x - s.fx) * s.tx + (g.z - s.fz) * s.tz; const D = Math.max(6, Math.hypot(g.x - s.fx, g.z - s.fz));
    const man = (job: Man['job'], out: number, along: number, pose: Pose, kit: Kit, face?: [number, number]) => men.push({ x: g.x - s.nx * 1.8 + (Math.random() - 0.5) * 2, z: g.z - s.nz * 1.8 + (Math.random() - 0.5) * 2, gx: s.fx + s.nx * out + s.tx * along, gz: s.fz + s.nz * out + s.tz * along, face: face ?? [s.fx, s.fz], pose, kit, job, ph: Math.random() * 6, seed: Math.random(), yaw: 0, there: 0, hide: 0, leg: 0 });
    const k = a.kind!;
    if (k === 'blaze' || k === 'extinguish') { if (u.role !== 'boat') { const o = Math.min(D * 0.55, 7.5); man('hose', o, side * 0.8 - 3.2, Pose.Hose, Kit.Fire); man('hose', o, side * 0.8 + 3.2, Pose.Hose, Kit.Fire); man('entry', 1, side * 0.15, Pose.Idle, Kit.Fire); man('entry', 1, side * 0.15 + 0.8, Pose.Idle, Kit.Fire); man('pump', D - 1.9, side - 1, Pose.Kneel, Kit.Fire, [g.x, g.z]); } }
    else if (k === 'dig') { const c = s.b >= 0 ? city.buildings[s.b] : null, base = u.role === 'fire' ? 4 : 2; for (let i = 0; i < base; i++) { const q = (i / base) * 6.28 + side, r = 0.34 + 0.2 * Math.random(), w = c ? Math.min(c.w, c.d) * r : 4, cx = c?.x ?? s.fx, cz = c?.z ?? s.fz; man('dig', 0, 0, Pose.Kneel, u.role === 'fire' ? Kit.Fire : Kit.Engineer); const m = men[men.length - 1]; m.gx = cx + Math.cos(q) * w; m.gz = cz + Math.sin(q) * w; m.face = [cx, cz]; } man('stand', 4.5, side * 0.5, Pose.Watch, Kit.Fire); }
    else if (k === 'triage' || k === 'medical') { man('medic', 4.6, 8, Pose.Kneel, Kit.Medic); man('medic', 4.6, 10, Pose.Kneel, Kit.Medic); }
    else if (k === 'refuel_hospital' || k === 'refuel_tower') { man('hose', 2, side, Pose.Hose, Kit.Engineer); man('pump', D - 1.9, side, Pose.Kneel, Kit.Engineer, [g.x, g.z]); }
    else { man('weld', 1.6, side * 0.4 - 1.6, Pose.Kneel, Kit.Engineer); man('weld', 1.6, side * 0.4 + 1.6, Pose.Hose, Kit.Engineer); man('stand', 5, side * 0.4, Pose.Watch, Kit.Engineer); }
    return { id: a.id, kind: k, em: a.em!, s, men, hoses: [], age: 0, off: 0, role: u.role, hoseAt: 0 };
  }
  private hose(from: THREE.Vector3, m: Man, i: number, old?: THREE.Mesh) { const tx = m.x + Math.sin(m.yaw) * 0.45, tz = m.z + Math.cos(m.yaw) * 0.45, dx = tx - from.x, dz = tz - from.z, y = (x: number, z: number) => groundH(x, z) + 0.36, w = i % 2 ? 1 : -1; const at = (k: number, o: number) => { const x = from.x + dx * k - dz * o * w, z = from.z + dz * k + dx * o * w; return new THREE.Vector3(x, y(x, z), z); }; const c = new THREE.CatmullRomCurve3([from, at(0.12, 0.06), at(0.38, 0.26), at(0.64, -0.14), at(0.86, 0.05), new THREE.Vector3(m.x, y(m.x, m.z) + 0.7, m.z), new THREE.Vector3(tx, y(m.x, m.z) + 0.95, tz)]); const g = new THREE.TubeGeometry(c, 34, 0.052, 5); if (old) { old.geometry.dispose(); old.geometry = g; return old; } const o = new THREE.Mesh(g, this.mat); o.castShadow = true; o.frustumCulled = false; this.root.add(o); return o; }

  /** `pace` keeps crews in step when the simulation runs faster than real time. */
  update(dt: number, t: number, units: Map<string, Live>, pace: number) {
    const S = this.snap, step = dt * pace, C = this.crowd; if (!S) return; const heat = (e: string) => { const m = this.last.get(e); return S.fires.find(f => m && (m.building !== undefined ? f.b === m.building : f.site)); };
    const yAt = (x: number, z: number) => { const g = groundH(x, z) + 0.26; return Math.max(g, this.water(x, z) - 0.95); };
    for (const [id, sc] of this.scenes) {
      const u = units.get(id); if (!u) continue; sc.age += dt; const g = u.group.position, s = sc.s, F = heat(sc.em); if (sc.off) { sc.off += dt; if (sc.off > 2.4) { sc.hoses.forEach(h => this.drop(h)); this.scenes.delete(id); continue; } }
      const nPat = this.lying.get(sc.em) ?? (sc.kind === 'medical' ? this.last.get(sc.em)?.waiting ?? 0 : 0); let hi = 0;
      sc.men.forEach((m, i) => {
        let gx = m.gx, gz = m.gz, face = m.face, pose = m.pose, run = 4.4; if (sc.off) { gx = g.x - s.nx * 1.7; gz = g.z - s.nz * 1.7; run = 6; }
        else if (m.job === 'medic') { if (nPat > 0) { const p = this.spot(s, i % nPat); gx = p[0] + s.nx * (i ? 0.75 : -0.75); gz = p[2] + s.nz * (i ? 0.75 : -0.75); face = [p[0], p[2]]; } else pose = Pose.Watch; }
        else if (m.job === 'entry') { if (m.hide > 0) { m.hide -= step; if (m.hide <= 0) m.leg = 1; return; } if (m.leg === 1) { gx = s.fx + s.nx * 5.5 + s.tx * (i % 2 ? 1.4 : -1.4); gz = s.fz + s.nz * 5.5 + s.tz * (i % 2 ? 1.4 : -1.4); } }
        const dx = gx - m.x, dz = gz - m.z, d = Math.hypot(dx, dz); m.ph += step * (d > 0.35 ? 10 : 3.6);
        if (d > 0.35) { const k = Math.min(d, run * step); m.x += dx / d * k; m.z += dz / d * k; this.turn(m, Math.atan2(dx, dz), dt); m.there = 0; C.add(m.x, yAt(m.x, m.z) + this.mound(s, m.x, m.z), m.z, m.yaw, Pose.Move, m.ph, run, 0, m.kit, m.seed); if (sc.off && d < 0.8) m.hide = 99; return; }
        if (sc.off) return; m.there += dt; if (m.job === 'entry') { if (m.leg === 0) { m.hide = 2.4 + m.seed * 2; return; } if (m.there > 0.5 + m.seed) { m.leg = 0; m.gx = s.fx - s.nx * 0.2 + s.tx * (i % 2) * 0.9; m.gz = s.fz - s.nz * 0.2 + s.tz * (i % 2) * 0.9; } }
        this.turn(m, Math.atan2(face[0] - m.x, face[1] - m.z), dt); C.add(m.x, yAt(m.x, m.z) + this.mound(s, m.x, m.z), m.z, m.yaw, pose, m.ph, 0, 0, m.kit, m.seed);
        if (m.job === 'hose' && F && m.there > 0.4 && sc.kind !== 'refuel_hospital') { const sw = Math.sin(t * 0.7 + i * 2) * 2.2, h = s.h > 45 ? 17.5 + 2.5 * Math.sin(t * 0.31 + i) : s.h * (0.55 + 0.2 * Math.sin(t * 0.31 + i)); this.jets.add(new THREE.Vector3(m.x + Math.sin(m.yaw) * 0.8, yAt(m.x, m.z) + 1.3, m.z + Math.cos(m.yaw) * 0.8), new THREE.Vector3(s.fx + s.tx * (sw + (m.gx - s.fx) * s.tx + (m.gz - s.fz) * s.tz), s.y + h, s.fz + s.tz * (sw + (m.gx - s.fx) * s.tx + (m.gz - s.fz) * s.tz)), Math.min(1, m.there - 0.4)); }
        if (m.job === 'weld' || m.job === 'dig') { const on = Math.sin(t * 2.3 + m.seed * 20) > (m.job === 'weld' ? -0.2 : 0.55); if (on) { const x = m.x + Math.sin(m.yaw) * 0.8, z = m.z + Math.cos(m.yaw) * 0.8, y = yAt(m.x, m.z) + this.mound(s, m.x, m.z) + 0.6, f = 0.5 + 0.5 * Math.random(); this.pools.glare(x, y, z, 2.4, 0.6, 0.8, 1, 1.3 * f); this.pools.ground(x, y - 0.4, z, 9, 0.35, 0.5, 0.8, 0.5 * f); if (Math.random() < dt * 14) this.burst.burst(new THREE.Vector3(x, y, z), 3, 5); } }
      });
      if (sc.role !== 'boat' && sc.age - sc.hoseAt > 0.07 && !sc.off) { sc.hoseAt = sc.age; for (const m of sc.men) if (m.job === 'hose') { const old = sc.hoses[hi]; if (!old || m.there < 0.6) sc.hoses[hi] = this.hose(new THREE.Vector3(g.x - s.nx * 1.25, g.y + 1.1, g.z - s.nz * 1.25), m, hi, old); hi++; } }
      if (sc.role === 'boat' && F && !sc.off) this.jets.add(new THREE.Vector3(g.x, g.y + 2.6, g.z), new THREE.Vector3(s.fx, s.y + Math.min(s.h * 0.8, 12), s.fz), Math.min(1, sc.age));
      if (sc.kind === 'dig' && !sc.off) { const y = g.y + 6; this.pools.glare(g.x, y, g.z, 5, 1, 0.95, 0.8, 1); this.pools.ground(s.fx, s.y + 0.4, s.fz, 34, 0.6, 0.56, 0.45, 0.5); }
    }
    // Turntable ladders follow the job
    for (const [id, u] of units) if (u.ladder) {
      const L = u.ladder, sc = this.scenes.get(id), F = sc && heat(sc.em), want = sc && !sc.off && sc.kind === 'blaze' && sc.s.h > 13 && F ? 1 : 0; L.up += (want - L.up) * Math.min(1, dt * (want ? 0.9 : 2.6)); if (L.up < 0.004) { L.up = 0; L.arm.rotation.x = 0; L.base.rotation.y = 0; L.sec[1].position.z = L.sec[2].position.z = 0; continue; }
      if (sc) { const s = sc.s, g = u.group.position, yaw = Math.atan2(s.fx - g.x, s.fz - g.z) - u.group.rotation.y; const d = Math.atan2(Math.sin(yaw - L.base.rotation.y), Math.cos(yaw - L.base.rotation.y)); L.base.rotation.y += d * Math.min(1, dt * 1.8); }
      const k = L.up, e = Math.min(1, (sc?.s.h ?? 20) / 26); L.arm.rotation.x = -k * (0.95 + 0.25 * e); L.sec[1].position.z = 6.6 * k * k * e; L.sec[2].position.z = 13.2 * k * k * e; if (sc && F && k > 0.8) { const p = L.tip.getWorldPosition(new THREE.Vector3()), s = sc.s, sw = Math.sin(t * 0.5) * 3.5; C.add(p.x, p.y - 0.55, p.z, L.base.rotation.y + u.group.rotation.y, Pose.Hose, t * 3, 0, 0, Kit.Fire, 0.31); this.jets.add(p, new THREE.Vector3(s.fx + s.tx * sw - s.nx, s.y + Math.min(s.h * 0.92, 27 + 5 * Math.sin(t * 0.33)), s.fz + s.tz * sw - s.nz), (k - 0.8) * 5, 2.5); }
    }
    // Patients at the kerb, and anyone hurt in the street
    for (const e of S.emergencies) { const n = e.kind === 'medical' || e.kind === 'handover' ? e.waiting : this.lying.get(e.id) ?? 0; if (!n || (e.out === 0 && e.kind !== 'medical' && e.kind !== 'handover')) continue; const s = siteOf(e), y0 = Math.atan2(s.nx, s.nz); for (let i = 0; i < Math.min(n, 7); i++) { const p = this.spot(s, i); C.add(p[0], p[1] + 0.12, p[2], y0, Pose.Lie, t, 0, JACKETS[(i * 3 + e.id.length) % JACKETS.length], Kit.Civilian, (i * 0.37 + 0.11) % 1); } if (e.kind === 'medical') { const p = this.spot(s, 0), help = [...this.scenes.values()].some(q => q.em === e.id); if (!help) { C.add(p[0] - s.tx * 1.1, p[1], p[2] - s.tz * 1.1, Math.atan2(s.tx, s.tz), Pose.Kneel, t * 3, 0, 0x6b4a33, Kit.Civilian, 0.4); C.add(p[0] + s.nx * 3, p[1], p[2] + s.nz * 3, y0, Pose.Wave, t * 4, 0, 0xa8552c, Kit.Civilian, 0.83); } } }
    // People on the move out of danger
    this.movers = this.movers.filter(m => {
      const q = m.pts[m.i]; if (!q) { if (m.done) { m.done(); m.done = undefined; } if (m.helper) return false; m.stay -= dt; m.ph += dt * 3; C.add(m.x, m.y, m.z, m.yaw, m.stay > 9 ? m.end : Pose.Idle, m.ph, 0, m.jacket, Kit.Civilian, m.seed, Math.min(1, m.stay)); return m.stay > 0; }
      const dx = q[0] - m.x, dy = q[1] - m.y, dz = q[2] - m.z, d = Math.hypot(dx, dz), k = Math.min(1, m.sp * step / Math.max(0.01, d)); m.x += dx * k; m.y += dy * k; m.z += dz * k; m.ph += step * (m.helper ? 7 : 10); const h = Math.atan2(dx, dz); if (d > 0.05) m.yaw += Math.atan2(Math.sin(h - m.yaw), Math.cos(h - m.yaw)) * Math.min(1, dt * 10); if (d < 0.15) m.i++;
      if (m.helper) { const f = Math.sin(m.yaw), c = Math.cos(m.yaw); for (const o of [-1.15, 1.15]) C.add(m.x + f * o, m.y, m.z + c * o, m.yaw, Pose.Carry, m.ph + o, m.sp, 0, Kit.Fire, 0.5 + o * 0.2); C.add(m.x, m.y + 0.82, m.z, m.yaw, Pose.Lie, m.ph, 0, m.jacket, Kit.Civilian, m.seed); } else C.add(m.x, m.y, m.z, m.yaw, Pose.Move, m.ph, m.sp, m.jacket, Kit.Civilian, m.seed); return true;
    });
  }
  private turn(m: Man, y: number, dt: number) { m.yaw += Math.atan2(Math.sin(y - m.yaw), Math.cos(y - m.yaw)) * Math.min(1, dt * 9); }
  private mound(s: Site, x: number, z: number) { if (s.b < 0 || !this.snap?.fallen.includes(s.b)) return 0; const b = city.buildings[s.b], c = Math.cos(b.rot), n = Math.sin(b.rot), dx = x - b.x, dz = z - b.z, u = (dx * c - dz * n) / (b.w * 0.62), v = (dx * n + dz * c) / (b.d * 0.68); return Math.max(0, 1 - u * u - v * v) * Rubble.height(b) * 0.85; }
}
