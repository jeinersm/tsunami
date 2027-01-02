// The team WhatsApp invite: after paying for a membership, on the Account page, and in Setup.
const { openSetup } = require("./harness.cjs");

const LINK = "https://chat.whatsapp.com/Fake123";
const NOTE = "Everyone in the team's group chat can see your phone number.";

async function testTeamChat(
  { browser, base, page, fixtures, coachFixtures, ok, done },
) {
  const member = {
    ...fixtures().membership,
    active: true,
    plan: "Monthly",
    status: "active",
  };
  const paid = {
    membership: member,
    checkoutStatuses: { "membership:cs_chat": { status: "confirmed" } },
  };

  let t = await page(
    browser,
    base,
    fixtures({ ...paid, chatLink: LINK }),
    "#account",
    "?member=cs_chat",
  );
  const dialog = t.p.getByRole("dialog");
  const join = dialog.getByRole("link", { name: "Join the team WhatsApp" });
  await join.waitFor();
  ok(
    await join.getAttribute("href") === LINK &&
      (await dialog.innerText()).includes(NOTE) &&
      await dialog.getByText("Your membership is on. Welcome!").isVisible(),
    "WhatsApp: a new member is offered the group after paying, and told that it shows their phone number",
  );
  await dialog.getByRole("button", { name: "Not now" }).click();
  const panel = t.p.locator("#team-chat");
  ok(
    !(await dialog.count()) && (await panel.innerText()).includes(NOTE) &&
      await panel.getByRole("link", { name: "Join the team WhatsApp" })
          .getAttribute("href") === LINK,
    "WhatsApp: after Not now, the invite is still on their Account page",
  );
  await done(t);

  t = await page(browser, base, fixtures(paid), "#account", "?member=cs_chat");
  await t.p.getByText("Your membership is on. Welcome! Go book a practice.")
    .waitFor();
  ok(
    !(await t.p.getByRole("dialog").count()) &&
      !(await t.p.locator("#team-chat").count()),
    "WhatsApp: with no link in Setup, paying shows the usual message and nothing about WhatsApp",
  );
  await done(t);

  t = await page(browser, base, fixtures({ chatLink: LINK }), "#account");
  await t.p.locator("#membership").waitFor();
  ok(
    !(await t.p.locator("#team-chat").count()),
    "WhatsApp: someone without a membership doesn't see the invite",
  );
  await done(t);

  t = await page(browser, base, coachFixtures(), "#coach/setup");
  await openSetup(t.p, "Memberships");
  const setup = t.p.locator("#team-chat-setup");
  await setup.getByLabel("Invite link").fill("https://example.com/group");
  await setup.getByRole("button", { name: "Save WhatsApp link" }).click();
  await t.p.getByText("Use a link that starts with https://chat.whatsapp.com/.")
    .waitFor();
  await setup.getByLabel("Invite link").fill(" " + LINK + " ");
  await setup.getByRole("button", { name: "Save WhatsApp link" }).click();
  await t.p.getByText("Saved.", { exact: true }).waitFor();
  ok(
    await t.p.evaluate(() => window.__FIXTURES.chatLink) === LINK,
    "WhatsApp: an admin saves the invite link in Setup, and another site's link is refused",
  );
  await done(t);
}

module.exports = { testTeamChat };
