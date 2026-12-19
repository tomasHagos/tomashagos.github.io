/*
 * Second pass for the 3D town: the extra realism.
 *
 * three3d.js builds a quick version of the town so something is on screen fast.
 * Once that is showing, it fetches this file, which adds the rest one piece at a
 * time, each in a gap between frames so the page never freezes:
 *
 *   sharper surface textures      window grids on the office towers (random lit rooms at night)
 *   crosswalks                    bushes and driveways around the houses
 *   soft shading at wall bases    roof parapets and a mast with a beacon
 *   rippling, reflective river    clouds on the horizon
 *   fuller trees (computers)      glow around lights at night (dropped if the device is slow)
 *   plus everything in places3d.js: yards, car parks, parks, street furniture, more trees
 *
 * Nothing in here is needed for the site to work: if it fails, the quick town stays.
 */
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.min.js';
import { makeTextures, texturedMaterial, worldUV } from './textures3d.js';
import { placeStages } from './places3d.js';

function rng(seed){ return () => { seed |= 0; seed = seed + 0x6D2B79F5 | 0; let t = Math.imul(seed ^ seed >>> 15, 1 | seed); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }

export async function enhance(c){
  const { scene, camera, renderer } = c;
  // compile an object's shaders off the main thread where possible, then show it
  const add = async obj => { try { if (renderer.compileAsync) await renderer.compileAsync(obj, camera, scene); } catch (e) {} scene.add(obj); c.touch(); };
  c.bushGeo = c.leaves.geometry;                 // the light canopy shape, kept for bushes
  const stages = [
    // the most visible pieces first; lighting after everything that adds shiny materials
    () => { c.houses.finish(); c.touch(true); }, ...photoStages(c), () => trees(c), () => christmasTree(c), () => facades(c, add),
    ...placeStages(c, add), () => yards(c, add), () => markings(c, add), () => rooftops(c, add), () => water(c),
    () => contactShade(c, add), () => clouds(c, add), () => lighting(c), ...textureStages(c), ...(c.mobile && !c.force ? [] : [() => post(c)]),
  ];
  // Each stage can hold up the page for a moment (on a phone, up to a few hundred ms),
  // so none runs while the rider is moving, the camera is flying or the visitor is
  // dragging the map: it waits until things have been still for a moment.
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  // Between pieces: let one frame draw, then go straight on. Only after something was
  // moving does it wait for a short calm (so a ride that just ended doesn't hitch).
  const nextFrame = () => new Promise(r => requestAnimationFrame(() => setTimeout(r, 0)));
  const calm = c.mobile ? 600 : 350;
  while (stages.length){
    await nextFrame();
    if (c.busy()){ while (c.busy()) await sleep(150); await sleep(calm); continue; }
    const stage = stages.shift(), t0 = performance.now();
    try { await stage(); } catch (e) { console.warn('detail stage skipped', e); }
    (window.__detailLog ||= []).push([Math.round(t0), Math.round(performance.now() - t0)]);   // [start ms, how long] per stage, for checking
  }
  c.touch(true);                                  // one shadow redraw for everything that was added
}

/* ---------- sharper textures: repaint each surface at double size, swap it in ---------- */
// Put a new version of a shared surface texture on every material that uses it.
// Materials with their own copy (custom repeat) keep their scale, adjusted for the
// new texture's tile size.
function swapTexture(c, name, neu){
  const old = c.TEX[name], k = old.tile / neu.tile, seen = new Set();
  const swap = m => {
    if (!m || seen.has(m)) return; seen.add(m);
    const cur = m.map;
    if (!cur || cur.source !== old.map.source) return;
    const like = n => { if (cur === old.map && !m.normalMap) return n; const t = n.clone(); t.repeat.copy(cur.repeat).multiplyScalar(k); t.offset.copy(cur.offset); t.needsUpdate = true; return t; };
    if (neu.normalMap){ const had = !!m.normalMap; if (had && m.normalMap !== old.normalMap) m.normalMap.dispose(); m.normalMap = cur === old.map ? neu.normalMap : like(neu.normalMap); if (!had) m.needsUpdate = true; }   // first bumps: shader rebuilds once
    if (cur === old.map) m.map = neu.map; else { m.map = like(neu.map); cur.dispose(); }
  };
  c.scene.traverse(o => { if (o.material) (Array.isArray(o.material) ? o.material : [o.material]).forEach(swap); });
  Object.values(c.mats).forEach(swap);          // includes materials that are swapped in and out (grass / snow)
  if (old.map) old.map.dispose(); if (old.normalMap) old.normalMap.dispose();
  Object.assign(old, neu);
  c.touch();
}

/* ---------- sharper painted textures for the surfaces that have no photo ---------- */
function textureStages(c){
  const defs = makeTextures(c.mobile, { size: c.mobile ? 512 : 1024, normals: !c.mobile, lazy: true });
  const aniso = Math.min(8, c.renderer.capabilities.getMaxAnisotropy());
  return Object.keys(defs).filter(n => !PHOTOS[n]).map(name => () => {
    const neu = defs[name]();
    [neu.map, neu.normalMap].filter(Boolean).forEach(t => { t.anisotropy = aniso; });
    swapTexture(c, name, neu);
  });
}

/* ---------- photo textures (Poly Haven, CC0) ----------
   Real photographed brick, roof slates, asphalt, paving and grass, recoloured
   to the town's palette (assets/tex). Phones get small colour-only versions
   (about 50 KB each); computers get 1024px colour + surface-bump maps. If a
   download fails, that surface falls back to the painted version. */
const PHOTOS = { brick: 22, shingles: 40, asphalt: 60, concrete: 40, grass: 90 };   // map units one copy covers
function photoStages(c){
  const loader = new THREE.TextureLoader(), aniso = Math.min(8, c.renderer.capabilities.getMaxAnisotropy());
  const load = url => new Promise((ok, no) => loader.load(url, ok, undefined, no));
  const prep = (t, tile, srgb) => { t.wrapS = t.wrapT = THREE.RepeatWrapping; t.anisotropy = aniso; t.repeat.set(1 / tile, 1 / tile); if (srgb) t.colorSpace = THREE.SRGBColorSpace; return t; };
  return Object.entries(PHOTOS).map(([name, tile]) => async () => {
    try {
      const [map, normalMap] = await Promise.all([load(`assets/tex/${name}${c.mobile ? '_s' : ''}.jpg`), c.mobile ? null : load(`assets/tex/${name}_n.jpg`)]);
      swapTexture(c, name, { map: prep(map, tile, true), normalMap: normalMap && prep(normalMap, tile, false), tile });
    } catch (e){
      const neu = makeTextures(c.mobile, { size: c.mobile ? 512 : 1024, normals: !c.mobile, lazy: true })[name]();
      swapTexture(c, name, neu);
    }
  });
}

/* ---------- office towers: a real grid of windows, each one a bit different ---------- */
function facades(c, add){
  const { TOWERS, X, Z, mobile } = c;
  const CELLS = mobile ? 8 : 16, PX = 64, S = CELLS * PX, CW = 13, CH = 18, Y0 = 13;   // one cell = one window bay (13 wide, 18 tall)
  const mk = () => { const cv = document.createElement('canvas'); cv.width = cv.height = S; return cv; };
  const col = mk(), emi = mk(), orm = mk(), g = col.getContext('2d'), e = emi.getContext('2d'), o = orm.getContext('2d');
  g.fillStyle = '#ece9e2'; g.fillRect(0, 0, S, S);
  e.fillStyle = '#000'; e.fillRect(0, 0, S, S);
  o.fillStyle = 'rgb(0,215,0)'; o.fillRect(0, 0, S, S);                 // green = roughness, blue = metalness
  const R = rng(77), LIGHTS = ['#ffcf8a', '#ffdca6', '#ffe9c4', '#fff3de', '#dfe9ff'];
  // faint panel joints on the wall between windows
  g.fillStyle = 'rgba(60,60,60,.16)'; for (let k = 0; k <= CELLS; k++){ g.fillRect(0, k * PX - 1, S, 2); }
  for (let row = 0; row < CELLS; row++) for (let cl = 0; cl < CELLS; cl++){
    const x = cl * PX + 5, y = row * PX + 8, w = PX - 10, h = Math.round(PX * .64);
    const gr = g.createLinearGradient(0, y, 0, y + h), t = R() * 14;
    gr.addColorStop(0, `rgb(${70 + t},${98 + t},${122 + t})`); gr.addColorStop(1, `rgb(${22 + t},${34 + t},${48 + t})`);
    g.fillStyle = '#2b3036'; g.fillRect(x - 2, y - 2, w + 4, h + 4);     // frame
    g.fillStyle = gr; g.fillRect(x, y, w, h);
    o.fillStyle = 'rgb(0,18,215)'; o.fillRect(x, y, w, h);              // glass: smooth and mirror-like
    const blind = R() < .55 ? Math.round(h * (.15 + R() * .6)) : 0;
    if (blind){ g.fillStyle = `rgba(${205 + R() * 25},${200 + R() * 25},${188 + R() * 25},.92)`; g.fillRect(x, y, w, blind); o.fillStyle = 'rgb(0,170,0)'; o.fillRect(x, y, w, blind); }
    g.fillStyle = '#2b3036'; g.fillRect(x + w / 2 - 1, y, 2, h);         // centre mullion
    g.fillStyle = 'rgba(255,255,255,.5)'; g.fillRect(x - 3, y + h + 2, w + 6, 3);   // sill
    if (R() < .34){                                                      // someone is in: this room is lit at night
      const cK = LIGHTS[Math.floor(R() * LIGHTS.length)], a = .55 + R() * .45;
      const lg = e.createLinearGradient(0, y, 0, y + h); lg.addColorStop(0, cK); lg.addColorStop(1, '#8a6a3c');
      e.globalAlpha = a; e.fillStyle = lg; e.fillRect(x, y, w, h);
      if (blind){ e.globalAlpha = a * .75; e.fillStyle = cK; e.fillRect(x, y, w, blind); }
      e.globalAlpha = 1; e.fillStyle = '#000'; e.fillRect(x + w / 2 - 1, y, 2, h);
      if (R() < .4){ e.fillStyle = 'rgba(0,0,0,.55)'; const fx = x + 4 + R() * (w - 16); e.fillRect(fx, y + h - 14, 10, 14); }   // desk / furniture shape
    }
  }
  const tex = (cv, srgb) => { const t = new THREE.CanvasTexture(cv); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.anisotropy = 8; if (srgb) t.colorSpace = THREE.SRGBColorSpace; return t; };
  const ormT = tex(orm, false);
  const mat = c.reflect(new THREE.MeshStandardMaterial({ map: tex(col, true), emissiveMap: tex(emi, true), emissive: 0xffffff, emissiveIntensity: 0,
    roughnessMap: ormT, metalnessMap: ormT, roughness: 1, metalness: 1, vertexColors: true }));
  const pos = [], uv = [], colr = [];
  const quad = (a, b, cc, d, u0, u1, v0, v1, k) => {
    [[a, u0, v0], [b, u1, v0], [cc, u1, v1], [a, u0, v0], [cc, u1, v1], [d, u0, v1]].forEach(([p, u, v]) => { pos.push(...p); uv.push(u, v); colr.push(k.r, k.g, k.b); });
  };
  TOWERS.forEach((t, ti) => {                      // the low, plain buildings get a floor or two of windows as well
    const base = t.windows ? Y0 : 4, r = t.r, rows = Math.floor((t.h - base - 3) / CH), y0 = base, y1 = base + rows * CH, O = t.windows ? .95 : .35;
    if (rows < 1) return;
    const xa = X(r.x), xb = X(r.x + r.w), za = Z(r.y), zb = Z(r.y + r.h);
    const k = new THREE.Color(t.wall).lerp(new THREE.Color(0xffffff), .25);
    const v0 = (ti * 3 % CELLS) / CELLS, v1 = v0 + rows / CELLS;
    const U = (len, f) => { const u0 = ((ti * 5 + f * 3) % CELLS) / CELLS; return [u0, u0 + len / CW / CELLS]; };
    let u;
    if (t.wall !== 0xf4a261) u = U(r.w, 0), quad([xa, y0, zb + O], [xb, y0, zb + O], [xb, y1, zb + O], [xa, y1, zb + O], u[0], u[1], v0, v1, k);   // south
    u = U(r.w, 1); quad([xb, y0, za - O], [xa, y0, za - O], [xa, y1, za - O], [xb, y1, za - O], u[0], u[1], v0, v1, k);   // north
    u = U(r.h, 2); quad([xb + O, y0, zb], [xb + O, y0, za], [xb + O, y1, za], [xb + O, y1, zb], u[0], u[1], v0, v1, k);   // east
    u = U(r.h, 3); quad([xa - O, y0, za], [xa - O, y0, zb], [xa - O, y1, zb], [xa - O, y1, za], u[0], u[1], v0, v1, k);   // west
  });
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); geo.setAttribute('color', new THREE.Float32BufferAttribute(colr, 3));
  geo.computeVertexNormals();
  const mesh = new THREE.Mesh(geo, mat); mesh.receiveShadow = true;
  const night = lit => { mat.emissiveIntensity = 1.2 * lit; };
  night(c.lit()); c.HOOKS.night.push(night);
  return add(mesh).then(() => { TOWERS.forEach(t => t.bands.forEach(b => { b.visible = false; })); });   // the plain glass bands are replaced
}

