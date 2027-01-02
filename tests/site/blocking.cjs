// Blocking someone (20261229230000): the last day, what happens to the spots they hold, and the choice in Setup. The rules
// themselves are tested in tests/db_test.sql.
const { OTHER } = require("./fixtures.cjs");
const { openRow } = require("./harness.cjs");
const { ALEX } = require("./safety.cjs");
const { openSetup } = require("./harness.cjs");

async function testBlocking({ browser, base, page, done, ok, coachFixtures }) {
  const spotsHeld = {
    practices: [
      { signup_id: "s-held", label: "Martin Luther King Jr. Pool, Thu Jan 14", status: "confirmed", paid_cents: 1500 },
      { signup_id: "s-wait", label: "Martin Luther King Jr. Pool, Mon Jan 18", status: "waitlist", paid_cents: 0 },
    ],
    tournaments: [{ tournament_id: "t-1", label: "Spring Open", status: "spot" }],
  };
  const open = async (member, more) => {
    const t = await page(browser, base, coachFixtures({ members: [member], ...more }), "#coach/members");
    await t.p.locator("#memberlist").getByText("Alex Park").click();
    await openRow(t.p, "Sign-up access");
    return t;
  };
  const log = (t, name) =>
    t.p.evaluate((n) => (window.__FIXTURES.log || []).filter(([k]) => k === n).map(([, a]) => a), name);

  let t = await open(ALEX, { spotsHeld, tournamentRosters: { "t-1": [{ user_id: OTHER, answer: "in" }] } });
  await t.p.getByLabel("Reason, for other admins (optional)").fill("Missed payments");
  await t.p.getByLabel("Last day blocked (optional)").fill("2099-01-20");
  await t.p.getByRole("button", { name: "Block signups…" }).click();
  await t.p.getByText("They hold 3 spots").waitFor();
  const dialog = t.p.locator("#modal");
  ok(
    await dialog.getByText("$15 goes back to their card.").isVisible() &&
      await dialog.getByText("Mon Jan 18 · on the waitlist").isVisible() &&
      await dialog.getByRole("radio", { checked: true }).count() === 0,
    "blocking: the coach sees the spots they hold and what a refund would be, with no answer picked for them",
  );
  await dialog.getByRole("button", { name: "Block", exact: true }).click();
  await t.p.getByText("Choose what happens to their spots.").waitFor();
  ok(!(await log(t, "block")).length, "blocking: nothing happens until the coach picks");
  await dialog.getByLabel("Cancel and refund").check();
  await t.p.evaluate(() => {
    (window.__FIXTURES.rpcErrors ||= {}).coach_set_blocked = "Pick a later last day.";
  });
  await dialog.getByRole("button", { name: "Block", exact: true }).click();
  await dialog.getByText("Pick a later last day.").waitFor();
  ok(
    await dialog.getByLabel("Cancel and refund").isChecked() &&
      !t.calls.some((c) => /cancel-signup/.test(JSON.stringify(c))),
    "blocking: if it can't be saved, the window stays open and no spot is canceled",
  );
  await t.p.evaluate(() => {
    delete window.__FIXTURES.rpcErrors.coach_set_blocked;
  });
  await dialog.getByRole("button", { name: "Block", exact: true }).click();
  await t.p.getByText(/^Blocked, and their spots are canceled\./).waitFor();
  const [saved] = await log(t, "block");
  ok(
    saved.p_blocked === true && saved.p_until === "2099-01-20" && saved.p_note === "Missed payments" &&
      t.calls.filter((c) => /cancel-signup/.test(JSON.stringify(c))).length === 2 &&
      (await t.p.evaluate(() => window.__FIXTURES.tournamentRosters["t-1"][0].answer)) === "out",
    "blocking: it saves the reason and the last day, then cancels each spot",
  );
  await done(t);

  const keep = coachFixtures({ members: [ALEX], spotsHeld });
  keep.tables.settings[0].suspension_spots = "keep";
  t = await page(browser, base, keep, "#coach/members");
  await t.p.locator("#memberlist").getByText("Alex Park").click();
  await openRow(t.p, "Sign-up access");
  await t.p.getByRole("button", { name: "Block signups…" }).click();
  await t.p.getByText("They hold 3 spots").waitFor();
  ok(
    await t.p.getByLabel("Let them keep their spots").isChecked(),
    "blocking: the answer starts on what the club chose in Setup",
  );
  await t.p.locator("#modal").getByRole("button", { name: "Block", exact: true }).click();
  await t.p.getByText("Blocked.", { exact: true }).waitFor();
  ok(
    !t.calls.some((c) => /cancel-signup/.test(JSON.stringify(c))) && (await log(t, "block"))[0].p_until === null,
    "blocking: kept spots stay, and without a last day it has no end",
  );
  await done(t);

  t = await open({ ...ALEX, can_sign_up: false, tier_until: "2099-01-20", tier_note: "Missed payments" });
  await t.p.getByText("Blocked through Tue Jan 20.").waitFor();
  await t.p.getByRole("button", { name: "Unblock" }).click();
  await t.p.getByText("Unblocked.").waitFor();
  ok((await log(t, "block"))[0].p_blocked === false, "blocking: a coach sees when it ends and can end it now");
  await done(t);

  t = await page(browser, base, coachFixtures(), "#coach/setup");
  await openSetup(t.p, "Players");
  const panel = t.p.locator("#blocked-players");
  await panel.getByLabel("Decide each time").waitFor();
  ok(
    await panel.getByLabel("Decide each time").isChecked(),
    "setup: what happens to spots starts on deciding each time",
  );
  await panel.getByLabel("Cancel and refund their spots").check();
  await panel.getByRole("button", { name: "Save blocking setting" }).click();
  await t.p.getByText("Saved.", { exact: true }).waitFor();
  ok(
    await t.p.evaluate(() => window.__FIXTURES.tables.settings[0].suspension_spots) === "cancel",
    "setup: an admin chooses what happens to the spots of someone who is blocked",
  );
  await done(t);
}

module.exports = { testBlocking };
