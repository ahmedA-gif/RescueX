/** Ties world, bus and agents together. Pure and deterministic: same config and commands give the same log. */
import { Agent, emBelief, SPEC } from './agent';
import { Bus } from './bus';
import { CommanderMind, cascadeOf } from './commander';
import { adj, facility, city, edgePoint } from './geo';
import { MetricsFold } from './metrics';
import { Rng } from './rng';
import type { Command, Message, Role, Scenario, SimConfig, Topic, Weights } from './types';
import { TPS, WEIGHTS } from './types';

import { World } from './world';

export const TEAMS: Record<number, [string, Role][]> = {
  6: [['commander', 'commander'], ['drone-1', 'drone'], ['boat-1', 'boat'], ['ambulance-1', 'ambulance'], ['fire-1', 'fire'], ['engineer-1', 'engineer']],
  10: [['commander', 'commander'], ['drone-1', 'drone'], ['drone-2', 'drone'], ['boat-1', 'boat'], ['boat-2', 'boat'], ['ambulance-1', 'ambulance'], ['ambulance-2', 'ambulance'], ['fire-1', 'fire'], ['engineer-1', 'engineer'], ['logistics-1', 'logistics']],
  12: [['commander', 'commander'], ['drone-1', 'drone'], ['drone-2', 'drone'], ['boat-1', 'boat'], ['boat-2', 'boat'], ['ambulance-1', 'ambulance'], ['ambulance-2', 'ambulance'], ['fire-1', 'fire'], ['engineer-1', 'engineer'], ['logistics-1', 'logistics'], ['boat-3', 'boat'], ['ambulance-3', 'ambulance']],
};
/** Ten agents again, but the mix and the starting stations suit the story. */
const CREWS: Partial<Record<Scenario, [string, Role, string?][]>> = (() => {
  const city: [string, Role, string?][] = [['commander', 'commander'], ['drone-1', 'drone'], ['fire-1', 'fire', 'depot'], ['fire-2', 'fire'], ['fire-3', 'fire', 'hospital'], ['ambulance-1', 'ambulance'], ['ambulance-2', 'ambulance', 'shelterE'], ['ambulance-3', 'ambulance'], ['engineer-1', 'engineer'], ['boat-1', 'boat']];
  return { inferno: city, quake: city, sandbox: city, blackout: [['commander', 'commander'], ['drone-1', 'drone'], ['fire-1', 'fire'], ['fire-2', 'fire', 'depot'], ['ambulance-1', 'ambulance'], ['ambulance-2', 'ambulance', 'shelterE'], ['engineer-1', 'engineer'], ['engineer-2', 'engineer'], ['logistics-1', 'logistics'], ['logistics-2', 'logistics']] };
})();
const SUBS: Record<Role, Topic[]> = {
  commander: ['hazard.flood', 'hazard.fire', 'civilians.found', 'roads.status', 'infra.power', 'task.status', 'resources', 'heartbeat', 'command'],
  drone: ['roads.status', 'civilians.found', 'hazard.fire', 'infra.power', 'task.status', 'heartbeat', 'command'], boat: ['roads.status', 'civilians.found', 'infra.power', 'task.status', 'heartbeat', 'command'],
  ambulance: ['roads.status', 'civilians.found', 'infra.power', 'task.status', 'heartbeat', 'command'], fire: ['roads.status', 'hazard.fire', 'infra.power', 'task.status', 'heartbeat', 'command'],
  engineer: ['roads.status', 'infra.power', 'hazard.fire', 'task.status', 'resources', 'heartbeat', 'command'], logistics: ['roads.status', 'infra.power', 'task.status', 'resources', 'heartbeat', 'command'],
};
export const LINE = 'emergency-line';
export const defaultConfig = (seed = 42): SimConfig => ({ seed, agents: 10, load: 'low', duration: 780, label: 'Dam breach', flags: { negotiation: true, challenge: true, learning: true, perfectComms: false } });

