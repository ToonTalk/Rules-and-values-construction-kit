// @ts-check
// DRAFT BAND HARNESS — children's rights (draft-childrens-rights.html).
// The draft is a separate file so the deployed app is untouched while the
// band is evaluated. These tests hold it to the same band contract B1/B2/B3
// hold the shipped bands to; if the band is promoted into index.html, the
// main suite's checks take over and this file can be retired with the draft.
const { test, expect } = require('@playwright/test');
const path = require('path');
const { pathToFileURL } = require('url');

const DRAFT_URL = pathToFileURL(path.join(__dirname, '..', 'draft-childrens-rights.html')).href;
const BAND = 'childrens-rights';

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => { try { localStorage.clear(); } catch (e) {} });
  await page.goto(DRAFT_URL);
  await expect.poll(() => page.evaluate(() => !!window.__civics)).toBe(true);
});

test('D1. draft opens on the new band, wears its DRAFT marker, and the shipped bands are intact', async ({ page }) => {
  expect(await page.evaluate(() => window.__civics.S.band)).toBe(BAND);
  await expect(page.locator('#draft-chip')).toBeVisible();
  await expect(page.locator('#apptitle')).toContainText('children’s rights');
  const bands = await page.evaluate(() => Object.keys(window.__civics.BANDS));
  expect(bands).toEqual(['free-speech', 'playground', 'privacy', 'land', BAND]);
});

test('D2. the band is structurally complete (the B1 contract)', async ({ page }) => {
  const audit = await page.evaluate((bandId) => {
    const B = window.__civics.BANDS[bandId];
    const problems = [];
    const valueAxes = Object.keys(B.axes).filter(a => a !== 'form');
    if (valueAxes.length !== 2) problems.push('need exactly 2 value axes');
    // Both directions of every value axis must have a canned casualty — this is
    // what makes the neutrality constraint satisfiable offline.
    for (const axis of valueAxes) {
      for (const dir of ['toward-restriction', 'toward-permission']) {
        if (!B.canned.some(c => c.axis === axis && c.harmed_by === dir)) {
          problems.push(`no casualty for ${axis} / ${dir}`);
        }
      }
    }
    // Both jaws of the specification trap.
    for (const st of ['too-vague', 'too-specific']) {
      if (!B.canned.some(c => c.axis === 'form' && c.subtype === st)) problems.push(`no ${st} case`);
    }
    // Cast alignment: every canned case voices a cast member whose slot matches.
    for (const c of B.canned) {
      const m = B.cast.find(x => x.id === c.castId);
      if (!m) { problems.push(`canned ${c.id}: unknown castId`); continue; }
      if (c.axis === 'form' ? (m.subtype !== c.subtype) : (m.axis !== c.axis || m.dir !== c.harmed_by)) {
        problems.push(`canned ${c.id}: cast slot mismatch`);
      }
      if (!B.concepts[c.concept]) problems.push(`canned ${c.id}: undefined concept "${c.concept}"`);
      if (!(c.defense && c.concedeIf && c.concedeMsg)) problems.push(`canned ${c.id}: missing contest fields`);
      if (c.realCase && !B.vettedCases.includes(c.realCase)) problems.push(`canned ${c.id}: unvetted realCase`);
    }
    if (B.cast.length !== 6) problems.push('cast must be 6');
    return problems;
  }, BAND);
  expect(audit).toEqual([]);
});

test('D3. every vetted case has a source link (the B3 contract)', async ({ page }) => {
  const missing = await page.evaluate((bandId) => {
    const civ = window.__civics;
    return civ.BANDS[bandId].vettedCases.filter(c => {
      const u = civ.CASE_SOURCES[c];
      return !u || !/^https:\/\//.test(u);
    });
  }, BAND);
  expect(missing).toEqual([]);
});

