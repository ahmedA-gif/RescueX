import { describe, expect, it } from 'vitest';
import { Sim, defaultConfig } from './sim';
import { validate } from './bus';
import { plan } from './nav';
import { city } from './geo';
import type { Command, SimConfig } from './types';
import { HALF, WIDE, onRoad } from './traffic';
import type { Agent } from './agent';

const run = (o: Partial<SimConfig> = {}, seed = 42, before?: (s: Sim) => void) => { const s = new Sim({ ...defaultConfig(seed), ...o }); before?.(s); while (!s.ended) { s.step(); } return s; };
const digest = (s: Sim) => JSON.stringify(s.world.log).length + ':' + JSON.stringify(s.metrics());

describe('determinism', () => { it('gives an identical log for the same seed', () => { expect(digest(run())).toBe(digest(run())); }); it('differs between seeds', () => { expect(digest(run({ duration: 300 }, 1))).not.toBe(digest(run({ duration: 300 }, 2))); }); });
describe('invariants', () => {
  it('never lets two agents hold a valid lease on one task, counts everyone once, keeps stock non-negative', () => {
    const s = new Sim({ ...defaultConfig(11), load: 'high' }); while (!s.ended) { s.step(); if (s.tick % 10) continue; expect(s.world.stock.fuel).toBeGreaterThanOrEqual(0); expect(s.world.stock.parts).toBeGreaterThanOrEqual(0); const mind = s.agents.find(a => a.mind)!.mind!; for (const t of mind.tasks) if (t.lease && t.status === 'active') expect(s.agents.filter(a => a.job?.task === t.id && a.job.token === t.lease!.token).length).toBeLessThanOrEqual(1); }
    const m = s.metrics(); expect(m.saved + m.dead).toBeLessThanOrEqual(m.atRisk); expect(m.completed).toBeLessThanOrEqual(m.created);
  });
  it('conserves flood water', () => { const s = run({ duration: 200 }); const w = s.world.water; let v = 0; for (const h of w.h) { expect(h).toBeGreaterThanOrEqual(0); v += h * 100; } expect(v).toBeGreaterThan(0); expect(v).toBeLessThan(w.volumeIn + 1.2e6); });
});
describe('cascade', () => { it('trips the substation from flooding, with no script', () => { const s = run({ duration: 300 }); const c = s.world.log.find(e => e.type === 'cascade'); expect(c?.data.from).toBe('Floodwater'); expect(s.world.pumps.some(p => !p.on || p.local)).toBe(true); }); });
describe('recovery', () => {
  it('detects a disabled agent and gives its work to someone else', () => { const s = new Sim(defaultConfig(42)); while (!s.agents.find(a => a.id === 'boat-1')!.job?.task) s.step(); s.command({ type: 'disable', agent: 'boat-1' }); while (!s.ended) s.step(); const L = s.world.log, f = L.find(e => e.type === 'failure_declared' && e.data.agent === 'boat-1')!; expect(f.data.correct).toBe(true); expect(L.some(e => e.type === 'task_released' && e.data.from === 'boat-1')).toBe(true); expect(L.some(e => e.type === 'task_reassigned' && e.data.from === 'boat-1' && e.data.to !== 'boat-1')).toBe(true); });
  it('elects a new commander and keeps completing tasks', () => { const s = run({ failure: { tick: 1500, agent: 'commander' } }); const c = s.world.log.find(e => e.type === 'commander_changed')!; expect(c).toBeTruthy(); expect(s.world.log.some(e => e.type === 'award' && e.tick > c.tick)).toBe(true); });
  it('does not leave a task stuck when any single agent is lost', () => { for (const a of ['drone-1', 'ambulance-1', 'fire-1', 'engineer-1', 'logistics-1']) { const s = run({ failure: { tick: 2000, agent: a } }); const mind = s.agents.find(q => q.mind)!.mind!; expect(mind.tasks.filter(t => t.lease?.agent === a && t.status !== 'done')).toHaveLength(0); } });
});
describe('guardrails', () => {
  it('rejects malformed messages', () => { expect(validate({ performative: 'propose', topic: 'task.auction', sender: 'a', receiver: ['b'], ontology: 'resqx-disaster-v1', content: { taskId: 't' } })).toMatch(/propose needs/); expect(validate({ performative: 'inform', topic: 'command', sender: 'a', receiver: ['b'], ontology: 'garbled', content: {} })).toBe('unknown ontology'); });
  it('limits advisor influence', () => { const s = new Sim(defaultConfig()); for (let i = 0; i < 1500; i++) s.step(); const t = s.agents[0].mind!.tasks.find(q => q.status !== 'done')!; s.command({ type: 'advise', task: t.id, boost: 0.9, why: 'x' }); expect(t.boost).toBe(0); s.command({ type: 'advise', task: t.id, boost: 0.1, why: 'x' }); expect(t.boost).toBe(0.1); s.command({ type: 'advise', task: t.id, boost: 0.1, why: 'x' }); expect(s.world.log.filter(e => e.type === 'advice' && !e.data.accepted)).toHaveLength(2); });
});
describe('extreme conditions', () => {
  it('sends nothing twice or late with perfect communication', () => { const m = run({ flags: { ...defaultConfig().flags, perfectComms: true } }).metrics(); expect(m.lost).toBe(0); });
  it('survives constant jamming', () => { const s = new Sim({ ...defaultConfig(3), duration: 400 }); s.world.jam = true; while (!s.ended) s.step(); expect(s.metrics().lost).toBeGreaterThan(20); });
  it('more agents do not lower survival on average', () => { const f = (n: 6 | 12) => [1, 2, 3].reduce((a, x) => a + run({ agents: n }, x).metrics().survival, 0); expect(f(12)).toBeGreaterThan(f(6)); });
});
describe('navigation', () => { it('avoids roads believed closed and returns null when cut off', () => { const from = { edge: 0, t: 0.5 }, to = { edge: 120, t: 0.5 }, free = plan(from, to, 15, 0.3, new Map(), () => 1)!; const shut = free.edges[Math.floor(free.edges.length / 2)]; const b = new Map([[shut, { depth: 2, blocked: true, collapsed: false, tick: 0, src: 'x' }]]); const alt = plan(from, to, 15, 0.3, b, () => 1)!; expect(alt.edges).not.toContain(shut); expect(alt.cost).toBeGreaterThanOrEqual(free.cost); const all = new Map(city.edges.map(e => [e.id, { depth: 2, blocked: true, collapsed: true, tick: 0, src: 'x' }])); expect(plan(from, to, 15, 0.3, all, () => 1)).toBeNull(); }); });

