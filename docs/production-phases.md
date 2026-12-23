# HRVoice: road to production

This is the running record of how we get from where the product is now to a launch-ready nexstopp.com.
The founder asked on 13 Dec 2026 for a production-ready website, built in phases. Claude decides each phase,
reviews it before moving on, and keeps this file current.

Each phase ends with the same review: tests pass, every changed screen is checked on desktop and on a phone,
the copy follows `.claude/skills/website-copy/SKILL.md`, and the work is committed to main.

## Phase 1: Signed-in app that's clear and uncluttered (in progress; last item open)
- [x] First-visit tour
- [x] App colours match the site (violet)
- [x] Jobs page: no faded example, one calling-hours line, plain stats
- [x] Reports: plain empty state
- [x] Job People tab: no dead text or empty columns
- [x] Settings: grouped side menu, one job per page (Members and Roles split, Company documents on their own page)
- [x] No-jobs page: a single Create job button
- [x] People page: only filters that have people, a shorter subtitle
- [x] Top bar: doesn't repeat the page name
- [ ] Fix the valid findings from the four review agents (visual, UX/copy, landing, accessibility)

### Review findings to fix (from the 13 Dec review agents)
App visuals:
- [x] Job Set up: one left edge per card (drop the step circles), one Save footer for every card, Female/Male toggle at its own width, no repeated Draft/status chips
- [x] Card titles one size everywhere (17px inside cards, 20px only for sections outside cards)
- [x] Job header doesn't jump between Set up, People and Review
- [x] Sidebar: only the selected page is raised; workspace switcher and invite card go flat
- [x] Settings: Save footer only when something changed; shorter auto-advance label, no On/Off word; one heading on Company documents
- [x] Empty states: right icon per page, one container rule
- [x] Top bar controls in one style; no 0 count pills; Next step links quiet until hover
- [x] Phone Settings row: open tab scrolls into view without cutting the first tab
App UX and copy:
- [x] Test-call panel says test calls are free (it said "paid call minutes", against pricing and terms)
- [x] New sign-ups see the setup checklist even with the sample job; one Create button
- [x] Calling-hours strip only once a calling number is connected
- [x] Activity log, access levels, Add people menu, questions fallback, Reports note and requirement labels in plain words
- [x] Tour: ends on the sample job with a Hear a test call button (and Not now); steps whose part isn't on screen are left out, so a new sign-up sees 7
- [x] Person panel: when calls are test-only, the test call comes before the disabled phone card; the leftover glass face on the test-call card is now a plain icon
- [x] "Before you call" box: says how many steps are left; status isn't a fake step; says calls work in any status and Closed stops careers-page applicants (checked in the API)
- [x] Careers form button says what it gives you; spreadsheet upload has a downloadable example, "Preview rows" and "Cancel" (the careers form was already its own card)
- [x] One definition of a completed call everywhere, matching the billing code (answered, spoke, 20 seconds or more)
- [x] Look into the ~24 "422" responses seen while loading the sample job's tabs (not reproduced on a fresh sign-up: no 4xx at all)
Accessibility (13 Dec review, all fixed):
- [x] Settings cards stay one column until wide screens (they squeezed at 768–1100 beside the new side menu)
- [x] Nothing overflows at 320px (Job Set up grids, Activity dates and filter, long names wrap)
- [x] Tour: the rest of the app is inert while it's open, keys only act inside it, focus returns on close, no live region on the overlay
- [x] Step numbers read as "Step n"; the account menu has a name
Landing (goes with Phase 3):
- [ ] Calling number / KYC copy matches the shared-number decision (how-it-works, FAQ)
- [x] Languages FAQ: the 11 languages are real (own call engine); dropped the "Urdu is weaker" line. Note: the copy standard still says "English calls today", which is out of date
- [x] Sample-call card gets a visible heading ("Hear a sample screening call") and lands below the nav
- [x] A slice of the call card above the fold: decided no. The hero and its intro must match the emailed page, so the layout stays
- [x] How it works step 2 reuses the Bring candidates words; "Take the call yourself in your browser"; Waiting tag; Priya's full name
- [x] Products: coming-soon names smaller, lede says only HRVoice is open today
- [x] Section order and the 2x2 Bring candidates grid: decided no, for the same reason
- [x] Pricing number doesn't look like a text box; result rows only lightly dimmed before the line reaches them
- [x] Scroll line: checked at 1440; it draws fully and ends beside Hear a sample call, as designed
- [x] Phone: chat button hides while scrolling down, back on scroll up
- [x] Phone: shorter How it works (number beside the title, first two previews hidden)
- [x] Phone: footer Developers link: checked at 375, the Account column and its Developers link show

## Phase 2: Every core flow works end to end
Sign up, sign in, reset password, accept an invite, create a job, add candidates, start calls, hear a test call,
review answers, decide, and export. Run the e2e suite (`apps/web/e2e`) against the local stack, fix what breaks,
and add a check for any flow that has none. Every error and empty state gets plain words and a way forward.

