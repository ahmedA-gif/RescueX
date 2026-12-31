import { create } from 'zustand';
import { radio, type Line } from './radio';
import { sound } from './sound';
import { STORIES, runName } from './stories';
import { VIEWS } from '../render/engine';
import type { AgentMetrics, Command, Message, Metrics, SimConfig, SimEvent, Weights } from '../sim/types';
import { WEIGHTS } from '../sim/types';
import type { MindView, Snapshot } from '../sim/sim';
import type { Engine } from '../render/engine';

export type Tab = 'opening' | 'command' | 'comms' | 'agents' | 'analysis' | 'advisor' | 'render';
export interface RunRecord { id: string; at: string; scenario: string; label: string; agents: number; load: string; seed: number; policy: string; duration: number; metrics: Metrics; agentMetrics: AgentMetrics[]; failures: { agent?: string; t: number; why: string }[]; source: 'live' | 'experiment'; series?: [number, number, number, number, number][]; synced?: boolean }
export interface Frame { snap: Snapshot; metrics: Metrics }
export interface WaterFrame { tick: number; h: Float32Array; b: Float32Array; s: Float32Array }
const KEY = 'resqx-runs-v1'; const load = (): RunRecord[] => { try { return JSON.parse(localStorage.getItem(KEY) ?? '[]'); } catch { return []; } }; const save = (r: RunRecord[]) => { try { localStorage.setItem(KEY, JSON.stringify(r.slice(0, 60))); } catch { /* storage full or blocked */ } };
export const API = (import.meta.env.VITE_API_BASE as string | undefined) ?? 'http://127.0.0.1:8031';

