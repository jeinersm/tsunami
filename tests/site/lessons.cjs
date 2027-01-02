// Game lessons (game-lessons.js), keeping score at the desk (score-desk.js), and how to do each skill in the checklist
// (skill-guide.js). Called by scenarios/training.cjs.
const { keepSignIn } = require("./harness.cjs");
const fs = require("node:fs");
const path = require("node:path");
const migrations = path.join(__dirname, "../../supabase/migrations");

async function testLessons(
  { browser, base, page, done, ok, coachOnly, fixtures, practice },
) {
  const skill = (id, tier, title) => ({
    id,
    tier,
    category: "Legs",
    title,
    summary: "Hips up.",
  });
  const skills = [
    skill("rec-eggbeater", "recreational", "Steady eggbeater"),
    skill("rec-rules", "recreational", "Pool lines"),
    skill("rec-desk", "recreational", "Help at the desk"),
    skill("int-drives", "intermediate", "Drives and picks"),
    skill("comp-lob", "competitive", "Lob shot"),
  ];
  const guide = (t, open) =>
    t.p.locator(`#guide[data-open="${open}"]`).waitFor();
  const press = (t, name) =>
    t.p.getByRole("button", { name, exact: true }).click();

  // From Training: one lesson, step by step, then its question.
  let t = await page(browser, base, {}, "#training/learn");
  await t.p.locator("#training-part").getByRole("link", {
    name: /Game lessons/,
  }).click();
  await guide(t, "lessons/");
  ok(
    await t.p.locator("#guide .lesson-link").count() === 13,
    "lessons: thirteen of them",
  );
  await t.p.getByRole("link", { name: /^Drive and replace/ }).click();
  await guide(t, "lessons/drive");
  const at = (spot) =>
    t.p.locator("#guide .pool .mover", {
      hasText: new RegExp("^" + spot + "$"),
    }).evaluate((el) => el.style.transform);
  const before = await at("2");
  await press(t, "Next");
  ok(
    await at("2") !== before &&
      (await t.p.locator(".guide-says").innerText()).startsWith(
        "2 waits until X2",
      ),
    "lessons: Next moves the players and says what happens",
  );
  await press(t, "X2");
  ok(
    (await t.p.locator(".guide-job").innerText()).startsWith(
      "Turn and swim with 2.",
    ) &&
      await t.p.locator("#guide .mover.dim").count() > 8,
    "lessons: picking a player says their job and fades the others",
  );
  await press(t, "Next");
  await t.p.keyboard.press("Enter");
  ok(
    await t.p.evaluate(() => document.activeElement.textContent === "Back"),
    "lessons: after the last step, the keyboard's place is on Back",
  );
  await t.p.getByRole("button", { name: "Stay on the wing" }).click();
  await t.p.locator(".guide-next").click();
  ok(
    (await t.p.locator(".guide-quiz").innerText()).includes("0 of 1") &&
      await t.p.evaluate(() => localStorage.getItem("tsunami.lessons")) ===
        null,
    "lessons: a wrong answer doesn't finish the lesson",
  );
  await press(t, "Start over");
  await t.p.getByRole("button", { name: "Slide up to where 2 was" }).click();
  await t.p.locator(".guide-next").click();
  await t.p.getByRole("link", { name: "← Game lessons" }).click();
  await guide(t, "lessons/");
  ok(
    /✓ Done/.test(
      await t.p.getByRole("link", { name: /^Drive and replace/ }).innerText(),
    ) &&
      await t.p.getByRole("img", { name: "1 of 13 lessons done" }).isVisible(),
    "lessons: the right answer finishes it, and the list says so",
  );

  // Every lesson and every skill's words hold together: the ids, the links, and caps that don't cover each other.
  const sql = fs.readdirSync(migrations).map((f) =>
    fs.readFileSync(path.join(migrations, f), "utf8")
  ).join("\n");
  const ids = [
    ...new Set(
      sql.match(
        /(?<=insert into public\.skills [^;]*?\(')(rec|int|comp|goalie)-[a-z0-9-]+(?=')/g,
      ),
    ),
  ];
  const wrong = await t.p.evaluate(async (ids) => {
    const { LESSONS, DESK } = await import("/lessons.js?v=__BUILD__");
    const { HOW } = await import("/skill-guide.js?v=__BUILD__");
    const { PLAN_ITEMS } = await import("/swim-sets.js?v=__BUILD__");
    const lessons = [...LESSONS, DESK].map((l) => l.id), wrong = [];
    for (const l of LESSONS) {
      if (!ids.includes(l.skill)) wrong.push(l.id + ": no skill " + l.skill);
      l.steps.forEach((step, n) => {
        const caps = Object.entries(step.at);
        caps.forEach(([a, [x, y]], i) =>
          caps.slice(i + 1).forEach(([b, [u, v]]) => {
            if (Math.hypot(x - u, y - v) < 46) {
              wrong.push(`${l.id} ${n + 1}: ${a} covers ${b}`);
            }
          })
        );
        for (const who of Object.keys(step.jobs || {})) {
          if (!step.at[who]) wrong.push(`${l.id} ${n + 1}: no ${who}`);
        }
      });
    }
    for (const id of ids) if (!HOW[id]) wrong.push("no words for " + id);
    for (const [id, how] of Object.entries(HOW)) {
      if (!ids.includes(id)) wrong.push("no skill " + id);
      if (how.water && !PLAN_ITEMS.some((x) => x.id === how.water)) {
        wrong.push(id + ": no set " + how.water);
      }
      for (const x of how.lessons || []) {
        if (!lessons.includes(x)) wrong.push(id + ": no lesson " + x);
      }
    }
    const pages = Object.values(HOW).flatMap((how) => how.see || []).filter((
      [href],
    ) => href.startsWith("#goalie/"));
    return {
      wrong,
      pages: [...new Set(pages.map(([href, title]) => href + "|" + title))],
      many: ids.length,
    };
  }, ids);
  ok(
    wrong.many === 33 && !wrong.wrong.length,
    "skills: each of the 33 has words that fit " + wrong.wrong.join(", "),
  );
  const names = [];
  for (const [href, title] of wrong.pages.map((x) => x.split("|"))) {
    await t.p.evaluate((h) => location.hash = h, href);
    await guide(t, href.slice(1));
    if (
      "Goalie guide: " + await t.p.locator("#guide .page-title").innerText() !==
        title
    ) names.push(title);
  }
  ok(
    wrong.pages.length > 5 && !names.length,
    "skills: links to the goalie guide say what they open " + names.join(", "),
  );
  await done(t);

  // What goes with the next practice comes first, and a lesson has its skill's mark.
  const soon = practice("p-soon", 2);
  const fx = fixtures({
    skills: { skills, statuses: { "rec-eggbeater": "working" }, notes: {} },
  });
  fx.tables.practices = [soon];
  fx.sessions = {
    "p-soon": { skills: [skills[3]], sets: [], plays: [], note: "" },
  };
  t = await page(browser, base, fx, "#lessons");
  await guide(t, "lessons/");
  const next = t.p.locator("#lesson-next");
  const day = new Intl.DateTimeFormat("en-US", {
    weekday: "long",
    timeZone: "America/Los_Angeles",
  })
    .format(new Date(soon.starts_at));
  ok(
    (await next.innerText()).startsWith(`Before ${day}'s practice`) &&
      await next.getByRole("link").count() === 2,
    "lessons: the ones for the next practice's plan come first",
  );
  await next.getByRole("link", { name: /^Drive and replace/ }).click();
  await guide(t, "lessons/drive");
  const mark = t.p.locator("#lesson-skill");
  await mark.getByRole("button", { name: "Working on it" }).click();
  await mark.locator("[aria-pressed=true]", { hasText: "Working on it" })
    .waitFor();
  ok(
    t.calls.some((c) =>
      c.name === "set_my_skill_status" && c.values.p_skill === "int-drives"
    ),
    "lessons: marking how it's going saves to the skills checklist",
  );
  await mark.getByRole("link", { name: "Drives and picks" }).click();
  const list = t.p.locator("#skills-page"),
    card = list.locator("#skill-int-drives");
  await card.getByText("You've got it when").waitFor();
  ok(
    await card.locator(".skill-how").first().evaluate((el) => el.open) &&
      await list.getByRole("button", { name: "Intermediate", exact: true })
          .getAttribute("aria-pressed") === "true",
    "skills: a link to a skill opens its level and how to do it",
  );
  await card.getByText("Skater", { exact: false }).first().waitFor();
  const links = await card.locator(".skill-how .play-link").evaluateAll((a) =>
    a.map((x) => x.hash)
  );
  ok(
    links.join() === "#sets/scrimmage,#lessons/drive,#lessons/pick" &&
      await card.locator(".fold[open] canvas").first().isVisible(),
    "skills: it leads to the water, the game lessons, and a drawing of what to do at home",
  );
  // Saving a mark redraws the page. What's open stays open, and its drawing isn't started again.
  await card.locator("canvas").first().evaluate((el) =>
    el.dataset.same = "yes"
  );
  await card.getByRole("button", { name: "Comfortable" }).click();
  await card.locator("[aria-pressed=true]", { hasText: "Comfortable" })
    .waitFor();
  await t.p.waitForTimeout(300);
  ok(
    await card.locator("canvas[data-same]").count() === 1,
    "skills: saving a mark leaves an open skill as it was",
  );
  ok(
    (await list.locator("#skills-next").innerText()).startsWith(
      `At ${day}'s practice`,
    ) &&
      await list.locator("#skills-working a").count() === 1,
    "skills: the page starts with the next practice's skills and the ones they're working on",
  );
  await list.locator("#skills-working").getByRole("link", {
    name: /Steady eggbeater/,
  }).click();
  await list.locator("#skill-rec-eggbeater").getByText("You've got it when")
    .waitFor();
  ok(
    await t.p.evaluate(() =>
      document.activeElement.matches("#skill-rec-eggbeater summary")
    ),
    "skills: picking one from the top goes to it",
  );
  await press(t, "Competitive");
  await list.locator("#skill-comp-lob summary").click();
  await list.getByText("Nobody has written this one yet.").waitFor();
  ok(true, "skills: a skill without words yet says so");
  await done(t);

  // The desk, from Tournaments and with no signal.
  t = await page(browser, base, fixtures(), "#tournaments");
  await t.p.getByRole("link", { name: /^Keep score at the desk/ }).click();
  await guide(t, "lessons/score-desk");
  const sheet = t.p.locator("#score-sheet"),
    next2 = sheet.getByRole("button", { name: "Next" });
  for (let i = 0; i < 5; i++) await next2.click();
  ok(
    await next2.isDisabled() &&
      (await sheet.locator(".score-new").innerText()).replace(/\s+/g, " ") ===
        "1:15 9 W GP 2–1",
    "score desk: the sample sheet fills in line by line",
  );
  const quiz = t.p.locator(".guide-quiz");
  for (
    const answer of [
      "4:30, 8, B, E",
      "Tell the referee right away",
      "The list of what happened, in order",
      "S",
    ]
  ) {
    await quiz.getByRole("button", { name: answer, exact: true }).click();
    await quiz.locator(".guide-next").click();
  }
  ok(
    await t.p.evaluate(() => localStorage.getItem("tsunami.lessons")) ===
      '["score-desk"]',
    "score desk: three right answers out of four finish it",
  );
  await done(t);
  const off = await browser.newPage();
  await keepSignIn(off);
  await off.goto(base + "/offline.html#lessons/score-desk");
  await off.locator("#score-sheet").getByRole("button", { name: "Next" })
    .click();
  await off.getByRole("button", { name: "← Back to schedule" }).click();
  ok(
    await off.getByRole("button", { name: "Open Keep score at the desk" })
      .isVisible(),
    "score desk: it opens with no signal, and goes back to the schedule",
  );
  await off.close();

  // The mark the committee gives how a skill is done.
  t = await page(
    browser,
    base,
    {
      ...coachOnly(),
      skills: { skills, statuses: {}, notes: {} },
      canMark: true,
    },
    "#skills/rec-eggbeater",
  );
  await t.p.getByRole("button", { name: "Mark as checked: Steady eggbeater" })
    .click();
  await t.p.locator("#skill-rec-eggbeater .coach-read", {
    hasText: "✓ Checked by Tsunami",
  }).waitFor();
  ok(
    true,
    "skills: the Player Development Committee can mark how to do a skill as checked",
  );
  await done(t);
}
module.exports = { testLessons };
