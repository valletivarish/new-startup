/*
  Scroll and pointer motion below and around the hero, ported from the emailed landing page (js/main.js
  and the hero's depth, scroll-out and magnetic button from js/hero.js). One rAF-throttled scroll pass:
  the header hides going down and takes the colour of the ground under it, one thick line threads
  through every section drawn by the scroll, paper sections open from a rounded card to full bleed and
  close back, the candidate rows light up as the line passes, and the closing headline grows while a
  ribbon of threads returns behind it. Headings rise word by word and blocks pop with a spring as they
  enter; ₹4 counts up. Scrolling stays native. Nothing is hidden without script.
*/
const clamp = (v: number, a = 0, b = 1) => Math.min(b, Math.max(a, v));

export function initPageMotion(root: HTMLElement, reduce: boolean): () => void {
  const $ = <T extends Element = HTMLElement>(s: string) => root.querySelector<T>(s);
  const $$ = <T extends Element = HTMLElement>(s: string) => [...root.querySelectorAll<T>(s)];
  const finePointer = window.matchMedia('(hover: hover) and (pointer: fine)').matches;
  const cleanups: (() => void)[] = [];
  const on = <K extends keyof WindowEventMap>(
    t: K,
    fn: (e: WindowEventMap[K]) => void,
    o?: AddEventListenerOptions,
  ) => {
    window.addEventListener(t, fn, o);
    cleanups.push(() => window.removeEventListener(t, fn, o));
  };

  /* ---------- Header: hides on the way down, follows the ground under it ---------- */
  const nav = $('.nav');
  const grounds = $$('[data-ground]');
  let lastY = window.scrollY;
  let hidden = false;
  // the header's section links, each with the section it points at
  const marks = [...root.querySelectorAll<HTMLAnchorElement>('.nav ul a[href^="#"]')].flatMap((link) => {
    const sec = document.getElementById(link.getAttribute('href')!.slice(1));
    return sec ? [{ link, sec }] : [];
  });
  // the marker sits under the link the pointer or keyboard is on, else under the section being read
  const navList = $('.nav ul');
  const glide = $('[data-nav-glide]');
  let pointed: HTMLElement | null = null;
  const placeGlide = () => {
    if (!navList || !glide) return;
    const to = pointed ?? navList.querySelector<HTMLElement>('a[aria-current]');
    const item = to?.parentElement;
    if (!item) {
      glide.style.opacity = '0';
      return;
    }
    glide.style.width = `${item.offsetWidth}px`;
    glide.style.transform = `translateX(${item.offsetLeft}px)`;
    glide.style.opacity = '1';
  };
  if (navList) {
    const point = (e: Event) => {
      pointed = (e.target as HTMLElement).closest<HTMLElement>('a');
      placeGlide();
    };
    const unpoint = () => {
      pointed = null;
      placeGlide();
    };
    navList.addEventListener('pointerover', point);
    navList.addEventListener('focusin', point);
    navList.addEventListener('pointerleave', unpoint);
    navList.addEventListener('focusout', unpoint);
    cleanups.push(() => {
      navList.removeEventListener('pointerover', point);
      navList.removeEventListener('focusin', point);
      navList.removeEventListener('pointerleave', unpoint);
      navList.removeEventListener('focusout', unpoint);
    });
  }
  const headUpdate = () => {
    const y = window.scrollY;
    nav?.classList.toggle('is-scrolled', y > 40);
    // a few pixels of slack, so a resting finger doesn't flick the header in and out
    if (y <= 300 || y < lastY - 4) hidden = false;
    else if (y > lastY + 4) hidden = !document.querySelector('[role="dialog"]');
    nav?.classList.toggle('is-hidden', hidden);
    lastY = y;
    // the link of the section now on screen stays filled
    let here: Element | null = null;
    for (const m of marks) if (m.sec.getBoundingClientRect().top <= window.innerHeight * 0.4) here = m.link;
    for (const m of marks) m.link.toggleAttribute('aria-current', m.link === here);
    placeGlide();
    for (const g of grounds) {
      const r = g.getBoundingClientRect();
      if (r.top <= 36 && r.bottom > 36) {
        root.dataset.head = g.dataset.ground;
        break;
      }
    }
  };

  /* ---------- Hero: cursor depth, scroll-out, magnetic Create account ---------- */
  const hero = $('[data-hero]');
  if (hero && !reduce) {
    if (finePointer) {
      const move = (e: PointerEvent) => {
        const r = hero.getBoundingClientRect();
        hero.style.setProperty('--dx', (((e.clientX - r.left) / r.width) * 2 - 1).toFixed(3));
        hero.style.setProperty('--dy', (((e.clientY - r.top) / r.height) * 2 - 1).toFixed(3));
      };
      hero.addEventListener('pointermove', move);
      cleanups.push(() => hero.removeEventListener('pointermove', move));
    }
    const mag = $('[data-magnet]');
    if (mag && finePointer) {
      let mx = 0;
      let my = 0;
      let tx = 0;
      let ty = 0;
      let raf = 0;
      const loop = () => {
        mx += (tx - mx) * 0.2;
        my += (ty - my) * 0.2;
        mag.style.translate = `${mx.toFixed(2)}px ${my.toFixed(2)}px`;
        raf = Math.abs(tx - mx) + Math.abs(ty - my) > 0.05 ? requestAnimationFrame(loop) : 0;
      };
      const kick = () => {
        if (!raf) raf = requestAnimationFrame(loop);
      };
      const mm = (e: PointerEvent) => {
        const r = mag.getBoundingClientRect();
        tx = clamp((e.clientX - r.left - r.width / 2) * 0.15, -8, 8);
        ty = clamp((e.clientY - r.top - r.height / 2) * 0.25, -8, 8);
        kick();
      };
      const ml = () => {
        tx = 0;
        ty = 0;
        kick();
      };
      mag.addEventListener('pointermove', mm);
      mag.addEventListener('pointerleave', ml);
      cleanups.push(() => {
        mag.removeEventListener('pointermove', mm);
        mag.removeEventListener('pointerleave', ml);
        cancelAnimationFrame(raf);
      });
    }
  }
  const heroOut = () => {
    if (!hero || reduce) return;
    hero.style.setProperty('--out', clamp(window.scrollY / (hero.offsetHeight || 1)).toFixed(3));
  };

  /* ---------- Headings rise word by word; blocks pop with a spring; ₹4 counts up ---------- */
  $$('[data-words]').forEach((h) => {
    const text = (h.textContent ?? '').trim();
    h.setAttribute('aria-label', text);
    h.innerHTML = text
      .split(/\s+/)
      .map((w, i) => `<span class="w" aria-hidden="true"><span class="wi" style="--i:${i}">${w}</span></span>`)
      .join(' ');
  });
  const pops = $$('[data-pop]');
  pops.forEach((el) => {
    const sib = [...(el.parentElement?.children ?? [])].filter((c) => c.hasAttribute('data-pop'));
    el.style.setProperty('--i', String(sib.indexOf(el)));
  });
  const countEl = $('[data-count-to]');
  let counted = false;
  const countUp = () => {
    if (!countEl || counted) return;
    counted = true;
    const to = Number(countEl.dataset.countTo);
    const t0 = performance.now();
    const tick = (n: number) => {
      const p = clamp((n - t0) / 700);
      countEl.textContent = String(p >= 1 ? to : Math.round(to * (1 - Math.pow(1 - p, 4))));
      if (p < 1) requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  };
  if (!reduce) {
    root.classList.add('lp-anim');
    const io = new IntersectionObserver(
      (es) =>
        es.forEach((e) => {
          if (!e.isIntersecting) return;
          e.target.classList.add('is-in');
          io.unobserve(e.target);
          if (countEl && e.target.contains(countEl)) {
            countEl.textContent = '0';
            countUp();
          }
        }),
      { rootMargin: '0px', threshold: 0 },
    );
    [...$$('[data-words]'), ...pops].forEach((el) => io.observe(el));
    cleanups.push(() => io.disconnect());
  }

  /* ---------- The thread: one thick line through every section, drawn by the scroll ---------- */
  const wrap = $('[data-p3]');
  const tsvg = $<SVGSVGElement>('[data-thread]');
  const tpath = $<SVGPathElement>('[data-thread-path]');
  let tLen = 0;
  let samples: [number, number][] = [];
  const margin = () => {
    const w = wrap?.querySelector<HTMLElement>('.wrap') ?? $('.wrap');
    return w ? w.getBoundingClientRect().left + parseFloat(getComputedStyle(w).paddingLeft) : 40;
  };
  const buildThread = () => {
    if (!wrap || !tsvg || !tpath) return;
    // measure without the line's own height, or the page could never get shorter again
    tsvg.style.height = '0';
    const W = wrap.clientWidth;
    const H = wrap.offsetHeight;
    const wr = wrap.getBoundingClientRect();
    tsvg.setAttribute('viewBox', `0 0 ${W} ${H}`);
    tsvg.style.height = `${H}px`;
    const m = margin();
    const L = m * 0.5;
    const R = W - m * 0.5;
    let x = R;
    let d = '';
    // the line stops short of the footer card
    const foot = $('.foot');
    const footTop = foot ? foot.getBoundingClientRect().top - wr.top - 48 : Infinity;
    $$('[data-sec]').forEach((s, i) => {
      const r = s.getBoundingClientRect();
      const top = r.top - wr.top;
      const bot = top + r.height;
      const pad = parseFloat(getComputedStyle(s).paddingTop) || 96;
      // the closing band keeps the side it came down, so the line never circles the heading
      const last = s.matches('[data-close]');
      const nx = last ? x : i % 2 ? R : L;
      const y1 = top + pad * 0.2;
      const y2 = top + pad * 0.85;
      if (i === 0) {
        d = `M${R} ${top}`;
        x = R;
      } else {
        d += ` C${x} ${y1 + (y2 - y1) * 0.9} ${nx} ${y1 + (y2 - y1) * 0.1} ${nx} ${y2}`;
        x = nx;
      }
      // the last section: the line turns in and ends at the button nearest its side
      const cta = last ? s.querySelector(x > W / 2 ? '.ctas > :last-child' : '.ctas > :first-child') : null;
      const cr = cta?.getBoundingClientRect();
      if (cr && cr.width) {
        const by = cr.top - wr.top + cr.height / 2;
        const fromRight = x > cr.right - wr.left;
        // the line meets the button's edge, so it reads as leading to it
        const bx = fromRight ? cr.right - wr.left : cr.left - wr.left;
        const rad = Math.min(48, Math.abs(x - bx) / 2);
        const dir = fromRight ? -1 : 1;
        d += ` L${x} ${by - rad} Q${x} ${by} ${x + dir * rad} ${by} L${bx} ${by}`;
      } else d += ` L${x} ${Math.min(bot, footTop)}`;
    });
    tpath.setAttribute('d', d);
    tLen = tpath.getTotalLength();
    tpath.style.strokeDasharray = `${tLen} ${tLen}`;
    samples = [];
    // the draw key follows the line's depth, but keeps creeping on flat runs so the last turn draws, not snaps
    let key = -1;
    let maxY = -1;
    let flat = 0;
    const step = tLen / 600;
    for (let k = 0; k <= 600; k++) {
      const l = step * k;
      const y = tpath.getPointAtLength(l).y;
      if (y > maxY + step * 0.5) flat = 0;
      else flat += step;
      maxY = Math.max(maxY, y);
      key = Math.max(key, maxY + flat * 0.35);
      samples.push([key, l]);
    }
  };
  const threadUpdate = () => {
    if (!tLen || !tpath || !wrap) return;
    if (reduce) {
      tpath.style.strokeDashoffset = '0';
      return;
    }
    const y = window.innerHeight * 0.72 - wrap.getBoundingClientRect().top;
    let lo = 0;
    let hi = samples.length - 1;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if ((samples[mid]?.[0] ?? 0) < y) lo = mid + 1;
      else hi = mid;
    }
    const l = y <= 0 ? 0 : (samples[lo]?.[1] ?? 0);
    tpath.style.strokeDashoffset = (tLen - l).toFixed(1);
  };

  /* ---------- Paper flips: the paper opens from a rounded card to full bleed, and closes on the way out ---------- */
  const flips = $$('[data-flip]');
  const flipUpdate = () => {
    if (reduce) return;
    const m = margin();
    flips.forEach((s) => {
      const r = s.getBoundingClientRect();
      if (r.bottom < 0 || r.top > window.innerHeight) return;
      const pin = clamp((window.innerHeight - r.top) / (window.innerHeight * 0.7));
      const pout = clamp(r.bottom / (window.innerHeight * 0.6));
      const e = Math.min(1 - Math.pow(1 - pin, 3), 1 - Math.pow(1 - pout, 3));
      s.style.setProperty('--fi', `${((1 - e) * m * 0.3).toFixed(1)}px`);
      s.style.setProperty('--fr', `${((1 - e) * 32).toFixed(1)}px`);
    });
  };

  /* ---------- Rows light up as the line passes them ---------- */
  const rows = $$('.lrow');
  const rowsUpdate = () => {
    if (reduce) return;
    const y = window.innerHeight * 0.72;
    rows.forEach((r) => {
      const b = r.getBoundingClientRect();
      if (b.top + b.height / 2 < y) r.classList.add('is-lit');
    });
  };

  /* ---------- Close: the headline grows into place, the ribbon returns ---------- */
  const close = $('[data-close]');
  if (close) {
    const n = 28;
    let d = '';
    for (let k = 0; k < n; k++) {
      const o = (k - n / 2) * 4.2;
      const op = 0.12 + 0.5 * Math.exp(-Math.pow((k - n / 2) / (n / 4), 2));
      d += `<path d="M-40 ${430 + o * 1.6} C 380 ${560 + o * 0.6}, 640 ${180 - o}, 980 ${300 + o * 0.8} S 1460 ${120 - o * 1.4}, 1660 ${170 + o * 0.5}" style="opacity:${op.toFixed(2)}"/>`;
    }
    const rib = document.createElement('div');
    rib.className = 'close-ribbon';
    rib.setAttribute('aria-hidden', 'true');
    rib.innerHTML = `<svg viewBox="0 0 1600 600" preserveAspectRatio="none">${d}</svg>`;
    close.insertBefore(rib, close.firstChild);
    cleanups.push(() => rib.remove());
  }
  const closeUpdate = () => {
    if (reduce || !close) return;
    const r = close.getBoundingClientRect();
    const p = clamp((window.innerHeight - r.top) / window.innerHeight);
    close.style.setProperty('--cp', (1 - Math.pow(1 - p, 3)).toFixed(3));
  };

  /* ---------- One rAF-throttled scroll pass ---------- */
  let ticking = false;
  const frame = () => {
    ticking = false;
    headUpdate();
    heroOut();
    threadUpdate();
    flipUpdate();
    rowsUpdate();
    closeUpdate();
  };
  const req = () => {
    if (!ticking) {
      ticking = true;
      requestAnimationFrame(frame);
    }
  };
  on('scroll', req, { passive: true });
  let rz = 0;
  const rebuild = () => {
    buildThread();
    req();
  };
  on('resize', () => {
    window.clearTimeout(rz);
    rz = window.setTimeout(rebuild, 150);
  });
  rebuild();
  void document.fonts?.ready.then(rebuild);
  if (wrap) {
    const ro = new ResizeObserver(() => {
      window.clearTimeout(rz);
      rz = window.setTimeout(rebuild, 150);
    });
    ro.observe(wrap);
    cleanups.push(() => ro.disconnect());
  }

  return () => cleanups.forEach((c) => c());
}
