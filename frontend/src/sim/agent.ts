/**
 * A field agent. Loop: sense -> update beliefs -> read inbox -> check guardrails -> generate and score options -> commit, bid or challenge -> act -> learn.
 * It only sees what is inside its sensor range or what a message told it.
 */
import { adj, city, edgePoint, facility, groundH, riverX } from './geo';
import { plan, type Leg, type Place, type Plan } from './nav';
import type { Bus, Draft, Endpoint } from './bus';
import { validate } from './bus';
import { PARAMS, type World } from './world';
import type { AgentState, Bid, Decision, Emergency, Message, Person, RoadBelief, Role, TaskKind, Weights } from './types';
import { TPS } from './types';
import type { CommanderMind } from './commander';
import { laneOf, type Car } from './traffic';

export const CAP: Record<TaskKind, Partial<Record<Role, number>>> = {
  rescue: { boat: 1, fire: 0.35 }, medical: { ambulance: 1 }, extinguish: { fire: 1 }, repair_substation: { engineer: 1 }, power_pump: { engineer: 1 },
  clear_road: { engineer: 0.9 }, refuel_hospital: { logistics: 1, engineer: 0.55 }, refuel_tower: { logistics: 1, engineer: 0.55 },
  // Joint responses. Boats carry a pump, so they can fight a fire that floodwater has cut off from the engines.
  blaze: { fire: 1, boat: 0.45 }, dig: { fire: 1, engineer: 0.7 }, triage: { ambulance: 1 },
  // Recovery: put the city and the other agents back together.
  rebuild: { engineer: 1, logistics: 0.6 }, recover_unit: { engineer: 1, logistics: 0.6 },
};
export const SPEC: Record<Role, { speed: number; range: number; sense: number; seats: number; goal: string; home: string }> = {
  commander: { speed: 0, range: 1e9, sense: 60, seats: 0, goal: 'Minimise expected deaths across the city', home: 'command' },
  drone: { speed: 23, range: 9500, sense: 175, seats: 0, goal: 'Reduce uncertainty: find people and check roads', home: 'command' },
  boat: { speed: 11, range: 9000, sense: 80, seats: 6, goal: 'Evacuate people from flooded buildings', home: 'firestation' },
  ambulance: { speed: 16, range: 16000, sense: 75, seats: 2, goal: 'Stabilise the injured and reach hospital', home: 'hospital' },
  fire: { speed: 14, range: 14000, sense: 85, seats: 3, goal: 'Contain fires and clear smoke victims', home: 'firestation' },
  engineer: { speed: 12, range: 14000, sense: 75, seats: 0, goal: 'Restore pumps, power and roads', home: 'depot' },
  logistics: { speed: 13, range: 14000, sense: 75, seats: 0, goal: 'Keep hospital and radio tower supplied', home: 'depot' },
};
export interface EmBelief { id: string; kind: Emergency['kind']; x: number; z: number; edge: number; t: number; people: number; injured: number; confidence: number; tick: number; closed: boolean; asset?: string; ref?: number; label: string; district: number; rapid?: number; hold?: boolean }
export interface PeerBelief { x: number; z: number; state: AgentState; task?: string; fuel: number; tick: number; role: Role; target?: [number, number] }
interface Job { task?: string; token: number; em?: string; kind: TaskKind | 'meet' | 'verify'; phase: string; promised: number; start: number; priority: number; arrived?: boolean; /** Tick the crew started work on scene. */ set?: number; wait?: number; place?: Place; boss: string; work?: number }
export const placeOf = (key: string): Place => { const f = facility(key); return { edge: f.edge, t: f.t }; };
export const emBelief = (e: Emergency, confidence: number, tick: number, people = e.people.filter(p => p.state === 'waiting').length): EmBelief => ({ id: e.id, kind: e.kind, x: e.x, z: e.z, edge: e.edge, t: e.t, people, injured: e.people.filter(p => p.injured && p.state === 'waiting').length, confidence, tick, closed: false, asset: e.asset, ref: e.ref, label: e.label, district: e.district, ...(e.rapid ? { rapid: e.rapid } : {}) });

export class Agent implements Endpoint, Car {
  x = 0; z = 0; heading = 0; speed = 0; alive = true; relay: boolean; inbox: Message[] = []; state: AgentState = 'IDLE';
  place: Place; legs: Leg[] = []; dest?: Place; fuel = 1; aboard: Person[] = []; from?: Emergency; cargo = { fuel: 0, parts: 2, water: 90 }; job: Job | null = null;
  roads = new Map<number, RoadBelief>(); ems = new Map<string, EmBelief>(); peers = new Map<string, PeerBelief>(); knownTasks = new Map<string, { id: string; em: string; kind: TaskKind; winner?: string; eta: number; tick: number; route: number[]; done?: boolean; priority: number }>();
  infra = { substation: true, hospitalFuel: PARAMS.hospitalFuel, tower: true }; boss = 'commander'; heard = new Map<string, number>(); delay = new Float32Array(6).fill(1); fails = new Map<string, number>();
  decision: Decision | null = null; decisions: Decision[] = []; thought = 'Standing by'; dist = 0; stuck = 0; flyTo: { x: number; z: number; why: string; em?: string; msg?: Message } | null = null; mind: CommanderMind | null = null; scanned = new Map<number, number>();
  /** Position on the road: which way it faces along the street, how far right of the centre line, and the kerb slot it is heading for. */
  dir = 1; lat = 2.75; want = 2.75; slot: Car['slot'] = null; hold = 0; /** Backup crew that has gone home. */ away = false; reserve = false; private turning = 0; private parkAt = -1; downAt = 0;
  challenged = new Set<string>(); private legStart = 0; private refuel = 0; hist: { sent: string[]; got: string[] } = { sent: [], got: [] }; asked = 0;
  constructor(public id: string, public role: Role, public idx: number, public w: World, public bus: Bus, public W: Weights, public home = SPEC[role].home) {
    this.relay = role === 'drone'; const h = placeOf(home); this.place = { edge: h.edge, t: Math.min(0.92, Math.max(0.08, h.t + ((idx % 3) - 1) * 0.12)) };
    const p = edgePoint(this.place.edge, this.place.t); this.x = p.x; this.z = p.z; if (role === 'commander' || role === 'drone') { const f = facility('command'); this.x = f.x + idx * 3; this.z = f.z; }
    if (role === 'logistics') this.cargo.fuel = 1;
  }
  get limit() { return PARAMS.roadLimit[this.role]; }
  get flags() { return this.w.cfg.flags; }
  say(d: Draft) { const m = this.bus.send(this.id, d); if (d.topic !== 'heartbeat') { this.hist.sent.push(m.id); if (this.hist.sent.length > 60) this.hist.sent.shift(); } return m; }
  decide(kind: string, why: string, options: Decision['options']) { this.decision = { tick: this.w.tick, kind, why, options }; this.decisions.push(this.decision); if (this.decisions.length > 30) this.decisions.shift(); this.w.emit('decision', { kind, why, options: options.slice(0, 5) }, this.id); }
  factor = (e: number) => { if (!this.flags.learning) return 1; const E = city.edges[e], N = city.nodes[E.a]; return this.delay[(N.x > riverX(N.z) ? 3 : 0) + Math.min(2, Math.floor(N.r / 4))]; };
  route(to: Place, from: Place = this.place): Plan | null { return plan(from, to, SPEC[this.role].speed, this.limit, this.roads, this.factor, this.flags.learning ? e => (this.fails.get(`road-${e}`) ?? 0) > this.w.tick : undefined, this.w.traffic && from === this.place ? this.turnCost() : undefined); }
  /** Going round the block beats turning in the road, above all when somebody is parked opposite. */
  private turnCost(): [number, number] { const L = this.legs[0], moving = L && this.speed > 1, k = moving ? 25 : this.w.traffic!.canTurn(this, -this.dir) ? 7 : 90; return this.dir > 0 ? [k, 0] : [0, k]; }

