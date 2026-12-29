// POST /functions/v1/pause-membership   body: {user_id}   (admins, or a member for themselves)
// After a pause is saved, ended or removed (coach_save_pause / coach_end_pause for an admin, pause_my_membership /
// remove_my_pause for the member, which the site calls first), this moves the member's next Stripe charge by the days their pauses add up to.
// Safe to call again: it only moves what is still to move.
import {
  callerFromRequest,
  fail,
  json,
  preflight,
  rpc,
  stripe,
  stripeNotReady,
  TWO_STEP_NEEDED,
  withCors,
} from "../_shared/lib.ts";
import { syncPauseShift } from "../_shared/pause.ts";

async function handle(req: Request): Promise<Response> {
  const early = preflight(req);
  if (early) return early;
  const notReady = stripeNotReady();
  if (notReady) return notReady;
  const caller = await callerFromRequest(req);
  if (!caller) return fail("Sign in first.", 401);
  const body = await req.json().catch(() => ({})) as { user_id?: string };
  const own = body.user_id === caller.user.id;
  // The two-step sign-in is only in the caller's token, so check it here (017_security.sql).
  if (!own && !caller.isAdmin) return fail(caller.needsTwoStep ? TWO_STEP_NEEDED : "Admins only.", 403);
  if (!body.user_id) return fail("Send user_id.");
  try {
    return json(await syncPauseShift({ stripe, rpc }, body.user_id));
  } catch (e) {
    console.error("pause-membership failed", e);
    return fail(
      own
        ? "Your pause is saved, but your next payment date did not move. Tap Update billing to try again."
        : "The pause is saved, but Stripe's renewal date did not move. Open the member and tap Update billing.",
      502,
    );
  }
}

Deno.serve(async (req) => withCors(req, await handle(req)));
