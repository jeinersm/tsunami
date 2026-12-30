// Plans for after practice, on the practice's card (20270106040000).
const { signup } = require("./fixtures.cjs");

const flat = async (l) => (await l.innerText()).replace(/\s+/g, " ");

async function testAfterPractice({ browser, base, page, done, ok, fixtures }) {
  // p-open is moved to start in two hours, and the player has a spot.
  const going = (over, on = true) => {
    const fx = fixtures(over);
    const p = fx.tables.practices.find((x) => x.id === "p-open");
    p.starts_at = new Date(Date.now() + 2 * 36e5).toISOString();
    p.ends_at = new Date(Date.now() + 4 * 36e5).toISOString();
    fx.tables.signups = [signup("s-after", "p-open", { status: "confirmed", paid_via: "membership" })];
    if (on) fx.tables.settings[0].features = { after_practice: true };
    return fx;
  };
  const post = (t) => t.p.getByRole("button", { name: "Post a plan for after practice" });
  let t = await page(browser, base, going({}, false));
  await t.p.locator("#p-p-open").waitFor();
  ok(
    !(await post(t).count()) && !t.calls.some((c) => c.name === "after_practice_feed"),
    "after practice: nothing shows or loads while it is off",
  );
  await done(t);

  t = await page(browser, base, going({}));
  await post(t).waitFor();
  ok(await post(t).count() === 1, "after practice: only a practice the player has a spot at, from the day before");
  await post(t).click();
  const form = t.p.getByRole("dialog");
  await form.getByLabel("Where").fill("Lookout");
  await form.getByLabel("Details (optional)").fill("Upstairs, from 9");
  await form.getByRole("button", { name: "Post" }).click();
  await t.p.getByText("Posted. You're in.").waitFor();
  const line = lineOf(t);
  await line.getByText("After practice: Lookout").waitFor();
  ok(
    await flat(line) === "After practice: Lookout Upstairs, from 9 In: Jamie R. ✓ I'm in Change",
    "after practice: a player posts where people are going, and is in",
  );
  await line.getByRole("button", { name: "Change the plan for after practice" }).click();
  await form.getByRole("button", { name: "Remove" }).click();
  await form.getByRole("button", { name: "Remove plan" }).click();
  await t.p.getByText("Plan removed.").waitFor();
  await post(t).waitFor();
  ok(true, "after practice: whoever posted the plan can remove it");
  await done(t);

  const plan = { place: "Lookout", details: "", can_edit: false, in: false, count: 2, names: ["Alex P.", "Sam R."] };
  t = await page(browser, base, going({ after: { "p-open": plan } }));
  await lineOf(t).getByRole("button", { name: "I'm in" }).click();
  await t.p.getByText("You're in.").waitFor();
  await lineOf(t).getByText("In: Alex P., Sam R., Jamie R.").waitFor();
  ok(
    !(await lineOf(t).getByRole("button", { name: "Change" }).count()),
    "after practice: others tap I'm in, and can't change the plan",
  );
  await done(t);
  t = await page(browser, base, going({ after: { "p-open": { ...plan, names: null } } }));
  await lineOf(t).waitFor();
  ok(
    await flat(lineOf(t)) === "After practice: Lookout 2 in I'm in",
    "after practice: only the count shows when the club hides names",
  );
  await done(t);
}
const lineOf = (t) => t.p.locator('[data-k="after:p-open"]');
module.exports = { testAfterPractice };
