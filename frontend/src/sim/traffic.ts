/**
 * Road rules for the crews: keep right, keep a gap, one vehicle in a junction at a time, pass parked vehicles down the middle, park in a free kerb slot.
 * Used by the stories and free play. The published experiments run without it, so their numbers stay comparable.
 */
import { city } from './geo';
import type { Leg, Place } from './nav';
import type { Role } from './types';

export const HALF: Record<Role, number> = { fire: 4.75, ambulance: 3.2, engineer: 3.8, logistics: 3.8, boat: 4, commander: 0, drone: 0 };
export const WIDE: Record<Role, number> = { fire: 1.3, ambulance: 1.25, engineer: 1.25, logistics: 1.25, boat: 1.45, commander: 0, drone: 0 };
/** Distance from the centre line to the lane, where crews both drive and park. */
export const laneOf = (edge: number) => (city.edges[edge].width > 14 ? 3.9 : 2.75);
const GAP = 1.2, END = 12.5, STOP = 12.5;

/** What one vehicle can see of another. */
export interface Car { id: string; idx: number; role: Role; place: Place; legs: Leg[]; speed: number; dir: number; lat: number; want: number; slot: { edge: number; s: number; dir: number } | null; hold: number; away: boolean }
export const onRoad = (c: Car) => c.role !== 'drone' && c.role !== 'commander' && !c.away;
export class Traffic {
  units: Car[] = []; private busy = new Map<number, { id: string; until: number }>(); /** Times a vehicle had to squeeze through because everybody was waiting for everybody. */ forced = 0;
  others(me: Car) { return this.units.filter(o => o !== me && onRoad(o)); }

  /** Free kerb slot nearest to where the crew wants to stop, on its own side of the road and ahead of it. */
  park(me: Car, edge: number, goal: number, s: number, dir: number, ahead = true): number | null {
    const len = city.edges[edge].len, taken: [number, number][] = [];
    for (const o of this.others(me)) { if (o.slot && o.slot.edge === edge && o.slot.dir === dir) taken.push([o.slot.s, HALF[o.role]]); else if (!o.legs.length && o.place.edge === edge && o.dir === dir) taken.push([o.place.t * len, HALF[o.role]]); }
    const from = Math.min(Math.max(goal, END), len - END);
    for (const gap of [4.5, GAP]) for (let k = 0; k < len; k += 1.5) for (const c of k ? [from - k * dir, from + k * dir] : [from]) { if (c < END - 0.1 || c > len - END + 0.1 || (ahead && (c - s) * dir < -0.6)) continue; if (taken.every(([q, h]) => Math.abs(q - c) >= h + HALF[me.role] + gap)) return c; }
    return null;
  }

