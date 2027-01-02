// "Make your own set" in Swim sets & drills: pick parts, write one, change the order, and send it to someone else.
const { done, ok, page } = require("./harness.cjs");

exports.testSetMaker = async ({ browser, base }) => {
  const clip = (p) =>
    p.addInitScript(() => {
      window.copied = "";
      Object.defineProperty(navigator, "clipboard", {
        configurable: true,
        value: { writeText: (text) => (window.copied = text, Promise.resolve()) },
      });
    });
  let t = await page(browser, base, {}, "#sets", "", clip);
  await t.p.getByRole("button", { name: "Make your own set" }).click();
  const maker = t.p.locator(".set-maker"), parts = maker.locator(".maker-parts > li");
  await maker.getByRole("button", { name: /^\+ Easy swimming/ }).click();
  await maker.getByText("Sprints with a ball", { exact: true }).click();
  await maker.getByRole("button", { name: /^\+ Handoff/ }).click();
  ok(
    await parts.count() === 2 && /100 easy/.test(await parts.nth(0).innerText()) &&
      /2 × Handoff, with the ball/.test(await parts.nth(1).innerText()),
    "make a set: tapping an idea adds it",
  );
  await maker.getByRole("button", { name: "More, Handoff" }).click();
  ok(
    /3 × Handoff/.test(await parts.nth(1).innerText()) &&
      await maker.locator("#maker-total").innerText() === "about 4 min",
    "make a set: more of something changes how long it takes",
  );
  await maker.getByText("Your own", { exact: true }).click();
  await maker.getByRole("button", { name: "Add it to the set" }).click();
  await maker.getByText("Write what people should do first.").waitFor();
  await maker.getByLabel("Write one").fill("6 × 25 butterfly & <b>smile</b>");
  await maker.getByLabel("About how many minutes it takes").fill("8");
  await maker.getByRole("button", { name: "Add it to the set" }).click();
  ok(
    /butterfly & <b>smile<\/b>/.test(await parts.nth(2).innerText()) &&
      await maker.getByRole("button", { name: /^\+ 6 × 25 butterfly/ }).isVisible(),
    "make a set: something you write goes in the set, and in your ideas for next time",
  );
  await maker.getByRole("button", { name: "Move up, 6 × 25 butterfly" }).click();
  ok(/butterfly/.test(await parts.nth(1).innerText()), "make a set: parts can change places");
  await maker.getByLabel("Name it").fill("Tuesday");
  ok(await maker.locator("#maker-name").innerText() === "Tuesday", "make a set: the name shows as you type it");
  await maker.getByRole("button", { name: "Copy the set" }).click();
  await maker.getByText("Copied.", { exact: false }).waitFor();
  ok(
    /^Tuesday, about 12 minutes\n• 100 easy, any stroke\n• 6 × 25 butterfly/.test(
      await t.p.evaluate(() => window.copied),
    ),
    "make a set: it copies as plain text",
  );
  await maker.getByRole("button", { name: "Copy a link to it" }).click();
  await maker.getByText("Link copied.", { exact: false }).waitFor();
  const link = await t.p.evaluate(() => window.copied);
  const save = maker.locator("[data-k=save]");
  await save.click();
  await maker.getByText("Saved on this phone.").waitFor();
  const named = maker.getByLabel("Name it");
  await named.press("End");
  await named.pressSequentially(" 2");
  ok(
    await save.innerText() === "Save on this phone" && await save.isEnabled() &&
      await named.evaluate((el) => el === document.activeElement),
    "make a set: a new name can be saved, and the keyboard stays up",
  );
  await maker.getByRole("button", { name: "Start over" }).click();
  await maker.getByRole("button", { name: /^Tuesday 2/ }).click();
  ok(await named.inputValue() === "Tuesday 2", "make a set: starting over keeps the one with the new name");
  await maker.getByRole("button", { name: "Start over" }).click();
  await maker.getByRole("button", { name: /^Tuesday about/ }).click();
  ok(await parts.count() === 3, "make a set: a saved one opens again");
  await maker.getByRole("button", { name: "Remove Handoff" }).click();
  ok(await parts.count() === 2, "make a set: a part can be removed");
  await maker.getByRole("button", { name: "Start over" }).click();
  await maker.getByText("Endurance", { exact: true }).click();
  await maker.getByRole("button", { name: /^\+ 50s/ }).click();
  const total = maker.locator("#maker-total");
  const short = await total.innerText();
  await t.p.getByRole("button", { name: "30 m", exact: true }).click();
  ok(
    short === "about 8 min" && /6 × 60 on 1:40/.test(await parts.nth(0).innerText()) &&
      await total.innerText() === "about 10 min",
    "make a set: a longer pool takes longer",
  );
  await maker.getByLabel("Write one").fill("Rest 25 seconds");
  await maker.getByRole("button", { name: "Add it to the set" }).click();
  await maker.getByRole("button", { name: "Copy the set" }).click();
  await maker.getByText("Copied.", { exact: false }).waitFor();
  ok(
    await parts.nth(1).locator("span").innerText() === "Rest 25 seconds" &&
      /about 18 minutes\n• 6 × 60 on 1:40[^\n]*\n• Rest 25 seconds$/.test(await t.p.evaluate(() => window.copied)),
    "make a set: what you write stays as you wrote it in a longer pool",
  );
  await done(t);

  t = await page(browser, base, {}, new URL(link).hash);
  const got = t.p.locator(".set-maker");
  await got.getByText("Here's the set someone sent you.", { exact: false }).waitFor();
  ok(
    await got.locator(".maker-parts > li").count() === 3 && await got.getByLabel("Name it").inputValue() === "Tuesday",
    "make a set: a link opens the same set on another phone",
  );
  const odd = await t.p.evaluate(async () => {
    const { clean, fromLink, toLink } = await import("/set-ideas.js?v=__BUILD__");
    const s = clean({
      title: "x".repeat(99),
      parts: [{ idea: "nope", n: 3 }, { idea: "easy", n: 7 }, { text: "é 🏊", minutes: 999 }],
    });
    return [fromLink("make-!!"), s.title.length, s.parts, fromLink(toLink(s)).parts];
  });
  ok(
    odd[0] === null && odd[1] === 60 && JSON.stringify(odd[2]) === '[{"text":"é 🏊","minutes":60}]' &&
      JSON.stringify(odd[3]) === JSON.stringify(odd[2]),
    "make a set: a broken link or a part that isn't there is left out",
  );
  const long = await t.p.evaluate(async () => {
    const { toLink } = await import("/set-ideas.js?v=__BUILD__");
    return toLink({ title: "", parts: [{ idea: "easy", n: 300 }, { idea: "down", n: 300 }] });
  });
  await done(t);

  t = await page(browser, base, {}, "#sets/" + long);
  const took = [];
  for (const pool of ["25 yd", "25 m", "30 m"]) {
    await t.p.getByRole("button", { name: pool, exact: true }).click();
    took.push(await t.p.locator("#maker-total").innerText());
  }
  ok(
    took.join() === "about 15 min,about 16 min,about 20 min",
    "make a set: easy swimming takes longer in meters " + took,
  );
  await done(t);
};
