/*
  The first-visit intro, ported from the emailed landing page (js/hero.js, "Intro v3", about 2.8 s at
  timeScale 1.18). Name-agnostic: the phrase is the headline's first line.
    0.00  a thick violet voice signal draws across the paper
    0.45  it flattens into a baseline and the phrase springs up out of it, letter by letter
    1.05  the line buzzes twice like a voice; the words split apart and snap back
    1.35  flood: a dark-violet lead circle, then the violet sun rises from below; outlined echoes sweep in
    1.62  the phrase turns white and kicks; the line stretches edge to edge
    1.95  a circle opens onto the hero (which settles from 1.08) and the phrase FLIPs onto the headline
    2.15  the ribbon whips in; 2.42 the headline's other lines slam up character by character
    2.45  nav, then the buttons pop, the lede rises
  A click or any key skips to the end.
*/
import type gsapType from 'gsap';
import type { Ribbon } from './ribbon';

type Gsap = typeof gsapType;

export interface IntroParts {
  gsap: Gsap;
  ribbon: Ribbon;
  intro: HTMLElement;
  svg: SVGSVGElement;
  path: SVGPathElement;
  flood: HTMLElement;
  mark: HTMLElement;
  h1: HTMLElement;
  heroBits: Element[];
  nav: Element[];
  ctas: Element[];
  lede: Element | null;
  onDone: () => void;
}

