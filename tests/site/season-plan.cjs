// The season plan (#season-plan): coaches plan each month, see what the team is still learning, and find the month's
// skills first when they plan a practice. The rules are in tests/db/season_plan.sql. Called by scenarios/training.cjs.
async function testSeasonPlan(
  {
    browser,
    base,
    page,
    done,
    ok,
    coachOnly,
    coachFixtures,
    fixtures,
    practice,
  },
) {
  const flat = async (l) => (await l.innerText()).replace(/\s+/g, " ");
  const skill = (id, tier, title) => ({
    id,
    tier,
    category: "Any",
    title,
    summary: "Try it.",
  });
  const skills = [
    skill("rec-eggbeater", "recreational", "Steady eggbeater"),
    skill("int-sprint", "intermediate", "Head-up sprint"),
    skill("int-press", "intermediate", "Passing under press"),
  ];
  const at = (minutes) => new Date(Date.now() + minutes * 60_000).toISOString();
  const key = new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Los_Angeles",
  });
  const today = key.format(new Date()), next = Number(today.slice(0, 4)) + 1;
  const season = {
    [next + "-02-01"]: {
      focus: "Counterattack",
      skills: ["int-sprint", "rec-eggbeater"],
      note: "Check legs after the holidays.",
      practices: 8,
      planned: 3,
      covered: { "int-sprint": 2 },
      dates: [
        {
          title: "Winter social",
          starts_on: next + "-02-06",
          ends_on: next + "-02-06",
          tournament: false,
        },
        {
          title: "Bay Cup",
          starts_on: next + "-02-20",
          ends_on: next + "-02-22",
          tournament: true,
        },
      ],
    },
  };
  const rating = (skill_id, not_yet, working, rated) => ({
    skill_id,
    not_yet,
    working,
    rated,
  });
  const teamSkills = [
    rating("rec-eggbeater", 0, 2, 12),
    rating("int-sprint", 1, 5, 11),
    rating("int-press", 6, 4, 12),
  ];
  const coach = {
    ...coachOnly(),
    skills: { skills, statuses: {}, notes: {} },
    season,
    teamSkills,
  };

  let t = await page(browser, base, coach, "#coach");
  await t.p.getByRole("link", { name: "Season plan" }).click();
  await t.p.locator("#team-skills").waitFor();
  await t.p.goto(base + "/#season-plan/" + next);
  const month = t.p.locator(`#month-${next}-02`);
  await month.waitFor();
  ok(
    /February Edit 8 practices, 3 with a plan Winter social, Feb 6 Bay Cup, Feb 20 to Feb 22 Focus: Counterattack Head-up sprint in 2 practice plans Steady eggbeater not in a practice plan yet At home: .* and .* Note for the PDC and admins ?Check legs/i
      .test(await flat(month)),
    "season plan: a month shows its events, focus and skills, and which skills practices have covered",
  );
  ok(
    /Passing under press 10 of 12 aren't comfortable with it yet Head-up sprint 6 of 11/
      .test(
        await flat(t.p.locator("#team-skills")),
      ) && !/Steady eggbeater/.test(await flat(t.p.locator("#team-skills"))),
    "season plan: the skills most players aren't comfortable with come first, and the others stay off",
  );
  await t.p.getByRole("button", { name: "Plan March" }).click();
  const box = t.p.getByRole("dialog").first();
  await box.getByLabel("What we're working on").fill("6-on-5");
  await box.getByLabel(/^Passing under press/).check();
  await box.getByLabel("Note for the PDC and admins").fill("Two goalies away.");
  await box.getByRole("button", { name: "Cancel" }).click();
  await t.p.getByRole("button", { name: "Keep editing" }).click();
  await box.getByRole("button", { name: "Save month" }).click();
  await t.p.getByText("March saved.").waitFor();
  await t.p.getByRole("button", { name: "Edit March" }).waitFor();
  const { p_month, p_plan } =
    t.calls.find((c) => c.name === "coach_save_season_month").values;
  ok(
    p_month === next + "-03-01" &&
      JSON.stringify(p_plan) ===
        JSON.stringify({
          focus: "6-on-5",
          skills: ["int-press"],
          note: "Two goalies away.",
        }),
    "season plan: a coach plans a month, and leaving it half done asks first",
  );
  await t.p.getByRole("link", { name: String(next + 1), exact: true }).click();
  await t.p.getByRole("heading", { name: next + 1 + " season plan" }).waitFor();
  await done(t);

  // Planning a practice starts from the month's skills.
  const planning = coachOnly();
  planning.tables.practices.push(
    practice("p-now", 0, {
      starts_at: at(20),
      ends_at: at(140),
      opens_at: at(-10080),
    }),
  );
  const month1 = key.format(new Date(Date.now() + 20 * 60_000)).slice(0, 7) +
    "-01";
  Object.assign(planning, {
    skills: coach.skills,
    plays: [],
    plans: {},
    season: {
      [month1]: { skills: ["int-press"], covered: { "int-press": 1 } },
    },
  });
  t = await page(browser, base, planning, "#plan/p-now");
  await t.p.getByRole("button", { name: "Make a plan" }).click();
  const focus = t.p.getByRole("dialog").locator("details", {
    hasText: "Up to 3 skills",
  });
  await focus.locator("summary").click();
  ok(
    /from the season plan Passing under press \(in 1 plan this month\) Recreational/i
      .test(await flat(focus)) &&
      await focus.getByRole("checkbox").count() === 3,
    "season plan: a practice's plan lists the month's skills first",
  );
  await done(t);

  t = await page(
    browser,
    base,
    { ...coachFixtures(), skills: coach.skills },
    "#coach/practices",
  );
  await t.p.getByRole("link", { name: "Season plan" }).click();
  await t.p.getByText(
    "A skill shows here once 5 players have rated themselves on it.",
  ).waitFor();
  ok(true, "season plan: admins open it from Club tools, Practices");
  await done(t);

  t = await page(browser, base, fixtures(), "#season-plan");
  await t.p.getByText(
    "Club tools are for the Player Development Committee (PDC) and admins.",
  ).waitFor();
  ok(
    !t.calls.some((c) => c.name === "coach_season_plan"),
    "season plan: players can't open it",
  );
  await done(t);
}
module.exports = { testSeasonPlan };
