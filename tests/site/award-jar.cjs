// The award jar: adding and removing notes, and coaches turning them into superlatives (20270105016000).
const { becomes } = require("./harness.cjs");
const flat = async (l) => (await l.innerText()).replace(/\s+/g, " ");
const jar = (rest) => ({
  season: 2026,
  reading: null,
  can_add: true,
  mine: [],
  seasons: null,
  ...rest,
});
const NOTES = [
  {
    id: "n-1",
    season: 2026,
    note: "Six shots in one scrimmage, all off the same post",
    title: "The Brick",
  },
  {
    id: "n-2",
    season: 2026,
    note: "Sang opera from the goal for a whole practice",
    title: "The Valkyrie Crier",
  },
  {
    id: "n-3",
    season: 2026,
    note: "Brought donuts to every 7 AM practice in October",
    title: null,
  },
];

async function testAwardJar(
  { browser, base, page, done, ok, fixtures, coachFixtures },
) {
  const on = (fx, features = { award_jar: true }) => {
    fx.tables.settings[0].features = features;
    return fx;
  };
  let t = await page(browser, base, fixtures(), "#practice-p-open");
  await t.p.locator("#p-p-open").waitFor();
  ok(
    !(await t.p.locator('a[href="#award-jar"]').count()),
    "award jar: not in the menu while it is off",
  );
  await done(t);

  t = await page(
    browser,
    base,
    on(fixtures({ awardJar: jar({ mine: [NOTES[0]] }) })),
    "#award-jar",
  );
  const form = t.p.locator("#jar-form"),
    note = form.getByLabel("What happened");
  await note.fill("Too much");
  await form.getByRole("button", { name: "Add to the jar" }).click();
  await t.p.getByText("You have 30 notes in the jar.").first().waitFor();
  await t.p.locator("#app:not(.busy)").waitFor();
  ok(
    await note.inputValue() === "Too much",
    "award jar: what you typed stays when it can't be saved",
  );
  await note.fill("Lost a cap in the gutter");
  await form.getByLabel("Award name (optional)").fill("Lost and Found");
  await form.getByRole("button", { name: "Add to the jar" }).click();
  await t.p.getByText("Your note is in the jar.").waitFor();
  await t.p.locator("#app:not(.busy)").waitFor();
  const mine = t.p.locator("#my-jar-notes");
  await mine.getByText("Lost a cap in the gutter").waitFor(); // the list is read again after the message
  ok(
    await becomes(async () =>
      /Lost and Found Lost a cap in the gutter Remove The Brick/.test(
        await flat(mine),
      ) &&
      await note.inputValue() === "" &&
      !(await t.p.locator(".jar-notes").count())
    ),
    "award jar: a player adds a note, sees their own, and not everyone's",
  );
  await mine.getByRole("button", { name: "Remove The Brick" }).click();
  await t.p.getByRole("dialog").getByRole("button", {
    name: "Remove",
    exact: true,
  }).click();
  await t.p.getByText("Note removed.").waitFor();
  await t.p.locator("#app:not(.busy)").waitFor();
  await mine.getByText("The Brick").waitFor({ state: "detached" });
  ok(
    !/The Brick/.test(await flat(mine)),
    "award jar: a player removes their own note",
  );
  await done(t);

  t = await page(
    browser,
    base,
    on(fixtures({ awardJar: jar({ can_add: false }) })),
    "#award-jar",
  );
  await t.p.getByText("This opens after your first practice.").waitFor();
  ok(
    !(await t.p.locator("#jar-form").count()),
    "award jar: no form before a first practice",
  );
  await done(t);

  const past = (id, season, note) => ({ id, season, note, title: null });
  t = await page(
    browser,
    base,
    on(coachFixtures({
      awardJar: jar({
        season: 2028,
        reading: 2028,
        mine: [past("n-7", 2026, "Swam in a tutu")],
        seasons: [
          { season: 2028, notes: [] },
          { season: 2027, notes: [past("n-8", 2027, "Refereed in heels")] },
          { season: 2026, notes: [past("n-7", 2026, "Swam in a tutu")] },
        ],
      }),
    })),
    "#award-jar",
  );
  const years = t.p.locator("#jar-history");
  await years.getByText("Players' notes from 2027").click();
  ok(
    await years.getByText("Refereed in heels").isVisible() && !(await years.getByText("Swam in a tutu").isVisible()),
    "award jar: an admin opens a past year's notes",
  );
  await t.p.getByText("Your notes from 2026").click();
  ok(
    await t.p.locator("#my-jar-notes").getByText("Swam in a tutu").isVisible(),
    "award jar: your own notes from past years are kept",
  );
  await done(t);

  const both = { award_jar: true, superlatives: true };
  const open = () =>
    jar({
      reading: 2026,
      seasons: [
        { season: 2026, notes: NOTES.map((n) => ({ ...n })) },
        {
          season: 2027,
          notes: [{ id: "n-4", season: 2026, note: "Wore two caps", title: "Double Capped" }],
        },
      ],
    });
  t = await page(
    browser,
    base,
    on(coachFixtures({ awardJar: open() }), both),
    "#award-jar",
  );
  await t.p.locator("#jar-notes-2026").getByText("The Valkyrie Crier")
    .waitFor();
  ok(
    await t.p.locator("#jar-notes-2027").getByText("Double Capped").isVisible(),
    "award jar: in January an admin sees both years, apart",
  );
  await t.p.getByRole("link", { name: "Choose the awards" }).click();
  const titles = t.p.locator("#superlatives-setup").getByLabel(
    "Awards, one on each line",
  );
  await titles.fill("Best Speedo");
  await t.p.getByRole("button", { name: "Add award The Brick" }).click();
  await t.p.getByRole("button", { name: "Add award The Brick" }).click();
  ok(
    await titles.inputValue() === "Best Speedo\nThe Brick",
    "award jar: a coach adds an award name from a note, once",
  );
  ok(
    !(await t.p.getByText("Double Capped").count()),
    "award jar: the vote uses the notes of its own year",
  );
  await t.p.getByRole("button", { name: "Open voting" }).click();
  await t.p.getByText("Voting is open.").waitFor();
  const saved = await t.p.evaluate(() => __FIXTURES.log.find(([name]) => name === "superlatives")[1].p_titles);
  ok(
    saved.join() === "Best Speedo,The Brick",
    "award jar: and it goes into the vote",
  );
  await done(t);
}
module.exports = { testAwardJar };
