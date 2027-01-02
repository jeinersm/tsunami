// Teammates send a newcomer their blessing (20270107100000), on the card of a practice both have a spot at. Called by scenarios/booking.cjs.
const { done, ok, page } = require("./harness.cjs");
const { fixtures, signup } = require("./fixtures.cjs");

async function testBlessing({ browser, base }) {
  const opened = async (hello) => {
    const f = fixtures({
      tables: {
        signups: [
          signup("s-open", "p-open", {
            status: "confirmed",
            paid_via: "free",
            hold_expires_at: null,
          }),
        ],
      },
      hellos: hello ? { "p-open": hello } : {},
    });
    const t = await page(browser, base, f);
    await t.p.locator("#p-p-open .going").waitFor();
    return { t, box: t.p.locator('[data-k="hello:p-open"]') };
  };
  const sent = (t, name) =>
    t.calls.filter((c) => c.name === name).map((c) => JSON.stringify(c.values))
      .join();

  let { t, box } = await opened(null);
  ok(
    !await box.count(),
    "blessing: nothing on the card when it's nobody's first practice",
  );
  await done(t);

  // The newcomer says yes, and can take it back.
  ({ t, box } = await opened({ signup: "s-open", told: false, blessings: 0 }));
  await box.getByRole("button", { name: "Yes, tell them" }).click();
  await box.getByText("Everyone who's going can see it's your first practice.")
    .waitFor();
  await box.getByRole("button", { name: "Stop telling them" }).click();
  await box.getByRole("button", { name: "Yes, tell them" }).waitFor();
  ok(
    sent(t, "tell_first_practice") ===
      '{"p_signup":"s-open","p_on":true},{"p_signup":"s-open","p_on":false}',
    "blessing: a newcomer chooses whether the others know, and can take it back",
  );
  await done(t);

  for (
    const [blessings, says] of [[1, "A teammate sent you their blessing."], [
      4,
      "Four teammates sent you their blessing.",
    ]]
  ) {
    ({ t, box } = await opened({ signup: "s-open", told: true, blessings }));
    ok((await box.textContent()).startsWith(says), "blessing: " + says);
    await done(t);
  }

  // A teammate sends theirs once, and a tap on the word explains it.
  ({ t, box } = await opened({
    newcomers: [{ signup: "s-wren", name: "Wren", sent: false }],
  }));
  ok(
    await box.getByText("It's Wren's first practice").isVisible(),
    "blessing: teammates see whose first practice it is",
  );
  await box.getByRole("button", { name: "your blessing" }).click();
  const sheet = t.p.getByRole("dialog");
  ok(
    await sheet.getByText("A group of narwhals is called a blessing")
      .isVisible() &&
      await sheet.locator("img").evaluateAll((all) =>
        all.length === 3 && all.every((i) => i.naturalWidth > 0)
      ),
    "blessing: a tap on the word explains it, with three narwhals",
  );
  await sheet.getByRole("button", { name: "Close" }).click();
  await box.getByRole("button", { name: "Send it to Wren" }).click();
  await box.getByText("You sent").waitFor();
  ok(
    sent(t, "bless_newcomer") === '{"p_signup":"s-wren"}' &&
      await box.getByRole("button").count() === 1,
    "blessing: a teammate sends it once",
  );
  await done(t);

  // Someone to walk in with: the newcomer asks, a teammate offers, and either can change their mind.
  ({ t, box } = await opened({
    signup: "s-open",
    told: true,
    blessings: 0,
    wants_walk: false,
    walker: null,
  }));
  await box.getByRole("button", { name: "Yes, please" }).click();
  await box.getByText("We're asking if someone can walk in with you.")
    .waitFor();
  await box.getByRole("button", { name: "Stop asking" }).click();
  await box.getByText("Want someone to walk in with you?").waitFor();
  ok(true, "walking in: a newcomer can ask for someone, and stop asking");
  await done(t);
  ({ t, box } = await opened({
    signup: "s-open",
    told: true,
    blessings: 0,
    wants_walk: true,
    walker: "Sam R.",
  }));
  ok(
    await box.getByText(
      "Sam R. will walk in with you. Meet them in the lobby 15 minutes before practice.",
    ).isVisible(),
    "walking in: the newcomer sees who, and where to meet",
  );
  await done(t);
  ({ t, box } = await opened({
    newcomers: [{ signup: "s-wren", name: "Wren", sent: true, walk: "open" }],
  }));
  await box.getByRole("button", { name: "Walk in with Wren" }).click();
  await box.getByText("You're walking in with Wren.").waitFor();
  await box.getByRole("button", { name: "I can't make it" }).click();
  await box.getByRole("button", { name: "Walk in with Wren" }).waitFor();
  ok(
    sent(t, "offer_to_walk_in") ===
      '{"p_signup":"s-wren","p_on":true},{"p_signup":"s-wren","p_on":false}',
    "walking in: a teammate can offer, and take it back",
  );
  await done(t);

  // Going easy, from the card of a practice they have a spot at.
  ({ t } = await opened(null));
  const card = t.p.locator("#p-p-open"), dialog = t.p.getByRole("dialog");
  await card.getByRole("button", { name: "Going easy?" }).click();
  await dialog.getByRole("button", { name: /No shooting/ }).click();
  await card.getByText("Going easy: no shooting").waitFor();
  ok(
    !await card.getByRole("button", { name: "Going easy?" }).count(),
    "going easy: the card says what they're skipping",
  );
  await card.getByRole("button", { name: "Change going easy" }).click();
  await dialog.getByRole("button", { name: "I'm playing as usual" }).click();
  await card.getByRole("button", { name: "Going easy?" }).waitFor();
  ok(
    sent(t, "set_going_easy") ===
      '{"p_signup":"s-open","p_how":"no_shooting"},{"p_signup":"s-open","p_how":null}',
    "going easy: they can take it back",
  );
  await done(t);
}

module.exports = { testBlessing };
