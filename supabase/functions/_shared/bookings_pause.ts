// The pause switch (20261222070000_bookings_pause.sql). An admin pauses bookings and payments in Coach tools, Setup;
// create-checkout asks first, so a paused club spends no account credit and opens no Checkout. The database refuses
// the Checkout reservations too; this only gives the player the admin's note instead of a generic error.
import type { Rpc } from "./types.ts";

export async function checkoutRefusal(rpc: Rpc): Promise<string | null> {
  return (await rpc<string | null>("bookings_paused_message", {})) ?? null;
}
