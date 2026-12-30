// The curtain (site/curtain.js): "Hide" turns the screen into a plain swim schedule until Back.
// Called by smoke.cjs.
const crypto = require("node:crypto");
const fs = require("fs");
const path = require("path");
const { done, ok, page, SITE } = require("../harness.cjs");
const { fixtures, practice } = require("../fixtures.cjs");

// Anything that would give the team, a name or a booking away.
const TELLS = /tsunami|polo|jamie|alex|goalie|going|spot|splish|party/i;

async function testCurtain({ browser, base }) {
  const fx = () =>
    fixtures({
      tables: {
        practices: [
          practice("p-open", 1),
          practice("p-named", 2, { title: "Tsunami Water Polo at Rossi Pool" }),
          practice("p-party", 3, { kind: "event", name: "Splish party", title: "The Oasis" }),
          practice("p-gone", 4, { title: "Closed Pool", cancelled: true }),
        ],
      },
    });
  const read = (file) => fs.readFileSync(path.join(SITE, file), "utf8");
  const files = ["index.html", "offline.html"].map(read);
  const early = files.map((html) => html.split("<script>")[1].split("</script>")[0]);
  const hash = "'sha256-" + crypto.createHash("sha256").update(early[0]).digest("base64") + "'";
  ok(
    early[0] === early[1] && [...files, read("_headers")].every((text) => text.includes(hash)),
    "curtain: the security policy allows the script that hides the page, and only as it is written",
  );

  let t = await page(browser, base, fx(), "#practices");
  const curtain = t.p.locator("#curtain"), usualTitle = await t.p.title();
  const seen = () => t.p.evaluate(() => document.body.innerText + " | " + document.title);
  const hide = () => t.p.getByRole("button", { name: "Hide: show a plain swim schedule" }).click();
  await t.p.locator("#p-p-open").waitFor();
  await t.p.evaluate(() => scrollTo(0, 200));
  const before = await t.p.evaluate(() => scrollY);
  await hide();
  await curtain.getByRole("heading", { name: "Swim schedule" }).waitFor();
  const text = await seen();
  ok(!TELLS.test(text), "curtain: one tap leaves no team, name or booking on the screen or the tab: " + text);
  ok(
    !(await t.p.locator("header.top, #app, .primary-nav").filter({ visible: true }).count()) &&
      await t.p.evaluate(() => [...document.querySelectorAll('link[rel="icon"]')].every((x) => /^data:/.test(x.href))),
    "...the header, the page and the tab's icon are gone too",
  );
  const rows = await curtain.locator("li").allInnerTexts();
  ok(
    rows.length === 2 && /6:45 PM to 8:30 PM\s+Martin Luther King Jr\. Pool$/.test(rows[0]) &&
      /\sPool$/.test(rows[1]) &&
      !/Rossi/.test(rows[1]),
    "...it lists the swims, without club events, canceled practices or a pool name with the team in it",
  );
  await t.p.reload();
  await curtain.locator("li").first().waitFor();
  await t.p.waitForFunction(() => document.querySelector("#app")?.textContent.includes("Martin Luther King"));
  ok(!TELLS.test(await seen()), "...and it stays down through a reload, once the app behind it has loaded");
  // Even before any of the app's own scripts arrive.
  const slow = await t.ctx.newPage();
  await slow.route(/\.js(\?|$)/, () => {}); // never answered
  await slow.goto(base + "/#practices", { waitUntil: "commit" });
  await slow.locator("#toast").waitFor({ state: "attached" });
  ok(
    !TELLS.test(await slow.evaluate(() => document.body.innerText + document.title)),
    "...and nothing of the team shows while a page is still loading",
  );
  await slow.close();
  await done(t);

  t = await page(browser, base, fx(), "#practices");
  await t.p.locator("#p-p-open").waitFor();
  await t.p.evaluate(() => scrollTo(0, 200));
  await hide();
  await t.p.locator("#curtain").getByRole("button", { name: "Back" }).click();
  await t.p.locator("#p-p-open").waitFor();
  ok(
    await t.p.title() === usualTitle && await t.p.evaluate(() => scrollY) === before &&
      await t.p.evaluate(() =>
        document.activeElement.dataset.k === "curtain" && localStorage.getItem("tsunami.curtain") === null &&
        document.querySelector('link[rel="icon"]').href.endsWith(".png")
      ),
    "curtain: Back returns to the same place on the page",
  );
  await done(t);

  // What someone was typing is still there. The Account page says what Hide does.
  t = await page(browser, base, fx(), "#account");
  await t.p.locator("#a_drag_name").fill("Anita Shower");
  await t.p.locator("#curtain-help").getByRole("button", { name: "Try it" }).click();
  await t.p.getByText("Nothing scheduled.").waitFor();
  await t.p.locator("#curtain").getByRole("button", { name: "Back" }).click();
  ok(
    await t.p.locator("#a_drag_name").inputValue() === "Anita Shower",
    "curtain: with no saved schedule it says so, and it keeps what someone was typing",
  );
  await done(t);
}

module.exports = { testCurtain };
