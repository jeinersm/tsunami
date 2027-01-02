// The new player waitlist (20270103010000): joining it, each stage, the host's card, and the admins' list on the Members
// tab. The rules are tested in tests/db/new_player_waitlist.sql.
const { OTHER } = require("./fixtures.cjs");
const { ALEX } = require("./safety.cjs");
const flat = async (l) => (await l.innerText()).replace(/\s+/g, " ");
const SAT = "2027-01-09T18:00:00Z", TUE = "2027-01-12T02:45:00Z";

async function testNewPlayers({ browser, base, page, done, ok, fixtures, coachFixtures }) {
  const withOn = (fx, booking = "any") => {
    Object.assign(fx.tables.settings[0], { features: { waitlist_intake: true }, new_account_booking: booking });
    return fx;
  };
  let t = await page(browser, base, withOn(fixtures({ newPlayer: { show: true, entry: null } })));
  const card = t.p.locator("#new-player");
  await card.getByText("Join the new player waitlist").click();
  await card.getByLabel("I'm a Tsunami Swim member").check();
  await card.getByLabel("About you (optional)").fill("Swam in college.");
  await card.getByRole("button", { name: "Join the waitlist" }).click();
  await t.p.getByText("Choose your experience.").waitFor();
  await t.p.locator("#app:not(.busy)").waitFor();
  await card.getByLabel("Water polo experience").selectOption("swimmer");
  ok(
    await card.getByLabel("About you (optional)").inputValue() === "Swam in college.",
    "new players: what they typed stays when it can't be saved yet",
  );
  await card.getByRole("button", { name: "Join the waitlist" }).click();
  await card.getByText("You're on the new player waitlist").waitFor();
  const sent = t.calls.findLast((c) => c.name === "join_new_player_waitlist").values;
  ok(
    sent.p_experience === "swimmer" && sent.p_swim_member && sent.p_about === "Swam in college." &&
      await card.locator("li.done").count() === 1 &&
      /An admin will invite you to a practice.*You can sign up for any practice while you wait/.test(await flat(card)),
    "new players: they join, and see the four steps and what they can do meanwhile",
  );
  const quiet = t.errors.length;
  await t.p.locator("#p-p-open a").click();
  await t.p.locator(".practice-page .roster .who").first().waitFor();
  ok(t.errors.length === quiet, "new players: a practice's page shows who's going");
  await t.p.getByRole("link", { name: "← Schedule" }).click();
  await card.getByText("Your answers").click();
  await card.getByRole("button", { name: "Leave the waitlist" }).click();
  await t.p.getByRole("dialog").getByRole("button", { name: "Leave the waitlist" }).click();
  await t.p.getByText("You've left the waitlist.").waitFor();
  await card.getByText("Join the new player waitlist").waitFor();
  ok(true, "new players: they can leave the list");
  await done(t);

  t = await page(browser, base, withOn(fixtures({ newPlayer: { show: true, entry: null } }), "none"));
  await t.p.locator("#new-player").getByLabel("Water polo experience").waitFor();
  ok(true, "new players: the form is already open when new accounts can't book anything");
  await done(t);

  const saturday = { id: "p-sat", title: "CCSF", starts_at: SAT, state: "coming", booked: false };
  const entry = {
    experience: "new",
    swim_member: false,
    about: "",
    stage: "invited",
    host: "Harper H.",
    practice: saturday,
  };
  t = await page(browser, base, withOn(fixtures({ newPlayer: { show: true, entry } }), "none"));
  await t.p.locator("#new-player").waitFor();
  ok(
    /You're invited to CCSF, Sat, Jan 9 at 10:00 AM\. Sign up for it below\..*Harper H\. is your host\./.test(
      await flat(t.p.locator("#new-player")),
    ) && await t.p.locator("#new-player li.done").count() === 2,
    "new players: someone invited sees the practice and their host",
  );
  await done(t);

  // 20270107260000: while practice signups are in TeamUp, the card sends them there.
  for (
    const [stage, says] of [
      ["applied", "You can sign up for practices in TeamUp while you wait."],
      ["invited", "Sign up for it in TeamUp."],
    ]
  ) {
    const fx = withOn(fixtures({ newPlayer: { show: true, entry: { ...entry, stage } } }));
    Object.assign(fx.tables.settings[0], {
      teamup_signups_at: new Date().toISOString(),
      teamup_url: "https://goteamup.com/p/1-tsunami",
    });
    t = await page(browser, base, fx);
    await t.p.locator("#new-player").getByText(says).waitFor();
    ok(
      !/book (it|any practice while)/i.test(await flat(t.p.locator("#new-player"))),
      "new players: someone " + stage + " is sent to TeamUp while signups are there",
    );
    await done(t);
  }

  const casey = {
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
  t = await page(browser, base, withOn(fixtures({ hosting: [{ ...casey, stage: "invited", practice: saturday }] })));
  const hosting = t.p.locator("#hosting");
  await hosting.getByText("You're hosting 1 new player").waitFor();
  ok(
    /Casey Lane Invited to Sat, Jan 9 at 10:00 AM · Swimmer, new to water polo · Tsunami Swim member Swam in college\./
      .test(await flat(hosting)) &&
      await hosting.getByRole("link", { name: "Email Casey Lane" }).getAttribute("href") ===
        "mailto:casey@example.test",
    "new players: a host sees who they look after and how to reach them",
  );
  await done(t);

  const asked = { user_id: "u-9", name: "Casey Lane", email: "casey@example.test", answer: null, next_at: null };
  t = await page(browser, base, withOn(fixtures({ hostQuestions: [asked] })));
  await t.p.getByRole("heading", { name: "Is Casey Lane coming back?" }).waitFor();
  await t.p.getByRole("button", { name: "Not sure yet" }).click();
  await t.p.getByText("Answer sent.").waitFor();
  ok(
    t.calls.some((c) => c.name === "answer_host_question" && c.values.p_answer === "unsure"),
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
  await list.getByText("New player waitlist (2)").click();
  const before = await flat(list);
  await list.getByRole("button", { name: "Invite: Casey Lane" }).click();
  const dialog = t.p.getByRole("dialog");
  ok(
    /Tried it \(1\) Dana Tried.*First practice Dec 26, 2026 · Host: Harper Host.*Applied \(1\) Casey Lane/.test(
      before,
    ) &&
      (await dialog.getByLabel("Practice").locator("option").allInnerTexts()).join("|") ===
        "Sat, Jan 9 at 10:00 AM, CCSF|Mon, Jan 11 at 6:45 PM, MLK (field is full)",
    "new players: an admin sees each stage, and Saturdays come first when inviting someone",
  );
  await dialog.getByRole("button", { name: "Send invitation" }).click();
  await t.p.getByText("Casey Lane is invited.").waitFor();
  await list.getByText("Invited (1)").waitFor();
  await list.getByRole("button", { name: "Choose host: Casey Lane" }).click();
  await dialog.getByLabel("Find a teammate").fill("park");
  await dialog.getByRole("button", { name: /Alex Park/ }).click();
  await t.p.getByText("Alex Park is the host for Casey Lane.").waitFor();
  await list.getByText("Host: Alex Park", { exact: false }).waitFor();
  const calls = (name) => t.calls.filter((c) => c.name === name).map((c) => c.values);
  ok(
    calls("coach_invite_new_player")[0].p_practice === "p-sat" &&
      calls("coach_set_new_player_host")[0].p_host === OTHER,
    "new players: an admin invites someone and picks their host by name",
  );
  await list.getByRole("button", { name: "Clear: Dana Tried" }).click();
  await t.p.getByText("Dana Tried can book any practice now.").waitFor();
  await list.getByText("New player waitlist (1)").waitFor();
  await list.getByRole("button", { name: "Remove: Casey Lane" }).click();
  await dialog.getByRole("button", { name: "Take off the waitlist" }).click();
  await list.getByText("Nobody is on the waitlist.").waitFor();
  await list.getByText("Cleared or removed in the last 30 days (2)").click();
  await list.getByRole("button", { name: "Put back: Casey Lane" }).click();
  await list.getByText("New player waitlist (1)").waitFor();
  ok(
    calls("coach_set_cleared")[0].p_cleared === true &&
      calls("coach_remove_new_player").map((v) => v.p_removed).join() === "true,false",
    "new players: an admin clears someone, takes someone off the list and puts them back",
  );
  await done(t);
}
module.exports = { testNewPlayers };
