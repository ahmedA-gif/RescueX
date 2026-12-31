/** Ground truth: water, roads, power, fire, hospital, radio and people. Agents never read this directly; they sense parts of it. */
import { Rng } from './rng';
import { city, districtOf, edgePoint, facility, nearestEdge, roadH, groundH, riverX } from './geo';
import { Water, cellOf, DX, NX } from './water';
import { Traffic } from './traffic';
import type { Role } from './types';
import type { Emergency, EmergencyKind, Person, SimConfig, SimEvent } from './types';
import { TPS } from './types';

export interface Fire { id: string; building: number; x: number; z: number; intensity: number; emergency: string; site?: string; spread: number; born?: number; rapid?: number; /** Last tick a crew had water on it. */ fought?: number }
export interface RoadTruth { depth: number; vel: number; integrity: number; collapsed: boolean }
export const PARAMS = {
  breachAt: 15, peakQ: 5200, tau: 230, leveeFailAt: 95,
  roadLimit: { ambulance: 0.3, logistics: 0.5, fire: 0.8, engineer: 1.1, boat: 99, drone: 99, commander: 0 } as Record<string, number>,
  substationTrip: 0.6, hospitalFuel: 230, towerBattery: 170, pumpQ: 200,
};
/** Buildings and the bridge that the scripted stories use. Fixed, because the city is fixed. */
export const STORY = { tower: 351, next: 349, street: 420, fall: [349, 360, 566], late: 491, gas: 313, bridge: 117, crash: [432, 501], candle: 360 };
export class World {
  water = new Water(); roads: RoadTruth[]; fires: Fire[] = []; emergencies: Emergency[] = []; log: SimEvent[] = []; tick = 0;
  sub = { on: true, tripped: false, repaired: false }; pumps = [{ key: 'pumpA', on: true, local: false }, { key: 'pumpB', on: true, local: false }];
  hospital = { power: true, fuel: PARAMS.hospitalFuel, patients: 24, inbound: 0, admitted: 0 }; tower = { up: true, battery: PARAMS.towerBattery };
  /** When the dam goes. Only the dam scenario schedules it; elsewhere the operator can cause it. */
  breachT = Infinity; fallen: number[] = []; script: { at: number; run: () => void }[] = [];
  stock = { fuel: 7, parts: 7 }; jam = false; surge = 0; breached = false; leveeFailed = [false, false];
  /** Road rules, only where the city can also recover. */ traffic?: Traffic; /** Units an engineer has just repaired, and help asked for from the next city. */ fixed: string[] = []; aid: { at: number; role: Role; edge: number; t: number }[] = []; private supply = 0;
  private rng: Rng; private groups: { b: number; people: Person[]; depth: number; done: boolean }[] = []; private sched: { at: number; b: number; kind: 'medical' | 'fire' }[] = [];
  private eid = 0; private fid = 0; private pumpCells: number[][]; private hospitalPeople: Person[]; private hospEm?: Emergency;
  constructor(public cfg: SimConfig) {
    this.rng = new Rng(cfg.seed * 7919 + 11); if (this.live) this.traffic = new Traffic();
    this.roads = city.edges.map(() => ({ depth: 0, vel: 0, integrity: 1, collapsed: false }));
    this.breachT = (cfg.scenario ?? 'dam') === 'dam' ? PARAMS.breachAt : Infinity;
    const r = this.rng, hi = cfg.load === 'high';
    const low = city.buildings.filter(b => { const d = b.x - riverX(b.z); return d > 45 && d < 420 && groundH(b.x, b.z) < 2.2 && b.z > -520 && b.z < 470; });
    const pool = [...low]; const nG = hi ? 34 : 18;
    for (let i = 0; i < nG && pool.length; i++) {
      const b = pool.splice(Math.floor(r.next() * pool.length), 1)[0], n = r.int(1, 6);
      this.groups.push({ b: b.id, people: Array.from({ length: n }, () => this.person(r.chance(0.28))), depth: r.range(0.35, 0.75), done: false });
    }
    const nM = hi ? 10 : 5, nF = hi ? 4 : 2;
    for (let i = 0; i < nM; i++) this.sched.push({ at: r.range(20, 620), b: r.int(0, city.buildings.length - 1), kind: 'medical' });
    for (let i = 0; i < nF; i++) this.sched.push({ at: r.range(40, 480), b: r.pick(city.buildings.filter(b => b.h < 40)).id, kind: 'fire' });
    this.pumpCells = this.pumps.map(p => { const f = facility(p.key), out: { k: number; b: number }[] = []; for (let j = -24; j <= 24; j++) for (let i = -2; i <= 26; i++) { const x = f.x + i * DX, z = f.z + j * DX, k = cellOf(x, z); if (k >= 0 && !this.water.river[k] && x - riverX(z) > 55) out.push({ k, b: this.water.b[k] }); } return out.sort((a, b) => a.b - b.b).map(o => o.k); });
    if (cfg.scenario && cfg.scenario !== 'dam') { this.groups = []; this.sched = []; this.write(cfg.scenario); }
    this.hospitalPeople = Array.from({ length: 24 }, () => this.person(true));
  }
  /** Each person draws a survival threshold up front, so the same seed gives the same people under every policy. */
  person(injured: boolean): Person { return { hp: 0, limit: this.rng.exp() + 0.12, injured, state: 'waiting' }; }
  emit(type: string, data: Record<string, any> = {}, agent?: string) { this.log.push({ tick: this.tick, type, agent, data }); }
  get t() { return this.tick / TPS; }
  /** Stories and free play: the city can be repaired. The experiments leave the scenario out and keep the original rules. */
  get live() { return this.cfg.scenario !== undefined; }

