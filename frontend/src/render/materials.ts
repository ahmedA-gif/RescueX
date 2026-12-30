import * as THREE from 'three';
import { U, patch, BUMP, WETREF } from './shared';

/** Building façade: procedural windows, interior mapping, brick/concrete/plaster surfaces, grime, waterline and lights tied to district power. */
export function facade() {
  const m = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.85, metalness: 0 });
  return patch(m, 'facade', {
    vPars: 'attribute vec4 iA;attribute vec4 iB;varying vec4 vA;varying vec4 vB;varying vec3 vL;varying vec3 vLN;varying vec3 vLV;',
    vMain: `vA=iA;vB=iB;vL=position*vec3(iB.x,iB.y,iB.z);vL.y+=iB.w;vLN=normal;
      {mat3 im=mat3(normalize(instanceMatrix[0].xyz),normalize(instanceMatrix[1].xyz),normalize(instanceMatrix[2].xyz));vec3 wp=(modelMatrix*instanceMatrix*vec4(position,1.)).xyz;vLV=(wp-cameraPosition)*im;}`,
    pars: `varying vec4 vA;varying vec4 vB;varying vec3 vL;varying vec3 vLN;varying vec3 vLV;uniform sampler2D uBrick,uConcrete;uniform vec4 uBurn[14];uniform float uBurnTop[14];${BUMP}
      float fWin,fHt,fGlass;vec3 fEmit;float fRough;
      vec3 room(vec2 p,vec2 sz,vec3 rd,vec2 id,float seed,float lit,float style){
        // Interior mapping: intersect the view ray with a virtual room behind the glass.
        float dep=4.5+3.*h21(id+seed);vec3 ro=vec3(p,0.);vec3 inv=1./rd;vec3 bmin=vec3(0.,0.,0.),bmax=vec3(sz,dep);
        vec3 t=max((bmin-ro)*inv,(bmax-ro)*inv);float tm=min(t.x,min(t.y,t.z));vec3 q=ro+rd*tm;
        vec3 wall=mix(vec3(.62,.56,.47),vec3(.5,.55,.6),h21(id*1.7+seed));wall=mix(wall,vec3(.55,.32,.24),step(.86,h21(id*3.1+seed)));vec3 c=wall;
        if(tm==t.y)c=rd.y>0.?vec3(.8):vec3(.24,.17,.12);
        else if(tm==t.z){float pic=step(.3,q.x/sz.x)*step(q.x/sz.x,.62)*step(.45,q.y/sz.y)*step(q.y/sz.y,.75);c=mix(c,vec3(h21(id),h21(id+4.),h21(id+9.))*.6,pic*.8);float sh=step(q.y,.9+.7*h21(vec2(floor(q.x*1.6),id.y)));c=mix(c,c*.32,sh);}
        float lamp=exp(-1.3*length((q-vec3(sz.x*.5,sz.y*.96,dep*.45))/vec3(2.4,2.,2.6)));
        vec3 tint=mix(vec3(1.,.68,.36),vec3(.78,.9,1.),step(style<1.5?.35:.86,h21(id*2.3+seed)));
        float strip=tm==t.y&&rd.y>0.&&style<1.5?step(.42,fract(q.z*.45))*step(fract(q.z*.45),.58)*3.:0.;
        return c*tint*(lamp*1.9+.13+strip)*lit;}`,
    color: `
      fWin=0.;fHt=0.;fGlass=0.;fEmit=vec3(0.);fRough=.88;float st=vA.x,seed=vA.y;vec3 an=abs(vLN);vec3 W=vW;
      if(an.y>.5){vec3 g=mix(vec3(.13,.13,.135),vec3(.24,.23,.215),fbm(vW.xz*.35));g*=.75+.5*vn(vW.xz*7.);float seam=smoothstep(.03,.0,abs(fract(vW.x*.25)-.5)*.5);diffuseColor.rgb=mix(g,g*.55,seam);fRough=mix(.92,.28,uWet*smoothstep(.45,.7,fbm(vW.xz*.12+seed*9.)));}
      else{
        float wdt=an.x>.5?vB.z:vB.x;float u=(an.x>.5?-vL.z*sign(vLN.x):vL.x*sign(vLN.z))+wdt*.5;float v=vL.y;vec2 uv=vec2(u,v);
        float bay=st<.5?1.55:st<1.5?3.1:st<2.5?2.7:st<3.5?3.3:4.4;float n=max(1.,floor(wdt/bay+.5));bay=wdt/n;float fl=3.4;
        vec2 id=vec2(floor(u/bay),floor(v/fl));vec2 c=vec2(fract(u/bay)*bay,fract(v/fl)*fl);id.x+=an.x>.5?40.*sign(vLN.x):90.*sign(vLN.z);
        vec2 lo,hi;if(st<.5){lo=vec2(.05,.34);hi=vec2(bay-.05,fl-.05);}else if(st<1.5){lo=vec2(.42,.85);hi=vec2(bay-.42,fl-.45);}else if(st<2.5){lo=vec2(bay*.5-.62,.85);hi=vec2(bay*.5+.62,2.75);}else if(st<3.5){lo=vec2(bay*.5-.95,.6);hi=vec2(bay*.5+.95,2.75);}else{lo=vec2(.45,.7);hi=vec2(bay-.45,fl-.35);}
        bool shop=v<3.4&&vB.w<.5&&vA.w<.585;if(shop){lo=vec2(.22,.5);hi=vec2(bay-.22,2.85);}
        vec2 fw=fwidth(uv);float aa=max(fw.x,fw.y);vec2 e=smoothstep(lo-aa,lo+aa,c)*(1.-smoothstep(hi-aa,hi+aa,c));float win=e.x*e.y;float far=smoothstep(.5,1.5,aa/bay*2.);
        float cover=(hi.x-lo.x)*(hi.y-lo.y)/(bay*fl);
        // Wall surface
        vec3 wall;float hgt=0.;vec2 tuv=uv*(st>1.5&&st<2.5?.42:.24)+seed*3.;
        vec3 bk=texture2D(uBrick,uv*.42).rgb,cn=texture2D(uConcrete,uv*.22+seed).rgb;
        if(st<.5){wall=mix(vec3(.05,.06,.075),vec3(.16,.18,.2),h11(seed*91.));}
        else if(st<1.5){wall=cn*mix(vec3(.85,.83,.78),vec3(.6,.62,.66),h11(seed*37.));hgt=cn.r;}
        else if(st<2.5){wall=bk*mix(vec3(1.05,.85,.75),vec3(.72,.62,.58),h11(seed*53.));hgt=bk.r*1.6;}
        else if(st<3.5){vec3 pl=mix(vec3(.74,.68,.57),mix(vec3(.6,.4,.3),vec3(.55,.6,.6),h11(seed*17.)),h11(seed*71.));wall=pl*(.72+.35*cn.g);hgt=cn.r*.5;}
        else{wall=mix(bk*vec3(.8,.75,.72),cn*.7,step(.5,h11(seed*29.)));hgt=bk.r;}
        // Construction detail: floor bands, pilasters, lintels
        float band=smoothstep(.22,.18,v-floor(v/fl)*fl)*step(.5,st)*step(st,3.5);wall=mix(wall,wall*1.28,band*.6);
        float sill=step(lo.y-.16,c.y)*step(c.y,lo.y)*step(lo.x-.12,c.x)*step(c.x,hi.x+.12)*step(1.5,st);wall=mix(wall,vec3(.52,.5,.46),sill*.85);
        float streak=fbm(vec2(u*1.7+seed*20.,v*.09))*fbm(vec2(u*.35,v*.05+seed));wall*=1.3*mix(1.,.55,smoothstep(.16,.44,streak));wall*=mix(.62,1.,smoothstep(0.,5.,v));
        // Window: frame, glass, room, curtain
        vec2 wp=c-lo,ws=hi-lo;float fr=st<.5?.045:.075;float mull=ws.x>1.5&&st>.5?smoothstep(.045+aa,.045,abs(fract(wp.x/ws.x*(shop?2.:2.))-.5)*ws.x*.5):0.;
        float frame=max(1.-smoothstep(fr,fr+aa,min(min(wp.x,ws.x-wp.x),min(wp.y,ws.y-wp.y))),mull)*win;
        float hk=.62*h21(id+seed*77.)+.38*h21(floor(id/vec2(3.,1.))+seed*31.);float pw=power(vA.z);float late=vA.w;bool on=hk<late;
        vec3 lv=normalize(vLV);vec3 rd=an.x>.5?vec3(-lv.z*sign(vLN.x),lv.y,-lv.x*sign(vLN.x)):vec3(lv.x*sign(vLN.z),lv.y,-lv.z*sign(vLN.z));rd.z=max(rd.z,.02);
        float li=on?.55+.75*h21(id*5.+seed):.012;li*=mix(1.,.0,1.-pw);float emer=(1.-pw)*step(.985,h21(id*9.+seed))*.5;
        vec3 rm=uInterior>.5&&far<.99?room(vec2(c.x,c.y),vec2(bay,fl),rd,id,seed,li,st):vec3(1.,.72,.42)*li*.45;
        float cur=h21(id*7.7+seed);float curtain=cur>.55&&st>1.5&&!shop?step(wp.x/ws.x,.5*(cur-.35))+step(1.-wp.x/ws.x,.5*(cur-.35)):cur>.75&&st<1.5?step(1.-.8*fract(cur*13.),wp.y/ws.y):0.;curtain=clamp(curtain,0.,1.);
        rm=mix(rm,vec3(.95,.72,.47)*li*(.33+.1*sin(wp.x*40.)),curtain*.92);
        vec3 avg=vec3(1.,.72,.42)*(on?.33:.0)*pw;
        rm=mix(rm,avg*.75,far);if(shop&&hk<.62){float sg=smoothstep(2.9,2.95,c.y)*smoothstep(3.32,3.27,c.y)*step(.3,c.x)*step(c.x,bay-.3);vec3 sc=.5+.5*cos(6.28*(h21(id+seed*3.)+vec3(0.,.33,.67)));fEmit+=sc*sg*1.6*pw*uNight*(1.-far);rm*=1.7;}
        rm+=vec3(1.,.25,.08)*emer;
        float reveal=smoothstep(0.,.3,ws.y-wp.y)*.75+.25;
        fWin=mix(win*(1.-frame),cover*.9,far);fGlass=fWin;
        vec3 glass=st<.5?mix(vec3(.018,.03,.04),vec3(.03,.028,.025),h11(seed*13.)):vec3(.015,.02,.025);
        diffuseColor.rgb=mix(wall,glass,fWin);diffuseColor.rgb=mix(diffuseColor.rgb,vec3(.1,.1,.11),frame*(1.-far));
        fEmit+=rm*fWin*reveal*mix(.18,1.,uNight);fRough=mix(mix(.9,.62,uWet*.5),.13,fWin);fHt=(hgt*.05+win*-.12+sill*.08+band*.03)*(1.-far);
        // Fire: rooms catch one after another, flames roll behind the glass, and soot climbs the wall above each opening
        for(int i=0;i<14;i++){vec4 q=uBurn[i];if(q.x<0.||abs(vA.y-q.x)>2e-6)continue;float y1=uBurnTop[i];float zone=smoothstep(q.w-1.5,q.w+1.5,v)*(1.-smoothstep(y1-1.,y1+4.,v));
          float soot=q.z*smoothstep(q.w-3.,q.w+2.,v)*(1.-smoothstep(y1+3.,y1+20.,v));float st2=.35+.5*fbm(vec2(u*.8,v*.1))+.55*smoothstep(.3,1.,c.y/fl)*smoothstep(bay*.62,0.,abs(c.x-bay*.5));float sk=clamp(soot*st2*1.5,0.,1.);diffuseColor.rgb*=mix(1.,.07,sk);fEmit*=1.-clamp(soot*1.4,0.,1.);fRough=mix(fRough,.95,sk);
          float lit=step(h21(id+3.7),q.y*1.15)*zone;float n1=vn(vec2(c.x*1.7+id.x*7.,c.y*1.2-uTime*3.4+id.y*3.)),n2=vn(vec2(c.x*4.,c.y*3.-uTime*6.)+id);float fl2=smoothstep(.25,.95,n1*.75+n2*.4+(1.-c.y/fl)*.35);
          fEmit+=mix(vec3(1.05,.1,.008),vec3(3.6,1.05,.13),fl2*fl2)*fl2*lit*win*(1.-frame*.6);fEmit+=vec3(1.2,.24,.03)*zone*q.y*.05*(.6+.4*n1);}
      }
      // Flood damage: dark soaked band and silt up to the highest water this wall has seen
      {vec2 cu=cityUv(vW.xz);vec4 fd=texture2D(uFlood,cu);float mk=fd.a+.25+.35*fbm(vW.xz*.6+vW.y);float below=smoothstep(mk+.12,mk-.12,vW.y);diffuseColor.rgb=mix(diffuseColor.rgb,vec3(.085,.065,.045)*(1.+.6*fbm(vW.xy*2.+vW.z)),below*.8);fRough=mix(fRough,.35,below);fEmit*=mix(1.,.15,below);}`,
    rough: 'roughnessFactor=fRough;',
    normal: 'normal=bump(normal,fHt,uDetail);',
    emissive: `totalEmissiveRadiance+=fEmit;totalEmissiveRadiance+=diffuseColor.rgb*streetLight(vW+vLN.xyz*0.,1.)*exp(-max(0.,vL.y-2.)*.17)*1.5*(1.-fGlass*.8);`,
  });
}
export function road() {
  const m = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.9 });
  return patch(m, 'road', {
    vPars: 'attribute vec4 aR;varying vec4 vR;', vMain: 'vR=aR;',
    pars: `varying vec4 vR;uniform sampler2D uAsphalt;float rRough,rHt,rPud;${BUMP}${WETREF}`,
    color: `vec3 as=texture2D(uAsphalt,vW.xz*.16).rgb;vec3 as2=texture2D(uAsphalt,vW.zx*.041+.3).rgb;vec3 col=as*mix(.42,.78,as2.g);
      float half_=vR.z*.5,x=vR.x,y=vR.y,L=vR.w;float aa=fwidth(x)+.01;
      float patchy=smoothstep(.56,.6,fbm(vW.xz*.085));col*=mix(1.,.66,patchy);
      float crack=smoothstep(.05,.0,voronoi(vW.xz*.21))*smoothstep(.5,.68,fbm(vW.xz*.05+4.));col*=1.-.75*crack;
      if(L>.5){float wear=.35+.65*smoothstep(.3,.62,fbm(vW.xz*1.1));float mk=0.;
        float edge=smoothstep(aa,0.,abs(abs(x)-(half_-.45))-.06);mk=max(mk,edge*.8);
        if(vR.z>14.){mk=max(mk,smoothstep(aa,0.,abs(abs(x)-.16)-.055));float dash=step(fract(y/9.),.42);mk=max(mk,dash*smoothstep(aa,0.,abs(abs(x)-half_*.5)-.06));}
        else{float dash=step(fract(y/8.),.45);mk=max(mk,dash*smoothstep(aa,0.,abs(x)-.07));}
        float e=min(y,L-y);if(e<4.6&&e>1.4&&abs(x)<half_-.6){float z=step(.5,fract(x/1.1));mk=max(mk,z);}else if(e>5.4&&e<5.85&&abs(x)<half_-.4&&(y<L*.5?x<0.:x>0.))mk=1.;else if(e<5.85)mk*=step(half_-.6,abs(x));
        vec3 paint=vR.z>14.&&abs(x)<.4?vec3(.62,.45,.12):vec3(.62);col=mix(col,paint,mk*wear*.85);
        float gut=smoothstep(half_-.5,half_,abs(x));col*=1.-.35*gut;}
      vec2 mh=vec2(x-1.8,mod(y+13.*h11(L),31.)-15.);float md=length(mh);if(L>.5&&md<.42){col=mix(vec3(.09),vec3(.17),step(.5,fract(mh.x*7.))*step(.5,fract(mh.y*7.)));}
      rPud=uWet*smoothstep(.5,.66,fbm(vW.xz*.11+11.)+.12*smoothstep(half_-2.,half_,abs(x)));rHt=as.r*.02*(1.-rPud);
      vec4 fd=texture2D(uFlood,cityUv(vW.xz));float silt=smoothstep(.1,-.1,vW.y-fd.a-.1);col=mix(col,vec3(.12,.09,.06)*(.7+.6*fbm(vW.xz*.7)),silt*.7);
      col*=mix(1.,.62,uWet);diffuseColor.rgb=col;rRough=mix(mix(.92,.42,uWet),.05,rPud);`,
    rough: 'roughnessFactor=rRough;', normal: 'normal=bump(normal,rHt,uDetail);',
    emissive: 'totalEmissiveRadiance+=diffuseColor.rgb*streetLight(vW,1.)*3.2;',
    end: `{vec3 vd=normalize(vViewPosition);float fr=pow(1.-max(0.,dot(normal,vd)),4.);outgoingLight+=wetReflect(normal,mix(2.6,.35,rPud))*mix(.05,1.,fr)*mix(.32*uWet,.9,rPud);}`,
  });
}
export function pavement() {
  const m = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.9 });
  return patch(m, 'pave', {
    vPars: 'attribute vec3 aP;varying vec3 vP;', vMain: 'vP=aP;', pars: `varying vec3 vP;uniform sampler2D uConcrete,uGrass,uAsphalt;float pR,pH;${BUMP}${WETREF}`,
    color: `float d=vP.x;vec3 cn=texture2D(uConcrete,vW.xz*.2).rgb;vec2 t=vW.xz/.9;vec2 g=abs(fract(t)-.5);float line=smoothstep(.46,.49,max(g.x,g.y));float tone=.82+.3*h21(floor(t));
      vec3 side=cn*.62*tone*(1.-.45*line);vec3 gr=texture2D(uGrass,vW.xz*.12).rgb*vec3(.38,.5,.26)*(.6+.8*fbm(vW.xz*.4));vec3 yard=vP.y>.5?gr:texture2D(uAsphalt,vW.xz*.15).rgb*.62;
      float k=smoothstep(3.7,3.9,d);vec3 c=mix(side,yard,k);if(d<.32)c=vec3(.36,.355,.34)*(.8+.3*cn.r);
      vec4 fd=texture2D(uFlood,cityUv(vW.xz));c=mix(c,vec3(.12,.09,.06),.65*smoothstep(.1,-.1,vW.y-fd.a-.1));float pud=uWet*smoothstep(.58,.68,fbm(vW.xz*.2));c*=mix(1.,.66,uWet);diffuseColor.rgb=c;pR=mix(mix(.9,.55,uWet),.08,pud*(1.-k*vP.y));pH=(-line*.03+cn.r*.02);`,
    rough: 'roughnessFactor=pR;', normal: 'normal=bump(normal,pH,uDetail);', emissive: 'totalEmissiveRadiance+=diffuseColor.rgb*streetLight(vW,1.)*2.9;',
    end: `{vec3 vd=normalize(vViewPosition);float fr=pow(1.-max(0.,dot(normal,vd)),4.);outgoingLight+=wetReflect(normal,2.4)*mix(.03,.7,fr)*(1.-pR)*uWet;}`,
  });
}
export function terrain() {
  const m = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 1 });
  return patch(m, 'terrain', {
    vPars: 'varying vec3 vWN;', vMain: 'vWN=normal;', pars: `varying vec3 vWN;uniform sampler2D uGrass,uConcrete;float tH;${BUMP}
      vec3 tri(sampler2D t,vec3 p,vec3 n,float s){vec3 w=pow(abs(n),vec3(4.));w/=w.x+w.y+w.z;return texture2D(t,p.zy*s).rgb*w.x+texture2D(t,p.xz*s).rgb*w.y+texture2D(t,p.xy*s).rgb*w.z;}`,
    color: `vec3 n=normalize(vWN);float sl=1.-n.y;vec3 gr=tri(uGrass,vW,n,.07)*vec3(.5,.62,.34);vec3 far_=texture2D(uGrass,vW.xz*.006).rgb;gr*=.55+.9*far_.g;
      vec3 rk=tri(uConcrete,vW,n,.035)*vec3(.55,.52,.48);rk*=.6+.7*fbm(vec2(vW.y*.12,dot(vW.xz,vec2(.02))));float w=smoothstep(.2,.42,sl+.18*(fbm(vW.xz*.03)-.5));
      vec3 c=mix(gr*.5,rk,w);float forest=smoothstep(.45,.62,fbm(vW.xz*.012))*(1.-w)*smoothstep(700.,900.,length(vW.xz));c=mix(c,vec3(.028,.045,.026)*(.6+.9*vn(vW.xz*.18)),forest*.85);
      float a=abs(vW.x-riverXg(vW.z));if(a<37.&&vW.z>-700.){vec3 cc=tri(uConcrete,vW,n,.12)*.5;float jt=smoothstep(.02,0.,abs(fract(vW.z/12.)-.5)*.3);cc*=1.-.4*jt;c=mix(c,cc,smoothstep(37.,35.5,a)*smoothstep(-7.5,-6.,vW.y+vW.z*.0035));}
      vec4 fd=texture2D(uFlood,cityUv(vW.xz));c=mix(c,vec3(.1,.075,.05),.7*smoothstep(.15,-.15,vW.y-fd.a));c*=mix(1.,.72,uWet);diffuseColor.rgb=c;tH=fbm(vW.xz*.5)*.4+vn(vW.xz*3.)*.06;`,
    rough: 'roughnessFactor=mix(.97,.7,uWet*.6);', normal: 'normal=bump(normal,tH,uDetail*smoothstep(900.,60.,-vViewPosition.z*-1.));', emissive: 'totalEmissiveRadiance+=diffuseColor.rgb*streetLight(vW,1.)*2.;',
  });
}
/** Painted metal, glass, rubber and concrete used by vehicles, props and facilities. */
export const plain = (color: number, rough = 0.6, metal = 0, extra: Partial<THREE.MeshPhysicalMaterialParameters> = {}) => new THREE.MeshPhysicalMaterial({ color, roughness: rough, metalness: metal, ...extra });
export const paint = (color: number) => plain(color, 0.38, 0.15, { clearcoat: 1, clearcoatRoughness: 0.12 });
/** Generic props lit by the same street-light map as the ground. */
export function prop(color: number, rough = 0.8, metal = 0, k = 1.6) {
  return patch(new THREE.MeshStandardMaterial({ color, roughness: rough, metalness: metal }), 'prop' + k, { emissive: `totalEmissiveRadiance+=diffuseColor.rgb*streetLight(vW,1.)*${k.toFixed(2)};` });
}
export function concrete(scale = 0.12, tint = 0x9a9890) {
  return patch(new THREE.MeshStandardMaterial({ color: tint, roughness: 0.9 }), 'conc' + scale, { pars: `uniform sampler2D uConcrete;float cH;${BUMP}`, color: `{vec3 n=abs(normalize(cross(dFdx(vW),dFdy(vW))));vec2 u=n.y>.6?vW.xz:n.x>n.z?vW.zy:vW.xy;vec3 t=texture2D(uConcrete,u*${scale.toFixed(3)}).rgb;cH=t.r*.06;float s=fbm(vec2((vW.x+vW.z)*.25,vW.y*.02));diffuseColor.rgb*=t*1.25*mix(1.,.45,smoothstep(.45,.75,s));}`, normal: 'normal=bump(normal,cH,uDetail);', emissive: 'totalEmissiveRadiance+=diffuseColor.rgb*streetLight(vW,1.)*1.6;' });
}
