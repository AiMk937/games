import { THREE, U, patch, merge, clamp, lerp } from './world.js';
// Shared reflection cube, refreshed one face per frame by the renderer
export const REFL = { uRefl: { value: null }, uReflI: { value: 1 } };

// Stations run tail to nose: [z, half width, sill y, shoulder y, top y]; cabin: [z, half width, roof y]
export const SPECS = [
  { id: 'kaze', name: 'Kaze GT', blurb: 'Front-engine coupe. Balanced and forgiving.', top: 77, acc: 21, grip: 1, tough: 1, r: .35, zf: 1.36, zr: -1.36, wing: 1, belt: .86,
    body: [[-2.26, .8, .44, .84, .9], [-2.12, .91, .3, .9, .97], [-1.75, .98, .2, .92, 1], [-1.36, 1.0, .17, .91, 1], [-.7, .94, .15, .85, .95], [0, .92, .14, .81, .9], [.6, .93, .14, .78, .88], [1, .96, .15, .77, .88], [1.4, .98, .16, .74, .84], [1.8, .95, .17, .66, .74], [2.12, .87, .18, .55, .62], [2.28, .76, .22, .46, .5]],
    cab: [[-1.95, .5, .86], [-1.5, .6, 1.03], [-1, .67, 1.22], [-.45, .71, 1.33], [.05, .71, 1.33], [.5, .69, 1.2], [.95, .66, .98], [1.3, .6, .8]], ws: [.27, 1.0], rw: [-1.6, -.75], sw: [-1.28, .62] },
  { id: 'orochi', name: 'Orochi R', blurb: 'Mid-engine hypercar. Fastest, but fragile.', top: 82, acc: 22.5, grip: 1.04, tough: .8, r: .355, zf: 1.42, zr: -1.3, wing: 2, belt: .78,
    body: [[-2.24, .86, .42, .78, .86], [-2.08, .95, .28, .86, .95], [-1.7, 1.02, .18, .9, .99], [-1.3, 1.04, .15, .88, .98], [-.7, .96, .13, .78, .9], [-.1, .9, .12, .7, .8], [.5, .92, .12, .66, .74], [1, .99, .13, .67, .74], [1.42, 1.02, .14, .66, .72], [1.85, .97, .14, .55, .6], [2.2, .88, .15, .42, .46], [2.38, .74, .18, .33, .36]],
    cab: [[-1.75, .4, .84], [-1.3, .52, .99], [-.75, .62, 1.12], [-.2, .67, 1.18], [.3, .67, 1.13], [.8, .64, .97], [1.25, .57, .76], [1.6, .5, .62]], ws: [.3, 1.3], rw: [-1.45, -.62], sw: [-.82, .85] },
  { id: 'brawler', name: 'Tetsu 70', blurb: 'Heavy muscle. Shrugs off hits.', top: 76, acc: 20.5, grip: .94, tough: 1.35, r: .37, zf: 1.42, zr: -1.38, wing: 3, belt: .92,
    body: [[-2.42, .88, .46, .9, .95], [-2.32, .94, .34, .96, 1.01], [-1.9, .99, .24, .98, 1.04], [-1.38, 1.01, .2, .98, 1.05], [-.7, .96, .18, .92, 1], [0, .95, .17, .88, .97], [.6, .95, .17, .87, .97], [1, .97, .18, .87, .98], [1.42, .99, .19, .86, .97], [1.9, .97, .2, .82, .92], [2.25, .94, .24, .78, .85], [2.38, .9, .3, .74, .8]],
    cab: [[-1.75, .56, .94], [-1.4, .63, 1.1], [-.95, .69, 1.28], [-.5, .72, 1.36], [0, .72, 1.36], [.35, .71, 1.26], [.7, .68, 1.06], [1, .63, .9]], ws: [.13, .76], rw: [-1.5, -.78], sw: [-1.15, .4] },
  { id: 'hopper', name: 'Tanuki RS', blurb: 'Rally hatch. Grippy with fierce launch.', top: 74, acc: 24, grip: 1.12, tough: .95, r: .34, zf: 1.28, zr: -1.25, wing: 4, belt: .94,
    body: [[-1.98, .84, .42, .9, 1], [-1.9, .92, .3, .95, 1.05], [-1.6, .97, .22, .96, 1.05], [-1.25, .99, .18, .95, 1.04], [-.7, .93, .17, .92, 1], [0, .91, .16, .9, .98], [.55, .92, .16, .88, .97], [.95, .95, .17, .86, .96], [1.28, .97, .18, .83, .92], [1.65, .93, .19, .74, .82], [1.92, .86, .2, .62, .7], [2.04, .77, .25, .54, .58]],
    cab: [[-2.0, .6, 1.02], [-1.82, .66, 1.24], [-1.5, .71, 1.42], [-1, .73, 1.49], [-.4, .73, 1.5], [.15, .72, 1.42], [.65, .69, 1.18], [1.1, .63, .92]], ws: [.05, .84], rw: [-1.9, -1.62], sw: [-1.42, .55] }
];
export const COLORS = ['#d8210f', '#ff6a00', '#f5c400', '#0f8f5f', '#0a7bd6', '#1b2a8f', '#e9ecef', '#16181b', '#e8488a', '#6fd3e3'];

