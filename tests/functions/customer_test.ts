// One Stripe customer per player, even when two tabs pay for the first time at once (ensureCustomer in
// supabase/functions/_shared/lib.ts). lib.ts makes its own Stripe and Supabase clients, so this answers their requests.
// Run: deno task test:functions
import { assertEquals } from "jsr:@std/assert@1";

const opts = { sanitizeResources: false, sanitizeOps: false };
const row = { id: "p1", email: "jo@example.test", first_name: "Jo", last_name: "Test", role: "player" as const, stripe_customer_id: null as string | null };
const asked: { key: string | null; body: string }[] = [];
const byKey = new Map<string, string>();

const realFetch = globalThis.fetch;
globalThis.fetch = async (input: string | URL | Request, init?: RequestInit) => {
  const req = new Request(input, init);
  const url = new URL(req.url);
  const reply = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
  if (url.hostname === "api.stripe.com") {
    const key = req.headers.get("Idempotency-Key") ?? crypto.randomUUID();
    asked.push({ key, body: await req.text() });
    if (!byKey.has(key)) byKey.set(key, `cus_${byKey.size + 1}`);
    return reply({ id: byKey.get(key), object: "customer" });
  }
  if (req.method === "PATCH") {
    // PostgREST: the update only matches while no customer is saved, and no match is "0 rows".
    if (url.searchParams.get("stripe_customer_id") === "is.null" && row.stripe_customer_id) {
      return reply({ code: "PGRST116", details: "The result contains 0 rows", message: "JSON object requested, multiple (or no) rows returned" }, 406);
    }
    row.stripe_customer_id = (await req.json()).stripe_customer_id;
    return reply({ stripe_customer_id: row.stripe_customer_id });
  }
  return reply(row);
};
Deno.env.set("SUPABASE_URL", "http://localhost:1");
Deno.env.set("SUPABASE_SERVICE_ROLE_KEY", "test-only");
Deno.env.set("STRIPE_SECRET_KEY", "sk_test_fake_key");
const { ensureCustomer } = await import("../../supabase/functions/_shared/lib.ts");

Deno.test("two first payments at once make and keep one Stripe customer", opts, async () => {
  const before = { ...row };
  const ids = await Promise.all([ensureCustomer(before), ensureCustomer(before)]);
  assertEquals([ids, row.stripe_customer_id, asked.length], [["cus_1", "cus_1"], "cus_1", 2]);
  assertEquals(new Set(asked.map((a) => a.key + a.body)).size, 1, "the same request under the same key");
});

Deno.test("a customer saved meanwhile is used, not replaced", opts, async () => {
  row.stripe_customer_id = "cus_saved";
  assertEquals(await ensureCustomer({ ...row, stripe_customer_id: null }), "cus_saved");
  assertEquals(row.stripe_customer_id, "cus_saved");
  globalThis.fetch = realFetch;
});
