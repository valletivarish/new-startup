/* Nexstopp hero 2: intro (reel structure, own look), silk ribbon of light, live call strip, sample-call player.
   Palette: night #0E0C0B, paper #F4EFE6; violet #6B3BFF only on "Create account" (and a faint tint at the ribbon's far edge). */
(() => {
  const $ = (s, r = document) => r.querySelector(s);
  const root = document.documentElement;
  const hero = $('.hero2');
  if (!hero) return;
  const reduce = root.dataset.motion === 'off' || matchMedia('(prefers-reduced-motion: reduce)').matches;
  const finePointer = matchMedia('(hover: hover) and (pointer: fine)').matches;

  /* ---------- ANIMATION STORYBOARD (ms from first paint; first visit only; click or any key skips to the end) ----------
   *    0  a thread of light draws across the centre, left to right (dashoffset, 420ms ease-move)
   *  400  it rings twice like a voice (two soft vibrations, 300ms, no overshoot on anything else)
   *  520  "nexstopp" rises onto the thread, 36ms per letter, 380ms ease-out (overlaps the rings)
   * 1060  circular reveal from the centre, 560ms ease-move; its radius covers the corners. The glow fades up behind it
   * 1060  the wordmark FLIPs into the nav slot, 420ms ease-move
   * 1100  the single thread fans out into the silk ribbon and settles into its path, 800ms ease-in-out
   * 1500  H1 words rise from a line mask: 80ms stagger, 450ms ease-out each
   * 1900  lead, facts 90ms later (8px, 350ms)
   * 2000  Create account, secondary 90ms later (8px rise, 350ms, no spring)
   * 2080  "20" rolls up from 0 (350ms ease-move, tabular)
   * 2200  live strip rises 16px (240ms) with the first real line already in it; nav fades in from 1480
   */
  const T = {
    draw: [0, 420], buzz: [400, 300], mark: [520, 36], fly: [1060, 420], reveal: [1060, 560], fan: [1100, 800],
    h1: [1500, 80], lede: 1900, facts: 1990, cta: [2000, 90], count: 2080, live: 2200, nav: 1480,
  };
  const E = { out: 'cubic-bezier(.32,.72,0,1)', in: 'cubic-bezier(.55,0,1,.45)', move: 'cubic-bezier(.77,0,.175,1)', spring: 'cubic-bezier(.34,1.56,.64,1)', reveal: 'cubic-bezier(.65,0,.35,1)' };

  const LINES = [ // the real sample call (nexstopp.com transcript)
    [0, 'HRVoice', 'Hi, I’m calling from the Asha Software hiring team about the software engineer role you applied for.'],
    [7, 'Priya', 'Yeah, sure, now is fine.'],
    [8, 'HRVoice', 'Great, thanks, Priya. So, how long have you been working as a software engineer?'],
    [12, 'Priya', 'It’s been about four years now. Mostly web applications, in Java and Python.'],
    [16, 'HRVoice', 'Nice. And what’s your notice period at the moment?'],
    [19, 'Priya', 'It’s thirty days. But it can be shortened if needed, I think.'],
    [23, 'HRVoice', 'Okay, that’s helpful. So this role is hybrid, three days a week from our Pune office…'],
    [29, 'Priya', 'Sorry, just one thing, can I pick which three days?'],
  ];
  const PEAKS = window.HRV_PEAKS || new Array(120).fill(.4);
  const CALL_LEN = 83.09;
  const peakAt = t => { const f = ((Math.abs(t) % CALL_LEN) / CALL_LEN) * PEAKS.length; const i = Math.floor(f) % PEAKS.length; const j = (i + 1) % PEAKS.length; return PEAKS[i] + (PEAKS[j] - PEAKS[i]) * (f - i); };
  const anim = (el, kf, o) => el && el.animate(kf, Object.assign({ fill: 'both' }, o));
  const ease = { inOut: t => t < .5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2, out: t => 1 - Math.pow(1 - t, 3) };

  /* =================== Silk ribbon: ONE WebGL mesh of ~46 threads of light (2D canvas fallback) =================== */
  const cv = $('[data-silk]');
  const stage = $('[data-stage]');
  const N = 46, SEG = 110;
  const S = {
    w: 0, h: 0, dpr: 1, t: 0,
    fan: 1,              // 0 = one thread, 1 = full silk
    morph: 1,            // 0 = flat at the intro line, 1 = resting path
    flatY: 0,
    px: -9999, py: -9999, part: 0,
    level: 0, amp: 0,
    visible: true, running: false, pulse: 0,
    band: [0, 0],
    reach: 1, whip: 0,   // intro: how far the ribbon has whipped in from the left, and its settling wobble
  };
  window.__nxSilk = S; // test hook (read-only use in Playwright checks)

  function layout() {
    const r = hero.getBoundingClientRect(), st = stage.getBoundingClientRect();
    S.dpr = Math.min(devicePixelRatio || 1, 2);
    S.w = r.width; S.h = r.height;
    cv.width = Math.round(S.w * S.dpr); cv.height = Math.round(S.h * S.dpr);
    // the ribbon never runs under text: it starts 48px below the facts line and stops 12px above the live strip
    S.band = [st.top - r.top + 48, st.bottom - r.top - 12];
    S.flatY = innerHeight / 2 - r.top;
    if (gl) gl.viewport(0, 0, cv.width, cv.height);
  }
  const hwMax = () => S.w > 860 ? Math.min(84, S.h * .09) : Math.max(14, Math.min(66, (S.band[1] - S.band[0]) * .3));
  // resting centreline, kept inside the band: low on the left, a dip over the centre, a lift into the violet haze, settling right
  function centreY(u, t) {
    if (S.w > 860) { // desktop: enters low on the left under the headline, rises behind the stepped second line, exits high right
      const H = S.h, k = [[0, .88], [.3, .84], [.55, .70], [.78, .55], [1, .46]];
      let i = 0; while (i < k.length - 2 && u > k[i + 1][0]) i++;
      const p = (u - k[i][0]) / (k[i + 1][0] - k[i][0]), e = p * p * (3 - 2 * p);
      return H * (k[i][1] + (k[i + 1][1] - k[i][1]) * e) + Math.sin(u * 5.2 + t * .35) * H * .012;
    }
    const [a, b] = S.band, m = hwMax() * .85, lo = a + m, hi = b - m, H = Math.max(1, hi - lo);
    const n = .55 + .30 * Math.sin(u * Math.PI * 1.6 + .9) - .28 * Math.exp(-Math.pow((u - .74) / .16, 2)) + .06 * Math.sin(u * 5.2 + t * .35);
    return lo + H * Math.min(1, Math.max(0, n));
  }
  const halfWidth = u => hwMax() * (.3 + .7 * Math.sin(Math.PI * Math.min(1, Math.max(0, u * 1.04))));
  const twistAt = (u, t) => 1.25 * Math.sin(u * Math.PI * 1.7 - t * .22) + .5 * Math.sin(u * Math.PI * 3.3 + t * .17);
  const ys = new Float32Array((SEG + 1) * N), zs = new Float32Array((SEG + 1) * N), xs = new Float32Array(SEG + 1);

  function compute() {
    const t = S.t, W = S.w, m = S.morph, fan = S.fan, amp = S.amp;
    for (let j = 0; j <= SEG; j++) {
      const u = j / SEG, x = -40 + (W + 80) * u; xs[j] = x;
      const c = centreY(u, t) * m + S.flatY * (1 - m);
      const hw = halfWidth(u) * fan;
      const ph = twistAt(u, t);
      const env = Math.sin(Math.PI * u);
      const rip = amp * env * Math.sin(u * 26 - t * 6.5) + S.whip * Math.sin(u * 9 - S.whip * .25) * (1 - u * .5); // voice ripple + intro whip
      for (let k = 0; k < N; k++) {
        const s = (k / (N - 1)) * 2 - 1;
        let y = c + s * hw * Math.cos(ph) + rip * (.55 + .45 * Math.cos(s * 2.4 + t));
        if (S.part > .001) { // threads part around the pointer
          const dx = x - S.px, dy = y - S.py, d2 = dx * dx + dy * dy;
          if (d2 < 160 * 160) { const g = Math.exp(-d2 / (2 * 60 * 60)); y += Math.sign(dy || s) * g * 26 * S.part; }
        }
        ys[j * N + k] = y; zs[j * N + k] = s * Math.sin(ph);
      }
    }
  }
  // colour + light for thread k at sample j: depth, a specular where the surface turns to the light, a slow travelling glint,
  // faded ends, and paper -> violet only at the far right edge
  const VIOLET = [150, 118, 255];
  function shade(k, j, out) {
    const s = (k / (N - 1)) * 2 - 1, u = j / SEG;
    const core = Math.exp(-s * s * 1.6);
    const z = zs[j * N + k];
    const ph = twistAt(u, S.t);
    const spec = Math.pow(.5 + .5 * Math.cos(ph - .9 + s * .35), 5);
    const g = (S.t * .045 + k * .003) % 1.3 - .15;
    const g2 = (S.t * .11 + .5) % 1.3 - .15; // a second, faster pulse of light running the length of the ribbon
    const glint = Math.exp(-Math.pow((u - g) / .07, 2)) * .7 + Math.exp(-Math.pow((u - g2) / .05, 2)) * .55 * (.6 + S.pulse);
    const edge = Math.max(0, Math.min(1, u / .14, (1 - u) / .14, (S.reach * 1.3 - u) / .3));
    let a = (.07 + .2 * core) * (.4 + .6 * (z * .5 + .5)) * (.5 + 1.15 * spec + glint) * edge;
    a *= 1.3 + .4 * S.pulse; // brighter overall, breathing with the voice
    if (S.fan < 1) a *= (.15 + .85 * S.fan) + (1 - S.fan) * (k === (N >> 1) ? 2.5 : 0);
    const tint = Math.max(0, (u - .8) / .2) * .55;
    out[0] = (244 + (VIOLET[0] - 244) * tint) / 255; out[1] = (239 + (VIOLET[1] - 239) * tint) / 255; out[2] = (230 + (VIOLET[2] - 230) * tint) / 255;
    out[3] = Math.min(1, a);
    return core;
  }

  let gl = null, prog, vbo, data, aP, aE, aC, uRes;
  try { gl = cv.getContext('webgl', { alpha: true, premultipliedAlpha: true, antialias: true, }); } catch (e) { gl = null; }
  if (gl) {
    const sh = (type, src) => { const o = gl.createShader(type); gl.shaderSource(o, src); gl.compileShader(o); return o; };
    prog = gl.createProgram();
    gl.attachShader(prog, sh(gl.VERTEX_SHADER, 'attribute vec2 p;attribute float e;attribute vec4 c;uniform vec2 res;varying vec4 v;varying float ve;void main(){vec2 q=p/res*2.-1.;gl_Position=vec4(q.x,-q.y,0.,1.);v=c;ve=e;}'));
    gl.attachShader(prog, sh(gl.FRAGMENT_SHADER, 'precision mediump float;varying vec4 v;varying float ve;void main(){float s=1.-ve*ve;float a=v.a*s;gl_FragColor=vec4(v.rgb*a,a);}'));
    gl.linkProgram(prog);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) gl = null;
  }
  if (gl) {
    gl.useProgram(prog);
    aP = gl.getAttribLocation(prog, 'p'); aE = gl.getAttribLocation(prog, 'e'); aC = gl.getAttribLocation(prog, 'c'); uRes = gl.getUniformLocation(prog, 'res');
    vbo = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
    data = new Float32Array(((N + 1) * ((SEG + 1) * 2 + 2)) * 7);
    gl.enableVertexAttribArray(aP); gl.enableVertexAttribArray(aE); gl.enableVertexAttribArray(aC);
    gl.vertexAttribPointer(aP, 2, gl.FLOAT, false, 28, 0); gl.vertexAttribPointer(aE, 1, gl.FLOAT, false, 28, 8); gl.vertexAttribPointer(aC, 4, gl.FLOAT, false, 28, 12);
    gl.enable(gl.BLEND); gl.blendFuncSeparate(gl.ONE, gl.ONE, gl.ZERO, gl.ONE); // additive light, alpha stays 1
    cv.style.mixBlendMode = 'screen';
  }
  const col = new Float32Array(4);
  function drawGL() {
    let o = 0;
    const put = (x, y, e, r, g, b, a) => { data[o++] = x; data[o++] = y; data[o++] = e; data[o++] = r; data[o++] = g; data[o++] = b; data[o++] = a; };
    const strip = (getY, getW, getC) => { // one triangle strip per thread, stitched with degenerate vertices into a single mesh
      for (let j = 0; j <= SEG; j++) {
        const y = getY(j), w = getW(j); getC(j);
        if (j === 0) put(xs[0], y - w, -1, 0, 0, 0, 0);
        put(xs[j], y - w, -1, col[0], col[1], col[2], col[3]);
        put(xs[j], y + w, 1, col[0], col[1], col[2], col[3]);
        if (j === SEG) put(xs[j], y + w, 1, 0, 0, 0, 0);
      }
    };
    const mid = N >> 1, px = 1 / S.dpr;
    for (let k = 0; k < N; k++) {
      const core = Math.exp(-Math.pow((k / (N - 1)) * 2 - 1, 2) * 1.6);
      const w = Math.max(px, .55 + .45 * core); // half-width in CSS px (at least one device pixel)
      strip(j => ys[j * N + k], () => w, j => shade(k, j, col));
    }
    // a soft bloom along the centre of the bundle
    strip(j => ys[j * N + mid], j => 6 + 26 * S.fan * Math.sin(Math.PI * j / SEG), j => { shade(mid, j, col); col[3] = .07 * Math.min(1, Math.sin(Math.PI * j / SEG) * 2) * (.4 + .6 * S.fan); });
    gl.clearColor(0, 0, 0, 1); gl.clear(gl.COLOR_BUFFER_BIT); // opaque black + CSS screen blend = pure additive light over the page
    gl.uniform2f(uRes, S.w, S.h);
    gl.bufferData(gl.ARRAY_BUFFER, data.subarray(0, o), gl.DYNAMIC_DRAW);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, o / 7);
  }
  const ctx = gl ? null : cv.getContext('2d');
  S.mode = gl ? 'webgl' : (ctx ? '2d' : 'none');
  function draw2D() {
    ctx.setTransform(S.dpr, 0, 0, S.dpr, 0, 0); ctx.clearRect(0, 0, S.w, S.h);
    ctx.globalCompositeOperation = 'lighter';
    for (let k = 0; k < N; k++) {
      const g = ctx.createLinearGradient(-40, 0, S.w + 40, 0);
      for (let q = 0; q <= 16; q++) { const j = Math.round(q / 16 * SEG); shade(k, j, col); g.addColorStop(q / 16, `rgba(${col[0] * 255 | 0},${col[1] * 255 | 0},${col[2] * 255 | 0},${col[3].toFixed(3)})`); }
      ctx.strokeStyle = g; ctx.lineWidth = 1; ctx.beginPath();
      for (let j = 0; j <= SEG; j++) j ? ctx.lineTo(xs[j], ys[j * N + k]) : ctx.moveTo(xs[j], ys[j * N + k]);
      ctx.stroke();
    }
    ctx.globalCompositeOperation = 'source-over';
  }
  function draw() { if (!S.w) return; compute(); gl ? drawGL() : draw2D(); }

  /* ---------- Audio (the real MP3) ---------- */
  const audio = $('[data-audio]');
  let actx, analyser, buf;
  function ensureAnalyser() {
    if (analyser || !audio) return;
    try {
      actx = new (window.AudioContext || window.webkitAudioContext)();
      const src = actx.createMediaElementSource(audio);
      analyser = actx.createAnalyser(); analyser.fftSize = 1024;
      buf = new Uint8Array(analyser.fftSize);
      src.connect(analyser); analyser.connect(actx.destination);
    } catch (e) { analyser = null; }
  }
  function level() {
    if (!analyser) return 0;
    analyser.getByteTimeDomainData(buf);
    let sum = 0; for (let i = 0; i < buf.length; i++) { const v = (buf[i] - 128) / 128; sum += v * v; }
    return Math.min(1, Math.sqrt(sum / buf.length) * 3.2);
  }

  /* ---------- Live call strip ---------- */
  const live = $('[data-live]');
  const qEl = $('[data-q]'), whoEl = $('[data-who]'), clockEl = $('[data-clock]'), meter = [...document.querySelectorAll('[data-meter] i')];
  const fmt2 = s => { s = Math.max(0, Math.floor(s)); return String(Math.floor(s / 60)).padStart(2, '0') + ':' + String(s % 60).padStart(2, '0'); };
  const short = txt => txt.length > 118 ? txt.slice(0, txt.lastIndexOf(' ', 116)) + '…' : txt;
  let lineIdx = -1, cycling = false, held = false, cycleT = 0, idleIdx = 0, callClock = 0;
  function setLine(i, animate = true) {
    if (i === lineIdx) return; lineIdx = i;
    const [, who, txt] = LINES[i];
    whoEl.textContent = who === 'HRVoice' ? 'HRVoice → Priya' : 'Priya → HRVoice';
    const full = `“${short(txt)}”`; qEl.title = txt;
    clearInterval(qEl._ty);
    if (animate && !reduce) { // typed in, like a live transcript
      let n = 0; qEl.textContent = ''; live.classList.add('is-typing');
      qEl._ty = setInterval(() => { n = Math.min(full.length, n + 3); qEl.textContent = full.slice(0, n); if (n >= full.length) { clearInterval(qEl._ty); live.classList.remove('is-typing'); } }, 24);
    } else qEl.textContent = full;
  }
  // idle cycling pauses on hover, focus and when the tab is hidden
  ['pointerenter', 'focusin'].forEach(ev => live.addEventListener(ev, () => { held = true; }));
  ['pointerleave', 'focusout'].forEach(ev => live.addEventListener(ev, () => { held = false; }));

  /* ---------- Frame loop ---------- */
  let last = performance.now();
  function frame(now) {
    if (!S.running) return;
    const dt = Math.max(0, Math.min(.05, (now - last) / 1000)); last = now; // rAF time can precede performance.now() on the first frame
    S.t += dt;
    const playing = audio && !audio.paused;
    if (playing) {
      S.level += (level() - S.level) * .35;
      S.amp += (4 + S.level * 34 - S.amp) * .25;
      callClock = audio.currentTime;
      let i = 0; for (let k = 0; k < LINES.length; k++) if (callClock >= LINES[k][0]) i = k;
      setLine(i);
    } else {
      const p = peakAt(S.t);
      S.level += (p * .35 - S.level) * .08;
      S.amp += (3 + p * 10 - S.amp) * .05;
      if (cycling && !held) { // idle: the real lines, 4.5s each
        cycleT += dt; callClock += dt;
        if (cycleT > 4.5) { cycleT = 0; idleIdx = (idleIdx + 1) % LINES.length; callClock = LINES[idleIdx][0]; setLine(idleIdx); }
      }
    }
    S.pulse += ((playing ? S.level * 1.4 : .5 + .5 * Math.sin(S.t * 1.7) * Math.sin(S.t * .63 + 1)) - S.pulse) * .12;
    if (!isFinite(S.pulse)) S.pulse = 0;
    if (!isFinite(S.amp)) S.amp = 2; if (!isFinite(S.level)) S.level = 0;
    if (S.fan >= 1 && S.morph >= 1) S.part += ((finePointer && S.px > -999 ? 1 : 0) - S.part) * .08;
    if (clockEl) clockEl.textContent = fmt2(callClock);
    meter.forEach((m, k) => { m.style.transform = `scaleY(${(.2 + Math.min(.8, S.level * (1.4 + Math.sin(S.t * (7 + k * 2.3) + k) * .6))).toFixed(3)})`; });
    draw();
    requestAnimationFrame(frame);
  }
  function start() { if (S.running || reduce || !S.visible || document.hidden) return; S.running = true; last = performance.now(); requestAnimationFrame(frame); }
  function stop() { S.running = false; }
  new IntersectionObserver(es => { S.visible = es[0].isIntersecting; S.visible ? start() : stop(); }).observe(hero);
  document.addEventListener('visibilitychange', () => document.hidden ? stop() : start());
  let rt; addEventListener('resize', () => { clearTimeout(rt); rt = setTimeout(() => { layout(); draw(); }, 120); });
  hero.addEventListener('pointermove', e => { const r = hero.getBoundingClientRect(); S.px = e.clientX - r.left; S.py = e.clientY - r.top;
    if (finePointer && !reduce) { hero.style.setProperty('--dx', ((S.px / r.width) * 2 - 1).toFixed(3)); hero.style.setProperty('--dy', ((S.py / r.height) * 2 - 1).toFixed(3)); } });
  // scroll-out: the hero recedes as the story section arrives
  if (!reduce) { let so = 0; const out = () => { so = 0; const p = Math.min(1, Math.max(0, scrollY / (hero.offsetHeight || 1))); hero.style.setProperty('--out', p.toFixed(3)); };
    addEventListener('scroll', () => { if (!so) so = requestAnimationFrame(out); }, { passive: true }); }
  hero.addEventListener('pointerleave', () => { S.px = S.py = -9999; });

  /* ---------- Sample-call button -> in-place player ---------- */
  const play = $('[data-hero-play]'), cur = $('[data-hero-cur]');
  const fmt = s => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
  if (play && audio) {
    const ui = () => {
      const on = !audio.paused;
      play.classList.toggle('is-playing', on);
      play.setAttribute('aria-label', on ? 'Pause the sample call' : 'Play the sample call, 83 seconds');
      live.setAttribute('aria-live', on ? 'polite' : 'off'); // announce lines only while the call is actually playing
      if (reduce) { setLine(0, false); }
    };
    audio.addEventListener('play', ui); audio.addEventListener('pause', ui);
    audio.addEventListener('timeupdate', () => {
      if (cur) cur.textContent = fmt(audio.currentTime);
      if (reduce) { let i = 0; for (let k = 0; k < LINES.length; k++) if (audio.currentTime >= LINES[k][0]) i = k; setLine(i, false); if (clockEl) clockEl.textContent = fmt2(audio.currentTime); }
    });
    play.addEventListener('click', () => {
      play.classList.add('is-player');
      ensureAnalyser();
      if (actx && actx.state === 'suspended') actx.resume();
      audio.paused ? audio.play().catch(() => {}) : audio.pause();
      start();
    });
  }

  /* ---------- Magnetic CTA (fine pointers only, max 8px) ---------- */
  const mag = $('[data-magnet]');
  if (mag && finePointer && !reduce) {
    let mx = 0, my = 0, tx = 0, ty = 0, raf = 0;
    const loop = () => { mx += (tx - mx) * .2; my += (ty - my) * .2; mag.style.translate = `${mx.toFixed(2)}px ${my.toFixed(2)}px`; raf = Math.abs(tx - mx) + Math.abs(ty - my) > .05 ? requestAnimationFrame(loop) : 0; };
    const kick = () => { if (!raf) raf = requestAnimationFrame(loop); };
    mag.addEventListener('pointermove', e => { const r = mag.getBoundingClientRect(); tx = Math.max(-8, Math.min(8, (e.clientX - r.left - r.width / 2) * .15)); ty = Math.max(-8, Math.min(8, (e.clientY - r.top - r.height / 2) * .25)); kick(); });
    mag.addEventListener('pointerleave', () => { tx = ty = 0; kick(); });
  }

  /* =================== Hero entrance =================== */
  const h1 = $('[data-h1]');
  // words rise from a line mask; screen readers get the plain sentence
  h1.setAttribute('aria-label', h1.textContent.replace(/\s+/g, ' ').trim());
  h1.querySelectorAll('.ln').forEach(ln => {
    const words = ln.textContent.trim().split(/\s+/); ln.textContent = ''; ln.setAttribute('aria-hidden', 'true');
    words.forEach((w, i) => { const s = document.createElement('span'); s.className = 'wd'; s.textContent = w; ln.appendChild(s); if (i < words.length - 1) ln.appendChild(document.createTextNode(' ')); });
  });
  const countEl = $('[data-count]');
  const anims = [], timers = [];
  const A = (el, kf, o) => { const x = anim(el, kf, o); if (x) anims.push(x); return x; };
  const later = (fn, ms) => timers.push(setTimeout(fn, ms));
  function countUp(delay) {
    if (!countEl) return;
    const to = +countEl.dataset.count; countEl.textContent = '0';
    later(() => { const t0 = performance.now(); const tick = n => { const p = Math.min(1, (n - t0) / 350); countEl.textContent = Math.round(to * ease.inOut(p)); if (p < 1 && countEl.textContent != to) requestAnimationFrame(tick); }; requestAnimationFrame(tick); }, delay);
  }
  function heroIn(off) { // off: ms subtracted from the storyboard
    const at = ms => Math.max(0, ms - off);
    root.classList.remove('pre');
    A($('[data-hero-bg]'), [{ opacity: 0 }, { opacity: 1 }], { duration: 900, delay: at(T.reveal[0]), easing: E.out });
    A(cv, [{ opacity: 0 }, { opacity: 1 }], { duration: 200, delay: at(T.fan[0] - 40), easing: 'linear' });
    h1.querySelectorAll('.wd').forEach((w, i) => A(w, [{ transform: 'translateY(110%)' }, { transform: 'none' }], { duration: 450, delay: at(T.h1[0]) + i * T.h1[1], easing: E.out }));
    A($('[data-in="lede"]'), [{ opacity: 0, transform: 'translateY(8px)' }, { opacity: 1, transform: 'none' }], { duration: 350, delay: at(T.lede), easing: E.out });
    $('[data-in="facts"]') && A($('[data-in="facts"]'), [{ opacity: 0, transform: 'translateY(8px)' }, { opacity: 1, transform: 'none' }], { duration: 350, delay: at(T.facts), easing: E.out });
    document.querySelectorAll('[data-in="cta"]').forEach((b, i) => A(b, [{ opacity: 0, transform: 'translateY(8px)' }, { opacity: 1, transform: 'none' }], { duration: 350, delay: at(T.cta[0]) + i * T.cta[1], easing: E.out, fill: 'backwards' }));
    countUp(at(T.count));
    setLine(0, false);
    A(live, [{ opacity: 0, transform: 'translateY(16px)' }, { opacity: 1, transform: 'none' }], { duration: 240, delay: at(T.live), easing: E.out });
    later(() => { cycling = true; }, at(T.live));
    later(() => dispatchEvent(new Event('nx:landed')), at(T.live) + 300);
  }
  function tween(key, from, to, dur, delay, fn = ease.inOut) {
    S[key] = from;
    later(() => { const t0 = performance.now(); const step = n => { const p = Math.min(1, (n - t0) / dur); S[key] = from + (to - from) * fn(p); if (p < 1 && S[key] !== to) requestAnimationFrame(step); }; requestAnimationFrame(step); }, delay);
  }

  /* =================== Intro v3 (GSAP timeline) ===================
   * 0.00  a thick violet voice signal draws across the paper (0.5s, power3.inOut), 70vw wide
   * 0.45  the signal FLATTENS into a baseline exactly under the wordmark (0.5s, expo.inOut) and the letters of "nexstopp"
   *       spring up out of that line (clip below the baseline, back.out(2.4), slight rotation, 0.04s stagger);
   *       the whole word overshoots 1.12 -> 1
   * 1.05  the baseline buzzes twice like a voice (hold)
   * 1.35  flood: a dark-violet lead ring and then the violet sun rise from below the word and fill the screen (0.7s, expo.inOut);
   *       the word turns white and kicks to 1.06; the baseline turns white and shoots off both edges
   * 1.95  reveal: a circle opens from the centre onto the dark hero (0.65s, expo.inOut) while the hero settles from 1.08 to 1
   *       and the word FLIPs into the nav; the violet is left as a ring that wipes off the edges
   * 2.15  the ribbon whips in from the left; 2.20 headline characters slam up (back.out(1.7), 0.016s stagger, 0.1s per line)
   * 2.55  buttons pop (0.8 -> 1, back.out(2.2)); 2.60 lede / facts (₹ rolls); 2.70 live card
   */
  function runIntro() { window.__nxIntroAt = Math.round(performance.now());
    const g = window.gsap;
    const intro = $('[data-intro]'), svg = $('[data-intro-svg]'), path = $('[data-intro-thread]'), flood = $('[data-intro-flood]');
    const mark = $('[data-intro-mark]'), brand = $('[data-brand]');
    if (!g) { intro.remove(); mark.remove(); root.classList.remove('show-loader', 'pre'); S.fan = S.morph = S.reach = 1; cycling = true; start(); return; }
    intro.classList.add('is-on'); mark.classList.add('is-on');
    const W = innerWidth, H = innerHeight, cx = W / 2, cy = H / 2;
    svg.setAttribute('viewBox', `0 0 ${W} ${H}`);

    // name-agnostic focal word: the headline's first line, grown out of the voice line (the brand name is not final)
    const firstLine = h1.querySelector('.ln');
    const phrase = (firstLine ? firstLine.textContent : 'The first call,').trim();
    mark.innerHTML = [...phrase].map(c => `<span class="lw"><span class="lt">${c === ' ' ? '\u00a0' : c}</span></span>`).join('');
    mark.style.fontWeight = '600'; mark.style.letterSpacing = '-.04em'; mark.style.lineHeight = '.9';
    mark.style.fontSize = '100px';
    const fs = 100 * (W * (W > 860 ? .8 : .9)) / mark.getBoundingClientRect().width;
    mark.style.fontSize = fs + 'px';
    const mr = mark.getBoundingClientRect();
    const mx = (W - mr.width) / 2, my = cy - mr.height * .62;
    const base = my + mr.height + fs * .02;                       // baseline line, just under the descenders
    g.set(mark, { x: mx, y: my, transformOrigin: '50% 100%' });
    mark.style.clipPath = `inset(-60% -20% ${-fs * .02}px -20%)`;  // letters rise out of the line

    // the signal and the baseline share one path structure so the signal can morph into the line
    const n = 12, amps = [.1, .25, .6, 1, .55, .9, .35, .8, .5, .95, .3, .12];
    const sx0 = cx - W * .35, sw = W * .7, A = Math.min(H * .16, 120);
    const sig = () => { let d = `M${sx0} ${cy}`; const s = sw / n; for (let i = 0; i < n; i++) { const xa = sx0 + i * s, k = i % 2 ? 1 : -1; d += ` C${xa + s * .3} ${cy + k * amps[i] * A} ${xa + s * .7} ${cy + k * amps[i] * A} ${xa + s} ${cy}`; } return d; };
    const line = (x0, w, y, amp = 0) => { let d = `M${x0} ${y}`; const s = w / n; for (let i = 0; i < n; i++) { const xa = x0 + i * s, k = i % 2 ? 1 : -1; d += ` C${xa + s * .3} ${y + k * amp} ${xa + s * .7} ${y + k * amp} ${xa + s} ${y}`; } return d; };
    path.setAttribute('d', sig());
    const len = path.getTotalLength() + 20;
    g.set(path, { strokeDasharray: len, strokeDashoffset: len, strokeWidth: Math.max(10, W * .011) });

    // kinetic echoes: outlined copies of the phrase that sweep in from both sides on the flood beat, then collapse into it
    const echoes = [-2, -1, 1, 2].map(k => {
      const e = document.createElement('span'); e.className = 'intro__echoTxt'; e.setAttribute('aria-hidden', 'true'); e.textContent = phrase;
      e.style.cssText = `font-size:${fs}px`; document.body.appendChild(e); e._k = k; return e;
    });
    const lh = mr.height * .98;
    echoes.forEach(e => g.set(e, { x: mx + (e._k % 2 ? -1 : 1) * W * .35, y: my + e._k * lh, opacity: 0 }));
    const letters = mark.querySelectorAll('.lt');
    const words = []; { let wi = 0; letters.forEach(l => { if (l.textContent === '\u00a0') { wi++; return; } (words[wi] = words[wi] || []).push(l.parentElement); }); }
    g.set(letters, { yPercent: 125, rotate: i => (i % 2 ? 10 : -10), transformOrigin: '50% 100%' });
    const R = Math.hypot(W, H) + 80;
    const P = { lead: 0, sun: 0, hole: 0 };
    const sunAt = () => `${cx}px ${H + 40}px`;
    flood.innerHTML = '<i class="intro__lead"></i><i class="intro__echo"></i>';
    const lead = flood.firstChild;
    flood.style.background = 'transparent';
    const setFlood = () => {
      lead.style.clipPath = `circle(${P.lead}px at ${sunAt()})`;
      flood.style.setProperty('--sun', P.sun + 'px');
    };

    // headline -> characters for the kinetic slam
    const lines = h1.querySelectorAll('.ln');
    h1.querySelectorAll('.wd').forEach(w => { const t = w.textContent; w.textContent = ''; [...t].forEach(c => { const s = document.createElement('span'); s.className = 'ch'; s.textContent = c; w.appendChild(s); }); });
    const chars = lines.length ? [...lines].map(l => l.querySelectorAll('.ch')) : [];
    const ctas = document.querySelectorAll('[data-in="cta"]');
    const heroBits = [cv, $('[data-hero-bg]')];

    root.classList.remove('pre');
    g.set(lines, { opacity: 1 });
    g.set(chars.flatMap(c => [...c]), { yPercent: 120, rotate: 6, opacity: 0, display: 'inline-block', transformOrigin: '0% 100%' });
    g.set(heroBits, { opacity: 1, scale: 1.08, transformOrigin: '50% 60%' });
    g.set(ctas, { scale: .8, opacity: 0 });
    g.set('[data-in="lede"]', { y: 18, opacity: 0 });
    g.set(live, { y: 48, opacity: 0 });
    g.set(['.head__brand span', '.head__nav', '.head__actions'], { opacity: 0, y: -8 });
    S.reach = 0; S.whip = 0;

    const tl = g.timeline(); tl.timeScale(1.18); // faster cuts: the whole storyboard runs ~15% quicker
    tl.to(path, { strokeDashoffset: 0, duration: .5, ease: 'power3.inOut' }, 0)
      // the signal becomes the baseline; the word grows out of it
      .to(path, { attr: { d: line(mx, mr.width, base) }, duration: .5, ease: 'expo.inOut' }, .45)
      .to(path, { strokeWidth: Math.max(6, fs * .05), duration: .5, ease: 'expo.inOut' }, .45)
      .to(letters, { yPercent: 0, rotate: 0, duration: .6, ease: 'back.out(2.4)', stagger: .04 }, .62)
      .fromTo(mark, { scale: 1.12 }, { scale: 1, duration: .9, ease: 'expo.out' }, .62)
      // two buzzes on the line, like a voice
      .to(path, { attr: { d: line(mx, mr.width, base, fs * .06) }, duration: .08, ease: 'sine.inOut', yoyo: true, repeat: 3 }, 1.05)
      // kinetic beat on the buzz: the phrase splits word from word (masked lift on the middle word), then snaps back together
      .to(words[0] || [], { x: -W * .07, rotate: -4, duration: .16, ease: 'power3.out', stagger: .01 }, 1.05)
      .to(words[2] || [], { x: W * .07, rotate: 4, duration: .16, ease: 'power3.out', stagger: -.01 }, 1.05)
      .to(words[1] || [], { yPercent: -38, duration: .16, ease: 'power3.out', stagger: .012 }, 1.07)
      .to([...(words[0] || []), ...(words[1] || []), ...(words[2] || [])], { x: 0, yPercent: 0, rotate: 0, duration: .45, ease: 'back.out(3)' }, 1.25)
      .fromTo(mark, { scale: 1 }, { scale: .9, duration: .16, ease: 'power3.out', immediateRender: false }, 1.05)
      .to(mark, { scale: 1, duration: .45, ease: 'back.out(3)' }, 1.25)
      // flood: lead ring, then the violet sun from below
      .to(P, { lead: R, duration: .7, ease: 'expo.inOut', onUpdate: setFlood }, 1.35)
      .to(P, { sun: R, duration: .7, ease: 'expo.inOut', onUpdate: setFlood }, 1.43)
      .fromTo(flood.querySelector('.intro__echo'), { scale: 0, opacity: 1 }, { scale: 1, opacity: 0, duration: .9, ease: 'expo.out' }, 1.6)
      .to(echoes, { x: mx, opacity: .9, duration: .5, ease: 'expo.out', stagger: { each: .04, from: 'edges' } }, 1.5)
      .to(echoes, { y: my, opacity: 0, duration: .32, ease: 'expo.in', stagger: { each: .03, from: 'edges' } }, 1.78)
      .add(() => echoes.forEach(e => e.remove()), 2.2)
      .to(mark, { color: '#FFFFFF', duration: .2, ease: 'none' }, 1.62)
      .to(mark, { scale: 1.2, duration: .22, ease: 'power4.out' }, 1.55)
      .to(mark, { scale: 1, duration: .3, ease: 'power3.inOut' }, 1.72)
      .to(path, { stroke: '#FFFFFF', duration: .2, ease: 'none' }, 1.62)
      .to(path, { attr: { d: line(-60, W + 120, base) }, duration: .45, ease: 'expo.inOut' }, 1.62)
      .add(() => { mark.style.clipPath = 'none'; layout(); S.fan = 1; S.morph = 1; draw(); start(); }, 1.9)
      // reveal from the centre; the violet remains as a ring wiping off the edges
      .to(P, { hole: R * .62, duration: .65, ease: 'expo.inOut', onUpdate: () => intro.style.setProperty('--hole', P.hole + 'px') }, 1.95)
      .to(path, { opacity: 0, duration: .15 }, 1.95)
      .to(heroBits, { scale: 1, duration: 1, ease: 'expo.out' }, 1.95)
      // the big words land exactly as the headline's first line (FLIP), then the second line slams in
      .add(() => {
        const now = mark.getBoundingClientRect(), lr = firstLine.getBoundingClientRect();
        const k = parseFloat(getComputedStyle(h1).fontSize) / fs;
        g.set(mark, { transformOrigin: '0 0', x: now.left, y: now.top, scale: now.width / mr.width });
        g.to(mark, { x: lr.left, y: lr.top, scale: k, duration: .7, ease: 'expo.inOut' });
        g.to(mark, { color: '#F4EFE6', duration: .3, delay: .35 });
      }, 1.95)
      .add(() => { if (chars[0]) g.set(chars[0], { yPercent: 0, rotate: 0, opacity: 1 }); mark.style.visibility = 'hidden'; }, 2.66)
      .to(S, { reach: 1, duration: .75, ease: 'power3.out' }, 2.15)
      .fromTo(S, { whip: 72 }, { whip: 0, duration: 1.6, ease: 'elastic.out(1,0.38)' }, 2.15)
      .fromTo(h1, { scale: 1.035 }, { scale: 1, duration: 1.1, ease: 'expo.out', transformOrigin: '0% 50%', clearProps: 'transform' }, 2.4);
    chars.slice(1).forEach((c, li) => {
      tl.to(c, { yPercent: 0, rotate: 0, duration: .7, ease: 'back.out(1.7)', stagger: .018 }, 2.42 + li * .1)
        .to(c, { opacity: 1, duration: .15, ease: 'none', stagger: .018 }, 2.42 + li * .1);
    });
    tl.to(['.head__brand span', '.head__nav', '.head__actions'], { opacity: 1, y: 0, duration: .4, ease: 'power3.out', stagger: .08 }, 2.45)
      .to(ctas, { scale: 1, opacity: 1, duration: .6, ease: 'back.out(2.2)', stagger: .08 }, 2.55)
      .to('[data-in="lede"]', { y: 0, opacity: 1, duration: .5, ease: 'power3.out' }, 2.6)
      .to(live, { y: 0, opacity: 1, duration: .6, ease: 'back.out(1.6)' }, 2.7)
      .add(() => intro.remove(), 2.62)
      .add(() => { mark.remove(); root.classList.remove('show-loader'); g.set(['.head__brand span', '.head__nav', '.head__actions', ctas, live, '[data-in="lede"]', heroBits], { clearProps: 'transform,opacity,scale' }); }, 3.3)
      .add(() => { cycling = true; dispatchEvent(new Event('nx:landed')); try { sessionStorage.setItem('nx-intro2', '1'); } catch (e) {} });
    setLine(0, false);
    const skip = () => { echoes.forEach(e => e.remove()); tl.progress(1); S.reach = 1; S.whip = 0; };
    addEventListener('pointerdown', skip, { once: true }); addEventListener('keydown', skip, { once: true });
    tl.eventCallback('onComplete', () => { removeEventListener('pointerdown', skip); removeEventListener('keydown', skip); });
  }

  /* ---------- Boot ---------- */
  function boot() {
    layout();
    if (reduce) { // the final poster: static ribbon, first transcript line, ₹20 showing; play still works
      root.classList.remove('pre', 'show-loader');
      S.t = 6; S.amp = 2; draw(); setLine(0, false); if (clockEl) clockEl.textContent = fmt2(0);
      return;
    }
    if (root.classList.contains('show-loader')) { // warm the GL ribbon + compositor first, start once frames run smooth (max 900ms)
      try { draw(); } catch (e) {}
      const t0 = performance.now(); let lastF = t0, good = 0, n = 0;
      const settle = now => { const d = now - lastF; lastF = now; n++; good = d < 34 ? good + 1 : 0;
        if ((n > 2 && good >= 3) || now - t0 > 900) runIntro(); else requestAnimationFrame(settle); };
      requestAnimationFrame(settle);
    }
    else { // repeat visit or ?noloader: no storyboard, the final hero immediately
      root.classList.remove('pre'); S.fan = 1; S.morph = 1; setLine(0, false); cycling = true; start();
      dispatchEvent(new Event('nx:landed'));
    }
  }
  const go = () => requestAnimationFrame(boot);
  let booted = false; const once = () => { if (!booted) { booted = true; go(); } };
  // start after fonts and the page's other start-up work, so the intro's first beats don't stutter (the screen is already the intro's black)
  // fonts.ready can resolve before the webfonts are even requested, so ask for the faces the intro and hero use
  const ready = () => { const F = document.fonts;
    if (!F || !F.load) return setTimeout(once, 60);
    Promise.all(['600 100px Satoshi', '700 100px Satoshi', '400 16px Geist', '600 16px Geist', '500 12px "Geist Mono"'].map(f => F.load(f).catch(() => 0)))
      .then(() => F.ready).then(() => setTimeout(once, 60)); };
  document.readyState === 'complete' ? ready() : addEventListener('load', ready, { once: true });
  setTimeout(once, 2200);
})();
