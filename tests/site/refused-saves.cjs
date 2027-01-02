// What someone typed stays when saving it fails, and a list that didn't load never says it's empty.
const { openReport, openSetup } = require("./harness.cjs");
const { signup } = require("./fixtures.cjs");

const NO = "Not saved, for the test.";
const skill = (id, tier, title) => ({
  id,
  tier,
  category: "Legs",
  title,
  summary: "Hips up.",
});
const SKILLS = {
  skills: [
    skill("rec-eggbeater", "recreational", "Steady eggbeater"),
    skill("comp-lob", "competitive", "Lob shot"),
  ],
  statuses: {},
  notes: {},
};

async function testRefusedSaves(
  { browser, base, page, done, ok, fixtures, coachFixtures },
) {
  const admin = (over, ...on) => {
    const fx = coachFixtures(over);
    fx.tables.settings[0].features = Object.fromEntries(
      on.map((k) => [k, true]),
    );
    return fx;
  };
  const refused = (t) => t.p.getByText(NO).first().waitFor();
  const values = (box, labels) =>
    Promise.all(
      labels.map((l) =>
        box.getByLabel(l).inputValue({ timeout: 2000 }).catch(() => "gone")
      ),
    );
  const kept = async (t, box, typed, button, what) => {
    for (const [label, value] of typed) await box.getByLabel(label).fill(value);
    await box.getByRole("button", { name: button, exact: true }).click();
    await refused(t);
    await t.p.waitForTimeout(300); // the page reads itself again after a save
    const now = await values(box, typed.map(([label]) => label));
    ok(
      now.join("|") === typed.map(([, value]) => value).join("|"),
      "refused save: " + what + " keeps what was typed",
    );
  };

  // Setup: panels on the page, then forms in a window.
  let t = await page(
    browser,
    base,
    admin({
      writeErrors: { settings: NO, venues: NO, tiers: NO, plans: NO },
      rpcErrors: Object.fromEntries(
        [
          "coach_set_pause_limits",
          "coach_set_team_chat_link",
          "coach_publish_agreement",
          "coach_save_discount_code",
        ]
          .map((name) => [name, NO]),
      ),
    }, "self_service_pause"),
    "#coach/setup",
  );
  await openSetup(t.p, "Players");
  await kept(
    t,
    t.p.locator("#safety-setup"),
    [["Email for financial aid requests", "aid@example.test"], [
      /^Drop-in practices/,
      "7",
    ]],
    "Save safety settings",
    "Safety and new players",
  );
  await kept(
    t,
    t.p.locator("#app"),
    [[/^Current players must accept/, "2027-03-04"]],
    "Save payment agreement day",
    "the payment agreement day",
  );
  await kept(
    t,
    t.p.locator("#pause-limits"),
    [["Shortest pause (days)", "10"], ["Longest pause (days)", "45"], [
      "Pauses in 12 months",
      "3",
    ]],
    "Save pause limits",
    "Membership pauses",
  );
  const sheet = t.p.getByRole("dialog");
  await t.p.getByRole("button", { name: /^(New version|Publish)/ }).first()
    .click();
  await kept(
    t,
    sheet,
    [["Title", "Waiver for the test"]],
    "Publish",
    "an agreement",
  );
  await sheet.getByRole("button", { name: "Close" }).click();
  await openSetup(t.p, "Memberships");
  await kept(
    t,
    t.p.locator("#team-chat-setup"),
    [["Invite link", "https://chat.whatsapp.com/test"]],
    "Save WhatsApp link",
    "the WhatsApp link",
  );
  await t.p.getByRole("button", { name: "New code" }).click();
  await kept(
    t,
    sheet,
    [["Note for admins (who it is for)", "Board"]],
    "Save code",
    "a discount code",
  );
  await sheet.getByRole("button", { name: "Close" }).click();
  await openSetup(t.p, "Pools and staff");
  await t.p.getByRole("button", { name: "Add pool" }).click();
  await kept(t, sheet, [["Address", "1 Test Street"]], "Save", "a pool");
  await t.p.evaluate(() => (window.__FIXTURES.writeErrors = {}));
  await sheet.getByRole("button", { name: "Save", exact: true }).click();
  await t.p.getByText("Pool saved.").waitFor();
  ok(!(await sheet.count()), "refused save: the window closes once it saves");
  await done(t);

  // Reports.
  t = await page(
    browser,
    base,
    admin(
      {
        volunteerRecord: { shifts: [], certificates: [] },
        offStripe: [],
        findPlayers: [{ id: "u-pat", first_name: "Pat", last_name: "One" }],
        rpcErrors: { coach_log_volunteer: NO, coach_add_off_stripe: NO },
      },
      "volunteer_ledger",
      "off_stripe_ledger",
    ),
    "#coach/reports",
  );
  await openReport(t.p, "Money");
  await t.p.locator("#off-stripe").getByText("Add an entry").click();
  await kept(
    t,
    t.p.locator("#off-stripe"),
    [["Amount ($)", "40.25"], ["Note (optional)", "Caps"]],
    "Save entry",
    "money outside Stripe",
  );
  await openReport(t.p, "Volunteers");
  const app = t.p.locator("#app");
  await app.getByLabel("Member", { exact: true }).fill("Pat");
  await app.getByRole("button", { name: "Pat One" }).click();
  await kept(
    t,
    app,
    [["What they did", "Lookout booth"]],
    "Add shift",
    "a volunteer shift",
  );
  ok(
    await app.getByLabel("Member", { exact: true }).inputValue() ===
        "Pat One" &&
      await app.getByRole("button", { name: "Add shift" }).isEnabled(),
    "refused save: the volunteer who was picked stays picked",
  );
  await done(t);

  // Skills: a note about one player, and the player's own list.
  t = await page(
    browser,
    base,
    admin({
      skills: SKILLS,
      findPlayers: [{ id: "u-pat", first_name: "Pat", last_name: "One" }],
      rpcErrors: { coach_set_skill_note: NO },
    }),
    "#skills",
  );
  const list = t.p.locator("#skills-page");
  await list.getByLabel("Search for a player to write notes about").fill("Pat");
  await list.getByRole("button", { name: "Find player" }).click();
  await list.getByRole("button", { name: "Pat One" }).click();
  await list.getByText("Reviewing Pat One").waitFor();
  await kept(
    t,
    list,
    [["Private note for Steady eggbeater", "Higher hips."]],
    "Save note",
    "a private note",
  );
  await t.p.evaluate(() => (window.__FIXTURES.rpcErrors = {}));
  await list.getByRole("button", { name: "Save note" }).click();
  await t.p.getByText("Private note saved.").waitFor();
  await t.p.waitForTimeout(300);
  ok(
    await list.getByText("Reviewing Pat One").isVisible(),
    "skills: saving a note stays on that player",
  );
  await done(t);
  t = await page(browser, base, fixtures({ skills: SKILLS }), "#skills");
  await skillsOf(t).getByRole("button", { name: "Competitive" }).click();
  await skillsOf(t).locator("#skill-comp-lob").getByRole("button", {
    name: "Comfortable",
  }).click();
  await skillsOf(t).locator('#skill-comp-lob [aria-pressed="true"]', {
    hasText: "Comfortable",
  }).waitFor();
  await t.p.waitForTimeout(300);
  ok(
    await skillsOf(t).locator("#skill-comp-lob").isVisible(),
    "skills: marking a skill stays on that tier",
  );
  await done(t);

  // A place for after practice, and a new practice.
  const going = fixtures({ rpcErrors: { save_after_practice: NO } });
  const p = going.tables.practices.find((x) => x.id === "p-open");
  p.starts_at = new Date(Date.now() + 2 * 36e5).toISOString();
  p.ends_at = new Date(Date.now() + 4 * 36e5).toISOString();
  going.tables.signups = [
    signup("s-after", "p-open", {
      status: "confirmed",
      paid_via: "membership",
    }),
  ];
  going.tables.settings[0].features = { after_practice: true };
  t = await page(browser, base, going);
  await t.p.getByRole("button", { name: "Suggest a place for after practice" })
    .click();
  await kept(
    t,
    t.p.getByRole("dialog"),
    [["Where", "Lookout"], ["Details (optional)", "Upstairs, from 9"]],
    "Suggest",
    "a place for after practice",
  );
  await done(t);

  // Lists that didn't load.
  t = await page(
    browser,
    base,
    admin({ rpcErrors: { coach_discount_codes: NO } }),
    "#coach/setup",
  );
  await t.p.getByText("Couldn't load this page").first().waitFor();
  ok(
    !(await t.p.getByText("No codes yet.").count()),
    "failed load: Setup doesn't say there are no discount codes",
  );
  await done(t);
  t = await page(browser, base, admin({}), "#practices");
  await t.p.locator("#p-p-open").waitFor();
  await t.p.evaluate(
    (no) => (window.__FIXTURES.readErrors = { signups: no }),
    NO,
  );
  await t.p.locator("#p-p-open").getByRole("button", { name: "Club tools ⌄" })
    .click();
  await t.p.locator("#p-p-open").getByText("Couldn't load Club tools.")
    .waitFor();
  await t.p.evaluate(() => (window.__FIXTURES.readErrors = {}));
  await t.p.locator("#p-p-open").getByRole("button", { name: "Try again" })
    .click();
  await t.p.locator("#p-p-open").getByText("Couldn't load Club tools.").waitFor(
    { state: "detached" },
  );
  ok(
    true,
    "failed load: Club tools on a practice says so, and Try again loads them",
  );
  await t.p.evaluate(
    (no) => (window.__FIXTURES.readErrors = { signups: no }),
    NO,
  );
  await t.p.locator("#p-p-open").getByRole("button", { name: "See roster" })
    .click();
  await t.p.locator("#p-p-open").getByText("Couldn't load the roster.")
    .waitFor();
  await t.p.evaluate(() => (window.__FIXTURES.readErrors = {}));
  await t.p.locator("#p-p-open").getByRole("button", { name: "Retry roster" })
    .click();
  await t.p.locator("#p-p-open").getByText("Couldn't load the roster.").waitFor(
    { state: "detached" },
  );
  ok(true, "failed load: a roster says so, and Retry roster loads it");
  await done(t);
}
const skillsOf = (t) => t.p.locator("#skills-page");
module.exports = { testRefusedSaves };
