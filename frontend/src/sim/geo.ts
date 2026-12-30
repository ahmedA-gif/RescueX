/**
 * Meridian: the fictional city shared by the simulation and the renderer.
 * Everything here is pure and fixed, so what an agent plans on is exactly what the user sees. Units are metres.
 */
import { Rng } from './rng';

export const smooth = (a: number, b: number, x: number) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
const mix = (a: number, b: number, t: number) => a + (b - a) * t;
const hash = (x: number, y: number) => { const s = Math.sin(x * 127.1 + y * 311.7) * 43758.5453; return s - Math.floor(s); };
export function vnoise(x: number, y: number) {
  const ix = Math.floor(x), iy = Math.floor(y), fx = x - ix, fy = y - iy;
  const u = fx * fx * (3 - 2 * fx), v = fy * fy * (3 - 2 * fy);
  return mix(mix(hash(ix, iy), hash(ix + 1, iy), u), mix(hash(ix, iy + 1), hash(ix + 1, iy + 1), u), v);
}
export function fbm(x: number, y: number, oct = 5) { let a = 0.5, s = 0; for (let i = 0; i < oct; i++) { s += a * vnoise(x, y); x = x * 2.03 + 17.1; y = y * 2.03 + 9.2; a *= 0.5; } return s; }

export const riverX = (z: number) => 42 * Math.sin(z / 260) + 22 * Math.sin(z / 118 + 1);
export const DAM_Z = -760;
export const RESERVOIR_LEVEL = 47;

/** Ground elevation. The east bank dips into a basin (Old Quay) that floodwater cannot drain from without pumps. */
export function groundH(x: number, z: number): number {
  const d = x - riverX(z), a = Math.abs(d);
  const slope = -z * 0.0035;
  const levee = 1.1 * smooth(33, 38, a) * (1 - smooth(42, 50, a));
  let bank: number;
  if (d > 0) bank = -2.7 * smooth(52, 135, a) + 20 * Math.pow(smooth(270, 640, a), 1.3);
  else bank = 1.6 * smooth(45, 150, a) + 22 * Math.pow(smooth(120, 640, a), 1.2);
  let h = slope + levee + bank;
  h = mix(slope - 7.2, h, smooth(27, 34, a));
  const out = Math.max(smooth(620, 900, a), smooth(640, 900, z) * smooth(60, 260, a), 0);
  if (out > 0) {
    const n = fbm(x / 420 + 3, z / 420 + 8, 5), r = 1 - Math.abs(2 * fbm(x / 640 + 20, z / 640, 4) - 1);
    h += out * (n * 60 + r * r * 190 * smooth(700, 1700, Math.hypot(x, z * 0.8)));
  }
  const north = smooth(-600, -780, z);
  if (north > 0) {
    // Gorge walls that hold the dam. Behind it the valley floor widens for the reservoir.
    const wide = z < DAM_Z ? mix(150, 420, smooth(DAM_Z, DAM_Z - 700, z)) : 95;
    const wall = smooth(wide * 0.75, wide * 2.1, a) * (95 + 90 * fbm(x / 260, z / 260, 4));
    h = mix(h, Math.max(h, slope + wall), north);
    if (z < DAM_Z) h = mix(h, h - 2, smooth(DAM_Z, DAM_Z - 60, z));
  }
  return h;
}

export const DISTRICTS = ['Highmark', 'Civic Centre', 'Southgate', 'Millrace', 'Old Quay', 'Lowfield'];
export const districtOf = (x: number, z: number) => (x > riverX(z) ? 3 : 0) + (z < -170 ? 0 : z < 190 ? 1 : 2);

export interface Node { id: number; x: number; z: number; h: number; r: number; c: number }
export interface Edge { id: number; a: number; b: number; len: number; bridge: boolean; width: number; name: string }
export interface Building { id: number; x: number; z: number; w: number; d: number; h: number; rot: number; base: number; style: number; seed: number; district: number; edge: number; t: number; block: number }
export interface Facility { key: string; name: string; kind: string; x: number; z: number; rot: number; w: number; d: number; block: number; edge: number; t: number; district: number }
export interface Block { id: number; r: number; c: number; quad: [number, number][]; use: string; district: number }

export const ROWS = 12, COLS = 12;
const ROW_Z = (r: number) => -530 + r * 95;
const BRIDGE_ROWS = new Set([2, 5, 8, 10]);
const COLOFF = (c: number) => (c <= 5 ? -(52 + (5 - c) * 92) : 52 + (c - 6) * 92);

