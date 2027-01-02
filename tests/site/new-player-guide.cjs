// The new player guide (new-player.js): what to bring, the pool, the referee's signals and the word cards, all signed out.
// Called by scenarios/guides.cjs.
async function testNewPlayerGuide({ browser, base, page, done, ok, coachOnly }) {
  const guide = (t, open) => t.p.locator(`#guide[data-open="${open}"]`).waitFor();
  const press = (t, name) => t.p.locator("#guide").getByRole("button", { name, exact: true }).click();
  const go = async (t, chapter) => {
    await t.p.evaluate((h) => location.hash = h, "new-player/" + chapter);
    await guide(t, "new-player/" + chapter);
  };
  const words = (t) => t.p.locator("#guide").innerText();

  let t = await page(browser, base, { session: null }, "#new-player");
  await guide(t, "new-player/");
  ok(
    /Be in the lobby at 6:45 PM/.test(await words(t)) &&
      await t.p.locator("#guide .guide-stage canvas").isVisible(),
    "new player guide: opens without signing in, on the one thing to know",
  );
  const chapters = await t.p.locator('#guide .play-link[href^="#new-player/"]').evaluateAll((a) =>
    a.map((x) => x.hash)
  );
  await t.p.locator("#guide .play-link").first().click();
  for (const hash of chapters) {
    await guide(t, hash.slice(1));
    const next = t.p.locator(".guide-step", { hasText: "Next" });
    if (await next.count()) await next.click();
  }
  ok(
    chapters.length === 7 &&
      await t.p.locator("#guide").getByRole("link", { name: "Sign in to see practices" }).isVisible(),
    "new player guide: Next goes through all seven chapters and ends at the practices",
  );

  await go(t, "bring");
  const lane = t.p.locator("#guide .home-lane");
  await t.p.getByLabel(/^A towel/).check();
  ok(
    await lane.getAttribute("aria-label") === "1 of 6 packed",
    "new player guide: checking something off moves the narwhal",
  );
  await go(t, "night");
  ok(
    /names and pronouns/.test(await words(t)) && /Only goalies get to use two/.test(await words(t)),
    "new player guide: the night goes from the lobby to the end",
  );
  await go(t, "bring");
  ok(await t.p.getByLabel(/^A towel/).isChecked(), "new player guide: this device remembers what's packed");
  await t.p.getByLabel(/^A towel/).uncheck();
  ok(await lane.getAttribute("aria-label") === "0 of 6 packed", "new player guide: something can be taken out again");
  for (const box of await t.p.locator("#guide .check input").all()) {
    await box.check();
  }
  ok(
    await t.p.getByRole("heading", { name: "You're packed." }).isVisible(),
    "new player guide: a full bag gets confetti",
  );

  await go(t, "pool");
  const pool = t.p.locator("#guide-pool"),
    svg = pool.locator("svg.pool"),
    says = () => pool.locator(".guide-says").innerText();
  const cap = (spot) => svg.locator("> g").filter({ hasText: new RegExp("^" + spot + "$") }).getAttribute("transform");
  ok(
    await svg.locator(".goal").getAttribute("d") === "M241 61v-40h237v40" &&
      await svg.locator(".six-mark").getAttribute("d") === "M0 391H720" &&
      await svg.locator("[data-k=box]").getAttribute("y") === "61" &&
      await svg.locator("[data-k=box]").getAttribute("width") === "553",
    "new player guide: the pool has the 6 m, 5 m and 2 m lines and the full-width 2 m box",
  );
  ok(
    await cap("1") === "translate(110 105)" && await cap("5") === "translate(610 105)" &&
      await cap("G") === "translate(360 61)" && (await says()).startsWith("1, left wing"),
    "new player guide: 6-on-6 has cap 1 on the left and the goalie at the top",
  );
  await svg.locator("circle.guide-spot").nth(5).click();
  ok((await says()).startsWith("6, hole set"), "new player guide: tapping a cap says what that position does");
  await press(t, "2 m");
  ok(/Stay behind the ball/.test(await says()), "new player guide: the 2 m button explains the 2 m box");
  await press(t, "6 m");
  ok(/Fouled outside this line, you can shoot/.test(await says()), "new player guide: and the 6 m one the direct shot");
  await press(t, "4");
  await press(t, "6-on-5 (4-2)");
  ok(
    (await says()).startsWith("4, top left") && await cap("1") === "translate(115 100)" &&
      await cap("6") === "translate(605 100)" && await cap("G") === "translate(360 61)" &&
      await t.p.evaluate(() => document.activeElement.textContent === "6-on-5 (4-2)"),
    "new player guide: 6-on-5 has its own numbers, and the keyboard keeps its place",
  );

  await go(t, "whistles");
  // The straight arm, the sign on it and the arrow in the pool all go to the goal that team is attacking.
  const ways = [];
  for (const name of ["Ordinary foul", "Turnover"]) {
    await press(t, name);
    await t.p.waitForTimeout(700);
    ways.push(
      await t.p.evaluate(() => {
        const middle = (e) => e.getBoundingClientRect().left + e.getBoundingClientRect().width / 2;
        const find = (q, words) => [...document.querySelectorAll("#guide " + q)].find((e) => e.textContent === words);
        const stage = document.querySelector("#guide .guide-stage"),
          pool = document.querySelector("#guide .signal-pool");
        const ball = pool.querySelector("circle[r='12']"), tip = pool.querySelector(".signal-tip");
        return [
          Math.sign(middle(find(".guide-sign", "Attack")) - middle(stage)),
          Math.sign(middle(tip) - middle(ball)),
          Math.sign(middle(stage) - middle(find(".guide-sign", "Ball"))),
          /at the goal (White|Blue) is attacking/.exec(pool.parentNode.textContent)[1],
        ].join(" ");
      }),
    );
  }
  ok(
    ways.join() === "-1 -1 -1 White,1 1 1 Blue",
    "new player guide: an arm, its sign and the arrow in the pool point at the same goal " + ways,
  );
  const blasts = await t.p.evaluate(async () => {
    const [{ whistleSound }, { SIGNALS }] = await Promise.all(
      ["whistle-sound", "new-player-words"].map((f) => import(`/${f}.js?v=__BUILD__`)),
    );
    // How many times it gets loud, and for how long in all, next to what the signal asks for.
    const audio = new OfflineAudioContext(1, 1, 44100);
    const heard = await Promise.all(SIGNALS.map(async ({ key, blow }) => {
      const sound = (await whistleSound(audio, blow)).getChannelData(0), step = 441;
      let times = 0, loud = 0, was = false;
      for (let i = 0; i + step < sound.length; i += step) {
        const on = Math.sqrt(sound.slice(i, i + step).reduce((sum, x) => sum + x * x, 0) / step) > 0.09;
        if (on && !was) {
          times++;
        }
        if (on) {
          loud++;
        }
        was = on;
      }
      const long = blow.reduce((sum, x) => sum + x, 0);
      return times === blow.length && Math.abs(loud / 100 - long) < 0.08 ? "" : `${key}: ${times}, ${loud / 100} s`;
    }));
    return heard.filter(Boolean);
  });
  ok(!blasts.length, "new player guide: each whistle blows as many times, and as long, as its signal says " + blasts);
  const bare = await t.p.evaluate(async () => {
    const { CAST, swimmerOf } = await import("/exercise-players.js?v=__BUILD__");
    return Object.keys(CAST).filter((name) => CAST[name].kind === "swimmer" && !swimmerOf(name).suit);
  });
  ok(!bare.length, "new player guide: everyone on the team has a swimsuit " + bare);
  await press(t, "Exclusion");
  await press(t, "Hear the whistle");
  ok(
    /Tweet! Tweet! Tweeeeeet!/.test(await words(t)) && /out for 20 seconds/.test(await words(t)) &&
      /then out to the side/.test(await t.p.locator("#guide .guide-stage").getAttribute("aria-label")),
    "new player guide: each signal has its sound, in words too, and what it means",
  );
  ok(
    await t.p.getByRole("link", { name: "CWPA referee education video" }).isVisible(),
    "new player guide: the whistles link to the referees' own video",
  );
  await press(t, "Guess the call");
  const quiz = t.p.locator(".guide-quiz"), stage = t.p.locator("#guide .guide-stage");
  ok(
    !/Ordinary foul/i.test(await stage.getAttribute("aria-label")) && await quiz.getByRole("button").count() === 3,
    "new player guide: the game shows the signal and doesn't give the answer away",
  );
  for (const answer of ["Ordinary foul", "Turnover", "Go home", "Penalty", "Goal", "Timeout"]) {
    await quiz.getByRole("button", { name: answer, exact: true }).click();
    await quiz.locator(".guide-next").click();
  }
  ok(await quiz.locator("h3").innerText() === "5 of 6", "new player guide: the game counts the right calls");

  await go(t, "words");
  const card = t.p.locator(".guide-card");
  const first = await card.locator("b").innerText();
  await card.click();
  ok(
    /Treading water/.test(await card.innerText()) && await card.getAttribute("aria-expanded") === "true",
    "new player guide: a card turns over",
  );
  await press(t, "Show me again");
  const all = Number(/(\d+) cards left/.exec(await words(t))[1]);
  for (let i = 1; i < all; i++) await press(t, "Got it");
  ok(await card.locator("b").innerText() === first, "new player guide: a card to see again comes back at the end");
  await press(t, "Got it");
  ok(
    await t.p.evaluate(() => document.activeElement.textContent === "You speak water polo."),
    "new player guide: the last card ends the pile, and the keyboard goes there",
  );
  await t.p.getByText("All the words in a list").click();
  const list = await t.p.locator("#guide .np-dl").innerText();
  ok(
    /Hole set/.test(list) && /30 seconds/.test(list) && /at least 20/.test(list) &&
      /Pass, dribble, pop the ball up/.test(list),
    "new player guide: the list explains the shot clock and the 2027 free throw rule",
  );
  await done(t);

  // On a slow connection the whistle comes late, but it comes.
  const heard = () => {
    const start = AudioBufferSourceNode.prototype.start;
    AudioBufferSourceNode.prototype.start = function () {
      window.__whistle = { state: this.context.state, long: this.buffer.duration };
      start.call(this);
    };
    const close = AudioContext.prototype.close;
    AudioContext.prototype.close = function () {
      window.__closed = (window.__closed || 0) + 1;
      return close.call(this);
    };
  };
  t = await page(browser, base, {}, "#new-player");
  await t.p.evaluate(heard);
  let arrive = () => {};
  const arrived = new Promise((done) => arrive = done);
  await t.p.route("**/sounds/**", (route) => arrived.then(() => route.continue()));
  await go(t, "whistles");
  await press(t, "Hear the whistle");
  await t.p.waitForTimeout(2600); // an ordinary foul and its echo are over by then
  arrive();
  ok(
    await t.p.waitForFunction(() => window.__whistle?.state === "running" && window.__whistle.long > 0.28, null, {
      timeout: 8000,
    }).then(() => true, () => false),
    "new player guide: a whistle that takes longer to load than to play is still heard",
  );
  await done(t);

  // One that never loads gives up, and one that loads after someone has left the page stays quiet.
  t = await page(browser, base, {}, "#new-player");
  await t.p.evaluate(heard);
  const late = [];
  await t.p.route("**/sounds/**", (route) => void late.push(route));
  await t.p.clock.install();
  await go(t, "whistles");
  await press(t, "Hear the whistle");
  await t.p.clock.fastForward(16000);
  ok(
    /The whistle didn't load/.test(await words(t)) && await t.p.evaluate(() => window.__closed === 1),
    "new player guide: a whistle that never loads gives up and says so",
  );
  await t.p.clock.resume();
  await press(t, "Hear the whistle");
  await go(t, "bring");
  await Promise.all(late.map((route) => route.continue()));
  await t.p.waitForTimeout(600);
  ok(
    await t.p.evaluate(() => window.__closed === 2 && !window.__whistle),
    "new player guide: a whistle still loading when someone leaves the page doesn't play on the next one",
  );
  await go(t, "whistles"); // the page the layout checks look at
  await done(t);

  // Someone on the Player Development Committee marks a chapter.
  t = await page(browser, base, { ...coachOnly(), canMark: true }, "#new-player/whistles");
  await guide(t, "new-player/whistles");
  ok(
    await t.p.locator("#guide").getByRole("button", { name: "Mark as checked: New player guide: Whistles" })
      .isVisible(),
    "new player guide: the Player Development Committee can mark a chapter as checked",
  );
  await done(t);
}

module.exports = { testNewPlayerGuide };