/* ---------- crosswalks at every intersection ---------- */
function markings(c, add){
  const { XS, YS, X, Z, ROAD } = c, spots = [];
  XS.forEach((x, i) => YS.forEach((y, j) => {
    [[1, 0], [-1, 0], [0, 1], [0, -1]].forEach(([dx, dy]) => {
      if ((dx < 0 && i === 0) || (dx > 0 && i === XS.length - 1) || (dy < 0 && j === 0) || (dy > 0 && j === YS.length - 1)) return;   // no road that way
      for (let s = -ROAD + 4.5; s <= ROAD - 4.4; s += 7){
        if (dx) spots.push([X(x + dx * (ROAD + 9)), Z(y + s), 11, 3.4]); else spots.push([X(x + s), Z(y + dy * (ROAD + 9)), 3.4, 11]);
      }
    });
  }));
  const m = new THREE.InstancedMesh(new THREE.BoxGeometry(1, .5, 1), new THREE.MeshStandardMaterial({ color: 0xf0efe9, roughness: .75 }), spots.length);
  const o = new THREE.Object3D(), R = rng(5), k = new THREE.Color();
  spots.forEach(([x, z, w, d], i) => { o.position.set(x, 3.42, z); o.scale.set(w, 1, d); o.updateMatrix(); m.setMatrixAt(i, o.matrix); m.setColorAt(i, k.setScalar(.78 + R() * .22)); });   // a little worn
  m.receiveShadow = true;
  return add(m);
}

