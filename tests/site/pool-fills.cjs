// The pool fills up: water under a practice's count, with the avatars of people whose names you can see. Called by scenarios/booking.cjs.
const { done, ok, page, refreshVisible } = require("./harness.cjs");
const { fixtures } = require("./fixtures.cjs");

async function testPoolFills({ browser, base }) {
  const count = (n) => [
    {
      practice_id: "p-member",
      field_taken: n,
      goalie_taken: 0,
      field_waitlist: 0,
      goalie_waitlist: 0,
    },
  ];
  const opened = async (n, over = {}, names = null) => {
    const f = fixtures();
    Object.assign(f.tables.practices.find((x) => x.id === "p-member"), over);
    f.tables.practice_signup_counts = count(n);
    f.tables.practice_roster = f.tables.practice_roster.filter((r) =>
      r.practice_id !== "p-member"
    ).concat(names || []);
    const t = await page(browser, base, f);
    await t.p.locator("#p-p-member .going").waitFor();
    return t;
  };
  // How much of the pool the water covers, from 0 to 1, once it has stopped moving.
  const level = (t) =>
    t.p.locator("#p-p-member .filling").evaluate(async (row) => {
      const water = row.querySelector("i");
      await Promise.all(
        water.getAnimations({ subtree: true }).map((x) =>
          x.finished.catch(() => {})
        ),
      );
      const a = row.getBoundingClientRect(), b = water.getBoundingClientRect();
      return Math.round((a.bottom - b.top) / a.height * 100) / 100;
    });
  const waves = (t) => t.p.locator("#p-p-member .filling.full").count();
  const near = (a, b) => Math.abs(a - b) < 0.05;

  let t = await opened(0);
  ok(await level(t) === 0, "the pool: no water with no one signed up");
  await done(t);

  // Avatars: one for each person whose name you can see, however many there are, inside the card.
  const names = [...Array(20)].map((_, i) => ({
    practice_id: "p-member",
    user_id: i ? "u-" + i : null, // a TeamUp booking with no account has no avatar
    role: "field",
    status: i === 19 ? "waitlist" : "confirmed",
    display_name: "Player " + i,
  }));
  t = await opened(19, {}, names);
  const swimmers = t.p.locator("#p-p-member .filling .swimmer");
  await swimmers.last().locator("img").waitFor({ state: "attached" });
  const card = await t.p.locator("#p-p-member").boundingBox();
  const boxes = await swimmers.locator("img").evaluateAll((all) =>
    all.map((
      x,
    ) => [x.getBoundingClientRect().left, x.getBoundingClientRect().right])
  );
  ok(
    boxes.length === 18 &&
      boxes.every(([a, b]) => a >= card.x && b <= card.x + card.width + 1),
    "the pool: an avatar for each of 18 people with an account, all inside the card: " +
      boxes.length,
  );
  ok(
    await t.p.locator("#p-p-member .avs .pic").count() === 3,
    "the pool: the small pictures by the count are still three",
  );
  await done(t);
  t = await opened(6);
  ok(
    !await t.p.locator("#p-p-member .swimmer").count(),
    "the pool: no avatars when names are hidden",
  );
  await done(t);

  t = await opened(6);
  ok(
    near(await level(t), 0.4) && !await waves(t),
    "the pool: 6 people fill 6 of 15 parts, with no wave yet",
  );
  ok(
    !await t.p.locator("#p-p-member .filling.moving").count() &&
      await t.p.locator("#p-p-member .filling").getAttribute("aria-hidden") ===
        "true",
    "the pool: the water is still when the page opens, and screen readers get only the count",
  );
  await t.p.evaluate(
    (rows) => window.__FIXTURES.tables.practice_signup_counts = rows,
    count(15),
  );
  await refreshVisible(t.p);
  await t.p.locator("#p-p-member .filling.full").waitFor();
  ok(
    near(await level(t), 1),
    "the pool: at 15 it is full, and the water breaks into a wave",
  );
  ok(
    /15 going/.test(await t.p.locator("#p-p-member .going").textContent()),
    "the pool: the count is still written out",
  );
  await done(t);

  for (const kind of ["bootcamp", "event"]) {
    t = await opened(15, { kind });
    ok(
      !await t.p.locator("#p-p-member .filling").count(),
      "the pool: no water on a card of kind " + kind,
    );
    await done(t);
  }
}

module.exports = { testPoolFills };
