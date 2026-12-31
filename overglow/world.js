import * as THREE from 'https://cdn.jsdelivr.net/npm/three@0.160.1/build/three.module.min.js';
// Alpha channel is a mask for the post pass: 0 = car, .5 = world, up to 1 = wet road
THREE.ShaderChunk.opaque_fragment = `
#ifndef OUTA
#define OUTA .5
#endif
#ifdef OPAQUE
diffuseColor.a = 1.0;
#endif
gl_FragColor = vec4( outgoingLight, diffuseColor.a );
#ifdef OPAQUE
gl_FragColor.a = OUTA;
#endif`;

export const clamp = (v, a, b) => v < a ? a : v > b ? b : v;
export const lerp = (a, b, t) => a + (b - a) * t;
export const smooth = (a, b, v) => { v = clamp((v - a) / (b - a), 0, 1); return v * v * (3 - 2 * v); };
export function rng(s) { return () => { s |= 0; s = s + 0x6D2B79F5 | 0; let t = Math.imul(s ^ s >>> 15, 1 | s); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }
const hash = (x, y) => { let h = Math.imul(x, 374761393) + Math.imul(y, 668265263) | 0; h = Math.imul(h ^ h >>> 13, 1274126177); return ((h ^ h >>> 16) >>> 0) / 4294967296; };
// Value noise, optionally tiling with period w
function vn(x, y, w) {
  let i = Math.floor(x), j = Math.floor(y), f = x - i, g = y - j; f = f * f * (3 - 2 * f); g = g * g * (3 - 2 * g);
  let a = i + 1, b = j + 1; if (w) { i = (i % w + w) % w; j = (j % w + w) % w; a = (a % w + w) % w; b = (b % w + w) % w; }
  return lerp(lerp(hash(i, j), hash(a, j), f), lerp(hash(i, b), hash(a, b), f), g);
}
const fbm = (x, y, o = 4) => { let s = 0, a = .5; for (let k = 0; k < o; k++) { s += a * vn(x, y); x = x * 2.03 + 17; y = y * 2.03 + 31; a *= .5; } return s; };

// Shared uniforms for sky, fog, water, lamps
export const U = {
  uTime: { value: 0 }, uSun: { value: new THREE.Vector3(0, 1, 0) }, uSunCol: { value: new THREE.Color() }, uZen: { value: new THREE.Color() }, uHor: { value: new THREE.Color() },
  uGlow: { value: new THREE.Color() }, uCloud: { value: .5 }, uStars: { value: 0 }, uWet: { value: 0 }, uLamp: { value: 0 }, uNoise: { value: null }, uCam: { value: new THREE.Vector3() }
};
export const SKY = `uniform vec3 uSun,uSunCol,uZen,uHor,uGlow;
vec3 skyBase(vec3 d){float h=clamp(d.y,0.,1.);vec3 c=mix(uHor,uZen,pow(h,.5));float s=max(dot(d,uSun),0.);
c+=uGlow*(pow(s,4.)*.35+pow(s,24.)*.7+pow(s,180.)*1.5)*(1.-h*.4);return c;}`;

export const TOD = {
  golden: { name: 'Golden hour', sun: [.8, .2, .5], sc: [1, .6, .3], si: 7, zen: [.1, .24, .52], hor: [.98, .6, .4], glow: [1.25, .52, .16], cloud: .55, stars: 0, wet: 0, lamp: 0, env: 1.15, exp: 1.02, fog: .0005, hemi: [.6, .62, .85, .5, .36, .26, 1.1] },
  noon: { name: 'Clear noon', sun: [.42, .72, .5], sc: [1, .94, .84], si: 5.2, zen: [.07, .22, .62], hor: [.55, .74, .95], glow: [.5, .45, .35], cloud: .5, stars: 0, wet: 0, lamp: 0, env: 1, exp: .98, fog: .00034, hemi: [.6, .75, 1, .35, .38, .2, .6] },
  night: { name: 'Midnight rain', sun: [-.5, .45, .55], sc: [.5, .66, 1], si: .5, zen: [.008, .016, .042], hor: [.04, .06, .105], glow: [.05, .07, .11], cloud: .72, stars: .2, wet: 1, lamp: 1, env: .8, exp: 1.7, fog: .0011, hemi: [.12, .17, .3, .06, .07, .09, .42] }
};

export const TRACKS = {
  coast: {
    name: 'Sakura Coast', tree: 'sakura', grass: [.23, .33, .09], bridge: [150, 385], bay: [285, 215, 120],
    pts: [[-300, 212, 6], [-150, 226, 6], [0, 226, 6], [140, 216, 8], [270, 184, 14], [368, 106, 15], [400, -20, 17], [342, -130, 25], [388, -250, 36], [295, -345, 44], [160, -312, 48], [104, -200, 45], [0, -150, 42], [-90, -230, 41], [-190, -335, 36], [-325, -310, 28], [-385, -195, 20], [-318, -92, 16], [-372, 18, 11], [-420, 125, 7]]
  },
  ember: {
    name: 'Ember Pass', tree: 'maple', grass: [.36, .3, .09], bridge: null, bay: null,
    pts: [[-60, 200, 10], [80, 214, 10], [230, 196, 13], [330, 120, 20], [300, 10, 29], [210, -50, 36], [235, -150, 45], [350, -205, 54], [335, -320, 61], [200, -362, 63], [70, -318, 58], [20, -205, 51], [-60, -110, 45], [-180, -130, 40], [-270, -230, 36], [-390, -210, 31], [-425, -80, 24], [-330, 10, 18], [-352, 120, 13], [-220, 184, 10]]
  }
};
export const HALF = 7.6, RAIL = 10.3;

// Resample the control points into evenly spaced frames with curvature and banking
export function buildTrack(def) {
  const P = def.pts, n = P.length, raw = [];
  const cr = (a, b, c, d, t) => .5 * (2 * b + (c - a) * t + (2 * a - 5 * b + 4 * c - d) * t * t + (3 * b - a - 3 * c + d) * t * t * t);
  for (let i = 0; i < n; i++) for (let k = 0; k < 60; k++) raw.push([0, 1, 2].map(j => cr(P[(i + n - 1) % n][j], P[i][j], P[(i + 1) % n][j], P[(i + 2) % n][j], k / 60)));
  const L = [0]; for (let i = 1; i <= raw.length; i++) { const a = raw[i - 1], b = raw[i % raw.length]; L.push(L[i - 1] + Math.hypot(a[0] - b[0], a[1] - b[1])); }
  const len = L[raw.length], N = Math.round(len / 2.5), T = { def, len, N, ds: len / N, x: [], z: [], y: [], tx: [], tz: [], k: [], bank: [], br: [] };
  let j = 0; for (let i = 0; i < N; i++) { const s = i * T.ds; while (L[j + 1] < s) j++; const f = (s - L[j]) / (L[j + 1] - L[j]), a = raw[j], b = raw[(j + 1) % raw.length]; T.x.push(lerp(a[0], b[0], f)); T.z.push(lerp(a[1], b[1], f)); T.y.push(lerp(a[2], b[2], f)); }
  const blur = (a, r, p = 2) => { for (; p--;) { const c = a.slice(); for (let i = 0; i < N; i++) { let s = 0; for (let q = -r; q <= r; q++) s += c[(i + q + N) % N]; a[i] = s / (2 * r + 1); } } };
  blur(T.x, 5, 1); blur(T.z, 5, 1); blur(T.y, 12);
  for (let i = 0; i < N; i++) { const a = (i + 1) % N, b = (i + N - 1) % N, dx = T.x[a] - T.x[b], dz = T.z[a] - T.z[b], l = Math.hypot(dx, dz); T.tx.push(dx / l); T.tz.push(dz / l); }
  for (let i = 0; i < N; i++) { const a = (i + 1) % N, b = (i + N - 1) % N; T.k.push(((T.tx[a] - T.tx[b]) * -T.tz[i] + (T.tz[a] - T.tz[b]) * T.tx[i]) / (2 * T.ds)); }
  blur(T.k, 4); T.bank = T.k.map(k => clamp(k * 6, -.11, .11)); blur(T.bank, 8);
  const B = def.bridge; T.br = T.x.map((x, i) => B && T.z[i] > 90 && x > B[0] && x < B[1] ? 1 : 0); T.brRaw = T.br.slice(); blur(T.br, 4);
  // Nearest frame search; hint makes it cheap for moving cars
  T.near = (x, z, h = -1) => {
    let bi = 0, bd = 1e18; const q = i => { const d = (T.x[i] - x) ** 2 + (T.z[i] - z) ** 2; if (d < bd) { bd = d; bi = i; } };
    if (h < 0) for (let i = 0; i < N; i++) q(i); else for (let o = -14; o <= 14; o++) q((h + o + N) % N);
    const along = (x - T.x[bi]) * T.tx[bi] + (z - T.z[bi]) * T.tz[bi]; return { i: bi, s: (bi * T.ds + along + len) % len, l: -(x - T.x[bi]) * T.tz[bi] + (z - T.z[bi]) * T.tx[bi], d2: bd };
  };
  // World point and height for track coordinates (s along, l lateral)
  T.at = (s, l, o = {}) => {
    s = ((s % len) + len) % len; const f = s / T.ds, i = Math.floor(f) % N, k = (i + 1) % N, t = f - Math.floor(f);
    const tx = lerp(T.tx[i], T.tx[k], t), tz = lerp(T.tz[i], T.tz[k], t); o.i = i; o.tx = tx; o.tz = tz; o.bank = lerp(T.bank[i], T.bank[k], t);
    o.x = lerp(T.x[i], T.x[k], t) - tz * l; o.z = lerp(T.z[i], T.z[k], t) + tx * l; o.y = lerp(T.y[i], T.y[k], t) - l * o.bank; o.h = Math.atan2(tx, tz); o.slope = (T.y[k] - T.y[i]) / T.ds; return o;
  };
  // Lamp positions every 40m, alternating handled in the shader
  return T;
}

// Merge simple geometries that share attributes
export function merge(list) {
  const out = new THREE.BufferGeometry(), names = Object.keys(list[0].attributes);
  list = list.map(g => g.index ? g.toNonIndexed() : g);
  for (const n of names) { const its = list[0].attributes[n].itemSize, tot = list.reduce((a, g) => a + g.attributes[n].count, 0), arr = new Float32Array(tot * its); let o = 0; for (const g of list) { arr.set(g.attributes[n].array, o); o += g.attributes[n].array.length; } out.setAttribute(n, new THREE.BufferAttribute(arr, its)); }
  return out;
}
const tint = (g, r, gg, b) => { const n = g.attributes.position.count, a = new Float32Array(n * 3); for (let i = 0; i < n; i++) { a[i * 3] = r; a[i * 3 + 1] = gg; a[i * 3 + 2] = b; } g.setAttribute('color', new THREE.BufferAttribute(a, 3)); return g; };
const box = (w, h, d, x, y, z, c, ry = 0) => tint(new THREE.BoxGeometry(w, h, d).rotateY(ry).translate(x, y, z), ...c);
const cyl = (a, b, h, x, y, z, c, s = 10) => tint(new THREE.CylinderGeometry(a, b, h, s).translate(x, y, z), ...c);

// Inject code into a standard material
export function patch(m, o, uni = {}) {
  m.onBeforeCompile = s => {
    Object.assign(s.uniforms, U, uni);
    s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vWp;uniform float uTime;\n' + (o.vh || '')).replace('#include <begin_vertex>', `#include <begin_vertex>
      ${o.v || ''}
      #ifdef USE_INSTANCING
      vWp=(modelMatrix*instanceMatrix*vec4(transformed,1.)).xyz;
      #else
      vWp=(modelMatrix*vec4(transformed,1.)).xyz;
      #endif`);
    let f = s.fragmentShader.replace('#include <common>', '#include <common>\nvarying vec3 vWp;uniform sampler2D uNoise;uniform float uTime,uWet,uLamp;\n' + (o.fh || ''));
    const add = (tag, code) => { if (code) f = f.replace(`#include <${tag}>`, `#include <${tag}>\n${code}`); };
    add('map_fragment', o.color); add('roughnessmap_fragment', o.rough); add('normal_fragment_maps', o.normal); add('emissivemap_fragment', o.emis); add('opaque_fragment', o.out);
    s.fragmentShader = f;
  };
  m.customProgramCacheKey = () => (o.key || '') + JSON.stringify(o).length; return m;
}

function noiseTex() {
  const S = 512, d = new Uint8Array(S * S * 4), oct = (x, y, b, o) => { let s = 0, a = .5, w = b; for (let k = 0; k < o; k++) { s += a * vn(x * w / S + k * 0, y * w / S, w); w *= 2; a *= .5; } return s / (1 - Math.pow(.5, o)); };
  for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) { const i = (y * S + x) * 4; d[i] = oct(x, y, 4, 6) * 255; d[i + 1] = oct(x, y, 32, 4) * 255; d[i + 2] = hash(x, y) * 255; d[i + 3] = oct(x + 99, y + 57, 8, 5) * 255; }
  const t = new THREE.DataTexture(d, S, S); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.magFilter = THREE.LinearFilter; t.minFilter = THREE.LinearMipmapLinearFilter; t.generateMipmaps = true; t.anisotropy = 8; t.needsUpdate = true; return t;
}
function canvasTex(w, h, fn, srgb = true) { const c = document.createElement('canvas'); c.width = w; c.height = h; fn(c.getContext('2d'), w, h); const t = new THREE.CanvasTexture(c); if (srgb) t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8; return t; }

