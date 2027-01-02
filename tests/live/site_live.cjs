// Post-deploy check: drives site/ in Chromium against the REAL Supabase project (no fakes), using the throwaway
// accounts from tests/live/accounts.py. It reserves and gives up spots on real practices, so run cleanup after.
//
//   SUPABASE_ACCESS_TOKEN=... python3 tests/live/accounts.py setup <ref> /tmp/live.json
//   SUPABASE_ACCESS_TOKEN=... node tests/live/site_live.cjs /tmp/live.json <ref>
//   SUPABASE_ACCESS_TOKEN=... python3 tests/live/accounts.py cleanup <ref>
//
// Works before and after Stripe is set up: without STRIPE_SECRET_KEY, tapping a paid spot must hold it and say
// "Online payment is not set up yet"; with a test key it must land on Stripe Checkout.
const { chromium } = require("playwright");
const http = require("http");
const fs = require("fs");
const path = require("path");
const { execFileSync } = require("child_process");
const { finishTwoStep } = require("./totp.cjs");

const ROOT = path.resolve(__dirname, "../..");
const SITE = path.join(ROOT, "site");
const live = JSON.parse(fs.readFileSync(process.argv[2], "utf8"));
const REF = process.argv[3];
const [P1, P2] = live.practices;
let failures = 0;
const ok = (cond, label) => {
  if (cond) console.log("PASS  " + label);
  else {
    failures++;
    console.log("FAIL  " + label);
  }
};
const sql = (q) =>
  JSON.parse(execFileSync("python3", [path.join(ROOT, "scripts/supabase_sql.py"), REF, "-c", q], { encoding: "utf8" }))
    .rows;

function serve() {
  const types = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css" };
  const server = http.createServer((req, res) => {
    const u = new URL(req.url, "http://x");
    const file = path.join(SITE, u.pathname === "/" ? "index.html" : decodeURIComponent(u.pathname));
    if (!file.startsWith(SITE) || !fs.existsSync(file)) {
      res.writeHead(404);
      res.end();
      return;
    }
    res.writeHead(200, { "Content-Type": types[path.extname(file)] || "application/octet-stream" });
    fs.createReadStream(file).pipe(res);
  });
  return new Promise((r) => server.listen(8080, "127.0.0.1", () => r(server)));
}

function launchOptions() {
  const p = process.env.HTTPS_PROXY || process.env.https_proxy;
  if (!p) return {};
  const u = new URL(p);
  return {
    proxy: {
      server: `${u.protocol}//${u.host}`,
      username: decodeURIComponent(u.username) || undefined,
      password: decodeURIComponent(u.password) || undefined,
      bypass: "127.0.0.1,localhost",
    },
  };
}

// Signed out, the public schedule shows rows with the same #p-<id>; this is the signed-in row only.
const signedInRow = (id) => `#p-${id}:not(#schedule *)`;
async function signIn(browser, base, who) {
  const ctx = await browser.newContext({ timezoneId: "America/New_York", viewport: { width: 420, height: 900 } });
  const p = await ctx.newPage();
  const errors = [];
  p.on("pageerror", (e) => errors.push(e.message));
  p.on("console", (m) => {
    if (m.type() === "error" && !/Failed to load resource/.test(m.text())) errors.push(m.text());
  });
  await p.goto(base + "/#sign-in");
  await p.getByRole("heading", { name: "Sign in" }).waitFor();
  await p.getByLabel("Email").fill(who.email);
  await p.getByLabel("Password").fill(who.password);
  await p.getByRole("button", { name: "Sign in", exact: true }).click();
  await p.locator(signedInRow(P1)).waitFor({ timeout: 20000 });
  await finishTwoStep(p, base, who); // coaches only
  current = p;
  return { p, ctx, errors };
}
const toast = (p) => p.locator(".toast").last();
let current = null; // the page signed in last, so a failure can say what was on screen
const signups = (user) =>
  sql(`select practice_id, role, status, paid_via from public.signups where user_id = '${user}' order by created_at`);

