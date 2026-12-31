import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { city, groundH, type Building } from '../sim/geo';
import { plain } from './materials';
import type { Pools } from './fx';

/** Recovery made visible: tower cranes and scaffolding on rebuilding sites, and a wall of light that rolls outward when something works again. */
interface Site { crane: THREE.Group; jib: THREE.Group; load: THREE.Object3D; cage: THREE.LineSegments; b: Building; k: number; to: number; born: number }
interface Wave { mesh: THREE.Mesh; t: number; secs: number; r: number }
const beam = (w: number, h: number, d: number, x: number, y: number, z: number) => new THREE.BoxGeometry(w, h, d).translate(x, y, z);
export class Works {
  sites = new Map<number, Site>(); private waves: Wave[] = []; private mast: THREE.BufferGeometry; private arm: THREE.BufferGeometry; private yellow = plain(0xd9a21b, 0.55, 0.3); private grid: THREE.BufferGeometry; private line = new THREE.LineBasicMaterial({ color: 0xb8a27c, transparent: true, opacity: 0.55 }); private wall = new THREE.CylinderGeometry(1, 1, 1, 64, 1, true).translate(0, 0.5, 0);
  constructor(private root: THREE.Object3D) {
    const m: THREE.BufferGeometry[] = []; for (const x of [-0.8, 0.8]) for (const z of [-0.8, 0.8]) m.push(beam(0.18, 1, 0.18, x, 0.5, z)); for (let i = 0; i < 16; i++) { m.push(beam(1.7, 0.006, 0.1, 0, i / 16, 0.8), beam(1.7, 0.006, 0.1, 0, i / 16, -0.8), beam(0.1, 0.006, 1.7, 0.8, i / 16, 0), beam(0.1, 0.006, 1.7, -0.8, i / 16, 0)); } this.mast = mergeGeometries(m)!;
    const a: THREE.BufferGeometry[] = [beam(0.2, 0.2, 40, -0.6, 0, 12), beam(0.2, 0.2, 40, 0.6, 0, 12), beam(0.2, 0.2, 38, 0, 1.3, 11), beam(1.8, 2.2, 1.8, 0, -0.4, 0), beam(2, 1.8, 3, 0, -0.7, -7), beam(0.25, 6, 0.25, 0, 3.6, 0)]; for (let i = 0; i < 14; i++) a.push(beam(1.3, 0.1, 0.1, 0, 0, -6 + i * 2.8), beam(0.1, 1.3, 0.1, 0, 0.65, -6 + i * 2.8)); this.arm = mergeGeometries(a)!;
    const p: number[] = [], N = 6; for (let i = 0; i <= N; i++) for (const s of [-0.5, 0.5]) { const u = i / N - 0.5; p.push(u, 0, s, u, 1, s, s, 0, u, s, 1, u); } for (let y = 0; y <= 10; y++) p.push(-0.5, y / 10, -0.5, 0.5, y / 10, -0.5, 0.5, y / 10, -0.5, 0.5, y / 10, 0.5, 0.5, y / 10, 0.5, -0.5, y / 10, 0.5, -0.5, y / 10, 0.5, -0.5, y / 10, -0.5); this.grid = new THREE.BufferGeometry(); this.grid.setAttribute('position', new THREE.Float32BufferAttribute(p, 3));
  }
  reset() { for (const id of [...this.sites.keys()]) this.close(id); this.waves.forEach(w => this.root.remove(w.mesh)); this.waves = []; }
  open(id: number, progress: number) {
    let s = this.sites.get(id); if (s) { s.to = Math.max(s.to, progress); return; } const b = city.buildings[id], H = Math.min(b.h + 14, 90), c = Math.cos(b.rot), n = Math.sin(b.rot), u = b.w / 2 + 3, v = -b.d / 2 + 1, x = b.x + u * c + v * n, z = b.z - u * n + v * c;
    const crane = new THREE.Group(), mast = new THREE.Mesh(this.mast, this.yellow), jib = new THREE.Group(), arm = new THREE.Mesh(this.arm, this.yellow), load = new THREE.Group(), slab = new THREE.Mesh(new THREE.BoxGeometry(3.4, 0.4, 2), plain(0x8b857a, 0.9)), rope = new THREE.Mesh(new THREE.BoxGeometry(0.06, 1, 0.06).translate(0, 0.5, 0), this.yellow); mast.scale.y = H; mast.castShadow = arm.castShadow = true; jib.position.y = H; rope.name = 'rope'; load.add(slab, rope); jib.add(arm, load); crane.add(mast, jib); crane.position.set(x, groundH(x, z), z); crane.rotation.y = b.rot; crane.scale.setScalar(0.01);
    const cage = new THREE.LineSegments(this.grid, this.line); cage.position.set(b.x, b.base, b.z); cage.rotation.y = b.rot; cage.scale.set(b.w + 1.6, 0.1, b.d + 1.6); this.root.add(crane, cage); s = { crane, jib, load, cage, b, k: 0, to: progress, born: 0 }; this.sites.set(id, s);
  }
  close(id: number) { const s = this.sites.get(id); if (!s) return; this.root.remove(s.crane, s.cage); this.sites.delete(id); }
  /** A ring of light that spreads from a place that works again. */
  pulse(x: number, z: number, r: number, secs = 1.6, h = 5, color = 0x7dffb8) { if (this.waves.length > 7) return; const m = new THREE.Mesh(this.wall, new THREE.ShaderMaterial({ transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending, uniforms: { c: { value: new THREE.Color(color) }, k: { value: 1 } }, vertexShader: 'varying float h;void main(){h=position.y;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}', fragmentShader: 'varying float h;uniform vec3 c;uniform float k;void main(){gl_FragColor=vec4(c*k*pow(1.-h,2.2)*1.3,1.);}' })); m.position.set(x, groundH(x, z) - 1.5, z); m.scale.set(1, h, 1); m.frustumCulled = false; m.renderOrder = 10; this.root.add(m); this.waves.push({ mesh: m, t: 0, secs, r }); }
  /** Eases each site towards the progress the engineers report. Returns the buildings whose height changed. */
  update(dt: number, t: number, pools: Pools): Site[] {
    const out: Site[] = [];
    for (const s of this.sites.values()) {
      s.born += dt; s.crane.scale.setScalar(Math.min(1, 0.02 + s.born * 1.4)); const was = s.k; s.k += (s.to - s.k) * Math.min(1, dt * 2.2); if (Math.abs(s.k - was) > 0.0004) out.push(s);
      const up = 1 - (1 - s.k) ** 2, top = Math.max(1.5, s.b.h * up); s.cage.scale.y = Math.min(s.b.h, top + 5); s.jib.rotation.y = Math.sin(t * 0.33 + s.b.id) * 0.9 - 2.2; const H = s.jib.position.y, reach = 10 + 6 * Math.sin(t * 0.21 + s.b.id), drop = 3 + (H - top - 3) * (0.5 + 0.5 * Math.sin(t * 0.7 + s.b.id)); s.load.position.set(0, -Math.max(2, drop), reach); s.load.getObjectByName('rope')!.scale.y = Math.max(2, drop);
      const g = s.crane.position; pools.glare(g.x, g.y + H * s.crane.scale.x + 1, g.z, 7, 1, 0.93, 0.75, 1.1); pools.ground(s.b.x, s.b.base + 0.8, s.b.z, 46, 1, 0.86, 0.6, 0.42);
    }
    this.waves = this.waves.filter(w => { w.t += dt / w.secs; const k = Math.min(1, w.t), r = 2 + w.r * (1 - (1 - k) ** 2); w.mesh.scale.x = w.mesh.scale.z = r; (w.mesh.material as THREE.ShaderMaterial).uniforms.k.value = 1 - k; if (w.t < 1) return true; this.root.remove(w.mesh); (w.mesh.material as THREE.Material).dispose(); return false; }); return out;
  }
}