  /* ---------- perception ---------- */
  sense() {
    const w = this.w, R = SPEC[this.role].sense, news: any[] = [];
    city.edges.forEach((E, i) => {
      const m = edgePoint(i, 0.5); if (Math.hypot(m.x - this.x, m.z - this.z) > R && i !== this.place.edge) return;
      const t = w.roads[i], b = this.roads.get(i), blocked = t.collapsed || t.depth > 0.3;
      if ((!b && blocked) || (b && (b.blocked !== blocked || b.collapsed !== t.collapsed || Math.abs(b.depth - t.depth) > 0.45))) news.push({ edge: i, name: E.name, depth: +t.depth.toFixed(2), collapsed: t.collapsed });
      if (b || blocked) this.roads.set(i, { depth: t.depth, blocked, collapsed: t.collapsed, tick: w.tick, src: this.id });
    });
    if (news.length) this.say({ performative: 'inform', topic: 'roads.status', content: { observed: news, seenAt: w.tick } });
    for (const e of w.emergencies) {
      if (e.resolved || Math.hypot(e.x - this.x, e.z - this.z) > R) continue; const k = this.ems.get(e.id);
      if (!k || k.confidence < 0.9) {
        const b = emBelief(e, 0.97, w.tick); this.ems.set(e.id, b);
        this.say({ performative: k ? 'confirm' : 'inform', topic: e.kind === 'fire' ? 'hazard.fire' : e.people.length ? 'civilians.found' : e.kind === 'road' ? 'roads.status' : 'infra.power', content: { emergency: b } });
      }
    }
    if (this.role === 'drone') city.nodes.forEach(n => { if (Math.hypot(n.x - this.x, n.z - this.z) < R) this.scanned.set(n.id, w.tick); });
  }
  receive() {
    const box = this.inbox; this.inbox = [];
    for (const m of box) {
      if (m.topic !== 'heartbeat') { this.hist.got.push(m.id); if (this.hist.got.length > 60) this.hist.got.shift(); }
      const bad = validate(m);
      if (bad) { this.w.emit('guardrail', { rule: 'message schema', detail: `${m.id}: ${bad}` }, this.id); this.say({ performative: 'not-understood', topic: 'command', to: [m.sender], inReplyTo: m.id, conversationId: m.conversationId, content: { reason: bad, original: m.id } }); continue; }
      this.heard.set(m.sender, this.w.tick); this.handle(m); this.mind?.handle(m);
    }
  }
  private handle(m: Message) {
    const c = m.content, w = this.w;
    if (m.topic === 'heartbeat') { this.peers.set(m.sender, { ...(c as any), tick: m.tick }); if (c.acting) this.boss = m.sender; return; }
    if (c.observed) for (const o of c.observed) { const b = this.roads.get(o.edge); if (!b || b.tick < c.seenAt) this.roads.set(o.edge, { depth: o.depth, collapsed: o.collapsed, blocked: o.collapsed || o.depth > 0.3, tick: c.seenAt, src: m.sender }); }
    if (c.emergency) { const e = c.emergency as EmBelief, b = this.ems.get(e.id); if (!b || (e.confidence >= b.confidence && e.tick >= b.tick)) this.ems.set(e.id, { ...e, closed: b?.closed || e.closed }); }
    if (c.closed) { const b = this.ems.get(c.closed); if (b) b.closed = true; }
    if (c.restored) { if (c.restored === 'substation') { this.infra.substation = true; this.infra.tower = true; } for (const id of c.closedAll ?? []) { const b = this.ems.get(id); if (b) b.closed = true; } }
    if (c.hospitalFuel !== undefined) this.infra.hospitalFuel = c.hospitalFuel;
    if (c.award) { const a = c.award; this.knownTasks.set(a.id, { ...a, tick: m.tick }); this.checkAward(a, m); }
    if (c.taskDone) { const k = this.knownTasks.get(c.taskDone); if (k) k.done = true; }
    if (c.actingCommander) { this.boss = c.actingCommander; if (this.mind && c.actingCommander !== this.id) this.mind = null; }
    switch (m.performative) {
      case 'cfp': this.considerBid(m); break;
      case 'accept-proposal': this.accept(m); break;
      case 'request': this.onRequest(m); break;
      case 'cancel': if (this.job && this.job.task === c.taskId && (!c.token || c.token === this.job.token)) { this.thought = `Released ${c.taskId}: ${c.reason}`; this.drop(); } break;
      case 'query-if': this.say({ performative: 'confirm', topic: 'command', to: [m.sender], inReplyTo: m.id, conversationId: m.conversationId, content: { active: true, state: this.state } }); break;
      case 'query-ref': { const open = city.edges.filter(e => e.bridge).map(e => ({ edge: e.id, name: e.name, collapsed: this.roads.get(e.id)?.collapsed ?? false, depth: this.roads.get(e.id)?.depth ?? 0 })); this.say({ performative: 'inform', topic: 'roads.status', to: [m.sender], inReplyTo: m.id, conversationId: m.conversationId, content: { answer: 'bridge status', observed: open, seenAt: w.tick } }); break; }
      case 'disconfirm': if (this.job && c.taskId === this.job.task && c.evidence) this.replan(`${m.sender} reports ${c.evidence.name} is impassable`); break;
      case 'not-understood': { const o = this.bus.all.find(q => q.id === c.original); if (o && o.sender === this.id && !o.content.resent) this.say({ performative: o.performative, topic: o.topic, to: [m.sender], conversationId: o.conversationId, inReplyTo: o.inReplyTo, replyBy: o.replyBy, content: { ...o.content, resent: true } }); break; }
      case 'agree': if (c.meet && this.job) this.job.wait = 1; break;
      case 'inform': if (c.handover && this.job?.kind === 'meet') { this.job.em = c.handover; this.job.kind = 'medical'; this.job.task = c.taskId; this.job.phase = this.job.phase === 'waiting' ? 'treat' : 'go'; if (this.job.phase === 'treat') this.arrive(); } if (c.lease && this.job && c.lease.agent === this.id && this.job.em === c.leaseFor) { this.job.task = c.taskId; this.job.token = c.lease.token; } break;
    }
  }
  /* ---------- negotiation ---------- */
  private needs(kind: TaskKind) { return kind === 'refuel_hospital' || kind === 'refuel_tower' ? 'fuel' : ['repair_substation', 'power_pump', 'clear_road'].includes(kind) ? 'parts' : null; }
  target(b: EmBelief): Place { if (b.rapid && b.kind !== 'road') { // leave room at the kerb for the other crews
    const L = city.edges[b.edge].len, k = this.role === 'ambulance' ? 21 + (this.idx % 2) * 10 : [-5, 6, -16, -27][this.idx % 4]; return { edge: b.edge, t: Math.min(0.94, Math.max(0.06, b.t + k / L)) }; }
    if (b.kind !== 'road' || b.ref === undefined) return { edge: b.edge, t: b.t }; const E = city.edges[b.ref]; for (const n of [E.a, E.b]) for (const a of adj[n]) if (a.edge !== b.ref && !this.roads.get(a.edge)?.blocked) return { edge: a.edge, t: city.edges[a.edge].a === n ? 0.05 : 0.95 }; return { edge: b.edge, t: 0.05 }; }
  estimate(kind: TaskKind, b: EmBelief) {
    const need = this.needs(kind); let from = this.place, extra = 0, len = 0; const edges: number[] = [];
    if (need && this.cargo[need] < 1) { const d = placeOf('depot'), p = this.route(d); if (!p) return null; extra = p.cost + 8; from = d; edges.push(...p.edges); }
    const p = this.route(this.target(b), from); if (!p) return null; edges.push(...p.edges); for (const e of edges) len += city.edges[e].len; return { eta: extra + p.cost + 1, edges, len };
  }
  private considerBid(m: Message) {
    const c = m.content, b: EmBelief = c.emergency, kind = c.kind as TaskKind, cap = CAP[kind][this.role] ?? 0; if (!cap || !this.alive) return;
    const no = (reason: string) => { this.w.emit('refused', { task: c.taskId, reason }, this.id); this.say({ performative: 'refuse', topic: 'task.auction', to: [m.sender], inReplyTo: m.id, conversationId: m.conversationId, content: { taskId: c.taskId, reason } }); };
    if (this.role === 'fire' && kind === 'rescue' && b.confidence < 0.9) return no('needs verified water depth');
    const canSwitch = this.job && this.job.task && this.state === 'TRAVELLING' && !this.aboard.length && !this.job.arrived && c.priority > this.job.priority + 0.14;
    if (this.job && !canSwitch) return no(`committed to ${this.job.task ?? this.job.kind}`);
    if (this.flags.learning && (this.fails.get(b.id) ?? 0) > this.w.tick) return no('failed here recently, conditions unchanged');
    const est = this.estimate(kind, b); if (!est) return no('no passable route in my map');
    const left = this.fuel * SPEC[this.role].range - est.len - 900; if (left < 0) { this.w.emit('guardrail', { rule: 'fuel reserve', detail: c.taskId }, this.id); return no('would break fuel reserve'); }
    const depthRisk = est.edges.reduce((s, e) => Math.max(s, this.limit > 10 ? 0 : (this.roads.get(e)?.depth ?? 0) / this.limit), 0);
    const W = this.W.bid, seats = SPEC[this.role].seats, age = (this.w.tick - b.tick) / TPS;
    const terms = {
      survival: W.survival * Math.exp(-est.eta / 160) * (b.people ? Math.min(1, 0.5 + b.people / 8) : 0.85), capability: W.capability * cap, eta: W.eta * (1 - Math.min(1, est.eta / 180)),
      fuel: W.fuel * Math.min(1, left / SPEC[this.role].range), capacity: W.capacity * (seats && b.people ? Math.min(1, seats / b.people) : 1), confidence: W.confidence * b.confidence * Math.exp(-age / 400), risk: -0.12 * Math.min(1, depthRisk) - (canSwitch ? 0.06 : 0),
    };
    const utility = Object.values(terms).reduce((a, x) => a + x, 0);
    this.w.emit('bid', { task: c.taskId, utility: +utility.toFixed(3), eta: +est.eta.toFixed(1), terms }, this.id);
    this.offers = this.offers.filter(o => this.w.tick - o.tick < 150 && o.label !== c.taskId); this.offers.push({ tick: this.w.tick, label: c.taskId, score: utility, terms });
    this.decide(`bid ${utility.toFixed(2)} for ${c.taskId}`, `${b.label}, ${est.eta.toFixed(0)} s away${this.offers.length > 1 ? '. Compared with its other recent offers' : ''}`, [...this.offers].sort((p, q) => q.score - p.score).map(o => ({ label: o.label, score: o.score, terms: o.terms, chosen: o.label === c.taskId })));
    if (!this.job) this.state = 'BIDDING'; this.thought = `Bidding ${utility.toFixed(2)} for ${b.label.toLowerCase()}`;
    this.say({ performative: 'propose', topic: 'task.auction', to: [m.sender], inReplyTo: m.id, conversationId: m.conversationId, replyBy: m.replyBy, content: { taskId: c.taskId, utility: +utility.toFixed(3), etaSec: +est.eta.toFixed(1), fuelMargin: +(left / SPEC[this.role].range).toFixed(2), seatsFree: seats - this.aboard.length, confidence: +b.confidence.toFixed(2), terms, route: est.edges, preempts: canSwitch ? this.job!.task : undefined } });
  }
  private accept(m: Message) {
    const c = m.content, L = c.lease;
    const reply = (performative: 'agree' | 'refuse', content: any) => this.say({ performative, topic: 'task.status', to: [m.sender], inReplyTo: m.id, conversationId: m.conversationId, content: { taskId: c.taskId, token: L.token, ...content } });
    if (this.job && this.job.task !== c.taskId) {
      const free = this.state === 'TRAVELLING' && !this.aboard.length && !this.job.arrived && c.priority > this.job.priority + 0.1;
      if (!free) { this.w.emit('conflict', { task: c.taskId, with: this.job.task ?? this.job.kind, why: 'agent already committed' }, this.id); reply('refuse', { reason: `already committed to ${this.job.task ?? this.job.kind}` }); return; }
      this.w.emit('preempt', { from: this.job.task, to: c.taskId }, this.id); this.say({ performative: 'failure', topic: 'task.status', to: [this.boss], content: { taskId: this.job.task, token: this.job.token, reason: `switched to more urgent ${c.taskId}`, preempted: true } }); this.drop();
    }
    this.ems.set(c.emergency.id, c.emergency); const ok = this.begin(c.taskId, L.token, c.kind, c.emergency, c.etaSec, c.priority, m.sender);
    if (ok) reply('agree', { etaSec: c.etaSec }); else { this.fails.set(c.emergency.id, this.w.tick + 250); reply('refuse', { reason: 'no passable route in my map' }); }
  }
  private begin(task: string, token: number, kind: TaskKind, b: EmBelief, promised: number, priority: number, boss: string) {
    this.job = { task, token, em: b.id, kind, phase: 'go', promised, start: this.w.tick, priority, boss }; const need = this.needs(kind);
    if (need && this.cargo[need] < 1) { this.job.phase = 'restock'; if (this.go(placeOf('depot'))) { this.thought = `Collecting ${need} before ${b.label.toLowerCase()}`; return true; } this.job = null; return false; }
    if (!this.go(this.target(b))) { this.job = null; return false; } this.thought = `Heading to ${b.label.toLowerCase()}`; return true;
  }
  private onRequest(m: Message) {
    const c = m.content, r = (performative: 'agree' | 'refuse', content: any) => this.say({ performative, topic: 'command', to: [m.sender], inReplyTo: m.id, conversationId: m.conversationId, content });
    if (c.verify) { if (this.role !== 'drone' || this.fuel < 0.25 || this.flyTo?.em) return r('refuse', { reason: this.flyTo?.em ? 'already verifying another report' : 'battery reserve', verify: c.verify.id }); this.flyTo = { x: c.verify.x, z: c.verify.z, why: `Verify ${c.verify.label.toLowerCase()}`, em: c.verify.id, msg: m }; this.thought = this.flyTo.why; return r('agree', { verify: c.verify.id }); }
    if (c.meetAt) { if (this.role !== 'ambulance' || this.job || this.state === 'REFUELLING') return r('refuse', { reason: this.job ? `committed to ${this.job.task ?? this.job.kind}` : 'refuelling', meet: false }); const p = this.route(c.meetAt); if (!p) return r('refuse', { reason: 'no passable route to the landing point' }); this.job = { token: 0, kind: 'meet', phase: 'go', promised: p.cost, start: this.w.tick, priority: 0.55, place: c.meetAt, boss: m.sender }; this.go(c.meetAt); this.thought = `Meeting ${m.sender} at the water's edge`; return r('agree', { meet: true, etaSec: +p.cost.toFixed(1) }); }
    if (c.dispatch) { // direct dispatch, used by the nearest-unit baseline
      const d = c.dispatch; if (this.job) return this.say({ performative: 'refuse', topic: 'task.status', to: [m.sender], inReplyTo: m.id, conversationId: m.conversationId, content: { taskId: d.taskId, token: d.lease.token, reason: `committed to ${this.job.task}` } });
      this.ems.set(d.emergency.id, d.emergency); const est = this.estimate(d.kind, d.emergency), ok = est && this.begin(d.taskId, d.lease.token, d.kind, d.emergency, est.eta, d.priority, m.sender);
      this.say({ performative: ok ? 'agree' : 'refuse', topic: 'task.status', to: [m.sender], inReplyTo: m.id, conversationId: m.conversationId, content: { taskId: d.taskId, token: d.lease.token, reason: ok ? undefined : 'no passable route in my map' } });
    }
  }
  /** Drones and idle units test announced awards against what they know themselves. */
  private checkAward(a: any, m: Message) {
    if (!this.flags.challenge || a.winner === this.id || !a.route) return; const lim = a.limit ?? 0.3; if (lim > 10) return;
    for (const e of a.route) { const b = this.roads.get(e); if (b && b.src === this.id && (b.collapsed || b.depth > lim)) { this.w.emit('challenge', { task: a.id, against: a.winner, claim: 'route is open', evidence: city.edges[e].name, upheld: this.w.roads[e].collapsed || this.w.roads[e].depth > lim }, this.id); this.say({ performative: 'disconfirm', topic: 'task.status', to: [m.sender, a.winner], inReplyTo: m.id, conversationId: m.conversationId, content: { taskId: a.id, claim: 'the assigned route is open', evidence: { edge: e, name: city.edges[e].name, depth: +b.depth.toFixed(2), collapsed: b.collapsed, seenAt: b.tick }, observed: [{ edge: e, depth: b.depth, collapsed: b.collapsed }], seenAt: b.tick } }); return; } }
  }
  private counterOffer() {
    if (!this.flags.challenge || !this.flags.negotiation || this.job || this.state !== 'IDLE' || this.fuel < 0.35) return;
    for (const k of this.knownTasks.values()) {
      if (k.done || k.winner === this.id || !k.winner || this.challenged.has(k.id + k.winner) || !CAP[k.kind][this.role]) continue; const b = this.ems.get(k.em); if (!b || b.closed || this.peers.get(k.winner)?.state !== 'TRAVELLING') continue;
      const remain = k.eta - (this.w.tick - k.tick) / TPS; if (remain < 18) continue; const est = this.estimate(k.kind, b); if (!est || est.eta > remain * 0.55) continue;
      this.challenged.add(k.id + k.winner); this.thought = `I can reach ${k.id} faster than ${k.winner}`;
      this.say({ performative: 'disconfirm', topic: 'task.status', to: [this.boss], content: { taskId: k.id, claim: `${k.winner} is the best unit`, counter: { taskId: k.id, utility: 0.9, etaSec: +est.eta.toFixed(1), route: est.edges, remaining: +remain.toFixed(1) } } }); return;
    }
  }
  /* ---------- movement ---------- */
  go(to: Place): boolean { const p = this.route(to); if (!p) return false; this.legs = p.legs; this.dest = to; this.slot = null; this.state = this.aboard.length ? 'TRANSPORTING' : 'TRAVELLING'; this.legStart = this.w.tick; return true; }
  replan(why: string) {
    if (!this.dest || !this.legs.length) return; this.w.emit('replan', { why }, this.id); this.state = 'REPLANNING'; this.thought = `Replanning: ${why}`;
    const p = this.route(this.dest);
    if (p) { this.legs = p.legs; this.slot = null; this.state = this.aboard.length ? 'TRANSPORTING' : 'TRAVELLING'; this.legStart = this.w.tick; this.stuck = 0; return; }
    this.legs = []; if (this.w.tick - this.asked > 100) { this.asked = this.w.tick; const d = [...this.peers].find(([, p]) => p.role === 'drone' && p.state !== 'FAILED'); if (d) this.say({ performative: 'query-ref', topic: 'roads.status', to: [d[0]], content: { question: 'Which bridge is open?', from: [Math.round(this.x), Math.round(this.z)] } }); }
    if (this.aboard.length) { this.stuck = this.w.tick + 60; } else this.fail('no passable route left');
  }
  private blockedAhead(e: number) { const r = this.w.roads[e]; return this.limit > 10 ? r.collapsed && r.depth < 0.5 : r.collapsed || r.depth > this.limit; }
  private move() {
    if (this.stuck && this.w.tick >= this.stuck) { this.stuck = 0; if (this.dest && !this.legs.length) { const p = this.route(this.dest) ?? (this.role !== 'boat' ? null : this.route(placeOf('shelterE'))); if (p) this.legs = p.legs; else this.stuck = this.w.tick + 60; } }
    if (!this.legs.length) { this.speed *= 0.8; return; }
    if (this.w.traffic && !this.steer()) return;
    const L = this.legs[0], E = city.edges[L.edge], w = this.w; const local = w.water.depth(this.x, this.z);
    if (this.limit < 10 && local > 1.9 && !E.bridge) { this.w.emit('vehicle_lost', { depth: +local.toFixed(2) }, this.id); this.disable('swamped by floodwater'); return; }
    if (this.place.edge !== L.edge || Math.abs(this.place.t - L.from) < 1e-6) {
      if (this.blockedAhead(L.edge) && this.place.edge !== L.edge) { this.sense(); if (this.flags.learning) this.fails.set(`road-${L.edge}`, w.tick + 400); this.replan(`${E.name} is ${w.roads[L.edge].collapsed ? 'collapsed' : 'under ' + w.roads[L.edge].depth.toFixed(1) + ' m of water'}`); return; }
      if (w.traffic && this.place.edge !== L.edge) { this.dir = Math.sign(L.to - L.from) || 1; this.lat = this.want = w.traffic.enter(this, L.edge, L.from, this.dir); }
      this.legStart = w.tick; this.place = { edge: L.edge, t: L.from };
    }
    const S = SPEC[this.role]; let v = S.speed; if (this.role === 'boat') v = local > 0.35 ? 10 : S.speed; else v *= Math.max(0.28, 1 - 0.75 * Math.min(1, local / this.limit)); v *= 0.96; if (w.traffic) { v = w.traffic.allow(this, Math.min(v, this.speed + 0.9), w.tick); w.traffic.shift(this); if (v <= 0) { this.speed = 0; return; } }
    const dir = Math.sign(L.to - L.from), step = v / TPS / E.len, nt = this.place.t + dir * step; this.speed = v; this.fuel = Math.max(0.02, this.fuel - v / TPS / S.range); this.dist += v / TPS;
    const reach = dir > 0 ? nt >= L.to : nt <= L.to; this.place.t = reach ? L.to : nt; const p = edgePoint(L.edge, this.place.t); this.heading = w.traffic ? this.along(L.edge, dir) : Math.atan2(p.x - this.x, p.z - this.z) || this.heading; this.x = p.x; this.z = p.z;
    if (reach) {
      if (this.flags.learning && Math.abs(L.to - L.from) > 0.5) { const N = city.nodes[E.a], k = (N.x > riverX(N.z) ? 3 : 0) + Math.min(2, Math.floor(N.r / 4)), exp = E.len / S.speed, act = (w.tick - this.legStart) / TPS; this.delay[k] = Math.min(3, Math.max(1, this.delay[k] * 0.75 + 0.25 * act / exp)); }
      this.legs.shift(); if (!this.legs.length) this.onReached();
    }
  }
  along(edge: number, dir: number) { const E = city.edges[edge], A = city.nodes[E.a], B = city.nodes[E.b]; return Math.atan2((B.x - A.x) * dir, (B.z - A.z) * dir); }
  /** Turn round only when the other side is free, and pick a kerb slot once the destination street is reached. */
  private steer(): boolean {
    const T = this.w.traffic!, L = this.legs[0], same = this.place.edge === L.edge; let dir = Math.sign(L.to - L.from) || this.dir;
    if (this.turning > 0) { this.turning--; this.speed = 0; return false; }
    if (this.slot && this.parkAt === L.edge && this.w.tick % 5 === 0 && T.stolen(this)) this.slot = null;
    if (this.legs.length === 1 && (!this.slot || this.parkAt !== L.edge)) {
      const len = city.edges[L.edge].len, s = (same ? this.place.t : L.from) * len, goal = L.to * len; let c = T.park(this, L.edge, goal, s, dir);
      if (c === null) { c = T.park(this, L.edge, goal, s, -dir, false); if (c !== null) dir = -dir; }
      if (c === null) for (const n of [city.edges[L.edge].a, city.edges[L.edge].b]) for (const q of adj[n]) { // street full: use the next one
        if (c !== null || q.edge === L.edge || city.edges[q.edge].bridge || this.roads.get(q.edge)?.blocked) continue; const Q = city.edges[q.edge], out = Q.a === n ? 1 : -1, z = T.park(this, q.edge, out > 0 ? 20 : Q.len - 20, out > 0 ? 0 : Q.len, out); if (z === null) continue; const p = this.route({ edge: q.edge, t: z / Q.len }); if (p && p.legs.length > 1) { this.legs = p.legs; return true; }
      }
      if (c !== null) { L.from = s / len; L.to = c / len; this.slot = { edge: L.edge, s: c, dir }; this.parkAt = L.edge; if (Math.abs(c - s) < 0.7 && same) { this.legs = []; this.onReached(); return false; } dir = Math.sign(L.to - L.from) || dir; if (this.slot) this.slot.dir = dir; }
    }
    if (same && dir !== this.dir) { if (!T.canTurn(this, dir) && ++this.hold < 70) { this.speed = 0; return false; } this.hold = 0; this.dir = dir; this.lat = -this.lat; this.heading = this.along(L.edge, dir); this.turning = 9; this.speed = 0; return false; }
    this.dir = dir; return true;
  }
  /* ---------- acting ---------- */
  private em() { return this.w.emergencies.find(e => e.id === this.job?.em); }
  drop() { this.job = null; if (!this.aboard.length) { this.legs = []; this.dest = undefined; this.state = 'IDLE'; } else { this.job = { token: 0, kind: this.role === 'ambulance' ? 'medical' : 'rescue', phase: 'carry', promised: 0, start: this.w.tick, priority: 1, boss: this.boss }; } }
  fail(reason: string) {
    const j = this.job; this.w.emit('task_failed', { task: j?.task, reason, final: false }, this.id); if (j?.em && this.flags.learning) this.fails.set(j.em, this.w.tick + 350);
    if (j?.task) this.say({ performative: 'failure', topic: 'task.status', to: [this.boss], content: { taskId: j.task, token: j.token, reason } }); this.thought = `Failed: ${reason}`; this.drop();
  }
  private finish(extra: any = {}) {
    const j = this.job!, e = this.em(); this.w.emit('task_completed', { task: j.task, kind: j.kind, secs: (this.w.tick - j.start) / TPS }, this.id);
    if (j.task) this.say({ performative: 'inform', topic: 'task.status', content: { taskDone: j.task, token: j.token, closed: e?.resolved ? e.id : undefined, result: 'complete', ...extra } }); this.thought = 'Task complete'; this.job = null; this.legs = []; this.dest = undefined; this.state = 'IDLE';
  }
  private onReached() {
    if (this.refuel < 0) { this.refuel = this.w.tick + 100; this.state = 'REFUELLING'; return; } const j = this.job; if (!j) { this.state = 'IDLE'; return; }
    if (j.phase === 'restock') { const need = this.needs(j.kind as TaskKind)!; if (this.w.stock[need] <= 0) { this.w.emit('guardrail', { rule: 'resource limit', detail: `no ${need} left at depot` }, this.id); return this.fail(`depot has no ${need}`); } this.w.stock[need]--; this.cargo[need] = 1; this.w.emit('stock', { ...this.w.stock }, this.id); this.say({ performative: 'inform', topic: 'resources', content: { depot: { ...this.w.stock }, took: need } }); j.phase = 'go'; const b = this.ems.get(j.em!)!; if (!this.go(this.target(b))) this.fail('no passable route left'); return; }
    if (j.phase === 'refill') { this.cargo.water = 90; j.phase = 'go'; const b = this.ems.get(j.em!)!; if (!this.go(this.target(b))) this.fail('no passable route left'); return; }
    if (j.phase === 'carry') return this.unload();
    if (j.kind === 'meet') { j.phase = 'waiting'; j.work = this.w.tick; this.state = 'WORKING'; this.thought = 'Waiting for the boat to land'; return; }
    this.arrive();
  }
  private arrive() {
    const j = this.job!, e = this.em(); this.state = 'WORKING'; j.phase = 'work'; j.work = j.set = this.w.tick; if (!e) return this.fail('emergency not found');
    if (!j.arrived) { j.arrived = true; this.w.emit('unit_arrived', { id: e.id }, this.id); const actual = (this.w.tick - j.start) / TPS; if (j.promised > 0) { this.w.emit('eta_checked', { promised: j.promised, actual }, this.id); if (j.task) this.say({ performative: 'inform', topic: 'task.status', to: [this.boss], content: { taskId: j.task, arrived: true, promisedSec: +j.promised.toFixed(1), actualSec: +actual.toFixed(1) } }); } }
  }
  private work() {
    const j = this.job!, e = this.em(), w = this.w, dt = 1 / TPS; if (j.kind === 'meet') { if (w.tick - j.work! > 700) this.fail('boat did not arrive'); return; } if (!e) return this.fail('emergency not found');
    const waiting = e.people.filter(p => p.state === 'waiting'), el = (w.tick - j.work!) / TPS;
    if (e.resolved && !waiting.length && j.kind !== 'rescue' && !(j.kind === 'triage' && this.aboard.length)) { return this.finish(); }
    const inside = waiting.filter(p => !p.out);
    switch (j.kind) {
      // Joint fire and rescue work. Injured people are carried out and handed to the ambulance crew at the kerb.
      case 'blaze': case 'dig': {
        const f = w.fires.find(q => q.emergency === e.id), hot = !!f && f.intensity > 0; if (e.resolved || (!hot && !inside.length)) { w.resolve(e, this.id); return this.finish({ patients: e.people.filter(p => p.state === 'waiting' && p.out).length }); }
        if (hot && w.tick - j.set! > 35) { f.fought = w.tick; f.intensity = Math.max(0, f.intensity - (this.role === 'fire' ? 0.021 : 0.014) * dt); }
        if (inside.length) { if (el >= (j.kind === 'dig' ? 6 : 5)) { const p = inside.sort((a, b) => +b.injured - +a.injured)[0]; j.work = w.tick; w.emit('person_out', { id: e.id, injured: p.injured }, this.id); if (p.injured) p.out = true; else w.save(p, e, this.id); } }
        this.thought = w.tick - j.set! < 35 ? (j.kind === 'dig' ? 'Setting up lights and cutters' : 'Running out the hoses') : inside.length ? `${j.kind === 'dig' ? 'Digging for' : 'Bringing out'} ${inside.length} trapped` : `Fighting the fire, ${Math.round((f?.intensity ?? 0) * 100)}% left`; return;
      }
      case 'triage': {
        const out = waiting.filter(p => p.out), full = this.aboard.length >= SPEC.ambulance.seats;
        if (out.length && !full) { this.thought = `Treating ${out.length} at the kerb`; if (el >= 4) { const p = out[0]; p.state = 'aboard'; this.aboard.push(p); e.people = e.people.filter(q => q !== p); j.work = w.tick; } return; }
        if (this.aboard.length && (full || !inside.length || el > 14)) { this.from = e; j.phase = 'carry'; const to = this.care(); this.state = 'TRANSPORTING'; this.dest = to; if (!this.go(to)) { this.legs = []; this.stuck = w.tick + 40; this.dest = to; } this.thought = `Taking ${this.aboard.length} to ${this.careName}`; return; }
        if (!waiting.length && !this.aboard.length && (e.resolved || !inside.length && !w.fires.some(q => q.emergency === e.id && q.intensity > 0))) return this.finish();
        this.thought = 'Standing by for casualties'; return;
      }
      case 'rescue': case 'medical': {
        const seats = SPEC[this.role].seats; this.thought = `${j.kind === 'medical' ? 'Treating' : 'Boarding'} ${waiting.length} at ${e.label.toLowerCase()}`;
        if (waiting.length && this.aboard.length < seats) { if (el >= (j.kind === 'medical' ? 5 : 2.5)) { const p = waiting.sort((a, b) => +b.injured - +a.injured)[0]; p.state = 'aboard'; this.aboard.push(p); e.people = e.people.filter(q => q !== p); j.work = w.tick; } return; }
        if (!this.aboard.length) { w.resolve(e, this.id); return this.finish(); }
        this.from = e; j.phase = 'carry'; const to = j.kind === 'medical' ? this.care() : this.landing(); this.state = 'TRANSPORTING'; this.dest = to; if (!this.go(to)) { this.legs = []; this.stuck = w.tick + 40; this.dest = to; } if (j.kind === 'rescue') this.callAmbulance(to); this.thought = j.kind === 'medical' ? `Transporting to ${this.careName}` : 'Carrying people to dry ground'; return;
      }
      case 'extinguish': {
        const f = w.fires.find(q => q.emergency === e.id); if (waiting.length) { if (el >= 3) { const p = waiting[0]; j.work = w.tick; if (p.injured) { const h = w.addEmergency('handover', e.x, e.z, [p], 'Smoke casualty', { edge: e.edge, t: e.t }); p.state = 'waiting'; e.people = e.people.filter(q => q !== p); const b = emBelief(h, 1, w.tick); this.ems.set(h.id, b); this.say({ performative: 'inform', topic: 'civilians.found', content: { emergency: b } }); } else w.save(p, e, this.id); } this.thought = 'Clearing smoke victims'; return; }
        if (!f || f.intensity <= 0) { w.resolve(e, this.id); return this.finish(); } if (this.cargo.water <= 0) { j.phase = 'refill'; this.thought = 'Tank empty, refilling'; if (!this.go(placeOf('firestation'))) this.fail('cannot reach a refill point'); return; }
        this.cargo.water -= dt * 1.5; f.intensity -= 0.034 * dt * (1 + 0.2 * Math.min(1, w.water.depth(f.x, f.z))); this.thought = `Suppressing fire, ${Math.round(Math.max(0, f.intensity) * 100)}% intensity`; if (f.intensity <= 0) { f.intensity = 0; w.resolve(e, this.id); this.finish(); } return;
      }
      case 'repair_substation': {
        const s = facility('substation'), d = w.water.depth(s.x, s.z), burning = w.fires.some(f => f.site === 'substation' && f.intensity > 0);
        if (d > 0.95 || burning) { w.emit('guardrail', { rule: 'unsafe live repair', detail: burning ? 'substation is burning' : `water ${d.toFixed(2)} m deep` }, this.id); return this.fail(burning ? 'substation is still burning' : 'water too deep for a live repair'); }
        this.thought = `Repairing switchgear, ${Math.round(100 * el / 45)}%`; if (el >= 45) { this.cargo.parts--; const ids = w.emergencies.filter(q => !q.resolved && ['substation', 'pump', 'hospital_fuel', 'tower_fuel'].includes(q.kind)).map(q => q.id); w.restoreSubstation(this.id); this.say({ performative: 'inform', topic: 'infra.power', content: { restored: 'substation', closedAll: ids } }); this.finish(); } return;
      }
      case 'power_pump': { this.thought = `Wiring mobile generator, ${Math.round(100 * el / 22)}%`; if (el >= 22) { this.cargo.parts--; const p = w.pumps.find(q => q.key === e.asset)!; p.on = true; p.local = true; w.emit('restored', { asset: p.key }, this.id); w.resolve(e, this.id); this.finish(); } return; }
      case 'clear_road': { e.progress = Math.min(1, el / 35); this.thought = `Rebuilding ${city.edges[e.ref!].name}, ${Math.round(100 * el / 35)}%`; if (el >= 35) { this.cargo.parts--; const r = w.roads[e.ref!]; r.collapsed = false; r.integrity = 1.4; w.emit('restored', { asset: city.edges[e.ref!].name }, this.id); w.resolve(e, this.id); this.finish(); this.sense(); } return; }
      case 'rebuild': { e.progress = Math.min(1, (e.progress ?? 0) + dt / 20); this.thought = `Rebuilding on ${city.edges[e.edge].name}, ${Math.round(100 * e.progress)}%`; if (e.progress >= 1) { w.raise(e.building!, this.id); w.resolve(e, this.id); this.finish(); } return; }
      case 'recover_unit': { e.progress = Math.min(1, el / 10); this.thought = `Repairing ${e.asset}, ${Math.round(100 * e.progress)}%`; if (el >= 10) { w.fixed.push(e.asset!); w.resolve(e, this.id); this.finish(); } return; }
      case 'refuel_hospital': { this.thought = 'Fuelling hospital generators'; if (el >= 8) { this.cargo.fuel--; w.hospital.fuel += 300; w.emit('restored', { asset: 'hospital generator' }, this.id); this.infra.hospitalFuel = w.hospital.fuel; this.finish({ hospitalFuel: Math.round(w.hospital.fuel), asOf: w.tick }); } return; }
      case 'refuel_tower': { this.thought = 'Fuelling the radio tower'; if (el >= 8) { this.cargo.fuel--; w.tower.battery += 330; if (!w.tower.up) { w.tower.up = true; w.emit('restored', { asset: 'radio tower' }, this.id); } this.finish({ towerFuel: Math.round(w.tower.battery), asOf: w.tick }); } return; }
    }
  }
  private offers: { tick: number; label: string; score: number; terms: Record<string, number> }[] = [];
  careName = 'hospital';
  /** Hospital or the field clinic at Lowfield Shelter, whichever this agent believes it can reach sooner. */
  private care(): Place { const h = placeOf('hospital'), c = placeOf('shelterE'), a = this.route(h)?.cost ?? 1e9, b = (this.route(c)?.cost ?? 1e9) * 1.15; this.careName = b < a ? 'the field clinic' : 'hospital'; return b < a ? c : h; }
  /** Nearest place this agent believes is dry enough for an ambulance. */
  private landing(): Place { let best: Place = placeOf('shelterE'), bc = Infinity; for (const n of city.nodes) { if (Math.hypot(n.x - this.x, n.z - this.z) > 420 || groundH(n.x, n.z) < 0.4 && n.x > riverX(n.z)) continue; const a = adj[n.id][0]; if (adj[n.id].some(q => this.roads.get(q.edge)?.blocked)) continue; const p = this.route({ edge: a.edge, t: city.edges[a.edge].a === n.id ? 0.1 : 0.9 }); if (p && p.cost < bc) { bc = p.cost; best = { edge: a.edge, t: city.edges[a.edge].a === n.id ? 0.1 : 0.9 }; } } return best; }
  private callAmbulance(to: Place) {
    const inj = this.aboard.filter(p => p.injured).length; if (!inj) return; const p = edgePoint(to.edge, to.t);
    const c = [...this.peers].filter(([, q]) => q.role === 'ambulance' && q.state === 'IDLE').sort((a, b) => Math.hypot(a[1].x - p.x, a[1].z - p.z) - Math.hypot(b[1].x - p.x, b[1].z - p.z))[0];
    this.meet = c?.[0]; if (c) this.say({ performative: 'request', topic: 'command', to: [c[0]], content: { meetAt: to, patients: inj, why: 'Injured people aboard, meet me at the landing point' } });
  }
  private meet?: string;
  private unload() {
    const w = this.w, j = this.job!, e = this.from;
    if (this.role === 'ambulance') { this.aboard.forEach(p => { if (this.careName === 'hospital') w.hospital.admitted++; w.save(p, e!, this.id); }); }
    else {
      const inj = this.aboard.filter(p => p.injured && p.state === 'aboard'); this.aboard.filter(p => !p.injured).forEach(p => w.save(p, e!, this.id));
      if (inj.length) { inj.forEach(p => (p.state = 'waiting')); const h = w.addEmergency('handover', this.x, this.z, inj, 'Injured at landing point', { edge: this.place.edge, t: this.place.t }); const b = emBelief(h, 1, w.tick), agreed = j.wait === 1 ? this.meet : undefined; this.ems.set(h.id, b); this.say({ performative: 'inform', topic: 'civilians.found', content: { emergency: b, claimedBy: agreed } }); if (agreed) this.say({ performative: 'inform', topic: 'command', to: [agreed], content: { handover: h.id, emergency: b } }); }
    }
    this.aboard = []; j.wait = 0; if (!e || !j.task) { this.job = null; this.state = 'IDLE'; this.dest = undefined; return; }
    if (e.people.some(p => p.state === 'waiting')) { j.phase = 'go'; if (!this.go(this.target(this.ems.get(e.id) ?? emBelief(e, 0.9, w.tick)))) this.fail('cannot return to remaining people'); else this.thought = 'Going back for the others'; return; }
    if (j.kind !== 'triage') w.resolve(e, this.id); this.finish();
  }
  disable(why: string) {
    if (!this.alive) return; this.alive = false; this.state = 'FAILED'; this.legs = []; this.thought = why; this.w.emit('agent_failed', { why, task: this.job?.task }, this.id);
    if (this.aboard.length) { this.aboard.forEach(p => { if (p.state === 'aboard') p.state = 'waiting'; }); this.w.addEmergency(this.role === 'ambulance' ? 'handover' : 'flood', this.x, this.z, this.aboard, 'Passengers of a disabled unit', { edge: this.place.edge, t: this.place.t, asset: 'transfer' }); this.aboard = []; } this.job = null; this.slot = null; this.speed = 0; this.downAt = this.w.tick;
    if (this.w.live) { const k = this.lat, h = this.heading, air = this.role === 'drone' || this.role === 'commander'; this.w.addEmergency('unit', this.x - (air ? 0 : Math.cos(h) * k), this.z + (air ? 0 : Math.sin(h) * k), [], `${this.id} out of action`, { asset: this.id, ...(air ? {} : { edge: this.place.edge, t: this.place.t }) }); }
  }
  revive(boss?: string) { if (this.alive) return; this.alive = true; this.state = 'IDLE'; this.thought = 'Back online'; this.inbox = [];
    if (this.w.live) { this.legs = []; this.dest = undefined; this.stuck = 0; this.refuel = 0; this.fuel = Math.max(this.fuel, 0.8); this.flyTo = null; if (boss) this.boss = boss; this.heard.set(this.boss, this.w.tick); for (const e of this.w.emergencies) if (e.kind === 'unit' && e.asset === this.id) this.w.resolve(e); }
    this.w.emit('agent_revived', {}, this.id); }

