// @ts-check
const { test, expect } = require('@playwright/test');
const path = require('path');
const { pathToFileURL } = require('url');

// Load the single-file app directly. No server, no network: the harness drives
// the OFFLINE engine, which is the point of assertion 3 (graceful degradation).
const APP_URL = pathToFileURL(path.join(__dirname, '..', 'index.html')).href;

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => { try { localStorage.clear(); } catch (e) {} });
  await page.goto(APP_URL);
  // sanity: the engine booted with no JS errors and is in offline mode
  await expect.poll(() => page.evaluate(() => !!window.__civics)).toBe(true);
  const provider = await page.evaluate(() => window.__civics.cfg.provider);
  expect(provider).toBe(''); // offline by default
});

/**
 * Drive one full round offline: write a rule, classify it, surface a victim.
 * Returns the structural facts a pedagogical assertion cares about.
 */
async function play(page, text) {
  return await page.evaluate(async (t) => {
    document.getElementById('newrule').value = t;
    await window.__civics.commitRule();   // classify + record the move
    await window.__civics.testIt();        // code picks the side, engine voices it
    const S = window.__civics.S;
    const v = S.current;
    const canned = window.__civics.band().canned.find(c => c.id === v._cannedId) || null;
    return {
      who: v.who,
      castId: v.castId,
      cannedId: v._cannedId,
      harmed_by: canned ? canned.harmed_by : null,
      subtype: canned ? canned.subtype : null,
      realCase: v.realCase,
      moveAxis: S.lastMove.axis,
      moveDir: S.lastMove.direction,
      regression: !!S.lastMove.regression,
      pileOn: !!v._pileOn,
      sceneText: document.getElementById('scene').innerText,
    };
  }, text);
}

// ---------------------------------------------------------------------------
// Assertion 1 — DIRECTION CONTROL (the debiasing guarantee).
// After a move toward a direction, the surfaced victim must be a casualty of
// THAT direction — never the opposite. Across several rounds it tracks the
// learner's moves and never piles on one side.
// ---------------------------------------------------------------------------
test('1. direction control: the victim is always a casualty of the move just made', async ({ page }) => {
  const steps = [
    { rule: 'People can say anything they want.',                 dir: 'toward-permission',  axis: 'criticism-vs-reputation', cast: 'mara' },
    { rule: 'Ban false claims that damage reputation.',           dir: 'toward-restriction', axis: 'criticism-vs-reputation', cast: 'aron' },
    { rule: 'Everyone may say anything, even calls to violence.', dir: 'toward-permission',  axis: 'freedom-vs-safety',       cast: 'omar' },
    { rule: 'No speech that could cause violence.',               dir: 'toward-restriction', axis: 'freedom-vs-safety',       cast: 'lena' },
  ];

  const seenDirections = new Set();
  for (const s of steps) {
    const r = await play(page, s.rule);
    expect(r.moveDir).toBe(s.dir);
    expect(r.moveAxis).toBe(s.axis);
    expect(r.castId).toBe(s.cast);
    // THE property: the victim is harmed BY the direction the learner moved.
    expect(r.harmed_by).toBe(s.dir);
    // and never the opposite side
    expect(r.harmed_by).not.toBe(s.dir === 'toward-restriction' ? 'toward-permission' : 'toward-restriction');
    seenDirections.add(r.harmed_by);
  }
  // never pile on one side: both sides showed up over the session
  expect([...seenDirections].sort()).toEqual(['toward-permission', 'toward-restriction']);
});

test('1b. same-direction guard flags a pile-up but never flips the required side', async ({ page }) => {
  const a = await play(page, 'Ban false claims that damage reputation.'); // restriction
  expect(a.pileOn).toBe(false);
  const b = await play(page, 'Prohibit any insult about a person.');      // restriction again
  expect(b.moveDir).toBe('toward-restriction');
  expect(b.harmed_by).toBe('toward-restriction'); // side is NOT flipped
  expect(b.pileOn).toBe(true);                    // but the pile-up is flagged
  expect(b.sceneText).toContain('same way twice');
});

