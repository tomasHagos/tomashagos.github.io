/*
 * Cars, modelled on the proportions of real, common North American cars
 * (no badges or logos):
 *
 *   sedan    compact sedan    (Honda Civic class)     4.67 m long, 1.42 m tall, 2.74 m wheelbase
 *   suv      compact SUV      (Toyota RAV4 class)     4.60 m, 1.69 m, 2.69 m
 *   pickup   full-size pickup (Ford F-150 crew cab)   5.89 m, 1.96 m, 3.68 m, bed under a cover
 *   minivan  minivan          (Honda Odyssey class)   5.21 m, 1.76 m, 3.00 m
 *   hatch    hatchback        (VW Golf class)         4.28 m, 1.46 m, 2.64 m
 *
 * Each body is a side profile traced from those dimensions (bumper heights,
 * bonnet line, windscreen and rear-window angles, roof line, ground
 * clearance), extruded across the car's real width and then bent into shape:
 * wheel arches cut into the profile, sides that lean in above the waistline,
 * rounded nose and tail. Windows are a band of dark glass over the cabin with
 * painted door pillars and roof. Bumpers, grille, number plates, head- and
 * tail-lights and mirrors are placed from the same measurements. Tyres and
 * rims are instanced by whoever places the cars; `wheels[type]` gives each
 * type's four wheel matrices (position and tyre size), in the car's frame.
 *
 * Built in metres, then scaled to town units (K per metre).
 */
import * as THREE from 'three';
import { mergeGeometries, toCreasedNormals } from 'three/addons/utils/BufferGeometryUtils.min.js';

const K = 6;                                              // town units per metre
const BEV_Z = .11, BEV_XY = .075;                          // rounded edges (metres)
// top line, rear to front (x metres from the rear bumper, y metres from the ground)
// cabin: indices into top of [rear-window base, rear of roof, front of roof, windscreen base]
const MODELS = {
  sedan:   { L: 4.67, W: 1.80, wb: 2.735, rear: 1.0, r: .325, sill: .26, lean: .2,
             top: [[0, .42], [.02, .76], [.12, .97], [.45, 1.01], [.78, 1.03], [1.6, 1.39], [2.2, 1.415], [2.58, 1.385], [3.36, .99], [4.1, .87], [4.6, .73], [4.67, .5]], cabin: [4, 5, 7, 8] },
  suv:     { L: 4.60, W: 1.86, wb: 2.69, rear: .98, r: .36, sill: .36, lean: .14,
             top: [[0, .46], [.03, .86], [.1, 1.1], [.2, 1.62], [.45, 1.68], [1.4, 1.69], [2.55, 1.66], [3.3, 1.12], [3.95, 1.03], [4.54, .9], [4.6, .56]], cabin: [2, 3, 6, 7] },
  pickup:  { L: 5.89, W: 2.03, wb: 3.68, rear: 1.23, r: .40, sill: .46, lean: .1,
             top: [[0, .62], [.02, 1.26], [1.96, 1.27], [2.0, 1.36], [2.03, 1.92], [2.2, 1.96], [3.5, 1.95], [4.25, 1.36], [5.55, 1.3], [5.86, 1.22], [5.89, .48]], cabin: [3, 4, 6, 7] },
  minivan: { L: 5.21, W: 1.99, wb: 3.00, rear: 1.23, r: .36, sill: .29, lean: .12,
             top: [[0, .5], [.04, 1.0], [.12, 1.15], [.24, 1.72], [.5, 1.76], [2.4, 1.76], [3.15, 1.72], [4.05, 1.11], [4.75, .99], [5.16, .85], [5.21, .55]], cabin: [2, 3, 6, 7] },
  hatch:   { L: 4.28, W: 1.79, wb: 2.64, rear: .77, r: .32, sill: .27, lean: .18,
             top: [[0, .45], [.02, .95], [.1, 1.02], [.3, 1.42], [1.3, 1.46], [2.36, 1.42], [3.1, .98], [3.75, .85], [4.22, .72], [4.28, .5]], cabin: [2, 3, 5, 6] },
};
const TYPES = ['sedan', 'suv', 'sedan', 'pickup', 'hatch', 'suv', 'minivan', 'sedan', 'suv'];
const R0 = .34;                                            // tyre size the shared tyre/rim meshes are built at

const shape = pts => { const s = new THREE.Shape(); pts.forEach(([a, b], i) => i ? s.lineTo(a, b) : s.moveTo(a, b)); s.closePath(); return s; };
const smooth = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };

