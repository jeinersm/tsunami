// The coach rule for the Edge Functions, kept free of secrets and clients so tests can import it.
// A coach counts as a coach only after two-step sign-in (an authenticator app code) in this session: the access token's
// `aal` claim is "aal2". This is the same rule as public.is_coach() in the database (migration 017), which guards
// every coach table and function; the Edge Functions need it too because they call the database as the service role.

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

// isCoach: may use coach powers now. needsTwoStep: is a coach, but signed in with only a password so far.
export function coachStatus(role: string | null | undefined, token: string) {
  const coachRole = role === "coach";
  const twoStep = tokenClaims(token).aal === "aal2";
  return { isCoach: coachRole && twoStep, needsTwoStep: coachRole && !twoStep };
}
