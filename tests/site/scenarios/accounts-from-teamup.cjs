// Accounts brought over from TeamUp, agreements, and claiming a spot.
// Called by smoke.cjs.
const { done, ok, page, SCREENS, see } = require("../harness.cjs");
const { DETAILS, fixtures, ME, signup, USAW, USAW2 } = require("../fixtures.cjs");
const { coachFixtures } = require("../staff-fixtures.cjs");
const { photograph } = require("../screens.cjs");

async function testAccountsFromTeamUp({ browser, base }) {
  let t, added;
  // 19. Brought over from TeamUp, not confirmed yet: banner, prefilled details, inclusive gender and pronouns, TeamUp
  // history.
  const prefilled = {
    ...DETAILS,
    gender: "Woman",
    pronouns: "",
    usaw_expires: null,
    profile_confirmed_at: null,
  };
  const teamup = [{
    name: "Jamie Rivera",
    attendances: [
      {
        starts_at: "2026-11-20T02:45:00Z",
        class_type: "Water Polo Practice",
        venue: "MLK Pool",
        status: "attended",
      },
      {
        starts_at: "2026-11-13T02:45:00Z",
        class_type: "Water Polo Practice",
        venue: "MLK Pool",
        status: "late cancelled",
      },
      {
        starts_at: "2025-03-01T02:45:00Z",
        class_type: "Water Polo Practice",
        venue: "MLK Pool",
        status: "registered",
      },
    ],
    invoices: [{
      date: "2026-11-01",
      description: "Membership Purchase: Monthly Membership - Recurring",
      total_cents: 4500,
      refunds_cents: 0,
      status: "Paid",
    }],
    memberships: [],
  }];
  // The same TeamUp records as my_history returns them, after one practice in this app.
  const tuMember = "Membership: Monthly Membership - Recurring";
  const hist = {
    sessions: [
      {
        source: "app",
        starts_at: "2026-12-02T02:45:00Z",
        what: "Practice",
        venue: "MLK Pool",
        role: "field",
        status: "came",
        paid_with: "stripe",
        amount_cents: 1500,
      },
      {
        source: "teamup",
        starts_at: "2026-11-20T02:45:00Z",
        what: "Water Polo Practice",
        venue: "MLK Pool",
        role: null,
        status: "came",
        paid_with: tuMember,
        amount_cents: null,
      },
      {
        source: "teamup",
        starts_at: "2026-11-13T02:45:00Z",
        what: "Water Polo Practice",
        venue: "MLK Pool",
        role: null,
        status: "late cancel",
        paid_with: tuMember,
        amount_cents: null,
      },
      {
        source: "teamup",
        starts_at: "2025-03-01T02:45:00Z",
        what: "Water Polo Practice",
        venue: "MLK Pool",
        role: null,
        status: "came",
        paid_with: "Drop in",
        amount_cents: null,
      },
    ],
    payments: [{
      source: "teamup",
      at: "2026-11-01T00:00:00Z",
      description: "Membership Purchase: Monthly Membership - Recurring",
      kind: "teamup",
      amount_cents: 4500,
      refunded_cents: 0,
      status: "paid",
      receipt_url: null,
    }],
    teamup_memberships: [{
      membership: "Monthly Membership - Recurring",
      type: "recurring plan",
      status: "cancelled",
      start_date: "2025-02-01",
      expiration_date: null,
    }],
    totals: {
      came: 3,
      booked: 0,
      cancelled: 1,
      late_cancels: 1,
      no_shows: 0,
      first_came: "2025-03-01T02:45:00Z",
      last_came: "2026-12-02T02:45:00Z",
      from_teamup: 3,
      paid_cents: 4500,
      refunded_cents: 0,
    },
  };
  t = await page(
    browser,
    base,
    fixtures({
      teamup,
      hist,
      pastTeams: [{
        starts_at: "2026-12-02T02:45:00+00:00",
        venue: "MLK Pool",
        team: "white",
        name: "The Harvey Milks",
        with: ["Alex A.", "Blair B.", "Casey C."],
      }],
      tables: {
        profiles: [{
          id: ME,
          email: "me@example.test",
          ...prefilled,
          role: "player",
          stripe_customer_id: null,
          created_at: "2026-01-01T00:00:00Z",
        }],
      },
    }),
  );
  await t.p.locator("#first-run").getByText("Check the details we brought over from TeamUp").waitFor();
  ok(
    !(await t.p.getByText(/Connect your TeamUp/i).count()),
    "TeamUp history is connected without asking",
  );
  await t.p.getByRole("link", { name: "Check: your details" }).click();
  await t.p.locator("#details").getByText(/We brought these over from TeamUp/)
    .waitFor();
  ok(
    (await t.p.locator("#details-step-label").innerText()) === "Step 1 of 3" &&
      (await t.p.locator("#a_gender input[value=Woman]").isChecked()) &&
      !(await t.p.getByLabel("Street address").count()) &&
      /18 or older/.test(await t.p.locator("#birthday-help").innerText()),
    "details form opens on step 1 with prefilled TeamUp identity fields and a reason beside birthday",
  );
  const gchoices = await t.p.locator("#a_gender .choice").allInnerTexts();
  ok(
    [
      "Woman",
      "Man",
      "Non-binary",
      "Genderqueer",
      "Two-Spirit",
      "Trans",
      "Questioning",
      "Prefer not to answer",
    ].every(
      (x) => gchoices.includes(x),
    ),
    "gender offers many identities and Prefer not to answer",
  );
  const pchoices = await t.p.locator("#a_pronouns .choice").allInnerTexts();
  ok(
    [
      "she/her",
      "he/him",
      "they/them",
      "she/they",
      "they/she",
      "he/they",
      "they/he",
      "Any pronouns",
      "Use my name",
      "Prefer not to answer",
    ].every((x) => pchoices.includes(x)),
    "pronouns offer mixed sets, any, use my name and Prefer not to answer",
  );
  await t.p.locator("#a_gender").getByText("Genderqueer", { exact: true })
    .click();
  await t.p.locator("#a_gender").getByLabel("Or in your own words").fill(
    "butch",
  );
  await t.p.locator("#a_pronouns").getByText("they/them", { exact: true })
    .click();
  await t.p.locator("#a_pronouns").getByText("Prefer not to answer", {
    exact: true,
  }).click();
  ok(
    !(await t.p.locator("#a_pronouns input[value='they/them']").isChecked()),
    "Prefer not to answer clears the other choices",
  );
  await t.p.getByLabel("Legal / USA Water Polo name (optional)").fill("  Private Example  ");
  ok(
    /Helps people address you on deck\./.test(await t.p.locator("#a_pronouns").innerText()) &&
      !/teammates/i.test(await t.p.locator("#a_pronouns").innerText()),
    "pronouns reason says it helps coaches address you on deck (not teammates)",
  );
  // On a phone, Next, Back, and step tabs scroll the step label and first question to the top.
  const prevVp = t.p.viewportSize();
  await t.p.setViewportSize({ width: 390, height: 844 });
  const stepTopVisible = (firstInputId) =>
    t.p.evaluate((id) => {
      const lbl = document.getElementById("details-step-label")?.getBoundingClientRect();
      const first = document.getElementById(id)?.getBoundingClientRect();
      return Boolean(
        lbl && first && lbl.top >= -2 && lbl.top < 120 && first.top >= 0 && first.top < window.innerHeight,
      );
    }, firstInputId);
  await t.p.locator("#details").getByRole("button", { name: "Next" }).click();
  ok(
    (await t.p.locator("#details-step-label").innerText()) === "Step 2 of 3" &&
      (await stepTopVisible("a_address_line1")) &&
      (await t.p.getByLabel("Street address").inputValue()) === "1 Main St" &&
      /club membership records/.test(await t.p.locator("#address-help").innerText()) &&
      /need help at the pool/.test(await t.p.locator("#emergency-help").innerText()),
    "step 2 scrolls to the top on a phone and shows prefilled TeamUp address with short reasons",
  );
  await t.p.getByLabel("Street address").fill("2 Pool Way");
  const note = t.p.getByLabel("Anything we should know before we call them? (optional)");
  await note.fill(" They don't know about the team. ");
  ok(
    /Player Development Committee \(PDC\) and app admins see it with the phone number/i.test(
      await t.p.locator("#emergency-note-help").innerText(),
    ),
    "the emergency contact's note says who sees it",
  );
  await t.p.locator("#details").getByRole("button", { name: "Back" }).click();
  ok(
    (await t.p.locator("#details-step-label").innerText()) === "Step 1 of 3" &&
      (await stepTopVisible("a_first_name")) &&
      (await t.p.locator("#a_gender input[value=Genderqueer]").isChecked()) &&
      (await t.p.locator("#a_gender").getByLabel("Or in your own words").inputValue()) === "butch" &&
      (await t.p.locator("#a_pronouns input[value='Prefer not to answer']").isChecked()) &&
      (await t.p.getByLabel("Legal / USA Water Polo name (optional)").inputValue()) === "  Private Example  ",
    "going back to step 1 scrolls to the top on a phone and preserves all answers entered on step 1",
  );
  await t.p.locator("#details").getByRole("button", { name: "2. Address & emergency" }).click();
  ok(
    (await t.p.locator("#details-step-label").innerText()) === "Step 2 of 3" &&
      (await stepTopVisible("a_address_line1")) &&
      (await t.p.getByLabel("Street address").inputValue()) === "2 Pool Way",
    "tapping a step tab scrolls to the top on a phone and preserves edits made on step 2",
  );
  await t.p.setViewportSize(prevVp);
  if (SCREENS) await photograph(t.p, SCREENS, "profile-form-step-2"); // the scenario ends elsewhere
  // If Confirm fails because of a field on an earlier step (e.g. missing phone), jump back to that step and show the error there.
  await t.p.locator("#details").getByRole("button", { name: "1. About you" }).click();
  const savedPhone = await t.p.locator("#a_phone").inputValue();
  await t.p.locator("#a_phone").fill("");
  await t.p.locator("#details").getByRole("button", { name: "3. USAWP & health" }).click();
  ok(
    (await t.p.locator("#details-step-label").innerText()) === "Step 3 of 3",
    "step 3 shows USA Water Polo and health fields",
  );
  if (SCREENS) await photograph(t.p, SCREENS, "profile-form-step-3");
  await t.p.getByRole("button", { name: "Confirm my details" }).click();
  await t.p.locator(".fault").getByText(/phone number/).waitFor();
  ok(
    (await t.p.locator("#details-step-label").innerText()) === "Step 1 of 3" &&
      (await t.p.locator("#a_phone").getAttribute("aria-invalid")) === "true",
    "when Confirm fails for a missing phone number, it opens step 1 and shows the error under Phone",
  );
  await t.p.locator("#a_phone").fill(savedPhone);
  await t.p.locator("#details").getByRole("button", { name: "3. USAWP & health" }).click();
  // A first try with a field missing: the database says what's missing. They fix it and tap Confirm again, without
  // leaving the field first. The button must answer that first tap (it used to stay off until the box lost focus).
  // Reloads take 1.5 s here, as on a phone, so they type while the page is still reloading.
  await t.p.evaluate(() => {
    window.__FIXTURES.slowReads = 1500;
  });
  await t.p.getByRole("button", { name: "Confirm my details" }).click();
  await t.p.getByText(
    "Please fill in: USA Water Polo membership expiration date.",
  ).waitFor();
  await t.p.locator("#a_usaw_expires").fill("2027-08-31");
  ok(
    /comes with a member number too\./.test(await t.p.locator("#usaw-trial-help").innerText()) &&
      /never had one: You can start with a free 14-day trial\. Sign up for it at least two days before/.test(
        await t.p.locator("#usaw-which").innerText(),
      ) && await t.p.getByLabel("USA Water Polo member number").getAttribute("aria-describedby") === "usaw-trial-help",
    "beside the member number, someone on a trial is told it comes with one and when to sign up",
  );
  const tapped = await t.p.getByRole("button", { name: "Confirm my details" })
    .click({ timeout: 3000 }).then(
      () => true,
      () => false,
    );
  ok(
    tapped,
    "after a failed confirm, the button works on the first tap while the player is still in the field they fixed",
  );
  if (!tapped) {
    await t.p.locator("#a_usaw_expires").blur();
    await t.p.getByRole("button", { name: "Confirm my details" }).click();
  }
  await t.p.getByText("Thanks, you're all set. Go pick a practice.").waitFor();
  await t.p.evaluate(() => {
    window.__FIXTURES.slowReads = 0;
  });
  const saved = await t.p.evaluate(() => window.__FIXTURES.saved);
  ok(
    saved.gender === "Woman, Genderqueer, butch" &&
      saved.pronouns === "Prefer not to answer" &&
      saved.address_line1 === "2 Pool Way" &&
      saved.usaw_expires === "2027-08-31" && saved.legal_name === "Private Example" &&
      saved.emergency_note === "They don't know about the team.",
    "several genders, own words, address edits and Prefer not to answer are saved across all three steps: " +
      saved.gender + " / " + saved.pronouns,
  );
  ok(
    !("marketing_preference" in saved) &&
      !(await t.p.getByText(/team news by email/i).count()),
    "the details form no longer asks about team news by email",
  );
  const tp = (await t.p.locator("#history").innerText()).replace(
    /\s*\n\s*/g,
    "\n",
  );
  ok(
    await t.p.locator("#history .chip", { hasText: /^Attended$/ }).count() ===
        3 &&
      !(await t.p.locator("#history .chip", { hasText: /^came$/ }).count()),
    "each session they attended says Attended, not the database's code",
  );
  ok(
    /Practice history/.test(tp) && /here and in TeamUp/.test(tp) &&
      /\n3\nAttended\n/.test(tp) &&
      /Feb 2025\nSince/.test(tp) && /\nTeamUp\n/.test(tp) &&
      /\nLate cancel\n/.test(tp),
    "practice history shows sessions here and in TeamUp together, with how many they attended and since when" +
      (process.env.DEBUG ? JSON.stringify(tp) : ""),
  );
  const team = t.p.locator("#history .list details");
  await team.getByText("White caps · The Harvey Milks", { exact: true }).click();
  ok(
    await team.count() === 1 && await team.getByText("With Alex A., Blair B., and Casey C.").isVisible(),
    "a past practice says which team they were on, and opens to who else was on it",
  );
  const pp = await t.p.locator("section.panel").filter({
    has: t.p.getByRole("heading", { name: "Payment history" }),
  })
    .innerText();
  ok(
    /\$45/.test(pp) && /TeamUp/.test(pp) && /in TeamUp/.test(pp),
    "payment history includes TeamUp payments, marked TeamUp",
  );
  await done(t);

  // 20. The USA Water Polo agreement: both statements must be ticked before I agree.
  t = await page(
    browser,
    base,
    fixtures({
      tables: {
        agreement_acceptances: [{
          user_id: ME,
          agreement_id: "ag-coc1",
          accepted_at: "2026-12-02T00:00:00Z",
        }],
      },
    }),
    "#account",
  );
  const usaw = t.p.locator("#agreements .li").filter({
    hasText: "USA Water Polo membership",
  });
  await usaw.waitFor();
  ok(
    await usaw.getByText(
      "I have an active USA Water Polo membership or trial.",
    ).isVisible() &&
      await usaw.getByText(/register for the trial at least two days before/)
        .isVisible(),
    "both USA Water Polo statements are shown word for word",
  );
  const agreeBtn = usaw.getByRole("button", { name: "I agree" });
  ok(
    await agreeBtn.isDisabled(),
    "I agree is off until the statements are ticked",
  );
  await usaw.getByText("I have an active USA Water Polo membership or trial.")
    .click();
  ok(await agreeBtn.isDisabled(), "one statement is not enough");
  await usaw.getByText(/register for the trial at least two days before/)
    .click();
  await agreeBtn.click();
  await usaw.getByText(/^Agreed /).waitFor();
  ok(
    JSON.stringify(await t.p.evaluate(() => window.__FIXTURES.checked)) ===
      "[1,2]",
    "accept_agreement gets both statement numbers",
  );
  await done(t);

  // 20w. The waiver, once an admin has published one: the whole text is open, and signing takes every box and a name.
  const waiver = {
    id: "ag-waiver1",
    kind: "waiver",
    version: 1,
    title: "Waiver",
    body: "Please read this.\n\nWhat you give up\n\nI give up my right to sue.",
    url: null,
    published_at: "2026-12-20T00:00:00Z",
    statements: ["I know the risks.", "I give up my right to sue Tsunami."],
    trial_statements: [],
    counts_from: 1,
  };
  t = await page(
    browser,
    base,
    fixtures({ tables: { current_agreements: [...fixtures().tables.current_agreements, waiver] } }),
    "#account",
  );
  const waiverLi = t.p.locator("#agreements .waiver");
  await waiverLi.getByRole("heading", { name: "What you give up" }).waitFor();
  const sign = t.p.getByRole("button", { name: "Sign the waiver" });
  for (const x of waiver.statements) await waiverLi.getByLabel(x).check();
  ok(await sign.isDisabled(), "waiver: the boxes alone don't sign it");
  await t.p.getByLabel(/Type your name to sign/).fill("Jamie R");
  await sign.click();
  await t.p.locator("#agreements").getByText(/^Signed /).waitFor();
  const signed = t.calls.find((c) => c.type === "rpc" && c.name === "sign_waiver");
  ok(
    signed.values.p_name === "Jamie R" && JSON.stringify(signed.values.p_checked) === "[1,2]",
    "waiver: the name they typed and the boxes they checked are sent",
  );
  await done(t);

  // 20b. A new player agrees to both in one go, on a slow phone network: the code of conduct shows "Agreed" straight
  // away, and the USA Water Polo boxes and button work while the page is still reloading (the row used to keep a
  // greyed-out "I agree" while they were ticking, so it looked like the first agreement hadn't saved).
  t = await page(
    browser,
    base,
    fixtures({ tables: { agreement_acceptances: [] } }),
    "#account",
  );
  const cocRow = t.p.locator("#agreements .li").filter({
    hasText: "Team code of conduct",
  });
  const usawRow = t.p.locator("#agreements .li").filter({
    hasText: "USA Water Polo membership",
  });
  await usawRow.waitFor();
  await t.p.evaluate(() => {
    window.__FIXTURES.slowReads = 3000;
  });
  await cocRow.getByRole("button", { name: "I agree" }).click();
  await t.p.getByText("Thanks, saved.").waitFor();
  await usawRow.getByText(
    "I have an active USA Water Polo membership or trial.",
  ).click();
  const agreedNow = await cocRow.getByText(/^Agreed /).waitFor({
    timeout: 1500,
  }).then(() => true, () => false);
  ok(
    agreedNow,
    "the code of conduct shows Agreed straight away, even while the page reloads and the player is ticking the next one",
  );
  await usawRow.getByText(/register for the trial at least two days before/)
    .click();
  const tappedU = await usawRow.getByRole("button", { name: "I agree" })
    .click({ timeout: 3000 }).then(
      () => true,
      () => false,
    );
  ok(
    tappedU,
    "...and the USA Water Polo I agree works on the first tap once both are ticked",
  );
  await t.p.evaluate(() => {
    window.__FIXTURES.slowReads = 0;
  });
  await done(t);

  // 20c. Version 2 of the USA Water Polo agreement: the player says whether they have a membership or a trial and
  // ticks only that choice's statements.
  t = await page(
    browser,
    base,
    fixtures({
      tables: {
        current_agreements: [fixtures().tables.current_agreements[0], USAW2],
        agreements: [USAW],
        agreement_acceptances: [{
          user_id: ME,
          agreement_id: "ag-coc1",
          accepted_at: "2026-12-02T00:00:00Z",
        }],
      },
    }),
    "#account",
  );
  const usaw2 = t.p.locator("#agreements .li").filter({
    hasText: "USA Water Polo membership",
  });
  await usaw2.waitFor();
  const agree2 = usaw2.getByRole("button", { name: "I agree" });
  ok(
    await usaw2.getByText("Which describes you?").isVisible() &&
      !(await usaw2.locator("input[type=checkbox]").count()) &&
      await agree2.isDisabled(),
    "trial choice: the player chooses first, and nothing can be ticked or agreed before that",
  );
  await usaw2.getByLabel("I have a USA Water Polo membership").check();
  ok(
    await usaw2.getByText("I have an active USA Water Polo membership.", {
      exact: true,
    }).isVisible() &&
      !(await usaw2.getByText(/two days before/).count()) &&
      await agree2.isDisabled(),
    "trial choice: a member sees only their one statement, still to tick",
  );
  await usaw2.getByText("I have an active USA Water Polo membership.", {
    exact: true,
  }).click();
  ok(
    !(await agree2.isDisabled()),
    "trial choice: ticking it unlocks I agree",
  );
  await usaw2.getByLabel("I'm using a USA Water Polo trial").check();
  ok(
    await usaw2.getByText(
      "I have registered, or will register, for a USA Water Polo trial membership.",
      {
        exact: true,
      },
    ).isVisible() &&
      await usaw2.getByText(USAW.statements[1], { exact: true })
        .isVisible() &&
      !(await usaw2.getByText("I have an active USA Water Polo membership.", {
        exact: true,
      }).count()) &&
      await agree2.isDisabled(),
    "trial choice: switching to a trial shows the two trial statements, word for word, none ticked yet",
  );
  await usaw2.getByText(
    "I have registered, or will register, for a USA Water Polo trial membership.",
    {
      exact: true,
    },
  ).click();
  ok(
    await agree2.isDisabled(),
    "trial choice: one trial statement is not enough",
  );
  await usaw2.getByText(USAW.statements[1], { exact: true }).click();
  await agree2.click();
  await usaw2.getByText(/^Agreed /).waitFor();
  const acc2 = t.calls.filter((c) => c.type === "rpc" && c.name === "accept_agreement").pop();
  ok(
    acc2 && acc2.values.p_on_trial === true &&
      JSON.stringify(acc2.values.p_checked) === "[1,2]" &&
      acc2.values.p_agreement === "ag-usaw2",
    "trial choice: agreeing sends the choice and both trial statement numbers",
  );
  ok(
    await usaw2.getByText("I'm using a USA Water Polo trial", { exact: true })
      .isVisible() &&
      !(await usaw2.getByRole("radio").count()),
    "trial choice: once agreed, the row says which they chose",
  );
  await done(t);

  // 20d. A player who agreed to version 1 is not asked again when version 2 keeps earlier agreements.
  t = await page(
    browser,
    base,
    fixtures({
      tables: {
        current_agreements: [fixtures().tables.current_agreements[0], USAW2],
        agreements: [USAW],
      },
    }),
    "#account",
  );
  const usaw2b = t.p.locator("#agreements .li").filter({
    hasText: "USA Water Polo membership",
  });
  await usaw2b.waitFor();
  ok(
    await usaw2b.getByText(/^Agreed Dec [12], 2026 · version 1$/)
      .isVisible() &&
      !(await usaw2b.getByRole("button", { name: "I agree" }).count()) &&
      !(await usaw2b.getByText("Which describes you?").count()),
    "trial choice: an earlier agreement that still counts shows as agreed, with its version, and asks nothing",
  );
  ok(
    !t.calls.some((c) => c.type === "rpc" && c.name === "accept_agreement"),
    "trial choice: nothing is agreed for them",
  );
  await done(t);

  // 21. A spot opened and the membership covers it: Claim spot, no payment.
  t = await page(
    browser,
    base,
    fixtures({
      tables: {
        signups: [
          signup("s-claim", "p-open", {
            promoted_at: new Date().toISOString(),
            amount_cents: 0,
            hold_expires_at: new Date(Date.now() + 30 * 6e4).toISOString(),
          }),
        ],
      },
    }),
    "#practices",
  );
  await t.p.getByText("A spot opened, claim it.").waitFor();
  ok(
    !(await t.p.locator(".need").getByRole("button", { name: /Pay/ })
      .count()),
    "a covered spot asks to claim, not pay",
  );
  await see(t.p, "p-open");
  ok(
    /Claim it before then to keep it\. That's (29|30) minutes from now\./.test(
      await t.p.locator("#p-p-open .pay").textContent(),
    ),
    "a short hold says how many minutes are left",
  );
  await t.p.evaluate(() => location.hash = "#practices");
  await t.p.locator(".need").getByRole("button", { name: /Claim spot/ }).click();
  await t.p.getByText("You're in.", { exact: true }).waitFor();
  ok(
    t.calls.some((c) => c.type === "rpc" && c.name === "claim_held_spot"),
    "Claim spot goes through claim_held_spot",
  );
  await t.p.locator("#p-p-open .just-in").getByRole("heading", { name: "You got the spot!" }).waitFor();
  ok(
    await t.p.locator("#p-p-open .just-in h4").evaluate((el) => {
      const { top, bottom } = el.getBoundingClientRect();
      return top >= 0 && bottom < innerHeight;
    }),
    'claiming from Schedule opens the practice, with "You got the spot!" in view',
  );
  const way = await t.p.locator("#p-p-open").getByRole("link", { name: "Directions" }).getAttribute("href");
  ok(
    /^https:\/\/(maps\.apple\.com\/\?daddr=|www\.google\.com\/maps\/dir\/\?api=1&destination=)\S+$/.test(way),
    "Directions opens the phone's maps at the pool's address",
  );
  await done(t);

  // What covered the spot went to another booking since it was offered: Claim spot goes on to pay for it.
  t = await page(
    browser,
    base,
    fixtures({
      heldSpot: { error: "This one needs payment. Use Pay to claim." },
      functions: { "create-checkout": { paid: true } },
      tables: {
        signups: [
          signup("s-claim", "p-open", {
            promoted_at: new Date().toISOString(),
            amount_cents: 0,
            hold_expires_at: new Date(Date.now() + 30 * 6e4).toISOString(),
          }),
        ],
      },
    }),
  );
  await t.p.locator(".need").getByRole("button", { name: "Claim spot" }).click();
  await t.p.getByText("Paid from your account credit. You're in.", { exact: true }).waitFor();
  ok(
    t.calls.some((c) => c.type === "function" && c.name === "create-checkout" && c.body.signup_id === "s-claim"),
    "a spot that isn't covered any more can be paid for from Claim spot",
  );
  await done(t);

  // 22. USA Water Polo expiry before the practice: a warning, and signing up still works.
  const warning =
    "Your USA Water Polo membership expires before this practice. Renew it before then so you're covered.";
  t = await page(
    browser,
    base,
    fixtures({
      prices: { "p-open": { via: "stripe", amount: 1500, warning } },
    }),
    "#practice-p-open",
  );
  await t.p.locator("#p-p-open").getByText(warning).waitFor();
  ok(
    await t.p.locator("#p-p-open").getByRole("button", {
      name: "Sign up for a field spot",
    }).isEnabled(),
    "the USA Water Polo warning never blocks signing up",
  );
  await done(t);

  // 23. A membership carried over from TeamUp: renew now, starting when it ends; credits listed.
  t = await page(
    browser,
    base,
    fixtures({
      membership: {
        active: true,
        allowance: 8,
        used: 2,
        plan: "Monthly",
        billing: "subscription",
        source: "teamup",
        stripe: false,
        status: "active",
        renews: "2027-01-19T08:00:00Z",
        ends: true,
        credits: [{
          id: "c1",
          kinds: ["bootcamp"],
          left: 2,
          granted: 4,
          expires_on: null,
          note: "TeamUp 4-Pack",
        }],
      },
      terms: {
        "plan-m": { starts_at: "2027-01-19T08:00:00Z" },
        "plan-q": { starts_at: "2027-01-19T08:00:00Z" },
        "plan-a": { starts_at: "2027-01-19T08:00:00Z" },
      },
    }),
    "#account",
  );
  await t.p.locator("#membership").getByText(/Carried over from TeamUp/)
    .waitFor();
  ok(
    (await t.p.locator("#membership").getByRole("button", { name: "Renew" })
          .count()) === 3 &&
      await t.p.locator("#membership").getByText(
        /Starts Jan 19(, 2027)?, when your current membership ends/,
      ).first()
        .isVisible(),
    "renewing starts when the TeamUp membership ends" +
      (process.env.DEBUG ? JSON.stringify(await t.p.locator("#membership").innerText()) : ""),
  );
  ok(
    await t.p.locator("#membership").getByText("2 credits for bootcamps")
      .isVisible(),
    "bootcamp credits are listed as bootcamp-only",
  );
  await done(t);

  // 24. Olympic Club: one list of 13 spots at $20. Bootcamps need a price.
  t = await page(browser, base, coachFixtures(), "#coach/practices");
  await t.p.getByRole("button", { name: "Add Olympic Club" }).click();
  ok(
    (await t.p.locator("#p_fc").inputValue()) === "13" &&
      !(await t.p.locator("#p_gc").count()) &&
      (await t.p.locator("#p_fee").inputValue()) === "20",
    "Olympic Club form: 13 spots, no goalie list, $20",
  );
  await t.p.locator("#p_title").fill("The Olympic Club");
  await t.p.locator("#p_date").fill(
    new Date(Date.now() + 12 * 864e5).toISOString().slice(0, 10),
  );
  await t.p.getByRole("button", { name: "Add session" }).click();
  await t.p.getByText("Olympic Club session added.").waitFor();
  added = await t.p.evaluate(() => window.__FIXTURES.tables.practices.at(-1));
  ok(
    added.kind === "olympic_club" && added.field_cap === 13 &&
      added.goalie_cap === 0 && added.fee_cents === 2000,
    "Olympic Club session saved with 13 spots and $20",
  );
  await t.p.getByRole("button", { name: "Add bootcamp" }).click();
  await t.p.locator("#p_name").fill("Beginner Bootcamp");
  await t.p.locator("#p_date").fill(
    new Date(Date.now() + 15 * 864e5).toISOString().slice(0, 10),
  );
  await t.p.getByRole("button", { name: "Add bootcamp" }).last().click();
  await t.p.getByText("Set a price (0 for free).").waitFor();
  await t.p.locator("#p_fee").fill("20");
  await t.p.getByRole("button", { name: "Add bootcamp" }).last().click();
  await t.p.getByText("Bootcamp added.").waitFor();
  added = await t.p.evaluate(() => window.__FIXTURES.tables.practices.at(-1));
  ok(
    added.kind === "bootcamp" && added.name === "Beginner Bootcamp" &&
      added.fee_cents === 2000,
    "a bootcamp needs a price and is saved with its name",
  );
  await done(t);
}
module.exports = { testAccountsFromTeamUp };
