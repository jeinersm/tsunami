// Public settings for the browser. The anon key is meant to be public: row-level security protects the data.
// Never put the service-role key or any Stripe secret key here.
window.TSUNAMI_CONFIG = {
  supabaseUrl: "https://vpmfdpfyziyjyicebbcc.supabase.co",
  // Supabase dashboard > Project Settings > API > Project API keys > "anon" (public).
  supabaseAnonKey: "PASTE_ANON_KEY_HERE",
  // Where this site is hosted, without a trailing slash. Also set as SITE_URL in `supabase secrets set`.
  siteUrl: "http://localhost:8080",
  // Show "Continue with Google" (needs a Google OAuth client in Supabase > Authentication > Providers).
  google: false,
  // Stripe dashboard links in Coach tools: "test" until you switch to live keys.
  stripeMode: "test",
};
