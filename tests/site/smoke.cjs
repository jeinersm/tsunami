// Browser smoke test for site/: drives the real page in Chromium with a recording fake of supabase-js
// (tests/site/fake-supabase.js), then checks every table, column, filter, database function and argument
// the page used against the real schema (all migrations applied to a scratch local Postgres database).
//
// The scenarios are in tests/site/scenarios/, run in the order parts.cjs lists them; harness.cjs has what they share.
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
//   SLOW=250                                 every answer from the database takes this many milliseconds, which shows the
//                                            tests that read a page before it is drawn again. Give each scenario its
//                                            own run (ONLY=), because one that stops waiting ends the run.
//   ONLY=booking,payments                    run just those scenarios, to split the work between runs side by side
//                                            (parts.cjs). Skips the checks that need every scenario or none of them.
//   JOBS=4                                   everything, with the scenarios in that many runs side by side. The speed
//                                            budgets come after them, alone, so nothing else slows them down.
const { chromium } = require("playwright");
const fs = require("fs");
const os = require("node:os");
const path = require("path");
const { spawn } = require("node:child_process");
const {
  axeFound,
  badText,
  calls,
  crowded,
  failureCount,
  moved,
  newScreen,
  ok,
  SCREENS,
  serve,
  setupSeen,
  sideways,
  SITE,
} = require("./harness.cjs");
const { testPasswordRecovery } = require("./password-recovery.cjs");
const { layoutProblems } = require("./layout.cjs");
const { paletteChecks } = require("./palette.cjs");
const { smallTaps } = require("./taps.cjs");
const { SCENARIOS, split } = require("./parts.cjs");
const { checkSchema } = require("./schema-check.cjs");

// Runs the scenarios in parts side by side and prints what each part printed. Each part leaves the calls its pages made
// in a file, for the check against the schema.
async function runParts(jobs) {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), "tsunami-parts-"));
  await Promise.all(
    split(jobs, ["speed"]).map((names, i) =>
      new Promise((resolve, reject) => {
        const file = path.join(folder, i + ".json");
        const run = spawn(process.execPath, [__filename], {
          env: { ...process.env, JOBS: "", ONLY: names.join(","), CALLS: file },
        });
        const output = [];
        run.stdout.on("data", (data) => output.push(data));
        run.stderr.on("data", (data) => output.push(data));
        run.on("error", reject);
        run.on("close", (code) => {
          process.stdout.write(Buffer.concat(output).toString() + "\n");
          ok(code === 0, `part ${i + 1} of ${jobs} passed: ${names.join(", ")}`);
          if (fs.existsSync(file)) { for (const call of JSON.parse(fs.readFileSync(file, "utf8"))) calls.push(call); }
          resolve();
        });
      })
    ),
  );
  fs.rmSync(folder, { recursive: true, force: true });
}

(async () => {
  const jobs = Number(process.env.JOBS) || 1;
  if (jobs > 1) await runParts(jobs);
  const server = await serve();
  const base = "http://127.0.0.1:" + server.address().port;
  // Redrawing only the changed part of a screen can leave a few pixels one shade off, so pictures redraw it whole.
  const browser = await chromium.launch({ args: SCREENS ? ["--disable-partial-raster"] : [] });
  // Names this branch doesn't have are skipped: the Screens workflow gives main and the pull request the same list.
  const only = process.env.ONLY?.split(",");
  const chosen = Object.keys(SCENARIOS).filter((name) => only ? only.includes(name) : jobs === 1 || name === "speed");
  if (only) console.log("Scenarios: " + (chosen.join(", ") || "none"));
  try {
    if (!only) {
      for (const [good, label] of paletteChecks(SITE)) ok(good, label);
      const backend = fs.readFileSync(path.join(SITE, "config.js"), "utf8").match(
        /supabaseUrl:\s*"(https:\/\/[^"]+)"/,
      )[1];
      await testPasswordRecovery(browser, base, new URL(backend).origin);
      ok(
        true,
        "the bundled SDK saves a new password after a PKCE reset and after entering a reset code in another browser, and refuses a leaked one",
      );
    }
    for (const name of chosen) {
      newScreen(); // so a screen's name depends on its own scenario, not on what ran before it
      const [test] = Object.values(require(`./scenarios/${name}.cjs`));
      const started = process.hrtime.bigint();
      await test({ browser, base });
      console.log(`TIME  ${name} ${Math.round(Number(process.hrtime.bigint() - started) / 1e9)} s`);
    }
  } finally {
    await browser.close();
    server.close();
  }

  if (process.env.CALLS) fs.writeFileSync(process.env.CALLS, JSON.stringify(calls));
  if (!only) checkSchema();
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
