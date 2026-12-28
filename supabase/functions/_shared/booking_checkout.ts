import type Stripe from "npm:stripe@17.7.0";
import type { Rpc } from "./types.ts";

export type Reservation = {
  id: string;
  session_id: string | null;
  params: Stripe.Checkout.SessionCreateParams | null;
  stripe_customer_id: string;
  created_at: string;
};
export type BookingCheckoutSessions = Pick<Stripe.Checkout.SessionsResource, "create" | "retrieve" | "expire" | "list">;
const RETRY_WINDOW_MS = 24 * 60 * 60 * 1000;

export async function findReservedSession(
  sessions: BookingCheckoutSessions,
  reservation: Reservation,
): Promise<Stripe.Checkout.Session | null> {
  let after: string | undefined;
  do {
    const page = await sessions.list({
      customer: reservation.stripe_customer_id,
      created: { gte: Math.floor(Date.parse(reservation.created_at) / 1000) - 60 },
      limit: 100,
      starting_after: after,
    });
    const match = page.data.find((session) => session.metadata?.booking_checkout_id === reservation.id);
    if (match) return match;
    if (!page.has_more) return null;
    after = page.data.at(-1)?.id;
    if (!after) throw new Error("Stripe returned an incomplete Checkout session list.");
  } while (true);
}

export async function createOrRecoverSession(
  sessions: BookingCheckoutSessions,
  reservation: Reservation,
): Promise<Stripe.Checkout.Session | null> {
  // The frozen expiry is less than 24 hours from creation. After that, the old request
  // can no longer open a session, even if Stripe has forgotten the idempotency key.
  if (reservation.params && Date.now() - Date.parse(reservation.created_at) < RETRY_WINDOW_MS) {
    try {
      return await sessions.create({
        ...reservation.params,
        metadata: { ...reservation.params.metadata, booking_checkout_id: reservation.id },
      }, { idempotencyKey: "booking-checkout-" + reservation.id });
    } catch (error) {
      const e = error as { type?: string; statusCode?: number; param?: string };
      // Only catch a request-validation rejection here. An empty search is still uncertain
      // to callers that are deciding whether an expired hold can be released.
      if (e.type !== "StripeInvalidRequestError" || e.statusCode !== 400 || !e.param || e.param === "idempotency_key") {
        throw error;
      }
      return await findReservedSession(sessions, reservation);
    }
  }
  return await findReservedSession(sessions, reservation);
}

export async function bookingCheckout(
  deps: { rpc: Rpc; stripe: { checkout: { sessions: BookingCheckoutSessions } } },
  kind: "practice" | "pack" | "tournament",
  booking: string,
  previous: string | null,
  params: Stripe.Checkout.SessionCreateParams,
): Promise<{ session?: Stripe.Checkout.Session; reused?: boolean; problem?: string }> {
  const { sessions } = deps.stripe.checkout;
  const price = params.line_items?.[0]?.price_data?.unit_amount;
  let expired: string | null = null;
  let uncreated: string | null = null;
  for (let attempt = 0; attempt < 4; attempt++) {
    const reservation: Reservation | { problem: string } = await deps.rpc("reserve_booking_checkout", {
      p_kind: kind,
      p_booking: booking,
      p_params: params,
      p_expired: expired,
      p_uncreated: uncreated,
    });
    if ("problem" in reservation) return reservation;
    const existing: string | null = reservation.session_id ?? previous;
    previous = null;
    expired = null;
    uncreated = null;

    const opened = existing ? null : await createOrRecoverSession(sessions, reservation);
    const id: string | undefined = existing ?? opened?.id;
    if (!id) {
      uncreated = reservation.id;
      continue;
    }

    let session: Stripe.Checkout.Session = await sessions.retrieve(id);
    // A legacy session is not part of this reservation until it is saved.
    if (!reservation.session_id) {
      const saved = await deps.rpc("save_booking_checkout", {
        p_kind: kind,
        p_booking: booking,
        p_reservation: reservation.id,
        p_session: session.id,
      });
      if (!saved) continue;
    }
    if (session.status === "open" && session.amount_total !== price) {
      try {
        session = await sessions.expire(session.id);
      } catch (error) {
        // Payment can complete while an outdated session is being expired.
        session = await sessions.retrieve(session.id);
        if (session.status === "open") throw error;
      }
    }
    if (session.status === "complete") {
      return { problem: "That checkout already completed. Wait for payment confirmation." };
    }
    if (session.status === "open" && session.url) return { session, reused: Boolean(existing) };
    if (session.status !== "expired") break;
    expired = session.id;
  }
  return { problem: "Payment terms changed while checkout was opening. Check again before paying." };
}
