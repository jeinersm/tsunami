// After an admin approves someone (20270103010000, 20270107300000): what they see next, the host's card, and the admins'
// list on the Members tab. Approving is in front-door.cjs. The rules are tested in tests/db/new_player_waitlist.sql.
const { OTHER } = require("./fixtures.cjs");
const { ALEX } = require("./safety.cjs");
const flat = async (l) => (await l.innerText()).replace(/\s+/g, " ");
const SAT = "2027-01-09T18:00:00Z", TUE = "2027-01-12T02:45:00Z";

async function testNewPlayers(
  { browser, base, page, done, ok, fixtures, coachFixtures },
) {
  const withOn = (fx, booking = "any") => {
    Object.assign(fx.tables.settings[0], {
      features: { waitlist_intake: true },
      new_account_booking: booking,
    });
    return fx;
  };
  let t;
  const saturday = {
    id: "p-sat",
    title: "CCSF",
    starts_at: SAT,
    state: "coming",
    booked: false,
  };
  const entry = {
    for: "practice",
    experience: "played",
    swim_member: false,
    about: "",
    stage: "invited",
    host: "Harper H.",
    practice: saturday,
  };
  t = await page(
    browser,
    base,
    withOn(fixtures({ newPlayer: { show: true, entry } }), "none"),
  );
  await t.p.locator("#new-player").waitFor();
  ok(
    /You're invited to CCSF, Sat, Jan 9 at 10:00 AM\. Book it below\..*Harper H\. is your host\./
      .test(
        await flat(t.p.locator("#new-player")),
      ),
    "new players: someone invited sees the practice and their host",
  );
  await done(t);

  // 20270107260000: while practice signups are in TeamUp, the card sends them there.
  for (
    const [stage, says] of [
      ["applied", "Pick a practice and sign up for it in TeamUp."],
      ["invited", "Sign up for it in TeamUp."],
    ]
  ) {
    const fx = withOn(
      fixtures({
        newPlayer: {
          show: true,
          entry: {
            ...entry,
            stage,
            practice: stage === "applied" ? null : saturday,
          },
        },
      }),
    );
    Object.assign(fx.tables.settings[0], {
      teamup_signups_at: new Date().toISOString(),
      teamup_url: "https://goteamup.com/p/1-tsunami",
    });
    t = await page(browser, base, fx);
    await t.p.locator("#new-player").getByText(says).waitFor();
    ok(
      !/book/i.test(await flat(t.p.locator("#new-player"))),
      "new players: someone " + stage +
        " is sent to TeamUp while signups are there",
    );
    await done(t);
  }

  const casey = {
    for: "practice",
    user_id: "u-9",
    name: "Casey Lane",
    email: "casey@example.test",
    experience: "swimmer",
    swim_member: true,
    about: "Swam in college.",
    joined_on: "2026-12-20",
    stage: "applied",
    first_on: null,
    practice: null,
    host: null,
  };
  t = await page(
    browser,
    base,
    withOn(
      fixtures({
        hosting: [{ ...casey, stage: "invited", practice: saturday }],
      }),
    ),
  );
  const hosting = t.p.locator("#hosting");
  await hosting.getByText("You're hosting 1 new player").waitFor();
  ok(
    /Casey Lane Invited to Sat, Jan 9 at 10:00 AM · Swimmer, new to water polo · Tsunami Swim member Swam in college\./
      .test(await flat(hosting)) &&
      await hosting.getByRole("link", { name: "Email Casey Lane" })
          .getAttribute("href") ===
        "mailto:casey@example.test",
    "new players: a host sees who they look after and how to reach them",
  );
  await done(t);

  const asked = {
    user_id: "u-9",
    name: "Casey Lane",
    email: "casey@example.test",
    answer: null,
    next_at: null,
  };
  t = await page(browser, base, withOn(fixtures({ hostQuestions: [asked] })));
  await t.p.getByRole("heading", { name: "Is Casey Lane coming back?" })
    .waitFor();
  await t.p.getByRole("button", { name: "Not sure yet" }).click();
  await t.p.getByText("Answer sent.").waitFor();
  ok(
    t.calls.some((c) =>
      c.name === "answer_host_question" && c.values.p_answer === "unsure"
    ),
    "new players: a host is asked whether they're coming back, and answers with one tap",
  );
  await done(t);

  t = await page(
    browser,
    base,
    withOn(coachFixtures({
      members: [ALEX],
      newPlayers: {
        people: [casey, {
          ...casey,
          user_id: "u-10",
          name: "Dana Tried",
          stage: "tried",
          first_on: "2026-12-26",
          about: "",
          host: "Harper Host",
        }],
        practices: [
          { id: "p-tue", title: "MLK", starts_at: TUE, full: true },
          { id: "p-sat", title: "CCSF", starts_at: SAT, full: false },
        ],
      },
    })),
    "#coach/members",
  );
  const list = t.p.locator("#new-players");
  await list.getByText("New players", { exact: true }).click();
  const before = await flat(list);
  await list.getByRole("button", { name: "Invite: Casey Lane" }).click();
  const dialog = t.p.getByRole("dialog");
  ok(
    /Been to a practice \(1\) Dana Tried.*First practice Dec 26, 2026 · Host: Harper Host.*Approved for practice \(1\) Casey Lane/
      .test(
        before,
      ) &&
      (await dialog.getByLabel("Practice").locator("option").allInnerTexts())
          .join("|") ===
        "Sat, Jan 9 at 10:00 AM, CCSF|Mon, Jan 11 at 6:45 PM, MLK (field is full)",
    "new players: an admin sees each stage, and Saturdays come first when inviting someone",
  );
  await dialog.getByRole("button", { name: "Send invitation" }).click();
  await t.p.getByText("Casey Lane is invited.").waitFor();
  await list.getByText("Invited to a practice (1)").waitFor();
  await list.getByRole("button", { name: "Choose host: Casey Lane" }).click();
  await dialog.getByLabel("Find a teammate").fill("park");
  await dialog.getByRole("button", { name: /Alex Park/ }).click();
  await t.p.getByText("Alex Park is the host for Casey Lane.").waitFor();
  await list.getByText("Host: Alex Park", { exact: false }).waitFor();
  const calls = (name) =>
    t.calls.filter((c) => c.name === name).map((c) => c.values);
  ok(
    calls("coach_invite_new_player")[0].p_practice === "p-sat" &&
      calls("coach_set_new_player_host")[0].p_host === OTHER,
    "new players: an admin invites someone and picks their host by name",
  );
  await list.getByRole("button", { name: "Settled in: Dana Tried" }).click();
  await t.p.getByText("Dana Tried is off the new player list.").waitFor();
  await list.getByText("Been to a practice (1)").waitFor({ state: "detached" });
  await list.getByRole("button", { name: "Remove: Casey Lane" }).click();
  await dialog.getByRole("button", { name: "Remove", exact: true }).click();
  await list.getByText("Settled in or removed in the last 30 days (2)")
    .waitFor();
  await list.getByText("Settled in or removed in the last 30 days (2)").click();
  await list.getByRole("button", { name: "Put back: Casey Lane" }).click();
  await list.getByText("Invited to a practice (1)").or(
    list.getByText("Approved for practice (1)"),
  ).first().waitFor();
  ok(
    calls("coach_set_cleared")[0].p_cleared === true &&
      calls("coach_remove_new_player").map((v) => v.p_removed).join() ===
        "true,false",
    "new players: an admin says someone has settled in, removes someone and puts them back",
  );
  await done(t);
}
module.exports = { testNewPlayers };
