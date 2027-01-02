// What the app is for (site/sign-in-view.js): the cards for someone new, when they go away, and the page in the account menu.
const fs = require("fs"), path = require("path");
const { SITE } = require("./harness.cjs");

async function testFirstPage({ browser, base, page, done, ok, coachFixtures }) {
  for (const hash of ["#training", "#new-player", "#at-home", "#sets"]) {
    const t = await page(browser, base, coachFixtures(), hash);
    await t.p.locator(".mebtn .tag.coach").waitFor();
    if (hash === "#training") {
      await t.p.locator(".primary-nav a[href='#coach']").waitFor();
      await t.p.locator(".mebtn").click();
      await t.p.locator("#account-menu").getByRole("button", {
        name: "Sign out",
      }).click();
      await t.p.locator("#welcome").waitFor();
    }
    ok(true, "first page: " + hash + " shows who is signed in");
    await done(t);
  }
}

async function testIntro({ browser, base, page, done, ok, fixtures }) {
  const came = (n) => ({
    sessions: [],
    payments: [],
    teamup_memberships: [],
    totals: { came: n },
  });
  const isNew = (t) =>
    t.p.getByRole("navigation", { name: "If you're new" }).count();
  let t = await page(browser, base, fixtures({ hist: came(2) }));
  const card = t.p.getByRole("navigation", { name: "If you're new" });
  await card.waitFor();
  ok(
    (await card.locator("a").evaluateAll((links) =>
          links.map((a) => a.getAttribute("href"))
        )).join() ===
        "#new-player" &&
      await t.p.locator("#app").getByRole("link", {
          name: "What you can do here",
        }).getAttribute("href") === "#intro",
    "intro: someone with two practices has the new player guide under the practices, and a link to the rest",
  );
  await t.p.locator(".mebtn").click();
  await t.p.locator("#account-menu").getByRole("link", {
    name: "What you can do here",
  }).click();
  await t.p.locator("#intro-page").waitFor();
  ok(
    /LGBTQ\+ water polo team/.test(await t.p.locator("#app").innerText()) &&
      await t.p.locator("#app .play-link").count() === 5,
    "intro: the account menu opens it again as a page",
  );
  await done(t);

  t = await page(browser, base, fixtures({ hist: came(3) }));
  await t.p.locator("#p-p-open").waitFor();
  ok(!await isNew(t), "intro: gone after three practices");
  await done(t);

  t = await page(
    browser,
    base,
    fixtures({ hist: came(0), holdRpc: "my_history" }),
  );
  await t.p.locator("#p-p-open").waitFor();
  ok(!await isNew(t), "intro: the practices don't wait for a slow count");
  await done(t);

  const fx = fixtures({ hist: came(1) });
  fx.tables.settings[0].features = { club_events: true };
  t = await page(browser, base, fx, "#intro");
  await t.p.locator('#app .play-link[href="#team"]').waitFor();
  ok(
    /socials and trips/.test(
      await t.p.locator('#app .play-link[href="#team"]').innerText(),
    ),
    "intro: Team mentions socials and trips when team events are on",
  );
  ok(
    await t.p.locator('#app .play-link[href="#team"] .section-name')
          .innerText() === "THE CURRENT" &&
      await t.p.locator('#app .play-link[href="#training"] .section-name')
          .innerText() === "THE SWELL",
    "names: each section's name is beside its plain words",
  );
  await done(t);

  const all = fixtures({ hist: came(1) });
  all.tables.settings[0].features = { club_events: true, board_page: true };
  t = await page(browser, base, all, "#intro");
  await t.p.locator("#intro-page").waitFor();
  const cards = await t.p.locator("#app .play-link").evaluateAll((links) =>
    links.map((
      el,
    ) => [
      el.getAttribute("href"),
      getComputedStyle(el, "::after").backgroundImage,
    ])
  );
  ok(
    cards.length === 6 && new Set(cards.map(([, art]) => art)).size === 6 &&
      cards.every(([, art]) => /sections\/.+\.svg/.test(art)),
    "intro: on the page every card has a drawing of its own",
  );
  await done(t);

  const read = (file) => fs.readFileSync(path.join(SITE, file), "utf8");
  const name = /APP_NAME = "([^"]+)"/.exec(read("app-state.js"))[1],
    manifest = JSON.parse(read("manifest.webmanifest"));
  ok(
    manifest.short_name === name && manifest.name.startsWith(name + " ") &&
      ["index.html", "offline.html"].every((file) =>
        read(file).includes('class="app-name">' + name + "<") &&
        read(file).includes('app-title" content="' + name + '"')
      ),
    "names: the app is called the same in the code, the pages and on a phone's home screen",
  );
  const drawings = read("styles.css").match(/sections\/[\w-]+\.svg/g);
  ok(
    drawings.length === 7 &&
      drawings.every((file) => fs.existsSync(path.join(SITE, file))),
    "names: every section has its drawing",
  );
}
module.exports = { testFirstPage, testIntro };
