async function testTournaments({ browser, base, page, fixtures, ok, done }) {
  const march = {
    id: "bay-open",
    name: "Bay Open",
    starts_on: "2027-03-20",
    ends_on: "2027-03-21",
    is_big: true,
    golden_gate_from: "2027-03-15",
  };

  // On the Pacific DST side of the boundary, midnight is 07:00 UTC.
  const theme = (t) =>
    t.p.locator("html").evaluate((el) => el.classList.contains("gate"));
  const at = (time) => (p) => p.clock.setFixedTime(new Date(time));
  const member = await page(
    browser,
    base,
    fixtures({ tournaments: [march] }),
    "#tournaments",
    "",
    at("2027-03-15T07:00:00Z"),
  );
  await member.p.getByRole("heading", { name: "Bay Open" }).waitFor();
  ok(
    await theme(member) &&
      await member.p.locator(".brand small").textContent() ===
        "Tournament week" &&
      await member.p.getByRole("button", { name: /edit|pay|reply/i })
          .count() === 0,
    "tournaments: name and dates are visible to a signed-in player on Golden Gate Monday",
  );
  await done(member);

  for (
    const [instant, active, description] of [
      ["2027-03-15T06:59:59Z", false, "one second before Pacific Monday"],
      [
        "2027-03-22T06:59:59Z",
        true,
        "the final second of the Pacific tournament day",
      ],
      ["2027-03-22T07:00:00Z", false, "midnight after the tournament ends"],
    ]
  ) {
    const t = await page(
      browser,
      base,
      fixtures({ tournaments: [march] }),
      "#tournaments",
      "",
      at(instant),
    );
    await t.p.getByRole("heading", { name: "Bay Open" }).waitFor();
    ok(
      await theme(t) === active,
      "tournaments: Golden Gate state at " + description,
    );
    await done(t);
  }

  const staff = fixtures({ staff: true });
  staff.tables.profiles[0].role = "coach";
  const coach = await page(
    browser,
    base,
    staff,
    "#tournaments",
    "",
    at("2027-03-15T07:00:00Z"),
  );
  await coach.p.getByRole("button", { name: "Add tournament" }).click();
  await coach.p.getByLabel("Tournament name").fill("Spring Invitational");
  await coach.p.getByLabel("Start date").fill("2027-03-20");
  await coach.p.getByLabel("End date").fill("2027-03-21");
  await coach.p.getByRole("button", { name: "Save tournament" }).click();
  await coach.p.getByRole("heading", { name: "Spring Invitational" }).waitFor();
  ok(
    !await theme(coach),
    "tournaments: a basic calendar entry can be saved without price or deadlines",
  );
  await coach.p.getByRole("button", { name: "Edit Spring Invitational" })
    .click();
  await coach.p.getByLabel("Big tournament").check();
  await coach.p.getByRole("button", { name: "Save tournament" }).click();
  await coach.p.locator("html.gate").waitFor({ state: "attached" });
  ok(
    coach.calls.some((call) =>
      call.name === "coach_save_tournament" && call.values.p_is_big === true
    ),
    "tournaments: marking an existing entry big turns on Golden Gate mode",
  );
  await done(coach);

  // Rosters (20261228120000): answering, the waitlist, and what a player sees of the teams.
  const spring = (more) => ({
    id: "spring",
    name: "Spring Open",
    starts_on: "2027-04-17",
    ends_on: "2027-04-18",
    response_due_on: "2027-03-20",
    field_cap: 2,
    goalie_cap: 1,
    field_taken: 1,
    goalie_taken: 1,
    team_count: 2,
    teams_published: false,
    answers_open: true,
    ...more,
  });
  const names = [
    { name: "Ana A.", role: "field", status: "spot", team: null },
    { name: "Gus G.", role: "goalie", status: "spot", team: null },
  ];
  const march1 = at("2027-03-01T20:00:00Z");
  const answers = await page(
    browser,
    base,
    fixtures({ tournaments: [spring()], tournamentRosters: { spring: names } }),
    "#tournaments",
    "",
    march1,
  );
  const mine = answers.p.getByRole("group", {
    name: "Your answer for Spring Open",
  });
  await mine.getByRole("button", { name: "In as field" }).click();
  await answers.p.getByText("You have a spot on the roster as a field player.")
    .waitFor();
  ok(
    await answers.p.getByText("Spots taken: field 2 of 2, goalie 1 of 1")
      .isVisible() &&
      await mine.getByRole("button", { name: "In", exact: true }).getAttribute(
          "aria-pressed",
        ) === "true",
    "tournaments: a player answers In and gets a spot",
  );
  await mine.getByRole("button", { name: "Out" }).click();
  await answers.p.getByRole("button", { name: "Keep" }).click();
  ok(
    answers.calls.filter((c) => c.name === "answer_tournament").length === 1,
    "tournaments: giving up a spot asks first",
  );
  await mine.getByRole("button", { name: "Out" }).click();
  await answers.p.getByRole("button", { name: "Give up spot" }).click();
  await answers.p.getByText("You answered Out.").waitFor();
  await mine.getByRole("button", { name: "In as goalie" }).click();
  await answers.p.getByText("You're number 1 on the goalie waitlist.")
    .waitFor();
  await answers.p.getByText("Who's in (2)").click();
  ok(
    await answers.p.getByText("Field: Ana A.").isVisible() &&
      await answers.p.getByRole("button", {
          name: /edit|add|remove|sort|publish/i,
        }).count() === 0,
    "tournaments: a full position leads to the waitlist, and players see who has a spot",
  );
  await done(answers);

  const late = await page(
    browser,
    base,
    fixtures({
      tournaments: [
        spring({
          answers_open: false,
          teams_published: true,
          my_answer: "in",
          my_role: "field",
          my_status: "spot",
          my_team: 2,
        }),
        spring({ id: "past", name: "Past reply date", answers_open: false }),
      ],
      tournamentRosters: {
        spring: names.map((x, i) => ({ ...x, team: i + 1 })),
      },
    }),
    "#tournaments",
    "",
    march1,
  );
  await late.p.getByText("You're on Team B.").waitFor();
  await late.p.getByText("Who's in (2)").click();
  ok(
    await late.p.getByText("Team A: Ana A.").isVisible() &&
      await late.p.getByRole("button", { name: "Out" }).count() === 1 &&
      await late.p.getByRole("button", { name: "Maybe" }).count() === 0,
    "tournaments: published teams show, and after the reply date the only answer left is Out, for a player who is In",
  );
  await done(late);

  // The coach's roster and teams.
  const roster = [
    {
      user_id: "u1",
      name: "Ana Alpha",
      answer: "in",
      role: "field",
      status: "spot",
      team: null,
      cap_numbers: ["7"],
    },
    {
      user_id: "u2",
      name: "Gus Goal",
      answer: "in",
      role: "goalie",
      status: "spot",
      team: null,
      cap_numbers: null,
    },
    {
      user_id: "u3",
      name: "Bo Bravo",
      answer: "in",
      role: "field",
      status: "waitlist",
      team: null,
    },
    {
      user_id: "u4",
      name: "Cy Charlie",
      answer: "maybe",
      role: null,
      status: null,
      team: null,
    },
  ];
  const run = fixtures({
    staff: true,
    tournaments: [spring()],
    tournamentRosters: { spring: roster },
    tournamentSearch: [{ id: "u5", name: "Di Delta", email: null }],
  });
  run.tables.profiles[0].role = "coach";
  const staffView = await page(browser, base, run, "#tournaments", "", march1);
  const p = staffView.p;
  await p.getByText("Roster (2, 1 waiting)").click();
  ok(
    await p.getByText("Cap picks 7").isVisible() &&
      await p.getByText("Maybe (1): Cy Charlie").isVisible(),
    "tournaments: a coach sees spots, the waitlist and other answers",
  );
  await p.getByRole("button", { name: "Give spot: Bo Bravo" }).click();
  await p.getByRole("button", { name: "Remove: Bo Bravo" }).waitFor();
  await p.getByRole("button", { name: "Remove: Gus Goal" }).click();
  await p.getByRole("button", { name: "Remove", exact: true }).click();
  await p.getByText("Out (1): Gus Goal").waitFor();
  await p.getByRole("button", { name: "Add player Spring Open" }).click();
  await p.getByLabel("Player", { exact: true }).fill("di");
  await p.getByRole("button", { name: "Di Delta" }).click();
  await p.getByRole("button", { name: "Give spot", exact: true }).click();
  await p.getByRole("button", { name: "Remove: Di Delta" }).waitFor();
  ok(
    true,
    "tournaments: a coach gives spots from the waitlist and by name, and removes a player",
  );
  await p.getByRole("button", { name: "Publish teams Spring Open" }).click();
  await p.getByText("Put every player on a team first.").waitFor();
  await p.getByRole("button", { name: "Sort teams Spring Open" }).click();
  await p.getByRole("combobox", { name: "Ana Alpha" }).selectOption({
    label: "Team A",
  });
  await p.getByRole("combobox", { name: "Bo Bravo" }).selectOption({
    label: "Team B",
  });
  await p.getByRole("combobox", { name: "Di Delta" }).selectOption({
    label: "Team B",
  });
  await p.getByRole("button", { name: "Save teams" }).click();
  await p.getByRole("button", { name: "Save teams" }).waitFor({
    state: "detached",
  });
  const sorted = staffView.calls.find((c) =>
    c.name === "coach_set_tournament_teams"
  );
  await p.getByRole("button", { name: "Publish teams Spring Open" }).click();
  await p.getByRole("button", { name: "Hide teams Spring Open" }).waitFor();
  ok(
    JSON.stringify(sorted.values.p_teams) === '{"u1":1,"u3":2,"u5":2}',
    "tournaments: a coach sorts the roster into teams, then publishes them",
  );
  await p.getByRole("button", { name: "Edit Spring Open" }).click();
  await p.getByLabel("Tournament name").fill("Spring Classic");
  await p.getByLabel("Goalie spots").fill("");
  await p.getByRole("button", { name: "Save tournament" }).click();
  await p.getByText("Enter both the field and goalie spots").waitFor();
  ok(
    await p.getByLabel("Tournament name").inputValue() === "Spring Classic",
    "tournaments: a save that fails keeps what the coach typed",
  );
  await p.getByLabel("Goalie spots").fill("2");
  await p.getByRole("button", { name: "Save tournament" }).click();
  await p.getByRole("heading", { name: "Spring Classic" }).waitFor();
  await p.getByRole("button", { name: "Edit Spring Classic" }).click();
  await p.getByRole("button", { name: "Save tournament" }).waitFor();
  // Closed again: the browser's own date boxes don't always draw the same way twice, which the screenshots would show.
  await p.getByRole("button", { name: "Cancel" }).click();
  await p.getByRole("button", { name: "Save tournament" }).waitFor({
    state: "detached",
  });
  await done(staffView);

  const guest = await page(
    browser,
    base,
    fixtures({ session: null, tournaments: [march] }),
    "#tournaments",
  );
  await guest.p.getByRole("button", { name: "Sign in", exact: true }).waitFor();
  ok(
    !guest.calls.some((call) => call.name === "tournament_calendar"),
    "tournaments: visitors see sign-in and never call the member calendar",
  );
  await done(guest);
}

module.exports = { testTournaments };
