// POST /functions/v1/send-push   (pg_cron through public.request_push_send, with x-cron-token; or an admin)
// Sends the phone alerts waiting in push_outbox (033_push_alerts.sql; see _shared/push.ts). Web Push needs the VAPID
// keys: secrets VAPID_PUBLIC_KEY and VAPID_PRIVATE_KEY (make them with `npx web-push generate-vapid-keys`; the public
// one also goes in site/config.js as vapidPublicKey) and VAPID_SUBJECT (mailto: or https: address for the club).
// The cron token is the money check's (secret MONEY_CHECK_TOKEN, Vault money_check_token).
import webpush from "npm:web-push@3.6.7";
import { callerFromRequest, fail, json, preflight, rpc, TWO_STEP_NEEDED } from "../_shared/lib.ts";
import { type PushSub, sendPushBatch, type SendResult } from "../_shared/push.ts";

const TOKEN = Deno.env.get("MONEY_CHECK_TOKEN") ?? "";
const VAPID = {
  subject: Deno.env.get("VAPID_SUBJECT") ?? "",
  publicKey: Deno.env.get("VAPID_PUBLIC_KEY") ?? "",
  privateKey: Deno.env.get("VAPID_PRIVATE_KEY") ?? "",
};

function sameToken(given: string): boolean {
  if (!TOKEN || given.length !== TOKEN.length) return false;
  let diff = 0;
  for (let i = 0; i < TOKEN.length; i++) diff |= TOKEN.charCodeAt(i) ^ given.charCodeAt(i);
  return diff === 0;
}

// Encrypts and signs with web-push, then posts with fetch. The push service keeps an alert up to 6 hours.
async function send(sub: PushSub, payload: string): Promise<SendResult> {
  const d = webpush.generateRequestDetails(
    { endpoint: sub.endpoint, keys: { p256dh: sub.p256dh, auth: sub.auth } },
    payload,
    { vapidDetails: VAPID, TTL: 6 * 3600, urgency: "high" },
  );
  const headers = Object.fromEntries(Object.entries(d.headers).map(([k, v]) => [k, String(v)]));
  const res = await fetch(d.endpoint, {
    method: d.method,
    headers,
    body: new Uint8Array(d.body as Uint8Array) as BodyInit,
    signal: AbortSignal.timeout(10_000),
  });
  await res.body?.cancel();
  if (res.ok) return { ok: true };
  return { ok: false, gone: res.status === 404 || res.status === 410, error: `${res.status} ${res.statusText}`.trim() };
}

Deno.serve(async (req) => {
  const early = preflight(req);
  if (early) return early;
  if (!sameToken(req.headers.get("x-cron-token") ?? "")) {
    const caller = await callerFromRequest(req);
    if (!caller) return fail("Sign in first.", 401);
    if (!caller.isAdmin) return fail(caller.needsTwoStep ? TWO_STEP_NEEDED : "Admins only.", 403);
  }
  if (!VAPID.subject || !VAPID.publicKey || !VAPID.privateKey) {
    return fail("Phone alerts are not set up: set VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY and VAPID_SUBJECT.", 503);
  }
  try {
    return json(await sendPushBatch({ rpc, send }, 50));
  } catch (e) {
    console.error("send-push failed", e);
    return fail("Could not send the alerts. They will be tried again.", 502);
  }
});
