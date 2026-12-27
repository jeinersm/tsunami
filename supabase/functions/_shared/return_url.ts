// Where Stripe sends a payer back after Checkout or the billing portal, and which browser origins are allowed CORS.
// The page they started from (the request's Origin) when that is the live site (SITE_URL) or a local copy on
// http://localhost or http://127.0.0.1 (any port), so local testing and the live site both work with one SITE_URL.
// The app moved from signup. to app.tsunamipolo.org: apps installed from the old address still run there, signed in
// there, so when SITE_URL is either one, both are the live site.
// Anything else (another site, a host's preview address, no Origin header) is not trusted and falls back to SITE_URL.
const LOCAL = /^http:\/\/(localhost|127\.0\.0\.1)(:\d{1,5})?$/;
const LIVE = ["https://app.tsunamipolo.org", "https://signup.tsunamipolo.org"];

export function allowedOrigin(origin: string | null, siteUrl: string): string | null {
  const s = siteUrl.trim().replace(/\/$/, "");
  const o = (origin ?? "").trim().replace(/\/$/, "");
  if (!o) return null;
  if ((s && o === s) || LOCAL.test(o)) return o;
  if (LIVE.includes(s) && LIVE.includes(o)) return o;
  return null;
}

export function returnBase(origin: string | null, siteUrl: string): string {
  return allowedOrigin(origin, siteUrl) ?? siteUrl;
}
