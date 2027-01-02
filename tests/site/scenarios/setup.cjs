// Club tools, Setup: rules, tiers, agreements, memberships, pools and coaches.
// Called by smoke.cjs.
const { done, ok, openCoach, openSetup, page } = require("../harness.cjs");
const { fixtures, OTHER, USAW } = require("../fixtures.cjs");
const { coachFixtures } = require("../staff-fixtures.cjs");
const { testRefusedSaves } = require("../refused-saves.cjs");

async function testSetup({ browser, base }) {
  // 18. Setup: rules with who changed them last, tiers, agreements, memberships, pools, coaches.
  const setupFixtures = coachFixtures();
  setupFixtures.tables.settings[0].updated_by = OTHER;
  setupFixtures.findPlayers = [{ id: "u-sam", first_name: "Sam", last_name: "Park" }];
  const t = await page(browser, base, setupFixtures, "#coach/practices");
  await t.p.getByRole("heading", { name: "Practices and events" }).waitFor();
  ok(
    !t.calls.some((c) => c.name === "coach_staff_invites" || c.name === "coach_discount_codes"),
    "Coach Practices defers Setup-only requests",
  );
  await openCoach(t.p, "Setup");
  await t.p.getByRole("heading", { name: "Prices and rules" }).waitFor();
  ok(
    t.calls.some((c) => c.name === "coach_staff_invites") &&
      t.calls.some((c) => c.name === "coach_discount_codes"),
    "opening Setup loads the staff invitations and discount codes",
  );
  // 20261222070000: the pause switch asks first, saves the note, and says what resuming did.
  const pauseBox = t.p.locator("#pause");
  await pauseBox.getByLabel("Note players see (optional)").fill(
    "Back by 9 PM.",
  );
  await pauseBox.getByRole("button", { name: "Pause bookings and payments" })
    .click();
  await t.p.getByRole("button", { name: "Pause", exact: true }).click();
  await pauseBox.getByText(/^Paused since /).waitFor();
  await t.p.getByRole("button", { name: "Resume bookings and payments" })
    .click();
  await t.p.getByText("Resumed. 2 held spots got back the time lost.")
    .waitFor();
  // The page reads its settings again after the message shows.
  await pauseBox.getByRole("button", { name: "Pause bookings and payments" }).waitFor();
  const pauseLog = (await t.p.evaluate(() => window.__FIXTURES.log || []))
    .filter((x) => x[0] === "bookings_paused")
    .map((x) => x[1]);
  ok(
    pauseLog.length === 2 && pauseLog[0].p_paused === true &&
      pauseLog[0].p_note === "Back by 9 PM." &&
      pauseLog[1].p_paused === false,
    "setup: an admin pauses bookings with a note after confirming, then resumes them",
  );
  // 20270107260000: sending practice signups to TeamUp says who has a spot here first. Named players still book here.
  const teamupBox = t.p.locator("#teamup-signups");
  await teamupBox.getByLabel("Tsunami's page in TeamUp").fill("https://goteamup.com/p/1-tsunami");
  await teamupBox.getByRole("button", { name: "Send signups to TeamUp" }).click();
  await t.p.getByText("3 spots and 1 waitlist place at 2 upcoming practices were booked here.").waitFor();
  await t.p.getByRole("button", { name: "Turn on", exact: true }).click();
  await teamupBox.getByText(/^On since /).waitFor();
  await teamupBox.getByRole("button", { name: "Turn on for everyone" }).click();
  await t.p.getByRole("button", { name: "Turn on", exact: true }).click();
  await teamupBox.getByText("On for everyone.").waitFor();
  await teamupBox.getByText("Players sign up here, and The Pod books it in TeamUp.", { exact: true }).waitFor();
  ok(
    !await teamupBox.getByText(/isn't working or is off/).count(),
    "setup: nothing is wrong while the copy from TeamUp works",
  );
  await t.p.evaluate(() =>
    Object.assign(window.__FIXTURES, {
      teamupCopying: false,
      teamupAsks: [{
        name: "Ray Diaz",
        id: "p-x",
        title: "Test Pool",
        starts_at: new Date().toISOString(),
        at: new Date().toISOString(),
        wants: "out",
        why: "unsure",
      }, {
        name: "Nia Next",
        id: "p-x",
        title: "Test Pool",
        starts_at: new Date().toISOString(),
        at: new Date().toISOString(),
        wants: "in",
        why: "not_here",
      }],
    })
  );
  await teamupBox.getByRole("button", { name: "Send everyone to TeamUp's page" }).click();
  await t.p.getByRole("button", { name: "Turn off", exact: true }).click();
  await teamupBox.getByRole("button", { name: "Turn on for everyone" }).waitFor();
  await teamupBox.getByText("Ray Diaz, canceling").waitFor();
  await teamupBox.getByText("If they aren't coming, cancel it in TeamUp.").waitFor();
  await teamupBox.getByLabel("Add a player").fill("sam");
  await teamupBox.getByRole("button", { name: "Sam Park" }).click();
  await teamupBox.locator("#teamup-here .li").getByText("Signs up here, booked in TeamUp").waitFor();
  await teamupBox.getByRole("button", { name: "Remove Sam Park" }).click();
  await teamupBox.getByText("Nobody yet.").waitFor();
  // Someone is still named when signups come back here.
  await t.p.evaluate(() =>
    Object.assign(window.__FIXTURES, { teamupThere: 4, signupsHere: ["u-sam"], behindToo: true })
  );
  await teamupBox.getByRole("button", { name: "Take signups here again" }).click();
  await t.p.getByRole("dialog").getByText(/TeamUp still has 4 spots at upcoming practices/).waitFor();
  await t.p.getByRole("button", { name: "Turn off", exact: true }).click();
  await teamupBox.getByRole("button", { name: "Send signups to TeamUp" }).waitFor();
  await teamupBox.getByText("Signs up here, booked in TeamUp").first().waitFor();
  ok(
    await teamupBox.getByText(/isn't working or is off/).count() === 0,
    "setup: a player still named once signups are here again doesn't say everyone goes to TeamUp",
  );
  const teamupLog = (await t.p.evaluate(() => window.__FIXTURES.log || [])).filter((x) => /^teamup_/.test(x[0]));
  ok(
    teamupLog.length === 4 && teamupLog[0][1].p_url === "https://goteamup.com/p/1-tsunami" &&
      teamupLog[1][1].p_here === true && teamupLog[1][1].p_behind === true && teamupLog[2][1].p_here === false &&
      teamupLog[3][1].p_on === false,
    "setup: an admin sends practice signups to TeamUp, names a player who still books here, and turns it off",
  );
  // 20270107270000: copying from TeamUp starts and stops here, and practices missing from the app are added from it.
  const copyBox = t.p.locator("#teamup-copy");
  await t.p.evaluate(() => {
    window.__FIXTURES.teamupCopy = {
      worked_at: new Date().toISOString(),
      working: true,
      practices: 12,
      signups: 90,
      missing: [{ starts_at: new Date().toISOString(), venue: "Test Pool", name: "Extra practice", can_add: true }],
      still_on: [{ id: "p-x", title: "Test Pool", starts_at: new Date().toISOString() }],
      limits: [
        { id: "p-x", title: "Test Pool", starts_at: new Date().toISOString(), role: "field", here: 20, there: 11 },
      ],
    };
  });
  await t.p.evaluate(() => {
    window.__FIXTURES.teamupTrial = {
      at: new Date().toISOString(),
      practices: 12,
      signups: 90,
      add: 31,
      key: "k1",
      lost: 2,
      total: 25,
      big: true,
      gone: ["Sam Park", "Pat Lee"].map((name) => (
        { name, id: "p-x", title: "Test Pool", starts_at: new Date().toISOString(), why: "many" }
      )),
      off: [{ id: "p-y", title: "Test Pool", starts_at: new Date().toISOString(), role: null, people: 9, why: null }],
      gave_up: [],
      missing: 1,
      waiting: 2,
      no_email: 1,
      same: 1,
      by_hand: 1,
      left_out: 1,
      other: ["Holiday party"],
    };
  });
  ok(!await copyBox.getByRole("button", { name: "Start copying" }).count(), "setup: copying waits for a check first");
  await copyBox.getByRole("button", { name: "Check what would change" }).click();
  await copyBox.getByText(
    "Starting adds 31 spots here. 2 signups would go. 1 practice would be canceled.",
  )
    .waitFor();
  await copyBox.getByText("2 people: Sam Park, Pat Lee").waitFor();
  await copyBox.getByText("9 people.", { exact: true }).waitFor();
  await copyBox.getByRole("button", { name: "Start copying" }).click();
  await t.p.getByRole("dialog").getByText("2 signups would go.").waitFor();
  await t.p.getByRole("dialog").getByRole("button", { name: "Start anyway" }).click();
  await copyBox.getByText(/^Last copied .*: 12 upcoming practices and 90 signups\.$/).waitFor();
  await copyBox.getByText("Canceled here, still on in TeamUp").waitFor();
  await copyBox.getByText("20 field spots here, 11 in TeamUp").waitFor();
  // What looks wrong waits for an admin, and everyone who is left out is listed with the reason.
  await t.p.evaluate(() =>
    Object.assign(window.__FIXTURES.teamupCopy, {
      held: {
        key: "k2",
        off: [{
          id: "p-y",
          title: "Test Pool",
          starts_at: new Date().toISOString(),
          role: "goalie",
          people: 2,
          why: "gone",
        }],
        gone: [{ name: "Ray Diaz", id: "p-x", title: "Test Pool", starts_at: new Date().toISOString(), why: "short" }],
        gave_up: [],
      },
      same: [{ a: "Bo Copy", b: "Bo Twice", why: "they use the same email address in TeamUp" }],
      by_hand: [{ name: "Ann Copy", account: "Zed Copy" }],
      left_out: [{ number: 7, name: "Nia Next" }],
      asked: [{ id: "c-1", name: "Robert Ray", also: ["Ann Ray"] }, { id: "c-2", name: "Una Other" }],
      alone: ["Ben Copy"],
      stay_out: 2,
      cancel: [{ id: "p-x", title: "Test Pool", starts_at: new Date().toISOString(), role: "goalie" }],
    })
  );
  await copyBox.getByRole("button", { name: "Add 1 practice" }).click();
  await copyBox.getByText("In TeamUp but not here").waitFor({ state: "detached" });
  await copyBox.getByText("Ben Copy").waitFor();
  await copyBox.getByText("1 person: Ray Diaz").waitFor();
  await copyBox.getByText("TeamUp counts more people there than it lists.").waitFor();
  await copyBox.getByText("2 people. Only goalies. TeamUp doesn't list this class anymore.").waitFor();
  await copyBox.getByText("Bo Copy and Bo Twice").waitFor();
  await copyBox.getByText("Account: Zed Copy").waitFor();
  await copyBox.getByText("Goalies are off").waitFor();
  await copyBox.getByText("Not at check-in: 2 people in TeamUp who closed their account here.").waitFor();
  await copyBox.getByRole("button", { name: "Keep out: Nia Next" }).click();
  await t.p.getByRole("dialog").getByText("Keep Nia Next out?").waitFor();
  await t.p.keyboard.press("Escape");
  await copyBox.getByRole("button", { name: "Add: Nia Next" }).click();
  await copyBox.getByText("Nia Next").waitFor({ state: "detached" });
  await copyBox.getByRole("button", { name: "Someone else: Una Other" }).click();
  await t.p.getByRole("dialog").getByRole("button", { name: "Keep them" }).click();
  await copyBox.getByText("Una Other").waitFor({ state: "detached" });
  await copyBox.getByRole("button", { name: "Same person: Robert Ray" }).click();
  await t.p.getByRole("dialog").getByText(/also what is under Ann Ray/).waitFor();
  await t.p.getByRole("dialog").getByRole("button", { name: "Take out" }).click();
  await copyBox.getByText("Did they close their account?").waitFor({ state: "detached" });
  await copyBox.getByRole("button", { name: "They can go" }).click();
  await t.p.getByRole("dialog").getByText("1 signup would go. 2 people would lose a spot in a class that's off.")
    .waitFor();
  await t.p.getByRole("dialog").getByRole("button", { name: "They can go" }).click();
  await copyBox.getByText("1 person: Ray Diaz").waitFor({ state: "detached" });
  await copyBox.getByRole("button", { name: "Stop copying" }).click();
  await t.p.getByRole("dialog").getByRole("button", { name: "Stop copying" }).click();
  await copyBox.getByRole("button", { name: "Check what would change" }).waitFor();
  const copyLog = (await t.p.evaluate(() => window.__FIXTURES.log || [])).filter((x) => x[0] === "copy_teamup");
  ok(
    copyLog.length === 8 && copyLog[0][1] === "try" && copyLog[1][1].p_on === true && copyLog[1][1].p_seen === "k1" &&
      copyLog[2][1] === "add" &&
      copyLog[3][2].p_add === true && copyLog[4][2].p_same === false && copyLog[5][2].p_customer === "c-1" &&
      copyLog[5][2].p_same === true && copyLog[6][2] === "k2" && copyLog[7][1].p_on === false,
    "setup: an admin starts copying from TeamUp, adds a practice that's only there, accepts a list, and stops it",
  );
  // One section shows at a time, and going back to one keeps what was typed there.
  await t.p.locator("#c_drop_in").fill("17");
  ok(
    await t.p.locator(".save-bar button").evaluate((el) => {
      document.querySelector("#c_drop_in").scrollIntoView({ block: "center" });
      const { top, bottom } = el.getBoundingClientRect();
      return top > 0 && bottom <= innerHeight;
    }),
    "setup: Save is in view beside the first price",
  );
  for (
    const [section, names] of Object.entries({
      "Players": ["Agreements"],
      "Pools and staff": ["Pools", "Who has access"],
      "Memberships": ["Memberships"],
    })
  ) {
    await openSetup(t.p, section);
    for (const name of names) {
      ok(await t.p.getByRole("heading", { name, exact: true }).isVisible(), "setup: " + name);
    }
    ok(
      !(await t.p.getByRole("heading", { name: "Prices and rules" }).isVisible()),
      "setup: " + section + " hides the other sections",
    );
  }
  await openSetup(t.p, "Prices and booking");
  ok(await t.p.locator("#c_drop_in").inputValue() === "17", "setup: changing section keeps what was typed");
  await t.p.locator("#c_drop_in").fill("15");
  ok(
    !(await t.p.getByRole("heading", { name: "Tiers", exact: true }).count()),
    "setup: tiers hidden while they are off",
  );
  // Feature switches: off by default, turned on by the club's admins, and the screens follow without a reload.
  await openSetup(t.p, "Features");
  const featuresBox = t.p.locator("#features");
  ok(
    /Player tiers/.test(await featuresBox.innerText()) &&
      await featuresBox.locator(".li", { hasText: "Player tiers" }).getByText("Off", { exact: true }).isVisible(),
    "setup: Features lists player tiers, off to begin with",
  );
  await featuresBox.getByRole("button", { name: "Turn on player tiers" }).click();
  await openSetup(t.p, "Players");
  await t.p.getByRole("heading", { name: "Tiers", exact: true }).waitFor();
  await t.p.getByRole("button", { name: "Add tier" }).click();
  const tierForm = await t.p.getByRole("dialog").innerText();
  ok(
    /Can sign up/.test(tierForm) && !/price|included/i.test(tierForm),
    "setup: a tier has no price or included practices, which the database refuses",
  );
  await t.p.getByRole("dialog").getByRole("button", { name: "Close" }).click();
  await openCoach(t.p, "Members");
  await t.p.getByRole("button", { name: "Drop In", exact: true }).first().waitFor();
  await openCoach(t.p, "Setup");
  await openSetup(t.p, "Features");
  await featuresBox.getByRole("button", { name: "Turn off player tiers" }).click();
  await featuresBox.getByRole("button", { name: "Turn on player tiers" }).waitFor();
  const featureLog = (await t.p.evaluate(() => window.__FIXTURES.log || [])).filter((x) => x[0] === "features");
  ok(
    JSON.stringify(featureLog.map((x) => x[1].p_features)) === '[{"tiers":true},{"tiers":false}]' &&
      !(await t.p.getByRole("heading", { name: "Tiers", exact: true }).count()),
    "setup: turning player tiers off hides them again",
  );
  // Complimentary is given on the Members tab and never sold: no price, no "null practices", and no Edit that can't
  // save.
  await openSetup(t.p, "Memberships");
  const plansBox = t.p.locator("section").filter({
    has: t.p.getByRole("heading", { name: "Memberships", exact: true }),
  });
  const compRow = plansBox.locator(".li").filter({
    hasText: "Complimentary",
  });
  const compText = await compRow.innerText();
  ok(
    /not for sale/.test(compText) &&
      !/null/.test(await plansBox.innerText()) &&
      !(await compRow.getByRole("button", { name: "Edit" }).count()),
    'setup lists Complimentary as given by an admin, with no Edit and no "null practices": ' +
      compText.replace(/\s+/g, " "),
  );
  // Annual is one payment for a number of days, so that is what its form asks for.
  const annualRow = plansBox.locator(".li").filter({ hasText: "Annual" });
  await annualRow.getByRole("button", { name: "Edit" }).click();
  const lasts = t.p.getByLabel("Lasts (days)");
  const daysBefore = await lasts.inputValue();
  const billedEvery = await t.p.getByLabel("Billed every").count();
  await lasts.fill("366");
  await t.p.getByRole("dialog").getByRole("button", { name: "Save", exact: true }).click();
  await annualRow.getByText("366 days").waitFor();
  const planSave = t.calls.find((c) => c.type === "table" && c.table === "plans" && c.kind === "update");
  ok(
    daysBefore === "365" && billedEvery === 0 && !planSave.row.includes("interval"),
    "setup: Annual asks how many days it lasts, not how often it is billed",
  );
  await openSetup(t.p, "Prices and booking");
  ok(
    await t.p.getByText(/Last changed .* by Alex Park/).isVisible(),
    "settings show the last editor even after they leave staff",
  );
  ok(
    (await t.p.locator("#c_full_refund_hours").inputValue()) === "24" &&
      (await t.p.locator("#c_cancel_hours").inputValue()) === "3" &&
      (await t.p.locator("#c_late_refund_pct").inputValue()) === "50",
    "refund rules: full until 24 h, 50% until 3 h",
  );
  await t.p.locator("#c_late_refund_pct").fill("40");
  await t.p.locator("#c_full_refund_hours").fill("2");
  await t.p.getByRole("button", { name: "Save", exact: true }).click();
  await t.p.getByText("The full refund cutoff can't be later than the no-refund cutoff.")
    .waitFor();
  ok(
    (await t.p.locator("#c_late_refund_pct").inputValue()) === "40" &&
      !t.calls.some((c) => c.type === "table" && c.table === "settings" && c.kind === "update"),
    "a rejected Setup save preserves the draft and sends no update",
  );
  await t.p.locator("#c_full_refund_hours").fill("24");
  ok(
    (await t.p.locator("#c_late_booking_hours").inputValue()) === "72",
    "028: setup shows how long after the start people can still book (72 hours)",
  );
  await t.p.locator("#c_late_booking_hours").fill("48");
  await t.p.locator("#c_cap_tie_days").fill("10");
  ok(
    (await t.p.locator("#c_pack_price").inputValue()) === "65" &&
      (await t.p.locator("#c_pack_sessions").inputValue()) === "4" &&
      await t.p.locator("#c_pack_on_sale").isChecked(),
    "031: setup shows the bootcamp pack's price, sessions and that it is on sale",
  );
  ok(
    (await t.p.locator("#c_pack_bootcamp").inputValue()) === "",
    "031: setup has a name for the bootcamp the pack is sold for",
  );
  ok(
    /Players only see the pack while a bootcamp is on the schedule/.test(
      await t.p.locator("#pack-schedule-note").innerText(),
    ),
    "pack: setup says players only see the pack while a bootcamp is scheduled",
  );
  await t.p.locator("#c_pack_price").fill("70");
  await t.p.locator("#c_pack_bootcamp").fill("  Spring 2027 ");
  await t.p.locator("#c_pack_on_sale").uncheck();
  await t.p.getByRole("button", { name: "Save", exact: true }).click();
  await t.p.getByText("Saved.").waitFor();
  ok(
    (await t.p.evaluate(() => window.__FIXTURES.tables.settings[0].late_booking_hours)) === 48,
    "028: admins change the late-booking window",
  );
  ok(
    (await t.p.evaluate(() => window.__FIXTURES.tables.settings[0].cap_tie_days)) === 10,
    "tournaments: admins change how many days tie for first in a cap number clash",
  );
  ok(
    await t.p.evaluate(() => {
      const st = window.__FIXTURES.tables.settings[0];
      return st.pack_price_cents === 7000 && st.pack_sessions === 4 &&
        st.pack_on_sale === false;
    }),
    "031: admins change the pack price and take it off sale",
  );
  ok(
    (await t.p.evaluate(() => window.__FIXTURES.tables.settings[0].pack_bootcamp)) === "Spring 2027",
    "031: admins name the next bootcamp, so everyone may buy its pack",
  );
  ok(
    (await t.p.evaluate(() => window.__FIXTURES.tables.settings[0].late_refund_pct)) === 40,
    "coach changes the late refund percentage",
  );
  const st2 = await t.p.evaluate(() => window.__FIXTURES.tables.settings[0]);
  ok(
    st2.promo_hold_minutes === 30 && st2.olympic_club_cents === 2000 &&
      st2.auto_promote_hours === 3 &&
      st2.quiet_start === "20:00" && st2.quiet_end === "09:00",
    "saving keeps the Olympic Club price, automatic promotion and quiet hours",
  );
  await openSetup(t.p, "Players");
  await t.p.locator("section").filter({ hasText: "Agreements" }).locator(".li").filter({ hasText: "Privacy policy" })
    .getByRole("button", { name: "Publish" }).click();
  await t.p.locator("#ag_url").fill("https://tsunamipolo.org/privacy");
  await t.p.getByRole("dialog").getByRole("button", { name: "Publish" })
    .click();
  await t.p.getByText(/Published\. Players see it on their Account page/).waitFor();
  ok(
    t.calls.some((c) => c.type === "rpc" && c.name === "coach_publish_agreement"),
    "coach publishes a privacy policy",
  );
  // The waiver isn't used until an admin publishes its text, and takes no link.
  const waiverSetup = t.p.locator("section").filter({ hasText: "Agreements" }).locator(".li").filter({
    hasText: "Waiver",
  });
  ok(await waiverSetup.getByText("Not used yet").isVisible(), "waiver: off until an admin publishes one");
  await waiverSetup.getByRole("button", { name: "Publish" }).click();
  ok(
    await t.p.getByText(/Have a lawyer approve the text/).isVisible() && !(await t.p.locator("#ag_url").count()),
    "waiver: the form says to ask a lawyer first and has no link",
  );
  await t.p.getByRole("dialog").getByRole("button", { name: "Close" }).click();
  // The USA Water Polo agreement is two statements to tick and no text: a new version keeps them unless the coach
  // edits them.
  const agreementRow = t.p.locator("section").filter({
    hasText: "Agreements",
  }).locator(".li").filter({
    hasText: "USA Water Polo",
  });
  ok(
    !(await agreementRow.getByText(/no text yet/).count()),
    "agreements: one made of statements is not flagged as having no text",
  );
  await agreementRow.getByRole("button", { name: "New version" }).click();
  ok(
    (await t.p.locator("#ag_statements").inputValue()) ===
      USAW.statements.join("\n"),
    "agreements: a new version starts from the current statements, one per line",
  );
  ok(
    await t.p.getByLabel("Statements for members, one per line")
      .isVisible() &&
      (await t.p.locator("#ag_trial_statements").inputValue()) === "" &&
      await t.p.locator("#ag_ask_again").isChecked(),
    "agreements: the USA Water Polo agreement also has a box for players on a trial, and asks everyone again by default",
  );
  await t.p.locator("#ag_statements").fill(
    USAW.statements[0] + "\n\n  " + USAW.statements[1] + " Changed.  \n",
  );
  await t.p.locator("#ag_trial_statements").fill(
    "Trial one.\n  Trial two. \n\n",
  );
  await t.p.locator("#ag_ask_again").uncheck();
  await t.p.getByRole("dialog").getByRole("button", { name: "Publish" })
    .click();
  await t.p.getByText(
    /Published\. Earlier agreements still count\. New players agree to this version\./,
  ).waitFor();
  const pubUsaw = t.calls.filter((c) =>
    c.type === "rpc" && c.name === "coach_publish_agreement" &&
    c.values.p_kind === "usa_water_polo"
  ).pop();
  ok(
    pubUsaw &&
      JSON.stringify(pubUsaw.values.p_statements) ===
        JSON.stringify([
          USAW.statements[0],
          USAW.statements[1] + " Changed.",
        ]),
    "agreements: publishing a new USA Water Polo version sends its statements, one per non-empty line, trimmed",
  );
  ok(
    JSON.stringify(pubUsaw.values.p_trial_statements) ===
        JSON.stringify(["Trial one.", "Trial two."]) &&
      pubUsaw.values.p_ask_again === false,
    "agreements: ...and the trial statements, and whether to ask everyone again",
  );
  const priv = t.calls.find((c) =>
    c.type === "rpc" && c.name === "coach_publish_agreement" &&
    c.values.p_kind === "privacy"
  );
  ok(
    priv && Array.isArray(priv.values.p_statements) &&
      priv.values.p_statements.length === 0 &&
      JSON.stringify(priv.values.p_trial_statements) === "[]" &&
      priv.values.p_ask_again === true,
    "agreements: an agreement with no statements publishes none, and a first version has nobody to ask again",
  );
  await agreementRow.getByRole("button", { name: "Fix text" }).click();
  const fixDialog = t.p.getByRole("dialog");
  ok(
    await fixDialog.getByText(USAW.statements[0], { exact: true })
      .isVisible() &&
      await fixDialog.getByText(
        "To change the statements, publish a new version.",
        { exact: true },
      ).isVisible() &&
      !(await t.p.locator("#ag_statements").count()),
    "agreements: Fix text shows the statements but changes them only through a new version",
  );
  await fixDialog.getByRole("button", { name: "Close" }).click();
  // Staff added by email before they have an account: waits until they sign up and confirm that email.
  await openSetup(t.p, "Pools and staff");
  const coachesBox = t.p.locator("section").filter({
    has: t.p.getByRole("heading", { name: "Who has access", exact: true }),
  });
  await coachesBox.getByRole("button", { name: "Add staff by email" })
    .click();
  await t.p.getByRole("dialog").getByLabel("Email").fill("not an email");
  await t.p.getByRole("dialog").getByRole("button", {
    name: "Add",
    exact: true,
  }).click();
  await t.p.getByText("Enter an email address.").waitFor();
  ok(
    !t.calls.some((c) => c.type === "rpc" && c.name === "coach_invite_staff"),
    "adding staff by email needs an email address before anything is saved",
  );
  await t.p.getByRole("dialog").getByLabel("Email").fill(
    " New.Admin@Example.com ",
  );
  await t.p.getByRole("dialog").getByLabel("Access").selectOption("admin");
  await t.p.getByRole("dialog").getByRole("button", {
    name: "Add",
    exact: true,
  }).click();
  await t.p.getByText(
    "Added. new.admin@example.com gets admin access after signing up and confirming that email.",
  )
    .waitFor();
  const inv = t.calls.find((c) => c.type === "rpc" && c.name === "coach_invite_staff");
  ok(
    inv && inv.values.p_email === "new.admin@example.com" &&
      inv.values.p_role === "admin",
    "an admin adds staff by email: the email in lower case and the level go to the database",
  );
  const waitRow = coachesBox.locator(".li").filter({
    hasText: "new.admin@example.com",
  });
  await waitRow.waitFor();
  ok(
    await coachesBox.getByRole("heading", { name: "Waiting to sign up" })
      .isVisible() &&
      /Admin once they sign up and confirm this email · added by Jamie Rivera/
        .test(await waitRow.innerText()),
    "the Coaches panel lists who is waiting to sign up, with their level and who added them",
  );
  await coachesBox.getByRole("button", {
    name: "Cancel staff access waiting for new.admin@example.com",
  }).click();
  await t.p.getByText("Canceled.").waitFor();
  await waitRow.waitFor({ state: "detached" });
  ok(
    !(await coachesBox.getByRole("heading", { name: "Waiting to sign up" })
      .count()),
    "an admin cancels staff access that is waiting, and the list empties",
  );
  // Search: every section at once, only what mentions the words, and what was typed stays.
  const find = t.p.getByLabel("Find a setting"), tabs = t.p.getByRole("group", { name: "Setup sections" });
  const seen = async (...names) => {
    const shown = [];
    for (const name of names) {
      if (await t.p.getByRole("heading", { name, exact: true }).isVisible()) shown.push(name);
    }
    return shown.join(", ");
  };
  await openSetup(t.p, "Prices and booking");
  await t.p.locator("#c_drop_in").fill("19");
  await find.fill("Refunds");
  ok(
    await t.p.getByLabel("Full refund until (hours before)").isVisible() &&
      !(await t.p.locator("#c_drop_in").isVisible()) && !(await t.p.locator("#c_pack_price").isVisible()) &&
      await t.p.locator("#blocked-players").isVisible() && !(await tabs.isVisible()) &&
      await seen("Prices and rules", "When a player is blocked", "Bootcamp pack", "Agreements", "Pools") ===
        "Prices and rules, When a player is blocked",
    "setup search: shows only the settings that mention a word, from every section",
  );
  ok(
    /^\d+ settings found\.$/.test(await t.p.getByRole("status").filter({ hasText: "found" }).innerText()),
    "setup search: says how many settings it found",
  );
  await find.fill("waitlist claim");
  ok(
    await t.p.getByLabel("Shorter claim time (minutes)").isVisible() &&
      !(await t.p.getByLabel("Quiet hours start").isVisible()) &&
      await seen("Waitlist", "Bootcamp pack") === "Waitlist",
    "setup search: a part's heading counts for each setting under it, and every word has to match",
  );
  await find.fill("player tiers");
  await t.p.getByRole("button", { name: "Turn on player tiers" }).click();
  await t.p.getByRole("button", { name: "Turn off player tiers" }).waitFor();
  ok(
    await find.inputValue() === "player tiers" && await seen("Features", "Prices and rules") === "Features" &&
      !(await t.p.getByRole("button", { name: /^Turn (on|off) outside payments/ }).isVisible()),
    "setup search: saving something keeps the search",
  );
  await find.fill("goes wrong");
  ok(
    await seen("Pause bookings and payments", "Prices and rules") === "Pause bookings and payments",
    "setup search: looks in How this works when nothing else matches",
  );
  for (const typed of ["waiting list claim", "waitlst claim"]) {
    await find.fill(typed);
    ok(
      await t.p.getByLabel("Shorter claim time (minutes)").isVisible() &&
        await seen("Waitlist", "Bootcamp pack") === "Waitlist",
      "setup search: other words for the same thing and typos work: " + typed,
    );
  }
  await find.fill("zebra");
  ok(
    await t.p.getByText("No setting mentions “zebra”. Try another word.").isVisible() &&
      !(await t.p.locator("section.panel:visible").count()),
    "setup search: says when nothing matches",
  );
  await find.fill("");
  ok(
    await tabs.isVisible() && await t.p.locator("#c_drop_in").inputValue() === "19" &&
      await t.p.locator("#c_drop_in").isVisible() && await t.p.locator("#c_pack_price").isVisible() &&
      !(await t.p.locator("#features").isVisible()),
    "setup search: clearing it goes back to the section, with what was typed",
  );
  await find.fill("refund");
  await openCoach(t.p, "Members");
  await t.p.getByRole("button", { name: "Drop In", exact: true }).first().waitFor();
  await openCoach(t.p, "Setup");
  await tabs.waitFor();
  ok(await find.inputValue() === "", "setup search: starts empty after leaving Setup");
  await done(t);
  await testRefusedSaves({ browser, base, page, done, ok, fixtures, coachFixtures });
}
module.exports = { testSetup };