/* ---------- yards: bushes by the houses, driveways to the garages ---------- */
function yards(c, add){
  const { houses, TEX, leaves, SNOW } = c, lots = houses.lots, v = new THREE.Vector3(), R = rng(9);
  const spots = [], drives = [];
  lots.forEach(l => {
    const f = l.front + 3.2, b = -l.Dp / 2 - 3;
    const want = [[-l.Wd * .42, f], [-l.Wd * .18 + (l.garage ? -3 : 9), f], [-l.Wd * .4, b], [l.Wd * .4, b]];
    if (!l.garage) want.push([l.Wd * .42, f]);
    want.forEach(([x, z]) => { if (Math.abs(x - l.doorX) < 6.5 && z > 0) return; v.set(x, 2.3, z).applyMatrix4(l.m); spots.push([v.x, v.y, v.z, 3.1 + R() * 1.5]); });
    if (l.garage){
      const len = Math.max(4, l.toEdge + 6.4), g = new THREE.BoxGeometry(l.Wd * .38, .5, len); worldUV(g, l.i * 2.3, l.i * 1.7);
      g.applyMatrix4(new THREE.Matrix4().multiplyMatrices(l.m, new THREE.Matrix4().makeTranslation(l.Wd * .22, .75, l.front + len / 2)));
      drives.push(g);
    }
  });
  const group = new THREE.Group();
  const GREENS = [0x35602a, 0x2f5a2c, 0x416b2e, 0x4b7434, 0x2c5230].map(h => new THREE.Color(h));
  const bushMat = leaves.material.clone();
  const bushes = new THREE.InstancedMesh(leaves.geometry, bushMat, spots.length), o = new THREE.Object3D(), base = [];
  spots.forEach(([x, y, z, s], i) => { o.position.set(x, y, z); o.scale.set(s * 1.15, s * .85, s * 1.15); o.rotation.y = i * 1.7; o.updateMatrix(); bushes.setMatrixAt(i, o.matrix); base.push(GREENS[i % GREENS.length].clone().offsetHSL(0, 0, (R() - .5) * .06)); });
  const tint = s => { base.forEach((k, i) => bushes.setColorAt(i, s ? k.clone().lerp(SNOW, .55) : k)); bushes.instanceColor.needsUpdate = true; };
  tint(c.isSnowy()); c.HOOKS.snow.push(tint);
  bushes.castShadow = bushes.receiveShadow = true; group.add(bushes);
  if (drives.length){
    const dm = new THREE.Mesh(mergeGeometries(drives, false), texturedMaterial(TEX.concrete, { color: 0xb9b6ae }));
    dm.receiveShadow = true; group.add(dm);
  }
  return add(group);
}

