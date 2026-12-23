/* Page behaviour below the hero: header, menu, motion toggle, sample-call story, videos, calculator,
   the threading line, paper flips and springy reveals. Content is never hidden without JS. */
(() => {
  const root = document.documentElement;
  const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const motionOn = () => root.dataset.motion !== 'off';
  const $ = (s, c = document) => c.querySelector(s);
  const $$ = (s, c = document) => [...c.querySelectorAll(s)];
  const clamp = (v, a = 0, b = 1) => Math.min(b, Math.max(a, v));
  const fmt = t => `${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, '0')}`;

  /* ---------- Header: colour follows the ground under it, hides on scroll down ---------- */
  const head = $('[data-head]'), grounds = $$('[data-ground]');
  let lastY = scrollY;
  const headUpdate = () => {
    const y = scrollY;
    head.classList.toggle('is-scrolled', y > 40);
    head.classList.toggle('is-hidden', y > 300 && y > lastY && !$('.menu:not([hidden])'));
    lastY = y;
    for (const g of grounds) { const r = g.getBoundingClientRect(); if (r.top <= 36 && r.bottom > 36) { root.dataset.head = g.dataset.ground; break; } }
  };

  /* ---------- Mobile menu ---------- */
  const mBtn = $('[data-menu-btn]'), menu = $('#menu');
  const setMenu = open => {
    mBtn.setAttribute('aria-expanded', String(open));
    mBtn.querySelector('.sr-only').textContent = open ? 'Close menu' : 'Open menu';
    menu.hidden = !open; document.body.style.overflow = open ? 'hidden' : '';
    if (open) head.classList.remove('is-hidden');
  };
  mBtn.addEventListener('click', () => setMenu(mBtn.getAttribute('aria-expanded') !== 'true'));
  menu.addEventListener('click', e => { if (e.target.closest('a')) setMenu(false); });
  addEventListener('keydown', e => { if (e.key === 'Escape' && !menu.hidden) { setMenu(false); mBtn.focus(); } });

  /* ---------- Pause motion (WCAG 2.2.2) ---------- */
  const mt = $('[data-motion-toggle]');
  const syncToggle = () => { const off = !motionOn(); mt.setAttribute('aria-pressed', String(off)); mt.textContent = off ? 'Play motion' : 'Pause motion'; };
  mt.addEventListener('click', () => { root.dataset.motion = motionOn() ? 'off' : 'on'; syncToggle(); dispatchEvent(new Event('nx:motion')); });
  syncToggle();

  /* ---------- Sample call: real recording + pinned transcript story ---------- */
  const story = $('[data-story]'), player = $('[data-player]');
  const audio = $('[data-audio]'), btn = $('[data-play]'), seek = $('[data-seek]');
  const barsEl = $('[data-wave-bars]'), cur = $('[data-cur]'), dur = $('[data-dur]');
  const lines = $$('[data-transcript] li'), sClock = $('[data-story-clock]'), sBar = $('[data-story-bar]');
  const peaks = window.HRV_PEAKS || Array.from({ length: 120 }, () => .5);
  barsEl.innerHTML = peaks.map(p => `<i style="height:${Math.max(8, Math.round(p * 100))}%"></i>`).join('');
  const bars = $$('i', barsEl);
  let total = 83.09, storyP = 0;
  const pinned = () => story.classList.contains('is-pinned');
  const showUpTo = (k, now) => lines.forEach((l, i) => { l.classList.toggle('is-on', i <= k); l.classList.toggle('is-now', i === now); });
  const paintAudio = () => {
    const t = audio.currentTime, k = Math.floor((t / total) * bars.length);
    bars.forEach((b, i) => b.classList.toggle('on', i < k));
    cur.textContent = fmt(t); seek.value = t; seek.setAttribute('aria-valuetext', `${fmt(t)} of ${fmt(total)}`);
    if (!audio.paused || t > 0) {
      let now = -1; lines.forEach((l, i) => { if (t >= +l.dataset.t) now = i; });
      showUpTo(Math.max(now, pinned() ? -1 : lines.length - 1), now);
      sClock.textContent = fmt(t); sBar.style.transform = `scaleX(${clamp(t / 30)})`;
    }
  };
  audio.addEventListener('loadedmetadata', () => { total = audio.duration || total; seek.max = total; dur.textContent = fmt(total); });
  audio.addEventListener('timeupdate', paintAudio);
  audio.addEventListener('play', () => { player.classList.add('is-playing'); btn.setAttribute('aria-label', 'Pause the sample call'); });
  audio.addEventListener('pause', () => { player.classList.remove('is-playing'); btn.setAttribute('aria-label', 'Play the sample call, 83 seconds'); });
  audio.addEventListener('ended', () => { audio.currentTime = 0; paintAudio(); });
  btn.addEventListener('click', () => { audio.paused ? audio.play().catch(() => {}) : audio.pause(); });
  seek.addEventListener('input', () => { audio.currentTime = +seek.value; paintAudio(); });
  // the pin only where there is room for it and motion is welcome
  const pinMQ = matchMedia('(min-width: 1024px) and (min-height: 640px)');
  const setPin = () => { const on = pinMQ.matches && !reduce; story.classList.toggle('is-pinned', on); if (!on) showUpTo(lines.length - 1, -1); };
  pinMQ.addEventListener('change', setPin); setPin();
  const storyUpdate = () => {
    if (!pinned() || (!audio.paused || audio.currentTime > 0)) return;
    const r = story.getBoundingClientRect();
    storyP = clamp(-r.top / Math.max(1, r.height - innerHeight));
    const k = Math.min(lines.length - 1, Math.floor(storyP * (lines.length + .4)) - (storyP < .03 ? 1 : 0));
    showUpTo(k, k);
    const t = k < 0 ? 0 : +lines[k].dataset.t;
    sClock.textContent = fmt(t); sBar.style.transform = `scaleX(${storyP.toFixed(3)})`;
  };

  /* ---------- Videos: lite embeds (PLACEHOLDER videos from other teams) ---------- */
  $$('[data-video]').forEach(card => {
    const b = $('button', card);
    b.addEventListener('click', () => {
      const { provider, id } = card.dataset;
      const frame = document.createElement('div'); frame.className = 'p3-v__frame';
      let el;
      if (provider === 'file') { el = document.createElement('video'); Object.assign(el, { src: id, controls: true, autoplay: true, playsInline: true }); }
      else {
        el = document.createElement('iframe');
        el.src = provider === 'instagram' ? `https://www.instagram.com/reel/${id}/embed` : `https://www.youtube-nocookie.com/embed/${id}?autoplay=1&rel=0&modestbranding=1&playsinline=1`;
        el.allow = 'autoplay; encrypted-media; picture-in-picture; fullscreen'; el.allowFullscreen = true;
      }
      el.title = b.getAttribute('aria-label').replace(/^Play video: /, '');
      frame.appendChild(el); b.replaceWith(frame); el.focus?.();
    }, { once: true });
  });

  /* ---------- Pricing calculator (real numbers: ₹20 a completed call + 18% GST) ---------- */
  const calc = $('[data-calc]');
  if (calc) {
    const r = $('input', calc), steps = r.dataset.steps.split(',').map(Number);
    const inr = n => '₹' + Math.round(n).toLocaleString('en-IN');
    const upd = () => {
      const n = steps[+r.value];
      $('[data-calls]', calc).textContent = n.toLocaleString('en-IN');
      $('[data-net]', calc).textContent = inr(n * 20);
      $('[data-gross]', calc).textContent = inr(n * 20 * 1.18);
      r.setAttribute('aria-valuetext', `${n} completed calls`);
      r.style.setProperty('--fill', (+r.value / 5 * 100) + '%');
    };
    r.addEventListener('input', upd); upd();
  }

  /* ---------- Springy reveals: headings rise word by word, blocks pop with a spring ---------- */
  $$('[data-words]').forEach(h => {
    const words = h.textContent.trim().split(/\s+/);
    h.setAttribute('aria-label', h.textContent.trim());
    h.innerHTML = words.map((w, i) => `<span class="w" aria-hidden="true"><span class="wi" style="--i:${i}">${w}</span></span>`).join(' ');
  });
  const pops = $$('[data-pop]');
  pops.forEach(el => { const sib = [...el.parentElement.children].filter(c => c.hasAttribute('data-pop')); el.style.setProperty('--i', sib.indexOf(el)); });
  const countEl = $('[data-count-to]');
  const countUp = () => {
    if (!countEl || countEl._done) return; countEl._done = true;
    const to = +countEl.dataset.countTo, t0 = performance.now();
    const tick = n => { const p = clamp((n - t0) / 360); countEl.textContent = p >= 1 ? to : Math.round(to * (1 - Math.pow(1 - p, 4))); if (p < 1) requestAnimationFrame(tick); };
    requestAnimationFrame(tick);
  };
  if (!reduce && 'IntersectionObserver' in window) {
    root.classList.add('p3-anim');
    const io = new IntersectionObserver(es => es.forEach(e => {
      if (!e.isIntersecting) return;
      e.target.classList.add('is-in'); io.unobserve(e.target);
      if (e.target.contains(countEl)) { countEl.textContent = '0'; countUp(); }
    }), { rootMargin: '0px 0px -12% 0px' });
    [...$$('[data-words]'), ...pops].forEach(el => io.observe(el));
  }

  /* ---------- The thread: one thick line through every section, drawn by the scroll ---------- */
  const wrap = $('[data-p3]'), tsvg = $('[data-thread]'), tpath = $('[data-thread-path]');
  let tLen = 0, samples = [];
  const buildThread = () => {
    const W = wrap.clientWidth, H = wrap.scrollHeight, wr = wrap.getBoundingClientRect();
    tsvg.setAttribute('viewBox', `0 0 ${W} ${H}`); tsvg.style.height = H + 'px';
    const m = parseFloat(getComputedStyle(wrap).getPropertyValue('--m')) || 40;
    const L = m * .5, R = W - m * .5;
    const secs = $$('.p3-sec', wrap);
    let x = R, d = `M${R} 0`;
    secs.forEach((s, i) => {
      const r = s.getBoundingClientRect(), top = r.top - wr.top, bot = top + r.height;
      const pad = parseFloat(getComputedStyle(s).paddingTop) || 96;
      const nx = i % 2 ? R : L, y1 = top + pad * .2, y2 = top + pad * .85;
      if (i === 0) { d = `M${R} ${top}`; x = R; }
      else { d += ` C${x} ${y1 + (y2 - y1) * .9} ${nx} ${y1 + (y2 - y1) * .1} ${nx} ${y2}`; x = nx; }
      d += ` L${x} ${bot}`;
    });
    tpath.setAttribute('d', d);
    tLen = tpath.getTotalLength(); tpath.style.strokeDasharray = `${tLen} ${tLen}`;
    samples = []; const N = 600; let maxY = -1;
    for (let k = 0; k <= N; k++) { const l = tLen * k / N, p = tpath.getPointAtLength(l); maxY = Math.max(maxY, p.y); samples.push([maxY, l]); }
  };
  const threadUpdate = () => {
    if (!tLen) return;
    if (reduce || !motionOn()) { tpath.style.strokeDashoffset = 0; return; }
    const y = innerHeight * .72 - wrap.getBoundingClientRect().top;
    let lo = 0, hi = samples.length - 1;
    while (lo < hi) { const mid = (lo + hi) >> 1; samples[mid][0] < y ? lo = mid + 1 : hi = mid; }
    const l = y <= 0 ? 0 : samples[lo][1];
    tpath.style.strokeDashoffset = (tLen - l).toFixed(1);
  };

  /* ---------- Paper flips: the paper ground opens from a rounded card to full bleed ---------- */
  const flips = $$('[data-flip]');
  const flipUpdate = () => {
    if (reduce) return;
    const m = parseFloat(getComputedStyle(wrap).getPropertyValue('--m')) || 40;
    flips.forEach(s => {
      const r = s.getBoundingClientRect();
      if (r.bottom < 0 || r.top > innerHeight) return;
      const pin = clamp((innerHeight - r.top) / (innerHeight * .7)), pout = clamp(r.bottom / (innerHeight * .6));
      const e = Math.min(1 - Math.pow(1 - pin, 3), 1 - Math.pow(1 - pout, 3)); // opens on the way in, closes back to a card on the way out
      s.style.setProperty('--fi', ((1 - e) * m).toFixed(1) + 'px');
      s.style.setProperty('--fr', ((1 - e) * 48).toFixed(1) + 'px');
    });
  };

  const closeSec = $('.p3-close');
  if (closeSec) {
    const W = 1600, H = 600, n = 28; let d = '';
    for (let k = 0; k < n; k++) { const o = (k - n / 2) * 4.2; d += `<path d="M-40 ${430 + o * 1.6} C 380 ${560 + o * .6}, 640 ${180 - o}, 980 ${300 + o * .8} S 1460 ${120 - o * 1.4}, 1660 ${170 + o * .5}" style="opacity:${(.12 + .5 * Math.exp(-Math.pow((k - n / 2) / (n / 4), 2))).toFixed(2)}"/>`; }
    const rib = document.createElement('div'); rib.className = 'p3-close__ribbon'; rib.setAttribute('aria-hidden', 'true');
    rib.innerHTML = `<svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="none">${d}</svg>`;
    closeSec.insertBefore(rib, closeSec.querySelector('.p3-grid'));
  }

  /* ---------- One rAF-throttled scroll pass ---------- */
  let ticking = false;
  /* ---------- Agents light up one by one as the line passes them ---------- */
  const rows = $$('.p3-agents__list li');
  const rowsUpdate = () => { if (reduce) return; const y = innerHeight * .72; rows.forEach(r => { const b = r.getBoundingClientRect(); r.classList.toggle('is-lit', b.top + b.height / 2 < y); }); };
  /* ---------- Close: the headline grows into place, the ribbon returns ---------- */
  const close = $('.p3-close');
  const closeUpdate = () => { if (reduce || !close) return; const r = close.getBoundingClientRect(); const p = clamp((innerHeight - r.top) / innerHeight); close.style.setProperty('--cp', (1 - Math.pow(1 - p, 3)).toFixed(3)); };
  const frame = () => { ticking = false; headUpdate(); storyUpdate(); threadUpdate(); flipUpdate(); rowsUpdate(); closeUpdate(); };
  const req = () => { if (!ticking) { ticking = true; requestAnimationFrame(frame); } };
  addEventListener('scroll', req, { passive: true });
  addEventListener('nx:motion', req);
  let rz; addEventListener('resize', () => { clearTimeout(rz); rz = setTimeout(() => { buildThread(); req(); }, 150); });
  const rebuild = () => { buildThread(); req(); };
  rebuild(); addEventListener('load', rebuild);
  document.fonts && document.fonts.ready.then(rebuild);
  if ('ResizeObserver' in window) new ResizeObserver(() => { clearTimeout(rz); rz = setTimeout(rebuild, 150); }).observe(wrap);

  /* ---------- Smooth scroll (Lenis), off under reduced motion ---------- */
  if (!reduce && window.Lenis && matchMedia('(hover: hover) and (pointer: fine)').matches) { // touch keeps native scrolling
    const lenis = new window.Lenis({ lerp: .1, wheelMultiplier: 1 });
    const raf = t => { lenis.raf(t); requestAnimationFrame(raf); }; requestAnimationFrame(raf);
    root.classList.add('lenis');
    $$('a[href^="#"]').forEach(a => a.addEventListener('click', e => {
      const id = a.getAttribute('href'); if (id.length < 2) return;
      const t = document.querySelector(id); if (!t) return;
      e.preventDefault(); lenis.scrollTo(t, { offset: 0, duration: 1.1 }); history.replaceState(null, '', id);
      setTimeout(() => { t.setAttribute('tabindex', '-1'); t.focus({ preventScroll: true }); }, 450);
    }));
    addEventListener('nx:motion', () => { if (!motionOn()) { lenis.destroy(); root.classList.remove('lenis'); } });
  }
})();
