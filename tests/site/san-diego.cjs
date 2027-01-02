// The swim to San Diego Pride (san-diego.js): the map, the totals, and swims logged on your own (own-swims.js).
const { done, ok, page } = require("./harness.cjs");
const { fixtures } = require("./fixtures.cjs");

exports.testSanDiego = async ({ browser, base }) => {
  const swum = (yards) => ({ yards, week: 8400, mine: 2100, practice: yards, own: 0, each: 700 });
  const log = [
    { id: "a", on: "2027-02-01", title: "Little Mermaid Legs", minutes: 30, yards: 900, swim: true },
    { id: "b", on: "2027-02-10", title: "Tsunami Swim practice", minutes: 60, swim: true },
    { id: "c", on: "2027-02-10", title: "Bend and Snap", minutes: 10 },
    { id: "d", on: "2027-01-02", title: "Too long ago", minutes: 30, yards: 900, swim: true },
  ];
  const ready = async (p) => {
    await p.clock.install({ time: "2027-02-11T20:00:00Z" });
    await p.addInitScript((log) => localStorage.setItem("tsunami.home_program", JSON.stringify({ log })), log);
  };
  const sent = (t) =>
    t.calls.filter((c) => c.type === "rpc" && c.name === "add_own_swims").map((c) => c.values.p_swims);
  let t = await page(browser, base, fixtures({ san_diego: swum(150000) }), "#san-diego", "", ready);
  const coast = () => t.p.locator("#coast");
  await coast().locator("svg.coast").waitFor();
  const text = (await coast().innerText()).replace(/\s+/g, " ");
  ok(
    /85 miles of 496/.test(text) && /We've passed Santa Cruz\. Big Sur is next, 30 miles away\./.test(text),
    "san diego: it says how far the team has come, and what's next",
  );
  ok(
    /Your part 2,100 yards/.test(text) && /adds 700 yards/.test(text),
    "san diego: it shows your part, and what a practice adds",
  );
  ok(
    /map of the coast/.test(await coast().locator("svg.coast").getAttribute("aria-label")) &&
      await coast().locator("g.been").count() === 2,
    "san diego: the map marks the places behind us",
  );
  ok(
    JSON.stringify(sent(t)[0]) === JSON.stringify([
      { swum_on: "2027-02-01", kind: "Little Mermaid Legs", yards: 900 },
      { swum_on: "2027-02-10", kind: "Tsunami Swim practice", yards: 2000 },
    ]),
    "san diego: it sends this month's swims on your own, and nothing else from the log",
  );
  await t.p.evaluate(() => location.hash = "#sets/solo");
  await t.p.getByRole("link", { name: "See how far we are" }).waitFor();
  await t.p.waitForFunction(() => document.querySelector(".solo-swims"));
  for (let i = 0; i < 40 && sent(t).length < 2; i++) await new Promise((r) => setTimeout(r, 50));
  ok(sent(t).length === 2, "san diego: opening On your own sends them too");
  await done(t, "san diego");

  t = await page(browser, base, fixtures({ san_diego: swum(0) }), "#san-diego");
  await coast().getByText("We start at the Golden Gate.").waitFor();
  ok(
    !await coast().locator(".swum").count(),
    "san diego: before the first practice, the narwhal waits at the Golden Gate",
  );
  await done(t, "san diego at the start");

  t = await page(browser, base, fixtures({ san_diego: swum(900000) }), "#san-diego");
  await coast().getByText("We made it to San Diego!").waitFor();
  ok(
    /crown/.test(await coast().locator("svg.coast image").getAttribute("href")),
    "san diego: it wears a crown at the end",
  );
  await done(t, "san diego at the end");
};
