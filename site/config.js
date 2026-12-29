// @ts-check
// Public settings for the browser. The anon key is meant to be public: row-level security protects the data.
// Never put the service-role key or any Stripe secret key here.
const config = /** @type {any} */ (window).TSUNAMI_CONFIG = {
  supabaseUrl: "https://vpmfdpfyziyjyicebbcc.supabase.co",
  // Supabase dashboard > Project Settings > API > Project API keys > "anon" (public).
  supabaseAnonKey:
    "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InZwbWZkcGZ5eml5anlpY2ViYmNjIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTY0NDQ5NTYsImV4cCI6MjExMjAyMDk1Nn0.1MM_ZtVdjWnvx8aJESAW54rRRpNR163Zua0OxUaiRdA",
  // Where this site is hosted, without a trailing slash: sign-up, password-reset and Google sign-in emails link back
  // here. Running locally (localhost or 127.0.0.1) uses the local address instead, so testing keeps working. Must be in
  // Supabase > Authentication > URL Configuration > Redirect URLs. The SITE_URL secret is set separately.
  siteUrl: ["localhost", "127.0.0.1"].includes(location.hostname) ? location.origin : "https://app.tsunamipolo.org",
  // The address before December 2026. It serves this same site: the end of this file sends browsers on to siteUrl, and
  // an app installed from it keeps working and says to install again (movedNotice in practices-view.js).
  movedFrom: "https://signup.tsunamipolo.org",
  // Show "Continue with Google" (needs a Google OAuth client in Supabase > Authentication > Providers).
  google: false,
  // Stripe dashboard links in Coach tools: "test" until you switch to live keys.
  stripeMode: "test",
  // Phone alerts: the public VAPID key (the private one is the send-push secret VAPID_PRIVATE_KEY). Empty hides alerts.
  vapidPublicKey: "BP-daWOH_aTRaEfIIkbRtGsG0ewoefFOlmPY9D7Ix0crniPtjsmk1DX38ZbKJhHzPvknD8iUGotNMerrqAgRnl0",
};

// On the old address, a browser goes to the same page on the new one, so links in old emails and bookmarks keep working.
// An installed app stays: a phone would open the new address inside it as a web page with a browser bar.
(({ siteUrl, movedFrom }) => {
  if (!movedFrom || location.origin !== movedFrom) return;
  if (/** @type {any} */ (navigator).standalone === true || matchMedia("(display-mode: standalone)").matches) return;
  location.replace(siteUrl + location.pathname + location.search + location.hash);
})(config);
