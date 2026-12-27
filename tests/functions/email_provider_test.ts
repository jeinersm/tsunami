// Pure unit tests for the Resend HTTPS transactional email adapter in _shared/email.ts (no database required).
import { assertEquals } from "jsr:@std/assert@1";
import { createResendSender, resendFailure, resolveResendFrom } from "../../supabase/functions/_shared/email.ts";

const sample = {
  id: 1,
  to_email: "player@example.com",
  subject: "A spot opened",
  body: "Claim it within 2 hours.",
};

Deno.test("createResendSender posts expected JSON payload and returns ok on 200", async () => {
  let seenUrl = "";
  let seenAuth = "";
  let seenBody: Record<string, unknown> = {};
  const fetchFn: typeof fetch = async (input, init) => {
    seenUrl = String(input);
    const headers = new Headers(init?.headers);
    seenAuth = headers.get("Authorization") ?? "";
    seenBody = JSON.parse(String(init?.body ?? "{}"));
    return new Response(JSON.stringify({ id: "re_123" }), { status: 200 });
  };
  const send = createResendSender({
    apiKey: "re_test_key",
    from: "SF Tsunami <alerts@tsunamipolo.org>",
    replyTo: "coaches@tsunamipolo.org",
    fetchFn,
  });
  assertEquals(await send(sample), { ok: true });
  assertEquals(seenUrl, "https://api.resend.com/emails");
  assertEquals(seenAuth, "Bearer re_test_key");
  assertEquals(seenBody, {
    from: "SF Tsunami <alerts@tsunamipolo.org>",
    to: ["player@example.com"],
    subject: "A spot opened",
    text: "Claim it within 2 hours.",
    reply_to: "coaches@tsunamipolo.org",
  });
});

Deno.test("resendFailure marks 422 as permanent and 401/429/500 as retryable", () => {
  assertEquals(resendFailure(422, JSON.stringify({ name: "validation_error", message: "Invalid `to` field" })), {
    ok: false,
    permanent: true,
    error: "Resend 422: validation_error: Invalid `to` field",
  });
  for (const status of [401, 403, 429, 500, 503]) {
    const r = resendFailure(status, JSON.stringify({ message: "try later" }));
    assertEquals(r.ok, false);
    assertEquals(r.permanent, false);
    assertEquals(r.error, `Resend ${status}: try later`);
  }
});

Deno.test("resolveResendFrom formats sender address, falls back to SMTP_USER, and rejects empty", () => {
  assertEquals(resolveResendFrom("alerts@tsunamipolo.org", "", "SF Tsunami"), "SF Tsunami <alerts@tsunamipolo.org>");
  assertEquals(
    resolveResendFrom("SF Tsunami <alerts@tsunamipolo.org>", "", "Other"),
    "SF Tsunami <alerts@tsunamipolo.org>",
  );
  assertEquals(resolveResendFrom("", "club@tsunamipolo.org", "SF Tsunami"), "SF Tsunami <club@tsunamipolo.org>");
  assertEquals(resolveResendFrom("   ", "", "SF Tsunami"), null);
});
