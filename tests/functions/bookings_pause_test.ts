// The pause switch as create-checkout sees it (supabase/functions/_shared/bookings_pause.ts,
// 20261222070000_bookings_pause.sql), against a real local Postgres with all migrations. create-checkout asks first,
// so a paused club spends no account credit and opens no Checkout.
// So is the setting that sends practice signups to TeamUp (20270107260000_teamup_signups.sql).
// Run: deno task test:functions
import { assertEquals, assertStringIncludes } from "jsr:@std/assert@1";
import { checkoutRefusal } from "../../supabase/functions/_shared/bookings_pause.ts";
import { claim, freshDatabase, player, practice, rpcFor, type Sql } from "./harness.ts";

const sql: Sql = await freshDatabase("tsunami_fn_bookings_pause");
const rpc = rpcFor(sql);
const opts = { sanitizeResources: false, sanitizeOps: false };
const setPause = (on: boolean, note: string | null = null) =>
  sql.begin(async (tx) => {
    await tx`select set_config('tsunami.pause_switch', 'on', true)`;
    await tx`update public.settings set bookings_paused_at = ${
      on ? new Date() : null
    }, bookings_paused_note = ${note} where id = 1`;
  });

Deno.test("open: create-checkout goes ahead", opts, async () => {
  await setPause(false);
  assertEquals(await checkoutRefusal(rpc, "practice", crypto.randomUUID()), null);
});

Deno.test(
  "paused: create-checkout refuses with the admin's note, and a hold cannot be put into Checkout",
  opts,
  async () => {
    const p = await player(sql, "Paula");
    const s = await claim(sql, p, await practice(sql));
    await setPause(true, "Moving from TeamUp tonight.");
    const why = await checkoutRefusal(rpc, "practice", crypto.randomUUID());
    assertStringIncludes(why ?? "", "Bookings and payments are paused. Moving from TeamUp tonight.");
    const refused = await rpc("reserve_booking_checkout", { p_kind: "practice", p_booking: s.id, p_params: {} })
      .then(() => "", (e: Error) => e.message);
    assertStringIncludes(refused, "Bookings and payments are paused");
    await setPause(false);
  },
);

Deno.test("practices in TeamUp: no Checkout for a held spot, a membership or a pack", opts, async () => {
  const p = await player(sql, "Terry");
  const held = await claim(sql, p, await practice(sql));
  const owed = await claim(sql, p, await practice(sql));
  await sql`update public.signups set status = 'confirmed', owed_since = now(), hold_expires_at = null
    where id = ${owed.id}`;
  await sql`update public.settings set teamup_signups_at = now(), teamup_url = 'https://teamup.example/tsunami'`;
  for (const [kind, id] of [["practice", held.id], ["membership", null], ["pack", null]] as const) {
    assertStringIncludes(await checkoutRefusal(rpc, kind, p, id) ?? "", "https://teamup.example/tsunami");
  }
  const refused = await rpc("reserve_booking_checkout", { p_kind: "practice", p_booking: held.id, p_params: {} })
    .then(() => "", (e: Error) => e.message);
  assertStringIncludes(refused, "Practice signups are in TeamUp");
  // Tournaments, and money already owed, can still be paid.
  assertEquals(await checkoutRefusal(rpc, "tournament", p), null);
  assertEquals(await checkoutRefusal(rpc, "practice", p, owed.id), null);
  await sql`update public.settings set teamup_signups_at = null`;
  assertEquals(await checkoutRefusal(rpc, "practice", p, held.id), null);
});
