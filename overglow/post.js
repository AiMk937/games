import { THREE, U, SKY } from './world.js';
import { REFL } from './cars.js';
const VS = 'varying vec2 v;void main(){v=uv;gl_Position=vec4(position.xy,0.,1.);}';
// HDR pipeline: MSAA scene, bloom chain, then fog, wet reflections, sun shafts, motion blur and grading
export class Post {
  constructor(r) {
    this.r = r; this.sc = new THREE.Scene(); this.cam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1); this.q = new THREE.Mesh(new THREE.PlaneGeometry(2, 2)); this.q.frustumCulled = false; this.sc.add(this.q); const S = (fs, u) => new THREE.ShaderMaterial({ vertexShader: VS, fragmentShader: fs, uniforms: u, depthTest: false, depthWrite: false });
    this.down = S(`varying vec2 v;uniform sampler2D t;uniform vec2 px;uniform float first;vec3 s(vec2 o){vec3 c=min(texture2D(t,v+o*px).rgb,vec3(30.));if(first>.5){float l=max(c.r,max(c.g,c.b));c*=smoothstep(.9,2.4,l);c/=1.+l*.04;}return c;}
      void main(){vec3 c=s(vec2(0.))*.25+(s(vec2(-1.,-1.))+s(vec2(1.,-1.))+s(vec2(-1.,1.))+s(vec2(1.,1.)))*.125+(s(vec2(-2.,0.))+s(vec2(2.,0.))+s(vec2(0.,2.))+s(vec2(0.,-2.)))*.0625;gl_FragColor=vec4(c,1.);}`, { t: { value: null }, px: { value: new THREE.Vector2() }, first: { value: 0 } });
    this.up = S(`varying vec2 v;uniform sampler2D t,b;uniform vec2 px;void main(){vec3 c=vec3(0.);for(int x=-1;x<=1;x++)for(int y=-1;y<=1;y++)c+=texture2D(t,v+vec2(x,y)*px).rgb*(x==0?2.:1.)*(y==0?2.:1.);gl_FragColor=vec4(c/16.*.85+texture2D(b,v).rgb,1.);}`, { t: { value: null }, b: { value: null }, px: { value: new THREE.Vector2() } });
    this.fin = S(SKY + `varying vec2 v;uniform sampler2D tS,tB,tN;uniform highp sampler2D tD;uniform mat4 iP,P,PP;uniform vec3 cam,pcam;uniform vec2 sun;uniform float sunOn,fog,ex,mb,time,boost,hurt,ssr,rain,sat;
      vec3 rel(vec2 u,float d){vec4 p=iP*vec4(vec3(u,d)*2.-1.,1.);return p.xyz/p.w;}
      float ign(vec2 p){return fract(52.9829189*fract(dot(p,vec2(.06711056,.00583715))));}
      vec3 fogged(vec3 c,vec3 p,float d){float L=length(p);if(d>.999999)return c;vec3 D=p/L;float hy=max(cam.y+p.y*.5,0.);float f=1.-exp(-L*fog*exp(-hy*.0045));f=min(f,.94);return mix(c,skyBase(normalize(vec3(D.x,max(D.y,0.)+.03,D.z)))*.92,f);}
      vec3 get(vec2 u){float d=texture2D(tD,u).r;return fogged(min(texture2D(tS,u).rgb,vec3(60.)),rel(u,d),d);}
      vec3 aces(vec3 c){mat3 a=mat3(.59719,.07600,.02840,.35458,.90834,.13383,.04823,.01566,.83777),b=mat3(1.60475,-.10208,-.00327,-.53108,1.10813,-.07276,-.07367,-.00605,1.07602);c=a*c;c=(c*(c+.0245786)-.000090537)/(c*(.983729*c+.4329510)+.238081);return clamp(b*c,0.,1.);}
      void main(){float d=texture2D(tD,v).r;vec4 s0=texture2D(tS,v);vec3 p=rel(v,d);float n=ign(gl_FragCoord.xy+fract(time)*60.);
      float ca=boost*.0011;vec2 cd=(v-.5);vec3 c=get(v);
      // Camera motion blur, cars masked out
      if(mb>0.){vec4 q=PP*vec4(p+cam-pcam,1.);vec2 vel=(v-(q.xy/q.w*.5+.5))*mb;float vl=length(vel);vel*=min(1.,.05/max(vl,1e-5));float m=smoothstep(.1,.45,s0.a);vel*=m;
        if(vl*m>.0008){vec3 a=c;float w=1.;for(int i=0;i<8;i++){vec2 u=v+vel*((float(i)+n)/8.-.5)*1.6;vec4 t=texture2D(tS,u);float k=smoothstep(.05,.45,t.a);a+=get(u)*k;w+=k;}c=a/w;}}
      // Screen space reflections on wet ground
      float wet=clamp((s0.a-.5)*2.,0.,1.);
      if(ssr>0.&&wet>.05&&d<.99999){vec3 V=normalize(p);vec3 W=p+cam;vec2 rp=texture2D(tN,W.xz*.5+time*.05).ga-.5;vec2 rq=texture2D(tN,W.xz*1.9).ag-.5;vec3 N=normalize(vec3(rp.x*.05+rq.x*.05,1.,rp.y*.05+rq.y*.05));vec3 R=reflect(V,N);R.y=abs(R.y)+.004;
        vec3 rc=skyBase(R)*.8;float t=.3*(1.+n*.2),pt=0.;bool hit=false;for(int i=0;i<26;i++){vec3 q=p+R*t;vec4 k=P*vec4(q,1.);vec2 u=k.xy/k.w*.5+.5;if(k.w<0.||u.x<0.||u.x>1.||u.y<0.||u.y>1.)break;float sd=texture2D(tD,u).r;float a=length(rel(u,sd)),b=length(q);if(b>a+.05&&b<a+.6+t*.35&&sd<.99999){float lo=pt,hi=t;for(int j=0;j<5;j++){float m=(lo+hi)*.5;vec3 q2=p+R*m;vec4 k2=P*vec4(q2,1.);vec2 u2=k2.xy/k2.w*.5+.5;if(length(q2)>length(rel(u2,texture2D(tD,u2).r)))hi=m;else lo=m;u=u2;}float e=smoothstep(0.,.08,min(min(u.x,1.-u.x),min(u.y,1.-u.y)));rc=mix(rc,min(texture2D(tS,u).rgb,vec3(14.)),e);break;}pt=t;t*=1.21;}
        float F=.045+.955*pow(1.-max(dot(-V,N),0.),4.);c=mix(c,rc,clamp(F*wet*1.1,0.,.9));}
      if(ca>.0002){c.r=mix(c.r,get(v+cd*ca*2.).r,.8);c.b=mix(c.b,get(v-cd*ca*2.).b,.8);}
      // Sun shafts through gaps in the depth buffer
      if(sunOn>0.){vec2 dl=(sun-v)/22.;vec2 u=v+dl*n;float g=0.;float w=1.;for(int i=0;i<22;i++){g+=step(.99999,texture2D(tD,clamp(u,0.,1.)).r)*w;u+=dl;w*=.93;}float asp=1.6;float r=length((sun-v)*vec2(asp,1.));c+=uSunCol*g/12.*exp(-r*2.6)*.3*sunOn;}
      c+=texture2D(tB,v).rgb*.14;
      c*=ex;c=aces(c);c=pow(c,vec3(1./2.2));float l=dot(c,vec3(.3,.59,.11));c=mix(vec3(l),c,sat);c=mix(c,c*c*(3.-2.*c),.22);
      float vg=dot(cd,cd);c*=1.-vg*.62;c=mix(c,vec3(.75,.03,.01),hurt*smoothstep(.12,.5,vg)*.7);c+=(n-.5)*.018;gl_FragColor=vec4(c,1.);}`,
      { ...U, tS: { value: null }, tB: { value: null }, tD: { value: null }, tN: U.uNoise, iP: { value: new THREE.Matrix4() }, P: { value: new THREE.Matrix4() }, PP: { value: new THREE.Matrix4() }, cam: { value: new THREE.Vector3() }, pcam: { value: new THREE.Vector3() }, sun: { value: new THREE.Vector2() }, sunOn: { value: 0 }, fog: { value: .0005 }, ex: { value: 1 }, mb: { value: 1 }, time: { value: 0 }, boost: { value: 0 }, hurt: { value: 0 }, ssr: { value: 1 }, rain: { value: 0 }, sat: { value: 1.1 } });
    // One-face-per-frame reflection cube
    this.cubeRT = new THREE.WebGLCubeRenderTarget(256, { type: THREE.HalfFloatType, generateMipmaps: false }); this.cubeCam = new THREE.PerspectiveCamera(-90, 1, .5, 7000); this.face = 0; REFL.uRefl.value = this.cubeRT.texture;
  }
  size(w, h, samples) { for (const t of [this.rt, ...(this.mips || [])]) if (t) { if (t.depthTexture) t.depthTexture.dispose(); t.dispose(); } const o = { type: THREE.HalfFloatType, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, generateMipmaps: false }; this.rt = new THREE.WebGLRenderTarget(w, h, { ...o, samples }); this.rt.depthTexture = new THREE.DepthTexture(w, h, THREE.UnsignedIntType); this.mips = []; let a = w, b = h; for (let i = 0; i < 6; i++) { a = Math.max(2, a >> 1); b = Math.max(2, b >> 1); this.mips.push(new THREE.WebGLRenderTarget(a, b, { ...o, depthBuffer: false })); } this.ups = this.mips.slice(0, -1).map(m => { const t = new THREE.WebGLRenderTarget(m.width, m.height, { ...o, depthBuffer: false }); this.mips.push(t); return t; }); this.w = w; this.h = h; this.reset = true; }
  pass(m, t) { this.q.material = m; this.r.setRenderTarget(t); this.r.render(this.sc, this.cam); }
  // Face order and orientation follow the WebGL cube convention
  cube(scene, pos, n = 1) {
    const D = [[1, 0, 0, 0, 1, 0], [-1, 0, 0, 0, 1, 0], [0, 1, 0, 0, 0, -1], [0, -1, 0, 0, 0, 1], [0, 0, 1, 0, 1, 0], [0, 0, -1, 0, 1, 0]], c = this.cubeCam, sh = this.r.shadowMap.autoUpdate; this.r.shadowMap.autoUpdate = false;
    for (; n--;) { const f = this.face = (this.face + 1) % 6, d = D[f]; c.position.copy(pos); c.up.set(d[3], d[4], d[5]); c.lookAt(pos.x + d[0], pos.y + d[1], pos.z + d[2]); c.layers.set(0); c.updateMatrixWorld(); this.r.setRenderTarget(this.cubeRT, f); this.r.clear(); this.r.render(scene, c); } this.r.shadowMap.autoUpdate = sh;
  }
  render(scene, cam, o) {
    const r = this.r, u = this.fin.uniforms; r.setRenderTarget(this.rt); r.clear(); r.render(scene, cam);
    let src = this.rt.texture, sw = this.w, sh = this.h; for (let i = 0; i < 6; i++) { const m = this.mips[i], d = this.down.uniforms; d.t.value = src; d.px.value.set(1 / sw, 1 / sh); d.first.value = i === 0 ? 1 : 0; this.pass(this.down, m); src = m.texture; sw = m.width; sh = m.height; }
    for (let i = 4; i >= 0; i--) { const q = this.up.uniforms; q.t.value = src; q.b.value = this.mips[i].texture; q.px.value.set(1 / sw, 1 / sh); this.pass(this.up, this.ups[i]); src = this.ups[i].texture; sw = this.ups[i].width; sh = this.ups[i].height; }
    const V = cam.matrixWorldInverse.clone().setPosition(0, 0, 0), PV = new THREE.Matrix4().multiplyMatrices(cam.projectionMatrix, V); u.P.value.copy(PV); u.iP.value.copy(PV).invert(); if (this.reset || !this.pv) { this.pv = PV.clone(); this.pc = cam.position.clone(); this.reset = false; } u.PP.value.copy(this.pv); u.pcam.value.copy(this.pc); u.cam.value.copy(cam.position); this.pv.copy(PV); this.pc.copy(cam.position);
    const s = new THREE.Vector4(U.uSun.value.x, U.uSun.value.y, U.uSun.value.z, 0).applyMatrix4(PV); u.sun.value.set(s.x / s.w * .5 + .5, s.y / s.w * .5 + .5); const off = Math.max(Math.abs(s.x / s.w), Math.abs(s.y / s.w)); u.sunOn.value = s.w > 0 && o.rays ? Math.max(0, 1 - Math.max(0, off - .9) * 2) : 0;
    u.tS.value = this.rt.texture; u.tD.value = this.rt.depthTexture; u.tB.value = src; for (const k of ['fog', 'ex', 'mb', 'time', 'boost', 'hurt', 'ssr', 'sat']) u[k].value = o[k]; this.pass(this.fin, null);
  }
}
