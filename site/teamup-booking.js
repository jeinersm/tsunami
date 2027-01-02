// @ts-check
// Signing up and canceling here with TeamUp behind it (20270107350000_teamup_behind.sql). A spot counts once TeamUp has
// said yes. Otherwise they're told why, with a button that opens that practice in TeamUp.
import { ask, clearRefCache, refuseIfPaused } from "./app-state.js?v=__BUILD__";
import { youreIn } from "./booking.js?v=__BUILD__";
import { fn } from "./supabase-client.js?v=__BUILD__";
import { getAppCtx } from "./view-helpers.js?v=__BUILD__";

const act = (...a) => getAppCtx().act(...a);

const WHY = {
  full: ["This one is full", "You can join the waitlist in TeamUp."],
  pay: [
    "Pay for this one in TeamUp",
    "You don't have a membership or pack there that covers it, so sign up on its page.",
  ],
  unknown: [
    "Sign up in TeamUp for this one",
    "We couldn't find your TeamUp account. The board can connect it for you.",
  ],
  refused: ["TeamUp didn't accept that", "Nothing has changed. Try it on TeamUp's page."],
  unsure: [
    "TeamUp didn't answer",
    "It may or may not have gone through. This page catches up in a few minutes, or check TeamUp.",
  ],
  busy: ["TeamUp is busy", "Nothing has changed. Try again in a minute, or use TeamUp's page."],
  moved: ["TeamUp has a different time", "Check the time on its page before you sign up. Nothing has changed."],
  not_here: [
    "TeamUp has your spot",
    "It isn't showing here yet. If this practice was canceled, cancel it in TeamUp too.",
  ],
  still_there: ["TeamUp didn't cancel it", "You still have your spot. Try canceling on TeamUp's page."],
  not_ready: ["Use TeamUp for this one", "We can't do it from here right now. Nothing has changed."],
};
async function sendThere({ go, why }) {
  const [title, text] = WHY[why] || WHY.not_ready;
  if (await ask(title, text, "Open TeamUp", false, "Not now")) window.open(go, "_blank", "noopener");
}

/** @param {string} practice @param {"field" | "goalie"} role @param {boolean} [show] */
export const book = (practice, role, show) =>
  act(
    async () => {
      refuseIfPaused();
      const r = await fn("teamup-signup", { practice_id: practice, role });
      clearRefCache(); // TeamUp's counts, kept for a minute, are old now
      if (r.signup_id) youreIn(r.signup_id, show);
      return r;
    },
    (r) => r.go ? void sendThere(r) : "You're in.",
    { doing: "Saving your spot in TeamUp…" },
  );

/** @param {string} signup @param {boolean} [became] it turned late while they were deciding */
export async function giveBack(signup, became = false) {
  let seen = /** @type {any} */ (became ? { late: true } : null);
  // What stops it, such as a practice that has started, shows like any other problem.
  if (!seen) {
    await act(async () => seen = await fn("teamup-signup", { signup_id: signup, look: true }), null, {
      doing: "Checking with TeamUp…",
    });
  }
  if (!seen) return;
  if (seen.go) return sendThere(seen);
  const sure = await ask(
    became ? "It's a late cancel now" : "Cancel your spot?",
    seen.late
      ? "It's past the deadline, so TeamUp counts this as a late cancel."
      : "This isn't a late cancel, and it opens your spot for someone else.",
    "Cancel spot",
    true,
  );
  if (!sure) return;
  let again = false;
  await act(
    async () => {
      const r = await fn("teamup-signup", { signup_id: signup, late: seen.late });
      clearRefCache();
      return r;
    },
    (r) => {
      if (r.go) return void sendThere(r);
      if (r.stopped) return void (again = true);
      return r.still ? "Canceled. You still have another spot at this practice." : "Spot canceled.";
    },
    { doing: "Canceling in TeamUp…" },
  );
  if (again) return giveBack(signup, true);
}
