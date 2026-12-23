# Nexstopp landing page (static build)

Static HTML, CSS and JS. No build step. GSAP 3.13 and Lenis 1.3.4 load from a CDN.

## Preview
```
cd site && python3 -m http.server 8765
# open http://localhost:8765/
# ?noloader skips the intro; the intro is also skipped on repeat visits (sessionStorage "nx-loaded") and under reduced motion
```

## Files
- `index.html`: the whole page (hero, sample call, HRVoice, how it works, agents, videos, pricing, FAQ, close, footer)
- `css/style.css`: tokens at the top (`--ink #141210`, `--paper #F4EFE6`, `--accent #6B3BFF`, motion easings and durations)
- `js/hero.js`: loader ("the call connects"), WebGL ribbon (audio-reactive, cursor bend, 2D canvas fallback), live transcript placards, play CTA that becomes a mini player, magnetic CTA, phone tilt
- `js/main.js`: header, mobile menu, hero phone video, sample-call player, video embeds, pricing calculator, scroll motion (GSAP and Lenis)
- `js/peaks.js`: 120 loudness peaks computed from the real sample-call MP3 (they drive the ribbon while idle)
- `assets/audio/sample-call.mp3`: the real 83-second sample call from nexstopp.com

## Palette (owner-approved palette 1)
Ink and paper do everything. `--accent` (violet) appears only on the `Create account` button, everywhere it repeats. The full rules are in `../design-spec.md` §2.

## Placeholders (swap before launch)
All video is PLACEHOLDER content from other companies, used only to show layout. Each embed has a `PLACEHOLDER` comment in `index.html`.

| YouTube ID | Title (channel) | Where |
|---|---|---|
| `UorNA5uuQjU` | Take2 AI Interviewer - Product Demo Video (MyTake2) | Hero phone loop (desktop and fine pointers only; mobile keeps the poster) and the lead card in #videos |
| `XneynoZTFyk` | AI phone support that actually sounds human: Meet Fin Voice (Fin) | #videos card 2, Support |
| `WJOL6IY8QoU` | Meet Sona, Quo's (formerly OpenPhone) new AI agent (Grow with Quo) | #videos card 3, Reception |
| `2fIXpHqRuBM` | This Voice AI Calls Your Leads Instantly – Watch It in Action! (Zubair Trabzada, AI Workshop) | #videos card 4, Sales leads |

Also placeholders:
- Footer Instagram, YouTube and X links (`href="#"`). LinkedIn is real.
- The name for the marketing-calls agent (it has no product name yet).

Embeds use youtube-nocookie.com and click-to-load facades. The hero loop uses `autoplay=1&mute=1&loop=1&playlist=ID&controls=0&playsinline=1`.

## Porting to nexstopp.com
The live site is a Next.js app. To ship this, bring it into that app rather than serving this folder:
- Move the markup into page components.
- Load `style.css` as a global stylesheet, or split it into CSS modules.
- Run `hero.js` and `main.js` from a client component in `useEffect`, and clean up on unmount (cancel the requestAnimationFrame loop, disconnect observers, close the AudioContext).
- Self-host the fonts with `next/font`.

Canonical and OG URLs already point to https://nexstopp.com/.

## Update (page 3, intro 4)
- Intro is name-agnostic: the voice line morphs into "The first call," which flies into the headline. The nav name is a PLACEHOLDER text span (`[data-brand]`).
- Everything below the hero uses css/page3.css (12 columns, margin = hero margin, one focal point per screen) and js/main.js (pinned sample-call story, threading line, paper flips, springy reveals, Lenis).
- Placeholders: the videos (other teams' demos), the "Marketing calls" product name, social links, brand name.