export function runIntro(p: IntroParts): () => void {
  const { gsap: g, ribbon, intro, svg, path, flood, mark, h1, heroBits, nav, ctas, lede, onDone } = p;
  const S = ribbon.S;
  intro.classList.add('is-on');
  mark.classList.add('is-on');
  const W = window.innerWidth;
  const H = window.innerHeight;
  const cx = W / 2;
  const cy = H / 2;
  svg.setAttribute('viewBox', `0 0 ${W} ${H}`);

  const firstLine = h1.querySelector<HTMLElement>('.ln');
  const phrase = (firstLine?.textContent ?? '').replace(/\s+/g, ' ').trim();
  mark.innerHTML = [...phrase]
    .map((c) => `<span class="lw"><span class="lt">${c === ' ' ? ' ' : c}</span></span>`)
    .join('');
  // the mark is set like the headline, so the phrase lands on it letter for letter
  const hs = getComputedStyle(h1);
  mark.style.fontWeight = hs.fontWeight;
  mark.style.letterSpacing = `${parseFloat(hs.letterSpacing) / parseFloat(hs.fontSize)}em`;
  mark.style.lineHeight = '.9';
  mark.style.fontSize = '100px';
  const fs = (100 * (W * (W > 860 ? 0.8 : 0.9))) / mark.getBoundingClientRect().width;
  mark.style.fontSize = `${fs}px`;
  const mr = mark.getBoundingClientRect();
  const mx = (W - mr.width) / 2;
  const my = cy - mr.height * 0.62;
  const base = my + mr.height + fs * 0.02;
  g.set(mark, { x: mx, y: my, transformOrigin: '50% 100%' });
  mark.style.clipPath = `inset(-60% -20% ${-fs * 0.02}px -20%)`;

  // the signal and the baseline share one path structure so the signal can morph into the line
  const n = 12;
  const amps = [0.1, 0.25, 0.6, 1, 0.55, 0.9, 0.35, 0.8, 0.5, 0.95, 0.3, 0.12];
  const sx0 = cx - W * 0.35;
  const sw = W * 0.7;
  const A = Math.min(H * 0.16, 120);
  const sig = () => {
    let d = `M${sx0} ${cy}`;
    const s = sw / n;
    for (let i = 0; i < n; i++) {
      const xa = sx0 + i * s;
      const k = i % 2 ? 1 : -1;
      const y = cy + k * (amps[i] ?? 0) * A;
      d += ` C${xa + s * 0.3} ${y} ${xa + s * 0.7} ${y} ${xa + s} ${cy}`;
    }
    return d;
  };
  const line = (x0: number, w: number, y: number, amp = 0) => {
    let d = `M${x0} ${y}`;
    const s = w / n;
    for (let i = 0; i < n; i++) {
      const xa = x0 + i * s;
      const k = i % 2 ? 1 : -1;
      d += ` C${xa + s * 0.3} ${y + k * amp} ${xa + s * 0.7} ${y + k * amp} ${xa + s} ${y}`;
    }
    return d;
  };
  path.setAttribute('d', sig());
  const len = path.getTotalLength() + 20;
  g.set(path, { strokeDasharray: len, strokeDashoffset: len, strokeWidth: Math.max(10, W * 0.011) });

  // kinetic echoes: outlined copies of the phrase that sweep in from both sides, then collapse into it
  const echoes = [-2, -1, 1, 2].map((k) => {
    const e = document.createElement('span');
    e.className = 'lp-echo';
    e.setAttribute('aria-hidden', 'true');
    e.textContent = phrase;
    e.style.fontSize = `${fs}px`;
    (mark.parentElement ?? document.body).appendChild(e);
    return { e, k };
  });
  const lh = mr.height * 0.98;
  echoes.forEach(({ e, k }) => g.set(e, { x: mx + (k % 2 ? -1 : 1) * W * 0.35, y: my + k * lh, opacity: 0 }));
  const echoEls = echoes.map((x) => x.e);
  const letters = mark.querySelectorAll<HTMLElement>('.lt');
  const words: HTMLElement[][] = [];
  {
    let wi = 0;
    letters.forEach((l) => {
      if (l.textContent === ' ') {
        wi++;
        return;
      }
      (words[wi] ??= []).push(l.parentElement as HTMLElement);
    });
  }
  // the first, middle and last words move apart, as "The", "first" and "call," do in the emailed page
  const first = words[0] ?? [];
  const lastW = words.length > 1 ? (words[words.length - 1] ?? []) : [];
  const middle = words.slice(1, -1).flat();
  g.set(letters, { yPercent: 125, rotate: (i: number) => (i % 2 ? 10 : -10), transformOrigin: '50% 100%' });
  const R = Math.hypot(W, H) + 80;
  const P = { lead: 0, sun: 0, hole: 0 };
  flood.innerHTML = '<i class="lp-intro__lead"></i><i class="lp-intro__echo"></i>';
  const lead = flood.firstChild as HTMLElement;
  const setFlood = () => {
    lead.style.clipPath = `circle(${P.lead}px at ${cx}px ${H + 40}px)`;
    flood.style.setProperty('--sun', `${P.sun}px`);
  };

  // headline -> characters for the kinetic slam
  const lines = [...h1.querySelectorAll<HTMLElement>('.ln')];
  h1.querySelectorAll<HTMLElement>('.wd').forEach((w) => {
    const t = w.textContent ?? '';
    w.textContent = '';
    [...t].forEach((c) => {
      const s = document.createElement('span');
      s.className = 'ch';
      s.textContent = c;
      w.appendChild(s);
    });
  });
  const chars = lines.map((l) => [...l.querySelectorAll<HTMLElement>('.ch')]);

  document.documentElement.classList.remove('lp-pre');
  g.set(lines, { opacity: 1 });
  g.set(chars.flat(), { yPercent: 120, rotate: 6, opacity: 0, display: 'inline-block', transformOrigin: '0% 100%' });
  g.set(heroBits, { opacity: 1, scale: 1.08, transformOrigin: '50% 60%' });
  g.set(ctas, { scale: 0.8, opacity: 0 });
  if (lede) g.set(lede, { y: 18, opacity: 0 });
  g.set(nav, { opacity: 0, y: -8 });
  S.reach = 0;
  S.whip = 0;

  const tl = g.timeline();
  tl.timeScale(1.18);
  tl.to(path, { strokeDashoffset: 0, duration: 0.5, ease: 'power3.inOut' }, 0)
    .to(path, { attr: { d: line(mx, mr.width, base) }, duration: 0.5, ease: 'expo.inOut' }, 0.45)
    .to(path, { strokeWidth: Math.max(6, fs * 0.05), duration: 0.5, ease: 'expo.inOut' }, 0.45)
    .to(letters, { yPercent: 0, rotate: 0, duration: 0.6, ease: 'back.out(2.4)', stagger: 0.04 }, 0.62)
    .fromTo(mark, { scale: 1.12 }, { scale: 1, duration: 0.9, ease: 'expo.out' }, 0.62)
    // two buzzes on the line, like a voice
    .to(
      path,
      { attr: { d: line(mx, mr.width, base, fs * 0.06) }, duration: 0.08, ease: 'sine.inOut', yoyo: true, repeat: 3 },
      1.05,
    )
    // the phrase splits word from word, then snaps back together
    .to(first, { x: -W * 0.07, rotate: -4, duration: 0.16, ease: 'power3.out', stagger: 0.01 }, 1.05)
    .to(lastW, { x: W * 0.07, rotate: 4, duration: 0.16, ease: 'power3.out', stagger: -0.01 }, 1.05)
    .to(middle, { yPercent: -38, duration: 0.16, ease: 'power3.out', stagger: 0.012 }, 1.07)
    .to([...first, ...middle, ...lastW], { x: 0, yPercent: 0, rotate: 0, duration: 0.45, ease: 'back.out(3)' }, 1.25)
    .fromTo(mark, { scale: 1 }, { scale: 0.9, duration: 0.16, ease: 'power3.out', immediateRender: false }, 1.05)
    .to(mark, { scale: 1, duration: 0.45, ease: 'back.out(3)' }, 1.25)
    // flood: lead circle, then the violet sun from below
    .to(P, { lead: R, duration: 0.7, ease: 'expo.inOut', onUpdate: setFlood }, 1.35)
    .to(P, { sun: R, duration: 0.7, ease: 'expo.inOut', onUpdate: setFlood }, 1.43)
    .fromTo(
      flood.querySelector('.lp-intro__echo'),
      { scale: 0, opacity: 1 },
      { scale: 1, opacity: 0, duration: 0.9, ease: 'expo.out' },
      1.6,
    )
    .to(echoEls, { x: mx, opacity: 0.9, duration: 0.5, ease: 'expo.out', stagger: { each: 0.04, from: 'edges' } }, 1.5)
    .to(echoEls, { y: my, opacity: 0, duration: 0.32, ease: 'expo.in', stagger: { each: 0.03, from: 'edges' } }, 1.78)
    .add(() => echoEls.forEach((e) => e.remove()), 2.2)
    .to(mark, { color: '#FFFFFF', duration: 0.2, ease: 'none' }, 1.62)
    .to(mark, { scale: 1.2, duration: 0.22, ease: 'power4.out' }, 1.55)
    .to(mark, { scale: 1, duration: 0.3, ease: 'power3.inOut' }, 1.72)
    .to(path, { stroke: '#FFFFFF', duration: 0.2, ease: 'none' }, 1.62)
    .to(path, { attr: { d: line(-60, W + 120, base) }, duration: 0.45, ease: 'expo.inOut' }, 1.62)
    .add(() => {
      mark.style.clipPath = 'none';
      ribbon.layout();
      S.fan = 1;
      S.morph = 1;
      ribbon.draw();
      ribbon.start();
    }, 1.9)
    // reveal from the centre; the violet remains as a ring wiping off the edges
    .to(
      P,
      {
        hole: R * 0.62,
        duration: 0.65,
        ease: 'expo.inOut',
        onUpdate: () => intro.style.setProperty('--hole', `${P.hole}px`),
      },
      1.95,
    )
    .to(path, { opacity: 0, duration: 0.15 }, 1.95)
    .to(heroBits, { scale: 1, duration: 1, ease: 'expo.out' }, 1.95)
    // the big words land exactly on the headline's first line (FLIP)
    .add(() => {
      // the line's first word (its letters are still lowered, the word box is not)
      const target = firstLine?.querySelector('.wd') ?? firstLine;
      if (!target || !firstLine) return;
      const now = mark.getBoundingClientRect();
      const lr = firstLine.getBoundingClientRect();
      const k = parseFloat(getComputedStyle(h1).fontSize) / fs;
      g.set(mark, { transformOrigin: '0 0', x: now.left, y: now.top, scale: now.width / mr.width });
      g.to(mark, { x: lr.left, y: lr.top, scale: k, duration: 0.7, ease: 'expo.inOut' });
      g.to(mark, { color: '#F4EFE6', duration: 0.3, delay: 0.35 });
    }, 1.95)
    .add(() => {
      if (chars[0]) g.set(chars[0], { yPercent: 0, rotate: 0, opacity: 1 });
      mark.style.visibility = 'hidden';
    }, 2.66)
    .to(S, { reach: 1, duration: 0.75, ease: 'power3.out' }, 2.15)
    .fromTo(S, { whip: 72 }, { whip: 0, duration: 1.6, ease: 'elastic.out(1,0.38)' }, 2.15)
    .fromTo(
      h1,
      { scale: 1.035 },
      { scale: 1, duration: 1.1, ease: 'expo.out', transformOrigin: '0% 50%', clearProps: 'transform' },
      2.4,
    );
  chars.slice(1).forEach((c, li) => {
    tl.to(c, { yPercent: 0, rotate: 0, duration: 0.7, ease: 'back.out(1.7)', stagger: 0.018 }, 2.42 + li * 0.1).to(
      c,
      { opacity: 1, duration: 0.15, ease: 'none', stagger: 0.018 },
      2.42 + li * 0.1,
    );
  });
  tl.to(nav, { opacity: 1, y: 0, duration: 0.4, ease: 'power3.out', stagger: 0.08 }, 2.45)
    .to(ctas, { scale: 1, opacity: 1, duration: 0.6, ease: 'back.out(2.2)', stagger: 0.08 }, 2.55)
    .to(lede ?? [], { y: 0, opacity: 1, duration: 0.5, ease: 'power3.out' }, 2.6)
    .add(() => intro.classList.replace('is-on', 'is-done'), 2.62)
    .add(() => {
      mark.classList.remove('is-on');
      mark.style.cssText = '';
      document.documentElement.classList.remove('lp-show-loader');
      g.set([...nav, ...ctas, ...(lede ? [lede] : []), ...heroBits], { clearProps: 'transform,opacity,scale' });
    }, 3.3)
    .add(() => {
      try {
        sessionStorage.setItem('nx-intro2', '1');
      } catch {
        // private mode: the intro simply plays again next time
      }
      onDone();
    });

  const skip = () => {
    echoEls.forEach((e) => e.remove());
    tl.progress(1);
    S.reach = 1;
    S.whip = 0;
  };
  window.addEventListener('pointerdown', skip, { once: true });
  window.addEventListener('keydown', skip, { once: true });
  tl.eventCallback('onComplete', () => {
    window.removeEventListener('pointerdown', skip);
    window.removeEventListener('keydown', skip);
  });
  return () => {
    tl.kill();
    echoEls.forEach((e) => e.remove());
    window.removeEventListener('pointerdown', skip);
    window.removeEventListener('keydown', skip);
  };
}
