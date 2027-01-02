const { becomes } = require("./harness.cjs");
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
  const theme = (t) => t.p.locator("html").evaluate((el) => el.classList.contains("gate"));
  const at = (time) => (p) => p.clock.setFixedTime(new Date(time));
  const member = await page(
    browser,
    base,
    fixtures({ tournaments: [march] }),
    "#tournaments/bay-open",
    "",
    at("2027-03-15T07:00:00Z"),
  );
  await member.p.getByRole("heading", { name: "Bay Open" }).waitFor();
  ok(
    await theme(member) && await member.p.locator(".brand small").textContent() === "Tournament week" &&
      await member.p.getByRole("button", { name: /edit|pay|reply/i }).count() === 0,
    "tournaments: name and dates are visible to a signed-in player on Golden Gate Monday",
  );
  await done(member);

  const several = Array.from({ length: 6 }, (_, i) => ({ ...march, id: "trip-" + i, name: "Trip " + i }));
  const linked = await page(
    browser,
    base,
    fixtures({ tournaments: several }),
    "#tournaments/trip-2",
    "",
    at("2027-03-01T20:00:00Z"),
  );
  await linked.p.getByRole("heading", { name: "Trip 2" }).waitFor();
  ok(
    await linked.p.locator("#app article").count() === 1 &&
      await linked.p.getByRole("link", { name: "← Schedule" }).isVisible(),
    "tournaments: each one has its own page",
  );
  await done(linked);

  for (
    const [instant, active, description] of [
      ["2027-03-15T06:59:59Z", false, "one second before Pacific Monday"],
      ["2027-03-22T06:59:59Z", true, "the final second of the Pacific tournament day"],
      ["2027-03-22T07:00:00Z", false, "midnight after the tournament ends"],
    ]
  ) {
    const t = await page(browser, base, fixtures({ tournaments: [march] }), "#tournaments/bay-open", "", at(instant));
    await t.p.getByRole("heading", { name: "Bay Open" }).waitFor();
    ok(await theme(t) === active, "tournaments: Golden Gate state at " + description);
    await done(t);
  }

  const staff = fixtures({ staff: true });
  staff.tables.profiles[0].role = "coach";
  const coach = await page(browser, base, staff, "#tournaments/new", "", at("2027-03-15T07:00:00Z"));
  await coach.p.getByLabel("Tournament name").fill("Spring Invitational");
  await coach.p.getByLabel("Start date").fill("2027-03-20");
  await coach.p.getByLabel("End date").fill("2027-03-21");
  await coach.p.getByRole("button", { name: "Save tournament" }).click();
  await coach.p.getByRole("link", { name: /Spring Invitational/ }).click();
  await coach.p.getByRole("heading", { name: "Spring Invitational" }).waitFor();
  ok(!await theme(coach), "tournaments: a basic calendar entry can be saved without price or deadlines");
  await coach.p.getByRole("button", { name: "Edit Spring Invitational" }).click();
  await coach.p.getByLabel("Big tournament").check();
  await coach.p.getByRole("button", { name: "Save tournament" }).click();
  await coach.p.locator("html.gate").waitFor({ state: "attached" });
  ok(
    coach.calls.some((call) => call.name === "coach_save_tournament" && call.values.p_is_big === true),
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
    "#tournaments/spring",
    "",
    march1,
  );
  const mine = answers.p.getByRole("group", {
    name: "Your answer for Spring Open",
  });
  await mine.getByRole("button", { name: "In as field" }).click();
  await answers.p.getByText("You have a Tsunami spot as a field player.")
    .waitFor();
  ok(
    await answers.p.locator(".kv", { hasText: "Spots taken" }).getByText("field 2 of 2, goalie 1 of 1")
      .isVisible() &&
      await mine.getByRole("button", { name: "In", exact: true }).getAttribute(
          "aria-pressed",
        ) === "true" &&
      !(await answers.p.getByText(/The host has(n't)? confirmed you|You're registered with the organizers/).count()),
    "tournaments: a player answers In and sees their Tsunami spot with tournament extras off",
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
  await answers.p.getByText("You're number 1 on the goalie waitlist.").waitFor();
  await answers.p.getByText("Who's in (2)").click();
  ok(
    await answers.p.locator(".who-in", { hasText: "Field" }).getByText("Ana A.").isVisible() &&
      await answers.p.getByRole("button", { name: /edit|add|remove|sort|publish/i }).count() === 0,
    "tournaments: a full position leads to the waitlist, and players see who has a spot",
  );
  await done(answers);

  // Before the reply date and spots are set.
  const soon = await page(
    browser,
    base,
    fixtures({
      tournaments: [spring({ response_due_on: null, field_cap: null, goalie_cap: null, answers_open: false })],
    }),
    "#tournaments/spring",
    "",
    march1,
  );
  const early = soon.p.getByRole("group", { name: "Your answer for Spring Open" });
  await early.getByRole("button", { name: "I'm interested" }).waitFor();
  ok(
    (await early.getByRole("button").allInnerTexts()).join() === "I'm interested,Out",
    "tournaments: before the details are set, a player can only say whether they're interested",
  );
  await early.getByRole("button", { name: "I'm interested" }).click();
  await soon.p.getByText("You're interested. We'll tell you when spots open.").waitFor();
  ok(
    soon.calls.find((c) => c.name === "answer_tournament").values.p_answer === "maybe" &&
      await early.getByRole("button", { name: "I'm interested" }).getAttribute("aria-pressed") === "true",
    "tournaments: early interest is saved as Maybe, with no spot",
  );
  await done(soon);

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
      tournamentRosters: { spring: names.map((x, i) => ({ ...x, team: i + 1 })) },
    }),
    "#tournaments/spring",
    "",
    march1,
  );
  await late.p.getByText("You're on Team B.").waitFor();
  await late.p.getByText("Who's in (2)").click();
  ok(
    await late.p.locator(".who-in", { hasText: "Team A" }).getByText("Ana A.").isVisible() &&
      await late.p.getByRole("button", { name: "Out" }).count() === 1 &&
      await late.p.getByRole("button", { name: "Maybe" }).count() === 0,
    "tournaments: published teams show, and after the reply date the only answer left is Out, for a player who is In",
  );
  await done(late);

  const individual = {
    individual_entry: true,
    team_count: 1,
    name: "Individual Open",
    price_cents: 6000,
    payment_due_on: "2027-02-28",
    field_taken: 0,
    goalie_taken: 0,
  };
  const pending = await page(
    browser,
    base,
    fixtures({ tournaments: [spring(individual)] }),
    "#tournaments/spring",
    "",
    march1,
  );
  const individualCard = pending.p.locator("article");
  await individualCard.getByRole("button", { name: "In as field" }).click();
  await individualCard.getByText("You're waiting for a team assignment.", { exact: true }).waitFor();
  ok(
    !(await individualCard.getByText(/Tsunami spot|Register individually with the host|^Pay by/).count()) &&
      !(await individualCard.getByRole("button", { name: /^Pay / }).count()),
    "tournaments: answering In for individual entry shows a pending team assignment",
  );
  await done(pending);

  const assigned = { my_answer: "in", my_status: "spot", my_role: "field", field_taken: 1 };
  const publication = await page(
    browser,
    base,
    fixtures({
      tournaments: [
        spring({
          ...individual,
          ...assigned,
          teams_published: true,
          my_team: 1,
          my_payment: "due",
          my_payment_cents: 6000,
          my_pay_by: "2027-03-04",
        }),
        spring({ ...individual, ...assigned, id: "draft", name: "Unpublished team", my_team: 2 }),
        spring({ ...individual, ...assigned, id: "late", name: "Later addition", teams_published: true }),
        spring({
          ...individual,
          ...assigned,
          id: "waiting",
          name: "Full tournament",
          my_status: "waitlist",
          my_place: 1,
        }),
      ],
    }),
    "#tournaments/spring",
    "",
    march1,
  );
  const card = (name) => publication.p.locator("article").filter({ has: publication.p.getByRole("heading", { name }) });
  const instruction = "Register individually with the host.";
  const visit = async (id, name) => {
    await publication.p.evaluate((to) => location.hash = "#tournaments/" + to, id);
    await card(name).waitFor();
    return card(name);
  };
  const ids = (await publication.p.evaluate(() => window.__FIXTURES.tournaments)).map((x) => [x.name, x.id]);
  const shows = async (name, text) => {
    const one = await visit(ids.find(([n]) => n === name)[1], name);
    return await one.getByText(text, { exact: true }).isVisible();
  };
  const told = () => publication.p.getByText(instruction, { exact: true }).count();
  ok(
    await shows("Unpublished team", "You're waiting for a team assignment.") && !await told() &&
      await shows("Later addition", "You're waiting for a team assignment.") && !await told() &&
      await shows("Full tournament", "You're number 1 on the field waitlist.") && !await told() &&
      await shows("Individual Open", "Your spot on Tsunami Team A is confirmed.") && await told() === 1,
    "tournaments: only a published assignment confirms a Tsunami team and tells the player to register",
  );
  ok(
    await card("Individual Open").getByText(/Pay \$60 by .*Mar 4, 2027 to keep your spot/).isVisible() &&
      await publication.p.getByRole("button", { name: /^Pay / }).count() === 1,
    "tournaments: individual entry shows the player's payment deadline",
  );
  await done(publication);

  // The coach's roster and teams.
  const roster = [
    { user_id: "u1", name: "Ana Alpha", answer: "in", role: "field", status: "spot", team: null, cap_numbers: ["7"] },
    { user_id: "u2", name: "Gus Goal", answer: "in", role: "goalie", status: "spot", team: null, cap_numbers: null },
    { user_id: "u3", name: "Bo Bravo", answer: "in", role: "field", status: "waitlist", team: null },
    { user_id: "u4", name: "Cy Charlie", answer: "maybe", role: null, status: null, team: null },
  ];
  const single = fixtures({
    staff: true,
    tournaments: [spring({ team_count: 1 })],
    tournamentRosters: { spring: roster.slice(0, 3) },
  });
  single.tables.profiles[0].role = "coach";
  const singleCoach = await page(browser, base, single, "#tournaments/spring", "", march1);
  const editSingle = singleCoach.p.getByRole("button", { name: "Edit Spring Open" });
  const individualChoice = singleCoach.p.getByLabel("Players register individually with the host");
  await editSingle.click();
  await individualChoice.check();
  await singleCoach.p.getByRole("button", { name: "Save tournament" }).click();
  await individualChoice.waitFor({ state: "detached" });
  await editSingle.click();
  ok(
    await individualChoice.isChecked() &&
      singleCoach.calls.some((call) =>
        call.name === "coach_save_tournament" && call.values.p_individual_entry === true
      ),
    "tournaments: a coach can save individual entry for one tournament",
  );
  await singleCoach.p.getByRole("button", { name: "Cancel", exact: true }).click();
  const publishRoster = singleCoach.p.getByRole("button", { name: "Publish roster Spring Open" });
  const hideRoster = singleCoach.p.getByRole("button", { name: "Hide roster Spring Open" });
  await publishRoster.click();
  await hideRoster.waitFor();
  await singleCoach.p.getByText("Roster (2, 1 waiting)").click();
  await singleCoach.p.getByRole("button", { name: "Give spot: Bo Bravo" }).click();
  await publishRoster.click();
  await publishRoster.waitFor({ state: "detached" });
  ok(
    await hideRoster.isVisible() &&
      singleCoach.calls.filter((call) => call.name === "coach_publish_tournament_teams" && call.values.p_published)
          .length === 2,
    "tournaments: a coach publishes a one-team roster and republishes to include an added player",
  );
  await singleCoach.p.getByRole("button", { name: "Cap numbers Spring Open" }).click();
  ok(
    await singleCoach.p.getByRole("combobox", { name: /^Ana Alpha/ }).isVisible() &&
      await singleCoach.p.getByRole("combobox", { name: /^Bo Bravo/ }).isVisible(),
    "tournaments: the published one-team roster still shows every cap number field to the coach",
  );
  await singleCoach.p.getByRole("button", { name: "Cancel", exact: true }).click();
  await done(singleCoach);

  const run = fixtures({
    staff: true,
    tournaments: [spring()],
    tournamentRosters: { spring: roster },
    tournamentSearch: [{ id: "u5", name: "Di Delta", email: null }],
  });
  run.tables.profiles[0].role = "coach";
  const staffView = await page(browser, base, run, "#tournaments/spring", "", march1);
  const p = staffView.p;
  await p.getByText("Roster (2, 1 waiting)").click();
  ok(
    await p.getByText("Cap picks 7").isVisible() && await p.getByText("Maybe (1): Cy Charlie").isVisible(),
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
  ok(true, "tournaments: a coach gives spots from the waitlist and by name, and removes a player");
  await p.getByRole("button", { name: "Publish teams Spring Open" }).click();
  await p.getByText("Put every player on a team first.").waitFor();
  await p.getByRole("button", { name: "Sort teams Spring Open" }).click();
  await p.getByRole("combobox", { name: "Ana Alpha" }).selectOption({ label: "Team A" });
  await p.getByRole("combobox", { name: "Bo Bravo" }).selectOption({ label: "Team B" });
  await p.getByRole("combobox", { name: "Di Delta" }).selectOption({ label: "Team B" });
  await p.getByRole("button", { name: "Save teams" }).click();
  await p.getByRole("button", { name: "Save teams" }).waitFor({ state: "detached" });
  const sorted = staffView.calls.find((c) => c.name === "coach_set_tournament_teams");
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
  await p.getByRole("button", { name: "Save tournament" }).waitFor({ state: "detached" });
  await done(staffView);

  // Payments (20261228150000).
  const priced = (more) =>
    spring({
      price_cents: 6000,
      payment_due_on: "2027-04-01",
      refund_until: "2027-03-20",
      field_taken: 2,
      my_answer: "in",
      my_role: "field",
      my_status: "spot",
      my_payment: "due",
      my_payment_cents: 6000,
      my_pay_by: "2027-04-01",
      ...more,
    });
  const payer = await page(
    browser,
    base,
    fixtures({ tournaments: [priced()], tournamentRosters: { spring: names } }),
    "#tournaments/spring",
    "",
    march1,
  );
  await payer.p.getByText("Pay $60 by Thu, Apr 1, 2027 to keep your spot.").waitFor();
  await payer.p.getByRole("button", { name: "Pay $60 for Spring Open" }).click();
  await payer.p.waitForURL(/checkout\.stripe\.test\/pay\/spring/);
  ok(
    payer.calls.some((c) => c.name === "create-checkout" && c.body.tournament_id === "spring"),
    "tournaments: a player with a spot pays through Stripe Checkout",
  );
  await done(payer);

  const back = await page(
    browser,
    base,
    fixtures({ tournaments: [priced()], tournamentRosters: { spring: names } }),
    "#tournaments/spring",
    "?tournament=spring",
  );
  await back.p.getByText("Confirming your payment with Stripe…").waitFor();
  const noButton = await back.p.getByRole("button", { name: /^Pay/ }).count() === 0;
  await back.p.evaluate(() => (window.__FIXTURES.tournaments[0].my_payment = "paid"));
  await back.p.getByText("You're paid for Spring Open.").waitFor();
  ok(
    noButton && await back.p.getByText("You paid $60.").isVisible() && !back.p.url().includes("tournament="),
    "tournaments: back from Stripe, the page waits for the payment to be confirmed",
  );
  await back.p.getByRole("group", { name: "Your answer for Spring Open" }).getByRole("button", { name: "Out" }).click();
  await back.p.getByText("Your spot goes to the next player waiting.").waitFor();
  ok(
    await back.p.getByText(/You'll get your \$60 back/).isVisible(),
    "tournaments: giving up a paid spot says what happens to the money",
  );
  await back.p.getByRole("button", { name: "Keep" }).click();
  await done(back);

  const owing = fixtures({
    staff: true,
    tournaments: [priced({ my_answer: null, my_role: null, my_status: null, my_payment: null })],
    tournamentRosters: {
      spring: [
        { ...roster[0], payment: "late", pay_by: "2027-02-25" },
        { ...roster[2], status: "spot", payment: "paid" },
        { ...roster[3], answer: "out", payment: "dropped" },
      ],
    },
  });
  owing.tables.profiles[0].role = "admin";
  const money = await page(browser, base, owing, "#tournaments/spring", "", march1);
  await money.p.getByText("Roster (2)").waitFor();
  ok(
    await money.p.getByText("Payment missed: Ana Alpha").isVisible(),
    "tournaments: a missed payment shows without opening the roster",
  );
  await money.p.getByText("Roster (2)").click();
  await money.p.getByText("Out (1): Cy Charlie (refund if the spot is filled)").waitFor();
  await money.p.getByRole("button", { name: "Mark paid: Ana Alpha" }).click();
  await money.p.getByRole("button", { name: "Undo paid: Ana Alpha" }).waitFor();
  ok(
    await money.p.getByText("Payment missed").count() === 0 &&
      await money.p.getByRole("button", { name: /paid: Bo Bravo/ }).count() === 0,
    "tournaments: an admin marks a player as paid outside the app",
  );
  await done(money);

  // Cap numbers (20261228180000).
  const capRoster = fixtures({
    staff: true,
    tournaments: [spring({ my_answer: "in", my_role: "field", my_status: "spot", my_cap: "9" })],
    tournamentRosters: {
      spring: [
        { ...roster[0], team: 1 },
        { ...roster[1], team: 1 },
        { ...roster[2], team: 1, status: "spot", cap_numbers: ["7"] },
      ],
    },
    capSuggestions: { u1: { cap: "7", choice: 1 }, u2: { cap: "1", choice: null }, u3: { cap: "2", choice: null } },
  });
  capRoster.tables.profiles[0].role = "coach";
  const capView = await page(browser, base, capRoster, "#tournaments/spring", "", march1);
  const caps = capView.p;
  await caps.getByText("You're wearing cap 9.").waitFor();
  await caps.getByRole("button", { name: "Cap numbers Spring Open" }).click();
  await caps.getByRole("button", { name: "Suggest cap numbers" }).click();
  await caps.getByText("Needs review: Picks: 7").waitFor();
  ok(
    await caps.getByRole("combobox", { name: "Ana Alpha" }).inputValue() === "7" &&
      await caps.getByText("1st choice").isVisible() && await caps.getByText("Needs review: No picks").isVisible() &&
      await caps.getByRole("combobox", { name: "Gus Goal" }).locator("option").count() === 4 &&
      !capView.calls.some((c) => c.name === "coach_save_tournament_caps"),
    "tournaments: a coach gets suggested cap numbers, with the players who missed their picks marked",
  );
  await caps.getByRole("combobox", { name: "Bo Bravo" }).selectOption("7");
  await caps.getByRole("button", { name: "Save cap numbers" }).click();
  await caps.getByText("Two players on the same team have cap 7.").waitFor();
  await caps.getByRole("combobox", { name: "Bo Bravo" }).selectOption("12");
  await caps.getByRole("button", { name: "Save cap numbers" }).click();
  await caps.getByRole("button", { name: "Save cap numbers" }).waitFor({ state: "detached" });
  await caps.getByText("Roster (3)").click();
  ok(
    await caps.getByText("Team A · Cap 12").isVisible(),
    "tournaments: a coach changes a suggestion and saves the cap numbers",
  );
  await done(capView);

  // Splitting a team cost (20261230030000): an estimate for players, then the coach sets the share.
  const costRoster = Array.from({ length: 10 }, (_, i) => ({
    user_id: "c" + i,
    name: "Player " + (i + 1),
    answer: "in",
    role: i ? "field" : "goalie",
    status: "spot",
    team: null,
    payment: null,
    pay_by: "2027-04-01",
  }));
  const costs = (more) =>
    spring({
      field_cap: 11,
      goalie_cap: 2,
      field_taken: 9,
      goalie_taken: 1,
      team_count: 1,
      payment_due_on: "2027-04-01",
      team_fee_cents: 80000,
      price_cents: null,
      share_now_cents: 8000,
      share_full_cents: 6154,
      ...more,
    });
  const costRun = fixtures({ staff: true, tournaments: [costs()], tournamentRosters: { spring: costRoster } });
  costRun.tables.profiles[0].role = "coach";
  const costCoach = await page(browser, base, costRun, "#tournaments/spring", "", march1);
  await costCoach.p.getByRole("heading", { name: "Spring Open" }).waitFor();
  ok(
    await costCoach.p.getByText("Team cost $800, split evenly between the players.").isVisible() &&
      await costCoach.p.getByText(
        "Estimated share: $80 with 10 players, $61.54 with 13.",
      ).isVisible(),
    "tournaments: a team cost shows the estimated share now and with a full roster",
  );
  await costCoach.p.getByRole("button", { name: "Set share to $80 for Spring Open" }).click();
  await costCoach.p.getByText("10 players will get an email asking them to pay.").waitFor();
  await costCoach.p.getByRole("button", { name: "Set share", exact: true }).click();
  await costCoach.p.getByText("Team cost $800. Each player's share is $80.").waitFor();
  ok(
    costCoach.calls.some((c) => c.name === "coach_set_tournament_share" && c.values.p_share_cents === 8000) &&
      await costCoach.p.getByText("$0 of $800 paid by players.").isVisible() &&
      !(await costCoach.p.getByRole("button", { name: /share to/ }).count()),
    "tournaments: a coach sets the share after a confirmation, then sees how much of the cost is in",
  );
  await costCoach.p.getByRole("button", { name: "Edit Spring Open" }).click();
  const costPerTeam = costCoach.p.getByLabel("Cost per team in dollars");
  ok(
    await costPerTeam.inputValue() === "800.00" &&
      !(await costCoach.p.getByLabel("Player price in dollars (optional)").isVisible()) &&
      !(await costCoach.p.getByLabel("Full refund until (optional)").isVisible()),
    "tournaments: a split cost replaces the player price and the refund date in the form",
  );
  await costCoach.p.getByLabel("Players register individually with the host").check();
  ok(
    !(await costPerTeam.isVisible()) && !(await costCoach.p.getByLabel("Split a team cost evenly").isVisible()),
    "tournaments: individual entry has no team cost to split",
  );
  await costCoach.p.getByLabel("Players register individually with the host").uncheck();
  await costPerTeam.fill("900");
  await costCoach.p.getByRole("button", { name: "Save tournament" }).click();
  await costPerTeam.waitFor({ state: "detached" });
  ok(
    costCoach.calls.some((c) =>
      c.name === "coach_save_tournament" && c.values.p_team_fee_cents === 90000 && c.values.p_price_cents === null &&
      c.values.p_refund_until === null
    ),
    "tournaments: saving a split sends the cost per team and no player price",
  );
  await done(costCoach);

  const shared = costs({
    price_cents: 8000,
    my_answer: "in",
    my_role: "field",
    my_status: "spot",
    my_payment: "paid",
    my_payment_cents: 8000,
    my_pay_by: "2027-04-01",
  });
  const sharer = await page(browser, base, fixtures({ tournaments: [shared] }), "#tournaments/spring", "", march1);
  await sharer.p.getByText("You paid $80.").waitFor();
  await sharer.p.getByRole("button", { name: "Out", exact: true }).click();
  ok(
    await sharer.p.getByText("You'll get your $80 back only if another player takes your spot.").isVisible(),
    "tournaments: a player who paid a share is told the refund waits for someone to take the spot",
  );
  await sharer.p.getByRole("button", { name: "Keep" }).click();
  await done(sharer);

  // The boarding pass (20270106021000): only with a published team and a cap, and never next to money that is owed.
  const seat = { my_answer: "in", my_role: "field", my_status: "spot", my_team: 2, my_cap: "7", teams_published: true };
  const flight = await page(
    browser,
    base,
    fixtures({
      tournaments: [
        spring({ ...seat, pool_name: "Campus Pool" }),
        spring({ ...seat, id: "nocap", name: "No cap yet", my_cap: null }),
        spring({ ...seat, id: "noteam", name: "No team yet", my_team: null, teams_published: false }),
        spring({
          ...seat,
          id: "owes",
          name: "Not paid yet",
          my_payment: "due",
          my_payment_cents: 5000,
          my_pay_by: "2027-04-01",
        }),
        spring({
          ...seat,
          id: "untimed",
          name: "One team",
          team_count: 1,
          my_team: 1,
          my_cap: "1A",
          my_role: "goalie",
        }),
      ],
      firstGames: { spring: { 2: { at: "2027-04-17T09:40", place: "" } } },
    }),
    "#tournaments/spring",
    "",
    march1,
  );
  const pass = flight.p.getByRole("region", { name: "Boarding pass for Spring Open" });
  const trips = [["nocap", "No cap yet"], ["noteam", "No team yet"], ["owes", "Not paid yet"], [
    "spring",
    "Spring Open",
  ]];
  const withPass = [];
  let capShown = 0;
  await pass.waitFor(); // so the boarding pass has loaded, and a count of none means there is none
  for (const [id, name] of trips) {
    await flight.p.evaluate((to) => location.hash = "#tournaments/" + to, id);
    await flight.p.getByRole("heading", { name }).waitFor();
    if (id === "spring") await pass.waitFor();
    if (await flight.p.getByRole("region", { name: /^Boarding pass/ }).count()) withPass.push(name);
    capShown += await flight.p.getByText("You're wearing cap 7.").count();
  }
  await pass.waitFor();
  const printed = (await pass.innerText()).replace(/\s+/g, " ");
  ok(
    /Team Team B Position Field First game Sat, Apr 17, 9:40 AM Pool Campus Pool Local time.*Cap 7/i.test(printed),
    "boarding pass: a spot with a team and a cap shows both, and the first game as the clock reads there: " + printed,
  );
  ok(
    withPass.join() === "Spring Open" && capShown === 2,
    "boarding pass: none without a team or a cap, or while a payment is due",
  );
  await flight.p.evaluate(() => location.hash = "#tournaments/untimed");
  await flight.p.getByRole("heading", { name: "One team" }).waitFor();
  ok(
    /Team Tsunami Position Goalie First game Time not set yet.*1A/i.test(
      (await flight.p.getByRole("region", { name: "Boarding pass for One team" }).innerText()).replace(/\s+/g, " "),
    ),
    "boarding pass: with one team it says Tsunami, and that the first game isn't set",
  );
  await done(flight);

  const starts = fixtures({
    staff: true,
    tournaments: [spring({ teams_published: true })],
    tournamentRosters: { spring: [{ ...roster[0], team: 1 }] },
  });
  starts.tables.profiles[0].role = "coach";
  const desk = await page(browser, base, starts, "#tournaments/spring", "", march1);
  await desk.p.getByRole("button", { name: "First games Spring Open" }).click();
  const teamB = desk.p.getByRole("group", { name: "Team B" });
  await teamB.getByLabel("Start time").fill("13:05");
  await teamB.getByLabel("Pool or field (optional)").fill("Pool 2");
  await desk.p.getByRole("button", { name: "Save first games" }).click();
  await desk.p.getByText("First games saved.").waitFor();
  ok(
    JSON.stringify(desk.calls.find((c) => c.name === "coach_save_first_games").values.p_games) ===
      JSON.stringify([{ team: 2, at: "2027-04-17T13:05", place: "Pool 2" }]),
    "boarding pass: a coach saves the first games they know, starting from the tournament's first day",
  );
  // The message shows before the page is read again, so a form opened right then still has the old times.
  ok(
    await becomes(async () => {
      await desk.p.getByRole("button", { name: "First games Spring Open" }).click();
      return await teamB.getByLabel("Start time").inputValue() === "13:05";
    }),
    "boarding pass: the form opens with what is saved",
  );
  await done(desk);

  const guest = await page(browser, base, fixtures({ session: null, tournaments: [march] }), "#tournaments/spring");
  await guest.p.getByRole("button", { name: "Sign in", exact: true }).waitFor();
  ok(
    !guest.calls.some((call) => call.name === "tournament_calendar"),
    "tournaments: visitors see sign-in and never call the member calendar",
  );
  await done(guest);
}

module.exports = { testTournaments };
