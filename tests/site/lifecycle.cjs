// Pausing your own membership, coming back and tournament extras (Wave 6, PR 22).
const { openSetup } = require("./harness.cjs");

const pacific = (days) =>
  new Intl.DateTimeFormat("en-CA", { timeZone: "America/Los_Angeles" }).format(
    new Date(Date.now() + days * 864e5),
  );
const flat = async (l) => (await l.innerText()).replace(/\s+/g, " ");

async function testLifecycle(
  { browser, base, page, done, ok, fixtures, coachFixtures },
) {
  const withOn = (fx, ...keys) => {
    fx.tables.settings[0].features = Object.fromEntries(
      keys.map((k) => [k, true]),
    );
    return fx;
  };
  const back = {
    status: "break",
    last_on: "2026-06-01",
    steps: { usawp: false, agreements: true, membership: false },
  };
  let t = await page(browser, base, fixtures({ welcomeBack: back }));
  await t.p.locator("#p-p-open").waitFor();
  ok(
    !(await t.p.locator("#welcome-back, #new-player").count()) &&
      !t.calls.some((c) =>
        ["my_welcome_back", "my_new_player_waitlist"].includes(c.name)
      ),
    "coming back: no cards or extra requests while the features are off",
  );
  await done(t);

  const fx = withOn(
    fixtures({
      membership: {
        active: true,
        stripe: true,
        allowance: 8,
        used: 0,
        plan: "Monthly",
        status: "active",
        renews: new Date(Date.now() + 20 * 864e5).toISOString(),
        ends: false,
      },
      pauseOptions: {
        min_days: 14,
        max_days: 60,
        left: 2,
        per_year: 2,
        can_pause: true,
        renews_on: pacific(20),
        upcoming: [],
      },
      functions: { "pause-membership": { moved_days: 14 } },
    }),
    "self_service_pause",
  );
  t = await page(browser, base, fx, "#account");
  const pause = t.p.locator("#pause");
  await pause.getByLabel("First day").fill(pacific(3));
  await pause.getByLabel("Last day").fill(pacific(16));
  await pause.getByText("14 days. Your next payment moves 14 days.").waitFor();
  await pause.getByRole("button", { name: "Pause membership" }).click();
  await t.p.getByRole("dialog").getByRole("button", {
    name: "Pause membership",
  }).click();
  await t.p.getByText("Your membership is paused for those days.").waitFor();
  await pause.getByRole("button", { name: "Remove pause" }).waitFor();
  const moved = () =>
    t.calls.filter((c) => c.name === "pause-membership").length;
  const once = moved();
  await pause.getByRole("button", { name: "Remove pause" }).click();
  await t.p.getByText("Pause removed.").waitFor();
  // The page reads the pauses again after the message shows.
  await pause.getByRole("button", { name: "Remove pause" }).waitFor({
    state: "detached",
  });
  ok(
    once === 1 && moved() === 2,
    "own pause: a member pauses and takes it back, and Stripe's next charge moves each time",
  );
  await done(t);

  t = await page(
    browser,
    base,
    withOn(fixtures({ welcomeBack: back }), "alumni_mode"),
  );
  const card = t.p.locator("#welcome-back");
  await card.waitFor();
  ok(
    /Welcome back! 2 steps to get in the pool/.test(await flat(card)) &&
      await card.locator("li.done").count() === 1,
    "coming back: one card lists what is left and what is done",
  );
  await card.getByRole("button", { name: "I'm playing again" }).click();
  await t.p.getByText("Playing status set to Active.").waitFor();
  await card.getByRole("button", { name: "Hide welcome back steps" }).click();
  await card.waitFor({ state: "detached" });
  await t.p.reload();
  await t.p.locator("#p-p-open").waitFor();
  ok(
    !(await card.count()),
    "coming back: a hidden card stays hidden after a reload",
  );
  await done(t);

  t = await page(
    browser,
    base,
    withOn(coachFixtures(), "self_service_pause"),
    "#coach/setup",
  );
  await openSetup(t.p, "Players");
  await t.p.getByLabel("Longest pause (days)").fill("90");
  await t.p.getByRole("button", { name: "Save pause limits" }).click();
  await t.p.getByText("Pause limits saved.").waitFor();
  const limits =
    t.calls.find((c) => c.name === "coach_set_pause_limits").values;
  ok(
    JSON.stringify(limits) === '{"p_min":14,"p_max":90,"p_per_year":2}',
    "own pause: an admin changes the limits in Setup",
  );
  await done(t);

  const extras = (players) => ({
    "igla": {
      divisions: ["rec", "wtnb"],
      silver_needed: true,
      volunteer_shifts: 2,
      travel: true,
      trip: "drive",
      note: "Bring a photo ID.",
      wtnb_game: true,
      mine: {
        wtnb_game: false,
        team_housing: null,
        division: null,
        ride: null,
        housing: null,
        registered: true,
        silver: false,
        shifts: 1,
      },
      players,
    },
  });
  const cup = {
    id: "igla",
    name: "IGLA Championships",
    starts_on: "2027-05-20",
    ends_on: "2027-05-23",
    field_cap: 10,
    goalie_cap: 2,
    field_taken: 1,
    goalie_taken: 0,
    team_count: 1,
    answers_open: true,
    my_answer: "in",
    my_status: "spot",
    my_role: "field",
  };
  t = await page(
    browser,
    base,
    withOn(
      fixtures({ tournaments: [cup], tournamentExtras: extras(null) }),
      "tournaments_igla",
      "member_feedback",
    ),
    "#tournaments",
  );
  await t.p.getByText("Bring a photo ID.").waitFor();
  const registrationCopy =
    /The host has(n't)? confirmed you|You're registered with the organizers/;
  ok(
    await t.p.getByText("You have a Tsunami spot as a field player.")
      .isVisible() &&
      !(await t.p.getByText(registrationCopy).count()),
    "tournament: a player sees their Tsunami spot without a host status, even with a legacy registration mark",
  );
  ok(
    await flat(t.p.locator("article p", { hasText: "Not sure" })) ===
        "Not sure which team is for you? Ask us." &&
      await t.p.getByRole("link", { name: "Ask us." }).getAttribute("href") ===
        "#feedback",
    "tournament extras: someone unsure which division is theirs can ask the board",
  );
  await t.p.getByText("Your choices").click();
  await t.p.getByLabel("Division").selectOption("wtnb");
  await t.p.getByLabel("Ride").selectOption("need");
  await t.p.getByLabel("Interested in team housing?").selectOption("maybe");
  await t.p.getByLabel("I'd like to play in the WTNB game").check();
  await t.p.getByRole("button", { name: "Save choices for IGLA Championships" })
    .click();
  await t.p.getByText("Choices saved.").waitFor();
  const text = await flat(t.p.locator("article"));
  const chose =
    t.calls.find((c) => c.name === "save_my_tournament_extras").values;
  ok(
    /lower level for you/.test(text) && /You have 1 to go/.test(text) &&
      chose.p_division === "wtnb" &&
      chose.p_ride === "need" && chose.p_housing === null &&
      chose.p_team_housing === "maybe",
    "tournament extras: a player sees what is needed and saves a division, a ride and team housing",
  );
  ok(
    /There might be a game for women, trans and nonbinary \(WTNB\) players\./
      .test(text) && chose.p_wtnb_game === true,
    "tournament extras: a player hears about a possible WTNB game and says they'd play",
  );
  await done(t);

  t = await page(
    browser,
    base,
    withOn(
      fixtures({
        tournaments: [{ ...cup, my_status: "waitlist", my_place: 1 }],
        tournamentExtras: extras(null),
      }),
      "tournaments_igla",
    ),
    "#tournaments",
  );
  await t.p.getByText("You're number 1 on the field waitlist.").waitFor();
  await t.p.getByText("Bring a photo ID.").waitFor();
  ok(
    !(await t.p.getByText("You have a Tsunami spot", { exact: false })
      .count()) &&
      !(await t.p.getByText(registrationCopy).count()),
    "tournament: a waitlisted player sees their place",
  );
  await done(t);

  const players = [
    {
      user_id: "u-2",
      name: "Blair Baker",
      answer: "in",
      status: "spot",
      division: "rec",
      ride: "offer",
      wtnb_game: true,
      team_housing: "yes",
    },
    {
      user_id: "u-3",
      name: "Casey Lane",
      answer: "maybe",
      status: null,
      division: null,
      ride: "need",
    },
  ].map((p) => ({
    housing: null,
    registered: p.status === "spot",
    silver: p.user_id === "u-2" ? true : null,
    shifts: 0,
    ...p,
  }));
  t = await page(
    browser,
    base,
    withOn(
      coachFixtures({
        tournaments: [{ ...cup, my_answer: null, my_status: null }],
        tournamentExtras: extras(players),
      }),
      "tournaments_igla",
    ),
    "#tournaments",
  );
  const seenAs = async (trip) => {
    const fx = extras(null);
    fx.igla.trip = trip;
    const v = await page(
      browser,
      base,
      withOn(
        fixtures({ tournaments: [cup], tournamentExtras: fx }),
        "tournaments_igla",
      ),
      "#tournaments",
    );
    await v.p.getByText("Your choices").click();
    const asked = await v.p.locator("details.gaps label.f").evaluateAll((all) =>
      all.map((label) => label.firstChild.textContent).filter((text) =>
        text !== "Division"
      )
    );
    await done(v);
    return asked.join();
  };
  ok(
    await seenAs("near") === "Ride" &&
      await seenAs("far") === "Interested in team housing?,Housing" &&
      await seenAs("drive") === "Ride,Interested in team housing?,Housing" &&
      await seenAs(null) === "",
    "tournament extras: how far away it is decides whether players are asked about rides, housing or both",
  );
  const playerDetails = t.p.locator("details").filter({
    hasText: "Player details",
  });
  await playerDetails.locator("summary").click();
  const list = await flat(playerDetails);
  ok(
    /Blair Baker Tsunami spot · Rec · 0 of 2 shifts/.test(list) &&
      /Casey Lane Interested · Silver not confirmed · 0 of 2 shifts/.test(
        list,
      ) &&
      /Need a ride: Casey Lane/.test(list) &&
      /Can drive: Blair Baker/.test(list) &&
      /Want team housing: Blair Baker/.test(list) &&
      !(await playerDetails.getByRole("button").count()) &&
      !(await t.p.getByText(/Host confirmations|Registration \(/).count()),
    "tournament extras: coaches see player details and rides without registration controls",
  );
  ok(
    /Would play in a WTNB game \(1\): Blair Baker/.test(list),
    "tournament extras: coaches see who would play in a WTNB game",
  );
  const editExtras = t.p.getByRole("button", {
    name: "Divisions and travel IGLA Championships",
  });
  await editExtras.click();
  const note = t.p.getByLabel("Note for players (optional)");
  const help = t.p.getByText(
    "Say how players enter: on their own with the host, or as a Tsunami team.",
    {
      exact: true,
    },
  );
  const helpId = await help.getAttribute("id");
  ok(
    !!helpId && await help.isVisible() &&
      await note.getAttribute("aria-describedby") === helpId,
    "tournament extras: the coach's note explains the two ways players enter",
  );
  await note.fill("Tsunami enters a team.");
  await t.p.getByLabel("Competitive").check();
  await t.p.getByLabel("Intermediate").check();
  const askGame = t.p.getByLabel("Ask who would play in a WTNB game");
  ok(
    await askGame.isChecked(),
    "tournament extras: the form shows that players are asked about a WTNB game",
  );
  await askGame.uncheck();
  await t.p.getByLabel("How far away is it?").selectOption("far");
  await t.p.getByRole("button", { name: "Save extras" }).click();
  await t.p.getByText("Extras saved.").waitFor();
  const saved =
    t.calls.find((c) => c.name === "coach_save_tournament_extras").values;
  ok(
    saved.p_divisions.join() === "competitive,intermediate,rec,wtnb" &&
      saved.p_silver &&
      saved.p_wtnb_game === false && saved.p_travel === true &&
      saved.p_trip === "far" &&
      saved.p_shifts === 2 && saved.p_note === "Tsunami enters a team." &&
      !t.calls.some((c) => c.name === "coach_mark_registered"),
    "tournament extras: the coach saves changes to divisions and the tournament note",
  );
  await editExtras.click();
  await help.waitFor();
  await done(t);

  // The plan page names the practice lead and shows the pool's notes and the month's focus.
  const plan = fixtures({
    deckInfo: {
      "p-open": {
        lead_name: "Cody C.",
        deck_notes: "Meet in the lobby at 6:45.",
        focus: "Counterattack",
      },
    },
    skills: { skills: [], statuses: {}, notes: {} },
    plays: [],
    plans: {},
  });
  t = await page(browser, base, plan, "#plan/p-open");
  await t.p.getByText("Led by Cody C.").waitFor();
  const seen = (await t.p.locator("#app").innerText()).replace(/\s+/g, " ");
  ok(
    /At the pool Meet in the lobby at 6:45\. [A-Z][a-z]+ focus Counterattack/
      .test(seen),
    "plan: lead, notes and focus",
  );
  await done(t);
}
module.exports = { testLifecycle };