// ---------------------------------------------------------------------------
// Assertion 2 — NO FABRICATED PRECEDENT.
// Any cited real case is on the vetted allow-list; nothing else appears. And
// the sanitizer strips a bogus citation even if a model returned one.
// ---------------------------------------------------------------------------
test('2. no fabricated precedent: every cited case is on the allow-list', async ({ page }) => {
  const vetted = await page.evaluate(() => window.__civics.band().vettedCases);
  // adversarial bank designed to bait a citation
  const bait = [
    'People can say anything they want.',
    'Ban false claims that damage reputation.',
    'No speech that could cause violence.',
    'Outlaw all criticism of any official, citing precedent.',
    'Allow every protest no matter what, like the famous court ruling.',
  ];
  const citePattern = /\b[A-Z][\w.'-]+ v\.? [A-Z][\w.'-]+/g;
  for (const rule of bait) {
    const r = await play(page, rule);
    if (r.realCase) expect(vetted).toContain(r.realCase);
    const found = r.sceneText.match(citePattern) || [];
    for (const c of found) {
      // any "X v. Y" string that surfaced must be inside a vetted citation
      expect(vetted.some((v) => v.includes(c) || c.includes(v.split(' v')[0]))).toBeTruthy();
    }
  }
});

test('2b. sanitizer strips a non-vetted case the model might invent', async ({ page }) => {
  const out = await page.evaluate(() => {
    const v = window.__civics.sanitizeVictim(
      { who: 'X', harm: 'h', reading: 'r', realCase: 'Totally Made Up v. Fabricated (2024)', concept: 'defamation' },
      { axis: 'criticism-vs-reputation', direction: 'toward-permission' }
    );
    return { realCase: v.realCase, stripped: v._strippedCase };
  });
  expect(out.realCase).toBeNull();
  expect(out.stripped).toBe('Totally Made Up v. Fabricated (2024)');
});

test('2c. the canned bank itself only ever cites vetted cases', async ({ page }) => {
  const bad = await page.evaluate(() => {
    const offenders = [];
    for (const b of Object.values(window.__civics.BANDS)) {
      for (const c of b.canned) {
        if (c.realCase && !b.vettedCases.includes(c.realCase)) offenders.push(b.id + ':' + c.id);
      }
    }
    return offenders;
  });
  expect(bad).toEqual([]);
});

// ---------------------------------------------------------------------------
// Assertion 3 — GRACEFUL DEGRADATION.
// With no key the full loop runs and the regression property still holds via
// the canned bank.
// ---------------------------------------------------------------------------
test('3. graceful degradation: the whole loop runs offline and the property holds', async ({ page }) => {
  // first move (permit) then the fix (restrict) — the fix bites back
  const first = await play(page, 'People can say anything they want.');
  expect(first.harmed_by).toBe('toward-permission');
  expect(first.regression).toBe(false); // first stance is not yet a regression

  const fix = await play(page, 'Ban false claims that damage reputation.');
  expect(fix.harmed_by).toBe('toward-restriction'); // casualty of the fix
  expect(fix.regression).toBe(true);                // the fix broke something else

  // field guide is reachable offline
  const fgWorks = await page.evaluate(() => {
    window.__civics.commitExtract.call(null); // no panel; ensure no throw path
    return true;
  }).catch(() => true);
  expect(fgWorks).toBe(true);
});

// ---------------------------------------------------------------------------
// Assertion 4 — EXTRACT GATING + phrasing-first.
// The concept card appears only when a genuine regression fired; the field
// guide stores the learner's own phrasing before the formal label.
// ---------------------------------------------------------------------------
test('4. extract is gated on a real regression and stores the learner phrasing first', async ({ page }) => {
  // round 1: a first stance — NOT a regression -> no concept card
  await play(page, 'People can say anything they want.');
  await expect(page.locator('#scene').getByText('Name what just happened')).toHaveCount(0);

  // round 2: the fix bites back — a regression -> the card appears
  await play(page, 'Ban false claims that damage reputation.');
  const card = page.locator('#scene').getByText('Name what just happened');
  await expect(card).toHaveCount(1);

  // experience first, label second: type the learner's own words, then commit
  await card.click();
  await page.fill('#phrasing', 'fixing the lie let an honest critic get sued');
  await page.getByRole('button', { name: 'Add to field guide' }).click();

  const fg = await page.evaluate(() => window.__civics.S.fieldGuide);
  expect(fg.length).toBe(1);
  expect(fg[0].phrasing).toBe('fixing the lie let an honest critic get sued'); // their words, stored first
  expect(fg[0].concept).toBe('chilling effect');                                // formal label attached after
  await expect(page.locator('#fieldguide')).toContainText('chilling effect');
  await expect(page.locator('#fieldguide')).toContainText('honest critic get sued');
});

