// Club tools, Members: search, details, tiers, notes, credit and pauses.
// Called by smoke.cjs.
const { becomes, done, ok, openCoach, openRow, page } = require("../harness.cjs");
const { fixtures, OTHER, PACK_QUOTE } = require("../fixtures.cjs");
const { coachFixtures, members } = require("../staff-fixtures.cjs");

async function testMembers({ browser, base }) {
  let t;
  // 16. Members: search, filter, details, and setting a tier.
  const memberHist = {
    [OTHER]: {
      sessions: [
        {
          source: "app",
          starts_at: "2026-12-05T02:45:00Z",
          what: "Summer Social",
          venue: "Aquatic Park",
          role: "field",
          status: "came",
          paid_with: "stripe",
          amount_cents: 2500,
        },
        {
          source: "app",
          starts_at: "2026-11-28T02:45:00Z",
          what: "Practice",
          venue: "MLK Pool",
          role: "goalie",
          status: "no-show",
          paid_with: "membership",
          amount_cents: 0,
        },
        {
          source: "teamup",
          starts_at: "2025-06-01T02:45:00Z",
          what: "Water Polo Practice",
          venue: "CCSF",
          role: null,
          status: "came",
          paid_with: "Drop in",
          amount_cents: null,
        },
      ],
      payments: [
        {
          source: "app",
          at: "2026-12-01T00:00:00Z",
          description: "Summer Social",
          kind: "drop_in",
          amount_cents: 2500,
          refunded_cents: 0,
          status: "paid",
          receipt_url: "https://pay.stripe.com/receipts/x",
        },
        {
          source: "app",
          at: "2026-11-20T00:00:00Z",
          description: "Refund failed: Practice",
          kind: "refund",
          amount_cents: 750,
          refunded_cents: 0,
          status: "paid",
          receipt_url: null,
        },
        {
          source: "app",
          at: "2026-11-02T00:00:00Z",
          description: "Refund: Practice",
          kind: "refund",
          amount_cents: -750,
          refunded_cents: 0,
          status: "paid",
          receipt_url: null,
        },
        {
          source: "teamup",
          at: "2025-06-01T00:00:00Z",
          description: "Membership Purchase: Monthly Membership - Recurring",
          kind: "teamup",
          amount_cents: 3500,
          refunded_cents: 1500,
          status: "paid",
          receipt_url: null,
        },
      ],
      teamup_memberships: [{
        membership: "Monthly Membership - Recurring",
        type: "recurring plan",
        status: "cancelled",
        start_date: "2025-02-01",
        expiration_date: null,
      }],
      totals: {
        came: 2,
        booked: 0,
        cancelled: 0,
        late_cancels: 0,
        no_shows: 1,
        first_came: "2025-06-01T02:45:00Z",
        from_teamup: 1,
        paid_cents: 6000,
        refunded_cents: 1500,
      },
    },
  };
  t = await page(
    browser,
    base,
    coachFixtures({
      members,
      memberHist,
      memberNotes: {
        "22222222-0000-0000-0000-000000000002": {
          note: "Prefers goalie",
          teamup_note: "Bad shoulder",
          allergies: "Peanuts",
        },
      },
      memberCredit: {
        "22222222-0000-0000-0000-000000000002": {
          balance: 2000,
          teamup_cents: 0,
          entries: [{
            id: 1,
            cents: 2000,
            reason: "added",
            note: "Makeup for the cancelled clinic",
            created_at: "2026-12-10T18:00:00Z",
          }],
        },
      },
      memberCredits: [{
        id: "cr-1",
        kinds: ["bootcamp"],
        granted: 4,
        left_count: 2,
        expires_on: null,
        note: "TeamUp 4-Pack",
        source: "teamup",
        created_at: "2026-12-01T00:00:00Z",
      }, {
        id: "cr-pack",
        kinds: ["bootcamp"],
        granted: 4,
        left_count: 3,
        expires_on: null,
        note: "Bootcamp 4-pack: Spring 2027",
        source: "pack",
        created_at: "2026-12-05T00:00:00Z",
      }],
      packQuote: PACK_QUOTE,
    }),
    "#coach/practices",
  );
  await t.p.getByRole("heading", { name: "Practices and events" }).waitFor();
  ok(
    !t.calls.some((c) => c.name === "coach_members"),
    "Coach Practices defers the Members directory",
  );
  await openCoach(t.p, "Members");
  await t.p.locator("#memberlist").getByText("Alex Park").waitFor();
  const firstDirectoryRead = t.calls.filter((c) => c.name === "coach_members");
  ok(
    firstDirectoryRead.length === 1 &&
      firstDirectoryRead[0].values.p_days === 90,
    "entering Members requests the 90-day directory once",
  );
  ok(
    await t.p.locator("#memberlist").getByText(
      "9 practices · 2 cancels (1 late) · 1 no-show",
    ).isVisible(),
    "member list shows practices, cancels, late cancels and no-shows",
  );
  await t.p.locator("#m_search").fill("blair");
  ok(
    !(await t.p.locator("#memberlist").getByText("Alex Park").count()) &&
      (await t.p.locator("#memberlist").getByText("Blair Chen").isVisible()),
    "search filters as you type",
  );
  ok(
    await t.p.locator("#m_search").evaluate((el) => el === document.activeElement) &&
      t.calls.filter((c) => c.name === "coach_members").length ===
        firstDirectoryRead.length,
    "member search keeps focus and uses the loaded directory",
  );
  await t.p.evaluate(() => {
    navigator.clipboard.writeText = async (text) => {
      window.__copied = text;
    };
  });
  await t.p.getByRole("button", { name: "Copy emails" }).click();
  await t.p.getByText("Copied 1 email. Paste them into Bcc.").waitFor();
  ok(
    await t.p.evaluate(() => window.__copied) === "blair@example.test",
    "Copy emails uses the filtered directory",
  );
  const people = t.p.locator("#memberlist"), similar = people.getByText("These names are similar:");
  await t.p.locator("#m_search").fill("blari chen");
  await similar.waitFor();
  ok(
    await people.getByText("Blair Chen").isVisible() && !(await people.getByText("Alex Park").count()),
    "a typo in the member search finds similar names, and says that nobody has exactly that one",
  );
  const notes = await t.p.evaluate(async () => {
    const { similarNote } = await import("/search-words.js?v=__BUILD__");
    const blair = [{ first_name: "Blair", last_name: "Chen", email: "bc@example.test" }];
    return ["blari", "blair", "Chen", "bc@example.test", "bc@"].map((typed) => !!similarNote(typed, blair)).join();
  });
  ok(notes === "true,false,false,false,false", "the searches in the database say it too, only for a similar name");
  await t.p.locator("#m_search").fill("blari@example.test");
  ok(!(await people.getByText("Blair Chen").count()), "an email that matches nobody finds nobody");
  await t.p.locator("#m_search").fill("Blair Chen");
  ok(
    await people.getByText("Blair Chen").isVisible() && !(await similar.count()),
    "a full name finds that person, with no line about similar names",
  );
  await t.p.locator("#m_search").fill("");
  await t.p.getByRole("button", { name: "Pending", exact: true }).click();
  ok(
    (await t.p.locator("#memberlist").innerText()).includes("Blair Chen") &&
      !(await t.p.locator("#memberlist").innerText()).includes("Alex Park"),
    "Pending filter shows people who have not accepted the agreements",
  );
  await t.p.getByRole("button", { name: "All", exact: true }).click();
  await t.p.evaluate((id) => {
    window.__FIXTURES.tables.agreement_acceptances.push({
      user_id: id,
      agreement_id: "ag-usaw1",
      accepted_at: "2026-12-03T00:00:00Z",
      on_trial: false,
    });
  }, OTHER);
  await t.p.locator("#memberlist").getByText("Alex Park").click();
  const sheet = t.p.getByRole("dialog");
  await sheet.locator(".kv", { hasText: "Before you call them" }).getByText("Knows me as Al").waitFor();
  ok(true, "Members: what to know before calling is under the emergency contact");
  ok(
    await sheet.getByText("Sam Park").isVisible() && await sheet.getByText("Asthma: inhaler in bag").isVisible() &&
      await sheet.getByRole("link", { name: "Call" }).getAttribute("href") === "tel:415-555-0199" &&
      !(await sheet.getByText("1 Main St", { exact: false }).isVisible()) &&
      !(await sheet.locator("#comp_note").isVisible()),
    "a player's page opens on contact, health and the staff note, with everything else closed",
  );
  await sheet.getByText("$20 account credit, 2 session credits").waitFor();
  ok(
    await sheet.locator(".fold").count() === 7 &&
      await sheet.getByText("9 practices in the last 90 days").isVisible() &&
      await sheet.getByText("Expires Jun 30, 2027, agreements", { exact: false }).isVisible() &&
      await sheet.getByText("Player, no staff access").isVisible(),
    "each closed row says how things stand",
  );
  await openRow(t.p, "Profile");
  await openRow(t.p, "USA Water Polo and agreements");
  await t.p.getByRole("dialog").getByText("Agreed as a member", {
    exact: true,
  }).waitFor();
  ok(
    true,
    "member details say how they agreed to the USA Water Polo agreement",
  );
  const det = await t.p.getByRole("dialog").innerText();
  ok(
    /123456 · expires 2027-06-30/.test(det) && /36 on Dec 31/.test(det) &&
      /Google/.test(det) && /Sam Park/.test(det),
    "member details show USAWP, age on Dec 31, sign-in and emergency contact",
  );
  ok(
    /they\/them/.test(det) && /Non-binary, Genderqueer/.test(det) &&
      /1 Main St, San Francisco, CA 94110/.test(det) &&
      /Asthma/.test(det),
    "coaches see pronouns, gender, address and medical notes",
  );
  ok(
    !(await t.p.locator("#t_tier").count()) &&
      !(await t.p.getByRole("dialog").getByText("Tier", { exact: true })
        .count()),
    "tiers are hidden while they are off",
  );
  await t.p.getByRole("dialog").locator("summary", {
    hasText: "Practice and payment history",
  }).click();
  await t.p.getByRole("dialog").getByText("Summer Social").first().waitFor();
  const mh = (await t.p.getByRole("dialog").locator(".mhist").innerText())
    .replace(/\s*\n\s*/g, "\n");
  ok(
    t.calls.some((c) => c.type === "rpc" && c.name === "coach_member_history") && /\nTeamUp\n/.test(mh) &&
      /\nNo-show\n/.test(mh) &&
      /\$60 paid · \$15 refunded \(here and in TeamUp\)/.test(mh) &&
      /Monthly Membership - Recurring/.test(mh),
    "coaches open a member's whole history: sessions, payments and TeamUp memberships, here and in TeamUp" +
      (process.env.DEBUG ? JSON.stringify(mh) : ""),
  );
  ok(
    /\nRefund failed: Practice\nNov \d+[^\n]*\n\$7\.50\nRefund failed\n/.test(
      mh,
    ) &&
      /\nRefund: Practice\nNov \d+[^\n]*\n−\$7\.50\nRefunded\n/.test(mh),
    "a refund that failed later is not shown as refunded: " +
      JSON.stringify(mh.slice(-420)),
  );
  await t.p.getByRole("dialog").locator(".mhist").getByRole("button", {
    name: "No-shows",
    exact: true,
  }).click();
  ok(
    (await t.p.getByRole("dialog").locator(".mhist .list").first().locator(
      ".li",
    ).count()) === 1,
    "...and can filter it, for example to no-shows",
  );
  await openRow(t.p, "Credits");
  await t.p.getByRole("dialog").getByText("2 of 4 left · bootcamps")
    .waitFor();
  ok(
    await t.p.getByRole("dialog").getByText(/TeamUp 4-Pack · from TeamUp/)
      .isVisible(),
    "credits listed with how many are left and where they came from",
  );
  await t.p.getByRole("dialog").locator("#sn_note").waitFor();
  ok(
    await t.p.locator("#sn_note").inputValue() === "Prefers goalie" &&
      await t.p.getByRole("dialog").getByText("From TeamUp: Bad shoulder")
        .isVisible() &&
      await t.p.getByRole("dialog").getByText("Peanuts").isVisible(),
    "027: admins see the staff note, TeamUp's notes and allergies on a member",
  );
  await t.p.locator("#sn_note").fill("Prefers goalie on Saturdays");
  await t.p.getByRole("dialog").getByRole("button", { name: "Save note" })
    .click();
  await t.p.getByText("Staff note saved.").waitFor();
  ok(
    (await t.p.evaluate(() => window.__FIXTURES.log)).some(([k, a]) =>
      k === "staff_note" && a.p_note === "Prefers goalie on Saturdays"
    ),
    "027: Save note calls coach_set_staff_note",
  );
  await t.p.getByRole("dialog").locator("#ac_amount").waitFor();
  ok(
    /Account credit\s*\$20/.test(
      await t.p.getByRole("dialog").locator("#member-credit").innerText(),
    ) &&
      await t.p.getByRole("dialog").getByText(
        "Makeup for the cancelled clinic",
      ).isVisible(),
    "029: admins see a member's credit and its history",
  );
  await t.p.locator("#ac_amount").fill("5");
  await t.p.getByRole("dialog").getByRole("button", { name: "Add credit" })
    .click();
  await t.p.getByText("Add a note saying why.").waitFor();
  await t.p.locator("#ac_note").fill("Pool closed early");
  await t.p.evaluate(() => {
    (window.__FIXTURES.rpcErrors ||= {}).coach_change_account_credit = "That would take their credit below $0.";
  });
  await t.p.getByRole("dialog").getByRole("button", { name: "Add credit" }).click();
  await t.p.getByText("That would take their credit below $0.").first().waitFor();
  ok(
    await t.p.locator("#ac_amount").inputValue() === "5" &&
      await t.p.locator("#ac_note").inputValue() === "Pool closed early",
    "a refused save keeps the window open, with what was typed",
  );
  await t.p.evaluate(() => {
    delete window.__FIXTURES.rpcErrors.coach_change_account_credit;
  });
  await t.p.getByRole("dialog").getByRole("button", { name: "Add credit" })
    .click();
  await t.p.getByText("Their account credit is now $25.").waitFor();
  ok(
    (await t.p.evaluate(() => window.__FIXTURES.log)).some(([k, a]) =>
      k === "account_credit" && a.p_cents === 500 &&
      a.p_note === "Pool closed early"
    ),
    "029: Add credit calls coach_change_account_credit with the amount and note",
  );
  await t.p.locator("#memberlist").getByText("Alex Park").click();
  await openRow(t.p, "Credits");
  await t.p.locator("#ac_amount").fill("5");
  await t.p.locator("#ac_note").fill("Entered twice");
  await t.p.getByRole("dialog").getByRole("button", { name: "Remove credit" })
    .click();
  await t.p.getByText("Their account credit is now $15.").waitFor();
  ok(
    (await t.p.evaluate(() => window.__FIXTURES.log)).some(([k, a]) => k === "account_credit" && a.p_cents === -500),
    "029: Remove credit takes it off",
  );
  // No answer: the credit may have been added, so the window closes and nobody adds it twice.
  await t.p.locator("#memberlist").getByText("Alex Park").click();
  await openRow(t.p, "Credits");
  await t.p.locator("#ac_amount").fill("5");
  await t.p.locator("#ac_note").fill("Lost signal");
  await t.p.evaluate(() => {
    (window.__FIXTURES.rpcErrors ||= {}).coach_change_account_credit = "TypeError: Failed to fetch";
  });
  await t.p.getByRole("dialog").getByRole("button", { name: "Add credit" }).click();
  await t.p.getByText(/check this page before trying again/).first().waitFor();
  ok(
    await t.p.locator("#ac_amount").count() === 0,
    "a credit change with no answer closes its window and says to check first",
  );
  await t.p.evaluate(() => {
    delete window.__FIXTURES.rpcErrors.coach_change_account_credit;
  });
  await t.p.locator("#memberlist").getByText("Alex Park").click();
  await openRow(t.p, "Credits");
  await t.p.getByRole("dialog").locator("summary", {
    hasText: "Give credits",
  }).click();
  await t.p.locator("#cr_count").fill("3");
  await t.p.getByRole("dialog").getByRole("button", { name: "Give credits" })
    .click();
  await t.p.getByText("Credits given.").waitFor();
  let lg = await t.p.evaluate(() => window.__FIXTURES.log);
  ok(
    lg.some(([k, a]) =>
      k === "grant" && a.p_user === "22222222-0000-0000-0000-000000000002" &&
      a.p_count === 3 &&
      JSON.stringify(a.p_kinds) === '["practice"]'
    ),
    "coach gives practice credits",
  );
  await t.p.locator("#memberlist").getByText("Alex Park").click();
  await openRow(t.p, "Membership");
  await t.p.getByRole("button", { name: "Give Complimentary" }).click();
  await t.p.getByText("Complimentary given.").waitFor();
  lg = await t.p.evaluate(() => window.__FIXTURES.log);
  ok(
    lg.some(([k, a]) => k === "comp" && a.p_on === true),
    "coach gives Complimentary",
  );
  ok(
    await becomes(async () =>
      await t.p.locator("#memberlist .li").filter({ hasText: "Casey Ng" })
        .getByText("Complimentary").isVisible() &&
      await t.p.locator("#memberlist .li").filter({ hasText: "Blair Chen" })
        .getByText("Monthly").isVisible()
    ),
    "member list shows Complimentary and plan",
  );
  await t.p.getByRole("button", { name: "Complimentary", exact: true })
    .click();
  ok(await becomes(async () => (await t.p.locator("#memberlist .li").count()) === 1), "Complimentary filter");
  await t.p.getByRole("button", { name: "All", exact: true }).click();
  await t.p.getByRole("button", { name: "Last 90 days" }).waitFor();
  await t.p.getByRole("button", { name: "All time" }).click();
  await t.p.locator("#memberlist").getByText("Alex Park").waitFor();
  const directoryReads = t.calls.filter((c) => c.name === "coach_members");
  ok(
    directoryReads.at(-1).values.p_days === null,
    "All time reloads the directory without a date cutoff",
  );
  // 031: a pack bought here is refunded pro-rata from the member's credits; a TeamUp pack can only be taken back.
  await t.p.locator("#memberlist").getByText("Alex Park").click();
  await openRow(t.p, "Credits");
  const packRow = t.p.getByRole("dialog").locator(".li").filter({
    hasText: "3 of 4 left",
  });
  await packRow.waitFor();
  ok(
    await packRow.getByRole("button", { name: "Refund" }).isVisible() &&
      !(await packRow.getByRole("button", { name: "Take back" }).count()) &&
      await t.p.getByRole("dialog").locator(".li").filter({
        hasText: "2 of 4 left",
      }).getByRole("button", {
        name: "Take back",
      }).isVisible(),
    "031: a pack bought here has Refund; a TeamUp pack keeps Take back",
  );
  await packRow.getByRole("button", { name: "Refund" }).click();
  await t.p.getByRole("dialog").getByText(/3 of 4 sessions unused/).waitFor();
  ok(
    t.calls.some((c) =>
      c.type === "rpc" && c.name === "coach_pack_refund_quote" &&
      c.values.p_credit === "cr-pack"
    ),
    "031: the member's pack opens its pro-rata refund",
  );
  await t.p.getByRole("dialog").getByRole("button", { name: "Close" })
    .click();
  await done(t);

  // 16c. 030: pausing a membership. Admins pause, remove or end a pause; Stripe's renewal moves through
  // pause-membership.
  {
    const BLAIR = "33333333-0000-0000-0000-000000000003";
    const day = (n) =>
      new Intl.DateTimeFormat("en-CA", { timeZone: "America/Los_Angeles" })
        .format(new Date(Date.now() + n * 864e5));
    t = await page(
      browser,
      base,
      coachFixtures({
        members,
        pauses: [{
          id: "pz-1",
          user_id: BLAIR,
          name: "Blair Chen",
          starts_on: day(20),
          ends_on: day(26),
          shift_days: 7,
          note: "Travel",
          stripe: true,
        }],
        functions: { "pause-membership": { moved_days: 7 } },
      }),
      "#coach/members",
    );
    await t.p.locator("#memberlist").getByText("Blair Chen").click();
    await openRow(t.p, "Membership");
    await t.p.locator("#member-pause").getByText("Travel").waitFor();
    ok(
      /7 days/.test(await t.p.locator("#member-pause").innerText()),
      "030: admins see a member's pauses",
    );
    await t.p.locator("#pz_start").fill(day(3));
    await t.p.locator("#pz_end").fill(day(9));
    await t.p.locator("#pz_note").fill("Injury");
    await t.p.getByRole("dialog").getByRole("button", {
      name: "Pause membership",
    }).click();
    await t.p.getByText(
      "Paused for 7 days. Their renewal moved 7 days later. They still have 2 spots in that time.",
    ).waitFor();
    const lg = await t.p.evaluate(() => window.__FIXTURES.log);
    ok(
      lg.some(([k, a]) =>
        k === "pause_save" && a.p_user === BLAIR && a.p_starts === day(3) &&
        a.p_ends === day(9) &&
        a.p_note === "Injury"
      ) &&
        t.calls.some((c) =>
          c.type === "function" && c.name === "pause-membership" &&
          c.body.user_id === BLAIR
        ),
      "030: Pause membership saves it, then moves the Stripe renewal",
    );
    await t.p.locator("#memberlist").getByText("Blair Chen").click();
    await openRow(t.p, "Membership");
    await t.p.locator("#member-pause").getByRole("button", { name: "Remove" })
      .click();
    await t.p.getByText("Pause removed.").waitFor();
    ok(
      (await t.p.evaluate(() => window.__FIXTURES.log)).some(([k, a]) => k === "pause_end" && a.p_pause === "pz-1"),
      "030: Remove calls coach_end_pause",
    );
    await done(t);
    // An Annual membership has no subscription to cancel in Stripe, so an admin ends it here.
    const annual = coachFixtures({
      members: members.map((m) => m.id === BLAIR ? { ...m, membership_plan: "Annual", membership_source: "once" } : m),
    });
    t = await page(browser, base, annual, "#coach/members");
    await t.p.locator("#memberlist").getByText("Blair Chen").click();
    await openRow(t.p, "Membership");
    await t.p.getByRole("button", { name: "End membership" }).click();
    const sure = t.p.getByRole("dialog", { name: "End this membership?" });
    ok(
      /Annual membership will end today instead of .+This doesn't refund the payment/.test(await sure.innerText()),
      "members: ending an Annual membership asks first and says it isn't a refund",
    );
    await sure.getByRole("button", { name: "End membership" }).click();
    await t.p.getByText("Membership ended.").waitFor();
    ok(
      (await t.p.evaluate(() => window.__FIXTURES.log)).some(([k, a]) => k === "membership_end" && a.p_user === BLAIR),
      "members: ...then ends it",
    );
    await done(t);
    t = await page(
      browser,
      base,
      fixtures({
        membership: {
          active: true,
          allowance: 8,
          used: 1,
          plan: "Monthly",
          status: "active",
          stripe: true,
          renews: new Date(Date.now() + 27 * 864e5).toISOString(),
          ends: false,
          pause: { starts_on: day(3), ends_on: day(9), now: false },
        },
      }),
      "#account",
    );
    await t.p.locator("#membership").waitFor();
    ok(
      /Paused .+ to .+\. Practices on those days aren't covered, and your renewal moved 7 days later\./
        .test(
          await t.p.locator("#membership").innerText(),
        ),
      "030: the member sees their pause on the Account page",
    );
    await done(t);
  }
}
module.exports = { testMembers };