const bs = t => { const u = 1 - t; return [u * u * u / 6, (3 * t * t * t - 6 * t * t + 4) / 6, (-3 * t * t * t + 3 * t * t + 3 * t + 1) / 6, t * t * t / 6]; };
// Cubic B-spline surface over a control net [station][point] = [x,y,z]
function surf(net) {
  const R = net.length, C = net[0].length, at = (i, j) => net[clamp(i, 0, R - 1)][j < 0 ? 0 : j > C - 1 ? 2 * (C - 1) - j : j];
  return (u, v) => { const a = clamp(u, 0, 1) * (R + 1) - 1, b = clamp(v, 0, 1) * (C), i = Math.min(Math.floor(a), R - 1), j = Math.min(Math.floor(b), C - 1), U4 = bs(a - i), V4 = bs(b - j), p = [0, 0, 0]; for (let m = 0; m < 4; m++) for (let n = 0; n < 4; n++) { const jj = j - 1 + n, q = at(i - 1 + m, jj), w = U4[m] * V4[n]; p[0] += (jj > C - 1 ? -q[0] : q[0]) * w; p[1] += q[1] * w; p[2] += q[2] * w; } return p; };
}
// Tessellate a parameter region of a surface, mirrored for both sides, pushed out along its normal
function sheet(S, nu, nv, map = (a, b) => [a, b], off = 0) {
  const P = [], N = [], e = 1e-3, pt = (a, b) => { const [u, v] = map(a, b), p = S(u, v), pu = S(u + (u > .5 ? -e : e), v), pv = S(u, v + (v > .5 ? -e : e)), su = u > .5 ? -1 : 1, sv = v > .5 ? -1 : 1, d = [0, 1, 2].map(k => (pu[k] - p[k]) * su), f = [0, 1, 2].map(k => (pv[k] - p[k]) * sv); let n = [f[1] * d[2] - f[2] * d[1], f[2] * d[0] - f[0] * d[2], f[0] * d[1] - f[1] * d[0]]; const l = Math.hypot(...n) || 1; n = n.map(q => q / l); if (l < 1e-9) n = [0, 0, u > .5 ? 1 : -1]; return [p[0] + n[0] * off, p[1] + n[1] * off, p[2] + n[2] * off, ...n]; };
  const g = []; for (let i = 0; i <= nu; i++) { g.push([]); for (let j = 0; j <= nv; j++) g[i].push(pt(i / nu, j / nv)); }
  for (const s of [1, -1]) for (let i = 0; i < nu; i++) for (let j = 0; j < nv; j++) { const q = [g[i][j], g[i + 1][j], g[i][j + 1], g[i][j + 1], g[i + 1][j], g[i + 1][j + 1]]; if (s > 0) { [q[1], q[2]] = [q[2], q[1]];[q[4], q[5]] = [q[5], q[4]]; } for (const p of q) { P.push(p[0] * s, p[1], p[2]); N.push(p[3] * s, p[4], p[5]); } }
  const G = new THREE.BufferGeometry(); G.setAttribute('position', new THREE.Float32BufferAttribute(P, 3)); G.setAttribute('normal', new THREE.Float32BufferAttribute(N, 3)); return G;
}
const plain = g => { g = g.index ? g.toNonIndexed() : g; for (const k of Object.keys(g.attributes)) if (k !== 'position' && k !== 'normal') g.deleteAttribute(k); return g; };
const bx = (w, h, d, x, y, z, rx = 0, ry = 0, rz = 0) => plain(new THREE.BoxGeometry(w, h, d).rotateX(rx).rotateY(ry).rotateZ(rz).translate(x, y, z));