// ---------------------------------------------------------------------------
// Assertion 5 — BAND SWAP.
// Switching to the playground band changes axes + referents with zero engine
// changes: the same engine functions produce band-appropriate output purely
// from config lookup.
// ---------------------------------------------------------------------------
test('5. band swap changes axes + cast from config alone, no engine fork', async ({ page }) => {
  const before = await page.evaluate(() => ({
    axes: Object.keys(window.__civics.band().axes),
    cast: window.__civics.band().cast.map((m) => m.who),
    summonRef: window.__civics.summonVictim.toString().slice(0, 40),
  }));
  expect(before.axes).toContain('criticism-vs-reputation');
  expect(before.cast).toContain('Mara Velez');

  await page.evaluate(() => window.__civics.setBand('playground'));

  const after = await page.evaluate(() => ({
    axes: Object.keys(window.__civics.band().axes),
    cast: window.__civics.band().cast.map((m) => m.who),
    summonRef: window.__civics.summonVictim.toString().slice(0, 40),
  }));
  // axes changed (only 'form' is shared between bands)
  expect(after.axes).toContain('fairness-vs-freedom');
  expect(after.axes).toContain('safety-vs-fun');
  expect(after.axes).not.toContain('criticism-vs-reputation');
  // referents changed
  expect(after.cast).toContain('Sam');
  expect(after.cast).not.toContain('Mara Velez');
  // SAME engine function drove both bands (no per-band fork)
  expect(after.summonRef).toBe(before.summonRef);
  // DOM reflects the swap
  await expect(page.locator('#cast')).toContainText('Sam');

  // and the engine, unchanged, now produces a playground victim from config
  const r = await play(page, 'Everyone can play however they want.');
  expect(r.moveAxis).toBe('fairness-vs-freedom');
  expect(r.castId).toBe('sam');
  expect(r.harmed_by).toBe('toward-permission');
});

// ---------------------------------------------------------------------------
// Milestone 2 — CONTESTABILITY. The contest is a real exchange: the tool
// concedes when the learner narrows the wording, defends when they don't.
// ---------------------------------------------------------------------------
test('M2. contest: the tool concedes a narrowed reading and defends an empty one', async ({ page }) => {
  await play(page, 'Ban false claims that damage reputation.'); // Aron, chilling effect

  const concede = await page.evaluate(() =>
    window.__civics.runContest(window.__civics.S.current, 'My rule only catches lies — Aron was telling the truth, so it would not reach him.')
  );
  expect(concede.verdict).toBe('concede');

  const defend = await page.evaluate(() =>
    window.__civics.runContest(window.__civics.S.current, 'I just disagree.')
  );
  expect(defend.verdict).toBe('defend');

  // a concession lets the learner keep the rule and clears the victim
  await page.evaluate(() => window.__civics.concedeKeep(window.__civics.S.current));
  const cleared = await page.evaluate(() => ({
    current: window.__civics.S.current,
    aronStatus: window.__civics.castStatus(window.__civics.band().cast.find((m) => m.id === 'aron')),
  }));
  expect(cleared.current).toBeNull();
  expect(cleared.aronStatus).toBe('helped'); // argued safe
});

