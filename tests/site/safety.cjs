const { OTHER } = require("./fixtures.cjs");
const { openRow, openSetup } = require("./harness.cjs");

// Safety and money (Wave 6, PR 18): the Safety and conduct page, the financial aid note, the new-player drop-in limit
// and the reasons for aid.
const ALEX = {
  id: OTHER,
  email: "alex@example.test",
  first_name: "Alex",
  last_name: "Park",
  role: "player",
  created_at: "2026-12-29T00:00:00Z",
  can_sign_up: true,
  agreements_ok: true,
  sign_in: "email",
  practices: 0,
  cancels: 0,
  late_cancels: 0,
  no_shows: 0,
  credits_left: 0,
};

async function testSafety(
  { browser, base, page, fixtures, coachFixtures, ok, done },
) {
  const form = "https://forms.example.com/report";
  const withSettings = (F, more) => {
    Object.assign(F.tables.settings[0], more);
    return F;
  };

  let t = await page(
    browser,
    base,
    withSettings(fixtures(), { incident_report_url: form }),
    "#practices",
  );
  await t.p.locator(".mebtn").click();
  await t.p.getByRole("link", { name: "Safety and conduct" }).click();
  const club = t.p.getByRole("link", { name: "Open the club's report form" });
  await club.waitFor();
  const hrefs = await t.p.locator("main a[target=_blank]").evaluateAll((
    links,
  ) => links.map((a) => [a.href, a.rel]));
  ok(
    JSON.stringify(hrefs) === JSON.stringify([
      [form, "noopener"],
      ["https://uscenterforsafesport.org/report-a-concern/", "noopener"],
      ["https://usawaterpolo.org/safesport", "noopener noreferrer"],
      ["https://usawaterpolo.org/safesport", "noopener"],
      ["https://www.sf.gov/information--tgnci-emergency-helplines", "noopener"],
    ]),
    "safety: the menu opens the page, with the club's form, the Center for SafeSport and USA Water Polo",
  );
  const safetyText = await t.p.locator("main").innerText();
  ok(
    /Outing someone or sharing their HIV status/.test(safetyText) &&
      /Misgendering someone on purpose/.test(safetyText) &&
      (await t.p.locator("#support-lines a[href^='tel:']").evaluateAll((all) =>
          all.map((a) => a.getAttribute("href"))
        ))
          .join() === "tel:+18775658860,tel:+18888434564,tel:+18664887386",
    "safety: outing and deliberate misgendering can be reported, and the three LGBTQ-friendly hotlines can be called",
  );
  ok(
    await t.p.getByRole("link", {
      name: "Call SafeSport Helpline: 866-200-0796",
    }).getAttribute("href") ===
      "tel:+18662000796",
    "safety: the SafeSport helpline can be called",
  );
  await done(t);

  t = await page(browser, base, fixtures({ session: null }), "#safety");
  await t.p.getByRole("heading", { name: "Safety and conduct" }).waitFor();
  ok(
    await t.p.getByRole("link", { name: "Report to the Center for SafeSport" })
      .isVisible() &&
      await t.p.getByText("Sign in to see the club's report form")
        .isVisible() &&
      await t.p.getByRole("link", { name: "← Back" }).isVisible() &&
      !t.calls.some((c) => !["auth", "client"].includes(c.type)),
    "safety: a visitor sees where to report outside the club",
  );
  await done(t);

  t = await page(
    browser,
    base,
    withSettings(fixtures(), {
      features: { incident_reporting: false, financial_aid_signpost: false },
    }),
    "#account",
  );
  await t.p.locator("#your-data").waitFor();
  ok(
    !(await t.p.locator("a[href='#safety']").count()) &&
      !(await t.p.locator("#financial-aid").count()),
    "safety: turned off, the links and the financial aid note are gone",
  );
  await done(t);

  t = await page(
    browser,
    base,
    withSettings(fixtures(), { financial_aid_email: "aid@example.com" }),
    "#account",
  );
  const aid = t.p.locator("#financial-aid a");
  await aid.waitFor();
  ok(
    await aid.getAttribute("href") ===
      "mailto:aid@example.com?subject=Financial%20aid",
    "account: the financial aid note emails the address set in Setup",
  );
  await done(t);

  const limit =
    "New players can book 3 drop-in practices, including upcoming ones and waitlists. " +
    "To book more, buy a membership on your Account page.";
  t = await page(
    browser,
    base,
    fixtures({
      prices: {
        "p-open": {
          via: "stripe",
          amount: 1500,
          dropins: { used: 2, limit: 3 },
        },
        "p-member": {
          via: "stripe",
          amount: 1500,
          dropins: { used: 3, limit: 3 },
          problem: limit,
        },
      },
    }),
    "#practices",
  );
  const last = t.p.locator("#p-p-open"), over = t.p.locator("#p-p-member");
  await last.waitFor();
  ok(
    /It will be drop-in 3 of 3 for new players/.test(await last.innerText()) &&
      (await over.innerText()).includes(limit) &&
      await over.getByRole("link", { name: "Open Account" }).isVisible(),
    "practices: a new player sees which drop-in this is, and past the limit where to buy a membership",
  );
  await done(t);

  t = await page(browser, base, coachFixtures(), "#coach/setup");
  await openSetup(t.p, "Players");
  const setup = t.p.locator("#safety-setup");
  await setup.getByLabel("Link to the club's incident report form").fill(
    "http://forms.example.com",
  );
  await setup.getByRole("button", { name: "Save safety settings" }).click();
  await t.p.getByText("Use a link that starts with https://.").waitFor();
  await setup.getByLabel("Link to the club's incident report form").fill(form);
  await setup.getByLabel("Email for financial aid requests").fill(
    "aid@example.com",
  );
  await setup.getByLabel(
    "Drop-in practices a new player can book before a membership",
  ).fill("4");
  await setup.getByLabel(
    "Someone is a new player if their first practice is on or after",
  ).fill("2027-02-01");
  await setup.getByRole("button", { name: "Save safety settings" }).click();
  await t.p.getByText("Saved.", { exact: true }).waitFor();
  const saved = await t.p.evaluate(() => window.__FIXTURES.tables.settings[0]);
  ok(
    saved.incident_report_url === form &&
      saved.financial_aid_email === "aid@example.com" &&
      saved.new_player_dropins === 4 && saved.new_player_from === "2027-02-01",
    "setup: an admin saves the report form, the aid address, the drop-in limit and its start day; a plain http link is refused",
  );
  await done(t);

  t = await page(
    browser,
    base,
    coachFixtures({
      members: [ALEX],
      memberStanding: {
        comp_reason: null,
        dropins: { on: true, used: 3, limit: 3, exempt: null, set: null },
      },
    }),
    "#coach/members",
  );
  await t.p.locator("#memberlist").getByText("Alex Park").click();
  await openRow(t.p, "Sign-up access");
  await t.p.getByText("New player: 3 of 3 drop-in practices used.").waitFor();
  await openRow(t.p, "Membership");
  await t.p.locator("#comp_reason").selectOption("scholarship");
  await t.p.getByRole("button", { name: "Give Complimentary" }).click();
  await t.p.getByText("Complimentary given.").waitFor();
  await t.p.locator("#memberlist").getByText("Alex Park").click();
  await openRow(t.p, "Sign-up access");
  await t.p.getByLabel("Counts as a new player").selectOption("No");
  await t.p.getByText("Saved.", { exact: true }).waitFor();
  const log = await t.p.evaluate(() => window.__FIXTURES.log);
  ok(
    log.some(([k, a]) =>
      k === "comp" && a.p_on === true && a.p_grant_reason === "scholarship"
    ) &&
      log.some(([k, a]) => k === "new_player" && a.p_new === false),
    "members: an admin records why someone has Complimentary, and says they are not a new player",
  );
  await done(t);
}

module.exports = { ALEX, testSafety };
