// @ts-check
// Errors from people's phones. When something on the page breaks, this tells the club: what broke,
// where in the code, on which screen, in which version, and the kind of phone. Not who: it is sent without the player's
// sign-in, and the database strips anything that looks personal (report_app_error). Coaches read it in Reports,
// Problems. Only published copies send errors.
//
// A plain script, loaded before everything else, with nothing newer than JavaScript modules themselves (no ?. or ??),
// so that it still works on a phone too old for the rest of the app.
(() => {
  "use strict";
  const script = /** @type {HTMLScriptElement} */ (document.currentScript);
  const src = script.src, SITE = src.slice(0, src.lastIndexOf("/") + 1);
  const first = (pattern, text) => (pattern.exec(text) || [])[1] || "";
  const BUILD = first(/[?&]v=([0-9a-f]{7,40})$/, src);
  const trail = [], seen = new Set();

  // The screen, never the ids or sign-in codes that can follow it in the address.
  const screenName = () => first(/^(#[a-z]+(?:\/[a-z]+(?![\w-]))?)/, location.hash) || "#";
  function phone() {
    const ua = navigator.userAgent, ios = /(iPhone|iPad|iPod).*? OS (\d+)/.exec(ua);
    const system = ios
      ? ios[1] + " iOS " + ios[2]
      : first(/(Android \d+)/, ua) || first(/(Windows|Macintosh|Linux)/, ua) || "Other";
    const found = /(EdgA?|EdgiOS|SamsungBrowser|CriOS|FxiOS|Firefox|Chrome|Version)\/(\d+)/.exec(ua);
    const browser = found ? (found[1] === "Version" ? "Safari" : found[1]) + " " + found[2] : "inside another app";
    const installed = navigator.standalone || matchMedia("(display-mode: standalone)").matches;
    return system + ", " + browser + (installed ? ", from the Home Screen" : "");
  }
  function note(what) {
    trail.push(new Date().toISOString().slice(11, 19) + " " + screenName() + " " + what);
    if (trail.length > 25) trail.shift();
  }

  // Where in our own code: up to three places, such as "app.js:640:12". Empty if none of it is ours (an extension, or
  // something the browser added).
  const places = (stack) =>
    String(stack || "").split("\n").map((line) => {
      const at = line.indexOf(SITE);
      const m = at < 0 ? null : /^([\w./-]+\.js)(?:\?[^:)]*)?((?::\d+){1,2})/.exec(line.slice(at + SITE.length));
      return m && m[1] !== "errors.js" ? m[1] + m[2] : "";
    }).filter(Boolean).slice(0, 3).join(" < ");
  // A dropped connection isn't a fault in the app; the page says so itself.
  const CONNECTION =
    /load failed|failed to fetch|networkerror|network connection|importing a module script failed|dynamically imported module|abort|timed? ?out|resizeobserver loop/i;

  const about = () => ({
    p_screen: screenName(),
    p_build: BUILD,
    p_browser: phone(),
    p_details: trail.join("\n"),
  });
  function send(message, place) {
    const cfg = window.TSUNAMI_CONFIG || {};
    if (!BUILD || !cfg.supabaseUrl) return;
    fetch(cfg.supabaseUrl + "/rest/v1/rpc/report_app_error", {
      method: "POST",
      keepalive: true,
      headers: {
        "Content-Type": "application/json",
        apikey: cfg.supabaseAnonKey,
        Authorization: "Bearer " + cfg.supabaseAnonKey,
      },
      body: JSON.stringify(Object.assign({ p_kind: "error", p_message: message, p_place: place }, about())),
    }).catch(() => {});
  }
  function broke(error, where) {
    const message = error && error.message ? (error.name || "Error") + ": " + error.message : String(error);
    const place = places(error && error.stack) || where || "";
    if (!place || CONNECTION.test(message)) return;
    note("error at " + place);
    const key = message + place;
    if (seen.has(key) || seen.size >= 5) return; // once each, and a few for each time the page is opened
    seen.add(key);
    // While the page is still loading, config.js may not be there yet.
    if (document.readyState === "loading") addEventListener("DOMContentLoaded", () => send(message, place));
    else send(message, place);
  }

  addEventListener("error", (e) => {
    if (e.message) broke(e.error || e.message, places(e.filename + ":" + e.lineno + ":" + e.colno));
  });
  addEventListener("unhandledrejection", (e) => broke(e.reason));
  addEventListener("hashchange", () => note("opened"));
  // A button by its code name, or by its label where labels can't be someone's name: never in the coach tools or at
  // check-in, and only a plain sentence such as "Reserve a field spot".
  addEventListener("click", (e) => {
    if (!(e.target instanceof Element)) return;
    const el = e.target.closest("button, a, summary");
    if (!el) return;
    const code = first(/^([a-z-]+)/, el.getAttribute("data-k") || "");
    const label = /^#(coach|checkin)/.test(location.hash) ? "" : (el.textContent || "").trim();
    note("tapped " + (code || first(/^([A-Z][a-z]+(?: [a-z]+)+[.?…]?)$/, label).slice(0, 40) || "a button"));
  }, true);
  note("opened the app");

  window.TSUNAMI_ERRORS = {
    // What goes with a "Report a problem" note.
    about,
    // An error the page caught and showed. Only faults in the code count, not an answer such as "This practice is full."
    caught(error) {
      if (
        error && typeof error === "object" && "name" in error &&
        /^(Type|Reference|Range|Syntax)Error$/.test(String(error.name))
      ) broke(error);
    },
  };
})();