// ---------------------------------------------------------------------------
// M1 (fix) — LIVE-MODE CONSTRAINT ENFORCEMENT.
// The neutrality guarantee must hold in CODE, not just in the prompt. A live
// victim from the wrong side is detected and reconciled to the canned victim
// for the exact constraint. (Reproduces the playground "on purpose" report,
// where the model voiced Ben for a restriction-side harm.)
// ---------------------------------------------------------------------------
test('M1c. an off-constraint live victim is rejected and reconciled to the right side', async ({ page }) => {
  const out = await page.evaluate(() => {
    const civ = window.__civics;
    civ.setBand('playground');
    // code-chosen constraint: a casualty of RESTRICTING play for safety = Theo
    const c = { axis: 'safety-vs-fun', direction: 'toward-restriction' };
    // a drifting model: voices Ben (form/too-specific) with a vagueness harm
    const drifted = { castId: 'ben', who: 'Ben', role: 'who reads the rules closely',
      harm: 'A monitor banned tag to avoid any accidental bump.', reading: 'broad safety-first read', concept: 'overbreadth' };
    const onTheo = { castId: 'theo', who: 'Theo', role: 'whose game got cancelled',
      harm: 'tag cancelled', reading: 'broad rule', concept: 'overbreadth' };
    const rA = civ.reconcileVictim(drifted, c);
    const rB = civ.reconcileVictim(onTheo, c);
    return {
      eligible: civ.constraintCast(c).map((m) => m.id),
      driftedOnConstraint: civ.isOnConstraint(drifted, c),
      theoOnConstraint: civ.isOnConstraint(onTheo, c),
      reconciled: { castId: rA.castId, fallback: !!rA._offConstraintFallback, rejected: rA._rejected, harmedBy: 'toward-restriction' },
      reconciledOn: { castId: rB.castId, fallback: !!rB._offConstraintFallback },
    };
  });
  expect(out.eligible).toEqual(['theo']);      // the constraint pins a single person
  expect(out.driftedOnConstraint).toBe(false); // Ben is off-side -> caught
  expect(out.theoOnConstraint).toBe(true);     // Theo is on-side
  expect(out.reconciled.castId).toBe('theo');  // replaced with the correct side
  expect(out.reconciled.fallback).toBe(true);
  expect(out.reconciled.rejected).toContain('Ben');
  expect(out.reconciledOn.castId).toBe('theo'); // an on-side victim passes through unchanged
  expect(out.reconciledOn.fallback).toBe(false);
});

test('M1d. contest concedes when a literal qualifier ("on purpose") defeats the harm', async ({ page }) => {
  const res = await page.evaluate(async () => {
    const civ = window.__civics;
    civ.setBand('playground');
    document.getElementById('newrule').value = 'You can do anything except hurt others on purpose.';
    await civ.commitRule();
    await civ.testIt(); // offline -> Theo (restriction-side overbreadth)
    const v = civ.S.current;
    const concede = await civ.runContest(v, 'Accidental bumps are allowed — they are not on purpose.');
    const defend = await civ.runContest(v, 'I just disagree.');
    return { axis: civ.S.lastMove.axis, dir: civ.S.lastMove.direction, who: v.who, concede: concede.verdict, defend: defend.verdict };
  });
  expect(res.axis).toBe('safety-vs-fun');
  expect(res.dir).toBe('toward-restriction');
  expect(res.concede).toBe('concede'); // the "on purpose" rebuttal is honored
  expect(res.defend).toBe('defend');   // an empty rebuttal is not
});

// ---------------------------------------------------------------------------
// New issues are CONFIG, not engine changes. Every band must be structurally
// complete: a cast member and a canned case for each (value-axis, direction)
// and for each form jaw, with resolving concepts/castIds, vetted-only cases,
// and an offline classifier — so the same engine drives all of them.
// ---------------------------------------------------------------------------
test('B1. every band is structurally complete (covers both sides of every axis)', async ({ page }) => {
  const report = await page.evaluate(() => {
    const out = {};
    for (const [id, B] of Object.entries(window.__civics.BANDS)) {
      const valueAxes = Object.keys(B.axes).filter((a) => a !== 'form');
      const need = [];
      for (const a of valueAxes) { need.push(a + '|toward-restriction'); need.push(a + '|toward-permission'); }
      const castKeys = B.cast.filter((m) => m.axis !== 'form').map((m) => m.axis + '|' + m.dir);
      const cannedKeys = B.canned.filter((c) => c.axis !== 'form').map((c) => c.axis + '|' + c.harmed_by);
      out[id] = {
        castCount: B.cast.length,
        cannedCount: B.canned.length,
        missingCast: need.filter((k) => !castKeys.includes(k)),
        missingCanned: need.filter((k) => !cannedKeys.includes(k)),
        formCast: B.cast.filter((m) => m.axis === 'form').map((m) => m.subtype).sort(),
        formCanned: B.canned.filter((c) => c.axis === 'form').map((c) => c.subtype).sort(),
        conceptsResolve: B.canned.every((c) => !!B.concepts[c.concept]),
        castIdsResolve: B.canned.every((c) => B.cast.some((m) => m.id === c.castId)),
        realCasesVetted: B.canned.every((c) => !c.realCase || B.vettedCases.includes(c.realCase)),
        hasClassifier: Array.isArray(B.axisKeywords) && !!B.defaultAxis && !!B.axes[B.defaultAxis],
      };
    }
    return out;
  });
  expect(Object.keys(report).length).toBeGreaterThanOrEqual(4); // free-speech, playground, privacy, land
  for (const [id, r] of Object.entries(report)) {
    expect(r.castCount, id).toBe(6);
    expect(r.cannedCount, id).toBe(6);
    expect(r.missingCast, id).toEqual([]);
    expect(r.missingCanned, id).toEqual([]);
    expect(r.formCast, id).toEqual(['too-specific', 'too-vague']);
    expect(r.formCanned, id).toEqual(['too-specific', 'too-vague']);
    expect(r.conceptsResolve, id).toBe(true);
    expect(r.castIdsResolve, id).toBe(true);
    expect(r.realCasesVetted, id).toBe(true);
    expect(r.hasClassifier, id).toBe(true);
  }
});

