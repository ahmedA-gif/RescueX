import * as THREE from 'three';
import { NX, NZ, X0, Z0, DX } from '../sim/water';
import { city, facility } from '../sim/geo';

/** Uniforms shared by every material, so weather, power and flood state change the whole city at once. */
const flood = new Float32Array(NX * NZ * 4);
for (let i = 0; i < NX * NZ; i++) { flood[i * 4] = -60; flood[i * 4 + 3] = -60; }
export const floodTex = new THREE.DataTexture(flood, NX, NZ, THREE.RGBAFormat, THREE.FloatType);
floodTex.minFilter = floodTex.magFilter = THREE.LinearFilter; floodTex.needsUpdate = true;
export const floodData = flood;

/** Street-light pools baked once into a top-down light map; districts switch it off when they lose power. */
function bakeLights() {
  const S = 2048, c = document.createElement('canvas'); c.width = c.height = S; const g = c.getContext('2d')!;
  g.fillStyle = '#000'; g.fillRect(0, 0, S, S); g.globalCompositeOperation = 'lighter';
  const px = (x: number, z: number) => [(x - X0) / (NX * DX) * S, (z - Z0) / (NZ * DX) * S];
  for (const l of lamps()) { const [x, y] = px(l.x, l.z), r = 26 / (NX * DX) * S, G = g.createRadialGradient(x, y, 0, x, y, r); G.addColorStop(0, 'rgba(255,255,255,.62)'); G.addColorStop(0.35, 'rgba(255,255,255,.2)'); G.addColorStop(1, 'rgba(0,0,0,0)'); g.fillStyle = G; g.fillRect(x - r, y - r, r * 2, r * 2); }
  const t = new THREE.CanvasTexture(c); t.flipY = false; t.minFilter = THREE.LinearMipmapLinearFilter; t.anisotropy = 4; return t;
}
export function lamps() {
  const out: { x: number; z: number; rot: number; edge: number; t: number; side: number }[] = [];
  for (const e of city.edges) {
    const A = city.nodes[e.a], B = city.nodes[e.b], n = Math.max(2, Math.floor(e.len / 27)), dx = (B.x - A.x) / e.len, dz = (B.z - A.z) / e.len;
    for (let i = 0; i < n; i++) { const t = (i + 0.5) / n, side = i % 2 ? 1 : -1, off = e.width / 2 + 0.7; out.push({ x: A.x + (B.x - A.x) * t - dz * off * side, z: A.z + (B.z - A.z) * t + dx * off * side, rot: Math.atan2(dz * side, -dx * side), edge: e.id, t, side }); }
  }
  return out;
}
const tl = new THREE.TextureLoader();
const load = (n: string) => { const t = tl.load(`/tex/${n}.jpg`); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8; return t; };

export let U: ReturnType<typeof make>;
const make = () => ({
  uTime: { value: 0 }, uPower: { value: new Float32Array([1, 1, 1, 1, 1, 1]) }, uFlood: { value: floodTex }, uLights: { value: bakeLights() }, uNight: { value: 1 }, uWet: { value: 0.75 }, uFlash: { value: 0 },
  uAsphalt: { value: load('asphalt_02') }, uConcrete: { value: load('concrete_wall_006') }, uBrick: { value: load('red_brick_03') }, uGrass: { value: load('grass_path_2') },
  uReflect: { value: null as THREE.Texture | null }, uReflectOn: { value: 0 }, uReflectY: { value: 0 }, uRes: { value: new THREE.Vector2(1, 1) }, uDetail: { value: 1 }, uWind: { value: 1 }, uInterior: { value: 1 }, uStorm: { value: 0 },
  /** Burning buildings: seed, flame, soot, lowest burning height; and the top of the burning band. */
  uBurn: { value: Array.from({ length: 14 }, () => new THREE.Vector4(-1, 0, 0, 0)) }, uBurnTop: { value: new Float32Array(14) },
});
export const initShared = () => (U ??= make());

