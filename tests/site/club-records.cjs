// Club records (Coach tools, Club): voting members, club deadlines, and team news pinned to the top of Practices.
const fs = require("fs");

const member = (id, name, missing = [], rest = {}) => ({
  id,
  name,
  address_line1: "1 Pool Way",
  address_line2: null,
  city: "San Francisco",
  region: "CA",
  postcode: "94124",
  country: "US",
  membership: "Monthly",
  paused: false,
  usawp_type: null,
  missing,
  can_vote: !missing.length,
  ...rest,
});
const deadline = (id, title, rest) => ({
  id,
  kind: "insurance",
  person_id: null,
  name: "",
  title,
  label: "",
  held_on: null,
  due_on: "2027-06-30",
  note: "",
  status: "ok",
  ...rest,
});

async function testClubRecords(
  { browser, base, page, done, ok, fixtures, coachFixtures },
) {
  const fx = coachFixtures({
    voting: {
      as_of: "2027-01-12",
      quorum_pct: 40,
      voters: 2,
      quorum: 1,
      members: [
        member("v-1", "Alex Park", [], { usawp_type: "Silver" }),
        member("v-2", "Blair Chen", [], {
          membership: "Complimentary",
          paused: true,
        }),
        member("v-3", "Casey Diaz", ["usa_water_polo", "code_of_conduct"]),
      ],
    },
    deadlines: [
      deadline("d-1", "SafeSport training", {
        kind: "safesport",
        person_id: "gone",
        name: "Sam Lee",
        due_on: "2027-01-02",
        status: "overdue",
      }),
      deadline("d-2", "Pool safety meeting", {
        kind: "pool_safety_meeting",
        held_on: "2026-10-28",
        due_on: "2027-01-26",
        status: "soon",
        note: "Bring the binder",
      }),
      deadline("d-3", "Certificate of insurance (AUHSD)"),
    ],
  });
  let t = await page(browser, base, fx, "#coach/club");
  const voting = t.p.locator("#voting"), deadlines = t.p.locator("#deadlines");
  await voting.waitFor();
  const text = (await voting.innerText()).replace(/\s+/g, " ");
  ok(
    /Can vote today 2 Needed for a quorum 1/.test(text) &&
      /Monthly · USA Water Polo Silver/.test(text) &&
      /Complimentary · paused/.test(text) && !/Casey/.test(text),
    "club records: an admin sees who can vote and the quorum",
  );
  await voting.getByRole("button", { name: "Can't vote yet (1)" }).click();
  ok(
    /Casey Diaz.*USA Water Polo.*Code of conduct/.test(
      (await voting.innerText()).replace(/\s+/g, " "),
    ),
    "club records: ...and what the others are missing",
  );
  const [file] = await Promise.all([
    t.p.waitForEvent("download"),
    voting.getByRole("button", { name: "Download member register (CSV)" })
      .click(),
  ]);
  const csv = fs.readFileSync(await file.path(), "utf8");
  ok(
    file.suggestedFilename() === "tsunami-member-register-2027-01-12.csv" &&
      csv.trim().split("\r\n").length === 4 &&
      csv.includes(
        "Alex Park,1 Pool Way,,San Francisco,CA,94124,US,Monthly,Can vote,",
      ) &&
      csv.includes(`Can't vote yet,"USA Water Polo, Code of conduct"`),
    "club records: the register has each member's address, membership class and voting standing",
  );
  ok(
    (await t.p.evaluate(() => window.__FIXTURES.log)).some(([k, a]) =>
      k === "export" && a.p_what === "member_register"
    ),
    "access log: downloading the member register is noted",
  );

  // The rules are settings, and a list can be saved for a meeting (20270104030000_voting_lists.sql).
  const sheet = t.p.getByRole("dialog");
  await voting.getByRole("button", { name: "Change who can vote" }).click();
  const usawp = sheet.getByLabel("Needs a valid USA Water Polo membership");
  ok(
    await usawp.isChecked() &&
      await sheet.getByLabel("Quorum").inputValue() === "40" &&
      await sheet.getByLabel("Members with a Complimentary membership can vote")
        .isChecked(),
    "voting rules: the form starts on the rules in use",
  );
  await usawp.uncheck();
  await sheet.getByLabel("Quorum").fill("0");
  await sheet.getByRole("button", { name: "Save" }).click();
  await t.p.getByText("Enter a quorum from 1% to 100%.").first().waitFor();
  ok(
    await sheet.isVisible() && !await usawp.isChecked(),
    "voting rules: a refused save keeps the form and its choices",
  );
  await sheet.getByLabel("Quorum").fill("50");
  await sheet.getByRole("button", { name: "Save" }).click();
  await t.p.getByText("Voting rules saved.").waitFor();
  const st = await t.p.evaluate(() => window.__FIXTURES.tables.settings[0]);
  ok(
    st.voting_needs_usawp === false && st.voting_needs_code === true &&
      st.voting_quorum_pct === 50 &&
      st.voting_notice_days === 20,
    "voting rules: saved as settings",
  );
  await voting.getByRole("button", { name: "Save list for a meeting" }).click();
  await sheet.getByRole("button", { name: "Save list" }).click();
  await t.p.getByText("Choose the day of the meeting.").first().waitFor();
  await sheet.getByLabel("Day of the meeting").fill("2027-02-28");
  ok(
    /Tell members about this meeting by .*Feb 8/.test(await sheet.innerText()),
    "voting lists: the form says when members must be told",
  );
  await sheet.getByLabel("Note, such as proxies").fill("Two proxies");
  await sheet.getByRole("button", { name: "Save list" }).click();
  await t.p.getByText("Voting list saved.").waitFor();
  ok(
    /Annual meeting, .*Feb 28.*2 voters · 1 needed for a quorum .*saved .* by Sam Lee · notice due .*Feb 8.*Two proxies/
      .test((await voting.innerText()).replace(/\s+/g, " ")),
    "voting lists: a saved list shows its meeting, counts and notice day",
  );
  const [sheetFile] = await Promise.all([
    t.p.waitForEvent("download"),
    voting.getByRole("button", {
      name: /^Download the voting list for Annual meeting/,
    }).click(),
  ]);
  const rows = fs.readFileSync(await sheetFile.path(), "utf8");
  ok(
    sheetFile.suggestedFilename() === "tsunami-voting-list-2027-02-28.csv" &&
      rows.includes("Alex Park,Monthly,Can vote,") &&
      rows.includes("Blair Chen,Complimentary (paused),Can vote,") &&
      !rows.includes("Pool Way"),
    "voting lists: the download has names and standing, and no addresses",
  );
  await voting.getByRole("button", {
    name: /^Remove the voting list for Annual meeting/,
  }).click();
  await t.p.getByRole("dialog").getByRole("button", { name: "Remove" }).click();
  await t.p.getByText("Voting list removed.").waitFor();
  ok(
    !(await voting.getByText("Saved voting lists").count()),
    "voting lists: one can be removed",
  );

  const list = (await deadlines.innerText()).replace(/\s+/g, " ");
  ok(
    /SafeSport training · Sam Lee Expired .*Overdue/.test(list) &&
      /Last held Oct 28.* · next due .*Bring the binder.*Due soon/.test(list) &&
      /AUHSD.*Up to date/.test(list),
    "club deadlines: what is overdue, due soon and up to date",
  );
  await deadlines.getByRole("button", { name: "Add a deadline" }).click();
  const form = t.p.getByRole("dialog");
  ok(
    await form.getByLabel("Date of the last meeting").isVisible() &&
      !(await form.getByLabel("Whose certification").count()),
    "club deadlines: a safety meeting asks for the last meeting's date",
  );
  await form.getByLabel("What to track").selectOption("cpr");
  await form.getByLabel("Expiration date").fill("2028-01-31");
  await form.getByRole("button", { name: "Save" }).click();
  await t.p.getByText("Choose whose certification this is.").waitFor();
  ok(
    await form.isVisible(),
    "club deadlines: a refused save keeps the form open and says why",
  );
  await form.getByLabel("Whose certification").selectOption({ index: 1 });
  await form.getByRole("button", { name: "Save" }).click();
  await t.p.getByText("Deadline saved.").waitFor();
  const saved =
    t.calls.filter((c) => c.name === "coach_save_compliance").at(-1).values;
  ok(
    saved.p_id === null && saved.p_kind === "cpr" && !!saved.p_person &&
      saved.p_date === "2028-01-31" &&
      await deadlines.getByText(/CPR certification · /).isVisible(),
    "club deadlines: a certification is saved for a coach",
  );
  await deadlines.getByRole("button", {
    name: "Edit SafeSport training for Sam Lee",
  }).click();
  ok(
    await form.getByLabel("Whose certification").inputValue() === "gone",
    "club deadlines: a certification of someone who left the staff keeps their name",
  );
  await form.getByRole("button", { name: "Remove" }).click();
  await t.p.getByRole("dialog").getByRole("button", { name: "Remove" }).click();
  await t.p.getByText("Deadline removed.").waitFor();
  ok(
    !(await deadlines.getByText("SafeSport training").count()),
    "club deadlines: one can be removed",
  );
  await done(t);

  // Both switches off: no link, and an old bookmark says where to turn them on.
  const off = coachFixtures();
  off.tables.settings[0].features = {
    voting_standing: false,
    compliance_tracker: false,
  };
  t = await page(browser, base, off, "#coach/club");
  await t.p.getByText("Club records are off.").waitFor();
  ok(
    !(await t.p.locator("nav[aria-label='Coach tools'] a", {
      hasText: "Club records",
    }).count()) &&
      !t.calls.some((c) => c.name === "coach_voting_members"),
    "club records: hidden while both features are off",
  );
  await done(t);

  const news = [{
    id: "n-1",
    title: "Annual meeting on February 1",
    body: "Read the candidates' statements before you vote.",
    link_url: "https://www.tsunamipolo.org/agm",
    link_label: "Statements",
    starts_on: null,
    expires_on: "2027-02-01",
    pinned: true,
    created_at: "2027-01-10T18:00:00Z",
  }];
  t = await page(browser, base, fixtures({ teamNews: news }), "#practices");
  await t.p.locator("article.card").first().waitFor();
  ok(
    !(await t.p.getByText("Annual meeting on February 1").count()) &&
      !t.calls.some((c) => c.name === "team_news_feed"),
    "pinned news: Practices neither shows nor loads it while the feature is off",
  );
  await done(t);
  const on = fixtures({ teamNews: news });
  on.tables.settings[0].features = { club_notices: true };
  t = await page(browser, base, on, "#practices");
  await t.p.getByText("Annual meeting on February 1").waitFor();
  ok(
    await t.p.getByRole("link", { name: "Statements ↗" }).getAttribute(
      "href",
    ) === "https://www.tsunamipolo.org/agm",
    "pinned news: shown on Practices with its link",
  );
  await t.p.getByRole("button", { name: "Hide Annual meeting on February 1" })
    .click();
  await t.p.reload();
  await t.p.locator("article.card").first().waitFor();
  ok(
    !(await t.p.getByText("Annual meeting on February 1").count()),
    "pinned news: hiding it lasts after a reload",
  );
  await done(t);

  const staff = coachFixtures({ staff: true });
  staff.tables.settings[0].features = { club_notices: true };
  t = await page(browser, base, staff, "#news");
  await t.p.getByLabel("Headline").fill("Elections open");
  await t.p.getByLabel("Details").fill("Nominate someone by Friday.");
  await t.p.getByLabel("Pin to the top of Practices").check();
  await t.p.getByRole("button", { name: "Post announcement" }).click();
  await t.p.getByText("Pinned", { exact: true }).waitFor();
  ok(
    t.calls.find((c) => c.name === "coach_post_team_news").values.p_pinned ===
      true,
    "pinned news: a coach can pin an announcement",
  );
  await done(t);
}

module.exports = { testClubRecords };