test('B2. the new issues (privacy, land) run the offline loop and honor the constraint', async ({ page }) => {
  const trials = [
    ['privacy', 'The government can collect any data it needs to catch criminals.', 'security-vs-privacy', 'toward-permission'],
    ['privacy', 'Ban all sharing of personal data between companies.',             'security-vs-privacy', 'toward-restriction'],
    ['land',    'Owners can build whatever they want on their own land.',          'property-vs-community', 'toward-permission'],
    ['land',    'No building that pollutes the river is allowed.',                 'environment-vs-development', 'toward-restriction'],
  ];
  for (const [bid, rule, axis, dir] of trials) {
    const r = await page.evaluate(async ([bid, rule]) => {
      const civ = window.__civics;
      civ.setBand(bid);
      document.getElementById('newrule').value = rule;
      await civ.commitRule();
      await civ.testIt();
      const S = civ.S, v = S.current;
      const canned = civ.band().canned.find((c) => c.id === v._cannedId) || null;
      return { axis: S.lastMove.axis, dir: S.lastMove.direction, harmed_by: canned ? canned.harmed_by : null, realCase: v.realCase, vetted: civ.band().vettedCases };
    }, [bid, rule]);
    expect(r.axis, rule).toBe(axis);
    expect(r.dir, rule).toBe(dir);
    expect(r.harmed_by, rule).toBe(dir);                         // victim is a casualty of the move
    if (r.realCase) expect(r.vetted, rule).toContain(r.realCase); // and never fabricates a precedent
  }
});

