// The pause switch as create-checkout sees it (supabase/functions/_shared/bookings_pause.ts,
// 20261222070000_bookings_pause.sql), against a real local Postgres with all migrations. create-checkout asks first,
// so a paused club spends no account credit and opens no Checkout.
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
  assertEquals(await checkoutRefusal(rpc), null);
});

Deno.test(
  "paused: create-checkout refuses with the admin's note, and a hold cannot be put into Checkout",
  opts,
  async () => {
    const p = await player(sql, "Paula");
    const s = await claim(sql, p, await practice(sql));
    await setPause(true, "Moving from TeamUp tonight.");
    const why = await checkoutRefusal(rpc);
    assertStringIncludes(why ?? "", "Bookings and payments are paused. Moving from TeamUp tonight.");
    const refused = await rpc("reserve_booking_checkout", { p_kind: "practice", p_booking: s.id, p_params: {} })
      .then(() => "", (e: Error) => e.message);
    assertStringIncludes(refused, "Bookings and payments are paused");
    await setPause(false);
  },
);
