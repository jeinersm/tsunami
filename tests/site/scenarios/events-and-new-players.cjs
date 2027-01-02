// Events, a player's playing status, a closed pool, a new code of conduct, new players and late cancellations.
// Called by smoke.cjs.
const { becomes, done, ok, page, see } = require("../harness.cjs");
const { fixtures, HOUR, ME, practice, signup } = require("../fixtures.cjs");
const { coachFixtures } = require("../staff-fixtures.cjs");

async function testEventsAndNewPlayers({ browser, base }) {
  let t;
  // 11. Add an event: name, its own price, invite only, no refunds, over two days.
  t = await page(browser, base, coachFixtures(), "#coach/practices");
  await t.p.getByRole("button", { name: "Add paid event" }).click();
  await t.p.locator("#p_name").fill("Mavericks Cup");
  await t.p.locator("#p_title").fill("Mavericks Aquatic Center");
  const evDay = new Date(Date.now() + 30 * 864e5).toISOString().slice(0, 10),
    evEnd = new Date(Date.now() + 31 * 864e5).toISOString().slice(0, 10);
  await t.p.locator("#p_date").fill(evDay);
  await t.p.locator("#p_endDate").fill(evEnd);
  await t.p.getByRole("button", { name: "Add event" }).last().click();
  await t.p.getByText("Set a price (0 for free).").waitFor();
  ok(true, "an event needs a price");
  await t.p.locator("#p_fee").fill("85");
  await t.p.locator("#p_eligibility").selectOption("invite");
  await t.p.locator("#p_refunds").selectOption("none");
  await t.p.getByRole("button", { name: "Add event" }).last().click();
  await t.p.getByText("Event added.").waitFor();
  const added = await t.p.evaluate(() => window.__FIXTURES.tables.practices.at(-1));
  ok(
    added.kind === "event" && added.name === "Mavericks Cup" &&
      added.fee_cents === 8500 &&
      added.eligibility === "invite" && added.refund_policy === "none" &&
      added.opens_by_tier === false &&
      Date.parse(added.ends_at) - Date.parse(added.starts_at) > 864e5,
    "event saved with its price, invite only, no refunds, two days, open right away",
  );
  await done(t);

  t = await page(browser, base, fixtures(), "#account/break");
  const playing = (name) => t.p.getByRole("button", { name, exact: true }).click();
  await playing("Socials only, or alumni");
  await t.p.getByText("Saved.", { exact: true }).waitFor();
  await playing("Playing");
  await t.p.waitForFunction(() =>
    window.__FIXTURES.tables.profiles.find((p) => p.id === window.__FIXTURES.signInAs).member_status === "active"
  );
  ok(
    t.calls.filter((c) => c.name === "set_my_member_status").map((c) => c.values.p_status).join(",") ===
      "social_only,active",
    "playing status: a player can go social-only and switch back to active",
  );
  await done(t);
  t = await page(
    browser,
    base,
    fixtures({
      tables: {
        club_alerts: [{
          id: "closure",
          title: "Pool closed: MLK Jr. Pool",
          pivot_note: "Meet at Hi Tops at 7 PM.",
          pin_until: new Date(Date.now() + 2 * HOUR).toISOString(),
        }],
      },
    }),
  );
  const closure = t.p.locator("#app > .banner.bad[role=alert]");
  await closure.getByText("Pool closed: MLK Jr. Pool").waitFor();
  ok(
    await closure.getByText("Meet at Hi Tops at 7 PM.").isVisible() &&
      !(await closure.getByRole("button", { name: "Dismiss alert" }).count()),
    "pool closure: players see the pinned pivot note without staff controls",
  );
  await done(t);

  const checklist = {
    pool_called_at: null,
    pool_called_by: null,
    players_to_tell: 2,
    players_told: 0,
    refunds_needed: 1,
    refunds_sent: 0,
    refunds_due_cents: 1500,
  };
  const coachClosure = coachFixtures({
    tables: { practices: [practice("p-open", 2)] },
    poolClosureChecklist: checklist,
  });
  coachClosure.tables.profiles[0].role = "coach";
  t = await page(browser, base, coachClosure, "#practice-p-open");
  await t.p.getByRole("button", { name: /Roster and attendance/ }).click();
  await t.p.getByRole("button", { name: "Pool closure", exact: true }).click();
  await t.p.getByRole("button", { name: "Cancel and alert" }).click();
  const coachList = t.p.getByRole("dialog", { name: "Pool closure checklist" });
  await coachList.getByText("0 of 2 notified. Contact the rest yourself.").waitFor();
  ok(
    await coachList.getByRole("checkbox", { name: "Pool called" }).isEnabled() &&
      await coachList.getByRole("checkbox").count() === 1 &&
      await coachList.getByText("0 of 1 complete.").isVisible() && !(await coachList.getByText(/\$15/).count()),
    "pool closure: canceling opens the staff checklist with one manual step and no refund amounts",
  );
  await coachList.getByRole("checkbox", { name: "Pool called" }).check();
  await coachList.getByText(/Test Coach recorded this/).waitFor();
  await coachList.getByRole("button", { name: "Close", exact: true }).click();
  await t.p.getByRole("button", { name: /^Pool closure checklist for/ }).click();
  await coachList.getByText(/Test Coach recorded this/).waitFor();
  ok(
    await coachList.getByRole("checkbox", { name: "Pool called" }).isDisabled() &&
      t.calls.some((c) => c.name === "staff_mark_pool_called" && c.values.p_practice === "p-open"),
    "pool closure: the recorded call is shown when a staff member reopens the checklist",
  );
  await done(t);

  t = await page(
    browser,
    base,
    coachFixtures({
      tables: { practices: [practice("p-open", 2, { cancelled: true })] },
      poolClosureChecklist: checklist,
    }),
    "#practice-p-open",
  );
  await t.p.getByRole("button", { name: /^Pool closure checklist for/ }).click();
  const adminList = t.p.getByRole("dialog", { name: "Pool closure checklist" });
  await adminList.getByText("0 of 1 complete. $15 still due.").waitFor();
  await t.p.evaluate(() => {
    window.__FIXTURES.poolClosureChecklist.players_told = 2;
    window.__FIXTURES.poolClosureChecklist.refunds_sent = 1;
    window.__FIXTURES.poolClosureChecklist.refunds_due_cents = 0;
  });
  await adminList.getByRole("button", { name: "Refresh checklist" }).click();
  await adminList.getByText("2 of 2 notified.", { exact: true }).waitFor();
  ok(
    await adminList.getByText("1 of 1 complete.").isVisible() && !(await adminList.getByText(/still due/).count()),
    "pool closure: admins see amounts still due and refresh shows the recorded deliveries and refunds",
  );
  await done(t);

  // 12. Event card for a player: name, tags, dates, and the database's reason they cannot sign up.
  const ev = practice("p-event", 10, {
    kind: "event",
    name: "Mavericks Cup",
    title: "Mavericks Aquatic Center",
    fee_cents: 8500,
    goalie_cap: 0,
    eligibility: "tiers",
    eligible_tiers: ["t-member"],
    refund_policy: "none",
    opens_by_tier: false,
  });
  ev.ends_at = new Date(Date.parse(ev.ends_at) + 864e5).toISOString();
  t = await page(
    browser,
    base,
    fixtures({
      tables: { practices: [practice("p-open", 2), ev] },
      prices: {
        "p-event": {
          via: "stripe",
          amount: 8500,
          problem: "This is open to Member only.",
        },
      },
    }),
    "#practice-p-event",
  );
  const evCard = t.p.locator("#p-p-event");
  await evCard.getByRole("heading", { name: "Mavericks Cup" }).waitFor();
  const evText = await evCard.innerText();
  ok(
    /Event/.test(evText) && /Member only/.test(evText) &&
      /No refunds/.test(evText) &&
      /Mavericks Aquatic Center/.test(evText),
    "event card shows its name, place and tags",
  );
  ok(
    / – /.test(await evCard.locator(".t").innerText()),
    "multi-day event shows start and end days",
  );
  ok(
    await evCard.getByText("This is open to Member only.").isVisible() &&
      !(await evCard.getByRole("button", { name: /Reserve/ }).count()),
    "player outside the tiers sees why and cannot tap",
  );
  ok(
    (await evCard.locator(".tile").count()) === 1,
    "event without goalie spots shows one tile",
  );
  await done(t);

  // 13. A new code of conduct version: banner, then I agree on Account.
  t = await page(
    browser,
    base,
    fixtures({
      tables: {
        current_agreements: [{
          id: "ag-coc2",
          kind: "code_of_conduct",
          version: 2,
          title: "Team code of conduct",
          body: "Be kind.",
          url: null,
          published_at: "2026-12-10T00:00:00Z",
        }],
      },
    }),
  );
  await t.p.locator(".need").getByText("Agree to the Team code of conduct.").waitFor();
  ok(!(await t.p.locator("#first-run").count()), "a new version asks the player to agree again, with no checklist");
  await t.p.locator("#needs-you").getByRole("link", { name: /^Read/ }).click();
  await t.p.locator("#agreements").getByText(
    "Team code of conduct · version 2",
  ).waitFor();
  await t.p.locator("#agreements").getByRole("button", { name: "I agree" })
    .click();
  await t.p.locator("#agreements").getByText(/^Agreed /).waitFor();
  ok(
    t.calls.some((c) => c.type === "rpc" && c.name === "accept_agreement"),
    "I agree records the version through accept_agreement",
  );
  await done(t);

  // 13b. A brand-new player: details not confirmed and an agreement to accept. The database names the first thing
  // missing; the card says to finish the account setup, rather than naming only one of the steps.
  const coc = "Accept the code of conduct on your Account page first.";
  t = await page(
    browser,
    base,
    fixtures({
      asRows: true,
      prices: { "p-open": { via: "stripe", amount: 1500, problem: coc } },
      tables: {
        profiles: [{
          ...fixtures().tables.profiles.find((x) => x.id === ME),
          profile_confirmed_at: null,
        }],
        current_agreements: [{
          id: "ag-coc2",
          kind: "code_of_conduct",
          version: 2,
          title: "Team code of conduct",
          body: "Be kind.",
          url: null,
          published_at: "2026-12-10T00:00:00Z",
        }],
      },
    }),
  );
  const first = t.p.locator("#first-run");
  await first.getByText("2 things to do before your first practice").waitFor();
  ok(
    !(await first.locator("ol").isVisible()) &&
      await first.evaluate((el) => el.getBoundingClientRect().height) < 90,
    "a new player's steps are one closed line, so the schedule is what they see first",
  );
  await first.locator("summary").click();
  ok(
    (await first.locator("li").allInnerTexts()).map((x) => x.replace(/\s+/g, " ").trim()).join(" | ") ===
        "✓ Create your account (done) | Fill in and confirm your details Fill in | Agree to the Team code of conduct Read" &&
      !(await t.p.locator(".need").count()) &&
      await first.getByRole("link", { name: "Fill in: your details" }).evaluate((el) => el.matches(".primary")),
    "a new player sees every step on one card, the next one as the main button, and no rows repeating them",
  );
  const newCard = t.p.locator("#p-p-open");
  await see(t.p, "p-open");
  ok(
    await newCard.getByText(
      "Finish setting up your account first. Your steps are on the Account page.",
    ).isVisible() &&
      !(await newCard.getByText(coc).count()) &&
      await newCard.getByRole("link", { name: "Open Account" }).isVisible(),
    "a new player's card says to finish setting up the account, not just the code of conduct, with a link to Account",
  );
  await t.p.getByRole("link", { name: "← Schedule" }).click();
  await first.locator("summary").click();
  await first.getByRole("link", { name: "Read: Team code of conduct" }).click();
  await t.p.locator("#agreements").waitFor();
  await t.p.waitForFunction(() => {
    const { top } = document.querySelector("#agreements").getBoundingClientRect();
    const end = scrollY + innerHeight >= document.documentElement.scrollHeight - 2;
    return top >= document.querySelector("header.top").offsetHeight && (end || top < 120) && top < innerHeight;
  });
  ok(true, "a step opens the Account page at its own section, below the header");
  await done(t);
  // A new player holds a first spot with a few details (20270106230000), and the checklist says what is left.
  const hold = "Add your name, phone number and an emergency contact to hold your first spot.";
  t = await page(
    browser,
    base,
    fixtures({
      prices: { "p-open": { via: "stripe", amount: 1500, problem: hold } },
      tables: {
        profiles: [{
          ...fixtures().tables.profiles.find((x) => x.id === ME),
          profile_confirmed_at: null,
          emergency_name: null,
          emergency_phone: null,
        }],
      },
    }),
    "#practice-p-open",
  );
  const spot = t.p.locator("#p-p-open");
  await spot.getByText(hold).waitFor();
  await spot.getByRole("button", { name: "Hold your first spot" }).click();
  const short = t.p.getByRole("dialog");
  ok(
    /already have a membership: Add its number[^]*never had one:[^]*free 14-day trial\. Sign up for it at least two days before[^]*used the trial[^]*buy a membership\. Each person can only use the trial once\./
      .test(await short.innerText()),
    "first spot: the form offers the trial only to people who have never had a membership, and only once",
  );
  await short.getByLabel("Emergency contact", { exact: true }).fill("Sam");
  await short.getByRole("button", { name: "Hold my spot" }).click();
  await t.p.getByText("Please fill in: emergency contact phone number.").first().waitFor();
  ok(
    await short.getByLabel("Emergency contact", { exact: true }).inputValue() === "Sam" &&
      !t.calls.some((c) => c.name === "claim_spot"),
    "first spot: something missing keeps the form open and books nothing",
  );
  await t.p.locator("#app:not(.busy)").waitFor();
  await short.getByLabel("Emergency contact phone").fill("415 555 0102");
  await short.getByRole("button", { name: "Hold my spot" }).click();
  await t.p.waitForFunction(() => location.href.includes("checkout") || !document.querySelector("dialog[open]"));
  const saved = t.calls.findLast((c) => c.name === "save_first_spot").values.p;
  ok(
    await becomes(async () =>
      Object.keys(saved).sort().join() === "emergency_name,emergency_phone,first_name,last_name,phone" &&
      t.calls.some((c) => c.name === "claim_spot" && c.values.p_practice === "p-open" && c.values.p_role === "field")
    ),
    "first spot: those five details are saved, then the spot is claimed",
  );
  await done(t);
  // With only the code of conduct left, the card names it.
  t = await page(
    browser,
    base,
    fixtures({
      prices: { "p-open": { via: "stripe", amount: 1500, problem: coc } },
      tables: {
        current_agreements: [{
          id: "ag-coc2",
          kind: "code_of_conduct",
          version: 2,
          title: "Team code of conduct",
          body: "Be kind.",
          url: null,
          published_at: "2026-12-10T00:00:00Z",
        }],
      },
    }),
  );
  await t.p.locator(".need").getByText("Agree to the Team code of conduct.").waitFor();
  await see(t.p, "p-open");
  ok(
    await t.p.locator("#p-p-open").getByText(coc).isVisible(),
    "with one step left, the card names it",
  );
  await done(t);

  // 14. Cancelling between 24 h and 3 h: the dialog says 50% back and the page reports the partial refund.
  const soon = practice("p-soon", 0);
  soon.starts_at = new Date(Date.now() + 10 * HOUR).toISOString();
  soon.ends_at = new Date(Date.now() + 12 * HOUR).toISOString();
  Object.assign(soon, {
    full_refund_by: new Date(Date.now() - 14 * HOUR).toISOString(),
    cancel_by: new Date(Date.now() + 7 * HOUR).toISOString(),
    late_refund_pct: 50,
    fee_cents: 1500,
  });
  t = await page(
    browser,
    base,
    fixtures({
      tables: {
        practices: [soon],
        signups: [
          signup("s-soon", "p-soon", {
            status: "confirmed",
            paid_via: "stripe",
            stripe_payment_intent: "pi_s",
            hold_expires_at: null,
          }),
        ],
      },
      functions: {
        "cancel-signup": {
          ok: true,
          refunded: true,
          pct: 50,
          refunded_cents: 750,
        },
      },
    }),
    "#practice-p-soon",
  );
  await t.p.locator("#p-p-soon").getByText(/50% back if you cancel before/)
    .waitFor();
  await t.p.locator("#p-p-soon").getByRole("button", { name: "Cancel spot" })
    .click();
  ok(
    await becomes(async () =>
      await t.p.getByRole("dialog").getByText("You get 50% back ($7.50).", {
        exact: false,
      }).isVisible()
    ),
    "cancel dialog in the late window offers 50%",
  );
  await t.p.getByRole("dialog").getByRole("button", { name: "Cancel spot" })
    .click();
  await t.p.getByText(
    "Spot canceled. $7.50 is on its way back to your card.",
  ).waitFor();
  ok(true, "page reports the partial refund amount");
  await done(t);

  // 15. Per-practice Club tools: signups, Invite and Copy emails.
  t = await page(browser, base, coachFixtures(), "#practice-p-open");
  await t.p.locator("#p-p-open").getByRole("button", {
    name: "Club tools",
  }).click();
  await t.p.locator("#p-p-open").getByText("Paid $15").waitFor();
  ok(
    await t.p.locator("#p-p-open").getByText(/Emergency: Sam Park \(spouse\)/)
      .isVisible(),
    "per-practice Club tools list signups with emergency contact",
  );
  await t.p.locator("#p-p-open").getByRole("button", { name: "Copy emails" })
    .click();
  await t.p.getByText("Copied 1 email. Paste them into Bcc.").waitFor();
  ok(
    (await t.p.evaluate(() => navigator.clipboard.readText())) ===
      "alex@example.test",
    "Copy emails puts the signed-up players' emails on the clipboard",
  );
  await t.p.locator("#p-p-open").getByRole("button", { name: "Invite" })
    .click();
  await t.p.locator("#i_email").fill("alex@example.test");
  await t.p.getByRole("dialog").getByRole("button", { name: "Invite" })
    .click();
  await t.p.getByText(/Invited Alex Park/).waitFor();
  await t.p.locator("#p-p-open").getByText("Invited:").waitFor();
  ok(
    t.calls.some((c) => c.type === "rpc" && c.name === "coach_invite"),
    "Invite goes through coach_invite and the invite is listed",
  );
  await done(t);
}
module.exports = { testEventsAndNewPlayers };