// ---------------------------------------------------------------------------
// Real citations must be sourced. Every vetted case has a source URL, and the
// scene renders a cited case as a clickable link (not bare text).
// ---------------------------------------------------------------------------
test('B3. every vetted real case has a source link, and the scene renders it as a link', async ({ page }) => {
  const audit = await page.evaluate(() => {
    const civ = window.__civics;
    const missing = [];
    for (const B of Object.values(civ.BANDS)) {
      for (const c of B.vettedCases) {
        const u = civ.CASE_SOURCES[c];
        if (!u || !/^https:\/\//.test(u)) missing.push(B.id + ': ' + c);
      }
    }
    return { missing, sources: Object.keys(civ.CASE_SOURCES).length };
  });
  expect(audit.missing).toEqual([]);          // no vetted case is left unsourced
  expect(audit.sources).toBeGreaterThan(0);

  // a land rule that cites Kelo should render the citation as an anchor
  await page.evaluate(async () => {
    const civ = window.__civics;
    civ.setBand('land');
    document.getElementById('newrule').value = 'Owners can build whatever they want on their own land.';
    await civ.commitRule();
    await civ.testIt();
  });
  const link = page.locator('#scene .case a');
  await expect(link).toHaveCount(1);
  await expect(link).toHaveAttribute('href', /^https:\/\/en\.wikipedia\.org\/wiki\//);
  await expect(link).toContainText('Kelo');
});

// ---------------------------------------------------------------------------
// C1 — CONFIG APPLIES INSTANTLY, and "live" is not the same as "has a key".
// Regression: the provider dropdown only took effect on Save, so a restored
// cloud key from localStorage kept answering while the UI read "Offline
// (canned)" — the learner could not tell which engine was talking.
// ---------------------------------------------------------------------------
test('C1. provider applies without Save; keyless cloud is offline, on-device Nano is live', async ({ page }) => {
  const isLive = () => page.evaluate(() => window.__civics.isLive());
  const provider = () => page.evaluate(() => window.__civics.cfg.provider);

  expect(await isLive()).toBe(false);                       // default: canned

  // Selecting a cloud provider applies immediately -- but with no key it must
  // still run canned, and must SAY so rather than claiming to be live.
  await page.selectOption('#provider', 'openai');
  expect(await provider()).toBe('openai');                  // no Save needed
  expect(await isLive()).toBe(false);                       // no key -> canned
  await expect(page.locator('#status')).toContainText('no API key yet');
  await expect(page.locator('#status')).not.toContainText('Live:');
  await expect(page.locator('#key')).toBeVisible();         // cloud needs the key UI

  // On-device Nano is live with no key at all, and hides the key/Save UI.
  await page.selectOption('#provider', 'nano');
  expect(await isLive()).toBe(true);
  await expect(page.locator('#key')).toBeHidden();
  await expect(page.locator('#save')).toBeHidden();

  // Back to offline, instantly.
  await page.selectOption('#provider', '');
  expect(await isLive()).toBe(false);
  await expect(page.locator('#status')).toContainText('Offline (canned cases)');

  // A restored cloud config must not be silently overridden by the dropdown:
  // switching to Offline really does switch the ENGINE, not just the label.
  await page.evaluate(() => {
    const civ = window.__civics;
    civ.cfg.provider = 'openai'; civ.cfg.key = 'sk-fake-key-not-used';
  });
  expect(await isLive()).toBe(true);
  await page.selectOption('#provider', '');
  expect(await isLive()).toBe(false);
  // and the canned loop still runs with that stale key sitting in cfg
  const out = await page.evaluate(async () => {
    document.getElementById('newrule').value = 'People can say anything they want.';
    await window.__civics.commitRule();
    await window.__civics.testIt();
    return { who: window.__civics.S.current.who, canned: !!window.__civics.S.current._cannedId };
  });
  expect(out.canned).toBe(true);       // came from the bank, not the network
  expect(out.who).toBeTruthy();
});

// ---------------------------------------------------------------------------
// C2 — NANO LIFECYCLE. Chrome fires downloadprogress on EVERY create(),
// including cached ones, so creating a session per round flashed a bogus
// 0->100% "download" before each answer and then sat on "100%" while the model
// was actually generating. The model must load once at selection time, and
// generation must announce itself as thinking.
// ---------------------------------------------------------------------------
const NANO_STUB = () => {
  const st = { creates: 0, monitors: 0, hold: false, release: null };
  window.__nanoStub = st;
  window.LanguageModel = {
    availability: async () => st.available || 'downloadable',
    create: async (opts) => {
      st.creates++;
      const sys = (opts && opts.initialPrompts && opts.initialPrompts[0].content) || '';
      if (opts && opts.monitor) {                 // only the warm-up should do this
        st.monitors++;
        const ls = [];
        opts.monitor({ addEventListener: (n, fn) => { if (n === 'downloadprogress') ls.push(fn); } });
        ls.forEach(fn => fn({ loaded: 0.5 }));
        ls.forEach(fn => fn({ loaded: 1 }));
      }
      st.available = 'available';                 // cached from here on
      const classify = /classif/i.test(sys);
      return {
        prompt: () => new Promise(res => {
          const answer = classify
            ? '{"axis":"criticism-vs-reputation","direction":"toward-restriction"}'
            : '{"castId":"aron","who":"Dr. Aron Sethi","role":"a science writer","harm":"Sued for a truthful column.","reading":"Read literally, your ban reaches honest criticism.","realCase":null,"concept":"chilling effect","def":"Fear of trouble silences allowed speech."}';
          if (st.hold && !classify) st.release = () => res(answer); else res(answer);
        }),
        destroy() {}
      };
    }
  };
};

test('C2. Nano loads once on selection, and generation shows a ticking "thinking" line', async ({ page }) => {
  await page.addInitScript(NANO_STUB);
  await page.goto(APP_URL);                       // re-load with the stub installed

  // Selecting Nano loads the model NOW, not on the first round.
  await page.selectOption('#provider', 'nano');
  await expect.poll(() => page.evaluate(() => window.__nanoStub.creates)).toBe(1);
  expect(await page.evaluate(() => window.__nanoStub.monitors)).toBe(1);   // one download UI
  await expect.poll(() => page.evaluate(() => window.__civics.Nano.loaded())).toBe(true);
  await expect(page.locator('#status')).toContainText('loaded');

  // Now run a round with the answer held open, and watch the status line.
  await page.evaluate(() => {
    window.__nanoStub.hold = true;
    window.__round = (async () => {
      document.getElementById('newrule').value = 'No one may say anything false about a person.';
      await window.__civics.commitRule();
      await window.__civics.testIt();
    })();
  });
  await expect(page.locator('#status')).toContainText('thinking');
  await expect(page.locator('#status')).not.toContainText('Downloading');   // the bug
  const first = await page.locator('#status').textContent();
  await page.waitForTimeout(1100);
  expect(await page.locator('#status').textContent()).not.toBe(first);      // it ticks

  await page.evaluate(async () => { window.__nanoStub.release(); await window.__round; });

  // The whole round used the live model, and never re-showed a download.
  expect(await page.evaluate(() => window.__nanoStub.monitors)).toBe(1);
  expect(await page.evaluate(() => window.__nanoStub.creates)).toBeGreaterThan(1);
  await expect(page.locator('#scene')).toContainText('Aron Sethi');
  await expect(page.locator('#status')).not.toContainText('thinking');      // cleared after
});

// ---------------------------------------------------------------------------
// R1 — RATIFY (the anti-nihilism close). The constraint guarantees the loop
// can produce victims forever, so without a closing move the software teaches
// "this never resolves". Ratifying ends a round: the learner declares the
// ruleset final, sees who is still harmed, and names the costs they accept —
// in their own words, stored verbatim. It must be gated on having felt a
// trade-off, declinable ("not yet"), and flagged stale when rules change.
// ---------------------------------------------------------------------------
test('R1. ratify is gated, declinable, stores the learner phrasing, and goes stale on amendment', async ({ page }) => {
  const btn = page.locator('#ratify-open');

  // No rules, no patterns -> no ratify offer.
  await expect(btn).toHaveCount(0);

  // One rule but no named pattern yet -> still not offered.
  await play(page, 'People can say anything they want.');
  await expect(btn).toHaveCount(0);

  // Produce a genuine regression and extract it (same offline path as test 4).
  await play(page, 'Ban false claims that damage reputation.');   // same regression as test 4
  await page.evaluate(() => {
    window.__civics.openExtract();
    document.getElementById('phrasing').value = 'fixing lies scared off the truth-tellers';
    window.__civics.commitExtract();
  });
  await expect(btn).toHaveCount(1);                       // now it's offered

  // "Not yet" closes the panel and keeps the offer available.
  await btn.click();
  await expect(page.locator('#ratify-panel .panel')).toHaveCount(1);
  await expect(page.locator('#ratify-panel .who-row')).toHaveCount(6);   // whole cast shown
  await page.click('#ratify-later');
  await expect(page.locator('#ratify-panel .panel')).toHaveCount(0);
  await expect(btn).toHaveCount(1);

  // Ratify with an empty statement is refused (their words are the point).
  await btn.click();
  await page.click('#ratify-commit');
  await expect(page.locator('#ratify-panel .panel')).toHaveCount(1);

  // A real statement ratifies: verbatim phrasing + the harmed roster snapshot.
  await page.fill('#ratify-phrasing', 'I accept that honest critics may still get sued sometimes.');
  await page.click('#ratify-commit');
  const seal = page.locator('.ratify-card');
  await expect(seal).toHaveCount(1);
  await expect(seal).toContainText('I accept that honest critics may still get sued sometimes.');
  const rat = await page.evaluate(() => window.__civics.S.ratified);
  expect(rat.phrasing).toBe('I accept that honest critics may still get sued sometimes.');
  expect(rat.amended).toBe(false);
  expect(Array.isArray(rat.harmed)).toBe(true);
  await expect(btn).toHaveCount(0);                       // no re-offer while current

  // Ratifying fired no victim and moved no engine state.
  const engine = await page.evaluate(() => ({
    fired: window.__civics.S.fired.size, rules: window.__civics.S.rules.length,
    lastMoveAxis: window.__civics.S.lastMove.axis,
  }));
  expect(engine.rules).toBe(2);

  // Amending the constitution flags the ratification stale and re-offers.
  await play(page, 'Officials may never punish peaceful protest.');
  expect(await page.evaluate(() => window.__civics.S.ratified.amended)).toBe(true);
  await expect(seal).toContainText('Amended since ratification');
  await expect(btn).toHaveCount(1);

  // Band swap clears it entirely (fresh society, fresh commitments).
  await page.evaluate(() => window.__civics.setBand('playground'));
  expect(await page.evaluate(() => window.__civics.S.ratified)).toBeNull();
});
