// @ts-check
// Is a newer version of the app published? Loaded once the first screen is there.
// The server sends today's files whatever ?v= an address has. So a phone that opens an old copy of index.html (Safari can
// do that when it brings back a tab) runs today's code and styles around the old header. Comparing the code's version with
// the published one can't show that, so this looks at the version index.html was stamped with too.
import { $, BUILD } from "./app-state.js?v=__BUILD__";
import { fill, h } from "./view-helpers.js?v=__BUILD__";

const TRIED = "tsunami-reloaded";
let shown = false, checkedAt = 0;

/** The version index.html was stamped with. */
const pageBuild = () =>
  new URL(/** @type {HTMLScriptElement} */ ($('script[src*="app.js"]')).src).searchParams.get("v");

/** Once for each version, so a phone that keeps its old copy doesn't reload forever. */
function firstTry() {
  try {
    if (sessionStorage.getItem(TRIED) === BUILD) return false;
    sessionStorage.setItem(TRIED, BUILD);
    return true;
  } catch (_) {
    return false;
  }
}

/** @param {number} minAgeMs don't ask again sooner than this */
export async function checkVersion(minAgeMs) {
  if (shown || Date.now() - checkedAt < minAgeMs) return;
  checkedAt = Date.now();
  let published = "";
  try {
    const r = await fetch("version.txt?t=" + Date.now(), { cache: "no-store" });
    if (r.ok) published = (await r.text()).trim();
  } catch (_) { /* offline: try again next time */ }
  if (!/^[0-9a-f]{7,40}$/.test(published)) return;
  const oldPage = pageBuild() !== BUILD;
  if (published === BUILD && !oldPage) return;
  // Only the page is old, so loading it again is all it takes. Not while someone is typing or has a dialog or a workout open.
  const inUse = document.activeElement?.matches("input, textarea, select") || $("#modal .back, dialog[open]");
  if (published === BUILD && !inUse && firstTry()) return location.reload();
  shown = true;
  const bar = $("#update");
  fill(
    bar,
    h("span", { text: "A new version of the app is available." }),
    h("button", { class: "btn sm", text: "Reload", onclick: () => location.reload() }),
  );
  bar.hidden = false;
}
