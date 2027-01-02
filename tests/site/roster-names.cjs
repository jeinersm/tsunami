// Who sees names on rosters (20261229210000): what a player reads when the database leaves names out, and the choice in
// Setup. The rule itself is tested in tests/db_test.sql.
const { OTHER } = require("./fixtures.cjs");
const { openSetup } = require("./harness.cjs");

async function testRosterNames({ browser, base, page, done, ok, fixtures, coachFixtures, ME }) {
  const counts = (id, field, goalie, wait) => ({
    practice_id: id,
    field_taken: field,
    goalie_taken: goalie,
    field_waitlist: wait,
    goalie_waitlist: 0,
  });
  const row = (user_id, display_name) => ({
    practice_id: "p-open",
    user_id,
    role: "field",
    status: "confirmed",
    display_name,
    place: null,
    created_at: new Date().toISOString(),
  });
  const hidden = (choice, rows) => {
    const fx = fixtures({ tables: { practice_roster: rows, practice_signup_counts: [counts("p-open", 11, 1, 2)] } });
    fx.tables.settings[0].roster_names = choice;
    return fx;
  };
  const openRoster = async (fx) => {
    const t = await page(browser, base, fx, "#practice-p-open");
    return [t, t.p.locator("#p-p-open")];
  };

  const nobody = await openRoster(fixtures({ tables: { practice_roster: [], practice_signup_counts: [] } }));
  await nobody[1].getByText("Someone has to go first.").waitFor();
  ok(
    await nobody[1].getByText("No one yet").count() === 1 &&
      await nobody[1].locator(".part", { hasText: "Who's going" }).evaluate((el) =>
        el.querySelector(".filling").getBoundingClientRect().top >=
          el.querySelector(".going span").getBoundingClientRect().bottom &&
        !el.querySelector(".roster").getBoundingClientRect().height
      ),
    "roster: with nobody signed up it says so once, and the water covers nothing",
  );
  await done(nobody[0]);

  let [t, card] = await openRoster(hidden("been", []));
  await card.getByText("You'll see names after your first practice.").waitFor();
  ok(
    await card.getByText("12 going").isVisible() && await card.locator(".av").count() === 0 &&
      !(await card.getByText("No one yet").count()),
    "roster names: a new account reads how many are going and when names show, not an empty list",
  );
  await done(t);

  [t, card] = await openRoster(hidden("numbers", [row(ME, "Jamie R.")]));
  await card.getByText("The club shows numbers here, not names.").waitFor();
  ok(
    await card.getByText("Jamie R. (you)").isVisible(),
    "roster names: with numbers only, a player still finds themselves",
  );
  await done(t);

  [t, card] = await openRoster(hidden("been", [row(OTHER, "Alex P.")]));
  await card.locator(".roster").getByText("Alex P.").waitFor();
  ok(
    !(await card.getByText("You'll see names").count()),
    "roster names: someone who sees a teammate gets no note about hidden names",
  );
  await done(t);

  // Tournaments and team events say the same.
  const cup = hidden("going", []);
  Object.assign(cup, {
    tournaments: [{
      id: "cup",
      name: "Roster Cup",
      starts_on: "2099-03-20",
      ends_on: "2099-03-21",
      field_cap: 10,
      goalie_cap: 2,
      field_taken: 6,
      goalie_taken: 1,
      team_count: 1,
      answers_open: true,
    }],
    tournamentRosters: {},
  });
  t = await page(browser, base, cup, "#tournaments/" + cup.tournaments[0].id);
  await t.p.getByText("7 players in. You'll see names once you're going.").waitFor();
  ok(!(await t.p.getByText("Who's in").count()), "roster names: a tournament gives the count when names are hidden");
  await done(t);

  const party = hidden("numbers", []), at = (h) => new Date(Date.now() + h * 36e5).toISOString();
  party.tables.settings[0].features = { club_events: true };
  party.clubEvents = [{
    id: "e-1",
    kind: "social",
    title: "Roster Picnic",
    place: "",
    starts_at: at(72),
    ends_at: at(75),
    details: "",
    link_url: null,
    guests_ok: true,
    cancelled: false,
    my_guests: 0,
    count: 5,
    going: ["Jamie R."],
    names_hidden: true,
    shifts: [],
  }];
  t = await page(browser, base, party, "#events/" + party.clubEvents[0].id);
  await t.p.getByText("5 going, you included. The club shows numbers here, not names.").waitFor();
  ok(true, "roster names: a team event gives the count when names are hidden");
  await done(t);

  // An admin picks, sees what it means for each player, and saves.
  t = await page(browser, base, coachFixtures(), "#coach/setup");
  await openSetup(t.p, "Players");
  const panel = t.p.locator("#roster-names");
  const example = (who) => panel.locator(".li").filter({ has: t.p.getByText(who, { exact: true }) });
  await panel.getByLabel("Players who have been to a practice").waitFor();
  ok(
    await panel.getByLabel("Players who have been to a practice").isChecked() &&
      /no names/.test(await example("New account with a spot").innerText()) &&
      /Alex A\./.test(await example("Been to a practice, no spot").innerText()),
    "setup: names start with players who have been to a practice, and the examples say so",
  );
  await panel.getByLabel("Only people going to that practice, tournament or event").check();
  ok(
    /Alex A\./.test(await example("New account with a spot").innerText()) &&
      /no names/.test(await example("Been to a practice, no spot").innerText()),
    "setup: the examples follow the choice before it is saved",
  );
  await panel.getByRole("button", { name: "Save who sees names" }).click();
  await t.p.getByText("Saved.", { exact: true }).waitFor();
  ok(
    await t.p.evaluate(() => window.__FIXTURES.tables.settings[0].roster_names) === "going",
    "setup: an admin saves who sees names on rosters",
  );
  await done(t);
}

module.exports = { testRosterNames };