const geoCache = {};
function geometry(sp) {
  if (geoCache[sp.id]) return geoCache[sp.id];
  const row = ([z, w, yb, ys, yt], k = 1) => [[w * .8 * k, yb - .02, z], [w * .95 * k, yb + .02, z], [w * 1.03 * k, lerp(yb, ys, .38), z], [w * 1.0 * k, lerp(yb, ys, .72), z], [w * .985 * k, ys, z], [w * .82 * k, lerp(ys, yt, .8), z], [w * .45 * k, yt, z], [0, yt + .012, z]];
  const b = sp.body, f = b[0], l = b[b.length - 1], net = [row([f[0] + .02, ...f.slice(1)], 0), row([f[0], ...f.slice(1)], .75), ...b.map(r => row(r)), row([l[0] + .03, ...l.slice(1)], .7), row([l[0] + .04, ...l.slice(1)], 0)];
  // Fender flares over each axle
  for (const r of net) for (const p of r) { const q = Math.max(Math.exp(-(((p[2] - sp.zf) / .42) ** 2)), Math.exp(-(((p[2] - sp.zr) / .46) ** 2)) * 1.25); if (p[1] > .28 && Math.abs(p[0]) > .55) { p[0] += q * .045; p[1] += q * .035; } }
  // Raise the wing tops so the arches clear the tyres
  for (const r of net) for (const [j, k] of [[4, 1], [5, .75]]) { const p = r[j], q = Math.max(Math.exp(-(((p[2] - sp.zf) / .5) ** 2)), Math.exp(-(((p[2] - sp.zr) / .5) ** 2))); p[1] += q * k * Math.max(0, sp.r * 2 + .24 - p[1]); }
  const B = surf(net), C = surf(sp.cab.map(([z, w, y]) => { const t = sp.belt; return [[w + .17, t - .22, z], [w + .14, t - .06, z], [w + .08, lerp(t, y, .35), z], [w + .01, lerp(t, y, .75), z], [w * .82, Math.max(y - .025, t - .2), z], [w * .45, y, z], [0, y + .012, z]]; }));
  const uz = (S, z, v) => { let a = 0, c = 1; for (let k = 0; k < 22; k++) { const m = (a + c) / 2; S(m, v)[2] < z ? a = m : c = m; } return (a + c) / 2; }, zone = (S, z0, z1, v0, v1, tz = 0, tv = 0) => (a, c) => { const v = lerp(typeof v0 === 'function' ? v0(a) : v0, typeof v1 === 'function' ? v1(a) : v1, c); return [uz(S, lerp(z0, z1, a), v), v]; };
  const paint = [sheet(B, 96, 40), sheet(C, 40, 26)], dark = [], glass = [], head = [], tail = [], chrome = [], stripe = [];
  const nose = l[0], end = f[0];
  // Glasshouse
  glass.push(sheet(C, 16, 14, zone(C, sp.ws[0], sp.ws[1], a => .56 + .05 * a, 1), .006), sheet(C, 12, 14, zone(C, sp.rw[0], sp.rw[1], a => .66 - .05 * a, 1), .006), sheet(C, 26, 8, zone(C, sp.sw[0], sp.sw[1], .225, a => .225 + .29 * Math.min(1, Math.min(a * 3.4, (1 - a) * 2.3)) + .001), .006));
  dark.push(sheet(C, 2, 8, zone(C, -.36, -.3, .22, .52), .009));
  // Lights: angled lamps up front, a full-width bar behind
  const vh = sp.id === 'brawler' ? [.42, .56] : [.5, .66]; dark.push(sheet(B, 12, 10, zone(B, nose - .42, nose - .1, vh[0] - .02, vh[1] + .03), .004)); head.push(sheet(B, 10, 3, zone(B, nose - .38, nose - .13, a => lerp(vh[1], vh[1] - .06, a), a => lerp(vh[1], vh[1] - .06, a) + .022), .009), sheet(B, 6, 4, zone(B, nose - .22, nose - .13, vh[0] + .02, vh[0] + .08), .009));
  const face = (y0, y1, x0, x1, z, t = .02) => { const s = []; for (const q of x0 > 0 ? [1, -1] : [1]) s.push(bx(x1 - x0, y1 - y0, t, q * (x0 + x1) / 2, (y0 + y1) / 2, z)); return s; };
  const nh = l[2], nt = l[4], eh = f[2], et = f[4];
  dark.push(...face(nh + .03, nh + (nt - nh) * .62, -l[1] * .62, l[1] * .62, nose + .012, .08), bx(l[1] * 2.05, .035, .5, 0, nh - .09, nose - .16), ...[-1, 1].map(s => bx(.03, .12, .42, s * l[1] * 1.0, nh - .04, nose - .2)));
  for (let i = -3; i <= 3; i++) chrome.push(bx(.012, (nt - nh) * .5, .02, i * l[1] * .16, nh + (nt - nh) * .33, nose + .05));
  tail.push(bx(f[1] * 1.56, .022, .03, 0, et - .11, end - .008), ...[-1, 1].flatMap(s => [bx(.024, .1, .03, s * f[1] * .78, et - .155, end - .008), bx(.3, .018, .03, s * f[1] * .62, et - .198, end - .008)]));
  dark.push(bx(f[1] * 1.66, .16, .03, 0, et - .155, end + .012), bx(f[1] * 1.55, .2, .5, 0, eh - .12, end + .24)); for (let i = -3; i <= 3; i++) dark.push(bx(.022, .2, .55, i * .2, eh - .17, end + .22));
  for (const s of [-1, 1]) { chrome.push(plain(new THREE.CylinderGeometry(.052, .052, .16, 18, 1, true).rotateX(Math.PI / 2).translate(s * .5, eh - .02, end - .01))); dark.push(plain(new THREE.CylinderGeometry(.046, .046, .14, 14).rotateX(Math.PI / 2).translate(s * .5, eh - .02, end + .01)));
    dark.push(bx(.07, .05, 1.9, s * .97, .17, 0), bx(.2, .03, .06, s * (sp.cab[4][1] + .22), sp.belt + .1, sp.sw[1] + .06)); paint.push(plain(new THREE.SphereGeometry(.12, 14, 10).scale(1, .62, .75).translate(s * (sp.cab[4][1] + .36), sp.belt + .14, sp.sw[1] + .06)));
    // Side intake behind the door
    dark.push(sheetSide(B, zone(B, sp.zr + .56, sp.zr + .86, a => .3 + .06 * a, a => .47 - .05 * a), s)); }
  // Panel gaps and hood vents
  for (const z of [sp.sw[1] + .22, -.62]) dark.push(sheet(B, 1, 14, zone(B, z, z + .012, .22, .6), .003)); dark.push(sheet(B, 26, 1, zone(B, -.62, sp.sw[1] + .23, .235, .238), .003)); dark.push(sheet(B, 6, 6, zone(B, sp.zf - .28, sp.zf - .02, .76, .86), .004));
  // Racing stripes follow every curve
  stripe.push(sheet(B, 60, 3, zone(B, sp.ws[1] - .15, nose - .02, .9, .965), .0035), sheet(C, 18, 3, zone(C, sp.rw[1] + .02, sp.ws[0] - .03, .885, .955), .0035), sheet(B, 26, 3, zone(B, -1.0 + sp.zr * 0 + .2, sp.zf - .5, .26, .29), .0035));
  // Rear wing variants
  const wy = et + (sp.wing === 2 ? .3 : .24), wz = end + .2; if (sp.wing === 1 || sp.wing === 2) { const w = new THREE.CylinderGeometry(.17, .17, 1.84, 3, 1).rotateZ(Math.PI / 2).scale(1, .12, 1).rotateX(.13).translate(0, wy, wz); dark.push(plain(new THREE.BoxGeometry(1.84, .03, .32).rotateX(.13).translate(0, wy, wz)), ...[-1, 1].flatMap(s => [bx(.025, .2, .4, s * .92, wy - .02, wz), bx(.03, wy - et + .1, .14, s * .42, (wy + et) / 2 - .05, wz + .04)])); } else if (sp.wing === 3) paint.push(bx(1.72, .035, .26, 0, et + .1, end + .14, .22)); else paint.push(bx(1.3, .035, .36, 0, 1.37, end + .36, .12));
  // Wheel wells
  const well = []; for (const z of [sp.zf, sp.zr]) for (const s of [-1, 1]) { const g = new THREE.CylinderGeometry(sp.r + .075, sp.r + .075, .4, 26, 1, true).rotateZ(Math.PI / 2).translate(s * .77, sp.r + .02, z), c = new THREE.CircleGeometry(sp.r + .075, 24).rotateY(s * Math.PI / 2).translate(s * .57, sp.r + .02, z); well.push(plain(g), plain(c)); const lip = new THREE.TorusGeometry(sp.r + .075, .014, 8, 30, Math.PI * 1.06).rotateZ(-.1).rotateY(Math.PI / 2).translate(s * .965, sp.r + .02, z); well.push(plain(lip)); }
  return geoCache[sp.id] = { paint: merge(paint), dark: merge(dark), glass: merge(glass), head: merge(head), tail: merge(tail), chrome: merge(chrome), stripe: merge(stripe), well: merge(well), under: bx(1.5, .06, 3.9, 0, .2, 0) };
}
function sheetSide(S, map, s) { const g = sheet(S, 6, 5, map, .006), p = g.attributes.position.array, n = g.attributes.normal.array, h = p.length / 2; const o = new THREE.BufferGeometry(), a = s > 0 ? 0 : h; o.setAttribute('position', new THREE.BufferAttribute(p.slice(a, a + h), 3)); o.setAttribute('normal', new THREE.BufferAttribute(n.slice(a, a + h), 3)); return o; }