/* ---------- soft dark shading where walls meet the ground ---------- */
function contactShade(c, add){
  const { houses, TOWERS, LM, X, Z } = c;
  const cv = document.createElement('canvas'); cv.width = cv.height = 64; const g = cv.getContext('2d');
  const gr = g.createRadialGradient(32, 32, 0, 32, 32, 32); gr.addColorStop(0, 'rgba(0,0,0,1)'); gr.addColorStop(.35, 'rgba(0,0,0,.5)'); gr.addColorStop(.7, 'rgba(0,0,0,.14)'); gr.addColorStop(1, 'rgba(0,0,0,0)');
  g.fillStyle = gr; g.fillRect(0, 0, 64, 64);
  const tex = new THREE.CanvasTexture(cv);
  const pos = [], uv = [], v = new THREE.Vector3();
  const frame = (w, d, mg, m) => {                 // a ring of quads around a w x d footprint, fading outwards
    const xs = [-w / 2 - mg, -w / 2, w / 2, w / 2 + mg], zs = [-d / 2 - mg, -d / 2, d / 2, d / 2 + mg], us = [0, .5, .5, 1];
    for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++){
      if (i === 1 && j === 1) continue;
      [[i, j], [i, j + 1], [i + 1, j + 1], [i, j], [i + 1, j + 1], [i + 1, j]].forEach(([a, b]) => { v.set(xs[a], 1.3, zs[b]).applyMatrix4(m); pos.push(v.x, v.y, v.z); uv.push(us[a], us[b]); });
    }
  };
  houses.lots.forEach(l => frame(l.Wd + 1.6, l.Dp + 1.6, 7, l.m));
  const rects = [...TOWERS.map(t => t.r), LM.about, LM.education];
  rects.forEach(r => frame(r.w, r.h, 14, new THREE.Matrix4().makeTranslation(X(r.x + r.w / 2), 0, Z(r.y + r.h / 2))));
  const geo = new THREE.BufferGeometry(); geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  const m = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ color: 0x060b14, map: tex, transparent: true, opacity: .5, depthWrite: false, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 }));
  m.renderOrder = 1;
  return add(m);
}

/* ---------- rooftops: a low wall around each flat roof, and a mast with a beacon ---------- */
function rooftops(c, add){
  const { TOWERS, X, Z, solid, M } = c, group = new THREE.Group();
  TOWERS.forEach(t => {
    const r = t.r, w = r.w + 4, d = r.h + 4, y = t.h + 4 + 1.5, cx = X(r.x + r.w / 2), cz = Z(r.y + r.h / 2), T = 1.8, parts = [];
    [[w, T, 0, -d / 2 + T / 2], [w, T, 0, d / 2 - T / 2], [T, d - T * 2, -w / 2 + T / 2, 0], [T, d - T * 2, w / 2 - T / 2, 0]].forEach(([bw, bd, ox, oz]) => { const g = new THREE.BoxGeometry(bw, 3, bd); g.translate(cx + ox, y, cz + oz); parts.push(g); });
    const m = new THREE.Mesh(mergeGeometries(parts, false), t.cap.material); m.castShadow = m.receiveShadow = true; group.add(m);
  });
  const tall = TOWERS.reduce((a, b) => b.h > a.h ? b : a);
  const cx = X(tall.r.x + tall.r.w / 2), cz = Z(tall.r.y + tall.r.h / 2), top = tall.h + 40;
  const steel = solid(0x8d939a, { metalness: .6, roughness: .4 });
  const mast = new THREE.Mesh(new THREE.CylinderGeometry(.5, 1.1, 52, 6), steel); mast.position.set(cx, top + 26, cz); mast.castShadow = true; group.add(mast);
  [16, 30].forEach(h => { const a = new THREE.Mesh(new THREE.BoxGeometry(9, .7, .7), steel); a.position.set(cx, top + h, cz); group.add(a); });
  const beacon = new THREE.Mesh(new THREE.SphereGeometry(1.7, 10, 8), new THREE.MeshBasicMaterial({ color: 0x5a1010 })); beacon.position.set(cx, top + 53, cz); group.add(beacon);
  let on = false;
  c.HOOKS.update.push((dt, now) => {             // slow red blink once it gets dark
    const want = c.lit() > .3 && !M.reduceMotion ? (now % 1800) < 500 : c.lit() > .3;
    if (want !== on){ on = want; beacon.material.color.setRGB(on ? 4 : .35, on ? .25 : .06, on ? .2 : .06); c.touch(); }
  });
  return add(group);
}

/* ---------- river: ripples that move, and reflections of the sky ---------- */
function water(c){
  const m = c.mats.water; if (!m) return;
  const S = 256, cv = document.createElement('canvas'); cv.width = cv.height = S; const g = cv.getContext('2d'), img = g.createImageData(S, S), R = rng(31);
  const waves = Array.from({ length: 9 }, () => ({ kx: Math.round((R() - .5) * 14), ky: Math.round(2 + R() * 9), a: .3 + R() * .7, p: R() * 6.28 }));
  for (let y = 0; y < S; y++) for (let x = 0; x < S; x++){
    let dx = 0, dy = 0;
    for (const w of waves){ const cs = Math.cos((w.kx * x + w.ky * y) / S * 6.2832 + w.p) * w.a; dx += cs * w.kx; dy += cs * w.ky; }
    dx *= .022; dy *= .022; const l = Math.hypot(dx, dy, 1), i = (y * S + x) * 4;
    img.data[i] = (-dx / l * .5 + .5) * 255; img.data[i + 1] = (-dy / l * .5 + .5) * 255; img.data[i + 2] = (1 / l * .5 + .5) * 255; img.data[i + 3] = 255;
  }
  g.putImageData(img, 0, 0);
  const t = new THREE.CanvasTexture(cv); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(1 / 190, 1 / 190);
  m.normalMap = t; m.normalScale = new THREE.Vector2(.5, .5); m.roughness = .22; m.metalness = .3; c.reflect(m); m.needsUpdate = true;
  if (!c.M.reduceMotion) c.HOOKS.update.push(dt => { t.offset.y -= dt * .02; t.offset.x += dt * .004; c.touch(); });
  c.touch();
}

