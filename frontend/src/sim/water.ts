/**
 * Flood solver: the local inertial form of the shallow-water equations (Bates, Horritt & Fewtrell, 2010),
 * the scheme used by LISFLOOD-FP. 10 m cells, 0.5 s step.
 */
import { groundH, riverX, city } from './geo';
export const NX = 128, NZ = 134, DX = 10, X0 = -640, Z0 = -720;
export const cellOf = (x: number, z: number) => { const i = Math.floor((x - X0) / DX), j = Math.floor((z - Z0) / DX); return i < 0 || j < 0 || i >= NX || j >= NZ ? -1 : j * NX + i; };
const G = 9.81;
export class Water {
  b = new Float32Array(NX * NZ); h = new Float32Array(NX * NZ); n = new Float32Array(NX * NZ);
  qx = new Float32Array((NX + 1) * NZ); qz = new Float32Array(NX * (NZ + 1));
  speed = new Float32Array(NX * NZ); peak = new Float32Array(NX * NZ);
  inflow: number[] = []; outflow: number[] = []; river = new Uint8Array(NX * NZ);
  volumeIn = 0; volumeOut = 0; /** Extra drainage of the streets in m/s, used once the flood wave has passed. */ drain = 0;
  constructor() {
    for (let j = 0; j < NZ; j++) for (let i = 0; i < NX; i++) {
      const x = X0 + (i + 0.5) * DX, z = Z0 + (j + 0.5) * DX, k = j * NX + i, a = Math.abs(x - riverX(z));
      this.b[k] = groundH(x, z); this.n[k] = a < 34 ? 0.032 : 0.07;
      if (a < 31) { this.river[k] = 1; this.h[k] = Math.max(0, -z * 0.0035 - 3.6 - this.b[k]); if (j === 0) this.inflow.push(k); if (j === NZ - 1) this.outflow.push(k); }
    }
    for (const b of city.buildings) { const k = cellOf(b.x, b.z); if (k >= 0) this.n[k] = 0.13; }
  }
  step(dt: number, inflowQ: number, rain: number, sinks: { cells: number[]; q: number }[]) {
    const { b, h, n, qx, qz } = this;
    const add = (inflowQ * dt) / (this.inflow.length * DX * DX);
    for (const k of this.inflow) h[k] += add;
    this.volumeIn += inflowQ * dt;
    const face = (q: number, l: number, r: number) => {
      const sl = b[l] + h[l], sr = b[r] + h[r], hf = Math.max(sl, sr) - Math.max(b[l], b[r]);
      if (hf <= 0.004) return 0;
      const nn = 0.5 * (n[l] + n[r]);
      const v = (q - G * hf * dt * (sr - sl) / DX) / (1 + G * dt * nn * nn * Math.abs(q) / Math.pow(hf, 7 / 3));
      const cap = hf * Math.min(7, 1.2 * Math.sqrt(G * hf)); // Froude limit keeps fronts stable
      return Math.max(-cap, Math.min(cap, v));
    };
    for (let j = 0; j < NZ; j++) for (let i = 1; i < NX; i++) { const r = j * NX + i, f = j * (NX + 1) + i; if (h[r] + h[r - 1] > 0.004) qx[f] = face(qx[f], r - 1, r); else qx[f] = 0; }
    for (let j = 1; j < NZ; j++) for (let i = 0; i < NX; i++) { const r = j * NX + i; if (h[r] + h[r - NX] > 0.004) qz[r] = face(qz[r], r - NX, r); else qz[r] = 0; }
    const c = dt / DX;
    // Scale outflow where a cell would run dry, so mass is conserved.
    for (let j = 0; j < NZ; j++) for (let i = 0; i < NX; i++) {
      const k = j * NX + i; if (h[k] <= 0) continue;
      const f = j * (NX + 1) + i;
      const out = Math.max(0, -qx[f]) + Math.max(0, qx[f + 1]) + Math.max(0, -qz[k]) + Math.max(0, qz[k + NX]);
      if (out * c > h[k]) { const s = h[k] / (out * c); if (qx[f] < 0) qx[f] *= s; if (qx[f + 1] > 0) qx[f + 1] *= s; if (qz[k] < 0) qz[k] *= s; if (qz[k + NX] > 0) qz[k + NX] *= s; }
    }
    for (let j = 0; j < NZ; j++) for (let i = 0; i < NX; i++) {
      const k = j * NX + i, f = j * (NX + 1) + i;
      let v = h[k] + c * (qx[f] - qx[f + 1] + qz[k] - qz[k + NX]) + rain * dt;
      if (!this.river[k]) v -= (1.2e-5 + this.drain) * dt; // soil and gully losses
      h[k] = v > 0 ? v : 0;
      if (h[k] > 0.02) { const u = 0.5 * (qx[f] + qx[f + 1]) / h[k], w = 0.5 * (qz[k] + qz[k + NX]) / h[k]; this.speed[k] = Math.min(7, Math.hypot(u, w)); } else this.speed[k] = 0;
      if (h[k] > this.peak[k]) this.peak[k] = h[k];
    }
    for (const k of this.outflow) { const q = h[k] > 0 ? Math.min(h[k], dt * Math.pow(h[k], 5 / 3) * Math.sqrt(0.0035) / 0.032 / DX) : 0; h[k] -= q; this.volumeOut += q * DX * DX; }
    for (const s of sinks) { let left = s.q * dt / (DX * DX); for (const k of s.cells) { if (left <= 0) break; const t = Math.min(h[k] * 0.25, left, 0.05); h[k] -= t; left -= t; } }
  }
  depth(x: number, z: number) { const k = cellOf(x, z); return k < 0 ? 0 : this.h[k]; }
  surface(x: number, z: number) { const k = cellOf(x, z); return k < 0 ? -99 : this.h[k] > 0.02 ? this.b[k] + this.h[k] : -99; }
  vel(x: number, z: number) { const k = cellOf(x, z); return k < 0 ? 0 : this.speed[k]; }
}
