# Nexstopp landing page: explanation

> **Final state (13 Nov 2026).** A static one-page site (no build step) in `site/`. It opens with a name-agnostic intro of about 3 s: a voice line becomes "The first call,", the phrase splits and recomposes on the buzz, a violet flood follows, and a circle reveal hands the phrase onto the headline. The hero after it is alive: a large headline group, a bright audio-reactive silk ribbon, a typing live call card, cursor depth and a scroll-out. Below it are eight one-screen sections on a 12-column grid, each with a scroll moment: a pinned sample-call story, paper/ink clip-path wipes, a threading line, springy reveals, agent rows that light up, a ₹20 count and a close with the ribbon returning. Checked in real Chrome at 390 (touch) to 1920 wide with no console errors; touch uses native scrolling and reduced motion gives a static page.
>
> **Placeholders to replace before launch:**
> - **Logo / brand name:** the text "nexstopp" in the header and footer (`[data-brand]`, marked `PLACEHOLDER brand name`). The intro never uses it.
> - **Videos:** four other companies' public demos in the Videos section (marked "Placeholder videos"). Swap `data-provider` / `data-id` and the thumbnails.
> - **Social links:** Instagram, YouTube and X (`href="#"`, marked Placeholder). LinkedIn is real.
> - **"Marketing calls" product name** in Agents (marked "Placeholder name").