const nodes: Node[] = [], edges: Edge[] = [], blocks: Block[] = [], buildings: Building[] = [], facilities: Facility[] = [];
const STREETS = ['Harbour', 'Mercer', 'Linden', 'Foundry', 'Station', 'Orchard', 'Granary', 'Temple', 'Chapel', 'Weir', 'Market', 'Ferry'];
for (let r = 0; r < ROWS; r++) for (let c = 0; c < COLS; c++) {
  const off = COLOFF(c), z0 = ROW_Z(r);
  const z = z0 + (Math.abs(off) > 60 ? 13 * Math.sin(off / 120 + r * 1.7) : 0);
  const x = riverX(z) + off;
  nodes.push({ id: nodes.length, x, z, h: groundH(x, z), r, c });
}
const nid = (r: number, c: number) => r * COLS + c;
const cut = new Set(['v3-1', 'v7-3', 'h9-1', 'v2-9', 'h4-9', 'v8-9', 'h1-3', 'v9-2']);
function addEdge(a: number, b: number, bridge: boolean, width: number, name: string) {
  const A = nodes[a], B = nodes[b];
  edges.push({ id: edges.length, a, b, len: Math.hypot(A.x - B.x, A.z - B.z), bridge, width, name });
}
for (let r = 0; r < ROWS; r++) for (let c = 0; c < COLS; c++) {
  const mainRow = BRIDGE_ROWS.has(r);
  if (c < COLS - 1) {
    if (c === 5) { if (mainRow) addEdge(nid(r, 5), nid(r, 6), true, 15, `${STREETS[r]} Bridge`); }
    else if (!cut.has(`h${r}-${c}`)) addEdge(nid(r, c), nid(r, c + 1), false, mainRow ? 15 : 10.5, `${STREETS[r]} Street`);
  }
  if (r < ROWS - 1 && !cut.has(`v${r}-${c}`)) addEdge(nid(r, c), nid(r + 1, c), false, c === 5 || c === 6 || c === 2 || c === 9 ? 15 : 10.5, c === 5 ? 'West Embankment' : c === 6 ? 'East Embankment' : `${c + 1}${['st', 'nd', 'rd'][c] ?? 'th'} Avenue`);
}
export const adj: { edge: number; to: number }[][] = nodes.map(() => []);
edges.forEach(e => { adj[e.a].push({ edge: e.id, to: e.b }); adj[e.b].push({ edge: e.id, to: e.a }); });

export function edgePoint(e: number, t: number) { const E = edges[e], A = nodes[E.a], B = nodes[E.b]; return { x: A.x + (B.x - A.x) * t, z: A.z + (B.z - A.z) * t }; }
/** Road surface height. Bridges arch above the river. */
export function roadH(e: number, t: number) {
  const E = edges[e], p = edgePoint(e, t);
  if (E.bridge) { const h = mix(nodes[E.a].h, nodes[E.b].h, t); return h + 0.25 + 2.2 * Math.sin(Math.PI * t); }
  return groundH(p.x, p.z) + 0.12;
}
export function nearestEdge(x: number, z: number, allowBridge = false) {
  let best = 0, bt = 0, bd = 1e9;
  for (const e of edges) {
    if (e.bridge && !allowBridge) continue;
    const A = nodes[e.a], B = nodes[e.b], dx = B.x - A.x, dz = B.z - A.z;
    const t = Math.min(0.92, Math.max(0.08, ((x - A.x) * dx + (z - A.z) * dz) / (e.len * e.len)));
    const d = Math.hypot(A.x + dx * t - x, A.z + dz * t - z);
    if (d < bd) { bd = d; best = e.id; bt = t; }
  }
  return { edge: best, t: bt, dist: bd };
}

