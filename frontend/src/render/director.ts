import * as THREE from 'three';
import { city, groundH } from '../sim/geo';
import type { SimEvent } from '../sim/types';
import type { Snapshot } from '../sim/sim';
import { buildingAt, clear, gone } from './fx';
import { siteOf, type Live, type Site } from './response';

/** Shoots the run like a film: it cuts to whatever matters most, keeps a clear line of sight, and holds shots long enough to read. */
interface Shot { kind: 'orbit' | 'chase' | 'low' | 'crane'; prio: number; secs: number; em?: string; unit?: string; at?: THREE.Vector3; h?: number; r?: number; skip?: number; born: number }
export class Director {
  private shot: Shot | null = null; private age = 0; private queue: Shot[] = []; private az = 0; private side = 1; private pos = new THREE.Vector3(); private look = new THREE.Vector3(); private blend = 1; private from = new THREE.Vector3(); private fromL = new THREE.Vector3(); private now = 0; private seen = new Set<string>(); private sites = new Map<string, { s: Site; h: number }>(); /** Opening shot: the place where this story begins. */
  home = { at: [-60, 20, 10] as [number, number, number], r: 260, h: 90, a: 0.6 };
  constructor(private cam: THREE.PerspectiveCamera) {}
  reset() { this.shot = null; this.fresh = true; this.queue = []; this.seen.clear(); this.sites.clear(); this.age = 0; }
  private fresh = true;
  private cue(s: Omit<Shot, 'born'>) { this.queue.push({ ...s, born: this.now }); }
  learn(s: Snapshot) { for (const e of s.emergencies) if (!this.sites.has(e.id)) this.sites.set(e.id, { s: siteOf(e), h: e.building !== undefined ? city.buildings[e.building].h : 12 }); }
  event(e: SimEvent, tasks: Snapshot['tasks'] | undefined) {
    const d = e.data; switch (e.type) {
      case 'emergency_occurred': if (['fire', 'rubble', 'substation'].includes(d.kind)) this.cue({ kind: 'orbit', prio: 4, secs: d.kind === 'rubble' ? 4.5 : 5.5, em: d.id }); else if (d.kind === 'medical' || (d.kind === 'flood' && !this.seen.has('flood'))) { this.seen.add(d.kind); this.cue({ kind: 'crane', prio: 1, secs: 4, em: d.id }); } break;
      case 'award': { const t = tasks?.find(q => q.id === d.task), k = `aw-${t?.em}`; if (t && !this.seen.has(k)) { this.seen.add(k); this.cue({ kind: 'chase', prio: 3, secs: 5, unit: d.winner }); } break; }
      case 'unit_arrived': { const k = `ar-${d.id}`; if (!this.seen.has(k)) { this.seen.add(k); this.cue({ kind: 'low', prio: 3, secs: 8, em: d.id, unit: e.agent }); } break; }
      case 'emergency_resolved': if (['fire', 'rubble', 'substation'].includes(d.kind)) this.cue({ kind: 'crane', prio: 2, secs: 5, em: d.id }); break;
      case 'dam_breach': this.cue({ kind: 'orbit', prio: 5, secs: 8, at: new THREE.Vector3(0, 22, -745), r: 215, h: 60 }); this.now += 6; this.cue({ kind: 'crane', prio: 3, secs: 7, at: new THREE.Vector3(20, 3, -455) }); this.now -= 6; break;
      case 'quake': { const b = city.buildings[d.first]; this.queue = []; this.cue({ kind: 'orbit', prio: 5, secs: 6.5, at: new THREE.Vector3(b.x, b.base + b.h * 0.42, b.z), r: 58 + b.h, h: 9, skip: b.id }); break; }
      case 'levee_failed': this.cue({ kind: 'crane', prio: 3, secs: 5, at: new THREE.Vector3(d.x, 3, d.z) }); break;
      case 'road_collapsed': if (city.edges[d.edge].bridge) { const E = city.edges[d.edge], a = city.nodes[E.a], b = city.nodes[E.b]; this.cue({ kind: 'orbit', prio: 4, secs: 4.5, at: new THREE.Vector3((a.x + b.x) / 2, 3, (a.z + b.z) / 2), r: 72, h: 24 }); } break;
      case 'backup_arrived': this.cue({ kind: 'chase', prio: 2, secs: 4.5, unit: e.agent }); break;
      case 'restored': if (d.building !== undefined) { const b = city.buildings[d.building]; this.cue({ kind: 'orbit', prio: 2, secs: 5, at: new THREE.Vector3(b.x, b.base + b.h * 0.5, b.z), r: 55 + b.h, h: 22, skip: b.id }); } break;
      case 'city_recovered': this.queue = []; this.cue({ kind: 'orbit', prio: 5, secs: 9, at: new THREE.Vector3(-40, 20, -20), r: 390, h: 150 }); break;
      case 'agent_failed': this.cue({ kind: 'orbit', prio: 4, secs: 4, unit: e.agent }); break;
    }
  }
  private pick(s: Snapshot, units: Map<string, Live>) {
    this.queue = this.queue.filter(q => this.now - q.born < 5.5); this.queue.sort((a, b) => b.prio - a.prio || a.born - b.born); const q = this.queue.shift(); if (q) return q; const born = this.now;
    const busy = s.agents.filter(a => a.alive && a.role !== 'commander' && a.role !== 'drone'), work = busy.filter(a => a.state === 'WORKING' && a.em && a.em !== this.shot?.em), move = busy.filter(a => ['TRAVELLING', 'TRANSPORTING'].includes(a.state) && a.speed > 3 && a.id !== this.shot?.unit), hot = s.emergencies.filter(e => e.kind === 'fire' || e.kind === 'rubble' || e.kind === 'flood').sort((a, b) => (b.rapid ?? 0) - (a.rapid ?? 0));
    const r = Math.random(); if (work.length && r < 0.55) { const a = work[Math.floor(Math.random() * work.length)]; return { kind: Math.random() < 0.65 ? 'low' : 'orbit', prio: 1, secs: 8, em: a.em!, unit: a.id, born } as Shot; } if (move.length && r < 0.8) { const a = move[Math.floor(Math.random() * move.length)]; return { kind: 'chase', prio: 1, secs: 6, unit: a.id, born } as Shot; }
    if (hot.length) return { kind: 'orbit', prio: 1, secs: 8, em: hot[0].id, born } as Shot; void units; return { kind: 'orbit', prio: 0, secs: 12, at: new THREE.Vector3(...this.home.at), r: this.home.r, h: this.home.h, born } as Shot;
  }
  private start(q: Shot, units: Map<string, Live>) {
    this.shot = q; this.age = 0; this.side = Math.random() < 0.5 ? -1 : 1; const S = q.em ? this.sites.get(q.em) : null, u = q.unit ? units.get(q.unit) : null; let best = 0, bs = -1e9; const t = this.target(q, S, u); const base = S ? Math.atan2(S.s.nz, S.s.nx) : Math.atan2(this.cam.position.z - t.z, this.cam.position.x - t.x);
    let side = this.side; for (const k of [1, -1]) for (let i = 0; i < 16; i++) { // score the whole move, not only its first frame
      this.side = k; const a = base + (i / 16 - 0.5) * 6.283; let ok = 0; for (const [f, w] of [[0, 2], [0.5, 1], [0.95, 1.5]]) ok += clear(this.place(q, S, u, a, q.secs * f), t, q.skip ?? S?.s.b) ? w : 0; const sc = ok - Math.abs(i - 8) * (q.kind === 'low' ? 0.42 : 0.13) + Math.random() * 0.4; if (sc > bs) { bs = sc; best = a; side = k; } }
    this.side = side; this.az = this.fresh ? this.home.a : best; this.fresh = false;
    const p = this.place(q, S, u, best, 0), far = p.distanceTo(this.cam.position); this.from.copy(this.cam.position); this.fromL.copy(this.look.lengthSq() ? this.look : t); this.blend = far < 90 && q.prio < 4 ? 0 : 1; if (this.blend === 1) { this.pos.copy(p); this.look.copy(t); }
  }
  private target(q: Shot, S: { s: Site; h: number } | null | undefined, u: Live | null | undefined) { if (q.kind === 'chase' && u) return u.group.position.clone().add(new THREE.Vector3(Math.sin(u.th) * 7, 2, Math.cos(u.th) * 7)); if (q.at) return q.at.clone(); if (S) { const low = q.kind === 'low', b = S.s.b >= 0 ? S.s : null, up = b && !gone.has(b.b) ? (low ? Math.min(S.h * 0.3, 5.5) : Math.min(S.h * 0.55, 28)) : 3; return new THREE.Vector3(S.s.fx + S.s.nx * (low ? 5 : 0), S.s.y + up, S.s.fz + S.s.nz * (low ? 5 : 0)); } if (u) return u.group.position.clone().add(new THREE.Vector3(0, 3, 0)); return new THREE.Vector3(0, 10, 0); }
  private place(q: Shot, S: { s: Site; h: number } | null | undefined, u: Live | null | undefined, a: number, age: number) {
    const t = this.target(q, S, u); let p: THREE.Vector3;
    if (q.kind === 'chase' && u) { const g = u.group.position, try_ = (s: number, k: number) => { const o = u.th + s * (2.5 - age * 0.08) * (k < 1 ? 1.12 : 1), r = (15 + age * 0.7) * k; return new THREE.Vector3(g.x + Math.sin(o) * r, g.y + 3.4 + age * 0.45, g.z + Math.cos(o) * r); }; p = try_(this.side, 1); for (const [s, k] of [[1, 1], [1, 0.8], [-1, 0.8], [1, 0.6], [-1, 0.6]]) { p = try_(this.side * s, k); if (!buildingAt(p.x, p.y, p.z, 3)) break; } }
    else if (q.kind === 'low' && S) { const r = 33 - age * 0.6; p = new THREE.Vector3(S.s.fx + Math.cos(a + age * 0.045 * this.side) * r, 0, S.s.fz + Math.sin(a + age * 0.045 * this.side) * r); p.y = Math.max(groundH(p.x, p.z), S.s.y) + 3.4 + age * 0.22; }
    else if (q.kind === 'crane') { const r = 46 + age * 4.5; p = new THREE.Vector3(t.x + Math.cos(a) * r, t.y + 7 + age * 6, t.z + Math.sin(a) * r); }
    else { const tall = S ? Math.max(0, Math.min(S.h, 80) - 25) : 0, r = q.r ?? 62 + tall * 0.9; p = new THREE.Vector3(t.x + Math.cos(a + age * 0.055 * this.side) * r, t.y + (q.h ?? (S && gone.has(S.s.b) ? 30 : 17) + tall * 0.1) - age * 0.5, t.z + Math.sin(a + age * 0.055 * this.side) * r); }
    p.y = Math.max(p.y, groundH(p.x, p.z) + 2); return p;
  }
  update(dt: number, s: Snapshot, units: Map<string, Live>, ctlTarget: THREE.Vector3, water: (x: number, z: number) => number) {
    this.now += dt; this.age += dt; const top = this.queue.reduce((m, q) => Math.max(m, q.prio), 0), S0 = this.shot; const stale = S0?.unit && S0.kind === 'chase' && (units.get(S0.unit)?.sp ?? 0) < 1 && this.age > 2.5;
    if (!S0 || this.age > S0.secs || stale || (top > S0.prio && this.age > (top >= 4 ? 1.4 : 3))) this.start(this.pick(s, units), units);
    const q = this.shot!, S = q.em ? this.sites.get(q.em) : null, u = q.unit ? units.get(q.unit) : null, p = this.place(q, S, u, this.az, this.age), t = this.target(q, S, u); p.y = Math.max(p.y, water(p.x, p.z) + 1.6);
    if (this.blend < 1) { this.blend = Math.min(1, this.blend + dt / 1.5); const k = this.blend * this.blend * (3 - 2 * this.blend); this.pos.lerpVectors(this.from, p, k); this.look.lerpVectors(this.fromL, t, k); } else { const k = 1 - Math.exp(-dt * (q.kind === 'chase' ? 5 : 9)); this.pos.lerp(p, k); this.look.lerp(t, k); }
    this.cam.position.copy(this.pos); this.cam.lookAt(this.look); ctlTarget.copy(this.look); return q.kind === 'low' ? 50 : q.kind === 'chase' ? 48 : q.kind === 'orbit' ? 40 : 44;
  }
}
