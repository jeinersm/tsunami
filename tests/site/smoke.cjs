// Browser smoke test for site/: drives the real page in Chromium with a recording fake of supabase-js
// (tests/site/fake-supabase.js), then checks every table, column, filter, database function and argument
// the page used against the real schema (all migrations applied to a scratch local Postgres database).
//
// The scenarios are in tests/site/scenarios/, run in the order below; harness.cjs has what they share.
//
// Run from the repo root:  node tests/site/smoke.cjs     (needs Playwright with Chromium, and local Postgres)
//
// Optional, for phones and accessibility:
//   DEVICE="iPhone 13" or DEVICE="Pixel 7"   run every scenario on that phone (screen size, touch, user agent)
//   DARK=1                                   in dark mode
//   AXE=/path/to/axe.min.js                  also scan every screen with axe-core (WCAG 2.1 A and AA) and list what
// fails   SHOTS=/some/folder                       save a screenshot at the end of each scenario
//   SCREENS=/some/folder                     photograph every scenario's last screen at a fixed date, on three screen
//                                            sizes in light and dark, for tests/site/screens.cjs to compare
//   LAYOUT=1                                 also check that nothing moves by itself and that every screen holds up with
//                                            very long names, a 320-pixel phone and large text (layout.cjs)
const { chromium } = require("playwright");
const fs = require("fs");
const path = require("path");
const { badText, axeFound, crowded, failureCount, moved, ok, SCREENS, serve, setupSeen, sideways, SITE } = require(
  "./harness.cjs",
);
const { testPasswordRecovery } = require("./password-recovery.cjs");
const { layoutProblems } = require("./layout.cjs");
const { paletteChecks } = require("./palette.cjs");
const { smallTaps } = require("./taps.cjs");
const { testLoadingAndInstall } = require("./scenarios/loading-and-install.cjs");
const { testSchedule } = require("./scenarios/schedule.cjs");
const { testBooking } = require("./scenarios/booking.cjs");
const { testWaitlistAndCancel } = require("./scenarios/waitlist-and-cancel.cjs");
const { testCoachPractices } = require("./scenarios/coach-practices.cjs");
const { testCheckIn } = require("./scenarios/check-in.cjs");
const { testEventsAndNewPlayers } = require("./scenarios/events-and-new-players.cjs");
const { testMembers } = require("./scenarios/members.cjs");
const { testPayments } = require("./scenarios/payments.cjs");
const { testSetup } = require("./scenarios/setup.cjs");
const { testAccountsFromTeamUp } = require("./scenarios/accounts-from-teamup.cjs");
const { testUsaWaterPoloStatus } = require("./scenarios/usa-water-polo-status.cjs");
const { testTeamUpImport } = require("./scenarios/teamup-import.cjs");
const { testUsaWaterPoloImport } = require("./scenarios/usa-water-polo-import.cjs");
const { testDiscountsAndDebts } = require("./scenarios/discounts-and-debts.cjs");
const { testReports } = require("./scenarios/reports.cjs");
const { testClosingAndKeyboard } = require("./scenarios/closing-and-keyboard.cjs");
const { testNewVersions } = require("./scenarios/new-versions.cjs");
const { testTwoStepSignIn } = require("./scenarios/two-step-sign-in.cjs");
const { testSpeed } = require("./scenarios/speed.cjs");
const { checkSchema } = require("./schema-check.cjs");

(async () => {
  const server = await serve();
  const base = "http://127.0.0.1:" + server.address().port;
  // Redrawing only the changed part of a screen can leave a few pixels one shade off, so pictures redraw it whole.
  const browser = await chromium.launch({ args: SCREENS ? ["--disable-partial-raster"] : [] });
  for (const [good, label] of paletteChecks(SITE)) ok(good, label);
  try {
    const backend = fs.readFileSync(path.join(SITE, "config.js"), "utf8").match(
      /supabaseUrl:\s*"(https:\/\/[^"]+)"/,
    )[1];
    await testPasswordRecovery(browser, base, new URL(backend).origin);
    ok(
      true,
      "the bundled SDK saves a new password after a PKCE reset and after entering a reset code in another browser, and refuses a leaked one",
    );

    const run = { browser, base };
    await testLoadingAndInstall(run);
    await testSchedule(run);
    await testBooking(run);
    await testWaitlistAndCancel(run);
    await testCoachPractices(run);
    await testCheckIn(run);
    await testEventsAndNewPlayers(run);
    await testMembers(run);
    await testPayments(run);
    await testSetup(run);
    await testAccountsFromTeamUp(run);
    await testUsaWaterPoloStatus(run);
    await testTeamUpImport(run);
    await testUsaWaterPoloImport(run);
    await testDiscountsAndDebts(run);
    await testReports(run);
    await testClosingAndKeyboard(run);
    await testNewVersions(run);
    await testTwoStepSignIn(run);
    await testSpeed(run);
  } finally {
    await browser.close();
    server.close();
  }

  checkSchema();
  ok(
    setupSeen.size === 0,
    'a configured site never shows "This site isn\'t set up yet", not even while it starts' +
      (setupSeen.size ? ": " + [...setupSeen].join("; ") : ""),
  );
  ok(
    sideways.size === 0,
    "no screen is wider than the phone, so nothing scrolls sideways" +
      (sideways.size ? ": " + [...sideways].join("; ") : ""),
  );
  ok(
    crowded.size === 0,
    "every screen has one main button at most" +
      (crowded.size ? ": " + [...crowded].map(([main, name]) => name + " (" + main + ")").join("; ") : ""),
  );
  ok(
    smallTaps.size === 0,
    "everything you tap is at least 44 by 44 pixels (24 in the team picker)" +
      (smallTaps.size ? ":\n  " + [...smallTaps.values()].join("\n  ") : ""),
  );
  if (process.env.DEVICE) {
    ok(
      !moved.size,
      "nothing moves on any screen with Reduce Motion on" +
        [...moved].map(([at, what]) => `\n      ${at}: ${what}`).join(""),
    );
  }
  ok(
    badText.size === 0,
    'no screen ever shows "null", "undefined", "NaN", "[object ...]", "Invalid Date" or a 1969 date' +
      (badText.size ? ": " + [...badText].join("; ") : ""),
  );
  if (process.env.LAYOUT) {
    for (const [problem, seen] of layoutProblems) {
      console.log(`LAYOUT  ${problem} (${seen.size}: ${[...seen].slice(0, 2).join(", ")})`);
    }
    ok(layoutProblems.size === 0, "nothing moves by itself, and every screen holds up with long names and large text");
  }

  if (process.env.AXE) {
    console.log(
      axeFound.size
        ? "\nAccessibility problems found by axe-core:"
        : "\naxe-core: no WCAG 2.1 A or AA problems on any screen.",
    );
    for (const v of axeFound.values()) {
      console.log(
        `AXE  ${v.impact}  ${v.id}: ${v.help} (on ${v.screens} screen${v.screens === 1 ? "" : "s"})`,
      );
      [...v.nodes].slice(0, 6).forEach((n) => console.log("       " + n));
    }
    // A finding fails the run, so a new problem can't slip through as a line in the log.
    ok(
      axeFound.size === 0,
      "axe-core finds no WCAG 2.1 A or AA problems on any screen" +
        (axeFound.size ? ": " + [...axeFound.keys()].join(", ") : ""),
    );
  }
  const failures = failureCount();
  console.log(
    failures ? `\n${failures} SITE CHECK(S) FAILED` : "\nALL SITE CHECKS PASSED",
  );
  process.exit(failures ? 1 : 0);
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