## Phase 3: The public site
Home, developers, privacy and terms are read for accuracy against what the product really does (no invented
features, customers or numbers). Add SEO basics: titles, descriptions, social cards, sitemap, robots. Check
performance (Lighthouse on phone) and accessibility on every public page.

## Phase 4: Production hardening
Security review of the API (auth, workspace isolation, rate limits, uploads), error monitoring and alerts,
database backups and a restore test, the transactional emails, and a production smoke test after deploy.

Production setup, done 22 Dec 2026 (how-to and proof in [deploy.md](deploy.md)):
- [x] Database role passwords come from `POSTGRES_APP_PASSWORD` / `POSTGRES_MIGRATOR_PASSWORD` on first boot; how to rotate on an existing database
- [x] `.env.example` lists every key the API and voice service read; the gcp overlay passes them; `scripts/check-env.mjs` fails otherwise (and runs in CI)
- [x] The API refuses to start in production with the own voice loop on and no public `VOICE_PUBLIC_URL`, no `VOICE_INTERNAL_TOKEN`, or recording without `RECORDINGS_BUCKET`
- [x] Email comes from `SMTP_URL` / `EMAIL_FROM`; mailpit is a staging-only profile; `scripts/ops-check.mjs` fails if production points at it
- [x] Daily database backup to a bucket with pruning and a failure signal, a restore script, and a real restore test that passed (code done; the bucket does not exist yet)
- [x] Voice container has a healthcheck, a restart policy and a public `/voice-health`; the Google credentials check is written down
- [x] CI runs lint, web tests, voice tests, the env check, the restore test and a non-blocking dependency audit
- [x] Deploy, rollback, uptime checks and smoke test written down ([deploy.md](deploy.md))
- [ ] Create the buckets, the cron entry and the uptime checks on the real project (needs founder go-ahead, checklist 7 and 8)
- [ ] Clear the dependency audit findings, then make the audit block the build (92 reported on 22 Dec 2026, 8 critical)
- [ ] Back up the `platform-storage` volume (uploaded knowledge documents) or move documents to a bucket

## Phase 5: Launch (needs the founder)
Only the founder can do these. The one-page list, with where to do each and what to send back, is
[launch-checklist.md](launch-checklist.md): the calling number pool with the provider (account and KYC), a higher
Gemini rate limit on Vertex (now 10 requests a minute), the email sending account and domain records, the payment
account, the GST number, the legal company details for the privacy policy and terms, approval of the storage buckets,
and the go-ahead to push and deploy.

## Open product gap
The 13 Dec decision is a shared HRVoice number pool with no customer KYC (memory: calling-identity). The app and
site still describe a per-company calling number with KYC (landing How it works and FAQ, Settings > Calling,
the setup checklist, sign-up text). The copy changes only once the pool is built, so the site never promises
something that doesn't work yet. The pool is built (commit fbea77d: Plivo and Exotel behind one router, round-robin caller IDs, `PLIVO_PHONE_NUMBERS`); what is left is buying the numbers (Phase 5, launch checklist item 1) and the copy change once they exist.

## Decisions log
- 13 Dec 2026: Browser test calls are free (pricing, FAQ and terms agree); the test-call panel was wrong.
- 13 Dec 2026: Settings follows the pattern people know from Slack, Linear and GitHub: a side menu split into
  Workspace and You, one job per page.

## Competition: CallKaro AI (callkaro.ai), checked 14 Dec 2026
General voice-AI agents for sales, support and booking (callkaro.com itself is a parked domain). Their own claims:
100+ businesses, 16 logos (Spinny, Payoneer, Stanza Living), 6M+ calls a month, ~600 ms replies, 20+ languages, own
models. ₹4.5 per connected minute, sales-led onboarding. Nothing about hiring anywhere on their site or docs, but
their agents are configurable enough to add it quickly.

They're ahead on: a live demo on the homepage, integrations (HubSpot, LeadSquared, WhatsApp, Cal.com, Slack),
call handling (voicemail, "call me later" callbacks, retries, transfer), campaign controls, voice choice, named customers.
We're ahead on: hiring built in (questions per job, verdict against requirements, resume/spreadsheet/careers intake),
self-serve sign-up with free test calls, one simple price. Neither of us says anything about DPDP.

Plan, in order (decided 14 Dec):
- [x] Go live: updated landing on nexstopp.com, server running again on main
- [ ] Live demo on the homepage: a visitor plays the candidate in the browser, on a sample job (M)
- [ ] Retries for unanswered calls and "call me later" callbacks, voicemail handled (M): raises completed calls
- [ ] Data and privacy page: where data is stored, how long, recording consent, DPDP (S)
- [ ] Scenario templates for real jobs (e.g. delivery rider, telecaller, nurse, sales executive) and more natural
      voices: more voices, voice preview, speaking style (M)
- [ ] Results to Google Sheets and a webhook; WhatsApp follow-up after the call (M–L)
- [ ] Design-partner programme: free calls for a named logo and a quote, no invented customers (S, founder)
- [ ] Calling numbers bought for the shared pool (founder, Phase 5): needed before any paying customer
