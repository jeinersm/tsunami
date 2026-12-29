// POST /functions/v1/send-refunds   (pg_cron through public.request_refund_send, with x-cron-token; or an admin)
// Sends the refunds that cancellations still owe (refunds_due in 20261219011538_refunds_owed.sql; see
// _shared/refund_core.ts), then the ones tournaments owe (_shared/tournament.ts). The cron token is the money check's (secret MONEY_CHECK_TOKEN, Vault money_check_token).
import {
  callerFromRequest,
  fail,
  json,
  preflight,
  rpc,
  sameToken,
  stripe,
  stripeNotReady,
  TWO_STEP_NEEDED,
  withCors,
} from "../_shared/lib.ts";
import { refundSignup, sendRefunds } from "../_shared/refunds.ts";
import { settleTournaments } from "../_shared/tournament.ts";

const TOKEN = Deno.env.get("SEND_REFUNDS_TOKEN") ?? Deno.env.get("MONEY_CHECK_TOKEN") ?? "";

async function handle(req: Request): Promise<Response> {
  const early = preflight(req);
  if (early) return early;
  if (!sameToken(TOKEN, req.headers.get("x-cron-token") ?? "")) {
    const caller = await callerFromRequest(req);
    if (!caller) return fail("Sign in first.", 401);
    if (!caller.isAdmin) return fail(caller.needsTwoStep ? TWO_STEP_NEEDED : "Admins only.", 403);
  }
  const notReady = stripeNotReady();
  if (notReady) return notReady;
  const body = await req.json().catch(() => ({})) as { signup_ids?: unknown };
  try {
    if (Array.isArray(body.signup_ids)) {
      const ids = body.signup_ids.filter((id): id is string => typeof id === "string" && id.length > 0).slice(0, 50);
      const out: { done: number; failed: number; pending?: number; needs_review?: number } = { done: 0, failed: 0 };
      for (const id of ids) {
        const outcome = await refundSignup(id);
        if (outcome.pending) out.pending = (out.pending ?? 0) + 1;
        else if (outcome.needsReview) out.needs_review = (out.needs_review ?? 0) + 1;
        else if (outcome.ok) out.done++;
        else out.failed++;
      }
      return json(out);
    }
    const sent = await sendRefunds(50);
    return json({ ...sent, tournaments: await settleTournaments({ rpc, stripe }, 50) });
  } catch (e) {
    console.error("send-refunds failed", e);
    return fail("Could not send the refunds. They will be tried again within the hour.", 502);
  }
}

Deno.serve(async (req) => withCors(req, await handle(req)));
