// What the app dresses up for: Pride in June, Splish, Montreal and a player's first practice (site/seasonal.js).
// Called by smoke.cjs.
const fs = require("fs");
const path = require("path");
const { done, ok, page, SITE } = require("../harness.cjs");
const { fixtures, signup } = require("../fixtures.cjs");

const RealDate = Date;
// The fixtures' practices are dated from now, so they are built, and the page opened, at the same moment.
async function openAt(browser, base, iso, over = {}, { features = {}, going = 0, hash = "" } = {}) {
  const now = RealDate.parse(iso);
  let fx;
  globalThis.Date = class extends RealDate {
    constructor(...args) {
      super(...(args.length ? args : [now]));
    }
    static now() {
      return now;
    }
  };
  try {
    fx = fixtures({
      prices: { "p-free": { via: "free", amount: 0 } },
      claims: {
        field: signup("s-free", null, {
          status: "confirmed",
          paid_via: "free",
          amount_cents: 0,
          hold_expires_at: null,
        }),
      },
      ...over,
    });
  } finally {
    globalThis.Date = RealDate;
  }
  fx.tables.settings[0].features = features;
  if (going) {
    fx.tables.practice_signup_counts = [
      { practice_id: "p-member", field_taken: going, goalie_taken: 0, field_waitlist: 0, goalie_waitlist: 0 },
    ];
  }
  const files = [];
  const t = await page(browser, base, fx, hash, "", async (p) => {
    p.on("request", (r) => files.push(new URL(r.url()).pathname));
    await p.clock.setFixedTime(new RealDate(now));
  });
  await t.p.locator(hash === "#account" ? "#your-data" : "#p-p-open").waitFor();
  return Object.assign(t, { files });
}

const show = (over) => ({
  id: "splish",
  kind: "social",
  title: "Splish 2027",
  place: "Oasis",
  starts_at: "2027-05-09T03:00:00Z", // Saturday, May 8, 8 PM Pacific
  ends_at: "2027-05-09T06:00:00Z",
  details: "",
  link_url: "https://tickets.test/splish",
  guests_ok: true,
  cancelled: false,
  my_guests: null,
  count: 0,
  going: [],
  shifts: [],
  ...over,
});
const trip = (over) => ({
  id: "igla",
  name: "IGLA Montreal",
  starts_on: "2027-07-29",
  ends_on: "2027-08-08",
  is_big: true,
  golden_gate_from: "2027-07-26",
  pool_name: null,
  response_due_on: "2027-06-20",
  answers_open: true,
  ...over,
});
const roster = (over) => trip({ my_status: "spot", my_cap: 7, ...over });
const words = async (t, id) => (await t.p.locator(id).innerText()).replace(/\s+/g, " ").trim();
const subtitle = (t) => t.p.locator(".brand small").textContent();
const root = (t, name) => t.p.locator("html").evaluate((el, n) => el.classList.contains(n), name);
const has = (t, id) => t.p.locator(id).count();

