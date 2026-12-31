import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { city, facility, groundH, riverX, roadH, edgePoint, DAM_Z, type Building } from '../sim/geo';
import { Rng } from '../sim/rng';
import { facade, road, pavement, terrain, prop, concrete, plain } from './materials';
import { U, lamps, patch } from './shared';

const M4 = new THREE.Matrix4(), Q = new THREE.Quaternion(), P = new THREE.Vector3(), S = new THREE.Vector3(), UP = new THREE.Vector3(0, 1, 0);
export const mat = (x: number, y: number, z: number, ry: number, sx = 1, sy = 1, sz = 1) => M4.clone().compose(P.set(x, y, z).clone(), Q.setFromAxisAngle(UP, ry).clone(), S.set(sx, sy, sz).clone());
export function instanced(geo: THREE.BufferGeometry, m: THREE.Material, list: THREE.Matrix4[], shadow = true) {
  const im = new THREE.InstancedMesh(geo, m, Math.max(1, list.length)); list.forEach((x, i) => im.setMatrixAt(i, x)); im.count = list.length; im.castShadow = shadow; im.receiveShadow = true; im.computeBoundingSphere(); return im;
}
const unit = () => { const g = new THREE.BoxGeometry(1, 1, 1); g.translate(0, 0.5, 0); return g; };
const local = (b: { x: number; z: number; rot: number }, u: number, v: number) => { const c = Math.cos(b.rot), s = Math.sin(b.rot); return [b.x + u * c + v * s, b.z - u * s + v * c] as const; };