export class Sim {
  world: World; bus: Bus; agents: Agent[]; fold = new MetricsFold(); ended = false; private calls = new Map<string, number>(); private rng: Rng; private jamUntil = 0; private calm = 0;
  constructor(public cfg: SimConfig, public weights: Weights = WEIGHTS) {
    this.world = new World(cfg); this.bus = new Bus(this.world, cfg.flags.perfectComms); this.rng = new Rng(cfg.seed * 31337 + 3);
    this.world.emit('run_start', { ...cfg });
    this.agents = ((cfg.scenario && CREWS[cfg.scenario]) || TEAMS[cfg.agents]).map(([id, role, home]: [string, Role, string?], i) => new Agent(id, role, i, this.world, this.bus, weights, home));
    for (const a of this.agents) { this.bus.eps.set(a.id, a); SUBS[a.role].forEach(t => this.bus.subs.get(t)!.add(a.id)); this.world.emit('agent_online', { role: a.role, goal: SPEC[a.role].goal }, a.id); }
    if (this.world.traffic) this.line();
    const c = facility('command'); this.bus.eps.set(LINE, { id: LINE, x: c.x, z: c.z, alive: true, relay: false, inbox: [] });
    this.agents[0].mind = new CommanderMind(this.agents[0]);
    for (const a of this.agents) if (a.role !== 'commander') a.say({ performative: 'subscribe', topic: 'command', to: ['commander'], content: { topics: SUBS[a.role], role: a.role } });
  }
  /** Park every crew in its own slot outside its station. */
  private line() {
    const T = this.world.traffic!; T.units = this.agents; const put: Agent[] = []; let air = 0;
    for (const a of this.agents) {
      if (a.role === 'commander') continue; if (a.role === 'drone') { const f = facility('command'); a.x = f.x + 9 * air++; a.z = f.z - 6; continue; }
      const h = facility(a.home), len = city.edges[h.edge].len, side = put.filter(q => q.place.edge === h.edge).length % 2 ? -1 : 1, all = T.units; T.units = [...put, a]; const s = T.park(a, h.edge, h.t * len, 0, side, false) ?? h.t * len; T.units = all; a.dir = side; a.place = { edge: h.edge, t: s / len }; const p = edgePoint(h.edge, s / len); a.x = p.x; a.z = p.z; a.heading = a.along(h.edge, side); put.push(a);
    }
  }
  /** Backup crews drive in from the edge of the map, and leave the same way when the work is done. */
  private gate(near: { edge: number; t: number }) {
    const w = this.world, p = edgePoint(near.edge, near.t), used = new Set(this.agents.filter(a => !a.away && a.role !== 'drone').map(a => a.place.edge));
    return city.edges.filter(e => { const A = city.nodes[e.a], B = city.nodes[e.b]; return !e.bridge && (A.c === 0 && B.c === 1 || A.c === 10 && B.c === 11) && adj[e.a].length > 1 && !w.roads[e.id].collapsed && w.roads[e.id].depth < 0.2; }).map(e => { const q = edgePoint(e.id, 0.5); return { e, d: Math.hypot(q.x - p.x, q.z - p.z) + (used.has(e.id) ? 400 : 0) + (city.nodes[e.a].r % 11 ? 0 : 150) }; }).sort((a, b) => a.d - b.d)[0]?.e;
  }
  private arrive(role: Role, near: { edge: number; t: number }) {
    const w = this.world, E = this.gate(near), boss = this.agents.find(a => a.mind); if (!E || !boss) return false;
    let a = this.agents.find(q => q.away && q.role === role); const west = city.nodes[E.a].c === 0;
    if (!a) { let n = 1; while (this.agents.some(q => q.id === `${role}-${n}`)) n++; a = new Agent(`${role}-${n}`, role, this.agents.length, w, this.bus, this.weights); a.reserve = true; this.agents.push(a); this.bus.eps.set(a.id, a); w.emit('agent_online', { role, goal: SPEC[role].goal, backup: true }, a.id); }
    a.away = false; SUBS[role].forEach(t => this.bus.subs.get(t)!.add(a!.id)); a.place = { edge: E.id, t: west ? 0.16 : 0.84 }; a.dir = west ? 1 : -1; a.heading = a.along(E.id, a.dir); const p = edgePoint(E.id, a.place.t); a.x = p.x; a.z = p.z; a.lat = a.want = 2.75; a.legs = []; a.job = null; a.state = 'IDLE'; a.fuel = 1; a.boss = boss.id; a.thought = 'Arriving from the next city';
    // Handover briefing: what command knows about roads and incidents.
    for (const [k, v] of boss.roads) a.roads.set(k, v); for (const [k, v] of boss.ems) a.ems.set(k, { ...v }); a.heard.set(boss.id, w.tick); w.emit('backup_arrived', { role }, a.id);
    a.say({ performative: 'inform', topic: 'heartbeat', content: { x: a.x, z: a.z, state: a.state, fuel: 1, role } }); return true;
  }
  /** Repairs, backup crews and the moment the whole city works again. */
  private low = 100; private bad = 0; private rest = new Map<string, number>(); private city = 100;
  private recovery() {
    const w = this.world; const mind = this.agents.find(a => a.mind)?.mind;
    for (const id of w.fixed.splice(0)) this.revive(id);
    for (const a of this.agents) if (!a.alive && w.tick - a.downAt > 1300) { // nobody could reach it: the depot sends a replacement
      if (a.role !== 'drone' && a.role !== 'commander') { const h = facility(a.home), E = city.edges[h.edge]; a.place = { edge: h.edge, t: (w.traffic!.park(a, h.edge, h.t * E.len, 0, 1, false) ?? h.t * E.len) / E.len }; a.dir = 1; const p = edgePoint(a.place.edge, a.place.t); a.x = p.x; a.z = p.z; a.heading = a.along(h.edge, 1); } this.revive(a.id); a.thought = 'Replacement vehicle on duty'; }
    for (const r of [...w.aid]) if (w.tick >= r.at) { w.aid.splice(w.aid.indexOf(r), 1); if (!this.arrive(r.role, r)) mind?.released(r.role); }
    const open = mind?.tasks.some(t => t.status !== 'done' && !t.lease) ?? false;
    for (const a of this.agents) if (a.reserve && !a.away) {
      if (a.job || !a.alive || open || a.legs.length || w.aid.length) { this.rest.set(a.id, w.tick); continue; }
      if (w.tick - (this.rest.get(a.id) ?? w.tick) > 250 && a.state === 'IDLE') { a.away = true; a.state = 'IDLE'; for (const t of this.bus.subs.values()) t.delete(a.id); for (const q of this.agents) q.peers.delete(a.id); mind?.released(a.role); w.emit('backup_left', {}, a.id); }
    }
    this.city = w.health(this.agents.filter(a => !a.alive).length); if (this.city < 90 && !this.bad) this.bad = w.tick; if (this.bad) this.low = Math.min(this.low, this.city);
    if (this.bad && this.city === 100 && w.quiet) { w.emit('city_recovered', { secs: (w.tick - this.bad) / TPS, low: this.low }); this.bad = 0; this.low = 100; }
  }
  private revive(id: string) {
    const w = this.world, a = this.agents.find(q => q.id === id); if (!a || a.alive) return; const boss = this.agents.find(q => q.alive && q.mind); a.revive(boss?.id ?? a.boss); if (!w.live) return;
    boss?.mind?.status.set(id, 'ok'); if (boss) { boss.heard.set(id, w.tick); for (const [k, v] of boss.roads) if ((a.roads.get(k)?.tick ?? -1) < v.tick) a.roads.set(k, v); }
    if (a.role === 'commander' && boss && boss !== a) { // the acting commander hands the board back
      const old = boss.mind!; a.mind = new CommanderMind(a, old); a.mind.adopt(old); boss.mind = null; a.boss = a.id; for (const q of this.agents) { q.boss = a.id; q.heard.set(a.id, w.tick); } w.emit('commander_changed', { from: boss.id, to: a.id, back: true }, a.id); a.say({ performative: 'inform', topic: 'command', content: { actingCommander: a.id, reason: 'back in service, taking the board back' } });
    }
  }
  get tick() { return this.world.tick; }
  step() {
    if (this.ended) return; const w = this.world; w.step(); this.phone(); this.bus.pump(); this.bus.eps.get(LINE)!.inbox.length = 0;
    if (this.jamUntil && w.tick > this.jamUntil) { w.jam = false; this.jamUntil = 0; w.emit('restored', { asset: 'radio channel' }); }
    const f = this.cfg.failure; if (f && w.tick === f.tick) this.command({ type: 'disable', agent: f.agent });
    for (const a of this.agents) if (!a.away) a.tick(); if (w.live && w.tick % 10 === 0) this.recovery(); for (const a of this.agents) if (a.alive && a.mind) a.mind.tick();
    if (w.tick % 10 === 0) this.failover(); if (w.tick % 50 === 0) this.audit();
    // Stories end when the last person is safe; the sandbox and the experiments run on the clock.
    if (this.cfg.scenario && this.cfg.scenario !== 'sandbox') this.calm = w.t > 20 && (this.cfg.scenario !== 'dam' || w.water.drain > 0 && this.city === 100) && w.quiet && !this.agents.some(a => a.alive && !a.away && a.job) ? this.calm + 1 : 0;
    if (w.t >= this.cfg.duration || this.calm > 40) { this.ended = true; for (const e of w.emergencies) if (!e.resolved) w.emit('emergency_open_at_end', { id: e.id, kind: e.kind }); w.emit('run_end', { ticks: w.tick }); }
  }
  /** Public emergency line and grid telemetry. Both need the radio tower, so they go quiet when it does. */
  private phone() {
    const w = this.world; if (w.tick % 5) return;
    for (const e of w.emergencies) {
      if (e.resolved || e.kind === 'handover' || this.calls.get(e.id) === -1) continue; const infra = !e.people.length || e.kind === 'hospital_fuel'; if (e.kind === 'unit' || (e.kind === 'road' && !w.live)) continue;
      let at = this.calls.get(e.id); if (at === undefined) { at = w.tick + (e.rapid ? 16 : Math.floor(infra ? 20 : this.rng.range(80, 420))); this.calls.set(e.id, at); }
      if (w.tick < at) continue; if (!w.tower.up || w.jam) { this.calls.set(e.id, w.tick + 60); continue; } this.calls.set(e.id, w.live ? w.tick + 700 : -1); // people ring again if nobody comes
      const n = e.people.filter(p => p.state === 'waiting').length, guess = infra ? n : Math.max(1, n + this.rng.int(-2, 2));
      this.bus.send(LINE, { performative: 'inform', topic: e.kind === 'fire' ? 'hazard.fire' : infra ? 'infra.power' : 'civilians.found', content: { emergency: emBelief(e, infra ? 0.98 : 0.6, w.tick, guess), source: infra ? 'grid telemetry' : 'phone call' } });
    }
  }
  private failover() {
    const w = this.world, boss = this.agents.find(a => a.alive && a.mind); if (boss) return;
    for (const a of this.agents) {
      if (!a.alive || a.away) continue; const quiet = w.tick - (a.heard.get(a.boss) ?? 0); if (quiet < 110 + 6 * a.idx) continue;
      const old = this.agents.find(q => q.mind)!; a.mind = new CommanderMind(a, old.mind!); old.mind = null; a.boss = a.id; a.peers.delete(old.id); a.mind.down(old.id); w.emit('failure_declared', { agent: old.id, correct: !old.alive, quiet: quiet / TPS }, a.id); w.emit('commander_changed', { from: old.id, to: a.id }, a.id);
      a.say({ performative: 'inform', topic: 'command', content: { actingCommander: a.id, reason: `${old.id} silent for ${(quiet / TPS).toFixed(0)} s` } }); return;
    }
  }
  private audit() {
    const w = this.world, up = [w.sub.on, w.pumps[0].on, w.pumps[1].on, w.hospital.power || w.hospital.fuel > 0, w.tower.up].filter(Boolean).length;
    w.emit('audit', { up, total: 5, agents: this.agents.filter(a => !a.away).map(a => ({ id: a.id, state: a.state, acc: a.alive ? a.accuracy() : 0, dist: Math.round(a.dist) })).filter(a => a.state !== 'FAILED' || true) });
  }
  command(c: Command) {
    const w = this.world; w.emit('operator', { ...c });
    switch (c.type) {
      case 'collapse': w.collapse(c.edge, 'operator'); break; case 'ignite': w.ignite(c.building, undefined, city.buildings[c.building].h > 45 ? 2 : 1); break; case 'cutpower': w.tripSubstation('operator'); break;
      case 'jam': w.jam = c.on; this.jamUntil = c.on ? w.tick + 600 : 0; if (c.on) w.emit('cascade', { from: 'Interference', to: 'Radio network', effect: 'Messages are delayed and some are lost' }); break;
      case 'disable': this.agents.find(a => a.id === c.agent)?.disable('disabled by operator'); break; case 'revive': this.revive(c.agent); break;
      case 'surge': w.surge = 45; w.emit('surge', {}); break;
      case 'casualty': { const b = city.buildings[c.building]; w.addEmergency('medical', b.x, b.z, [w.person(true), w.person(true)], 'Injured in the street', { building: c.building, rapid: 1 }); break; }
      case 'demolish': w.demolish(c.building, 'operator', 1); break; case 'breach': if (!w.breached) w.breachT = w.t; break; case 'quake': w.quake(); break;
      case 'advise': { const m = this.agents.find(a => a.mind)?.mind, t = m?.tasks.find(q => q.id === c.task && q.status !== 'done'), ok = !!t && Math.abs(c.boost) <= 0.2 && !t.boost; if (ok) { t!.boost = c.boost; t!.boostWhy = c.why; } else w.emit('guardrail', { rule: 'advisor validation', detail: !t ? 'unknown or finished task' : 'boost outside limits or already set' }, 'commander'); w.emit('advice', { ...c, accepted: ok }); break; }
    }
  }
  metrics() { return this.fold.feed(this.world.log).metrics(); }
  agentMetrics() { return this.fold.feed(this.world.log).agents().filter(a => a.id !== LINE); }
  message(id: string): Message | undefined { return this.bus.all.find(m => m.id === id); }
  snapshot() {
    const w = this.world, mind = this.agents.find(a => a.mind)?.mind;
    return {
      tick: w.tick, t: w.t, ended: this.ended, breached: w.breached, levee: [...w.leveeFailed], fallen: [...w.fallen], speedy: this.cfg.scenario ?? 'dam', health: w.live ? this.city : 100, helpers: this.agents.filter(a => a.reserve && !a.away).length, jam: w.jam, stock: { ...w.stock }, power: { sub: w.sub.on, burning: w.fires.some(f => f.site && f.intensity > 0), pumps: w.pumps.map(p => p.on), hospital: w.hospital.power, hospitalFuel: w.hospital.fuel, tower: w.tower.up, towerBattery: w.tower.battery },
      agents: this.agents.filter(a => !a.away).map(a => ({ id: a.id, role: a.role, backup: a.reserve, x: a.x, z: a.z, lat: w.traffic ? (a.role === 'drone' || a.role === 'commander' ? 0 : a.lat) : a.role === 'drone' ? 0 : 2.6, heading: a.heading, speed: a.speed, state: a.state, alive: a.alive, fuel: a.fuel, aboard: a.aboard.length, thought: a.thought, task: a.job?.task, kind: a.job?.kind, em: a.job?.em, edge: a.place.edge, et: a.place.t, dir: a.dir, path: a.legs.slice(0, 40).map(l => { const p = edgePoint(l.edge, l.to); return [p.x, p.z, l.edge, l.to]; }), fly: a.flyTo ? [a.flyTo.x, a.flyTo.z] : null, acting: !!a.mind, cargo: { ...a.cargo }, trust: mind?.trust.get(a.id) ?? 1, health: mind?.status.get(a.id) ?? 'ok' })),
      fires: w.fires.filter(f => f.intensity > 0).map(f => ({ id: f.id, b: f.building, x: f.x, z: f.z, i: f.intensity, site: f.site })), roads: w.roads.map(r => (r.collapsed ? -1 : +r.depth.toFixed(2))),
      emergencies: w.emergencies.filter(e => !e.resolved || (e.rapid && e.people.some(p => p.state === 'waiting'))).map(e => ({ out: e.people.filter(p => p.state === 'waiting' && p.out).length, rapid: e.rapid, edge: e.edge, et: e.t, over: !!e.resolved, id: e.id, kind: e.kind, x: e.x, z: e.z, label: e.label, waiting: e.people.filter(p => p.state === 'waiting').length, injured: e.people.filter(p => p.state === 'waiting' && p.injured).length, building: e.building, age: (w.tick - e.occurred) / TPS, progress: e.progress ?? 0, known: !!mind?.me.ems.has(e.id), ref: e.ref, asset: e.asset })),
      tasks: (mind?.tasks ?? []).slice(-60).map(t => ({ id: t.id, kind: t.kind, em: t.emergency, status: t.status, priority: t.priority, terms: t.terms, agent: t.lease?.agent, attempts: t.attempts, boost: t.boost, boostWhy: t.boostWhy, slot: t.slot ?? 0, bids: t.bids.map(b => ({ agent: b.agent, utility: b.utility, eta: b.eta, score: b.score })), created: t.created, done: t.done })),
    };
  }
  /** What one agent currently believes, for the belief view. */
  mindOf(id: string) {
    const a = this.agents.find(q => q.id === id); if (!a) return null;
    return { id, role: a.role, goal: SPEC[a.role].goal, state: a.state, thought: a.thought, boss: a.boss, accuracy: a.alive ? a.accuracy() : 0, roads: [...a.roads].map(([e, b]) => ({ e, depth: b.depth, collapsed: b.collapsed, age: (this.tick - b.tick) / TPS, src: b.src })), ems: [...a.ems.values()].filter(e => !e.closed), peers: [...a.peers].map(([pid, p]) => ({ id: pid, x: p.x, z: p.z, state: p.state, age: (this.tick - p.tick) / TPS })), delay: [...a.delay], fails: [...a.fails].filter(([, t]) => t > this.tick).map(([k, t]) => ({ k, left: (t - this.tick) / TPS })), decisions: a.decisions.slice(-12), sent: a.hist.sent.slice(-20), got: a.hist.got.slice(-20) };
  }
}
export type Snapshot = ReturnType<Sim['snapshot']>;
export type MindView = NonNullable<ReturnType<Sim['mindOf']>>;
export { cascadeOf };
