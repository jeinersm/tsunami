// POST /functions/v1/money-check   body: {days?}   (a coach, or the nightly job with its token)
// Compares recent Stripe charges with the payments the app recorded; see _shared/money_check.ts. The nightly job
// (public.request_money_check, scheduled by 014_money_check.sql) sends x-money-check-token, which must match the
// MONEY_CHECK_TOKEN secret. Coaches call it from Coach tools > Reports with their normal sign-in.
import {
  callerFromRequest,
  fail,
  json,
  preflight,
  rpc,
  stripe,
  stripeNotReady,
  TWO_STEP_NEEDED,
} from "../_shared/lib.ts";
import { moneyCheck } from "../_shared/money_check.ts";

const TOKEN = Deno.env.get("MONEY_CHECK_TOKEN") ?? "";

function sameToken(given: string): boolean {
  if (!TOKEN || given.length !== TOKEN.length) return false;
  let diff = 0;
  for (let i = 0; i < given.length; i++) diff |= given.charCodeAt(i) ^ TOKEN.charCodeAt(i);
  return diff === 0;
}

Deno.serve(async (req) => {
  const early = preflight(req);
  if (early) return early;
  const notReady = stripeNotReady();
  if (notReady) return notReady;
  let ranBy: string | null = null;
  if (!sameToken(req.headers.get("x-money-check-token") ?? "")) {
    const caller = await callerFromRequest(req);
    if (!caller) return fail("Sign in first.", 401);
    // Coaches need two-step sign-in (017_security.sql); the nightly job uses its token instead.
    if (!caller.isAdmin) return fail(caller.needsTwoStep ? TWO_STEP_NEEDED : "Admins only.", 403);
    ranBy = caller.user.id;
  }
  const body = await req.json().catch(() => ({})) as { days?: number };
  const days = Number.isInteger(body.days) ? Math.min(Math.max(body.days!, 1), 90) : 3;
  try {
    return json(await moneyCheck({ stripe, rpc }, days, ranBy));
  } catch (e) {
    console.error("money-check failed", e);
    return fail("The money check could not finish. Try again in a few minutes.", 502);
  }
});
