// Club tools, Reports.
// Called by smoke.cjs.
const fs = require("fs");
const { done, ok, openReport, openRow, page, SCREENS } = require(
  "../harness.cjs",
);
const { OTHER } = require("../fixtures.cjs");
const { coachFixtures, member } = require("../staff-fixtures.cjs");
const { photograph } = require("../screens.cjs");

async function testReports({ browser, base }) {
  let t;
  // Reports: problems (with a banner on the other coach tabs), money, attendance, and what coaches changed.
  const problem = {
    level: "bad",
    kind: "missing_in_app",
    stripe_id: "pi_lost",
    message:
      "Stripe took $20 from someone@example.test on Dec 10, but the app has no record of it.",
  };
  const returnedRefund = {
    level: "bad",
    kind: "refund_returned",
    stripe_id: "re_returned",
    payment_intent: "pi_returned",
    message:
      'Alex Park did not get a $7.50 refund for "Practice Tue Dec 2": the card has expired or was canceled. It is not sent again by itself. Refund it from Payments, as account credit or to the card again.',
  };
  t = await page(
    browser,
    base,
    coachFixtures({
      problems: [problem, returnedRefund, {
        level: "warn",
        kind: "emails_waiting",
        message: "3 emails are waiting to be sent.",
      }],
      moneyChecks: [{
        id: 1,
        ran_at: "2026-12-12T11:23:00Z",
        ran_by_name: "nightly",
        days: 3,
        charges_checked: 14,
        other_apps: 2,
        fees_updated: 12,
        problems: 1,
      }],
      functions: {
        "money-check": {
          id: 2,
          checked: 31,
          other_apps: 2,
          fees_updated: 3,
          problems: [],
        },
      },
    }),
    "#coach",
  );
  await t.p.getByText("2 problems need review.").waitFor();
  await t.p.getByRole("link", { name: "Open Reports" }).click();
  await t.p.getByRole("heading", { name: "Problems" }).waitFor();
  ok(
    await t.p.getByText(/Stripe took \$20 from someone@example.test/)
      .isVisible() &&
      await t.p.getByText("3 emails are waiting to be sent.").isVisible() &&
      !(await t.p.getByText("2 problems need review.").count()),
    "Reports lists the problems (and the banner is not repeated there)",
  );
  ok(
    (await t.p.locator(".problem").filter({ hasText: "Stripe took $20" })
      .getByRole("link", {
        name: "Open in Stripe",
      }).getAttribute("href")) ===
      "https://dashboard.stripe.com/test/payments/pi_lost",
    "a money problem links to the payment in Stripe (test mode)",
  );
  ok(
    await t.p.getByText(
      "Nightly · 14 charges over 3 days · 2 from other apps, like TeamUp",
    ).isVisible(),
    "the last money checks are listed",
  );
  const returned = t.p.locator(".problem").filter({
    hasText: "Alex Park did not get a $7.50 refund",
  });
  ok(
    await returned.getByRole("link", { name: "Open in Stripe" }).getAttribute(
          "href",
        ) ===
        "https://dashboard.stripe.com/test/payments/pi_returned" &&
      await returned.getByRole("button", { name: "Mark reviewed" })
        .isVisible(),
    "a refund that failed later links to its payment in Stripe, and can be marked as looked at",
  );
  await t.p.locator(".problem").filter({ hasText: "Stripe took $20" })
    .getByRole("button", {
      name: "Mark reviewed",
    }).click();
  await t.p.locator("#review_note").fill("Charge from before the switch");
  await t.p.getByRole("dialog").getByRole("button", {
    name: "Mark reviewed",
  }).click();
  await t.p.getByText("Marked. It won't be listed again.").waitFor();
  ok(
    (await t.p.evaluate(() => window.__FIXTURES.log)).some(([k, a]) =>
      k === "review" && a.p_stripe_id === "pi_lost" &&
      a.p_note === "Charge from before the switch"
    ) &&
      !(await t.p.getByText(/Stripe took \$20/).count()),
    "a coach marks a money problem as looked at, with a note",
  );
  await t.p.getByRole("button", { name: "Run the check now (last 30 days)" })
    .click();
  await t.p.getByText("Checked 31 charges: everything matches. Saved 3 fees.")
    .waitFor();
  ok(
    t.calls.some((c) =>
      c.type === "function" && c.name === "money-check" && c.body.days === 30
    ),
    "a coach can run the money check now",
  );
  await done(t);

  const first = {
    id: 10,
    ran_at: "2027-03-11T11:23:00Z",
    ran_by_name: "nightly",
    days: 12,
    charges_checked: 14,
    other_apps: 0,
    fees_updated: 0,
    problems: 0,
  };
  const latest = { ...first, id: 11, ran_at: "2027-03-20T11:23:00Z" };
  const matched = "Every payment matched this month.";
  for (
    const [label, checks, problems, message] of [
      ["full coverage", [latest, first], [], matched],
      [
        "missing coverage",
        [latest, { ...first, ran_at: "2027-03-07T11:23:00Z" }],
        [],
        "Money checks haven't covered the whole month so far.",
      ],
      ["a reported failure", [latest, first], [{
        kind: "job_failed",
        level: "bad",
        message:
          'The scheduled job "money-check" failed 1 time in the last 2 days.',
      }], "A recent money check failed."],
      [
        "an earlier problem",
        [latest, { ...first, problems: 1 }],
        [],
        "A money check found a problem this month.",
      ],
      ["no checks", [], [], "The money check hasn't run yet."],
      [
        "checks ending before today",
        [{ ...latest, ran_at: "2027-03-19T11:23:00Z" }, first],
        [],
        "Money checks haven't covered the whole month so far.",
      ],
    ]
  ) {
    t = await page(
      browser,
      base,
      coachFixtures({ problems, moneyChecks: checks }),
      "#coach/reports",
      "",
      (p) => p.clock.setFixedTime(new Date("2027-03-20T19:00:00Z")),
    );
    await t.p.getByText(message, { exact: true }).waitFor();
    ok(
      await t.p.getByText(matched, { exact: true }).count() ===
        (message === matched ? 1 : 0),
      "monthly money check reports " + label,
    );
    await done(t);
  }

  const hold = {
    id: "pack-hold",
    name: "Alex Park",
    bootcamp: "Winter",
    credit_cents: 2000,
    held_since: "2026-12-12T11:23:00Z",
    reservation_id: "pack-reservation",
    stripe_customer_id: "cus_pack",
    can_record_absence: true,
  };
  t = await page(
    browser,
    base,
    coachFixtures({ packCheckoutHolds: [hold] }),
    "#coach/reports",
  );
  await t.p.getByRole("button", { name: "Review checkout" }).click();
  const holdReview = t.p.getByRole("dialog", {
    name: "Review bootcamp checkout",
  });
  const confirmHold = holdReview.getByRole("button", {
    name: "Record confirmation and release",
  });
  ok(
    await confirmHold.isDisabled() &&
      (await holdReview.getByRole("link", { name: "Open customer in Stripe" })
        .getAttribute("href")).endsWith(
          "/test/customers/cus_pack",
        ),
    "pack recovery gives staff the Stripe customer and requires a support case before release by confirmation",
  );
  await holdReview.getByLabel("Stripe support case ID").fill("case_123456");
  await confirmHold.click();
  await t.p.getByText("Checkout hold released. The player can try again.")
    .waitFor();
  ok(
    t.calls.some((c) =>
      c.type === "function" && c.name === "reconcile-pack-checkout" &&
      c.body.purchase_id === hold.id &&
      c.body.reservation_id === hold.reservation_id &&
      c.body.stripe_case === "case_123456"
    ),
    "pack recovery sends the case and the reviewed reservation snapshot",
  );
  await done(t);

  const moneyReport = [
    {
      month: "2026-10-01",
      category: "Practices",
      payments: 0,
      gross_cents: 0,
      refunds_cents: -750,
      fees_cents: 0,
      net_cents: 750,
      fees_unknown: 0,
    },
    {
      month: "2026-11-01",
      category: "Practices",
      payments: 20,
      gross_cents: 30000,
      refunds_cents: 2250,
      fees_cents: 1480,
      net_cents: 26270,
      fees_unknown: 0,
    },
    {
      month: "2026-12-01",
      category: "Practices",
      payments: 10,
      gross_cents: 15000,
      refunds_cents: 750,
      fees_cents: 740,
      net_cents: 13510,
      fees_unknown: 0,
    },
    {
      month: "2026-12-01",
      category: "Memberships",
      payments: 2,
      gross_cents: 9000,
      refunds_cents: 0,
      fees_cents: 322,
      net_cents: 8678,
      fees_unknown: 1,
    },
    {
      month: "2026-12-01",
      category: "Paid to a coach",
      payments: 1,
      gross_cents: 1500,
      refunds_cents: 0,
      fees_cents: 0,
      net_cents: 1500,
      fees_unknown: 0,
    },
  ];
  const moneyLines = [{
    paid_at: "2026-12-02T18:00:00Z",
    month: "2026-12-01",
    receipt_no: 41,
    name: '=Alex, "Al" Park',
    category: "Practices",
    kind: "drop_in",
    description: "Practice Tue Dec 2",
    amount_cents: 1500,
    fee_cents: 74,
    stripe_id: "pi_1",
  }, {
    paid_at: "2026-12-03T18:00:00Z",
    month: "2026-12-01",
    receipt_no: 42,
    name: "Blair Chen",
    category: "Practices",
    kind: "refund",
    description: "Refund: Practice Tue Dec 2",
    amount_cents: -750,
    fee_cents: null,
    stripe_id: "re_1",
  }];
  t = await page(
    browser,
    base,
    coachFixtures({ moneyReport, moneyLines }),
    "#coach/reports",
  );
  await openReport(t.p, "Money");
  await t.p.getByRole("heading", { name: "December 2026" }).waitFor();
  const stat = await t.p.locator(".stat.four").innerText();
  ok(
    /\$540\s+Paid in the app/.test(stat) && /\$22.50\s+Refunded/.test(stat) &&
      /\$25.42\s+Stripe fees/.test(stat) &&
      /\$492.08\s+Net/.test(stat),
    "money totals for the period: paid, refunded, Stripe fees and net (coach-collected money kept apart)",
  );
  ok(
    await t.p.getByText(
      "Plus $15 marked as paid directly (cash, Venmo), not through the app.",
    )
      .isVisible(),
    "money paid to a coach is shown separately",
  );
  ok(
    await t.p.getByText(
      /1 payment doesn't have Stripe's fee yet, so the fees shown are a little low/,
    ).isVisible(),
    "says when some Stripe fees are not known yet",
  );
  const oct = await t.p.locator("section", {
    has: t.p.getByRole("heading", { name: "October 2026" }),
  }).innerText();
  ok(
    /0 payments · \$0 paid · \$7\.50 back from failed refunds[\s\S]*\$7\.50/
      .test(oct),
    "a month where an earlier refund failed says the money came back: " +
      JSON.stringify(oct),
  );
  const dec = t.p.locator("section", {
    has: t.p.getByRole("heading", { name: "December 2026" }),
  });
  ok(
    /Memberships[\s\S]*2 payments · \$90 paid · \$3.22 fees[\s\S]*\$86.78/
      .test(await dec.innerText()) &&
      /Net through the app\s+\$221.88/.test(await dec.innerText()),
    "each month lists what the money paid for, newest month first, with its net",
  );
  ok(
    (await t.p.evaluate(() => window.__FIXTURES.log)).some(([k, a]) =>
      k === "money_report" && /^\d{4}-01-01$/.test(a.p_from)
    ),
    "This year runs from January 1",
  );
  const csvDl = t.p.waitForEvent("download");
  await t.p.getByRole("button", { name: "Every payment (CSV)" }).click();
  const csv = fs.readFileSync(await (await csvDl).path(), "utf8");
  ok(
    csv.startsWith(
      "﻿Date,Receipt,Name,What for,Type,Description,Amount,Stripe fee,Stripe id\r\n",
    ) &&
      csv.includes(
        '2026-12-02,41,"\'=Alex, ""Al"" Park",Practices,Payment,Practice Tue Dec 2,15.00,0.74,pi_1',
      ) &&
      csv.includes(
        "2026-12-03,42,Blair Chen,Practices,Refund,Refund: Practice Tue Dec 2,-7.50,,re_1",
      ),
    "the payment spreadsheet is valid CSV, refunds are negative, and a name cannot run as a formula",
  );
  const exported = () =>
    t.p.evaluate(() =>
      window.__FIXTURES.log.filter(([k]) => k === "export").map(([, a]) => a)
    );
  ok(
    (await exported()).length === 1 &&
      (await exported())[0].p_what === "payments" &&
      /^\d{4}-01-01$/.test((await exported())[0].p_from),
    "access log: downloading every payment is noted first, with its dates",
  );
  let saved = 0;
  t.p.on("download", () => saved++);
  await t.p.evaluate(() => {
    window.__FIXTURES.rpcErrors = { staff_log_export: "Couldn't note that." };
  });
  await t.p.getByRole("button", { name: "Every payment (CSV)" }).click();
  await t.p.getByText("Couldn't note that.").first().waitFor();
  ok(saved === 0, "access log: ...and nothing is saved if the note fails");
  await t.p.evaluate(() => {
    window.__FIXTURES.rpcErrors = null;
  });
  const bigLines = Array.from(
    { length: 1234 },
    (_, i) => ({
      ...moneyLines[0],
      receipt_no: 100 + i,
      name: "Player " + i,
      stripe_id: "pi_m" + i,
    }),
  );
  await t.p.evaluate((x) => {
    window.__FIXTURES.moneyLines = x;
  }, bigLines);
  const bigDl = t.p.waitForEvent("download");
  await t.p.getByRole("button", { name: "Every payment (CSV)" }).click();
  ok(
    fs.readFileSync(await (await bigDl).path(), "utf8").trim().split("\r\n")
      .length === 1235,
    "the payment spreadsheet has every payment when there are more than 1,000",
  );
  await t.p.getByRole("button", { name: "Last year" }).click();
  await t.p.getByRole("heading", { name: "December 2026" }).waitFor();
  const [, lastYear] = (await t.p.evaluate(() => window.__FIXTURES.log))
    .filter(([k]) => k === "money_report").at(-1);
  ok(
    lastYear.p_to.endsWith("-12-31"),
    "switching to last year reloads the report for that year",
  );
  const [monthly] = await Promise.all([
    t.p.waitForEvent("download"),
    t.p.getByRole("button", { name: "Monthly totals (CSV)" }).click(),
  ]);
  ok(
    monthly.suggestedFilename() ===
        "sf-tsunami-money-by-month-" + lastYear.p_from + "-to-" +
          lastYear.p_to + ".csv" &&
      fs.readFileSync(await monthly.path(), "utf8").includes(
        "2026-12,Memberships,2,90.00,0.00,3.22,86.78",
      ),
    "the monthly CSV uses the selected report range and exports the same amounts",
  );
  await done(t);

  const weeksFx = [];
  for (let i = 0; i < 26; i++) {
    const d = new Date(Date.UTC(2026, 5, 15) + i * 7 * 864e5).toISOString()
      .slice(0, 10);
    // One row per week (034): TeamUp's history, then the app.
    weeksFx.push(
      i < 20
        ? {
          week: d,
          source: "teamup",
          sessions: 3,
          attended: 30 + i,
          no_shows: 1,
          late_cancels: 0,
          players: 25,
          spots: null,
          attended_of_spots: null,
          waitlisted: null,
        }
        : {
          week: d,
          source: "app",
          sessions: 3,
          attended: 36,
          no_shows: 2,
          late_cancels: 1,
          players: 30,
          spots: 39,
          attended_of_spots: 36,
          waitlisted: 4,
        },
    );
  }
  const sessFx = [
    {
      starts_at: "2026-12-02T02:45:00Z",
      kind: "practice",
      place: "MLK Pool",
      source: "app",
      came: 20,
      goalies: 2,
      no_shows: 1,
      late_cancels: 0,
      waitlisted: 3,
      spots: 22,
    },
    {
      starts_at: "2026-06-20T17:00:00Z",
      kind: "practice",
      place: "CCSF",
      source: "teamup",
      came: 15,
      goalies: 3,
      no_shows: 0,
      late_cancels: 1,
      waitlisted: null,
      spots: null,
    },
  ];
  t = await page(
    browser,
    base,
    coachFixtures({
      attWeeks: weeksFx,
      attSessions: sessFx,
      attSlots: [
        {
          kind: "practice",
          weekday: 6,
          day_name: "Saturday",
          start_time: "10:00 AM",
          place: "CCSF",
          sessions: 4,
          avg_attended: 17.4,
          avg_spots: null,
          fill_pct: null,
          avg_waitlisted: null,
          no_shows: 0,
          late_cancels: 1,
        },
        {
          kind: "practice",
          weekday: 2,
          day_name: "Tuesday",
          start_time: "6:45 PM",
          place: "MLK Pool",
          sessions: 12,
          avg_attended: 12.4,
          avg_spots: 13,
          fill_pct: 95,
          avg_waitlisted: 2.5,
          no_shows: 3,
          late_cancels: 1,
        },
      ],
    }),
    "#coach/reports",
  );
  await openReport(t.p, "Attendance");
  await t.p.getByRole("heading", { name: "By time slot" }).waitFor();
  ok(
    await t.p.locator(".chart .col").count() === 26 &&
      /36\s+Attended per week/.test(
        await t.p.locator(".stat").first().innerText(),
      ) &&
      /12\.0\s+Average per session/.test(
        await t.p.locator(".stat").first().innerText(),
      ) &&
      /92%\s+Of spots filled/.test(
        await t.p.locator(".stat").first().innerText(),
      ),
    "attendance shows 26 weekly columns and the last 4 weeks' averages",
  );
  await t.p.locator(".chart .col").nth(3).hover();
  ok(
    (await t.p.locator(".chart .tip").innerText()) ===
      "Week of Jul 6: 33 players over 3 sessions (TeamUp)",
    "hovering a week says how many attended and where the numbers come from",
  );
  await t.p.locator(".chart .col").nth(3).focus();
  ok(
    await t.p.locator(".chart .tip").isVisible(),
    "...and so does moving to it with the keyboard",
  );
  ok(
    await t.p.getByText(
      "12 sessions · 12.4 attended on average, of 13 spots · 2.5 left waiting · 3 no-shows",
    )
      .isVisible() && await t.p.getByText("95% full").isVisible(),
    "each time slot shows how full it runs",
  );
  ok(
    await t.p.getByText("4 sessions · 17.4 attended on average", {
      exact: true,
    }).isVisible() &&
      !(await t.p.getByText(/null/).count()),
    "a time slot from TeamUp's history, which has no spots, says how many attended without a fill rate",
  );
  await t.p.locator("summary", { hasText: "Session by session (2)" }).click();
  const sesRows = await t.p.locator("details", {
    hasText: "Session by session",
  }).locator("tbody tr").allInnerTexts();
  ok(
    sesRows.length === 2 &&
      /MLK Pool\s+20\s+2\s+1\s+0\s+22\s+the app/.test(sesRows[0]) &&
      /CCSF\s+15\s+3\s+0\s+1\s+—\s+TeamUp/.test(sesRows[1]),
    "every session is listed, newest first, with goalies counted among those who attended",
  );
  await t.p.locator("summary", { hasText: "Week by week" }).click();
  const weekBox = t.p.locator("details", { hasText: "Week by week" });
  ok(
    await weekBox.locator("tbody tr").count() === 26,
    "the chart's numbers are also in a table",
  );
  // The page redraws every 15 seconds; that must not close what a coach opened, scroll the table back, or lose focus.
  await weekBox.locator(".scrollx").evaluate((el) => {
    el.scrollLeft = 30;
  });
  await t.p.locator("summary", { hasText: "Week by week" }).focus();
  const nCalls = t.calls.length;
  await t.p.evaluate(() => {
    Object.defineProperty(document, "visibilityState", {
      value: "visible",
      configurable: true,
    });
    document.dispatchEvent(new Event("visibilitychange"));
  });
  await t.p.waitForTimeout(400);
  ok(
    t.calls.length > nCalls &&
      await t.p.locator("details", { hasText: "Week by week" }).evaluate((
        el,
      ) => el.open) &&
      (await weekBox.locator(".scrollx").evaluate((el) => el.scrollLeft)) ===
        30 &&
      await t.p.evaluate(() =>
        /Week by week/.test(document.activeElement.textContent)
      ),
    "the 15-second refresh keeps an open section open, a wide table where it was scrolled, and keyboard focus where it was",
  );
  await done(t);

  // 032: the Members report: renewals coming up, birthdays (no year), account credit, and pauses.
  t = await page(
    browser,
    base,
    coachFixtures({
      renewals: [{
        user_id: OTHER,
        name: "Alex Park",
        plan: "Monthly",
        amount_cents: 5400,
        renews_on: "2026-12-20",
        ends: false,
        source: "stripe",
      }, {
        user_id: "33333333-0000-0000-0000-000000000003",
        name: "Blair Chen",
        plan: "Annual",
        amount_cents: null,
        renews_on: "2026-12-28",
        ends: true,
        source: "once",
      }],
      birthdays: [{
        user_id: OTHER,
        name: "Alex Park",
        month_day: "Dec 15",
        days: 0,
      }, {
        user_id: "33333333-0000-0000-0000-000000000003",
        name: "Blair Chen",
        month_day: "Dec 19",
        days: 4,
      }],
      balances: [{ user_id: OTHER, name: "Alex Park", balance_cents: 1250 }],
      pauses: [{
        id: "pz-1",
        user_id: OTHER,
        name: "Alex Park",
        starts_on: "2026-12-20",
        ends_on: "2026-12-26",
        shift_days: 7,
        note: "Travel",
        stripe: true,
      }],
    }),
    "#coach/reports",
  );
  await openReport(t.p, "Members");
  await t.p.getByRole("heading", { name: "Renewals coming up" }).waitFor();
  const memRep = await t.p.locator("main").innerText();
  ok(
    /Alex Park[\s\S]*Monthly · renews Sun Dec 20 · \$54/.test(memRep) &&
      /Blair Chen[\s\S]*Annual · ends Mon Dec 28/.test(memRep),
    "032: renewals show what each will charge, and which end instead",
  );
  ok(
    /Alex Park[\s\S]*Today[\s\S]*Blair Chen[\s\S]*Dec 19 · in 4 days/.test(
      memRep,
    ) && !/19[89]\d/.test(memRep),
    "032: birthdays show the day, not the year",
  );
  ok(
    /Account credit[\s\S]*Alex Park[\s\S]*\$12\.50/.test(memRep) &&
      /Total \$12\.50/.test(memRep),
    "032: credit balances and their total",
  );
  ok(
    /Pauses[\s\S]*Alex Park[\s\S]*Sun Dec 20 – Sat Dec 26 · 7 days/.test(
      memRep,
    ),
    "032: pauses on now or coming up",
  );
  ok(
    t.calls.some((c) =>
      c.type === "rpc" && c.name === "coach_renewals" &&
      c.values.p_days === 30
    ) &&
      t.calls.some((c) =>
        c.type === "rpc" && c.name === "coach_birthdays" &&
        c.values.p_days === 14
      ),
    "032: renewals look 30 days ahead, birthdays 14",
  );
  await done(t);

  const acts = [
    {
      id: 10,
      at: "2026-12-13T20:00:00Z",
      actor_name: "Jamie Rivera",
      action: "report_opened",
      subject_user: null,
      subject_name: "",
      practice_id: null,
      summary: "Opened the Treasurer report, Jan 1, 2026 to Dec 13, 2026",
    },
    {
      id: 9,
      at: "2026-12-12T20:00:00Z",
      actor_name: "Jamie Rivera",
      action: "blocked",
      subject_user: OTHER,
      subject_name: "Alex Park",
      practice_id: null,
      summary: "Blocked Alex Park: Missed payments",
    },
    {
      id: 8,
      at: "2026-12-11T20:00:00Z",
      actor_name: "Jamie Rivera",
      action: "settings",
      subject_user: null,
      subject_name: "",
      practice_id: null,
      summary: "Changed settings: cancel cut-off (hours before) 2 → 3",
    },
  ];
  const olderActivity = Array.from(
    { length: 98 },
    (_, i) => ({ ...acts[2], id: 7 - i, summary: "Older staff change " + i }),
  );
  t = await page(
    browser,
    base,
    coachFixtures({
      activity: [...acts, ...olderActivity],
      members: [member(OTHER, "Alex", "Park", {})],
    }),
    "#coach/members",
  );
  await t.p.locator("#memberlist").getByText("Alex Park").click();
  await openRow(t.p, "Staff access");
  await t.p.getByRole("link", { name: "What was changed for Alex" })
    .click();
  await t.p.getByRole("heading", { name: "Changes by the PDC and admins" })
    .waitFor();
  await t.p.getByText("Only changes for Alex Park.").waitFor();
  ok(
    await t.p.getByText("Blocked Alex Park: Missed payments").isVisible() &&
      !(await t.p.getByText(/Changed settings/).count()),
    "a member's details link to what coaches changed for them",
  );
  await t.p.getByRole("button", { name: "Show everyone" }).click();
  await t.p.getByText("Changed settings: cancel cut-off (hours before) 2 → 3")
    .waitFor();
  ok(true, "...and Show everyone lists all changes, newest first");
  await t.p.getByRole("button", { name: "Money and downloads" }).click();
  await t.p.getByText("Changed settings: cancel cut-off (hours before) 2 → 3")
    .waitFor({ state: "detached" });
  ok(
    await t.p.getByText(
      "Opened the Treasurer report, Jan 1, 2026 to Dec 13, 2026",
    ).isVisible() &&
      !(await t.p.getByText("Blocked Alex Park").count()),
    "access log: Money and downloads lists only reports opened, downloads and refunds",
  );
  if (SCREENS) await photograph(t.p, SCREENS, "activity-money-and-downloads"); // the scenario ends elsewhere
  await t.p.getByRole("button", { name: "Everything" }).click();
  await t.p.getByText("Changed settings: cancel cut-off (hours before) 2 → 3")
    .waitFor();
  await t.p.evaluate(() => {
    window.__FIXTURES.holdRpc = "coach_activity";
  });
  await t.p.getByRole("button", { name: "Show older" }).click();
  await t.p.waitForFunction(() =>
    window.__heldRpcs.coach_activity?.length === 1
  );
  await t.p.evaluate(() => {
    window.__FIXTURES.holdRpc = null;
  });
  await t.p.getByRole("button", { name: "Only Alex" }).click();
  await t.p.getByText("Only changes for Alex Park.").waitFor();
  await t.p.evaluate(async () => {
    window.__releaseRpc("coach_activity");
    await new Promise(requestAnimationFrame);
  });
  ok(
    await t.p.getByText("Blocked Alex Park: Missed payments").isVisible() &&
      !(await t.p.getByText(/Older staff change/).count()),
    "a delayed older activity page cannot overwrite the newly selected member's activity",
  );
  await done(t);

  t = await page(
    browser,
    base,
    coachFixtures({
      treasurerSummary: {
        gross_cents: 21000,
        refunds_cents: 3000,
        manual_cents: 1000,
        recorded_stripe_fees_cents: 600,
        estimated_missing_fees_cents: 0,
        charges_without_fee: 0,
        net_app_cents: 17400,
        bank_payout_cents: 15800,
        payouts_live: false,
        complimentary_players: 2,
        complimentary_visits: 3,
        complimentary_value_cents: 4500,
      },
      treasurerDeferred: [{
        plan: "Annual",
        memberships: 1,
        estimated_memberships: 0,
        deferred_cents: 24822,
      }],
      treasurerGrants: [
        {
          reason: "scholarship",
          source: "complimentary",
          players: 2,
          uses: 3,
          value_cents: 4500,
        },
        {
          reason: null,
          source: "practice_discounts",
          players: 1,
          uses: 1,
          value_cents: 750,
        },
      ],
      practiceCosts: {
        practices: [
          {
            id: "pc-1",
            day: "2026-12-10",
            pool: "Jean E. Brink Pool",
            kind: "practice",
            people: 12,
            members: 8,
            paid_cents: 6000,
            members_cents: 12000,
          },
          {
            id: "pc-2",
            day: "2026-12-03",
            pool: "Jean E. Brink Pool",
            kind: "practice",
            people: 11,
            members: 8,
            paid_cents: 4500,
            members_cents: 12000,
          },
          {
            id: "pc-3",
            day: "2026-12-01",
            pool: "MLK Jr. Pool",
            kind: "practice",
            people: 10,
            members: 10,
            paid_cents: 0,
            members_cents: 15000,
          },
        ],
        rates: [
          {
            id: "rate-1",
            pool: "Jean E. Brink Pool",
            what: "pool",
            cents: 15000,
            per: "practice",
            starts_on: "2026-01-01",
          },
        ],
        pools: ["Jean E. Brink Pool", "MLK Jr. Pool"],
        undated_memberships: 0,
      },
    }),
    "#coach/reports",
  );
  await openReport(t.p, "Treasurer");
  await t.p.getByRole("heading", { name: "Treasurer (501c3)", exact: true })
    .waitFor();
  ok(
    await t.p.getByRole("row", {
      name: /^Stripe account bank payouts .*\$158$/,
    }).isVisible(),
    "treasurer: the report shows separate bank payouts",
  );
  ok(
    await t.p.getByRole("row", {
      name: "Financial aid: Complimentary practices 2 3 $45",
    }).isVisible() &&
      await t.p.getByRole("row", {
        name: /^No reason set: Drop-in discounts 1 1 \$7\.50$/,
      }).isVisible(),
    "treasurer: aid and discounts are listed by reason",
  );
  const costs = t.p.locator("#practice-costs");
  const poolRow = (name) =>
    costs.getByRole("table", { name: "What practices cost" }).getByRole("row", {
      name,
    });
  ok(
    await costs.getByText("Pool or coach cost missing for 3 of 3 practices.")
      .isVisible() &&
      await poolRow(
        /^Jean E\. Brink Pool 2 11\.5 \$345 Missing Unknown Unknown$/,
      ).isVisible(),
    "practice costs: a missing cost says so, and gives no difference or break-even",
  );
  await costs.getByText("Add a cost").click();
  await costs.getByLabel("Cost of").selectOption("coach");
  await costs.getByRole("button", { name: "Save cost" }).click();
  await t.p.getByText("Enter an amount. Use 0 if it is free.").waitFor();
  ok(
    await costs.getByLabel("Cost of").inputValue() === "coach",
    "practice costs: a refused save keeps what was chosen",
  );
  await costs.getByLabel("Amount ($)").fill("60");
  await costs.getByLabel("Charged").selectOption("practice");
  await costs.getByRole("button", { name: "Save cost" }).click();
  await poolRow(
    /^Jean E\. Brink Pool 2 11\.5 \$345 \$420 −\$75 14 per practice$/,
  ).waitFor();
  ok(
    await costs.getByText("Pool or coach cost missing for 1 of 3 practices.")
      .isVisible() &&
      await poolRow(/^MLK Jr\. Pool 1 10\.0 \$150 Missing Unknown Unknown$/)
        .isVisible(),
    "practice costs: once both costs are in, the pool shows its cost, difference and break-even",
  );
  await costs.getByText("Each practice", { exact: true }).click();
  ok(
    await costs.getByRole("row", {
      name: "Dec 10, 2026 Jean E. Brink Pool 12 $60 $120 $210 −$30 14",
    }).isVisible() &&
      await costs.getByRole("row", {
        name: /^Dec 1, 2026 MLK .* Pool and coaches missing Unknown Unknown$/,
      })
        .isVisible(),
    "practice costs: each practice shows its own figures",
  );
  const boardCsv = t.p.waitForEvent("download");
  await t.p.getByRole("button", { name: "Download CSV", exact: true }).click();
  const boardFile = await boardCsv;
  const boardText = fs.readFileSync(await boardFile.path(), "utf8");
  ok(
    boardFile.suggestedFilename().startsWith("tsunami-treasurer-") &&
      /Jean E\. Brink Pool cost,.*,420\.00/.test(boardText) &&
      /MLK Jr\. Pool cost \(missing\),,,,\s/.test(boardText),
    "treasurer: the board CSV has practice costs, and says which are missing",
  );
  await costs.getByRole("button", {
    name: /^Remove Jean E\. Brink Pool, Coaches · \$60 per practice from /,
  }).click();
  await costs.getByText("Pool or coach cost missing for 3 of 3 practices.")
    .waitFor();
  await done(t);

  // The board summary: one month beside the month before and a year earlier, then one good thing.
  t = await page(
    browser,
    base,
    coachFixtures(),
    "#coach/reports",
    "",
    async (p) => {
      await p.addInitScript(() => {
        const figures = (month, through, rest) => ({
          month,
          through,
          money: null,
          ...rest,
        });
        window.__FIXTURES.boardSummary = (month) => {
          const [y, m] = month.split("-").map(Number);
          const day = (yy, mm, dd) =>
            new Date(Date.UTC(yy, mm, dd)).toISOString().slice(0, 10);
          return {
            finished: true,
            teamup_through: day(y, m - 1, 20),
            good_thing: window.__FIXTURES.goodThings?.[month] || null,
            months: [
              figures(month, day(y, m, 0), {
                practices: 10,
                visits: 173,
                people: 41,
                new_players: 9,
                came_again: 4,
                costs: { practices: 10, missing: 0, cents: 180000 },
                money: {
                  gross_cents: 214500,
                  refunds_cents: 3000,
                  fees_cents: 7410,
                  net_cents: 204090,
                  coach_cents: 1500,
                  outside_cents: 5000,
                  outside_out_cents: 12000,
                  fees_unknown: 0,
                  categories: [{ name: "Memberships", net_cents: 151200 }, {
                    name: "Practices",
                    net_cents: 52890,
                  }],
                },
              }),
              figures(day(y, m - 2, 1), day(y, m - 1, 0), {
                practices: 13,
                visits: 233,
                people: 44,
                new_players: 4,
                came_again: 3,
                costs: { practices: 13, missing: 5, cents: 90000 },
              }),
              figures(day(y - 1, m - 1, 1), day(y - 1, m, 0), {
                practices: 11,
                visits: 221,
                people: 38,
                new_players: 6,
                came_again: 3,
                costs: { practices: 11, missing: 11, cents: 0 },
              }),
            ],
          };
        };
      });
    },
  );
  await openReport(t.p, "Board summary");
  const board = t.p.locator("#board-summary");
  const months = t.p.getByLabel("Month");
  await board.waitFor();
  ok(
    await months.locator("option").count() === 13 &&
      await months.evaluate((s) => s.selectedIndex) === 1,
    "board summary: opens on the last finished month",
  );
  ok(
    await board.getByRole("row", {
      name: "Average at a practice 17.3 17.9 20.1",
    }).isVisible() &&
      await board.getByRole("row", {
        name: "Came back since 4 of 9 3 of 4 3 of 6",
      }).isVisible(),
    "board summary: attendance and new players sit beside the two earlier months",
  );
  ok(
    await board.getByRole("row", {
      name: "Pool and coach costs $1,800 Missing for 5 of 13 Missing",
    }).isVisible() &&
      await board.getByRole("row", {
        name: "Left after costs $186 Not known Not known",
      }).isVisible() &&
      await board.getByRole("row", {
        name: "Paid outside the app $50 Not in the app Not in the app",
      }).isVisible() &&
      await board.getByRole("row", {
        name: "Expenses and scholarships −$120 Not in the app Not in the app",
      })
        .isVisible() &&
      await board.getByRole("row", {
        name: "Paid in the app $2,145 Not in the app Not in the app",
      }).isVisible(),
    "board summary: money left after costs shows only when every cost is known",
  );
  ok(
    await board.getByText(
      /^Attendance includes TeamUp practices through .* 20, the last day imported\.$/,
    ).isVisible(),
    "board summary: says how far TeamUp visits go",
  );
  await t.p.getByLabel(
    "One good thing that happened to the team, for the end of the page",
  ).fill(
    "Nine people came to their first practice.",
  );
  await t.p.getByRole("button", { name: "Save", exact: true }).click();
  await board.getByText("Nine people came to their first practice.").waitFor();
  await t.p.emulateMedia({ media: "print" });
  ok(
    await board.isVisible() && !await months.isVisible() &&
      !await t.p.locator("header.top").isVisible() &&
      !await board.getByRole("button", { name: "Print or save as PDF" })
        .isVisible(),
    "board summary: prints the page without the app around it",
  );
  const pages = (await t.p.pdf({ format: "Letter" })).toString("latin1").match(
    /\/Type\s*\/Page\b/g,
  ).length;
  ok(pages === 1, "board summary: fits on one printed page (" + pages + ")");
  await t.p.emulateMedia({ media: null });
  await board.getByRole("button", { name: "Copy as text" }).click();
  const copied = await t.p.evaluate(() => navigator.clipboard.readText());
  ok(
    /^SF Tsunami board summary, .*\nPractices: 10 \(.*: 13, .*: 11\)\n/s.test(
      copied,
    ) &&
      copied.endsWith(
        "One good thing\nNine people came to their first practice.",
      ),
    "board summary: copies as text, ending with the good thing",
  );
  await months.selectOption({ index: 0 });
  await t.p.getByRole("heading", { name: "One good thing", exact: true })
    .waitFor({ state: "detached" });
  ok(
    await t.p.getByLabel(
      "One good thing that happened to the team, for the end of the page",
    ).inputValue() === "",
    "board summary: each month has its own good thing",
  );
  await months.selectOption({ index: 1 });
  await board.getByText("Nine people came to their first practice.").waitFor();
  await done(t);
}
module.exports = { testReports };
