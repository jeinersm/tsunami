// @ts-check
// The browser uses the pinned Supabase SDK loaded in index.html.
export let client = null;

export function initializeSupabase({ supabaseUrl, supabaseAnonKey }) {
  if (client || !supabaseUrl || !supabaseAnonKey || /PASTE/.test(supabaseAnonKey) || !window.supabase) return;
  client = /** @type {any} */ (window).supabase.createClient(supabaseUrl, supabaseAnonKey, {
    auth: { flowType: "pkce", persistSession: true, autoRefreshToken: true, detectSessionInUrl: true },
  });
}

// The project returns at most 1,000 rows per request, so lists that can grow past that are read 1,000 at a time.
// make() builds the query, sorted on something unique so that pages don't overlap.
export async function allRows(make, cap = 100000) {
  const out = [];
  for (let from = 0; from < cap; from += 1000) {
    const rows = await q(make().range(from, from + 999));
    out.push(...rows);
    if (rows.length < 1000) break;
  }
  return out;
}

export async function q(promise) {
  const { data, error } = await promise;
  if (error) {
    throw Object.assign(new Error(error.message || "That didn't work. Try again in a minute."), { code: error.code });
  }
  return data;
}
// Database functions raise plain-English messages ("Signups have not opened yet."), shown to the player as is.
export const rpc = (name, args) => q(client.rpc(name, args || {}));
/**
 * Adds a line to Reports, Activity saying who took members' details out of the app. Call it before saving the file:
 * with no line there is no file.
 * @param {string} what @param {{ practice?: string, from?: string, to?: string }} [about]
 */
export const logExport = (what, { practice, from, to } = {}) =>
  rpc("staff_log_export", { p_what: what, p_practice: practice || null, p_from: from || null, p_to: to || null });
export async function fn(name, body) {
  const { data, error } = await client.functions.invoke(name, { body });
  if (error) {
    // No answer came back (the connection dropped, or the answer was lost on the way), so the request may still have
    // gone through on the server: never tell the player to just try again. Every caller reloads the page after this.
    if (error.name === "FunctionsFetchError") {
      throw Object.assign(
        new Error(
          "We couldn't confirm that went through. The page has been refreshed, so check it before trying again.",
        ),
        { extra: {}, lost: true },
      );
    }
    let msg = "Something went wrong. Try again.", extra = {};
    try {
      extra = await error.context.json();
      if (extra && extra.error) msg = extra.error;
    } catch (_) { /* not JSON */ }
    throw Object.assign(new Error(msg), { extra });
  }
  return data;
}

// Sign out, and always end up signed out on this device. supabase-js 2.49 keeps the session if the server says it no
// longer exists (a closed account, or a password reset elsewhere), which would leave the page stuck signed in.
export async function signOut(scope) {
  const { error } = await client.auth.signOut({ scope });
  if (!error) return;
  // also tells the page: SIGNED_OUT
  if (typeof client.auth._removeSession === "function") await client.auth._removeSession();
  else {
    try {
      localStorage.removeItem(client.auth.storageKey);
    } catch (_) { /* private mode */ }
    location.reload();
  }
}