/* ---------- clouds, high and far off ----------
   They sit well above the tallest tower and a long way out, so from street level
   they are up in the sky (not hanging at eye level over the rooftops), and from
   the overview they stay near the horizon instead of over the town. */
function clouds(c, add){
  const cv = document.createElement('canvas'); cv.width = 256; cv.height = 128; const g = cv.getContext('2d'), R = rng(61);
  for (let k = 0; k < 26; k++){
    const x = 50 + R() * 156, y = 62 + (R() - .5) * 34, r = 16 + R() * 30, gr = g.createRadialGradient(x, y, 0, x, y, r);
    gr.addColorStop(0, 'rgba(255,255,255,.55)'); gr.addColorStop(1, 'rgba(255,255,255,0)'); g.fillStyle = gr; g.fillRect(x - r, y - r, r * 2, r * 2);
  }
  g.globalCompositeOperation = 'source-atop'; const sh = g.createLinearGradient(0, 40, 0, 110); sh.addColorStop(0, 'rgba(255,255,255,0)'); sh.addColorStop(1, 'rgba(150,163,185,.35)'); g.fillStyle = sh; g.fillRect(0, 0, 256, 128);   // grey bellies
  const tex = new THREE.CanvasTexture(cv); tex.colorSpace = THREE.SRGBColorSpace;
  const mat = new THREE.SpriteMaterial({ map: tex, transparent: true, depthWrite: false, fog: false, opacity: 0 });
  const group = new THREE.Group(), N = c.mobile ? 9 : 14;
  for (let k = 0; k < N; k++){
    const s = new THREE.Sprite(mat), a = k / N * 6.2832 + R() * .3, rad = 4200 + R() * 900, w = 1700 + R() * 1500;
    s.position.set(Math.cos(a) * rad, 1500 + R() * 1300, Math.sin(a) * rad); s.scale.set(w, w * .42, 1); group.add(s);
  }
  const DAY = new THREE.Color(0xffffff), NIGHT = new THREE.Color(0x27324d), DUSK = new THREE.Color(0xffb38a);
  const light = (lit, day) => { const dusk = 4 * day * (1 - day); mat.opacity = .25 + .65 * day; mat.color.copy(NIGHT).lerp(DAY, day).lerp(DUSK, dusk * .45); };
  light(c.lit(), Math.max(0, c.day())); c.HOOKS.night.push(light);
  if (!c.M.reduceMotion) c.HOOKS.update.push(dt => { group.rotation.y += dt * .0035; });
  return add(group);
}

/* ---------- trees: leafy canopies and real bark ----------
   Each canopy blob becomes a cluster of overlapping "leaf cards": small flat
   squares, each showing a painted spray of leaves with see-through gaps, turned
   every which way. Their lighting is bent outwards from the middle of the
   cluster, so the whole thing still shades like a rounded crown (bright on the
   sunny side, darker underneath) while the edges break up into leaves.
   Trunks get a photographed bark texture (Poly Haven, CC0). */
function trees(c){
  const mobile = c.mobile && !c.force, R = rng(23);
  // --- the leaf picture: light-grey leaves (the per-tree green is multiplied on top)
  const S = mobile ? 256 : 512, cv = document.createElement('canvas'); cv.width = cv.height = S;
  const g = cv.getContext('2d'), k = S / 512;
  g.scale(k, k);
  const sprigs = mobile ? 420 : 700;
  for (let i = 0; i < sprigs; i++){
    const a = R() * 6.283, d = Math.sqrt(R()) * 235, x = 256 + Math.cos(a) * d, y = 256 + Math.sin(a) * d;   // denser in the middle, ragged at the rim
    const l = 150 + R() * 105 + (1 - d / 235) * 10, len = 16 + R() * 12, rot = R() * 6.283;
    g.save(); g.translate(x, y); g.rotate(rot);
    g.fillStyle = `rgb(${l * .92 | 0},${l | 0},${l * .84 | 0})`;
    g.beginPath(); g.moveTo(0, -len); g.quadraticCurveTo(len * .55, -len * .2, 0, len * .55); g.quadraticCurveTo(-len * .55, -len * .2, 0, -len); g.fill();
    g.strokeStyle = 'rgba(0,0,0,.18)'; g.lineWidth = 1; g.beginPath(); g.moveTo(0, -len * .8); g.lineTo(0, len * .45); g.stroke();   // midrib
    g.restore();
  }
  const tex = new THREE.CanvasTexture(cv); tex.colorSpace = THREE.SRGBColorSpace; tex.anisotropy = 4;
  // --- one canopy cluster: cards placed in a unit ball, normals pointing outwards
  const CARDS = mobile ? 18 : 32, pos = [], nor = [], uv = [], col = [];
  const q = new THREE.Quaternion(), e = new THREE.Euler(), v = new THREE.Vector3(), cpos = new THREE.Vector3(), n = new THREE.Vector3();
  for (let i = 0; i < CARDS; i++){
    // on a shell (most leaves are on the outside of a crown), slightly flattened
    const th = R() * 6.283, ph = Math.acos(2 * R() - 1), r = .4 + R() * .32;
    cpos.set(Math.sin(ph) * Math.cos(th) * r, Math.cos(ph) * r * .85, Math.sin(ph) * Math.sin(th) * r);
    q.setFromEuler(e.set(R() * 6.283, R() * 6.283, R() * 6.283));
    const size = 1.25 + R() * .4, uvRot = Math.floor(R() * 4);
    n.copy(cpos).normalize().multiplyScalar(.85).add(new THREE.Vector3(0, .35, 0)).normalize();
    const shade = .7 + .38 * (cpos.y / .75 * .5 + .5);
    const corners = [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([x, y]) => v.set(x * size / 2, y * size / 2, 0).applyQuaternion(q).add(cpos).toArray());
    const uvs = [[0, 0], [1, 0], [1, 1], [0, 1]], U = j => uvs[(j + uvRot) % 4];
    // front and back (same outward normal on both, so the back never looks dark)
    for (const order of [[0, 1, 2, 0, 2, 3], [0, 2, 1, 0, 3, 2]]) for (const j of order){ pos.push(...corners[j]); nor.push(n.x, n.y, n.z); uv.push(...U(j)); col.push(shade, shade, shade); }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); geo.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); geo.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  geo.computeBoundingSphere();
  const mat = new THREE.MeshStandardMaterial({ map: tex, alphaTest: .4, vertexColors: true, roughness: .8, envMapIntensity: .35 });
  [c.leaves, c.extraLeaves].filter(Boolean).forEach(m => { m.geometry = geo; m.material = mat; });
  // --- bark
  const loader = new THREE.TextureLoader(), done = [];
  ['', '_n'].forEach((suffix, i) => {
    if (i && mobile) return;
    done.push(new Promise(ok => loader.load(`assets/tex/bark${suffix ? suffix : mobile ? '_s' : ''}.jpg`, t => {
      t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(2, 1.2);
      if (!i) t.colorSpace = THREE.SRGBColorSpace;
      const m = c.trunks.material; if (i) m.normalMap = t; else { m.map = t; m.color.setHex(0xffffff); } m.needsUpdate = true; ok();
    }, undefined, () => ok())));
  });
  return Promise.all(done).then(() => c.touch(true));
}

