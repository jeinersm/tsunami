// Coach tools: the USA Water Polo import.
// Called by smoke.cjs.
const { done, ok, openCoach, page, widerThanScreen } = require(
  "../harness.cjs",
);
const { ME, OTHER } = require("../fixtures.cjs");
const { coachFixtures } = require("../staff-fixtures.cjs");

async function testUsaWaterPoloImport({ browser, base }) {
  let t;
  // 26b. USA Water Polo import: the export is read in the browser and staged; the database matches and says what
  //      would change; uncertain matches are answered card by card (answers kept); Apply shows what it did.
  const uwPerson = (person, first, last, extra) => ({
    person,
    numbers: [],
    first_name: first,
    last_name: last,
    birthday: null,
    status: "Current",
    expires: null,
    membership_type: "Athlete",
    pronouns: null,
    outcome: "fill",
    reason: "number",
    candidates: [],
    answer: null,
    conflict: false,
    memberships: null,
    folded_into: null,
    ...extra,
  });
  const uwCand = (kind, id, name, extra) => ({
    kind,
    id,
    name,
    birthday: null,
    usaw_number: null,
    usaw_expires: null,
    usaw_status: null,
    would_fill: [],
    answer: null,
    ...extra,
  });
  const uwFill = [
    uwPerson(1, "Alex", "Park", {
      numbers: ["123456"],
      expires: "2027-06-30",
      birthday: "1988-03-04",
      candidates: [
        uwCand("account", OTHER, "Alex Park", {
          usaw_number: "123456",
          usaw_expires: "2026-06-30",
          would_fill: ["usaw_expires", "birthday", "usaw_status"],
        }),
      ],
    }),
    uwPerson(2, "Robin", "Lake", {
      numbers: ["234567"],
      status: "Action Required",
      expires: "2027-02-01",
      reason: "name_birthday",
      birthday: "1990-05-06",
      candidates: [
        uwCand("teamup", "tu-robin", "Robin Lake", {
          birthday: "1990-05-06",
          would_fill: ["usaw_number", "usaw_expires", "usaw_status"],
        }),
      ],
    }),
  ];
  const uwReview = [
    uwPerson(3, "Chris", "Example", {
      numbers: ["1234567"],
      birthday: "1992-07-08",
      expires: "2027-01-24",
      outcome: "review",
      reason: "first_name_differs",
      candidates: [
        uwCand("teamup", "tu-chris", "Christopher Example", {
          birthday: "1992-07-08",
          would_fill: ["usaw_number", "usaw_expires", "usaw_status"],
        }),
      ],
    }),
  ];
  const uwNone = [
    uwPerson(4, "Nobody", "Known", {
      numbers: ["999999"],
      outcome: "none",
      reason: null,
      status: "Lapsed",
    }),
  ];
  const uwPreview = {
    run: {
      id: "uw-run-1",
      file_name: "membership_status-2026-12-21.csv",
      export_date: "2026-12-21",
      status: "staged",
      staged_at: "2026-12-21T18:00:00Z",
    },
    counts: {
      people: 5,
      fill: 2,
      review: 1,
      no_change: 0,
      none: 1,
      no_number: 1,
      no_name: 1,
      needs_action: 1,
      conflicts: 0,
      bad_dates: 1,
      folded: 0,
      two_memberships: 0,
    },
    fill: uwFill,
    review: uwReview,
    no_change: [],
    none: uwNone,
    needs_action: [uwFill[1]],
    conflicts: [],
  };
  const uwHead =
    "First Name,Last Name,Date of Birth,Gender,Gender Pronouns,Individual Membership Status,Individual Membership Exp Date," +
    "Individual Membership Memb No.,Individual Membership Membership Type,Individual Membership Primary Club";
  const uwCsv = uwHead + "\n" + [
    "Alex,Park,03/04/1988,Male,,Current,06/30/2027,123456,Athlete,SF Tsunami",
    "Robin,Lake,05/06/1990,Female,She/her/hers/herself,Action Required,02/01/2027,234567,Athlete,SF Tsunami",
    "Chris,Example,07/08/1992,Male,,Current,01/24/2027,1234567,Athlete,SF Tsunami",
    'Nobody,Known,13/45/1990,Female,,Lapsed,01/01/2026,999999,Athlete,"SF Tsunami, Inc"',
    "No,Number,01/01/1980,,,,,,,",
  ].join("\n") + "\n";
  t = await page(
    browser,
    base,
    coachFixtures({
      usawp: {
        preview: uwPreview,
        last: {
          id: "uw-run-0",
          file_name: "membership_status-2026-11-20.csv",
          export_date: "2026-11-20",
          applied_at: "2026-11-20T19:00:00Z",
          applied_by: "James M.",
          summary: {
            rows: 540,
            people: 530,
            no_number: 20,
            filled: 160,
            confirmed: 97,
            skipped_review: 2,
            conflicts: 0,
          },
        },
        answers: [{
          id: "ans-1",
          kind: "teamup",
          record_id: "tu-sam",
          name: "Sam Same",
          member_number: "345678",
          answer: "not_same",
          answered_by: "James M.",
          answered_at: "2026-11-20T18:50:00Z",
        }],
        applyResult: {
          filled: 3,
          by_field: {
            usaw_number: 2,
            usaw_expires: 3,
            birthday: 1,
            pronouns: 0,
            usaw_status: 3,
          },
          confirmed: 1,
          skipped_review: 0,
          conflicts: 0,
          asked: 0,
        },
      },
    }),
    "#coach",
  );
  await t.p.getByRole("heading", { name: "Practices and events" }).waitFor();
  await openCoach(t.p, "USA Water Polo");
  await t.p.getByRole("heading", { name: "USA Water Polo memberships" })
    .waitFor();
  ok(
    /Last import: Nov 20, 2026 by James M\. · 540 rows · 160 filled in · 97 confirmed on cards/
      .test(
        await t.p.locator("#uw_last").innerText(),
      ),
    "the USA Water Polo tab says when the last import ran, who ran it and what it did",
  );
  ok(
    !t.calls.some((c) => c.name === "coach_usawp_preview"),
    "with no upload in progress, no preview is asked for",
  );
  await t.p.locator("#uw_file").setInputFiles([{
    name: "missing.csv",
    mimeType: "text/csv",
    buffer: Buffer.from(
      "First Name,Last Name,Date of Birth,Individual Membership Exp Date\nAna,Fold,03/04/1995,12/31/2027\n",
    ),
  }]);
  await t.p.getByText(
    'The file is missing the "Individual Membership Memb No." column.',
  ).first().waitFor();
  ok(
    !(await t.p.locator("#uw_preview").count()),
    "a file missing the member number column shows the database's error and no preview",
  );
  await t.p.locator("#app:not(.busy) #uw_file").setInputFiles([{
    name: "membership_status-2026-12-21.csv",
    mimeType: "text/csv",
    buffer: Buffer.from(uwCsv),
  }]);
  const uwBox = t.p.locator("#uw_preview");
  await uwBox.getByText("Needs your check (1)").waitFor();
  const staged =
    t.calls.filter((c) => c.name === "coach_usawp_stage").pop().values;
  const sentKeys = Object.keys(staged.p_rows[0]);
  ok(
    staged.p_file === "membership_status-2026-12-21.csv" &&
      staged.p_rows.length === 5 &&
      sentKeys.join(",") ===
        uwHead.split(",").filter((k) => k !== "Gender").join(",") &&
      staged.p_rows[3]["Individual Membership Primary Club"] ===
        "SF Tsunami, Inc" &&
      staged.p_rows[3]["Date of Birth"] === "13/45/1990",
    "choosing the export stages every row as it is, keyed by the CSV's headers, with the Gender column left in the browser: " +
      sentKeys.join(","),
  );
  const uwText = await uwBox.innerText();
  ok(
    /Will fill in \(2\)/.test(uwText) &&
      /Needs your check \(1\)/.test(uwText) &&
      /No match \(1\)/.test(uwText) &&
      /Nothing to change \(0\)/.test(uwText),
    "the preview shows Will fill in (2), Needs your check (1), Nothing to change (0) and No match (1)",
  );
  ok(
    /No member number \(skipped\): 1/.test(uwText) &&
      /No name \(skipped\): 1/.test(uwText) &&
      /1 person has a date that couldn't be read/.test(uwText) &&
      /Membership needs action \(1\)/.test(uwText),
    "the preview counts rows with no member number, rows with no name, dates it couldn't read, and memberships that need action",
  );
  ok(
    /These changes aren't saved yet\. Press Apply to save them/.test(uwText) &&
      !/gender/i.test(uwText),
    "nothing changes before Apply, and gender is never shown",
  );
  // The preview with every list open and its cards, on a small phone: nothing scrolls sideways.
  await uwBox.evaluate((box) =>
    box.querySelectorAll("details").forEach((d) => {
      d.open = true;
    })
  );
  const uwViewport = t.p.viewportSize();
  await t.p.setViewportSize({ width: 320, height: 640 });
  const uwWide = await widerThanScreen(t.p);
  await t.p.setViewportSize(uwViewport);
  ok(
    !uwWide,
    "the preview, with its lists open and a review card, fits a 320-pixel phone" +
      (uwWide ? ": " + uwWide : ""),
  );
  const uwCard = uwBox.locator(".uw-card").first();
  const cardText = await uwCard.innerText();
  ok(
    /First name differs/.test(cardText) &&
      /USA Water Polo: Chris Example · born Jul 8, 1992 · #1234567 · expires Jan 24, 2027/
        .test(cardText) &&
      /TeamUp: Christopher Example · born Jul 8, 1992 · no number/.test(
        cardText,
      ) &&
      /Would fill in: number, expiration, membership status/.test(cardText),
    "a card shows both sides next to each other and what would be filled in",
  );
  ok(
    await uwCard.getByRole("button", { name: "Same person" }).getAttribute(
          "aria-pressed",
        ) === "false" &&
      /Not answered yet/.test(cardText),
    "an unanswered card has no answer selected",
  );
  await uwCard.getByRole("button", { name: "Same person" }).click();
  await uwCard.locator("button[aria-pressed=true]", {
    hasText: "Same person",
  }).waitFor();
  const said =
    t.calls.filter((c) => c.name === "coach_usawp_answer").pop().values;
  ok(
    said.p_run === "uw-run-1" && said.p_person === 3 &&
      said.p_kind === "teamup" && said.p_id === "tu-chris" &&
      said.p_answer === "same",
    "Same person saves the answer for that candidate straight away and the card shows it selected",
  );
  await openCoach(t.p, "Practices");
  await t.p.getByRole("heading", { name: "Practices and events" }).waitFor();
  await openCoach(t.p, "USA Water Polo");
  await t.p.locator("#uw_preview .uw-card button[aria-pressed=true]", {
    hasText: "Same person",
  }).waitFor();
  ok(
    t.calls.some((c) =>
      c.name === "coach_usawp_preview" && c.values.p_run === "uw-run-1"
    ),
    "coming back to the tab reads the preview again, with the saved answer",
  );
  await t.p.reload();
  await t.p.locator("#uw_preview").getByText("Needs your check (1)")
    .waitFor();
  ok(true, "after a reload the upload's preview is still there");
  await t.p.locator("summary", { hasText: "Remembered answers (1)" }).click();
  ok(
    /Sam Same · TeamUp · #345678 · Not the same · James M\., Nov 20, 2026/
      .test(
        await t.p.locator("#uw_answers").innerText(),
      ),
    "remembered answers are listed",
  );
  await t.p.locator("#uw_answers").getByRole("button", { name: "Undo" })
    .click();
  await t.p.getByText("Answer removed. Details it filled in are still there.")
    .waitFor();
  ok(
    t.calls.some((c) =>
      c.name === "coach_usawp_undo" && c.values.p_answer === "ans-1"
    ),
    "Undo forgets a remembered answer",
  );
  const uwRunKey = "tsunami-usawp-run:" + ME;
  const uwApply = async () => {
    await t.p.locator("#app:not(.busy) #uw_preview").getByRole("button", {
      name: "Apply",
    }).click();
    await t.p.getByRole("dialog").getByRole("button", { name: "Apply" })
      .click();
  };
  // A day-old upload is still staged: the refusal shows and the preview stays.
  await t.p.evaluate(() => {
    window.__FIXTURES.usawp.refuse = {
      message: "Upload the export again: this one is more than a day old.",
    };
  });
  await uwApply();
  await t.p.locator("#uw_error").getByText(
    "Upload the export again: this one is more than a day old.",
  ).waitFor();
  ok(
    await t.p.locator("#uw_preview").getByText("Needs your check (1)")
      .isVisible(),
    "an Apply refused for a day-old upload shows why, and the preview stays",
  );
  // Someone uploaded a newer export meanwhile: the run is superseded, so its preview goes, but the reason stays on
  // screen.
  await t.p.evaluate(() => {
    window.__FIXTURES.usawp.refuse = {
      message: "Upload the export again: a newer one was uploaded since.",
      status: "superseded",
    };
  });
  await uwApply();
  await t.p.locator("#uw_note").waitFor();
  ok(
    await t.p.locator("#uw_error").getByText(
      "Upload the export again: a newer one was uploaded since.",
    )
      .isVisible() &&
      /You can't apply this upload anymore/.test(
        await t.p.locator("#uw_note").innerText(),
      ) &&
      !(await t.p.locator("#uw_preview").count()) &&
      await t.p.evaluate(
        (key) => localStorage.getItem(key) === null,
        uwRunKey,
      ),
    "an Apply refused because a newer upload replaced this one keeps the database's reason and says to upload again; the run is forgotten",
  );
  await t.p.locator("#uw_file").setInputFiles([{
    name: "membership_status-2026-12-21.csv",
    mimeType: "text/csv",
    buffer: Buffer.from(uwCsv),
  }]);
  await t.p.locator("#uw_preview").getByText("Needs your check (1)")
    .waitFor();
  ok(
    !(await t.p.locator("#uw_error, #uw_note").count()),
    "uploading again clears the old refusal",
  );
  // A card answer refused because the run was applied elsewhere: the reason stays and the preview goes.
  await t.p.evaluate(() => {
    window.__FIXTURES.usawp.refuse = {
      message: "This import can no longer be changed: upload the export again.",
      status: "applied",
    };
  });
  await t.p.locator("#app:not(.busy) #uw_preview .uw-card").getByRole(
    "button",
    { name: "Not the same" },
  ).click();
  await t.p.locator("#uw_note").waitFor();
  ok(
    await t.p.locator("#uw_error").getByText(
      "This import can no longer be changed: upload the export again.",
    )
      .isVisible() &&
      !(await t.p.locator("#uw_preview").count()),
    "a card answer refused because the upload was applied elsewhere keeps the reason on screen",
  );
  await t.p.locator("#app:not(.busy) #uw_file").setInputFiles([{
    name: "membership_status-2026-12-21.csv",
    mimeType: "text/csv",
    buffer: Buffer.from(uwCsv),
  }]);
  await t.p.locator("#uw_preview").getByText("Needs your check (1)")
    .waitFor();
  await uwApply();
  await t.p.locator("#uw_result").waitFor();
  ok(
    await t.p.locator(".fault").count() === 0,
    "an error whose place is gone doesn't stay beside a later success",
  );
  const uwResult = await t.p.locator("#uw_result").innerText();
  ok(
    t.calls.some((c) =>
      c.name === "coach_usawp_apply" && c.values.p_run === "uw-run-1"
    ) &&
      /Filled in details for 3 people: 2 member numbers, 3 expiration dates, 1 birthday, 3 membership statuses/
        .test(
          uwResult,
        ) &&
      /1 card confirmed/.test(uwResult) &&
      !(await t.p.locator("#uw_preview").count()) &&
      await t.p.evaluate(
        (key) => localStorage.getItem(key) === null,
        uwRunKey,
      ) &&
      !(await t.p.locator("#uw_note").count()),
    "Apply applies the staged import and shows what it did; the preview is gone: " +
      uwResult.replace(/\s+/g, " "),
  );
  await done(t);
  // A card with two possible matches: Same person is asked per candidate; Not the same answers for both. An upload
  // this browser started earlier opens with its preview.
  const uwSeveral = uwPerson(5, "Sam", "Same", {
    numbers: ["345678"],
    birthday: "1985-01-02",
    outcome: "review",
    reason: "several",
    conflict: true,
    candidates: [
      uwCand("account", OTHER, "Sam Same", {
        birthday: "1985-01-02",
        would_fill: ["usaw_number"],
      }),
      uwCand("teamup", "tu-sam", "Sam Same", {
        birthday: "1985-01-02",
        usaw_number: "345678",
        would_fill: ["usaw_status"],
      }),
    ],
  });
  t = await page(
    browser,
    base,
    coachFixtures({
      usawp: {
        answers: [],
        preview: {
          ...uwPreview,
          run: { ...uwPreview.run, id: "uw-run-2" },
          counts: {
            ...uwPreview.counts,
            review: 1,
            bad_dates: 0,
            conflicts: 1,
          },
          review: [uwSeveral],
          conflicts: [uwSeveral],
        },
      },
    }),
    "#coach/usawp",
    "",
    (p) =>
      p.addInitScript(
        (key) => localStorage.setItem(key, "uw-run-2"),
        "tsunami-usawp-run:" + ME,
      ),
  );
  const several = t.p.locator("#uw_preview .uw-card").first();
  await several.getByText("More than one possible match").waitFor();
  ok(
    await several.getByRole("button", {
      name: "Same person as Sam Same (Account)",
    }).isVisible() &&
      /Account: Sam Same/.test(await several.innerText()) &&
      /TeamUp: Sam Same · born Jan 2, 1985 · #345678/.test(
        await several.innerText(),
      ),
    "a card with two possible matches lists both, each with its own Same person",
  );
  ok(
    /match the same player or have the same member number, so neither was filled in\. Fix the record yourself, or leave them for the next import\./
      .test(await several.innerText()) &&
      /Skipped at Apply: 1 person in a clash with another row in the file \(the same player, or a shared member number\)\./
        .test(await t.p.locator("#uw_preview").innerText()),
    "a card in a clash says neither row is filled and what to do; the preview counts it",
  );
  await several.getByRole("button", {
    name: "Same person as Sam Same (TeamUp)",
  }).click();
  await several.locator("button[aria-pressed=true]").first().waitFor();
  const perCand = t.calls.filter((c) => c.name === "coach_usawp_answer").map((
    c,
  ) => c.values);
  ok(
    perCand.length === 1 && perCand[0].p_kind === "teamup" &&
      perCand[0].p_id === "tu-sam" &&
      perCand[0].p_person === 5 && perCand[0].p_run === "uw-run-2",
    "Same person on one candidate answers for that candidate only",
  );
  await t.p.locator("#app:not(.busy) #uw_preview .uw-card").getByRole(
    "button",
    { name: "Not the same" },
  ).click();
  await t.p.locator("#uw_preview .uw-card button[aria-pressed=true]", {
    hasText: "Not the same",
  }).waitFor();
  const rejected = t.calls.filter((c) => c.name === "coach_usawp_answer")
    .slice(1).map((c) => c.values.p_kind + ":" + c.values.p_answer);
  ok(
    rejected.join(",") === "account:not_same,teamup:not_same",
    "Not the same answers for every candidate on the card: " +
      rejected.join(","),
  );
  await done(t);
  // A person USA Water Polo keeps twice is one card: the kept membership's numbers, birthdays and expiries, and the
  // note.
  const twoMem = [{
    number: "400200",
    birthday: "1995-04-10",
    expires: "2027-08-01",
    status: "Current",
    membership_type: "Athlete",
  }, {
    number: "400100",
    birthday: "1995-04-12",
    expires: "2026-08-01",
    status: "Expired",
    membership_type: "Athlete",
  }];
  const uwTwoFill = uwPerson(6, "Kaitlyn", "Reed", {
    numbers: ["400200"],
    birthday: "1995-04-10",
    expires: "2027-08-01",
    memberships: twoMem,
    candidates: [
      uwCand("account", OTHER, "Kaitlyn Reed", {
        birthday: "1995-04-10",
        would_fill: ["usaw_number", "usaw_expires"],
      }),
    ],
  });
  const uwTwoReview = uwPerson(7, "Morgan", "Vale", {
    numbers: ["500200"],
    birthday: "1991-01-02",
    expires: "2027-09-01",
    outcome: "review",
    reason: "name_only",
    memberships: [{
      number: "500200",
      birthday: "1991-01-02",
      expires: "2027-09-01",
      status: "Current",
      membership_type: "Athlete",
    }, {
      number: "500100",
      birthday: "1991-01-05",
      expires: "2026-09-01",
      status: "Expired",
      membership_type: "Athlete",
    }],
    candidates: [
      uwCand("teamup", "tu-morgan", "Morgan Vale", {
        would_fill: ["usaw_number"],
      }),
    ],
  });
  // nothing else to fill in, but Apply still asks this player which membership is theirs
  const uwTwoSame = uwPerson(8, "Jordan", "Pell", {
    numbers: ["600200"],
    birthday: "1993-03-03",
    expires: "2027-10-01",
    outcome: "no_change",
    memberships: [{
      number: "600200",
      birthday: "1993-03-03",
      expires: "2027-10-01",
      status: "Current",
      membership_type: "Athlete",
    }, {
      number: "600100",
      birthday: "1993-03-05",
      expires: "2025-10-01",
      status: "Expired",
      membership_type: "Athlete",
    }],
    candidates: [
      uwCand("account", OTHER, "Jordan Pell", {
        usaw_number: "600200",
        usaw_expires: "2027-10-01",
      }),
    ],
  });
  t = await page(
    browser,
    base,
    coachFixtures({
      usawp: {
        answers: [],
        preview: {
          ...uwPreview,
          run: { ...uwPreview.run, id: "uw-run-3" },
          counts: {
            ...uwPreview.counts,
            people: 5,
            fill: 1,
            review: 1,
            no_change: 1,
            none: 0,
            needs_action: 0,
            no_number: 0,
            no_name: 0,
            bad_dates: 0,
            folded: 2,
            two_memberships: 3,
          },
          fill: [uwTwoFill],
          review: [uwTwoReview],
          no_change: [uwTwoSame],
          none: [],
          needs_action: [],
          conflicts: [],
        },
        applyResult: {
          filled: 1,
          by_field: { usaw_number: 1 },
          confirmed: 0,
          skipped_review: 0,
          conflicts: 0,
          asked: 2,
        },
      },
    }),
    "#coach/usawp",
    "",
    (p) =>
      p.addInitScript(
        (key) => localStorage.setItem(key, "uw-run-3"),
        "tsunami-usawp-run:" + ME,
      ),
  );
  const twoBox = t.p.locator("#uw_preview");
  await twoBox.getByText("Needs your check (1)").waitFor();
  await twoBox.evaluate((box) =>
    box.querySelectorAll("details").forEach((d) => {
      d.open = true;
    })
  );
  const twoText = await twoBox.innerText();
  ok(
    (twoText.match(/Two USA Water Polo memberships/g) || []).length === 3 &&
      /#400200 · born Apr 10, 1995 · expires Aug 1, 2027/.test(twoText) &&
      /#400100 · born Apr 12, 1995 · expires Aug 1, 2026/.test(twoText) &&
      /#500200 · born Jan 2, 1991 · expires Sep 1, 2027/.test(twoText) &&
      /#500100 · born Jan 5, 1991 · expires Sep 1, 2026/.test(twoText) &&
      (twoText.match(
          /Apply fills in the newer one and asks the player which is theirs\./g,
        ) || []).length === 3,
    "a kept person shows Two USA Water Polo memberships with each number, birthday and expiry and the note, in the fill list and on the review card",
  );
  const sameGroup = await twoBox.locator("details").filter({
    hasText: "Nothing to change (1)",
  }).innerText();
  ok(
    /Two USA Water Polo memberships/.test(sameGroup) &&
      /#600200 · born Mar 3, 1993 · expires Oct 1, 2027/.test(sameGroup) &&
      /#600100 · born Mar 5, 1993 · expires Oct 1, 2025/.test(sameGroup) &&
      /Apply fills in the newer one and asks the player which is theirs\./
        .test(sameGroup),
    "Nothing to change also shows a kept person's memberships (Apply still asks that player): " +
      sameGroup.replace(/\s+/g, " ").slice(0, 300),
  );
  ok(
    await twoBox.locator(".uw-card").getByText(
      "Two USA Water Polo memberships",
    ).isVisible(),
    "the review card carries the two-memberships block",
  );
  // A folded person is never listed: the database leaves them out of every list (usawp2 checks), and this fixture has
  // none.
  ok(
    /3 people with two USA Water Polo memberships/.test(twoText),
    "the counts say how many people have two memberships: " +
      twoText.replace(/\s+/g, " ").slice(-300),
  );
  const twoViewport = t.p.viewportSize();
  await t.p.setViewportSize({ width: 320, height: 640 });
  const twoWide = await widerThanScreen(t.p);
  await t.p.setViewportSize(twoViewport);
  ok(
    !twoWide,
    "the two-memberships card fits a 320-pixel phone" +
      (twoWide ? ": " + twoWide : ""),
  );
  await twoBox.getByRole("button", { name: "Apply", exact: true }).click();
  await t.p.getByRole("dialog").getByRole("button", { name: "Apply" })
    .click();
  await t.p.locator("#uw_result").waitFor();
  ok(
    /asked 2 players to choose their membership/.test(
      await t.p.locator("#uw_result").innerText(),
    ),
    "Apply says how many players were asked to choose",
  );
  await done(t);
  // three memberships for one person: the heading says three, and the counts say more than one
  const uwThreeFill = uwPerson(9, "Rowan", "Tate", {
    numbers: ["410300", "410200", "410100"],
    birthday: "1996-05-10",
    expires: "2027-08-01",
    memberships: [{
      number: "410300",
      birthday: "1996-05-10",
      expires: "2027-08-01",
      status: "Current",
      membership_type: "Athlete",
    }, {
      number: "410200",
      birthday: "1996-05-11",
      expires: "2025-08-01",
      status: "Expired",
      membership_type: "Athlete",
    }, {
      number: "410100",
      birthday: "1996-05-12",
      expires: "2023-08-01",
      status: "Expired",
      membership_type: "Athlete",
    }],
    candidates: [
      uwCand("account", OTHER, "Rowan Tate", { would_fill: ["usaw_number"] }),
    ],
  });
  t = await page(
    browser,
    base,
    coachFixtures({
      usawp: {
        answers: [],
        preview: {
          ...uwPreview,
          run: { ...uwPreview.run, id: "uw-run-4" },
          counts: {
            ...uwPreview.counts,
            people: 5,
            fill: 1,
            review: 1,
            no_change: 0,
            none: 0,
            needs_action: 0,
            no_number: 0,
            no_name: 0,
            bad_dates: 0,
            folded: 3,
            two_memberships: 2,
          },
          fill: [uwThreeFill],
          review: [uwTwoReview],
          no_change: [],
          none: [],
          needs_action: [],
          conflicts: [],
        },
      },
    }),
    "#coach/usawp",
    "",
    (p) =>
      p.addInitScript(
        (key) => localStorage.setItem(key, "uw-run-4"),
        "tsunami-usawp-run:" + ME,
      ),
  );
  const threeBox = t.p.locator("#uw_preview");
  await threeBox.getByText("Needs your check (1)").waitFor();
  await threeBox.evaluate((box) =>
    box.querySelectorAll("details").forEach((d) => {
      d.open = true;
    })
  );
  const threeText = await threeBox.innerText();
  ok(
    (threeText.match(/Three USA Water Polo memberships/g) || []).length ===
        1 &&
      /#410100 · born May 12, 1996 · expires Aug 1, 2023/.test(threeText) &&
      (threeText.match(/Two USA Water Polo memberships/g) || []).length === 1,
    "a kept person with three memberships shows Three USA Water Polo memberships, and one with two still shows Two",
  );
  ok(
    /2 people with more than one USA Water Polo membership, shown as one\./
      .test(threeText) &&
      !/with two USA Water Polo memberships/.test(threeText),
    "the counts say more than one when someone has three memberships: " +
      threeText.replace(/\s+/g, " ").slice(-300),
  );
  await done(t);
  // An upload this browser remembers but the database no longer has is forgotten, with a note; a network failure
  // reading its preview keeps it for the next try.
  t = await page(
    browser,
    base,
    coachFixtures({
      usawp: { answers: [], preview: uwPreview },
      rpcErrors: { coach_usawp_preview: "Failed to fetch" },
    }),
    "#coach/usawp",
    "",
    (p) =>
      p.addInitScript((key) => {
        if (!sessionStorage.getItem("seeded")) {
          sessionStorage.setItem("seeded", "1");
          localStorage.setItem(key, "uw-run-gone");
        }
      }, uwRunKey),
  );
  await t.p.getByText(
    "Couldn't load the preview of your upload. Reload the page to try again.",
  ).waitFor();
  ok(
    await t.p.evaluate(
      (key) => localStorage.getItem(key) === "uw-run-gone",
      uwRunKey,
    ) &&
      !(await t.p.locator("#uw_note").count()),
    "when the preview can't be read over the network, the upload is kept for the next try",
  );
  await t.p.evaluate(() => {
    window.__FIXTURES.rpcErrors = {};
  });
  await openCoach(t.p, "Practices");
  await t.p.getByRole("heading", { name: "Practices and events" }).waitFor();
  await openCoach(t.p, "USA Water Polo");
  await t.p.locator("#uw_note").waitFor();
  ok(
    await t.p.evaluate(
      (key) => localStorage.getItem(key) === null,
      uwRunKey,
    ) &&
      !(await t.p.locator("#uw_preview").count()) &&
      t.calls.some((c) =>
        c.name === "coach_usawp_preview" && c.values.p_run === "uw-run-gone"
      ),
    "an upload the database reports as not found is forgotten, with a note to upload again",
  );
  await done(t);
}
module.exports = { testUsaWaterPoloImport };
