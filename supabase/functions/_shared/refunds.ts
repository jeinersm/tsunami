// Production wiring for the refund logic in refund_core.ts.
import { rpc, stripe } from "./lib.ts";
import { refundSignupWith, sendOwedRefunds } from "./refund_core.ts";

export const refundSignup = (signupId: string) => refundSignupWith({ stripe, rpc }, signupId);
export const sendRefunds = (limit: number) => sendOwedRefunds({ stripe, rpc }, limit);
