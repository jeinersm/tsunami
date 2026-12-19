import type Stripe from "npm:stripe@17.7.0";
import type { Rpc } from "./types.ts";

type Reservation = { id: string; session_id: string | null; params: Stripe.Checkout.SessionCreateParams };
type Sessions = Pick<Stripe.Checkout.SessionsResource, "create" | "retrieve" | "expire">;

export async function bookingCheckout(
  deps: { rpc: Rpc; stripe: { checkout: { sessions: Sessions } } },
  kind: "practice" | "pack",
  booking: string,
  previous: string | null,
  params: Stripe.Checkout.SessionCreateParams,
): Promise<{ session?: Stripe.Checkout.Session; reused?: boolean; problem?: string }> {
  const { sessions } = deps.stripe.checkout;
  let expired: string | null = null;
  const currentPrice = params.line_items?.[0]?.price_data?.unit_amount;
  const completed = "That checkout already completed. Wait for payment confirmation.";
  const changed = "Payment terms changed while checkout was opening. Check again before paying.";
  const lookUp = async (id: string) => {
    let session = await sessions.retrieve(id);
    if (session.status === "open" && session.amount_total !== currentPrice) session = await sessions.expire(id);
    return session;
  };
  let reservation: Reservation;
  for (let attempt = 0; attempt < 3; attempt++) {
    if (previous) {
      const session = await lookUp(previous);
      if (session.status === "complete") return { problem: completed };
      if (session.status === "open" && session.url) return { session, reused: true };
      if (session.status !== "expired") return { problem: changed };
      expired = previous;
    }
    reservation = await deps.rpc<Reservation>("reserve_booking_checkout", {
      p_kind: kind, p_booking: booking, p_params: params, p_expired: expired,
    });
    if (reservation.session_id) {
      previous = reservation.session_id;
      continue;
    }
    if (reservation.params.line_items?.[0]?.price_data?.unit_amount !== currentPrice) return { problem: changed };
    const session = await sessions.create(reservation.params, { idempotencyKey: "booking-checkout-" + reservation.id });
    const saved = await deps.rpc<boolean>("save_booking_checkout", {
      p_kind: kind, p_booking: booking, p_reservation: reservation.id, p_session: session.id,
    });
    if (!saved) {
      previous = null;
      continue;
    }
    if (session.status === "complete") return { problem: completed };
    if (session.status === "expired") {
      previous = session.id;
      continue;
    }
    return { session };
  }
  return { problem: changed };
}
