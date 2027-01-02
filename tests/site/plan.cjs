// Plan for tonight (gold medal plan, Wave 5 PR 16): the coach's dialog, the page players read, and rating the focus
// skills afterwards. Who sees what, and what a plan may hold, is in tests/db_test.sql. Called by smoke.cjs.
async function testPlan({ browser, base, page, done, ok, coachOnly, fixtures, practice, becomes, refreshVisible }) {
  const at = (minutes) => new Date(Date.now() + minutes * 60_000).toISOString();
  const coach = () => {
    const f = coachOnly();
    f.tables.practices.push(practice("p-now", 0, { starts_at: at(20), ends_at: at(140), opens_at: at(-10080) }));
    f.staffRoster = f.staffRoster.slice(0, 1).map((x) => ({ ...x, practice_id: "p-now", signup_id: "q-1" }));
    return f;
  };

  // Plan for tonight: a coach puts it together, and players read it on one page.
  const skills = [
    { id: "rec-eggbeater", tier: "recreational", category: "Legs", title: "Steady eggbeater", summary: "Stay high." },
    { id: "int-sprint", tier: "intermediate", category: "Legs", title: "Head-up sprint", summary: "Hips up." },
    { id: "gk-angles", tier: "goalie", category: "Goalie", title: "Angles", summary: "Cut the shot down." },
  ];
  const checklist = { skills, statuses: {}, notes: {} };
  let t = await page(browser, base, { ...coach(), skills: checklist, plays: [], plans: {} }, "#plan/p-now");
  await t.p.getByRole("button", { name: "Make a plan" }).waitFor();
  ok(
    await t.p.getByText("The PDC hasn't shared one yet.").isVisible() &&
      !await t.p.getByRole("button", { name: "Deck timer" }).count(),
    "plan: an empty plan says so",
  );
  const items = await t.p.evaluate(() =>
    import("/swim-sets.js?v=__BUILD__").then((m) => m.PLAN_ITEMS.map((x) => x.id))
  );
  ok(
    new Set(items).size === items.length && items.every((id) => /^[a-z0-9-]{2,60}$/.test(id)),
    "plan: every set and drill has its own id, in the form the database accepts",
  );
  await t.p.getByRole("button", { name: "Make a plan" }).click();
  const dialog = t.p.getByRole("dialog");
  const offered = await dialog.locator("details", { hasText: "Check them in the order" }).textContent();
  ok(
    /Bend and Snap/.test(offered) && /Wring Out/.test(offered) && !/Shoulder care/.test(offered),
    "plan: Train at home's pool deck warm-up and stretch are in the list, and the old dryland sets aren't",
  );
  await dialog.getByLabel("Note and announcements for players").fill("Bring a dark and a light cap.");
  await dialog.locator("summary", { hasText: "Focus" }).click();
  for (const name of [/Head-up sprint/, /Steady eggbeater/]) await dialog.getByLabel(name).check();
  await dialog.locator("summary", { hasText: "Sets and drills" }).click();
  const notes = dialog.locator(".plan-found");
  const groups = await dialog.locator("h4").allTextContents();
  ok(
    await notes.count() === 5 && await notes.locator("a[href^=http]").count() === 5 &&
      await t.p.evaluate(
        (all) =>
          import("/pdc-practices.js?v=__BUILD__").then((m) =>
            Object.keys(m.PLAN_NOTES).every((x) => ["focus", "order", "minutes", ...all].includes(x))
          ),
        groups,
      ),
    "plan: each note from other teams and studies shows once, with a link to its source",
  );
  const boxes = dialog.locator("details", { hasText: "Check them in the order" }).getByRole("checkbox");
  for (let i = 0; i < 8; i++) await boxes.nth(i).check();
  ok(await boxes.nth(8).isDisabled(), "plan: a coach can pick up to 8 sets and drills");
  await boxes.nth(0).uncheck();
  for (let i = 3; i < 8; i++) await boxes.nth(i).uncheck();
  await dialog.getByRole("button", { name: "Cancel" }).click();
  await t.p.getByRole("button", { name: "Keep editing" }).click();
  await dialog.getByRole("button", { name: "Save plan" }).click();
  await t.p.locator("#plan-focus").waitFor();
  const saved = t.calls.find((c) => c.name === "coach_save_plan").values.p_plan;
  ok(
    saved.skills.join() === "int-sprint,rec-eggbeater" && saved.sets.join() === items.slice(1, 3).join() &&
      saved.note === "Bring a dark and a light cap." && saved.plays.length === 0,
    "plan: leaving a changed plan asks first, and saving sends the skills, sets and note in order",
  );
  ok(
    await t.p.locator("#plan-parts .set-card, #plan-parts article").count() >= 2 &&
      /Bring a dark and a light cap/.test(await t.p.locator("#app, main").first().innerText()),
    "plan: the page shows the note, the focus and the sets",
  );
  await t.p.getByRole("button", { name: "Deck timer" }).click();
  await t.p.locator("#deck-timer").getByRole("button", { name: "Start" }).click();
  await t.p.evaluate(() => dispatchEvent(new Event("online"))); // reads the page again in the background
  await t.p.waitForTimeout(300);
  ok(
    await t.p.locator("#deck-timer").getByRole("button", { name: "Pause" }).isVisible(),
    "plan: the timer keeps running when the page reads the plan again",
  );
  // Away from its page the timer pauses itself within a tenth of a second, and a quick trip back can beat that. Pause it
  // here, so the last picture always shows it paused.
  await t.p.locator("#deck-timer").getByRole("button", { name: "Pause" }).click();
  await t.p.goto(base + "/#checkin/p-now");
  await t.p.getByRole("link", { name: "Plan", exact: true }).click();
  await t.p.locator("#plan-focus").waitFor();
  await done(t);

  // The warm-up and stretch open in Train at home. A plan from before keeps its dryland set, here and when it's edited.
  const sessions = { "p-now": { note: "", sets: ["snap", "dry-shoulder-care", "wring"], skills: [], minutes: {} } };
  t = await page(browser, base, { ...coach(), skills: checklist, plays: [], plans: {}, sessions }, "#plan/p-now");
  const cards = t.p.locator("#plan-parts article");
  await cards.first().waitFor();
  const links = await cards.locator("a").evaluateAll((all) => all.map((a) => a.getAttribute("href")));
  const real = await t.p.evaluate(async () => {
    const { classById, classMinutes } = await import("/home-classes.js?v=__BUILD__");
    const { PLAN_ITEMS } = await import("/swim-sets.js?v=__BUILD__");
    return PLAN_ITEMS.filter((x) => x.href).every((x) => {
      const cls = classById(x.id);
      return x.title === cls.name && x.time.startsWith(classMinutes(cls) + " min") && x.href === "#at-home/" + x.id;
    });
  });
  ok(
    await cards.count() === 3 && links.join() === "#at-home/snap,#at-home/wring" && real,
    "plan: the pool deck warm-up and stretch have Train at home's names and times, and open there",
  );
  await t.p.getByRole("button", { name: "Edit plan" }).click();
  ok(
    await t.p.getByRole("dialog").getByLabel(/^Shoulder care/).isChecked() &&
      !await t.p.getByRole("dialog").getByLabel(/^Day-after stretch/).count(),
    "plan: a dryland set stays in a plan that already has it",
  );
  await done(t);

  // Reusing a plan: the club's starter plans, and what another practice had, with minutes for each part.
  const reuse = {
    ...coach(),
    skills: { ...checklist, skills: [...skills, { ...skills[1], id: "comp-6on5", title: "6-on-5 plays" }] },
    plays: [
      { id: "six", title: "6 on 5: 6 in", kind: "steps", formation: "6v5", body: { steps: [{}] } },
      { id: "zone", title: "M Zone", kind: "steps", formation: "6v6", body: { steps: [{}] } },
    ],
    plans: {},
    canMark: true,
    otherPlans: [{
      id: "p-old",
      title: "MLK Pool",
      name: "",
      kind: "practice",
      starts_at: at(-60 * 24 * 30),
      sets: ["drill-monkey"],
      skills: ["int-sprint"],
      note: "Bring both caps.",
      minutes: { "drill-monkey": 25, zone: 40 },
      plays: ["zone"],
    }, {
      id: "p-press",
      title: "MLK Pool",
      name: "",
      kind: "practice",
      starts_at: at(-60 * 24 * 40),
      sets: ["talk-press"],
      skills: [],
      note: "",
      minutes: {},
      plays: [],
    }],
  };
  t = await page(browser, base, reuse, "#plan/p-now");
  await t.p.getByRole("button", { name: "Make a plan" }).click();
  const copy = t.p.getByRole("dialog").first();
  const starters = await t.p.evaluate(() => import("/pdc-practices.js?v=__BUILD__").then((m) => m.STARTERS.length));
  await copy.getByRole("button", { name: "Mark as checked: 6-on-5" }).click();
  await copy.getByText("✓ Checked by Tsunami").waitFor();
  await copy.getByLabel("Start from another plan").selectOption({ index: starters });
  ok(
    !(await copy.locator(".coach-read").count()),
    "plan: a coach can mark a starter plan as read, and not another coach's plan",
  );
  const plans = await t.p.evaluate(async () => {
    const { STARTERS } = await import("/pdc-practices.js?v=__BUILD__");
    const { PLAN_ITEMS } = await import("/swim-sets.js?v=__BUILD__");
    return STARTERS.filter((x) =>
      x.sets.some((id) => !PLAN_ITEMS.some((one) => one.id === id)) || x.sets.length > 8 || x.skills.length > 3 ||
      x.sets[0] !== "deck-announcements" || x.note.length > 500 || Object.values(x.minutes).reduce((a, b) =>
          a + b, 0) !== 100
    ).map((x) => x.name);
  });
  ok(
    !plans.length,
    "plan: every starter plan starts with announcements, can be saved, and fits a 105-minute practice: " + plans.join(),
  );
  await copy.getByLabel("Start from another plan").selectOption("Press without fouling");
  ok(
    await copy.getByText("This one is a draft.").isVisible() &&
      await copy.getByText("It was last planned for").isVisible(),
    "plan: a draft says that the PDC hasn't checked it, and when a topic was last planned",
  );
  await copy.getByLabel("Start from another plan").selectOption({ index: 0 });
  await copy.getByRole("button", { name: "Copy plan" }).click();
  ok(
    await copy.getByLabel("Minutes for UCLA triangle").inputValue() === "10" &&
      await copy.getByLabel("Minutes for 6 on 5: 6 in").inputValue() === "10" &&
      await copy.getByLabel(/^6-on-5 plays/).isChecked() &&
      await copy.getByText("100 of 120 minutes planned.").isVisible(),
    "plan: a starter plan fills in its focus, drills, minutes and the plays the club has",
  );
  await copy.getByLabel("Minutes for UCLA triangle").fill("500");
  await copy.getByRole("button", { name: "Save plan" }).click();
  await copy.getByText("Use whole minutes, from 1 to 180.").waitFor();
  ok(!t.calls.some((c) => c.name === "coach_save_plan"), "plan: minutes that can't be right stay in the dialog");
  await copy.getByLabel("Minutes for UCLA triangle").fill("90");
  ok(
    await copy.getByText("180 minutes planned, 60 more than this practice has.").isVisible(),
    "plan: a plan longer than the practice says by how much",
  );
  await copy.getByLabel("Start from another plan").selectOption({ index: starters });
  await copy.getByRole("button", { name: "Copy plan" }).click();
  await t.p.getByRole("button", { name: "Replace", exact: true }).click();
  await copy.getByText("65 of 120 minutes planned.").waitFor();
  await copy.getByRole("button", { name: "Save plan" }).click();
  await t.p.locator("#plan-minutes").waitFor();
  const copied = t.calls.find((c) => c.name === "coach_save_plan").values.p_plan;
  ok(
    JSON.stringify(copied) === JSON.stringify({
      plays: ["zone"],
      sets: ["drill-monkey"],
      skills: ["int-sprint"],
      note: "Bring both caps.",
      minutes: { "drill-monkey": 25, zone: 40 },
    }),
    "plan: copying another practice's plan asks first, then replaces everything, minutes included",
  );
  ok(
    await t.p.getByText("65 minutes planned").isVisible() &&
      /Monkey in the middle\s+25 min/.test(await t.p.locator("#plan-parts").innerText()) &&
      /M Zone\s*40 min/.test(await t.p.locator("#plan-parts").innerText()),
    "plan: the page shows how long each part gets",
  );
  await t.p.getByRole("button", { name: "Edit plan" }).click();
  await t.p.getByRole("dialog").getByLabel("Start from another plan").selectOption("Beat the press");
  await t.p.getByRole("dialog").getByRole("button", { name: "Copy plan" }).click();
  await t.p.getByRole("button", { name: "Replace", exact: true }).click();
  await t.p.getByRole("button", { name: "Save plan" }).click();
  const talk = t.p.locator("#plan-parts article", { hasText: "Chalk talk: Beat the press" });
  await talk.waitFor();
  ok(
    /^https:\/\/collegiatewaterpolo\.org\//.test(
      await talk.getByRole("link", { name: /^Watch: / }).first().getAttribute("href"),
    ),
    "plan: a chalk talk has its points and clips to watch",
  );
  await t.p.getByRole("button", { name: "Write the WhatsApp message" }).click();
  const message = await t.p.getByRole("textbox", { name: "Message" }).inputValue();
  ok(
    message.startsWith("Hi team! Here's the plan for ") &&
      message.includes("• Announcements and stretching, 5 min\n• Chalk talk: Beat the press, 10 min") &&
      message.includes("Watch before practice:") && message.includes("/#practice-p-now"),
    "plan: a saved plan becomes a WhatsApp message to change and copy",
  );
  await t.p.getByRole("button", { name: "Close" }).click();
  await done(t);

  // How long it took: a coach marks it once practice has started, and a copy says where its minutes come from.
  const ran = coach();
  ran.tables.practices.push(practice("p-ran", 0, { starts_at: at(-100), ends_at: at(20), opens_at: at(-10080) }));
  Object.assign(ran, {
    skills: checklist,
    plays: reuse.plays,
    plans: { "p-ran": ["zone"] },
    sessions: {
      "p-ran": {
        sets: ["rec-warm-up", "drill-monkey", "scrim-set"],
        note: "",
        skills: [],
        check: false,
        minutes: { zone: 20 },
      },
    },
    planTimes: {
      "p-ran": {
        sets: ["rec-warm-up", "drill-monkey"],
        plays: [{ id: "zone", title: "M Zone" }],
        minutes: { "rec-warm-up": 15, zone: 20 },
        took: {},
      },
    },
  });
  t = await page(browser, base, ran, "#plan/p-ran");
  const timed = t.p.locator("#plan-times");
  await timed.waitFor();
  const order = await t.p.locator("#plan-parts h3, #plan-parts b").allInnerTexts();
  await t.p.getByRole("button", { name: "Write the WhatsApp message" }).click();
  const sent = await t.p.getByRole("textbox", { name: "Message" }).inputValue();
  await t.p.getByRole("button", { name: "Close" }).click();
  ok(
    order.length === 4 && /M Zone/.test(order[2]) && /No shot until set/.test(order[3]) &&
      sent.indexOf("M Zone") > 0 && sent.indexOf("M Zone") < sent.indexOf("No shot until set"),
    "plan: a play comes before the scrimmage, on the page and in the message " + order.join(" / "),
  );
  const save = timed.getByRole("button", { name: "Save times" });
  ok(!await save.isVisible(), "plan times: nothing to save until something is tapped");
  // The page reads itself again every 15 seconds, and the buttons still have to work after that.
  const reads = () => t.calls.filter((c) => c.name === "coach_plan_times" && c.type === "rpc").length, before = reads();
  await refreshVisible(t.p);
  ok(await becomes(() => reads() > before), "plan times: the page was read again");
  await t.p.waitForTimeout(200);
  const more = (name) => timed.getByRole("button", { name: "5 minutes more: " + name });
  await more("Pool warm-up & hip pivots").click();
  await more("Pool warm-up & hip pivots").click();
  await more("Monkey in the middle").click();
  const skip = timed.getByRole("button", { name: "Skipped: Monkey in the middle" });
  await skip.click();
  await skip.click();
  ok(
    /Pool warm-up & hip pivots\s+Planned: 15 min\s+−5\s+25 min/.test(await timed.innerText()) &&
      /Monkey in the middle\s+−5\s+No time/.test(await timed.innerText()),
    "plan times: each tap is 5 minutes, and a part that wasn't skipped after all goes back to its plan",
  );
  await skip.click();
  await t.p.evaluate(() => dispatchEvent(new Event("online"))); // reads the page again in the background
  await t.p.waitForTimeout(300);
  await save.click();
  await t.p.getByText("Times saved.").waitFor();
  await save.waitFor({ state: "hidden" });
  ok(
    JSON.stringify(t.calls.find((c) => c.name === "coach_save_plan_times").values.p_took) ===
        JSON.stringify({ "rec-warm-up": 25, "drill-monkey": 0, zone: 20 }) &&
      await skip.getAttribute("aria-pressed") === "true",
    "plan times: saving keeps what was tapped, with the planned time for the rest",
  );
  await done(t);
  // Without plays, a scrimmage chosen before a drill stays before it, everywhere the plan is listed.
  const sets = ["scrim-set", "drill-monkey"];
  ran.plans = {};
  ran.sessions = { "p-ran": { sets, note: "", skills: [], check: false, minutes: {} } };
  ran.planTimes = { "p-ran": { sets, plays: [], minutes: {}, took: {} } };
  t = await page(browser, base, ran, "#plan/p-ran");
  await t.p.locator("#plan-times").waitFor();
  const listed = [
    (await t.p.locator("#plan-parts h3").allInnerTexts()).join("\n"),
    await t.p.locator("#plan-times").innerText(),
  ];
  await t.p.getByRole("button", { name: "Write the WhatsApp message" }).click();
  listed.push(await t.p.getByRole("textbox", { name: "Message" }).inputValue());
  ok(
    listed.every((text) =>
      text.includes("No shot until set") && text.indexOf("No shot until set") < text.indexOf("Monkey in the middle")
    ),
    "plan: without plays, the page, the times and the message keep the chosen order",
  );
  await t.p.getByRole("button", { name: "Close" }).click();
  await done(t);
  const again = {
    ...reuse,
    otherPlans: [{
      ...reuse.otherPlans[0],
      sets: ["rec-warm-up", "drill-monkey"],
      timed: true,
      skipped: ["drill-monkey"],
    }],
  };
  t = await page(browser, base, again, "#plan/p-now");
  ok(!await t.p.locator("#plan-times").count(), "plan times: not before practice starts");
  await t.p.getByRole("button", { name: "Make a plan" }).click();
  const second = t.p.getByRole("dialog").first();
  await second.getByLabel("Start from another plan").selectOption({ index: starters });
  await second.getByRole("button", { name: "Copy plan" }).click();
  ok(
    await second.locator("#plan-copied").innerText() ===
      "The minutes are how long each part took last time. Skipped last time: Monkey in the middle.",
    "plan times: a copied plan says its minutes are real, and what was skipped",
  );
  await done(t);

  // A player who was there rates the focus afterwards, from the top of Schedule.
  const over = practice("p-over", 0, { starts_at: at(-180), ends_at: at(-60), opens_at: at(-10080) });
  const player = fixtures({ skills: checklist, plays: [], plans: {} });
  player.tables.practices = [...player.tables.practices, over];
  player.sessions = {
    "p-over": { sets: [items[0]], note: "", skills: [{ ...skills[0], status: null }], check: true },
    "p-open": {
      sets: items.slice(0, 2),
      note: "Fins optional.",
      skills: [{ ...skills[1], status: null }],
      check: false,
    },
  };
  t = await page(browser, base, player, "#practice-p-open");
  const line = t.p.locator("#practice-plan");
  await line.waitFor();
  ok(
    /Head-up sprint/.test(await line.innerText()) &&
      await line.locator("#plan-parts article").count() === 2,
    "plan: a practice's page shows its focus and both parts of the plan",
  );
  await t.p.getByRole("link", { name: "← Schedule" }).click();
  await t.p.getByText("Rate yourself on Steady eggbeater.").waitFor();
  await t.p.evaluate(() => scrollTo(0, 300));
  await t.p.getByRole("link", { name: "Rate", exact: true }).click();
  await line.waitFor();
  ok(
    await becomes(() => line.evaluate((el) => Math.abs(el.getBoundingClientRect().top) < 150)),
    "plan: Rate on Schedule opens the practice at its plan",
  );
  const rate = t.p.getByRole("group", { name: "Status for Steady eggbeater" });
  await rate.getByRole("button").last().click();
  await t.p.getByText("Saved.").waitFor();
  await rate.locator('button[aria-pressed="true"]').waitFor(); // read again after saving
  ok(
    t.calls.some((c) => c.name === "set_my_skill_status" && c.values.p_skill === "rec-eggbeater") &&
      await rate.getByRole("button").last().getAttribute("aria-pressed") === "true" &&
      !await t.p.getByRole("button", { name: "Edit plan" }).count(),
    "plan: one tap after practice saves how it went, and players can't edit the plan",
  );
  await done(t);

  // The switch in Setup.
  const off = coach();
  off.tables.settings = off.tables.settings.map((row) => ({ ...row, features: { practice_plans: false } }));
  t = await page(browser, base, { ...off, plays: [], plans: {} }, "#checkin/p-now");
  await t.p.locator(".ci-name").first().waitFor();
  ok(
    !await t.p.getByRole("link", { name: "Plan", exact: true }).count(),
    "plan: turning Practice plans off hides it from check-in",
  );
  await done(t);
}
module.exports = { testPlan };
