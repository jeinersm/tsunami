// @ts-check
// New passwords. Supabase enforces the minimum length and a lowercase
// letter, an uppercase letter and a digit (Authentication, Sign In / Providers, Email, Password requirements). Its own
// leaked-password check needs the Pro plan, and the club stays on Free, so the site asks HaveIBeenPwned's Pwned
// Passwords range API itself: only the first 5 characters of the password's SHA-1 leave the browser, and padding hides
// how many matches came back. If the list can't be reached within a few seconds, the password is allowed, so signing up
// never depends on it. A request made straight to Supabase skips this check; the decision log accepts that. Loaded only
// when someone sets a password.
export const LEAKED = "That password has appeared in a data breach. Choose another.";
const RANGE = "https://api.pwnedpasswords.com/range/";

// The reason a new password can't be used, or null if it can. Tests pass their own fetchImpl in place of the network.
/** @param {string} pw @param {number} min
    @param {{ fetchImpl?: (url: string, init?: RequestInit) => Promise<Response>, timeoutMs?: number }} [opts]
    @returns {Promise<string | null>} */
export async function passwordProblem(pw, min, { fetchImpl = globalThis.fetch, timeoutMs = 4000 } = {}) {
  if (pw.length < min) return `Use a password of at least ${min} characters.`;
  // Supabase counts only a to z, A to Z and 0 to 9, so accented letters don't count here either.
  if (!/[a-z]/.test(pw) || !/[A-Z]/.test(pw) || !/[0-9]/.test(pw)) {
    return "Use at least one lowercase letter, one uppercase letter and one number.";
  }
  return (await leaked(pw, fetchImpl, timeoutMs)) ? LEAKED : null;
}

/**
 * @param {string} pw
 * @param {(url: string, init?: RequestInit) => Promise<Response>} fetchImpl
 * @param {number} timeoutMs
 */
async function leaked(pw, fetchImpl, timeoutMs) {
  try {
    const digest = await crypto.subtle.digest("SHA-1", new TextEncoder().encode(pw));
    const hash = [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("").toUpperCase();
    const res = await fetchImpl(RANGE + hash.slice(0, 5), {
      headers: { "Add-Padding": "true" },
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!res.ok) return false;
    const rest = hash.slice(5);
    return (await res.text()).split("\n").some((line) => {
      const [suffix, count] = line.trim().split(":");
      return suffix === rest && Number(count) > 0;
    });
  } catch (_) {
    return false; // unreachable, slow or refused: never block a password on the list being up
  }
}
