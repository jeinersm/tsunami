// Account credit is spent before a card (029_account_credit.sql). The database decides how much goes toward the spot,
// confirms it when credit covers everything, and never lets two holds spend the same dollars; this only asks it to.
import type { Rpc } from "./types.ts";

export type CreditResult = {
  paid: boolean;
  amount_cents: number;
  credit_cents: number;
  used: number;
  problem?: string;
  checkout_in_flight?: boolean;
};

export async function applyAccountCredit(rpc: Rpc, signupId: string): Promise<CreditResult> {
  return await rpc<CreditResult>("use_account_credit", { p_signup: signupId });
}