/** Large per-tick data lives outside React state. */
export const live = { engine: null as Engine | null, frames: [] as Frame[], water: [] as WaterFrame[], latest: null as WaterFrame | null, worker: null as Worker | null };
interface S {
  tab: Tab; cfg: SimConfig; playing: boolean; started: boolean; ended: boolean; speed: number; snap: Snapshot | null; metrics: Metrics | null; agentMetrics: AgentMetrics[]; events: SimEvent[]; messages: Message[]; series: { t: number; completion: number; survival: number; response: number; util: number }[];
  sel: string | null; mind: MindView | null; belief: boolean; runs: RunRecord[]; replay: number | null; story: string; film: boolean; sound: boolean; lines: Line[]; other: { metrics: Metrics; policy: string } | null; card: boolean; api: 'unknown' | 'up' | 'down'; llm: boolean; msgSel: string | null; toast: { id: number; text: string; tone: string } | null; view: Snapshot | null;
  begin: (story: string) => void; setFilm: (on: boolean) => void;
  set: (p: Partial<S>) => void; go: (t: Tab) => void; init: (cfg?: Partial<SimConfig>, w?: Weights) => void; play: (on: boolean) => void; setSpeed: (v: number) => void; command: (c: Command) => void; select: (id: string | null) => void; seek: (i: number | null) => void; say: (t: string, tone?: string) => void;
}
export const policyOf = (c: SimConfig) => !c.flags.negotiation ? 'Nearest unit' : !c.flags.challenge ? 'No challenges' : !c.flags.learning ? 'No learning' : c.flags.perfectComms ? 'Perfect comms' : 'Contract Net';
const BASE: SimConfig = { seed: 42, agents: 10, load: 'low', duration: 780, label: 'Dam breach', flags: { negotiation: true, challenge: true, learning: true, perfectComms: false } };
let fresh = true, seriesAt = 0, frameAt = 0;
export const useStore = create<S>((set, get) => ({
  tab: 'opening', cfg: BASE, playing: false, started: false, ended: false, speed: 4, snap: null, view: null, metrics: null, agentMetrics: [], events: [], messages: [], series: [], sel: null, mind: null, belief: false, runs: load(), replay: null, story: 'dam', film: true, sound: true, lines: [], other: null, card: false, api: 'unknown', llm: false, msgSel: null, toast: null,
  set: p => set(p), go: tab => { set({ tab }); history.replaceState(null, '', `#${tab}`); },
  init: (p, w) => {
    const cfg = { ...get().cfg, ...p }; if (!live.worker) { live.worker = new Worker(new URL('../sim/worker.ts', import.meta.url), { type: 'module' }); live.worker.onmessage = e => onMessage(e.data, set, get); }
    live.frames = []; live.water = []; live.latest = null; fresh = true; seriesAt = frameAt = -1; live.engine?.reset(); set({ cfg, playing: false, started: false, ended: false, snap: null, view: null, metrics: null, agentMetrics: [], events: [], messages: [], series: [], replay: null, msgSel: null, lines: [], other: null, card: false }); live.worker.postMessage({ type: 'init', cfg, weights: w ?? WEIGHTS }); live.worker.postMessage({ type: 'speed', v: get().speed }); live.worker.postMessage({ type: 'watch', id: get().sel });
  },
  begin: story => {
    const st = STORIES.find(q => q.key === story) ?? STORIES[0], f = get().cfg.flags; set({ story, speed: st.speed, sel: null, belief: false }); live.engine?.select(null); live.engine?.showBelief(null);
    get().init({ scenario: story as SimConfig['scenario'], agents: 10, load: 'low', duration: st.duration, label: st.title, flags: f }); get().setSpeed(st.speed); get().go('command'); const E = live.engine; E?.setMood(st.mood); if (E) E.film.home = VIEWS[story] ?? VIEWS.home; if (story === 'sandbox') { E?.preset('city'); set({ film: false }); } else get().setFilm(true);
  },
  setFilm: on => { set({ film: on }); const E = live.engine; if (!E) return; if (on) { if (get().sel) get().select(null); E.setMode('director'); } else if (E.mode === 'director') E.setMode('free'); },
  play: on => { if (get().replay !== null) get().seek(null); set({ playing: on, started: true }); live.worker?.postMessage({ type: 'play', on }); },
  setSpeed: v => { set({ speed: v }); if (live.engine) live.engine.pace = v; live.worker?.postMessage({ type: 'speed', v }); },
  command: c => { live.worker?.postMessage({ type: 'command', c }); set({ started: true }); },
  select: id => { set({ sel: id, mind: null, belief: id ? get().belief : false }); live.worker?.postMessage({ type: 'watch', id }); live.engine?.select(id); if (id) set({ film: false }); if (!id) live.engine?.showBelief(null); },
  seek: i => {
    const E = live.engine; if (i === null) { set({ replay: null, view: get().snap }); E?.reset(); const f = get().snap, w = live.latest; if (w) E?.setWater(w.h, w.b, w.s, true); if (f) E?.apply(f, true); return; }
    const f = live.frames[i]; if (!f) return; if (get().playing) { live.worker?.postMessage({ type: 'play', on: false }); } const back = get().replay === null || i < get().replay!; let w = live.water[0]; for (const q of live.water) if (q.tick <= f.snap.tick) w = q; if (back) E?.reset(); if (w) E?.setWater(w.h, w.b, w.s, back); E?.apply(f.snap, back || i - get().replay! > 3); set({ replay: i, view: f.snap, playing: false });
  },
  say: (text, tone = 'info') => { const id = Date.now(); set({ toast: { id, text, tone } }); setTimeout(() => { if (get().toast?.id === id) set({ toast: null }); }, 4200); },
}));
function onMessage(d: any, set: (p: Partial<S>) => void, get: () => S) {
  const E = live.engine;
  if (d.type === 'water') { const w = { tick: d.tick, h: d.h, b: d.b, s: d.s }; live.latest = w; const gap = d.tick - (live.water[live.water.length - 1]?.tick ?? -1e9); if (gap >= (get().snap?.breached ? 50 : 600)) { live.water.push(w); if (live.water.length > 90) live.water = live.water.filter((_, i) => i % 2 === 0 || i > 80); } if (get().replay === null) { E?.setWater(d.h, d.b, d.s, fresh); } return; }
  if (d.type === 'mind') { set({ mind: d.mind }); return; }
  if (d.type === 'state') {
    const s = d.snap as Snapshot; if (get().replay === null) { E?.apply(s, fresh); fresh = false; }
    if (s.tick - frameAt >= 10 && (d.metrics || get().metrics)) { frameAt = s.tick; live.frames.push({ snap: s, metrics: d.metrics ?? get().metrics }); if (live.frames.length > 900) live.frames = live.frames.filter((_, i) => i % 2 === 0); }
    const p: Partial<S> = { snap: s, ...(d.metrics ? { metrics: d.metrics, agentMetrics: d.agentMetrics } : {}), mind: d.mind ?? (get().sel ? get().mind : null) }; if (get().replay === null) p.view = s;
    if (get().replay === null) { for (const e of d.events) { E?.event(e); sound.event(e); } const add: Line[] = []; for (const m of d.messages as Message[]) { if (['cfp', 'propose', 'accept-proposal', 'request', 'disconfirm', 'failure'].includes(m.performative)) E?.message(m, PERF[m.performative].c); const l = radio(m); if (l) add.push(l); } if (add.length) p.lines = [...get().lines, ...add].slice(-40); }
    if (d.events.length) p.events = [...get().events, ...d.events].slice(-900); if (d.messages.length) p.messages = [...get().messages, ...d.messages].slice(-4000);
    if (s.t - seriesAt >= 5) { seriesAt = s.t; const m = (d.metrics ?? get().metrics) as Metrics; if (m) p.series = [...get().series, { t: Math.round(s.t), completion: +m.completionRate.toFixed(1), survival: +m.survival.toFixed(1), response: +m.avgResponse.toFixed(1), util: +m.utilisation.toFixed(1) }]; }
    set(p); if (get().belief && d.mind) E?.showBelief(d.mind.roads); return;
  }
  if (d.type === 'done') {
    const c = d.cfg as SimConfig, r: RunRecord = { id: `run-${Date.now().toString(36)}`, at: new Date().toISOString(), scenario: runName(c.scenario), label: d.failures.length ? 'Failure' : 'Normal', agents: c.agents, load: c.load, seed: c.seed, policy: policyOf(c), duration: c.duration, metrics: d.metrics, agentMetrics: d.agentMetrics, failures: d.failures, source: 'live', series: get().series.filter((_, i) => i % 3 === 0).map(q => [q.t, q.survival, q.completion, q.response, q.util]) };
    const runs = [r, ...get().runs]; save(runs); set({ runs, playing: false, ended: true, card: false }); setTimeout(() => { if (get().ended && get().runs[0]?.id === r.id) set({ card: true }); }, get().events.slice(-40).some(e => e.type === 'city_recovered') ? 3300 : 400); compare(c, get, set);
    fetch(`${API}/api/runs`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ ...r, series: undefined }) }).then(q => { if (q.ok) { const u = get().runs.map(x => x.id === r.id ? { ...x, synced: true } : x); save(u); set({ runs: u }); } }).catch(() => { /* stays in this browser */ });
  }
}
/** Replays the same disaster, with the operator's own interventions, under the other coordination policy. */
function compare(c: SimConfig, get: () => S, set: (p: Partial<S>) => void) {
  const w = new Worker(new URL('../sim/worker.ts', import.meta.url), { type: 'module' }), neg = c.flags.negotiation, cfg = { ...c, flags: { ...c.flags, negotiation: !neg, challenge: !neg } };
  w.onmessage = e => { if (e.data.type !== 'compared') return; w.terminate(); if (get().ended) set({ other: { metrics: e.data.metrics, policy: neg ? 'nearest unit' : 'negotiation' } }); };
  w.postMessage({ type: 'compare', cfg, weights: WEIGHTS, script: get().events.filter(e => e.type === 'operator').map(e => { const { ...q } = e.data; return { tick: e.tick, c: q as Command }; }) });
}
export const clearRuns = () => { save([]); useStore.setState({ runs: [] }); };
export const checkApi = async () => { try { const r = await fetch(`${API}/api/health`, { signal: AbortSignal.timeout(9000) }), j = await r.json(); useStore.setState({ api: r.ok ? 'up' : 'down', llm: !!j.llm }); } catch { useStore.setState({ api: 'down', llm: false }); } };
export const clock = (t: number) => `${String(Math.floor(t / 60)).padStart(2, '0')}:${String(Math.floor(t % 60)).padStart(2, '0')}`;
export const PERF: Record<string, { c: string; say: string }> = {
  subscribe: { c: '#8793a0', say: 'Asks to receive messages on certain topics.' }, inform: { c: '#dfe6e4', say: 'States something the sender believes is true.' }, cfp: { c: '#ffd34d', say: 'Call for proposals: opens an auction for a task.' }, propose: { c: '#57d8ff', say: 'Offers to do the task, with its cost and utility.' }, refuse: { c: '#a98b7a', say: 'Declines, and gives the reason.' },
  'accept-proposal': { c: '#5df2a0', say: 'Awards the task and hands over a lease.' }, 'reject-proposal': { c: '#c77d6a', say: 'Tells a bidder it was not chosen, and why.' }, request: { c: '#c79bff', say: 'Asks another agent to perform an action.' }, agree: { c: '#9be8b4', say: 'Commits to the requested action.' }, 'query-if': { c: '#ff9ed2', say: 'Asks whether something is true, such as "are you still active?"' }, 'query-ref': { c: '#ff9ed2', say: 'Asks for a value, such as which bridge is open.' },
  confirm: { c: '#7fe0d0', say: 'Verifies something the receiver was unsure about.' }, disconfirm: { c: '#ff5fa8', say: 'Challenges something the receiver believes.' }, failure: { c: '#ff4a3d', say: 'Reports that an action was attempted and failed.' }, cancel: { c: '#ff8f4a', say: 'Withdraws an earlier request or award.' }, 'not-understood': { c: '#ff2f6e', say: 'The message failed validation and could not be used.' },
};