const USES: Record<string, [string, string, string]> = {
  '5-3': ['hospital', 'Meridian General Hospital', 'hospital'], '3-7': ['substation', 'Millrace Substation', 'substation'],
  '5-6': ['pumpA', 'Old Quay Pump Station', 'pump'], '8-6': ['pumpB', 'Lowfield Pump Station', 'pump'],
  '7-2': ['depot', 'Logistics Depot', 'depot'], '4-9': ['firestation', 'Fire Station 7', 'firestation'],
  '2-1': ['shelterW', 'Highmark Shelter', 'shelter'], '8-10': ['shelterE', 'Lowfield Shelter', 'shelter'],
  '1-10': ['tower', 'Radio Tower', 'tower'], '4-3': ['command', 'Emergency Operations Centre', 'command'],
  '6-7': ['school', 'Old Quay School', 'school'], '5-1': ['park', 'Linden Park', 'park'], '9-8': ['park', 'Lowfield Green', 'park'], '2-8': ['park', 'Millrace Square', 'park'],
};
const crng = new Rng(20270106);
for (let r = 0; r < ROWS - 1; r++) for (let c = 0; c < COLS - 1; c++) {
  if (c === 5) continue;
  const q = [nid(r, c), nid(r, c + 1), nid(r + 1, c + 1), nid(r + 1, c)].map(i => [nodes[i].x, nodes[i].z] as [number, number]);
  const cx = (q[0][0] + q[1][0] + q[2][0] + q[3][0]) / 4, cz = (q[0][1] + q[1][1] + q[2][1] + q[3][1]) / 4;
  const use = USES[`${r}-${c}`], id = blocks.length, district = districtOf(cx, cz);
  blocks.push({ id, r, c, quad: q, use: use ? use[2] : 'urban', district });
  const at = (u: number, v: number) => { const a = [mix(q[0][0], q[1][0], u), mix(q[0][1], q[1][1], u)], b = [mix(q[3][0], q[2][0], u), mix(q[3][1], q[2][1], u)]; return [mix(a[0], b[0], v), mix(a[1], b[1], v)]; };
  const ang = -Math.atan2(at(1, 0.5)[1] - at(0, 0.5)[1], at(1, 0.5)[0] - at(0, 0.5)[0]);
  if (use) {
    const n = nearestEdge(cx + (c > 5 ? -20 : 20), cz + 30);
    facilities.push({ key: use[0], name: use[1], kind: use[2], x: cx, z: cz, rot: ang, w: 62, d: 62, block: id, edge: n.edge, t: n.t, district });
    continue;
  }
  const downtown = Math.exp(-(((cx + 210) / 190) ** 2 + ((cz + 30) / 230) ** 2)), quay = Math.exp(-(((cx - 330) / 170) ** 2 + ((cz + 330) / 190) ** 2));
  const push = (u: number, v: number, w: number, d: number, rot: number) => {
    const [x, z] = at(u, v), dt = Math.max(downtown, quay * 0.7), k = crng.next();
    let h: number, style: number;
    if (dt > 0.5 && k < 0.62) { h = crng.range(48, 70) + dt * crng.range(10, 95); style = crng.chance(0.65) ? 0 : 1; }
    else if (dt > 0.22) { h = crng.range(20, 46); style = crng.pick([1, 1, 2, 0, 3]); }
    else if (cx > riverX(cz) && Math.abs(cx - riverX(cz)) < 330) { h = crng.range(9, 23); style = crng.pick([2, 2, 2, 3, 4]); }
    else { h = crng.range(10, 30); style = crng.pick([3, 3, 2, 1, 4]); }
    h = Math.round(h / 3.4) * 3.4;
    const n = nearestEdge(x, z);
    let base = 1e9; for (const [sx, sz] of [[0, 0], [1, 1], [-1, 1], [1, -1], [-1, -1]]) base = Math.min(base, groundH(x + sx * w * 0.5, z + sz * d * 0.5));
    buildings.push({ id: buildings.length, x, z, w, d, h, rot, base: base - 0.4, style, seed: crng.next(), district: districtOf(x, z), edge: n.edge, t: n.t, block: id });
  };
  const sides = crng.chance(0.5);
  const width = Math.hypot(q[1][0] - q[0][0], q[1][1] - q[0][1]), depth = Math.hypot(q[3][0] - q[0][0], q[3][1] - q[0][1]);
  const m = 11.5 / width, mv = 11.5 / depth, W = width - 23, D = depth - 23;
  if (downtown > 0.55 && crng.chance(0.55)) { // full towers on quarter plots
    for (const [u, v] of [[0.27, 0.27], [0.73, 0.27], [0.27, 0.73], [0.73, 0.73]]) push(u, v, W * 0.41, D * 0.41, ang);
  } else {
    const nLots = crng.int(3, 4), dep = crng.range(19, 24);
    for (const side of [0, 1]) {
      let u = m;
      for (let i = 0; i < nLots; i++) {
        const lw = (1 - 2 * m) / nLots, setback = crng.range(0, 1.4);
        const v = side ? 1 - mv - (dep / 2 + setback) / depth : mv + (dep / 2 + setback) / depth;
        push(u + lw / 2, v, lw * width - (crng.chance(0.3) ? 2.2 : 0.02), dep, ang); u += lw;
      }
    }
    if (sides) for (const s of [0, 1]) push(s ? 1 - m - 9 / width : m + 9 / width, 0.5, 18, Math.max(10, D - 2 * dep - 6), ang);
  }
}
export const city = { nodes, edges, blocks, buildings, facilities };
export const facility = (key: string) => facilities.find(f => f.key === key)!;
