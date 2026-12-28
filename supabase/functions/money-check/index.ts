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
  sameToken,
  stripe,
  stripeNotReady,
  TWO_STEP_NEEDED,
  withCors,
} from "../_shared/lib.ts";
import { moneyCheck } from "../_shared/money_check.ts";

const TOKEN = Deno.env.get("MONEY_CHECK_TOKEN") ?? "";

// Payout dates are compared as Stripe's reported arrival dates, independently of app charges.
function utcDay(value: unknown): number {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return NaN;
  const stamp = Date.parse(value + "T00:00:00Z");
  return Number.isFinite(stamp) && new Date(stamp).toISOString().slice(0, 10) === value ? stamp : NaN;
}

async function syncPayoutDays(from: unknown, to: unknown): Promise<Response> {
  const start = utcDay(from), end = utcDay(to);
  if (!Number.isFinite(start) || !Number.isFinite(end) || end < start || end - start > 370 * 86_400_000) {
    return fail("Choose a payout range of up to 371 days.");
  }
  const days: Record<string, number> = {};
  try {
    for await (
      const payout of stripe.payouts.list({
        arrival_date: { gte: start / 1000, lt: end / 1000 + 86_400 },
        status: "paid",
        limit: 100,
      })
    ) {
      if (payout.type !== "bank_account" || payout.currency !== "usd") continue;
      const day = new Date(payout.arrival_date * 1000).toISOString().slice(0, 10);
      days[day] = (days[day] || 0) + payout.amount;
    }
    await rpc("record_treasurer_payout_days", {
      p_start: from as string,
      p_end: to as string,
      p_live: /^(sk|rk)_live_/.test(Deno.env.get("STRIPE_SECRET_KEY") ?? ""),
      p_days: days,
    });
    return json({ ok: true });
  } catch (e) {
    console.error("payout sync failed", e instanceof Error ? e.name : "Error");
    return fail("Could not sync Stripe bank payouts. Try again in a few minutes.", 502);
  }
}

async function handle(req: Request): Promise<Response> {
  const early = preflight(req);
  if (early) return early;
  const notReady = stripeNotReady();
  if (notReady) return notReady;
  let ranBy: string | null = null;
  if (!sameToken(TOKEN, req.headers.get("x-cron-token") || req.headers.get("x-money-check-token") || "")) {
    const caller = await callerFromRequest(req);
    if (!caller) return fail("Sign in first.", 401);
    // Coaches need two-step sign-in (017_security.sql); the nightly job uses its token instead.
    if (!caller.isAdmin) return fail(caller.needsTwoStep ? TWO_STEP_NEEDED : "Admins only.", 403);
    ranBy = caller.user.id;
  }
  const body = await req.json().catch(() => ({})) as { days?: number; payout_from?: string; payout_to?: string };
  if (body?.payout_from !== undefined || body?.payout_to !== undefined) {
    if (!ranBy) return fail("Admins only.", 403);
    return await syncPayoutDays(body.payout_from, body.payout_to);
  }
  const days = Number.isInteger(body.days) ? Math.min(Math.max(body.days!, 1), 90) : 3;
  try {
    return json(await moneyCheck({ stripe, rpc }, days, ranBy));
  } catch (e) {
    console.error("money-check failed", e);
    return fail("The money check could not finish. Try again in a few minutes.", 502);
  }
}

Deno.serve(async (req) => withCors(req, await handle(req)));
