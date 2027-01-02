// @ts-check
// Signing up and canceling here with TeamUp behind it (20270107390000_teamup_behind.sql). A spot counts once TeamUp has
// said yes. Otherwise they're told why, with a button that opens that practice in TeamUp.
import { ask, clearRefCache, label, refuseIfPaused } from "./app-state.js?v=__BUILD__";
import { youreIn } from "./booking.js?v=__BUILD__";
import { unclear } from "./teamup-signups.js?v=__BUILD__";
import { fn } from "./supabase-client.js?v=__BUILD__";
import { dt, getAppCtx } from "./view-helpers.js?v=__BUILD__";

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
  closed: [
    "TeamUp isn't taking your signup for this one",
    "Signups there may not be open yet, or are closed. Its page says why.",
  ],
  tried: [
    "We couldn't find the one that covers it",
    "You have several memberships or packs in TeamUp. Pick the right one on its page.",
  ],
  other_role: [
    "You already have a spot in TeamUp",
    "It's for the other position at this practice. To switch, cancel it there first.",
  ],
  other_account: [
    "You may already have a spot in TeamUp",
    "A TeamUp account that could be yours has one at this practice. The board can connect it, or check TeamUp.",
  ],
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

/** Asks TeamUp. With no clear answer, or none at all, the page says so until it catches up: it may have gone through.
 * @param {string} practice @param {"in" | "out"} what @param {any} body */
async function change(practice, what, body) {
  let lost = true, waiting = false;
  try {
    const r = await fn("teamup-signup", body);
    lost = r.why === "unsure";
    return r;
  } catch (e) {
    // A reason from our server means it wasn't asked for, unless the server says it can't tell.
    lost = !!e.lost || !e.extra?.error || !!e.extra.unsure;
    // Still not known what came of the try before this one, so what the page says stays.
    waiting = /^We're still (waiting|checking)/.test(e.extra?.error || "");
    throw e;
  } finally {
    clearRefCache(); // TeamUp's counts, kept for a minute, are old now
    if (!waiting) unclear(practice, lost ? what : null);
  }
}

/** @param {string} practice @param {"field" | "goalie"} role @param {boolean} [show]
 * @param {() => Promise<void>} [first] what has to be saved before */
export const book = (practice, role, show, first) =>
  act(
    async () => {
      refuseIfPaused();
      await first?.();
      const r = await change(practice, "in", { practice_id: practice, role });
      if (r.signup_id) youreIn(r.signup_id, show);
      return r;
    },
    (r) => r.go ? void sendThere(r) : "You're in.",
    { doing: "Saving your spot in TeamUp…" },
  );

// What happens to what it cost is up to TeamUp, which doesn't say beforehand.
const MONEY =
  " TeamUp's rules decide if your membership or pack gets this practice back. If you paid for it by itself, " +
  "contact the board about a refund.";
let asking = false; // one dialog at a time, however often it's tapped

/** @param {string} signup @param {any} p the practice, which it names: they may have moved on by the time it asks */
export async function giveBack(signup, p) {
  if (asking) return;
  asking = true;
  try {
    for (let became = false; await cancelOnce(signup, p, became); became = true);
  } finally {
    asking = false;
  }
}
/** True when it turned late while they were deciding, so they're asked again. @param {boolean} became */
async function cancelOnce(signup, p, became) {
  let seen = /** @type {any} */ (became ? { late: true } : null);
  // What stops it, such as a practice that has started, shows like any other problem.
  if (!seen) {
    await act(async () => seen = await fn("teamup-signup", { signup_id: signup, look: true }), null, {
      doing: "Checking with TeamUp…",
      look: true,
    });
  }
  if (!seen) return;
  if (seen.go) return void await sendThere(seen);
  const sure = await ask(
    became ? "It's a late cancel now" : "Cancel your spot?",
    label(p) + ", " + dt(p.start) + ". " +
      (seen.late
        ? "It's past the deadline, so TeamUp counts this as a late cancel."
        : "This isn't a late cancel, and it opens your spot for someone else.") +
      MONEY,
    "Cancel spot",
    true,
  );
  if (!sure) return;
  let again = false;
  await act(
    () => change(p.id, "out", { signup_id: signup, late: seen.late }),
    (r) => {
      if (r.go) return void sendThere(r);
      if (r.stopped) return void (again = true);
      if (r.unsaved) return "Canceled in TeamUp. This page catches up in a few minutes.";
      return r.still ? "Canceled. You still have another spot at this practice." : "Spot canceled.";
    },
    { doing: "Canceling in TeamUp…" },
  );
  return again;
}
