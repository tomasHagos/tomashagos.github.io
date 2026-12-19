/*
 * Sound for the map: town ambience that follows what's on screen, and a few
 * small sounds for what the rider does. Everything is synthesised in the
 * browser with the Web Audio API, so there is nothing to download.
 *
 * Off by default. The speaker button next to "Overview" turns it on, and the
 * choice is remembered (localStorage). Browsers only allow sound after a tap,
 * so if it was left on last time it starts with the first tap or key press.
 *
 * Ambience (re-checked every quarter second):
 *   breeze      always there, quiet; stronger in snow and storms
 *   rain        rain and thunderstorms, with the odd roll of thunder
 *   traffic     a low far-off hum
 *   birds       daytime, not in rain: songbird chirps in the warm months,
 *               chickadee "fee-bee" calls in winter
 *   crickets    warm-month nights
 *   owl         the odd hoot on winter nights
 *   sleigh bells now and then during the Christmas theme
 * Rider:
 *   bike bell when a ride starts, freewheel ticks and tyre hum while riding,
 *   a soft two-note chime on arrival
 * Intro (if sound is already running): plane drone, the rush of the fall,
 * the canopy opening, the landing.
 *
 * Inputs: window.PortfolioMap.rider() for the ride, PortfolioEffects for
 * weather and holiday, PortfolioSun.daylight() for day/night, and
 * 'portfolio:intro' events from intro3d.js.
 */
