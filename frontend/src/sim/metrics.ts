/** Every figure on the dashboard and in the report is derived here, from the event log alone. */
import type { AgentMetrics, Metrics, Role, SimEvent } from './types';
import { TPS } from './types';
const mean = (x: number[]) => x.length ? x.reduce((a, b) => a + b, 0) / x.length : 0;
const sd = (x: number[]) => { const m = mean(x); return x.length > 1 ? Math.sqrt(x.reduce((a, b) => a + (b - m) ** 2, 0) / (x.length - 1)) : 0; };

/** Incremental so the live dashboard and the headless runner share one implementation. */
export class MetricsFold {
  private i = 0; private n = 0;
  occ = new Map<string, any>(); created = 0; completed = 0; failed = 0; msgs = 0; coord = 0; lost = 0; perf: Record<string, number> = {};
  atRisk = 0; saved = 0; dead = 0; cfp = new Map<string, number>(); neg: number[] = []; conflicts = 0; resolved = 0; failAt = new Map<string, number>(); rec: number[] = []; rel = new Map<string, number>(); det = 0; falseA = 0;
  bel: number[] = []; svcUp = 0; svcAll = 0; guard: Record<string, number> = {}; chal = 0; upheld = 0; replans = 0; reass = 0; prod = 0; act = 0;
  ag = new Map<string, any>(); private finished = new Set<string>();
  agent(id: string, role: Role = 'drone') { let a = this.ag.get(id); if (!a) this.ag.set(id, a = { id, role, completed: 0, failed: 0, bids: 0, won: 0, refused: 0, sent: 0, received: 0, distance: 0, replans: 0, helped: 0, util: [], bel: [], eta: [], blocked: 0, idle: 0, travelling: 0, working: 0 }); return a; }
  feed(log: SimEvent[]) { for (; this.i < log.length; this.i++) this.one(log[this.i]); return this; }
  private one(e: SimEvent) {
    const d = e.data, a = e.agent ? this.agent(e.agent) : null; this.n = e.tick;
    switch (e.type) {
      case 'agent_online': a.role = d.role; break;
      case 'emergency_occurred': this.occ.set(d.id, { occ: e.tick, district: d.district, kind: d.kind }); break;
      case 'people_at_risk': this.atRisk += d.n; break;
      case 'emergency_reported': { const o = this.occ.get(d.id); if (o && o.rep === undefined) o.rep = e.tick; break; }
      case 'unit_arrived': { const o = this.occ.get(d.id); if (o && o.arr === undefined) o.arr = e.tick; break; }
      case 'task_created': this.created++; break;
      case 'task_completed': this.completed++; this.finished.add(d.task); if (a) a.completed++; break;
      // Support crews released because the incident is already over: neither done nor still open.
      case 'support_stood_down': if (!this.finished.has(d.task)) { this.created--; } break;
      case 'task_failed': if (a) a.failed++; if (d.final) this.failed++; break;
      case 'message': {
        this.msgs += 1; this.perf[d.performative] = (this.perf[d.performative] || 0) + 1; if (a) a.sent++;
        if (d.topic !== 'heartbeat') this.coord++; break;
      }
      case 'message_delivered': if (a) a.received++; break;
      case 'message_lost': this.lost++; break;
      case 'cfp': this.cfp.set(d.task, e.tick); break;
      case 'bid': a.bids++; a.util.push(d.utility); break;
      case 'refused': a.refused++; break;
      case 'award': { const s = this.cfp.get(d.task); if (s !== undefined) this.neg.push(e.tick - s); this.agent(d.winner).won++; break; }
      case 'eta_checked': a.eta.push(Math.abs(d.actual - d.promised) / Math.max(5, d.promised)); break;
      case 'person_saved': this.saved++; if (a) a.helped++; break;
      case 'person_died': this.dead++; break;
      case 'conflict': this.conflicts++; break;
      case 'conflict_resolved': this.resolved++; break;
      case 'agent_failed': this.failAt.set(e.agent!, e.tick); break;
      case 'failure_declared': if (d.correct) this.det++; else this.falseA++; break;
      case 'task_released': this.rel.set(d.task, this.failAt.get(d.from) ?? e.tick); break;
      // Recovery time covers only work freed by a failed agent, from the failure to the new award.
      case 'task_reassigned': { this.reass++; const f = this.rel.get(d.task); if (f !== undefined) { this.rec.push(e.tick - f); this.rel.delete(d.task); } break; }
      case 'guardrail': this.guard[d.rule] = (this.guard[d.rule] || 0) + 1; if (a) a.blocked++; break;
      case 'challenge': this.chal++; if (d.upheld) this.upheld++; break;
      case 'replan': this.replans++; a.replans++; break;
      case 'audit': {
        this.svcUp += d.up; this.svcAll += d.total;
        for (const r of d.agents) { const g = this.agent(r.id); g.bel.push(r.acc); this.bel.push(r.acc); g.distance = r.dist; if (r.state === 'FAILED') continue; this.act++; if (r.state === 'IDLE' || r.state === 'BIDDING') g.idle++; else { this.prod++; if (r.state === 'TRAVELLING' || r.state === 'REPLANNING') g.travelling++; else g.working++; } }
      }
    }
  }
  metrics(): Metrics {
    const em = [...this.occ.values()], resp = em.filter(o => o.arr !== undefined && o.rep !== undefined).map(o => ({ v: Math.max(0, o.arr - o.rep) / TPS, d: o.district }));
    const byD = [0, 1, 2, 3, 4, 5].map(k => resp.filter(r => r.d === k).map(r => r.v)).filter(x => x.length).map(mean);
    const gt = Object.values(this.guard).reduce((a, b) => a + b, 0);
    return {
      created: this.created, completed: this.completed, failed: this.failed, completionRate: this.created ? Math.min(100, 100 * this.completed / this.created) : 0,
      avgResponse: mean(resp.map(r => r.v)), responded: resp.length, unanswered: em.length - resp.length, detectionDelay: mean(em.filter(o => o.rep !== undefined).map(o => (o.rep - o.occ) / TPS)),
      messages: this.msgs, coordMessages: this.coord, lost: this.lost, byPerformative: { ...this.perf }, utilisation: this.act ? 100 * this.prod / this.act : 0,
      atRisk: this.atRisk, saved: this.saved, dead: this.dead, survival: this.atRisk ? 100 * (this.atRisk - this.dead) / this.atRisk : 100,
      negotiationTime: mean(this.neg) / TPS, conflicts: this.conflicts, conflictsResolved: this.resolved, conflictRate: this.conflicts ? 100 * Math.min(1, this.resolved / this.conflicts) : 100,
      recoveryTime: mean(this.rec) / TPS, failuresDetected: this.det, falseAlarms: this.falseA, detectionAccuracy: this.det + this.falseA ? 100 * this.det / (this.det + this.falseA) : 100,
      beliefAccuracy: this.bel.length ? 100 * mean(this.bel) : 100, containment: this.svcAll ? 100 * this.svcUp / this.svcAll : 100, overhead: this.completed ? this.coord / this.completed : 0,
      guardrails: { ...this.guard }, guardrailTotal: gt, challenges: this.chal, challengesUpheld: this.upheld, replans: this.replans, reassigned: this.reass, fairness: sd(byD),
    };
  }
  agents(): AgentMetrics[] {
    return [...this.ag.values()].map(a => {
      const t = Math.max(1, a.idle + a.travelling + a.working);
      return { id: a.id, role: a.role, completed: a.completed, failed: a.failed, bids: a.bids, won: a.won, refused: a.refused, sent: a.sent, received: a.received, distance: a.distance, replans: a.replans, helped: a.helped, blocked: a.blocked, utilisation: 100 * (a.travelling + a.working) / t, idle: 100 * a.idle / t, travelling: 100 * a.travelling / t, working: 100 * a.working / t, beliefAccuracy: 100 * mean(a.bel), avgUtility: mean(a.util), etaError: 100 * mean(a.eta) };
    });
  }
}
export const summarise = (xs: number[]) => { const m = mean(xs), s = sd(xs), t = [0, 12.71, 4.3, 3.18, 2.78, 2.57, 2.45, 2.36, 2.31, 2.26, 2.23][Math.min(10, xs.length - 1)] ?? 2; return { mean: m, sd: s, ci: xs.length > 1 ? t * s / Math.sqrt(xs.length) : 0, n: xs.length }; };
