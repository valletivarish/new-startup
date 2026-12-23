/*
  The hero's silk ribbon, ported from the emailed landing page (nexstopp-landing-from-email, js/hero.js):
  one WebGL mesh of 46 threads of light (2D canvas fallback). It breathes with the sample call's
  loudness peaks while silent, follows the real audio level while the call plays, parts around the
  pointer, and can be flattened, fanned and whipped in by the intro.
*/
import { PEAKS } from './peaks';

const N = 46;
const SEG = 110;
const CALL_LEN = 88.54;
const VIOLET = [150, 118, 255];

export interface Ribbon {
  /** Live state, tweened by the intro: fan (0 one thread, 1 silk), morph (0 flat, 1 resting), reach, whip. */
  S: RibbonState;
  layout(): void;
  draw(): void;
  start(): void;
  stop(): void;
  /** Called every frame with the seconds since the last one; returns the voice level for others (the meter). */
  destroy(): void;
}

export interface RibbonState {
  w: number;
  h: number;
  dpr: number;
  t: number;
  fan: number;
  morph: number;
  flatY: number;
  px: number;
  py: number;
  part: number;
  level: number;
  amp: number;
  visible: boolean;
  running: boolean;
  /** Reduced motion: drawn once, never animated. */
  frozen: boolean;
  pulse: number;
  band: [number, number];
  reach: number;
  whip: number;
  /** 0 paper threads with a violet end (the hero), 1 all violet: the live demo while HRVoice speaks. */
  tint: number;
}

const peakAt = (t: number) => {
  const f = ((Math.abs(t) % CALL_LEN) / CALL_LEN) * PEAKS.length;
  const i = Math.floor(f) % PEAKS.length;
  const j = (i + 1) % PEAKS.length;
  const a = PEAKS[i] ?? 0.4;
  const b = PEAKS[j] ?? 0.4;
  return a + (b - a) * (f - i);
};