## Overview
A static, one-page landing site for Nexstopp's AI voice agents (HRVoice live; CustomerVoice, SalesVoice and ReceptionVoice coming soon).
Dark "alive" direction: night ground (#0E0C0B) with a paper glow, a faint violet haze and grain; Satoshi headlines in sentence case; Geist body.
Violet #6B3BFF is used only on the "Create account" buttons and in the intro flood. All copy comes from the live nexstopp.com site.
Facts used: ₹20 per completed call + 18% GST; calls 9am–8pm IST; the 83-second sample call is a real recording.

## File structure
```
site/
  index.html          markup for intro, header, hero and all sections
  css/style.css       base tokens, header, buttons, menu (pruned to the rules the page uses)
  css/hero2.css       hero + intro (layout B is the last block in the file)
  css/page3.css       layout system + every section below the hero + footer
  js/hero.js          WebGL silk ribbon, live call card, hero sample-call button, the intro timeline (GSAP)
  js/main.js          header, mobile menu, pause-motion, pinned sample-call story, videos, calculator,
                      threading line, paper flips, springy reveals, Lenis smooth scroll
  js/peaks.js         waveform peaks of the sample call
  assets/audio/sample-call.mp3, assets/img/* (grain, favicon, video thumbnails)
```
Libraries from CDN: GSAP 3.13 (intro only) and Lenis 1.3. Fonts: Satoshi (Fontshare), Geist and Geist Mono (Google Fonts).

## Design system
- Grid: 12 columns, outer margin `clamp(20px, 4.4vw, 72px)` (same for hero and sections), gutter `clamp(16px, 1.7vw, 24px)`.
- Each section is one screen (`min-height: 100svh` on desktop): headline band at the top, one focal object anchored below; nothing floats.
- Type: hero H1 `clamp(60px, min(7.4vw, 14.5vh), 168px)`; section H2 `clamp(44px, min(6.8vw, 12vh), 124px)`; XL H2 for the close; lede 17–21px.
  Sizes scale with height as well as width so laptops (1280x720, 1366x768) fit.
- Colours: night #0E0C0B, paper #F4EFE6, ink #141210, card #171412, violet #6B3BFF (CTA only), hover #5A2EE8.
- No small grey helper lines, eyebrow labels or footnotes (owner rule).

## Hero (layout B)
Headline, lede and the two buttons form one left-stacked group, vertically centred. The silk ribbon (46 threads, single WebGL mesh,
2D fallback) flows from low left to mid right, and the live call card sits on it at the right, cycling the real transcript lines
(and following the audio when the sample plays). The ribbon reacts to the pointer and to the audio level. No divider, nothing at the bottom edge.

## Intro beats (first visit only, ~3.3 s, skippable by click or key)
| time | beat |
|---|---|
| 0.00 | paper screen; a thick violet voice line draws across (0.5 s) |
| 0.45 | the line morphs into a baseline; "The first call," grows out of it letter by letter (back.out springs) |
| 1.05 | the line buzzes twice like a voice; the phrase splits word from word and snaps back (timings are before the 1.18 speed-up) |
| 1.35 | flood: dark-violet circle, then the violet "sun" rises from below, plus a paper echo ring |
| 1.50 | kinetic echoes: outlined copies of the phrase sweep in from both sides, then collapse into it |
| 1.62 | the phrase turns white and kicks; the line stretches edge to edge |
| 1.95 | circular reveal of the hero (hero scales 1.08 → 1); the phrase FLIPs exactly onto the headline's first line |
| 2.15 | the ribbon whips in (strong elastic) |
| 2.40 | the headline settles from a slight scale push |
| 2.42 | "handled for you" slams in character by character |
| 2.45–2.7 | nav, buttons (spring), lede, live card |
The intro is name-agnostic (the brand name is not final): it reads the phrase from the headline. Skipped on repeat visits
(sessionStorage `nx-intro2`), with `?noloader`, and under reduced motion (static final hero).

## Sections and motion
1. Sample call (ink): pinned for ~3 screens on desktop; the real transcript arrives line by line with the scroll, clock and progress bar; real player with waveform and seek. Unpinned on small screens / reduced motion.
2. HRVoice (paper): the paper opens from a rounded card to full bleed as it enters; headline + three capabilities left, the call-summary card right.
3. How it works (ink): headline + Create account; four step cards with springy pop-ins.
4. Agents (paper): a big type list; HRVoice Live, the rest Coming soon (dimmed).
5. Videos (ink): one lead video and three smaller ones (lite embeds, load on click).
6. Pricing (paper): a giant ₹20 that counts up, the calculator (before / with 18% GST), what you get, Create account.
7. FAQ (ink): sticky heading, accordion.
8. Close (ink + glow): centred "Start with one real job" and the buttons.
Throughout: one thick line threads through all sections, drawn by the scroll (blend mode difference, so it reads light on ink and dark on paper);
headings rise word by word; blocks rise with a spring. All scroll work runs in one rAF-throttled pass.

## Responsiveness
Checked at 390x844, 768x1024, 1024x768, 1280x720, 1366x768, 1440x900, 1536x864 and 1920x1080: no horizontal overflow, tap targets ≥ 44px
(one inline text link in the FAQ is smaller, as allowed for inline links). Breakpoints: 1180 (2-col steps, stacked videos), 1023 (single column, no pin),
860 (mobile hero and spacing), 640 (single-column cards).

## Accessibility
Semantic landmarks and headings, skip link, visible focus states, aria labels on the player, seek slider with value text, live card announces
only while the call plays, `prefers-reduced-motion` gives a static page (no intro, no pin, no reveals, the line fully drawn), a Pause motion toggle in the
footer, white labels on violet (5.68:1), content never hidden without JavaScript.

## How to run
Any static server, e.g. `cd site && python3 -m http.server 8765`, then open http://localhost:8765/ (add `?noloader` to skip the intro).
No build step.

## Placeholders to replace
- Brand name "nexstopp" in the header and footer (marked `PLACEHOLDER brand name`). Not animated anywhere.
- Videos section: four other companies' public demo videos (marked "Placeholder videos"). Swap `data-provider` / `data-id` and the thumbnail.
- "Marketing calls" product name (marked "Placeholder name").
- Instagram, YouTube and X links (`href="#"`, marked Placeholder).

## Final pass (v6)
- Laptop heights (≤820px tall, ≥1024px wide): HRVoice and Videos compress spacing and type so each fits one screen at 1280x720; the video grid has a fixed height (58vh) on desktop.
- 1600px+: larger H2 (up to 168px), XL H2 (up to 240px), lede 22px and larger card, list, FAQ and calculator type; Agents headline spans 9 columns.
- 641–1180px: the three smaller videos sit two-up with the last one full width.
- css/style.css pruned from 38.9 KB to 11.7 KB (rules that match nothing on the page removed; state, hover and focus rules kept).

## Last polish (v7)
- Intro: the ribbon whips in harder (elastic, 72px), and the headline settles from a 3.5% scale push as "handled for you" slams in.
- 1920x1080: the Agents section now fits exactly one screen.

## Intro v6 (final)
- The whole storyboard runs 18% faster (timeScale 1.18): about 2.8 s to the landed hero, ~4.5 s including page load.
- Kinetic beat synced to the buzz (1.05): the phrase splits word from word ("The" kicks left, "call," kicks right, "first" lifts), the phrase dips to 90%, then everything snaps back with a back.out(3) spring.
- Scale punch on the flood: the white phrase kicks to 120% as the violet sun hits, then settles before it lands on the headline.
- Same handoff: the circle reveal and the FLIP of the phrase onto the headline's first line; reduced motion and repeat visits skip the intro.

## Hero v8 (after the intro)
- Bigger presence: the headline spans 9 columns at `clamp(64px, min(8.8vw, 16.4vh), 190px)` (210px cap from 1500px wide); the live card moves to columns 10-12 beside the lede and buttons, riding the ribbon.
- Ribbon energy: about 30% brighter, an idle "breathing" pulse (or the real audio level while the sample plays), a second faster glint running its length, and more idle motion.
- Live card: each transcript line is typed in with a caret; the card's border brightens while typing; the meter bars move with the pulse.
- Depth: on fine pointers the text group and the live card drift in opposite directions with the cursor (10-16px).
- Scroll-out: as you scroll, the hero text rises and fades, the ribbon scales up and the background drifts, handing over to the pinned sample-call story.
- All of it is off under reduced motion.

## Scroll moments v9
- Headings: masked word-by-word rise (all sections).
- Story: pinned; the transcript plays line by line with the scroll.
- HRVoice: the paper opens from a rounded card on the way in and closes back to a card on the way out (clip-path), so ink and paper hand over as wipes; the summary card's four answers arrive in order.
- How it works and Videos: cards rise with a spring, staggered.
- Agents: each row lights up (and slides into place) as the line passes it; Coming soon rows stay dimmer than HRVoice.
- Pricing: ₹20 counts up in 360 ms with a hard landing on 20, so no still frame lingers on a wrong value.
- FAQ: rows rise in sequence.
- Close: the headline grows from 82% to full size with the scroll and a silk ribbon (28 SVG threads) returns behind it, drifting slowly.
- Everything animates transform and opacity only (plus the paper clip-path); all of it is off under reduced motion.

## Mobile and tablet v10
- Checked with Chrome mobile emulation (390x844, touch, DPR 3) and at 768x1024 and 1024x768: no overflow, no tap target under 44px, no console errors.
- Touch devices keep native scrolling (Lenis runs only on fine pointers), so nothing fights the finger; the sample-call pin uses CSS sticky (active from 1024px wide and 640px tall) and never traps the scroll.
- Phone hero: the stage band grows with the height and the live card overlaps the ribbon (frosted), so the ribbon reads as the voice feeding the card.
- 600-860px: larger headline (up to 90px), buttons side by side, live card capped at 560px and aligned right; section headings 56-88px.
- Pricing count now starts the moment the number enters, so no frame shows ₹0 for long.

## Known weak spots
- Headless Chromium with SwiftShader shows a one-off ~0.5 s stall about 1 s after load (a test-environment artefact; real Chrome is smooth).