describe('stories', () => {
  const stories = ['inferno', 'quake', 'blackout'] as const;
  it('end by themselves with every person accounted for', () => { for (const scenario of stories) for (const seed of [42, 7]) { const s = run({ scenario, duration: 420 }, seed), m = s.metrics(); expect(s.world.t).toBeLessThan(419); expect(m.saved + m.dead).toBe(m.atRisk); expect(s.agents.every(a => !a.aboard.length)).toBe(true); expect(m.completed).toBeLessThanOrEqual(m.created + 3); } }, 30000);
  it('replays identically', () => { expect(digest(run({ scenario: 'quake', duration: 420 }))).toBe(digest(run({ scenario: 'quake', duration: 420 }))); }, 20000);
  it('answers a fire the operator starts with several crews and an ambulance', () => {
    const s = new Sim({ ...defaultConfig(42), scenario: 'sandbox', duration: 240 }); for (let i = 0; i < 50; i++) s.step(); expect(s.agents.filter(a => a.role === 'fire' || a.role === 'ambulance').every(a => a.state === 'IDLE')).toBe(true);
    s.command({ type: 'ignite', building: 360 }); const t0 = s.tick; while (!s.ended) s.step(); const L = s.world.log.filter(e => e.tick >= t0), rep = L.find(e => e.type === 'emergency_reported')!; expect(rep.tick - t0).toBeLessThan(40);
    const on = new Set(L.filter(e => e.type === 'unit_arrived').map(e => e.agent!.split('-')[0])), engines = new Set(L.filter(e => e.type === 'award' && String(e.data.winner).startsWith('fire')).map(e => e.data.winner)); expect(on.has('fire') && on.has('ambulance')).toBe(true); expect(engines.size).toBeGreaterThanOrEqual(2); expect(L.some(e => e.type === 'emergency_resolved')).toBe(true);
  });
  it('sends rescue crews to a building the operator brings down, and moves people already inside it', () => { const s = new Sim({ ...defaultConfig(5), scenario: 'sandbox', duration: 260 }); s.command({ type: 'ignite', building: 360 }); for (let i = 0; i < 40; i++) s.step(); s.command({ type: 'demolish', building: 360 }); while (!s.ended) s.step(); const m = s.metrics(); expect(s.world.log.some(e => e.type === 'building_collapsed' && e.data.building === 360)).toBe(true); expect(m.saved + m.dead).toBe(m.atRisk); expect(s.world.log.some(e => e.type === 'award' && s.world.log.some(q => q.type === 'task_created' && q.data.task === e.data.task && q.data.kind === 'dig'))).toBe(true); });
  it('leaves the city dry unless the dam is broken', () => { const s = run({ scenario: 'sandbox', duration: 60 }); expect(s.world.breached).toBe(false); const d = new Sim({ ...defaultConfig(1), scenario: 'sandbox', duration: 200 }); d.command({ type: 'breach' }); while (!d.ended) d.step(); expect(d.world.breached).toBe(true); expect(Math.max(...d.world.roads.map(r => r.depth))).toBeGreaterThan(0.5); });
});

