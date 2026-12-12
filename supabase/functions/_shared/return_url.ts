// Where Stripe sends a payer back after Checkout or the billing portal.
// The page they started from (the request's Origin) when that is the live site (SITE_URL) or a local copy on
// http://localhost or http://127.0.0.1 (any port), so local testing and the live site both work with one SITE_URL.
// Anything else (another site, a host's preview address, no Origin header) goes to SITE_URL.
const LOCAL = /^http:\/\/(localhost|127\.0\.0\.1)(:\d{1,5})?$/;

export function returnBase(origin: string | null, siteUrl: string): string {
  const o = (origin ?? "").trim().replace(/\/$/, "");
  if (o && (o === siteUrl || LOCAL.test(o))) return o;
  return siteUrl;
}
