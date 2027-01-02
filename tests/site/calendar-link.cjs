// The private calendar link on the Account page, which a calendar app adds once and then follows.
const FN = "test.supabase.test/functions/v1/calendar/";
const key = (n) => String(n).repeat(64);

async function testCalendarLink(
  { browser, base, page, fixtures, signup, ok, done },
) {
  const booked = {
    tables: {
      signups: [
        signup("s-paid", "p-open", {
          status: "confirmed",
          paid_via: "stripe",
          hold_expires_at: null,
        }),
      ],
    },
  };
  const t = await page(browser, base, fixtures(booked));
  await t.p.locator("#p-p-open").getByRole("link", { name: "All my bookings" })
    .click();
  const panel = t.p.locator("#calendar-prefs"),
    part = t.p.locator("#calendar-link");
  await part.waitFor();
  await t.p.waitForFunction(() => {
    const top =
      document.getElementById("calendar-prefs").getBoundingClientRect().top;
    return top >= 0 && top < innerHeight / 2;
  });
  ok(
    !(await part.getByRole("link").count()),
    "calendar link: a booked practice leads to it on Account, and there is no link until the player asks",
  );

  await part.getByRole("button", { name: "Get my calendar link" }).click();
  await t.p.getByText("Your link is ready.").waitFor();
  const google = new URL(
    await part.getByRole("link", { name: "Add to Google Calendar" })
      .getAttribute("href"),
  );
  ok(
    await part.getByRole("link", { name: "Add to Apple Calendar" })
          .getAttribute("href") ===
        "webcal://" + FN + key(1) + ".ics" &&
      google.host === "calendar.google.com" &&
      google.searchParams.get("cid") === "webcal://" + FN + key(1) + ".ics",
    "calendar link: Apple and Google both get it as a subscription, not a file to download once",
  );
  await t.p.evaluate(() => {
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: { writeText: async (text) => void (window.__copied = text) },
    });
  });
  await part.getByRole("button", { name: "Copy link" }).click();
  await t.p.getByText("Link copied.").waitFor();
  ok(
    await t.p.evaluate(() => window.__copied) ===
        "https://" + FN + key(1) + ".ics" &&
      /Anyone with this link can see where you'll be and when/.test(
        await part.innerText(),
      ),
    "calendar link: it can be copied for other calendars, and says who can see it",
  );

  await part.locator("#cal_link_neutral").click();
  await t.p.getByText("Your calendar link will leave out the team's name.")
    .waitFor();
  await part.getByRole("button", { name: "Replace link" }).click();
  await t.p.getByRole("dialog").getByRole("button", { name: "Keep" }).click();
  ok(
    await t.p.evaluate(() => window.__FIXTURES.calendarLink.token) === key(1),
    "calendar link: Keep leaves the link as it was",
  );
  await part.getByRole("button", { name: "Replace link" }).click();
  await t.p.getByRole("dialog").getByRole("button", { name: "Replace link" })
    .click();
  await t.p.getByText("You have a new link.").waitFor();
  // The message comes before the page draws the new link.
  await part.locator(`a[href="webcal://${FN + key(2)}.ics"]`).waitFor();
  ok(
    await part.locator("#cal_link_neutral").isChecked() &&
      await t.p.evaluate(() => window.__FIXTURES.calendarLink.neutral),
    "calendar link: replacing it gives a new one and keeps the Pool title",
  );
  await part.getByRole("button", { name: "Turn off link" }).click();
  await t.p.getByRole("dialog").getByRole("button", { name: "Turn off link" })
    .click();
  await part.getByRole("button", { name: "Get my calendar link" }).waitFor();
  await panel.locator("#cal_neutral").check();
  await part.getByRole("button", { name: "Get my calendar link" }).click();
  await part.locator("#cal_link_neutral").waitFor();
  ok(
    await part.locator("#cal_link_neutral").isChecked(),
    'calendar link: it can be turned off, and a new one starts as "Pool" for someone who chose that on this device',
  );
  await done(t);

  // Right after booking, "You're in!" points to the link, and only for someone who has none.
  const book = async (
    calendarLink,
    news_about = ["tournaments"],
    reopened = null,
  ) => {
    const f = fixtures({
      calendarLink,
      prices: { "p-free": { via: "free", amount: 0 } },
      claims: {
        field: signup("s-free", null, {
          status: "confirmed",
          paid_via: "free",
          hold_expires_at: null,
        }),
      },
    });
    f.tables.profiles[0].news_about = news_about;
    const b = reopened || await page(browser, base, f);
    if (reopened) await b.p.reload();
    await b.p.locator("#p-p-free").getByRole("button", {
      name: "Reserve a field spot",
    }).click();
    const card = b.p.locator("#p-p-free .just-in");
    await card.waitFor();
    return {
      b,
      offer: card.getByRole("link", { name: "Get your calendar link" }),
    };
  };
  const without = await book(null);
  ok(
    await without.offer.evaluate((a) => {
      const color = (el) => getComputedStyle(el).color;
      return color(a) === color(a.closest(".just-in").querySelector("h4")) &&
        color(a) === color(a.parentElement);
    }),
    "calendar link: the line after booking is as light as the rest of its green card",
  );
  await without.offer.click();
  await without.b.p.locator("#calendar-link").getByRole("button", {
    name: "Get my calendar link",
  }).waitFor();
  ok(
    true,
    "calendar link: booking a practice points to it, and the line leads to the Calendar section",
  );
  await done(without.b);
  const having = await book({ token: key(1), neutral: false });
  await having.b.p.waitForFunction(() =>
    window.__CALLS.some((c) => c.name === "my_calendar_link")
  );
  await having.b.p.waitForTimeout(300);
  ok(
    !(await having.offer.count()),
    "calendar link: someone who already has one isn't pointed to it",
  );
  await done(having.b);

  // Someone who has asked for no news gets one question instead, and only the first time they book.
  const QUESTION = "Want to hear about tournaments and socials?";
  const fresh = await book(null, []),
    card = fresh.b.p.locator("#p-p-free .just-in");
  const question = card.getByRole("group", { name: QUESTION });
  await question.waitFor();
  ok(!await fresh.offer.count(), "news after booking: one question at a time");
  await question.getByRole("button", { name: "Yes, tell me" }).click();
  await fresh.b.p.getByText("You'll hear about tournaments and socials.")
    .waitFor();
  await question.waitFor({ state: "detached" });
  ok(
    fresh.b.calls.filter((c) => c.name === "set_my_news").map((c) =>
      c.values.p_topic + c.values.p_on
    ).join() ===
      "tournamentstrue,eventstrue",
    "news after booking: Yes turns on tournaments and team events, and the question goes away",
  );
  await done(fresh.b);
  const declined = await book(null, []);
  await declined.b.p.getByRole("button", { name: "No thanks" }).click();
  await declined.b.p.getByRole("group", { name: QUESTION }).waitFor({
    state: "detached",
  });
  const again = await book(null, [], declined.b);
  await again.offer.waitFor();
  ok(
    !await again.b.p.getByRole("group", { name: QUESTION }).count() &&
      !again.b.calls.some((c) => c.name === "set_my_news"),
    "news after booking: No thanks changes nothing, and the next booking doesn't ask again",
  );
  await done(again.b);
}

module.exports = { testCalendarLink };
