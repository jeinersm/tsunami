// Club tools: adding, editing and canceling practices, and what an attendance-only coach sees.
// Called by smoke.cjs.
const { done, ok, openCoach, page } = require("../harness.cjs");
const { fixtures, ME, practice, signup } = require("../fixtures.cjs");
const { coachFixtures, coachOnly } = require("../staff-fixtures.cjs");

async function testCoachPractices({ browser, base }) {
  let t;
  // 10. Club tools: the Practices screen adds a practice.
  const scheduled = [
    practice("p-open", 2),
    practice("p-past", -4),
    practice("p-cancelled-upcoming", 3, {
      title: "Holiday practice",
      cancelled: true,
    }),
    practice("p-cancelled-past", -1, { cancelled: true }),
  ];
  t = await page(
    browser,
    base,
    fixtures({
      tables: {
        practices: scheduled,
        signups: scheduled.map((p) =>
          signup("s-" + p.id, p.id, {
            status: "confirmed",
            paid_via: "membership",
          })
        ),
      },
    }),
  );
  await t.p.locator("#p-p-open").waitFor();
  for (const tab of ["All", "Mine"]) {
    await t.p.getByRole("tab", { name: tab, exact: true }).click();
    ok(
      await t.p.locator("#p-p-open").isVisible() &&
        await t.p.locator("#p-p-past").isVisible() &&
        !(await t.p.locator("#p-p-cancelled-upcoming, #p-p-cancelled-past")
          .count()),
      `the player's ${tab} tab shows scheduled practices and hides upcoming and past cancellations`,
    );
  }
  await done(t);

  // Someone who had a spot in a canceled practice sees it, with where their own money is.
  const lost = {
    waiting: [
      { paid_via: "stripe", refund_owed_cents: 1500 },
      "Your $15 refund is on its way to your card.",
    ],
    sent: [
      {
        paid_via: "stripe",
        refund_owed_cents: 1500,
        refund_status: "refunded",
        refunded_at: new Date().toISOString(),
      },
      "$15 was refunded to your card. Your bank can take 5 to 10 business days to show it.",
    ],
    failed: [
      {
        paid_via: "stripe",
        refund_owed_cents: 1500,
        refund_status: "failed",
        credit_cents: 500,
      },
      "Your $15 refund hasn't gone through yet. The club can see it and will get it back to you. Your $5 of account credit is back.",
    ],
    credited: [
      { paid_via: "stripe", refund_owed_cents: 1500, refund_status: "failed" },
      "$15 is back as account credit.",
    ],
    member: [
      { paid_via: "membership" },
      "The practice is back on your membership.",
    ],
    direct: [
      { paid_via: "manual" },
      "You paid the club directly, so contact the board about a refund.",
    ],
    waitlist: [{ paid_via: null }, ""],
  };
  const lostSignup = (id, extra) =>
    signup("s-" + id, "p-" + id, {
      status: "cancelled",
      cancel_reason: "practice_cancelled",
      cancelled_at: new Date().toISOString(),
      hold_expires_at: null,
      ...extra,
    });
  t = await page(
    browser,
    base,
    fixtures({
      tables: {
        practices: [
          ...Object.keys(lost).map((id, i) =>
            practice("p-" + id, i + 1, { cancelled: true })
          ),
          practice("p-other", 2, { cancelled: true }),
          practice("p-old-waiting", -3, { cancelled: true }),
          practice("p-old-sent", -4, { cancelled: true }),
        ],
        signups: [
          ...Object.entries(lost).map(([id, [extra]]) => lostSignup(id, extra)),
          lostSignup("old-waiting", lost.waiting[0]),
          lostSignup("old-sent", lost.sent[0]),
        ],
        account_credit: [
          {
            user_id: ME,
            signup_id: "s-credited",
            reason: "refund",
            cents: 1500,
            payment_id: "pay-1",
          },
          {
            user_id: ME,
            signup_id: "s-failed",
            reason: "refund",
            cents: 500,
            payment_id: null,
          },
        ],
      },
    }),
  );
  await t.p.locator("#p-p-waiting").waitFor();
  for (const tab of ["All", "Mine"]) {
    await t.p.getByRole("tab", { name: tab, exact: true }).click();
    for (const [id, [, says]] of Object.entries(lost)) {
      const lines = await t.p.locator("#p-p-" + id + " .a").allTextContents();
      ok(
        lines.join(" ") === ("This practice is canceled. " + says).trim(),
        `a canceled practice says what happened to your own payment (${id}, ${tab})`,
      );
    }
    ok(
      await t.p.locator("#p-p-old-waiting").isVisible() &&
        !(await t.p.locator("#p-p-other, #p-p-old-sent").count()),
      `an old canceled practice stays only until the refund arrives, and never for others (${tab})`,
    );
  }
  ok(
    await t.p.getByText("Your dance card is empty.").isVisible(),
    "Mine doesn't count a canceled practice as one you're signed up for",
  );
  await done(t);

  t = await page(
    browser,
    base,
    coachFixtures({ tables: { practices: scheduled } }),
    "#coach",
  );
  const cancelledRow = t.p.locator(".li").filter({
    hasText: "Holiday practice",
  });
  await cancelledRow.waitFor();
  ok(
    await cancelledRow.getByText(/canceled/).isVisible(),
    "Club tools still lists cancelled practices",
  );
  await cancelledRow.getByRole("link", { name: "Roster" }).click();
  const reopen = t.p.locator("#p-p-cancelled-upcoming").getByRole("button", {
    name: "Reopen",
  });
  await reopen.waitFor();
  await reopen.click();
  await t.p.getByText("Reopened. Signups stay canceled.").waitFor();
  ok(
    !(await t.p.evaluate(() =>
      window.__FIXTURES.tables.practices.find((p) =>
        p.id === "p-cancelled-upcoming"
      ).cancelled
    )),
    "reopening a cancelled practice from its roster saves the change",
  );
  await done(t);

  // Refunds that have not gone through, from the database's own list (including ones for practices long past).
  t = await page(
    browser,
    base,
    coachFixtures({
      refundsDue: [{
        signup_id: "s-owed",
        player: "Alex Park",
        amount_cents: 1500,
        failed: true,
        payment_intent: "pi_owed",
        starts_at: "2026-10-06T01:45:00Z",
        title: "MLK Pool",
      }, {
        signup_id: "s-new",
        player: "Sam Lee",
        amount_cents: 750,
        failed: false,
        payment_intent: "pi_new",
        starts_at: "2026-10-06T01:45:00Z",
        title: "MLK Pool",
      }, {
        signup_id: "s-pending",
        player: "Blair Chen",
        amount_cents: 500,
        failed: false,
        pending: true,
        payment_intent: "pi_pending",
        starts_at: "2026-10-06T01:45:00Z",
        title: "MLK Pool",
      }],
      functions: { "send-refunds": { done: 1, failed: 1, pending: 1 } },
    }),
    "#coach/members",
  );
  await t.p.getByRole("heading", { name: "Members", exact: true }).waitFor();
  const refundReads = () =>
    t.p.evaluate(() =>
      window.__CALLS.filter((c) => c.name === "coach_refunds_due").length
    );
  ok(
    await refundReads() === 0,
    "the Members tab does not request the Coach Practices refund queue",
  );
  await openCoach(t.p, "Practices");
  await t.p.getByRole("heading", { name: "Needs attention" }).waitFor();
  ok(
    await refundReads() === 1,
    "the Coach Practices tab requests its refund queue on entry",
  );
  const refundRow = t.p.locator(".li").filter({ hasText: "Alex Park" });
  await refundRow.waitFor({ timeout: 5000 }).catch(() => {});
  const refundRows =
    (await t.p.locator(".li").filter({ hasText: /Refund / }).allInnerTexts())
      .map((x) => x.replace(/\s+/g, " ")).join(" | ");
  ok(
    /Alex Park Refund failed · \$15 · Oct 5 MLK Pool/.test(refundRows) &&
      /Sam Lee Refund not sent yet · \$7\.50 · Oct 5 MLK Pool/.test(
        refundRows,
      ),
    "Needs attention lists each refund that has not gone through: " +
      refundRows,
  );
  ok(
    /Blair Chen Refund pending at Stripe · \$5 · Oct 5 MLK Pool/.test(
      refundRows,
    ),
    "Needs attention distinguishes a pending Stripe refund from a refund that has not been sent",
  );
  ok(
    await refundRow.getByRole("link", { name: "See in Stripe" }).getAttribute(
      "href",
    ) ===
      "https://dashboard.stripe.com/test/payments/pi_owed",
    "Coach Practices links the outstanding refund to the Stripe test dashboard",
  );
  const sendNow = t.p.getByRole("button", { name: "Send refunds now" });
  if (await sendNow.count()) await sendNow.click();
  const refundToast = t.p.getByText(
    "1 refund sent. 1 awaiting Stripe. 1 didn't go through; it will be tried again.",
  );
  await refundToast.waitFor({ timeout: 5000 }).catch(() => {});
  ok(
    t.calls.some((c) => c.type === "function" && c.name === "send-refunds") &&
      await refundToast.isVisible(),
    "an admin can send them again and sees pending refunds counted separately",
  );
  await done(t);

  const booked = coachFixtures();
  booked.tables.practices.find((p) => p.id === "p-open").fee_cents = 1700;
  t = await page(browser, base, booked, "#coach");
  await t.p.getByRole("heading", { name: "Needs attention" }).waitFor();
  const nav = t.p.getByRole("navigation", { name: "Club tools" });
  await t.p.setViewportSize({ width: 320, height: 667 });
  ok(
    (await nav.getByRole("group").evaluateAll((groups) =>
      groups.map((group) => group.getAttribute("aria-label"))
    ))
      .join(", ") === "Deck, Admin, Money",
    "coach navigation has three groups in order",
  );
  ok(
    await nav.locator(".coach-group-name").evaluateAll((labels) =>
      labels.every((label) => {
        label.style.fontSize = "150%";
        const text = document.createRange();
        text.selectNodeContents(label);
        const fits = text.getClientRects().length === 1 &&
          text.getBoundingClientRect().right <=
            label.getBoundingClientRect().right;
        label.style.removeProperty("font-size");
        return fits;
      })
    ),
    "each coach group label fits on one line with large text at 320 pixels",
  );
  const sections = async (group) =>
    (await nav.getByRole("group", { name: group }).getByRole("link")
      .allInnerTexts())
      .join(", ");
  ok(
    await sections("Deck") === "Practices" &&
      await sections("Admin") ===
        "Members, USA Water Polo, TeamUp, Club records, Setup" &&
      await sections("Money") === "Payments, Reports" &&
      await nav.getByRole("link").evaluateAll((links) =>
        links.every((link) => {
          const box = link.getBoundingClientRect();
          return box.width >= 44 && box.height >= 44 && box.left >= 0 &&
            box.right <= innerWidth;
        })
      ),
    "every coach navigation link is directly available with a full tap target at 320 pixels",
  );
  ok(
    await nav.getByRole("link", { name: "Practices", exact: true })
          .getAttribute("aria-current") === "page" &&
      await nav.locator('[aria-current="page"]').count() === 1,
    "the coach navigation marks the current destination",
  );
  ok(
    await t.p.getByRole("heading", { name: "Practices and events" })
      .isVisible(),
    "Practices tab lists practices and events",
  );
  const openRow =
    (await t.p.locator(".li").filter({ hasText: "1 player" }).first()
      .innerText()).replace(/\s+/g, " ");
  ok(
    /1 player · 1 paying · 1 waiting/.test(openRow),
    "the coaches' list counts players, those paying and those waiting: " +
      openRow,
  );
  await t.p.getByRole("button", { name: "Add practice" }).click();
  await t.p.locator("#p_date").fill(
    new Date(Date.now() + 9 * 864e5).toISOString().slice(0, 10),
  );
  await t.p.getByRole("button", { name: "Add practice" }).last().click();
  await t.p.getByText("Practice added.").waitFor();
  const added = await t.p.evaluate(() =>
    window.__FIXTURES.tables.practices.at(-1)
  );
  ok(
    added.kind === "practice" && added.fee_cents === 1500 &&
      added.late_refund_pct === 50 &&
      Date.parse(added.starts_at) - Date.parse(added.full_refund_by) ===
        24 * 36e5 &&
      Date.parse(added.starts_at) - Date.parse(added.cancel_by) === 3 * 36e5,
    "new practice gets the drop-in price, full refund until 24 h, 50% until 3 h",
  );
  ok(
    new Intl.DateTimeFormat("en-US", {
      timeZone: "America/Los_Angeles",
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
    })
      .format(new Date(added.starts_at)) === "18:45",
    "the editor saves Pacific time even in a browser in another time zone",
  );
  await t.p.locator(".li").filter({
    hasText: "1 player · 1 paying · 1 waiting",
  }).getByRole("button", {
    name: "Edit",
  }).click();
  const editor = t.p.getByRole("dialog", { name: "Edit practice" });
  ok(
    await editor.getByLabel("Price ($, 0 = free)").isDisabled() &&
      await editor.getByLabel("Refund between those two (%)").isDisabled(),
    "the editor still locks price and refunds when bookings exist",
  );
  await editor.getByLabel("Practice note").fill("Use the side entrance");
  await editor.getByLabel("Good-neighbor note (optional)").fill(
    " Please tighten the lane lines after practice. ",
  );
  await editor.getByRole("button", { name: "Save changes" }).click();
  await t.p.getByText("Saved.", { exact: true }).waitFor();
  const edited = await t.p.evaluate(() =>
    window.__FIXTURES.tables.practices.find((p) => p.id === "p-open")
  );
  ok(
    edited.note === "Use the side entrance" && edited.fee_cents === 1700,
    "a booked practice can save its note while preserving its price",
  );
  ok(
    edited.neighbor_note === "Please tighten the lane lines after practice.",
    "good-neighbor note: an admin writes it on the practice",
  );
  await done(t);

  const initial = practice("p-schedule", 12);
  const proposed = {
    title: initial.title,
    starts_at: initial.starts_at,
    ends_at: initial.ends_at,
    field_cap: 28,
    goalie_cap: 4,
    existing: false,
    problem: null,
  };
  const scheduleEdit = {
    rows: [{
      ...proposed,
      old_title: proposed.title,
      old_start: initial.starts_at,
      old_end: initial.ends_at,
      old_field_cap: 28,
      old_goalie_cap: 4,
      field_cap: 24,
      field_taken: 3,
      goalie_taken: 1,
    }],
    token: "edit-token",
    ready: true,
  };
  t = await page(
    browser,
    base,
    coachFixtures({
      scheduleEdit,
      scheduleAdd: {
        rows: [proposed, {
          ...proposed,
          starts_at: new Date(Date.parse(initial.starts_at) + 7 * 864e5)
            .toISOString(),
          ends_at: new Date(Date.parse(initial.ends_at) + 7 * 864e5)
            .toISOString(),
          existing: true,
          canceled: true,
        }],
        token: "add-token",
        ready: true,
      },
    }),
    "#coach",
  );
  await t.p.getByRole("button", { name: "Bulk edit practices" }).click();
  let scheduler = t.p.getByRole("dialog", { name: "Bulk edit practices" });
  await scheduler.getByRole("checkbox", { name: "Thursday" }).check();
  await scheduler.getByLabel("Field spots").fill("24");
  await scheduler.getByRole("button", { name: "Preview" }).click();
  await scheduler.getByText("3 field / 1 goalie spots booked or held")
    .waitFor();
  ok(
    await scheduler.getByText("Existing bookings stay with their practices.")
      .isVisible(),
    "bulk preview shows the bookings affected",
  );
  await scheduler.getByLabel("Field spots").fill("25");
  ok(
    await scheduler.getByRole("button", { name: "Update 1 practice" })
      .count() === 0,
    "changing the form invalidates the preview",
  );
  await scheduler.getByLabel("Field spots").fill("24");
  await scheduler.getByRole("button", { name: "Preview" }).click();
  await scheduler.getByRole("button", { name: "Update 1 practice" }).click();
  await t.p.getByText("1 practice updated.").waitFor();
  ok(
    t.calls.some((c) =>
      c.name === "coach_edit_practices" &&
      c.values.p_token === "edit-token" &&
      c.values.p_weekdays[0] === 4 && c.values.p_field_cap === 24
    ),
    "bulk save sends the reviewed date filters and changes",
  );

  const scheduleToday = new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Los_Angeles",
    dateStyle: "short",
  })
    .format(new Date());
  const permitEnd = new Date(Date.now() + 35 * 864e5).toISOString().slice(
    0,
    10,
  );
  await t.p.getByRole("button", { name: "Add multiple practices" }).click();
  scheduler = t.p.getByRole("dialog", { name: "Add multiple practices" });
  await scheduler.getByLabel("Pool permit end date").fill(permitEnd);
  await scheduler.getByRole("checkbox", { name: "Tuesday" }).check();
  await scheduler.getByRole("checkbox", { name: "Thursday" }).check();
  await scheduler.getByRole("button", { name: "Preview" }).click();
  ok(
    await scheduler.getByText(
      "Canceled · skipped. To add it back, use Pick dates on calendar.",
    ).count() === 1,
    "the preview says a canceled date is skipped, and how to add it back",
  );
  await scheduler.getByRole("button", { name: "Add 1 practice", exact: true })
    .click();
  await t.p.getByText("1 practice added.").waitFor();
  ok(
    t.calls.some((c) =>
      c.name === "coach_add_practices" && c.values.p_token === "add-token" &&
      c.values.p_from === scheduleToday && c.values.p_through === permitEnd &&
      c.values.p_weekdays.join() === "2,4" &&
      c.values.p_dates === null
    ),
    "weekly scheduling uses the selected weekdays and permit end date",
  );

  await t.p.getByRole("button", { name: "Add multiple practices" }).click();
  await scheduler.getByLabel("Choose dates").selectOption("calendar");
  await scheduler.getByRole("button", { name: "Next month" }).click();
  const phone = t.p.viewportSize(), days = {};
  for (const width of [320, 360, 375, 390]) {
    await t.p.setViewportSize({ width, height: 800 });
    days[width] = await scheduler.locator(".schedule-calendar .btn")
      .evaluateAll((all) =>
        Math.min(
          ...all.flatMap((
            b,
          ) => [
            b.getBoundingClientRect().width,
            b.getBoundingClientRect().height,
          ]),
        )
      );
  }
  const across = await scheduler.evaluate((el) =>
    el.scrollWidth <= el.clientWidth
  );
  await t.p.setViewportSize(phone);
  ok(
    Object.values(days).every((least) => least >= 44) && across,
    "each day in the calendar is at least 44 pixels wide and tall, down to a 320-pixel phone: " +
      JSON.stringify(days),
  );
  const saturday = scheduler.getByRole("button", { name: /^Saturday,/ })
    .first();
  await saturday.click();
  ok(
    await saturday.getAttribute("aria-pressed") === "true",
    "the calendar indicates which dates are selected",
  );
  await scheduler.getByRole("button", { name: "Next month" }).click();
  await scheduler.getByRole("button", { name: /^Monday,/ }).first().click();
  ok(
    await scheduler.getByText("2 dates selected").isVisible(),
    "calendar keeps selections across months and supports any weekday",
  );
  await scheduler.getByRole("button", { name: "Preview" }).click();
  await scheduler.getByRole("heading", { name: "1 practice to add" })
    .waitFor();
  ok(
    !await scheduler.getByLabel("Pool permit end date").isVisible(),
    "picked dates do not require a permit end date",
  );
  const calendarRequest = t.calls.find((c) =>
    c.name === "coach_add_practices" && c.values.p_dates?.length === 2
  );
  ok(
    calendarRequest && calendarRequest.values.p_from === null &&
      calendarRequest.values.p_weekdays === null &&
      calendarRequest.values.p_dates.map((day) => new Date(day).getUTCDay())
          .join() === "6,1",
    "calendar preview sends the exact Saturday and Monday dates",
  );

  await scheduler.getByRole("button", { name: "Close" }).click();
  await t.p.getByRole("button", { name: "Add practice", exact: true })
    .click();
  const dstEditor = t.p.getByRole("dialog", { name: "Add practice" });
  await dstEditor.getByLabel("Date").fill("2027-11-07");
  await dstEditor.getByLabel("Start").fill("01:30");
  await dstEditor.getByLabel("End").fill("02:30");
  await dstEditor.getByRole("button", { name: "Add practice", exact: true })
    .click();
  await t.p.getByText("Practice added.").waitFor();
  const dstPractice = await t.p.evaluate(() =>
    window.__FIXTURES.tables.practices.at(-1)
  );
  ok(
    dstPractice.starts_at === "2027-11-07T09:30:00.000Z" &&
      dstPractice.ends_at === "2027-11-07T10:30:00.000Z",
    "ambiguous Pacific fall-back time uses standard time, matching PostgreSQL scheduling",
  );
  await done(t);

  // 10b. A coach (attendance only, migration 024): rosters with pool details and no-shows, the attendance report,
  // and none of the admin tools.
  t = await page(browser, base, coachOnly(), "#practices");
  await t.p.locator("#p-p-done").getByRole("button", {
    name: "Roster and attendance ⌄",
  }).click();
  ok(
    await t.p.locator("#p-p-done").getByText(
      "Medical: Asthma: inhaler in bag",
    ).isVisible(),
    "coach: roster shows medical notes",
  );
  ok(
    await t.p.locator("#p-p-done").getByText(
      "Emergency: Sam Park (spouse) 415-555-0111. Before you call: Knows me as Al",
      { exact: false },
    )
      .isVisible(),
    "coach: roster shows the emergency contact and what to know before calling",
  );
  ok(
    !(await t.p.getByRole("button", { name: "Club tools ⌄" }).count()),
    "coach: no admin Club tools on practices",
  );
  const noShow = t.p.locator("#p-p-done").getByRole("button", {
    name: "No-show",
  });
  await noShow.evaluate((el) => {
    el.scrollIntoView({ block: "center" });
    el.focus({ preventScroll: true });
    window.__attendanceAction = el;
    window.__attendanceRow = el.closest(".mrow");
    window.__attendanceTop = el.getBoundingClientRect().top;
  });
  await t.p.keyboard.press("Enter");
  const undo = t.p.locator("#p-p-done").getByRole("button", {
    name: "Undo no-show",
  });
  await undo.waitFor();
  ok(
    await undo.evaluate((el) =>
      el === window.__attendanceAction &&
      el.closest(".mrow") === window.__attendanceRow &&
      document.activeElement === el &&
      Math.abs(el.getBoundingClientRect().top - window.__attendanceTop) < 2
    ),
    "marking a no-show updates the original practice roster row and keeps the focused action in place",
  );
  ok(
    t.calls.some((c) => c.type === "rpc" && c.name === "staff_roster") &&
      t.calls.some((c) => c.type === "rpc" && c.name === "coach_set_no_show"),
    "coach: roster comes from staff_roster, and No-show calls coach_set_no_show",
  );
  ok(
    !t.calls.some((c) =>
      c.type === "table" && c.table === "profiles" &&
      String(c.cols || "").includes("medical_notes")
    ),
    "coach: the page doesn't try to read everyone's profiles",
  );
  ok(
    await t.p.locator("#p-p-done").getByText("Allergies: Peanuts")
      .isVisible(),
    "027 coach: roster shows allergies apart from medical notes",
  );
  ok(
    await t.p.locator("#p-p-done").getByText("Staff note: Prefers goalie")
      .isVisible() &&
      await t.p.locator("#p-p-done").getByText("From TeamUp: Bad shoulder")
        .isVisible(),
    "027 coach: roster shows the staff note and TeamUp's notes",
  );
  {
    const [dl] = await Promise.all([
      t.p.waitForEvent("download"),
      t.p.locator("#p-p-done").getByRole("button", {
        name: "Download roster",
      }).click(),
    ]);
    const csv = require("fs").readFileSync(await dl.path(), "utf8").replace(
      /^\uFEFF/,
      "",
    );
    ok(
      /^sf-tsunami-roster-\d{4}-\d{2}-\d{2}\.csv$/.test(
        dl.suggestedFilename(),
      ) &&
        csv.split("\r\n")[0] ===
          "First name,Last name,Pronouns,Role,Status,Paid,Checked in,Team,Phone,Email,Allergies,Medical notes" &&
        csv.includes("alex@example.test") && csv.includes("Peanuts"),
      "027 coach: Download roster saves a CSV with the pool details and emails",
    );
    await t.p.evaluate(() => {
      window.__copied = null;
      navigator.clipboard.writeText = async (s) => {
        window.__copied = s;
      };
    });
    await t.p.locator("#p-p-done").getByRole("button", {
      name: "Copy emails",
    }).click();
    await t.p.getByText("Copied 1 email. Paste them into Bcc.").waitFor();
    ok(
      await t.p.evaluate(() => window.__copied) === "alex@example.test",
      "027 coach: Copy emails copies the emails of people on the list",
    );
  }
  await done(t);
  t = await page(browser, base, coachOnly(), "#coach/members");
  await t.p.getByRole("heading", { name: "Attendance", exact: true }).first()
    .waitFor();
  ok(
    !(await t.p.getByRole("navigation", { name: "Club tools" }).count()) &&
      !t.calls.some((c) => c.name === "coach_members"),
    "an attendance-only coach opening the Members URL gets attendance without requesting the directory",
  );
  await done(t);

  t = await page(browser, base, coachOnly(), "#coach/reports");
  await t.p.getByRole("heading", { name: "By time slot" }).waitFor();
  ok(
    !await t.p.getByRole("group", { name: "Report" }).count() &&
      t.calls.filter((c) => c.type === "rpc" && c.name.startsWith("coach_"))
          .map((c) => c.name).sort().join() ===
        "coach_attendance_sessions,coach_attendance_slots,coach_attendance_weeks,coach_checkin_radar",
    "an attendance-only coach opening Reports requests attendance without admin report data",
  );
  await done(t);
}
module.exports = { testCoachPractices };
