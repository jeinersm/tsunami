// Players sending the Player Development Committee a play they drew (play-suggestions.js), and offering to help with one
// skill at a practice (skill-offers.js). Who may do each is in tests/db/player_help.sql.
async function testPlayerHelp(
  { browser, base, page, done, ok, fixtures, practice },
) {
  const body = {
    steps: [{
      say: "1 has the ball.",
      at: { 1: [100, 315], 2: [500, 315] },
      ball: [126, 325],
    }],
  };
  const sentAt = "2026-12-30T20:00:00Z";
  const sent = (id, title, more) => ({
    id,
    title,
    kind: "steps",
    formation: "6v6",
    body,
    note: "",
    show_name: true,
    status: "waiting",
    answer: "",
    play_id: null,
    sent_at: sentAt,
    ...more,
  });

  // A player draws one, changes it and takes it back.
  const answered = sent("s-no", "Old idea", {
    status: "not_now",
    answer: "We have one like it.",
  });
  let t = await page(
    browser,
    base,
    fixtures({ plays: [], suggested: [answered] }),
    "#plays",
  );
  const mine = t.p.locator("#suggest-play");
  await mine.getByText("Old idea").click();
  await mine.locator(".play").waitFor();
  ok(
    await mine.getByText("We have one like it.").isVisible() &&
      await mine.locator(".play").isVisible() &&
      !await mine.getByRole("button", { name: "Change it" }).count(),
    "suggest a play: an answered one shows the drawing and the answer, and can't be changed",
  );
  await mine.getByRole("button", { name: "Draw a play" }).click();
  const editor = t.p.locator("#play-editor");
  await editor.getByLabel("Play name").fill("Back door");
  await editor.getByLabel("When would you run it? (optional)").fill(
    "Against a slow defense",
  );
  await editor.getByLabel("Show my first name and last initial with the play")
    .uncheck();
  await editor.getByRole("button", { name: "Send play" }).click();
  await mine.getByText("Back door").waitFor();
  const first = t.calls.find((c) => c.name === "suggest_play").values;
  ok(
    first.p_title === "Back door" &&
      first.p_note === "Against a slow defense" &&
      first.p_show_name === false &&
      first.p_id === null && !t.calls.some((c) => c.name === "coach_save_play"),
    "suggest a play: a drawing is sent with the note and the choice about their name, and isn't saved to our plays",
  );
  await mine.getByText("Back door").click();
  await mine.getByRole("button", { name: "Change it" }).click();
  ok(
    await editor.getByLabel("When would you run it? (optional)")
          .inputValue() === "Against a slow defense" &&
      !await editor.getByLabel(
        "Show my first name and last initial with the play",
      ).isChecked(),
    "suggest a play: changing one starts from what was sent",
  );
  await editor.getByLabel("Play name").fill("Back door cut");
  await editor.getByRole("button", { name: "Send play" }).click();
  await mine.getByText("Back door cut").waitFor();
  ok(
    t.calls.filter((c) => c.name === "suggest_play")[1].values.p_id ===
      "sent-Back door",
    "suggest a play: ...and replaces it",
  );
  if (!await mine.getByRole("button", { name: "Take it back" }).isVisible()) {
    await mine.getByText("Back door cut").click();
  }
  await mine.getByRole("button", { name: "Take it back" }).click();
  await t.p.getByRole("dialog").getByRole("button", { name: "Take back" })
    .click();
  await mine.getByText("Back door cut").waitFor({ state: "detached" });
  ok(true, "suggest a play: one that is waiting can be taken back");
  await done(t);

  // Staff answer.
  const fx = fixtures({
    plays: [],
    staff: true,
    suggested: [
      sent("s-1", "Wheel", { name: "Perry Prior", note: "After a timeout" }),
      sent("s-2", "Stack", { name: "Alex Able", show_name: false }),
    ],
  });
  fx.tables.profiles[0].role = "admin";
  t = await page(browser, base, fx, "#plays");
  const waiting = t.p.locator("#suggested-plays"),
    one = (name) => waiting.locator("details").filter({ hasText: name });
  await waiting.getByText("Stack").click();
  await one("Stack").getByText("They asked to leave their name off it.")
    .waitFor();
  await one("Stack").getByRole("button", { name: "Not right now" }).click();
  await t.p.getByText("Tell the player why, in a sentence or two.").waitFor();
  await one("Stack").getByLabel("Your answer to the player").fill(
    "Let's try it in a scrimmage first.",
  );
  await one("Stack").getByRole("button", { name: "Not right now" }).click();
  await one("Stack").waitFor({ state: "detached" });
  await waiting.getByText("Wheel").click();
  await one("Wheel").getByLabel("Play name").fill("Perry's wheel");
  await one("Wheel").getByRole("button", { name: "Add to our plays" }).click();
  await t.p.locator(".play-list").getByText("Perry's wheel").waitFor();
  const answers = t.calls.filter((c) => c.name === "coach_answer_play").map((
    c,
  ) => c.values);
  ok(
    answers.length === 3 &&
      answers[1].p_answer === "Let's try it in a scrimmage first." &&
      answers[2].p_add === true &&
      answers[2].p_title === "Perry's wheel" && !await waiting.count(),
    "suggest a play: staff say why not, or add it under a better name, and the list empties",
  );
  await done(t);

  // Who suggested it.
  t = await page(
    browser,
    base,
    fixtures({
      plays: [{
        id: "p1",
        title: "Wheel",
        kind: "steps",
        formation: "6v6",
        body,
        suggested_by: "Perry P.",
      }],
    }),
    "#plays/p1",
  );
  await t.p.getByText("Suggested by Perry P.").waitFor();
  ok(true, "suggest a play: the play says who suggested it");
  await done(t);

  // Teaching one thing.
  const skill = (id, title) => ({
    id,
    tier: "recreational",
    category: "Legs",
    title,
    summary: "Hold steady hips.",
  });
  const at = "2099-06-12T01:45:00Z";
  const helper = {
    practice: "p-open",
    starts_at: at,
    skill: "rec-pass",
    title: "Passing",
    name: "Perry P.",
    pronouns: null,
  };
  const helpers = {
    can_offer: true,
    mine: {},
    practices: [{ id: "p-open", starts_at: at }],
    helpers: [{ ...helper, practice: "p-first", name: null }, {
      ...helper,
      pronouns: "they/them",
    }, {
      ...helper,
      skill: "rec-catch",
      title: "Catching",
      name: null,
    }],
  };
  const skills = {
    skills: [
      skill("rec-egg", "Eggbeater"),
      skill("rec-pass", "Passing"),
      skill("rec-catch", "Catching"),
    ],
    statuses: { "rec-egg": "comfortable", "rec-pass": "working" },
    notes: {},
  };
  const tables = { practices: [practice("p-open", 2)] };
  const sessions = {
    "p-open": {
      sets: [],
      note: "Bring both caps.",
      skills: [],
      minutes: {},
      check: false,
    },
  };
  t = await page(
    browser,
    base,
    fixtures({ skills, helpers, tables, sessions }),
    "#skills",
  );
  const card = (id) => t.p.locator("#skill-" + id);
  await card("rec-pass").getByText(
    "Perry P. (they/them) can help with this on Thursday, June 11.",
  ).waitFor();
  ok(
    await card("rec-catch").getByText(
      "Someone going can help with this on Thursday, June 11.",
    ).isVisible() &&
      await t.p.locator("#skills-working").getByText(/Perry P\./).isVisible(),
    "teach one thing: a skill says who can help and when, without a name when the roster isn't shown to you",
  );
  ok(
    !await card("rec-pass").getByText("Help someone with this").count(),
    "teach one thing: only a skill marked Comfortable can be offered",
  );
  await card("rec-egg").getByText("Help someone with this").click();
  const day = card("rec-egg").getByRole("button", {
    name: "Thursday, June 11",
  });
  await day.click();
  await card("rec-egg").getByText("You're helping with this").waitFor();
  ok(
    await day.getAttribute("aria-pressed") === "true" &&
      t.calls.find((c) => c.name === "offer_skill").values.p_skill ===
        "rec-egg",
    "teach one thing: a tap offers it, and the page stays where it was",
  );
  await day.click();
  await card("rec-egg").getByText("Help someone with this").waitFor();
  ok(
    t.calls.filter((c) => c.name === "offer_skill")[1].values.p_skill === null,
    "teach one thing: a second tap takes it back",
  );
  await t.p.evaluate(() => location.hash = "#plan/p-open");
  const plan = t.p.locator("#plan-helpers");
  await plan.waitFor();
  ok(
    /Perry P\. \(they\/them\)\s*Passing/.test(await plan.innerText()) &&
      await plan.getByRole("link").count() === 1,
    "teach one thing: the practice's plan lists who to ask",
  );
  await done(t);
}
module.exports = { testPlayerHelp };