/** Bake a static group of small meshes into one mesh per look-alike material. Cuts thousands of draw calls to a few dozen. */
export function bake(g: THREE.Group) {
  g.updateMatrixWorld(true); const inv = g.matrixWorld.clone().invert(), sets = new Map<string, { m: THREE.Material; l: THREE.BufferGeometry[]; cast: boolean }>(), gone: THREE.Object3D[] = [];
  g.traverse(o => { const q = o as THREE.Mesh; if (!q.isMesh || (q as any).isInstancedMesh || q.name) return; const m = q.material as THREE.MeshStandardMaterial; if (m.transparent || m.map) return; const k = [m.type, m.color.getHex(), m.roughness, m.metalness, m.customProgramCacheKey(), q.castShadow].join(); let geo = q.geometry.index ? q.geometry.toNonIndexed() : q.geometry.clone(); for (const a of Object.keys(geo.attributes)) if (!['position', 'normal', 'uv'].includes(a)) geo.deleteAttribute(a); geo = geo.applyMatrix4(inv.clone().multiply(q.matrixWorld)); const e = sets.get(k) ?? { m, l: [], cast: q.castShadow }; e.l.push(geo); sets.set(k, e); gone.push(q); });
  gone.forEach(o => o.parent!.remove(o)); for (const e of sets.values()) { const m = new THREE.Mesh(mergeGeometries(e.l)!, e.m); m.castShadow = e.cast; m.receiveShadow = true; g.add(m); }
}
export function buildBuildings(root: THREE.Group) {
  const boxes: { m: THREE.Matrix4; a: number[]; b: number[] }[] = [], trims: THREE.Matrix4[] = [], ac: THREE.Matrix4[] = [], tanks: THREE.Matrix4[] = [], slabs: THREE.Matrix4[] = [], rails: THREE.Matrix4[] = [], masts: THREE.Matrix4[] = [], beacons: THREE.Vector3[] = [], fins: THREE.Matrix4[] = [];
  const tops: { b: Building; y: number; w: number; d: number }[] = [];
  const mass = (b: Building, w: number, d: number, y0: number, h: number, ou = 0, ov = 0, style = b.style) => { const [x, z] = local(b, ou, ov); boxes.push({ m: mat(x, b.base + y0, z, b.rot, w, h, d), a: [style, b.seed, b.district, 0.24 + 0.34 * ((b.seed * 7.3) % 1)], b: [w, h, d, y0] }); const t = 0.35, y = b.base + y0 + h; for (const [px, pz, sx, sz] of [[0, d / 2 - t / 2, w + 0.16, t], [0, -d / 2 + t / 2, w + 0.16, t], [w / 2 - t / 2, 0, t, d + 0.16], [-w / 2 + t / 2, 0, t, d + 0.16]]) { const [ax, az] = local(b, ou + px, ov + pz); trims.push(mat(ax, y - 0.25, az, b.rot, sx, 1.15, sz)); } };
  const shaft = new Map<number, [number, number, number]>(); const lists = [boxes, trims, slabs, fins, rails, ac, tanks, masts] as any[][], from: number[][] = [];
  for (const b of city.buildings) {
    from.push(lists.map(l => l.length)); const r = new Rng(b.id * 97 + 13); let topW = b.w, topD = b.d, y = b.h;
    if (b.h > 55) {
      const pod = 3.4 * r.int(2, 4), k = r.range(0.76, 0.88); mass(b, b.w, b.d, 0, pod, 0, 0, b.style ? 1 : r.chance(0.5) ? 1 : 0);
      const h1 = Math.round(b.h * r.range(0.6, 0.82) / 3.4) * 3.4 - pod; topW = b.w * k; topD = b.d * k; shaft.set(b.id, [topW, topD, pod + h1]); mass(b, topW, topD, pod, h1);
      const k2 = r.range(0.62, 0.86), ou = r.range(-1, 1) * topW * (1 - k2) * 0.4, h2 = Math.max(6.8, b.h - pod - h1); mass(b, topW * k2, topD * k2, pod + h1, h2, ou, 0); topW *= k2; topD *= k2; y = pod + h1 + h2;
      const [mx, mz] = local(b, ou, 0); const mh = r.range(8, 24); masts.push(mat(mx, b.base + y, mz, 0, 1, mh, 1)); beacons.push(new THREE.Vector3(mx, b.base + y + mh, mz));
      if (b.style === 0) for (const s of [-1, 1]) for (let i = 0; i < 5; i++) { const [fx, fz] = local(b, (i / 4 - 0.5) * b.w * k * 0.98, s * (b.d * k / 2 + 0.18)); fins.push(mat(fx, b.base + pod, fz, b.rot, 0.22, h1, 0.4)); }
    } else {
      mass(b, b.w, b.d, 0, b.h);
      if (b.h > 24 && r.chance(0.5)) { const k = r.range(0.5, 0.75); mass(b, b.w * k, b.d * k, b.h, 3.4 * r.int(1, 2), r.range(-1, 1) * b.w * 0.1, 0); y = b.h; }
    }
    tops.push({ b, y, w: topW, d: topD });
    // Roof plant
    for (let i = 0, n = r.int(1, 4); i < n; i++) { const [x, z] = local(b, r.range(-0.34, 0.34) * topW, r.range(-0.34, 0.34) * topD); ac.push(mat(x, b.base + y, z, b.rot, r.range(1.4, 3.6), r.range(1, 1.9), r.range(1.4, 2.8))); }
    if (b.h < 34 && r.chance(0.3)) { const [x, z] = local(b, r.range(-0.25, 0.25) * topW, r.range(-0.25, 0.25) * topD); tanks.push(mat(x, b.base + y, z, 0, 1, 1, 1)); }
    { const [x, z] = local(b, r.range(-0.2, 0.2) * topW, r.range(-0.2, 0.2) * topD); trims.push(mat(x, b.base + y, z, b.rot, 3.4, 2.9, 4.4)); }
    // Real balcony geometry on residential façades
    if (b.style === 3 && b.h < 48) { const n = Math.max(1, Math.floor(b.w / 3.3 + 0.5)), bay = b.w / n, fl = Math.floor(b.h / 3.4); for (let f = 1; f < fl; f++) for (let i = 0; i < n; i++) if ((i + Math.floor(b.seed * 10)) % 2 === 0) for (const s of [-1, 1]) { const u = (i + 0.5) * bay - b.w / 2, [x, z] = local(b, u, s * (b.d / 2 + 0.6)); slabs.push(mat(x, b.base + f * 3.4 + 0.42, z, b.rot, bay * 0.86, 0.14, 1.2)); const [x2, z2] = local(b, u, s * (b.d / 2 + 1.17)); rails.push(mat(x2, b.base + f * 3.4 + 0.56, z2, b.rot, bay * 0.86, 0.95, 0.05)); } }
    if (b.style === 1 || b.style === 4) { const n = Math.max(2, Math.round(b.w / 6.2)); if (b.h < 55) for (let i = 0; i <= n; i++) for (const s of [-1, 1]) { const [x, z] = local(b, (i / n - 0.5) * (b.w - 0.5), s * (b.d / 2 + 0.12)); fins.push(mat(x, b.base, z, b.rot, 0.45, b.h, 0.34)); } }
  }
  const g = unit(), im = instanced(g, facade(), boxes.map(b => b.m)); im.name = 'buildings';
  g.setAttribute('iA', new THREE.InstancedBufferAttribute(new Float32Array(boxes.flatMap(b => b.a)), 4)); g.setAttribute('iB', new THREE.InstancedBufferAttribute(new Float32Array(boxes.flatMap(b => b.b)), 4)); root.add(im);
  const con = concrete(0.2, 0x8a867d), put = (m: THREE.InstancedMesh) => { root.add(m); return m; }; const mT = put(instanced(unit(), con, trims)), mS = put(instanced(unit(), con, slabs, false)), mF = put(instanced(unit(), con, fins, false));
  const mR = put(instanced(unit(), prop(0x232629, 0.5, 0.6, 1), rails, false));
  const unitAc = mergeGeometries([new THREE.BoxGeometry(1, 1, 1).translate(0, 0.5, 0), new THREE.CylinderGeometry(0.3, 0.3, 0.12, 12).translate(0, 1.04, 0)])!; const mA = put(instanced(unitAc, prop(0x6d7175, 0.55, 0.5, 0.5), ac));
  const tank = mergeGeometries([new THREE.CylinderGeometry(1.5, 1.5, 2.6, 14).translate(0, 3.2, 0), new THREE.ConeGeometry(1.7, 0.9, 14).translate(0, 4.9, 0), ...[-1, 1].flatMap(a => [-1, 1].map(b => new THREE.BoxGeometry(0.14, 2, 0.14).translate(a, 1, b)))])!; const mK = put(instanced(tank, prop(0x4b3a2c, 0.9, 0, 0.5), tanks));
  const mM = put(instanced(new THREE.CylinderGeometry(0.12, 0.35, 1, 6).translate(0, 0.5, 0), prop(0x55585c, 0.5, 0.7, 0.3), masts));
  const meshes = [im, mT, mS, mF, mR, mA, mK, mM], src = lists.map((l, i) => (i ? l : l.map(q => q.m)) as THREE.Matrix4[]); from.push(lists.map(l => l.length));
  /** Lower every part of one building by k (0 standing, 1 gone), leaning and breaking up as it goes. */
  const drop = (id: number, k: number, rising = false) => { const b = city.buildings[id], a = Math.sin(id * 7.1) > 0 ? 1 : -1, piv = new THREE.Matrix4().makeTranslation(b.x, b.base, b.z), inv = piv.clone().invert(), tilt = new THREE.Matrix4().makeRotationFromEuler(rising ? new THREE.Euler() : new THREE.Euler(0.13 * k * a, 0, 0.17 * k * Math.cos(id))), m = new THREE.Matrix4(); meshes.forEach((me, l) => { for (let i = from[id][l]; i < from[id + 1][l]; i++) { if (k >= 1) m.makeScale(0, 0, 0); else { m.copy(piv).multiply(tilt).multiply(inv).multiply(src[l][i]); const loose = l > 1 && !rising ? k * k * 5 * Math.sin(i * 12.9) : 0; m.elements[12] += loose; m.elements[13] -= k * k * (b.h + 26) * (l ? 1.04 : 1); m.elements[14] += loose * 0.7; } if (k <= 0) m.copy(src[l][i]); me.setMatrixAt(i, m); } const n = from[id + 1][l] - from[id][l]; if (n) { me.instanceMatrix.addUpdateRange(from[id][l] * 16, n * 16); me.instanceMatrix.needsUpdate = true; } }); };
  return { mesh: im, beacons, tops, drop, shaft };
}