export const NOISE = /* glsl */`
float h11(float p){p=fract(p*.1031);p*=p+33.33;p*=p+p;return fract(p);}
float h21(vec2 p){vec3 q=fract(vec3(p.xyx)*.1031);q+=dot(q,q.yzx+33.33);return fract((q.x+q.y)*q.z);}
vec2 h22(vec2 p){vec3 q=fract(vec3(p.xyx)*vec3(.1031,.1030,.0973));q+=dot(q,q.yzx+33.33);return fract((q.xx+q.yz)*q.zy);}
float vn(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);return mix(mix(h21(i),h21(i+vec2(1,0)),f.x),mix(h21(i+vec2(0,1)),h21(i+vec2(1,1)),f.x),f.y);}
float fbm(vec2 p){float a=.5,s=0.;for(int i=0;i<4;i++){s+=a*vn(p);p=mat2(1.6,1.2,-1.2,1.6)*p+7.3;a*=.5;}return s;}
float voronoi(vec2 p){vec2 i=floor(p),f=fract(p);float a=8.,b=8.;for(int y=-1;y<=1;y++)for(int x=-1;x<=1;x++){vec2 g=vec2(x,y),o=h22(i+g);float d=length(g+o-f);if(d<a){b=a;a=d;}else if(d<b)b=d;}return b-a;}
`;
export const CITY = /* glsl */`
uniform float uTime,uNight,uWet,uFlash,uReflectOn,uReflectY,uDetail,uInterior;uniform float uPower[6];uniform sampler2D uFlood,uLights,uReflect;uniform vec2 uRes;
vec2 cityUv(vec2 p){return (p-vec2(${X0}.,${Z0}.))/vec2(${NX * DX}.,${NZ * DX}.);}
float power(float d){int i=int(d+.5);return i==0?uPower[0]:i==1?uPower[1]:i==2?uPower[2]:i==3?uPower[3]:i==4?uPower[4]:uPower[5];}
float riverXg(float z){return 42.*sin(z/260.)+22.*sin(z/118.+1.);}
float districtAt(vec2 p){return (p.x>riverXg(p.y)?3.:0.)+(p.y<-170.?0.:p.y<190.?1.:2.);}
vec3 streetLight(vec3 w,float up){vec2 u=cityUv(w.xz);if(u.x<0.||u.y<0.||u.x>1.||u.y>1.)return vec3(0.);float l=texture2D(uLights,u).r;return vec3(1.,.66,.36)*l*up*uNight*power(districtAt(w.xz));}
`;
/** Patch a standard material: keeps three.js lighting, shadows, fog and environment reflections, and adds our surface code. */
export function patch(m: THREE.Material, key: string, o: { vPars?: string; vMain?: string; pars?: string; color?: string; rough?: string; normal?: string; emissive?: string; metal?: string; end?: string }) {
  const S = U; m.onBeforeCompile = s => {
    Object.assign(s.uniforms, S);
    s.vertexShader = s.vertexShader.replace('#include <common>', `#include <common>\nvarying vec3 vW;uniform float uTime,uWind;\n${o.vPars ?? ''}`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>\n${o.vMain ?? ''}`)
      .replace('#include <project_vertex>', `#include <project_vertex>\n{vec4 wp=vec4(transformed,1.);\n#ifdef USE_INSTANCING\nwp=instanceMatrix*wp;\n#endif\nvW=(modelMatrix*wp).xyz;}`);
    s.fragmentShader = s.fragmentShader.replace('#include <common>', `#include <common>\nvarying vec3 vW;\n${NOISE}${CITY}${o.pars ?? ''}`)
      .replace('#include <map_fragment>', `#include <map_fragment>\n${o.color ?? ''}`)
      .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>\n${o.rough ?? ''}`)
      .replace('#include <metalnessmap_fragment>', `#include <metalnessmap_fragment>\n${o.metal ?? ''}`)
      .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>\n${o.normal ?? ''}`)
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>\n${o.emissive ?? ''}`)
      .replace('#include <opaque_fragment>', `${o.end ?? ''}\n#include <opaque_fragment>`);
  };
  m.customProgramCacheKey = () => key; return m;
}
/** Derive a bump normal from any height value using screen derivatives. */
export const BUMP = /* glsl */`
vec3 bump(vec3 N,float h,float k){vec3 dx=dFdx(vViewPosition),dy=dFdy(vViewPosition);float hx=dFdx(h),hy=dFdy(h);vec3 r1=cross(dy,N),r2=cross(N,dx);float det=dot(dx,r1);vec3 g=sign(det)*(hx*r1+hy*r2);return normalize(abs(det)*N+k*g);}
`;
/** Wet surfaces: reuse the planar reflection so street lamps and windows smear across the asphalt. */
export const WETREF = /* glsl */`
vec3 wetReflect(vec3 N,float blur){if(uReflectOn<.5)return vec3(0.);vec2 u=gl_FragCoord.xy/uRes;u.y=1.-u.y;vec3 c=vec3(0.);float s=blur*.012;vec2 j=N.xy*.05;for(int i=0;i<4;i++){float f=float(i)-1.5;c+=min(texture2D(uReflect,u+j+vec2(f*s*.35,f*s*2.6)).rgb,vec3(6.));}return c*.25;}
`;
export { facility };