// side profile: the top line, down the nose, along the sills with two wheel arches, up the tail
function outline(m, xf, xr){
  const pts = m.top.map(([x, y]) => [x, y]), front = m.L, sill = m.sill, R = m.r + .07, cy = m.r;
  pts.push([front - .03, .32], [front - .12, sill]);
  for (const cx of [xf, xr]){
    const a0 = Math.asin(Math.max(-1, Math.min(1, (sill - cy) / R)));          // where the arch meets the sill
    for (let k = 0; k <= 12; k++){ const a = a0 + (Math.PI - 2 * a0) * k / 12; pts.push([cx + Math.cos(a) * R, cy + Math.sin(a) * R]); }
  }
  pts.push([.12, sill], [.03, .3]);
  return pts;
}
// keep the part of a polygon on one side of a horizontal line
function clipY(pts, y, keepBelow){
  const inside = q => keepBelow ? q[1] <= y : q[1] >= y, out = [];
  pts.forEach((a, i) => {
    const b = pts[(i + 1) % pts.length], ia = inside(a), ib = inside(b);
    if (ia) out.push(a);
    if (ia !== ib){ const t = (y - a[1]) / (b[1] - a[1]); out.push([a[0] + (b[0] - a[0]) * t, y]); }
  });
  return out;
}
// lean the sides in above the waistline, round the corners in plan view, slight bulge along the doors
function bend(geo, m, roofY, waist){
  const p = geo.attributes.position;
  for (let i = 0; i < p.count; i++){
    const x = p.getX(i), y = p.getY(i); let z = p.getZ(i);
    z *= 1 - m.lean * smooth(waist, roofY, y);
    const end = Math.max((x - (m.L - .55)) / .55, (.55 - x) / .55);
    if (end > 0) z *= 1 - .12 * end * end * (1 - smooth(waist - .12, waist, y));
    z *= 1 + .025 * Math.sin(Math.min(1, Math.max(0, (y - m.sill) / (waist - m.sill))) * Math.PI);
    p.setZ(i, z);
  }
  return geo;
}
function offsetLine(a, b, inside, d){
  const dx = b[0] - a[0], dy = b[1] - a[1], l = Math.hypot(dx, dy); let nx = -dy / l, ny = dx / l;
  if ((inside[0] - a[0]) * nx + (inside[1] - a[1]) * ny > 0){ nx = -nx; ny = -ny; }
  return [[a[0] + nx * d, a[1] + ny * d], [b[0] + nx * d, b[1] + ny * d]];
}
const atY = ([a, b], y) => [a[0] + (b[0] - a[0]) * (y - a[1]) / (b[1] - a[1]), y];

