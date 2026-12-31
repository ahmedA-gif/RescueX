/** A* over the road graph, planned on what an agent believes rather than on the truth. */
import { adj, city, edgePoint } from './geo';
import type { RoadBelief } from './types';
export interface Leg { edge: number; from: number; to: number }
export interface Place { edge: number; t: number }
export interface Plan { legs: Leg[]; cost: number; edges: number[] }
export const legLen = (l: Leg) => Math.abs(l.to - l.from) * city.edges[l.edge].len;

export function plan(from: Place, to: Place, speed: number, limit: number, beliefs: Map<number, RoadBelief>, factor: (e: number) => number, ban?: (e: number) => boolean, /** Extra seconds for leaving towards the start or the end of the street, when that means turning round. */ turn: [number, number] = [0, 0]): Plan | null {
  const { nodes, edges } = city, amph = limit > 10;
  const cost = (e: number, frac: number, first = false) => {
    const b = beliefs.get(e); let k = factor(e);
    if (b) {
      if (b.collapsed && !(amph && b.depth > 0.5)) return first ? frac * edges[e].len / speed * 3 : Infinity;
      if (!amph && b.depth > limit) return first ? frac * edges[e].len / speed * 3 : Infinity;
      if (!amph) k *= 1 + 2.2 * b.depth / Math.max(0.05, limit);
    }
    if (ban?.(e) && !first) return Infinity;
    return frac * edges[e].len / speed * k;
  };
  if (from.edge === to.edge) { const c = cost(from.edge, Math.abs(from.t - to.t), true); return { legs: [{ edge: from.edge, from: from.t, to: to.t }], cost: c, edges: [from.edge] }; }
  const goal = edgePoint(to.edge, to.t), G = edges[to.edge], F = edges[from.edge];
  const h = (n: number) => Math.hypot(nodes[n].x - goal.x, nodes[n].z - goal.z) / speed; // admissible: factors never drop below 1
  const g = new Float64Array(nodes.length).fill(Infinity), prev = new Int32Array(nodes.length).fill(-1), pe = new Int32Array(nodes.length).fill(-1), done = new Uint8Array(nodes.length);
  g[F.a] = cost(from.edge, from.t, true) + turn[0]; g[F.b] = cost(from.edge, 1 - from.t, true) + turn[1];
  const endA = cost(to.edge, to.t), endB = cost(to.edge, 1 - to.t);
  let best = Infinity, bn = -1;
  for (;;) {
    let u = -1, f = Infinity; for (let i = 0; i < nodes.length; i++) if (!done[i] && g[i] + h(i) < f) { f = g[i] + h(i); u = i; }
    if (u < 0 || f >= best) break; done[u] = 1;
    if (u === G.a && g[u] + endA < best) { best = g[u] + endA; bn = u; }
    if (u === G.b && g[u] + endB < best) { best = g[u] + endB; bn = u; }
    for (const { edge, to: v } of adj[u]) { if (done[v]) continue; const c = g[u] + cost(edge, 1); if (c < g[v]) { g[v] = c; prev[v] = u; pe[v] = edge; } }
  }
  if (bn < 0 || !isFinite(best)) return null;
  const legs: Leg[] = [{ edge: to.edge, from: bn === G.a ? 0 : 1, to: to.t }]; let u = bn;
  while (prev[u] >= 0) { const e = pe[u]; legs.unshift({ edge: e, from: edges[e].a === prev[u] ? 0 : 1, to: edges[e].a === u ? 0 : 1 }); u = prev[u]; }
  legs.unshift({ edge: from.edge, from: from.t, to: u === F.a ? 0 : 1 });
  return { legs: legs.filter(l => Math.abs(l.from - l.to) > 1e-4), cost: best, edges: legs.map(l => l.edge) };
}
