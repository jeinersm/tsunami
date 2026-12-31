// Past team news (#past-news): players search announcements whose last day is over, and the PDC and admins hide, show or
// remove one. Who sees which is in tests/db/past_team_news.sql. Called by scenarios/training.cjs.
async function testPastNews({ browser, base, page, done, ok, coachFixtures, fixtures }) {
  const flat = async (l) => (await l.innerText()).replace(/\s+/g, " ");
  const post = (id, posted_on, title, body, rest) => ({
    id,
    posted_on,
    title,
    body,
    link_url: null,
    link_label: null,
    hidden: false,
    ...rest,
  });
  const pastNews = () => [
    post("n3", "2026-07-08", "Días de verano party", "Bring a dish to share."),
    post("n2", "2026-06-20", "Pride swim", "We march at 10.", {
      link_url: "https://www.tsunamipolo.org/pride",
      link_label: "Route",
    }),
    post(
      "n0",
      "2026-06-01",
      "June 2026 newsletter",
      "Hello team!\n# Socials\n## Picnic\n- Bring snacks\n- Bring sun cream\n!1\n!2",
      {
        newsletter: true,
        pictures: [{ id: "p1", place: 1, about: "Two caps on the deck", width: 8, height: 6 }],
      },
    ),
    post("n1", "2026-06-02", "Lost towel", "It is blue.", { hidden: true }),
  ];

  let t = await page(browser, base, fixtures({ pastNews: pastNews() }), "#news");
  await t.p.getByRole("link", { name: "Look back at past team news" }).click();
  const list = t.p.locator("#past-news-list");
  let posts = list.locator("article");
  await posts.first().waitFor();
  ok(
    await posts.count() === 3 && /Wed, Jul 8, 2026 Bring a dish/.test(await flat(posts.first())) &&
      await list.getByRole("button").count() === 0,
    "past news: Team news opens the list, the newest first, with nothing to change for a player",
  );
  ok(
    await list.getByRole("link", { name: "Route ↗" }).getAttribute("href") === "https://www.tsunamipolo.org/pride",
    "past news: an announcement keeps its link",
  );
  const search = t.p.getByLabel("Search by word"), month = t.p.getByLabel("Month");
  await search.fill("dias dish");
  ok(
    await posts.count() === 1 && /party/.test(await flat(posts)),
    "past news: every word has to be in it, with or without accents",
  );
  await month.selectOption({ label: "June 2026" });
  await list.getByText("Nothing matches your search.").waitFor();
  await list.getByRole("button", { name: "Clear search" }).click();
  ok(
    await posts.count() === 3 && await search.inputValue() === "" && await month.inputValue() === "",
    "past news: a word and a month have to match together, and clearing shows them all",
  );
  await search.fill("sun cream");
  await list.getByText("June 2026 newsletter").click();
  const letter = list.locator("details");
  ok(
    await posts.count() === 1 && await letter.locator("h3, h4").count() === 2 &&
      await letter.locator("li").count() === 2,
    "past news: a newsletter is found by its text, and opens with its headings and lists",
  );
  const picture = letter.getByRole("img", { name: "Two caps on the deck" });
  await t.p.waitForFunction(() => document.querySelector(".newsletter img")?.src.startsWith("data:image/jpeg;base64,"));
  ok(
    await picture.isVisible() && await letter.locator("img").count() === 1 &&
      !await letter.getByRole("button").count() && !/![12]/.test(await letter.innerText()),
    "past news: a newsletter shows its picture when it opens, and nothing for one that was removed",
  );
  await search.fill("sun cream deck");
  await search.fill("sun cream");
  await list.getByText("June 2026 newsletter").click();
  await picture.waitFor();
  ok(
    t.calls.filter((c) => c.name === "news_picture").length === 1,
    "past news: a picture is only asked for once",
  );
  await done(t);

  t = await page(browser, base, fixtures(), "#past-news");
  await t.p.getByText("No past news yet.").waitFor();
  ok(!await t.p.getByLabel("Search by word").count(), "past news: with none yet, the page says when it appears");
  await done(t);

  const staff = coachFixtures({ staff: true });
  staff.pastNews = pastNews();
  t = await page(browser, base, staff, "#past-news");
  posts = t.p.locator("#past-news-list article");
  await posts.first().waitFor();
  ok(
    await posts.count() === 4 && /Hidden from players/.test(await flat(posts.last())),
    "past news: the PDC and admins also see what is hidden, marked",
  );
  await t.p.getByRole("button", { name: "Show to players: Lost towel" }).click();
  await t.p.getByRole("button", { name: "Hide from players: Lost towel" }).waitFor();
  await t.p.getByRole("button", { name: "Hide from players: Pride swim" }).click();
  await t.p.getByRole("button", { name: "Show to players: Pride swim" }).waitFor();
  await t.p.getByRole("button", { name: "Remove Lost towel" }).click();
  await t.p.getByRole("dialog").getByRole("button", { name: "Remove", exact: true }).click();
  await t.p.getByRole("button", { name: "Remove Lost towel" }).waitFor({ state: "detached" });
  ok(await posts.count() === 3, "past news: they can hide one, show one, and remove one after a question");
  await t.p.getByText("June 2026 newsletter").click();
  await t.p.getByRole("button", { name: "Remove picture: Two caps on the deck" }).click();
  await t.p.getByRole("dialog").getByRole("button", { name: "Remove", exact: true }).click();
  await t.p.getByText("Picture removed.").waitFor();
  await t.p.getByText("June 2026 newsletter").click();
  ok(
    !await t.p.locator(".newsletter img").count(),
    "past news: they can take one picture down and keep the newsletter",
  );
  await t.p.goto(base + "/#news");
  await t.p.getByLabel("Headline").fill("Door code");
  await t.p.getByLabel("Details").fill("Ask on deck.");
  await t.p.getByLabel("Keep it in Past team news").uncheck();
  await t.p.getByRole("button", { name: "Post announcement" }).click();
  await t.p.getByText("Ask on deck.").waitFor();
  ok(
    t.calls.find((c) => c.name === "coach_post_team_news").values.p_keep_after === false,
    "past news: whoever posts an announcement can keep it out",
  );
  await done(t);
}
module.exports = { testPastNews };