let wheelGeo; function wheels(r) {
  if (!wheelGeo) { const pr = [[.62, -.13], [.72, -.145], [.93, -.14], [.985, -.11], [1, -.05], [1, .05], [.985, .11], [.93, .14], [.72, .145], [.62, .13]].map(([a, b]) => new THREE.Vector2(a * .35, b)); const tire = plain(new THREE.LatheGeometry(pr, 40).rotateZ(Math.PI / 2)); const rim = [plain(new THREE.LatheGeometry([[.64, .13], [.66, .125], [.62, .1], [.58, 0], [.6, -.12]].map(([a, b]) => new THREE.Vector2(a * .35, -b)), 36).rotateZ(Math.PI / 2))]; for (let i = 0; i < 10; i++) { const a = i / 10 * 6.283, g = new THREE.BoxGeometry(.03, .185, .022 + (i % 2) * .008).translate(.0, .125, 0); g.rotateX((i % 2 ? .1 : -.1)); g.translate(.085, 0, 0).rotateX(a); rim.push(plain(g)); } rim.push(plain(new THREE.CylinderGeometry(.04, .05, .05, 14).rotateZ(-Math.PI / 2).translate(.095, 0, 0))); const disc = plain(new THREE.CylinderGeometry(.165, .165, .02, 28).rotateZ(Math.PI / 2).translate(.02, 0, 0)); wheelGeo = { tire, rim: merge(rim), disc }; } return wheelGeo; }

