'use client';

import type Gsap from 'gsap';
import { useEffect } from 'react';
import type { runIntro as RunIntro } from './motion/intro';
import type { initPageMotion as InitPageMotion } from './motion/page';
import type { createRibbon as CreateRibbon } from './motion/ribbon';

/**
 * Runs the landing page's motion, ported from the emailed page: the first-visit intro, the hero's silk
 * ribbon (with the call's audio level), and the scroll motion below. Reduced motion gets the still
 * page: the ribbon drawn once, the thread fully drawn, no intro, no reveals.
 */
export function LandingMotion() {
  useEffect(() => {
    let dispose: (() => void) | undefined;
    let gone = false;
    // the motion code loads after the page, so the first paint and the buttons don't wait for it
    void Promise.all([
      import('gsap'),
      import('./motion/intro'),
      import('./motion/page'),
      import('./motion/ribbon'),
    ]).then(([{ default: gsap }, { runIntro }, { initPageMotion }, { createRibbon }]) => {
      if (!gone) dispose = start(gsap, runIntro, initPageMotion, createRibbon);
    });
    return () => {
      gone = true;
      dispose?.();
    };
  }, []);
  return null;
}

type Mods = [typeof Gsap, typeof RunIntro, typeof InitPageMotion, typeof CreateRibbon];

