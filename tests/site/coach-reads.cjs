// "Read by a Tsunami coach", and the two at-home exercises that match the month's focus. The rules are in
// tests/db/coach_reads.sql. Called by scenarios/training.cjs.
const fs = require("node:fs");
const path = require("node:path");
const migrations = path.join(__dirname, "../../supabase/migrations");
const BADGE = "✓ Checked by Tsunami";

async function testCoachReads(
  { browser, base, page, done, ok, coachOnly, fixtures },
) {
  // Every skill in the database has an answer in home-focus.js, and every exercise it names exists.
  const sql = fs.readdirSync(migrations).map((f) =>
    fs.readFileSync(path.join(migrations, f), "utf8")
  ).join("\n");
  const ids = [
    ...new Set(sql.match(/(?<=')(rec|int|comp|goalie)-[a-z0-9-]+(?=')/g)),
  ];
  const monthFocus = {
    month: "2027-01-01",
    focus: "Counterattack",
    skills: ["int-sprint", "rec-passing"],
  };
  let t = await page(browser, base, fixtures({ monthFocus }), "#at-home");
  await t.p.locator("#home-focus").waitFor();
  const checked = await t.p.evaluate(async (ids) => {
    const { FOR_SKILL, forFocus, amount } = await import(
      "/home-focus.js?v=__BUILD__"
    );
    const { EXERCISES } = await import("/home-exercises.js?v=__BUILD__");
    const named = Object.values(FOR_SKILL).flat();
    const pick = (focus, skills, player) =>
      forFocus({ focus, skills }, player).join();
    return {
      missing: ids.filter((id) => !FOR_SKILL[id]),
      unknown: named.filter((id) => !EXERCISES[id]),
      amounts: named.filter((id) => !/\d/.test(amount(id))),
      short: Object.keys(FOR_SKILL).filter((id) =>
        FOR_SKILL[id].length &&
        forFocus({ focus: "", skills: [id] }, { ball: false, goalie: true })
            .length !== 2
      ),
      picks: [
        pick("", ["rec-passing", "goalie-base"], { ball: true }),
        pick("", ["rec-passing", "goalie-base"], { ball: true, goalie: true }),
        pick("", ["goalie-base"], {}),
        pick("Man-up", []),
        pick("Team spirit", []),
      ],
    };
  }, ids);
  ok(
    ids.length > 30 && !checked.missing.length,
    "home focus: every skill has at-home exercises or says it has none",
  );
  ok(
    !checked.unknown.length && !checked.amounts.length,
    "home focus: every exercise it suggests exists and has an amount",
  );
  ok(!checked.short.length, "home focus: a player with no ball still gets two");
  ok(
    checked.picks.join(" ") ===
      "ballWall,rotation ballWall,wideHold wideHold,seatedEgg ballFakes,chop ",
    "home focus: goalie skills are for goalies, and the focus's words work when no skills are chosen",
  );
  const card = t.p.locator("#home-focus");
  ok(
    /In January the team is working on this: Counterattack\./.test(
      await card.innerText(),
    ) &&
      await t.p.locator("#home-focus > div > details").count() === 2,
    "at home: two exercises match the month's focus",
  );
  ok(
    !(await t.p.locator(".coach-read").count()),
    "coach reads: a player sees nothing on what no coach has read",
  );
  await done(t);

  // A coach marks a set. The mark stays after opening the page again, and a changed text loses it.
  t = await page(browser, base, { ...coachOnly(), canMark: true }, "#sets");
  const first = t.p.locator(".set-card").first();
  await first.waitFor();
  const title = await first.locator("h3").innerText();
  await first.getByRole("button", { name: "Mark as checked" }).click();
  await first.getByText(BADGE).waitFor();
  ok(
    await first.getByRole("button", { name: /^Undo/ }).evaluate((b) =>
      b === document.activeElement
    ),
    "coach reads: a coach marks a set, and the button takes it back",
  );
  await first.getByRole("button", { name: /^Undo/ }).click();
  await first.getByRole("button", { name: "Mark as checked" }).waitFor();
  ok(
    !(await first.getByText(BADGE).count()),
    "coach reads: undo takes the mark away from " + title,
  );
  await done(t);

  // What players see: right for the text a coach read, gone once it changes.
  t = await page(browser, base, fixtures(), "#sets");
  await t.p.locator("#swim-sets").waitFor();
  const prints = await t.p.evaluate(async () => {
    const { PLAN_ITEMS } = await import("/swim-sets.js?v=__BUILD__");
    const { fingerprint } = await import("/coach-reads.js?v=__BUILD__");
    return PLAN_ITEMS.filter((s) => !s.href).map((
      s,
    ) => [s.id, fingerprint([s.time, s.steps, s.levels])]);
  });
  ok(
    prints.every(([, f]) => /^[a-z0-9]{4,20}$/.test(f)) &&
      new Set(prints.map(([, f]) => f)).size === prints.length,
    "coach reads: every set has its own fingerprint",
  );
  await done(t);
  const print = Object.fromEntries(prints);
  const reads = {
    "set:swim-warm-up": print["swim-warm-up"],
    "set:swim-sprint": "old0old0old0",
  };
  t = await page(browser, base, fixtures({ reads }), "#sets");
  await t.p.locator("#swim-sets").waitFor();
  ok(
    await t.p.getByText(BADGE).count() === 1 &&
      !(await t.p.getByRole("button", { name: /Mark as read/ }).count()),
    "coach reads: players see the mark only while the text is the one a coach read, and no button",
  );
  await done(t);

  // The at-home program: exercises, classes and the 12 weeks can be marked, the trans and nonbinary section can't.
  t = await page(browser, base, { ...coachOnly(), canMark: true }, "#at-home");
  await t.p.locator("#at-home").waitFor();
  const names = await t.p.locator("#at-home .coach-read button").evaluateAll((
    b,
  ) => b.map((x) => x.getAttribute("aria-label")));
  ok(
    names.some((n) => /The 12 weeks/.test(n)),
    "coach reads: a coach can mark the 12 weeks",
  );
  await t.p.locator("[data-tab=classes]").click();
  await t.p.getByRole("button", { name: /^Open / }).first().click();
  const cls = await t.p.locator("#at-home .coach-read").count();
  ok(cls === 1, "coach reads: a coach can mark a class");
  await done(t);

  t = await page(browser, base, { ...coachOnly(), canMark: true }, "#at-home");
  await t.p.locator("[data-tab=exercises]").click();
  const counts = await t.p.evaluate(async () => [
    document.querySelectorAll("#at-home .coach-read").length,
    Object.keys((await import("/home-exercises.js?v=__BUILD__")).EXERCISES)
      .length,
  ]);
  ok(
    counts[0] === counts[1],
    "coach reads: a coach can mark every at-home exercise",
  );
  await t.p.locator("[data-gear=dumbbells]").click();
  await t.p.locator("summary", { hasText: "Goblet squat" }).click();
  await t.p.getByRole("button", { name: "Mark as checked: Goblet squat" })
    .click();
  await t.p.getByText(BADGE).first().waitFor();
  const marked = await t.p.evaluate(() =>
    window.__CALLS.filter((c) => c.name === "coach_set_read").map((c) =>
      c.values.p_item
    ).join()
  );
  ok(
    marked === "exercise:squat-dumbbells",
    "coach reads: each equipment version is marked by itself: " + marked,
  );
  await done(t);
}
module.exports = { testCoachReads };
