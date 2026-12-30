// Pausing your own membership, coming back, introductions and tournament extras (Wave 6, PR 22).
const pacific = (days) =>
  new Intl.DateTimeFormat("en-CA", { timeZone: "America/Los_Angeles" }).format(new Date(Date.now() + days * 864e5));
const flat = async (l) => (await l.innerText()).replace(/\s+/g, " ");

async function testLifecycle({ browser, base, page, done, ok, fixtures, coachFixtures }) {
  const withOn = (fx, ...keys) => {
    fx.tables.settings[0].features = Object.fromEntries(keys.map((k) => [k, true]));
    return fx;
  };
  const back = { status: "break", last_on: "2026-06-01", steps: { usawp: false, agreements: true, membership: false } };
  let t = await page(browser, base, fixtures({ welcomeBack: back, intro: { show: true, intro: null } }));
  await t.p.locator("#p-p-open").waitFor();
  ok(
    !(await t.p.locator("#welcome-back, #intro").count()) &&
      !t.calls.some((c) => ["my_welcome_back", "my_intro"].includes(c.name)),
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
  await t.p.getByRole("dialog").getByRole("button", { name: "Pause membership" }).click();
  await t.p.getByText("Your membership is paused for those days.").waitFor();
  await pause.getByRole("button", { name: "Remove pause" }).waitFor();
  const moved = () => t.calls.filter((c) => c.name === "pause-membership").length;
  const once = moved();
  await pause.getByRole("button", { name: "Remove pause" }).click();
  await t.p.getByText("Pause removed.").waitFor();
  // The page reads the pauses again after the message shows.
  await pause.getByRole("button", { name: "Remove pause" }).waitFor({ state: "detached" });
  ok(
    once === 1 && moved() === 2,
    "own pause: a member pauses and takes it back, and Stripe's next charge moves each time",
  );
  await done(t);

  t = await page(
    browser,
    base,
    withOn(fixtures({ welcomeBack: back, intro: { show: true, intro: null } }), "alumni_mode", "waitlist_intake"),
  );
  const card = t.p.locator("#welcome-back");
  await card.waitFor();
  ok(
    /Welcome back! 2 steps to get in the pool/.test(await flat(card)) && await card.locator("li.done").count() === 1,
    "coming back: one card lists what is left and what is done",
  );
  await t.p.getByText("Introduce yourself to the club").click();
  await t.p.getByLabel("I'm a Tsunami Swim member").check();
  await t.p.getByLabel("About you (optional)").fill("Swam in college.");
  await t.p.getByRole("button", { name: "Send introduction" }).click();
  await t.p.getByText("Choose your experience.").waitFor();
  await t.p.locator("#app:not(.busy)").waitFor();
  await t.p.getByLabel("Water polo experience").selectOption("swimmer");
  ok(
    await t.p.getByLabel("About you (optional)").inputValue() === "Swam in college.",
    "introductions: what they typed stays when it can't be saved yet",
  );
  await t.p.getByRole("button", { name: "Send introduction" }).click();
  await t.p.getByText("Introduction saved.").waitFor();
  await t.p.getByText("Your introduction").waitFor();
  const sent = t.calls.findLast((c) => c.name === "save_my_intro").values;
  ok(
    sent.p_experience === "swimmer" && sent.p_swim_member && sent.p_about === "Swam in college.",
    "introductions: a new player sends one",
  );
  await card.getByRole("button", { name: "I'm playing again" }).click();
  await t.p.getByText("Playing status set to Active.").waitFor();
  await card.getByRole("button", { name: "Hide welcome back steps" }).click();
  await card.waitFor({ state: "detached" });
  await t.p.reload();
  await t.p.locator("#p-p-open").waitFor();
  ok(!(await card.count()), "coming back: a hidden card stays hidden after a reload");
  await done(t);

  const intros = [{
    user_id: "u-9",
    name: "Casey Lane",
    email: "casey@example.test",
    experience: "swimmer",
    swim_member: true,
    about: "Swam in college.",
    sent_on: "2026-12-20",
    welcomed: false,
    came: false,
  }];
  t = await page(
    browser,
    base,
    withOn(coachFixtures({ intros }), "waitlist_intake", "self_service_pause"),
    "#coach/members",
  );
  await t.p.getByText("New player introductions (1)").click();
  const row = t.p.locator("#intros .li");
  const intro = await flat(row);
  await t.p.getByRole("button", { name: "Mark welcomed: Casey Lane" }).click();
  await t.p.getByText("New player introductions (0)").waitFor();
  ok(
    /Swimmer, new to water polo · Tsunami Swim member/.test(intro),
    "introductions: an admin reads one and marks it welcomed",
  );
  await t.p.goto(base + "/#coach/setup");
  await t.p.getByLabel("Longest pause (days)").fill("90");
  await t.p.getByRole("button", { name: "Save pause limits" }).click();
  await t.p.getByText("Pause limits saved.").waitFor();
  const limits = t.calls.find((c) => c.name === "coach_set_pause_limits").values;
  ok(
    JSON.stringify(limits) === '{"p_min":14,"p_max":90,"p_per_year":2}',
    "own pause: an admin changes the limits in Setup",
  );
  await done(t);

  const extras = (players, registered = false) => ({
    "igla": {
      divisions: ["rec", "wtnb"],
      silver_needed: true,
      volunteer_shifts: 2,
      travel: true,
      note: "Bring a photo ID.",
      mine: {
        division: null,
        ride: null,
        housing: null,
        registered,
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
    ),
    "#tournaments",
  );
  await t.p.getByText("The host hasn't confirmed you yet.").waitFor();
  ok(
    await t.p.getByText("You have a Tsunami spot as a field player.")
      .isVisible(),
    "tournament: a Tsunami spot is shown while host confirmation is pending",
  );
  await t.p.getByText("Your division and travel").click();
  await t.p.getByLabel("Division").selectOption("wtnb");
  await t.p.getByLabel("Ride").selectOption("need");
  await t.p.getByRole("button", { name: "Save choices for IGLA Championships" })
    .click();
  await t.p.getByText("Choices saved.").waitFor();
  const text = await flat(t.p.locator("article"));
  const chose = t.calls.find((c) => c.name === "save_my_tournament_extras").values;
  ok(
    /lower level for you/.test(text) && /You have 1 to go/.test(text) &&
      chose.p_division === "wtnb" &&
      chose.p_ride === "need" && chose.p_housing === null,
    "tournament extras: a player sees what is needed and saves a division and a ride",
  );
  await done(t);

  t = await page(
    browser,
    base,
    withOn(
      fixtures({ tournaments: [cup], tournamentExtras: extras(null, true) }),
      "tournaments_igla",
    ),
    "#tournaments",
  );
  await t.p.getByText("The host has confirmed you.").waitFor();
  ok(
    await t.p.getByText("You have a Tsunami spot as a field player.")
      .isVisible() &&
      !(await t.p.getByText("The host hasn't confirmed you yet.").count()),
    "tournament: a confirmed player sees both the Tsunami spot and the host confirmation",
  );
  await done(t);

  t = await page(
    browser,
    base,
    withOn(
      fixtures({
        tournaments: [{ ...cup, my_status: "waitlist", my_place: 1 }],
        tournamentExtras: extras(null, true),
      }),
      "tournaments_igla",
    ),
    "#tournaments",
  );
  await t.p.getByText("You're number 1 on the field waitlist.").waitFor();
  await t.p.getByText("Bring a photo ID.").waitFor();
  ok(
    !(await t.p.getByText(
      /You have a Tsunami spot|The host has(n't)? confirmed you/,
    ).count()),
    "tournament: a waitlisted player sees their place without spot or host confirmation",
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
    registered: false,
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
  await t.p.getByText("Host confirmations (0 of 1)").click();
  await t.p.getByText(
    "After the host confirms a player, select Mark host confirmed. Select Undo host confirmed to clear it.",
  ).waitFor();
  const markHost = t.p.getByRole("button", { name: "Mark host confirmed for Blair Baker" });
  const undoHost = t.p.getByRole("button", { name: "Undo host confirmed for Blair Baker" });
  await markHost.waitFor();
  ok(await markHost.innerText() === "Mark host confirmed", "tournament extras: the coach can mark host confirmation");
  await markHost.click();
  await t.p.getByText("Host confirmations (1 of 1)").waitFor();
  const list = await flat(t.p.locator("article"));
  ok(
    /Blair Baker Tsunami spot · Rec · 0 of 2 shifts/.test(list) &&
      /Casey Lane Interested · Silver not confirmed · 0 of 2 shifts/.test(
        list,
      ) &&
      /Need a ride: Casey Lane/.test(list) &&
      await undoHost.innerText() === "Undo host confirmed" &&
      !(await markHost.count()) &&
      !(await t.p.getByRole("button", { name: /host confirmed for Casey Lane$/ }).count()),
    "tournament extras: a coach records host confirmation for a player with a Tsunami spot",
  );
  await undoHost.click();
  await t.p.getByText("Host confirmations (0 of 1)").waitFor();
  const marks = t.calls.filter((c) => c.name === "coach_mark_registered").map((
    c,
  ) => c.values.p_registered);
  ok(
    marks.join() === "true,false" && await markHost.innerText() === "Mark host confirmed" && !(await undoHost.count()),
    "tournament extras: a coach can clear the mark",
  );
  await t.p.getByRole("button", {
    name: "Divisions and travel IGLA Championships",
  }).click();
  await t.p.getByLabel("Competitive").check();
  await t.p.getByRole("button", { name: "Save extras" }).click();
  await t.p.getByText("Extras saved.").waitFor();
  const saved = t.calls.find((c) => c.name === "coach_save_tournament_extras").values;
  ok(
    saved.p_divisions.join() === "competitive,rec,wtnb" && saved.p_silver &&
      saved.p_shifts === 2,
    "tournament extras: a coach changes the divisions",
  );
  await done(t);

  // The plan page names the practice lead and shows the pool's notes and the month's focus.
  const plan = fixtures({
    deckInfo: { "p-open": { lead_name: "Cody C.", deck_notes: "Meet in the lobby at 6:45.", focus: "Counterattack" } },
    skills: { skills: [], statuses: {}, notes: {} },
    plays: [],
    plans: {},
  });
  t = await page(browser, base, plan, "#plan/p-open");
  await t.p.getByText("Led by Cody C.").waitFor();
  const seen = (await t.p.locator("#app").innerText()).replace(/\s+/g, " ");
  ok(
    /At the pool Meet in the lobby at 6:45\. [A-Z][a-z]+ focus Counterattack/.test(seen),
    "plan: lead, notes and focus",
  );
  await done(t);
}
module.exports = { testLifecycle };
