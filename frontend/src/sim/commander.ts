/**
 * Commander role: turns reports into tasks, ranks them, runs Contract Net auctions, watches heartbeats and re-auctions work.
 * It is a separable "mind" so another agent can take it over when the commander goes silent.
 */
import { edgePoint, city } from './geo';
import { CAP, emBelief, type Agent, type EmBelief } from './agent';
import { PARAMS } from './world';
import type { Bid, Message, Role, Task, TaskKind } from './types';
import { TPS } from './types';

const KIND: Record<EmBelief['kind'], TaskKind> = { flood: 'rescue', medical: 'medical', handover: 'medical', fire: 'extinguish', substation: 'repair_substation', pump: 'power_pump', road: 'clear_road', hospital_fuel: 'refuel_hospital', tower_fuel: 'refuel_tower', rubble: 'dig', rebuild: 'rebuild', unit: 'recover_unit' };
/** Infrastructure dependency graph: which services fail when an asset fails. Weights are the share of critical service lost. */
export const INFRA: Record<string, { to: string; w: number }[]> = {
  substation: [{ to: 'pumpA', w: 0.2 }, { to: 'pumpB', w: 0.2 }, { to: 'hospital', w: 0.3 }, { to: 'tower', w: 0.15 }, { to: 'east homes', w: 0.15 }],
  pumpA: [{ to: 'basin drainage', w: 0.35 }, { to: 'east roads', w: 0.2 }], pumpB: [{ to: 'basin drainage', w: 0.35 }, { to: 'east roads', w: 0.2 }],
  hospital: [{ to: 'critical care', w: 0.6 }], tower: [{ to: 'coordination', w: 0.55 }],
};
export const cascadeOf = (asset: string, seen = new Set<string>()): number => { if (seen.has(asset)) return 0; seen.add(asset); let s = 0; for (const l of INFRA[asset] ?? []) s += l.w + 0.5 * l.w * cascadeOf(l.to, seen); return Math.min(1, s); };

export class CommanderMind {
  tasks: Task[] = []; trust = new Map<string, number>(); status = new Map<string, 'ok' | 'suspect' | 'failed'>(); fuelAt = { hospital: { v: PARAMS.hospitalFuel, tick: 0 }, tower: { v: PARAMS.towerBattery, tick: 0 } }; mainsOff = 0;
  private n = 0; private a = 0; private tok = 1000; private verifying = new Map<string, number>(); private lostFrom = new Map<string, string>(); private conflictOpen = new Set<string>(); private reported = new Set<string>(); private started: number; private busy = new Map<string, boolean>();
  constructor(public me: Agent, old?: CommanderMind) {
    this.started = me.w.tick;
    if (old) { // Rebuild the board from what this agent itself heard; unknown work will be reported again.
      this.n = old.n; this.a = old.a + 1; this.tok = old.tok + 1000; this.reported = old.reported; this.fuelAt = old.fuelAt; this.mainsOff = old.mainsOff; this.trust = new Map(old.trust);
      this.tasks = old.tasks.filter(t => me.knownTasks.has(t.id) || t.status === 'open' || t.status === 'auction'); this.tasks.forEach(t => { if (t.status === 'auction') { t.status = 'open'; t.bids = []; } });
      if (me.w.live) for (const t of this.tasks) if (!me.ems.has(t.emergency) && old.me.ems.has(t.emergency)) me.ems.set(t.emergency, { ...old.me.ems.get(t.emergency)! });
    }
  }
  get w() { return this.me.w; }
  private left(k: 'hospital' | 'tower') { const f = this.fuelAt[k]; return Math.max(0, f.v - (this.mainsOff ? (this.w.tick - Math.max(f.tick, this.mainsOff)) / TPS : 0)); }

