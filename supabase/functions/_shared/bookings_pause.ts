// Why no Checkout may open right now. An admin can pause bookings and payments (20261222070000_bookings_pause.sql) or
// send practice signups to TeamUp (20270107260000_teamup_signups.sql), both in Club tools, Setup. create-checkout asks
// first, so it spends no account credit and opens no Checkout. The database refuses the Checkout reservations too; this
// only gives the player the reason instead of a generic error.
import type { Rpc } from "./types.ts";

export async function checkoutRefusal(
  rpc: Rpc,
  kind: string,
  user: string,
  booking: string | null = null,
): Promise<string | null> {
  return (await rpc("bookings_paused_message", {})) ??
    (await rpc("teamup_checkout_problem", { p_kind: kind, p_user: user, p_booking: booking })) ?? null;
}
