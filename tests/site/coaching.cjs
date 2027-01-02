// Coaching tools (gold medal plan, Wave 5 PR 16): the deck timer, swim sets by pool length, and check-ins that wait for
// a signal. Called by smoke.cjs.
async function testCoaching(
  { browser, base, page, done, ok, coachOnly, fixtures, practice },
) {
  // Swim sets keep the number of lengths, and send-offs grow with the length of the pool.
  let t = await page(browser, base, {}, "#sets");
  const sets = t.p.locator("#swim-sets");
  await sets.waitFor();
  await sets.getByRole("button", { name: "On your own" }).click();
  const first = () => sets.locator(".set-card").first().innerText();
  const yards = await first();
  await sets.getByRole("button", { name: "25 m", exact: true }).click();
  const meters = await first();
  await sets.getByRole("button", { name: "30 m", exact: true }).click();
  const long = await first();
  ok(
    /800 yd/.test(yards) && /8 × 25 on :45/.test(yards) &&
      /800 m/.test(meters) && /200 easy/.test(meters) &&
      /8 × 25 on :50/.test(meters) &&
      /960 m/.test(long) && /240 easy/.test(long) &&
      /8 × 30 on 1:00/.test(long) &&
      /4 × :30 eggbeater \/ :30/.test(long),
    "swim-sets: 25 yd, 25 m and 30 m change distances and send-offs, and leave eggbeater times alone",
  );
  await sets.getByRole("button", { name: "At practice" }).click();
  await sets.getByRole("button", { name: "Goalie", exact: true }).click();
  ok(
    await sets.locator(".set-card").count() === 4 &&
      /240 easy, alternating a length of freestyle/.test(
        await sets.innerText(),
      ) &&
      await sets.getByRole("button", { name: "30 m", exact: true })
          .getAttribute("aria-pressed") === "true",
    "swim-sets: goalies have a swim, jumps and outlet passes, in the pool length already chosen",
  );
  // Every drill comes in three versions, on the same card.
  await sets.getByRole("button", { name: "Drills" }).click();
  const drills = sets.locator(".set-card");
  const versions = await drills.evaluateAll((cards) =>
    cards.map((c) =>
      [...c.querySelectorAll("dt")].map((x) => x.textContent).join()
    )
  );
  ok(
    versions.length === 7 &&
      versions.every((v) => v === "Easier,Standard,Harder") &&
      await sets.getByText("Each drill has three versions").isVisible() &&
      !await sets.getByRole("group", { name: "Pool length" }).count(),
    "drill bank: seven drills, each with an easier, standard and harder version",
  );
  await sets.getByRole("button", { name: "Scrimmages" }).click();
  ok(
    await sets.locator(".set-card").count() === 10 &&
      await sets.getByRole("heading", { name: "Skip pass goals count double" })
        .isVisible() &&
      await sets.getByText("Pick one rule and tell both teams").isVisible() &&
      !await sets.getByRole("group", { name: "Pool length" }).count(),
    "scrimmage rules: ten cards, with no pool length to choose",
  );
  await done(t);

  // Players see all three versions of a drill in the plan.
  const plan = {
    ...coachOnly(),
    plays: [],
    plans: {},
    skills: { skills: [], statuses: {}, notes: {} },
  };
  const from = Date.now() + 20 * 60_000;
  plan.tables.practices.push(practice("p-drill", 0, {
    starts_at: new Date(from).toISOString(),
    ends_at: new Date(from + 120 * 60_000).toISOString(),
  }));
  t = await page(browser, base, plan, "#plan/p-drill");
  await t.p.getByRole("button", { name: "Make a plan" }).click();
  await t.p.getByRole("dialog").locator("summary", {
    hasText: "Sets and drills",
  }).click();
  await t.p.getByRole("dialog").getByRole("checkbox", {
    name: "Monkey in the middle",
  }).check();
  await t.p.getByRole("button", { name: "Save plan" }).click();
  await t.p.locator("#plan-sets").getByRole("heading", {
    name: "Monkey in the middle",
  }).waitFor();
  ok(
    t.calls.find((c) => c.name === "coach_save_plan").values.p_plan.sets
          .join() === "drill-monkey" &&
      (await t.p.locator("#plan-sets dt").allInnerTexts()).join() ===
        "Easier,Standard,Harder",
    "drill bank: a drill in a practice plan shows its three versions",
  );
  await done(t);

  // A coach puts a rule in the plan, and it reads as a scrimmage rule among the sets.
  const soon = new Date(Date.now() + 20 * 60_000).toISOString(),
    later = new Date(Date.now() + 140 * 60_000);
  plan.tables.practices.push(
    practice("p-rule", 0, { starts_at: soon, ends_at: later.toISOString() }),
  );
  t = await page(browser, base, plan, "#plan/p-rule");
  await t.p.getByRole("button", { name: "Make a plan" }).click();
  await t.p.getByRole("dialog").locator("summary", {
    hasText: "Sets and drills",
  }).click();
  await t.p.getByRole("dialog").getByRole("checkbox", {
    name: "Scrimmage: No shot until set touches it",
  }).check();
  await t.p.getByRole("button", { name: "Save plan" }).click();
  await t.p.locator("#plan-sets").getByRole("heading", {
    name: "Scrimmage: No shot until set touches it",
  }).waitFor();
  ok(
    t.calls.find((c) => c.name === "coach_save_plan").values.p_plan.sets
      .join() === "scrim-set",
    "scrimmage rules: a coach adds one to a practice plan",
  );
  await done(t);

  // The deck timer. The clock stands still until the test moves it, so a slow computer can't miss a second.
  t = await page(browser, base, {}, "#sets");
  await t.p.getByRole("button", { name: "Deck timer" }).click();
  const timer = t.p.locator("#deck-timer"), face = timer.locator(".timer-face");
  await t.p.evaluate(() => {
    const from = Date.now();
    window.__skip = 0;
    Date.now = () => from + window.__skip;
  });
  const skip = (seconds) =>
    t.p.evaluate((s) => window.__skip += s * 1000, seconds);
  const shows = (text) =>
    t.p.waitForFunction(
      (x) => document.querySelector(".timer-face").textContent === x,
      text,
    );
  ok(await face.innerText() === "30", "timer: opens on a 30-second possession");
  await timer.getByRole("button", { name: "Start" }).click();
  await skip(27);
  await shows("3");
  await skip(3);
  await shows("0");
  ok(
    await timer.evaluate((el) => el.classList.contains("timer-zero")) &&
      await timer.getByRole("button", { name: "Start" }).isVisible(),
    "timer: counts down, then flashes and stops at zero",
  );
  await timer.getByRole("button", { name: /^20 s/ }).click();
  await timer.getByRole("button", { name: "Start" }).click();
  await skip(12);
  await shows("8");
  await timer.getByRole("button", { name: /^30 s/ }).click();
  await shows("30");
  ok(
    await timer.getByRole("button", { name: "Pause" }).isVisible(),
    "timer: choosing a length while it runs resets the clock and keeps it going",
  );
  await t.p.locator("#swim-sets").getByRole("button", { name: "On your own" })
    .click();
  ok(
    await timer.getByRole("button", { name: "Pause" }).isVisible(),
    "timer: keeps running while a coach looks through the sets",
  );
  await timer.getByRole("button", { name: "Pause" }).click();
  await timer.getByRole("button", { name: "Repeat" }).click();
  await timer.getByRole("button", { name: "5 seconds longer" }).click();
  await timer.getByRole("button", { name: "Start" }).click();
  await skip(71);
  await t.p.getByText("Round 3, every 35").waitFor();
  ok(
    true,
    "timer: Repeat counts the rounds, and catches up after the phone sleeps",
  );
  await timer.getByRole("button", { name: "Pause" }).click();
  await timer.getByRole("button", { name: "Reset", exact: true }).click();
  await t.p.waitForFunction(() => !document.querySelector(".timer-zero"));
  await done(t);

  // Check-ins with no signal: the row changes at once, says it isn't sent, and goes out when there's an answer.
  const at = (min) => new Date(Date.now() + min * 6e4).toISOString();
  const fx = () => {
    const f = coachOnly(), [alex] = f.staffRoster;
    f.tables.practices.push(
      practice("p-now", 0, {
        starts_at: at(20),
        ends_at: at(140),
        opens_at: at(-10080),
      }),
    );
    const row = {
      ...alex,
      practice_id: "p-now",
      checked_in_at: null,
      team: null,
    };
    f.staffRoster = [{ ...row, signup_id: "q-1" }, {
      ...row,
      signup_id: "q-2",
      first_name: "Bo",
      user_id: "u-bo",
    }];
    return f;
  };
  const NO_SIGNAL = "TypeError: Failed to fetch";
  const cut = (message) =>
    t.p.evaluate(
      (m) => window.__FIXTURES.rpcErrors = m ? { staff_check_in: m } : {},
      message,
    );
  const sent = () =>
    t.p.evaluate(() =>
      (window.__FIXTURES.log || []).filter(([k]) => k === "check_in").map((
        [, a],
      ) => a)
    );
  t = await page(browser, base, fx(), "#checkin/p-now");
  await t.p.getByRole("button", { name: /^All \(/ }).click();
  // How far down the page the list starts. A weak signal takes seconds to fail, when the coach is on the next player.
  const listTop = () =>
    t.p.locator("#ci_list").evaluate((list) =>
      Math.round(list.getBoundingClientRect().top + scrollY)
    );
  // The bottom bar's first button and the list's height, neither of which a failed check-in may change.
  const sizes = () =>
    t.p.evaluate(() =>
      [
        /** @type {any} */ (document.querySelector(".ci-foot .btn")).offsetTop,
        /** @type {any} */ (document.querySelector("#ci_list")).offsetHeight,
      ].join()
    );
  const top = await listTop(), before = await sizes();
  await cut(NO_SIGNAL);
  await t.p.getByRole("button", { name: "Check in Alex Park" }).click();
  await t.p.getByRole("button", { name: "Check in Bo Park" }).click();
  await t.p.getByText("2 check-ins waiting for a signal.", { exact: false })
    .waitFor();
  const topNow = await listTop();
  ok(
    await t.p.locator(".ci-count b").innerText() === "2" &&
      await t.p.getByText("Not sent yet").count() === 2,
    "check-in: with no signal, players show as here and as not sent yet",
  );
  ok(
    topNow === top,
    "check-in: no signal doesn't push the players down under the coach's finger",
  );
  ok(
    await sizes() === before,
    "check-in: no signal doesn't move the rows or the buttons at the bottom",
  );
  // The roster loads again with the server's older answer.
  await t.p.evaluate(() => dispatchEvent(new Event("offline")));
  await t.p.waitForTimeout(400);
  ok(
    await t.p.locator(".ci-count b").innerText() === "2",
    "check-in: a fresh roster doesn't undo a waiting check-in",
  );
  const kept = await t.p.evaluate(() =>
    localStorage.getItem("tsunami.checkins")
  );
  ok(
    /q-1/.test(kept) && !/Alex|Park/.test(kept),
    "check-in: waiting check-ins are kept on the device without names",
  );
  await cut(null);
  await t.p.evaluate(() => dispatchEvent(new Event("online")));
  await t.p.getByText("2 check-ins sent.").waitFor();
  ok(
    (await sent()).filter((a) => a.p_here).map((a) => a.p_signup).sort()
          .join() === "q-1,q-2" &&
      !(await t.p.getByText("Not sent yet").count()) &&
      await t.p.evaluate(() => localStorage.getItem("tsunami.checkins")) ===
        null,
    "check-in: they go out when the signal is back, and nothing stays on the device",
  );
  await cut("This was canceled.");
  await t.p.getByRole("button", { name: /^Alex Park:.*Tap to undo/ }).click();
  await t.p.getByText("Alex Park: This was canceled.").waitFor();
  ok(
    await t.p.locator(".ci-count b").innerText() === "2" &&
      !(await t.p.locator("#ci-waiting").count()),
    "check-in: a refusal puts the row back and names the player",
  );
  // A message for another player stays; the next try for the same one takes its message away.
  await cut(null);
  await t.p.getByRole("button", { name: /^Alex Park:.*Tap to undo/ }).click();
  await t.p.getByText("Alex Park: This was canceled.").waitFor({
    state: "detached",
  });
  await t.p.getByRole("button", { name: "Check in Alex Park" }).click();
  await cut(NO_SIGNAL);
  await t.p.getByRole("button", { name: /^Bo Park:.*Tap to undo/ }).click();
  await t.p.locator("#ci-waiting").waitFor();
  ok(
    await t.p.getByRole("button", {
      name: /^Bo Park: Check in\s*Not sent yet$/,
    }).count() === 1,
    "check-in: a waiting undo's button still names the player",
  );
  await done(t);

  // A refusal can take seconds on a weak signal, when the coach is about to tap the next player. Whichever list is open
  // and whichever tab, nothing may move: the row that comes back goes last, and the message covers the page.
  const crowd = () => {
    const f = fx(), [row] = f.staffRoster;
    f.tables.practices.at(-1).team_colors = ["blue", "white"];
    f.staffRoster = Array.from({ length: 12 }, (_, i) => ({
      ...row,
      signup_id: "c-" + i,
      user_id: "u-c" + i,
      first_name: "Player" + String.fromCharCode(65 + i),
      team: i % 2 ? "blue" : "white",
    }));
    return f;
  };
  // Where each player and button is on screen.
  const places = (what) =>
    t.p.evaluate((what) =>
      Object.fromEntries(
        [...document.querySelectorAll(what)].map((el) => [
          /** @type {any} */ (el).dataset.k || el.textContent,
          Math.round(el.getBoundingClientRect().top),
        ]),
      ), what);
  const still = (then, now) =>
    Object.keys(then).every((k) => then[k] === now[k]);
  const hold = () =>
    t.p.evaluate(() => window.__FIXTURES.holdRpc = "staff_check_in");
  const answer = () =>
    t.p.evaluate(() => window.__releaseRpc("staff_check_in"));
  const refused = () =>
    t.p.locator(".fault", { hasText: "PlayerB Park: This was canceled." });
  for (const filter of ["Not here", "All"]) {
    t = await page(browser, base, crowd(), "#checkin/p-now");
    await t.p.getByRole("button", { name: new RegExp("^" + filter + " \\(") })
      .click();
    await cut("This was canceled.");
    await hold();
    await t.p.getByRole("button", { name: "Check in PlayerB Park" }).click();
    // As on an iPhone, where a tapped button doesn't take the focus that would hold the page in place.
    await t.p.evaluate(() =>
      /** @type {HTMLElement} */ (document.activeElement)?.blur()
    );
    const rows = ".ci-list .ci-row, .ci-foot .btn", then = await places(rows);
    await answer();
    await refused().waitFor();
    const now = await places(rows);
    ok(
      still(then, now) && "ci:c-1" in now &&
        await refused().getAttribute("role") === "alert" &&
        await t.p.locator(".ci-count b").innerText() === "0",
      `check-in: a late refusal moves no other row or button (${filter})`,
    );
    // For its first moment, taps go through to the row behind it.
    await refused().locator("..").evaluate((el) =>
      Promise.all(el.getAnimations().map((a) => a.finished))
    );
    await refused().getByRole("button", { name: "Dismiss" }).click();
    ok(
      !(await refused().count()) && still(now, await places(rows)),
      `check-in: nor does dismissing it (${filter})`,
    );
    await done(t);
  }

  // The same two messages while the coach is making teams.
  t = await page(browser, base, crowd(), "#checkin/p-now");
  const board = ".team-person, .team-band, [role=tab]";
  await cut(NO_SIGNAL);
  await t.p.getByRole("button", { name: "Check in PlayerB Park" }).click();
  await t.p.getByRole("tab", { name: "Teams" }).click();
  await t.p.locator(".team-person").first().waitFor();
  const teamsThen = await places(board);
  await t.p.getByRole("status").getByText("1 check-in waiting for a signal.", {
    exact: false,
  }).waitFor();
  ok(
    still(teamsThen, await places(board)),
    "teams: a check-in waiting for a signal doesn't move the teams",
  );
  await cut("This was canceled.");
  await t.p.evaluate(() => dispatchEvent(new Event("online")));
  await refused().waitFor();
  ok(
    !(await t.p.locator("#ci-waiting").count()) &&
      still(teamsThen, await places(board)),
    "teams: nor does the message going away, or a refusal",
  );
  await done(t);

  // Positions, the mix on deck, and auto-balance that spreads positions without upsetting sizes or cohorts.
  const teamFx = fx(), [seed] = teamFx.staffRoster;
  teamFx.tables.practices.at(-1).team_colors = [
    "blue",
    "white",
    "orange",
    "brown",
  ];
  teamFx.staffRoster = Array.from({ length: 12 }, (_, i) => ({
    ...seed,
    signup_id: "b-" + i,
    user_id: "u-b" + i,
    first_name: "Player" + String.fromCharCode(65 + i),
    cohort: i < 6 ? "A" : "B",
    plays_set: i === 1 || i === 7,
    plays_hole_d: i === 2 || i === 3,
    lefty: i === 8 || i === 9,
  }));
  t = await page(browser, base, teamFx, "#checkin/p-now");
  await t.p.locator(".ci-name", { hasText: "PlayerA" }).click();
  const marks = t.p.getByRole("group", { name: "Positions for PlayerA Park" });
  await marks.getByRole("button", { name: "Set", exact: true }).click();
  await t.p.getByText("Positions saved.").waitFor();
  ok(
    (await t.p.evaluate(() =>
          window.__FIXTURES.log.filter(([k]) => k === "positions").map((
            [, a],
          ) => a)
        ))
          .map((a) => [a.p_player, a.p_set, a.p_hole_d, a.p_lefty].join())
          .join() === "u-b0,true,false,false" &&
      await marks.getByRole("button", { name: "Set", exact: true })
          .getAttribute("aria-pressed") === "true",
    "teams: a coach marks who plays set from the check-in row",
  );
  await marks.getByRole("button", { name: "Set", exact: true }).click();
  await t.p.waitForFunction(() => !window.__FIXTURES.staffRoster[0].plays_set);
  await t.p.getByRole("tab", { name: "Teams" }).click();
  ok(
    /^Signed up:\s*Set 2\s*Hole D 2\s*Lefty 2$/.test(
      (await t.p.locator("#ci-mix").innerText()).trim(),
    ),
    "check-in: Teams shows the mix of positions to plan with, and no levels",
  );
  await t.p.getByRole("group", { name: "Number of teams" }).getByRole(
    "button",
    { name: "2" },
  ).click();
  let even = true;
  for (let round = 0; round < 4; round++) {
    await t.p.getByRole("button", {
      name: round ? "New teams" : "Auto-balance",
    }).click();
    if (round) {
      await t.p.getByRole("dialog").getByRole("button", {
        name: "Make new teams",
      }).click();
    }
    await t.p.waitForFunction(
      (n) =>
        window.__FIXTURES.log.filter(([k]) => k === "teams").length === n &&
        !document.querySelector("#modal .back"),
      round + 1,
    );
    even &&= await t.p.evaluate(() =>
      ["blue", "white"].every((team) => {
        const rows = window.__FIXTURES.staffRoster.filter((r) =>
          r.team === team
        );
        const n = (test) => rows.filter(test).length;
        return rows.length === 6 && n((r) => r.cohort === "A") === 3 && n((r) =>
              r.plays_set
            ) === 1 &&
          n((r) => r.plays_hole_d) === 1 && n((r) => r.lefty) === 1;
      })
    );
  }
  ok(
    even,
    "teams: auto-balance gives each side a center, a hole defender and a lefty, with sizes and cohorts even",
  );
  // Who lands where is random, so the picture is of a fixed split.
  await t.p.evaluate(() =>
    window.__FIXTURES.staffRoster.forEach((r, i) =>
      r.team = [1, 2, 4, 6, 8, 10].includes(i) ? "blue" : "white"
    )
  );
  await t.p.evaluate(() => dispatchEvent(new Event("online")));
  await t.p.waitForFunction(() =>
    [...document.querySelectorAll('[data-team="blue"] [data-player]')].map((
      x,
    ) => x.dataset.player).join() ===
      "b-1,b-2,b-4,b-6,b-8,b-10"
  );
  ok(
    !(await t.p.locator(".team-level").count()) &&
      !/\bA\s*3\b/.test(await t.p.locator("#ci-teams").innerText()) &&
      !/cohort/i.test(
        (await t.p.locator("[data-player]").first().getAttribute(
          "aria-label",
        )) || "",
      ),
    "teams: nobody's level shows",
  );
  await t.p.getByRole("button", { name: "Show levels" }).click();
  ok(
    await t.p.locator(".team-level").count() === 12,
    "teams: until the person making teams asks for them",
  );
  await t.p.getByRole("button", { name: "Show levels" }).click();

  // Two people on Blue don't come and someone new turns up: only as many people move as it takes.
  const teams = () =>
    t.p.evaluate(() =>
      Object.fromEntries(
        window.__FIXTURES.staffRoster.map((r) => [r.signup_id, r.team]),
      )
    );
  const was = await teams();
  await t.p.getByRole("button", { name: "Adjust teams" }).click();
  const dialog = t.p.getByRole("dialog");
  await dialog.getByText("The teams are even, so nobody has to move.")
    .waitFor();
  for (const name of ["PlayerB Park", "PlayerG Park", "PlayerI Park"]) {
    await dialog.getByLabel(name).check();
  }
  await dialog.getByText("1 player would change color.").waitFor();
  await dialog.getByRole("button", { name: "Save changes" }).click();
  await dialog.waitFor({ state: "detached" });
  const after = await teams();
  const count = (map, k) => Object.values(map).filter((x) => x === k).length;
  const switched = Object.keys(was).filter((id) =>
    after[id] && after[id] !== was[id]
  );
  ok(
    count(after, "blue") + count(after, "white") === 9 &&
      Math.abs(count(after, "blue") - count(after, "white")) === 1 &&
      switched.length === 1 && after["b-1"] === null,
    "teams: Adjust teams takes off who isn't coming and moves one person, not everyone",
  );
  // Whoever makes the teams can check people in from the same page, and a latecomer goes back on without a reshuffle.
  await t.p.getByRole("button", { name: "PlayerB Park is here" }).click();
  await t.p.waitForFunction(() =>
    (window.__FIXTURES.log || []).some(([k, a]) =>
      k === "check_in" && a.p_signup === "b-1" && a.p_here
    )
  );
  await t.p.getByRole("button", { name: "Adjust teams" }).click();
  await dialog.getByText("Nobody would change color.").waitFor();
  await dialog.getByText("PlayerB Park joins", { exact: false }).waitFor();
  await dialog.getByRole("button", { name: "Save changes" }).click();
  await dialog.waitFor({ state: "detached" });
  ok(
    (await teams())["b-1"] &&
      await t.p.getByRole("button", { name: "PlayerB Park is here" })
          .getAttribute("aria-pressed") === "true",
    "teams: check someone in on the Teams page, and a latecomer joins without moving anyone",
  );

  // Take one person off without marking a no-show. The teams are 5 and 5, so nothing else happens until a second goes.
  const noShows = () =>
    t.p.evaluate(() =>
      (window.__FIXTURES.log || []).filter(([k]) => k === "no_show").length
    );
  const whites = async () =>
    Object.entries(await teams()).filter(([, k]) => k === "white").map(([id]) =>
      id
    );
  const takeOff = async (id) => {
    await t.p.locator(`[data-player="${id}"]`).click();
    await t.p.getByRole("button", { name: "Take off team" }).click();
    await t.p.waitForFunction(
      (id) =>
        window.__FIXTURES.staffRoster.find((r) => r.signup_id === id).team ===
          null,
      id,
    );
  };
  const start = await teams(), [one, two] = await whites();
  await takeOff(one);
  await t.p.waitForFunction(() =>
    !document.querySelector(".team-board.choosing")
  );
  ok(
    !(await dialog.count()) && !(await noShows()),
    "teams: taking one person off doesn't make them a no-show",
  );
  await takeOff(two);
  await dialog.getByText("1 player would change color.").waitFor();
  ok(
    await dialog.getByRole("checkbox", { checked: true }).count() === 4,
    "teams: when that leaves the teams uneven, Adjust teams opens with whoever is off already checked",
  );
  await dialog.getByRole("button", { name: "Save changes" }).click();
  await dialog.waitFor({ state: "detached" });
  const evened = await teams();
  ok(
    count(evened, "blue") === 4 && count(evened, "white") === 4 &&
      evened[one] === null && evened[two] === null,
    "teams: and evens them out",
  );
  await t.p.evaluate(
    (map) =>
      window.__FIXTURES.staffRoster.forEach((r) => r.team = map[r.signup_id]),
    start,
  );
  await t.p.evaluate(() => dispatchEvent(new Event("online")));
  await t.p.waitForFunction(() =>
    document.querySelectorAll(".team-grid [data-player]").length === 10
  );
  // The big screen: names in alphabetical order, with no levels or positions.
  await t.p.getByRole("button", { name: "Big screen" }).click();
  const big = t.p.locator(".team-big");
  const lists = await big.locator(".team-big-grid ul").evaluateAll((all) =>
    all.map((ul) => [...ul.children].map((li) => li.textContent))
  );
  ok(
    lists.length === 2 && lists.flat().length === 10 &&
      lists.every((x) => x.join() === [...x].sort().join()) &&
      lists.flat().every((x) => /^Player[A-L] P\.$/.test(x)),
    "teams: the big screen lists each team by first name, with no levels",
  );
  await big.getByRole("button", { name: "Close" }).click();
  await big.waitFor({ state: "detached" });
  await done(t);

  // How people are shared out, without the screen: a new player lands with someone who offered to help, and people who
  // have just played together are split up.
  t = await page(browser, base, {}, "#practices");
  const plans = await t.p.evaluate(async () => {
    const build = [...document.scripts].map((x) =>
      x.src
    ).find((x) => x.includes("app.js")).split("app.js")[1];
    const { newTeams, adjustedTeams, unevenness } = await import(
      "/team-plan.js" + build
    );
    const colors = ["blue", "white"],
      person = (i, more) => ({
        signup_id: "s" + i,
        user_id: "u" + i,
        cohort: "B",
        ...more,
      });
    const field = Array.from(
      { length: 12 },
      (_, i) => person(i, { first_practice: i === 0 }),
    );
    let paired = 0, apart = 0;
    for (let n = 0; n < 20; n++) {
      const plan = newTeams(field, colors, false, {
        welcome: ["u5"],
        met: [["u1", "u2", 3], ["u3", "u4", 3]],
      });
      paired += plan.s0 === plan.s5 ? 1 : 0;
      apart += plan.s1 !== plan.s2 && plan.s3 !== plan.s4 ? 1 : 0;
    }
    // One late arrival at every size from 4 to 27, with levels mixed: nobody who has a team moves.
    let moved = 0;
    for (let size = 4; size < 28; size++) {
      const people = Array.from(
        { length: size },
        (_, i) => person(i, { cohort: "ABC"[i % 3] }),
      );
      const plan = newTeams(people, colors, false, { welcome: [], met: [] });
      const made = people.map((s) => ({ ...s, team: plan[s.signup_id] }));
      const next = adjustedTeams([...made, person(99)], colors, {
        welcome: [],
        met: [],
      });
      moved += made.filter((s) => next[s.signup_id] !== s.team).length;
    }
    const four = ["blue", "white", "orange", "brown"];
    const tiers = Array.from(
      { length: 16 },
      (_, i) => person(i, { cohort: i < 5 ? "A" : i < 10 ? "C" : "B" }),
    );
    const split = newTeams(tiers, four, true, { welcome: [], met: [] });
    const later = tiers.map((s) => ({ ...s, team: split[s.signup_id] })).slice(
      1,
    );
    const kept = adjustedTeams(later, four, { welcome: [], met: [] });
    const paired4 = [split, kept].every((plan) =>
      later.every((s) =>
        s.cohort === "B" ||
        four.indexOf(plan[s.signup_id]) < 2 === (s.cohort === "A")
      )
    );
    return { paired, apart, moved, paired4, cost: typeof unevenness };
  });
  ok(
    plans.paired === 20 && plans.apart === 20,
    "teams: a new player shares a team with someone who offered to help, and people who just played together don't",
  );
  ok(plans.moved === 0, "teams: one latecomer never moves anyone else");

  const names = await t.p.evaluate(async () => {
    const build = [...document.scripts].map((x) =>
      x.src
    ).find((x) => x.includes("app.js")).split("app.js")[1];
    const { campName, TEAM_NAMES } = await import("/team-names.js" + build);
    const { COLORS, SETS, TRANS_HEROES, LOST_TO_AIDS } = TEAM_NAMES;
    const playful = [...Object.values(COLORS), ...SETS].flat(),
      remembered = [...TRANS_HEROES, ...LOST_TO_AIDS].flat();
    const pools = [["black", "white", "blue", "green"], [
      "blue",
      "white",
      "orange",
      "brown",
    ], [
      "green",
      "white",
      "orange",
    ]];
    const on = (day, team_colors) =>
      team_colors.map((c) =>
        campName({
          start: Date.parse(day + "T20:00:00Z"),
          raw: { team_colors },
        }, c)
      );
    const last = {}, all = [];
    let soonest = Infinity, colored = 0, days = 0, whole = true;
    // Two years, with a practice every day.
    for (let n = 0; n < 730; n++) {
      const day = new Date(Date.UTC(2027, 0, 1 + n)).toISOString().slice(0, 10),
        pool = pools[n % 3],
        teams = on(day, pool);
      whole &&= teams.every((x) => x?.name && x.about) &&
        new Set(teams.map((x) => x.name)).size === pool.length;
      if (teams[0].name.startsWith("For ")) {
        all.push(day.slice(5));
        continue;
      }
      days++;
      colored += COLORS[pool[0]].some((x) => "The " + x.name === teams[0].name)
        ? 1
        : 0;
      for (const { name } of teams) {
        if (name in last) soonest = Math.min(soonest, n - last[name]);
        last[name] = n;
      }
    }
    return {
      count: playful.length,
      unique: new Set(playful.map((x) => x.name)).size,
      fours: [...SETS, ...TRANS_HEROES, ...LOST_TO_AIDS].every((x) =>
        x.length === 4
      ),
      told: [...playful, ...remembered].every((x) => x.name && x.about),
      // An explanation with a stray bar, or an article that lost its name, would show as a broken link.
      sourced: [...playful, ...remembered].filter((x) =>
        x.article?.trim()
      ).length,
      unsourced: remembered.filter((x) => !x.article).map((x) => x.name),
      share: colored / days,
      soonest,
      whole,
      quiet: [...new Set(all)].sort().join(),
    };
  });
  ok(
    names.count >= 300 && names.unique === names.count && names.fours &&
      names.told && names.whole,
    "teams: 300 or more names, none twice, each with a line on what it refers to",
  );
  ok(
    names.sourced >= 300 && !names.unsourced.length,
    "teams: 300 or more names say which article backs them, and so does everyone we remember",
  );
  ok(
    names.share > 0.5,
    "teams: the names play on the cap colors more than half the time",
  );
  ok(
    names.soonest >= 45,
    "teams: no name comes back within 45 days, even with a practice every day",
  );
  ok(
    names.quiet ===
      "11-14,11-15,11-16,11-17,11-18,11-19,11-20,11-25,11-26,11-27,11-28,11-29,11-30,12-01",
    "teams: in the weeks of Trans Day of Remembrance and World AIDS Day, teams are named for people we remember",
  );
  ok(
    plans.paired4,
    "teams: two A/B and two B/C teams stay that way when adjusted",
  );
  await done(t);

  // The person making teams reads who to introduce, and a player sees their team's name.
  const newFx = fx();
  newFx.tables.practices.at(-1).team_colors = ["blue", "white"];
  newFx.staffRoster.forEach((r) => r.team = "blue");
  newFx.firstPracticePlayers = { "p-now": ["u-bo"] };
  newFx.teamHints = {
    goal: ["u-bo"],
    welcome: [newFx.staffRoster[0].user_id],
    met: [],
  };
  t = await page(browser, base, newFx, "#checkin/p-now");
  await t.p.getByRole("tab", { name: "Teams" }).click();
  const camp = t.p.locator(".team-camp").first(),
    campWords = await camp.innerText();
  await camp.click();
  await t.p.getByRole("dialog").getByRole("heading", { name: campWords })
    .waitFor();
  const backed = await t.p.evaluate(async (name) => {
    const build = [...document.scripts].map((x) =>
      x.src
    ).find((x) => x.includes("app.js")).split("app.js")[1];
    const { COLORS, SETS, TRANS_HEROES, LOST_TO_AIDS } =
      (await import("/team-names.js" + build)).TEAM_NAMES;
    return [...Object.values(COLORS), ...SETS, ...TRANS_HEROES, ...LOST_TO_AIDS]
      .flat()
      .find((x) => name.endsWith(" " + x.name))?.article;
  }, campWords);
  const wiki = t.p.getByRole("dialog").locator(
    "a[href^='https://en.wikipedia.org/wiki/']",
  );
  ok(
    await wiki.count() === (backed ? 1 : 0) &&
      (!backed || (await wiki.innerText()).includes(backed)),
    "teams: a name's explanation links the article that backs it, when there is one",
  );
  await t.p.getByRole("dialog").getByRole("button", { name: "Close" }).click();
  await t.p.getByText("Alex Park is in the blessing and on Blue too.", {
    exact: false,
  }).waitFor();
  await t.p.getByRole("button", { name: "the blessing" }).click();
  await t.p.getByRole("dialog").getByRole("button", { name: "Close" }).click();
  ok(
    /N · First practice.*G · Can play goal/.test(
      await t.p.locator("#ci-teams").innerText(),
    ),
    "teams: shows who is at their first practice, who will look after them, and who can play goal",
  );
  await done(t);

  // Account: a player says what they play.
  t = await page(browser, base, fixtures(), "#account");
  const mine = t.p.locator("#my-positions");
  await mine.getByLabel("I'm happy to play goal").check();
  await mine.getByLabel("I'll look after someone at their first practice")
    .check();
  await mine.getByRole("button", { name: "Save positions" }).click();
  await t.p.getByText("Your positions are saved.").waitFor();
  ok(
    await t.p.evaluate(() =>
          Object.entries(window.__FIXTURES.positions).filter(([, on]) => on)
            .map(([k]) => k).join()
        ) ===
        "goal,welcome" &&
      await mine.getByLabel("I'm happy to play goal").isChecked(),
    "positions: a player saves their own",
  );
  await done(t);

  // Closed with a check-in still waiting, then opened again on another screen.
  t = await page(browser, base, fx(), "#checkin/p-now");
  await cut(NO_SIGNAL);
  await t.p.getByRole("button", { name: "Check in Alex Park" }).click();
  await t.p.locator("#ci-waiting").waitFor();
  await t.p.goto(base + "/#practices");
  await t.p.reload();
  await t.p.waitForFunction(() =>
    (window.__FIXTURES.log || []).some(([k, a]) => k === "check_in" && a.p_here)
  );
  ok(
    (await sent())[0].p_signup === "q-1",
    "check-in: closing the app doesn't lose a waiting check-in",
  );
  await done(t);
}
module.exports = { testCoaching };
