// Production wiring for the refund logic in refund_core.ts.
import { rpc, stripe } from "./lib.ts";
import { refundSignupWith } from "./refund_core.ts";

export const refundSignup = (signupId: string, paymentIntent: string, amount: number) =>
  refundSignupWith({ stripe, rpc }, signupId, paymentIntent, amount);
