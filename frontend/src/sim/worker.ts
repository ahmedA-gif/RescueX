/** Runs the simulation off the main thread, so graphics load can never change agent behaviour. */
import { Sim } from './sim';
import type { Command, Message, SimConfig, SimEvent, Weights } from './types';
import { TPS } from './types';

export type ToWorker = { type: 'init'; cfg: SimConfig; weights: Weights } | { type: 'play'; on: boolean } | { type: 'speed'; v: number } | { type: 'command'; c: Command } | { type: 'watch'; id: string | null } | { type: 'skip'; to: number } | { type: 'log' } | { type: 'compare'; cfg: SimConfig; weights: Weights; script: { tick: number; c: Command }[] };
let sim: Sim | null = null, playing = false, speed = 4, acc = 0, last = 0, watch: string | null = null, li = 0, mi = 0, sent = 0, waterAt = -99, done = false, beat = 0;
const QUIET = new Set(['message', 'message_delivered', 'audit', 'eta_checked', 'stock', 'bid', 'people_at_risk']);
const post = (m: any, t: Transferable[] = []) => (self as any).postMessage(m, t);

function flush(force = false) {
  if (!sim) return; const full = force || sim.ended || ++beat % 4 === 0; /* the figures change slowly, so they go with every fourth picture */ const w = sim.world, events: SimEvent[] = [], messages: Message[] = [];
  for (; li < w.log.length; li++) if (!QUIET.has(w.log[li].type)) events.push(w.log[li]);
  // Hold the newest messages for a moment so their delivery result is known when they are shown.
  for (; mi < sim.bus.all.length && (force || sim.ended || sim.bus.all[mi].tick < w.tick - 3); mi++) if (sim.bus.all[mi].topic !== 'heartbeat') messages.push(sim.bus.all[mi]);
  post({ type: 'state', snap: sim.snapshot(), events, messages, ...(full ? { metrics: sim.metrics(), agentMetrics: sim.agentMetrics() } : {}), mind: watch && full ? sim.mindOf(watch) : null });
  if (force || w.tick - waterAt >= 5) { waterAt = w.tick; const h = w.water.h.slice(), b = w.water.b.slice(), s = w.water.speed.slice(); post({ type: 'water', tick: w.tick, h, b, s }, [h.buffer, b.buffer, s.buffer]); }
  if (sim.ended && !done) { done = true; playing = false; post({ type: 'done', cfg: sim.cfg, metrics: sim.metrics(), agentMetrics: sim.agentMetrics(), failures: w.log.filter(e => e.type === 'agent_failed').map(e => ({ agent: e.agent, t: e.tick / TPS, why: e.data.why })) }); }
}
function loop() {
  const now = performance.now(), dt = Math.min(200, now - last); last = now;
  if (sim && playing && !sim.ended) { acc += dt / 1000 * TPS * speed; const t0 = performance.now(); while (acc >= 1 && !sim.ended && performance.now() - t0 < 45) { sim.step(); acc--; } if (acc > 20) acc = 0; if (now - sent > 90 || sim.ended) { sent = now; flush(); } }
  setTimeout(loop, 16);
}
self.onmessage = (e: MessageEvent<ToWorker>) => {
  const m = e.data;
  switch (m.type) {
    case 'init': sim = new Sim(m.cfg, m.weights); li = mi = 0; waterAt = -99; done = false; acc = 0; playing = false; post({ type: 'ready' }); flush(true); break;
    case 'play': playing = m.on; last = performance.now(); break;
    case 'speed': speed = m.v; break;
    case 'command': sim?.command(m.c); flush(true); break;
    case 'watch': watch = m.id; if (sim) post({ type: 'mind', mind: watch ? sim.mindOf(watch) : null }); break;
    case 'skip': if (sim) { while (sim.world.t < m.to && !sim.ended) sim.step(); flush(true); } break;
    // Same city, same people, same timing of events, other policy. Runs in its own worker.
    case 'compare': { const s = new Sim(m.cfg, m.weights); let i = 0; while (!s.ended) { while (i < m.script.length && s.tick >= m.script[i].tick) s.command(m.script[i++].c); s.step(); } post({ type: 'compared', cfg: m.cfg, metrics: s.metrics(), t: s.world.t }); break; }
    case 'log': post({ type: 'log', log: sim?.world.log ?? [], messages: sim?.bus.all ?? [] }); break;
  }
};
last = performance.now(); loop();
