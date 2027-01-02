// Check-in, teams, walk-ins and the end of practice.
// Called by smoke.cjs.
const { becomes, done, keepSignIn, newScreen, ok, page, refreshVisible } = require("../harness.cjs");
const { fixtures, practice, signup } = require("../fixtures.cjs");
const { at, checkinFx } = require("../staff-fixtures.cjs");

async function testCheckIn({ browser, base }) {
  let t;
  // 10c. Check-in, teams, walk-ins and the end of practice (026), as an attendance-level coach. Each screen ends a
  // scenario, so phones, dark mode and axe-core cover it too. tests/live/staff_live.cjs does the same on the real
  // site.
  const logOf = async (t, kind) =>
    ((await t.p.evaluate(() => window.__FIXTURES.log)) || []).filter(([k]) => k === kind).map(([, a]) => a);
  const norm = (s) => s.replace(/\s+/g, " ").trim();
  const playerCheckin = checkinFx(20);
  playerCheckin.tables.profiles[0].role = "player";
  t = await page(browser, base, playerCheckin, "#checkin/p-now");
  await t.p.getByText(
    "Check-in is for the Player Development Committee (PDC) and admins. Ask an admin if you need access.",
  ).waitFor();
  ok(
    !t.calls.some((c) =>
      c.name === "staff_roster" || c.name === "staff_checkin_code" || c.name === "staff_first_practice_players"
    ),
    "a player following a Coach Check-in link cannot load its roster, code or first-practice list",
  );
  await done(t);

  // 20270107320000: TeamUp's people without a spot here are on the list too.
  const withGuest = checkinFx(20);
  withGuest.teamupRoster = [{
    attendance: 7,
    name: "Gus Guest",
    role: "field",
    here_at: null,
    has_account: false,
    phone: null,
    emergency_name: "Pat Guest",
    emergency_relationship: null,
    emergency_phone: "415-555-0100",
    staff_note: null,
  }];
  t = await page(browser, base, withGuest, "#checkin/p-now");
  const guest = t.p.locator(".ci-row").filter({ hasText: "Gus Guest" });
  await guest.getByText("No account here").waitFor();
  await guest.getByRole("button", { name: "Gus Guest", exact: true }).click();
  const called = await guest.getByText("Pat Guest").isVisible();
  await guest.getByRole("button", { name: "Check in Gus Guest" }).click();
  await t.p.getByRole("button", { name: /^Here \(1\)/ }).waitFor();
  await t.p.waitForFunction(() => window.__FIXTURES.log?.some(([k]) => k === "check_in_teamup"));
  const [guestTap] = await logOf(t, "check_in_teamup");
  await t.p.getByRole("tab", { name: "Teams" }).click();
  await t.p.locator(".team-summary").waitFor();
  ok(
    called && guestTap.p_attendance === 7 && guestTap.p_here === true && (await logOf(t, "check_in")).length === 0,
    "check-in: someone who signed up in TeamUp without an account here is listed, with who to call, and checks in",
  );
  await done(t);

  t = await page(browser, base, checkinFx(20), "#practice-p-now");
  await t.p.locator("#p-p-now").getByRole("link", { name: "Open check-in" })
    .click();
  await t.p.getByRole("heading", { name: "Check-in" }).waitFor();
  ok(
    (await t.p.locator(".ci-code strong").innerText()).trim() === "4821",
    "check-in: the coach sees the pool code for players",
  );
  ok(
    t.calls.filter((c) => c.name === "staff_roster").every((c) => c.values.p_practices.join() === "p-now") &&
      t.calls.some((c) => c.name === "staff_roster"),
    "Coach Check-in loads only the selected session's roster",
  );
  // The section bar is fixed to the bottom of a phone, and Add walk-in sticks there too: the bar must not cover it.
  const size = t.p.viewportSize();
  await t.p.setViewportSize({ width: 390, height: 500 });
  ok(
    await t.p.evaluate(() => {
      scrollTo(0, 0);
      const buttons = [...document.querySelectorAll(".ci-foot button")];
      return buttons.length === 1 && buttons.every((b) => {
        const r = b.getBoundingClientRect(), x = r.left + r.width / 2;
        return [r.top + 2, r.bottom - 2].every((y) => b.contains(document.elementFromPoint(x, y)));
      });
    }),
    "check-in: Add walk-in stays above the section bar on a phone",
  );
  // An iPhone Duo, closed and on its side. The header and the buttons together used to cover half of it.
  await t.p.setViewportSize({ width: 594, height: 368 });
  ok(
    await t.p.evaluate(() => {
      scrollTo({ top: 150, behavior: "instant" });
      const header = document.querySelector("header.top").getBoundingClientRect();
      const foot = document.querySelector(".ci-foot").getBoundingClientRect();
      return header.bottom <= 0 && foot.bottom <= innerHeight + 1 && foot.height < innerHeight / 3;
    }),
    "check-in: on a phone held sideways, the header scrolls away and leaves room for the list",
  );
  await t.p.setViewportSize(size);
  ok(
    norm(await t.p.locator(".ci-count").innerText()) === "0 of 2 here" &&
      /Field 0\/1/.test(await t.p.locator(".ci-sub").first().innerText()),
    "check-in: counts who's here, with field and goalies apart",
  );
  await t.p.getByRole("button", { name: /^All \(/ }).click();
  const alexCheckin = t.p.getByRole("button", { name: "Check in Alex Park" });
  await alexCheckin.evaluate((button) => {
    window.__checkinButton = button;
    window.__checkinRow = button.closest(".ci-row");
    window.__checkinCount = document.querySelector(".ci-count b");
  });
  await alexCheckin.click();
  await t.p.locator(".ci-count b").getByText("1", { exact: true }).waitFor();
  ok(
    await t.p.evaluate(() =>
      document.activeElement === window.__checkinButton &&
      window.__checkinButton.closest(".ci-row") === window.__checkinRow &&
      document.querySelector(".ci-count b") === window.__checkinCount
    ),
    "a check-in tap updates the same row and count while keeping its action focused",
  );
  ok(
    (await logOf(t, "check_in")).some((a) => a.p_signup === "r-now" && a.p_here === true),
    "check-in: Check in calls staff_check_in for that signup",
  );
  await t.p.getByRole("button", { name: /^All \(/ }).click();
  await t.p.getByRole("button", { name: /^Alex Park:.*Here.*Tap to undo/ })
    .click();
  await t.p.getByRole("button", { name: "Check in Alex Park" }).waitFor();
  ok(
    await becomes(async () => (await logOf(t, "check_in")).some((a) => a.p_signup === "r-now" && a.p_here === false)),
    "check-in: tapping again undoes it",
  );
  await t.p.locator(".ci-name", { hasText: "Alex Park" }).click();
  ok(
    await t.p.getByText("Asthma: inhaler in bag").isVisible() &&
      await t.p.getByRole("link", { name: "415-555-0111" }).isVisible(),
    "check-in: a name opens the medical note and a tap-to-call emergency number",
  );
  await t.p.getByRole("button", { name: "Add walk-in" }).click();
  await t.p.locator("#wi_search").fill("Lee");
  await t.p.locator("#wi_results").getByRole("button", {
    name: /^Lee Walker/,
  }).click();
  ok(
    await t.p.getByText(
      "Otherwise they owe $15 and get a Pay link in the app.",
      { exact: false },
    ).isVisible(),
    "walk-in: a coach is told they'll owe $15 (no paid or free choice)",
  );
  await t.p.getByRole("button", { name: "Add and check in" }).click();
  await t.p.getByText(
    "Added Lee Walker. They owe $15 and see a Pay button in the app. Checked in.",
  ).waitFor();
  ok(
    (await logOf(t, "add_player")).some((a) =>
      a.p_practice === "p-now" && a.p_user === "u-lee" &&
      a.p_role === "field" && a.p_how === "owe"
    ) &&
      (await logOf(t, "check_in")).some((a) => a.p_signup === "s-added" && a.p_here === true),
    "walk-in: added as owing, then checked in",
  );
  await done(t);

  // First-timers are marked at check-in, and the mark still shows from the saved offline copy.
  const firstFx = checkinFx(20);
  firstFx.firstPracticePlayers = { "p-now": [firstFx.staffRoster.find((r) => r.signup_id === "r-now").user_id] };
  firstFx.easy = [{ signup_id: "r-now", how: "no_contact" }];
  t = await page(browser, base, firstFx, "#checkin/p-now");
  await t.p.getByRole("heading", { name: "Check-in" }).waitFor();
  ok(
    await t.p.locator('[data-k="ci:r-now"]').getByText("First practice", { exact: true }).isVisible() &&
      await t.p.locator('[data-k="ci:r-goalie"]').getByText("First practice", { exact: true }).count() === 0,
    "check-in: marks a first-timer with First practice and leaves returning players unmarked",
  );
  ok(
    await t.p.locator('[data-k="ci:r-now"]').getByText("No contact", { exact: true }).isVisible(),
    "check-in: shows who's going easy, and how",
  );
  const savedCopy = await t.p.evaluate(() => localStorage.getItem("tsunami_checkin_list_p-now"));
  const savedParsed = JSON.parse(savedCopy || "null");
  const expectedExpiry = Date.parse(firstFx.tables.practices.find((p) => p.id === "p-now").ends_at) + 15 * 60_000;
  ok(
    savedParsed &&
      Math.abs(savedParsed.expiresAt - expectedExpiry) < 2000 &&
      savedParsed.rows.length === 2 &&
      savedParsed.rows.every((r) =>
        Object.keys(r).sort().join(",") ===
          "checked_in_at,first_name,first_practice,last_name,no_show,role,signup_id,status,team"
      ) &&
      !/Asthma|inhaler|415-555-0111|medical_notes|allergies|staff_note|phone|email|emergency_/i.test(savedCopy),
    "check-in: saved offline list keeps only check-in fields (no health or contact details) and expires 15 min after practice",
  );
  await t.p.evaluate(() => {
    window.__FIXTURES.rpcErrors = {
      staff_roster: "Failed to fetch",
      staff_first_practice_players: "Failed to fetch",
    };
  });
  await refreshVisible(t.p);
  await t.p.locator("#ci-offline").waitFor();
  ok(
    await t.p.locator('[data-k="ci:r-now"]').getByText("First practice", { exact: true }).isVisible() &&
      await t.p.locator('[data-k="ci:r-goalie"]').getByText("First practice", { exact: true }).count() === 0,
    "check-in: First practice still shows when the check-in list is loaded from the offline copy",
  );
  await t.p.getByRole("button", { name: "Emergency sheet" }).click();
  const offlineSheet = t.p.locator(".deck-ice");
  await offlineSheet.getByText("Emergency details need a connection. No sheet was saved on this device.").waitFor();
  ok(
    await offlineSheet.getByText("No emergency contact on file.").count() === 0 &&
      await offlineSheet.getByRole("button", { name: /Save offline|Clear offline copy/ }).count() === 0 &&
      await offlineSheet.getByRole("button", { name: "Print sheet" }).count() === 0,
    "check-in: offline emergency sheet without a saved copy explains a connection is needed, with no Save or Print button",
  );
  await offlineSheet.getByRole("button", { name: "Close", exact: true }).click();
  await t.p.locator(".ci-name", { hasText: "Alex Park" }).click();
  const offlineMore = t.p.locator('[data-k="ci:r-now"] .ci-more');
  await offlineMore.waitFor();
  const offlineMoreText = await offlineMore.innerText();
  ok(
    offlineMoreText.includes("Player details need a connection.") &&
      !/Phone:|Emergency:|no-show/i.test(offlineMoreText),
    "check-in: offline player details hide phone, emergency contact, and no-shows",
  );
  await t.p.evaluate(() => {
    localStorage.setItem(
      "tsunami_checkin_list_p-expired",
      JSON.stringify({ expiresAt: Date.now() - 1000, at: Date.now() - 60_000, rows: [], code: null }),
    );
  });
  await t.p.goto(base + "/#practices");
  await t.p.reload();
  await t.p.locator("#p-p-now").waitFor();
  ok(
    await t.p.evaluate(() => localStorage.getItem("tsunami_checkin_list_p-expired") === null),
    "check-in: opening the app clears expired offline check-in lists without visiting Check-in",
  );
  await done(t);

  // Opening check-in with no signal at all: nothing answers, not even who is signed in. The saved list and sheet open.
  t = await page(browser, base, checkinFx(20), "#checkin/p-now");
  await t.p.getByRole("button", { name: "Emergency sheet" }).click();
  await t.p.getByRole("button", { name: "Save offline (2h)" }).click();
  await t.p.getByRole("button", { name: "Close", exact: true }).click();
  await t.p.evaluate(() => {
    location.hash = "#practices";
  });
  await t.p.locator("#p-p-now").waitFor();
  const saved = await t.p.evaluate(() =>
    Object.fromEntries(Object.entries(localStorage).filter(([k]) => /^tsunami_(deck_ice|checkin_list)_/.test(k)))
  );
  const noSignal = () => {
    const gone = (names) => Object.fromEntries(names.map((n) => [n, "Failed to fetch"]));
    window.__FIXTURES.rpcErrors = gone(["my_profile", "my_membership", "staff_roster", "staff_first_practice_players"]);
    window.__FIXTURES.readErrors = gone(["practices", "settings", "signups"]);
  };
  await t.p.evaluate(noSignal);
  await t.p.evaluate(() => {
    location.hash = "#checkin/p-now";
  });
  await t.p.locator(".ci-name", { hasText: "Alex Park" }).waitFor();
  await t.p.getByRole("button", { name: "Emergency sheet" }).click();
  ok(
    await t.p.locator(".deck-ice").getByText("Asthma: inhaler in bag").count() === 1,
    "check-in: opened again with no signal at all, the list and the emergency sheet are still there",
  );
  await t.p.getByRole("button", { name: "Close", exact: true }).click();
  await done(t);
  const keep = (items) => Object.entries(items).forEach(([k, v]) => localStorage.setItem(k, v));
  t = await page(browser, base, checkinFx(20), "#practice-p-now");
  await t.p.locator("#p-p-now").waitFor();
  await t.p.evaluate(keep, saved);
  await t.p.evaluate(noSignal);
  await t.p.evaluate(() => {
    location.hash = "#checkin/p-now";
  });
  await t.p.locator("#ci-offline").waitFor();
  await t.p.getByRole("button", { name: "Emergency sheet" }).click();
  ok(
    await t.p.locator(".ci-name", { hasText: "Alex Park" }).count() === 1 &&
      await t.p.locator(".deck-ice").getByText("Asthma: inhaler in bag").count() === 1,
    "check-in: saved on an earlier visit, the list and the emergency sheet open with no signal at all",
  );
  await t.p.getByRole("button", { name: "Close", exact: true }).click();
  await done(t);

  // The same, when the app itself starts with no answer (it can't tell who is signed in), or can't load (offline.html).
  const unanswered = checkinFx(20);
  unanswered.rpcErrors = { my_profile: "Failed to fetch", my_membership: "Failed to fetch" };
  t = await page(browser, base, unanswered, "#sets");
  await t.p.evaluate(keep, saved);
  await t.p.evaluate(() => {
    location.hash = "#checkin/p-now";
  });
  await t.p.locator("[data-k^=saved-deck] summary", { hasText: "Emergency sheet" }).click();
  ok(
    await t.p.locator("[data-k^=saved-deck]").getByRole("link", { name: "415-555-0111" }).first().isVisible(),
    "check-in: started with no answer, the app still opens the saved emergency sheet",
  );
  await done(t);
  const offline = await browser.newPage({ viewport: { width: 390, height: 844 } });
  await keepSignIn(offline);
  await offline.goto(base + "/offline.html");
  await offline.evaluate(keep, saved);
  await offline.reload();
  await offline.locator("[data-k^=saved-deck] summary", { hasText: "Emergency sheet" }).click();
  await offline.locator("[data-k^=saved-deck] summary", { hasText: "signed up" }).click();
  ok(
    await offline.locator("[data-k^=saved-deck]").getByRole("link", { name: "415-555-0111" }).first().isVisible() &&
      await offline.locator("[data-k^=saved-deck] li", { hasText: "Alex Park" }).isVisible(),
    "check-in: with the app closed and no connection, the offline page has the saved sheet and list",
  );
  await offline.close();

  // The deck emergency sheet has medical notes, so a saved copy goes when the coach signs out.
  t = await page(browser, base, checkinFx(20), "#checkin/p-now");
  const savedSheets = () =>
    t.p.evaluate(() => Object.entries(localStorage).filter(([, v]) => v.includes("Asthma: inhaler in bag")).length);
  await t.p.getByRole("button", { name: "Emergency sheet" }).click();
  await t.p.getByRole("button", { name: "Save offline (2h)" }).click();
  await t.p.getByRole("button", { name: "Clear offline copy" }).waitFor();
  ok(
    await savedSheets() === 1 &&
      await t.p.locator(".deck-ice").getByRole("link", { name: "415-555-0111" }).first().isVisible(),
    "the emergency sheet opens with a tap-to-call number, and a coach can save it on this device",
  );
  const noteBeforeNumber = (where) =>
    where.innerText().then((text) =>
      /Before you call: Knows me as Al\s+Emergency: Sam Park[^]*415-555-0111/.test(text)
    );
  ok(
    await noteBeforeNumber(t.p.locator(".deck-ice")) &&
      await t.p.evaluate(() =>
        JSON.parse(localStorage.getItem("tsunami_deck_ice_p-now")).rows.some((r) =>
          r.emergency_note === "Knows me as Al"
        )
      ),
    "the emergency sheet and its saved copy say what to know before calling, above the number",
  );
  await t.p.getByRole("button", { name: "Close", exact: true }).click();
  await t.p.locator(".ci-name", { hasText: "Alex Park" }).click();
  const more = t.p.locator('[data-k="ci:r-now"] .ci-more');
  await more.waitFor();
  ok(await noteBeforeNumber(more), "check-in: a player's details say what to know before calling, above the number");
  await t.p.locator(".mebtn").click();
  await t.p.locator("#account-menu").getByRole("link", { name: "Account" }).click();
  await t.p.getByRole("button", { name: "Sign out", exact: true }).click();
  await t.p.getByRole("heading", { name: "Sign in" }).waitFor();
  ok(await savedSheets() === 0, "...and signing out deletes it, with its medical notes");
  newScreen(); // not done(t): the sign-in screen is photographed elsewhere
  await t.ctx.close();

  const keyboard = checkinFx(20);
  const alexId = keyboard.staffRoster.find((r) => r.signup_id === "r-now").user_id;
  keyboard.teamHints = { goal: [alexId], welcome: [], met: [] };
  t = await page(browser, base, keyboard, "#checkin/p-now");
  await t.p.getByRole("tab", { name: "Teams" }).click();
  const alexTeam = t.p.locator('[data-player="r-now"]');
  await t.p.locator('[data-player="r-now"][aria-label*="Can play goal"]').waitFor(); // the hints redraw the page when they arrive
  await alexTeam.evaluate((button) => {
    window.__teamNodes = { button, board: button.closest(".team-board") };
  });
  await alexTeam.press("Enter");
  await t.p.getByRole("button", { name: "Move Alex Park to Blue" }).press(
    "Enter",
  );
  await t.p.locator('[data-team="blue"] [data-player="r-now"]').waitFor();
  ok(
    await becomes(async () =>
      (await logOf(t, "teams")).some((a) => a.p_teams?.["r-now"] === "blue" && /^(The|For) /.test(a.p_names?.blue)) &&
      await t.p.evaluate(() =>
        document.activeElement === window.__teamNodes.button &&
        window.__teamNodes.board === document.querySelector(".team-board")
      )
    ),
    "teams: a keyboard move reuses the player button and restores focus",
  );
  await t.p.evaluate(() => {
    window.__FIXTURES.staffRoster.find((row) => row.signup_id === "r-now")
      .team = "white";
  });
  await refreshVisible(t.p);
  await t.p.locator('[data-team="white"] [data-player="r-now"]').waitFor();
  const dropTarget = t.p.locator('[data-team="blue"] .team-band');
  // In the middle of the screen, so a phone's section bar doesn't cover it.
  await alexTeam.evaluate((button) => button.scrollIntoView({ block: "center" }));
  const source = await alexTeam.boundingBox(),
    target = await dropTarget.boundingBox();
  await t.p.mouse.move(
    source.x + source.width / 2,
    source.y + source.height / 2,
  );
  await t.p.mouse.down();
  await t.p.mouse.move(
    target.x + target.width / 2,
    target.y + target.height / 2,
    { steps: 8 },
  );
  await t.p.locator(".team-ghost").waitFor();
  const readsDuringDrag = await t.p.evaluate(() => window.__CALLS.filter((c) => c.name === "staff_roster").length);
  await refreshVisible(t.p);
  ok(
    await t.p.locator(".team-ghost").isVisible() &&
      await t.p.evaluate(
        (n) =>
          window.__CALLS.filter((c) => c.name === "staff_roster").length ===
            n,
        readsDuringDrag,
      ),
    "teams: refreshing during an active drag keeps pointer capture and defers the roster request",
  );
  // The previously empty Unassigned tray opens during a drag, shifting the drop targets.
  const drop = await dropTarget.boundingBox();
  await t.p.mouse.move(drop.x + drop.width / 2, drop.y + drop.height / 2, {
    steps: 4,
  });
  await t.p.mouse.up();
  await t.p.locator('[data-team="blue"] [data-player="r-now"]').waitFor();
  ok(
    (await logOf(t, "teams")).some((a) => a.p_teams?.["r-now"] === "blue" && a.p_expected?.["r-now"] === "white"),
    "teams: drag-and-drop still works on the refreshed board and saves against the latest assignment",
  );
  ok(
    await t.p.getByRole("region", { name: "Goalies" }).getByText("Gale Rivera").isVisible(),
    "teams: goalies are listed apart, with no team",
  );
  await done(t);

  const manyTeams = checkinFx(20);
  const teamSeed = manyTeams.staffRoster.find((row) => row.signup_id === "r-now");
  manyTeams.staffRoster.push(...Array.from({ length: 26 }, (_, i) => ({
    ...teamSeed,
    signup_id: "team-refresh-" + i,
    user_id: "u-team-refresh-" + i,
    first_name: "Player " + String(i).padStart(2, "0"),
    last_name: "Fixture",
    team: "blue",
  })));
  t = await page(browser, base, manyTeams, "#checkin/p-now");
  await t.p.getByRole("tab", { name: "Teams" }).click();
  // Use a middle row so shortening the board does not clamp the page at its new bottom.
  await t.p.locator('[data-player="team-refresh-11"]').evaluate((button) => {
    button.scrollIntoView({ block: "center" });
    button.focus({ preventScroll: true });
    window.__boardRefresh = {
      button,
      y: scrollY,
      count: document.querySelector('[data-team="blue"] .team-band strong'),
    };
    window.__FIXTURES.staffRoster.find((row) => row.signup_id === "team-refresh-0").team = "white";
  });
  await refreshVisible(t.p);
  await t.p.locator('[data-team="white"] [data-player="team-refresh-0"]')
    .waitFor();
  ok(
    await t.p.evaluate(() => {
      const before = window.__boardRefresh;
      return before.y > 0 && Math.abs(scrollY - before.y) <= 1 &&
        document.activeElement === before.button &&
        before.count ===
          document.querySelector('[data-team="blue"] .team-band strong') &&
        before.count.textContent === "25";
    }),
    "teams: a background update keeps focus, scroll position, and the original count node",
  );
  await done(t);

  // Before check-in opens: the coach can pick teams but not check anyone in.
  const refreshCheckin = checkinFx(20);
  const firstCheckin = refreshCheckin.staffRoster.find((row) => row.signup_id === "r-now");
  refreshCheckin.staffRoster.push(...Array.from({ length: 24 }, (_, i) => ({
    ...firstCheckin,
    signup_id: "ci-refresh-" + i,
    user_id: "u-ci-refresh-" + i,
    first_name: "Player " + String(i).padStart(2, "0"),
    last_name: "Fixture",
  })));
  t = await page(browser, base, refreshCheckin, "#checkin/p-now");
  const focusedCheckin = t.p.getByRole("button", {
    name: "Check in Player 12 Fixture",
  });
  await focusedCheckin.waitFor();
  await focusedCheckin.evaluate((button) => {
    button.scrollIntoView({ block: "center" });
    button.focus({ preventScroll: true });
    window.__checkinRefresh = {
      button,
      row: button.closest(".ci-row"),
      y: scrollY,
      top: button.getBoundingClientRect().top,
    };
    window.__FIXTURES.staffRoster.find((row) => row.signup_id === "r-now")
      .checked_in_at = new Date().toISOString();
  });
  await refreshVisible(t.p);
  await t.p.locator(".ci-count b").getByText("1", { exact: true }).waitFor();
  ok(
    await t.p.evaluate(() => {
      const before = window.__checkinRefresh;
      return before.y > 0 && document.activeElement === before.button &&
        before.row.isConnected &&
        Math.abs(before.button.getBoundingClientRect().top - before.top) <= 1;
    }),
    "a background check-in update keeps the focused row at the same place on screen",
  );
  await done(t);

  t = await page(browser, base, checkinFx(90), "#checkin/p-now");
  await t.p.getByText(/^Check-in opens at /).waitFor();
  ok(
    await t.p.getByRole("button", { name: "Check in Alex Park" })
      .isDisabled() &&
      await t.p.getByRole("button", { name: "Add walk-in" }).isDisabled(),
    "check-in: closed until 30 minutes before, with the time it opens",
  );
  await done(t);

  // During practice nobody can be marked a no-show, so someone who is late isn't.
  t = await page(browser, base, checkinFx(-30), "#checkin/p-now");
  await t.p.getByRole("button", { name: "Add walk-in" }).waitFor();
  ok(
    !(await t.p.getByRole("button", { name: /End practice|Who was here|No-show/ }).count()),
    "who was here: not asked while practice is going on",
  );
  await done(t);

  // Once it's over, the person who led it is reminded on Practices, and Check-in asks who was there.
  const overFx = (more = 0) => {
    const fx = checkinFx(-150), row = fx.staffRoster.find((r) => r.signup_id === "r-now");
    fx.staffRoster.push(...Array.from({ length: more }, (_, i) => ({
      ...row,
      signup_id: "over-" + i,
      user_id: "u-over-" + i,
      first_name: "Player " + String(i).padStart(2, "0"),
      last_name: "Fixture",
    })));
    fx.toConfirm = [{ practice_id: "p-now", starts_at: at(-150), missing: 2 + more, remind: true }];
    return fx;
  };
  t = await page(browser, base, overFx());
  const reminder = t.p.locator('[data-k="confirm:p-now"]');
  await reminder.waitFor();
  ok(
    /^Confirm who came on \w+day\. 2 people didn't check in\./.test(norm(await reminder.innerText())),
    "who was here: a card on Practices asks the person who led it",
  );
  await reminder.getByRole("link", { name: "Confirm" }).click();
  await t.p.getByRole("heading", { name: "Who was here?" }).waitFor();
  const alex = t.p.getByRole("group", { name: "Alex Park" }), galeIs = t.p.getByRole("group", { name: "Gale Rivera" });
  ok(
    await t.p.getByRole("button", { name: "2 left to answer" }).isDisabled() &&
      !(await t.p.locator('#ci-wrap [aria-pressed="true"]').count()),
    "who was here: nothing is chosen in advance, and it can't be saved half done",
  );
  await alex.getByRole("button", { name: "No-show" }).click();
  await t.p.getByRole("button", { name: "1 left to answer" }).waitFor();
  await galeIs.getByRole("button", { name: "Was here" }).click();
  await t.p.getByRole("button", { name: "Save", exact: true }).click();
  await t.p.getByText("Saved with 1 no-show.").waitFor();
  const answers = await logOf(t, "confirm");
  ok(
    answers.length === 1 && answers[0].p_practice === "p-now" && answers[0].p_no_shows.join() === "r-now",
    "who was here: only the player marked No-show becomes one",
  );
  await t.p.getByRole("button", { name: "Who was here?" }).click();
  ok(
    await alex.getByRole("button", { name: "No-show" }).getAttribute("aria-pressed") === "true" &&
      await galeIs.getByRole("button", { name: "Was here" }).getAttribute("aria-pressed") === "true",
    "who was here: a mistake can be fixed later, starting from the saved answers",
  );
  await t.p.evaluate(() => location.hash = "practices");
  await t.p.getByRole("group", { name: "Show" }).waitFor();
  await reminder.waitFor({ state: "detached" });
  ok(true, "who was here: the card goes away once someone has answered");
  await done(t);

  // Check-in wasn't used that night.
  t = await page(browser, base, overFx(), "#checkin/p-now");
  await t.p.getByRole("button", { name: "Everyone was here" }).click();
  await t.p.getByRole("button", { name: "Save", exact: true }).click();
  await t.p.getByText("Saved. Everyone was here.").waitFor();
  ok(
    (await logOf(t, "confirm"))[0].p_no_shows.length === 0,
    "who was here: Everyone was here answers for the whole list",
  );
  await done(t);

  // Another staff member can answer, but only the person who led it and admins are reminded.
  const otherFx = overFx();
  otherFx.toConfirm[0].remind = false;
  t = await page(browser, base, otherFx);
  await t.p.getByRole("group", { name: "Show" }).waitFor();
  ok(!(await t.p.locator('[data-k="confirm:p-now"]').count()), "who was here: someone who didn't lead it sees no card");
  await t.p.evaluate(() => location.hash = "checkin/p-now");
  await t.p.getByRole("heading", { name: "Who was here?" }).waitFor();
  await done(t);

  // Check-in open on a phone when practice ends.
  const endsFx = overFx(), [ended] = endsFx.toConfirm.splice(0);
  t = await page(browser, base, endsFx, "#checkin/p-now");
  await t.p.getByRole("button", { name: "Check in Alex Park" }).waitFor();
  await t.p.evaluate((row) => window.__FIXTURES.toConfirm = [row], ended);
  await refreshVisible(t.p);
  await t.p.getByRole("heading", { name: "Who was here?" }).waitFor();
  await t.p.getByRole("button", { name: "Back to check-in" }).click();
  await t.p.getByRole("button", { name: "Check in Alex Park" }).waitFor();
  await refreshVisible(t.p);
  ok(
    await t.p.getByRole("button", { name: "Check in Alex Park" }).isVisible(),
    "who was here: it opens by itself when practice ends, and Back to check-in stays on check-in",
  );
  await done(t);

  // A refresh in the middle keeps the answers, the place on the page and the focus.
  t = await page(browser, base, overFx(24), "#checkin/p-now");
  const twelve = t.p.getByRole("group", { name: "Player 12 Fixture" }).getByRole("button", { name: "Was here" });
  await twelve.click();
  await twelve.evaluate((button) => {
    button.scrollIntoView({ block: "center" });
    button.focus({ preventScroll: true });
    window.__over = { button, y: scrollY, top: button.getBoundingClientRect().top };
    window.__FIXTURES.staffRoster.find((row) => row.signup_id === "over-20").checked_in_at = new Date().toISOString();
  });
  await refreshVisible(t.p);
  await t.p.getByRole("button", { name: "24 left to answer" }).waitFor();
  ok(
    await t.p.evaluate(() => {
      const { button, y, top } = window.__over;
      return y > 0 && button === document.activeElement && button.getAttribute("aria-pressed") === "true" &&
        Math.abs(button.getBoundingClientRect().top - top) <= 1;
    }),
    "who was here: a refresh keeps unsaved answers, scroll and focus",
  );
  await done(t);

  // A player checks in with the pool code.
  const selfFx = () => {
    const fx = fixtures({
      tables: {
        practices: [
          practice("p-now", 0, {
            starts_at: at(20),
            ends_at: at(140),
            opens_at: at(-7 * 1440),
            cancel_by: at(-100),
            team_colors: ["blue", "white", "orange", "brown"],
          }),
        ],
      },
    });
    fx.tables.signups = [
      signup("s-now", "p-now", {
        status: "confirmed",
        paid_via: "stripe",
        hold_expires_at: null,
        team: "orange",
        checked_in_at: null,
      }),
    ];
    return fx;
  };
  t = await page(browser, base, selfFx(), "#practice-p-now");
  const nowCard = t.p.locator("#p-p-now");
  await nowCard.getByText("Your team · Orange").waitFor();
  const camp = nowCard.locator(".team-camp");
  await camp.waitFor();
  ok((await camp.boundingBox()).height >= 44, "teams: the team's name on a player's card is big enough to tap");
  const campWords = await camp.innerText();
  await camp.click();
  await t.p.getByRole("dialog").getByRole("heading", { name: campWords }).waitFor();
  await t.p.getByRole("dialog").getByRole("button", { name: "Close" }).click();
  await nowCard.getByText(/^The [A-Z]/).first().waitFor();
  ok(true, "player: their card shows their team colour");
  await nowCard.getByRole("button", { name: "I'm here" }).click();
  await t.p.locator("#sc_code").fill("4821");
  await t.p.getByRole("dialog").getByRole("button", { name: "Check in" })
    .click();
  await t.p.getByText("You're checked in. Have a good practice!").waitFor();
  ok(
    (await logOf(t, "self_check_in")).some((a) => a.p_practice === "p-now" && a.p_code === "4821"),
    "player: I'm here sends the pool code to self_check_in",
  );
  await done(t);

  // A new player who hasn't finished (20270106230000): the row says what is left, the tap asks the database, and once
  // they've finished on their phone the same tap checks them in.
  const unready = checkinFx(20);
  const nia = unready.staffRoster.find((r) => r.signup_id === "r-now");
  Object.assign(nia, { still_needs: ["usa_water_polo", "membership", "details"], checked_in_at: null });
  t = await page(browser, base, unready, "#checkin/p-now");
  const row = t.p.locator(".ci-row", { hasText: "Alex Park" });
  await row.getByText("Not ready to swim").waitFor();
  ok(
    /Before they get in the water: the USA Water Polo agreement, a USA Water Polo membership or trial, and their details\./
      .test(norm(await row.innerText())),
    "check-in: a new player's row says what they still need",
  );
  await t.p.getByRole("button", { name: "Check in Alex Park" }).click();
  await t.p.getByText("can't get in the water yet").first().waitFor();
  ok(await row.getByText("Not ready to swim").isVisible(), "check-in: they can't be checked in until it's done");
  await t.p.evaluate(() => {
    window.__FIXTURES.finished = true;
  });
  await t.p.getByRole("button", { name: "Check in Alex Park" }).click();
  await t.p.locator(".ci-count b").getByText("1", { exact: true }).waitFor();
  ok(!await row.getByText("Not ready to swim").count(), "check-in: ...and then the same tap checks them in");
  await done(t);
}
module.exports = { testCheckIn };
