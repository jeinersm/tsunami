// Plans for after practice, on the practice's card (20270106013000).
const { signup } = require("./fixtures.cjs");

const flat = async (l) => (await l.innerText()).replace(/\s+/g, " ");

async function testAfterPractice({ browser, base, page, done, ok, fixtures }) {
  // p-open is moved to start in two hours, and the player has a spot.
  const going = (over, on = true) => {
    const fx = fixtures(over);
    const p = fx.tables.practices.find((x) => x.id === "p-open");
    p.starts_at = new Date(Date.now() + 2 * 36e5).toISOString();
    p.ends_at = new Date(Date.now() + 4 * 36e5).toISOString();
    fx.tables.signups = [
      signup("s-after", "p-open", {
        status: "confirmed",
        paid_via: "membership",
      }),
    ];
    if (on) fx.tables.settings[0].features = { after_practice: true };
    return fx;
  };
  const post = (t) =>
    t.p.getByRole("button", { name: "Suggest a place for after practice" });
  let t = await page(browser, base, going({}, false));
  await t.p.locator("#p-p-open").waitFor();
  ok(
    !(await post(t).count()) &&
      !t.calls.some((c) => c.name === "after_practice_feed"),
    "after practice: nothing shows or loads while it is off",
  );
  await done(t);

  t = await page(browser, base, going({}));
  await post(t).waitFor();
  ok(
    await post(t).count() === 1,
    "after practice: only a practice the player has a spot at, from the day before",
  );
  await post(t).click();
  const form = t.p.getByRole("dialog");
  await form.getByLabel("Where").fill("Lookout");
  await form.getByLabel("Details (optional)").fill("Upstairs, from 9");
  await form.getByRole("button", { name: "Suggest" }).click();
  await t.p.getByText("Place added. You're in.").waitFor();
  const line = lineOf(t);
  await line.getByText("Lookout").waitFor();
  ok(
    await flat(line) ===
      "After practice Lookout Upstairs, from 9 In: Jamie R. ✓ I'm in Change",
    "after practice: a player suggests a place, is in, and can suggest only one",
  );
  await line.getByRole("button", { name: "Change Lookout" }).click();
  await form.getByRole("button", { name: "Remove" }).click();
  await form.getByRole("button", { name: "Remove place" }).click();
  await t.p.getByText("Place removed.").waitFor();
  await post(t).waitFor();
  ok(true, "after practice: whoever suggested the place can remove it");
  await done(t);

  const place = (id, name, names) => ({
    id,
    place: name,
    details: "",
    mine: false,
    can_edit: false,
    in: false,
    count: names.length,
    names,
  });
  const two = [
    place("a1", "Lookout", ["Alex P.", "Sam R."]),
    place("a2", "Beaux", ["Morgan T."]),
  ];
  t = await page(browser, base, going({ after: { "p-open": two } }));
  await lineOf(t).getByRole("button", { name: "I'm in: Lookout" }).click();
  await lineOf(t).getByText("In: Alex P., Sam R., Jamie R.").waitFor();
  await lineOf(t).getByRole("button", { name: "I'm in: Beaux" }).click();
  await lineOf(t).getByText("In: Morgan T., Jamie R.").waitFor();
  ok(
    await flat(lineOf(t)) ===
      "After practice Lookout In: Alex P., Sam R. I'm in Beaux In: Morgan T., Jamie R. ✓ I'm in Suggest another place",
    "after practice: several places show, I'm in moves to the one tapped, and others can't change them",
  );
  await lineOf(t).getByRole("button", { name: "Suggest another place" })
    .click();
  await t.p.getByRole("dialog").getByLabel("Where").fill("Toad Hall");
  await t.p.getByRole("dialog").getByRole("button", { name: "Suggest" })
    .click();
  await lineOf(t).getByText("Toad Hall").waitFor();
  ok(
    !(await lineOf(t).getByRole("button", { name: "Suggest another place" })
      .count()),
    "after practice: a second player can add another place",
  );
  await done(t);
  t = await page(
    browser,
    base,
    going({ after: { "p-open": [{ ...two[0], names: null }] } }),
  );
  await lineOf(t).waitFor();
  ok(
    await flat(lineOf(t)) ===
      "After practice Lookout 2 in I'm in Suggest another place",
    "after practice: only the count shows when the club hides names",
  );
  await done(t);

  // Without a spot: where and how many, and what to do to join.
  const looking = going({
    after: { "p-open": [{ ...two[0], names: null, can_join: false }] },
  });
  looking.tables.signups = [];
  t = await page(browser, base, looking);
  await lineOf(t).waitFor();
  ok(
    await flat(lineOf(t)) ===
      "After practice Lookout 2 in Book a spot to see the details and say you're in.",
    "after practice: before booking, a player sees where people are going and how many",
  );
  await done(t);

  t = await page(
    browser,
    base,
    going({ asRows: true, after: { "p-member": two, "p-free": [two[0]] } }),
  );
  const row = (id) => t.p.locator(`#p-${id}.row-card`);
  await row("p-member").waitFor();
  ok(
    await row("p-member").getByText("After practice: 2 places, 3 in")
          .count() === 1 &&
      await row("p-free").getByText("After practice: Lookout, 2 in").count() ===
        1,
    "after practice: a practice in the list stays a short row, with a line about the places",
  );
  await row("p-free").getByRole("button").click();
  await t.p.locator('[data-k="after:p-free"]').getByText("Lookout").waitFor();
  ok(true, "after practice: opening the row shows the places");
  await done(t);
}
const lineOf = (t) => t.p.locator('[data-k="after:p-open"]');
module.exports = { testAfterPractice };
