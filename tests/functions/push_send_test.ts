// Sending phone alerts (supabase/functions/_shared/push.ts, 033_push_alerts.sql), against a real local Postgres with
// all migrations. The push service is faked. Run: deno task test:functions
import { assertEquals } from "jsr:@std/assert@1";
import { type PushSub, sendPushBatch } from "../../supabase/functions/_shared/push.ts";
import { freshDatabase, player, rpcFor, type Sql } from "./harness.ts";

const sql: Sql = await freshDatabase("tsunami_fn_push");
const rpc = rpcFor(sql);
const opts = { sanitizeResources: false, sanitizeOps: false };

Deno.test(
  "each alert goes to every device; a device the push service says is gone is forgotten; nothing is sent twice",
  opts,
  async () => {
    const pia = await player(sql, "Pia");
    for (const [e, k] of [["https://push.example.test/phone", "k1"], ["https://push.example.test/old-laptop", "k2"]]) {
      await sql`insert into public.push_subscriptions (user_id, endpoint, p256dh, auth) values (${pia}, ${e}, ${k}, 'a')`;
    }
    await sql`select public.queue_email(${pia}, 'promoted', 'A spot opened: Tuesday', 'Claim it within 2 hours.')`;
    const sent: { endpoint: string; payload: Record<string, string> }[] = [];
    const send = async (sub: PushSub, payload: string) => {
      if (sub.endpoint.endsWith("old-laptop")) return { ok: false, gone: true, error: "410 Gone" };
      sent.push({ endpoint: sub.endpoint, payload: JSON.parse(payload) });
      return { ok: true };
    };
    const r = await sendPushBatch({ rpc, send }, 50);
    assertEquals([r.alerts, r.sent, r.gone], [1, 1, 1]);
    assertEquals(sent, [{
      endpoint: "https://push.example.test/phone",
      payload: { title: "A spot opened: Tuesday", body: "Claim it within 2 hours.", url: "/#practices" },
    }]);
    assertEquals(
      (await sql`select endpoint from public.push_subscriptions where user_id = ${pia}`).map((x) => x.endpoint),
      ["https://push.example.test/phone"],
    );
    assertEquals((await sendPushBatch({ rpc, send }, 50)).alerts, 0);
    assertEquals(sent.length, 1);
  },
);

Deno.test("a push service that fails leaves the alert to try again later", opts, async () => {
  const ned = await player(sql, "Ned");
  await sql`insert into public.push_subscriptions (user_id, endpoint, p256dh, auth) values (${ned}, 'https://push.example.test/ned', 'k', 'a')`;
  await sql`select public.queue_email(${ned}, 'owed', 'You owe for Tuesday', 'A coach added you.')`;
  const r = await sendPushBatch({
    rpc,
    send: async () => ({ ok: false, gone: false, error: "503 Service Unavailable" }),
  }, 50);
  assertEquals([r.alerts, r.sent, r.failed], [1, 0, 1]);
  const [row] =
    await sql`select sent_at, attempts, last_error, taken_at from public.push_outbox where user_id = ${ned}`;
  assertEquals([row.sent_at, row.attempts, row.last_error, row.taken_at], [null, 1, "503 Service Unavailable", null]);
});

Deno.test({
  name: "close database",
  ...opts,
  fn: async () => {
    await sql.end();
  },
});