function skyDome() {
  const m = new THREE.Mesh(new THREE.SphereGeometry(8000, 48, 32), new THREE.ShaderMaterial({
    side: THREE.BackSide, depthWrite: false, uniforms: U,
    vertexShader: 'varying vec3 d;void main(){d=position;vec4 p=projectionMatrix*mat4(mat3(modelViewMatrix))*vec4(position,1.);gl_Position=p.xyww;}',
    fragmentShader: SKY + `uniform sampler2D uNoise;uniform float uTime,uCloud,uStars;varying vec3 d;
    float den(vec2 p){float a=texture2D(uNoise,p*.09+uTime*.0004).r,b=texture2D(uNoise,p*.31-uTime*.0006).a,c=texture2D(uNoise,p*1.1).g;return a*.62+b*.27+c*.11;}
    void main(){vec3 v=normalize(d);vec3 c=skyBase(v);float s=max(dot(v,uSun),0.);
    vec2 st=v.xz/(abs(v.y)+.3);float r=texture2D(uNoise,st*.9).b;c+=uStars*smoothstep(.995,1.,r)*smoothstep(.05,.4,v.y)*2.;
    c+=uSunCol*(smoothstep(.99982,.9999,s)*38.+pow(s,900.)*2.);
    if(v.y>.005){vec2 p=v.xz/(v.y+.09)*.75;float n=den(p);float cv=smoothstep(1.-uCloud,1.-uCloud+.2,n+.06)*smoothstep(.005,.12,v.y);
      float n2=den(p+uSun.xz*.22);float lit=clamp(.62+(n-n2)*4.5,0.,1.4);
      vec3 cl=mix(uZen*.9+uHor*.32,uHor*.75+uSunCol*.2+uGlow*pow(s,5.)*1.6,lit);c=mix(c,cl,cv*.88);}
    gl_FragColor=vec4(c,.5);}`
  })); m.frustumCulled = false; m.renderOrder = -10; return m;
}

