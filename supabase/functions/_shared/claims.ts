// The staff rule for the Edge Functions, kept free of secrets and clients so tests can import it.
// Every Edge Function power (refunds, cancelling a practice, charging a saved card, discount sync, the money check) is an
// admin power (migration 024: admins run everything, coaches only see rosters and attendance). An admin counts as an
// admin only after two-step sign-in (an authenticator app code) in this session: the access token's `aal` claim is
// "aal2". This is the same rule as public.is_admin() in the database, which guards every admin table and function; the
// Edge Functions need it too because they call the database as the service role.

export const TWO_STEP_NEEDED =
  "Coach tools need two-step sign-in. Open Coach tools and enter the 6-digit code from your authenticator app.";

// The claims inside an access token. Only call this on a token the Auth server has already accepted (admin.auth.getUser
// in lib.ts checks it), because decoding alone proves nothing.
export function tokenClaims(token: string): Record<string, unknown> {
  const part = token.split(".")[1] ?? "";
  try {
    const b64 = part.replace(/-/g, "+").replace(/_/g, "/").padEnd(Math.ceil(part.length / 4) * 4, "=");
    const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
    const claims = JSON.parse(new TextDecoder().decode(bytes));
    return claims && typeof claims === "object" ? claims : {};
  } catch (_e) {
    return {};
  }
}

// isAdmin: may use admin powers now. needsTwoStep: is an admin, but signed in with only a password so far.
// A coach (attendance only) gets neither: to these functions a coach is a player.
export function staffStatus(role: string | null | undefined, token: string) {
  const adminRole = role === "admin";
  const twoStep = tokenClaims(token).aal === "aal2";
  return { isAdmin: adminRole && twoStep, needsTwoStep: adminRole && !twoStep };
}
