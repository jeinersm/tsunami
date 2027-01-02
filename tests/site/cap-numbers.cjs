// Preferred cap numbers: the Account card, and where coaches see the ranking (an event's roster, never a practice's).
// Run by smoke.cjs, which passes its helpers and checks every call made here against the real schema.
const fs = require("fs");

const refused = "Pick a different number for each choice.";

async function testCapNumbers(
  { browser, base, page, done, ok, fixtures, practice, OTHER },
) {
  const player = fixtures();
  player.tables.profiles[0].cap_numbers = ["7", "11"];
  let t = await page(browser, base, player, "#account");
  const card = t.p.locator("#cap-numbers"),
    save = card.getByRole("button", { name: "Save cap numbers" });
  const values = () =>
    card.locator("select").evaluateAll((all) => all.map((x) => x.value).join());
  const saves = () => t.calls.filter((c) => c.name === "save_my_cap_numbers");
  await card.waitFor();
  ok(
    await values() === "7,11,",
    "cap numbers: Account shows the saved ranking in order",
  );
  await card.getByLabel("3rd choice").selectOption("4");
  await save.click();
  await t.p.getByText("Your cap numbers are saved.").waitFor();
  ok(
    saves().at(-1).values.p_numbers.join() === "7,11,4" &&
      await values() === "7,11,4",
    "cap numbers: saving sends all three choices in order and keeps them on the card",
  );
  await card.getByLabel("2nd choice").selectOption("7");
  await save.click();
  await t.p.getByText(refused).waitFor();
  ok(
    await values() === "7,7,4",
    "cap numbers: a refused save says why and keeps what was picked",
  );
  ok(
    await card.getByLabel("1st choice").locator("option").evaluateAll((all) =>
      all.map((x) => x.value).join()
    ) ===
      ",1,1A,2,3,4,5,6,7,8,9,10,11,12,13,14,15",
    "cap numbers: the choices are 1, 1A and 2 to 15",
  );
  for (const label of ["1st choice", "2nd choice", "3rd choice"]) {
    await card.getByLabel(label).selectOption("");
  }
  await save.click();
  await t.p.getByText("Your cap numbers are cleared.").waitFor();
  ok(
    saves().at(-1).values.p_numbers.length === 0 && await values() === ",,",
    "cap numbers: emptying every choice clears the ranking",
  );
  await done(t);

  const coach = fixtures({
    tables: {
      practices: [
        practice("p-open", 2),
        practice("p-cup", 5, { kind: "event", name: "Mavericks Cup" }),
      ],
    },
  });
  coach.tables.profiles[0].role = "coach";
  const row = (signup_id, practice_id, cap_numbers) => ({
    signup_id,
    practice_id,
    user_id: OTHER,
    first_name: "Alex",
    last_name: "Park",
    role: "field",
    status: "confirmed",
    paid_via: "membership",
    created_at: "2026-12-01T00:00:00Z",
    email: "alex@example.test",
    cap_numbers,
  });
  // The database sends the ranking for events only.
  coach.staffRoster = [
    row("r-1", "p-open", null),
    row("r-2", "p-cup", ["7", "11"]),
  ];
  t = await page(browser, base, coach, "#practices");
  const roster = async (id) => {
    const session = t.p.locator("#p-" + id);
    await session.getByRole("button", { name: "Roster and attendance ⌄" })
      .click();
    await session.getByRole("button", { name: "Download roster" }).waitFor();
    const [file] = await Promise.all([
      t.p.waitForEvent("download"),
      session.getByRole("button", { name: "Download roster" }).click(),
    ]);
    return { session, csv: fs.readFileSync(await file.path(), "utf8") };
  };
  const cup = await roster("p-cup");
  ok(
    await cup.session.getByText("Cap numbers, in order: 7, 11").isVisible() &&
      /Cap 1st choice/.test(cup.csv) && /7"?,"?11/.test(cup.csv),
    "cap numbers: an event's roster and download show each player's ranking",
  );
  const open = await roster("p-open");
  ok(
    !await open.session.getByText(/cap number/i).count() &&
      !/Cap 1st/.test(open.csv),
    "cap numbers: a practice's roster and download don't mention them",
  );
  await done(t);
}
module.exports = { testCapNumbers };
