// Club tools, Payments: refunds, packs, long lists and failed membership renewals.
// Called by smoke.cjs.
const { done, ok, openCoach, page, shows } = require("../harness.cjs");
const { fixtures, OTHER, PACK_QUOTE, practice } = require("../fixtures.cjs");
const { coachFixtures } = require("../staff-fixtures.cjs");

async function testPayments({ browser, base }) {
  let t;
  // 17. Payments: status filter, search, and a partial refund through refund-payment.
  const pay = (id, no, extra) => ({
    id,
    receipt_no: no,
    created_at: new Date(Date.now() - no * 1000).toISOString(),
    kind: "signup",
    description: "Practice",
    amount_cents: 1500,
    stripe_id: "pi_" + no,
    receipt_url: "https://pay.stripe.test/r/" + no,
    user_id: OTHER,
    name: "Alex Park",
    email: "alex@example.test",
    practice_id: "p-open",
    practice_starts_at: practice("p-open", 2).starts_at,
    practice_title: "Martin Luther King Jr. Pool",
    refunded_cents: 0,
    status: "paid",
    ...extra,
  });
  const payments = [
    pay("pay1", 1001, { practice_starts_at: "2026-12-10T06:30:00Z" }),
    pay("pay2", 1002, {
      refunded_cents: 750,
      credit_refunded_cents: 250,
      status: "partly_refunded",
    }),
    pay("pay3", 1003, {
      kind: "membership",
      description: "Monthly membership",
      amount_cents: 6000,
      practice_id: null,
      practice_starts_at: null,
      practice_title: null,
      name: "Blair Chen",
      email: "blair@example.test",
    }),
  ];
  t = await page(
    browser,
    base,
    coachFixtures({
      tables: { payment_list: payments },
      functions: {
        "refund-payment": { refund: "re_1", amount: 750, remaining: 750 },
      },
    }),
    "#coach/practices",
  );
  await t.p.getByRole("heading", { name: "Practices and events" }).waitFor();
  ok(
    !t.calls.some((c) =>
      c.table === "payment_list" || c.name === "coach_failed_payments" ||
      c.name === "coach_owed"
    ),
    "Coach Practices defers all Payments reads",
  );
  await openCoach(t.p, "Payments");
  await t.p.locator("#paylist").getByText("#1001 · Alex Park · $15")
    .waitFor();
  const paymentReads = t.calls.filter((c) => c.table === "payment_list").length;
  ok(
    paymentReads === 1 &&
      t.calls.some((c) => c.name === "coach_failed_payments") &&
      t.calls.some((c) => c.name === "coach_owed"),
    "opening Payments loads the directory, failed renewals, and outstanding charges",
  );
  ok(
    /Collected\s*\$90[\s\S]*Refunded\s*\$7\.50[\s\S]*Net\s*\$82\.50/.test(
      await t.p.locator("#paylist .totals").innerText(),
    ),
    "totals add up collected, refunded and net",
  );
  await t.p.getByRole("button", { name: "Partially refunded" }).click();
  ok(
    (await t.p.locator("#paylist .li").count()) === 1 &&
      (await t.p.locator("#paylist .chip").getByText("Refunded $10")
        .isVisible()),
    "status filter shows partly refunded payments (card and credit refunds together)",
  );
  await t.p.getByRole("button", { name: "All", exact: true }).click();
  await t.p.locator("#pay_search").fill("#1003");
  ok(
    (await t.p.locator("#paylist .li").count()) === 1 &&
      (await t.p.locator("#paylist").getByText(/Membership/).isVisible()),
    "search by receipt number",
  );
  ok(
    await t.p.locator("#pay_search").evaluate((el) => el === document.activeElement) &&
      t.calls.filter((c) => c.table === "payment_list").length ===
        paymentReads,
    "payment search keeps focus and uses the loaded list",
  );
  await t.p.locator("#pay_search").fill("");
  await t.p.locator("#pay_date").fill("2026-12-09");
  ok(
    await t.p.locator("#paylist .li").count() === 1 &&
      await t.p.locator("#paylist").getByText("#1001 · Alex Park · $15")
        .isVisible(),
    "the practice date filter uses Pacific time",
  );
  await t.p.locator("#pay_date").fill("");
  await t.p.locator("#paylist .li").filter({ hasText: "#1001" }).getByRole(
    "button",
    { name: "Refund" },
  ).click();
  await t.p.locator("#r_amount").fill("15.01");
  await t.p.getByRole("dialog").getByRole("button", {
    name: "Refund",
    exact: true,
  }).click();
  await t.p.getByText("Enter an amount up to $15.").waitFor();
  ok(
    !t.calls.some((c) => c.type === "function" && c.name === "refund-payment"),
    "the refund dialog rejects amounts above the remaining balance before making a request",
  );
  await t.p.locator("#r_amount").fill("7.50");
  await t.p.getByRole("dialog").getByRole("button", {
    name: "Refund",
    exact: true,
  }).click();
  await t.p.getByText("Refunded $7.50. Stripe emails the receipt.").waitFor();
  const rc = t.calls.find((c) => c.type === "function" && c.name === "refund-payment");
  ok(
    rc && rc.body.payment_id === "pay1" && rc.body.amount_cents === 750 &&
      /^[0-9a-f-]{36}$/.test(rc.body.request_id),
    "Refund calls refund-payment with the amount and a request id",
  );
  ok(
    !(await t.p.locator("#failed-payments").count()),
    "no failed-payments list when nothing failed",
  );
  await t.p.locator("#paylist .li").filter({ hasText: "#1002" }).getByRole(
    "button",
    { name: "Refund" },
  ).click();
  ok(
    (await t.p.locator("#r_amount").inputValue()) === "5",
    "029: what is left to refund counts card refunds and refunds as credit",
  );
  await t.p.locator("#r_note").fill("Pool closed early");
  await t.p.getByRole("dialog").getByRole("button", {
    name: "Refund as credit",
  }).click();
  await t.p.getByText("Refunded $5 as account credit.").waitFor();
  ok(
    (await t.p.evaluate(() => window.__FIXTURES.log)).some(([k, a]) =>
      k === "refund_as_credit" && a.p_payment === "pay2" &&
      a.p_cents === 500 && a.p_note === "Pool closed early"
    ),
    "029: Refund as credit calls coach_refund_as_credit, with nothing sent to Stripe",
  );
  await done(t);

  // No answer to a card refund: it may have gone through, so the window can't stay open to send another amount.
  t = await page(
    browser,
    base,
    coachFixtures({ tables: { payment_list: payments }, functions: { "refund-payment": { lost: true } } }),
    "#coach/practices",
  );
  await openCoach(t.p, "Payments");
  await t.p.locator("#paylist .li").filter({ hasText: "#1001" }).getByRole("button", { name: "Refund" }).click();
  await t.p.locator("#r_amount").fill("7.50");
  await t.p.getByRole("dialog").getByRole("button", { name: "Refund", exact: true }).click();
  await t.p.getByText("We couldn't confirm that went through.").waitFor();
  ok(
    !(await t.p.getByRole("dialog").count()),
    "a card refund with no answer closes its window and says to check first",
  );
  await done(t);

  // 17c. 031: a pack payment is refunded pro-rata: the unused sessions' share, and those sessions come off.
  {
    const packPay = pay("pay-pack", 1010, {
      kind: "pack",
      description: "Bootcamp 4-pack: Spring 2027",
      amount_cents: 6500,
      practice_id: null,
      practice_starts_at: null,
      practice_title: null,
    });
    t = await page(
      browser,
      base,
      coachFixtures({
        tables: { payment_list: [packPay] },
        packQuote: PACK_QUOTE,
        functions: {
          "refund-payment": {
            ok: true,
            already: false,
            card_cents: 4875,
            credit_cents: 0,
            sessions: 3,
          },
        },
      }),
      "#coach/payments",
    );
    await t.p.locator("#paylist .li").filter({ hasText: "#1010" }).getByRole(
      "button",
      { name: "Refund" },
    ).click();
    await t.p.getByRole("dialog").getByText(/3 of 4 sessions unused/)
      .waitFor();
    const dlg = await t.p.getByRole("dialog").innerText();
    ok(
      /Alex Park has 3 of 4 sessions unused/.test(dlg) &&
        /\$48\.75 back to their card/.test(dlg) &&
        !(await t.p.locator("#r_amount").count()),
      "031: a pack's refund is worked out for the admin (3 of 4 unused: $48.75), with no amount to type",
    );
    ok(
      t.calls.some((c) =>
        c.type === "rpc" && c.name === "coach_pack_refund_quote" &&
        c.values.p_payment === "pay-pack"
      ),
      "031: the payment finds its pack",
    );
    await t.p.getByRole("dialog").getByRole("button", {
      name: "Refund",
      exact: true,
    }).click();
    await t.p.getByText(
      "Refunded $48.75 to their card. 3 unused sessions taken back.",
    ).waitFor();
    const prc = t.calls.find((c) => c.type === "function" && c.name === "refund-payment");
    ok(
      prc && prc.body.pack_purchase_id === PACK_QUOTE.purchase_id &&
        prc.body.amount_cents === undefined,
      "031: Refund asks refund-payment to refund the pack, not an amount",
    );
    await t.p.locator("#paylist .li").filter({ hasText: "#1010" }).getByRole(
      "button",
      { name: "Refund" },
    ).click();
    await t.p.getByRole("dialog").getByRole("button", {
      name: "Refund as credit",
    }).click();
    await t.p.getByText(
      "Refunded $48.75 as account credit. 3 unused sessions taken back.",
    ).waitFor();
    ok(
      (await t.p.evaluate(() => window.__FIXTURES.log)).some(([k, a]) =>
        k === "pack_refund_as_credit" && a.p_purchase === "pp-1"
      ),
      "031: Refund as credit calls coach_refund_pack_as_credit",
    );
    await done(t);
    t = await page(
      browser,
      base,
      coachFixtures({
        tables: { payment_list: [packPay] },
        packQuote: { ...PACK_QUOTE, pending: true },
        functions: {
          "refund-payment": {
            ok: true,
            card_cents: 4875,
            credit_cents: 0,
            sessions: 3,
          },
        },
      }),
      "#coach/payments",
    );
    await t.p.locator("#paylist .li").filter({ hasText: "#1010" }).getByRole(
      "button",
      { name: "Refund" },
    ).click();
    const pending = t.p.getByRole("dialog");
    await pending.getByText(/card refund is in progress/).waitFor();
    ok(
      !await pending.getByRole("button", { name: "Refund as credit" })
        .count(),
      "pack refund: a pending card refund cannot switch to account credit",
    );
    await pending.getByRole("button", { name: "Retry refund" }).click();
    await t.p.getByText(
      "Refunded $48.75 to their card. 3 unused sessions taken back.",
    ).waitFor();
    ok(
      t.calls.some((c) =>
        c.type === "function" && c.name === "refund-payment" &&
        c.body.pack_purchase_id === PACK_QUOTE.purchase_id
      ),
      "pack refund: retrying a pending one asks for the same purchase",
    );
    await done(t);
    t = await page(
      browser,
      base,
      coachFixtures({
        tables: { payment_list: [packPay] },
        packQuote: {
          ...PACK_QUOTE,
          unused: 0,
          card_cents: 0,
          problem: "Every session of this pack is used or booked, so there is nothing to refund.",
        },
      }),
      "#coach/payments",
    );
    await t.p.locator("#paylist .li").filter({ hasText: "#1010" }).getByRole(
      "button",
      { name: "Refund" },
    ).click();
    await t.p.getByRole("dialog").getByText(
      "Every session of this pack is used or booked, so there is nothing to refund.",
    ).waitFor();
    ok(
      !(await t.p.getByRole("dialog").getByRole("button", { name: /^Refund/ })
        .count()),
      "031: with nothing unused, the dialog says why and offers no refund",
    );
    await done(t);
    // Its card refund failed days later: the sessions are gone, so only the amount that came back can be refunded.
    t = await page(
      browser,
      base,
      coachFixtures({
        tables: { payment_list: [packPay] },
        packQuote: {
          ...PACK_QUOTE,
          unused: 0,
          card_cents: 0,
          problem: "This pack was already refunded.",
          failed_cents: 4875,
        },
        functions: {
          "refund-payment": { refund: "re_2", amount: 4875, remaining: 0 },
        },
      }),
      "#coach/payments",
    );
    await t.p.locator("#paylist .li").filter({ hasText: "#1010" }).getByRole(
      "button",
      { name: "Refund" },
    ).click();
    const failedPack = t.p.getByRole("dialog");
    await failedPack.getByText(/The card refund for this pack failed/)
      .waitFor({ timeout: 5000 }).catch(() => {});
    ok(
      await failedPack.getByText(
            /The card refund for this pack failed, so \$48\.75 is still owed\. The sessions are already off their account\./,
          ).count() === 1 &&
        await t.p.locator("#r_amount").inputValue().catch(() => "") ===
          "48.75",
      "a refunded pack whose card refund failed offers that amount again",
    );
    if (await t.p.locator("#r_amount").count()) {
      await t.p.locator("#r_amount").fill("65");
      await failedPack.getByRole("button", { name: "Refund", exact: true })
        .click();
      await t.p.getByText("Enter an amount up to $48.75.").waitFor();
      await t.p.locator("#r_amount").fill("48.75");
      await failedPack.getByRole("button", { name: "Refund", exact: true })
        .click();
      await t.p.getByText("Refunded $48.75. Stripe emails the receipt.")
        .waitFor();
      const again = t.calls.filter((c) => c.type === "function" && c.name === "refund-payment");
      ok(
        again.length === 1 && again[0].body.payment_id === "pay-pack" &&
          again[0].body.amount_cents === 4875 &&
          again[0].body.pack_purchase_id === undefined,
        "...and no more than that, as an amount of the payment",
      );
    } else ok(false, "...and no more than that, as an amount of the payment");
    await done(t);
  }

  // 17b. More than 1,000 payments: the project returns 1,000 rows per request, so the list is read in pages.
  const many = Array.from(
    { length: 1500 },
    (_, i) => pay("pm" + (i + 1), i + 1),
  );
  t = await page(
    browser,
    base,
    coachFixtures({ tables: { payment_list: many } }),
    "#coach/payments",
  );
  await t.p.locator("#paylist .totals").waitFor();
  ok(
    /Collected\s*\$22,500/.test(
      await t.p.locator("#paylist .totals").innerText(),
    ),
    "Payments totals count all 1,500 payments, not just the first 1,000",
  );
  await t.p.locator("#pay_search").fill("1499");
  ok(
    await t.p.locator("#paylist").getByText("#1499 · Alex Park · $15")
      .isVisible(),
    "the oldest payments can still be found and refunded",
  );
  await done(t);

  // 27. Failed membership renewals: coaches see each one and where Stripe is with it; players are told to fix it.
  const day = 864e5,
    iso = (d) => new Date(Date.now() + d * day).toISOString();
  const failedPayments = [
    {
      id: 1,
      user_id: OTHER,
      name: "Alex Park",
      email: "alex@example.test",
      plan: "Monthly",
      amount_cents: 6000,
      first_failed_at: iso(-2),
      last_failed_at: iso(-1),
      attempts: 2,
      next_attempt_at: iso(3),
      reason: "Your card was declined.",
      status: "retrying",
      resolved_at: null,
      covered_until: iso(-1),
    },
    {
      id: 2,
      user_id: OTHER,
      name: "Blair Chen",
      email: "blair@example.test",
      plan: "Quarterly",
      amount_cents: 16500,
      first_failed_at: iso(-20),
      last_failed_at: iso(-10),
      attempts: 4,
      next_attempt_at: null,
      reason: null,
      status: "gave_up",
      resolved_at: iso(-10),
      covered_until: null,
    },
    {
      id: 3,
      user_id: OTHER,
      name: "Casey Diaz",
      email: "casey@example.test",
      plan: "Monthly",
      amount_cents: 6000,
      first_failed_at: iso(-30),
      last_failed_at: iso(-30),
      attempts: 1,
      next_attempt_at: null,
      reason: null,
      status: "paid",
      resolved_at: iso(-28),
      covered_until: null,
    },
  ];
  t = await page(
    browser,
    base,
    coachFixtures({ failedPayments, tables: { payment_list: payments } }),
    "#coach/payments",
  );
  await t.p.locator("#failed-payments").getByText("Alex Park · Monthly · $60")
    .waitFor();
  const fp = await t.p.locator("#failed-payments").innerText();
  ok(
    /1 membership still being retried/.test(fp) &&
      /Failed .*2 attempts.*not covering practices.*Your card was declined/i
        .test(fp) &&
      /Retrying · next try/.test(fp),
    "a renewal Stripe is still retrying: attempts, reason, next try, and that it no longer covers practices",
  );
  ok(
    /Retries ended .* membership ended/.test(fp) &&
      /Casey Diaz[\s\S]*Paid /.test(fp),
    "given up and paid in the end are shown too",
  );
  ok(
    t.calls.some((c) => c.type === "rpc" && c.name === "coach_failed_payments"),
    "the list comes from coach_failed_payments",
  );
  await done(t);
  const pastDue = {
    active: true,
    allowance: 8,
    used: 1,
    plan: "Monthly",
    billing: "subscription",
    source: "stripe",
    stripe: true,
    status: "past_due",
    renews: iso(20),
    ends: false,
    covered_until: iso(0.5),
    credits: [],
  };
  t = await page(
    browser,
    base,
    fixtures({ membership: pastDue }),
    "#practices",
  );
  const warn = t.p.locator(".need.bad").filter({
    hasText: "Your membership payment didn't go through",
  });
  await warn.waitFor();
  ok(
    /covers practices until/.test(await warn.innerText()) &&
      await warn.getByRole("link", { name: "Fix it" }).isVisible(),
    "practices page: payment failed, covered until when, and where to fix it",
  );
  await done(t);
  t = await page(
    browser,
    base,
    fixtures({ membership: pastDue }),
    "#account",
  );
  ok(
    await shows(
      t.p.locator("#membership").getByText(/Your last payment didn't go through\. Stripe will try again/),
    ) && await shows(t.p.locator("#membership").getByRole("button", { name: "Manage billing" })),
    "Account page: still covered for now, with Manage billing to update the card",
  );
  await done(t);
  t = await page(
    browser,
    base,
    fixtures({
      membership: {
        ...pastDue,
        active: false,
        allowance: 0,
        covered_until: iso(-0.5),
      },
    }),
    "#account",
  );
  ok(
    await shows(t.p.locator("#membership").getByText(/isn't covering practices right now/)),
    "after the day of cover, the Account page says it is not covering practices",
  );
  await done(t);
  // An Annual bought by bank whose payment failed days later (my_membership.bank_failed): the player has left
  // Checkout long ago, so both pages say so until they buy again.
  const bankFailed = { plan: "Annual", at: iso(-1) };
  const carryOver = {
    active: true,
    allowance: 8,
    used: 0,
    plan: "Monthly",
    billing: "once",
    source: "teamup",
    stripe: false,
    status: "active",
    renews: iso(30),
    ends: true,
    credits: [],
    bank_failed: bankFailed,
  };
  t = await page(
    browser,
    base,
    fixtures({ membership: carryOver }),
    "#practices",
  );
  const bankWarn = t.p.locator(".need.bad").filter({
    hasText: "bank payment for your Annual membership didn't go through",
  });
  await bankWarn.waitFor();
  ok(
    /hasn't started/.test(await bankWarn.innerText()) &&
      await bankWarn.getByRole("link", { name: "Buy again" }).isVisible(),
    "practices page: the Annual bank payment failed, the membership hasn't started, and where to buy it again",
  );
  await done(t);
  t = await page(
    browser,
    base,
    fixtures({ membership: carryOver }),
    "#account",
  );
  ok(
    await shows(
      t.p.locator("#membership").getByText(
        /bank payment for your Annual membership didn't go through.*card or another bank account/,
      ),
    ),
    "Account page, still covered: the failed bank payment, and to buy again by card or another bank account",
  );
  await done(t);
  t = await page(
    browser,
    base,
    fixtures({
      membership: {
        active: false,
        allowance: 0,
        used: 0,
        credits: [],
        bank_failed: bankFailed,
      },
    }),
    "#account",
  );
  ok(
    await shows(t.p.locator("#membership").getByText(/bank payment for your Annual membership didn't go through/)),
    "Account page, no membership: the failed bank payment is shown too",
  );
  await done(t);
  t = await page(
    browser,
    base,
    fixtures({ membership: { ...carryOver, bank_failed: null } }),
    "#practices",
  );
  await t.p.locator("main").waitFor();
  ok(
    !(await t.p.getByText(/bank payment for your .* didn't go through/)
      .count()),
    "no failed bank payment: no notice",
  );
  await done(t);
}
module.exports = { testPayments };
