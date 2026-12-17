/*
 * Car model shared by the traffic and the parked cars.
 *
 * The body is a side profile extruded across the car's width, then bent into a
 * car shape: wheel arches are cut into the profile, the sides lean in above the
 * waistline (so the cabin is narrower than the body, like a real car), and the
 * nose and tail are rounded off in plan view. The windows are a band of dark
 * glass laid just over the cabin (windscreen, side windows and rear window in
 * one piece), with the roof left in paint. Each car also gets bumpers, a
 * grille, number plates, shaped head- and tail-lights and door mirrors.
 * Tyres (rounded sidewalls) and five-spoke rims are drawn by instanced meshes
 * owned by whoever places the cars, using `wheelMatrices` (one per wheel, in the
 * car's own frame).
 *
 * Size: ~27 long, ~12 wide, wheels ~3.4 radius (same scale as the town).
 */
import * as THREE from 'three';
import { mergeGeometries, toCreasedNormals } from 'three/addons/utils/BufferGeometryUtils.min.js';

const S = .55;                                            // model units -> town units
const HALF = 9;                                           // half the body width before bevels (model units)
const BEV_Z = 1.8, BEV_XY = 1.3;                          // bevels grow the body by this much across / around the outline
const WHEEL_X = 15, WHEEL_Y = 6.2, ARCH = 7.6, ROCKER = 3.2;
// top line of each body, back to front (model units, y up); cabin = indices of the window outline
// [rear base of the rear window, rear end of the roof, front end of the roof, base of the windscreen]
const PROFILES = {
  sedan: { top: [[-24.4, 11.2], [-23.2, 13.6], [-15, 14.6], [-9.5, 20.4], [4.5, 20.6], [11.5, 15.2], [21.5, 13.6], [24.4, 11]], cabin: [2, 3, 4, 5], mirrorX: 11.5 },
  suv:   { top: [[-24, 17], [-22.8, 23.6], [11, 23.8], [16.5, 17.4], [23.5, 15.8], [24.6, 11.4]], cabin: [0, 1, 2, 3], mirrorX: 15 },
  hatch: { top: [[-21.4, 15.6], [-19.6, 20.8], [3, 21], [10.5, 15.2], [20.5, 13.8], [22, 10.8]], cabin: [0, 1, 2, 3], mirrorX: 10.5 },
};
const shape = pts => { const s = new THREE.Shape(); pts.forEach(([a, b], i) => i ? s.lineTo(a, b) : s.moveTo(a, b)); s.closePath(); return s; };
const smooth = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };

// side profile: the top line, then down the nose, along the sills with two wheel arches, up the tail
function outline(top){
  const back = top[0][0], front = top[top.length - 1][0], pts = [...top];
  pts.push([front, 5], [front - 1.2, ROCKER]);
  for (const cx of [WHEEL_X, -WHEEL_X]){
    const y0 = ROCKER - (WHEEL_Y - .9), a0 = Math.asin(Math.max(-1, Math.min(1, y0 / ARCH)));   // where the arch meets the sill
    for (let k = 0; k <= 12; k++){ const a = a0 + (Math.PI - 2 * a0) * k / 12; pts.push([cx + Math.cos(a) * ARCH, WHEEL_Y - .9 + Math.sin(a) * ARCH]); }
  }
  pts.push([back + 1.2, ROCKER], [back, 5]);
  return pts;
}

// keep the part of a polygon on one side of a horizontal line (Sutherland-Hodgman)
function clipY(pts, y, keepBelow){
  const inside = q => keepBelow ? q[1] <= y : q[1] >= y, out = [];
  pts.forEach((a, i) => {
    const b = pts[(i + 1) % pts.length], ia = inside(a), ib = inside(b);
    if (ia) out.push(a);
    if (ia !== ib){ const t = (y - a[1]) / (b[1] - a[1]); out.push([a[0] + (b[0] - a[0]) * t, y]); }
  });
  return out;
}

// lean the sides in above the waistline and round off the corners in plan view
function bend(geo, front, back, roofY, waist){
  const p = geo.attributes.position;
  for (let i = 0; i < p.count; i++){
    const x = p.getX(i), y = p.getY(i); let z = p.getZ(i);
    z *= 1 - .2 * smooth(waist, roofY, y);                         // tumblehome
    const end = x > 0 ? (x - (front - 7)) / 7 : ((back + 7) - x) / 7;
    if (end > 0) z *= 1 - .13 * end * end * (1 - smooth(waist - 1.5, waist, y));   // rounded nose and tail (below the windows only, so glass and body bend alike)
    z *= 1 + .03 * Math.sin(Math.min(1, Math.max(0, (y - ROCKER) / (waist - ROCKER))) * Math.PI);   // slight bulge along the doors
    p.setZ(i, z);
  }
  geo.computeVertexNormals();
  return geo;
}

