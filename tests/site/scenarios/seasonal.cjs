// What the app dresses up for: Pride in June, Splish, Montreal, holidays, milestones, a birthday and a first practice (site/seasonal.js).
// Called by smoke.cjs.
const fs = require("fs");
const path = require("path");
const { done, ok, page, SITE } = require("../harness.cjs");
const { fixtures, ME, signup } = require("../fixtures.cjs");

const RealDate = Date;
// The fixtures' practices are dated from now, so they are built, and the page opened, at the same moment.
async function openAt(
  browser,
  base,
  iso,
  over = {},
  { features = {}, going = 0, hash = "", mine, birthday, before } = {},
) {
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
  if (mine) fx.tables.signups.push(mine);
  if (birthday !== undefined) fx.tables.profiles[0].birthday = birthday;
  if (going) {
    fx.tables.practice_signup_counts = [
      {
        practice_id: "p-member",
        field_taken: going,
        goalie_taken: 0,
        field_waitlist: 0,
        goalie_waitlist: 0,
      },
    ];
  }
  const files = [];
  const t = await page(browser, base, fx, hash, "", async (p) => {
    p.on("request", (r) => files.push(new URL(r.url()).pathname));
    await p.clock.setFixedTime(new RealDate(now));
    await before?.(p);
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
const words = async (t, id) =>
  (await t.p.locator(id).innerText()).replace(/\s+/g, " ").trim();
const subtitle = (t) => t.p.locator(".brand small").textContent();
const root = (t, name) =>
  t.p.locator("html").evaluate((el, n) => el.classList.contains(n), name);
const has = (t, id) => t.p.locator(id).count();

async function testSeasonal({ browser, base }) {
  const at = (iso, over, more) => openAt(browser, base, iso, over, more);

  // Nothing on: none of it is downloaded.
  let t = await at("2027-03-10T18:00:00Z");
  ok(
    !t.files.some((f) => f.includes("seasonal")) &&
      await subtitle(t) === "Team app",
    "seasonal: on an ordinary day none of it is downloaded",
  );
  await done(t);

  // Every picture seasonal.css names can be drawn, not only fetched.
  const pictures = [
    ...new Set(
      [
        ...fs.readFileSync(path.join(SITE, "seasonal.css"), "utf8").matchAll(
          /url\("([^"]+)"\)/g,
        ),
      ].map((m) => m[1]),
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
  ok(
    pictures.length === 25 && !broken.length,
    "seasonal: all 25 pictures can be drawn: " + (broken.join(", ") || "yes"),
  );
  await done(t);

  // Pride: all of June, Pacific time.
  t = await at("2027-06-01T07:00:00Z", {}, { going: 9 });
  await t.p.locator("html.pride").waitFor({ state: "attached" });
  const water = await t.p.locator("#p-p-member .filling i").evaluate((el) =>
    getComputedStyle(el).backgroundImage
  );
  ok(
    water.includes("rainbow-water.svg") && await subtitle(t) === "Happy Pride",
    "Pride: rainbow water from June 1",
  );
  await t.p.locator("#p-p-free").getByRole("button", {
    name: "Reserve a field spot",
  }).click();
  const wave = t.p.locator(".just-in > .wave");
  await wave.waitFor();
  ok(
    (await wave.evaluate((el) => getComputedStyle(el).backgroundImage))
      .includes("rainbow-wave.svg"),
    'Pride: the wave on "You\'re in!" is a rainbow',
  );
  await t.p.goto(base + "/#account");
  await t.p.locator("#your-data").waitFor();
  ok(
    !await root(t, "pride") && await subtitle(t) === "Team app",
    "Pride: Account keeps its usual look",
  );
  await done(t);
  t = await at("2027-06-01T06:59:00Z");
  ok(!await root(t, "pride"), "Pride: not on May 31");
  await done(t);

  // Splish: a card from three weeks before, dressed up in the week of the show.
  const clubEvents = [show()], on = { features: { club_events: true } };
  t = await at("2027-04-17T18:00:00Z", { clubEvents }, on);
  await t.p.locator("#splish-card").waitFor();
  ok(
    await words(t, "#splish-card") ===
        "Splish is Saturday, May 8 Our drag show, 8:00 PM at Oasis. Tickets and info See who's going" &&
      await t.p.getByRole("link", { name: "Tickets and info" }).getAttribute(
          "href",
        ) ===
        "https://tickets.test/splish" &&
      !await root(t, "splish") && await subtitle(t) === "Team app",
    "Splish: three weeks before, a card with the date and the ticket link: " +
      await words(t, "#splish-card"),
  );
  ok(
    !await has(t, "#next-club-event"),
    "Splish: the next event card doesn't repeat it",
  );
  await done(t);
  t = await at("2027-05-04T18:00:00Z", { clubEvents }, on);
  await t.p.locator("html.splish").waitFor({ state: "attached" });
  ok(
    /^Splish is Saturday Our/.test(await words(t, "#splish-card")) &&
      await subtitle(t) === "Splish week",
    "Splish: sequins and the day's name in the week of the show",
  );
  await t.p.locator("#p-p-free").getByRole("button", {
    name: "Reserve a field spot",
  }).click();
  await t.p.locator(".just-in > .wave").waitFor();
  ok(
    (await t.p.locator(".just-in > .wave").evaluate((el) =>
      getComputedStyle(el).backgroundImage
    ))
      .includes("curtain.svg"),
    'Splish: a curtain on "You\'re in!"',
  );
  await done(t);
  t = await at("2027-05-08T18:00:00Z", { clubEvents }, on);
  await t.p.locator("#splish-card").waitFor();
  ok(
    /^Splish is tonight/.test(await words(t, "#splish-card")),
    "Splish: tonight",
  );
  await done(t);
  for (
    const [why, iso, event, more] of [
      ["22 days before", "2027-04-16T18:00:00Z", show(), on],
      ["once it is over", "2027-05-09T06:30:00Z", show(), on],
      [
        "when it is canceled",
        "2027-05-04T18:00:00Z",
        show({ cancelled: true }),
        on,
      ],
      ["while Team events is off", "2027-05-04T18:00:00Z", show(), {}],
    ]
  ) {
    t = await at(iso, { clubEvents: [event] }, more);
    ok(
      !await has(t, "#splish-card") && !await root(t, "splish"),
      "Splish: nothing " + why,
    );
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
    "Montreal: someone on the roster sees what is left to do: " +
      await words(t, "#montreal-card"),
  );
  await done(t);
  t = await at("2027-07-16T18:00:00Z", {
    tournaments: [roster({ my_payment: "paid" })],
  });
  await t.p.locator("#montreal-card").waitFor();
  ok(
    !/fee/.test(await words(t, "#montreal-card")) &&
      await subtitle(t) === "Montreal in 13 days",
    "Montreal: no fee line once it is paid, and the countdown is in the header for the last two weeks",
  );
  await done(t);
  t = await at("2027-06-10T18:00:00Z", { tournaments: [trip()] });
  await t.p.locator("#montreal-card").waitFor();
  ok(
    await words(t, "#montreal-card") ===
      "Montreal in 49 days Answer by June 20 if you want to play. Answer",
    "Montreal: someone who hasn't answered is asked to",
  );
  await done(t);
  t = await at("2027-07-27T18:00:00Z", {
    tournaments: [trip({ my_answer: "no", answers_open: false })],
  });
  await t.p.locator("#montreal-card").waitFor();
  ok(
    await words(t, "#montreal-card") ===
        "Allez, Tsunami! IGLA Montreal, July 29 to August 8. Open tournament" &&
      await subtitle(t) === "Bonjour, Montreal" && await root(t, "gate"),
    "Montreal: everyone sees the tournament week",
  );
  await done(t);
  for (
    const [why, iso, one] of [
      [
        "for someone who said no",
        "2027-07-13T18:00:00Z",
        trip({ my_answer: "no" }),
      ],
      ["57 days before", "2027-06-02T18:00:00Z", trip()],
      ["the day after", "2027-08-09T18:00:00Z", trip()],
      [
        "for a tournament somewhere else",
        "2027-07-27T18:00:00Z",
        trip({ name: "Bay Open" }),
      ],
    ]
  ) {
    t = await at(iso, { tournaments: [one] });
    await t.p.waitForFunction(() =>
      window.__CALLS.some((c) => c.name === "tournament_calendar")
    );
    await t.p.waitForTimeout(200);
    ok(!await has(t, "#montreal-card"), "Montreal: no card " + why);
    await done(t);
  }

  // Splish and Montreal at once: whichever comes first.
  t = await at("2027-07-13T18:00:00Z", {
    clubEvents: [
      show({
        starts_at: "2027-07-25T03:00:00Z",
        ends_at: "2027-07-25T06:00:00Z",
      }),
    ],
    tournaments: [roster()],
  }, on);
  await t.p.locator("#splish-card").waitFor();
  await t.p.waitForTimeout(200);
  ok(
    await has(t, ".seasonal") === 1,
    "seasonal: one event card at a time, the sooner one",
  );
  await done(t);

  // A first practice: a card for the player, and a narwhal on pull to refresh.
  t = await at("2027-02-10T18:00:00Z", {
    season: { on: true, milestone: null, recap: null, first: true },
  });
  await t.p.locator("#first-practice").waitFor();
  ok(
    /^You're a narwhal now First practice done\. (See you .+|Sign up for your next one below)\.$/
      .test(await words(t, "#first-practice")) &&
      await root(t, "first-week") &&
      await subtitle(t) === "Team app",
    "first practice: a card for a week: " + await words(t, "#first-practice"),
  );
  await done(t);

  // Holidays dress the header, Pacific time.
  const looks = [
    "trans-day",
    "eurovision",
    "dore",
    "folsom",
    "rainbow",
    "halloween",
    "easter",
    "ribbon",
    "lesbian",
    "bi",
    "rings",
  ];
  const look = (x) =>
    x.p.locator("html").evaluate(
      (el, all) => all.filter((n) => el.classList.contains(n)).join(),
      looks,
    );
  const bar = (x) =>
    x.p.locator('meta[name="theme-color"]').first().getAttribute("content");
  for (
    const [iso, name, label] of [
      ["2027-03-22T18:00:00Z", "easter", "Hunky Jesus week"],
      ["2027-03-28T18:00:00Z", "easter", "Hunky Jesus week"], // three days into the next one's week
      ["2027-03-29T18:00:00Z", "trans-day", "Trans Visibility Week"],
      ["2027-04-04T18:00:00Z", "trans-day", "Trans Visibility Week"], // so it runs on, for seven days in all
      ["2028-04-16T18:00:00Z", "easter", "Hunky Jesus week"],
      ["2027-04-01T06:00:00Z", "trans-day", "Trans Visibility Week"],
      ["2027-04-20T18:00:00Z", "lesbian", "Lesbian Visibility"],
      ["2027-04-26T18:00:00Z", "lesbian", "Lesbian Visibility"],
      ["2038-04-25T18:00:00Z", "easter", "Hunky Jesus week"], // the latest Easter there is
      ["2038-05-02T18:00:00Z", "lesbian", "Lesbian Visibility"],
      ["2027-05-09T18:00:00Z", "eurovision", "Douze points"],
      ["2027-05-15T18:00:00Z", "eurovision", "Douze points"],
      ["2027-05-16T18:00:00Z", "rainbow", "Harvey Milk Day"],
      ["2027-05-22T18:00:00Z", "rainbow", "Harvey Milk Day"],
      ["2027-06-20T18:00:00Z", "rings", "Marriage Equality"],
      ["2027-06-26T18:00:00Z", "rings", "Marriage Equality"],
      ["2027-07-19T18:00:00Z", "dore", "Dore Alley week"],
      ["2027-07-25T18:00:00Z", "dore", "Dore Alley week"],
      // Four in a row, each pushed on by the one before.
      ["2027-09-17T18:00:00Z", "bi", "Bi Visibility Week"],
      ["2027-09-23T18:00:00Z", "bi", "Bi Visibility Week"],
      ["2027-09-24T18:00:00Z", "folsom", "Folsom week"],
      ["2027-09-26T18:00:00Z", "folsom", "Folsom week"],
      ["2027-09-30T18:00:00Z", "folsom", "Folsom week"],
      ["2027-10-01T18:00:00Z", "rainbow", "Castro Street Fair"],
      ["2027-10-07T18:00:00Z", "rainbow", "Castro Street Fair"],
      ["2027-10-08T18:00:00Z", "rainbow", "Coming Out Day"],
      ["2027-10-14T18:00:00Z", "rainbow", "Coming Out Day"],
      ["2027-10-25T18:00:00Z", "halloween", "Happy Halloween"],
      ["2027-11-01T06:00:00Z", "halloween", "Happy Halloween"],
      ["2027-11-14T18:00:00Z", "trans-day", "Remembrance"],
      ["2027-11-20T18:00:00Z", "trans-day", "Remembrance"],
      ["2027-11-25T18:00:00Z", "ribbon", "World AIDS Day"],
      ["2027-12-01T18:00:00Z", "ribbon", "World AIDS Day"],
    ]
  ) {
    t = await at(iso);
    await t.p.locator("html." + name).waitFor({ state: "attached" });
    ok(
      await look(t) === name && await subtitle(t) === label,
      "holidays: " + label + " on " + iso.slice(0, 10),
    );
    if (iso.startsWith("2027-09-26")) {
      ok(
        await bar(t) === "#161413",
        "holidays: the phone's status bar matches the leather",
      );
      await t.p.goto(base + "/#account");
      await t.p.locator("#your-data").waitFor();
      ok(
        await look(t) === "" && await bar(t) === "#436e5b" &&
          await subtitle(t) === "Team app",
        "holidays: Account keeps its usual look",
      );
    }
    await done(t);
  }
  for (
    const iso of [
      "2027-03-21T18:00:00Z",
      "2027-04-05T18:00:00Z",
      "2027-04-19T18:00:00Z",
      "2027-04-27T18:00:00Z",
      "2027-05-08T18:00:00Z",
      "2027-05-23T18:00:00Z",
      "2027-07-18T18:00:00Z",
      "2027-07-26T18:00:00Z",
      "2027-09-16T18:00:00Z",
      "2027-10-24T18:00:00Z",
      "2027-10-15T18:00:00Z",
      "2027-11-01T18:00:00Z",
      "2027-11-13T18:00:00Z",
      "2027-11-21T18:00:00Z",
      "2027-11-24T18:00:00Z",
      "2027-12-02T18:00:00Z",
    ]
  ) {
    t = await at(iso);
    await t.p.waitForTimeout(200);
    ok(
      await look(t) === "" && await subtitle(t) === "Team app",
      "holidays: nothing on " + iso.slice(0, 10),
    );
    await done(t);
  }
  // A big tournament's week keeps its orange header; the name of the day still shows.
  t = await at("2027-10-31T18:00:00Z", {
    tournaments: [
      trip({
        name: "Bay Open",
        starts_on: "2027-11-02",
        ends_on: "2027-11-04",
        golden_gate_from: "2027-10-29",
      }),
    ],
  });
  await t.p.locator("html.gate").waitFor({ state: "attached" });
  await t.p.waitForFunction(() =>
    document.querySelector(".brand small").textContent === "Happy Halloween"
  );
  ok(
    await look(t) === "",
    "holidays: Halloween doesn't darken a tournament week's orange header",
  );
  await done(t);

  // A birthday week: the birthday and the six days before it, Pacific time, for that player only.
  const born = (birthday, iso, over, more) =>
    at(iso, over, { ...more, birthday });
  const iced = (t) => root(t, "birthday");
  for (
    const [birthday, iso, said] of [
      [
        "1990-02-11",
        "2027-02-05T08:00:00Z",
        "It's your birthday week Blow out the narwhal and make a wish.",
      ],
      [
        "1990-02-11",
        "2027-02-12T07:59:00Z",
        "Happy birthday, Jamie Please leave the birthday suit in the locker room.",
      ],
      [
        "1990-01-03",
        "2027-12-29T18:00:00Z",
        "It's your birthday week Blow out the narwhal and make a wish.",
      ],
      [
        "1992-02-29",
        "2027-02-28T18:00:00Z",
        "Happy birthday, Jamie Please leave the birthday suit in the locker room.",
      ],
      [
        "1992-02-29",
        "2028-02-28T18:00:00Z",
        "It's your birthday week Blow out the narwhal and make a wish.",
      ],
    ]
  ) {
    t = await born(birthday, iso);
    await t.p.locator("#birthday-card").waitFor();
    ok(
      await words(t, "#birthday-card") === said && await iced(t) &&
        await subtitle(t) ===
          (said.startsWith("Happy") ? "Happy birthday" : "Birthday week"),
      "birthday: born " + birthday + ", on " + iso.slice(0, 10) + ": " +
        await words(t, "#birthday-card"),
    );
    await done(t);
  }
  // The icing's code can come in after the practices are drawn. The page keeps the room for it, so nothing moves down.
  let arrive;
  const held = new Promise((go) => arrive = go);
  t = await at("2027-02-09T18:00:00Z", {}, {
    birthday: "1990-02-11",
    before: (p) =>
      p.route(/\/seasonal\.js/, (r) => held.then(() => r.continue())),
  });
  const contentTop = () =>
    t.p.evaluate(() =>
      document.querySelector("#app").getBoundingClientRect().top + scrollY
    );
  const early = [await iced(t), await contentTop()];
  arrive();
  await t.p.locator("#birthday-card").waitFor();
  const late = [await iced(t), await contentTop()];
  ok(
    !early[0] && late[0] && Math.abs(early[1] - late[1]) <= 1,
    "birthday: the page stays where it is when the icing arrives late (" +
      early + " then " + late + ")",
  );
  await done(t);
  for (
    const [birthday, iso] of [
      ["1990-02-11", "2027-02-05T07:59:00Z"],
      ["1990-02-11", "2027-02-12T08:00:00Z"],
      [null, "2027-02-09T18:00:00Z"],
    ]
  ) {
    t = await born(birthday, iso);
    await t.p.waitForTimeout(200);
    ok(
      !await has(t, "#birthday-card") && !await iced(t),
      "birthday: nothing for " + birthday + " at " + iso,
    );
    await done(t);
  }
  t = await born("1990-06-11", "2027-06-09T18:00:00Z");
  await t.p.locator("#birthday-card").waitFor();
  const drawn = await t.p.evaluate(() =>
    getComputedStyle(document.querySelector("header.top"), "::after")
      .backgroundImage +
    getComputedStyle(document.querySelector("#birthday-card .cake"))
      .backgroundImage
  );
  ok(
    /icing-pride\.svg.*narwhal-cake-pride\.svg/.test(drawn),
    "birthday: in June the icing and the cake are rainbows",
  );
  await done(t);
  // A holiday or the show keeps the header, and the card still shows.
  for (
    const [iso, birthday, name, label, over, more] of [
      ["2027-10-29T18:00:00Z", "1990-10-30", "halloween", "Happy Halloween"],
      ["2027-05-04T18:00:00Z", "1990-05-06", "splish", "Splish week", {
        clubEvents,
      }, on],
    ]
  ) {
    t = await born(birthday, iso, over, more);
    await t.p.locator("#birthday-card").waitFor();
    ok(
      await root(t, name) && !await iced(t) && await subtitle(t) === label,
      "birthday: " + label +
        " keeps the header, with the birthday card under it",
    );
    await done(t);
  }

  // Tapping the art throws something. It's a surprise, so nothing on screen says so.
  // Phones run every scenario with Reduce Motion on (harness.cjs), so motion is asked for here.
  const tapArt = async (x, reducedMotion = "no-preference") => {
    await x.p.emulateMedia({ reducedMotion });
    const box = await x.p.locator("header.top").boundingBox();
    await x.p.mouse.click(box.x + box.width / 2, box.y + box.height - 5);
    return x.p.locator(".bits > i").count();
  };
  t = await at("2027-06-26T18:00:00Z");
  await t.p.locator("html.rings").waitFor({ state: "attached" });
  ok(
    await tapArt(t) > 10 &&
      await t.p.locator('.bits[aria-hidden="true"]').count() === 1,
    "holidays: tapping the wedding rings throws confetti, which screen readers skip",
  );
  await t.p.locator(".bits").waitFor({ state: "detached", timeout: 5000 });
  await t.p.locator(".brand").click();
  ok(
    await t.p.locator(".bits").count() === 0,
    "holidays: it cleans up after itself, and the team name is still a link",
  );
  ok(
    await tapArt(t, "reduce") === 0,
    "holidays: with Reduce Motion on, nothing is thrown",
  );
  await done(t);
  for (
    const [day, name] of [
      ["2027-11-20", "trans-day"],
      ["2027-12-01", "ribbon"],
      ["2027-03-31", "trans-day"],
    ]
  ) {
    t = await at(day + "T18:00:00Z");
    await t.p.locator("html." + name).waitFor({ state: "attached" });
    const thrown = await tapArt(t);
    ok(
      day === "2027-03-31" ? thrown > 10 : thrown === 0,
      "holidays: " +
        (thrown
          ? "confetti for Trans Day of Visibility"
          : "nothing is thrown on " + day),
    );
    // The narwhal that comes with pull to refresh is dressed for the week, except on days of remembrance.
    const pull = await t.p.evaluate(() => {
      document.querySelector(".tide").innerHTML = "<i></i>";
      return getComputedStyle(document.querySelector(".tide i"))
        .backgroundImage;
    });
    ok(
      day === "2027-03-31"
        ? pull.includes("narwhal-trans.svg")
        : !pull.includes("narwhal"),
      "holidays: pull to refresh on " + day +
        (pull.includes("narwhal")
          ? " is a dressed-up narwhal"
          : " is the wave"),
    );
    await t.p.locator(".bits").waitFor({ state: "detached", timeout: 5000 });
    await done(t);
  }
  // A full pool in June: a narwhal comes up in it, for the people on the roster.
  const narwhalIn = (x) =>
    x.p.locator("#p-p-member .filling").evaluate((el) =>
      getComputedStyle(el, "::after").backgroundImage
    );
  t = await at("2027-06-08T18:00:00Z", {}, {
    going: 15,
    mine: signup("s-in", "p-member", {
      status: "confirmed",
      paid_via: "membership",
      amount_cents: 0,
    }),
  });
  await t.p.locator("html.pride").waitFor({ state: "attached" });
  ok(
    (await narwhalIn(t)).includes("narwhal.svg"),
    "Pride: a full pool has a narwhal in it if you're on the roster",
  );
  await done(t);
  t = await at("2027-06-08T18:00:00Z", {}, { going: 15 });
  await t.p.locator("html.pride").waitFor({ state: "attached" });
  ok(
    await narwhalIn(t) === "none",
    "Pride: anyone else sees only the full pool",
  );
  await done(t);

  // Lifetime milestones are a card with a narwhal dressed for it, and take the place of the season's quiet line.
  for (
    const [count, pieces, title, said] of [
      [10, 1, "Your 10th practice", "The suit is officially broken in."],
      [25, 2, "Your 25th practice", "You've earned a sash."],
      [50, 3, "Your 50th practice", "Fifty practices. You get pearls."],
      [1000, 22, "Your 1,000th practice", "Icon. Legend. Prune."],
      [1050, 22, "Your 1,050th practice", "Still here. Still gorgeous."],
    ]
  ) {
    t = await at("2027-08-20T18:00:00Z", {
      season: { on: true, milestone: 10, lifetime: count, recap: null },
    });
    await t.p.locator("#milestone-card .scene svg").waitFor();
    const drawn = await t.p.locator("#milestone-card .scene [data-from]")
      .count();
    ok(
      await words(t, "#milestone-card .words") === title + " " + said &&
        drawn === pieces &&
        !await has(t, ".need.again"),
      "milestones: a card for a lifetime one: " +
        await words(t, "#milestone-card .words"),
    );
    await done(t);
  }

  // Each picture is the one before it and one thing more.
  t = await at("2027-08-20T18:00:00Z", {
    season: { on: true, milestone: null, lifetime: 10, recap: null },
  });
  await t.p.locator("#milestone-card").waitFor();
  const wrong = await t.p.evaluate(async () => {
    const { milestoneArt } = await import(
      new URL("milestone-art.js?v=__BUILD__", document.baseURI).href
    );
    const parts = (count) =>
      [...milestoneArt(count).children].map((el) => el.outerHTML);
    const counts = [
      10,
      25,
      ...Array.from({ length: 40 }, (_, i) => (i + 1) * 50),
    ];
    return counts.filter((count, i) => {
      const now = parts(count), before = parts(i ? counts[i - 1] : 0);
      return now.length !== before.length + 1 ||
        before.some((part) => !now.includes(part));
    });
  });
  ok(
    !wrong.length,
    "milestones: every picture from 10 to 2,000 adds one thing to the last: " +
      wrong.join(),
  );
  await done(t);

  t = await at("2027-08-20T18:00:00Z", {
    season: {
      on: true,
      lifetime: 100,
      recap: null,
      hundred: { practices: 100, first_on: "2026-01-02", hours: 200 },
    },
  });
  await t.p.locator("#milestone-card").getByRole("button", {
    name: "See your poster",
  }).click();
  await t.p.getByRole("dialog", { name: "Your 100 practices" }).getByRole("img")
    .waitFor();
  ok(true, "milestones: the card for a 100th practice opens its poster");
  await done(t);

  // Practices shared with a teammate: my_season names them only when both have turned it on (tests/db/shared_practices.sql).
  t = await at("2027-08-20T18:00:00Z", {
    season: {
      on: true,
      milestone: null,
      recap: null,
      shared: { name: "Alex M.", practices: 50 },
      shared_on: true,
    },
  });
  await t.p.locator("#shared-card").waitFor();
  ok(
    await words(t, "#shared-card") ===
      "50 practices with Alex M. That's 50 times in the same water. Only you two can see this.",
    "shared practices: a card for the two of them: " +
      await words(t, "#shared-card"),
  );
  await done(t);
  t = await at("2027-08-20T18:00:00Z", {}, { hash: "#account" });
  const sharing = t.p.locator("#shared_practices_on");
  ok(
    !await sharing.isChecked(),
    "shared practices: off until the player turns it on",
  );
  await sharing.check();
  await t.p.getByText("Shared practices are on.").waitFor();
  ok(
    await sharing.isChecked() &&
      t.calls.some((c) =>
        c.name === "set_my_shared_practices" && c.values.p_on === true
      ),
    "shared practices: turned on in Account",
  );
  await done(t);

  // Drag names: saved on Account, and on a roster when the database gives one (tests/db/drag_names.sql has the rule).
  t = await at("2027-03-10T18:00:00Z", {}, { hash: "#account" });
  const drag = t.p.locator("#drag-name");
  await drag.getByLabel("Drag name (optional)").fill("  Anita Shower ");
  await drag.getByRole("button", { name: "Save drag name" }).click();
  await t.p.getByText("Your drag name is saved.").waitFor();
  ok(
    await drag.locator("input").inputValue() === "Anita Shower",
    "drag names: saved on Account",
  );
  await drag.locator("input").fill("");
  await drag.getByRole("button", { name: "Save drag name" }).click();
  await t.p.getByText("Your drag name is cleared.").waitFor();
  ok(
    await drag.locator("input").inputValue() === "",
    "drag names: clearing the box clears it",
  );
  await done(t);
  const roster2 = (user_id, display_name, drag_name) => ({
    practice_id: "p-open",
    user_id,
    role: "field",
    status: "confirmed",
    display_name,
    drag_name,
    place: null,
    created_at: "2027-05-01T18:00:00Z",
  });
  t = await at("2027-05-04T18:00:00Z", {
    clubEvents,
    tables: {
      practice_roster: [
        roster2("u-a", "Alex P.", "Anita Shower"),
        roster2("u-b", "Bo B.", null),
      ],
    },
  }, on);
  await t.p.locator("#p-p-open").getByRole("button", { name: "See roster" })
    .click();
  await t.p.locator("#p-p-open .roster").getByText("Alex P.").waitFor();
  const names = await t.p.locator("#p-p-open .roster .who").allInnerTexts();
  ok(
    names.join("|") === "Alex P., a.k.a. Anita Shower|Bo B.",
    "drag names: next to the real name: " + names.join("|"),
  );
  await done(t);

  // Avatars dress up too: the ski trip's week, June, and a teammate's birthday week, except on days of remembrance.
  const tripEnds =
    fs.readFileSync(path.join(SITE, "home-classes.js"), "utf8").match(
      /TEAM_TRIP = .*end: "([\d-]+)"/,
    )[1];
  ok(
    fs.readFileSync(path.join(SITE, "avatar.js"), "utf8").includes(
      `"${tripEnds}"];`,
    ),
    "avatars: the ski goggles come off after the trip in home-classes.js",
  );
  for (
    const [iso, birthday_hat, goggles, rainbow, hats] of [
      ["2027-03-10T18:00:00Z", false, true, false, 0],
      ["2027-03-16T18:00:00Z", false, false, false, 0],
      ["2027-06-10T18:00:00Z", false, false, true, 0],
      ["2027-09-10T18:00:00Z", true, false, false, 1],
      ["2027-11-19T18:00:00Z", true, false, false, 0],
    ]
  ) {
    t = await at(iso, {
      tables: {
        practice_roster: [
          roster2("u-a", "Alex P.", null),
          roster2(ME, "Jamie R.", null),
        ],
      },
      pictures: [{ user_id: "u-a", avatar: "102341", birthday_hat }, {
        user_id: ME,
        avatar: "102341",
      }],
    });
    await t.p.locator("#p-p-open").getByRole("button", { name: "See roster" })
      .click();
    const drawn = t.p.locator("#p-p-open .roster .av img");
    await drawn.nth(1).waitFor();
    await t.p.waitForTimeout(200);
    const all = await drawn.evaluateAll((list) =>
      list.map((i) => decodeURIComponent(i.src))
    );
    ok(
      all.length === 2 && all.every((x) =>
        x.includes('rx="3.6"') === goggles && x.includes("url(#r)") === rainbow
      ) &&
        all.filter((x) =>
            x.includes("#8d61bd") && !x.includes("url(#r)")
          ).length === hats,
      "avatars: dressed for " + iso.slice(0, 10) +
        (hats ? ", with a party hat for a birthday" : ""),
    );
    await done(t);
  }
}
module.exports = { testSeasonal, openAt, show, trip, roster };
