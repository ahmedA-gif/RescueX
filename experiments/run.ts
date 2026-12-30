/** Headless experiment runner. Usage: npm run experiments (from frontend/), which bundles this file and runs it with Node. Spreads seeds over CPU cores; output is identical on every run. */
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';
import { cpus } from 'node:os';
import { mkdirSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { Sim, defaultConfig } from '../frontend/src/sim/sim';
import { summarise } from '../frontend/src/sim/metrics';
import { WEIGHTS, type SimConfig, type Weights } from '../frontend/src/sim/types';

const SEEDS = [11, 23, 37, 42, 58, 64, 79, 86, 93, 107];
interface Job { exp: string; cond: string; cfg: SimConfig; weights?: Weights }
const base = (seed: number, o: Partial<SimConfig> = {}): SimConfig => ({ ...defaultConfig(seed), ...o });
const F = defaultConfig().flags;
function jobs(): Job[] {
  const J: Job[] = [];
  for (const s of SEEDS) {
    J.push({ exp: 'normal', cond: '10 agents', cfg: base(s) });
    for (const a of ['boat-1', 'engineer-1', 'ambulance-1', 'commander']) J.push({ exp: 'failure', cond: `${a} lost`, cfg: base(s, { failure: { tick: 2000, agent: a } }) });
    for (const n of [6, 10, 12] as const) for (const load of ['low', 'high'] as const) J.push({ exp: 'scalability', cond: `${n} agents, ${load} load`, cfg: base(s, { agents: n, load }) });
    for (const load of ['low', 'high'] as const) {
      J.push({ exp: 'ablation', cond: `Contract Net, ${load} load`, cfg: base(s, { load }) });
      J.push({ exp: 'ablation', cond: `Nearest unit, ${load} load`, cfg: base(s, { load, flags: { ...F, negotiation: false, challenge: false } }) });
      J.push({ exp: 'ablation', cond: `No challenges, ${load} load`, cfg: base(s, { load, flags: { ...F, challenge: false } }) });
      J.push({ exp: 'ablation', cond: `No learning, ${load} load`, cfg: base(s, { load, flags: { ...F, learning: false } }) });
      J.push({ exp: 'ablation', cond: `Perfect comms, ${load} load`, cfg: base(s, { load, flags: { ...F, perfectComms: true } }) });
    }
    for (const [g, k] of [['priority', 'lives'], ['priority', 'urgency'], ['priority', 'cascade'], ['bid', 'survival'], ['bid', 'eta']] as const) for (const d of [0.8, 1.2]) { const w = structuredClone(WEIGHTS) as any; w[g][k] *= d; J.push({ exp: 'sensitivity', cond: `${g}.${k} ${d < 1 ? '-20%' : '+20%'}`, cfg: base(s), weights: w }); }
  }
  return J;
}
const run = (j: Job) => { const sim = new Sim(j.cfg, j.weights); while (!sim.ended) sim.step(); return { exp: j.exp, cond: j.cond, seed: j.cfg.seed, agents: j.cfg.agents, load: j.cfg.load, metrics: sim.metrics(), agentMetrics: sim.agentMetrics() }; };
if (!isMainThread) { parentPort!.on('message', (j: Job & { i: number }) => parentPort!.postMessage({ i: j.i, r: run(j) })); void workerData; }
else {
  const J = jobs(), out: any[] = new Array(J.length); let next = 0, done = 0; const t0 = Date.now(), n = Math.max(2, Math.min(8, cpus().length / 2)); const self = fileURLToPath(import.meta.url);
  await new Promise<void>(res => { for (let k = 0; k < n; k++) { const w = new Worker(self); const feed = () => { if (next < J.length) { const i = next++; w.postMessage({ ...J[i], i }); } else w.terminate(); }; w.on('message', m => { out[m.i] = m.r; if (++done % 40 === 0 || done === J.length) console.log(`${done}/${J.length} runs, ${((Date.now() - t0) / 1000).toFixed(0)} s`); if (done === J.length) res(); feed(); }); w.on('error', e => { console.error(e); process.exit(1); }); feed(); } });
  const KEYS = ['survival', 'completionRate', 'avgResponse', 'unanswered', 'dead', 'saved', 'utilisation', 'coordMessages', 'negotiationTime', 'recoveryTime', 'conflicts', 'conflictRate', 'beliefAccuracy', 'containment', 'overhead', 'detectionDelay', 'fairness', 'replans', 'failuresDetected', 'falseAlarms', 'detectionAccuracy', 'reassigned', 'challenges', 'guardrailTotal', 'lost'];
  const groups = new Map<string, any[]>(); out.forEach(r => { const k = `${r.exp}|${r.cond}`; groups.set(k, [...(groups.get(k) ?? []), r]); });
  const summary = [...groups].map(([k, rs]) => { const [exp, cond] = k.split('|'); return { exp, cond, n: rs.length, stats: Object.fromEntries(KEYS.map(q => [q, summarise(rs.map(r => r.metrics[q]))])), seeds: rs.map(r => ({ seed: r.seed, survival: r.metrics.survival, completion: r.metrics.completionRate, response: r.metrics.avgResponse, dead: r.metrics.dead, atRisk: r.metrics.atRisk })) }; });
  /** Paired by seed, because each seed is the same disaster under both conditions. */
  const pair = (exp: string, a: string, bExp: string, b: string, key: string) => { const A = groups.get(`${exp}|${a}`)!, B = groups.get(`${bExp}|${b}`)!; const d = A.map(r => r.metrics[key] - B.find(q => q.seed === r.seed)!.metrics[key]); return { a, b, key, ...summarise(d), wins: d.filter(x => x > 0).length, ties: d.filter(x => x === 0).length }; };
  const paired = [...(['low', 'high'].flatMap(l => ['Nearest unit', 'No challenges', 'No learning', 'Perfect comms'].flatMap(c => ['survival', 'avgResponse', 'completionRate'].map(k => pair('ablation', `Contract Net, ${l} load`, 'ablation', `${c}, ${l} load`, k))))), ...['boat-1', 'engineer-1', 'ambulance-1', 'commander'].flatMap(c => ['survival', 'avgResponse', 'completionRate'].map(k => pair('failure', `${c} lost`, 'normal', '10 agents', k))), ...['low', 'high'].flatMap(l => [[10, 6], [12, 10]].map(([a, b]) => pair('scalability', `${a} agents, ${l} load`, 'scalability', `${b} agents, ${l} load`, 'survival')))];
  const here = join(dirname(self), '..'); mkdirSync(join(here, 'results'), { recursive: true });
  const csv = ['experiment,condition,seed,agents,load,' + KEYS.join(','), ...out.map(r => [r.exp, `"${r.cond}"`, r.seed, r.agents, r.load, ...KEYS.map(k => (+r.metrics[k]).toFixed(3))].join(','))].join('\n'); writeFileSync(join(here, 'results', 'runs.csv'), csv + '\n');
  const ag = ['experiment,condition,seed,agent,role,completed,bids,won,sent,received,utilisation,distance,helped,replans', ...out.flatMap(r => r.agentMetrics.map((a: any) => [r.exp, `"${r.cond}"`, r.seed, a.id, a.role, a.completed, a.bids, a.won, a.sent, a.received, a.utilisation.toFixed(1), a.distance, a.helped, a.replans].join(',')))].join('\n'); writeFileSync(join(here, 'results', 'agents.csv'), ag + '\n');
  const result = { runs: out.length, duration: 780, seeds: SEEDS, summary, paired }; writeFileSync(join(here, 'results', 'summary.json'), JSON.stringify(result, null, 1)); writeFileSync(join(here, '..', 'frontend', 'src', 'ui', 'experiments.json'), JSON.stringify(result));
  console.log(`Wrote ${out.length} runs in ${((Date.now() - t0) / 1000).toFixed(0)} s`); process.exit(0);
}