  priority(t: Task, b: EmBelief) {
    const P = this.me.W.priority, age = (this.w.tick - t.created) / TPS;
    const lives = b.kind === 'hospital_fuel' ? 1 : Math.min(1, (b.people + 0.8 * b.injured) / 7) * (0.5 + 0.5 * b.confidence);
    const urgency = b.kind === 'hospital_fuel' ? 1 - Math.min(1, this.left('hospital') / 230) : b.kind === 'tower_fuel' ? 1 - Math.min(1, this.left('tower') / 200) : { flood: 0.65, medical: 0.8, handover: 0.6, fire: 0.85, rubble: 0.85, substation: 0.6, pump: 0.75, road: 0.2, unit: 0.7, rebuild: 0.05 }[b.kind as string] ?? 0.3;
    const cascade = b.kind === 'unit' ? 0.3 : b.asset && b.asset !== 'transfer' ? cascadeOf(b.asset) * (b.kind === 'fire' ? 0.9 : 1) : b.kind === 'road' ? (city.edges[b.ref!]?.bridge ? 0.4 : 0.12) : b.kind === 'fire' ? 0.25 : 0.05;
    t.terms = { lives: P.lives * lives, urgency: P.urgency * urgency, cascade: P.cascade * cascade, waiting: P.waiting * Math.min(1, age / 180), advice: t.boost, ...(t.slot ? { support: -0.12 - 0.05 * t.slot } : {}) };
    return Math.min(1.2, Object.values(t.terms).reduce((a, x) => a + x, 0));
  }
  handle(m: Message) {
    const c = m.content, me = this.me, w = this.w, t = c.taskId ? this.tasks.find(q => q.id === c.taskId) : undefined;
    if (m.topic === 'heartbeat') {
      if (this.status.get(m.sender) === 'failed') { this.status.set(m.sender, 'ok'); w.emit('agent_recovered', {}, m.sender); if (c.task) me.say({ performative: 'cancel', topic: 'task.status', to: [m.sender], content: { taskId: c.task, reason: 'lease expired while you were silent' } }); }
      else this.status.set(m.sender, 'ok');
      // A unit that just became free re-opens the work it could do, instead of waiting out a retry timer.
      if (this.busy.get(m.sender) && c.state === 'IDLE') for (const q of this.tasks) if (q.status === 'open' && CAP[q.kind][c.role as Role] && !(q.excluded[m.sender] > w.tick)) { q.retryAt = 0; q.attempts = Math.min(q.attempts, 3); }
      this.busy.set(m.sender, c.state !== 'IDLE');
      const h = c.task && this.tasks.find(q => q.id === c.task); if (h) { if (h.lease?.agent === m.sender && h.lease.token === c.token) h.lease.expires = w.tick + 300; else if (h.lease && h.lease.token !== c.token && h.status !== 'done') { w.emit('conflict', { task: h.id, with: m.sender, why: 'two units hold the same task' }, me.id); me.say({ performative: 'cancel', topic: 'task.status', to: [m.sender], content: { taskId: h.id, token: c.token, reason: `lease now held by ${h.lease.agent}` } }); w.emit('conflict_resolved', { task: h.id }, me.id); } }
      return;
    }
    if (c.emergency && ['inform', 'confirm'].includes(m.performative)) this.report(c.emergency, m, c.claimedBy);
    if (c.restored === 'substation') { this.mainsOff = 0; }
    if (c.closedAll) for (const q of this.tasks) if (c.closedAll.includes(q.emergency) && q.status !== 'done') this.close(q, 'mains power restored');
    if (c.hospitalFuel !== undefined) this.fuelAt.hospital = { v: c.hospitalFuel, tick: c.asOf }; if (c.towerFuel !== undefined) this.fuelAt.tower = { v: c.towerFuel, tick: c.asOf };
    if (m.performative === 'disconfirm' && c.closed) { const q = this.tasks.find(x => x.emergency === c.closed && x.status !== 'done'); if (q) this.close(q, 'report was out of date'); }
    if (c.taskDone) { const q = this.tasks.find(x => x.id === c.taskDone); if (q) { q.status = 'done'; q.done = w.tick; q.lease = undefined; const b = me.ems.get(q.emergency); if (b && c.closed) b.closed = true; if (b && c.patients) b.hold = true; if (b && q.kind === 'triage') b.hold = false; } return; }
    if (!t) return;
    switch (m.performative) {
      case 'propose': if (t.status === 'auction' && t.auction === m.conversationId && !t.bids.some(b => b.agent === m.sender)) t.bids.push({ agent: m.sender, msg: m.id, tick: w.tick, utility: c.utility, eta: c.etaSec, terms: c.terms, route: c.route ?? [], preempt: c.preempts }); break;
      case 'refuse': if (t.lease?.agent === m.sender && t.lease.token === c.token) { t.lease = undefined; t.status = 'open'; t.excluded[m.sender] = w.tick + 150; t.retryAt = w.tick + 5; this.conflictOpen.add(t.id); } else if (t.status === 'auction' && /route|recently|verified/.test(c.reason ?? '')) t.excluded[m.sender] = w.tick + 200; break;
      case 'agree': if (t.lease?.agent === m.sender) t.status = 'active'; break;
      case 'failure': if (t.lease?.agent === m.sender && t.lease.token === c.token) { t.lease = undefined; t.status = 'open'; t.attempts++; t.excluded[m.sender] = w.tick + (c.preempted ? 60 : 300); t.retryAt = w.tick + (c.preempted ? 5 : 80); this.lostFrom.set(t.id, m.sender); } break;
      case 'inform': if (c.arrived && c.promisedSec > 3) { const o = this.trust.get(m.sender) ?? 1; if (w.cfg.flags.learning) this.trust.set(m.sender, 0.7 * o + 0.3 * Math.min(1, c.promisedSec / Math.max(1, c.actualSec))); } break;
      case 'disconfirm': if (c.counter && t.lease && t.status !== 'done') {
        const cur = me.peers.get(t.lease.agent), fair = c.counter.etaSec < c.counter.remaining * 0.6 && cur?.state === 'TRAVELLING' && !(t.excluded[m.sender] > w.tick);
        w.emit('challenge', { task: t.id, against: t.lease.agent, claim: c.claim, evidence: `${c.counter.etaSec}s vs ${c.counter.remaining}s`, upheld: fair }, m.sender);
        if (fair) { const loser = t.lease.agent; me.decide('challenge upheld', `${m.sender} can arrive sooner than ${loser}`, [{ label: m.sender, score: 1 - c.counter.etaSec / 200, chosen: true }, { label: loser, score: 1 - c.counter.remaining / 200 }]); me.say({ performative: 'cancel', topic: 'task.status', to: [loser], conversationId: m.conversationId, content: { taskId: t.id, token: t.lease.token, reason: `${m.sender} proved a faster route` } }); this.award(t, { agent: m.sender, msg: m.id, tick: w.tick, utility: c.counter.utility, eta: c.counter.etaSec, terms: {}, route: c.counter.route }); }
        else me.say({ performative: 'reject-proposal', topic: 'task.auction', to: [m.sender], inReplyTo: m.id, conversationId: m.conversationId, content: { taskId: t.id, reason: 'current unit is already close' } });
      } break;
    }
  }
  private close(t: Task, why: string) { if (t.lease) this.me.say({ performative: 'cancel', topic: 'task.status', to: [t.lease.agent], content: { taskId: t.id, token: t.lease.token, reason: why } }); t.status = 'done'; t.done = this.w.tick; t.lease = undefined; if (['blaze', 'dig', 'triage'].includes(t.kind)) this.w.emit('support_stood_down', { task: t.id, kind: t.kind }); else this.w.emit('task_completed', { task: t.id, kind: t.kind, by: why }); }
  private report(b: EmBelief, m: Message, claimed?: string) {
    const w = this.w; if (!this.reported.has(b.id)) { this.reported.add(b.id); w.emit('emergency_reported', { id: b.id, by: m.sender, kind: b.kind }, this.me.id); if (b.kind === 'substation') { this.mainsOff = w.tick; this.fuelAt.hospital = { v: PARAMS.hospitalFuel, tick: w.tick }; this.fuelAt.tower = { v: PARAMS.towerBattery, tick: w.tick }; } }
    if (this.tasks.some(t => t.emergency === b.id && t.status !== 'done')) return; if (!w.live && b.kind === 'road' && !city.edges[b.ref!].bridge && this.tasks.filter(t => t.kind === 'clear_road' && t.status !== 'done').length > 3) return;
    if (this.me.ems.get(b.id)?.closed) return;
    if (b.rapid && (b.kind === 'fire' || b.kind === 'rubble')) { // major incident: ask for crews and ambulances together, each as its own auction
      const main: TaskKind = b.kind === 'fire' ? 'blaze' : 'dig'; for (let i = 0; i <= b.rapid; i++) this.create(b, main, i); if (!b.asset) for (let i = 0; i < b.rapid; i++) this.create(b, 'triage', i); return;
    }
    const t = this.create(b);
    if (claimed) { t.lease = { agent: claimed, token: ++this.tok, expires: w.tick + 500 }; t.status = 'active'; t.boostWhy = 'arranged directly between units'; this.me.say({ performative: 'inform', topic: 'task.status', to: [claimed], conversationId: m.conversationId, content: { taskId: t.id, leaseFor: b.id, lease: t.lease } }); }
  }
  private create(b: EmBelief, kind = KIND[b.kind], slot = 0) { const t: Task = { ...(slot ? { slot } : {}), id: `task-${String(++this.n).padStart(3, '0')}`, emergency: b.id, kind, status: 'open', priority: 0, terms: {}, created: this.w.tick, attempts: 0, retryAt: 0, bids: [], excluded: {}, boost: 0 }; this.tasks.push(t); t.priority = this.priority(t, b); this.w.emit('task_created', { task: t.id, kind: t.kind, em: b.id, priority: +t.priority.toFixed(2) }, this.me.id); return t; }
  private units(kind: TaskKind) { const out: string[] = []; for (const [id, p] of this.me.peers) if (CAP[kind][p.role] && this.status.get(id) !== 'failed') out.push(id); return out.sort(); }