export class World {
  constructor(renderer, q) { this.r = renderer; this.q = q; U.uNoise.value = noiseTex(); this.scene = new THREE.Scene(); this.sky = skyDome(); this.scene.add(this.sky);
    this.sun = new THREE.DirectionalLight(0xffffff, 3); this.sun.castShadow = true; const c = this.sun.shadow.camera; c.left = c.bottom = -75; c.right = c.top = 75; c.near = 1; c.far = 500; this.sun.shadow.bias = -.0004; this.sun.shadow.normalBias = .06; this.setShadow(q.shadow);
    this.hemi = new THREE.HemisphereLight(); this.scene.add(this.sun, this.sun.target, this.hemi); this.pm = new THREE.PMREMGenerator(renderer); this.grp = null; this.water = this.mkWater(); this.scene.add(this.water); }
  setShadow(s) { this.sun.shadow.mapSize.set(s, s); if (this.sun.shadow.map) { this.sun.shadow.map.dispose(); this.sun.shadow.map = null; } }
  // Apply a time of day: lights, sky, wetness and the static environment map
  setTod(k) {
    const t = TOD[k]; this.tod = t; this.todKey = k; U.uSun.value.set(...t.sun).normalize(); U.uSunCol.value.setRGB(...t.sc).multiplyScalar(t.si * .5); U.uZen.value.setRGB(...t.zen); U.uHor.value.setRGB(...t.hor); U.uGlow.value.setRGB(...t.glow);
    U.uCloud.value = t.cloud; U.uStars.value = t.stars; U.uWet.value = t.wet; U.uLamp.value = t.lamp; this.sun.color.setRGB(...t.sc); this.sun.intensity = t.si; const h = t.hemi; this.hemi.color.setRGB(h[0], h[1], h[2]); this.hemi.groundColor.setRGB(h[3], h[4], h[5]); this.hemi.intensity = h[6];
    const s = new THREE.Scene(), d = skyDome(); d.scale.setScalar(.01); s.add(d); const g = new THREE.Mesh(new THREE.CircleGeometry(60, 24).rotateX(-Math.PI / 2).translate(0, -3, 0), new THREE.MeshBasicMaterial({ color: new THREE.Color(...t.hor).multiplyScalar(.22) })); s.add(g);
    if (this.env) this.env.dispose(); this.env = this.pm.fromScene(s, 0, .1, 100); this.scene.environment = this.env.texture; this.envI = t.env; this.scene.traverse(o => { if (o.isMesh && o.material.isMeshStandardMaterial && !o.material.userData.own) o.material.envMapIntensity = t.env * (o.material.userData.ei ?? 1); });
  }
  mkWater() {
    const w = new THREE.Mesh(new THREE.PlaneGeometry(16000, 16000, 1, 1).rotateX(-Math.PI / 2), new THREE.ShaderMaterial({
      uniforms: U, vertexShader: 'varying vec3 w;void main(){w=(modelMatrix*vec4(position,1.)).xyz;gl_Position=projectionMatrix*viewMatrix*vec4(w,1.);}',
      fragmentShader: SKY + `uniform sampler2D uNoise;uniform float uTime;varying vec3 w;
      vec2 g(vec2 p,float s){vec2 e=vec2(.004,0.);float a=texture2D(uNoise,p).a;return vec2(texture2D(uNoise,p+e.xy).a-a,texture2D(uNoise,p+e.yx).a-a)*s;}
      void main(){vec3 V=w-cameraPosition;float D=length(V);V/=D;float t=uTime;float f=1./(1.+D*.004);
      vec2 n=g(w.xz*.006+t*.0035,3.)+g(w.zx*.021-t*.006,2.2)+g(w.xz*.09+vec2(t*.02,-t*.013),1.3)*f+g(w.xz*.3-t*.03,.7)*f*f;
      vec3 N=normalize(vec3(n.x*2.2,1.,n.y*2.2));vec3 R=reflect(V,N);R.y=abs(R.y);
      float F=.02+.98*pow(1.-max(dot(-V,N),0.),5.);vec3 deep=mix(vec3(.004,.05,.075),uZen*.35+vec3(0.,.02,.03),.4)*(length(uSunCol)*.45+.08);
      vec3 c=mix(deep,skyBase(R),clamp(F,0.,1.));float sp=max(dot(R,uSun),0.);c+=uSunCol*(pow(sp,700.)*22.+pow(sp,90.)*.55);
      float cr=texture2D(uNoise,w.xz*.012+t*.002).r*texture2D(uNoise,w.xz*.11-t*.01).g;c+=(uHor*.4+uSunCol*.12)*smoothstep(.40,.52,cr)*.35*f;
      gl_FragColor=vec4(c,.5);}`
    })); w.position.y = -.4; return w;
  }
  async build(key, step = async () => {}) {
    if (this.grp) { this.scene.remove(this.grp); this.grp.traverse(o => { if (o.geometry) o.geometry.dispose(); }); }
    const def = TRACKS[key], T = this.T = buildTrack(def), G = this.grp = new THREE.Group(), R = rng(7); this.key = key; this.scene.add(G); this.chunks = [];
    // Natural land height before the road is carved in
    const coast = key === 'coast', H = (x, z) => {
      const wob = (vn(x * .006 + 3, z * .006) - .5) * 90, seaZ = coast ? 262 : 330, inl = smooth(seaZ + 25, seaZ - 90, z + wob * .6), r = Math.hypot(x, z + 60);
      let h = lerp(-22, 5, smooth(seaZ + 40, seaZ - 20, z + wob * .35)) + inl * (fbm(x * .0042 + 5, z * .0042 + 2, 5) * 88 - 18 + smooth(150, -420, z) * 34);
      h += inl * smooth(560, 1900, r) * smooth(60, -900, z) * (1 - Math.abs(fbm(x * .0009, z * .0009, 4) * 2 - 1)) * (coast ? 420 : 640);
      if (z > 900) h += Math.max(0, fbm(x * .0011 + 9, z * .0011, 3) - .5) * 900 * smooth(900, 2000, z);
      if (def.bay) { const q = Math.hypot(x - def.bay[0], (z - def.bay[1])); h = lerp(-16, h, smooth(def.bay[2] * .55, def.bay[2] * 1.25, q)); } return h;
    };
    const S = 640, n = 321, cs = 2 * S / (n - 1), ha = new Float32Array(n * n), da = new Float32Array(n * n); let hint = -1;
    for (let j = 0; j < n; j++) {
      if (j % 60 === 0) await step('Shaping the hills', j / n * .45);
      for (let i = 0; i < n; i++) {
        const x = -S + i * cs, z = -S + j * cs; let bi = 0, bd = 1e18; for (let k = 0; k < T.N; k += 4) { const d = (T.x[k] - x) ** 2 + (T.z[k] - z) ** 2; if (d < bd) { bd = d; bi = k; } }
        const q = T.near(x, z, bi), d = Math.sqrt(q.d2), nat = H(x, z), i2 = q.i, l = clamp(q.l, -16, 16), road = T.y[i2] - l * T.bank[i2] - .42, tgt = lerp(road, Math.min(nat, road - 9), smooth(.2, .8, T.br[i2]));
        ha[j * n + i] = lerp(tgt, nat, smooth(15, 70, d)); da[j * n + i] = d;
      }
    }
    const grid = (a, x, z) => { const u = clamp((x + S) / cs, 0, n - 1.001), v = clamp((z + S) / cs, 0, n - 1.001), i = u | 0, j = v | 0, f = u - i, g = v - j, A = a[j * n + i], B = a[j * n + i + 1], C = a[(j + 1) * n + i], D = a[(j + 1) * n + i + 1]; return f + g < 1 ? A + (B - A) * f + (C - A) * g : D + (C - D) * (1 - f) + (B - D) * (1 - g); };
    this.ground = (x, z) => grid(ha, x, z); const dist = (x, z) => grid(da, x, z);
    // Terrain mesh and its rock, grass and sand shading
    const gr = def.grass, tm = patch(new THREE.MeshStandardMaterial({ roughness: .95 }), {
      key: 'ter' + key, color: `vec3 wn=normalize(cross(dFdx(vWp),dFdy(vWp)));if(wn.y<0.)wn=-wn;float a1=texture2D(uNoise,vWp.xz*.013).r,a2=texture2D(uNoise,vWp.xz*.17).g,a3=texture2D(uNoise,vWp.xz*.6).a;
      vec3 gs=vec3(${gr.map(v => v.toFixed(3))})*(.42+a2*.55+a3*.5);gs=mix(gs,gs*vec3(1.5,1.15,.6),smoothstep(.45,.7,a1));
      vec3 rk=mix(vec3(.12,.105,.095),vec3(.36,.32,.28),texture2D(uNoise,vec2(vWp.x+vWp.z,vWp.y*2.6)*.035).a)*(.6+a3*.7);
      vec3 sd=vec3(.62,.5,.34)*(.75+a3*.4);vec3 far=vec3(.045,.085,.035)*(.6+a2*.9);
      gs=mix(gs,far,smoothstep(120.,420.,length(vWp-cameraPosition))*.65);
      float st=smoothstep(.80,.66,wn.y+(a2-.5)*.22);vec3 tc=mix(gs,rk,st);tc=mix(sd,tc,smoothstep(1.2,3.4,vWp.y+(a2-.5)*2.));tc*=mix(.35,1.,smoothstep(-.6,.5,vWp.y));
      float sn=smoothstep(190.,300.,vWp.y+(a1-.5)*160.+a2*40.)*smoothstep(.45,.75,wn.y);tc=mix(tc,vec3(.85,.88,.95),sn);diffuseColor.rgb=tc;`,
      rough: 'roughnessFactor=mix(.95,.55,uWet);',
      normal: `{vec2 e=vec2(.0025,0.);vec2 p=vWp.xz*.12;float b=texture2D(uNoise,p).g;vec2 gd=vec2(texture2D(uNoise,p+e.xy).g-b,texture2D(uNoise,p+e.yx).g-b)*5.;normal=normalize(normal+(viewMatrix*vec4(-gd.x,0.,-gd.y,0.)).xyz);}`
    }); this.terM = tm;
    const mk = (n, S, f) => { const p = new Float32Array(n * n * 3), ix = new Uint32Array((n - 1) * (n - 1) * 6); let o = 0; for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) { const x = -S + 2 * S * i / (n - 1), z = -S + 2 * S * j / (n - 1), q = (j * n + i) * 3; p[q] = x; p[q + 1] = f(x, z, j * n + i); p[q + 2] = z; if (i < n - 1 && j < n - 1) { const a = j * n + i; ix[o++] = a; ix[o++] = a + n; ix[o++] = a + 1; ix[o++] = a + 1; ix[o++] = a + n; ix[o++] = a + n + 1; } } const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(p, 3)); g.setIndex(new THREE.BufferAttribute(ix, 1)); g.computeVertexNormals(); return g; };
    const ter = new THREE.Mesh(mk(n, S, (x, z, i) => ha[i]), tm); ter.receiveShadow = true; ter.castShadow = true; G.add(ter);
    G.add(new THREE.Mesh(mk(181, 5400, (x, z) => Math.max(Math.abs(x), Math.abs(z)) < S - 20 ? -60 : H(x, z) - 1), tm));
    // Snow-capped volcano on the horizon
    const vg = new THREE.CylinderGeometry(150, 2600, 1500, 90, 40, true), vp = vg.attributes.position; for (let i = 0; i < vp.count; i++) { let y = vp.getY(i) / 1500 + .5, a = Math.atan2(vp.getZ(i), vp.getX(i)), r = lerp(2600, 170, Math.pow(y, .42)) * (1 + (vn(a * 5 + 40, y * 5) - .5) * .16 * (1 - y)); vp.setXYZ(i, Math.cos(a) * r, y * 1500 + (vn(a * 7 + 40, 3) - .5) * 16 * y, Math.sin(a) * r); } vg.computeVertexNormals();
    const vol = new THREE.Mesh(vg, patch(new THREE.MeshStandardMaterial({ roughness: 1 }), { key: 'vol', color: `float vy=vWp.y,va=atan(vWp.z+4300.,vWp.x+900.);float vn1=texture2D(uNoise,vec2(va*2.2,vy*.0002)).r*texture2D(uNoise,vec2(va*7.,vy*.0006)).a;diffuseColor.rgb=mix(vec3(.10,.14,.20),vec3(.95,.96,1.),smoothstep(700.,1000.,vy+vn1*900.-180.));` })); vol.position.set(-900, -20, -4300); G.add(vol);
    await step('Laying asphalt', .5); this.road(G, T); this.rails(G, T); this.props(G, T, R, dist);
    await step('Planting trees', .62); this.trees(G, T, R, def, dist);
    await step('Growing grass', .78); this.grass(G, T, R, def); await step('Lighting the scene', .92);
    if (this.todKey) this.setTod(this.todKey);
  }
  // Ribbon helper: lateral/height profile swept along the track
  ribbon(T, prof, from = 0, to = T.N, y0 = 0) {
    const m = prof.length, c = to - from, p = [], u = [], ix = []; for (let q = 0; q <= c; q++) { const i = (from + q) % T.N; for (const [l, y] of prof) { p.push(T.x[i] - T.tz[i] * l, T.y[i] - l * T.bank[i] + y + y0, T.z[i] + T.tx[i] * l); u.push((from + q) * T.ds, l); } }
    for (let q = 0; q < c; q++) for (let k = 0; k < m - 1; k++) { const a = q * m + k; ix.push(a, a + m, a + 1, a + 1, a + m, a + m + 1); }
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(p, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(u, 2)); g.setIndex(ix); g.computeVertexNormals(); return g;
  }
  road(G, T) {
    const k = new Float32Array((T.N + 1)); for (let i = 0; i <= T.N; i++) k[i] = T.k[i % T.N]; const kt = new THREE.DataTexture(new Uint8Array([...Array(T.N)].flatMap((_, i) => [clamp(128 + T.k[i] * 4000, 0, 255), T.br[i] * 255, 0, 255])), T.N, 1); kt.wrapS = THREE.RepeatWrapping; kt.magFilter = kt.minFilter = THREE.LinearFilter; kt.needsUpdate = true;
    const m = this.roadM = patch(new THREE.MeshStandardMaterial({ roughness: .9, side: THREE.DoubleSide }), {
      key: 'road', vh: 'varying vec2 vR;', v: 'vR=uv;', fh: `varying vec2 vR;uniform sampler2D uK;uniform float uLen;float wetA;float roadA;float ln(float x,float c,float w){float a=fwidth(x)*.75;return smoothstep(w+a,w-a,abs(x-c));}`,
      color: `float S=vR.x,Lr=vR.y,al=abs(Lr);vec4 kk=texture2D(uK,vec2(S/uLen,.5));float cv=(kk.r-.502)*2.;float brg=kk.g;
      float g1=texture2D(uNoise,vWp.xz*.35).g,g2=texture2D(uNoise,vWp.xz*1.7).b,g3=texture2D(uNoise,vWp.xz*.018).r,g4=texture2D(uNoise,vWp.xz*.06).a;
      vec3 as=vec3(.115,.11,.11)*(.65+g1*.45+g2*.45)*(.75+g3*.5);
      float tr=exp(-pow((al-3.4)*1.1,2.))*.3+exp(-pow((Lr+sign(cv)*2.)*.35,2.))*.25;as*=1.-tr*(.5+g4);
      float crk=smoothstep(.018,.0,abs(texture2D(uNoise,vWp.xz*.05).r-.5))*smoothstep(.5,.62,g3);as*=1.-crk*.6;
      roadA=1.-smoothstep(${HALF.toFixed(2)},${(HALF + .12).toFixed(2)},al);
      float wear=smoothstep(.2,.55,g1+g4*.35);
      float w=ln(al,7.1,.09)+ln(Lr,0.,.07)*step(fract(S/9.),.5)*step(abs(cv),.35)+ln(Lr,0.,.07)*step(.35,abs(cv));as=mix(as,vec3(.72,.7,.66),clamp(w,0.,1.)*wear*.9);
      float sl=mod(S+4.,uLen)-4.;if(sl<1.2&&sl>-1.2&&al<7.6){float ck=mod(floor(sl/.6+4.)+floor(Lr/.6+40.),2.);as=mix(vec3(.02),vec3(.8),ck);}
      float cu=step(7.6,al)*step(al,8.5)*step(.16,abs(cv));vec3 cc=mix(vec3(.72,.05,.03),vec3(.8),step(.5,fract(S/3.2)))*(.7+g1*.4);
      vec3 sh=mix(vec3(.2,.17,.13)*(.5+g1*.9),vec3(.16,.2,.07)*(.5+g1),smoothstep(9.2,11.,al+g4*1.5));sh=mix(sh,vec3(.22,.21,.2)*(.7+g1*.4),brg);
      diffuseColor.rgb=mix(mix(sh,cc,cu),as,roadA);float pud=smoothstep(.44,.62,g3*.6+g4*.45);wetA=uWet*(.55+.45*pud)*mix(.35,1.,max(roadA,brg));diffuseColor.rgb*=1.-uWet*.45;`,
      rough: 'roughnessFactor=mix(.82+g1*.15,.32,wetA);',
      normal: `{vec2 e=vec2(.003,0.);vec2 p=vWp.xz*1.3;float b=texture2D(uNoise,p).g;vec2 gd=vec2(texture2D(uNoise,p+e.xy).g-b,texture2D(uNoise,p+e.yx).g-b)*mix(1.2,.15,wetA)*smoothstep(90.,10.,length(vWp-cameraPosition));normal=normalize(normal+(viewMatrix*vec4(-gd.x,0.,-gd.y,0.)).xyz);}`,
      emis: `{float ls=mod(S,80.)-20.;float ls2=mod(S+40.,80.)-20.;vec2 a=vec2(ls,Lr-5.5),b2=vec2(ls2,Lr+5.5);totalEmissiveRadiance+=uLamp*diffuseColor.rgb*vec3(1.,.72,.42)*(exp(-dot(a,a)*.012)+exp(-dot(b2,b2)*.012))*4.6;}`,
      out: 'gl_FragColor.a=.5+.5*wetA;'
    }, { uK: { value: kt }, uLen: { value: T.len } }); m.userData.ei = .55;
    const pr = [[-13.8, -1.8], [-13, -.12], [-10.6, -.03], [-8.5, 0], [-7.6, 0], [-4, .02], [0, .03], [4, .02], [7.6, 0], [8.5, 0], [10.6, -.03], [13, -.12], [13.8, -1.8]];
    const br = T.brRaw, segs = []; let i0 = 0; for (let i = 1; i <= T.N; i++) if (i === T.N || br[i] !== br[i0]) { segs.push([i0, i, br[i0]]); i0 = i; }
    for (const [a, b, isB] of segs) { const me = new THREE.Mesh(this.ribbon(T, isB ? [[-10.9, -.03], ...pr.slice(3, 10), [10.9, -.03]] : pr, a, b), m); me.receiveShadow = true; G.add(me); if (isB) this.bridge(G, T, a, b); }
  }
  bridge(G, T, a, b) {
    const red = new THREE.MeshStandardMaterial({ color: 0xb5230f, roughness: .42, metalness: .25 }), con = new THREE.MeshStandardMaterial({ color: 0x8d8a86, roughness: .85 });
    const add = (g, m) => { const o = new THREE.Mesh(g, m); o.castShadow = o.receiveShadow = true; G.add(o); };
    add(this.ribbon(T, [[10.9, -.03], [11.1, -.4], [11.1, -2.2], [8, -2.9], [-8, -2.9], [-11.1, -2.2], [-11.1, -.4], [-10.9, -.03]], a, b), red);
    const c = b - a, p1 = a + Math.round(c * .22), p2 = a + Math.round(c * .78), geo = [], o = {};
    for (const p of [p1, p2]) { T.at(p * T.ds, 0, o); const g = []; for (const s of [-1, 1]) { g.push(new THREE.BoxGeometry(1.8, 76, 2.6).translate(s * 12.6, 10, 0)); } for (const y of [-3.2, 20, 33, 45]) g.push(new THREE.BoxGeometry(27, y < 0 ? 2 : 1.7, 2).translate(0, y, 0)); add(merge(g).rotateY(o.h).translate(o.x, o.y, o.z), red); const f = new THREE.CylinderGeometry(6, 7, 16, 20).translate(12.6, -24, 0), f2 = f.clone().translate(-25.2, 0, 0); add(merge([f, f2]).rotateY(o.h).translate(o.x, o.y, o.z), con); }
    // Main cables sag between towers, hangers drop to the deck
    const yc = i => { const d = i < p1 ? (i - a) / (p1 - a) : i > p2 ? (b - i) / (b - p2) : 0; if (i >= p1 && i <= p2) { const t = (i - p1) / (p2 - p1) * 2 - 1; return 6 + 40 * t * t; } return 1 + 45 * d * d; };
    for (const s of [-12.6, 12.6]) { const pts = []; for (let i = a; i <= b; i += 2) { T.at(i * T.ds, s, o); pts.push(new THREE.Vector3(o.x, o.y + yc(i), o.z)); if ((i - a) % 6 === 0 && yc(i) > 2) geo.push(new THREE.CylinderGeometry(.06, .06, yc(i), 5).translate(o.x, o.y + yc(i) / 2, o.z)); } add(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), pts.length * 2, .26, 7), red); }
    add(merge(geo), red);
  }
  rails(G, T) {
    const m = new THREE.MeshStandardMaterial({ color: 0xb9bec4, roughness: .38, metalness: .85, side: THREE.DoubleSide }), post = [];
    for (const s of [-1, 1]) { const g = this.ribbon(T, [[s * RAIL, .84], [s * (RAIL - .07), .78], [s * (RAIL - .07), .72], [s * (RAIL + .02), .64], [s * (RAIL - .07), .55], [s * (RAIL - .07), .49], [s * RAIL, .43]]), o = new THREE.Mesh(g, m); o.castShadow = o.receiveShadow = true; G.add(o); for (let i = 0; i < T.N; i += 2) post.push([i, s * (RAIL + .12)]); }
    const im = new THREE.InstancedMesh(new THREE.BoxGeometry(.1, 1, .16).translate(0, .35, 0), new THREE.MeshStandardMaterial({ color: 0x777c82, roughness: .6, metalness: .6 }), post.length), M = new THREE.Object3D(), o = {};
    post.forEach(([i, l], q) => { T.at(i * T.ds, l, o); M.position.set(o.x, o.y, o.z); M.rotation.y = o.h; M.updateMatrix(); im.setMatrixAt(q, M.matrix); }); im.castShadow = true; im.frustumCulled = false; G.add(im);
  }
  props(G, T, R, dist) {
    const vc = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: .75 }), o = {}, M = new THREE.Object3D(), put = (g, m, list, sh = true) => { if (!list.length) return; const im = new THREE.InstancedMesh(g, m, list.length); list.forEach((p, i) => { M.position.set(p[0], p[1], p[2]); M.rotation.set(0, p[3], 0); M.scale.setScalar(p[4] || 1); M.updateMatrix(); im.setMatrixAt(i, M.matrix); }); im.castShadow = sh; im.receiveShadow = true; im.computeBoundingSphere(); G.add(im); return im; };
    const lampOn = this.lampM = patch(new THREE.MeshStandardMaterial({ color: 0xfff0d8, roughness: .5 }), { key: 'lamp', emis: 'totalEmissiveRadiance+=vec3(1.,.66,.34)*(uLamp*9.+.12);' });
    // Street lamps match the light pools painted by the road shader
    const lamps = []; for (let s = 20; s < T.len - 30; s += 40) { const right = Math.round((s - 20) / 40) % 2 === 0, l = right ? RAIL + .9 : -RAIL - .9; T.at(s, l, o); lamps.push([o.x, o.y, o.z, Math.atan2(right ? o.tz : -o.tz, right ? -o.tx : o.tx) - Math.PI / 2]); }
    const dk = [.09, .1, .11]; put(merge([cyl(.07, .12, 7.4, 0, 3.4, 0, dk), box(2.6, .1, .12, 1.2, 7.05, 0, dk), box(.9, .12, .3, 2.6, 7.02, 0, dk)]), vc, lamps); put(new THREE.BoxGeometry(.8, .06, .24).translate(2.6, 6.93, 0), lampOn, lamps, false);
    // Torii gates over the road
    const red = [.62, .06, .025], blk = [.03, .03, .035], tor = [.17, .31, .49, .66, .9].map(f => { T.at(f * T.len, 0, o); return [o.x, o.y, o.z, o.h, 1]; }).filter((_, i) => !T.br[Math.round([.17, .31, .49, .66, .9][i] * T.N) % T.N]);
    const kas = new THREE.BoxGeometry(31, .95, 1.7, 24, 1, 1), kp = kas.attributes.position; for (let i = 0; i < kp.count; i++) kp.setY(i, kp.getY(i) + Math.pow(Math.abs(kp.getX(i)) / 15.5, 2.6) * 1.3); kas.computeVertexNormals(); const kas2 = kas.clone().scale(1.03, .5, 1.25).translate(0, 12.6, 0); kas.translate(0, 11.9, 0);
    put(merge([cyl(.5, .62, 12, 12, 5.6, 0, red, 18), cyl(.5, .62, 12, -12, 5.6, 0, red, 18), cyl(.75, .8, 1.2, 12, .2, 0, blk, 18), cyl(.75, .8, 1.2, -12, .2, 0, blk, 18), box(26.6, .85, .8, 0, 9.3, 0, red), box(.8, 1.9, .7, 0, 10.6, 0, blk), tint(kas, ...red), tint(kas2, ...blk)]), vc, tor);
    // Houses with curved tiled roofs, windows glow at night
    const wall = [.72, .66, .56], wood = [.13, .075, .045], roof = [.07, .085, .1], rg = new THREE.BoxGeometry(11, 2.6, 9, 14, 6, 10), rp = rg.attributes.position; for (let i = 0; i < rp.count; i++) { const t = rp.getY(i) / 2.6 + .5, k = lerp(1.12, .1, Math.pow(t, .72)); rp.setZ(i, rp.getZ(i) * k); rp.setX(i, rp.getX(i) * lerp(1.1, .72, t)); const e = Math.abs(rp.getX(i)) / 6; rp.setY(i, rp.getY(i) + (1 - t) * Math.pow(e, 4) * .5); } rg.computeVertexNormals(); rg.translate(0, 5, 0);
    const hs = []; for (let k = 0; k < 900 && hs.length < 46; k++) { const s = R() * T.len, sd = R() < .5 ? -1 : 1, l = sd * (22 + R() * 34); T.at(s, l, o); const d = dist(o.x, o.z); if (d < 20 || T.br[o.i] > 0) continue; const y = this.ground(o.x, o.z), y2 = this.ground(o.x + 5, o.z + 4), y3 = this.ground(o.x - 5, o.z - 4); if (Math.min(y, y2, y3) < 2.2 || Math.abs(y2 - y3) > 3.4 || hs.some(h => Math.hypot(h[0] - o.x, h[2] - o.z) < 17)) continue; hs.push([o.x, Math.min(y, y2, y3) - .1, o.z, o.h + (sd > 0 ? Math.PI / 2 : -Math.PI / 2) + (R() - .5) * .3, .9 + R() * .35]); } this.houses = hs;
    const w = []; for (const x of [-4.4, -1.5, 1.5, 4.4]) for (const z of [-3.4, 3.4]) w.push(box(.26, 3.8, .26, x, 1.9, z, wood)); put(merge([box(9, 3.7, 6.8, 0, 1.9, 0, wall), box(9.8, .4, 7.8, 0, .2, 0, wood), box(9.2, .22, 7, 0, 2.95, 0, wood), tint(rg, ...roof), box(8.2, .4, .5, 0, 6.35, 0, roof), ...w]), vc, hs);
    const win = []; for (const z of [-3.44, 3.44]) for (const x of [-2.95, 0, 2.95]) win.push(new THREE.BoxGeometry(2.2, 1.7, .06).translate(x, 1.75, z)); put(merge(win), patch(new THREE.MeshStandardMaterial({ color: 0x9a8c74, roughness: .35 }), { key: 'win', emis: 'totalEmissiveRadiance+=vec3(1.,.55,.22)*(uLamp*2.6+.05);' }), hs, false);
    // Strings of paper lanterns near the gates and start
    const lan = []; for (const f of [.02, .035, .05, .155, .165, .18, .3, .32, .48, .5, .65, .67, .89, .91, .975, .99]) for (const l of [-12.4, 12.4]) { T.at(f * T.len, l, o); if (!T.br[o.i]) for (let q = 0; q < 3; q++) lan.push([o.x, o.y + 1.9 + q * .95, o.z, 0]); }
    const lg = new THREE.SphereGeometry(.36, 14, 10).scale(1, 1.15, 1); put(lg, patch(new THREE.MeshStandardMaterial({ color: 0xd8402a, roughness: .7 }), { key: 'lan', emis: 'totalEmissiveRadiance+=vec3(1.,.22,.07)*(uLamp*4.+.35);' }), lan);
    put(cyl(.06, .08, 5, 0, .6, 0, wood), vc, lan.filter((_, i) => i % 3 === 0));
    // Rocks
    const rk = new THREE.IcosahedronGeometry(1, 2), rkp = rk.attributes.position; for (let i = 0; i < rkp.count; i++) { const f = .72 + vn(rkp.getX(i) * 1.7 + 9, rkp.getY(i) * 1.7 + rkp.getZ(i) * 1.3 + 5) * .6; rkp.setXYZ(i, rkp.getX(i) * f, rkp.getY(i) * f * .75, rkp.getZ(i) * f); } rk.computeVertexNormals(); const rl = []; for (let k = 0; k < 2500 && rl.length < 420; k++) { T.at(R() * T.len, (R() < .5 ? -1 : 1) * (15 + R() * 75), o); if (dist(o.x, o.z) < 15) continue; const y = this.ground(o.x, o.z); if (y < -2.5) continue; rl.push([o.x, y - .1, o.z, R() * 6, .3 + R() * R() * 2.6]); }
    put(rk, patch(new THREE.MeshStandardMaterial({ color: 0x6d675f, roughness: .9 }), { key: 'rock', color: 'diffuseColor.rgb*=.45+texture2D(uNoise,vWp.xz*.22+vWp.y*.1).g*1.2;' }), rl);
    // Corner chevrons
    const ch = []; for (let i = 0; i < T.N; i += 5) if (Math.abs(T.k[i]) > .012) { T.at(i * T.ds, -Math.sign(T.k[i]) * (RAIL + .5), o); ch.push([o.x, o.y + .9, o.z, o.h + (T.k[i] > 0 ? Math.PI : 0) + Math.PI, 1, T.k[i] > 0]); }
    const ct = canvasTex(128, 128, (g, w, h) => { g.fillStyle = '#e02a18'; g.fillRect(0, 0, w, h); g.fillStyle = '#fff'; g.beginPath(); g.moveTo(26, 12); g.lineTo(62, 12); g.lineTo(104, 64); g.lineTo(62, 116); g.lineTo(26, 116); g.lineTo(68, 64); g.fill(); }); const cb = ct.clone(); cb.wrapS = THREE.RepeatWrapping; cb.repeat.x = -1; cb.needsUpdate = true;
    for (const d of [true, false]) put(new THREE.PlaneGeometry(1.3, 1.3).translate(0, .4, 0), new THREE.MeshStandardMaterial({ map: d ? ct : cb, emissiveMap: d ? ct : cb, emissive: 0xffffff, emissiveIntensity: .35, side: THREE.DoubleSide, roughness: .6 }), ch.filter(c => c[5] === d));
    this.gantry(G, T, vc);
  }
  gantry(G, T, vc) {
    const o = T.at(0, 0), g = new THREE.Group(), st = [.07, .075, .085], tr = []; for (const x of [-11.6, 11.6]) { for (const z of [-.7, .7]) for (const q of [-.6, .6]) tr.push(box(.16, 9.4, .16, x + q, 4.5, z, st)); for (let y = .6; y < 9; y += 1.1) tr.push(box(1.3, .08, .08, x, y, .7, st), box(1.3, .08, .08, x, y, -.7, st)); } tr.push(box(25, .3, 1.7, 0, 9.2, 0, st), box(25, .3, 1.7, 0, 6.3, 0, st));
    const fr = new THREE.Mesh(merge(tr), vc); fr.castShadow = true; g.add(fr);
    const t = canvasTex(2048, 256, (c, w, h) => { c.fillStyle = '#07191d'; c.fillRect(0, 0, w, h); c.fillStyle = '#ff4b33'; for (let i = 0; i < 9; i++) { c.beginPath(); c.moveTo(40 + i * 46, 0); c.lineTo(66 + i * 46, 0); c.lineTo(20 + i * 46, h); c.lineTo(-6 + i * 46, h); c.fill(); c.beginPath(); c.moveTo(w - 40 - i * 46, 0); c.lineTo(w - 66 - i * 46, 0); c.lineTo(w - 20 - i * 46, h); c.lineTo(w + 6 - i * 46, h); c.fill(); } c.fillStyle = '#fff'; c.font = 'italic 900 178px "Saira Condensed",Arial Narrow,sans-serif'; c.textAlign = 'center'; c.textBaseline = 'middle'; c.fillText('OVERGLOW', w / 2, h / 2 + 12); });
    for (const s of [1, -1]) { const p = new THREE.Mesh(new THREE.PlaneGeometry(22.6, 2.7), new THREE.MeshStandardMaterial({ map: t, emissiveMap: t, emissive: 0xffffff, emissiveIntensity: .9, roughness: .4 })); p.position.set(0, 7.75, s * .88); if (s < 0) p.rotation.y = Math.PI; g.add(p); }
    g.position.set(o.x, o.y, o.z); g.rotation.y = o.h; G.add(g);
    // Sponsor boards along the start straight (fictional brands)
    const names = [['KITSU TYRES', '#f3efe6', '#c22312'], ['VANTA OIL', '#0c0e10', '#ffd23c'], ['MOKU CAFE', '#0e5a4c', '#fff'], ['HALO BRAKES', '#c22312', '#fff'], ['NAMI SURF', '#0f7fa8', '#fff']]; const M = new THREE.Object3D();
    names.forEach(([n, bg, fg], i) => { const tx = canvasTex(1024, 160, (c, w, h) => { c.fillStyle = bg; c.fillRect(0, 0, w, h); c.fillStyle = fg; c.font = 'italic 900 118px "Saira Condensed",Arial Narrow,sans-serif'; c.textAlign = 'center'; c.textBaseline = 'middle'; c.fillText(n, w / 2, h / 2 + 8); }), m = new THREE.MeshStandardMaterial({ map: tx, roughness: .6, emissiveMap: tx, emissive: 0xffffff, emissiveIntensity: .12, side: THREE.DoubleSide }), im = new THREE.InstancedMesh(new THREE.PlaneGeometry(7.6, 1.15).translate(0, .6, 0), m, 6), p = {}; for (let k = 0; k < 6; k++) { const s = -110 + (k >> 1) * 80 + i * 8 * 2 * .5, sd = k % 2 ? 1 : -1; T.at(s + i * 0, sd * (RAIL + .35), p); M.position.set(p.x, p.y + .15, p.z); M.rotation.set(0, p.h + sd * Math.PI / 2, 0); M.updateMatrix(); im.setMatrixAt(k, M.matrix); } im.frustumCulled = false; im.castShadow = true; G.add(im); });
  }
  trees(G, T, R, def, dist) {
    const sak = def.tree === 'sakura', q = this.q, r = rng(21);
    const leaf = (cols, n, sz, el) => canvasTex(256, 256, c => { c.clearRect(0, 0, 256, 256); for (let i = 0; i < n; i++) { const a = r() * 6.283, d = Math.sqrt(r()) * 104, x = 128 + Math.cos(a) * d, y = 128 + Math.sin(a) * d; c.fillStyle = cols[r() * cols.length | 0]; c.save(); c.translate(x, y); c.rotate(r() * 6.28); if (el) { for (let k = 0; k < 5; k++) { c.rotate(1.2566); c.beginPath(); c.ellipse(0, sz * .55, sz * .36, sz * .55, 0, 0, 7); c.fill(); } } else { c.beginPath(); c.ellipse(0, 0, sz * .4, sz, 0, 0, 7); c.fill(); } c.restore(); } });
    const tA = sak ? leaf(['#ffe3ea', '#ffd0dd', '#fbb8cb', '#fff3f5', '#f3a3bb'], 210, 13, true) : leaf(['#e2521a', '#c9330f', '#f08a24', '#a8260c', '#f5ab3a'], 260, 12, false);
    const tP = canvasTex(256, 256, c => { c.clearRect(0, 0, 256, 256); c.lineCap = 'round'; for (let b = 0; b < 26; b++) { const x0 = 128 + (r() - .5) * 40, a = (b / 26 - .5) * 2.7 + Math.PI / 2, L = 80 + r() * 44; c.strokeStyle = '#2a2115'; c.lineWidth = 2; c.beginPath(); c.moveTo(128, 20); c.lineTo(128 + Math.cos(a) * L, 20 + Math.sin(a) * L); c.stroke(); for (let k = .15; k < 1; k += .035) { const x = 128 + Math.cos(a) * L * k * 1.35, y = 14 + Math.sin(a) * L * k * 1.75; c.strokeStyle = ['#24402a', '#1b3322', '#335536', '#3d6338'][r() * 4 | 0]; c.lineWidth = 2.6; for (const s of [-1, 1]) { c.beginPath(); c.moveTo(x, y); c.lineTo(x + Math.cos(a + s * .8) * 15, y + Math.sin(a + s * .8) * 15); c.stroke(); } } } });
    const mat = (map, tag) => { const m = patch(new THREE.MeshStandardMaterial({ map, alphaTest: .42, side: THREE.DoubleSide, roughness: .85, vertexColors: true }), { key: tag, normal: 'normal=normalize(vNormal);', v: `{float ph=instanceMatrix[3].x*.3+instanceMatrix[3].z*.2;float k=position.y*.012;transformed.x+=sin(uTime*1.3+ph+position.y)*k;transformed.z+=cos(uTime*1.7+ph+position.x)*k;}`, fh: 'uniform vec3 uSun,uSunCol;', emis: `{vec3 V=normalize(cameraPosition-vWp);totalEmissiveRadiance+=diffuseColor.rgb*uSunCol*(pow(max(dot(-V,uSun),0.),3.)*.35+.03);}` }); m.shadowSide = THREE.DoubleSide; return m; };
    // Canopy cards use normals pointing out of the crown so it shades like a soft volume
    const canopy = (blobs, per, size, flat) => { const P = [], N = [], V = [], C = []; for (const [bx, by, bz, br] of blobs) for (let i = 0; i < per; i++) { const u = r() * 2 - 1, a = r() * 6.283, k = Math.sqrt(1 - u * u), d = br * (.55 + .5 * Math.sqrt(r())), n = new THREE.Vector3(Math.cos(a) * k, u, Math.sin(a) * k), c = n.clone().multiplyScalar(d); c.y *= .72; c.add(new THREE.Vector3(bx, by, bz)); const e = new THREE.Euler(r() * 6, r() * 6, r() * 6), X = new THREE.Vector3(1, 0, 0).applyEuler(e), Y = new THREE.Vector3(0, 1, 0).applyEuler(e), s = size * (.75 + r() * .6), ao = clamp(.5 + .5 * (d / br) + u * .25, .35, 1.1), w = [[-1, -1], [1, -1], [1, 1], [-1, -1], [1, 1], [-1, 1]]; for (const [p, q2] of w) { P.push(c.x + (X.x * p + Y.x * q2) * s, c.y + (X.y * p + Y.y * q2) * s, c.z + (X.z * p + Y.z * q2) * s); N.push(n.x, n.y * .8 + .35, n.z); V.push(p * .5 + .5, q2 * .5 + .5); C.push(ao, ao, ao); } } const g = new THREE.BufferGeometry(); for (const [k, a, s] of [['position', P, 3], ['normal', N, 3], ['uv', V, 2], ['color', C, 3]]) g.setAttribute(k, new THREE.Float32BufferAttribute(a, s)); return g; };
    const trunk = (segs) => merge(segs.map(([a, b, r0, r1]) => { const A = new THREE.Vector3(...a), B = new THREE.Vector3(...b), d = B.clone().sub(A), g = new THREE.CylinderGeometry(r1, r0, d.length(), 7, 1).translate(0, d.length() / 2, 0); g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), d.normalize())); return g.translate(...a); }));
    const pine = () => { const P = [], N = [], V = [], C = []; for (let l = 0; l < 11; l++) { const y = 2 + l * 1.05, rad = 3.1 * (1 - l / 11.6), n = 7; for (let i = 0; i < n; i++) { const a = i / n * 6.283 + l * .7 + r() * .3, dx = Math.cos(a), dz = Math.sin(a), w = rad * .62, dr = .35 * rad, t = [[-1, 0], [1, 0], [1, 1], [-1, 0], [1, 1], [-1, 1]]; for (const [p, q2] of t) { P.push(dx * rad * q2 - dz * p * w, y - dr * q2 + .5, dz * rad * q2 + dx * p * w); N.push(dx * .7, .75, dz * .7); V.push(p * .5 + .5, 1 - q2); const s = .55 + q2 * .55; C.push(s, s, s); } } } const g = new THREE.BufferGeometry(); for (const [k, a, s] of [['position', P, 3], ['normal', N, 3], ['uv', V, 2], ['color', C, 3]]) g.setAttribute(k, new THREE.Float32BufferAttribute(a, s)); return g; };
    const bark = patch(new THREE.MeshStandardMaterial({ color: 0x3a2a22, roughness: .95 }), { key: 'bark', color: 'diffuseColor.rgb*=.5+texture2D(uNoise,vec2(vWp.x+vWp.z,vWp.y*.2)*.5).g;' });
    const kinds = [
      { c: canopy([[0, 5.6, 0, 2.5], [1.9, 5, .5, 1.8], [-1.7, 5.2, -.8, 1.9], [.3, 4.8, -1.9, 1.7], [-.4, 5, 1.9, 1.7]], q.leaf * 1.5 | 0, .66), t: trunk([[[0, -.6, 0], [.15, 2.2, 0], .34, .24], [[.15, 2.2, 0], [1.5, 4.6, .4], .2, .08], [[.15, 2, 0], [-1.4, 4.7, -.6], .2, .08], [[.1, 2.3, 0], [.1, 5, -1.2], .16, .06], [[.1, 2.1, 0], [-.3, 4.6, 1.4], .15, .06]]), m: mat(tA, 'lfA') },
      { c: canopy([[.6, 6.4, 0, 2.2], [-1.6, 5.4, .8, 2.1], [2.4, 5.2, -.9, 1.7], [-.4, 5.1, -2, 1.8]], q.leaf * 1.5 | 0, .7), t: trunk([[[0, -.6, 0], [-.2, 2.6, .1], .3, .22], [[-.2, 2.6, .1], [.6, 5.9, 0], .2, .07], [[-.2, 2.3, .1], [-1.4, 5, .7], .17, .07], [[-.2, 2.6, .1], [2, 4.8, -.7], .15, .05]]), m: null },
      { c: pine(), t: trunk([[[0, -.6, 0], [0, 12.5, 0], .3, .04]]), m: mat(tP, 'lfP') }
    ]; kinds[1].m = kinds[0].m;
    const lists = [[], [], []], o = {}, hs = this.houses, ok = (x, z, m) => !hs.some(h => Math.hypot(h[0] - x, h[2] - z) < 9.5);
    // Blossom trees line the road, conifers cover the hills
    for (let s = 0; s < T.len; s += q.treeStep) for (const sd of [-1, 1]) { if (r() < .28) continue; T.at(s + r() * 6, sd * (13.8 + r() * 4), o); if (T.br[o.i] > 0 || dist(o.x, o.z) < 13.4) continue; const y = this.ground(o.x, o.z); if (y < 1.5 || !ok(o.x, o.z)) continue; lists[r() < .5 ? 0 : 1].push([o.x, y, o.z, r() * 6.28, .85 + r() * .5]); }
    for (let k = 0; k < q.trees * 5 && lists[2].length < q.trees; k++) { const x = (r() - .5) * 1240, z = (r() - .5) * 1240, y = this.ground(x, z), d = dist(x, z); if (y < 4 || d < 19 || d > 330 || fbm(x * .012, z * .012, 3) < .4 || !ok(x, z)) continue; if (r() < (sak ? .16 : .42)) lists[r() < .5 ? 0 : 1].push([x, y, z, r() * 6.28, .9 + r() * .7]); else lists[2].push([x, y - .3, z, r() * 6.28, .7 + r() * .85]); }
    const M = new THREE.Object3D(), col = new THREE.Color(), CELL = 160;
    lists.forEach((L, k) => { const cells = new Map(); for (const t of L) { const key = Math.floor(t[0] / CELL) + ',' + Math.floor(t[2] / CELL); (cells.get(key) || cells.set(key, []).get(key)).push(t); }
      for (const c of cells.values()) for (const [g, m] of [[kinds[k].t, bark], [kinds[k].c, kinds[k].m]]) { const im = new THREE.InstancedMesh(g, m, c.length); c.forEach((t, i) => { M.position.set(t[0], t[1], t[2]); M.rotation.set(0, t[3], 0); M.scale.setScalar(t[4]); M.updateMatrix(); im.setMatrixAt(i, M.matrix); if (m !== bark) { const v = .82 + ((t[3] * 7) % 1) * .36; im.setColorAt(i, col.setRGB(v, v * (k === 2 ? 1 : .96 + ((t[3] * 3) % 1) * .08), v)); } }); im.castShadow = true; im.receiveShadow = true; im.computeBoundingSphere(); G.add(im); } });
  }
  grass(G, T, R, def) {
    if (!this.q.grass) return; const P = [], C = [], N = [], r = rng(5); // One clump = several bent blades
    for (let b = 0; b < 7; b++) { const a = r() * 6.28, x = (r() - .5) * .7, z = (r() - .5) * .7, h = .28 + r() * .38, w = .028 + r() * .018, bx = Math.cos(a) * w, bz = Math.sin(a) * w, lx = Math.sin(a) * h * .35, lz = -Math.cos(a) * h * .35, pts = [[x - bx, 0, z - bz], [x + bx, 0, z + bz], [x - bx * .7 + lx * .35, h * .6, z - bz * .7 + lz * .35], [x + bx * .7 + lx * .35, h * .6, z + bz * .7 + lz * .35], [x + lx, h, z + lz]]; for (const i of [0, 1, 2, 2, 1, 3, 2, 3, 4]) { P.push(...pts[i]); N.push(0, 1, 0); const s = pts[i][1] / h; C.push(.35 + s * .95, .35 + s * .85, .35 + s * .45); } }
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(N, 3)); g.setAttribute('color', new THREE.Float32BufferAttribute(C, 3));
    const m = patch(new THREE.MeshStandardMaterial({ vertexColors: true, side: THREE.DoubleSide, roughness: .8 }), { key: 'grass', normal: 'normal=normalize(vNormal);', v: `{vec4 w=instanceMatrix*vec4(0.,0.,0.,1.);float k=position.y;transformed.x+=(sin(uTime*2.2+w.x*.4+w.z*.3)*.16+sin(uTime*5.+w.x)*.04)*k;transformed.z+=cos(uTime*1.8+w.z*.5)*.1*k;}`, fh: 'uniform vec3 uSun,uSunCol;', emis: `{vec3 V=normalize(cameraPosition-vWp);totalEmissiveRadiance+=diffuseColor.rgb*uSunCol*pow(max(dot(-V,uSun),0.),3.)*.3;}` });
    const seg = 40, per = Math.round(this.q.grass / (T.len / (seg * T.ds))), M = new THREE.Object3D(), o = {}, col = new THREE.Color(), gr = def.grass;
    for (let a = 0; a < T.N; a += seg) { if (T.br[a] > .5 && T.br[(a + seg) % T.N] > .5) continue; const L = []; for (let i = 0; i < per; i++) { const t = r(), l = (r() < .5 ? -1 : 1) * (9.7 + t * t * 21); T.at((a + r() * seg) * T.ds, l, o); if (T.br[o.i] > .05) continue; const near = T.near(o.x, o.z, o.i); if (Math.abs(near.l) < 9.4) continue; const y = Math.abs(l) < 13 ? o.y - .08 : this.ground(o.x, o.z); if (y < 2) continue; L.push([o.x, y - .04, o.z]); }
      if (!L.length) continue; const im = new THREE.InstancedMesh(g, m, L.length); L.forEach((p, i) => { M.position.set(...p); M.rotation.set(0, r() * 6.28, 0); M.scale.set(1, .7 + r() * .9, 1); M.updateMatrix(); im.setMatrixAt(i, M.matrix); const v = 1 + r() * .7, d = r() < .22 ? 1.5 : 1; im.setColorAt(i, col.setRGB(gr[0] * v * d, gr[1] * v, gr[2] * v)); }); im.receiveShadow = true; im.layers.set(1); im.computeBoundingSphere(); G.add(im); this.chunks.push(im); }
  }
  // Per frame: move sun shadow box, water and cull far grass
  update(t, cam, fx, fz, fy) {
    U.uTime.value = t; this.sky.position.copy(cam.position); this.water.position.x = cam.position.x; this.water.position.z = cam.position.z; const s = this.sun, tx = 150 / s.shadow.mapSize.x * 4; const x = Math.round(fx / tx) * tx, z = Math.round(fz / tx) * tx; s.target.position.set(x, fy, z); s.position.copy(s.target.position).addScaledVector(U.uSun.value, 260);
    const R = this.q.grassD; for (const c of this.chunks) { const b = c.boundingSphere.center; c.visible = Math.hypot(b.x - cam.position.x, b.z - cam.position.z) < R; }
  }
}
export { THREE, canvasTex };
