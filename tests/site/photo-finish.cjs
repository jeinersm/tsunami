// Photo Finish in Swim sets & drills: time everyone once, then a race where the slowest goes first and everyone finishes together.
const { done, ok, page } = require("./harness.cjs");

exports.testPhotoFinish = async ({ browser, base }) => {
  const t = await page(browser, base, {}, "#sets", "", (p) =>
    p.addInitScript(() => {
      window.said = [];
      Object.defineProperty(window, "speechSynthesis", {
        configurable: true,
        value: { cancel() {}, speak: (x) => window.said.push(x.text) },
      });
    }));
  await t.p.getByRole("button", { name: "Set up the race" }).click();
  const race = t.p.locator(".photo-finish"), room = t.p.locator(".photo-room");
  await race.waitFor();
  ok(
    await race.getByRole("button", { name: "Start the race" }).isDisabled(),
    "photo finish: a race needs people first",
  );
  for (const name of ["Ana", "Bo", "Cy <b>"]) {
    await race.getByLabel("Name or nickname").fill(name);
    await race.getByRole("button", { name: "Add", exact: true }).click();
  }
  await race.getByLabel("Name or nickname").fill("ana");
  await race.getByRole("button", { name: "Add", exact: true }).click();
  ok(
    await race.locator(".photo-who li").count() === 3 &&
      /already in/.test(await race.locator("#photo-said").innerText()) &&
      /Cy <b>/.test(await race.locator(".photo-who").innerText()),
    "photo finish: people are added by name, once each",
  );

  // The clock moves only when the test moves it.
  await t.p.evaluate(() => {
    const from = Date.now();
    window.__skip = 0;
    Date.now = () => from + window.__skip;
  });
  const skip = (seconds) => t.p.evaluate((s) => window.__skip += s * 1000, seconds);
  const shows = (text) =>
    t.p.waitForFunction((x) => document.querySelector(".photo-room .home-beat")?.textContent === x, text);
  await race.getByRole("button", { name: "Start timing" }).click();
  await room.getByRole("button", { name: "Start", exact: true }).click();
  await shows("4");
  await skip(4);
  await shows("Go!");
  await skip(12);
  await shows("Tap each name as they finish");
  await room.getByRole("button", { name: "Bo" }).click();
  await room.getByRole("button", { name: "Cy <b>" }).click();
  await room.getByRole("button", { name: "Cy <b>" }).click(); // too soon, so it's taken back
  await skip(4);
  await room.getByRole("button", { name: "Cy <b>" }).click();
  await skip(4);
  await room.getByRole("button", { name: "Ana" }).click();
  await shows("Got everyone");
  await room.getByRole("button", { name: "Done" }).click();
  const times = () => t.p.evaluate(() => JSON.parse(localStorage.getItem("tsunami.photo_finish")).map((r) => r.time));
  ok((await times()).join() === "20,12,16", "photo finish: each person is timed, and a tap can be taken back");
  ok(
    !/\b(12|16|20)\b/.test(await race.innerText()) && (await race.innerText()).includes("✓ timed"),
    "photo finish: nobody's time is shown",
  );

  // Where the lanes are, in every frame of the race: the words above them change, and the lanes stay put.
  await t.p.evaluate(() => {
    window.laneTops = new Set();
    const look = () => {
      const lanes = document.querySelector(".photo-room .photo-lanes");
      if (lanes) window.laneTops.add(Math.round(lanes.getBoundingClientRect().top));
      requestAnimationFrame(look);
    };
    look();
  });
  await race.getByRole("button", { name: "Start the race" }).click();
  await shows("Ana in 4");
  await skip(4);
  await shows("Ana, go!");
  ok(
    /Next: Cy <b>/.test(await room.innerText()),
    "photo finish: the slowest goes first, and the screen says who's next",
  );
  await skip(4);
  await shows("Cy <b>, go!");
  await skip(4);
  await shows("Bo, go!");
  ok(
    /Everyone's in!/.test(await room.innerText()) && (await t.p.evaluate(() => window.said.join())) === "Ana,Cy <b>,Bo",
    "photo finish: every name is said out loud, in order",
  );
  const tops = await t.p.evaluate(() => [...window.laneTops]);
  ok(tops.length === 1, "photo finish: the lanes stay still while the names change " + tops.join());
  await skip(11);
  await shows("Who got there first?");
  await room.getByRole("button", { name: "Bo" }).click();
  await shows("Bo!");
  ok((await times()).join() === "20,11,16", "photo finish: whoever wins starts a little later next time");
  await room.getByRole("button", { name: "Race again" }).click();
  await shows("Ana in 4");
  await room.getByRole("button", { name: "Leave" }).click();
  ok(await room.count() === 0 && await race.isVisible(), "photo finish: you can leave at any time");
  await race.getByRole("button", { name: "Clear everyone" }).click();
  ok(await race.locator(".photo-who li").count() === 0, "photo finish: everyone can be cleared");
  await done(t);
};
