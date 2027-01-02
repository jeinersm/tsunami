// Questions, comments and concerns: the form members send and the board's list. Who may read what, and what is kept
// about the sender, is in tests/db/member_feedback.sql.
const ANN = "aaaaaaaa-0000-4000-8000-000000000001",
  BEA = "aaaaaaaa-0000-4000-8000-000000000002";

async function testFeedback(
  { browser, base, page, done, ok, fixtures, coachFixtures },
) {
  const feedbackReaders = [{ id: ANN, name: "Ann A." }, {
    id: BEA,
    name: "Bea B.",
  }];
  const on = (F) => {
    F.tables.settings[0].features = { member_feedback: true };
    return F;
  };
  // With the keyboard, as a person would: the browser then knows that the fields below moved because of the choice.
  const chooseConcern = async (t) => {
    await t.p.getByLabel("What is it?").focus();
    await t.p.keyboard.type("Con");
  };
  let t = await page(
    browser,
    base,
    on(fixtures({ feedbackReaders })),
    "#practices",
  );
  await t.p.locator(".primary-nav").getByRole("link", { name: "Team" }).click();
  await t.p.getByRole("link", { name: "Questions, comments and concerns" })
    .click();
  await t.p.getByRole("button", { name: "Send", exact: true }).click();
  await t.p.getByText("Choose question, comment or concern.").waitFor();
  await chooseConcern(t);
  await t.p.getByRole("button", { name: "Send", exact: true }).click();
  await t.p.getByText("Write your message first.").waitFor();
  ok(
    await t.p.locator("#feedback").getByRole("link", {
      name: "Safety and conduct",
    }).isVisible() &&
      !(await t.p.getByLabel("Include my name and email").isChecked()),
    "feedback: a concern points to the safety page, and the name is left off unless asked for",
  );
  await t.p.getByLabel("Your message").fill(
    "Practice starts late when Bea opens the pool.",
  );
  await t.p.getByLabel("Bea B.").check();
  await done(t);

  t = await page(browser, base, on(fixtures({ feedbackReaders })), "#feedback");
  await chooseConcern(t);
  await t.p.getByLabel("Your message").fill(
    "Practice starts late when Bea opens the pool.",
  );
  await t.p.getByLabel("Bea B.").check();
  await t.p.getByRole("button", { name: "Send", exact: true }).click();
  await t.p.getByRole("heading", { name: "Sent to the board" }).waitFor();
  const sent = () => t.p.evaluate(() => window.__FIXTURES.log);
  const [, first] = (await sent()).find(([k]) => k === "feedback");
  ok(
    first.p_kind === "concern" && first.p_named === false && first.p_pass &&
      JSON.stringify(first.p_kept_from) === `["${BEA}"]`,
    "feedback: a concern goes without a name and is kept from the board member it is about",
  );
  await t.p.getByRole("button", { name: "Send another" }).click();
  await chooseConcern(t);
  await t.p.getByLabel("Ann A.").check();
  await t.p.getByLabel("What is it?").selectOption("question");
  await t.p.getByLabel("Your message").fill("Are there new caps?");
  await t.p.getByLabel("Include my name and email").check();
  ok(
    await t.p.getByLabel("Ann A.").isHidden(),
    "feedback: a question doesn't ask who it is about",
  );
  await t.p.getByRole("button", { name: "Send", exact: true }).click();
  await t.p.getByText("They'll see your name and can email you back.")
    .waitFor();
  const second = (await sent()).filter(([k]) => k === "feedback")[1][1];
  ok(
    second.p_named === true && second.p_pass === null &&
      second.p_kept_from.length === 0,
    "feedback: a question can carry a name, and a hidden choice isn't sent",
  );
  await done(t);

  t = await page(browser, base, on(fixtures()), "#feedback");
  await chooseConcern(t);
  await t.p.getByText("Everyone on the board can read this.").waitFor();
  ok(
    !(await t.p.getByText("Is it about someone on the board?").count()),
    "feedback: someone who can't see the board's names is told the whole board reads it",
  );
  await done(t);

  t = await page(browser, base, fixtures(), "#feedback");
  await t.p.getByText("This page is turned off.").waitFor();
  await t.p.locator(".mebtn").click();
  ok(
    !(await t.p.locator("a[href='#feedback']").count()),
    "feedback: until an admin turns it on, the page and its link are gone",
  );
  await t.p.keyboard.press("Escape");
  await done(t);

  const row = {
    sent_on: "2026-12-10",
    name: null,
    email: null,
    kept_from_names: [],
    done_on: null,
    done_by_name: null,
  };
  const feedback = [
    {
      ...row,
      id: "f1",
      kind: "concern",
      body: "Practice starts late.",
      kept_from_names: ["Bea Board"],
    },
    {
      ...row,
      id: "f2",
      kind: "question",
      body: "Are there new caps?",
      name: "Pat Player",
      email: "pat@example.test",
    },
  ];
  t = await page(
    browser,
    base,
    on(coachFixtures({ feedback })),
    "#coach/reports",
  );
  await t.p.locator("#feedback-waiting").getByText(
    "2 messages from members for the board",
  ).waitFor();
  await t.p.locator("#feedback-waiting").getByRole("button", { name: "Read" })
    .click();
  const list = t.p.locator("#feedback-list");
  await list.waitFor();
  ok(
    await list.getByText(
      "Don't discuss this with Bea Board. The sender asked us not to show it to them.",
    )
      .isVisible() &&
      await list.getByText("No name · Thu Dec 10").isVisible() &&
      await list.getByRole("link", { name: "Email Pat Player" }).getAttribute(
          "href",
        ) === "mailto:pat@example.test",
    "feedback: the board sees who a concern was kept from, and can email someone who gave a name",
  );
  await list.getByRole("button", { name: "Mark as done" }).first().click();
  await list.getByText("1 message marked done").click();
  ok(
    await list.getByText(/Done Sat Dec 12 by Test Coach/).isVisible(),
    "feedback: a message marked done moves out of the way and says who did it",
  );
  await done(t);
}
module.exports = { testFeedback };
