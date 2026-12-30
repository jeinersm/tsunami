// Shared by the classic scripts and browser modules.
interface TsunamiConfig {
  supabaseUrl?: string;
  supabaseAnonKey?: string;
  siteUrl?: string;
  movedFrom?: string;
  google?: boolean;
  stripeMode?: "test" | "live";
  vapidPublicKey?: string;
}

interface Window {
  TSUNAMI_CONFIG?: TsunamiConfig;
  TSUNAMI_ERRORS?: {
    about(): { p_screen: string; p_build: string; p_browser: string; p_details: string };
    caught(error: unknown): void;
  };
  TSUNAMI_CURTAIN?: { drop(): void };
}

interface Navigator {
  // Safari's Home Screen app flag.
  standalone?: boolean;
}
