// Team events, volunteer shifts and money outside Stripe (Wave 6, PR 21).
const fs = require("fs");

const at = (hours) => new Date(Date.now() + hours * 36e5).toISOString();
const shift = (id, title, rest) => ({
  id,
  title,
  slots: 2,
  taken: 0,
  mine: false,
  people: null,
  ...rest,
});
const event = (id, title, hours, rest) => ({
  id,
  kind: "social",
  title,
  place: "Dolores Park",
  starts_at: at(hours),
  ends_at: at(hours + 3),
  details: "Bring a dish to share.",
  link_url: "https://www.zeffy.com/en-US/ticketing/picnic",
  guests_ok: true,
  cancelled: false,
  my_guests: null,
  count: 0,
  going: [],
  shifts: [],
  ...rest,
});

async function testClubEvents(
  { browser, base, page, done, ok, fixtures, coachFixtures },
) {
  const flat = async (l) => (await l.innerText()).replace(/\s+/g, " ");
  const withOn = (fx, ...keys) => {
    fx.tables.settings[0].features = Object.fromEntries(
      keys.map((k) => [k, true]),
    );
    return fx;
  };
  let t = await page(browser, base, fixtures(), "#events");
  await t.p.getByText("Team events aren't open right now.").waitFor();
  await t.p.getByRole("button", { name: /Jamie/ }).click();
  ok(
    !(await t.p.locator(".menu a", { hasText: "Team events" }).count()),
    "team events: no page or menu link while the feature is off",
  );
  await t.p.getByRole("button", { name: /Jamie/ }).click();
  await done(t);

  const coming = [
    event("past", "Past event", -24),
    event("canceled", "Canceled event", 12, { cancelled: true }),
    event("next", "Club picnic", 48, {
      count: 3,
      names_hidden: true,
      going: ["Restricted roster entry +1"],
    }),
    event("later", "Later event", 72),
  ];
  t = await page(browser, base, fixtures({ clubEvents: coming }), "#practices");
  await t.p.locator("#p-p-open").waitFor();
  ok(
    !(await t.p.locator("#next-club-event").count()) &&
      !t.calls.some((c) => c.name === "club_events_feed"),
    "next team event: Practices skips the card and event request while the feature is off",
  );
  await done(t);

  t = await page(
    browser,
    base,
    withOn(fixtures({ clubEvents: coming }), "club_events"),
    "#practices",
  );
  const next = t.p.locator("#next-club-event", { hasText: "Club picnic" });
  await next.waitFor();
  ok(
    /at Dolores Park\. 3 going\./.test(await flat(next)) &&
      await next.getByRole("link", { name: "See it: Club picnic" })
          .getAttribute("href") === "#events" &&
      !(await t.p.getByText("Restricted roster entry +1").count()) &&
      !(await t.p.getByRole("heading", {
        name: /Past event|Canceled event|Later event/,
      }).count()),
    "next team event: Practices shows the first upcoming event and its count without roster names",
  );
  await done(t);

  t = await page(
    browser,
    base,
    withOn(fixtures({ clubEvents: coming.slice(0, 2) }), "club_events"),
    "#practices",
  );
  await t.p.locator("#p-p-open").waitFor();
  ok(
    !(await t.p.locator("#next-club-event").count()),
    "next team event: no card when no upcoming event is scheduled",
  );
  await done(t);

  const fx = withOn(
    fixtures({
      clubEvents: [event("e-1", "Pride Picnic", 72, {
        kind: "fundraiser",
        shifts: [shift("s-1", "Setup"), shift("s-2", "Cleanup", { taken: 2 })],
      })],
    }),
    "club_events",
  );
  t = await page(browser, base, fx, "#events");
  const picnic = t.p.locator("#event-e-1");
  await picnic.getByRole("button", { name: "I'm going" }).click();
  await t.p.getByText("You're going.", { exact: true }).waitFor();
  await picnic.getByRole("button", { name: "Bring a guest" }).click();
  await picnic.getByText("2 going: Jamie R. +1").waitFor();
  await picnic.getByRole("button", { name: "Take shift: Setup" }).click();
  await picnic.getByRole("button", { name: "Give up shift: Setup" }).waitFor();
  const text = await flat(picnic);
  ok(
    /Setup 1 of 2 taken/.test(text) && /Cleanup 2 of 2 taken Full/.test(text) &&
      !(await t.p.getByRole("button", { name: "Add event" }).count()) &&
      (await picnic.getByRole("link").getAttribute("href")).startsWith(
        "https://www.zeffy.com/",
      ),
    "team events: a player answers, brings a guest and takes a shift",
  );
  await done(t);

  const staff = withOn(
    coachFixtures({
      clubEvents: [
        event("e-0", "Lookout fundraiser", -5, {
          kind: "fundraiser",
          shifts: [shift("s-0", "Booth", {
            taken: 1,
            people: [{ user_id: "u-2", name: "Blair Baker", logged: null }],
          })],
        }),
        event("e-1", "Pride Picnic", 72, { count: 4, going: ["Alex A."] }),
      ],
    }),
    "club_events",
    "volunteer_ledger",
  );
  t = await page(browser, base, staff, "#events");
  await t.p.getByRole("button", { name: "Add event" }).click();
  await t.p.getByLabel("Event name").fill("Holiday party");
  await t.p.getByLabel("Date").fill("2027-12-11");
  await t.p.getByLabel("Start").fill("21:00");
  await t.p.getByLabel("End").fill("00:30");
  const addShift = t.p.getByRole("button", { name: "Add shift" });
  const social = await addShift.isVisible();
  await t.p.getByLabel("What kind").selectOption({ label: "Fundraiser" });
  ok(
    !social && await addShift.isVisible(),
    "team events: only fundraisers and volunteering have shifts",
  );
  await addShift.click();
  await t.p.getByLabel("Shift", { exact: true }).fill("Bar");
  await t.p.getByLabel("People needed").fill("3");
  await t.p.getByRole("button", { name: "Save event" }).click();
  await t.p.getByText("Event saved.").waitFor();
  const saved = t.calls.find((c) => c.name === "coach_save_club_event").values;
  ok(
    saved.p_starts === "2027-12-12T05:00:00.000Z" &&
      saved.p_ends === "2027-12-12T08:30:00.000Z" &&
      JSON.stringify(saved.p_shifts) ===
        '[{"id":null,"title":"Bar","slots":3}]',
    "team events: a coach adds one that runs past midnight, in Pacific time, with a shift",
  );
  await t.p.getByText("Last 90 days (1)").click();
  await t.p.getByRole("button", { name: "Record shift: Blair Baker" }).click();
  await t.p.getByRole("button", { name: "Remove from record: Blair Baker" })
    .waitFor();
  ok(true, "team events: a coach records who worked a shift");
  await t.p.getByRole("button", { name: "Cancel event: Pride Picnic" }).click();
  await t.p.getByText("4 people are going.").waitFor();
  await t.p.getByRole("dialog").getByRole("button", { name: "Cancel event" })
    .click();
  await t.p.locator("#event-e-1").getByText("Canceled", { exact: true })
    .waitFor();
  ok(
    !(await t.p.locator("#event-e-1").getByRole("button", { name: "I'm going" })
      .count()),
    "team events: a cancelled one stays, marked, and takes no answers",
  );
  await done(t);

  // A trip lasts several days, and a ski trip shows the class everyone does this week.
  const trip = event("e-9", "Ski trip", 0, {
    starts_at: "2027-03-11T23:00:00Z",
    ends_at: "2027-03-14T23:00:00Z",
    count: 6,
    my_guests: 0,
  });
  const inJanuary = (p) =>
    p.clock.setFixedTime(new Date("2027-01-20T20:00:00Z"));
  t = await page(
    browser,
    base,
    withOn(coachFixtures({ clubEvents: [trip] }), "club_events"),
    "#events",
    "",
    inJanuary,
  );
  const ski = t.p.locator("#event-e-9");
  await ski.getByText("Train for it together").waitFor();
  ok(
    await ski.getByText(
      "Thursday, March 11 at 3:00 PM to Sunday, March 14 at 4:00 PM",
    ).isVisible() &&
      await ski.getByText(
        "does the same home workout each week. This week it's First Chair, 27 minutes.",
      )
        .isVisible() &&
      await ski.getByRole("link", { name: "Open First Chair" }).getAttribute(
          "href",
        ) === "#at-home/chair",
    "team events: a ski trip shows its first and last day and this week's ski class",
  );
  await ski.getByRole("button", { name: "Edit Ski trip" }).click();
  const lastDay = t.p.getByLabel("Last day (optional, for a trip)");
  ok(
    await lastDay.inputValue() === "2027-03-14",
    "team events: a trip's form shows its last day",
  );
  await lastDay.fill("2027-03-15");
  await t.p.getByRole("button", { name: "Save event" }).click();
  await t.p.getByText("Event saved.").waitFor();
  const longer = t.calls.find((c) => c.name === "coach_save_club_event").values;
  ok(
    longer.p_starts === "2027-03-11T23:00:00.000Z" &&
      longer.p_ends === "2027-03-15T23:00:00.000Z",
    "team events: a coach changes the last day of a trip",
  );
  await done(t);

  const mine = withOn(
    fixtures({
      volunteering: {
        quarter: 1,
        year: 2027,
        this_quarter: 1,
        shifts: [{ done_on: "2027-01-10", what: "Lookout fundraiser: Booth" }],
        abc_cert_expires: null,
      },
    }),
    "volunteer_ledger",
  );
  t = await page(browser, base, mine, "#account");
  const card = t.p.locator("#volunteering");
  await card.getByLabel("ABC certificate expires (optional)").fill(
    "2028-01-31",
  );
  await card.getByRole("button", { name: "Save date" }).click();
  await t.p.getByText("Date saved.").waitFor();
  ok(
    (await flat(card)).includes("1 shift this quarter, 1 in 2027") &&
      await card.locator("input").inputValue() === "2028-01-31",
    "volunteering: a member sees their count and saves a certificate date",
  );
  await done(t);

  const books = withOn(
    coachFixtures({
      volunteerRecord: {
        shifts: [
          {
            id: "v-1",
            user_id: "u-2",
            name: "Blair Baker",
            done_on: "2027-01-10",
            what: "Booth",
          },
          {
            id: "v-2",
            user_id: "u-2",
            name: "Blair Baker",
            done_on: "2027-01-04",
            what: "Raffle",
          },
        ],
        certificates: [{ name: "Blair Baker", expires_on: "2028-01-31" }],
      },
      offStripe: [{
        id: "o-1",
        on_date: "2027-01-05",
        source: "zeffy",
        category: "fundraising",
        amount_cents: 12050,
        note: "",
      }],
    }),
    "volunteer_ledger",
    "off_stripe_ledger",
  );
  t = await page(browser, base, books, "#coach/reports");
  const report = async (name) => {
    const reports = t.p.getByRole("group", { name: "Report" });
    await reports.locator("summary").click();
    await reports.getByRole("button", { name }).click();
  };
  await report(/^Money/);
  const outside = t.p.locator("#off-stripe");
  await outside.getByText("Add an entry").click();
  await outside.getByLabel("Amount ($)").fill("40.25");
  await outside.getByLabel("Paid by").selectOption("cash");
  await outside.getByLabel("What for").selectOption("expense");
  await outside.getByRole("button", { name: "Save entry" }).click();
  await outside.getByText("$120.50 in, $40.25 out.").waitFor();
  await outside.getByLabel("Amount ($)").fill("30");
  await outside.getByLabel("Paid by").selectOption({ label: "PayPal" });
  await outside.getByLabel("What for").selectOption("swag");
  await outside.getByRole("button", { name: "Save entry" }).click();
  await outside.getByText("$150.50 in, $40.25 out.").waitFor();
  const [file] = await Promise.all([
    t.p.waitForEvent("download"),
    t.p.getByRole("button", { name: "Monthly totals (CSV)" }).click(),
  ]);
  const csv = fs.readFileSync(await file.path(), "utf8");
  ok(
    csv.includes(
      "2027-01,Outside Stripe: Fundraising (Zeffy),1,120.50,,,120.50",
    ) &&
      /Outside Stripe: Expense \(Cash\),1,-40\.25,,,-40\.25/.test(csv) &&
      csv.includes(",Outside Stripe: Swag (PayPal),1,30.00,,,30.00"),
    "outside payments: entries are saved and join the monthly file",
  );
  await report(/^Volunteers/);
  await t.p.locator("#volunteers").getByText("2 shifts").waitFor();
  ok(
    /Blair Baker Expires Jan 31, 2028/.test(await flat(t.p.locator("#app"))),
    "volunteers: the report counts each member's shifts and lists certificates",
  );
  await done(t);
}

module.exports = { testClubEvents };