function start(...[gsap, runIntro, initPageMotion, createRibbon]: Mods): (() => void) | undefined {
  {
    const html = document.documentElement;
    const root = document.querySelector<HTMLElement>('.lp');
    const hero = root?.querySelector<HTMLElement>('[data-hero]');
    const canvas = root?.querySelector<HTMLCanvasElement>('[data-silk]');
    const stage = root?.querySelector<HTMLElement>('[data-stage]');
    const h1 = root?.querySelector<HTMLElement>('[data-h1]');
    const audio = root?.querySelector<HTMLAudioElement>('audio');
    if (!root || !hero || !canvas || !stage || !h1) return;
    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    paintGrain(root.querySelector<HTMLCanvasElement>('[data-grain]'));
    const finePointer = window.matchMedia('(hover: hover) and (pointer: fine)').matches;
    const cleanups: (() => void)[] = [];

    // The headline's words rise from a line mask; screen readers get the plain sentence.
    h1.setAttribute('aria-label', (h1.textContent ?? '').replace(/\s+/g, ' ').trim());
    h1.querySelectorAll<HTMLElement>('.ln').forEach((ln) => {
      const words = (ln.textContent ?? '').trim().split(/\s+/);
      ln.textContent = '';
      ln.setAttribute('aria-hidden', 'true');
      words.forEach((w, i) => {
        const s = document.createElement('span');
        s.className = 'wd';
        s.textContent = w;
        ln.appendChild(s);
        if (i < words.length - 1) ln.appendChild(document.createTextNode(' '));
      });
    });

    // The call's real audio level, once it plays (the analyser is made on the first play).
    let analyser: AnalyserNode | null = null;
    let actx: AudioContext | null = null;
    let buf = new Uint8Array(0);
    const ensureAnalyser = () => {
      if (analyser || !audio) return;
      try {
        actx = new AudioContext();
        const src = actx.createMediaElementSource(audio);
        analyser = actx.createAnalyser();
        analyser.fftSize = 1024;
        buf = new Uint8Array(analyser.fftSize);
        src.connect(analyser);
        analyser.connect(actx.destination);
      } catch {
        analyser = null;
      }
      if (actx?.state === 'suspended') void actx.resume();
    };
    audio?.addEventListener('play', ensureAnalyser);
    cleanups.push(() => audio?.removeEventListener('play', ensureAnalyser));
    const audioLevel = () => {
      if (!audio || audio.paused || !analyser) return null;
      analyser.getByteTimeDomainData(buf);
      let sum = 0;
      for (const b of buf) sum += ((b - 128) / 128) ** 2;
      return Math.min(1, Math.sqrt(sum / buf.length) * 3.2);
    };

    const ribbon = createRibbon({
      canvas,
      hero,
      stage,
      audioLevel,
      finePointer,
      onFrame: (S) =>
        root.querySelectorAll<HTMLElement>('.meter i').forEach((m, k) => {
          const v = 0.2 + Math.min(0.8, S.level * (1.4 + Math.sin(S.t * (7 + k * 2.3) + k) * 0.6));
          m.style.transform = `scaleY(${v.toFixed(3)})`;
        }),
    });
    // reduced motion: the ribbon is a still poster; set before the hero's observer can start its loop
    ribbon.S.frozen = reduce;
    cleanups.push(() => ribbon.destroy());
    cleanups.push(initPageMotion(root, reduce));

    let raf = 0;
    const boot = () => {
      ribbon.layout();
      if (reduce) {
        // the still poster: the ribbon drawn once
        html.classList.remove('lp-pre', 'lp-show-loader');
        ribbon.S.t = 6;
        ribbon.S.amp = 2;
        ribbon.draw();
        return;
      }
      if (html.classList.contains('lp-show-loader')) {
        // warm the ribbon and the compositor first; start once frames run smooth (900 ms at most)
        try {
          ribbon.draw();
        } catch {
          // the intro still runs
        }
        const t0 = performance.now();
        let lastF = t0;
        let good = 0;
        let n = 0;
        const settle = (now: number) => {
          const d = now - lastF;
          lastF = now;
          n++;
          good = d < 34 ? good + 1 : 0;
          if ((n > 2 && good >= 3) || now - t0 > 900) {
            const q = <T extends Element>(s: string) => root.querySelector<T>(s);
            cleanups.push(
              runIntro({
                gsap,
                ribbon,
                intro: q<HTMLElement>('[data-intro]')!,
                svg: q<SVGSVGElement>('[data-intro-svg]')!,
                path: q<SVGPathElement>('[data-intro-thread]')!,
                flood: q<HTMLElement>('[data-intro-flood]')!,
                mark: q<HTMLElement>('[data-intro-mark]')!,
                h1,
                heroBits: [canvas, q('[data-hero-bg]')!],
                nav: [q('.nav .logo')!, q('.nav ul')!, ...root.querySelectorAll('.nav .in, .nav .btn, .nav .menu')],
                ctas: [...root.querySelectorAll('.hero [data-in="cta"]')],
                lede: q('.hero [data-in="lede"]'),
                onDone: () => undefined,
              }),
            );
          } else raf = requestAnimationFrame(settle);
        };
        raf = requestAnimationFrame(settle);
      } else {
        html.classList.remove('lp-pre');
        ribbon.start();
      }
    };
    // start after the fonts, so the intro's first beats don't stutter
    let booted = false;
    const once = () => {
      if (booted) return;
      booted = true;
      raf = requestAnimationFrame(boot);
    };
    void document.fonts.ready.then(() => window.setTimeout(once, 60));
    const safety = window.setTimeout(once, 2200);

    return () => {
      cancelAnimationFrame(raf);
      window.clearTimeout(safety);
      cleanups.forEach((c) => c());
      html.classList.remove('lp-pre', 'lp-show-loader');
      void actx?.close();
    };
  }
}

/** The hero's film grain, drawn rather than loaded, so the largest paint is the headline, not a texture. */
function paintGrain(c: HTMLCanvasElement | null) {
  const ctx = c?.getContext('2d');
  if (!c || !ctx) return;
  const tile = document.createElement('canvas');
  tile.width = tile.height = 160;
  const tctx = tile.getContext('2d');
  if (!tctx) return;
  const img = tctx.createImageData(160, 160);
  for (let i = 0; i < img.data.length; i += 4) {
    const v = Math.random() * 255;
    img.data[i] = img.data[i + 1] = img.data[i + 2] = v;
    img.data[i + 3] = 255;
  }
  tctx.putImageData(img, 0, 0);
  c.width = c.clientWidth;
  c.height = c.clientHeight;
  const pattern = ctx.createPattern(tile, 'repeat');
  if (!pattern) return;
  ctx.fillStyle = pattern;
  ctx.fillRect(0, 0, c.width, c.height);
}
