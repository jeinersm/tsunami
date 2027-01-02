// The front door (20270107300000_approval_door.sql, site/front-door.js): the first page, the pages behind its links, an
// account waiting for approval, someone approved for bootcamp, and the admins' list. Who waits is tested in
// tests/db/approval_door.sql.
const flat = async (l) => (await l.innerText()).replace(/\s+/g, " ");
const FORM = /^https:\/\/docs\.google\.com\/forms\//;
// What the database lets someone waiting reach (waiting_can_reach).
const REACHES = [
  "my_door",
  "my_profile",
  "my_membership",
  "my_data",
  "my_account_closing",
  "ask_for_help",
  "report_app_error",
];

async function testFrontDoor({ browser, base, page, done, ok, fixtures, coachFixtures, shot = async () => {} }) {
  const title = (t, text) => t.p.getByRole("heading", { name: text }).waitFor();
  const link = (t, text) => t.p.locator("#app").getByRole("link", { name: text, exact: true });

  let t = await page(browser, base, fixtures({ session: null }));
  await title(t, "San Francisco's LGBTQ+ water polo team");
  await shot(t, "1-first-page");
  ok(
    /Trans and nonbinary players belong here.*I'm new.*You don't need an account.*I play with Tsunami.*Use the email you use on TeamUp/
      .test(await flat(t.p.locator("#app"))) && await t.p.locator("#app input").count() === 0,
    "front door: the first page says who we are, and asks whether you're new or play here",
  );
  await t.p.setViewportSize({ width: 390, height: 844 }); // iPhone 13
  const seen = await Promise.all(
    ["I'm new", "I play with Tsunami"].map((name) =>
      t.p.getByRole("heading", { name }).evaluate((el) => el.getBoundingClientRect().bottom <= innerHeight)
    ),
  );
  ok(seen.every(Boolean), "front door: both choices are on the first screen of a phone " + seen);
  await t.p.setViewportSize({ width: 420, height: 900 });
  await link(t, "Start here").click();
  await title(t, "We'd love to meet you");
  await shot(t, "2-im-new");
  const fill = link(t, "Fill in the form");
  ok(
    FORM.test(await fill.getAttribute("href")) && await fill.getAttribute("target") === "_blank" &&
      /Tsunami is a queer team.*Someone from the team reads it and emails you.*You'll make your account after we email you/
        .test(await flat(t.p.locator("#app"))),
    "front door: someone new reads what kind of team it is, then opens the form",
  );
  await link(t, "bootcamp").click();
  await title(t, "How bootcamp works");
  await shot(t, "3-bootcamp");
  await link(t, "← Back").click();
  await link(t, "I used to play here").click();
  await title(t, "You probably have an account already");
  await shot(t, "4-played-before");
  ok(
    /We kept your history from TeamUp, so use the email you used there/.test(await flat(t.p.locator("#app"))),
    "front door: someone who used to play here is told they probably have an account",
  );
  await link(t, "Set up my account").click();
  await title(t, "Set up your account");
  await shot(t, "5-set-up");
  ok(
    await t.p.getByLabel("First name").isVisible() &&
      await t.p.getByRole("button", { name: "Create account", exact: true }).isVisible(),
    "front door: setting up an account opens the form to create one",
  );
  await t.p.goto(base + "/#visiting");
  await title(t, "Come play with us");
  await shot(t, "6-visiting");
  ok(
    /info@tsunamipolo\.org.*14-day trial/.test(await flat(t.p.locator("#app"))),
    "front door: a visiting player is told who to email and what they need",
  );
  const calls = t.calls.filter((c) => c.name || c.table).map((c) => c.name || c.table);
  ok(!calls.length, "front door: none of these pages asks the database for anything " + calls.join());
  await done(t);

  t = await page(browser, base, fixtures({ door: "waiting" }));
  await title(t, /You're almost in\.$/);
  await shot(t, "7-waiting");
  const nav = t.p.locator(".primary-nav");
  ok(
    /Someone from the team needs to approve your account\. We'll email you when it's done\./
      .test(await flat(t.p.locator("#app"))) &&
      FORM.test(await link(t, "Fill in the form").getAttribute("href")) &&
      await nav.count() === 0 && await t.p.locator("header .find").count() === 0,
    "waiting: they're told who approves them, with no way in from the menu or the bar",
  );
  for (const hash of ["#tournaments", "#team", "#training", "#search", "#practice-p-open", "#coach"]) {
    await t.p.evaluate((x) => {
      document.querySelector("#door-title").textContent = "Old page";
      location.hash = x;
    }, hash);
    await title(t, /You're almost in\.$/);
  }
  ok(true, "waiting: a link to any other page shows the same page");
  // Approved while the app is open on a page that reads nothing by itself.
  await t.p.evaluate(() => {
    location.hash = "#training";
  });
  await title(t, /You're almost in\.$/);
  await t.p.evaluate(() => {
    window.__FIXTURES.door = "open";
    location.hash = "#training/learn";
  });
  await t.p.locator(".primary-nav").waitFor();
  ok(await t.p.locator("#door-title").count() === 0, "waiting: once approved, the next page they open is the real one");
  await t.p.evaluate(() => {
    window.__FIXTURES.door = "waiting";
    location.hash = "#practices";
  });
  await title(t, /You're almost in\.$/);
  await t.p.evaluate(() => {
    location.hash = "";
  });
  await link(t, "My account").click();
  await title(t, "My account");
  await shot(t, "8-waiting-account");
  ok(
    await t.p.getByRole("button", { name: "Download my data" }).isVisible() &&
      await t.p.getByRole("button", { name: "Close my account…" }).isVisible(),
    "waiting: they can still download their data and close their account",
  );
  await link(t, "← Back").click();
  await link(t, "New player guide").click();
  await t.p.locator("#guide").waitFor();
  ok(await nav.count() === 0, "waiting: the new player guide opens");
  await shot(t, "9-waiting-guide");
  await t.p.goto(base + "/#safety");
  await t.p.getByRole("heading", { name: "Safety and conduct" }).waitFor();
  const asked = [...new Set(t.calls.map((c) => c.name))];
  const beyond = () =>
    t.calls.map((c) => c.name || c.table).filter((x) => x && x !== "settings" && !REACHES.includes(x));
  // The first load asks for the practices before it knows they're waiting, and the database refuses those.
  await t.p.goto(base + "/#");
  await title(t, /You're almost in\.$/);
  t.calls.length = 0;
  await t.p.evaluate(() => dispatchEvent(new Event("online")));
  await t.p.waitForFunction(() => true);
  await t.p.waitForTimeout(300);
  ok(
    asked.includes("my_door") && !beyond().length,
    "waiting: once it knows, the app asks only for what the database gives someone waiting " + beyond().join(),
  );
  await link(t, "New player guide").click();
  await t.p.locator("#guide").waitFor();
  const before = await nav.count();
  await t.p.evaluate(() => {
    window.__FIXTURES.door = "open";
    dispatchEvent(new Event("online"));
  });
  await nav.waitFor();
  ok(
    before === 0 && await t.p.locator("#guide").isVisible(),
    "waiting: once approved, the app opens without signing in again, also around a guide that was already open",
  );
  await done(t);

  t = await page(
    browser,
    base,
    (() => {
      const fx = fixtures({
        door: "bootcamp",
        newPlayer: {
          show: true,
          entry: { for: "bootcamp", experience: "new", stage: "applied", practice: null, host: "Harper H." },
        },
      });
      fx.tables.settings[0].features = { waitlist_intake: true };
      return fx;
    })(),
  );
  await t.p.locator("#new-player").getByText("You start at bootcamp.", { exact: false }).waitFor();
  const card = t.p.locator("#p-p-open");
  await card.getByText("Opens to you after bootcamp").waitFor();
  await shot(t, "10-bootcamp-player");
  ok(
    await card.getByRole("button", { name: /^(Field|Goalie|Sign up)/ }).count() === 0,
    "bootcamp: regular practices say they open after bootcamp, with nothing to book",
  );
  await done(t);

  const sam = {
    user_id: "u-20",
    name: "Sam Waiting",
    email: "sam@example.test",
    joined_on: "2027-01-02",
    teamup: null,
  };
  const fx = coachFixtures({
    members: [],
    newPlayers: { people: [], practices: [] },
    atDoor: {
      waiting: [sam, {
        ...sam,
        user_id: "u-21",
        name: "Robin Back",
        email: "robin@example.test",
        teamup: { id: "c-1", email: "robin.old@example.test" },
      }],
      emails: [],
    },
  });
  fx.tables.settings[0].features = { waitlist_intake: true };
  t = await page(browser, base, fx, "#coach/members");
  const list = t.p.locator("#new-players");
  await list.getByText("New players (2 waiting)").click();
  await shot(t, "11-admin");
  ok(
    /Robin Back.*Someone with this name is in TeamUp as robin\.old@example\.test/.test(await flat(list)),
    "approving: an admin sees who is waiting, and a TeamUp account that is probably theirs",
  );
  await list.getByRole("button", { name: "Approve for bootcamp: Sam Waiting" }).click();
  await t.p.getByText("Sam Waiting is approved for bootcamp and gets an email.").waitFor();
  await list.getByText("Bootcamp (1)").waitFor();
  await list.getByRole("button", { name: "Approve for practice: Sam Waiting" }).click();
  await list.getByText("Approved for practice (1)").waitFor();
  await list.getByRole("button", { name: "Approve for practice", exact: true }).click();
  await t.p.getByText("Enter the email from their form.").waitFor();
  await list.getByLabel("Email from their form").fill("kit@example.test");
  await list.getByRole("button", { name: "Approve for bootcamp", exact: true }).click();
  await list.getByText("Approved, no account yet (1)").waitFor();
  await list.getByRole("button", { name: "Take back: kit@example.test" }).click();
  await t.p.getByRole("dialog").getByRole("button", { name: "Take it back" }).click();
  await t.p.getByText("Approval taken back.").waitFor();
  const sent = (name) => t.calls.filter((c) => c.name === name).map((c) => c.values.p_for).join();
  ok(
    sent("admin_approve_account") === "bootcamp,practice" && sent("admin_approve_email") === "bootcamp" &&
      await list.getByText("Approved, no account yet").count() === 0,
    "approving: bootcamp first, practice after it, and an email before there's an account",
  );
  await done(t);
}
module.exports = { testFrontDoor };
