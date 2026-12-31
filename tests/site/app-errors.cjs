// Errors from people's phones and "Report a problem": site/errors.js, the note's dialog, and the
// coaches' list. What the database strips and refuses is in tests/db_test.sql ("errors:").

const fs = require("node:fs");
const path = require("node:path");

// The note, from the sign-in page and from an account, and the coaches' list.
async function testAppErrors(
  { browser, base, page, done, ok, fixtures, coachFixtures },
) {
  let t = await page(browser, base, fixtures({ session: null }), "#practices");
  await t.p.getByRole("button", { name: "Report a problem" }).click();
  await t.p.getByRole("button", { name: "Send", exact: true }).click();
  await t.p.getByText("Say what went wrong first.").waitFor();
  ok(
    true,
    "someone who can't sign in can report a problem, and an empty note asks what went wrong",
  );
  await done(t);

  t = await page(browser, base, fixtures(), "#practices");
  await t.p.locator("#p-p-open").getByRole("button", {
    name: "Reserve a field spot",
  }).waitFor();
  await t.p.evaluate(() => location.hash = "account");
  await t.p.getByRole("button", { name: "Report a problem" }).click();
  await t.p.getByLabel("What went wrong?").fill("The pay button does nothing");
  await t.p.getByRole("button", { name: "Send", exact: true }).click();
  await t.p.getByText("Thanks. The coaches can see it now.").waitFor();
  const [note] = await t.p.evaluate(() =>
    window.__CALLS.filter((c) => c.name === "report_app_error")
  );
  const sent = note.values;
  ok(
    sent.p_kind === "note" &&
      sent.p_message === "The pay button does nothing" &&
      sent.p_screen === "#account" &&
      /#account opened\n.*tapped Report a problem/.test(sent.p_details),
    "a note goes with the screen and the steps that led to it",
  );
  ok(
    !/robin|@|[0-9a-f]{8}-/i.test(sent.p_details + sent.p_browser),
    "...and without the player's name, email or any id",
  );
  await done(t);

  t = await page(browser, base, fixtures({ reportsFull: true }), "#account");
  await t.p.getByRole("button", { name: "Report a problem" }).click();
  await t.p.getByLabel("What went wrong?").fill("Again");
  await t.p.getByRole("button", { name: "Send", exact: true }).click();
  await t.p.getByText("Too many reports today. Tell a coach instead.")
    .waitFor();
  ok(true, "past the daily limit, the player is told to ask a coach");
  await done(t);

  const row = {
    build: "0aa53cb12345",
    first_at: "2026-12-12T11:00:00Z",
    last_at: "2026-12-12T12:00:00Z",
  };
  const appErrors = [
    {
      ...row,
      id: 2,
      kind: "note",
      message: "The pay button does nothing. Dana",
      place: "",
      screen: "#account",
      browser: "iPhone iOS 26, Safari 26, from the Home Screen",
      details: "12:00:01 #account opened",
      times: 1,
    },
    {
      ...row,
      id: 1,
      kind: "error",
      message: "TypeError: p.start is not a function",
      place: "practices-view.js:640:12 < app.js:1100:3",
      screen: "#practices",
      browser: "Android 16, Chrome 159",
      details: "11:59:58 # opened the app",
      times: 7,
    },
  ];
  t = await page(browser, base, coachFixtures({ appErrors }), "#coach/reports");
  const list = t.p.locator("#app-errors");
  await list.getByText("The pay button does nothing. Dana").waitFor();
  ok(
    await list.getByText(/7 times · Android 16, Chrome 159 · #practices/)
      .isVisible() &&
      !(await list.getByText(/practices-view\.js:640/).isVisible()),
    "coaches see each error with how often and on what phone, and the code is folded away",
  );
  await list.getByText("Technical details").nth(1).click();
  ok(
    await list.getByText(
      /practices-view\.js:640:12 < app\.js:1100:3\s+version 0aa53cb12345/,
    ).isVisible(),
    "...until someone opens the details",
  );
  await done(t);
}

// A published copy, where errors are sent by themselves.
async function testSentErrors(
  { browser, base, page, done, ok, fixtures, build },
) {
  const sent = [];
  // The club's own database address, because the page's security policy allows no other. Nothing reaches it: every
  // request to it is answered here, and the key isn't a real one.
  const config = fs.readFileSync(
    path.join(__dirname, "../../site/config.js"),
    "utf8",
  );
  const supabaseUrl = config.match(/supabaseUrl:\s*"(https:\/\/[^"]+)"/)[1];
  const testConfig = {
    supabaseUrl,
    supabaseAnonKey: "anon-test",
    siteUrl: base,
  };
  const t = await page(
    browser,
    base,
    fixtures(),
    "#practices",
    "",
    async (p) => {
      await p.route(
        /\/config\.js(\?|$)/,
        (r) =>
          r.fulfill({
            contentType: "text/javascript",
            body: "window.TSUNAMI_CONFIG=" + JSON.stringify(testConfig),
          }),
      );
      await p.route(supabaseUrl + "/**", async (r) => {
        const headers = {
          "access-control-allow-origin": "*",
          "access-control-allow-headers": "*",
        };
        if (r.request().method() === "POST") {
          sent.push({
            body: r.request().postDataJSON(),
            auth: r.request().headers().authorization,
          });
        }
        await r.fulfill({ headers, json: true });
      });
    },
  );
  await t.p.locator("#p-p-open").waitFor();
  const before = t.errors.length;
  // Something breaks in the app's own code: a string method handed something else, inside view-helpers.js.
  const breakIt = () =>
    t.p.evaluate(async (v) => {
      const { plural, F } = await import("/view-helpers.js?v=" + v);
      setTimeout(() => plural(1, Symbol("x")));
      setTimeout(() => F(NaN, {}));
    }, build);
  await breakIt();
  await breakIt();
  // None of these are the app's fault.
  await t.p.evaluate(() => {
    Promise.reject(new TypeError("Failed to fetch"));
    Promise.reject(new Error("from an extension"));
    window.TSUNAMI_ERRORS.caught(new Error("This practice is full."));
  });
  await t.p.waitForTimeout(500);
  t.errors.length = before; // the errors made above, on purpose
  ok(
    sent.length === 2 &&
      sent.every(({ body }) => /^view-helpers\.js:\d+:\d+/.test(body.p_place)),
    "an error in the app is sent by itself, once, with its place in the code; a lost connection, an extension's error and an ordinary refusal are not (" +
      sent.map(({ body }) => body.p_message).join(", ") + ")",
  );
  if (!sent.length) return done(t);
  const [{ body, auth }] = sent;
  ok(
    Object.keys(body).sort().join() ===
        "p_browser,p_build,p_details,p_kind,p_message,p_place,p_screen" &&
      body.p_kind === "error" && body.p_build === build &&
      body.p_screen === "#practices",
    "...with the version and the screen, as the database function takes them",
  );
  ok(auth === "Bearer anon-test", "...and without the player's sign-in");
  await done(t);
}

module.exports = { testAppErrors, testSentErrors };
