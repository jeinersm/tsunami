// The style guide, two-step sign-in for coaches, and a long history.
// Called by smoke.cjs.
const { done, ok, page } = require("../harness.cjs");
const { fixtures } = require("../fixtures.cjs");
const { coachFixtures } = require("../staff-fixtures.cjs");

async function testTwoStepSignIn({ browser, base }) {
  let t;
  // 34b. The style guide: every part in light and in dark, whichever the phone is set to, and nobody has to sign in.
  t = await page(browser, base, {}, "#styleguide");
  await t.p.locator(".guide-side").first().waitFor();
  const guide = await t.p.evaluate(() =>
    [...document.querySelectorAll(".guide-side")].map((el) =>
      getComputedStyle(el).backgroundColor
    )
  );
  ok(
    guide.join(" ") === "rgb(255, 250, 242) rgb(16, 24, 20)",
    "style guide: every part is shown in light and in dark",
  );
  await done(t);

  // 35. Two-step sign-in: a coach signed in with only a password sets up an authenticator app before coach tools
  // open.
  t = await page(browser, base, {
    ...coachFixtures(),
    aal: "aal1",
    factors: [],
  }, "#practices");
  ok(
    await t.p.getByText(
      /Coach tools are locked until you finish two-step sign-in/,
    ).isVisible(),
    "coach without two-step sign-in sees a locked banner",
  );
  ok(
    !t.calls.some((c) =>
      c.type === "table" && c.table === "profiles" && c.cols !== "*"
    ),
    "coach without two-step sign-in does not load other players' profiles",
  );
  await t.p.goto(base + "/#coach");
  await t.p.getByRole("heading", { name: "Set up two-step sign-in" })
    .waitFor();
  ok(
    !(await t.p.getByRole("navigation", { name: "Coach tools" }).isVisible()),
    "coach tools stay hidden until two-step sign-in",
  );
  await t.p.getByRole("button", { name: "Set it up" }).click();
  await t.p.getByAltText("QR code for your authenticator app").waitFor();
  await t.p.getByLabel("6-digit code").fill("000000");
  await t.p.getByRole("button", { name: "Turn on" }).click();
  await t.p.getByText(/That code didn't work/).waitFor();
  ok(true, "a wrong code is refused with a plain message");
  await t.p.getByLabel("6-digit code").fill("123 456");
  await t.p.getByRole("button", { name: "Turn on" }).click();
  await t.p.getByRole("navigation", { name: "Coach tools" }).waitFor();
  ok(
    t.calls.some((c) => c.type === "auth" && c.name === "mfa.enroll") &&
      t.calls.some((c) =>
        c.type === "auth" && c.name === "mfa.challengeAndVerify"
      ),
    "set-up enrolls an authenticator app and verifies its code, then coach tools open",
  );
  await done(t);

  // 36. Next sign-in: a coach who has set it up enters the code to open coach tools.
  t = await page(browser, base, {
    ...coachFixtures(),
    aal: "aal1",
    factors: [{
      id: "f1",
      factor_type: "totp",
      status: "verified",
      friendly_name: "phone",
    }],
  }, "#coach");
  await t.p.getByRole("button", { name: "Open coach tools" }).waitFor();
  ok(
    !t.calls.some((c) => c.type === "auth" && c.name === "mfa.enroll"),
    "a coach with an authenticator app is asked for the code, not to set up again",
  );
  await t.p.getByLabel("6-digit code").fill("123456");
  await t.p.getByRole("button", { name: "Open coach tools" }).click();
  await t.p.getByRole("navigation", { name: "Coach tools" }).waitFor();
  ok(true, "the code opens coach tools");
  await done(t);

  // 38. A long history: the 25 most recent sessions first, Show more for the rest, and filters.
  const longHist = Array.from(
    { length: 60 },
    (_, i) => ({
      source: i < 30 ? "app" : "teamup",
      starts_at: new Date(Date.UTC(2026, 10, 30, 2, 45) - i * 7 * 864e5)
        .toISOString(),
      what: i < 30 ? "Practice" : "Water Polo Practice",
      venue: "MLK Pool",
      role: "field",
      status: i === 5
        ? "no-show"
        : i === 7
        ? "late cancel"
        : i === 40
        ? "cancelled"
        : "came",
      paid_with: i < 30 ? "membership" : "Drop in",
      amount_cents: 0,
    }),
  );
  longHist[7].refund_status = "pending";
  t = await page(
    browser,
    base,
    fixtures({
      hist: {
        sessions: longHist,
        payments: [],
        teamup_memberships: [],
        totals: {
          came: 57,
          late_cancels: 1,
          no_shows: 1,
          cancelled: 2,
          first_came: longHist[59].starts_at,
          from_teamup: 30,
          paid_cents: 0,
          refunded_cents: 0,
        },
      },
    }),
    "#account",
  );
  const hp = t.p.locator("#history");
  await hp.getByText("Practice history").waitFor();
  ok(
    (await hp.locator(".li").count()) === 25,
    "a long history shows the 25 most recent sessions first",
  );
  await hp.getByRole("button", { name: "Show more (35 more)" }).click();
  ok(
    (await hp.locator(".li").count()) === 60 &&
      !(await hp.getByRole("button", { name: /Show more/ }).count()),
    "...and Show more shows the rest",
  );
  await hp.getByRole("button", { name: "No-shows", exact: true }).click();
  ok(
    (await hp.locator(".li").count()) === 1 &&
      await hp.getByText("No-show", { exact: true }).isVisible(),
    "filtering to no-shows shows only no-shows",
  );
  await hp.getByRole("button", { name: "Cancels", exact: true }).click();
  ok(
    (await hp.locator(".li").count()) === 2,
    "...and Cancels shows cancels and late cancels",
  );
  ok(
    await hp.getByText("Refund pending", { exact: true }).isVisible(),
    "practice history shows a pending refund on the cancelled booking",
  );
  ok(
    await hp.getByRole("button", { name: "Cancels", exact: true })
      .getAttribute("aria-pressed") === "true",
    "...with the chosen filter marked as pressed",
  );
  await done(t);

  // 37. The internet address changes between asking for the code check and sending it (a VPN, iCloud Private Relay):
  // the app asks again with the same code, and if it keeps happening says so plainly.
  t = await page(browser, base, {
    ...coachFixtures(),
    aal: "aal1",
    ipMismatch: 1,
    factors: [{
      id: "f1",
      factor_type: "totp",
      status: "verified",
      friendly_name: "phone",
    }],
  }, "#coach");
  await t.p.getByLabel("6-digit code").fill("123456");
  await t.p.getByRole("button", { name: "Open coach tools" }).click();
  await t.p.getByRole("navigation", { name: "Coach tools" }).waitFor();
  ok(
    t.calls.filter((c) =>
      c.type === "auth" && c.name === "mfa.challengeAndVerify"
    ).length === 2,
    "an address change during the code check is retried once, and coach tools open",
  );
  await done(t);
  t = await page(browser, base, {
    ...coachFixtures(),
    aal: "aal1",
    ipMismatch: 99,
    factors: [{
      id: "f1",
      factor_type: "totp",
      status: "verified",
      friendly_name: "phone",
    }],
  }, "#coach");
  await t.p.getByLabel("6-digit code").fill("123456");
  await t.p.getByRole("button", { name: "Open coach tools" }).click();
  await t.p.getByText(/Your internet address kept changing/).waitFor();
  ok(
    !(await t.p.getByText(/IP addresses mismatch/).isVisible()) &&
      t.calls.filter((c) =>
          c.type === "auth" && c.name === "mfa.challengeAndVerify"
        ).length === 3,
    "if the address keeps changing, the app stops after 3 tries with a plain message, not Supabase's",
  );
  await done(t);
}
module.exports = { testTwoStepSignIn };