/* ---------- the town Christmas tree: a real-looking fir ----------
   Replaces the stacked cones with a trunk, a dark inner core and about two
   hundred drooping branch sprays (see-through needle cards, crossed in pairs
   so each branch has some depth), hung with shiny baubles. The star becomes a
   proper five-pointed one, and the presents get ribbons and bows. */
function christmasTree(c){
  const T = c.xmasTree; if (!T) return;
  const R = rng(1225), { cx, cz } = T, mobile = c.mobile && !c.force;
  const RAD = y => 52 * (1 - y / 160) + 7;              // matches where the tree's bulbs already hang
  /* needle spray picture: a twig running left to right, side shoots, short needles */
  const W = mobile ? 256 : 512, cv = document.createElement('canvas'); cv.width = W; cv.height = W / 2;
  const g = cv.getContext('2d'); g.scale(W / 512, W / 512); g.lineCap = 'round';
  const GREENS = ['#173f22', '#1c4a28', '#21552d', '#2a6235', '#2f6c3a'];
  const twig = (x0, y0, ang, len, w, depth) => {
    const x1 = x0 + Math.cos(ang) * len, y1 = y0 + Math.sin(ang) * len;
    g.strokeStyle = '#4a3423'; g.lineWidth = w; g.beginPath(); g.moveTo(x0, y0); g.lineTo(x1, y1); g.stroke();
    const n = len / 2.2;
    for (let i = 0; i < n; i++){
      const t = i / n, x = x0 + (x1 - x0) * t, y = y0 + (y1 - y0) * t, nl = (depth ? 9 : 13) * (1 - t * .45);
      for (const side of [-1, 1]){
        const a = ang + side * (.75 + R() * .35);
        g.strokeStyle = t > .82 ? '#3f8048' : GREENS[(R() * 5) | 0];   // lighter new growth at the tips
        g.lineWidth = 1.7; g.beginPath(); g.moveTo(x, y); g.lineTo(x + Math.cos(a) * nl, y + Math.sin(a) * nl); g.stroke();
      }
    }
    if (depth < 2) for (let i = 1; i < 6; i++){
      const t = i / 6.5;
      for (const side of [-1, 1]) twig(x0 + (x1 - x0) * t, y0 + (y1 - y0) * t, ang + side * (.55 + R() * .25), len * (.42 - t * .25), w * .55, depth + 1);
    }
  };
  twig(4, 128, 0, 500, 4.5, 0);
  const tex = new THREE.CanvasTexture(cv); tex.colorSpace = THREE.SRGBColorSpace; tex.anisotropy = 4;
  /* branches: tiers of crossed card pairs, drooping a little, normals pointing outwards */
  const pos = [], nor = [], uv = [], col = [], v = new THREE.Vector3(), q = new THREE.Quaternion();
  const TIERS = mobile ? 15 : 22;
  for (let ti = 0; ti < TIERS; ti++){
    const y = 16 + ti * (146 / (TIERS - 1)), rad = RAD(y), n = Math.max(5, Math.round(rad * (mobile ? .3 : .42))), off = R() * 6.283;
    for (let b = 0; b < n; b++){
      const a = off + b / n * 6.283 + (R() - .5) * .25, L = rad * (1.02 + R() * .12) - 1, Wd = Math.max(5, L * .42), droop = .22 + R() * .18 + y / 160 * -.12;
      const dir = new THREE.Vector3(Math.cos(a), 0, Math.sin(a)), nOut = new THREE.Vector3(Math.cos(a), .55, Math.sin(a)).normalize();
      const shade = .62 + .45 * (ti / TIERS) + (R() - .5) * .08;
      for (const roll of [0, Math.PI / 2]){
        // card in its own frame: x along the branch (0..L), z across (±Wd/2); then roll, droop, turn
        const P = [[0, -Wd / 2], [L, -Wd / 2], [L, Wd / 2], [0, Wd / 2]].map(([x, z]) => v.set(x, 0, z).applyEuler(new THREE.Euler(roll, 0, 0)).applyAxisAngle(new THREE.Vector3(0, 0, 1), -droop).applyAxisAngle(new THREE.Vector3(0, 1, 0), -a).add(new THREE.Vector3(cx + dir.x * 2.5, y, cz + dir.z * 2.5)).toArray());
        const U = [[0, 0], [1, 0], [1, 1], [0, 1]];
        for (const order of [[0, 1, 2, 0, 2, 3], [0, 2, 1, 0, 3, 2]]) for (const j of order){ pos.push(...P[j]); nor.push(nOut.x, nOut.y, nOut.z); uv.push(...U[j]); col.push(shade, shade, shade); }
      }
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); geo.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); geo.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  const needles = new THREE.MeshStandardMaterial({ map: tex, alphaTest: .35, vertexColors: true, roughness: .85, envMapIntensity: .3 });
  const branches = new THREE.Mesh(geo, needles); branches.castShadow = branches.receiveShadow = true;
  const group = new THREE.Group(); group.add(branches);
  // dark inner core (so you don't see through to the other side) and the trunk
  const core = new THREE.Mesh(new THREE.ConeGeometry(RAD(14) * .55, 150, 14, 1, true), new THREE.MeshStandardMaterial({ color: 0x0d2414, roughness: 1, side: THREE.DoubleSide }));
  core.position.set(cx, 14 + 75, cz); group.add(core);
  const trunk = new THREE.Mesh(new THREE.CylinderGeometry(2.2, 5.5, 160, 10), c.trunks.material); trunk.position.set(cx, 80, cz); trunk.castShadow = true; group.add(trunk);
  /* baubles, hanging just under the branch ends */
  const N = mobile ? 40 : 70, baub = new THREE.InstancedMesh(new THREE.SphereGeometry(2.6, 14, 10), c.reflect(new THREE.MeshStandardMaterial({ color: 0xffffff, metalness: .85, roughness: .18 })), N);
  const BC = [0xc8102e, 0xd4a017, 0xc0c4c8, 0x1f4fa8, 0x9e1b32, 0xe5b93c].map(h => new THREE.Color(h)), o = new THREE.Object3D();
  for (let i = 0; i < N; i++){
    const y = 22 + R() * 125, a = R() * 6.283, r = RAD(y) * (.78 + R() * .14);
    o.position.set(cx + Math.cos(a) * r, y - 3, cz + Math.sin(a) * r); o.scale.setScalar(.7 + R() * .6); o.updateMatrix(); baub.setMatrixAt(i, o.matrix); baub.setColorAt(i, BC[i % BC.length]);
  }
  baub.castShadow = true; group.add(baub);
  /* five-pointed star, slowly turning */
  const sh = new THREE.Shape();
  for (let i = 0; i < 10; i++){ const r = i % 2 ? 4.2 : 10.5, a = i / 10 * 6.283 + Math.PI / 2; sh[i ? 'lineTo' : 'moveTo'](Math.cos(a) * r, Math.sin(a) * r); }
  const sg = new THREE.ExtrudeGeometry(sh, { depth: 2.4, bevelEnabled: true, bevelThickness: 1, bevelSize: .8, bevelSegments: 1 }); sg.center();
  const star = new THREE.Mesh(sg, new THREE.MeshStandardMaterial({ color: 0xffd65a, emissive: 0xffb000, emissiveIntensity: .9, metalness: .4, roughness: .3 }));
  star.position.set(cx, 166, cz); group.add(star);
  if (!c.M.reduceMotion) c.HOOKS.update.push(dt => { star.rotation.y += dt * .6; });
  /* presents: ribbon both ways round, and a bow */
  const RIB = [0xf4e3b0, 0xffffff, 0xc8102e, 0xf4e3b0];
  T.presents.forEach((p, i) => {
    const k = solid(RIB[i % RIB.length]), x = p.position.x, z = p.position.z;
    [[18.6, 16.6, 3.2], [3.2, 16.6, 18.6]].forEach(([w, h, d]) => { const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), k); m.position.set(x, 8, z); group.add(m); });
    [-1, 1].forEach(s => { const t = new THREE.Mesh(new THREE.TorusGeometry(2.8, .9, 6, 12), k); t.position.set(x + s * 2.6, 18, z); t.rotation.set(0, Math.PI / 2, s * .5); group.add(t); });
  });
  function solid(h){ return new THREE.MeshStandardMaterial({ color: h, roughness: .55 }); }
  T.cones.forEach(m => { m.visible = false; }); T.star.visible = false;
  c.xmas.add(group);
  c.touch(true);
}

