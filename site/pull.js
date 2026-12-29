// @ts-check
// Pull down to refresh, with a small tsunami rolling through (gold star plan, the hidden wave). Only the app opened from
// the Home Screen loads this (app.js): a browser tab has its own pull to refresh. With Reduce Motion on, the pull still
// refreshes and says so in words instead.
import { $ } from "./app-state.js?v=__BUILD__";
import { fill, h } from "./view-helpers.js?v=__BUILD__";

const READY = 64; // how far the page has to open, in pixels; it opens half as fast as the finger moves
const ROLL = 1400; // one pass of the wave, as in styles.css

export function watchPull({ quiet, refresh }) {
  // Without this Android refreshes the whole page itself, and an iPhone stretches it as well.
  document.documentElement.classList.add("pulls");
  const words = h("span", { role: "status" });
  const tide = $(".tide");
  fill(tide, h("i", { "aria-hidden": "true" }), words);
  let from = null, open = 0, rolling = false;
  const show = (px) => {
    open = px;
    tide.style.setProperty("--open", px);
    tide.style.setProperty("--at", Math.min(1, px / READY));
  };
  // Something under the finger that moves by itself (a wide table, a player being dragged to a team) keeps the touch.
  const moves = (el) => {
    for (; el && el !== document.body; el = el.parentElement) {
      if (el.matches(".team-board, .scrollx") || el.scrollTop > 0) return true;
    }
    return false;
  };
  const drop = () => {
    from = null;
    tide.classList.remove("held");
    show(0);
  };
  addEventListener("touchstart", (e) => {
    from = null;
    if (rolling || e.touches.length !== 1 || scrollY > 0 || quiet() || moves(e.target)) return;
    from = { x: e.touches[0].clientX, y: e.touches[0].clientY };
  }, { passive: true });
  addEventListener("touchmove", (e) => {
    if (!from) return;
    const x = e.touches[0].clientX - from.x, y = e.touches[0].clientY - from.y;
    if (e.touches.length > 1 || scrollY > 0 || (!open && Math.abs(x) > Math.abs(y))) return drop();
    tide.classList.add("held"); // follows the finger, with no easing
    show(Math.max(0, Math.min(96, y / 2)));
  }, { passive: true });
  addEventListener("touchcancel", () => from && drop());
  addEventListener("touchend", async () => {
    if (!from) return;
    if (open < READY || quiet()) return drop();
    from = null;
    rolling = true;
    tide.classList.remove("held");
    tide.classList.add("rolling");
    words.textContent = "Refreshing…";
    show(READY);
    // The wave gets one whole pass, however quick the refresh is. A refresh that fails says so itself.
    await Promise.allSettled([refresh(), new Promise((done) => setTimeout(done, ROLL))]);
    tide.classList.remove("rolling");
    words.textContent = "";
    rolling = false;
    show(0);
  });
}