export function createCarKit(reflect = m => m){
  const GEO = {}, wheels = {};
  for (const [k, m] of Object.entries(MODELS)){
    const HALF = m.W / 2 - BEV_Z, xr = m.rear, xf = m.rear + m.wb;
    const [A, B, C, D] = m.cabin.map(i => m.top[i]), roofY = Math.max(...m.top.slice(m.cabin[1], m.cabin[2] + 1).map(q => q[1])), waist = Math.min(A[1], D[1]);
    const pts = outline(m, xf, xr);
    const opts = { depth: HALF * 2, steps: 3, bevelEnabled: true, bevelThickness: BEV_Z, bevelSize: BEV_XY, bevelSegments: 3, curveSegments: 6 };
    // two pieces split at the waistline so each flat side leans evenly
    const parts = [clipY(pts, waist, true), clipY(pts, waist - .03, false)].map(q => { const e = new THREE.ExtrudeGeometry(shape(q), opts); e.deleteAttribute('uv'); return e.index ? e.toNonIndexed() : e; });
    // door pillars in paint between the side windows
    const gz = HALF + BEV_Z + .03, pillarsAt = k === 'minivan' ? [.3, .62] : k === 'pickup' ? [.5] : [.47];
    pillarsAt.forEach(f => { const px = A[0] + (D[0] - A[0]) * f; for (const s of [-1, 1]){ const pl = new THREE.BoxGeometry(.11, roofY - waist + .03, .025, 1, 3, 1); pl.deleteAttribute('uv'); pl.translate(px, (roofY + waist) / 2 - .01, s * gz + HALF); parts.push(pl.toNonIndexed()); } });
    const raw = mergeGeometries(parts, false); raw.translate(0, 0, -HALF);
    bend(raw, m, roofY, waist);
    const body = toCreasedNormals(raw, Math.PI / 4.5);
    // glass band: the cabin outline pushed just outside the bevelled body, waist to just under the roof
    const mid = [(A[0] + D[0]) / 2, (waist + roofY) / 2], top = roofY + BEV_XY - .11;
    const rearL = offsetLine(A, B, mid, BEV_XY + .02), windL = offsetLine(C, D, mid, BEV_XY + .02);
    const gpts = [atY(rearL, waist + .02), atY(rearL, top), atY(windL, top), atY(windL, waist + .02)];
    const gw = HALF + BEV_Z + .02;
    const glass = new THREE.ExtrudeGeometry(shape(gpts), { depth: gw * 2, steps: 2, bevelEnabled: false });
    glass.translate(0, 0, -gw); bend(glass, m, roofY, waist); glass.computeVertexNormals();
    // centre on the wheelbase, scale to town units
    const shift = new THREE.Matrix4().makeTranslation(-(xr + xf) / 2, 0, 0), toTown = new THREE.Matrix4().makeScale(K, K, K).multiply(shift);
    body.applyMatrix4(toTown); glass.applyMatrix4(toTown);
    const T = x => (x - (xr + xf) / 2) * K;
    const face = end => { const q = end ? m.top[m.top.length - 1] : m.top[0], q2 = end ? m.top[m.top.length - 2] : m.top[1]; return Math.max(q[1], q2[1]); };
    GEO[k] = { body, glass, front: T(m.L), back: T(0), mirrorX: T(D[0] - .08), noseY: face(true) * K, tailY: face(false) * K, waist: waist * K, half: m.W / 2 * K, sill: m.sill * K, pickup: k === 'pickup' };
    const s = m.r / R0;
    wheels[k] = [[xr, -1], [xr, 1], [xf, -1], [xf, 1]].map(([x, side]) => new THREE.Matrix4().makeTranslation(T(x), m.r * K, side * (m.W / 2 - .17) * K).multiply(new THREE.Matrix4().makeScale(s, s, 1)));
  }
  const glassMat = reflect(new THREE.MeshStandardMaterial({ color: 0x10171d, roughness: .05, metalness: .65 }));
  const lampGeo = new THREE.BoxGeometry(.06 * K, .09 * K, .36 * K), plateGeo = new THREE.BoxGeometry(.02 * K, .15 * K, .3 * K);
  const mirrorGeo = new THREE.BoxGeometry(.13 * K, .1 * K, .16 * K); mirrorGeo.translate(0, 0, .06 * K);
  // tyre (rounded sidewalls) and five-spoke rim, built at R0, axle along z
  const Rt = R0 * K, IN = R0 * .64 * K, Wt = .12 * K, tp = [new THREE.Vector2(IN, -Wt)];
  for (let i = 0; i <= 6; i++){ const a = -Math.PI / 2 + Math.PI * i / 6; tp.push(new THREE.Vector2(Rt - .05 * K + Math.cos(a) * .05 * K, Math.sin(a) * Wt)); }
  tp.push(new THREE.Vector2(IN, Wt));
  const tyreGeo = new THREE.LatheGeometry(tp, 22); tyreGeo.rotateX(Math.PI / 2);
  const rparts = [new THREE.CylinderGeometry(IN + .05, IN + .05, Wt * 1.6, 18)];
  for (const s of [-1, 1]){
    const hub = new THREE.CylinderGeometry(.06 * K, .06 * K, .04 * K, 10); hub.translate(0, s * Wt * .85, 0); rparts.push(hub);
    for (let i = 0; i < 5; i++){ const sp = new THREE.BoxGeometry(.035 * K, .025 * K, IN * .95); sp.translate(0, s * Wt * .82, IN * .45); sp.rotateY(i / 5 * Math.PI * 2); rparts.push(sp); }
  }
  const rimGeo = mergeGeometries(rparts.map(q => q.toNonIndexed()), false); rimGeo.rotateX(Math.PI / 2);
  const tyreMat = new THREE.MeshStandardMaterial({ color: 0x161616, roughness: .92 });
  const rimMat = new THREE.MeshStandardMaterial({ color: 0xb7bcc1, metalness: .9, roughness: .28 });

  // Per type, the small parts are merged into a few shared meshes, so a car costs 5 draw calls
  // (paint + mirrors, glass, trim + plates, headlights, tail-lights) instead of 13.
  const trimMat2 = new THREE.MeshStandardMaterial({ vertexColors: true, metalness: .25, roughness: .5 });
  const placed = (gm, x, y, z, ry = 0, col) => {
    const q = gm.clone(); if (q.attributes.uv) q.deleteAttribute('uv');
    q.applyMatrix4(new THREE.Matrix4().makeRotationY(ry).setPosition(x, y, z));
    const n = q.index ? q.toNonIndexed() : q;
    if (col){ const k = new THREE.Color(col), a = new Float32Array(n.attributes.position.count * 3); for (let i = 0; i < a.length; i += 3){ a[i] = k.r; a[i + 1] = k.g; a[i + 2] = k.b; } n.setAttribute('color', new THREE.BufferAttribute(a, 3)); }
    return n;
  };
  for (const [type, geo] of Object.entries(GEO)){
    const f = geo.front, b = geo.back, hw = geo.half, low = Math.max(geo.sill + .1 * K, .3 * K);
    const bumper = new THREE.BoxGeometry(.16 * K, .2 * K, hw * 2 - .1 * K), dark = geo.pickup ? 0xc4c9ce : 0x18191b;
    const grille = new THREE.BoxGeometry(.05 * K, (geo.pickup ? .36 : .16) * K, hw * (geo.pickup ? 1.25 : .9));
    geo.trimMerged = mergeGeometries([
      placed(bumper, f + .02 * K, low, 0, 0, dark), placed(bumper, b - .02 * K, low, 0, 0, dark),
      placed(grille, f + .02 * K, geo.noseY - (geo.pickup ? .3 : .22) * K, 0, 0, dark),
      placed(plateGeo, f + .1 * K, low + .02 * K, 0, 0, 0xf2f2ee), placed(plateGeo, b - .1 * K, low + .2 * K, 0, 0, 0xf2f2ee),
    ], false);
    geo.headMerged = mergeGeometries([-1, 1].map(s => placed(lampGeo, f - .04 * K, geo.noseY - .1 * K, s * (hw - .28 * K), s * -.3)), false);
    geo.tailMerged = mergeGeometries([-1, 1].map(s => placed(lampGeo, b + .04 * K, geo.tailY - .12 * K, s * (hw - .25 * K), Math.PI + s * .3)), false);
    const bodyParts = [geo.body.index ? geo.body.toNonIndexed() : geo.body, ...[-1, 1].map(s => placed(mirrorGeo, geo.mirrorX, geo.waist + .07 * K, s * (hw - .02 * K), s < 0 ? Math.PI : 0))];
    bodyParts.forEach(q => { for (const k of Object.keys(q.attributes)) if (k !== 'position' && k !== 'normal') q.deleteAttribute(k); });
    geo.paintMerged = mergeGeometries(bodyParts, false);
  }

  // Build one car. Wheels are added by the caller (createWheels, or kit.wheels[type]).
  function build(type, color, headMat, tailMat){
    const geo = GEO[type], g = new THREE.Group();
    const paint = reflect(new THREE.MeshStandardMaterial({ color, metalness: .5, roughness: .28 }));
    g.add(new THREE.Mesh(geo.paintMerged, paint), new THREE.Mesh(geo.glass, glassMat), new THREE.Mesh(geo.trimMerged, trimMat2),
          new THREE.Mesh(geo.headMerged, headMat), new THREE.Mesh(geo.tailMerged, tailMat));
    g.userData.paint = paint; g.userData.type = type;
    return g;
  }
  return { build, GEO, glassMat, tyreGeo, rimGeo, tyreMat, rimMat, wheels, TYPES };
}

