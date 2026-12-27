// Theme preference helper ("auto" | "light" | "dark" | "sun") persisted in localStorage.
// Shared by app.js and swim-sets.js (including offline.html) so coaches can toggle pool-deck Sun mode in one tap.

export const THEME_KEY = "tsunami.theme";
export const THEMES = Object.freeze(["auto", "light", "dark", "sun"]);

export function normalizeTheme(value) {
  return THEMES.includes(value) ? value : "auto";
}

export function readTheme(storage = globalThis.localStorage) {
  try {
    return normalizeTheme(storage?.getItem(THEME_KEY));
  } catch (_) {
    return "auto";
  }
}

export function applyTheme(theme, root = globalThis.document?.documentElement) {
  const mode = normalizeTheme(theme);
  if (!root) return mode;
  if (mode === "auto") root.removeAttribute("data-theme");
  else root.setAttribute("data-theme", mode);
  return mode;
}

export function saveTheme(theme, storage = globalThis.localStorage, root = globalThis.document?.documentElement) {
  const mode = applyTheme(theme, root);
  try {
    if (mode === "auto") storage?.removeItem(THEME_KEY);
    else storage?.setItem(THEME_KEY, mode);
  } catch (_) { /* ignore when storage is disabled */ }
  return mode;
}

export function applySavedTheme(storage = globalThis.localStorage, root = globalThis.document?.documentElement) {
  return applyTheme(readTheme(storage), root);
}

export function isSunTheme(storage = globalThis.localStorage, root = globalThis.document?.documentElement) {
  if (root) return root.getAttribute("data-theme") === "sun";
  return readTheme(storage) === "sun";
}

export function toggleSunTheme(storage = globalThis.localStorage, root = globalThis.document?.documentElement) {
  const next = isSunTheme(storage, root) ? "auto" : "sun";
  return saveTheme(next, storage, root);
}