  /** Has somebody stopped in the slot this vehicle was heading for? */
  stolen(me: Car) { const q = me.slot; return !!q && this.others(me).some(o => !o.legs.length && o.place.edge === q.edge && o.dir === q.dir && Math.abs(o.place.t * city.edges[q.edge].len - q.s) < HALF[me.role] + HALF[o.role] + 0.6); }
  /** Lane position when turning into a street: straight to the middle if somebody is parked right behind the corner. */
  enter(me: Car, edge: number, from: number, dir: number) { const len = city.edges[edge].len; return this.others(me).some(o => !o.legs.length && o.place.edge === edge && o.dir === dir && Math.abs(o.place.t - from) * len < HALF[me.role] + HALF[o.role] + 9) ? 0 : laneOf(edge); }
  /** Speed this vehicle may drive now. Also decides how far it moves out to pass. */
  allow(me: Car, v: number, tick: number): number {
    const L = me.legs[0], E = city.edges[L.edge], s = me.place.t * E.len, dir = Math.sign(L.to - L.from) || me.dir, lane = laneOf(L.edge), mine = HALF[me.role], rest = (L.to - me.place.t) * dir * E.len, near = this.others(me); let wait = false, pass = false, block = Infinity;
    for (const o of near) {
      if (o.place.edge !== L.edge) continue; const d = (o.place.t * E.len - s) * dir, need = mine + HALF[o.role] + GAP, parked = !o.legs.length;
      if (o.dir === dir) { if (parked) { if (d > -need && d < need + 12 && rest > d - need + 0.7) { pass = true; if (d > 0) block = Math.min(block, d - need); } } else if (d > 0 || (d === 0 && o.idx < me.idx)) { if (d < need) wait = true; else if (d < need + 9) v = Math.min(v, Math.max(o.speed, (d - need) * 1.2)); } }
    }
    if (pass && Math.abs(me.lat) > 1) for (const o of near) { // somebody is already coming down the middle the other way
      if (o.place.edge !== L.edge || o.dir === dir || !o.legs.length || o.want !== 0) continue; const d = (o.place.t * E.len - s) * dir; if (d > -6 && d < 46 && (Math.abs(o.lat) < 1.5 || o.idx < me.idx)) { pass = false; if (block < 3) wait = true; }
    }
    me.want = pass ? 0 : lane; if (me.legs.length === 1) v = Math.min(v, 2 + rest * 0.9);
    // Whatever the plan says, never drive into the space somebody else is in.
    for (const o of near) { if (o.place.edge !== L.edge) continue; const d = (o.place.t * E.len - s) * dir, need = mine + HALF[o.role] + 0.7; if (d <= 0 || d >= need + v * 0.35 || !this.beside(me, o, me.lat, dir)) continue; if (d < need || o.dir !== dir) { if (o.dir === dir || o.legs.length === 0 || d < need || o.idx < me.idx) wait = true; } else v = Math.min(v, Math.max(1, o.speed)); }
    if (pass && block < 1.5 && Math.abs(me.lat) > 0.35) v = Math.min(v, 1.2);
    // Junctions are taken one vehicle at a time.
    if (me.legs.length > 1) {
      const N = dir > 0 ? E.b : E.a, nx = me.legs[1], X = city.edges[nx.edge], nd = Math.sign(nx.to - nx.from), n0 = nx.from * X.len; const r = this.busy.get(N), held = r && r.id !== me.id && r.until > tick;
      if (rest < STOP + 14) v = Math.min(v, 9);
      if (rest < STOP + 6 && !(r && r.id === me.id && r.until > tick)) {
        const full = near.some(o => o.place.edge === nx.edge && o.dir === nd && o.legs.length > 0 && Math.abs(o.place.t * X.len - n0) < mine + HALF[o.role] + GAP + 2);
        if (held || full) { if (rest < STOP + 1) wait = true; else v = Math.min(v, Math.max(1.5, (rest - STOP) * 1.4)); } else this.busy.set(N, { id: me.id, until: tick + 60 });
      }
    }
    for (const [n, r] of this.busy) if (r.id === me.id) { const p = city.nodes[n], A = city.nodes[E.a], B = city.nodes[E.b], x = A.x + (B.x - A.x) * me.place.t, z = A.z + (B.z - A.z) * me.place.t; if (r.until <= tick || (n !== (dir > 0 ? E.b : E.a) && Math.hypot(p.x - x, p.z - z) > mine + 6)) this.busy.delete(n); }
    if (!wait) { me.hold = Math.max(0, me.hold - 1); return v; }
    if (++me.hold > 90) { if (me.hold === 91) this.forced++; if (me.hold > 125) me.hold = 0; return Math.min(v, 5); } // break a standstill rather than wait for ever
    return 0;
  }
  private beside(me: Car, o: Car, lat: number, dir = me.dir) { return Math.abs((o.dir === dir ? o.lat : -o.lat) - lat) < WIDE[me.role] + WIDE[o.role] + 0.12; }
  /** Move sideways towards the wanted lane, unless somebody is alongside. */
  shift(me: Car) {
    const d = me.want - me.lat; if (Math.abs(d) < 0.01) return; const lat = me.lat + Math.sign(d) * Math.min(Math.abs(d), 0.42), E = city.edges[me.place.edge], s = me.place.t * E.len;
    for (const o of this.others(me)) if (o.place.edge === me.place.edge && Math.abs(o.place.t * E.len - s) < HALF[me.role] + HALF[o.role] + 0.5 && this.beside(me, o, lat) && Math.abs((o.dir === me.dir ? o.lat : -o.lat) - lat) < Math.abs((o.dir === me.dir ? o.lat : -o.lat) - me.lat)) return;
    me.lat = lat;
  }
  /** Is the other side of the road free, so a vehicle can turn round here? */
  canTurn(me: Car, dir: number) { const E = city.edges[me.place.edge], s = me.place.t * E.len; return !this.others(me).some(o => o.place.edge === me.place.edge && o.dir === dir && Math.abs(o.place.t * E.len - s) < HALF[me.role] + HALF[o.role] + GAP + (o.legs.length ? 9 : 0)); }
}
