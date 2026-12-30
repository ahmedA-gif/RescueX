import * as THREE from 'three';
import { EffectComposer, RenderPass, EffectPass, BloomEffect, ToneMappingEffect, ToneMappingMode, SMAAEffect, Effect, BlendFunction, DepthOfFieldEffect, OutlineEffect, ShockWaveEffect, EffectAttribute, KernelSize } from 'postprocessing';
import { N8AOPostPass } from 'n8ao';
export type Quality = 'core' | 'high' | 'cinematic';

/** Colour grade that follows the crisis level, plus vignette, grain and impact-only chromatic aberration. */
class Grade extends Effect {
  constructor() { super('Grade', `uniform float uCrisis,uGrain,uVig,uCA,uTimeG,uBlack;
    void mainImage(const in vec4 i,const in vec2 uv,out vec4 o){vec3 c=i.rgb;vec2 d=uv-.5;if(uCA>.0005){c.r=texture2D(inputBuffer,uv-d*uCA).r;c.b=texture2D(inputBuffer,uv+d*uCA).b;}
      float l=dot(c,vec3(.2126,.7152,.0722));vec3 sh=mix(vec3(.93,1.,1.07),vec3(.9,1.02,1.02),uCrisis),hi=mix(vec3(1.02,1.,.97),vec3(1.09,.98,.9),uCrisis);c*=mix(sh,hi,smoothstep(.05,.75,l));c=mix(vec3(l),c,mix(1.1,.96,uCrisis));c=mix(c,c*c*(3.-2.*c),mix(.12,.24,uCrisis));
      c*=1.-uVig*smoothstep(.35,.95,length(d*vec2(1.05,1.)));float n=fract(sin(dot(uv*(uTimeG+1.),vec2(12.9898,78.233)))*43758.5453);c+=(n-.5)*uGrain*(1.-l*.6);o=vec4(c*uBlack,i.a);}`, { blendFunction: BlendFunction.NORMAL, attributes: EffectAttribute.CONVOLUTION, uniforms: new Map<string, THREE.Uniform>([['uCrisis', new THREE.Uniform(0)], ['uGrain', new THREE.Uniform(0.03)], ['uVig', new THREE.Uniform(0.42)], ['uCA', new THREE.Uniform(0)], ['uTimeG', new THREE.Uniform(0)], ['uBlack', new THREE.Uniform(1)]]) }); }
}
/** Camera motion blur: rebuilds each pixel's world position from depth and smears along its screen velocity. */
class CameraBlur extends Effect {
  prev = new THREE.Matrix4(); constructor() { super('CameraBlur', `uniform mat4 uInv,uPrev;uniform float uAmt;
    void mainImage(const in vec4 i,const in vec2 uv,const in float depth,out vec4 o){vec4 w=uInv*vec4(uv*2.-1.,depth*2.-1.,1.);w/=w.w;vec4 p=uPrev*w;vec2 v=(uv-(p.xy/p.w*.5+.5))*uAmt;v=clamp(v,-.035,.035);vec3 c=i.rgb;for(int k=1;k<7;k++)c+=texture2D(inputBuffer,uv-v*(float(k)/6.)).rgb;o=vec4(c/7.,i.a);}`, { attributes: EffectAttribute.DEPTH | EffectAttribute.CONVOLUTION, uniforms: new Map<string, THREE.Uniform>([['uInv', new THREE.Uniform(new THREE.Matrix4())], ['uPrev', new THREE.Uniform(new THREE.Matrix4())], ['uAmt', new THREE.Uniform(0.6)]]) }); }
  sync(cam: THREE.PerspectiveCamera) { const vp = new THREE.Matrix4().multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse); (this.uniforms.get('uInv')!.value as THREE.Matrix4).copy(vp).invert(); (this.uniforms.get('uPrev')!.value as THREE.Matrix4).copy(this.prev); this.prev.copy(vp); }
}
/** Refractive shimmer above fires. */
class HeatHaze extends Effect {
  constructor() { super('HeatHaze', `uniform vec3 uHot[6];uniform float uT;void mainUv(inout vec2 uv){vec2 q=uv;for(int i=0;i<6;i++){vec3 h=uHot[i];if(h.z<=0.)continue;vec2 d=(uv-h.xy)*vec2(1.6,1.);d.y-=h.z*.5;float k=smoothstep(h.z,0.,length(d));q+=k*.0011*vec2(sin(uv.y*210.-uT*11.+sin(uv.x*47.)*2.),cos(uv.x*170.+uT*8.+sin(uv.y*39.)*2.));}uv=q;}
    void mainImage(const in vec4 i,const in vec2 uv,out vec4 o){o=i;}`, { uniforms: new Map<string, THREE.Uniform>([['uHot', new THREE.Uniform(Array.from({ length: 6 }, () => new THREE.Vector3()))], ['uT', new THREE.Uniform(0)]]) }); }
}
export class Post {
  composer: EffectComposer; bloom: BloomEffect; grade = new Grade(); blur = new CameraBlur(); haze = new HeatHaze(); dof: DepthOfFieldEffect; outline: OutlineEffect; shock: ShockWaveEffect; ao: any; passes: Record<string, any> = {}; off = new Set<string>(); q: Quality = 'high';
  constructor(r: THREE.WebGLRenderer, public scene: THREE.Scene, public cam: THREE.PerspectiveCamera) {
    this.composer = new EffectComposer(r, { frameBufferType: THREE.HalfFloatType, multisampling: 0 }); const s = r.getSize(new THREE.Vector2()); this.composer.addPass(new RenderPass(scene, cam));
    this.ao = new (N8AOPostPass as any)(scene, cam, s.x, s.y); Object.assign(this.ao.configuration, { aoRadius: 5, distanceFalloff: 1.4, intensity: 1.9, halfRes: true, depthAwareUpsampling: true, gammaCorrection: false }); this.ao.setQualityMode('Low'); this.composer.addPass(this.ao);
    this.bloom = new BloomEffect({ intensity: 0.85, luminanceThreshold: 0.85, luminanceSmoothing: 0.35, mipmapBlur: true, radius: 0.72 }); this.shock = new ShockWaveEffect(cam, new THREE.Vector3(), { speed: 130, maxRadius: 260, waveSize: 34, amplitude: 0.09 });
    this.dof = new DepthOfFieldEffect(cam, { worldFocusDistance: 80, worldFocusRange: 70, bokehScale: 2.6, resolutionScale: 0.5 }); this.outline = new OutlineEffect(scene, cam, { edgeStrength: 4, visibleEdgeColor: 0x9ff4ff, hiddenEdgeColor: 0x2f6d78, blur: true, kernelSize: KernelSize.SMALL, resolutionScale: 0.5, xRay: true });
    const add = (n: string, ...e: Effect[]) => { const p = new EffectPass(cam, ...e); this.passes[n] = p; this.composer.addPass(p); };
    add('shock', this.shock); add('haze', this.haze); add('blur', this.blur); add('dof', this.dof); add('outline', this.outline); add('bloom', this.bloom, new ToneMappingEffect({ mode: ToneMappingMode.ACES_FILMIC })); add('grade', this.grade); add('aa', new SMAAEffect()); this.set('high');
  }
  set(q: Quality) { this.q = q; this.refresh(); }
  private selected = false; shockOn = 0;
  refresh() { const h = this.q !== 'core', c = this.q === 'cinematic', on = (k: string) => !this.off.has(k); this.ao.enabled = h && on('ssao'); this.passes.haze.enabled = h && on('haze'); this.passes.blur.enabled = c && on('motionblur'); this.passes.dof.enabled = c && on('dof'); this.passes.outline.enabled = this.selected && on('outline'); this.passes.shock.enabled = this.shockOn > 0; this.bloom.blendMode.opacity.value = on('bloom') ? 1 : 0; const u = this.grade.uniforms; u.get('uGrain')!.value = h && on('grain') ? 0.014 : 0; u.get('uVig')!.value = h && on('vignette') ? 0.45 : 0; this.passes.aa.enabled = on('aa'); const last = ['aa', 'grade'].find(k => this.passes[k].enabled)!; for (const p of this.composer.passes) p.renderToScreen = p === this.passes[last]; }
  select(o: THREE.Object3D[]) { const m: THREE.Object3D[] = []; o.forEach(x => x.traverse(y => { if ((y as THREE.Mesh).isMesh && y.name !== 'volumetric') m.push(y); })); this.outline.selection.set(m); const s = m.length > 0; if (s !== this.selected) { this.selected = s; this.refresh(); } }
  explode(p: THREE.Vector3) { this.shock.position.copy(p); this.shock.explode(); this.shockOn = 2.4; this.refresh(); }
  render(dt: number, t: number, crisis: number, impact: number) { const u = this.grade.uniforms; u.get('uCrisis')!.value = this.off.has('grade') ? 0 : crisis; u.get('uCA')!.value = this.off.has('ca') ? 0 : impact * impact * 0.0028; u.get('uTimeG')!.value = t % 10; this.haze.uniforms.get('uT')!.value = t; if (this.shockOn > 0) { this.shockOn -= dt; if (this.shockOn <= 0) this.refresh(); } this.blur.sync(this.cam); this.composer.render(dt); }
}