test('D4. the offline loop honors the constraint on both axes, with no engine fork', async ({ page }) => {
  const play = (text) => page.evaluate(async (t) => {
    document.getElementById('newrule').value = t;
    await window.__civics.commitRule();
    await window.__civics.testIt();
    const S = window.__civics.S;
    return { castId: S.current.castId, move: S.lastMove.axis + '/' + S.lastMove.direction };
  }, text);

  // Keyword-aligned rules so the offline classifier lands where intended;
  // the assertion is structural: the victim is a casualty of the move made.
  expect(await play('Ban social media for anyone under 16.'))
    .toEqual({ castId: 'noor', move: 'protection-vs-autonomy/toward-restriction' });
  expect(await play('Children may choose anything they want for themselves.'))
    .toEqual({ castId: 'dani', move: 'protection-vs-autonomy/toward-permission' });
  expect(await play('No child may be heard in court decisions.'))
    .toEqual({ castId: 'ellis', move: 'authority-vs-voice/toward-restriction' });
  expect(await play('In a custody case the child’s voice decides.'))
    .toEqual({ castId: 'mika', move: 'authority-vs-voice/toward-permission' });

  // Both form jaws fire structurally.
  const jaws = await page.evaluate(() => {
    const civ = window.__civics;
    return {
      vague: civ.cannedVictim({ axis: 'form', subtype: 'too-vague' }).castId,
      specific: civ.cannedVictim({ axis: 'form', subtype: 'too-specific' }).castId,
    };
  });
  expect(jaws).toEqual({ vague: 'reyes', specific: 'ada' });
});

test('D5. contest concedes to the narrowing each case is sensitive to, and defends bluster', async ({ page }) => {
  const round = (rule, objectionGood, objectionBad) => page.evaluate(async (args) => {
    const civ = window.__civics;
    document.getElementById('newrule').value = args.rule;
    await civ.commitRule(); await civ.testIt();
    const v = civ.S.current;
    const good = await civ.runContest(v, args.objectionGood);
    const bad = await civ.runContest(v, args.objectionBad);
    return { castId: v.castId, good: good.verdict, bad: bad.verdict };
  }, { rule, objectionGood, objectionBad });

  // Noor (consent case): maturity/confidentiality is the move that defeats it.
  // (Rule wording avoids the authority-axis keywords so it routes to protection.)
  expect(await round(
    'Ban unsupervised medical appointments for anyone under 18.',
    'A teenager mature enough to understand the decision may go confidentially.',
    'I just disagree.'
  )).toEqual({ castId: 'noor', good: 'concede', bad: 'defend' });

  // Ellis (unheard case): requiring a hearing defeats it.
  expect(await round(
    'No child may appeal a judge’s decision.',
    'Before any penalty, the student must be heard and may explain their side.',
    'That is not fair.'
  )).toEqual({ castId: 'ellis', good: 'concede', bad: 'defend' });
});

test('D6. the full arc runs on the draft band: regression, extract, ratify', async ({ page }) => {
  await page.evaluate(async () => {
    const civ = window.__civics;
    // opposite directions on the same axis -> a genuine regression
    document.getElementById('newrule').value = 'Children may choose anything they want for themselves.';
    await civ.commitRule(); await civ.testIt();
    document.getElementById('newrule').value = 'Ban social media for anyone under 16.';
    await civ.commitRule(); await civ.testIt();
  });
  expect(await page.evaluate(() => window.__civics.S.lastMove.regression)).toBe(true);
  await page.evaluate(() => {
    window.__civics.openExtract();
    document.getElementById('phrasing').value = 'protecting kids from the internet also cut them off from it';
    window.__civics.commitExtract();
  });
  await expect(page.locator('#ratify-open')).toHaveCount(1);
  await page.click('#ratify-open');
  await expect(page.locator('#ratify-panel .who-row')).toHaveCount(6);
  await page.fill('#ratify-phrasing', 'I accept that a clear age line will sometimes catch the wrong kid.');
  await page.click('#ratify-commit');
  await expect(page.locator('.ratify-card')).toContainText('catch the wrong kid');
});
