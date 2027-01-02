// Speed and size budgets for the booking screen and Club tools.
// Called by smoke.cjs.
const fs = require("fs");
const path = require("path");
const zlib = require("node:zlib");
const { ok, page, SCREENS, SITE } = require("../harness.cjs");
const { fixtures } = require("../fixtures.cjs");
const { coachFixtures } = require("../staff-fixtures.cjs");

// Speed and size budgets. Each screen is loaded fresh three times as on a mid-range phone on a weak
// mobile connection; the middle time until it shows must stay under its budget. The site's own files it loads must stay
// under the file count and size, measured gzipped from the files on disk (the real supabase-js and config, not the
// test's stand-ins). Measured Dec 21, locally and in CI to within 50 ms: the booking screen 10 files, 113 KB, about 1.9
// s (Club tools' code loads only for coaches); Club tools 18 files, 164 KB, about 3.0 s. Both sizes include
// supabase-js 2.104.1 (48 KB; #51 raised it from 29 KB). The times use the test's stand-in for supabase-js, so a bigger library
// shows in the size budget only. Raise a budget only on purpose, and say why in the commit.
// Dec 22: app.js was split into app.js, app-state.js, practices-view.js and staff-view.js, so both
// screens load 3 more files: 13 for booking (120 KB, about 2.0 s) and 21 for Club tools (174 KB, about 3.1 s). The
// file counts went up by 3; the size and time budgets are unchanged.
// Dec 22: the test server now sends files Brotli-compressed, as Cloudflare Pages sends the live site; until then it
// sent them uncompressed, so the times counted bytes no phone downloads. Formatting the code made
// the files 19% bigger raw but 7% compressed, and the compressed times didn't change: booking about 1.22 s, Club tools
// about 1.74 s, before and after. The time budgets came down to keep the same margin: 2.4 s to 1.5 s, and 3.5 s to
// 2.1 s. The size budgets are unchanged.
// Dec 23: one more file on both, saved-schedule.js (the last practices, shown with no connection). 1.4 KB
// took Club tools just past 185 KB, so that budget is now 190.
// Dec 23: and errors.js (2 KB), which has to load by itself, first, to catch what breaks in the others (F40). With the
// "Report a problem" note, booking went just past 130 KB and Club tools to 190, so those budgets are now 133 and 193.
// Dec 24: one more file on both, problems.js (2.5 KB: errors beside their cause), which every screen
// needs. Booking went just past 133 KB, so that budget is now 135; the times didn't change.
// Also Dec 24: the "needs you" area and first-run checklist (F29, F33) took Club tools just past 193 KB, now 195.
// Also Dec 24: coach navigation as four groups (F30). Its styles are in the one stylesheet everyone loads, so booking
// went just past 135 KB, now 137, and Club tools to 197. The
// "Check your email" screen and the words shown while checkout opens took it to 138.
// Also Dec 24: grey shapes while loading, and motion (F43): one more KB each, now 139 and 199.
// And "You're in!" (F44): booking just past 139, now 140.
// Dec 25: "Same as last Tuesday?" (F46), just past both: 141 and 200.
// Dec 25: milestones and the season recap (F47), whose picture loads only when opened: 142 and 201.
// Also Dec 25: enough for a full scrimmage, and thanks to goalies. Club tools went just past 201, now 202.
// Dec 25: config.js sends browsers on from the old address. With the hidden wave below,
// that and the notice in an app installed from there took Club tools just past 202, now 203.
// Also Dec 25: the hidden wave. Its code loads only in the installed app, but its styles took booking just past 142, now 143.
// Also Dec 25: Golden Gate mode, colours and all, took both just past: 144 and 204.
// And plays: their code loads only when opened, but the plan on a card and the styles took both just past: 146 and 206.
// Sun high-contrast pool-deck mode tokens and theme helpers took Club tools just past 206, now 207.
// Dec 28: the Features panel in Setup (0.6 KB) took Club tools just past 210, now 212.
// Big tournament weeks add the Pacific-date check to the shared shell. Booking now uses 147 KB of budget.
// Primary nav strip and account jump-pills add ~0.5 KB gzipped to the shared shell. Club tools now uses 207 KB.
// Dec 28: the link and loader for Club records, and the switch for pinned team news, took booking just past 150, now 151.
// Their screens load only when opened.
// Also Dec 28: the TeamUp import (9 KB) now loads when its tab opens, which makes room in Club tools for check-in taps
// that wait for a signal. The deck timer's styles took booking just past 150, now 151.
// And the safety page's link, the financial aid note and the drop-in count (0.7 KB) took booking just past 151, now 152.
// Also Dec 28: index.html now preloads what app.js imports. Booking went from 1.52 s to 1.10 s and Club tools from 2.06 s
// to 1.61 s on one machine, so the time budgets came down from 1.5 s and 2.1 s to 1.3 s and 1.8 s.
// The forms to invite or add a player (1.6 KB) now load when tapped, which makes room for the practice plan on a card.
// Dec 29: account.js became three files and coach-setup.js three, with the same code in smaller files. That is 2 more
// files on booking and 4 on Club tools. Smaller files compress a little less well: booking 152 to 154 KB, Club tools
// 211 to 215. Their budgets go up by 2 and 4 KB.
// Also Dec 29: sign-in-view.js, booking.js and practice-card.js came out of app.js and practices-view.js: 3 more files on
// both and 3 KB, within the budgets because account.js now loads later. Each extra file adds about 25 ms here (this
// server speaks HTTP/1.1, 6 requests at a time), so split the first screen's files sparingly. Club tools no longer
// loads account-membership.js for two small helpers, which are in view-helpers.js now.
// Dec 30: Setup (16 KB, 3 files) now loads when its tab opens, so Club tools' budget comes down from 28 files and 216 KB.
// Also Dec 30: so does Reports (10 KB, 1 file), so the budget comes down from 26 files and 205 KB.
// Dec 31: what the app is for, and the sections' names and drawings, add 1 KB to code and styles both screens share, so
// Club tools goes from 200 KB to 204, and from 25 files to 26 with The Bridge's drawing, which is always counted. The
// booking screen stays within its budget.
// Also Dec 31: opening Past practice plans adds 0.2 KB to app.js (the page itself loads when opened). The booking screen was
// at 154.99 KB of 155, so its budget is now 156.
// Also Dec 31: opening Past team news adds 0.2 KB to app.js. Club tools was at 203.90 KB of 204, so its budget is now 205.
// Dec 31: Sign out in the account menu, who is signed in on pages that open without reading anything, and the Save bar in
// Setup add 0.6 KB to code and styles both screens share. They were at 156.0 KB of 156 and 205.0 of 205, so each budget
// is now 1 KB more.
// Later on Dec 31: Members and Payments (20 KB, 3 files) load when their tabs open, and what they share with check-in is
// in coach-shared.js. Club tools and check-in both show about 70 ms sooner, so Club tools' budget comes down from 26 files
// and 206 KB (issue 322).
// Practices as rows, a new player's first screen, the Team section and the bar on every page add 3 KB more to both.
// The loading screen's pool: a 1.7 KB picture, and its lines and styles. Booking 160 to 164 KB, Club tools 189 to 193 and
// one more file.
// Practices starts with its drawing (0.4 KB), as the other sections do: one more file for Booking.
// The drawing beside the guides on Practices, the links to the guides, and the section styles they share: booking just past
// 164 KB, now 165.
// Jan 1: what the practices show while signups are in TeamUp. Its code loads only while that setting is on, but the
// places that ask for it took both just past: 166 and 194.
// Jan 2: each practice has its own page, tournaments and socials are in the schedule, and its filters: Booking 167 to 170.
// Club tools opens on what needs doing (club-home.js) instead of the list of practices:
// one file and 4.6 KB more, with the schedule above, so 25 to 26 files and 195 to 203 KB.
const BUDGETS = [
  {
    name: "Booking screen",
    hash: "#practices",
    ready: "#p-p-open",
    files: 19,
    // The Wave 8 shared-shell additions take the booking screen just over 147 KiB. The screen reader names and
    // keyboard handling of Wave 4 PR 14 (0.7 KB), on top of the safety page, take it just past 152.
    // The sign-in wall (0.2 KB) takes it just past 166.
    kb: 170,
    ms: 1300,
    playerOnly: true,
  },
  {
    name: "Club tools",
    hash: "#coach",
    ready: "a[href='#coach/in-people']",
    coach: true,
    files: 26,
    // The sign-in wall takes this one just past 194 too.
    kb: 203,
    ms: 1800,
  },
];

