/*
 * Cars and pedestrians for the 3D town (used by three3d.js).
 *
 * Cars drive in the right-hand lane and choose their next turn a block ahead
 * (never a U-turn). Each keeps a gap of about 1.5 m behind the car in front,
 * measured bumper to bumper with each car's real length. Crossings are
 * reserved: a car only enters one when it is free AND there is room on the
 * road it is turning into for its whole length, so no car ever stops inside a
 * crossing and nothing can lock up; it hands the crossing back once its rear
 * bumper is out. Cars also stop for the cyclist, including when he is about
 * to cross in front of them.
 * People walk loops on the sidewalk around each block.
 *
 * All positions here are in map units (the same x/y as app.js); X() and Z()
 * convert to 3D world coordinates.
 */
import * as THREE from 'three';
import { createCarKit, createWheels } from './cars3d.js';

export function createTraffic(scene, M, { X, Z, mobile, reflect }){
  const { XS, YS } = M;
  const LANE = 14;          // lane centre, right of the road's centre line
  const WALK = 34;          // sidewalk centre, from the road's centre line
  const rand = (a, b) => a + Math.random() * (b - a);
  const pick = arr => arr[Math.floor(Math.random() * arr.length)];

  /* ---------- road graph ---------- */
  const nodes = [];
  YS.forEach((y, j) => XS.forEach((x, i) => nodes.push({ i, j, x, y, owner: null })));
  const at = (i, j) => nodes[j * XS.length + i];
  const neighbours = n => [[1, 0], [-1, 0], [0, 1], [0, -1]]
    .map(([a, b]) => [n.i + a, n.j + b])
    .filter(([i, j]) => i >= 0 && i < XS.length && j >= 0 && j < YS.length)
    .map(([i, j]) => at(i, j));
  const edges = [];
  nodes.forEach(a => neighbours(a).forEach(b => edges.push([a, b])));

  /* ---------- cars ---------- */
  const CAR_COLOURS = [0xeeeeea, 0x15171a, 0xb9bdc0, 0x5d6166, 0x1e3350, 0x7d1620, 0xe9e7e1, 0x2c2f33, 0x8a9096, 0x34506a, 0x9c1c22, 0x3d5243];   // real-world mix: mostly white, black, silver and grey
  const kit = createCarKit(reflect);
  const headMat = new THREE.MeshBasicMaterial({ color: 0xfff6d5 }), tailMat = new THREE.MeshBasicMaterial({ color: 0xd62828 });
  const blobTex = (() => { const c = document.createElement('canvas'); c.width = 64; c.height = 32; const g = c.getContext('2d');
    g.filter = 'blur(4px)'; g.fillStyle = '#000'; g.beginPath(); g.roundRect(8, 7, 48, 18, 8); g.fill(); return new THREE.CanvasTexture(c); })();
  const blobGeo = new THREE.PlaneGeometry(34, 19), blobMat = new THREE.MeshBasicMaterial({ map: blobTex, color: 0x000000, transparent: true, opacity: .45, depthWrite: false });
  const beamTex = (() => { const c = document.createElement('canvas'); c.width = 64; c.height = 64; const g = c.getContext('2d');
    const r = g.createRadialGradient(8, 32, 0, 8, 32, 60); r.addColorStop(0, 'rgba(255,245,210,.95)'); r.addColorStop(1, 'rgba(255,240,200,0)');
    g.fillStyle = r; g.beginPath(); g.moveTo(0, 26); g.lineTo(64, 4); g.lineTo(64, 60); g.lineTo(0, 38); g.fill(); const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t; })();
  const beamMat = new THREE.MeshBasicMaterial({ map: beamTex, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, opacity: 0 });
  const beamGeo = new THREE.PlaneGeometry(56, 34); beamGeo.rotateX(-Math.PI / 2); beamGeo.translate(13 + 28, .9, 0);
  const cars = [];
  const N_CARS = mobile ? 10 : 16;
  const used = new Set();
  for (let k = 0; k < N_CARS; k++){
    let e, tries = 0;
    do { e = pick(edges); tries++; } while (used.has(e) && tries < 50);
    used.add(e);
    const g = new THREE.Group();
    const model = kit.build(kit.TYPES[k % kit.TYPES.length], CAR_COLOURS[k % CAR_COLOURS.length], headMat, tailMat);
    // the group sits on the road surface (y 3.2) and the model's wheels touch its y 0, so no offset
    g.add(model);
    // Shadows are rendered once for the static town, so moving things carry a soft blob instead.
    const beam = new THREE.Mesh(beamGeo, beamMat); beam.visible = false; g.add(beam); g.userData.beam = beam;
    const blob = new THREE.Mesh(blobGeo, blobMat); blob.rotation.x = -Math.PI / 2; blob.position.set(2, .5, 2); g.add(blob);
    scene.add(g);
    const [a, b] = e;
    const type = kit.TYPES[k % kit.TYPES.length], geo = kit.GEO[type], len = Math.hypot(b.x - a.x, b.y - a.y);
    const car = { from: a, to: b, next: null, len, t: rand(70, len - 110), speed: 0, max: rand(70, 100), wait: 0, g, x: 0, y: 0, dx: 0, dy: 0, yaw: null,
      front: geo.front, rear: -geo.back, hw: geo.half };   // size in map units, from the car's centre
    car.next = pickNext(car.from, car.to);
    place(car); car.g.position.set(X(car.x), 3.2, Z(car.y));
    cars.push(car);
  }
  // tyres + rims for every car, in two instanced meshes
  const wheelSet = createWheels(scene, kit, cars.map(c => c.g));
  const syncWheels = wheelSet.sync;
  function place(c){
    c.dx = (c.to.x - c.from.x) / c.len; c.dy = (c.to.y - c.from.y) / c.len;
    // right of travel on screen (y points down): (-dy, dx)
    c.x = c.from.x + c.dx * c.t - c.dy * LANE;
    c.y = c.from.y + c.dy * c.t + c.dx * LANE;
  }
  // where to go after reaching `to` (coming from `from`): never back, straight a bit more often
  function pickNext(from, to, avoid){
    let options = neighbours(to).filter(n => n !== from && n !== avoid);
    if (!options.length) options = neighbours(to).filter(n => n !== from);
    const dx = to.x - from.x, dy = to.y - from.y;
    const straight = options.find(n => (n.x - to.x) * dx + (n.y - to.y) * dy > 0);
    return straight && Math.random() < .45 ? straight : pick(options);
  }
  function nextEdge(c){
    c.from = c.to; c.to = c.next;
    c.len = Math.hypot(c.to.x - c.from.x, c.to.y - c.from.y);
    c.next = pickNext(c.from, c.to);
  }

  const GAP = 9, SOFT = 40;                 // stop ~1.5 m short; ease off over ~7 m before that
  const BOX = 30;                           // a crossing reaches this far from its centre
  const ease = gap => Math.max(0, Math.min(1, (gap - GAP) / SOFT));
  const key = (a, b) => a.i + ',' + a.j + '>' + b.i + ',' + b.j;

  function updateCars(dt, rider){
    // cars on each road, front-most first
    const lanes = new Map();
    for (const c of cars){ const k = key(c.from, c.to); if (!lanes.has(k)) lanes.set(k, []); lanes.get(k).push(c); }
    lanes.forEach(l => l.sort((p, q) => q.t - p.t));
    const lastOn = (a, b) => { const l = lanes.get(key(a, b)); return l && l.length ? l[l.length - 1] : null; };
    // the bike, where it is drawn (weave included), plus where it will be over the next second
    let bike = null;
    if (rider){
      const a = (rider.ang || 0) * Math.PI / 180, hx = Math.cos(a), hy = Math.sin(a);
      bike = [[rider.x, rider.y], [rider.x + hx * 7, rider.y + hy * 7], [rider.x - hx * 7, rider.y - hy * 7]];
      if (rider.riding) for (let d = 12; d <= 60; d += 6) bike.push([rider.x + hx * d, rider.y + hy * d]);
    }
    // crossings the bike is at or about to ride through: no car starts across those
    const bikeAt = new Set(rider && rider.riding ? nodes.filter(n => Math.hypot(n.x - rider.x, n.y - rider.y) < 120) : []);
    for (const c of cars){
      let v = c.max; c.why = '';
      const lane = lanes.get(key(c.from, c.to)), idx = lane.indexOf(c), toGo = c.len - c.t;
      const slow = (gap, why) => { const w = ease(gap) * c.max; if (w < v){ v = w; c.why = why; } };
      if (idx > 0){
        const o = lane[idx - 1];                                   // the car in front on this road
        slow((o.t - o.rear) - (c.t + c.front), 'car');
      } else if (c.to.owner !== c){
        // front of the queue: take the crossing if it's free and there's room for us beyond it
        const last = lastOn(c.to, c.next), room = last ? last.t - last.rear : Infinity;
        const fits = room > BOX + c.front + c.rear + GAP + 4;
        if (toGo < 80 && !c.to.owner && fits && !bikeAt.has(c.to)){ c.to.owner = c; c.wait = 0; }
        else {
          slow((c.len - BOX) - (c.t + c.front), 'crossing');       // wait at the line
          if (toGo < BOX + c.front + GAP + 6){
            c.wait += dt;
            if (c.wait > 5 && !fits){ c.next = pickNext(c.from, c.to, c.next); c.wait = 3; }   // that road is full: try another way
          }
        }
      }
      if (c.to.owner === c && idx === 0){
        const last = lastOn(c.to, c.next);                          // the car we'll follow once round the corner
        if (last) slow(toGo + (last.t - last.rear) - c.front, 'car');
      }
      if (c.from.owner === c && c.t - c.rear > BOX) c.from.owner = null;   // rear bumper is out of the crossing
      if (bike){
        // the bike, in any direction: a strip as wide as the car ahead of its bumper
        // a car already out in a crossing clears it rather than stopping in the bike's way, so it only reacts to the bike itself
        const committed = c.to.owner === c && c.t + c.front > c.len - BOX;
        let gap = Infinity;
        for (const [px, py] of (committed ? bike.slice(0, 3) : bike)){
          const rx = px - c.x, ry = py - c.y, along = rx * c.dx + ry * c.dy, lat = -rx * c.dy + ry * c.dx;
          if (along > 0 && along < 110 && Math.abs(lat) < c.hw + 3) gap = Math.min(gap, along - c.front);
        }
        if (gap < Infinity) slow(gap - 2, 'bike');
      }
      // accelerate gently, brake hard
      c.speed += Math.max(-320 * dt, Math.min(110 * dt, v - c.speed));
      c.t += c.speed * dt;
      if (c.t >= c.len){
        if (c.to.owner !== c) c.t = c.len - .01;                     // never enter a crossing without it
        else { c.t -= c.len; c.wait = 0; nextEdge(c); }
      }
      place(c);
      // smooth the mesh toward the lane position so turns become curves
      const k = 1 - Math.exp(-dt * 9);
      c.g.position.x += (X(c.x) - c.g.position.x) * k;
      c.g.position.z += (Z(c.y) - c.g.position.z) * k;
      const yaw = -Math.atan2(c.dy, c.dx);
      if (c.yaw === null) c.yaw = yaw;
      let d = yaw - c.yaw; d = Math.atan2(Math.sin(d), Math.cos(d));
      c.yaw += d * (1 - Math.exp(-dt * 7));
      c.g.rotation.y = c.yaw;
    }
    // release crossings whose owner has wandered off (e.g. after a long wait)
    for (const n of nodes) if (n.owner && n.owner.from !== n && n.owner.to !== n) n.owner = null;   // safety net
  }

  /* ---------- pedestrians ---------- */
  const N_PEOPLE = mobile ? 26 : 44;
  const SHIRTS = [0xe76f51, 0x2a9d8f, 0xe9c46a, 0x457b9d, 0x9b5de5, 0x06d6a0, 0xf1faee, 0x264653, 0xb5179e, 0xff8fab].map(c => new THREE.Color(c));
  const SKIN = [0x8d5a3b, 0xc68642, 0xf1c27d, 0xe0ac69, 0x5c3a21, 0xffdbac].map(c => new THREE.Color(c));
  const bodies = new THREE.InstancedMesh(new THREE.CapsuleGeometry(2.5, 5.5, 3, 8), new THREE.MeshStandardMaterial({ roughness: .9 }), N_PEOPLE);
  const heads = new THREE.InstancedMesh(new THREE.SphereGeometry(2.4, 10, 8), new THREE.MeshStandardMaterial({ roughness: .8 }), N_PEOPLE);
  scene.add(bodies, heads);
  const people = [];
  for (let k = 0; k < N_PEOPLE; k++){
    const i = Math.floor(Math.random() * (XS.length - 1)), j = Math.floor(Math.random() * (YS.length - 1));
    const r = { x0: XS[i] + WALK, x1: XS[i + 1] - WALK, y0: YS[j] + WALK, y1: YS[j + 1] - WALK };
    const per = 2 * ((r.x1 - r.x0) + (r.y1 - r.y0));
    people.push({ r, per, s: Math.random() * per, v: rand(11, 19) * (Math.random() < .5 ? 1 : -1), ph: Math.random() * 6.28, side: rand(-3, 3) });
    bodies.setColorAt(k, SHIRTS[k % SHIRTS.length]); heads.setColorAt(k, SKIN[(k * 7) % SKIN.length]);
  }
  const o = new THREE.Object3D();
  function walkPoint(p){
    const { r } = p, w = r.x1 - r.x0, h = r.y1 - r.y0;
    let d = ((p.s % p.per) + p.per) % p.per, x, y, hx, hy;
    if (d < w){ x = r.x0 + d; y = r.y0; hx = 1; hy = 0; }
    else if ((d -= w) < h){ x = r.x1; y = r.y0 + d; hx = 0; hy = 1; }
    else if ((d -= h) < w){ x = r.x1 - d; y = r.y1; hx = -1; hy = 0; }
    else { d -= w; x = r.x0; y = r.y1 - d; hx = 0; hy = -1; }
    if (p.v < 0){ hx = -hx; hy = -hy; }
    return { x: x - hy * p.side, y: y + hx * p.side, hx, hy };
  }
  function updatePeople(dt){
    people.forEach((p, k) => {
      p.s += p.v * dt; p.ph += Math.abs(p.v) * dt * .55;
      const q = walkPoint(p), bob = Math.abs(Math.sin(p.ph)) * 1.1;
      o.rotation.set(0, -Math.atan2(q.hy, q.hx), Math.sin(p.ph) * .08);
      o.position.set(X(q.x), 9 + bob, Z(q.y)); o.updateMatrix(); bodies.setMatrixAt(k, o.matrix);
      o.position.set(X(q.x), 16.4 + bob, Z(q.y)); o.updateMatrix(); heads.setMatrixAt(k, o.matrix);
    });
    bodies.instanceMatrix.needsUpdate = heads.instanceMatrix.needsUpdate = true;
  }

  /* ---------- the cyclist weaving around cars ---------- */
  // Returns how far (map units) the rider should swing left of his lane right
  // now: out around any car ahead of him in his lane, back in once it's clear.
  function weaveFor(r){
    if (!r.riding) return 0;
    const a = r.ang * Math.PI / 180, hx = Math.cos(a), hy = Math.sin(a);
    let need = 0, leftBusy = false;
    for (const c of cars){
      const rx = c.x - r.x, ry = c.y - r.y, along = rx * hx + ry * hy, lat = -rx * hy + ry * hx;
      if (along > -22 && along < 110 && Math.abs(lat) < 12) need = Math.max(need, 19);
      if (along > -40 && along < 110 && lat < -6 && lat > -34) leftBusy = true;   // something in the lane he'd swing into
    }
    return leftBusy ? 0 : need;                     // if he can't swing out, the cars wait for him instead
  }

  return {
    setNight(lit){ beamMat.opacity = .7 * lit; cars.forEach(c => { c.g.userData.beam.visible = lit > .01; }); },
    update(dt, rider){ if (!dt) return; updateCars(Math.min(dt, .05), rider); syncWheels(); updatePeople(Math.min(dt, .05)); },
    weaveFor,
    cars, people,
  };
}