async function testSeasonal({ browser, base }) {
  const at = (iso, over, more) => openAt(browser, base, iso, over, more);

  // Nothing on: none of it is downloaded.
  let t = await at("2027-03-10T18:00:00Z");
  ok(
    !t.files.some((f) => f.includes("seasonal")) && await subtitle(t) === "Practice signup",
    "seasonal: on an ordinary day none of it is downloaded",
  );
  await done(t);

  // Every picture seasonal.css names can be drawn, not only fetched.
  const pictures = [
    ...new Set(
      [...fs.readFileSync(path.join(SITE, "seasonal.css"), "utf8").matchAll(/url\("([^"]+)"\)/g)].map((m) => m[1]),
    ),
  ];
  t = await at("2027-06-08T18:00:00Z");
  const broken = await t.p.evaluate(async (all) => {
    const bad = [];
    for (const src of all) {
      const img = new Image();
      img.src = src;
      await img.decode().catch(() => bad.push(src));
    }
    return bad;
  }, pictures);
  ok(pictures.length === 6 && !broken.length, "seasonal: all 6 pictures can be drawn: " + (broken.join(", ") || "yes"));
  await done(t);

  // Pride: all of June, Pacific time.
  t = await at("2027-06-01T07:00:00Z", {}, { going: 9 });
  await t.p.locator("html.pride").waitFor({ state: "attached" });
  const water = await t.p.locator("#p-p-member .filling i").evaluate((el) => getComputedStyle(el).backgroundImage);
  ok(water.includes("rainbow-water.svg") && await subtitle(t) === "Happy Pride", "Pride: rainbow water from June 1");
  await t.p.locator("#p-p-free").getByRole("button", { name: "Reserve a field spot" }).click();
  const wave = t.p.locator(".just-in > .wave");
  await wave.waitFor();
  ok(
    (await wave.evaluate((el) => getComputedStyle(el).backgroundImage)).includes("rainbow-wave.svg"),
    'Pride: the wave on "You\'re in!" is a rainbow',
  );
  await t.p.goto(base + "/#account");
  await t.p.locator("#your-data").waitFor();
  ok(!await root(t, "pride") && await subtitle(t) === "Practice signup", "Pride: Account keeps its usual look");
  await done(t);
  t = await at("2027-06-01T06:59:00Z");
  ok(!await root(t, "pride"), "Pride: not on May 31");
  await done(t);

  // Splish: a card from three weeks before, dressed up in the week of the show.
  const clubEvents = [show()], on = { features: { club_events: true } };
  t = await at("2027-04-20T18:00:00Z", { clubEvents }, on);
  await t.p.locator("#splish-card").waitFor();
  ok(
    await words(t, "#splish-card") ===
        "Splish is Saturday, May 8 Our drag show, 8:00 PM at Oasis. Tickets and info See who's going" &&
      await t.p.getByRole("link", { name: "Tickets and info" }).getAttribute("href") ===
        "https://tickets.test/splish" &&
      !await root(t, "splish") && await subtitle(t) === "Practice signup",
    "Splish: three weeks before, a card with the date and the ticket link: " + await words(t, "#splish-card"),
  );
  ok(!await has(t, "#next-club-event"), "Splish: the next event card doesn't repeat it");
  await done(t);
  t = await at("2027-05-04T18:00:00Z", { clubEvents }, on);
  await t.p.locator("html.splish").waitFor({ state: "attached" });
  ok(
    /^Splish is Saturday Our/.test(await words(t, "#splish-card")) && await subtitle(t) === "Splish week",
    "Splish: sequins and the day's name in the week of the show",
  );
  await t.p.locator("#p-p-free").getByRole("button", { name: "Reserve a field spot" }).click();
  await t.p.locator(".just-in > .wave").waitFor();
  ok(
    (await t.p.locator(".just-in > .wave").evaluate((el) => getComputedStyle(el).backgroundImage))
      .includes("curtain.svg"),
    'Splish: a curtain on "You\'re in!"',
  );
  await done(t);
  t = await at("2027-05-08T18:00:00Z", { clubEvents }, on);
  await t.p.locator("#splish-card").waitFor();
  ok(/^Splish is tonight/.test(await words(t, "#splish-card")), "Splish: tonight");
  await done(t);
  for (
    const [why, iso, event, more] of [
      ["22 days before", "2027-04-16T18:00:00Z", show(), on],
      ["once it is over", "2027-05-09T06:30:00Z", show(), on],
      ["when it is canceled", "2027-05-04T18:00:00Z", show({ cancelled: true }), on],
      ["while Club events is off", "2027-05-04T18:00:00Z", show(), {}],
    ]
  ) {
    t = await at(iso, { clubEvents: [event] }, more);
    ok(!await has(t, "#splish-card") && !await root(t, "splish"), "Splish: nothing " + why);
    await done(t);
  }

  // Montreal: a countdown from eight weeks before, then the tournament week.
  t = await at("2027-07-13T18:00:00Z", {
    tournaments: [roster({ my_payment: "due", my_pay_by: "2027-07-20" })],
  });
  await t.p.locator("#montreal-card").waitFor();
  ok(
    await words(t, "#montreal-card") ===
      "Montreal in 16 days You're on the roster. You're wearing cap 7. Pay your tournament fee by July 20. " +
        "Check the expiration date on your passport. Open tournament",
    "Montreal: someone on the roster sees what is left to do: " + await words(t, "#montreal-card"),
  );
  await done(t);
  t = await at("2027-07-16T18:00:00Z", { tournaments: [roster({ my_payment: "paid" })] });
  await t.p.locator("#montreal-card").waitFor();
  ok(
    !/fee/.test(await words(t, "#montreal-card")) && await subtitle(t) === "Montreal in 13 days",
    "Montreal: no fee line once it is paid, and the countdown is in the header for the last two weeks",
  );
  await done(t);
  t = await at("2027-06-10T18:00:00Z", { tournaments: [trip()] });
  await t.p.locator("#montreal-card").waitFor();
  ok(
    await words(t, "#montreal-card") === "Montreal in 49 days Answer by June 20 if you want to play. Answer",
    "Montreal: someone who hasn't answered is asked to",
  );
  await done(t);
  t = await at("2027-07-27T18:00:00Z", { tournaments: [trip({ my_answer: "no", answers_open: false })] });
  await t.p.locator("#montreal-card").waitFor();
  ok(
    await words(t, "#montreal-card") === "Allez, Tsunami! IGLA Montreal, July 29 to August 8. Open tournament" &&
      await subtitle(t) === "Bonjour, Montreal" && await root(t, "gate"),
    "Montreal: everyone sees the tournament week",
  );
  await done(t);
  for (
    const [why, iso, one] of [
      ["for someone who said no", "2027-07-13T18:00:00Z", trip({ my_answer: "no" })],
      ["57 days before", "2027-06-02T18:00:00Z", trip()],
      ["the day after", "2027-08-09T18:00:00Z", trip()],
      ["for a tournament somewhere else", "2027-07-27T18:00:00Z", trip({ name: "Bay Open" })],
    ]
  ) {
    t = await at(iso, { tournaments: [one] });
    await t.p.waitForFunction(() => window.__CALLS.some((c) => c.name === "tournament_calendar"));
    await t.p.waitForTimeout(200);
    ok(!await has(t, "#montreal-card"), "Montreal: no card " + why);
    await done(t);
  }

  // Splish and Montreal at once: whichever comes first.
  t = await at("2027-07-13T18:00:00Z", {
    clubEvents: [show({ starts_at: "2027-07-25T03:00:00Z", ends_at: "2027-07-25T06:00:00Z" })],
    tournaments: [roster()],
  }, on);
  await t.p.locator("#splish-card").waitFor();
  await t.p.waitForTimeout(200);
  ok(await has(t, ".seasonal") === 1, "seasonal: one event card at a time, the sooner one");
  await done(t);

  // A first practice: a card for the player, and a narwhal on pull to refresh.
  t = await at("2027-02-10T18:00:00Z", { season: { on: true, milestone: null, recap: null, first: true } });
  await t.p.locator("#first-practice").waitFor();
  ok(
    /^You're a narwhal now First practice done\. (See you .+|Sign up for your next one below)\.$/
      .test(await words(t, "#first-practice")) &&
      await root(t, "first-week") &&
      await subtitle(t) === "Practice signup",
    "first practice: a card for a week: " + await words(t, "#first-practice"),
  );
  await done(t);
}
module.exports = { testSeasonal, openAt, show, trip, roster };
