// Meet the board: the page, the faces new players see, and changing a card (20270107030000). Everyone here is made up.
const { shows } = require("./harness.cjs");
const flat = async (l) => (await l.innerText()).replace(/\s+/g, " ").trim();
const seat = (id, name, role, rest) => ({
  id,
  name,
  role,
  email: null,
  pronouns: null,
  photo_at: null,
  ...rest,
});
const seats = () => [
  seat("b-1", "Robin R.", "President", {
    pronouns: "they/them",
    email: "president@club.example",
    photo_at: "2027-01-01T00:00:00Z",
  }),
  seat("b-2", "Sasha S.", "Treasurer", { email: "treasurer@club.example" }),
  seat("b-3", "Quinn Q.", "Social chair"),
];

// The page redraws a moment after a save, so these wait for the result instead of reading the cards straight away.
const gone = (l) =>
  l.waitFor({ state: "detached", timeout: 5000 }).then(() => true, () => false);

async function testBoard(
  { browser, base, page, done, ok, fixtures, coachFixtures, ME },
) {
  // A small green JPEG, made in the browser, stands in for a photo.
  const blank = await browser.newPage();
  const PHOTO = await blank.evaluate(() => {
    const c = Object.assign(document.createElement("canvas"), {
      width: 16,
      height: 16,
    });
    const g = c.getContext("2d");
    g.fillStyle = "#6aaa92";
    g.fillRect(0, 0, 16, 16);
    return c.toDataURL("image/jpeg").split(",")[1];
  });
  // A tall picture to upload: red at the top, blue below.
  const tall = Buffer.from(
    await blank.evaluate(() => {
      const c = Object.assign(document.createElement("canvas"), {
        width: 600,
        height: 1200,
      });
      const g = c.getContext("2d");
      g.fillStyle = "#ff0000";
      g.fillRect(0, 0, 600, 600);
      g.fillStyle = "#0000ff";
      g.fillRect(0, 600, 600, 600);
      return c.toDataURL("image/png").split(",")[1];
    }),
    "base64",
  );
  await blank.close();
  const fx = (make, over = {}, on = true) => {
    const f = make({
      hist: { totals: { came: 0 } },
      board: { new_here: true, members: seats() },
      boardPhotos: { "b-1": PHOTO },
      ...over,
    });
    f.tables.settings[0].features = { board_page: on, member_feedback: true };
    return f;
  };

  // 1. Off: no link and no faces.
  let t = await page(browser, base, fx(fixtures, {}, false));
  await t.p.locator("#p-p-open").waitFor();
  ok(
    !(await t.p.locator('a[href="#board"]').count()) &&
      !t.calls.some((c) => c.kind === "rpc" && c.name === "board"),
    "board page: nothing shows while it is off",
  );
  await done(t);

  // 2. A new player sees the faces on Practices, and opens the page from there.
  t = await page(browser, base, fx(fixtures));
  const faces = t.p.locator('#app a[href="#board"]');
  await faces.locator('img[src*="jpeg"]').waitFor();
  ok(
    /Robin Sasha Quinn/.test(await flat(faces.locator("ul"))),
    "board page: a new player sees the board's faces on Practices",
  );
  await faces.click();
  const cards = t.p.locator(".board-card");
  await cards.first().locator('img[src*="jpeg"]').waitFor();
  ok(
    await flat(cards.first()) ===
        "Robin R. they/them President president@club.example" &&
      await cards.first().getByRole("link").getAttribute("href") ===
        "mailto:president@club.example" &&
      await flat(cards.nth(2)) === "Quinn Q. Social chair",
    "board page: each card shows only what that person chose",
  );
  ok(
    !(await t.p.getByRole("button", { name: /Edit|Add/ }).count()),
    "board page: a player can't change anything",
  );
  await done(t);

  // 3. Not new any more: no faces, and the link is on Team.
  t = await page(
    browser,
    base,
    fx(fixtures, {
      hist: { totals: { came: 9 } },
      board: { new_here: false, members: seats() },
    }),
  );
  await t.p.locator("#p-p-open").waitFor();
  await t.p.locator(".primary-nav").getByRole("link", { name: "Team" }).click();
  await t.p.getByRole("link", { name: /^Meet the board/ }).click();
  await cardsOn(t).first().waitFor();
  await t.p.goto(base + "/#practices");
  await t.p.locator("#p-p-open").waitFor();
  ok(
    !(await t.p.locator("#app .faces").count()),
    "board page: the faces stop after a player's first practices",
  );
  await t.p.goto(base + "/#feedback");
  await t.p.getByRole("link", { name: "See who is on the board" }).click();
  await cardsOn(t).first().waitFor();
  await done(t);

  // 4. Someone on the board fills in their own card.
  const own = [
    ...seats(),
    seat(ME, "Alex M.", "Secretary", { show_pronouns: false }),
  ];
  t = await page(
    browser,
    base,
    fx(fixtures, { board: { new_here: false, members: own } }, false),
    "#board",
  );
  await t.p.getByText("Only admins and the people on this page").waitFor();
  await t.p.getByRole("button", { name: "Edit my card" }).click();
  const form = t.p.getByRole("dialog");
  ok(
    !(await form.getByLabel("Role").count()) &&
      !(await form.getByLabel(/agreed to show/).count()),
    "board page: your own card has no role to change and no box about agreeing",
  );
  await form.getByLabel("New photo").setInputFiles({
    name: "x.txt",
    mimeType: "image/png",
    buffer: Buffer.from("no"),
  });
  await form.getByText("That photo couldn't be opened.").waitFor();
  await form.getByLabel("New photo").setInputFiles({
    name: "me.png",
    mimeType: "image/png",
    buffer: tall,
  });
  await form.getByLabel("Move the photo").waitFor();
  await form.getByLabel("Move the photo").fill("100");
  await form.getByLabel("Email (optional)").fill("secretary@club.example");
  await form.getByLabel(/Show the pronouns/).check();
  await form.getByRole("button", { name: "Save" }).click();
  await form.waitFor({ state: "detached" });
  await t.p.locator("#app:not(.busy)").waitFor();
  const sent = await t.p.evaluate(async () => {
    const log = Object.fromEntries(
      __FIXTURES.log.filter(([name]) => /^(board|photo)/.test(name)),
    );
    const img = new Image();
    img.src = "data:image/jpeg;base64," + log.photo.p_photo;
    await img.decode();
    const c = Object.assign(document.createElement("canvas"), {
      width: 1,
      height: 1,
    });
    c.getContext("2d").drawImage(img, 0, 0, 1, 1);
    const [r, , b] = c.getContext("2d").getImageData(0, 0, 1, 1).data;
    return {
      card: log["board card"],
      size: [img.width, img.height],
      blue: b > 200 && r < 60,
    };
  });
  ok(
    sent.card.p_email === "secretary@club.example" &&
      sent.card.p_show_pronouns === true &&
      sent.size.join() === "480,480" && sent.blue,
    "board page: a photo is cut to a small square where the person chose",
  );
  await done(t);

  // Their card is on their Account page too, and nobody else has one there.
  t = await page(
    browser,
    base,
    fx(fixtures, { board: { new_here: false, members: own } }),
    "#account",
  );
  const mine = t.p.locator("#my-board-card");
  await mine.getByText("Alex M.").waitFor();
  await mine.getByRole("button", { name: "Edit my card" }).click();
  await t.p.getByRole("dialog").getByLabel("Email (optional)").fill(
    "secretary@club.example",
  );
  await t.p.getByRole("dialog").getByRole("button", { name: "Save" }).click();
  ok(
    await shows(mine.getByRole("link", { name: "secretary@club.example" })),
    "board page: someone on the board edits their card on Account",
  );
  await done(t);
  t = await page(browser, base, fx(fixtures), "#account");
  await t.p.locator("#your-data").waitFor();
  ok(
    !(await t.p.locator("#my-board-card").count()),
    "board page: other players have no card on Account",
  );
  await done(t);

  // 5. An admin adds someone, needs their yes, reorders and removes.
  t = await page(
    browser,
    base,
    fx(coachFixtures, {
      findPlayers: [{ id: "b-9", first_name: "Jordan", last_name: "Lake" }],
    }),
    "#board",
  );
  const sheet = t.p.getByRole("dialog");
  await t.p.getByRole("button", { name: "Add someone" }).click();
  await sheet.getByLabel("Find them by name").fill("jor");
  await sheet.getByRole("button", { name: "Add Jordan Lake" }).click();
  await sheet.getByText("Enter their role on the board.").waitFor();
  await sheet.getByLabel("Role").fill("Secretary");
  await sheet.getByRole("button", { name: "Add Jordan Lake" }).click();
  await t.p.getByRole("button", { name: "Edit Jordan L." }).click();
  await sheet.getByLabel("Email (optional)").fill("secretary@club.example");
  await sheet.getByRole("button", { name: "Save" }).click();
  await sheet.getByText("Ask them first, then check the box").waitFor();
  await sheet.getByLabel(/Jordan L. agreed to show/).check();
  await sheet.getByLabel("Place on the page").selectOption({ label: "1" });
  await sheet.getByRole("button", { name: "Save" }).click();
  await sheet.waitFor({ state: "detached" });
  const first = cardsOn(t).first().filter({ hasText: "Jordan L." }).filter({
    hasText: "secretary@club.example",
  });
  ok(
    await shows(first) &&
      /^Jordan L. Secretary secretary@club.example/.test(await flat(first)),
    "board page: an admin adds someone, says they agreed, and puts them first",
  );
  await t.p.getByRole("button", { name: "Edit Robin R." }).click();
  await sheet.getByRole("button", { name: "Remove photo" }).click();
  await sheet.getByRole("button", { name: "Save" }).click();
  await sheet.waitFor({ state: "detached" });
  ok(
    await gone(cardsOn(t).locator('img[src*="jpeg"]')),
    "board page: an admin can remove a photo without asking",
  );
  await t.p.getByRole("button", { name: "Edit Robin R." }).click();
  await sheet.getByRole("button", { name: "Take off this page" }).click();
  await t.p.getByRole("button", { name: "Take off", exact: true }).click();
  await t.p.getByText("Robin R. is off the page.").waitFor();
  ok(
    await gone(cardsOn(t).nth(3)) && await cardsOn(t).count() === 3,
    "board page: and take someone off it",
  );
  await done(t);

  // 6. Someone with no account yet: added by name, with the email that will connect the card.
  t = await page(browser, base, fx(coachFixtures), "#board");
  const waits = t.p.getByRole("dialog");
  await t.p.getByRole("button", { name: "Add someone" }).click();
  await waits.getByLabel("Role").fill("Vice President");
  await waits.getByRole("button", { name: "They don't have an account yet" })
    .click();
  await waits.getByLabel("First name").fill("Marlo");
  await waits.getByLabel("Last name").fill("Tide");
  await waits.getByRole("button", { name: "Add to the page" }).click();
  await waits.getByText("Enter the email they'll join with.").waitFor();
  await waits.getByLabel("Email they'll join with").fill("marlo@home.example");
  await waits.getByLabel("Email to show on the page").fill("vp@club.example");
  await waits.getByRole("button", { name: "Add to the page" }).click();
  await waits.getByText("Ask them first, then check the box").waitFor();
  await waits.getByLabel("They agreed to show this email").check();
  await waits.getByRole("button", { name: "Add to the page" }).click();
  const marlo = cardsOn(t).filter({ hasText: "Marlo T." });
  await marlo.getByText(
    "No account yet. Connects when marlo@home.example joins.",
  ).waitFor();
  ok(
    /Vice President vp@club.example/.test(await flat(marlo)),
    "board page: someone without an account gets a card",
  );
  await t.p.getByRole("button", { name: "Edit Marlo T." }).click();
  await waits.getByLabel("Place on the page").selectOption({ label: "1" });
  await waits.getByRole("button", { name: "Save" }).click();
  await waits.waitFor({ state: "detached" });
  ok(
    await shows(cardsOn(t).first().filter({ hasText: "Marlo T." })),
    "board page: a waiting card can be changed and moved",
  );
  await done(t);
}
const cardsOn = (t) => t.p.locator(".board-card");
module.exports = { testBoard };