export function createRibbon(opts: {
  canvas: HTMLCanvasElement;
  hero: HTMLElement;
  stage: HTMLElement;
  /** The current voice level from the audio, 0 to 1, or null while the call isn't playing. */
  audioLevel: () => number | null;
  /** Each frame, after the ribbon moves: the level for the meter bars. */
  onFrame?: (S: RibbonState, dt: number) => void;
  finePointer: boolean;
  /** The ribbon has a box of its own with no text over it: it fills that box at any width. */
  band?: boolean;
}): Ribbon {
  const { canvas: cv, hero, stage, audioLevel, onFrame, finePointer, band = false } = opts;
  const S: RibbonState = {
    w: 0,
    h: 0,
    dpr: 1,
    t: 0,
    fan: 1,
    morph: 1,
    flatY: 0,
    px: -9999,
    py: -9999,
    part: 0,
    level: 0,
    amp: 0,
    visible: true,
    running: false,
    frozen: false,
    pulse: 0,
    band: [0, 0],
    reach: 1,
    whip: 0,
    tint: 0,
  };

  let gl: WebGLRenderingContext | null = null;
  let data = new Float32Array(0);
  let uRes: WebGLUniformLocation | null = null;

  function layout() {
    const r = hero.getBoundingClientRect();
    const st = stage.getBoundingClientRect();
    S.dpr = Math.min(window.devicePixelRatio || 1, 2);
    S.w = r.width;
    S.h = r.height;
    cv.width = Math.round(S.w * S.dpr);
    cv.height = Math.round(S.h * S.dpr);
    // the ribbon never runs under text: it starts 48px below the buttons and stops 12px above the stage's foot
    S.band = band ? [8, S.h - 8] : [st.top - r.top + 48, st.bottom - r.top - 12];
    S.flatY = window.innerHeight / 2 - r.top;
    if (gl) gl.viewport(0, 0, cv.width, cv.height);
  }

  const wide = () => !band && S.w > 860;
  const hwMax = () =>
    wide() ? Math.min(84, S.h * 0.09) : Math.max(14, Math.min(66, (S.band[1] - S.band[0]) * 0.3));
  // resting centreline: low on the left, rising behind the text group, settling high on the right
  function centreY(u: number, t: number) {
    if (wide()) {
      const H = S.h;
      const k = [
        [0, 0.88],
        [0.3, 0.84],
        [0.55, 0.7],
        [0.78, 0.55],
        [1, 0.46],
      ] as const;
      let i = 0;
      while (i < k.length - 2 && u > k[i + 1]![0]) i++;
      const p = (u - k[i]![0]) / (k[i + 1]![0] - k[i]![0]);
      const e = p * p * (3 - 2 * p);
      return H * (k[i]![1] + (k[i + 1]![1] - k[i]![1]) * e) + Math.sin(u * 5.2 + t * 0.35) * H * 0.012;
    }
    const [a, b] = S.band;
    const m = hwMax() * 0.85;
    const lo = a + m;
    const hi = b - m;
    const H = Math.max(1, hi - lo);
    if (band) return lo + H * (0.5 + 0.34 * Math.cos(u * Math.PI * 1.15 + 0.15) + 0.1 * Math.sin(u * 5.2 + t * 0.35));
    const n =
      0.55 +
      0.3 * Math.sin(u * Math.PI * 1.6 + 0.9) -
      0.28 * Math.exp(-Math.pow((u - 0.74) / 0.16, 2)) +
      0.06 * Math.sin(u * 5.2 + t * 0.35);
    return lo + H * Math.min(1, Math.max(0, n));
  }
  const halfWidth = (u: number) => hwMax() * (0.3 + 0.7 * Math.sin(Math.PI * Math.min(1, Math.max(0, u * 1.04))));
  const twistAt = (u: number, t: number) =>
    1.25 * Math.sin(u * Math.PI * 1.7 - t * 0.22) + 0.5 * Math.sin(u * Math.PI * 3.3 + t * 0.17);
  const ys = new Float32Array((SEG + 1) * N);
  const zs = new Float32Array((SEG + 1) * N);
  const xs = new Float32Array(SEG + 1);

  function compute() {
    const t = S.t;
    const W = S.w;
    const m = S.morph;
    const fan = S.fan;
    const amp = S.amp;
    for (let j = 0; j <= SEG; j++) {
      const u = j / SEG;
      const x = -40 + (W + 80) * u;
      xs[j] = x;
      const c = centreY(u, t) * m + S.flatY * (1 - m);
      const hw = halfWidth(u) * fan;
      const ph = twistAt(u, t);
      const env = Math.sin(Math.PI * u);
      const rip = amp * env * Math.sin(u * 26 - t * 6.5) + S.whip * Math.sin(u * 9 - S.whip * 0.25) * (1 - u * 0.5);
      for (let k = 0; k < N; k++) {
        const s = (k / (N - 1)) * 2 - 1;
        let y = c + s * hw * Math.cos(ph) + rip * (0.55 + 0.45 * Math.cos(s * 2.4 + t));
        if (S.part > 0.001) {
          // threads part around the pointer
          const dx = x - S.px;
          const dy = y - S.py;
          const d2 = dx * dx + dy * dy;
          if (d2 < 160 * 160) {
            const g = Math.exp(-d2 / (2 * 60 * 60));
            y += Math.sign(dy || s) * g * 26 * S.part;
          }
        }
        ys[j * N + k] = y;
        zs[j * N + k] = s * Math.sin(ph);
      }
    }
  }

  // colour and light for thread k at sample j: depth, a specular where the surface turns, two travelling
  // glints, faded ends, and paper turning violet only at the far right
  function shade(k: number, j: number, out: Float32Array) {
    const s = (k / (N - 1)) * 2 - 1;
    const u = j / SEG;
    const core = Math.exp(-s * s * 1.6);
    const z = zs[j * N + k] ?? 0;
    const ph = twistAt(u, S.t);
    const spec = Math.pow(0.5 + 0.5 * Math.cos(ph - 0.9 + s * 0.35), 5);
    const g = ((S.t * 0.045 + k * 0.003) % 1.3) - 0.15;
    const g2 = ((S.t * 0.11 + 0.5) % 1.3) - 0.15;
    const glint =
      Math.exp(-Math.pow((u - g) / 0.07, 2)) * 0.7 + Math.exp(-Math.pow((u - g2) / 0.05, 2)) * 0.55 * (0.6 + S.pulse);
    const edge = Math.max(0, Math.min(1, u / 0.14, (1 - u) / 0.14, (S.reach * 1.3 - u) / 0.3));
    let a = (0.07 + 0.2 * core) * (0.4 + 0.6 * (z * 0.5 + 0.5)) * (0.5 + 1.15 * spec + glint) * edge;
    a *= (1.3 + 0.4 * S.pulse) * (1 + 1.6 * S.tint); // violet light is dimmer than paper
    if (S.fan < 1) a *= 0.15 + 0.85 * S.fan + (1 - S.fan) * (k === N >> 1 ? 2.5 : 0);
    const tint = Math.max(S.tint, Math.max(0, (u - 0.8) / 0.2) * 0.55);
    out[0] = (244 + (VIOLET[0]! - 244) * tint) / 255;
    out[1] = (239 + (VIOLET[1]! - 239) * tint) / 255;
    out[2] = (230 + (VIOLET[2]! - 230) * tint) / 255;
    out[3] = Math.min(1, a);
  }

  try {
    gl = cv.getContext('webgl', { alpha: true, premultipliedAlpha: true, antialias: true });
  } catch {
    gl = null;
  }
  if (gl) {
    const g = gl;
    const sh = (type: number, src: string) => {
      const o = g.createShader(type)!;
      g.shaderSource(o, src);
      g.compileShader(o);
      return o;
    };
    const prog = g.createProgram()!;
    g.attachShader(
      prog,
      sh(
        g.VERTEX_SHADER,
        'attribute vec2 p;attribute float e;attribute vec4 c;uniform vec2 res;varying vec4 v;varying float ve;void main(){vec2 q=p/res*2.-1.;gl_Position=vec4(q.x,-q.y,0.,1.);v=c;ve=e;}',
      ),
    );
    g.attachShader(
      prog,
      sh(
        g.FRAGMENT_SHADER,
        'precision mediump float;varying vec4 v;varying float ve;void main(){float s=1.-ve*ve;float a=v.a*s;gl_FragColor=vec4(v.rgb*a,a);}',
      ),
    );
    g.linkProgram(prog);
    if (!g.getProgramParameter(prog, g.LINK_STATUS)) gl = null;
    else {
      g.useProgram(prog);
      const aP = g.getAttribLocation(prog, 'p');
      const aE = g.getAttribLocation(prog, 'e');
      const aC = g.getAttribLocation(prog, 'c');
      uRes = g.getUniformLocation(prog, 'res');
      g.bindBuffer(g.ARRAY_BUFFER, g.createBuffer());
      data = new Float32Array((N + 1) * ((SEG + 1) * 2 + 2) * 7);
      g.enableVertexAttribArray(aP);
      g.enableVertexAttribArray(aE);
      g.enableVertexAttribArray(aC);
      g.vertexAttribPointer(aP, 2, g.FLOAT, false, 28, 0);
      g.vertexAttribPointer(aE, 1, g.FLOAT, false, 28, 8);
      g.vertexAttribPointer(aC, 4, g.FLOAT, false, 28, 12);
      g.enable(g.BLEND);
      g.blendFuncSeparate(g.ONE, g.ONE, g.ZERO, g.ONE); // additive light, alpha stays 1
      cv.style.mixBlendMode = 'screen';
    }
  }

  const col = new Float32Array(4);
  function drawGL(g: WebGLRenderingContext) {
    let o = 0;
    const put = (x: number, y: number, e: number, r: number, gg: number, b: number, a: number) => {
      data[o++] = x;
      data[o++] = y;
      data[o++] = e;
      data[o++] = r;
      data[o++] = gg;
      data[o++] = b;
      data[o++] = a;
    };
    // one triangle strip per thread, stitched with degenerate vertices into a single mesh
    const strip = (getY: (j: number) => number, getW: (j: number) => number, getC: (j: number) => void) => {
      for (let j = 0; j <= SEG; j++) {
        const y = getY(j);
        const w = getW(j);
        getC(j);
        if (j === 0) put(xs[0]!, y - w, -1, 0, 0, 0, 0);
        put(xs[j]!, y - w, -1, col[0]!, col[1]!, col[2]!, col[3]!);
        put(xs[j]!, y + w, 1, col[0]!, col[1]!, col[2]!, col[3]!);
        if (j === SEG) put(xs[j]!, y + w, 1, 0, 0, 0, 0);
      }
    };
    const mid = N >> 1;
    const px = 1 / S.dpr;
    for (let k = 0; k < N; k++) {
      const core = Math.exp(-Math.pow((k / (N - 1)) * 2 - 1, 2) * 1.6);
      const w = Math.max(px, 0.55 + 0.45 * core);
      strip(
        (j) => ys[j * N + k]!,
        () => w,
        (j) => shade(k, j, col),
      );
    }
    // a soft bloom along the centre of the bundle
    strip(
      (j) => ys[j * N + mid]!,
      (j) => 6 + 26 * S.fan * Math.sin((Math.PI * j) / SEG),
      (j) => {
        shade(mid, j, col);
        col[3] = 0.07 * Math.min(1, Math.sin((Math.PI * j) / SEG) * 2) * (0.4 + 0.6 * S.fan);
      },
    );
    g.clearColor(0, 0, 0, 1); // opaque black + CSS screen blend = additive light over the page
    g.clear(g.COLOR_BUFFER_BIT);
    g.uniform2f(uRes, S.w, S.h);
    g.bufferData(g.ARRAY_BUFFER, data.subarray(0, o), g.DYNAMIC_DRAW);
    g.drawArrays(g.TRIANGLE_STRIP, 0, o / 7);
  }
  const ctx = gl ? null : cv.getContext('2d');
  function draw2D(c: CanvasRenderingContext2D) {
    c.setTransform(S.dpr, 0, 0, S.dpr, 0, 0);
    c.clearRect(0, 0, S.w, S.h);
    c.globalCompositeOperation = 'lighter';
    for (let k = 0; k < N; k++) {
      const g = c.createLinearGradient(-40, 0, S.w + 40, 0);
      for (let q = 0; q <= 16; q++) {
        shade(k, Math.round((q / 16) * SEG), col);
        g.addColorStop(
          q / 16,
          `rgba(${(col[0]! * 255) | 0},${(col[1]! * 255) | 0},${(col[2]! * 255) | 0},${col[3]!.toFixed(3)})`,
        );
      }
      c.strokeStyle = g;
      c.lineWidth = 1;
      c.beginPath();
      for (let j = 0; j <= SEG; j++) {
        if (j) c.lineTo(xs[j]!, ys[j * N + k]!);
        else c.moveTo(xs[j]!, ys[j * N + k]!);
      }
      c.stroke();
    }
    c.globalCompositeOperation = 'source-over';
  }
  function draw() {
    if (!S.w) return;
    compute();
    if (gl) drawGL(gl);
    else if (ctx) draw2D(ctx);
  }

  let last = performance.now();
  let raf = 0;
  function frame(now: number) {
    if (!S.running) return;
    const dt = Math.max(0, Math.min(0.05, (now - last) / 1000));
    last = now;
    S.t += dt;
    const live = audioLevel();
    if (live !== null) {
      S.level += (live - S.level) * 0.35;
      S.amp += (4 + S.level * (band ? 56 : 34) - S.amp) * 0.25;
    } else {
      const p = peakAt(S.t);
      S.level += (p * 0.35 - S.level) * 0.08;
      S.amp += (3 + p * 10 - S.amp) * 0.05;
    }
    S.pulse +=
      ((live !== null ? S.level * 1.4 : 0.5 + 0.5 * Math.sin(S.t * 1.7) * Math.sin(S.t * 0.63 + 1)) - S.pulse) * 0.12;
    if (!Number.isFinite(S.pulse)) S.pulse = 0;
    if (!Number.isFinite(S.amp)) S.amp = 2;
    if (!Number.isFinite(S.level)) S.level = 0;
    if (S.fan >= 1 && S.morph >= 1) S.part += ((finePointer && S.px > -999 ? 1 : 0) - S.part) * 0.08;
    onFrame?.(S, dt);
    draw();
    raf = requestAnimationFrame(frame);
  }
  function start() {
    if (S.frozen || S.running || !S.visible || document.hidden) return;
    S.running = true;
    last = performance.now();
    raf = requestAnimationFrame(frame);
  }
  function stop() {
    S.running = false;
    cancelAnimationFrame(raf); // a hidden tab keeps the queued frame: without this every return adds a loop
  }

  const seen = new IntersectionObserver((es) => {
    S.visible = es[0]?.isIntersecting ?? true;
    if (S.visible) start();
    else stop();
  });
  seen.observe(hero);
  const onVis = () => (document.hidden ? stop() : start());
  document.addEventListener('visibilitychange', onVis);
  let rt = 0;
  const onResize = () => {
    window.clearTimeout(rt);
    rt = window.setTimeout(() => {
      layout();
      draw();
    }, 120);
  };
  window.addEventListener('resize', onResize);
  const onMove = (e: PointerEvent) => {
    const r = hero.getBoundingClientRect();
    S.px = e.clientX - r.left;
    S.py = e.clientY - r.top;
  };
  const onLeave = () => {
    S.px = -9999;
    S.py = -9999;
  };
  hero.addEventListener('pointermove', onMove);
  hero.addEventListener('pointerleave', onLeave);

  return {
    S,
    layout,
    draw,
    start,
    stop,
    destroy() {
      stop();
      seen.disconnect();
      document.removeEventListener('visibilitychange', onVis);
      window.removeEventListener('resize', onResize);
      hero.removeEventListener('pointermove', onMove);
      hero.removeEventListener('pointerleave', onLeave);
    },
  };
}