async function testSpeed({ browser, base }) {
  // 39. Speed and size budgets for the booking screen and Club tools (see BUDGETS above).
  // Not while photographing, which shares the machine between two runs, nor in the layout checks: the Browser job does it.
  for (const screen of SCREENS || process.env.LAYOUT ? [] : BUDGETS) {
    const runs = [];
    for (let i = 0; i < 3; i++) {
      const drawings = [];
      const t = await page(
        browser,
        base,
        screen.coach ? coachFixtures() : fixtures(),
        screen.hash,
        "",
        async (p) => {
          p.on("requestfinished", (r) => {
            const { pathname } = new URL(r.url());
            if (pathname.includes("/sections/")) drawings.push(pathname);
          });
          // A mid-range phone on a weak mobile connection: Chromium's 4x slower CPU, and Lighthouse's slow 4G
          // (150 ms round trips, 1.6 Mbps down).
          const cdp = await p.context().newCDPSession(p);
          await cdp.send("Emulation.setCPUThrottlingRate", { rate: 4 });
          await cdp.send("Network.enable");
          await cdp.send("Network.emulateNetworkConditions", {
            offline: false,
            latency: 150,
            downloadThroughput: 1.6e6 / 8,
            uploadThroughput: 750e3 / 8,
          });
          await p.addInitScript((sel) => {
            new MutationObserver((_, o) => {
              if (document.querySelector(sel)) {
                window.__shownAt = performance.now();
                o.disconnect();
              }
            })
              .observe(document, { childList: true, subtree: true });
          }, screen.ready);
        },
      );
      await t.p.locator(screen.ready).first().waitFor();
      // The avatars (avatar.js) also load after the page shows, on every screen with people on it. They are left out below,
      // or they would count only when the drawing is slower than they are.
      // The drawing at the top of the page is asked for just after the page shows. Always count it, not only when it's quick.
      // Counted here and not in the page: Chromium sometimes leaves it out of the page's own list of what it loaded.
      const drawn = await t.p.locator(".section-top").count();
      for (let tries = 0; drawn && !drawings.length && tries < 200; tries++) await t.p.waitForTimeout(50);
      const files = await t.p.evaluate(
        () => [
          location.pathname,
          ...performance.getEntriesByType("resource").map((r) => new URL(r.name))
            .filter((u) => u.origin === location.origin).map((u) => u.pathname),
        ],
      );
      const own = [
        ...new Set([...files, ...drawings].map((f) => (f === "/" ? "/index.html" : f))),
      ].filter((f) => f !== "/avatar.js" && fs.existsSync(path.join(SITE, f)));
      runs.push({
        ms: await t.p.evaluate(() => window.__shownAt),
        files: own,
        kb: own.reduce((a, f) => a + zlib.gzipSync(fs.readFileSync(path.join(SITE, f))).length, 0) /
          1024,
      });
      await t.ctx.close();
    }
    const ms = runs.map((r) => r.ms).sort((a, b) => a - b)[1],
      { files, kb } = runs[0];
    console.log(
      `BUDGET  ${screen.name}: ${files.length} files, ${kb.toFixed(0)} KB gzipped, shown in ${ms.toFixed(0)} ms (${
        runs.map((r) => r.ms.toFixed(0)).join(", ")
      }): ${files.join(" ")}`,
    );
    if (screen.playerOnly) {
      const staff = files.filter((f) => /^\/(coach-|practice-scheduling)/.test(f));
      ok(
        !staff.length,
        `${screen.name} loads none of the Club tools' code` +
          (staff.length ? `: ${staff.join(" ")}` : ""),
      );
    }
    ok(
      files.length <= screen.files,
      `${screen.name} loads at most ${screen.files} of the site's files (${files.length})`,
    );
    ok(
      kb <= screen.kb,
      `${screen.name} loads at most ${screen.kb} KB gzipped (${kb.toFixed(0)})`,
    );
    ok(
      ms <= screen.ms,
      `${screen.name} shows within ${screen.ms / 1000} s on a slow phone and connection (${ms.toFixed(0)} ms)`,
    );
  }
}
module.exports = { testSpeed };
