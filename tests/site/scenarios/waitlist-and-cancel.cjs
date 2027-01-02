// Full lists, promotion, coming back from Stripe, the membership panel, and canceling.
// Called by smoke.cjs.
const fs = require("fs");
const { becomes, done, ok, page, see } = require("../harness.cjs");
const { fixtures, HOUR, pacificIso, signup } = require("../fixtures.cjs");
const { testCalendarLink } = require("../calendar-link.cjs");

async function testWaitlistAndCancel({ browser, base }) {
  await testCalendarLink({ browser, base, page, fixtures, signup, ok, done });
  let t;
  // 5. Full list: joining the waitlist; database errors are shown as written.
  t = await page(
    browser,
    base,
    fixtures({
      claims: {
        field: signup("s-w", null, {
          status: "waitlist",
          hold_expires_at: null,
          amount_cents: 0,
        }),
        goalie: {
          error: "Accept the code of conduct on your Account page first.",
        },
      },
    }),
    "#practice-p-open",
  );
  await t.p.locator("#p-p-open").getByRole("button", {
    name: "Sign up for a field spot",
  }).click();
  await t.p.getByText(/You're on the field waitlist/).waitFor();
  ok(
    await becomes(async () =>
      await t.p.locator("#p-p-open").getByText(
        "You are #1 on the field waitlist",
      ).isVisible()
    ),
    "waitlist place shown on the card",
  );
  ok(
    await becomes(async () =>
      /your membership, Complimentary or a credit covers it/.test(
        await t.p.locator("#p-p-open").innerText(),
      )
    ),
    "the waitlist rules name Complimentary",
  );
  await see(t.p, "p-member");
  await t.p.locator("#p-p-member").getByRole("button", {
    name: "Sign up for a goalie spot",
  }).click();
  await t.p.locator(".fault").getByText(
    "Accept the code of conduct on your Account page first.",
  ).waitFor();
  ok(true, "database error messages are shown to the player as written");
  // F27: the error is on that practice's card, survives a redraw, and goes when dismissed.
  const refused = t.p.locator("#p-p-member .fault");
  ok(
    await refused.count() === 1 && await t.p.locator(".fault").count() === 1,
    "a refused booking says so on its card",
  );
  const callsBefore = await t.p.evaluate(() => window.__CALLS.length);
  await t.p.evaluate(() => dispatchEvent(new Event("online")));
  await t.p.waitForFunction((n) => window.__CALLS.length > n, callsBefore);
  await t.p.waitForTimeout(400);
  ok(await refused.isVisible(), "an error on a card is still there after the page loads again");
  await refused.getByRole("button", { name: "Dismiss" }).click();
  ok(await t.p.locator(".fault").count() === 0, "an error on a card can be dismissed");
  await done(t);

  // F27: sign-in errors sit under the field, and the next try clears them.
  t = await page(browser, base, fixtures({ session: null }));
  const signIn = t.p.getByRole("button", { name: "Sign in", exact: true });
  const describedBy = (label) =>
    t.p.getByLabel(label, { exact: true }).evaluate((el) => {
      const text = document.getElementById(el.getAttribute("aria-describedby"));
      return el.getAttribute("aria-invalid") === "true" && text?.classList.contains("fault") ? text.innerText : "";
    });
  await signIn.click();
  await t.p.locator(".fault").waitFor();
  await t.p.waitForTimeout(400);
  ok(/Enter your email/.test(await describedBy("Email")), "sign-in: a missing email is said under Email, and stays");
  await t.p.getByLabel("Email", { exact: true }).fill("pat@example.test");
  await signIn.click();
  await t.p.waitForTimeout(400);
  ok(
    /Enter your password/.test(await describedBy("Password")) && await describedBy("Email") === "" &&
      await t.p.locator(".fault").count() === 1,
    "sign-in: the next try moves the error to the field that is still missing",
  );
  // In a dialog: under the field, tied to it, and the cursor goes there.
  await t.p.getByRole("button", { name: "Get help" }).click();
  await t.p.getByRole("button", { name: "Send", exact: true }).click();
  const box = t.p.locator("#modal textarea");
  ok(
    await box.getAttribute("aria-invalid") === "true" &&
      await box.evaluate((el) =>
        document.activeElement === el &&
        document.getElementById(el.getAttribute("aria-describedby")).matches('.fault[role="alert"]') &&
        el.closest("label").nextElementSibling.matches(".fault")
      ),
    "an error in a dialog is under its field, announced, and tied to it",
  );
  await t.p.getByRole("button", { name: "Cancel", exact: true }).click();
  await done(t);

  // 6. Waitlist promotion: "A spot opened, pay to claim it" banner with Pay.
  const promoted = () =>
    fixtures({
      tables: {
        signups: [
          signup("s-promo", "p-open", {
            promoted_at: new Date().toISOString(),
            hold_expires_at: new Date(Date.now() + 2 * HOUR).toISOString(),
          }),
        ],
      },
    });
  t = await page(
    browser,
    base,
    promoted(),
  );
  await t.p.getByText("A spot opened, pay to claim it.").waitFor();
  await see(t.p, "p-open");
  ok(
    await t.p.locator("#p-p-open").getByText("A spot opened for you")
      .isVisible(),
    "card also shows the opened spot",
  );
  // The waitlist win reads as good news, with how long they have (F45).
  const offer = t.p.locator("#p-p-open .pay");
  ok(
    /It's your turn!.*Your field spot is held until .+\. Pay before then to keep it\./.test(
      await offer.textContent(),
    ) &&
      await offer.locator(".wave").count() === 1,
    "an opened spot says it's their turn, and until when it's held",
  );
  await done(t);
  t = await page(browser, base, promoted());
  await t.p.locator(".need").getByRole("button", { name: "Pay $15" })
    .click();
  await t.p.waitForURL(/checkout\.stripe\.test\/pay\/s-promo/);
  ok(true, "Pay on the banner opens Checkout for the promoted signup");
  await done(t);

  // 7. Back from Stripe: "Confirming payment…" until the webhook has confirmed it.
  t = await page(
    browser,
    base,
    fixtures({
      tables: {
        signups: [
          signup("s-pay", "p-open", { stripe_session_id: "cs-delayed" }),
        ],
      },
      holdRpc: "checkout_status",
      flip: {
        table: "signups",
        id: "s-pay",
        checkout: "cs-delayed",
        afterReads: 2,
        set: {
          status: "confirmed",
          paid_via: "stripe",
          stripe_payment_intent: "pi_1",
          hold_expires_at: null,
        },
      },
    }),
    "#practice-p-open",
    "?paid=cs-delayed",
  );
  await t.p.getByText("Confirming payment…").waitFor();
  await t.p.locator("#p-p-open").getByText(
    "Waiting for Stripe to confirm this spot’s payment.",
  ).waitFor();
  ok(
    !(await t.p.getByRole("button", { name: "Pay $15", exact: true })
      .count()),
    "the payment banner and practice card offer no second Pay action while Stripe confirmation is delayed",
  );
  await t.p.evaluate(() => {
    window.__FIXTURES.holdRpc = null;
    window.__releaseRpc("checkout_status");
  });
  await t.p.getByText("You're in! See you at the pool.").waitFor({
    timeout: 15000,
  });
  ok(
    !t.p.url().includes("paid="),
    "removes ?paid from the address after confirming",
  );
  ok(
    await t.p.locator("#p-p-open .just-in").getByRole("heading", { name: "You're in!" }).waitFor().then(() => true),
    'back from Stripe, the practice says "You\'re in!"',
  );
  await done(t);
  // Somewhere else by the time the payment confirms: what they're writing stays, and the message still says so.
  const away = fixtures({
    tables: {
      signups: [
        signup("s-pay", "p-open", { stripe_session_id: "cs-delayed" }),
      ],
    },
    holdRpc: "checkout_status",
    flip: {
      table: "signups",
      id: "s-pay",
      checkout: "cs-delayed",
      afterReads: 2,
      set: {
        status: "confirmed",
        paid_via: "stripe",
        stripe_payment_intent: "pi_1",
        hold_expires_at: null,
      },
    },
  });
  away.tables.settings = away.tables.settings.map((row) => ({ ...row, features: { member_feedback: true } }));
  t = await page(
    browser,
    base,
    away,
    "#practice-p-open",
    "?paid=cs-delayed",
  );
  await t.p.getByText("Confirming payment…").waitFor();
  await t.p.evaluate(() => location.hash = "#feedback");
  const writing = t.p.locator("#app textarea").first();
  await writing.fill("The showers are cold");
  await t.p.evaluate(() => {
    window.__FIXTURES.holdRpc = null;
    window.__releaseRpc("checkout_status");
  });
  await t.p.getByText("You're in! See you at the pool.").waitFor({ timeout: 15000 });
  ok(
    await t.p.evaluate(() => location.hash) === "#feedback" &&
      await writing.inputValue() === "The showers are cold",
    "a payment that confirms while they write a message leaves them there, with what they wrote",
  );
  await done(t);

  for (
    const [status, message] of [
      [
        "failed",
        "Your membership payment didn't go through. Try again from your Account page.",
      ],
      [
        "refunded",
        "We refunded your membership payment. Your Account page has the details.",
      ],
    ]
  ) {
    t = await page(
      browser,
      base,
      fixtures({
        checkoutStatuses: { [`membership:cs-${status}`]: { status } },
      }),
      "",
      `?member=cs-${status}`,
    );
    await t.p.getByText(message).waitFor();
    ok(
      !t.p.url().includes("member="),
      `terminal membership Checkout status (${status}) is reported instead of left pending`,
    );
    await done(t);
  }

  const activeMembership = {
    ...fixtures().membership,
    active: true,
    plan: "Monthly",
    status: "active",
  };
  t = await page(
    browser,
    base,
    fixtures({
      membership: activeMembership,
      checkoutStatuses: {
        "membership:cs_test_refund_failed": { status: "refund_failed" },
      },
    }),
    "#account",
    "?member=cs_test_refund_failed",
  );
  await t.p.getByText(
    "We took your payment but the refund didn't go through. Email secretary@tsunamipolo.org before you pay again.",
  )
    .waitFor();
  ok(
    !t.p.url().includes("member=") &&
      !(await t.p.getByText("Your membership is on. Welcome! Go sign up for a practice.").count()),
    "the returned membership checkout's refund failure takes precedence over an older active membership",
  );
  await done(t);
  for (const marker of ["member=1", "pack=paid"]) {
    t = await page(
      browser,
      base,
      fixtures({ membership: activeMembership }),
      "#account",
      "?" + marker,
    );
    await t.p.getByText(
      "That link is too old to confirm a payment. Your Account page shows what you've paid.",
    )
      .waitFor();
    ok(
      !t.p.url().includes(marker) &&
        !t.calls.some((c) => c.name === "checkout_status"),
      "the legacy " + marker +
        " return is cleared without confirming an unrelated purchase",
    );
    await done(t);
  }
  const confirmingDebt = {
    signup_id: "old-owed",
    stripe_session_id: "cs_test_owed_delay",
    amount: 1500,
    label: "an earlier practice",
  };
  t = await page(
    browser,
    base,
    fixtures({
      owed: [confirmingDebt],
      holdRpc: "checkout_status",
      checkoutStatuses: {
        "practice:cs_test_owed_delay": { status: "confirmed", owed: true },
      },
      tables: { signups: [signup("s-held-with-debt", "p-open")] },
    }),
    "",
    "?paid=cs_test_owed_delay",
  );
  await t.p.getByText("Confirming payment…").waitFor();
  ok(
    !(await t.p.getByRole("button", { name: "Pay $15", exact: true })
      .count()),
    "an owed Checkout outside the current practice list hides the Pay action while confirming",
  );
  await t.p.evaluate(() => {
    window.__FIXTURES.holdRpc = null;
    window.__releaseRpc("checkout_status");
  });
  await t.p.getByText("Got it, thank you! That one's paid.").waitFor();
  await done(t);

  // 8. Membership panel: plans for sale, then an active membership with its allowance.
  t = await page(browser, base, fixtures(), "#account");
  await t.p.locator("#membership").getByText("Quarterly").waitFor();
  const panel = await t.p.locator("#membership").innerText();
  ok(
    /Monthly[\s\S]*\$60[\s\S]*Quarterly[\s\S]*\$165[\s\S]*Annual[\s\S]*\$600/i
      .test(panel),
    "annual, quarterly and monthly plans listed with prices",
  );
  ok(
    /8 practices a month/.test(panel) &&
      /Annual[\s\S]*one payment · 365 days/i.test(panel),
    "panel says 8 practices a month; the annual plan is one payment" +
      (process.env.DEBUG ? JSON.stringify(panel) : ""),
  );
  ok(!/Complimentary/.test(panel), "the Complimentary plan is not for sale");
  await t.p.locator("#membership").getByRole("button", { name: "Join" }).nth(
    1,
  ).click();
  await t.p.waitForURL(/checkout\.stripe\.test\/pay\/plan-q/);
  ok(true, "Join opens membership Checkout for that plan");
  await done(t);
  t = await page(
    browser,
    base,
    fixtures({
      membership: {
        active: true,
        allowance: 8,
        used: 3,
        plan: "Quarterly",
        billing: "subscription",
        source: "stripe",
        stripe: true,
        status: "active",
        renews: "2027-03-01T00:00:00Z",
        ends: false,
        credits: [],
      },
    }),
    "#account",
  );
  await t.p.getByText("3 of 8 practices used this month").waitFor();
  ok(
    await t.p.getByRole("button", { name: "Manage billing" }).isVisible(),
    "active member sees allowance and Manage billing",
  );
  ok(
    !(await t.p.locator("#membership").getByRole("button", { name: "Renew" })
      .count()),
    "a self-renewing membership offers no Renew",
  );
  ok(
    !(await t.p.getByLabel("Phone", { exact: true }).count()) &&
      /USA Water Polo/.test(await t.p.locator("#details").innerText()),
    "confirmed details show as a short summary, not the whole form",
  );
  await t.p.locator("#details").getByRole("button", {
    name: "Edit my details",
  }).click();
  await t.p.getByLabel("Phone", { exact: true }).fill("415-555-0100");
  await t.p.locator("#details").getByRole("button", { name: "3. USAWP & health" }).click();
  await t.p.getByRole("button", { name: "Save and confirm" }).click();
  await t.p.getByText("Thanks, you're all set. Go pick a practice.").waitFor();
  await t.p.locator("#details").getByRole("button", {
    name: "Edit my details",
  }).waitFor();
  ok(true, "after saving, the details go back to the summary");
  ok(
    t.calls.some((c) => c.type === "rpc" && c.name === "confirm_my_profile") &&
      (await t.p.evaluate(() => window.__FIXTURES.saved.phone)) ===
        "415-555-0100",
    "details save through confirm_my_profile",
  );
  await done(t);

  // 9. Cancel a paid spot in time: the Edge Function refunds; the page says so.
  t = await page(
    browser,
    base,
    fixtures({
      tables: {
        signups: [
          signup("s-paid", "p-open", {
            status: "confirmed",
            paid_via: "stripe",
            stripe_payment_intent: "pi_9",
            hold_expires_at: null,
          }),
        ],
      },
    }),
    "#practice-p-open",
  );
  // Add to calendar: an .ics file for Apple and Outlook, and a Google Calendar link, both in UTC.
  const icsDl = t.p.waitForEvent("download");
  await t.p.locator("#p-p-open").getByRole("button", {
    name: "Apple or Outlook",
  }).click();
  const icsFile = await icsDl;
  const ics = fs.readFileSync(await icsFile.path(), "utf8");
  const startUtc = new Date(pacificIso(2, 18, 45)).toISOString().replace(
    /[-:]/g,
    "",
  ).replace(/\.\d{3}/, "");
  const lines = ics.split("\r\n");
  ok(
    ics.startsWith("BEGIN:VCALENDAR\r\nVERSION:2.0\r\n") &&
      ics.endsWith("END:VCALENDAR\r\n") && lines.every((l) => Buffer.byteLength(l) <= 75) &&
      ics.includes("DTSTART:" + startUtc) &&
      ics.includes("UID:s-paid@127.0.0.1") &&
      ics.replace(/\r\n /g, "").includes(
        "LOCATION:Martin Luther King Jr. Pool\\, 5701 3rd St\\, San Francisco\\, CA 94124",
      ) &&
      ics.replace(/\r\n /g, "").includes(
        "SUMMARY:SF Tsunami practice · Martin Luther King Jr. Pool",
      ) &&
      ics.replace(/\r\n /g, "").includes(
        "You're signed up as a field player. To cancel or switch\\, open http://127.0.0.1",
      ) &&
      /\.ics$/.test(icsFile.suggestedFilename()),
    "Add to calendar downloads a valid .ics event (UTC times, escaped text, folded lines) for the spot",
  );
  const gcal = new URL(
    await t.p.locator("#p-p-open").getByRole("link", { name: "Google" })
      .getAttribute("href"),
  );
  ok(
    gcal.host === "calendar.google.com" &&
      gcal.searchParams.get("dates").startsWith(startUtc + "/") &&
      gcal.searchParams.get("location").startsWith(
        "Martin Luther King Jr. Pool, 5701 3rd St",
      ),
    "...and a Google Calendar link for the same event",
  );
  // Neutral calendar title: saved per device on Account, hides team name, description, links, and filename.
  await t.p.evaluate(() => {
    location.hash = "#account";
  });
  await t.p.locator("#calendar-prefs").waitFor();
  const calHelp = await t.p.locator("#cal-neutral-help").innerText();
  ok(
    /this device/i.test(calHelp) && /from now on/i.test(calHelp),
    "Account calendar setting explains it applies to this device and practices added from now on",
  );
  await t.p.locator("#cal_neutral").check();
  await t.p.getByText('Calendar entries on this device will use "Pool".').waitFor();
  await t.p.evaluate(() => {
    location.hash = "#practices";
  });
  await see(t.p, "p-open");
  const neutralIcsDl = t.p.waitForEvent("download");
  await t.p.locator("#p-p-open").getByRole("button", {
    name: "Apple or Outlook",
  }).click();
  const neutralIcsFile = await neutralIcsDl;
  const neutralIcs = fs.readFileSync(await neutralIcsFile.path(), "utf8");
  const unfoldedNeutralIcs = neutralIcs.replace(/\r\n /g, "");
  ok(
    neutralIcs.startsWith("BEGIN:VCALENDAR\r\nVERSION:2.0\r\n") &&
      neutralIcs.endsWith("END:VCALENDAR\r\n") &&
      neutralIcs.split("\r\n").every((l) => Buffer.byteLength(l) <= 75) &&
      unfoldedNeutralIcs.includes("SUMMARY:Pool\r\n") &&
      unfoldedNeutralIcs.includes(
        "LOCATION:Martin Luther King Jr. Pool\\, 5701 3rd St\\, San Francisco\\, CA 94124",
      ) &&
      !/tsunami/i.test(unfoldedNeutralIcs) &&
      !unfoldedNeutralIcs.includes("127.0.0.1") &&
      !unfoldedNeutralIcs.includes("DESCRIPTION:") &&
      !unfoldedNeutralIcs.includes("URL:") &&
      /^pool-\d{4}-\d{2}-\d{2}\.ics$/.test(neutralIcsFile.suggestedFilename()),
    'neutral calendar .ics uses "Pool", keeps the pool address, and omits team name, description, links, and filename',
  );
  const neutralGcal = new URL(
    await t.p.locator("#p-p-open").getByRole("link", { name: "Google" })
      .getAttribute("href"),
  );
  ok(
    neutralGcal.host === "calendar.google.com" &&
      neutralGcal.searchParams.get("text") === "Pool" &&
      neutralGcal.searchParams.get("dates").startsWith(startUtc + "/") &&
      neutralGcal.searchParams.get("location").startsWith(
        "Martin Luther King Jr. Pool, 5701 3rd St",
      ) &&
      !neutralGcal.searchParams.has("details") &&
      !/tsunami/i.test(neutralGcal.href) &&
      !neutralGcal.href.includes("127.0.0.1"),
    'neutral Google Calendar link uses "Pool", keeps the pool address, and omits team name and links',
  );
  // If localStorage is unavailable, fall back to the default without showing an error on load,
  // and explain briefly if the player tries to toggle it.
  await t.p.evaluate(() => {
    Object.defineProperty(window, "localStorage", {
      configurable: true,
      get() {
        throw new Error("storage blocked");
      },
    });
  });
  await t.p.evaluate(() => {
    location.hash = "#account";
  });
  await t.p.locator("#calendar-prefs").waitFor();
  ok(
    !(await t.p.locator("#cal_neutral").isChecked()) &&
      !(await t.p.locator(".fault").count()),
    "when localStorage is unavailable, the calendar setting falls back to the default with no error",
  );
  await t.p.locator("#cal_neutral").click();
  await t.p.getByText(
    "This browser won't save this setting, so calendar entries will use the default.",
  ).waitFor();
  ok(
    !(await t.p.locator("#cal_neutral").isChecked()),
    "if the setting cannot be saved, the checkbox stays unchecked and explains why",
  );
  await t.p.evaluate(() => {
    location.hash = "#practices";
  });
  await see(t.p, "p-open");
  const fallbackGcal = new URL(
    await t.p.locator("#p-p-open").getByRole("link", { name: "Google" })
      .getAttribute("href"),
  );
  ok(
    fallbackGcal.searchParams.get("text") ===
      "SF Tsunami practice · Martin Luther King Jr. Pool",
    "when localStorage is unavailable, calendar links use the default title",
  );
  const before = t.calls.filter((c) => c.type === "table" && c.table === "practices").length;
  await t.p.evaluate(() => {
    Object.defineProperty(document, "visibilityState", {
      value: "visible",
      configurable: true,
    });
    document.dispatchEvent(new Event("visibilitychange"));
  });
  await t.p.waitForTimeout(300);
  ok(
    t.calls.filter((c) => c.type === "table" && c.table === "practices")
      .length > before,
    "coming back to the page (e.g. from Stripe in the home-screen app) reloads it straight away",
  );
  await t.p.locator("#p-p-open").getByRole("button", { name: "Cancel spot" })
    .click();
  ok(
    await becomes(async () => await t.p.getByText("Your $15 is refunded to your card.").isVisible()),
    "cancel dialog explains the refund before cancelling",
  );
  await t.p.getByRole("dialog").getByRole("button", { name: "Cancel spot" })
    .click();
  await t.p.getByText("Spot canceled. Your refund is on its way.").waitFor();
  ok(
    t.calls.some((c) =>
      c.type === "function" && c.name === "cancel-signup" &&
      c.body.signup_id === "s-paid"
    ),
    "cancel goes through the cancel-signup Edge Function",
  );
  await done(t);

  t = await page(
    browser,
    base,
    fixtures({
      cancellationQuoteError: "offline",
      tables: {
        signups: [
          signup("s-quote-error", "p-open", {
            status: "confirmed",
            paid_via: "stripe",
            hold_expires_at: null,
          }),
        ],
      },
    }),
    "#practice-p-open",
  );
  await t.p.locator("#p-p-open").getByRole("button", { name: "Cancel spot" })
    .click();
  const unquoted = t.p.getByRole("dialog");
  await unquoted.getByText(/Couldn't work out your refund/).waitFor();
  ok(
    !t.calls.some((c) => c.type === "function" && c.name === "cancel-signup"),
    "a failed quote offers cancellation without promising a refund or cancelling before confirmation",
  );
  await unquoted.getByRole("button", { name: "Cancel spot" }).click();
  await t.p.getByText("Spot canceled. Your refund is on its way.").waitFor();
  ok(
    t.calls.some((c) =>
      c.type === "function" && c.name === "cancel-signup" &&
      c.body.signup_id === "s-quote-error" && !Object.hasOwn(c.body, "quote")
    ),
    "an explicitly confirmed unquoted cancellation delegates the refund calculation to the server",
  );
  await done(t);

  // An answer lost on the way back (the cancel may have gone through): say so plainly, and reload the page.
  t = await page(
    browser,
    base,
    fixtures({
      tables: {
        signups: [
          signup("s-lost", "p-open", {
            status: "confirmed",
            paid_via: "stripe",
            hold_expires_at: null,
          }),
        ],
      },
      functions: { "cancel-signup": { lost: true } },
    }),
    "#practice-p-open",
  );
  await t.p.locator("#p-p-open").getByRole("button", { name: "Cancel spot" })
    .click();
  const lostSignups = t.calls.filter((c) => c.type === "table" && c.table === "signups").length;
  await t.p.getByRole("dialog").getByRole("button", { name: "Cancel spot" })
    .click();
  await t.p.getByText(
    "We couldn't confirm that went through. The page has been refreshed, so check it before trying again.",
  ).waitFor();
  ok(
    await becomes(async () =>
      !(await t.p.getByText("Something went wrong. Try again.").count()) &&
      t.calls.filter((c) => c.type === "table" && c.table === "signups")
          .length > lostSignups
    ),
    "a lost answer from a function says it may have gone through (not 'try again') and reloads the page",
  );
  ok(
    await t.p.getByRole("button", { name: "Get help" }).count() === 1,
    "a lost answer from a function still offers help",
  );
  await done(t);

  t = await page(
    browser,
    base,
    fixtures({
      rpcErrors: {
        my_owed: "offline",
        my_prices: "offline",
        practice_card_summaries: "offline",
      },
    }),
    "#practice-p-open",
  );
  await t.p.getByText(
    "Couldn't load outstanding payments, prices, availability.",
  ).waitFor();
  const unavailableCard = t.p.locator("#p-p-open");
  ok(
    !await unavailableCard.getByRole("button", {
      name: /Reserve|Join the .* waitlist/,
    }).count() &&
      await unavailableCard.getByText("Count unavailable").isVisible(),
    "a partial booking load never presents roster fallbacks as availability or gives an unpriced booking action",
  );
  await t.p.evaluate(() => {
    window.__FIXTURES.rpcErrors = {};
    window.__FIXTURES.readErrors = {};
  });
  await t.p.getByRole("button", { name: "Reload details" }).click();
  await unavailableCard.getByRole("button", { name: "Sign up for a field spot" })
    .waitFor();
  ok(
    !await t.p.getByText(
      "Couldn't load outstanding payments, prices, availability.",
    ).count(),
    "a successful retry restores availability, prices and booking actions",
  );
  await done(t);
}
module.exports = { testWaitlistAndCancel };
