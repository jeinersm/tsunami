// One Stripe customer per player, even when two tabs pay for the first time at once (ensureCustomer in
// supabase/functions/_shared/lib.ts). lib.ts makes its own Stripe and Supabase clients, so this answers their requests.
// Run: deno task test:functions
import { assertEquals, assertRejects } from "jsr:@std/assert@1";

const opts = { sanitizeResources: false, sanitizeOps: false };
const row = {
  id: "p1",
  email: "jo@example.test",
  first_name: "Jo",
  last_name: "Test",
  role: "player" as const,
  stripe_customer_id: null as string | null,
};
const asked: { key: string | null; body: string }[] = [];
const byKey = new Map<string, { id: string; body: string }>();
const deleted = new Set<string>(); // gone from Stripe: still answers, marked as deleted
const missing = new Set<string>(); // never in this Stripe account
const details = new Map<string, URLSearchParams>(); // what Stripe holds for each customer after an update
let failSave = 0;
let stripeDown = false;
const stripeVersions = new Set<string | null>(); // the Stripe-Version header on every request to Stripe

const realFetch = globalThis.fetch;
globalThis.fetch = async (input: string | URL | Request, init?: RequestInit) => {
  const req = new Request(input, init);
  const url = new URL(req.url);
  const reply = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
  if (url.hostname === "api.stripe.com") {
    stripeVersions.add(req.headers.get("Stripe-Version"));
    const body = await req.text();
    const update = url.pathname.match(/^\/v1\/customers\/(cus_\w+)$/);
    if (update && req.method === "GET") {
      if (stripeDown) return reply({ error: { type: "api_error", message: "Try again." } }, 500);
      if (missing.has(update[1])) {
        return reply({
          error: { type: "invalid_request_error", code: "resource_missing", message: "No such customer" },
        }, 404);
      }
      return reply({ id: update[1], object: "customer", ...(deleted.has(update[1]) ? { deleted: true } : {}) });
    }
    if (update) {
      details.set(update[1], new URLSearchParams(body));
      return reply({ id: update[1], object: "customer" });
    }
    const key = req.headers.get("Idempotency-Key") ?? crypto.randomUUID();
    asked.push({ key, body });
    // Like Stripe: the same key returns the first result, but only for the same request.
    const first = byKey.get(key);
    if (first && first.body !== body) {
      return reply({
        error: {
          type: "idempotency_error",
          message: "Keys for idempotent requests can only be used with the same parameters they were first used with.",
        },
      }, 400);
    }
    if (!first) byKey.set(key, { id: `cus_${byKey.size + 1}`, body });
    return reply({ id: byKey.get(key)!.id, object: "customer" });
  }
  if (req.method === "PATCH" && failSave > 0) {
    failSave--;
    return reply({ code: "57014", message: "canceling statement due to statement timeout" }, 500);
  }
  if (req.method === "PATCH") {
    // PostgREST: the update only matches while no customer is saved, and no match is "0 rows".
    if (url.searchParams.get("stripe_customer_id") === "is.null" && row.stripe_customer_id) {
      return reply({
        code: "PGRST116",
        details: "The result contains 0 rows",
        message: "JSON object requested, multiple (or no) rows returned",
      }, 406);
    }
    // ...or only while the customer that was deleted is still the saved one.
    const was = url.searchParams.get("stripe_customer_id");
    if (was?.startsWith("eq.") && was !== `eq.${row.stripe_customer_id}`) {
      return reply({ code: "PGRST116", details: "The result contains 0 rows", message: "no rows" }, 406);
    }
    row.stripe_customer_id = (await req.json()).stripe_customer_id;
    return reply({ stripe_customer_id: row.stripe_customer_id });
  }
  return reply(row);
};
Deno.env.set("SUPABASE_URL", "http://localhost:1");
Deno.env.set("SUPABASE_SERVICE_ROLE_KEY", "test-only");
Deno.env.set("STRIPE_SECRET_KEY", "sk_test_fake_key");
const { ensureCustomer, STRIPE_API_VERSION } = await import("../../supabase/functions/_shared/lib.ts");

Deno.test("two first payments at once make and keep one Stripe customer", opts, async () => {
  const before = { ...row };
  const ids = await Promise.all([ensureCustomer(before), ensureCustomer(before)]);
  assertEquals([ids, row.stripe_customer_id, asked.length], [["cus_1", "cus_1"], "cus_1", 2]);
  assertEquals(new Set(asked.map((a) => a.key + a.body)).size, 1, "the same request under the same key");
});

Deno.test(
  "a first payment that stopped before saving, then a new name and email, still gets that customer",
  opts,
  async () => {
    row.id = "p2";
    row.stripe_customer_id = null;
    const jo = { ...row };
    failSave = 1;
    await assertRejects(() => ensureCustomer(jo));
    assertEquals(row.stripe_customer_id, null, "nothing saved yet");
    const made = [...byKey.values()].at(-1)!.id;

    // Within Stripe's day for the key, they correct their details and pay again.
    const id = await ensureCustomer({ ...jo, email: "jo.new@example.test", last_name: "Changed" });
    assertEquals(
      [id, row.stripe_customer_id, byKey.size],
      [made, made, 2],
      "the same customer, saved, and no second one made",
    );
    assertEquals([details.get(made)?.get("email"), details.get(made)?.get("name")], [
      "jo.new@example.test",
      "Jo Changed",
    ], "Stripe has the new details");
  },
);

Deno.test("a customer saved meanwhile is used, not replaced", opts, async () => {
  row.stripe_customer_id = "cus_saved";
  assertEquals(await ensureCustomer({ ...row, stripe_customer_id: null }), "cus_saved");
  assertEquals(row.stripe_customer_id, "cus_saved");
});

Deno.test("a customer deleted in Stripe is replaced once, and a healthy one never is", opts, async () => {
  for (const [id, gone] of [["cus_deleted", deleted], ["cus_missing", missing]] as const) {
    gone.add(id);
    row.id = `p-${id}`;
    row.stripe_customer_id = id;
    const before = { ...row }, made = byKey.size;
    const ids = await Promise.all([ensureCustomer(before), ensureCustomer(before)]);
    assertEquals([ids[0] === ids[1], ids[0] !== id, row.stripe_customer_id, byKey.size], [
      true,
      true,
      ids[0],
      made + 1,
    ]);
    assertEquals(await ensureCustomer({ ...row }), ids[0], "the next payment uses the new one");
    assertEquals(byKey.size, made + 1);
  }
});

Deno.test("when Stripe doesn't answer, the saved customer is kept", opts, async () => {
  row.stripe_customer_id = "cus_saved";
  stripeDown = true;
  assertEquals(await ensureCustomer({ ...row }), "cus_saved");
  assertEquals(row.stripe_customer_id, "cus_saved");
  stripeDown = false;
  globalThis.fetch = realFetch;
});

Deno.test(
  "every request to Stripe names the API version the code was written for, whatever stripe-node defaults to",
  opts,
  () => {
    // Moving to a newer version is a deliberate change: Checkout's payment_method_types becomes
    // allowed_payment_method_types in 2026-09-30 (see lib.ts). Change this test with it.
    assertEquals(STRIPE_API_VERSION, "2025-02-24.acacia");
    assertEquals([...stripeVersions], [STRIPE_API_VERSION]);
  },
);
