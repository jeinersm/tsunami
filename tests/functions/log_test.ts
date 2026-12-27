import { assertEquals, assertMatch, assertNotEquals } from "jsr:@std/assert@1";
import {
  actorHash,
  createLogger,
  errorCodeOf,
  requestIdFrom,
  scrubPii,
  scrubValue,
} from "../../supabase/functions/_shared/log.ts";

Deno.test("scrubPii redacts emails, bearer tokens, JWTs, and Stripe secrets/IDs", () => {
  const sample = [
    "user alice.smith+test@example.org failed",
    "Authorization: Bearer abcdef1234567890",
    "token eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.dozjgNryP4J3jVmNHl0w5N_XgL0n3I9PlFUP0THsR8U",
    "key sk_live_1234567890abcdef and whsec_1234567890abcdef",
    "customer cus_AbCdEf123456 and method pm_1234567890abcd",
  ].join(" | ");

  const cleaned = scrubPii(sample);
  assertEquals(cleaned.includes("alice.smith"), false);
  assertEquals(cleaned.includes("abcdef1234567890"), false);
  assertEquals(cleaned.includes("eyJhbGci"), false);
  assertEquals(cleaned.includes("sk_live_"), false);
  assertEquals(cleaned.includes("whsec_"), false);
  assertEquals(cleaned.includes("cus_AbCd"), false);
  assertEquals(cleaned.includes("pm_1234"), false);
  assertEquals(cleaned.includes("[redacted-email]"), true);
  assertEquals(cleaned.includes("Bearer [redacted]"), true);
  assertEquals(cleaned.includes("[redacted-jwt]"), true);
  assertEquals(cleaned.includes("[redacted-stripe-secret]"), true);
  assertEquals(cleaned.includes("[redacted-stripe-id]"), true);
});

Deno.test("scrubValue recursively scrubs objects, arrays, and Error instances", () => {
  const out = scrubValue({
    email: "coach@sftsunami.org",
    nested: { err: new Error("Stripe failed for cus_TestCustomer123") },
    list: ["ok", "Bearer secretToken9999"],
  }) as { email: string; nested: { err: string }; list: string[] };

  assertEquals(out.email, "[redacted-email]");
  assertEquals(out.nested.err, "Stripe failed for [redacted-stripe-id]");
  assertEquals(out.list, ["ok", "Bearer [redacted]"]);
});

Deno.test("actorHash returns deterministic 12-char hex digest and null for empty input", async () => {
  assertEquals(await actorHash(null), null);
  assertEquals(await actorHash(""), null);
  const a = await actorHash("11111111-1111-1111-1111-111111111111");
  const b = await actorHash("11111111-1111-1111-1111-111111111111");
  const c = await actorHash("22222222-2222-2222-2222-222222222222");
  assertEquals(a, b);
  assertNotEquals(a, c);
  assertMatch(a!, /^[0-9a-f]{12}$/);
});

Deno.test("requestIdFrom uses valid x-request-id header and falls back to UUID", () => {
  const reqWithHeader = new Request("https://example.com", { headers: { "x-request-id": "req_12345-abc" } });
  assertEquals(requestIdFrom(reqWithHeader), "req_12345-abc");

  const reqWithBadHeader = new Request("https://example.com", {
    headers: { "x-request-id": "bad header with spaces" },
  });
  assertMatch(requestIdFrom(reqWithBadHeader), /^[0-9a-f-]{36}$/i);
});

Deno.test("createLogger emits structured JSON with scrubbed fields and child inheritance", () => {
  const lines: Array<{ level: string; parsed: Record<string, unknown> }> = [];
  const log = createLogger(
    "create-checkout",
    { request_id: "req-test-1", actor_hash: "abcdef123456" },
    (line, level) => lines.push({ level, parsed: JSON.parse(line) }),
  );

  const child = log.child({ stripe_event_id: "evt_123" });
  const err = Object.assign(new Error("Card declined for jane@example.com"), { code: "card_declined" });
  child.error("checkout_practice_failed", { duration_ms: 42.6, outcome: "error", error: err });

  assertEquals(lines.length, 1);
  assertEquals(lines[0].level, "error");
  assertEquals(lines[0].parsed.fn, "create-checkout");
  assertEquals(lines[0].parsed.request_id, "req-test-1");
  assertEquals(lines[0].parsed.actor_hash, "abcdef123456");
  assertEquals(lines[0].parsed.stripe_event_id, "evt_123");
  assertEquals(lines[0].parsed.duration_ms, 43);
  assertEquals(lines[0].parsed.outcome, "error");
  assertEquals(lines[0].parsed.error_code, "card_declined");
  assertEquals(lines[0].parsed.error_message, "Card declined for [redacted-email]");
  assertEquals(errorCodeOf(err), "card_declined");
});import { assertEquals, assertMatch, assertNotEquals } from "jsr:@std/assert@1";
