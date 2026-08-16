# Civic rule debugger

A constructionist civics tool. A learner writes rules for a society; the tool
surfaces a specific person harmed by each rule; the learner debugs; over rounds
they extract transferable principles into a **field guide**. Built from the
`v0.html` seed per `SPEC.md` and `PLAN.md`.

Single file, no build step, multi-provider — BYO cloud key, on-device Gemini
Nano, or fully offline. **Open `index.html` in a browser** — that's the whole
app. `v0.html` is kept as the pinned seed/contract.

## Run it

- **Use it online:** https://toontalk.github.io/Rules-and-values-construction-kit/
  (GitHub Pages, deployed from `main`). Being https, voice dictation works there
  out of the box.
- **Just open it:** double-click `index.html` (works offline with the canned
  case bank — no key needed).
- **Or serve it:** `node server.js 3001` → http://localhost:3001
- **Go live, no key (desktop Chrome):** pick **Chrome built-in (Gemini Nano)**.
  It runs the model *on-device* — no key, no account, and nothing you type
  leaves your computer, which is the setting to use with a class. Chrome
  downloads the model once on your first round. If the browser has no built-in
  AI the app says so in the status bar and stays on the canned bank.
- **Go live with a cloud provider:** pick Anthropic / OpenAI / Gemini, paste an
  API key (stored only in your browser's `localStorage`), press **Save**.
- **Which engine is answering** is always named in the status bar under the
  header. Provider, model, roam and speech apply the instant you change them;
  only a *new API key* waits for Save, so a half-typed key never goes live.
  Selecting a provider with no key keeps you on the canned bank — and says so
  rather than claiming to be live.
- **Draft under evaluation:** `draft-childrens-rights.html` is the full app
  plus a fifth band, **children's rights (13+)** — protection vs autonomy,
  adults' authority vs the child's voice, with "best interests of the child"
  as the too-vague jaw and a bright-line age rule as the too-specific jaw
  (vetted cases: Gillick, In re Gault, Prince v. Massachusetts, UNCRC). It
  opens on the new band and wears a DRAFT chip; the deployed `index.html` is
  untouched. `tests/draft-childrens.spec.js` holds the band to the same
  structural contract as the shipped ones. If adopted, the band block moves
  into `index.html` and the draft file + its spec are retired.
- **Claude.ai artifact version:** `artifact.html` is a single-provider build
  for publishing as a claude.ai artifact — keyless Claude via the viewer's own
  claude.ai session, no provider choice, no key. A signed-out viewer gets the
  full offline loop plus a banner explaining how to sign in (or pointing back
  here). Regenerate it from `index.html` when the app changes.
- **Speech (optional):** tick **🔊 speech** in the top bar to read scenes aloud
  (text-to-speech) and dictate rules/rebuttals by voice (speech-to-text). Off by
  default, feature-detected, and never required. Dictation needs a secure context
  (localhost or https), so use `node server.js` rather than `file://` if the mic
  won't engage.

## Guides

Three standalone HTML guides in [`guides/`](guides/) — all three are linked from
the app's footer, and the **Guide ↗** header link opens the one matching the
current band:

- [`guides/young.html`](guides/young.html) — **younger students (~8+)**: how to
  play, in plain language, with the playground cast and the speech tips.
- [`guides/older.html`](guides/older.html) — **older students (13+)**: the loop,
  competence-vs-neutrality, contesting, the field guide, roam mode, Phase 2.
- [`guides/teachers.html`](guides/teachers.html) — **teachers**: the pedagogy,
  why the mechanic is trustworthy, session arcs, facilitation prompts,
  assessment, accessibility, privacy/safety, and the test harness.

## The loop

`specify → test → observe → debug → extract`. Write a rule in your own words →
**Test it** → a named citizen is harmed, with *how the tool read your rule* shown
→ revise, or **contest the reading**, or **name the pattern** when a fix bites
back. The named pattern lands in the field guide with your wording first and the
formal term attached after.

### The load-bearing decision (why this is civics, not persuasion)

- **Code owns direction.** After a move toward direction *D* on axis *A*, the
  next victim *must* be a casualty of *D* on *A*. This neutrality guarantee never
  moves into the model. (`requiredConstraint()`.)
- **The model owns the victim.** It reads the learner's literal wording and voices
  the sharpest real casualty *within* that code-chosen constraint.
- **Removable scaffold:** the **roam** checkbox drops the constraint on purpose
  (AI-literacy mode) so the model's tilt becomes the lesson.
- **Inviolable:** the model never invents a precedent. Cited cases come from a
  vetted allow-list; `sanitizeVictim()` strips anything else even if a model
  returns it.

## What was built (against `PLAN.md`)

| Milestone | Status | Where |
|---|---|---|
| **M1 — harden** | ✅ | `editLog` (collapsible history); same-direction guard (flags a pile-up, never flips the required side); **persistent cast** of six named citizens whose status (harmed / protected / untouched) follows the current ruleset; inline extraction gated on a real regression; typed provider errors with one retry + an explicit offline fallback (never a silent fail); tightened summon prompt against wrong-side victims, strawmanning, and fabricated precedent. |
| **M2 — contestability** | ✅ | `runContest()` is a real exchange — the tool **concedes** when the learner narrows the wording (and they keep the rule, the victim clears) or **defends** by pointing at the words that still open the edge. |
| **M3 — bands (issues)** | ✅ | Four issues, all **config only** — `free-speech` (13+), `playground` (8+), `privacy` (privacy & surveillance, 13+), and `land` (land & environment, 13+). Each is a two-value-axis issue plus the `form` jaws, with its own cast, vetted cases, and offline classifier keywords. The engine never branches on band id; it reads `BANDS[S.band]`. Switch issues in the header. |
| **M4 — Phase 2 (values) + bridge** | ✅ | The **Values** tab: state values, ask a question, see the tool's answer **with and without** your values (the diff). The same victim engine runs underneath ("who does a vague value strand?"). The **bridge** runs both ways: *compile a value down* → a concrete pass/fail test; *decompile your rules up* → the value beneath them. |
| **Later** (UK/US/SG contrast, cross-learner compare, justiciability ladder, Constitutional-AI capstone) | ⏳ | Not built — see `PLAN.md`. The ladder is intentionally left implicit (carried by the two `form` cases) pending Cindy's sign-off per the PLAN's open item. |

## Victory condition

Not a leak-free ruleset — there isn't one. You win by committing to a rule with
eyes open and **naming which errors you chose**. The field guide is the
scoreboard (surfaced in the right column).

## Tests (the pedagogical risks, not just rendering)

Playwright drives the **offline** engine and asserts on **state + DOM**, matching
`PLAN.md`'s harness section.

```bash
npm install
npx playwright install chromium   # one-time browser download
npm test
```

`tests/civics.spec.js` (13 tests) covers all five PLAN assertions plus the
contest exchange, the live constraint-enforcement guard, and per-band structure:

1. **Direction control** — the victim is always a casualty of the move just made;
   over several rounds it alternates and never piles on one side (+ a guard test).
2. **No fabricated precedent** — every cited case is on the allow-list; the
   sanitizer strips an invented one; the canned bank is clean by construction.
3. **Graceful degradation** — the full loop runs with no key; the regression
   property holds via the canned bank.
4. **Extract gating** — the concept card appears only on a genuine regression, and
   the field guide stores the learner's phrasing *before* the formal label.
5. **Band swap** — switching to playground changes axes + referents with the same
   engine functions (no per-band fork).
6. **Contest (M2)** — concedes a narrowed reading, defends an empty one.
7. **Live constraint enforcement** — a model victim from the wrong side is
   detected and reconciled to the canned victim for the exact constraint, so
   "code owns direction" holds *in code*, not just in the prompt; a literal
   qualifier ("on purpose") forces a concede.
8. **Per-band structure** — every issue is complete (a cast member and canned
   case for both sides of each value axis + both `form` jaws, resolving
   concepts/cast ids, vetted-only cases); the new issues run the offline loop
   and honor the direction constraint.

## Files

- `index.html` — the app (engine + both bands + Phase 1/2 surfaces + optional speech).
- `guides/` — `young.html`, `older.html`, `teachers.html` standalone HTML guides.
- `v0.html` — the original seed, kept as the pinned architecture contract.
- `SPEC.md`, `PLAN.md` — the spec and build sequence.
- `tests/civics.spec.js`, `playwright.config.js` — the harness.
- `server.js` — tiny zero-dep static server for local preview.