  /** A unit is out: put its repair up for auction like any other job. */
  down(id: string) { const e = this.w.emergencies.find(q => q.kind === 'unit' && q.asset === id && !q.resolved); if (!e || !this.w.live) return; const b = emBelief(e, 0.95, this.w.tick); this.me.ems.set(e.id, b); this.report(b, { sender: this.me.id } as Message); }
  /** Give the whole board back when the commander returns, or hand it over with what the acting commander knows. */
  adopt(old: CommanderMind) { this.tasks = old.tasks; this.status = new Map(old.status); this.busy = old.busy; this.verifying = old.verifying; this.lostFrom = old.lostFrom; this.conflictOpen = old.conflictOpen; this.asked = old.asked; for (const [k, v] of old.me.ems) this.me.ems.set(k, { ...v }); for (const [k, v] of old.me.roads) this.me.roads.set(k, v); for (const [k, v] of old.me.peers) if (k !== this.me.id) { this.me.peers.set(k, v); this.me.heard.set(k, this.w.tick); } }
  private asked = new Map<Role, number>(); helpers = 0;
  /** More work than crews: ask the next city for the kind of crew that is short. */
  private mutualAid(open: Task[]) {
    const w = this.w, me = this.me, MAX: Partial<Record<Role, number>> = { fire: 2, ambulance: 2, engineer: 2, boat: 1, logistics: 1 };
    for (const role of ['fire', 'ambulance', 'engineer', 'boat', 'logistics'] as Role[]) {
      const waiting = open.filter(t => !t.lease && (CAP[t.kind][role] ?? 0) >= 0.9 && w.tick - t.created > 110), n = this.asked.get(role) ?? 0; if (!waiting.length || n >= MAX[role]!) continue;
      const crews = [...me.peers].filter(([id, p]) => p.role === role && this.status.get(id) !== 'failed'); if (crews.some(([, p]) => p.state === 'IDLE' || p.state === 'BIDDING') || (crews.length && waiting.length < 2 && w.tick - waiting[0].created < 300)) continue;
      const t = waiting.sort((a, b) => b.priority - a.priority)[0], b = me.ems.get(t.emergency)!, k = Math.min(MAX[role]! - n, waiting.length > 2 ? 2 : 1); this.asked.set(role, n + k);
      me.say({ performative: 'request', topic: 'resources', to: ['emergency-line'], content: { mutualAid: role, count: k, why: `${waiting.length} job${waiting.length > 1 ? 's' : ''} waiting and no ${role} crew free` } });
      me.decide('mutual aid', `${waiting.length} waiting, no ${role} crew free`, [{ label: `ask for ${k} ${role}`, score: t.priority, chosen: true }, { label: 'wait', score: t.priority * 0.5 }]); w.emit('mutual_aid', { role, count: k }, me.id); for (let i = 0; i < k; i++) w.aid.push({ at: w.tick + 60 + i * 35, role, edge: b.edge, t: b.t });
    }
  }
  /** Called when a backup crew has gone home, so it can be asked for again. */
  released(role: Role) { this.asked.set(role, Math.max(0, (this.asked.get(role) ?? 0) - 1)); }

