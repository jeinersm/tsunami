// POST /functions/v1/refund-payment   body: {payment_id, amount_cents, request_id}   (admins only)
// Refunds some or all of a payment from Coach tools, Payments. coach_refund_reserve checks the amount against what is
// left. body: {pack_purchase_id} refunds a bootcamp pack pro-rata instead (031): the database works out the amount.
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
import { actorHash, createLogger, requestIdFrom } from "../_shared/log.ts";
import { packRefund, PackRefundOpen } from "../_shared/pack.ts";
import { coachRefund, CoachRefundConflict } from "../_shared/refund_core.ts";

async function handle(req: Request): Promise<Response> {
  const early = preflight(req);
  if (early) return early;
  const started = Date.now();
  const notReady = stripeNotReady();
  if (notReady) return notReady;
  const caller = await callerFromRequest(req);
  if (!caller) return fail("Sign in first.", 401);
  // A coach, signed in with two-step verification in this session (see _shared/claims.ts).
  if (!caller.isAdmin) return fail(caller.needsTwoStep ? TWO_STEP_NEEDED : "Admins only.", 403);
  const user = caller.user;
  const log = createLogger("refund-payment", {
    request_id: requestIdFrom(req),
    actor_hash: await actorHash(user.id),
  });
  const body = await req.json().catch(() => ({})) as {
    payment_id?: string;
    amount_cents?: number;
    request_id?: string;
    pack_purchase_id?: string;
  };
  if (body.pack_purchase_id !== undefined) {
    if (!/^[0-9a-f-]{36}$/i.test(body.pack_purchase_id)) return fail("Send pack_purchase_id.");
    try {
      const res = await packRefund({ stripe, rpc }, { purchaseId: body.pack_purchase_id, actor: user.id });
      log.info("pack_refund", { duration_ms: Date.now() - started, outcome: "ok" });
      return json({ ok: true, ...res });
    } catch (e) {
      const msg = (e as Error).message ?? "";
      // The plan's reasons (already refunded, nothing unused) are for the admin. Anything after it is retried.
      if (msg.startsWith("pack_refund_plan: ")) return fail(msg.slice("pack_refund_plan: ".length), 400);
      if (e instanceof PackRefundOpen) return fail(msg, 409);
      log.error("pack_refund_failed", { duration_ms: Date.now() - started, outcome: "error", error: e });
      const stripeMsg = (e as { type?: string }).type?.startsWith("Stripe") ? ` Stripe said: ${msg}` : "";
      return fail(`The refund did not go through.${stripeMsg} Try again; it will not refund twice.`, 502);
    }
  }
  if (!body.payment_id || !Number.isInteger(body.amount_cents) || !/^[A-Za-z0-9-]{8,64}$/.test(body.request_id ?? "")) {
    return fail("Send payment_id, amount_cents and request_id.");
  }
  try {
    const r = await coachRefund({ stripe, rpc }, {
      paymentId: body.payment_id,
      amount: body.amount_cents!,
      requestId: body.request_id!,
      actor: user.id,
    });
    log.info("coach_refund", { duration_ms: Date.now() - started, outcome: "ok" });
    return json({ ok: true, ...r }, r.pending ? 202 : 200);
  } catch (e) {
    const msg = (e as Error).message ?? "";
    if (e instanceof CoachRefundConflict) return fail(msg, 409);
    if (msg.startsWith("coach_refund_reserve: ")) return fail(msg.slice("coach_refund_reserve: ".length), 400);
    log.error("coach_refund_failed", { duration_ms: Date.now() - started, outcome: "error", error: e });
    const stripeMsg = (e as { type?: string }).type?.startsWith("Stripe") ? ` Stripe said: ${msg}` : "";
    const status = (e as { statusCode?: number }).statusCode;
    const retrySameRequest = !status || status >= 500 || status === 409 || status === 429;
    return fail(`The refund did not go through.${stripeMsg}`, 502, { retry_same_request: retrySameRequest });
  }
}

Deno.serve(async (req) => withCors(req, await handle(req)));