const dA = { OUTA: '0.0' }; const std = (o, own) => { const m = new THREE.MeshStandardMaterial(o); m.defines = { ...m.defines, ...dA }; return m; };
let M; function mats() {
  if (M) return M; M = {
    dark: std({ color: 0x0b0c0e, roughness: .42, metalness: .2 }), chrome: std({ color: 0xcfd4d8, roughness: .18, metalness: 1 }), well: std({ color: 0x030303, roughness: .95, side: THREE.DoubleSide }), tire: std({ color: 0x0c0c0d, roughness: .88 }), rim: std({ color: 0x8b9096, roughness: .28, metalness: .95 }), disc: std({ color: 0x55585c, roughness: .35, metalness: .9 }),
    head: std({ color: 0xffffff, emissive: 0xdfeaff, emissiveIntensity: 5 })
  }; const gl = new THREE.MeshPhysicalMaterial({ color: 0x05070a, roughness: .04, metalness: 0 }); gl.defines = { ...gl.defines, ...dA }; M.glass = reflect(gl, 'glass', '', .05); return M;
}
// Mirror-like clearcoat that samples the live reflection cube
function reflect(m, key, extra, f0, uni = {}) {
  return patch(m, { key: 'car' + key, vh: 'varying vec3 vLp,vWn;', v: 'vLp=position;vWn=normalize(mat3(modelMatrix)*normal);', fh: 'varying vec3 vLp,vWn;uniform samplerCube uRefl;uniform float uReflI;uniform vec4 uAx;', color: extra,
    out: `{vec3 Vv=normalize(vWp-cameraPosition);vec3 Nn=normalize(vWn);if(dot(Nn,Vv)>0.)Nn=-Nn;vec3 Rr=reflect(Vv,Nn);float Fr=${f0.toFixed(3)}+${(1 - f0).toFixed(3)}*pow(1.-clamp(dot(-Vv,Nn),0.,1.),4.5);vec3 rc=min(textureCube(uRefl,Rr).rgb,vec3(14.));gl_FragColor.rgb=gl_FragColor.rgb*(1.-Fr*.8)+rc*Fr*uReflI;gl_FragColor.a=0.;}` }, { ...REFL, ...uni });
}
export function makeCar(spec, color) {
  const sp = SPECS[spec] || SPECS[0], g = geometry(sp), m = mats(), root = new THREE.Group(), body = new THREE.Group(); root.add(body);
  const c = new THREE.Color(color), pm = new THREE.MeshPhysicalMaterial({ color: c, metalness: .55, roughness: .34, clearcoat: 1, clearcoatRoughness: .04, side: THREE.DoubleSide }); pm.defines = { ...pm.defines, ...dA };
  const ax = { uAx: { value: new THREE.Vector4(sp.zf, sp.zr, sp.r + .02, sp.r + .085) } };
  reflect(pm, 'paint', `if(abs(vLp.x)>.52&&(distance(vLp.zy,vec2(uAx.x,uAx.z))<uAx.w||distance(vLp.zy,vec2(uAx.y,uAx.z))<uAx.w))discard;float fk=texture2D(uNoise,vLp.xz*9.+vLp.y*5.).b;diffuseColor.rgb*=.8+fk*.4;`, .05, ax);
  const lum = c.r * .3 + c.g * .6 + c.b * .1, st = std({ color: lum > .45 ? 0x101214 : 0xf4f4f2, roughness: .3, metalness: .1 }), tm = std({ color: 0x3a0503, emissive: 0xff1a08, emissiveIntensity: 1.6 });
  const add = (geo, mat, sh) => { const o = new THREE.Mesh(geo, mat); o.castShadow = !!sh; o.receiveShadow = !!sh; o.layers.enable(1); o.layers.disable(0); body.add(o); return o; };
  add(g.paint, pm, 1); add(g.glass, m.glass); add(g.dark, m.dark, 1); add(g.chrome, m.chrome); add(g.head, m.head); add(g.tail, tm); add(g.stripe, st); add(g.well, m.well); add(g.under, m.dark, 1);
  const wg = wheels(), ws = []; for (const [z, s] of [[sp.zf, -1], [sp.zf, 1], [sp.zr, -1], [sp.zr, 1]]) { const piv = new THREE.Group(), spin = new THREE.Group(); for (const [k, mt] of [['tire', m.tire], ['rim', m.rim], ['disc', m.disc]]) { const o = new THREE.Mesh(wg[k], mt); o.castShadow = k === 'tire'; o.layers.set(1); spin.add(o); } const q = sp.r / .35; spin.scale.set(s * 1.15, q, q); if (s < 0) spin.children.forEach(o => { }); piv.position.set(s * .85, sp.r, z); piv.add(spin); root.add(piv); ws.push({ piv, spin, front: z > 0 }); }
  // Soft contact shadow under the car
  const sh = new THREE.Mesh(new THREE.PlaneGeometry(3.1, 5.9).rotateX(-Math.PI / 2), shadowMat()); sh.position.y = .035; sh.layers.set(1); sh.renderOrder = 1; root.add(sh);
  // Shield bubble
  const sd = new THREE.Mesh(new THREE.SphereGeometry(1, 32, 20).scale(1.65, 1.15, 2.85), shieldMat()); sd.position.y = .6; sd.layers.set(1); sd.visible = false; sd.renderOrder = 6; root.add(sd);
  return { root, body, wheels: ws, tail: tm, paint: pm, shield: sd, shadow: sh, spec: sp, dispose() { pm.dispose(); st.dispose(); tm.dispose(); } };
}
// Transparent effects keep the alpha mask untouched
export const keepA = m => { m.blending = THREE.CustomBlending; m.blendEquation = THREE.AddEquation; m.blendSrc = THREE.SrcAlphaFactor; m.blendDst = m.userData.add ? THREE.OneFactor : THREE.OneMinusSrcAlphaFactor; m.blendSrcAlpha = THREE.ZeroFactor; m.blendDstAlpha = THREE.OneFactor; m.transparent = true; m.depthWrite = false; return m; };
let sM, hM; const shadowMat = () => sM ||= keepA(new THREE.ShaderMaterial({ polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2, vertexShader: 'varying vec2 v;void main(){v=uv*2.-1.;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}', fragmentShader: 'varying vec2 v;void main(){vec2 q=max(abs(v)*vec2(1.55,1.3)-vec2(.72,.86),0.);float a=1.-smoothstep(0.,.55,length(q));gl_FragColor=vec4(0.,0.,0.,a*.72);}' }));
const shieldMat = () => { if (!hM) { hM = new THREE.ShaderMaterial({ uniforms: U, vertexShader: 'varying vec3 n,p,o;void main(){o=position;n=normalize(normalMatrix*normal);vec4 q=modelViewMatrix*vec4(position,1.);p=-normalize(q.xyz);gl_Position=projectionMatrix*q;}', fragmentShader: 'varying vec3 n,p,o;uniform float uTime;void main(){float f=pow(1.-abs(dot(normalize(n),p)),2.2);float h=.5+.5*sin(o.y*16.-uTime*7.+sin(o.z*5.)*1.5);gl_FragColor=vec4(vec3(.15,.85,1.)*(1.2+h*2.2),f*.8+h*.05);}' }); hM.userData.add = 1; keepA(hM); } return hM; };
