/*
 * Two small sounds for the ride, synthesised with the Web Audio API (nothing
 * to download):
 *   - a bike bell when a ride starts
 *   - a soft two-note chime when the rider arrives at a stop
 *
 * Off by default. The speaker button next to "Overview" turns it on (with a
 * ding so you know it works), and the choice is remembered (localStorage).
 * Browsers only allow sound after a tap, so if it was left on last time it
 * starts with the first tap or key press.
 *
 * Reads window.PortfolioMap.rider() to see when a ride starts and ends.
 */
(() => {
  const KEY = 'portfolio-sound';
  let on = false; try { on = localStorage.getItem(KEY) === 'on'; } catch (e) {}
  let ctx = null, out = null;
  const played = {};                                 // how many of each sound so far (handy for checking from the console)
  window.PortfolioSound = { get on(){ return on; }, get state(){ return ctx ? ctx.state : 'none'; }, played };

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
    if (on){ start(); setTimeout(bell, 120); }
    else if (ctx) ctx.suspend();
  });
  // Sound left on from last time: start it with the next tap. Browsers only let audio start
  // on a tap's release (touchend / pointerup / click) or a key press, not on the first touch,
  // so listen for those, and keep listening until the audio is actually running.
  const UNLOCK = ['pointerup', 'touchend', 'click', 'keydown'];
  const unlock = () => {
    if (!on) return;
    start();
    if (ctx && ctx.state === 'running') UNLOCK.forEach(t => removeEventListener(t, unlock, true));
  };
  UNLOCK.forEach(t => addEventListener(t, unlock, true));

  function start(){
    if (!ctx){
      const AC = window.AudioContext || window.webkitAudioContext; if (!AC) return;
      ctx = new AC();
      out = ctx.createGain(); out.gain.value = .9; out.connect(ctx.destination);
      setInterval(watchRider, 200);
    }
    if (ctx.state !== 'running'){
      ctx.resume();
      // older iPhones only unlock audio once something has played inside the tap: a silent blip
      const b = ctx.createBufferSource(); b.buffer = ctx.createBuffer(1, 1, 22050); b.connect(ctx.destination); b.start(0);
    }
  }
  const ready = () => on && ctx && ctx.state === 'running';

  /* ---------------- sounds ---------------- */
  // struck metal: a few partials, each fading at its own rate
  // attack: how fast it hits (longer = softer); tone: a low-pass cut-off that takes the edge off
  function strike(base, partials, dur, level, t, attack = .004, tone = 0){
    const g = ctx.createGain();
    if (tone){ const lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = tone; lp.Q.value = .5; g.connect(lp); lp.connect(out); } else g.connect(out);
    g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(level, t + attack); g.gain.exponentialRampToValueAtTime(.0001, t + dur);
    partials.forEach(([ratio, amp, decay]) => {
      const o = ctx.createOscillator(), og = ctx.createGain(); o.frequency.value = base * ratio;
      og.gain.setValueAtTime(amp, t); og.gain.exponentialRampToValueAtTime(.0001, t + dur * decay);
      o.connect(og); og.connect(g); o.start(t); o.stop(t + dur + .05);
    });
  }
  function bell(){                                   // bike bell: a soft ding-ding (lower pitch, gentle hit, bright overtones rolled off)
    if (!ready()) return; played.bell = (played.bell || 0) + 1;
    const P = [[1, 1, 1], [2.32, .35, .6], [4.1, .1, .35]], t = ctx.currentTime;
    strike(1950, P, 1, .07, t, .012, 3800); strike(1950, P, 1.2, .055, t + .17, .012, 3800);
  }
  function chime(){                                  // arrival: E5 then B5
    if (!ready()) return; played.chime = (played.chime || 0) + 1;
    const P = [[1, 1, 1], [2, .25, .6], [3, .08, .4]], t = ctx.currentTime;
    strike(659, P, 1.2, .1, t); strike(988, P, 1.6, .09, t + .18);
  }

  /* ---------------- ride start / arrival ---------------- */
  let lastRide = 0, wasRiding = false;
  function watchRider(){
    const M = window.PortfolioMap; if (!M || !M.rider) return;
    const r = M.rider();
    if (r.riding && r.rideId !== lastRide){ lastRide = r.rideId; bell(); }
    if (wasRiding && !r.riding) chime();
    wasRiding = r.riding;
  }
})();
