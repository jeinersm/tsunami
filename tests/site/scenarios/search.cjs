// Search (#search): what a player and an admin can find, and that each result opens the right part of its page.
// Called by smoke.cjs.
const { done, ok, page } = require("../harness.cjs");
const { fixtures } = require("../fixtures.cjs");
const { coachFixtures, members } = require("../staff-fixtures.cjs");

const { PAGES } = require("./navigation.cjs");

const EVERY = [
  "tiers",
  "club_notices",
  "incident_reporting",
  "member_feedback",
  "practice_plans",
  "club_events",
  "superlatives",
  "award_jar",
  "board_page",
];
const soon = (days) => new Date(Date.now() + days * 864e5).toISOString();
function filled(fx, on = EVERY) {
  fx.tables.settings[0].features = Object.fromEntries(
    on.map((key) => [key, true]),
  );
  fx.skills = {
    skills: [
      {
        id: "comp-6on5",
        tier: "competitive",
        category: "Team",
        title: "6-on-5 passing",
        summary: "Move the goalie.",
      },
    ],
    statuses: {},
    notes: {},
  };
  fx.plays = [{
    id: "six",
    title: "Four two rotation",
    kind: "steps",
    formation: "6v5",
    body: {
      steps: [{ say: "Go", at: { 1: [10, 20], X1: [30, 40] }, ball: [12, 22] }],
    },
  }];
  fx.plans = {};
  fx.sessions = {
    "p-open": {
      sets: [],
      skills: [],
      minutes: {},
      note: "Bring fins tonight",
      check: false,
    },
  };
  fx.clubEvents = [{
    id: "e-1",
    kind: "social",
    title: "Drag bingo",
    place: "The Lookout",
    starts_at: soon(9),
    ends_at: soon(9.1),
    details: "Bring dollar bills.",
    link_url: null,
    guests_ok: true,
    cancelled: false,
    my_guests: null,
    count: 0,
    names_hidden: false,
    going: [],
    shifts: [],
  }];
  fx.teamNews = [
    {
      id: "n-1",
      title: "New caps are here",
      body: "Pick yours up on deck.",
      expires_on: soon(9).slice(0, 10),
    },
  ];
  fx.pastNews = [{
    id: "n-0",
    posted_on: "2026-06-01",
    title: "June 2026 newsletter",
    body: "The picnic was a hit.",
    link_url: null,
    link_label: null,
    hidden: false,
    newsletter: true,
    pictures: [],
  }];
  return fx;
}
// So that every part of the Account page and Club tools has something to show.
const EVERYTHING_ELSE = {
  vapid: "BPAJtestkey",
  hist: {
    sessions: [],
    payments: [],
    teamup_memberships: [],
    totals: {
      came: 5,
      late_cancels: 0,
      no_shows: 0,
      cancelled: 0,
      from_teamup: 0,
      paid_cents: 0,
      refunded_cents: 0,
    },
  },
  voting: {
    as_of: "2027-01-12",
    quorum_pct: 40,
    voters: 0,
    quorum: 0,
    members: [],
  },
  coachOwed: [{
    signup_id: "s-owed",
    user_id: "22222222-0000-0000-0000-000000000002",
    name: "Alex Park",
    email: "alex@example.test",
    practice_id: "p-past",
    label: "MLK Pool, Friday Dec 11",
    starts_at: soon(-9),
    amount_cents: 1500,
    owed_since: soon(-8),
    added_by_name: "Jamie Rivera",
    card_ok: false,
  }],
  treasurerSummary: {
    gross_cents: 0,
    refunds_cents: 0,
    manual_cents: 0,
    recorded_stripe_fees_cents: 0,
    estimated_missing_fees_cents: 0,
    charges_without_fee: 0,
    net_app_cents: 0,
    bank_payout_cents: 0,
    payouts_live: false,
    complimentary_players: 0,
    complimentary_visits: 0,
    complimentary_value_cents: 0,
  },
};
const boardFigures = (p) =>
  p.addInitScript(() => {
    const month = (at) => ({
      month: at,
      through: at.slice(0, 8) + "28",
      money: null,
      practices: 1,
      visits: 9,
      people: 9,
      new_players: 1,
      came_again: 1,
      costs: { practices: 1, missing: 1, cents: 0 },
    });
    window.__FIXTURES.boardSummary = () => ({
      finished: true,
      teamup_through: null,
      good_thing: null,
      months: ["2026-12-01", "2026-11-01", "2025-12-01"].map(month),
    });
  });
const results = (t) => t.p.locator("#search-list a");
const titles = (t) => results(t).locator("b").allInnerTexts();
async function look(t, text) {
  await t.p.locator("#search_box").fill(text);
  await t.p.locator("#search-list [role=status]", { hasText: /result|^$/ })
    .first().waitFor({ state: "attached" });
}
const arrived = (t) => t.p.locator(".found").first();

