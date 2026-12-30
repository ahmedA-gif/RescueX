/** Small deterministic generator (mulberry32). One stream per concern keeps runs comparable across policies. */
export class Rng {
  private s: number;
  constructor(seed: number) { this.s = (seed ^ 0x9e3779b9) >>> 0; for (let i = 0; i < 4; i++) this.next(); }
  next(): number {
    this.s = (this.s + 0x6d2b79f5) >>> 0;
    let t = this.s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }
  range(a: number, b: number) { return a + (b - a) * this.next(); }
  int(a: number, b: number) { return Math.floor(this.range(a, b + 1)); }
  chance(p: number) { return this.next() < p; }
  exp() { return -Math.log(1 - this.next()); }
  pick<T>(xs: T[]): T { return xs[Math.min(xs.length - 1, Math.floor(this.next() * xs.length))]; }
}