// Instanced tyres + rims for a list of car groups (each made by build(), or holding one); call sync() after moving cars.
// opts.y: extra height offset for the wheels (when the car model sits lower in its group).
export function createWheels(scene, kit, cars, opts = {}){
  const tyres = new THREE.InstancedMesh(kit.tyreGeo, kit.tyreMat, cars.length * 4);
  const rims = new THREE.InstancedMesh(kit.rimGeo, kit.rimMat, cars.length * 4);
  scene.add(tyres, rims);
  const typeOf = g => g.userData.type || (g.children.find(c => c.userData.type) || { userData: {} }).userData.type || 'sedan';
  const lift = new THREE.Matrix4().makeTranslation(0, opts.y || 0, 0);
  const sets = cars.map(g => kit.wheels[typeOf(g)].map(w => new THREE.Matrix4().multiplyMatrices(lift, w)));
  const m = new THREE.Matrix4();
  function sync(){
    cars.forEach((g, i) => { g.updateMatrix(); sets[i].forEach((w, j) => { m.multiplyMatrices(g.matrix, w); tyres.setMatrixAt(i * 4 + j, m); rims.setMatrixAt(i * 4 + j, m); }); });
    tyres.instanceMatrix.needsUpdate = rims.instanceMatrix.needsUpdate = true;
  }
  sync();
  return { sync, tyres, rims };
}