  addEmergency(kind: EmergencyKind, x: number, z: number, people: Person[], label: string, extra: Partial<Emergency> = {}): Emergency {
    const n = extra.edge !== undefined ? { edge: extra.edge, t: extra.t! } : nearestEdge(x, z);
    const e: Emergency = { id: `em-${String(++this.eid).padStart(3, '0')}`, kind, x, z, people, label, district: districtOf(x, z), occurred: this.tick, ...extra, edge: n.edge, t: n.t };
    this.emergencies.push(e);
    this.emit('emergency_occurred', { id: e.id, kind, label, x, z, district: e.district, people: people.length, injured: people.filter(p => p.injured).length });
    if (people.length && kind !== 'handover' && e.asset !== 'transfer') this.emit('people_at_risk', { n: people.length, id: e.id });
    return e;
  }
  resolve(e: Emergency, agent?: string) { if (e.resolved) return; e.resolved = this.tick; e.outcome = 'resolved'; this.emit('emergency_resolved', { id: e.id, kind: e.kind }, agent); }
  save(p: Person, e: Emergency, agent?: string) { if (p.state === 'dead' || p.state === 'safe') return; p.state = 'safe'; this.emit('person_saved', { id: e.id }, agent); }
  /** The timed events of each story. Everything after them is up to the agents. */
  private write(s: string) {
    const at = (t: number, run: () => void) => this.script.push({ at: t, run }), hurt = (b: number, n: number) => { const q = city.buildings[b]; this.addEmergency('medical', q.x, q.z, Array.from({ length: n }, () => this.person(true)), 'Injured in the street', { building: b, rapid: 1 }); };
    if (s === 'inferno') { at(6, () => this.ignite(STORY.tower, undefined, 2)); at(26, () => hurt(STORY.street, 2)); at(38, () => this.ignite(STORY.next, undefined, 1)); }
    if (s === 'quake') { at(6, () => this.quake()); at(78, () => this.aftershock()); }
    if (s === 'blackout') { at(6, () => { this.tripSubstation('operator'); this.ignite(0, 'substation', 1); }); at(20, () => hurt(STORY.crash[0], 2)); at(44, () => hurt(STORY.crash[1], 1)); at(58, () => this.ignite(STORY.candle, undefined, 1)); }
  }
  quake() {
    this.emit('quake', { secs: 9, first: STORY.fall[0] }); const T = this.t, at = (t: number, run: () => void) => this.script.push({ at: T + t, run });
    STORY.fall.forEach((b, i) => at(1.6 + i * 1.7, () => this.demolish(b, 'earthquake', i ? 1 : 2))); at(4.4, () => this.collapse(STORY.bridge, 'earthquake')); at(9, () => this.ignite(STORY.gas, undefined, 1));
  }
  private aftershock() { this.emit('quake', { secs: 4, after: true, first: STORY.late }); const T = this.t; this.script.push({ at: T + 1.4, run: () => this.demolish(STORY.late, 'aftershock', 1) }); }
  /** Bring a building down with people under it. */
  demolish(building: number, why: string, rapid = 1) {
    if (this.fallen.includes(building)) return; this.fallen.push(building); const b = city.buildings[building];
    const people: Person[] = []; for (const e of this.emergencies) if (e.building === building && !e.resolved) { people.push(...e.people.filter(p => p.state === 'waiting')); e.people = e.people.filter(p => p.state !== 'waiting'); e.resolved = this.tick; e.outcome = 'resolved'; }
    for (const f of this.fires) if (f.building === building) f.intensity = 0;
    const carried = people.length, n = Math.max(0, this.rng.int(2, 3) + rapid * 2 - carried); for (let i = 0; i < n; i++) people.push(this.person(this.rng.chance(0.45)));
    this.emit('building_collapsed', { building, why }); const e = this.addEmergency('rubble', b.x, b.z, people, 'People under rubble', { building, rapid }); if (carried) this.emit('people_at_risk', { n: -carried, id: e.id });
  }
  /** Nothing left to happen and nobody left to help. */
  get quiet() { return !this.script.length && !this.aid.length && this.emergencies.every(e => (e.resolved || (e.kind === 'road' && !this.live)) && !e.people.some(p => p.state === 'waiting' || p.state === 'aboard')) && !this.fires.some(f => f.intensity > 0); }
  ignite(building: number, site?: string, rapid?: number) {
    if (!site && this.fallen.includes(building)) return;
    const b = city.buildings[building], f = site ? facility(site) : null, x = f ? f.x : b.x, z = f ? f.z : b.z;
    if (this.fires.some(q => (site ? q.site === site : q.building === building && !q.site) && q.intensity > 0)) return;
    const people = site ? [] : Array.from({ length: rapid === 2 ? this.rng.int(7, 9) : rapid ? this.rng.int(2, 4) : this.rng.int(1, 4) }, () => this.person(this.rng.chance(0.3)));
    const e = this.addEmergency('fire', x, z, people, site ? 'Substation fire' : 'Building fire', { building: site ? undefined : building, asset: site, rapid });
    this.fires.push({ rapid, id: `fire-${++this.fid}`, building: site ? -1 : building, x, z, born: this.t, intensity: rapid ? 0.5 : 0.25, emergency: e.id, site, spread: this.rng.exp() });
  }
  tripSubstation(cause: string) {
    if (this.sub.tripped) return; this.sub = { on: false, tripped: true, repaired: false };
    this.pumps.forEach(p => { if (!p.local) p.on = false; }); this.hospital.power = false;
    this.emit('cascade', { from: cause, to: 'Millrace Substation', effect: 'East grid, pumps, hospital and radio tower lose mains power' });
    const s = facility('substation'); this.addEmergency('substation', s.x, s.z, [], 'Substation offline', { asset: 'substation' });
    this.pumps.forEach(p => { if (!p.on) { const f = facility(p.key); this.addEmergency('pump', f.x, f.z, [], `${f.name} stopped`, { asset: p.key }); } });
    const h = facility('hospital'); this.hospEm = this.addEmergency('hospital_fuel', h.x, h.z, this.hospitalPeople, 'Hospital on generator', { asset: 'hospital' });
    const w = facility('tower'); this.addEmergency('tower_fuel', w.x, w.z, [], 'Radio tower on battery', { asset: 'tower' });
    if (cause !== 'operator' && cause !== 'earthquake' && this.rng.chance(0.75)) this.ignite(0, 'substation');
  }
  restoreSubstation(agent?: string) {
    this.sub = { on: true, tripped: false, repaired: true }; this.hospital.power = true; this.tower.up = true;
    this.pumps.forEach(p => p.on = true); this.emit('restored', { asset: 'substation' }, agent);
    for (const e of this.emergencies) if (!e.resolved && ['substation', 'pump', 'hospital_fuel', 'tower_fuel'].includes(e.kind)) { e.people.forEach(p => this.save(p, e, agent)); this.resolve(e, agent); }
  }
  collapse(edge: number, why: string) {
    const r = this.roads[edge]; if (r.collapsed) return; r.collapsed = true; r.integrity = 0;
    const p = edgePoint(edge, 0.5), E = city.edges[edge];
    // Only bridges and the streets serving critical sites become repair jobs; other streets are simply lost.
    if (this.live || E.bridge || why === 'operator' || city.facilities.some(f => f.edge === edge)) this.addEmergency('road', p.x, p.z, [], `${E.name} collapsed`, { ref: edge, edge, t: 0.5 });
    this.emit('road_collapsed', { edge, name: E.name, why });
  }
  failLevee(i: number) {
    if (this.leveeFailed[i]) return; this.leveeFailed[i] = true; const z0 = i ? 95 : -215;
    for (let z = z0 - 28; z <= z0 + 28; z += 5) for (let d = 28; d < 110; d += 5) { const k = cellOf(riverX(z) + d, z); if (k >= 0) this.water.b[k] = Math.min(this.water.b[k], -z * 0.0035 - 2.4 - (d < 50 ? 0.9 : 0)); }
    this.emit('levee_failed', { z: z0, x: riverX(z0) + 40 });
  }
  step() {
    this.tick++; const t = this.t, dt = 1 / TPS;
    for (let i = 0; i < this.script.length; i++) if (t >= this.script[i].at) this.script.splice(i--, 1)[0].run();
    if (!this.breached && t >= this.breachT) { this.breached = true; this.emit('dam_breach', {}); }
    const lv = this.breachT + PARAMS.leveeFailAt - PARAMS.breachAt; if (t > lv + (this.cfg.seed % 5) * 6) this.failLevee(0);
    if (t > lv + 45 + (this.cfg.seed % 7) * 5) this.failLevee(1);
    for (const s of this.sched) if (s.at > 0 && t >= s.at) { s.at = -1; const b = city.buildings[s.b]; if (s.kind === 'fire') this.ignite(s.b); else { const n = this.rng.int(1, 2); this.addEmergency('medical', b.x, b.z, Array.from({ length: n }, () => this.person(true)), 'Medical emergency', { building: s.b }); } }
    if (this.tick % 5 === 0) this.stepWater(t);
    if (this.tick % TPS === 0) { this.stepSlow(); }
    if (!this.sub.on) {
      if (!this.tower.up) { /* dark */ } else { this.tower.battery -= dt; if (this.tower.battery <= 0) { this.tower.up = false; this.emit('cascade', { from: 'Tower battery empty', to: 'Radio network', effect: 'Messages are delayed and some are lost' }); } }
      const had = this.hospital.fuel; this.hospital.fuel = Math.max(0, had - dt);
      if (had > 0 && this.hospital.fuel === 0) this.emit('cascade', { from: 'Generator fuel empty', to: 'Hospital', effect: 'Critical patients lose life support' });
    }
  }
  private stepWater(t: number) {
    const P = PARAMS; let q = 260;
    if (this.breached) q += P.peakQ * Math.min(1, (t - this.breachT) / 30) * Math.exp(-Math.max(0, t - this.breachT - 70) / (this.live ? 60 : P.tau));
    // Once the wave has passed the streets drain by themselves, and much faster with the pumps running.
    if (this.live) this.water.drain = this.breached && this.surge <= 0 && t > this.breachT + 125 ? 0.006 + 0.008 * this.pumps.filter(p => p.on).length : 0;
    if (this.surge > 0) { q += 3200; this.surge -= 0.5; }
    this.water.step(0.5, q, 2.2e-6, this.pumps.map((p, i) => ({ cells: this.pumpCells[i], q: p.on ? P.pumpQ : 0 })));
  }
  /** Work that remains after the emergency: rebuild what fell, and keep the depot supplied from outside. */
  private recover() {
    for (const b of this.fallen) if (!this.emergencies.some(e => e.building === b && ((!e.resolved && (e.kind === 'rubble' || e.kind === 'rebuild')) || e.people.some(p => p.state === 'waiting'))) && !this.script.length) { const q = city.buildings[b]; this.addEmergency('rebuild', q.x, q.z, [], 'Building to rebuild', { building: b }); }
    if (++this.supply >= 18) { this.supply = 0; const s = this.stock; if (s.fuel < 8 || s.parts < 8) { s.fuel = Math.min(8, s.fuel + 1); s.parts = Math.min(8, s.parts + 2); this.emit('stock', { ...s }); } }
  }
  raise(b: number, agent?: string) { this.fallen = this.fallen.filter(q => q !== b); this.emit('restored', { asset: 'building', building: b }, agent); }
  /** How much of the city works, 0 to 100. Falls with every loss and returns to 100 when the last repair is done. */
  health(lost: number) {
    const f = this.fires.filter(q => q.intensity > 0).length, down = this.roads.filter(r => r.collapsed).length, wet = this.roads.filter(r => !r.collapsed && r.depth > 0.3).length;
    const loss = (this.sub.on ? 0 : 16) + this.pumps.filter(p => !p.on).length * 3 + (this.hospital.power ? 0 : this.hospital.fuel > 0 ? 5 : 12) + (this.tower.up ? 0 : 6) + Math.min(18, down * 3) + Math.min(20, wet * 0.35) + Math.min(20, this.fallen.length * 5) + Math.min(20, f * 4) + Math.min(12, lost * 3) + Math.min(10, this.emergencies.filter(e => !e.resolved && ['medical', 'handover', 'rubble', 'flood'].includes(e.kind)).length * 2);
    return Math.max(4, Math.round(100 - loss));
  }
  private stepSlow() {
    const w = this.water, rng = this.rng, t = this.t;
    city.edges.forEach((e, i) => {
      const r = this.roads[i]; let mx = 0, v = 0;
      if (e.bridge) { const m = edgePoint(i, 0.5), s = w.surface(m.x, m.z); mx = Math.max(0, s - roadH(i, 0.5) + 0.9); v = w.vel(m.x, m.z); const load = s - (-m.z * 0.0035) + 1.2; if (load > 0 && v > 2.5) r.integrity -= 0.0011 * load * (v - 2) * (1 + ((i * 7) % 5) / 5); }
      else { for (const u of [0.1, 0.3, 0.5, 0.7, 0.9]) { const p = edgePoint(i, u), d = w.depth(p.x, p.z); if (d > mx) mx = d; const s = w.vel(p.x, p.z) * d; if (s > v) v = s; } if (v > 3) r.integrity -= 0.0011 * (v - 3) * (1 + ((i * 13) % 7) / 3); }
      r.depth = mx; r.vel = v; if (r.integrity <= 0 && !r.collapsed) this.collapse(i, e.bridge ? 'scour' : 'erosion');
    });
    for (const g of this.groups) if (!g.done) { const b = city.buildings[g.b]; if (w.depth(b.x, b.z) > g.depth) { g.done = true; this.addEmergency('flood', b.x, b.z, g.people, 'People trapped by water', { building: g.b }); } }
    const s = facility('substation'); let sd = 0; for (const [a, b] of [[0, 0], [20, 0], [-20, 0], [0, 20], [0, -20]]) sd = Math.max(sd, w.depth(s.x + a, s.z + b));
    if (sd > PARAMS.substationTrip && this.sub.on && !this.sub.repaired) this.tripSubstation('Floodwater');
    if (this.live) this.recover();
    // Fire growth, spread and burn-out
    for (const f of [...this.fires]) {
      if (f.intensity <= 0) continue; if (this.live && t - (f.born ?? t) > 240) { f.intensity = Math.max(0, f.intensity - 0.012); continue; } // nothing left to burn
      f.intensity = Math.min(1, f.intensity + (f.rapid ? (f.fought && this.tick - f.fought < 15 ? 0.004 : 0.012) : 0.006));
      if (f.intensity > 0.6 && !f.site) {
        f.spread -= (this.live ? 0.0035 : 0.0065) * f.intensity;
        if (f.spread <= 0) { f.spread = rng.exp() + 0.4; const near = city.buildings.filter(b => b.id !== f.building && Math.hypot(b.x - f.x, b.z - f.z) < 42 && !this.fires.some(q => q.building === b.id)); if (near.length && this.fires.filter(q => q.intensity > 0).length < (this.live ? 7 : 14)) { this.emit('fire_spread', { from: f.building }); this.ignite(rng.pick(near).id, undefined, f.rapid ? 1 : undefined); } }
      }
    }
    // Hazard to people. Death happens when accumulated exposure passes a person's own threshold.
    for (const e of this.emergencies) {
      if (!e.people.length) continue; let rate = 0;
      if (e.kind === 'flood') { const d = w.depth(e.x, e.z); rate = d > 0.3 ? 1 / 1800 + Math.min(3, d) / 2400 : 1 / 5000; }
      else if (e.kind === 'medical') rate = 1 / 620; else if (e.kind === 'rubble') rate = 1 / 900; else if (e.kind === 'handover') rate = 1 / 1100;
      else if (e.kind === 'fire') { const f = this.fires.find(q => q.emergency === e.id); rate = f && f.intensity > 0 ? 0.0006 + f.intensity * 0.0042 : 1 / 2000; }
      else if (e.kind === 'hospital_fuel') rate = this.sub.on || this.hospital.fuel > 0 ? 0 : 1 / 480;
      if (!rate) continue;
      for (const p of e.people) if (p.state === 'waiting') { p.hp += (p.out ? 1 / 1100 : rate) * (p.injured && e.kind !== 'medical' && e.kind !== 'hospital_fuel' ? 1.9 : 1); if (p.hp >= p.limit) { p.state = 'dead'; this.emit('person_died', { id: e.id, kind: e.kind }); } }
      if (e.kind !== 'hospital_fuel' && !e.resolved && e.people.every(p => p.state === 'dead' || p.state === 'safe') && e.people.some(p => p.state === 'dead') && !e.people.some(p => p.state === 'safe') && e.kind !== 'fire') { e.resolved = this.tick; e.outcome = 'lost'; this.emit('emergency_lost', { id: e.id }); }
    }
  }
}
