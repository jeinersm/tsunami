// Sending phone alerts (033_push_alerts.sql). The database hands over the alerts waiting and the devices each goes to;
// this sends them and reports back, so a device the push service says is gone (404 or 410) is forgotten.
import type { Rpc } from "./types.ts";

export type PushSub = { endpoint: string; p256dh: string; auth: string };
export type SendResult = { ok: boolean; gone?: boolean; error?: string };
export interface PushDeps {
  rpc: Rpc;
  send: (sub: PushSub, payload: string) => Promise<SendResult>;
}
type Alert = { id: number; title: string; body: string; url: string; subscriptions: PushSub[] };

export async function sendPushBatch(deps: PushDeps, limit = 50) {
  const alerts = await deps.rpc<Alert[]>("push_batch", { p_limit: limit });
  let sent = 0, failed = 0, gone = 0;
  for (const a of alerts) {
    const payload = JSON.stringify({ title: a.title, body: a.body, url: a.url });
    const results = await Promise.all(a.subscriptions.map(async (s) => {
      try {
        return { s, r: await deps.send(s, payload) };
      } catch (e) {
        return { s, r: { ok: false, error: e instanceof Error ? e.message : String(e) } as SendResult };
      }
    }));
    const goneHere = results.filter((x) => x.r.gone).map((x) => x.s.endpoint);
    const ok = results.some((x) => x.r.ok);
    const error = ok ? null : results.map((x) => x.r.error).filter(Boolean).join("; ") || "Not sent.";
    await deps.rpc("push_done", { p_id: a.id, p_ok: ok, p_error: error, p_gone_endpoints: goneHere });
    gone += goneHere.length;
    if (ok) sent++;
    else failed++;
  }
  return { alerts: alerts.length, sent, failed, gone };
}