(async () => {
  // SITE=https://app.tsunamipolo.org tests the hosted site; otherwise site/ is served locally.
  const server = process.env.SITE ? null : await serve();
  const base = (process.env.SITE || "http://127.0.0.1:8080").replace(/\/$/, "");
  const browser = await chromium.launch(launchOptions());
  try {
    // 1. Player signs in with a password and sees the live schedule and prices from the database.
    let t = await signIn(browser, base, live.player);
    ok(
      await t.p.locator("#p-" + P1).getByText("6:45–8:30 PM").first().isVisible(),
      "live schedule shows the next practice at 6:45–8:30 PM Pacific",
    );
    ok(
      await t.p.locator("#p-" + P1).getByText("$15 · pay now").first().isVisible(),
      "tile shows the $15 drop-in price from the database",
    );
    ok(
      await t.p.locator("#p-" + P1).getByText(/5701 3rd St/).first().isVisible(),
      "practice shows the MLK Pool address",
    );
    ok(
      !(await t.p.getByText(/Before you can sign up/).count()),
      "a complete, confirmed profile with both agreements is not asked for anything",
    );

    // 1b. TeamUp history: the made-up TeamUp record with the same email was connected when the account was created.
    const linked = sql(`select count(*)::int n from teamup.customers where linked_user = '${live.player.id}'`)[0].n;
    ok(
      linked === 1,
      "the account was connected to its TeamUp history automatically by the auth trigger on the hosted database",
    );
    await t.p.goto(base + "/#account");
    await t.p.locator("#history").getByText(/here and in TeamUp/i).waitFor({ timeout: 20000 });
    const ht = (await t.p.locator("#history").innerText()).replace(/\s*\n\s*/g, "\n");
    ok(
      /\n1\nAttended\n/.test(ht) && /\nPractice\n[^\n]*MLK Pool · Drop in\nTeamUp\nAttended/.test(ht) &&
        !/Water Polo Practice/.test(ht),
      "Account page shows the TeamUp history in the practice history, without asking to connect, as Practice / Attended (my_history, 036)" +
        (process.env.DEBUG ? JSON.stringify(ht) : ""),
    );
    await t.p.goto(base + "/#practices");
    await t.p.locator(signedInRow(P1)).waitFor({ timeout: 20000 });

    // 2. Tap Field: the database holds the spot, then the Edge Function either opens Stripe or says payment is not set up.
    await t.p.locator("#p-" + P1).getByRole("button", { name: "Reserve a field spot" }).click();
    const outcome = await Promise.race([
      t.p.waitForURL(/checkout\.stripe\.com/, { timeout: 20000 }).then(() => "stripe"),
      t.p.locator(".toast.err").getByText("Online payment is not set up yet. Contact the board.").waitFor({
        timeout: 20000,
      })
        .then(() => "not-ready"),
    ]).catch(() => "neither");
    ok(
      outcome !== "neither",
      `tapping Field reached the payment step (${
        outcome === "stripe"
          ? "landed on Stripe Checkout"
          : outcome === "not-ready"
          ? "Stripe keys not set yet: clear message shown"
          : "no checkout and no message"
      })`,
    );
    let rows = signups(live.player.id);
    ok(
      rows.length === 1 && rows[0].practice_id === P1 && rows[0].status === "pending",
      "database holds the field spot as pending payment",
    );
    if (outcome === "stripe") await t.p.goto(base + "/");

    // 3. Give up the held spot through cancel-signup.
    await t.p.reload();
    await t.p.locator("#p-" + P1).getByText("Held for you").waitFor({ timeout: 20000 });
    await t.p.locator("#p-" + P1).getByRole("button", { name: "Give up spot" }).click();
    await t.p.getByRole("dialog").getByRole("button", { name: "Cancel spot" }).click();
    await toast(t.p).getByText("Spot cancelled.").waitFor({ timeout: 20000 });
    rows = signups(live.player.id);
    ok(rows.length === 1 && rows[0].status === "cancelled", "giving up the hold cancels it in the database");

    // 4. With an active membership, Goalie confirms straight away with no checkout, and counts toward the 8.
    const plan = sql("select id from public.plans where name = 'Monthly'")[0].id;
    sql(
      `insert into public.memberships (user_id, plan_id, status, current_period_end) values ('${live.player.id}', '${plan}', 'active', now() + interval '30 days')`,
    );
    await t.p.reload();
    await t.p.locator("#p-" + P2).getByText(/Membership · 8 left this month/).first().waitFor({ timeout: 20000 });
    ok(true, "member sees 8 practices left this month");
    await t.p.locator("#p-" + P2).getByRole("button", { name: "Reserve a goalie spot" }).click();
    await toast(t.p).getByText("You're in. Covered by your membership.").waitFor({ timeout: 20000 });
    rows = signups(live.player.id);
    ok(
      rows.some((r) =>
        r.practice_id === P2 && r.role === "goalie" && r.status === "confirmed" && r.paid_via === "membership"
      ),
      "database confirms the goalie spot as covered by membership",
    );
    await t.p.goto(base + "/#account");
    await t.p.getByText("1 of 8 practices used this month").waitFor({ timeout: 20000 });
    ok(true, "account page shows 1 of 8 practices used");

    // 5. Row-level security: a player reads only their own signups and profile.
    // Someone else's row to hide: a cancelled signup for the coach (does not take a spot).
    sql(
      `insert into public.signups (practice_id, user_id, role, status, cancelled_at) values ('${P1}', '${live.coach.id}', 'field', 'cancelled', now())`,
    );
    const seen = await t.p.evaluate(async ([url, anon]) => {
      const key = Object.keys(localStorage).find((k) => k.startsWith("sb-") && k.endsWith("-auth-token"));
      const token = JSON.parse(localStorage.getItem(key)).access_token;
      const get = async (q) =>
        (await fetch(url + "/rest/v1/" + q, { headers: { apikey: anon, Authorization: "Bearer " + token } })).json();
      return {
        signups: await get("signups?select=user_id"),
        profiles: await get("profiles?select=id"),
        payments: await get("payments?select=user_id"),
      };
    }, [
      live.url,
      (fs.readFileSync(path.join(SITE, "config.js"), "utf8").match(/supabaseAnonKey:\s*"([^"]+)"/) || [])[1],
    ]);
    ok(
      Array.isArray(seen.signups) && seen.signups.length > 0 && seen.signups.every((r) => r.user_id === live.player.id),
      "player can read only their own signups",
    );
    ok(
      Array.isArray(seen.profiles) && seen.profiles.length === 1 && seen.profiles[0].id === live.player.id,
      "player can read only their own profile",
    );

    // 6. Cancel the membership spot in time: no refund needed, the practice goes back into the allowance.
    await t.p.goto(base + "/#practices");
    await t.p.locator("#p-" + P2).getByRole("button", { name: "Cancel spot" }).click();
    await t.p.getByRole("dialog").getByRole("button", { name: "Cancel spot" }).click();
    await toast(t.p).getByText("Spot cancelled.").waitFor({ timeout: 20000 });
    rows = signups(live.player.id);
    ok(rows.filter((r) => r.status !== "cancelled").length === 0, "membership spot cancelled in the database");
    sql(
      `update public.memberships set status = 'canceled', current_period_end = now() where user_id = '${live.player.id}'`,
    ); // so a coach can give Complimentary next
    ok(
      t.errors.length === 0,
      "no console or page errors for the player" + (t.errors.length ? ": " + t.errors.join(" | ") : ""),
    );
    await t.ctx.close();

    // 7. Agreements: the code of conduct and the USA Water Polo agreement are both required and recorded by version.
    const acc = sql(
      `select a.kind, a.version from public.agreement_acceptances x join public.agreements a on a.id = x.agreement_id where x.user_id = '${live.player.id}' order by a.kind`,
    );
    ok(
      acc.map((a) => a.kind).join(",") === "code_of_conduct,usa_water_polo",
      "both required agreements are recorded with their versions",
    );

    // 8. Club tools on the live data: five tabs, member stats, Complimentary, TeamUp, setup, and a new event.
    t = await signIn(browser, base, live.coach);
    await t.p.goto(base + "/#coach");
    await t.p.getByRole("heading", { name: "Needs attention" }).waitFor({ timeout: 20000 });
    ok(await t.p.getByRole("heading", { name: "Practices and events" }).isVisible(), "coach Practices tab");
    await t.p.goto(base + "/#coach/members");
    const row = t.p.locator("#memberlist .li").filter({ hasText: live.player.email });
    await row.waitFor({ timeout: 20000 });
    const rowText = (await row.innerText()).replace(/\s+/g, " ");
    ok(
      /1 practice · 1 cancel · 0 no-shows/.test(rowText),
      "Members tab counts from the database: the one TeamUp practice (033), 1 cancel (a given-up hold is not a cancel)" +
        (/1 practice · 1 cancel · 0 no-shows/.test(rowText)
          ? ""
          : " (row says: " + rowText.replace(live.player.email, "<player>") + ")"),
    );
    await row.click();
    ok(/they\/them/.test(await t.p.getByRole("dialog").innerText()), "member details show pronouns to the coach");
    await t.p.getByRole("button", { name: "Give Complimentary" }).click();
    await toast(t.p).getByText("Complimentary given.").waitFor({ timeout: 20000 });
    ok(
      sql(
        `select pl.billing from public.memberships m join public.plans pl on pl.id = m.plan_id where m.user_id = '${live.player.id}' and m.status = 'active'`,
      )[0]?.billing === "coach",
      "coach gives the player Complimentary in the database",
    );
    await t.p.goto(base + "/#coach/teamup");
    await t.p.getByRole("heading", { name: "Bring over TeamUp" }).waitFor({ timeout: 20000 });
    await t.p.getByRole("button", { name: "Everyone" }).click();
    await t.p.locator("#tu_search").fill(live.player.email);
    ok(
      await t.p.locator("#tulist .li").filter({ hasText: "Pat Test" }).getByText("Connected").isVisible(),
      "TeamUp tab lists the made-up person as connected",
    );
    await t.p.goto(base + "/#coach/payments");
    await t.p.locator("#paylist").waitFor({ timeout: 20000 });
    await t.p.locator("#paylist").getByText(/payments?$|No payments yet\./).first().waitFor({ timeout: 20000 });
    ok(true, "Payments tab loads from the payment_list view");
    await t.p.goto(base + "/#coach/setup");
    await t.p.getByRole("heading", { name: "Prices and rules" }).waitFor({ timeout: 20000 });
    for (const name of ["Agreements", "Memberships", "Pools", "Who has access"]) {
      ok(await t.p.getByRole("heading", { name, exact: true }).isVisible(), "setup: " + name);
    }
    ok(
      (await t.p.locator("#c_full_refund_hours").inputValue()) === "2" &&
        (await t.p.locator("#c_cancel_hours").inputValue()) === "2" &&
        (await t.p.locator("#c_late_refund_pct").inputValue()) === "0" &&
        (await t.p.locator("#c_opens_hours").inputValue()) === "168" &&
        (await t.p.locator("#c_promo_hold_minutes").inputValue()) === "30",
      "live rules: full refund until 2 h, no refund after, signups 7 days ahead, 30 minutes to claim",
    );
    await t.p.goto(base + "/#coach");
    await t.p.getByRole("button", { name: "Add paid event" }).click();
    await t.p.locator("#p_name").fill("tsunami-e2e-event");
    await t.p.locator("#p_title").fill("Test pool");
    await t.p.locator("#p_date").fill(new Date(Date.now() + 40 * 864e5).toISOString().slice(0, 10));
    await t.p.locator("#p_fee").fill("85");
    await t.p.locator("#p_eligibility").selectOption("invite");
    await t.p.getByRole("button", { name: "Add event" }).last().click();
    await toast(t.p).getByText("Event added.").waitFor({ timeout: 20000 });
    const evRow = sql(
      "select id, kind, fee_cents, eligibility, opens_at <= now() as open_now from public.practices where name = 'tsunami-e2e-event'",
    )[0];
    ok(
      evRow && evRow.kind === "event" && evRow.fee_cents === 8500 && evRow.eligibility === "invite" && evRow.open_now,
      "coach adds an invite-only $85 event, open right away",
    );
    ok(
      t.errors.length === 0,
      "no console or page errors for the coach" + (t.errors.length ? ": " + t.errors.join(" | ") : ""),
    );
    await t.ctx.close();

    // 9. Back as the player: Complimentary makes the practice free, and the invite-only event says so.
    t = await signIn(browser, base, live.player);
    await t.p.locator("#p-" + P1).getByText("Complimentary · free").first().waitFor({ timeout: 20000 });
    await t.p.locator("#p-" + P1).getByRole("button", { name: "Reserve a field spot" }).click();
    await toast(t.p).getByText("You're in (Complimentary).").waitFor({ timeout: 20000 });
    rows = signups(live.player.id);
    ok(
      rows.some((r) => r.practice_id === P1 && r.status === "confirmed" && r.paid_via === "comp"),
      "Complimentary player is confirmed with no payment",
    );
    if (evRow) {
      await t.p.locator("#p-" + evRow.id).getByText("This is invite only.").waitFor({ timeout: 20000 });
      ok(
        !(await t.p.locator("#p-" + evRow.id).getByRole("button", { name: /Reserve/ }).count()),
        "player cannot sign up for an invite-only event",
      );
    }
    ok(
      t.errors.length === 0,
      "no console or page errors for the player" + (t.errors.length ? ": " + t.errors.join(" | ") : ""),
    );

    // 10. Download my data: the real my_data() returns this player's own profile and signups.
    await t.p.goto(base + "/#account");
    const [dl] = await Promise.all([
      t.p.waitForEvent("download"),
      t.p.getByRole("button", { name: "Download my data" }).click(),
    ]);
    const mine = JSON.parse(fs.readFileSync(await dl.path(), "utf8"));
    ok(
      mine.profile && mine.profile.email.toLowerCase() === live.player.email && mine.signups.some((x) =>
        x.status === "confirmed" && x.paid_with
      ) &&
        !("stripe_customer_id" in mine.profile) && !("id" in mine.profile) && Array.isArray(mine.teamup_history) &&
        mine.teamup_history.length === 1,
      "Download my data gives the player their own profile, signups and TeamUp history, without internal ids",
    );
    await t.ctx.close();

    // 11. Coach Reports on the real database: problems and the money check, money, attendance, activity.
    t = await signIn(browser, base, live.coach);
    await t.p.goto(base + "/#coach/reports");
    await t.p.getByRole("heading", { name: "Problems" }).waitFor({ timeout: 20000 });
    // Reports lists the latest 5 checks; a day of test runs started by hand can push the nightly one off that list.
    const nightly = sql(
      `select count(*)::int n from public.money_checks where ran_by is null and ran_at > now() - interval '26 hours'`,
    )[0].n;
    ok(
      nightly > 0 && await t.p.getByText(/(Nightly|Run by .+) · \d+ charges? over \d+ days?/).first().isVisible(),
      "the nightly money check ran on the hosted database in the last 26 hours, and Reports lists the money checks",
    );
    await t.p.getByRole("button", { name: "Run the check now (last 30 days)" }).click();
    await toast(t.p).getByText(/^Checked \d+ charges?: everything matches\./).waitFor({ timeout: 60000 });
    ok(
      true,
      "a coach runs the money check: the real function compares Stripe test mode with the app, and everything matches",
    );
    await t.p.getByRole("group", { name: "Report" }).getByRole("button", { name: "Money" }).click();
    await t.p.getByRole("heading", { name: "Money" }).waitFor({ timeout: 20000 });
    const csvBtn = t.p.getByRole("button", { name: "Every payment (CSV)" });
    if (await csvBtn.isEnabled()) {
      const [csv] = await Promise.all([t.p.waitForEvent("download"), csvBtn.click()]);
      ok(
        /^\uFEFF?Date,Receipt,/.test(fs.readFileSync(await csv.path(), "utf8")),
        "Money report loads and downloads a spreadsheet of every payment",
      );
    } else {ok(
        await t.p.getByText("Paid in the app").isVisible(),
        "Money report loads (no payments this year yet, so there is no spreadsheet to download)",
      );}
    await t.p.getByRole("group", { name: "Report" }).getByRole("button", { name: "Attendance" }).click();
    await t.p.locator(".chart .col").first().waitFor({ timeout: 20000 });
    ok(await t.p.locator(".chart .col").count() === 26, "Attendance shows 26 weeks from the real database");
    await t.p.getByRole("group", { name: "Report" }).getByRole("button", { name: "Activity" }).click();
    await t.p.getByText("Added an event: tsunami-e2e-event", { exact: false }).first().waitFor({ timeout: 20000 })
      .catch(() => {});
    const actRows = sql("select count(*)::int n from public.activity_log where actor = '" + live.coach.id + "'")[0].n;
    ok(
      actRows > 0 && (await t.p.locator(".li").count()) > 0,
      "Activity lists what this coach changed during the check (" + actRows + " entries)",
    );
    ok(
      t.errors.length === 0,
      "no console or page errors in Reports" + (t.errors.length ? ": " + t.errors.join(" | ") : ""),
    );
    await t.ctx.close();

    // 12. Close my account, through the real close-account function: profile blanked, sign-in gone, records kept.
    const leaver = live.leaver;
    if (leaver) {
      t = await signIn(browser, base, leaver);
      await t.p.goto(base + "/#account");
      await t.p.getByRole("button", { name: "Close my account…" }).click();
      await t.p.getByRole("dialog", { name: "Close your account?" }).waitFor();
      await t.p.locator("#close_confirm").fill("CLOSE");
      await t.p.getByRole("dialog").getByRole("button", { name: "Close my account" }).click();
      await t.p.getByText("Your account is closed. Thanks for playing with SF Tsunami.")
        .waitFor({ timeout: 30000 });
      const pr = sql(
        "select closed_at is not null closed, email, first_name, phone is null and birthday is null no_details from public.profiles where id = '" +
          leaver.id + "'",
      )[0];
      ok(
        pr && pr.closed && pr.email === "" && pr.first_name === "Closed account" && pr.no_details,
        "the profile is blanked and marked closed",
      );
      const au =
        sql("select deleted_at is not null soft_deleted, email from auth.users where id = '" + leaver.id + "'")[0];
      ok(
        au && au.soft_deleted && au.email !== leaver.email,
        "the sign-in is deleted (Supabase keeps a row with the email scrambled)",
      );
      ok(
        t.errors.length === 0,
        "no console or page errors while closing" + (t.errors.length ? ": " + t.errors.join(" | ") : ""),
      );
      await t.ctx.close();
      const again = await browser.newContext();
      const ap = await again.newPage();
      await ap.goto(base + "/#sign-in");
      await ap.getByLabel("Email").fill(leaver.email);
      await ap.getByLabel("Password").fill(leaver.password);
      await ap.getByRole("button", { name: "Sign in", exact: true }).click();
      await ap.locator(".toast.err").first().waitFor({ timeout: 20000 });
      ok(
        !(await ap.locator(signedInRow(P1)).count()) && await ap.getByRole("heading", { name: "Sign in" }).isVisible(),
        "the old email and password no longer sign in",
      );
      await again.close();
      // Test account: remove the scrambled row too. Migration 017 keeps payment and agreement records when an account is
      // deleted, so this throwaway account's records go first (as in accounts.py cleanup, which matches by email and so
      // cannot find this row once the email is scrambled).
      const id = "'" + leaver.id + "'";
      sql(
        `delete from public.payments where user_id = ${id}; delete from public.agreement_acceptances where user_id = ${id}; delete from auth.users where id = ${id}`,
      );
    }
  } catch (e) {
    failures++;
    console.log("FAIL  " + e.message.split("\n")[0]);
    if (current && !current.isClosed()) {
      const said = async (loc) =>
        (await loc.count()) ? (await loc.first().innerText()).replace(/\s*\n\s*/g, " / ").slice(0, 400) : "(none)";
      console.log("      page: " + current.url().replace(/^https?:\/\/[^/]+/, ""));
      console.log("      first practice card: " + await said(current.locator(signedInRow(P1))).catch(() => "?"));
      console.log("      last message: " + await said(current.locator(".toast")).catch(() => "?"));
    }
  } finally {
    await browser.close();
    if (server) server.close();
  }
  console.log(failures ? `${failures} LIVE CHECK(S) FAILED` : "ALL LIVE CHECKS PASSED");
  process.exit(failures ? 1 : 0);
})();
