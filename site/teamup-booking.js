// @ts-check
// Signing up and canceling here with TeamUp behind it (20270107350000_teamup_behind.sql). A spot counts once TeamUp has
// said yes. Otherwise they're told why, with a button that opens that practice in TeamUp.
import { ask, refuseIfPaused } from "./app-state.js?v=__BUILD__";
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
  unsure: ["TeamUp didn't answer", "It may or may not have gone through. Check TeamUp before you try again."],
  not_ready: ["Use TeamUp for this one", "We can't reach it from here right now. Nothing has changed."],
};
async function sendThere({ go, why }) {
  const [title, text] = WHY[why] || WHY.not_ready;
  if (await ask(title, text, "Open TeamUp", false, "Not now")) window.open(go, "_blank", "noopener");
}

/** @param {string} practice @param {"field" | "goalie"} role */
export const book = (practice, role) =>
  act(
    async () => {
      refuseIfPaused();
      const r = await fn("teamup-signup", { practice_id: practice, role });
      if (r.signup_id) youreIn(r.signup_id);
      return r;
    },
    (r) => {
      if (r.go) return void sendThere(r);
      return r.signup_id ? "You're in." : "You're in. Your spot shows here in a few minutes.";
    },
    { doing: "Saving your spot in TeamUp…" },
  );

/** @param {string} signup */
export async function giveBack(signup) {
  const seen = await fn("teamup-signup", { signup_id: signup, look: true }).catch(() => null);
  if (seen?.go) return sendThere(seen);
  const sure = await ask(
    "Cancel your spot?",
    !seen
      ? "We couldn't check if it's a late cancel. TeamUp's rules still apply."
      : seen.late
      ? "It's past the deadline, so TeamUp counts this as a late cancel."
      : "This isn't a late cancel, and it opens your spot for someone else.",
    "Cancel spot",
    true,
  );
  if (!sure) return;
  act(
    () => fn("teamup-signup", { signup_id: signup }),
    (r) => r.go ? void sendThere(r) : "Spot canceled.",
    { doing: "Canceling in TeamUp…" },
  );
}
