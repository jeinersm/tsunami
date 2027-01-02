// Avatars and photos (20270107050000): on rosters, on Account, and an admin taking a photo down. Everyone here is made up.
const { openCoach, shows } = require("./harness.cjs");
const { members } = require("./staff-fixtures.cjs");
const LOOK = /^data:image\/svg/, PHOTO = /^data:image\/jpeg/;
const src = (box) => box.locator("img").first().getAttribute("src");

async function testPictures(
  { browser, base, page, done, ok, fixtures, coachFixtures, ME },
) {
  const blank = await browser.newPage();
  const picture = (type) =>
    blank.evaluate((type) => {
      const c = Object.assign(document.createElement("canvas"), {
        width: 300,
        height: 400,
      });
      c.getContext("2d").fillRect(0, 0, 300, 400);
      return c.toDataURL(type).split(",")[1];
    }, type);
  const jpeg = await picture("image/jpeg"),
    png = Buffer.from(await picture("image/png"), "base64");
  await blank.close();

  // 1. A roster: a picked avatar, a photo, and the avatar from an account ID. One request for everyone.
  const f = fixtures();
  const open = f.tables.practice_roster.filter((r) =>
    r.practice_id === "p-open" && r.user_id
  );
  const extra = { ...open[0], user_id: "u-photo", display_name: "Robin R." };
  f.tables.practice_roster.unshift(extra);
  f.pictures = [
    { user_id: open[0].user_id, avatar: "102341", thumb: null },
    { user_id: "u-photo", avatar: null, thumb: jpeg },
  ];
  let t = await page(browser, base, f);
  await t.p.locator('[data-k="roster:p-open"]').click();
  const row = (id) => t.p.locator(`[data-k="player:${id}"] .av`);
  await row("u-photo").locator('img[src*="jpeg"]').waitFor();
  ok(
    LOOK.test(await src(row(open[0].user_id))) &&
      PHOTO.test(await src(row("u-photo"))) &&
      await row("u-photo").locator("img").count() === 2,
    "pictures: a roster shows avatars, and photos with the avatar on the corner",
  );
  const small = t.p.locator('.avs [data-person="u-photo"] img');
  ok(
    await small.count() === 1 && LOOK.test(await small.getAttribute("src")),
    "pictures: the smallest show the avatar",
  );
  ok(
    t.calls.filter((c) => c.kind === "rpc" && c.name === "player_pictures")
      .length <= 2,
    "pictures: one request covers everyone on the page",
  );
  await done(t);

  // 2. Account: pick an avatar, then add a photo and take it away.
  t = await page(browser, base, fixtures(), "#account");
  const mine = t.p.locator("#my-picture"), form = t.p.getByRole("dialog");
  await mine.getByRole("button", { name: /my picture|Add a photo/ }).click();
  ok(
    await form.getByText(
      "Everyone who can see your name on a roster can see it",
    ).isVisible(),
    "pictures: it says who sees a photo first",
  );
  const before = await src(form.locator(".face"));
  // The same avatar in every run. The parts not picked below stay as they are here, and they show in the Screens pictures.
  await t.p.evaluate(() => Math.random = () => 0.25);
  await form.getByRole("button", { name: "Shuffle" }).click();
  ok(
    await src(form.locator(".face")) !== before,
    "pictures: Shuffle draws another avatar",
  );
  await form.getByText("Pick your own").click();
  await form.getByRole("button", { name: "Sea otter" }).click();
  await form.getByRole("button", { name: "Rainbow" }).click();
  ok(
    await form.getByRole("button", { name: "Sea otter" }).getAttribute(
      "aria-pressed",
    ) === "true",
    "pictures: picking a cap keeps the creature",
  );
  // The small one on a photo leaves out what is behind it, so pick a plain color to compare them.
  await form.getByRole("button", { name: "Plain" }).click();
  const chosen = await src(form.locator(".face"));
  await form.getByRole("button", { name: "Save" }).click();
  await form.waitFor({ state: "detached" });
  ok(
    await shows(mine.locator(`img[src="${chosen}"]`)),
    "pictures: Account shows the saved avatar",
  );
  await mine.getByRole("button", { name: /my picture|Add a photo/ }).click();
  await form.getByLabel("New photo").setInputFiles({
    name: "me.png",
    mimeType: "image/png",
    buffer: png,
  });
  await form.getByLabel("Move the photo").waitFor();
  await form.getByRole("button", { name: "Save" }).click();
  await form.waitFor({ state: "detached" });
  ok(
    await shows(mine.locator('img[src*="jpeg"]')),
    "pictures: Account shows the photo",
  );
  ok(
    await shows(mine.locator(`.badge img[src="${chosen}"]`)),
    "pictures: with the avatar on its corner",
  );
  const size = await t.p.evaluate(async () => {
    const saved = __FIXTURES.log.find(([name]) => name === "photo")[1],
      img = new Image();
    img.src = "data:image/jpeg;base64," + saved.p_thumb;
    await img.decode();
    return [saved.p_user, img.width, img.height].join();
  });
  ok(size === ME + ",128,128", "pictures: a small copy is saved for rosters");
  await mine.getByRole("button", { name: /my picture|Add a photo/ }).click();
  await form.getByRole("button", { name: "Remove photo" }).click();
  await form.getByRole("button", { name: "Save" }).click();
  await form.waitFor({ state: "detached" });
  ok(
    await shows(mine.locator(`img[src="${chosen}"]`)),
    "pictures: removing it leaves the avatar",
  );
  const hat = mine.getByLabel(
    "Put a party hat on my avatar the week of my birthday, for teammates to see",
  );
  ok(
    await hat.isChecked(),
    "pictures: the birthday hat is on until they turn it off",
  );
  await hat.uncheck();
  await t.p.getByText("Saved.", { exact: true }).waitFor();
  ok(
    t.calls.filter((c) => c.name === "set_my_birthday_hat").map((c) =>
          c.values.p_on
        ).join() === "false" &&
      !await hat.isChecked(),
    "pictures: and they can turn it off",
  );
  await done(t);

  // 3. An admin takes a photo down.
  const staff = coachFixtures();
  t = await page(browser, base, { ...staff, members, pictures: [] }, "#coach");
  await openCoach(t.p, "Members");
  await t.p.locator(".li.member").first().waitFor();
  const id = await t.p.evaluate(() =>
    __FIXTURES.pictures && (__FIXTURES.members || [])[0]?.id
  );
  await t.p.evaluate(
    ([id, thumb]) =>
      __FIXTURES.pictures.push({ user_id: id, avatar: null, thumb }),
    [id, jpeg],
  );
  await t.p.locator(".li.member").first().click();
  await t.p.getByRole("dialog").first().getByRole("button", {
    name: "Remove photo",
  }).click();
  await t.p.getByRole("button", { name: "Remove", exact: true }).click();
  await t.p.getByText("Photo removed.").waitFor();
  ok(
    await t.p.evaluate(() => !__FIXTURES.pictures.length),
    "pictures: an admin takes a photo down",
  );
  await done(t);
}
module.exports = { testPictures };