  /* ---------- drones ---------- */
  private drone() {
    const w = this.w;
    if (this.refuel > 0) { this.state = 'REFUELLING'; this.speed = 0; if (w.tick >= this.refuel) { this.refuel = 0; this.fuel = 1; } else return; }
    if (!this.flyTo) {
      if (this.fuel < 0.2) { const f = facility('command'); this.flyTo = { x: f.x + this.idx * 4, z: f.z, why: 'Battery low, returning to base' }; }
      else {
        const opts = city.nodes.map(n => {
          const age = Math.min(1, (w.tick - (this.scanned.get(n.id) ?? -900)) / 900), risk = n.x > riverX(n.z) ? Math.max(0, 1 - Math.max(0, n.h + 3) / 9) : 0.12; let crowd = 0;
          for (const [id, p] of this.peers) if (id !== this.id && p.role === 'drone' && p.target && w.tick - p.tick < 80) crowd = Math.max(crowd, 1 - Math.hypot(p.target[0] - n.x, p.target[1] - n.z) / 330);
          const terms = { uncertainty: 0.45 * age, floodRisk: 0.35 * risk, travel: -0.2 * Math.min(1, Math.hypot(n.x - this.x, n.z - this.z) / 700), overlap: -0.3 * Math.max(0, crowd) }; return { n, terms, score: terms.uncertainty + terms.floodRisk + terms.travel + terms.overlap };
        }).sort((a, b) => b.score - a.score);
        const o = opts[0]; this.flyTo = { x: o.n.x, z: o.n.z, why: `Scan ${city.edges[adj[o.n.id][0].edge].name}` };
        this.decide('scan target', 'Highest expected information gain', opts.filter((_, i) => i < 1 || i % 12 === 0).slice(0, 4).map((q, i) => ({ label: city.edges[adj[q.n.id][0].edge].name, score: q.score, terms: q.terms, chosen: i === 0 })));
      }
    }
    const f = this.flyTo, d = Math.hypot(f.x - this.x, f.z - this.z), v = SPEC.drone.speed / TPS; this.thought = f.why; this.state = f.em ? 'TRAVELLING' : 'SCANNING';
    if (d <= v * 2) { this.speed = 0; if (f.why.startsWith('Battery')) this.refuel = w.tick + 120; else if (f.em) { this.sense(); const e = w.emergencies.find(q => q.id === f.em); if (e && f.msg) { const live = !e.resolved; this.say({ performative: live ? 'confirm' : 'disconfirm', topic: 'civilians.found', to: [f.msg.sender], inReplyTo: f.msg.id, conversationId: f.msg.conversationId, content: live ? { emergency: emBelief(e, 0.99, w.tick), verified: e.id } : { closed: e.id, claim: 'people are still waiting here' } }); } } this.flyTo = null; return; }
    this.heading = Math.atan2(f.x - this.x, f.z - this.z); this.x += (f.x - this.x) / d * v; this.z += (f.z - this.z) / d * v; this.speed = v * TPS; this.dist += v; this.fuel = Math.max(0.01, this.fuel - v / SPEC.drone.range);
  }
  /* ---------- main loop ---------- */
  tick() {
    if (!this.alive) { if (this.w.traffic && this.role !== 'drone' && this.role !== 'commander') { this.want = laneOf(this.place.edge); this.w.traffic.shift(this); } return; } const w = this.w, k = w.tick + this.idx * 2;
    if (k % 5 === 0 && this.role !== 'commander') this.sense();
    if (this.inbox.length) this.receive();
    if (k % 20 === 0) this.say({ performative: 'inform', topic: 'heartbeat', content: { x: +this.x.toFixed(1), z: +this.z.toFixed(1), state: this.state, task: this.job?.task, token: this.job?.token, fuel: +this.fuel.toFixed(2), role: this.role, target: this.flyTo ? [this.flyTo.x, this.flyTo.z] : undefined, acting: this.mind ? true : undefined } });
    if (this.role === 'drone') return this.drone(); if (this.role === 'commander') { this.state = 'WORKING'; return; }
    if (this.refuel > 0) { if (w.tick >= this.refuel) { this.refuel = 0; this.fuel = 1; this.cargo.water = 90; this.state = 'IDLE'; } else { this.speed = 0; return; } }
    if (w.live && this.aboard.length && !this.legs.length && !this.stuck && (!this.job || this.job.phase === 'carry')) { // people aboard always come first, even if the job was cancelled
      this.job ??= { token: 0, kind: this.role === 'ambulance' ? 'medical' : 'rescue', phase: 'carry', promised: 0, start: w.tick, priority: 1, boss: this.boss }; this.from ??= w.emergencies[0]; const to = this.role === 'ambulance' ? this.care() : this.landing(); this.thought = `Taking ${this.aboard.length} to safety`; if (!this.go(to)) { this.dest = to; this.stuck = w.tick + 40; }
    }
    if (w.traffic && !this.legs.length) { this.want = laneOf(this.place.edge); w.traffic.shift(this); }
    if (this.legs.length || this.stuck) this.move(); else { this.speed = 0; if (this.job && this.state === 'WORKING') this.work(); }
    if (!this.alive) return;
    if (this.state === 'BIDDING' && !this.job && k % 40 === 0) this.state = 'IDLE';
    if (!this.job && !this.legs.length && this.state === 'IDLE' && k % 20 === 0) {
      if (this.fuel < 0.35) { this.refuel = -1; if (!this.go(placeOf(this.home))) this.refuel = 0; else this.thought = 'Returning to refuel'; }
      else if (this.role === 'boat' && w.t > 40 && Math.hypot(this.x - 330, this.z + 130) > 260) { this.thought = 'Staging near the flood basin'; this.go({ edge: facility('firestation').edge, t: 0.3 + 0.2 * (this.idx % 3) }); this.state = 'IDLE'; }
      else if (this.role === 'logistics' && this.cargo.fuel < 1 && w.stock.fuel > 0) { const d = placeOf('depot'); if (Math.hypot(edgePoint(d.edge, d.t).x - this.x, edgePoint(d.edge, d.t).z - this.z) < 25) { w.stock.fuel--; this.cargo.fuel = 1; w.emit('stock', { ...w.stock }, this.id); } else { this.thought = 'Returning to reload'; this.go(d); this.state = 'IDLE'; } }
      else { this.counterOffer(); if (w.cfg.scenario && (w.cfg.scenario !== 'dam' || w.breached && w.water.drain > 0) && !this.job) { const h = placeOf(this.home), p = edgePoint(h.edge, h.t); if (Math.hypot(p.x - this.x, p.z - this.z) > 60) { this.go({ edge: h.edge, t: Math.min(0.92, Math.max(0.08, h.t + ((this.idx % 3) - 1) * 0.12)) }); this.state = 'IDLE'; this.thought = 'Heading back to station'; } else this.thought = 'Ready at station'; } }
    }
    if (this.refuel < 0 && !this.legs.length) { this.refuel = w.tick + 100; this.state = 'REFUELLING'; }
  }
  accuracy() { let ok = 0; const R = this.w.roads; for (let i = 0; i < R.length; i++) if ((this.roads.get(i)?.blocked ?? false) === (R[i].collapsed || R[i].depth > 0.3)) ok++; return ok / R.length; }
}