/** Do the outlines of two vehicles touch? */
const shape = (a: Agent) => { const c = Math.cos(a.heading), n = Math.sin(a.heading); return { x: a.x - c * a.lat, z: a.z + n * a.lat, f: [n, c], r: [c, -n], l: HALF[a.role], w: WIDE[a.role] }; };
const touch = (p: Agent, q: Agent) => { const A = shape(p), B = shape(q), dx = B.x - A.x, dz = B.z - A.z; if (dx * dx + dz * dz > 120) return false; for (const ax of [A.f, A.r, B.f, B.r]) { const e = (o: typeof A) => o.l * Math.abs(o.f[0] * ax[0] + o.f[1] * ax[1]) + o.w * Math.abs(o.r[0] * ax[0] + o.r[1] * ax[1]); if (Math.abs(dx * ax[0] + dz * ax[1]) > e(A) + e(B) - 0.05) return false; } return true; };
describe('recovery of the whole city', () => {
  const bridge = city.edges.find(e => e.bridge)!.id;
  const all: [number, Command][] = [[5, { type: 'quake' }], [15, { type: 'cutpower' }], [25, { type: 'breach' }], [35, { type: 'ignite', building: 200 }], [40, { type: 'collapse', edge: bridge }], [45, { type: 'casualty', building: 300 }], [60, { type: 'disable', agent: 'fire-1' }], [70, { type: 'disable', agent: 'engineer-1' }]];
  const play = (o: Partial<SimConfig>, cmds: [number, Command][] = []) => { const s = new Sim({ ...defaultConfig(42), ...o }); let i = 0, bump = 0; while (!s.ended) { while (i < cmds.length && s.world.t >= cmds[i][0]) s.command(cmds[i++][1]); s.step(); const g = s.agents.filter(onRoad); for (let a = 0; a < g.length; a++) for (let b = a + 1; b < g.length; b++) if (touch(g[a], g[b])) bump++; } return { s, bump }; };
  it('repairs everything after every disaster at once, with backup crews, and vehicles never overlap', () => {
    const { s, bump } = play({ scenario: 'sandbox', duration: 900 }, all), w = s.world, L = w.log;
    expect(s.snapshot().health).toBe(100); expect(w.sub.on).toBe(true); expect(w.roads.every(r => !r.collapsed)).toBe(true); expect(w.fallen).toHaveLength(0); expect(w.emergencies.filter(e => !e.resolved)).toHaveLength(0); expect(s.agents.every(a => a.alive)).toBe(true);
    expect(L.some(e => e.type === 'backup_arrived')).toBe(true); expect(L.some(e => e.type === 'backup_left')).toBe(true); expect(L.some(e => e.type === 'city_recovered')).toBe(true); expect(bump).toBeLessThan(15); const m = s.metrics(); expect(m.saved + m.dead).toBe(m.atRisk);
  });
  it('keeps vehicles apart and ends with a working city in every story', () => { for (const [scenario, duration] of [['inferno', 420], ['quake', 600], ['blackout', 420], ['dam', 1100]] as const) { const { s, bump } = play({ scenario, duration }); expect(bump).toBeLessThan(15); expect(s.world.t).toBeLessThan(duration - 1); expect(s.snapshot().health).toBe(100); } });
  it('repairs a broken-down crew, and the commander takes the board back', () => {
    const { s } = play({ scenario: 'sandbox', duration: 260 }, [[10, { type: 'disable', agent: 'commander' }], [12, { type: 'disable', agent: 'fire-2' }]]); const ch = s.world.log.filter(e => e.type === 'commander_changed');
    expect(s.agents.every(a => a.alive)).toBe(true); expect(ch.length).toBe(2); expect(ch[1].data.to).toBe('commander'); expect(s.world.log.some(e => e.type === 'task_completed' && e.data.kind === 'recover_unit')).toBe(true); expect(s.agents.filter(a => a.mind)).toHaveLength(1);
  });
});
