// Where Stripe sends a payer back after Checkout or the billing portal.
// The page they started from (the request's Origin) when that is the live site (SITE_URL) or a local copy on
// http://localhost or http://127.0.0.1 (any port), so local testing and the live site both work with one SITE_URL.
// The app moved from signup. to app.tsunamipolo.org: apps installed from the old address still run there, signed in
// there, so when SITE_URL is either one, both are the live site.
// Anything else (another site, a host's preview address, no Origin header) goes to SITE_URL.
const LOCAL = /^http:\/\/(localhost|127\.0\.0\.1)(:\d{1,5})?$/;
const LIVE = ["https://app.tsunamipolo.org", "https://signup.tsunamipolo.org"];

export function returnBase(origin: string | null, siteUrl: string): string {
  const o = (origin ?? "").trim().replace(/\/$/, "");
  if (o && (o === siteUrl || LOCAL.test(o))) return o;
  if (LIVE.includes(siteUrl) && LIVE.includes(o)) return o;
  return siteUrl;
}