/* ---------- daylight from a real sky ----------
   A photographed sky (Poly Haven "kloofendal_48d_partly_cloudy", CC0; 512x256,
   stored as an RGBE PNG, ~300 KB) does two jobs:
   - its overall light becomes the town's fill light (a light probe), so walls
     facing open sky are cooler and brighter, walls facing the ground warmer and
     darker, the way they are outdoors; the flat sky/ground fill is turned down;
   - shiny things (glass, car paint, water) reflect it instead of a plain gradient.
   Plus a light haze, so the far edge of town fades into the sky. */
async function lighting(c){
  const { scene, renderer, hemi } = c;
  const img = await new Promise((ok, no) => { const i = new Image(); i.onload = () => ok(i); i.onerror = no; i.src = 'assets/sky/sky_rgbe.png'; });
  const Wd = img.width, Ht = img.height, cv = document.createElement('canvas'); cv.width = Wd; cv.height = Ht;
  const g = cv.getContext('2d', { willReadFrequently: true }); g.drawImage(img, 0, 0);
  const px = g.getImageData(0, 0, Wd, Ht).data, rgb = new Float32Array(Wd * Ht * 3);
  for (let i = 0, j = 0; i < px.length; i += 4, j += 3){ const f = Math.pow(2, px[i + 3] - 136); rgb[j] = px[i] * f; rgb[j + 1] = px[i + 1] * f; rgb[j + 2] = px[i + 2] * f; }
  // reflections: half-float equirect -> prefiltered environment
  const half = new Uint16Array(Wd * Ht * 4);
  for (let p = 0; p < Wd * Ht; p++){ const r = (Ht - 1 - Math.floor(p / Wd)) * Wd + p % Wd;   // flip rows: texture rows run bottom-up
    half[r * 4] = THREE.DataUtils.toHalfFloat(rgb[p * 3]); half[r * 4 + 1] = THREE.DataUtils.toHalfFloat(rgb[p * 3 + 1]); half[r * 4 + 2] = THREE.DataUtils.toHalfFloat(rgb[p * 3 + 2]); half[r * 4 + 3] = 15360; }
  const eq = new THREE.DataTexture(half, Wd, Ht, THREE.RGBAFormat, THREE.HalfFloatType);
  eq.mapping = THREE.EquirectangularReflectionMapping; eq.colorSpace = THREE.LinearSRGBColorSpace; eq.magFilter = eq.minFilter = THREE.LinearFilter; eq.needsUpdate = true;
  const pmrem = new THREE.PMREMGenerator(renderer), env = pmrem.fromEquirectangular(eq).texture; pmrem.dispose(); eq.dispose();
  const seen = new Set();
  scene.traverse(o => { const ms = o.material ? (Array.isArray(o.material) ? o.material : [o.material]) : []; ms.forEach(m => { if (m.envMap === c.ENV && !seen.has(m)){ seen.add(m); m.envMap = env; } }); });
  // fill light: project the sky onto 9 spherical-harmonic terms
  const sh = new THREE.SphericalHarmonics3(), basis = new Array(9).fill(0), dir = new THREE.Vector3(), col = new THREE.Color(); let wsum = 0;
  for (let y = 0; y < Ht; y += 2) for (let x = 0; x < Wd; x += 2){
    const lat = (.5 - (y + .5) / Ht) * Math.PI, phi = ((x + .5) / Wd - .5) * 2 * Math.PI, w = Math.cos(lat);
    dir.set(Math.cos(lat) * Math.cos(phi), Math.sin(lat), Math.cos(lat) * Math.sin(phi));
    THREE.SphericalHarmonics3.getBasisAt(dir, basis);
    const j = (y * Wd + x) * 3; col.setRGB(Math.min(rgb[j], 8), Math.min(rgb[j + 1], 8), Math.min(rgb[j + 2], 8));
    for (let k = 0; k < 9; k++){ sh.coefficients[k].x += col.r * basis[k] * w; sh.coefficients[k].y += col.g * basis[k] * w; sh.coefficients[k].z += col.b * basis[k] * w; }
    wsum += w;
  }
  sh.scale(4 * Math.PI / wsum);
  const probe = new THREE.LightProbe(sh, 0); scene.add(probe);
  const K = 1.35;
  const daylight = (lit, day) => { day = Math.max(0, day); probe.intensity = K * Math.pow(day, 1.5); hemi.intensity *= 1 - .72 * day; };
  daylight(c.lit(), c.day()); c.HOOKS.night.push(daylight);
  // haze
  const haze = () => { if (scene.fog){ scene.fog.near = 1250; scene.fog.far = 5400; } };
  haze(); c.HOOKS.snow.push(haze);
  c.touch();
}

