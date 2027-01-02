// Season superlatives: the ballot, the line on Practices, and what coaches do (20270105014000).
const flat = async (l) => (await l.innerText()).replace(/\s+/g, " ");
const award = (id, title, rest) => ({
  id,
  title,
  my_vote: null,
  winners: null,
  ...rest,
});
const open = (rest) => ({
  phase: "open",
  season: 2026,
  can_vote: true,
  in: false,
  closes_at: new Date(Date.now() + 5 * 864e5).toISOString(),
  shared_at: null,
  players: [{ id: "u-a", name: "Alex P." }, { id: "u-s", name: "Sam R." }],
  voters: null,
  awards: [award("aw-1", "Best Speedo"), award("aw-2", "Loudest on Deck")],
  ...rest,
});

async function testSuperlatives(
  { browser, base, page, done, ok, fixtures, coachFixtures },
) {
  const on = (fx) => {
    fx.tables.settings[0].features = { superlatives: true };
    return fx;
  };
  let t = await page(browser, base, fixtures({ superlatives: open() }));
  await t.p.locator("#p-p-open").waitFor();
  ok(
    !(await t.p.locator("#superlatives-line").count()) &&
      !t.calls.some((c) => c.name === "superlatives_feed"),
    "superlatives: nothing shows or loads while they are off",
  );
  await done(t);

  t = await page(browser, base, on(fixtures({ superlatives: open() })));
  const line = t.p.locator("#superlatives-line");
  await line.waitFor();
  ok(
    /^2026 superlatives Vote through .+\. Vote Hide$/.test(await flat(line)),
    "superlatives: Practices says a vote is on",
  );
  await line.getByRole("button", { name: "Hide superlatives" }).click();
  await line.waitFor({ state: "detached" });
  await t.p.reload();
  await t.p.locator("#p-p-open").waitFor();
  ok(!(await line.count()), "superlatives: a hidden line stays hidden");
  await done(t);

  // One notice at a time above the practices: a pinned announcement, or an event this week, goes before the vote.
  const busy = (days) => {
    const starts = Date.now() + days * 864e5;
    const fx = fixtures({
      superlatives: open(),
      teamNews: [{
        id: "n-pin",
        title: "Rank your caps",
        body: "Before the next tournament.",
        starts_on: null,
        expires_on: "2099-01-01",
        pinned: true,
        created_at: new Date().toISOString(),
      }],
      clubEvents: [{
        id: "ev",
        title: "Club picnic",
        place: "Dolores Park",
        starts_at: new Date(starts).toISOString(),
        ends_at: new Date(starts + 36e5).toISOString(),
        cancelled: false,
        count: 3,
        going: [],
        shifts: [],
      }],
    });
    fx.tables.settings[0].features = {
      superlatives: true,
      club_notices: true,
      club_events: true,
    };
    return fx;
  };
  for (const [days, first, then] of [[3, "event", "event"], [20, "", "vote"]]) {
    t = await page(browser, base, busy(days));
    const pin = t.p.getByText("Rank your caps"),
      event = t.p.locator("#next-club-event");
    const vote = t.p.locator("#superlatives-line");
    const shows = async () =>
      [await event.count() && "event", await vote.count() && "vote"].filter(
        Boolean,
      ).join();
    await pin.waitFor();
    const before = await shows();
    await t.p.getByRole("button", { name: "Hide Rank your caps" }).click();
    await pin.waitFor({ state: "detached" });
    ok(
      before === first && await shows() === then,
      "notices: with an announcement pinned, only an event this week shows too; without one, one notice (" +
        days +
        " days)",
    );
    await done(t);
  }

  t = await page(
    browser,
    base,
    on(fixtures({ superlatives: open() })),
    "#superlatives",
  );
  await t.p.getByLabel("Teammates can vote for me").check();
  await t.p.getByText("Teammates can vote for you.").waitFor();
  await t.p.locator("#app:not(.busy)").waitFor();
  await t.p.getByLabel("Best Speedo").selectOption({ label: "Sam R." });
  await t.p.getByText("Vote saved.").waitFor();
  await t.p.locator("#app:not(.busy)").waitFor();
  ok(
    await t.p.getByLabel("Best Speedo").inputValue() === "u-s" &&
      await t.p.getByLabel("Teammates can vote for me").isChecked() &&
      !(await t.p.locator("#superlatives-setup").count()),
    "superlatives: a player joins and votes, and has no coach controls",
  );
  await done(t);

  t = await page(browser, base, on(coachFixtures()), "#superlatives");
  const setup = t.p.locator("#superlatives-setup");
  const titles = setup.getByLabel("Awards, one on each line");
  await titles.fill(
    Array.from({ length: 13 }, (_, i) => "Award " + i).join("\n"),
  );
  await setup.getByRole("button", { name: "Open voting" }).click();
  await t.p.getByText("Add between 1 and 12 awards.").waitFor();
  await t.p.locator("#app:not(.busy)").waitFor();
  ok(
    (await titles.inputValue()).includes("Award 12"),
    "superlatives: what a coach typed stays when it can't be saved",
  );
  await titles.fill("Best Speedo\nLoudest on Deck");
  await setup.getByRole("button", { name: "Open voting" }).click();
  await t.p.getByText("Voting is open.").waitFor();
  await setup.getByRole("heading", { name: "Change the vote" }).waitFor();
  ok(
    await t.p.getByText("0 players voted so far").isVisible(),
    "superlatives: a coach starts a vote with their own awards, and sees how many voted",
  );
  await done(t);

  const closed = open({
    phase: "closed",
    closes_at: new Date(Date.now() - 36e5).toISOString(),
    players: null,
    voters: 9,
    awards: [
      award("aw-1", "Best Speedo", { winners: ["Alex P."] }),
      award("aw-2", "Loudest on Deck", { winners: ["Jamie R.", "Sam R."] }),
      award("aw-3", "Best Cap Hair", { winners: [] }),
    ],
  });
  t = await page(
    browser,
    base,
    on(coachFixtures({ superlatives: closed })),
    "#superlatives",
  );
  const share = t.p.locator("#superlatives-share");
  await share.getByLabel("Best Speedo").uncheck();
  ok(
    !/Best Cap Hair/.test(await flat(share)),
    "superlatives: once voting ends, a coach sees the winners before anyone else",
  );
  await share.getByRole("button", { name: "Share results" }).click();
  await t.p.getByText("Results shared.").waitFor();
  await t.p.locator("#winners").waitFor();
  ok(
    await flat(t.p.locator("#winners")) === "Loudest on Deck Jamie R., Sam R.",
    "superlatives: only the awards the coach chose are shared",
  );
  await done(t);

  const shared = {
    ...closed,
    phase: "shared",
    in: true,
    voters: null,
    shared_at: new Date().toISOString(),
  };
  t = await page(
    browser,
    base,
    on(fixtures({ superlatives: shared })),
    "#superlatives",
  );
  await t.p.getByRole("button", { name: "Take my name off" }).click();
  await t.p.getByRole("dialog").getByRole("button", {
    name: "Take my name off",
  }).click();
  await t.p.getByText("Your name is off the list.").waitFor();
  ok(true, "superlatives: a winner can take their name off");
  await done(t);

  // Staff see the setup beside shared results only once a new season is on.
  for (const can_start of [false, true]) {
    t = await page(
      browser,
      base,
      on(coachFixtures({ superlatives: { ...shared, can_start } })),
      "#superlatives",
    );
    await t.p.locator("#winners").waitFor();
    ok(
      await t.p.getByRole("heading", { name: "Start a vote" }).count() ===
        (can_start ? 1 : 0),
      "superlatives: a new vote can " +
        (can_start
          ? "start in the next season"
          : "not start in the same season"),
    );
    await done(t);
  }
}
module.exports = { testSuperlatives };
