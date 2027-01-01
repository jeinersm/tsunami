// What kind of practice it is, reminders before practice, a waitlist spot that goes to the first to claim it,
// pronouns on rosters, and a changed name.
// Called by smoke.cjs.
const { done, ok, page } = require("../harness.cjs");
const { fixtures, practice, signup } = require("../fixtures.cjs");
const { coachOnly } = require("../staff-fixtures.cjs");

async function testTypesAndReminders({ browser, base }) {
  const at = (minutes) => new Date(Date.now() + minutes * 60_000).toISOString();
  const typed = (days, types) => practice("p-open", days, { types });

  // Types: on the signed-out schedule and on the card.
  const { cancel_by: _by, note: _note, created_at: _at, ...pub } = typed(2, ["foundations", "scrimmage"]);
  const row = { kind: "practice", name: null, fee_cents: 1500, field_taken: 3, goalie_taken: 1, waiting: 0 };
  let t = await page(
    browser,
    base,
    fixtures({ session: null, publicSchedule: [{ ...pub, ...row }] }),
  );
  await t.p.locator("#schedule .card").waitFor();
  ok(
    /Foundations · Scrimmage/.test(await t.p.locator("#schedule .card").innerText()),
    "types: a visitor sees what kind of practice it is",
  );
  await done(t);
  t = await page(browser, base, fixtures({ tables: { practices: [typed(2, ["skills", "conditioning"])] } }));
  await t.p.locator("#p-p-open").waitFor();
  ok(
    (await t.p.locator("#p-p-open .tags .chip").allInnerTexts()).join() === "Skills,Conditioning",
    "types: a player sees them on the practice's card",
  );
  await done(t);

  // Types: a coach sets them in the plan, without having to plan anything else.
  const coach = coachOnly();
  coach.tables.practices = [typed(2, ["skills"])];
  t = await page(
    browser,
    base,
    { ...coach, skills: { skills: [], statuses: {}, notes: {} }, plays: [], plans: {} },
    "#plan/p-open",
  );
  await t.p.getByRole("button", { name: "Make a plan" }).click();
  const dialog = t.p.getByRole("dialog");
  ok(await dialog.getByLabel("Skills", { exact: true }).isChecked(), "types: the plan starts from the ones set");
  await dialog.getByLabel("Scrimmage", { exact: true }).check();
  await dialog.getByLabel("Foundations").check();
  await dialog.getByRole("button", { name: "Save plan" }).click();
  await t.p.locator("#plan-types", { hasText: "Foundations · Skills · Scrimmage" }).waitFor();
  const set = t.calls.find((c) => c.name === "coach_set_practice_types").values;
  ok(
    set.p_practice === "p-open" && set.p_types.join() === "foundations,skills,scrimmage",
    "types: a coach can choose more than one",
  );
  await done(t);

  // Reminders: offered when they book, and changed on the Account page.
  const booked = (extra) =>
    fixtures({
      tables: { practices: [practice("p-open", 2)] },
      claims: { field: signup("s-new", "p-open", { status: "confirmed", paid_via: "membership", ...extra }) },
    });
  t = await page(browser, base, booked());
  await t.p.locator("#p-p-open").getByRole("button", { name: /Reserve a field spot/ }).click();
  const offer = t.p.locator("#p-p-open .just-in").getByLabel("Remind me");
  await offer.waitFor();
  ok(await offer.inputValue() === "", "reminders: off to start with, and offered on a new booking");
  await offer.selectOption("24");
  await t.p.getByText("You'll get a reminder 1 day before each practice.").waitFor();
  await offer.waitFor({ state: "detached" });
  ok(true, "reminders: one choice covers every practice, so it isn't offered again");
  await t.p.goto(base + "/#account");
  const setting = t.p.locator("#reminders").getByLabel("Remind me");
  await setting.waitFor();
  ok(await setting.inputValue() === "24", "reminders: the Account page shows the choice");
  await setting.selectOption("");
  await t.p.getByText("Practice reminders are off.").waitFor();
  ok(
    t.calls.filter((c) => c.name === "set_my_practice_reminder").map((c) => c.values.p_hours).join() === "24,",
    "reminders: a player can turn them off",
  );

  // Club news: off to start with, and the same choice on Account and on the Tournaments page.
  const news = t.p.locator("#club-news").getByRole("checkbox");
  ok(
    await news.count() === 3 && !(await t.p.locator("#club-news input:checked").count()),
    "club news: tournaments, schedule changes and goalie calls, off to start with, and no team events while those are off",
  );
  await news.nth(1).check();
  await t.p.getByText("You'll hear about schedule changes.").waitFor();
  await t.p.goto(base + "/#tournaments");
  await t.p.getByLabel("Tell me about new tournaments and when spots open").check();
  await t.p.getByText("You'll hear about tournaments.").waitFor();
  await t.p.goto(base + "/#account");
  await t.p.locator("#club-news input:checked").nth(1).waitFor();
  await news.nth(1).uncheck();
  await t.p.getByText("You won't hear about these anymore.").waitFor();
  ok(
    t.calls.filter((c) => c.name === "set_my_news").map((c) => c.values.p_topic + c.values.p_on).join() ===
      "scheduletrue,tournamentstrue,schedulefalse",
    "club news: a player turns each kind on or off, on either page",
  );
  await done(t);

  // The waitlist, 20 minutes before the start.
  const soon = (taken, minutes = 20) => {
    const f = fixtures({
      tables: {
        practices: [practice("p-open", 0, {
          starts_at: at(minutes),
          ends_at: at(minutes + 105),
          opens_at: at(-10080),
          field_cap: 1,
        })],
        signups: [signup("s-wait", "p-open", { status: "waitlist", hold_expires_at: null })],
      },
    });
    f.tables.practice_roster = taken
      ? [{ ...f.tables.practice_roster[0], practice_id: "p-open", role: "field", status: "confirmed" }]
      : [];
    return f;
  };
  t = await page(browser, base, soon(false));
  await t.p.locator(".need", { hasText: "A spot is open. The first to claim it gets it." }).waitFor();
  ok(
    await t.p.locator("#p-p-open .spot").getByRole("button", { name: "Claim spot" }).isVisible(),
    "waitlist: in the last 30 minutes an open spot can be claimed from the list and the card",
  );
  await t.p.locator(".need").getByRole("button", { name: "Claim spot" }).click();
  await t.p.getByText("You got the spot!").waitFor().catch(() => {});
  ok(
    t.calls.some((c) => c.name === "claim_open_spot" && c.values.p_signup === "s-wait") &&
      await t.p.locator("#p-p-open").getByRole("button", { name: "Cancel spot" }).isVisible(),
    "waitlist: claiming it takes the spot",
  );
  await done(t);
  t = await page(browser, base, {
    ...soon(false),
    openSpot: { error: "Someone else claimed that spot first. You are still on the waitlist." },
  });
  await t.p.locator("#p-p-open .spot").getByRole("button", { name: "Claim spot" }).click();
  await t.p.getByText("Someone else claimed that spot first.").first().waitFor();
  ok(true, "waitlist: whoever is second hears that it's gone");
  await done(t);
  t = await page(browser, base, soon(true));
  await t.p.getByText("If a spot opens, we tell everyone waiting.").waitFor();
  ok(
    !await t.p.getByRole("button", { name: "Claim spot" }).count(),
    "waitlist: with no spot open there is nothing to claim",
  );
  await done(t);
  t = await page(browser, base, soon(true, 120));
  await t.p.getByText("If a spot opens, the next person gets 15 minutes to claim it").waitFor();
  ok(true, "waitlist: in the last 3 hours it says 15 minutes");
  await done(t);

  // Pronouns: off until the player turns them on, and next to the name only when the database gives them.
  t = await page(browser, base, fixtures(), "#account");
  const show = t.p.getByLabel("Show teammates my pronouns");
  // The box is redrawn from the database just after the message, so wait for it to settle.
  const settles = (on) =>
    t.p.waitForFunction((on) => document.getElementById("show_pronouns")?.checked === on, on, { timeout: 5000 })
      .then(() => true, () => false);
  await show.waitFor();
  ok(!await show.isChecked(), "pronouns: teammates don't see them unless the player chooses it");
  await show.click();
  await t.p.getByText("Teammates can see your pronouns on rosters.").waitFor();
  ok(
    await settles(true) && t.calls.some((c) => c.name === "set_pronouns_shown" && c.values.p_on === true),
    "pronouns: the player can show them on rosters",
  );
  await show.click();
  await t.p.getByText("Only the Player Development Committee and app admins can see your pronouns.").waitFor();
  ok(await settles(false), "pronouns: and hide them again");
  await done(t);
  const unsaid = fixtures();
  unsaid.tables.profiles[0].pronouns = "Prefer not to answer";
  t = await page(browser, base, unsaid, "#account");
  await t.p.locator("#details").waitFor();
  ok(!await t.p.locator("#pronouns-shown").count(), "pronouns: no choice with none to show");
  await done(t);
  const going = (user_id, display_name, pronouns) => ({
    ...fixtures().tables.practice_roster[0],
    practice_id: "p-open",
    user_id,
    role: "field",
    status: "confirmed",
    display_name,
    pronouns,
  });
  t = await page(
    browser,
    base,
    fixtures({ tables: { practice_roster: [going("u-a", "Alex P.", "they/them"), going("u-b", "Bo B.", null)] } }),
  );
  await t.p.locator("#p-p-open").getByRole("button", { name: "See roster" }).click();
  await t.p.locator("#p-p-open .roster").getByText("Alex P.").waitFor();
  const names = (await t.p.locator("#p-p-open .roster .who").allInnerTexts()).join("|");
  ok(names === "Alex P. (they/them)|Bo B.", "pronouns: next to the name on a roster: " + names);
  await done(t);

  // New-name day: said only when the name changed, and Stripe is told too.
  const rename = async (fx, first) => {
    t = await page(browser, base, fx, "#account");
    await t.p.getByRole("button", { name: "Edit my details" }).click();
    if (first) {
      await t.p.getByLabel("First name (the name you go by)").fill(first);
    }
    await t.p.locator("#details").getByRole("button", {
      name: "3. USAWP & health",
    }).click();
    await t.p.getByRole("button", { name: "Save and confirm" }).click();
    await t.p.locator("#toast .toast:not(.working)").waitFor();
    return await t.p.locator("#toast").innerText();
  };
  const synced = () => t.calls.some((c) => c.name === "sync-customer");
  const payer = (more = {}) => {
    const fx = fixtures(more);
    fx.tables.profiles[0].stripe_customer_id = "cus_me";
    return fx;
  };
  let said = await rename(payer(), "Sam");
  // The header is redrawn just after the message too.
  await t.p.locator("header.top").getByText("Sam R.").first().waitFor({ timeout: 5000 }).catch(() => {});
  ok(
    said === "Got it, Sam. It's changed everywhere." && synced() &&
      (await t.p.locator("#details").innerText()).includes("Sam Rivera") &&
      (await t.p.locator("header.top").innerText()).includes("Sam R."),
    "new name: changed on Account, in the header and at Stripe: " + said,
  );
  await done(t);
  said = await rename(
    payer({
      functions: { "sync-customer": { status: 502, body: { error: "No." } } },
    }),
    "Sam",
  );
  ok(
    said ===
      "Got it, Sam. It's changed in the app. To change it on receipts too, save your details again.",
    "new name: says so when Stripe didn't take it: " + said,
  );
  await done(t);
  said = await rename(fixtures(), null);
  ok(
    said === "Thanks, you're all set. Go pick a practice." && !synced(),
    "new name: not said when the name is the same",
  );
  await done(t);
}
module.exports = { testTypesAndReminders };