/* ---------- post-processing: soft contact shadows by day, glow at night ----------
   Ambient occlusion (GTAO) darkens creases and corners: where walls meet the
   ground, under eaves, between buildings. It is the single biggest step towards
   a photographic look, but it costs an extra pass over the scene, so it runs at
   half resolution, on computers only, and switches itself off if the frame rate
   drops below ~30 fps. The night glow (bloom) works as before and is the second
   thing dropped on a slow device. */
async function post(c){
  const { renderer, scene, camera, HOOKS } = c;
  const { EffectComposer, RenderPass, UnrealBloomPass, OutputPass, GTAOPass } = await import('three/addons/postprocessing/post.min.js');
  const size = renderer.getDrawingBufferSize(new THREE.Vector2());
  const rt = new THREE.WebGLRenderTarget(size.x, size.y, { type: THREE.HalfFloatType, samples: 4 });
  const composer = new EffectComposer(renderer, rt);
  composer.addPass(new RenderPass(scene, camera));
  let ao = null;
  if (!c.mobile || c.force){
    ao = new GTAOPass(scene, camera, size.x >> 1, size.y >> 1, undefined,
      { radius: 30, distanceExponent: 1, thickness: 16, scale: 2.2, samples: 12, distanceFallOff: 1, screenSpaceRadius: false },
      { lumaPhi: 10, depthPhi: 2, normalPhi: 3, radius: 6, rings: 2, samples: 12 });
    ao.blendIntensity = 1;
    const setSize = ao.setSize.bind(ao); ao.setSize = (w, h) => setSize(w >> 1, h >> 1);   // half resolution
    // leaf cards, sprites and see-through decals would cast square smudges: leave them out of the AO pass
    const base = ao._overrideVisibility.bind(ao);
    ao._overrideVisibility = () => { base(); scene.traverse(o => { if (o.visible && (o.isSprite || (o.material && (o.material.alphaTest > 0 || o.material.transparent)))){ o.visible = false; ao._visibilityCache.push(o); } }); };
    composer.addPass(ao);
    if (window.Portfolio3D) window.Portfolio3D.ao = ao;      // handy for checking it from the console
  }
  const bloom = new UnrealBloomPass(new THREE.Vector2(size.x, size.y), .4, .45, 1.02);
  composer.addPass(bloom); composer.addPass(new OutputPass());
  const bright = on => {                          // lights go brighter than white so the glow has something to pick up
    c.xmasBulbs.forEach(m => m.material.color.setScalar(on ? 2.6 : 1));
    c.lampHeads.material.color.setHex(0xffe6a8).multiplyScalar(on ? 1.8 : 1);
  };
  HOOKS.resize = () => { renderer.getDrawingBufferSize(size); composer.setSize(size.x, size.y); };
  let glowOn = true, wasGlow = false, frames = 0, total = 0;
  HOOKS.render = dt => {
    const lit = c.lit(), g = glowOn && lit > .05;
    if (g !== wasGlow){ wasGlow = g; bright(g); }
    bloom.enabled = g; bloom.strength = .42 * lit;
    if (!g && !(ao && ao.enabled)) return renderer.render(scene, camera);
    composer.render(dt);
    if (c.force || !(dt > 0 && dt < .5)) return;
    total += dt; frames++;
    if (frames < 50) return;
    const slow = total / frames > .034; frames = 0; total = 0;
    if (!slow) return;
    if (ao && ao.enabled) ao.enabled = false;            // first drop the contact shadows...
    else if (glowOn && g){ glowOn = false; bright(false); wasGlow = false; }   // ...then the glow
    c.touch();
  };
  c.touch();
}