/** Road ribbons that follow the terrain, with junction fans and bridge decks. */
export function buildRoads(root: THREE.Group) {
  const pos: number[] = [], aR: number[] = [], idx: number[] = []; const corners: [number, number, number][][] = city.nodes.map(() => []); const cut = (e: number) => city.edges[e].width * 0.5 + 3.4;
  for (const E of city.edges) {
    const A = city.nodes[E.a], B = city.nodes[E.b], dx = (B.x - A.x) / E.len, dz = (B.z - A.z) / E.len, c = cut(E.id), n = E.bridge ? 24 : 16, half = E.width / 2, base = pos.length / 3;
    for (let i = 0; i <= n; i++) { const s = c + (E.len - 2 * c) * i / n, t = s / E.len; for (let k = 0; k <= 6; k++) { const o = (k / 6 - 0.5) * E.width, x = A.x + dx * s - dz * o, z = A.z + dz * s + dx * o; const y = E.bridge ? roadH(E.id, t) : groundH(x, z) + 0.12; pos.push(x, y + 0.05 * (1 - (2 * k / 6 - 1) ** 2), z); aR.push(o, s - c, E.width, E.len - 2 * c); if ((i === 0 || i === n) && (k === 0 || k === 6)) corners[i === 0 ? E.a : E.b].push([x, y, z]); } }
    for (let i = 0; i < n; i++) for (let k = 0; k < 6; k++) { const a = base + i * 7 + k; idx.push(a, a + 1, a + 7, a + 1, a + 8, a + 7); }
    void half;
  }
  city.nodes.forEach((N, i) => { const c = corners[i]; if (c.length < 3) return; c.sort((p, q) => Math.atan2(p[2] - N.z, p[0] - N.x) - Math.atan2(q[2] - N.z, q[0] - N.x)); const b = pos.length / 3; pos.push(N.x, groundH(N.x, N.z) + 0.17, N.z); aR.push(0, 0, 12, 0); c.forEach(p => { pos.push(p[0], p[1] + 0.004, p[2]); aR.push(0, 0, 12, 0); }); c.forEach((_, k) => idx.push(b, b + 1 + ((k + 1) % c.length), b + 1 + k)); });
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('aR', new THREE.Float32BufferAttribute(aR, 4)); g.setIndex(idx); g.computeVertexNormals();
  const N = g.attributes.normal; let flip = 0; for (let i = 0; i < 50; i++) flip += N.getY(i); if (flip < 0) { for (let i = 0; i < idx.length; i += 3) { const t = idx[i]; idx[i] = idx[i + 1]; idx[i + 1] = t; } g.setIndex(idx); g.computeVertexNormals(); }
  const m = road(); m.side = THREE.DoubleSide; const mesh = new THREE.Mesh(g, m); mesh.receiveShadow = true; mesh.name = 'roads'; root.add(mesh);
}
export function buildBlocks(root: THREE.Group) {
  const pos: number[] = [], aP: number[] = [], idx: number[] = []; const widthOf = (a: [number, number], b: [number, number]) => { for (const E of city.edges) { const A = city.nodes[E.a], B = city.nodes[E.b]; if ((Math.hypot(A.x - a[0], A.z - a[1]) < 1 && Math.hypot(B.x - b[0], B.z - b[1]) < 1) || (Math.hypot(B.x - a[0], B.z - a[1]) < 1 && Math.hypot(A.x - b[0], A.z - b[1]) < 1)) return E.width / 2; } return 4; };
  for (const bl of city.blocks) {
    const q = bl.quad, ins = [0, 1, 2, 3].map(i => widthOf(q[i], q[(i + 1) % 4])); // offset each side inward, intersect
    const line = (i: number) => { const a = q[i], b = q[(i + 1) % 4], l = Math.hypot(b[0] - a[0], b[1] - a[1]), nx = -(b[1] - a[1]) / l, nz = (b[0] - a[0]) / l; return { x: a[0] + nx * ins[i], z: a[1] + nz * ins[i], dx: (b[0] - a[0]) / l, dz: (b[1] - a[1]) / l }; };
    const L = [0, 1, 2, 3].map(line), c = [0, 1, 2, 3].map(i => { const p = L[(i + 3) % 4], r = L[i], den = p.dx * r.dz - p.dz * r.dx, t = ((r.x - p.x) * r.dz - (r.z - p.z) * r.dx) / den; return [p.x + p.dx * t, p.z + p.dz * t]; });
    const n = 12, base = pos.length / 3, w = Math.hypot(c[1][0] - c[0][0], c[1][1] - c[0][1]), d = Math.hypot(c[3][0] - c[0][0], c[3][1] - c[0][1]), green = bl.use === 'park' || bl.use === 'school' || (bl.id * 7) % 5 < 2 ? 1 : 0;
    const bil = (u: number, v: number) => [(c[0][0] * (1 - u) + c[1][0] * u) * (1 - v) + (c[3][0] * (1 - u) + c[2][0] * u) * v, (c[0][1] * (1 - u) + c[1][1] * u) * (1 - v) + (c[3][1] * (1 - u) + c[2][1] * u) * v];
    for (let j = 0; j <= n; j++) for (let i = 0; i <= n; i++) { const u = i / n, v = j / n, [x, z] = bil(u, v); pos.push(x, groundH(x, z) + 0.3, z); aP.push(Math.min(u * w, (1 - u) * w, v * d, (1 - v) * d), green, 0); }
    for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) { const a = base + j * (n + 1) + i; idx.push(a, a + n + 1, a + 1, a + 1, a + n + 1, a + n + 2); }
    // Kerb face
    for (let s = 0; s < 4; s++) { const b0 = pos.length / 3; for (let i = 0; i <= n; i++) { const t = i / n, a = c[s], b = c[(s + 1) % 4], x = a[0] + (b[0] - a[0]) * t, z = a[1] + (b[1] - a[1]) * t, y = groundH(x, z); pos.push(x, y + 0.3, z, x, y - 0.5, z); aP.push(0, 0, 0, 0, 0, 0); } for (let i = 0; i < n; i++) { const a = b0 + i * 2; idx.push(a, a + 2, a + 1, a + 1, a + 2, a + 3); } }
  }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('aP', new THREE.Float32BufferAttribute(aP, 3)); g.setIndex(idx); g.computeVertexNormals(); const m = pavement(); m.side = THREE.DoubleSide; const mesh = new THREE.Mesh(g, m); mesh.receiveShadow = true; root.add(mesh);
}
export function buildTerrain(root: THREE.Group) {
  const axis = (c: number, inner: number, step: number, far: number) => { const a: number[] = []; for (let v = -inner; v <= inner; v += step) a.push(c + v); let s = step, v = inner; while (v < far) { s *= 1.12; v += s; a.push(c + v); a.unshift(c - v); } return a; };
  const X = axis(0, 700, 9, 4200), Z = axis(-60, 760, 9, 4300), pos = new Float32Array(X.length * Z.length * 3), idx: number[] = [];
  for (let j = 0, k = 0; j < Z.length; j++) for (let i = 0; i < X.length; i++) { const x = X[i], z = Z[j]; let y = groundH(x, z); const a = Math.abs(x - riverX(z)); if (Math.abs(x) < 640 && z > -640 && z < 600 && a > 38) y -= 0.35; pos[k++] = x; pos[k++] = y; pos[k++] = z; }
  for (let j = 0; j < Z.length - 1; j++) for (let i = 0; i < X.length - 1; i++) { const a = j * X.length + i; idx.push(a, a + X.length, a + 1, a + 1, a + X.length, a + X.length + 1); }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(pos, 3)); g.setIndex(idx); g.computeVertexNormals(); const mesh = new THREE.Mesh(g, terrain()); mesh.receiveShadow = true; root.add(mesh);
}
/** Bridges: deck edge, parapets, piers. Each can be dropped when it collapses. */
export function buildBridges(root: THREE.Group) {
  const out = new Map<number, THREE.Group>(); const con = concrete(0.1, 0x8d8980), steel = prop(0x30363b, 0.45, 0.7, 1);
  for (const E of city.edges) if (E.bridge) {
    const g = new THREE.Group(), n = 14, A = city.nodes[E.a], B = city.nodes[E.b], ry = -Math.atan2(B.z - A.z, B.x - A.x);
    for (let i = 0; i < n; i++) { const t = (i + 0.5) / n, p = edgePoint(E.id, t), y = roadH(E.id, t), seg = new THREE.Group(); seg.position.set(p.x, y, p.z); seg.rotation.y = ry; seg.rotation.z = Math.cos(Math.PI * t) * 2.2 * Math.PI / E.len; const L = E.len / n + 0.08; const deck = new THREE.Mesh(new THREE.BoxGeometry(L, 1.3, E.width + 3.4), con); deck.position.y = -0.72; seg.add(deck); for (const s of [-1, 1]) { const walk = new THREE.Mesh(new THREE.BoxGeometry(L, 0.24, 1.7), con); walk.position.set(0, 0.06, s * (E.width / 2 + 0.85)); seg.add(walk); const rail = new THREE.Mesh(new THREE.BoxGeometry(L, 0.1, 0.1), steel); rail.position.set(0, 1.2, s * (E.width / 2 + 1.6)); seg.add(rail); for (let q = 0; q < 3; q++) { const post = new THREE.Mesh(new THREE.BoxGeometry(0.08, 1.1, 0.08), steel); post.position.set((q / 3 - 0.33) * L, 0.65, s * (E.width / 2 + 1.6)); seg.add(post); } } seg.traverse(o => { o.castShadow = true; o.receiveShadow = true; }); bake(seg); seg.userData = { t, home: seg.position.clone(), rot: seg.rotation.clone() }; g.add(seg); }
    for (const t of [0.33, 0.67]) { const p = edgePoint(E.id, t), pier = new THREE.Mesh(new RoundedBoxGeometry(2.4, 11, E.width + 1, 3, 1), con); pier.position.set(p.x, roadH(E.id, t) - 6.6, p.z); pier.rotation.y = ry; pier.castShadow = true; root.add(pier); }
    root.add(g); out.set(E.id, g);
  }
  return out;
}
export function buildLamps(root: THREE.Group) {
  const L = lamps(), post = mergeGeometries([new THREE.CylinderGeometry(0.07, 0.12, 8, 7).translate(0, 4, 0), new THREE.BoxGeometry(2.1, 0.1, 0.1).translate(1, 8, 0), new THREE.CylinderGeometry(0.22, 0.26, 0.5, 8).translate(0, 0.25, 0)])!;
  const ms = L.map(l => mat(l.x, city.edges[l.edge].bridge ? roadH(l.edge, l.t) : groundH(l.x, l.z) + 0.25, l.z, l.rot)); root.add(instanced(post, prop(0x2b2f33, 0.5, 0.7, 1.2), ms, false));
  const head = new THREE.BoxGeometry(0.75, 0.13, 0.3).translate(1.8, 7.9, 0);
  const hm = patch(new THREE.MeshStandardMaterial({ color: 0x222222 }), 'lamp', { emissive: 'totalEmissiveRadiance+=vec3(1.,.66,.34)*9.*uNight*power(districtAt(vW.xz));' }); root.add(instanced(head, hm, ms, false));
  // Soft volumetric cone under each lamp, additive and cheap
  const cone = new THREE.ConeGeometry(3.6, 7.7, 14, 1, true).translate(1.8, 4, 0);
  const cm = patch(new THREE.MeshBasicMaterial({ color: 0x000000, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide }), 'lampcone', { vPars: 'varying float vH;', vMain: 'vH=position.y/7.8;', pars: 'varying float vH;', color: 'diffuseColor.rgb=vec3(1.,.62,.3)*pow(clamp(vH,0.,1.),2.2)*.075*uNight*power(districtAt(vW.xz))*(.4+uWet);' }); const cones = instanced(cone, cm, ms, false); cones.receiveShadow = false; cones.name = 'volumetric'; root.add(cones); return L;
}
function leafTexture() {
  const c = document.createElement('canvas'); c.width = c.height = 256; const g = c.getContext('2d')!, r = new Rng(5);
  for (let i = 0; i < 520; i++) { const a = r.next() * 6.28, d = Math.sqrt(r.next()) * 112, x = 128 + Math.cos(a) * d, y = 128 + Math.sin(a) * d, l = 26 + r.next() * 34; g.save(); g.translate(x, y); g.rotate(r.next() * 6.28); g.fillStyle = `hsl(${88 + r.next() * 34},${30 + r.next() * 22}%,${l * 0.62}%)`; g.beginPath(); g.ellipse(0, 0, 5 + r.next() * 7, 2.6 + r.next() * 3, 0, 0, 7); g.fill(); g.restore(); }
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4; return t;
}
export function buildTrees(root: THREE.Group) {
  const r = new Rng(77), at: { x: number; z: number; s: number }[] = [];
  for (const l of lamps()) if (r.chance(0.42) && !city.edges[l.edge].bridge) { const p = edgePoint(l.edge, Math.min(0.9, l.t + 0.08)), E = city.edges[l.edge], A = city.nodes[E.a], B = city.nodes[E.b], o = (E.width / 2 + 1.5) * l.side; at.push({ x: p.x - (B.z - A.z) / E.len * o, z: p.z + (B.x - A.x) / E.len * o, s: r.range(0.7, 1.1) }); }
  for (const b of city.blocks) if (b.use === 'park' || b.use === 'school') { const cx = b.quad.reduce((s, q) => s + q[0], 0) / 4, cz = b.quad.reduce((s, q) => s + q[1], 0) / 4; for (let i = 0; i < 26; i++) { const x = cx + r.range(-32, 32), z = cz + r.range(-32, 32); if (b.use === 'school' && Math.abs(x - cx) < 25 && Math.abs(z - cz) < 20) continue; at.push({ x, z, s: r.range(0.9, 1.6) }); } }
  for (let i = 0; i < 1500; i++) { const a = r.next() * 6.283, d = r.range(680, 1500), x = Math.cos(a) * d, z = Math.sin(a) * d - 40; if (Math.abs(x - riverX(z)) < 85 || (z < DAM_Z + 60 && Math.abs(x - riverX(z)) < 480)) continue; at.push({ x, z, s: r.range(1.3, 2.6) }); }
  const trunk = new THREE.CylinderGeometry(0.12, 0.26, 4, 6).translate(0, 2, 0); root.add(instanced(trunk, prop(0x3a2d22, 0.95, 0, 1), at.map(t => mat(t.x, groundH(t.x, t.z), t.z, t.x, t.s, t.s, t.s)), false));
  const cards: THREE.BufferGeometry[] = []; const cr = new Rng(9); for (let i = 0; i < 9; i++) { const p = new THREE.PlaneGeometry(3.5, 3.5); p.rotateX(cr.range(-0.9, 0.9)); p.rotateY(cr.range(0, 6.28)); const ox = cr.range(-1, 1), oy = 4.7 + cr.range(-1.1, 1.5), oz = cr.range(-1, 1); p.translate(ox, oy, oz); const n = p.attributes.normal, q = p.attributes.position; for (let k = 0; k < n.count; k++) { const v = new THREE.Vector3(q.getX(k), (q.getY(k) - 4.4) * 1.1 + 0.4, q.getZ(k)).normalize(); n.setXYZ(k, v.x, v.y, v.z); } cards.push(p); }
  const m = new THREE.MeshStandardMaterial({ map: leafTexture(), alphaTest: 0.42, side: THREE.DoubleSide, roughness: 0.75 });
  patch(m, 'leaf', { vMain: '{vec3 ip=(instanceMatrix*vec4(0.,0.,0.,1.)).xyz;float k=max(0.,position.y-3.)*.05*uWind;transformed.x+=k*(sin(uTime*2.3+ip.x*.13+position.y)+.5*sin(uTime*5.1+ip.z*.4+position.x*2.));transformed.z+=k*.6*sin(uTime*1.9+ip.z*.17);}',
    // Thin-leaf subsurface: light passing through from behind
    emissive: 'totalEmissiveRadiance+=diffuseColor.rgb*(streetLight(vW,1.)*2.2+vec3(.35,.5,.2)*uFlash*.6);{vec3 vd=normalize(vViewPosition);totalEmissiveRadiance+=diffuseColor.rgb*vec3(.5,.7,.25)*pow(clamp(1.-abs(dot(normal,vd)),0.,1.),2.)*.12;}' });
  const leaves = instanced(mergeGeometries(cards)!, m, at.map(t => mat(t.x, groundH(t.x, t.z), t.z, t.z, t.s, t.s, t.s))); leaves.name = 'foliage'; root.add(leaves);
  // Grass tufts in parks
  const blade = mergeGeometries([0, 1.05, 2.1].map(a => new THREE.PlaneGeometry(0.9, 0.55).translate(0, 0.27, 0).rotateY(a)))!; const gl: THREE.Matrix4[] = []; for (const b of city.blocks) if (b.use === 'park') { const cx = b.quad.reduce((s, q) => s + q[0], 0) / 4, cz = b.quad.reduce((s, q) => s + q[1], 0) / 4; for (let i = 0; i < 1400; i++) { const x = cx + r.range(-35, 35), z = cz + r.range(-35, 35); gl.push(mat(x, groundH(x, z) + 0.28, z, r.next() * 6, r.range(0.7, 1.4), r.range(0.6, 1.3), 1)); } }
  const c = document.createElement('canvas'); c.width = 128; c.height = 64; const g = c.getContext('2d')!; for (let i = 0; i < 90; i++) { const x = r.next() * 128; g.strokeStyle = `hsl(${85 + r.next() * 25},35%,${16 + r.next() * 16}%)`; g.lineWidth = 1.6; g.beginPath(); g.moveTo(x, 64); g.quadraticCurveTo(x + r.range(-6, 6), 34, x + r.range(-14, 14), r.range(2, 30)); g.stroke(); } const gt = new THREE.CanvasTexture(c); gt.colorSpace = THREE.SRGBColorSpace;
  root.add(instanced(blade, patch(new THREE.MeshStandardMaterial({ map: gt, alphaTest: 0.35, side: THREE.DoubleSide, roughness: 0.9 }), 'grass', { vMain: 'transformed.x+=position.y*.25*uWind*sin(uTime*2.+instanceMatrix[3].x);', emissive: 'totalEmissiveRadiance+=diffuseColor.rgb*streetLight(vW,1.)*2.;' }), gl, false));
}
/** Landmark buildings, each modelled for what it does. */
export function buildFacilities(root: THREE.Group) {
  const con = concrete(0.14, 0xb0aca2), dark = prop(0x2a2e33, 0.5, 0.5, 1.4), steel = prop(0x7d858c, 0.4, 0.8, 1.2), white = concrete(0.1, 0xd8d6cf); const box = (g: THREE.Group, m: THREE.Material, w: number, h: number, d: number, x: number, y: number, z: number, ry = 0) => { const o = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), m); o.position.set(x, y + h / 2, z); o.rotation.y = ry; o.castShadow = o.receiveShadow = true; g.add(o); return o; };
  const cyl = (g: THREE.Group, m: THREE.Material, r1: number, r2: number, h: number, x: number, y: number, z: number, n = 16) => { const o = new THREE.Mesh(new THREE.CylinderGeometry(r1, r2, h, n), m); o.position.set(x, y + h / 2, z); o.castShadow = true; g.add(o); return o; };
  const wins: { m: THREE.Matrix4; a: number[]; b: number[] }[] = []; const groups: Record<string, THREE.Group> = {};
  const block = (f: any, w: number, h: number, d: number, ou: number, ov: number, y: number, style: number, late = 0.7) => { const [x, z] = local(f, ou, ov); wins.push({ m: mat(x, groundH(f.x, f.z) + 0.1 + y, z, f.rot, w, h, d), a: [style, (f.x * 0.013) % 1, f.district, late], b: [w, h, d, y] }); };
  for (const f of city.facilities) {
    const g = new THREE.Group(); g.position.set(f.x, groundH(f.x, f.z) + 0.3, f.z); g.rotation.y = f.rot; g.name = f.key; groups[f.key] = g;
    const sign = (t: string, col: string, x: number, y: number, z: number, w = 12) => { const c = document.createElement('canvas'); c.width = 512; c.height = 96; const q = c.getContext('2d')!; q.fillStyle = '#05070a'; q.fillRect(0, 0, 512, 96); q.fillStyle = col; q.font = '700 58px "Big Shoulders Display", Arial Narrow, sans-serif'; q.textAlign = 'center'; q.fillText(t, 256, 68); const tx = new THREE.CanvasTexture(c); tx.colorSpace = THREE.SRGBColorSpace; const m = new THREE.Mesh(new THREE.PlaneGeometry(w, w * 96 / 512), new THREE.MeshStandardMaterial({ map: tx, emissive: 0xffffff, emissiveMap: tx, emissiveIntensity: 2.2, roughness: 0.4 })); m.position.set(x, y, z); m.name = 'sign'; g.add(m); };
    if (f.kind === 'hospital') { block(f, 46, 27.2, 17, 0, -13, 0, 1, 0.86); block(f, 17, 40.8, 18, -14, 6, 0, 1, 0.86); block(f, 27, 6.8, 20, 9, 8, 0, 0, 0.95); box(g, con, 12, 0.5, 10, 9, 4.2, 23); for (const x of [4, 14]) box(g, steel, 0.4, 4.2, 0.4, x, 0, 27); const pad = cyl(g, con, 7.5, 7.5, 0.6, 6, 27.1, -13, 32); pad.castShadow = false; const H = document.createElement('canvas'); H.width = H.height = 128; const q = H.getContext('2d')!; q.strokeStyle = q.fillStyle = '#e8e4d8'; q.lineWidth = 6; q.beginPath(); q.arc(64, 64, 56, 0, 7); q.stroke(); q.font = '700 74px Arial'; q.textAlign = 'center'; q.fillText('H', 64, 91); const ht = new THREE.Mesh(new THREE.CircleGeometry(7.4, 32), new THREE.MeshStandardMaterial({ map: new THREE.CanvasTexture(H), transparent: true })); ht.rotation.x = -Math.PI / 2; ht.position.set(6, 27.8, -13); g.add(ht); sign('MERIDIAN GENERAL', '#ff5a4a', 9, 8.4, 18.2, 20); box(g, dark, 6, 3, 3, 26, 0, 10); }
    else if (f.kind === 'substation') { for (let i = 0; i < 3; i++) { const x = -16 + i * 14; box(g, dark, 6, 4.4, 4, x, 0.6, 4); for (let k = 0; k < 6; k++) box(g, steel, 0.3, 3.4, 3.6, x - 4 + (k > 2 ? 5 : 0) + k * 0.55, 1, 4); for (let k = -1; k <= 1; k++) { for (let j = 0; j < 5; j++) cyl(g, prop(0x6b3f2c, 0.35, 0, 1), 0.3, 0.42, 0.34, x + k * 1.8, 5 + j * 0.42, 4, 12); } } for (const z of [-14, -4, 16]) { for (const x of [-26, -9, 9, 26]) { box(g, steel, 0.4, 12, 0.4, x, 0, z); } box(g, steel, 53, 0.5, 0.5, 0, 11.6, z); for (let x = -22; x <= 22; x += 5.5) for (let j = 0; j < 4; j++) cyl(g, dark, 0.26, 0.26, 0.24, x, 10.2 + j * 0.34, z, 10); } for (let x = -22; x <= 22; x += 5.5) { const c = new THREE.QuadraticBezierCurve3(new THREE.Vector3(x, 10.2, -14), new THREE.Vector3(x, 8.6, 1), new THREE.Vector3(x, 10.2, 16)); const l = new THREE.Mesh(new THREE.TubeGeometry(c, 16, 0.05, 4), dark); g.add(l); } block(f, 14, 6.8, 9, -18, 22, 0, 4, 0.8); for (const [w, d, x, z] of [[62, 0.1, 0, 30], [62, 0.1, 0, -28], [0.1, 58, 31, 1], [0.1, 58, -31, 1]]) { const fe = box(g, new THREE.MeshStandardMaterial({ color: 0x8b9299, transparent: true, opacity: 0.28, metalness: 0.6, roughness: 0.5 }), w, 2.6, d, x, 0, z); fe.castShadow = false; } }
    else if (f.kind === 'pump') { block(f, 24, 10.2, 15, 0, -4, 0, 2, 0.7); for (const x of [-7, 0, 7]) { const p = cyl(g, prop(0x2f6b72, 0.4, 0.5, 1.4), 1.3, 1.3, 14, x, 0, 13, 20); p.rotation.x = Math.PI / 2; p.position.y = 1.9; const v = new THREE.Mesh(new THREE.TorusGeometry(0.9, 0.12, 8, 20), prop(0xb3372c, 0.5, 0.3, 1.4)); v.position.set(x, 4, 12); v.rotation.x = Math.PI / 2; g.add(v); } sign(f.key === 'pumpA' ? 'OLD QUAY PUMPS' : 'LOWFIELD PUMPS', '#6fe3ea', 0, 8.4, 3.7, 14); }
    else if (f.kind === 'depot') { box(g, prop(0x57626b, 0.55, 0.4, 1), 48, 9, 24, 0, 0, -12); for (let i = 0; i < 6; i++) box(g, prop(0x23292e, 0.5, 0.4, 2), 5.6, 5, 0.2, -19 + i * 7.6, 0, 0.12); for (let i = 0; i < 9; i++) box(g, prop([0x8a3b2a, 0x2c5a6e, 0x6e6a3a][i % 3], 0.6, 0.35, 1.6), 6, 2.6, 2.5, -20 + (i % 5) * 9, i > 4 ? 2.6 : 0, 22); for (const x of [18, 24]) cyl(g, white, 2.6, 2.6, 6, x, 0, 12, 24); sign('LOGISTICS DEPOT', '#ffc46b', 0, 7.6, 0.3, 18); }
    else if (f.kind === 'firestation') { block(f, 34, 10.2, 18, 0, -8, 0, 2, 0.8); for (let i = 0; i < 4; i++) box(g, prop(0x9b2a20, 0.45, 0.2, 2.4), 5, 4.6, 0.25, -10.5 + i * 7, 0, 1.1); block(f, 6, 20.4, 6, 18, -10, 0, 2, 0.4); sign('FIRE STATION 7', '#ff6a4d', 0, 8.3, 1.3, 15); }
    else if (f.kind === 'shelter') { const c = new THREE.Mesh(new THREE.CylinderGeometry(17, 17, 46, 40, 1, false, 0, Math.PI), prop(0xaeb4b8, 0.4, 0.55, 1)); c.rotation.z = Math.PI / 2; c.rotation.y = 0; c.scale.set(0.62, 1, 1); c.position.y = 0; c.rotation.x = 0; g.add(c); c.castShadow = true; block(f, 46, 3.4, 10, 0, 21, 0, 0, 0.95); for (let i = 0; i < 5; i++) { const t = new THREE.Mesh(new THREE.ConeGeometry(4.2, 4.4, 4), patch(new THREE.MeshStandardMaterial({ color: 0xd9d2bd, roughness: 0.9 }), 'tent', { emissive: 'totalEmissiveRadiance+=vec3(1.,.62,.3)*.16*uNight;' })); t.position.set(-22 + i * 10, 2.2, -25); t.rotation.y = Math.PI / 4; g.add(t); } sign(f.key === 'shelterE' ? 'FIELD CLINIC' : 'SHELTER', '#8df0b8', 0, 5, 26.2, 14); }
    else if (f.kind === 'tower') { for (let k = 0; k < 9; k++) { const y = k * 7, r = 5.5 * (1 - k / 10), r2 = 5.5 * (1 - (k + 1) / 10); for (let i = 0; i < 4; i++) { const a = i * Math.PI / 2 + 0.78, b = a + Math.PI / 2; const bar = (p: THREE.Vector3, q: THREE.Vector3, w = 0.16) => { const o = new THREE.Mesh(new THREE.CylinderGeometry(w, w, p.distanceTo(q), 5), k % 2 ? prop(0xc9ccd0, 0.5, 0.4, 0.4) : prop(0xa83226, 0.5, 0.4, 0.4)); o.position.copy(p).add(q).multiplyScalar(0.5); o.quaternion.setFromUnitVectors(UP, q.clone().sub(p).normalize()); o.castShadow = true; g.add(o); }; const p1 = new THREE.Vector3(Math.cos(a) * r, y, Math.sin(a) * r), p2 = new THREE.Vector3(Math.cos(a) * r2, y + 7, Math.sin(a) * r2), p3 = new THREE.Vector3(Math.cos(b) * r2, y + 7, Math.sin(b) * r2); bar(p1, p2, 0.2); bar(p1, p3, 0.09); bar(p2, p3, 0.09); } } cyl(g, steel, 0.12, 0.2, 14, 0, 63, 0, 6); for (let i = 0; i < 5; i++) { const d = new THREE.Mesh(new THREE.SphereGeometry(1.7, 18, 10, 0, 6.3, 0, 1.1), white); d.position.set(Math.cos(i * 1.3) * 2, 40 + i * 3.6, Math.sin(i * 1.3) * 2); d.rotation.set(1.57, 0, -i * 1.3 + 1.57); g.add(d); } block(f, 12, 3.4, 8, 14, 12, 0, 1, 0.8); }
    else if (f.kind === 'command') { block(f, 42, 17, 26, 0, -4, 0, 0, 0.98); block(f, 24, 6.8, 14, 0, -4, 17, 0, 0.98); for (let i = 0; i < 3; i++) { const d = new THREE.Mesh(new THREE.SphereGeometry(2.2, 20, 10, 0, 6.3, 0, 1.15), white); d.position.set(-14 + i * 5, 19, 5); d.rotation.x = -0.8; g.add(d); } sign('EMERGENCY OPERATIONS', '#9fdcff', 0, 14.8, 9.3, 24); }
    else if (f.kind === 'school') { block(f, 44, 10.2, 13, 0, -10, 0, 2, 0.6); block(f, 13, 10.2, 22, -16, 8, 0, 2, 0.6); block(f, 7, 17, 7, 0, -3, 0, 2, 0.6); sign('OLD QUAY SCHOOL', '#ffe2a8', 9, 8.6, -3.2, 14); }
    root.add(g); bake(g);
  }
  const g = unit(), im = instanced(g, facade(), wins.map(w => w.m)); g.setAttribute('iA', new THREE.InstancedBufferAttribute(new Float32Array(wins.flatMap(b => b.a)), 4)); g.setAttribute('iB', new THREE.InstancedBufferAttribute(new Float32Array(wins.flatMap(b => b.b)), 4)); root.add(im); return groups;
}
/** Overhead power lines strung as catenaries from the substation to the radio tower. */
export function buildPylons(root: THREE.Group) {
  const a = facility('substation'), b = facility('tower'), n = 5, steel = prop(0x6a7278, 0.45, 0.8, 0.8), tops: THREE.Vector3[][] = [];
  for (let i = 0; i <= n; i++) { const x = a.x + 30 + (b.x - a.x - 48) * i / n, z = a.z - 6 + (b.z - a.z + 20) * i / n, y = groundH(x, z), g = new THREE.Group(); g.position.set(x, y, z); g.rotation.y = Math.atan2(b.x - a.x, b.z - a.z); for (const s of [-1, 1]) for (const t of [-1, 1]) { const o = new THREE.Mesh(new THREE.CylinderGeometry(0.1, 0.16, 33, 5), steel); o.position.set(s * 1.4, 16.5, t * 1.4); o.rotation.z = s * 0.055; o.rotation.x = -t * 0.055; g.add(o); } for (const h of [24, 28, 32]) { const o = new THREE.Mesh(new THREE.BoxGeometry(h === 28 ? 15 : 11, 0.3, 0.3), steel); o.position.y = h; g.add(o); } g.traverse(o => (o.castShadow = true)); root.add(g); bake(g); g.updateMatrixWorld(); tops.push([24, 28, 32].flatMap(h => [-1, 1].map(s => new THREE.Vector3(s * (h === 28 ? 7 : 5), h - 0.8, 0).applyMatrix4(g.matrixWorld)))); }
  const pts: number[] = []; for (let i = 0; i < n; i++) for (let k = 0; k < 6; k++) { const p = tops[i][k], q = tops[i + 1][k]; for (let s = 0; s < 12; s++) for (const t of [s / 12, (s + 1) / 12]) pts.push(p.x + (q.x - p.x) * t, p.y + (q.y - p.y) * t - 4 * 3.2 * t * (1 - t), p.z + (q.z - p.z) * t); }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3)); const m = new THREE.LineBasicMaterial({ color: 0x11151a, transparent: true, opacity: 0.85 }); root.add(new THREE.LineSegments(g, m));
}
export { U, plain };
