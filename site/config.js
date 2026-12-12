// Public settings for the browser. The anon key is meant to be public: row-level security protects the data.
// Never put the service-role key or any Stripe secret key here.
window.TSUNAMI_CONFIG = {
  supabaseUrl: "https://vpmfdpfyziyjyicebbcc.supabase.co",
  // Supabase dashboard > Project Settings > API > Project API keys > "anon" (public).
  supabaseAnonKey: "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InZwbWZkcGZ5eml5anlpY2ViYmNjIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTY0NDQ5NTYsImV4cCI6MjExMjAyMDk1Nn0.1MM_ZtVdjWnvx8aJESAW54rRRpNR163Zua0OxUaiRdA",
  // Where this site is hosted, without a trailing slash. Also set as SITE_URL in `supabase secrets set`.
  siteUrl: "http://localhost:8080",
  // Show "Continue with Google" (needs a Google OAuth client in Supabase > Authentication > Providers).
  google: false,
  // Stripe dashboard links in Coach tools: "test" until you switch to live keys.
  stripeMode: "test",
};