async function testSearch({ browser, base }) {
  let t = await page(browser, base, filled(fixtures()), "#practices");
  await t.p.getByRole("link", { name: "Search", exact: true }).click();
  await t.p.locator("#search_box").waitFor();
  ok(
    await t.p.evaluate(() => document.activeElement?.id === "search_box"),
    "search: the magnifying glass opens Search with the cursor in the box",
  );
  await t.p.getByRole("button", { name: "eggbeater" }).click();
  await results(t).first().waitFor();
  ok(
    await t.p.locator("#search_box").inputValue() === "eggbeater",
    "search: an example fills in the box",
  );

  await look(t, "man up");
  ok(
    (await titles(t)).includes("6-on-5 passing"),
    "search: other words for the same thing are found, as in the other search boxes",
  );
  await look(t, "fins");
  ok(
    await results(t).count() === 1,
    "search: a practice is found by what its plan says",
  );
  await results(t).click();
  await t.p.locator("#p-p-open").waitFor();
  ok(
    t.p.url().endsWith("#practice-p-open"),
    "search: a practice opens on the practices page",
  );
  await t.p.goBack();
  await results(t).first().waitFor();
  ok(
    await t.p.locator("#search_box").inputValue() === "fins",
    "search: going back keeps what was typed",
  );

  for (
    const [typed, title, page] of [
      ["dollar bills", "Drag bingo", "#events"],
      ["new caps", "New caps are here", "#news"],
      ["picnic hit", "June 2026 newsletter", "#past-news"],
      ["6-on-5 passing", "6-on-5 passing", "#skills/comp-6on5"],
      ["monkey middle", "Monkey in the middle", "#sets/drills"],
      ["inchworm", "Inchworm", "#at-home"],
      ["shot clock", "Shot clock", "#new-player/words"],
      ["kickout corner", "Exclusion", "#new-player/whistles"],
      ["pick fair", "What makes a pick fair?", "#rules/ask"],
    ]
  ) {
    await look(t, typed);
    await results(t).filter({ has: t.p.getByText(title, { exact: true }) })
      .first().click();
    await arrived(t).waitFor();
    // The page opens, then scrolls to what was found. It can draw once more and scroll again, so look it up each time.
    const inView = await t.p.waitForFunction(
      () => {
        const el = document.querySelector(".found");
        return el instanceof HTMLElement &&
          el.getBoundingClientRect().top < innerHeight && !!el.offsetParent;
      },
      null,
      { timeout: 5000 },
    ).then(() => true, () => false);
    ok(
      t.p.url().endsWith(page) &&
        (await arrived(t).innerText()).startsWith(title) && inView,
      "search: “" + typed + "” opens " + page + " at " + title,
    );
    await t.p.goBack();
    await results(t).first().waitFor();
  }
  // The guide opens with the signal already chosen. Choosing it a moment later moved everything below it.
  await look(t, "kickout corner");
  await t.p.evaluate(() => {
    const seen = new Set();
    window.__chosen = new Promise((done) => {
      const frame = () => {
        const on = document.querySelector(
          '[aria-label="Signal"] [aria-pressed=true]',
        );
        if (on) seen.add(on.textContent);
        if (on && document.querySelector(".found")) done([...seen].join());
        else requestAnimationFrame(frame);
      };
      requestAnimationFrame(frame);
    });
  });
  await results(t).filter({ has: t.p.getByText("Exclusion", { exact: true }) })
    .first().click();
  await arrived(t).waitFor();
  const chosen = await t.p.evaluate(() => window.__chosen);
  ok(
    chosen === "Exclusion",
    "search: a signal is already chosen when its page first shows: " + chosen,
  );
  await t.p.goBack();
  await results(t).first().waitFor();
  await look(t, "two whistles");
  await results(t).filter({ hasText: "Two referees, two whistles" }).first()
    .click();
  await t.p.locator(".guide-ask", { hasText: "Two referees, two whistles" })
    .waitFor();
  ok(
    t.p.url().endsWith("#rules/referee/two-whistles"),
    "search: a play in the rules guide opens at that play",
  );
  await t.p.goBack();
  await results(t).first().waitFor();
  await look(t, "inchwrom");
  ok(
    /No exact match/.test(await t.p.locator("#search-list").innerText()) &&
      (await titles(t)).includes("Inchworm"),
    "search: a typo finds similar names, and says so",
  );
  await look(t, "dryland");
  const land = await results(t).evaluateAll((links) =>
    links.map((a) => a.getAttribute("href"))
  );
  ok(
    land.includes("#at-home") &&
      !(land.indexOf("#sets") + 1 &&
        land.indexOf("#sets") < land.indexOf("#at-home")) &&
      !land.some((href) => href.startsWith("#sets/")),
    "search: dryland leads to Train at home before Swim sets, and not to sets that are only for practice plans: " +
      land.join(" "),
  );
  await look(t, "practice");
  const all = t.p.getByRole("button", { name: /^Show all \d+ in Pages/ });
  await all.click();
  ok(
    !await all.count() &&
      await t.p.getByRole("region", { name: "Pages" }).locator("a").count() > 5,
    "search: a long group opens to show all of it",
  );
  await look(t, "Alex Park");
  await t.p.getByText("Nothing matches “Alex Park”").waitFor();
  await look(t, "discount codes");
  ok(
    !(await titles(t)).includes("Discount codes") &&
      !t.calls.some((c) => c.name === "staff_find_players"),
    "search: a player finds no other players and nothing in Club tools",
  );
  await done(t);

  // On a slow connection the page opens a while after the tap, and still goes to what was found.
  t = await page(browser, base, filled(fixtures()), "#search");
  await t.p.locator("#search_box").waitFor();
  await t.p.route(/new-player\.js/, async (r) => {
    await new Promise((done) => setTimeout(done, 2500));
    await r.continue();
  });
  await look(t, "shot clock");
  await results(t).filter({ has: t.p.getByText("Shot clock", { exact: true }) })
    .first().click();
  await t.p.locator("dt.found").waitFor();
  ok(
    await t.p.locator("dt.found").evaluate((el) =>
      el.getBoundingClientRect().top < innerHeight
    ),
    "search: a page that is slow to open still goes to what was found",
  );
  await done(t);

  // What is switched off isn't found.
  t = await page(browser, base, filled(fixtures(), []), "#search");
  await t.p.locator("#search_box").waitFor();
  await look(t, "award jar");
  ok(
    !(await titles(t)).includes("Award jar"),
    "search: a page that is switched off isn't found",
  );
  await done(t);

  // Signed out, it asks them to sign in.
  t = await page(browser, base, { ...fixtures(), session: null }, "#search");
  await t.p.getByRole("button", { name: "Sign in", exact: true }).first()
    .waitFor();
  ok(
    !await t.p.locator("#search_box, .find").count(),
    "search: someone signed out doesn't see it",
  );
  await done(t);

  // An admin finds members, and each part of every page is where Search says it is.
  const staff = filled(coachFixtures({ members }));
  staff.findPlayers = [{
    id: "44444444-0000-0000-0000-000000000004",
    first_name: "Casey",
    last_name: "Ng",
  }];
  t = await page(browser, base, staff, "#search");
  await t.p.locator("#search_box").waitFor();
  await look(t, "casey");
  await t.p.getByRole("region", { name: "Members" }).getByRole("link", {
    name: /Casey Ng/,
  }).click();
  await t.p.getByRole("dialog").getByText("Casey Ng").first().waitFor();
  ok(
    t.p.url().endsWith("#coach/members"),
    "search: an admin finds a member by name, and it opens their page",
  );
  await t.p.keyboard.press("Escape");
  await done(t);

  // Several tabs at once, since there are many parts.
  const full = { ...staff, ...EVERYTHING_ELSE };
  full.tables.profiles[0].card_charge_ok_at = "2026-12-01T00:00:00Z";
  const tabs = await Promise.all(
    Array.from(
      { length: 6 },
      () => page(browser, base, full, "#search", "", boardFigures),
    ),
  );
  await Promise.all(tabs.map((x) => x.p.locator("#search_box").waitFor()));
  const parts = await tabs[0].p.evaluate(async () => {
    const { pages } = await import("./search-index.js?v=__BUILD__");
    return pages().filter((x) => x.at).map(({ title, sub, at }) => ({
      title,
      sub,
      at,
    }));
  });
  // Every page in navigation.cjs can be found, by the name at the top of it. One practice's page, and hello, which opens
  // from a link in an email, are left out.
  const listed = await tabs[0].p.evaluate(async () => {
    const { pages } = await import("./search-index.js?v=__BUILD__");
    return pages().filter((x) => !x.at).map(({ title, href }) => ({
      title,
      href,
    }));
  });
  const unnamed = PAGES.filter(([hash]) =>
    hash !== "hello" && !hash.includes("/")
  ).filter(([hash, , , title]) => {
    const name = title?.replace(/ (The \w+|High Tide)$/, "");
    return !listed.some((x) =>
      x.href === "#" + hash && (!name || x.title === name)
    );
  });
  ok(
    !unnamed.length,
    "search: every page can be found by its own name" +
      (unnamed.length
        ? ": not " +
          unnamed.map(([hash, , , title]) => title || hash).join("; ")
        : ""),
  );
  const lost = [], left = [...parts];
  await Promise.all(tabs.map(async (tab) => {
    for (let next = left.shift(); next; next = left.shift()) {
      const { title, sub, at } = next;
      await look(tab, title);
      const link = tab.p.locator("#search-list a").filter({
        hasText: title + sub,
      }).first();
      const more = tab.p.getByRole("button", { name: /^Show all/ });
      while (!await link.count() && await more.count()) {
        await more.first().click();
      }
      await link.click();
      const there = await arrived(tab).waitFor({ timeout: 5000 }).then(() =>
        arrived(tab).innerText({ timeout: 2000 })
      )
        .catch(() => "");
      if (!there.startsWith(at)) lost.push(title + " (" + sub + ")");
      await tab.p.evaluate(() => location.hash = "#search");
      await tab.p.locator("#search_box").waitFor();
    }
  }));
  ok(
    parts.length > 30 && !lost.length,
    "search: every part of a page it lists is on that page" +
      (lost.length ? ": not " + lost.join("; ") : ""),
  );
  // Each tab ends on whichever part it got to last, so none of them gets a picture.
  for (const tab of tabs) await done(tab, { picture: false });
}
module.exports = { testSearch };