  tick() {
    const me = this.me, w = this.w; if (w.tick % 5) return; this.health();
    const open = this.tasks.filter(t => t.status !== 'done' && t.status !== 'failed');
    for (const t of open) { const b = me.ems.get(t.emergency); if (!b) continue; if (b.closed && !(t.kind === 'triage' && (t.lease || b.hold))) { this.close(t, 'emergency already resolved'); continue; } t.priority = this.priority(t, b); if (t.lease && w.tick > t.lease.expires) { w.emit('lease_expired', { task: t.id, agent: t.lease.agent }, me.id); this.lostFrom.set(t.id, t.lease.agent); t.lease = undefined; t.status = 'open'; t.retryAt = 0; } }
    // Repeat supply runs while mains power is off.
    if (this.mainsOff) for (const [k, kind] of [['hospital', 'hospital_fuel'], ['tower', 'tower_fuel']] as const) { if (this.left(k) > 130) continue; const b = [...me.ems.values()].find(e => e.kind === kind && !e.closed); if (b && !this.tasks.some(t => t.emergency === b.id && t.status !== 'done')) this.create(b); }
    if (w.tick % 20 === 0) this.verify(open); if (w.live && w.tick % 25 === 0) this.mutualAid(open);
    const wait = open.filter(t => t.status === 'open' && t.retryAt <= w.tick && me.ems.has(t.emergency));
    // Audit the board: an open incident that nobody holds a task for goes back on it.
    if (w.live && w.tick % 50 === 0) for (const b of [...me.ems.values()]) if (!b.closed && !['hospital_fuel', 'tower_fuel'].includes(b.kind) && !this.tasks.some(t => t.emergency === b.id && t.status !== 'done')) { const e = w.emergencies.find(q => q.id === b.id); if (e?.resolved) b.closed = true; else this.report(b, { sender: me.id } as Message); }
    if (!w.cfg.flags.negotiation) return this.nearest(wait);
    for (const t of open) if (t.status === 'auction' && (w.tick >= t.deadline! || t.bids.length >= this.units(t.kind).length)) this.settle(t);
    wait.sort((a, b) => b.priority - a.priority); let live = open.filter(t => t.status === 'auction').length;
    for (const t of wait) { if (live >= 4) break; const to = this.units(t.kind).filter(u => !(t.excluded[u] > w.tick) && this.mayBid(u, t)); if (!to.length) { t.retryAt = w.tick + 15; continue; } this.auction(t, to); live++; }
  }
  /** Skip units that are visibly tied up, so auctions do not flood the channel with refusals. */
  private mayBid(u: string, t: Task) { const p = this.me.peers.get(u); if (!p || this.w.tick - p.tick > 200) return true; if (p.state === 'IDLE' || p.state === 'BIDDING') return true; if (p.state !== 'TRAVELLING' || !p.task) return false; const cur = this.tasks.find(q => q.id === p.task); return !!cur && t.priority > cur.priority + 0.14; }
  private auction(t: Task, to: string[]) {
    const b = this.me.ems.get(t.emergency)!, w = this.w; t.status = 'auction'; t.auction = `auction-${String(++this.a).padStart(4, '0')}`; t.bids = []; t.deadline = w.tick + (w.tower.up && !w.jam ? 14 : 40);
    w.emit('cfp', { task: t.id, to: to.length }, this.me.id); this.me.say({ performative: 'cfp', topic: 'task.auction', to, conversationId: t.auction, replyBy: t.deadline, content: { taskId: t.id, kind: t.kind, priority: +t.priority.toFixed(3), emergency: b, requires: Object.keys(CAP[t.kind]) } });
  }
  private settle(t: Task) {
    const w = this.w, me = this.me, b = me.ems.get(t.emergency)!;
    for (const x of t.bids) x.score = x.utility * (0.55 + 0.45 * (this.trust.get(x.agent) ?? 1)); const rank = [...t.bids].sort((p, q) => q.score! - p.score! || (p.agent < q.agent ? -1 : 1));
    let win: Bid | undefined, clash = false;
    for (const x of rank) {
      const role = me.peers.get(x.agent)?.role as Role; if (!CAP[t.kind][role]) { w.emit('guardrail', { rule: 'capability check', detail: `${x.agent} for ${t.id}` }, me.id); continue; }
      const shut = x.route.find(e => { const r = me.roads.get(e); return r && r.tick > x.tick - 100 && PARAMS.roadLimit[role] < 10 && (r.collapsed || r.depth > PARAMS.roadLimit[role]); });
      if (shut !== undefined) { w.emit('guardrail', { rule: 'invalid route', detail: `${x.agent} via ${city.edges[shut].name}` }, me.id); const r = me.roads.get(shut)!; me.say({ performative: 'disconfirm', topic: 'task.status', to: [x.agent], conversationId: t.auction, content: { claim: 'your route is open', observed: [{ edge: shut, depth: r.depth, collapsed: r.collapsed }], seenAt: r.tick } }); t.retryAt = w.tick + 8; continue; }
      const held = this.tasks.find(q => q !== t && q.lease?.agent === x.agent && q.status !== 'done' && q.id !== x.preempt); if (held) { clash = true; if (!this.conflictOpen.has(t.id)) { this.conflictOpen.add(t.id); w.emit('conflict', { task: t.id, with: held.id, why: `${x.agent} won two auctions` }, me.id); } continue; }
      win = x; break;
    }
    me.decide(`auction ${t.id}`, win ? `${win.agent} offers the best trusted utility for ${b.label.toLowerCase()}` : 'No valid bid', rank.map(x => ({ label: x.agent, score: x.score!, terms: x.terms, chosen: x === win })));
    if (!win) { t.status = 'open'; t.attempts++; t.retryAt = Math.max(t.retryAt, w.tick + Math.min(300, 30 + 25 * t.attempts)); if (t.attempts === 12) w.emit('guardrail', { rule: 'auction retry limit', detail: `${t.id} slowed down` }, me.id); return; }
    for (const x of rank) if (x !== win) me.say({ performative: 'reject-proposal', topic: 'task.auction', to: [x.agent], inReplyTo: x.msg, conversationId: t.auction, content: { taskId: t.id, reason: `${win.agent} scored ${win.score!.toFixed(2)} against ${x.score!.toFixed(2)}` } });
    this.award(t, win);
  }
  private award(t: Task, x: Bid) {
    const w = this.w, me = this.me, b = me.ems.get(t.emergency)!, role = me.peers.get(x.agent)!.role; const old = x.preempt && this.tasks.find(q => q.id === x.preempt && q.lease?.agent === x.agent); if (old) { old.lease = undefined; old.status = 'open'; old.retryAt = w.tick + 5; this.lostFrom.set(old.id, x.agent); }
    t.lease = { agent: x.agent, token: ++this.tok, expires: w.tick + 300 }; t.status = 'awarded';
    w.emit('award', { task: t.id, winner: x.agent, score: x.score, eta: x.eta, bids: t.bids.length }, me.id); if (this.conflictOpen.delete(t.id)) w.emit('conflict_resolved', { task: t.id, winner: x.agent }, me.id); this.moved(t, x.agent);
    me.say({ performative: 'accept-proposal', topic: 'task.auction', to: [x.agent], inReplyTo: x.msg, conversationId: t.auction, content: { taskId: t.id, kind: t.kind, emergency: b, priority: t.priority, etaSec: x.eta, lease: t.lease } });
    me.say({ performative: 'inform', topic: 'task.status', conversationId: t.auction, content: { award: { id: t.id, em: t.emergency, kind: t.kind, winner: x.agent, eta: x.eta, route: x.route, limit: PARAMS.roadLimit[role], priority: t.priority } } });
  }
  private moved(t: Task, to: string) { const f = this.lostFrom.get(t.id); if (f) { this.lostFrom.delete(t.id); if (f !== to || true) this.w.emit('task_reassigned', { task: t.id, from: f, to }, this.me.id); } }
  /** Baseline policy: first come, first served, nearest idle unit in a straight line, no bids. */
  private nearest(wait: Task[]) {
    const me = this.me, w = this.w, busy = new Set(this.tasks.filter(t => t.lease && t.status !== 'done').map(t => t.lease!.agent)); wait.sort((a, b) => a.created - b.created);
    for (const t of wait) {
      const b = me.ems.get(t.emergency)!, c = this.units(t.kind).filter(u => !busy.has(u) && !(t.excluded[u] > w.tick) && me.peers.get(u)?.state === 'IDLE').map(u => ({ u, d: Math.hypot(me.peers.get(u)!.x - b.x, me.peers.get(u)!.z - b.z) })).sort((p, q) => p.d - q.d); if (!c.length) continue;
      const u = c[0].u; busy.add(u); w.emit('cfp', { task: t.id, to: 1 }, me.id); t.lease = { agent: u, token: ++this.tok, expires: w.tick + 300 }; t.status = 'awarded'; w.emit('award', { task: t.id, winner: u, bids: 0 }, me.id); this.moved(t, u); this.conflictOpen.delete(t.id);
      me.decide(`dispatch ${t.id}`, 'Nearest idle unit', c.slice(0, 4).map((x, i) => ({ label: x.u, score: 1 - x.d / 1500, chosen: !i }))); me.say({ performative: 'request', topic: 'command', to: [u], content: { dispatch: { taskId: t.id, kind: t.kind, emergency: b, priority: t.priority, lease: t.lease } } });
    }
  }
  private verify(open: Task[]) {
    const me = this.me, w = this.w, drones = [...me.peers].filter(([id, p]) => p.role === 'drone' && this.status.get(id) !== 'failed'); if (!drones.length) return;
    const t = open.filter(t => t.status !== 'active').find(t => { const b = me.ems.get(t.emergency)!; return b.people > 0 && b.confidence < 0.7 && (this.verifying.get(b.id) ?? -9999) < w.tick - 500; }); if (!t) return;
    const b = me.ems.get(t.emergency)!; this.verifying.set(b.id, w.tick); const d = drones.sort((p, q) => Math.hypot(p[1].x - b.x, p[1].z - b.z) - Math.hypot(q[1].x - b.x, q[1].z - b.z))[0][0];
    me.say({ performative: 'request', topic: 'command', to: [d], content: { verify: { id: b.id, x: b.x, z: b.z, label: b.label }, why: `caller report is only ${Math.round(b.confidence * 100)}% certain` } });
  }
  private health() {
    const me = this.me, w = this.w, slow = !w.cfg.flags.perfectComms && (me.peers.size > 0) && (this.mainsOff && this.left('tower') <= 0 || w.jam) ? 70 : 0; if (w.tick - this.started < 60) return;
    for (const [id] of me.peers) {
      if (id === me.id) continue; if (w.traffic?.units.some(u => u.id === id && u.away)) { me.peers.delete(id); continue; } const quiet = w.tick - (me.heard.get(id) ?? 0), s = this.status.get(id) ?? 'ok';
      if (s === 'ok' && quiet > 62 + slow) { this.status.set(id, 'suspect'); w.emit('agent_suspect', { quiet: quiet / TPS }, id); me.say({ performative: 'query-if', topic: 'command', to: [id], content: { question: 'Are you still active?', silentFor: quiet / TPS } }); }
      else if (s === 'suspect' && quiet < 40) this.status.set(id, 'ok');
      else if (s === 'suspect' && quiet > 105 + slow * 1.6) {
        this.status.set(id, 'failed'); const real = !w.cfg || !(me.bus.eps.get(id)?.alive); w.emit('failure_declared', { agent: id, correct: real, quiet: quiet / TPS }, me.id);
        for (const t of this.tasks) if (t.lease?.agent === id && t.status !== 'done') { this.lostFrom.set(t.id, id); t.lease = undefined; t.status = 'open'; t.retryAt = 0; t.attempts = 0; w.emit('task_released', { task: t.id, from: id }, me.id); }
        me.say({ performative: 'inform', topic: 'command', content: { agentDown: id, note: 'its tasks return to auction' } }); if (real) this.down(id);
      }
    }
  }
}