(() => {
  const KEY = 'portfolio-sound';
  let on = false; try { on = localStorage.getItem(KEY) === 'on'; } catch (e) {}
  let ctx = null, out = null, L = null;            // audio context, master gain, layers
  const rnd = (a, b) => a + Math.random() * (b - a);
  const played = {};                                 // how many of each sound so far (handy for checking from the console)
  const count = k => { played[k] = (played[k] || 0) + 1; };
  window.PortfolioSound = { get on(){ return on; }, get state(){ return ctx ? ctx.state : 'none'; }, played };
  const month = new Date().getMonth();               // 0 = January
  const warm = month >= 4 && month <= 8;             // May-September: crickets, songbirds

  /* ---------------- button ---------------- */
  const btn = document.createElement('button');
  btn.type = 'button'; btn.className = 'btn sound-btn'; btn.id = 'soundBtn';
  const ICON_ON = '<svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><path d="M4 9h4l5-4v14l-5-4H4z" fill="currentColor"/><path d="M16 8.5a5 5 0 0 1 0 7M18.5 6a8.5 8.5 0 0 1 0 12" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>';
  const ICON_OFF = '<svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><path d="M4 9h4l5-4v14l-5-4H4z" fill="currentColor"/><path d="M16.5 9.5l5 5M21.5 9.5l-5 5" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>';
  function paint(){
    btn.innerHTML = on ? ICON_ON : ICON_OFF;
    btn.setAttribute('aria-pressed', on ? 'true' : 'false');
    btn.setAttribute('aria-label', on ? 'Sound on. Turn sound off' : 'Sound off. Turn sound on');
    btn.title = on ? 'Sound on' : 'Sound off';
  }
  paint();
  function place(){
    const ov = document.getElementById('overviewBtn');
    if (ov && ov.parentNode) ov.parentNode.insertBefore(btn, ov);
    else (document.querySelector('.controls') || document.body).appendChild(btn);
  }
  if (document.readyState === 'complete') place(); else addEventListener('load', place);
  btn.addEventListener('click', e => {
    e.stopPropagation();
    on = !on; paint();
    try { localStorage.setItem(KEY, on ? 'on' : 'off'); } catch (err) {}
    if (on){ start(); if (ctx) setTimeout(bell, 120); }   // a ding to say it's working
    else if (ctx){ out.gain.setTargetAtTime(0, ctx.currentTime, .15); setTimeout(() => { if (!on && ctx) ctx.suspend(); }, 600); }
  });
  // left on last time: start on the first tap or key press (browsers require one)
  const firstGesture = () => { if (on) start(); removeEventListener('pointerdown', firstGesture, true); removeEventListener('keydown', firstGesture, true); };
  addEventListener('pointerdown', firstGesture, true); addEventListener('keydown', firstGesture, true);
  document.addEventListener('visibilitychange', () => {
    if (!ctx) return;
    if (document.hidden) ctx.suspend(); else if (on) ctx.resume();
  });

  /* ---------------- engine ---------------- */
  let noiseBuf = null;
  function start(){
    if (!ctx){
      const AC = window.AudioContext || window.webkitAudioContext; if (!AC) return;
      ctx = new AC();
      const comp = ctx.createDynamicsCompressor(); comp.threshold.value = -18; comp.ratio.value = 4; comp.connect(ctx.destination);
      out = ctx.createGain(); out.gain.value = 0; out.connect(comp);
      noiseBuf = ctx.createBuffer(1, ctx.sampleRate * 3, ctx.sampleRate);
      const d = noiseBuf.getChannelData(0); for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
      L = buildLayers();
      setInterval(director, 250);
    }
    ctx.resume();
    out.gain.setTargetAtTime(.9, ctx.currentTime, .4);
  }
  const now = () => ctx.currentTime;
  function noise(){ const s = ctx.createBufferSource(); s.buffer = noiseBuf; s.loop = true; s.loopStart = rnd(0, 2); return s; }
  function filt(type, f, q = .7){ const b = ctx.createBiquadFilter(); b.type = type; b.frequency.value = f; b.Q.value = q; return b; }
  function gain(v = 0){ const g = ctx.createGain(); g.gain.value = v; return g; }
  function pan(p){ if (!ctx.createStereoPanner){ return gain(1); } const s = ctx.createStereoPanner(); s.pan.value = p; return s; }
  const chain = (...n) => { for (let i = 0; i < n.length - 1; i++) n[i].connect(n[i + 1]); return n[n.length - 1]; };
  const set = (param, v, tc = .8) => param.setTargetAtTime(v, now(), tc);

  // steady layers: looped noise through filters into a gain we fade up and down
  function buildLayers(){
    const bed = (filters, level = 0) => { const src = noise(), g = gain(level); chain(src, ...filters, g, out); src.start(); return { g, f: filters }; };
    return {
      breeze: bed([filt('bandpass', 420, .5)]),
      gust: bed([filt('bandpass', 900, 1.2)]),
      rain: bed([filt('highpass', 1100), filt('lowpass', 7500)]),
      rainLow: bed([filt('lowpass', 500)]),
      traffic: bed([filt('lowpass', 180), filt('lowpass', 260)]),
      tyres: bed([filt('bandpass', 700, .9)]),
    };
  }

  /* ---------------- one-shot sounds ---------------- */
  // struck metal: a few inharmonic partials with their own decays
  function strike(base, partials, dur, level, p = 0, t = now()){
    const g = gain(0), pn = pan(p); chain(g, pn, out);
    g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(level, t + .004); g.gain.exponentialRampToValueAtTime(.0001, t + dur);
    partials.forEach(([ratio, amp, decay]) => {
      const o = ctx.createOscillator(), og = gain(amp); o.frequency.value = base * ratio;
      og.gain.setValueAtTime(amp, t); og.gain.exponentialRampToValueAtTime(.0001, t + dur * decay);
      chain(o, og, g); o.start(t); o.stop(t + dur + .05);
    });
  }
  function bell(){ count('bell');
    if (!ready()) return;
    const P = [[1, 1, 1], [2.32, .5, .7], [4.1, .25, .45], [5.9, .12, .3]], t = now();
    strike(2650, P, 1.1, .16, .15, t); strike(2650, P, 1.4, .13, .15, t + .16);
  }
  function chime(){ count('chime');
    if (!ready()) return;
    const P = [[1, 1, 1], [2, .25, .6], [3, .08, .4]], t = now();
    strike(659, P, 1.2, .1, 0, t); strike(988, P, 1.6, .09, 0, t + .18);   // E5 then B5
  }
  function tick(t, level){ count('tick');
    const s = ctx.createBufferSource(); s.buffer = noiseBuf; const g = gain(0), f = filt('bandpass', 3600, 6);
    chain(s, f, g, out); g.gain.setValueAtTime(level, t); g.gain.exponentialRampToValueAtTime(.0001, t + .012);
    s.start(t, rnd(0, 2), .02);
  }
  function chirp(t, f0, f1, dur, level, p){
    const o = ctx.createOscillator(), g = gain(0), pn = pan(p);
    o.frequency.setValueAtTime(f0, t); o.frequency.exponentialRampToValueAtTime(f1, t + dur);
    g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(level, t + dur * .2); g.gain.exponentialRampToValueAtTime(.0001, t + dur);
    chain(o, g, pn, out); o.start(t); o.stop(t + dur + .02);
  }
  function songbird(){ count('songbird');
    const t = now() + .05, p = rnd(-.8, .8), n = 2 + Math.floor(rnd(0, 4)), base = rnd(2600, 4200), up = Math.random() < .5;
    for (let i = 0; i < n; i++){ const s = t + i * rnd(.09, .16), f = base * rnd(.9, 1.1); chirp(s, up ? f : f * 1.35, up ? f * 1.35 : f, rnd(.05, .11), .035, p); }
  }
  function chickadee(){ count('chickadee');                                // "fee-bee": two clear whistles, the second lower
    const t = now() + .05, p = rnd(-.7, .7), f = rnd(3700, 4000);
    chirp(t, f, f * .99, .38, .03, p); chirp(t + .48, f * .87, f * .85, .34, .026, p);
  }
  function crickets(){ count('crickets');                                 // a chirp is a burst of quick pulses around 4.5 kHz
    const t = now() + .02, p = rnd(-.9, .9), f = rnd(4300, 4800);
    for (let k = 0; k < 2; k++) for (let i = 0; i < 4; i++) chirp(t + k * .32 + i * .034, f, f * 1.01, .022, .014, p);
  }
  function owl(){ count('owl');
    const t = now() + .05, p = rnd(-.6, .6);
    [[0, .32], [.55, .5], [1.2, .32]].forEach(([d, len]) => {
      const o = ctx.createOscillator(), g = gain(0), pn = pan(p), lp = filt('lowpass', 900);
      o.type = 'triangle'; o.frequency.setValueAtTime(390, t + d); o.frequency.linearRampToValueAtTime(360, t + d + len);
      g.gain.setValueAtTime(0, t + d); g.gain.linearRampToValueAtTime(.05, t + d + .06); g.gain.linearRampToValueAtTime(0, t + d + len);
      chain(o, lp, g, pn, out); o.start(t + d); o.stop(t + d + len + .05);
    });
  }
  function sleighBells(){ count('sleighBells');
    const t = now() + .05, p = rnd(-.5, .5);
    for (let i = 0; i < 14; i++) strike(rnd(4200, 6200), [[1, 1, 1], [1.47, .6, .6], [2.1, .3, .4]], rnd(.25, .45), .025, p, t + i * .085 + rnd(0, .03));
  }
  function thunder(){ count('thunder');
    const src = noise(), lp = filt('lowpass', 140), g = gain(0), t = now();
    chain(src, lp, g, out); src.start(t);
    g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(.32, t + .25); g.gain.exponentialRampToValueAtTime(.02, t + 2.2); g.gain.exponentialRampToValueAtTime(.0001, t + 4.5);
    src.stop(t + 4.6);
  }
  function whoosh(dur, f0, f1, level){
    const src = noise(), bp = filt('bandpass', f0, 1.2), g = gain(0), t = now();
    chain(src, bp, g, out); src.start(t);
    bp.frequency.setValueAtTime(f0, t); bp.frequency.exponentialRampToValueAtTime(f1, t + dur);
    g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(level, t + dur * .6); g.gain.exponentialRampToValueAtTime(.0001, t + dur);
    src.stop(t + dur + .05);
  }
  function thump(f, level){
    const o = ctx.createOscillator(), g = gain(0), t = now();
    o.frequency.setValueAtTime(f, t); o.frequency.exponentialRampToValueAtTime(f * .4, t + .25);
    g.gain.setValueAtTime(level, t); g.gain.exponentialRampToValueAtTime(.0001, t + .3);
    chain(o, g, out); o.start(t); o.stop(t + .35);
  }
  // intro plane: two detuned buzzy tones, low-passed, fading out as it flies away
  let plane = null;
  function planeDrone(onOff){
    if (onOff && !plane){
      const g = gain(0), lp = filt('lowpass', 420), oscs = [88, 93.5].map(f => { const o = ctx.createOscillator(); o.type = 'sawtooth'; o.frequency.value = f; o.connect(lp); o.start(); return o; });
      chain(lp, g, out); set(g.gain, .05, .5); plane = { g, oscs };
    } else if (!onOff && plane){
      const p = plane; plane = null; set(p.g.gain, 0, 1.2); setTimeout(() => p.oscs.forEach(o => o.stop()), 5000);
    }
  }
  addEventListener('portfolio:intro', e => {
    if (!ready()) return;
    const s = e.detail;
    if (s === 'plane') planeDrone(true);
    if (s === 'jump'){ planeDrone(false); whoosh(1, 300, 1600, .12); }
    if (s === 'open'){ whoosh(.35, 1800, 500, .1); thump(110, .14); }
    if (s === 'land') thump(80, .12);
    if (s === 'end') planeDrone(false);
  });

  /* ---------------- director: every quarter second ---------------- */
  let last = null, lastRide = 0, wasRiding = false, nextBird = 0, nextNight = 0, nextBells = 0, nextThunder = 0, tickAt = 0;
  function ready(){ return on && ctx && ctx.state === 'running'; }
  function director(){
    if (!ready()) return;
    const t = now(), M = window.PortfolioMap, FX = window.PortfolioEffects || {}, w = FX.weather || 'clear';
    const day = window.PortfolioSun ? PortfolioSun.daylight() : 1, night = day < .35;
    const wet = w === 'rain' || w === 'storm';
    // weather beds
    set(L.breeze.g.gain, { clear: .035, cloudy: .05, fog: .03, rain: .05, storm: .11, snow: .09 }[w] || .04, 1.5);
    set(L.gust.g.gain, (w === 'snow' || w === 'storm' ? .05 : .012) * (.4 + Math.random() * 1.2), 1.2);   // gusts come and go
    set(L.breeze.f[0].frequency, 380 + Math.random() * 120, 2);
    set(L.rain.g.gain, w === 'rain' ? .1 : w === 'storm' ? .17 : 0, 1.5);
    set(L.rainLow.g.gain, w === 'rain' ? .05 : w === 'storm' ? .09 : 0, 1.5);
    set(L.traffic.g.gain, night ? .025 : .045, 2);
    if (w === 'storm' && t > nextThunder){ if (nextThunder) thunder(); nextThunder = t + rnd(18, 40); }
    // wildlife
    if (t > nextBird){
      if (nextBird && !wet && day > .45 && w !== 'fog') (warm ? songbird : chickadee)();
      nextBird = t + (warm ? rnd(1.8, 5) : rnd(7, 16));
    }
    if (t > nextNight){
      if (nextNight && night && !wet){ if (warm) crickets(); else if (Math.random() < .35) owl(); }
      nextNight = t + (warm ? rnd(.7, 1.6) : rnd(14, 30));
    }
    if (FX.holiday === 'christmas' && t > nextBells){ if (nextBells) sleighBells(); nextBells = t + rnd(25, 50); }
    // the rider
    if (!M || !M.rider) return;
    const r = M.rider();
    if (r.riding && r.rideId !== lastRide){ lastRide = r.rideId; bell(); }
    if (wasRiding && !r.riding) chime();
    wasRiding = r.riding;
    let speed = 0;
    if (last && r.riding) speed = Math.hypot(r.x - last.x, r.y - last.y) / .25;   // map units per second
    last = { x: r.x, y: r.y };
    set(L.tyres.g.gain, r.riding && speed > 5 ? Math.min(.05, .012 + speed / 9000) : 0, .3);
    if (r.riding && speed > 5){
      const rate = Math.max(5, Math.min(15, speed / 25));          // freewheel clicks per second
      if (tickAt < t) tickAt = t + .02;
      while (tickAt < t + .26){ tick(tickAt, .05); tickAt += 1 / rate; }
    }
  }
})();
