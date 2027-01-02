// "Get help" and the list of player problems in Club tools. Who may read a case, what opens and closes one, and who is
// told is in tests/db/player_problems.sql.
const calls = (t, name) =>
  t.p.evaluate(
    (n) => window.__CALLS.filter((c) => c.name === n).map((c) => c.values),
    name,
  );

async function testPlayerProblems(
  { browser, base, page, done, ok, fixtures, coachFixtures },
) {
  const REFUSED = "Accept the code of conduct on your Account page first.";
  let t = await page(
    browser,
    base,
    fixtures({ claims: { goalie: { error: REFUSED } } }),
    "#practices",
  );
  const card = t.p.locator("#p-p-member");
  await card.getByRole("button", { name: "Reserve a goalie spot" }).click();
  await card.locator(".fault").getByRole("button", { name: "Get help" })
    .click();
  const sheet = t.p.locator("#modal");
  await sheet.getByText("We'll tell the board you saw this: " + REFUSED)
    .waitFor();
  await sheet.getByLabel("Anything to add?").fill("I did accept it");
  await sheet.getByRole("button", { name: "Send", exact: true }).click();
  await t.p.getByText("Sent. Someone from the board will get back to you.")
    .waitFor();
  const [asked] = await calls(t, "ask_for_help");
  ok(
    asked.p_what_happened === REFUSED &&
      asked.p_message === "I did accept it" &&
      asked.p_practice === "p-member" &&
      asked.p_contact === "" && asked.p_screen === "#practices",
    "help: the error that stopped someone goes with their message and the practice it was about",
  );
  const counted = await calls(t, "count_refusal");
  ok(
    counted.length === 1 &&
      JSON.stringify(counted[0]) === JSON.stringify({ p_message: REFUSED }),
    "help: the reason is counted once, with nothing about who",
  );
  await done(t);

  t = await page(browser, base, fixtures({ session: null }), "#sign-in");
  await t.p.locator("#auth").getByRole("button", { name: "Get help" }).click();
  await t.p.getByLabel("What do you need help with?").fill("I can't sign in");
  await t.p.getByRole("button", { name: "Send", exact: true }).click();
  await t.p.getByText("Add your email or phone number so we can answer you.")
    .waitFor();
  ok(
    !(await calls(t, "ask_for_help")).length,
    "help: someone signed out is asked how to reach them",
  );
  await t.p.getByLabel("Your email or phone number").fill("415-555-0100");
  await t.p.getByRole("button", { name: "Send", exact: true }).click();
  await t.p.getByText("Sent. Someone from the board will get back to you.")
    .waitFor();
  ok(
    (await calls(t, "ask_for_help"))[0].p_contact === "415-555-0100",
    "help: ...and that goes with it",
  );
  await done(t);

  t = await page(browser, base, fixtures({ helpFull: true }), "#account");
  await t.p.getByRole("button", { name: "Get help" }).click();
  await t.p.getByLabel("What do you need help with?").fill("Where do I pay?");
  await t.p.getByRole("button", { name: "Send", exact: true }).click();
  await t.p.getByText("Email secretary@tsunamipolo.org instead.").waitFor();
  ok(
    await t.p.getByLabel("What do you need help with?").inputValue() ===
      "Where do I pay?",
    "help: past the daily limit, the message stays and there's an address to write to",
  );
  await done(t);

  const row = {
    name: null,
    email: null,
    phone: null,
    contact: "",
    practice: null,
    what_happened: "",
    message: "",
    screen: "",
    build: "",
    browser: "",
    details: "",
    times: 1,
    created_at: "2026-12-12T18:00:00Z",
    last_at: "2026-12-12T18:00:00Z",
    handled_by_name: null,
    mine: false,
    closed_at: null,
    closed_by_name: null,
    outcome: "",
  };
  const pat = {
    name: "Pat Player",
    email: "pat@example.test",
    phone: "(415) 555-0100",
  };
  const cases = [
    {
      ...row,
      ...pat,
      id: 14,
      kind: "help",
      what_happened: REFUSED,
      message: "I did accept it",
      practice: "MLK Pool, Tue Dec 15",
      times: 3,
      screen: "#practices",
      browser: "iPhone iOS 26, Safari 26",
    },
    {
      ...row,
      ...pat,
      id: 13,
      kind: "renewal",
      what_happened:
        "A $75 payment for their Monthly membership didn't go through: Your card was declined.",
      handled_by_name: "Bea Board",
    },
    {
      ...row,
      id: 12,
      kind: "help",
      message: "I can't sign in",
      contact: "415-555-0199",
    },
    { ...row, id: 11, kind: "note", message: "The pay button does nothing" },
  ];
  const refusals = [{
    message: "This practice is full.",
    times: 9,
    last_day: "2026-12-12",
  }];
  t = await page(
    browser,
    base,
    coachFixtures({ cases, refusals }),
    "#coach/reports",
  );
  await t.p.locator("#cases-waiting").getByText("4 player problems to look at")
    .waitFor();
  await t.p.locator("#cases-waiting").getByRole("button", { name: "Open" })
    .click();
  const at = (id) => t.p.locator(`[data-k="case:${id}"]`);
  await at(14).waitFor();
  ok(
    await at(14).getByText(
      /Case 14 · .* · 3 times · MLK Pool, Tue Dec 15 · Nobody is on it yet/,
    ).isVisible() &&
      await at(14).getByRole("link", { name: "Email Pat Player" }).getAttribute(
          "href",
        ) === "mailto:pat@example.test" &&
      await at(14).getByRole("link", { name: "Call Pat Player" }).getAttribute(
          "href",
        ) === "tel:4155550100" &&
      await at(13).getByText(/Bea Board is on it/).isVisible() &&
      await at(12).getByText("Reach them at 415-555-0199").isVisible(),
    "problems: an admin sees who it is, what happened, how to reach them and who is on it",
  );
  ok(
    await t.p.locator("#refusals").getByText("This practice is full.")
      .isVisible(),
    "problems: below, why people were stopped and how often",
  );
  await at(14).getByRole("button", { name: "I'm on it" }).click();
  await at(14).getByText(/You're on it/).waitFor();
  await at(14).getByRole("button", { name: "Close case" }).click();
  await t.p.getByLabel("What was done").fill("Accepted it with them");
  await t.p.locator("#modal").getByRole("button", { name: "Close case" })
    .click();
  await t.p.getByText("1 closed case").click();
  ok(
    await at(14).getByText("What was done: Accepted it with them")
      .isVisible() &&
      await at(14).getByText(/Closed .* by Test Coach/).isVisible() &&
      await at(14).getByRole("button", { name: "Reopen" }).isVisible(),
    "problems: a closed case moves out of the way, says what was done, and can be reopened",
  );
  ok(
    !(await calls(t, "admin_cases_sent")).length,
    "problems: nothing about Claude while that switch is off",
  );
  await done(t);

  const casesSent = [
    {
      case_id: 14,
      asked_at: "2026-12-12T18:05:00Z",
      failed: false,
      words: "Case 14\nKind: asked for help",
    },
    {
      case_id: 13,
      asked_at: "2026-12-12T18:05:00Z",
      failed: true,
      words: "Case 13",
    },
  ];
  const on = coachFixtures({ cases, refusals, casesSent });
  on.tables.settings = on.tables.settings.map((r) => ({
    ...r,
    features: { cases_to_claude: true },
  }));
  t = await page(browser, base, on, "#coach/reports");
  await t.p.locator("#cases-waiting").getByRole("button", { name: "Open" })
    .click();
  await at(14).getByText("What Claude got").click();
  ok(
    await at(14).getByText("Kind: asked for help").isVisible() &&
      await at(13).getByText("Claude didn't get this case").isVisible() &&
      !await at(12).getByText(/Claude/).count(),
    "problems: an admin can read exactly what Claude got, and sees when it didn't get one",
  );
  await done(t);
}
module.exports = { testPlayerProblems };