// offset a line a-b outwards (away from point c inside the shape) by d
function offsetLine(a, b, inside, d){
  const dx = b[0] - a[0], dy = b[1] - a[1], l = Math.hypot(dx, dy); let nx = -dy / l, ny = dx / l;
  if ((inside[0] - a[0]) * nx + (inside[1] - a[1]) * ny > 0){ nx = -nx; ny = -ny; }
  return [[a[0] + nx * d, a[1] + ny * d], [b[0] + nx * d, b[1] + ny * d]];
}
const atY = ([a, b], y) => [a[0] + (b[0] - a[0]) * (y - a[1]) / (b[1] - a[1]), y];

export function createCarKit(reflect = m => m){
  const GEO = {};
  for (const [k, p] of Object.entries(PROFILES)){
    const pts = outline(p.top), front = p.top[p.top.length - 1][0], back = p.top[0][0];
    const [A, B, C, D] = p.cabin.map(i => p.top[i]), roofY = Math.max(B[1], C[1]), waist = Math.min(A[1], D[1]);
    // built as two pieces split at the waistline, so the flat sides of each piece lean in evenly
    // (one big side face would be cut into long triangles that bend unevenly)
    const opts = { depth: HALF * 2, steps: 3, bevelEnabled: true, bevelThickness: BEV_Z, bevelSize: BEV_XY, bevelSegments: 3, curveSegments: 6 };
    const parts = [clipY(pts, waist, true), clipY(pts, waist - .4, false)].map(q => { const e = new THREE.ExtrudeGeometry(shape(q), opts); e.deleteAttribute('uv'); return e.index ? e.toNonIndexed() : e; });
    // door pillar in paint between the front and rear side windows (bent with the glass, so it lies on it)
    const gwz = HALF + BEV_Z + .45, px = A[0] + (D[0] - A[0]) * (k === 'suv' ? .5 : .46);
    for (const sz of [-1, 1]){ const pl = new THREE.BoxGeometry(1.5, roofY - waist + .4, .35, 1, 3, 1); pl.deleteAttribute('uv'); pl.translate(px, (roofY + waist) / 2 - .1, sz * gwz + HALF); parts.push(pl.toNonIndexed()); }
    const body = mergeGeometries(parts, false);
    body.translate(0, 0, -HALF); bend(body, front, back, roofY, waist);
    const smoothBody = toCreasedNormals(body, Math.PI / 4.5);       // smooth curves, crisp creases
    // glass: the cabin outline pushed just outside the (bevelled) body, from the waistline to just under the roof
    const mid = [(A[0] + D[0]) / 2, (waist + roofY) / 2], top = roofY + BEV_XY - 1.6;
    const rear = offsetLine(A, B, mid, BEV_XY + .3), wind = offsetLine(C, D, mid, BEV_XY + .3);
    const g = [atY(rear, waist + .3), atY(rear, top), atY(wind, top), atY(wind, waist + .3)];
    const gw = HALF + BEV_Z + .3;
    const glass = new THREE.ExtrudeGeometry(shape(g), { depth: gw * 2, steps: 2, bevelEnabled: false });
    glass.translate(0, 0, -gw); bend(glass, front, back, roofY, waist);
    const body2 = smoothBody; body2.scale(S, S, S); glass.scale(S, S, S);
    const noseY = p.top[p.top.length - 1][1], tailY = p.top[0][1];
    GEO[k] = { body: body2, glass, front: front * S, back: back * S, mirrorX: p.mirrorX * S, noseY: noseY * S, tailY: tailY * S, waist: waist * S };
  }
  const glassMat = reflect(new THREE.MeshStandardMaterial({ color: 0x10171d, roughness: .05, metalness: .65 }));
  const trimMat = new THREE.MeshStandardMaterial({ color: 0x18191b, metalness: .2, roughness: .6 });
  const plateMat = new THREE.MeshStandardMaterial({ color: 0xf2f2ee, roughness: .5 });
  // lights: a thin wedge that wraps round the corner a little
  const lampGeo = new THREE.BoxGeometry(1, 1.1, 3.4); lampGeo.translate(-.2, 0, 0);
  const bumperGeo = new THREE.BoxGeometry(1.6, 1.9, (HALF * 2 + 2) * S), plateGeo = new THREE.BoxGeometry(.3, 1.3, 3.2), grilleGeo = new THREE.BoxGeometry(.5, 1.5, 5.4);
  const mirrorGeo = new THREE.BoxGeometry(1.3, 1, 1.7); mirrorGeo.translate(0, 0, .5);
  // tyre: rounded sidewalls (lathe), axle along z
  const R = 6.2 * S, IN = 3.9 * S, W = 2.2 * S, tp = [];
  tp.push(new THREE.Vector2(IN, -W)); for (let k = 0; k <= 6; k++){ const a = -Math.PI / 2 + Math.PI * k / 6; tp.push(new THREE.Vector2(R - .9 * S + Math.cos(a) * .9 * S, Math.sin(a) * W)); } tp.push(new THREE.Vector2(IN, W));
  const tyreGeo = new THREE.LatheGeometry(tp, 22); tyreGeo.rotateX(Math.PI / 2);
  // rim: dish + hub + five spokes on each face
  const parts = [new THREE.CylinderGeometry(IN + .1, IN + .1, W * 1.6, 18)];
  for (const s of [-1, 1]){
    const hub = new THREE.CylinderGeometry(.9 * S, .9 * S, .6, 10); hub.translate(0, s * W * .85, 0); parts.push(hub);
    for (let k = 0; k < 5; k++){ const sp = new THREE.BoxGeometry(.55, .4, IN * .95); sp.translate(0, s * W * .82, IN * .45); sp.rotateY(k / 5 * Math.PI * 2); parts.push(sp); }
  }
  const rimGeo = mergeGeometries(parts.map(q => q.toNonIndexed()), false); rimGeo.rotateX(Math.PI / 2);
  const tyreMat = new THREE.MeshStandardMaterial({ color: 0x161616, roughness: .92 });
  const rimMat = new THREE.MeshStandardMaterial({ color: 0xb7bcc1, metalness: .9, roughness: .28 });
  const wheelMatrices = [[-WHEEL_X, 10.6], [-WHEEL_X, -10.6], [WHEEL_X, 10.6], [WHEEL_X, -10.6]].map(([x, z]) => new THREE.Matrix4().makeTranslation(x * S, WHEEL_Y * S, z * S));

  // Build one car. Wheels are added by the caller.
  function build(type, color, headMat, tailMat){
    const geo = GEO[type], g = new THREE.Group();
    const paint = reflect(new THREE.MeshStandardMaterial({ color, metalness: .5, roughness: .28 }));
    g.add(new THREE.Mesh(geo.body, paint), new THREE.Mesh(geo.glass, glassMat));
    const add = (gm, m, x, y, z, ry = 0) => { const o = new THREE.Mesh(gm, m); o.position.set(x, y, z); o.rotation.y = ry; g.add(o); return o; };
    const f = geo.front + .55, b = geo.back - .55, hw = HALF * S;
    add(bumperGeo, trimMat, f + .1, 2.6, 0); add(bumperGeo, trimMat, b - .1, 2.6, 0);
    add(grilleGeo, trimMat, f + .15, geo.noseY - 2.6, 0);
    add(plateGeo, plateMat, f + .5, 2.6, 0); add(plateGeo, plateMat, b - .5, 3.7, 0);
    [-1, 1].forEach(s => {
      add(lampGeo, headMat, f, geo.noseY - 1.3, s * (hw - 1.2), s * -.25);
      add(lampGeo, tailMat, b, geo.tailY - 1.5, s * (hw - 1), Math.PI + s * .25);
      add(mirrorGeo, paint, geo.mirrorX, geo.waist + .6, s * (hw * .92), s < 0 ? Math.PI : 0);
    });
    g.userData.paint = paint;
    return g;
  }
  return { build, GEO, glassMat, tyreGeo, rimGeo, tyreMat, rimMat, wheelMatrices, TYPES: ['sedan', 'sedan', 'suv', 'hatch'] };
}

// Instanced tyres + rims for a list of car groups; call sync() after moving cars.
export function createWheels(scene, kit, cars){
  const tyres = new THREE.InstancedMesh(kit.tyreGeo, kit.tyreMat, cars.length * 4);
  const rims = new THREE.InstancedMesh(kit.rimGeo, kit.rimMat, cars.length * 4);
  scene.add(tyres, rims);
  const m = new THREE.Matrix4();
  function sync(){
    cars.forEach((g, i) => { g.updateMatrix(); kit.wheelMatrices.forEach((w, j) => { m.multiplyMatrices(g.matrix, w); tyres.setMatrixAt(i * 4 + j, m); rims.setMatrixAt(i * 4 + j, m); }); });
    tyres.instanceMatrix.needsUpdate = rims.instanceMatrix.needsUpdate = true;
  }
  sync();
  return { sync, tyres, rims };
}
