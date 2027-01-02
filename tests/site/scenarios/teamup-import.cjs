// Club tools: the TeamUp upload.
// Called by smoke.cjs.
const fs = require("fs");
const { becomes, done, ok, openCoach, page } = require("../harness.cjs");
const { ME } = require("../fixtures.cjs");
const { coachFixtures } = require("../staff-fixtures.cjs");

async function testTeamUpImport({ browser, base }) {
  // 26. TeamUp upload: files read in the browser, imported in order and in chunks, then Finish import.
  const BOM = "﻿";
  const custCsv = BOM +
    'Full Name,Email,Gender,Phone Number,Customer Issues,Gender\r\n"Rivera, Jamie",Jamie@Example.test ,Woman,4155550100,"line one\nline two",Male\r\nNo Email Person,,,,,\r\n';
  // TeamUp's Dec 2026 layout for Customer Memberships ("Customer Name", "Customer Email", "Membership Name").
  const memCsv = BOM +
    "Customer Name,Customer Email,Other Active,Membership Name,Type,Status,Payment Processor,Purchase Date,Start Date,Expiration Date\r\n" +
    "Jamie Rivera,jamie@example.test,,Monthly Membership - Recurring,recurring,active,Stripe,2026-11-20,2026-11-20,\r\n";
  const attRows = Array.from(
    { length: 1201 },
    (_, i) =>
      `Pat Doe,pat@example.test,2026-11-${
        String(1 + (i % 28)).padStart(2, "0")
      },6:45 p.m.,Water Polo Practice,MLK Pool,"Coach A, Coach B",Drop in,,Attended`,
  );
  const attCsv = BOM +
    "Customer,Email,Date,Time,Class Type,Venue,Instructors,Booking Method,Membership,Status\n" +
    attRows.join("\n") + "\n";
  const emailsCsv = "Name,Email\nNo Email Person,nep@example.test\n";
  const tuPeople = [
    {
      id: "tu1",
      name: "Jamie Rivera",
      email: "jamie@example.test",
      other_names: [],
      phone: "4155550100",
      birthday: null,
      birthday_left_out: false,
      usaw_number: null,
      odd_usaw: false,
      notes: null,
      in_customer_list: true,
      events_count: 40,
      last_seen: "2026-11-20T02:45:00Z",
      linked_user: ME,
      linked_name: "Jamie Rivera",
      linked_email: "me@example.test",
      linked_at: "2026-12-01T00:00:00Z",
      linked_by_coach: false,
      no_auto_link: false,
      applied: {},
      entitlements: {
        membership: {
          plan: "Monthly",
          ends: "2027-01-19T08:00:00Z",
          complimentary: false,
        },
        credits: [],
        notes: [],
        skipped: [],
        credit_balance_cents: 0,
      },
      flags: [],
    },
    {
      id: "tu2",
      name: "No Email Person",
      email: null,
      other_names: [],
      phone: null,
      birthday: null,
      birthday_left_out: true,
      usaw_number: "12",
      odd_usaw: true,
      notes: null,
      in_customer_list: true,
      events_count: 3,
      last_seen: null,
      linked_user: null,
      linked_name: null,
      linked_email: null,
      linked_at: null,
      linked_by_coach: false,
      no_auto_link: false,
      applied: null,
      entitlements: {
        membership: null,
        credits: [{ count: 2, kinds: ["bootcamp"] }],
        notes: [],
        skipped: [],
        credit_balance_cents: 0,
      },
      flags: ["no email", "birthday left out: TeamUp had them under 18"],
    },
  ];
  // A long-time TeamUp regular with no account here yet: 70 sessions, all of them shown in the TeamUp tab (021).
  const tuSessions = Array.from(
    { length: 70 },
    (_, i) => ({
      source: "teamup",
      starts_at: new Date(Date.UTC(2026, 10, 20, 2, 45) - i * 7 * 864e5)
        .toISOString(),
      what: "Water Polo Practice",
      venue: "MLK Pool",
      role: null,
      status: i === 2 ? "no-show" : "came",
      paid_with: "Drop in",
      amount_cents: null,
    }),
  );
  const tuHist = {
    attendances: [],
    invoices: [],
    memberships: [],
    sessions: tuSessions,
    teamup_memberships: [],
    account_credits: [],
    payments: [{
      source: "teamup",
      at: "2026-11-01T00:00:00Z",
      description: "Class Registration: Water Polo Practice",
      kind: "teamup",
      amount_cents: 1500,
      refunded_cents: 0,
      status: "paid",
      receipt_url: null,
    }],
    totals: {
      came: 69,
      no_shows: 1,
      late_cancels: 0,
      first_came: tuSessions[69].starts_at,
      from_teamup: 70,
      paid_cents: 1500,
      refunded_cents: 0,
    },
  };
  // 030: possible duplicates, merged only when a coach presses Merge.
  const side = (id, name, email, sessions, extra) => ({
    id,
    name,
    email,
    other_names: [],
    also_emails: [],
    phone: "4155550100",
    birthday: null,
    in_customer_list: true,
    sessions,
    first_session: "2024-01-10T02:45:00Z",
    last_session: "2026-11-20T02:45:00Z",
    active_memberships: [],
    linked: false,
    linked_name: null,
    ...extra,
  });
  tuPeople.push({
    ...tuPeople[0],
    id: "tu3",
    name: "Jamie R. Rivera",
    email: "jamie.r@example.test",
    linked_user: null,
    linked_name: null,
    linked_email: null,
    events_count: 4,
    flags: [],
    also_emails: [],
  });
  const tuDupes = [
    {
      a: side("tu1", "Jamie Rivera", "jamie@example.test", 40, {
        linked: true,
        linked_name: "Jamie Rivera",
        active_memberships: ["Monthly Membership - Recurring"],
      }),
      b: side("tu3", "Jamie R. Rivera", "jamie.r@example.test", 4),
      matches: ["same name", "same phone number"],
      differences: ["two different emails"],
      can_merge: true,
    },
    {
      a: side("tu4", "Sam Same", "sam1@example.test", 2),
      b: side("tu5", "Sam Same", "sam2@example.test", 9),
      matches: ["same name"],
      differences: ["different birthdays", "two different emails"],
      can_merge: true,
    },
    {
      a: side("tu6", "Dana Diff", "dana1@example.test", 1, {
        linked: true,
        linked_name: "Dana One",
      }),
      b: side("tu7", "Dana Diff", "dana2@example.test", 1, {
        linked: true,
        linked_name: "Dana Two",
      }),
      matches: ["same name"],
      differences: [
        "two different emails",
        "connected to two different accounts",
      ],
      can_merge: false,
    },
  ];
  const t = await page(
    browser,
    base,
    coachFixtures({
      tuPeople,
      tuHist,
      tuDupes,
      tuSummary: {
        imports: [{
          kind: "customer_list",
          file: "customer_list.csv",
          rows: 2,
          at: "2026-12-12T18:00:00Z",
        }],
        people: 2,
        connected: 1,
        without_email: 1,
        future_registrations: 10,
        unmatched_registrations: [{
          name: "Pat Doe",
          email: "pat@example.test",
          starts_at: "2026-12-20T02:45:00Z",
          class_type: "Water Polo Practice",
          venue: "MLK Pool",
        }],
      },
    }),
    "#coach/teamup",
  );
  await t.p.getByRole("heading", { name: "Bring over TeamUp" }).waitFor();
  ok(
    await t.p.getByText(
      /1 future TeamUp booking with no matching session here/,
    ).isVisible(),
    "lists future TeamUp bookings with no session here",
  );
  ok(
    !t.calls.some((c) => c.name === "coach_members" || c.name === "coach_teamup_history"),
    "the TeamUp overview defers the member directory and individual history",
  );
  await t.p.evaluate(() => {
    window.__FIXTURES.holdRpc = "coach_members";
  });
  await t.p.locator("#tulist").getByText("No Email Person").click();
  await t.p.waitForFunction(() => window.__heldRpcs.coach_members?.length === 1);
  await openCoach(t.p, "Practices");
  await t.p.getByRole("heading", { name: "Practices and events" }).waitFor();
  await t.p.evaluate(() => {
    window.__FIXTURES.holdRpc = null;
    window.__releaseRpc("coach_members");
  });
  ok(
    !(await t.p.getByRole("dialog").count()),
    "a delayed TeamUp lookup cannot reopen the person dialog after navigation",
  );
  await openCoach(t.p, "TeamUp");
  await t.p.getByRole("heading", { name: "Bring over TeamUp" }).waitFor();
  await t.p.locator("#tu_files").setInputFiles([
    {
      name: "customer_list.csv",
      mimeType: "text/csv",
      buffer: Buffer.from(custCsv),
    },
    {
      name: "unrecognized.csv",
      mimeType: "text/csv",
      buffer: Buffer.from("Not a TeamUp export\n"),
    },
  ]);
  await t.p.getByText(
    "unrecognized.csv doesn't look like a TeamUp export. Nothing was imported.",
  ).waitFor();
  ok(
    !t.calls.some((c) => c.name === "coach_teamup_import" || c.name === "coach_teamup_sync"),
    "a batch with an unrecognized file is rejected before importing any file",
  );
  await t.p.locator("#app:not(.busy) #tu_files").waitFor();
  await t.p.evaluate(() => {
    const read = File.prototype.text;
    File.prototype.text = function () {
      if (this.name !== "slow_customer_list.csv") return read.call(this);
      return new Promise((resolve) => {
        window.__resumeTeamUpRead = () => resolve(read.call(this));
      });
    };
  });
  const beforeOverlap = t.calls.filter((c) => c.name === "coach_teamup_import_begin").length;
  await t.p.locator("#tu_files").setInputFiles([
    {
      name: "slow_customer_list.csv",
      mimeType: "text/csv",
      buffer: Buffer.from(custCsv),
    },
  ]);
  await t.p.waitForFunction(() => window.__resumeTeamUpRead);
  await t.p.locator("#tu_files").setInputFiles([
    {
      name: "second_customer_list.csv",
      mimeType: "text/csv",
      buffer: Buffer.from(custCsv),
    },
  ]);
  await t.p.evaluate(() => window.__resumeTeamUpRead());
  await t.p.getByRole("dialog").getByText(/Customer List/).waitFor();
  ok(
    t.calls.filter((c) => c.name === "coach_teamup_import_begin").length ===
      beforeOverlap + 1,
    "a second file selection cannot start another import while the first file read is pending",
  );
  await t.p.getByRole("dialog").getByRole("button", { name: "Keep" }).click();
  await t.p.locator("#app:not(.busy) #tu_files").waitFor();
  const beginBeforePreflight = t.calls.filter((c) => c.name === "coach_teamup_import_begin").length;
  await t.p.locator("#tu_files").setInputFiles([
    {
      name: "customer_list_a.csv",
      mimeType: "text/csv",
      buffer: Buffer.from(custCsv),
    },
    {
      name: "customer_list_b.csv",
      mimeType: "text/csv",
      buffer: Buffer.from(custCsv),
    },
  ]);
  await t.p.getByText(
    "Choose only one Customer List report at a time. Nothing was imported.",
  ).waitFor();
  await t.p.locator("#app:not(.busy) #tu_files").setInputFiles([
    {
      name: "broken.csv",
      mimeType: "text/csv",
      buffer: Buffer.from('Full Name,Email\n"Broken,b@example.test'),
    },
  ]);
  await t.p.getByText(
    "The CSV ends inside a quoted field. Nothing was imported.",
  ).waitFor();
  ok(
    t.calls.filter((c) => c.name === "coach_teamup_import_begin").length ===
      beginBeforePreflight,
    "duplicate reports and malformed CSV are rejected before creating a staged run",
  );
  await t.p.locator("#tu_files").setInputFiles([
    {
      name: "empty_credits.csv",
      mimeType: "text/csv",
      buffer: Buffer.from("Balance,Email\n"),
    },
  ]);
  await t.p.getByRole("dialog").waitFor();
  await t.p.evaluate(() => {
    window.__FIXTURES.teamupPublishError = {
      code: "P0001",
      message: "A staged report is missing a chunk.",
    };
    window.__FIXTURES.teamupStatusError = {
      message: "Network request failed.",
    };
  });
  await t.p.getByRole("dialog").getByRole("button", {
    name: "Import reports",
  }).click();
  await t.p.locator(".fault").getByText("A staged report is missing a chunk.")
    .waitFor();
  ok(
    true,
    "a rejected publication shows the database error even when its status lookup fails",
  );
  await t.p.evaluate(() => {
    window.__FIXTURES.teamupPublishError = null;
    window.__FIXTURES.teamupStatusError = null;
  });
  const chunksBeforeEmpty = t.calls.filter((c) => c.name === "coach_teamup_import_chunk").length;
  await t.p.locator("#tu_files").setInputFiles([
    {
      name: "empty_credits.csv",
      mimeType: "text/csv",
      buffer: Buffer.from("Balance,Email\n"),
    },
  ]);
  const beforePublish = t.calls.filter((c) => c.name === "coach_teamup_import_publish").length;
  await t.p.getByRole("dialog").getByText(
    /One of these reports is empty/,
  ).waitFor();
  ok(
    t.calls.filter((c) => c.name === "coach_teamup_import_publish").length ===
      beforePublish,
    "empty files wait for explicit approval",
  );
  await t.p.getByRole("dialog").getByRole("button", {
    name: "Import reports",
  }).click();
  await t.p.getByText("Account Credits: 0 rows").waitFor();
  const emptyManifest = await t.p.evaluate(() => window.__FIXTURES.teamupManifest[0]);
  ok(
    emptyManifest.row_count === 0 && emptyManifest.chunk_count === 0 &&
      emptyManifest.columns.join(",") === "Balance,Email" &&
      t.calls.filter((c) => c.name === "coach_teamup_import_chunk").length ===
        chunksBeforeEmpty,
    "header-only reports send their headers for server validation and publish without fake chunks",
  );
  await t.p.locator("#app:not(.busy)").waitFor(); // files chosen while something saves are ignored
  const importsBeforeBatch = await t.p.evaluate(() => (window.__FIXTURES.imports || []).length);
  await t.p.locator("#tu_files").setInputFiles([
    {
      name: "attendances.csv",
      mimeType: "text/csv",
      buffer: Buffer.from(attCsv),
    },
    {
      name: "missing_emails.csv",
      mimeType: "text/csv",
      buffer: Buffer.from(emailsCsv),
    },
    {
      name: "customer_list.csv",
      mimeType: "text/csv",
      buffer: Buffer.from(custCsv),
    },
    {
      name: "customer_memberships.csv",
      mimeType: "text/csv",
      buffer: Buffer.from(memCsv),
    },
  ]);
  await t.p.getByRole("dialog").getByRole("button", {
    name: "Import reports",
  }).click();
  await t.p.getByText(/All Attendances: 1,201 rows/).waitFor({
    timeout: 20000,
  });
  await t.p.locator("#app:not(.busy)").waitFor(); // the rows can show a moment before the upload has its own answer
  const imps = await t.p.evaluate(
    (start) => window.__FIXTURES.imports.slice(start),
    importsBeforeBatch,
  );
  ok(
    imps.map((i) => i.kind).join(",") ===
      "customer_list,emails,memberships,attendances,attendances,attendances",
    "files are imported Customer List first, then the emails file (so sessions without an email land under it), then the rest: " +
      imps.map((i) => i.kind).join(","),
  );
  const m0 = imps.find((i) => i.kind === "memberships").first;
  ok(
    m0["Customer Email"] === "jamie@example.test" &&
      m0["Membership Name"] === "Monthly Membership - Recurring",
    "TeamUp's newer Customer Memberships layout is recognised and sent as it is",
  );
  ok(
    imps.filter((i) => i.kind === "attendances").map((i) => i.n + ":" + i.replace).join(",") ===
      "500:true,500:false,201:false",
    "1,201 rows go in chunks of 500, replacing only on the first",
  );
  const c0 = imps[0].first;
  ok(
    c0["Gender"] === "Woman" && c0["Gender (2)"] === "Male",
    'a repeated column name keeps its first column (the Customer List\'s gender), the second becomes "Gender (2)"',
  );
  ok(
    c0["Full Name"] === "Rivera, Jamie" &&
      c0["Email"] === "Jamie@Example.test " &&
      c0["Customer Issues"] === "line one\nline two" &&
      !Object.keys(c0).some((k) => k.startsWith("﻿")),
    "CSV parsing: byte-order mark, quoted commas and line breaks",
  );
  ok(
    imps.find((i) => i.kind === "attendances").first.Instructors ===
      "Coach A, Coach B",
    "quoted commas inside a row",
  );
  ok(
    await t.p.getByText(
      /All Attendances: 1,201 rows · 2 rows for people with no email left out: give them an email below, then upload All Attendances again/,
    ).isVisible(),
    "sessions left out for people with no email are counted, with what to do",
  );
  ok(
    t.calls.some((c) => c.type === "rpc" && c.name === "coach_teamup_import_publish") &&
      t.calls.some((c) => c.type === "rpc" && c.name === "coach_teamup_import_status") &&
      !t.calls.some((c) => c.type === "rpc" && c.name === "coach_teamup_import") &&
      await t.p.getByText(
        /3 future bookings matched to sessions · 2 accounts newly connected/,
      ).isVisible(),
    "the staged upload queues an atomic publication, polls its status, and never calls the old import RPC",
  );
  await t.p.evaluate(() => {
    window.__FIXTURES.teamupWorkerStalled = true;
  });
  await t.p.getByRole("button", { name: "Check import status" }).click();
  await t.p.locator("#tu_status").getByText(
    /The TeamUp import is stuck/,
  ).waitFor();
  ok(
    true,
    "the TeamUp status check distinguishes a stalled worker from a healthy queued run",
  );
  ok(
    await becomes(async () =>
      await t.p.getByText(/Emails that didn't match anyone/).isVisible() &&
      await t.p.getByText("All Attendances: 1,201 rows").isVisible()
    ),
    "emails that matched nobody are listed; counts read 1,201",
  );
  ok(
    await becomes(async () =>
      await t.p.getByText(
        /1 already used by another TeamUp person \(see Possible duplicates\)/,
      ).isVisible()
    ),
    "an email another TeamUp person already has is sent to Possible duplicates, not merged",
  );
  ok(
    !(await t.p.locator("#tulist").innerText()).includes("null"),
    "no stray text under the people list",
  );
  await t.p.locator("#tulist").getByText("No Email Person").waitFor();
  ok(
    !(await t.p.locator("#tulist").getByText("Jamie Rivera").count()),
    "Needs a look shows only people with flags",
  );
  await t.p.locator("#tulist").getByText("No Email Person").click();
  ok(
    await becomes(async () =>
      await t.p.getByRole("dialog").getByText(
        /Left out \(TeamUp had them under 18\)/,
      ).isVisible() &&
      await t.p.getByRole("dialog").getByText(/2 credits for bootcamps/)
        .isVisible()
    ),
    "person details: birthday left out, bootcamp credits carried over",
  );
  await t.p.getByRole("dialog").locator("summary", {
    hasText: "TeamUp history",
  }).click();
  const tuBox = t.p.getByRole("dialog").locator(".mhist");
  await tuBox.getByRole("button", { name: "Show more (45 more)" }).waitFor();
  ok(
    (await tuBox.locator(".list").first().locator(".li").count()) === 25 &&
      /69\s*Attended/.test(await tuBox.innerText()),
    "a TeamUp person's history opens with the 25 most recent of all 70 sessions and their totals",
  );
  await tuBox.getByRole("button", { name: "Show more (45 more)" }).click();
  ok(
    (await tuBox.locator(".list").first().locator(".li").count()) === 70 &&
      t.calls.some((c) => c.type === "rpc" && c.name === "coach_teamup_history"),
    "...and Show more shows every one: no limit per person",
  );
  await t.p.locator("#tu_email").fill("nep@example.test");
  await t.p.getByRole("button", { name: "Save email" }).click();
  await t.p.getByText("Email saved.").waitFor();
  ok(
    (await t.p.evaluate(() => window.__FIXTURES.log)).some(([k, a]) =>
      k === "set_email" && a.p_customer === "tu2" &&
      a.p_email === "nep@example.test"
    ),
    "coach gives a TeamUp person an email",
  );
  await t.p.getByRole("button", { name: "Everyone" }).click();
  await t.p.locator("#tulist").getByText("Jamie Rivera").click();
  await t.p.getByRole("dialog").getByText(/Monthly until Jan 19, 2027/)
    .waitFor();
  await t.p.getByRole("dialog").getByRole("button", { name: "Disconnect" })
    .click();
  await t.p.getByRole("dialog").filter({ hasText: "taken back" }).getByRole(
    "button",
    { name: "Disconnect" },
  ).click();
  await t.p.getByText("Disconnected.").waitFor();
  ok(
    (await t.p.evaluate(() => window.__FIXTURES.log)).some(([k, a]) => k === "unlink" && a.p_customer === "tu1"),
    "coach disconnects a TeamUp person",
  );
  const dupes = t.p.locator("#tu_dupes");
  await dupes.getByRole("heading", { name: "Possible duplicates" }).waitFor();
  await dupes.getByText("How this works").click();
  // How it was opened survives a redraw, like every other part of the screen.
  await t.p.evaluate(() => window.dispatchEvent(new Event("hashchange")));
  const dtxt = await dupes.innerText();
  ok(
    /Merge puts their sessions, payments and memberships in one record/.test(dtxt) &&
      /same phone number/.test(dtxt) &&
      /two different emails/.test(dtxt) &&
      /40 sessions · Jan 9, 2024 to Nov 19, 2026/.test(dtxt) &&
      /Active in TeamUp: Monthly Membership - Recurring/.test(dtxt) &&
      /Connected to Jamie Rivera/.test(dtxt),
    "possible duplicates show both records side by side with what matches and what differs" +
      (process.env.DEBUG ? JSON.stringify(dtxt) : ""),
  );
  ok(
    (await dupes.locator(".li.dupe").nth(2).getByRole("button", {
          name: "Merge",
        }).count()) === 0 &&
      /Connected to two different accounts\. Disconnect one first\./.test(
        await dupes.locator(".li.dupe").nth(2).innerText(),
      ),
    "a pair connected to two different accounts can't be merged from here",
  );
  await dupes.locator(".li.dupe").first().getByRole("button", {
    name: "Merge",
  }).click();
  await t.p.getByRole("dialog").getByText(
    /Jamie Rivera \(jamie@example\.test\) and Jamie R\. Rivera \(jamie\.r@example\.test\) become one record/,
  ).waitFor();
  ok(
    !(await t.p.evaluate(() => (window.__FIXTURES.log || []).some(([k]) => k === "merge"))),
    "nothing is merged before the coach confirms",
  );
  await t.p.getByRole("dialog").getByRole("button", { name: "Merge" })
    .click();
  await t.p.getByText(
    "Merged into one record: Jamie Rivera (jamie@example.test).",
  ).waitFor();
  ok(
    (await t.p.evaluate(() => window.__FIXTURES.log)).some(([k, a]) =>
      k === "merge" && a.p_a === "tu1" && a.p_b === "tu3"
    ),
    "Merge merges that pair after the coach confirms",
  );
  await t.p.locator("#tu_dupes .li.dupe").nth(1).getByRole("button", {
    name: "Not the same person",
  }).click();
  await t.p.getByRole("dialog").getByText("each keep their own record").waitFor();
  await t.p.getByRole("dialog").getByRole("button", { name: "Two people" }).click();
  await t.p.getByText("Noted. They won't be suggested again.").waitFor();
  ok(
    (await t.p.evaluate(() => window.__FIXTURES.log)).some(([k, a]) =>
      k === "not_same" && a.p_a === "tu4" && a.p_b === "tu5"
    ),
    "Not the same person is remembered for that pair",
  );
  await t.p.locator("#tulist").getByText("No Email Person").click();
  await t.p.getByRole("dialog").locator("summary", {
    hasText: "Same person as another TeamUp record?",
  }).click();
  await t.p.locator("#tu_merge_with").fill(
    "Jamie R. Rivera (jamie.r@example.test)",
  );
  await t.p.getByRole("dialog").getByRole("button", { name: "Merge…" })
    .click();
  await t.p.getByRole("dialog").getByRole("button", { name: "Merge" })
    .click();
  await t.p.getByText(/Merged into one record/).waitFor();
  ok(
    (await t.p.evaluate(() => window.__FIXTURES.log)).some(([k, a]) =>
      k === "merge" && a.p_a === "tu2" && a.p_b === "tu3"
    ),
    "a coach can merge a person with any other TeamUp record from their details",
  );
  await openCoach(t.p, "Practices");
  await t.p.getByRole("heading", { name: "Practices and events" }).waitFor();
  await openCoach(t.p, "TeamUp");
  await t.p.locator("#tu_status").getByText(
    /The TeamUp import is stuck/,
  ).waitFor();
  ok(
    true,
    "reopening TeamUp automatically shows the saved run’s stalled status",
  );
  await t.p.evaluate(() => {
    window.__FIXTURES.tuHandoff = [
      {
        needs_attention: false,
        name: "Rae Connected",
        email: "rae@example.test",
        teamup_membership: "Tsunami Monthly",
        teamup_type: "recurring",
        teamup_next_charge: "2027-01-12",
        covered_until: "2027-01-11",
        connected: true,
        tsunami_plan: "Monthly",
        tsunami_status: "active",
        tsunami_until: "2027-01-11",
        tsunami_renews: false,
        billing_owner: "Tsunami, when they renew here",
        action:
          "Stop the TeamUp renewal before Jan 12, 2027. Covered here until Jan 11, 2027; they buy their next membership here.",
      },
      {
        needs_attention: true,
        name: "Lou Loose",
        email: "lou@example.test",
        teamup_membership: "Tsunami Quarterly",
        teamup_type: "recurring",
        teamup_next_charge: "2027-03-12",
        covered_until: "2027-03-11",
        connected: false,
        tsunami_plan: null,
        tsunami_status: null,
        tsunami_until: null,
        tsunami_renews: false,
        billing_owner: "Tsunami, once they sign up",
        action:
          "Stop the TeamUp renewal before Mar 12, 2027. No account here yet: they need one, and a membership here, before cover ends Mar 11, 2027.",
      },
    ];
  });
  const [handoff] = await Promise.all([
    t.p.waitForEvent("download"),
    t.p.locator("#tu_handoff").getByRole("button", {
      name: "Download renewal handoff (CSV)",
    }).click(),
  ]);
  const handoffLines = fs.readFileSync(await handoff.path(), "utf8").replace(
    /^\uFEFF/,
    "",
  ).trim().split("\r\n");
  ok(
    /^sf-tsunami-renewal-handoff-\d{4}-\d{2}-\d{2}\.csv$/.test(
      handoff.suggestedFilename(),
    ) &&
      handoffLines.length === 3 &&
      handoffLines[0].startsWith(
        "Needs attention,Name,Email,TeamUp membership,TeamUp next charge",
      ) &&
      handoffLines[1].startsWith(
        "Yes,Lou Loose,lou@example.test,Tsunami Quarterly,2027-03-12,2027-03-11,No,",
      ) &&
      handoffLines[2].startsWith(",Rae Connected,") &&
      handoffLines[2].includes(
        '"Stop the TeamUp renewal before Jan 12, 2027.',
      ),
    "the renewal handoff downloads every TeamUp member, the ones needing attention first, with what to do",
  );
  await t.p.getByText(
    "2 members in the renewal handoff, 1 needing attention.",
  ).waitFor();
  ok(true, "...and says how many need attention");
  await done(t);
}
module.exports = { testTeamUpImport };
