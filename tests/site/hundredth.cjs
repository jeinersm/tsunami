// The hundredth practice cap: asking the player, the list for coaches, and check-in (20270106012000).
const flat = async (l) => (await l.innerText()).replace(/\s+/g, " ");

async function testHundredth({ browser, base, page, done, ok, fixtures, coachOnly, checkinFx }) {
  const on = (fx) => {
    fx.tables.settings[0].features = { hundredth_cap: true };
    return fx;
  };
  const close = { open: true, ask: true, answer: null, practices: 94 };
  let t = await page(browser, base, fixtures({ hundredth: close }));
  await t.p.locator("#p-p-open").waitFor();
  ok(
    !(await t.p.locator("#hundredth").count()) && !t.calls.some((c) => c.name === "my_hundredth_cap"),
    "hundredth practice: nothing is asked or loaded while it is off",
  );
  await done(t);

  t = await page(browser, base, on(fixtures({ hundredth: close })));
  const row = t.p.locator("#hundredth");
  await row.waitFor();
  ok(
    /^You've been to 94 practices\. At 100, a coach hands you a cap at the pool\. How would you like to get it\? Only coaches see your answer\. In front of everyone Quietly No cap$/
      .test(await flat(row)),
    "hundredth practice: a player close to 100 is asked how they'd like their cap",
  );
  await done(t);
  t = await page(browser, base, on(fixtures({ hundredth: close })));
  await t.p.locator("#hundredth").getByRole("button", { name: "Quietly" }).click();
  await t.p.getByText("Saved. Only coaches can see your answer.").waitFor();
  await t.p.locator("#hundredth").waitFor({ state: "detached" });
  await t.p.evaluate(() => {
    location.hash = "#account";
  });
  const choice = t.p.getByLabel("How you'd like to get it");
  await choice.waitFor();
  const before = await choice.inputValue();
  await choice.selectOption("none");
  await t.p.getByText("Saved. Only coaches can see your answer.").waitFor();
  ok(
    before === "quiet" && await t.p.evaluate(() => window.__FIXTURES.hundredth.answer) === "none",
    "hundredth practice: it asks once, and the answer can be changed in Account",
  );
  await done(t);

  const caps = [
    {
      user_id: "h-1",
      name: "Alex Park",
      practices: 99,
      answer: "fuss",
      next_at: "2027-01-09T03:00:00Z",
      next_title: "MLK Pool",
      given_at: null,
      at: "p-now",
    },
    {
      user_id: "h-2",
      name: "Sam Rivera",
      practices: 92,
      answer: null,
      next_at: null,
      next_title: null,
      given_at: null,
    },
  ];
  t = await page(browser, base, on(Object.assign(coachOnly(), { caps })), "#coach/reports");
  const list = t.p.locator("#hundredth-caps");
  await list.waitFor();
  const text = await flat(list);
  ok(
    /Alex Park 99 practices · In front of everyone · 100th: .*Jan 8.*, MLK Pool Cap given Sam Rivera 92 practices · Not answered yet$/
      .test(text),
    "hundredth practice: a coach sees who is close, what they want and when it is",
  );
  await done(t);

  t = await page(browser, base, on(Object.assign(checkinFx(20), { caps })), "#checkin/p-now");
  const today = t.p.locator('[data-k="cap:h-1"]');
  await today.waitFor();
  ok(
    /Alex Park: 100th practice They'd like their cap in front of everyone\./.test(await flat(today)) &&
      !(await t.p.getByText("Sam Rivera").count()),
    "hundredth practice: check-in shows only who gets a cap today",
  );
  await done(t);
  t = await page(browser, base, on(Object.assign(checkinFx(20), { caps })), "#checkin/p-now");
  await t.p.getByRole("button", { name: "Cap given to Alex Park" }).click();
  await t.p.getByText("Marked as given.").waitFor();
  await t.p.locator('[data-k="cap:h-1"]').waitFor({ state: "detached" });
  ok(true, "hundredth practice: once the cap is given, the note goes away");
  await done(t);
}
module.exports = { testHundredth };
