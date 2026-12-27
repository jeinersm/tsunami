import { assertEquals } from "jsr:@std/assert@1";
import { player } from "./harness.ts";
import { CRON_TOKEN, liveFunctions } from "./live_functions.ts";

Deno.test("send-email delivers the outbox through Resend without SMTP credentials", {
  sanitizeResources: false,
  sanitizeOps: false,
}, async () => {
  const live = await liveFunctions("tsunami_fn_resend", {
    RESEND_API_KEY: "test-resend-key",
    EMAIL_FROM: "club@example.test",
    SMTP_USER: "",
    SMTP_PASSWORD: "",
    SEND_EMAIL_TOKEN: CRON_TOKEN,
  });
  try {
    const id = await player(live.sql, "Reader");
    await live.sql`select public.queue_email(${id}, 'promoted', 'A spot opened', 'Claim it within 2 hours.')`;
    const headers = { "x-cron-token": CRON_TOKEN };
    const result = await live.call("send-email", {}, { headers });
    assertEquals([result.status, result.body.sent], [200, 1]);
    assertEquals(live.outside.map(({ url, headers }) => [url, headers.get("Authorization")]), [
      ["https://api.resend.com/emails", "Bearer test-resend-key"],
    ]);
    assertEquals((await live.call("send-email", {}, { headers })).body.emails, 0);
    assertEquals(live.outside.length, 1);
  } finally {
    await live.sql.end();
  }
});
