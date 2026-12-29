// @ts-check
// Diagnostic recorder, loaded only when the address has ?debug=1 (see the top of app.js). It writes down every tap,
// every scroll the page's code asks for (with where in the code it was asked), every focus change, and any jump in the
// scroll position, and shows them in a small panel with a "Copy log" button, so a problem seen in someone's own
// browser can be pasted back to whoever is fixing it. It records no names or other personal details: buttons are
// identified by their code name (data-k) or the first few words of their label.
(() => {
  "use strict";
  const KEY = "tsunami-debug-log", MAX = 300;
  let log = [];
  try {
    log = JSON.parse(sessionStorage.getItem(KEY) || "[]");
  } catch (_) {
    log = [];
  }
  let panel, list, lastCode = { t: 0, what: "" }, lastUser = { t: 0, what: "" };
  const now = () => Date.now();
  const describe = (el) => {
    if (!el || !el.tagName) return String(el);
    if (el === document.body) return "body";
    const k = el.dataset && el.dataset.k ? " [" + el.dataset.k.replace(/:[0-9a-f-]{36}/, ":<id>") + "]" : "";
    const text = (el.getAttribute && el.getAttribute("aria-label")) || (el.textContent || "");
    return el.tagName.toLowerCase() +
      (el.className && typeof el.className === "string" ? "." + el.className.split(" ")[0] : "") + k + ' "' +
      text.replace(/\s+/g, " ").trim().slice(0, 24) + '"';
  };
  const where = () =>
    (new Error().stack || "").split("\n").slice(3, 7).map((s) =>
      s.trim().replace(/^at /, "").replace(/https?:\/\/[^/]+\//, "").replace(/\?[^:)]*/, "")
    ).join(" < ");
  const save = () => {
    try {
      sessionStorage.setItem(KEY, JSON.stringify(log.slice(-MAX)));
    } catch (_) { /* full or private */ }
  };
  const note = (what) => {
    const line = new Date().toISOString().slice(11, 23) + "  y=" + Math.round(scrollY) + "  " + what;
    log.push(line);
    if (log.length > MAX) log = log.slice(-MAX);
    save();
    if (list) {
      const li = document.createElement("div");
      li.textContent = line;
      list.appendChild(li);
      while (list.childNodes.length > 60) list.firstChild.remove();
      list.scrollTop = list.scrollHeight;
    }
  };

  note(
    "--- page loaded: " + location.pathname + location.search.replace(/([?&](pay|session_id|checkout)=)[^&]*/g, "$1…") +
      location.hash +
      " | " + navigator.userAgent.replace(/^Mozilla\/5\.0 /, "") + " | window " + innerWidth + "x" + innerHeight +
      " | zoom " +
      (outerWidth && innerWidth ? Math.round(outerWidth / innerWidth * 100) + "%" : "?") + " | pixel ratio " +
      devicePixelRatio +
      " | app.js " +
      /** @type {any} */ (performance.getEntriesByType("resource").find((r) =>
        /\/app\.js$/.test(r.name.split("?")[0])
      ) || {})
        .decodedBodySize +
      " bytes",
  );

  // Scrolls and focus changes the page's own code asks for.
  const wrap = (obj, name, label) => {
    const orig = obj[name];
    if (typeof orig !== "function") return;
    obj[name] = function (...args) {
      const a = args.map((x) => (typeof x === "object" ? JSON.stringify(x) : String(x))).join(", ");
      lastCode = { t: now(), what: label + "(" + a + ")" };
      note(
        "code: " + label + "(" + a + ")" + (this && this.tagName ? " on " + describe(this) : "") + "  from " + where(),
      );
      return orig.apply(this, args);
    };
  };
  wrap(window, "scrollTo", "scrollTo");
  wrap(window, "scroll", "scroll");
  wrap(window, "scrollBy", "scrollBy");
  wrap(Element.prototype, "scrollIntoView", "scrollIntoView");
  wrap(Element.prototype, "scrollTo", "element.scrollTo");
  wrap(HTMLElement.prototype, "focus", "focus");

  // What the person did.
  // Scrolling by wheel, trackpad, touch or keys is the person scrolling, and is not logged. Taps are.
  let lastScrollInput = 0;
  const user = (what) => {
    lastUser = { t: now(), what };
  };
  addEventListener("click", (e) => {
    if (panel && panel.contains(e.target)) return;
    flush();
    const el =
      /** @type {Element} */ (e.target).closest("button, a, summary, input, label, select") || /** @type {Element} */
        (e.target);
    user("tap");
    note(
      "tap: " + describe(el) + (el.getAttribute && el.getAttribute("href") ? " href=" + el.getAttribute("href") : ""),
    );
  }, true);
  addEventListener("keydown", (e) => {
    if (
      /^(Arrow|Page|Home|End| )/.test(e.key) &&
      !/INPUT|TEXTAREA|SELECT/.test(/** @type {any} */ (e.target || {}).tagName)
    ) {
      lastScrollInput = now();
    }
    if (/^(Tab|Enter|Escape)$/.test(e.key)) {
      flush();
      user("key " + e.key);
      note("key: " + e.key);
    }
  }, true);
  addEventListener("wheel", () => {
    lastScrollInput = now();
  }, { capture: true, passive: true });
  addEventListener("touchmove", () => {
    lastScrollInput = now();
  }, { capture: true, passive: true });
  addEventListener("pointerdown", (e) => {
    if (!panel || !panel.contains(e.target)) user("press");
  }, { capture: true, passive: true });
  document.addEventListener("focusin", (e) => {
    if (!panel || !panel.contains(e.target)) note("focus is now on " + describe(e.target));
  }, true);
  addEventListener(
    "hashchange",
    (e) => note("address changed: " + e.oldURL.replace(/^[^#]*/, "") + " → " + location.hash),
  );
  document.addEventListener("visibilitychange", () => note("tab " + document.visibilityState));
  addEventListener("pagehide", () => note("page is unloading (reload or leaving)"));

  // Jumps: the scroll position moving a long way that the person didn't scroll themselves. A movement is the scroll
  // events until 120 ms of quiet; its likely cause is whatever happened just before it started.
  let lastY = scrollY, timer = null, move = null;
  function flush() {
    clearTimeout(timer);
    timer = null;
    if (!move) return;
    const m = move;
    move = null;
    const d = Math.round(lastY - m.from);
    if (Math.abs(d) < 150 || m.scrolling) return;
    note(
      "JUMP " + Math.round(m.from) + " → " + Math.round(lastY) + " (" + (d > 0 ? "down " : "up ") + Math.abs(d) +
        "px): " + m.why,
    );
  }
  addEventListener("scroll", () => {
    if (!move) {
      const t = now();
      const code = t - lastCode.t < 400 ? "right after code: " + lastCode.what : null;
      const person = t - lastUser.t < 1500
        ? "right after a " + lastUser.what + (code ? "" : ", with no code asking for it (the browser moved the page)")
        : null;
      move = {
        from: lastY,
        scrolling: t - lastScrollInput < 400,
        why: [code, person].filter(Boolean).join("; ") || "nothing the page or the person did just before",
      };
    }
    lastY = scrollY;
    clearTimeout(timer);
    timer = setTimeout(flush, 120);
  }, { passive: true });

  const build = () => {
    panel = document.createElement("div");
    panel.setAttribute(
      "style",
      "position:fixed;left:8px;bottom:8px;z-index:50;width:min(560px,calc(100vw - 16px));max-height:40vh;display:flex;flex-direction:column;background:#0b1d2e;color:#e8f1f8;border:2px solid #f5b400;border-radius:10px;font:11px/1.35 ui-monospace,Menlo,monospace;box-shadow:0 4px 20px rgb(0 0 0/.4)",
    );
    panel.id = "debug-panel";
    const bar = document.createElement("div");
    bar.setAttribute(
      "style",
      "display:flex;gap:6px;align-items:center;padding:6px 8px;border-bottom:1px solid #2b4257",
    );
    const title = document.createElement("b");
    title.textContent = "Debug log";
    title.style.flex = "1";
    const btn = (text, fn) => {
      const b = document.createElement("button");
      b.type = "button";
      b.textContent = text;
      b.setAttribute(
        "style",
        "font:600 12px system-ui;padding:4px 10px;border-radius:6px;border:0;background:#f5b400;color:#0b1d2e;cursor:pointer",
      );
      b.onclick = fn;
      return b;
    };
    const copy = btn("Copy log", async () => {
      const text = log.join("\n");
      try {
        await navigator.clipboard.writeText(text);
        copy.textContent = "Copied";
      } catch (_) {
        const ta = document.createElement("textarea");
        ta.value = text;
        document.body.appendChild(ta);
        ta.select();
        document.execCommand("copy");
        ta.remove();
        copy.textContent = "Copied";
      }
      setTimeout(() => {
        copy.textContent = "Copy log";
      }, 2000);
    });
    const clear = btn("Clear", () => {
      log = [];
      save();
      list.replaceChildren();
      note("--- cleared");
    });
    const hide = btn("Hide", () => {
      const shown = list.style.display !== "none";
      list.style.display = shown ? "none" : "block";
      hide.textContent = shown ? "Show" : "Hide";
    });
    bar.append(title, copy, clear, hide);
    list = document.createElement("div");
    list.setAttribute("style", "overflow:auto;padding:6px 8px;white-space:pre-wrap;word-break:break-word");
    list.tabIndex = 0;
    list.setAttribute("role", "log");
    list.setAttribute("aria-label", "Debug log entries");
    for (const line of log.slice(-60)) {
      const li = document.createElement("div");
      li.textContent = line;
      list.appendChild(li);
    }
    panel.append(bar, list);
    document.body.appendChild(panel);
    list.scrollTop = list.scrollHeight;
  };
  if (document.body) build();
  else addEventListener("DOMContentLoaded", build);
})();
