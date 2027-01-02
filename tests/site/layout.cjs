// Layout checks, run at the end of every scenario with LAYOUT=1 node tests/site/smoke.cjs:
// nothing moves while you read (during loads, and when a screen redraws), and no screen breaks with very long names,
// on a 320-pixel phone, or with text half as big again.

const TOLERANCE = 2; // pixels

// Runs in the page from the start: every time the browser itself reports that something on screen moved, without a tap
// or a key press just before.
function watchShifts() {
  window.__shifts = [];
  const describe = (el) =>
    el.tagName.toLowerCase() + (el.id ? "#" + el.id : "") +
    [...el.classList].map((c) => "." + c).join("") +
    ' "' + (el.textContent || "").replace(/\s+/g, " ").trim().slice(0, 40) +
    '"';
  new PerformanceObserver((list) => {
    for (const entry of list.getEntries()) {
      if (entry.hadRecentInput) continue;
      for (const { node, previousRect: a, currentRect: b } of entry.sources) {
        // Up or down only: a number that gains a digit may nudge the words after it.
        const moved = Math.abs(a.top - b.top);
        if (moved <= 2 || !a.width || !b.width || !node) continue;
        const el = node.nodeType === 1 ? node : node.parentElement;
        if (el && !el.closest("#debug-panel")) {
          window.__shifts.push(
            `${location.hash || "#"} ${describe(el)} moved ${
              Math.round(moved)
            }px`,
          );
        }
      }
    }
  }).observe({ type: "layout-shift", buffered: true });
}

// Runs in the page from the start: fake-supabase.js passes every answer through this. Once a test asks, each name,
// email, title, address and note comes back long: a hyphenated name with accents and emoji, words with no place to break.
function longAnswers() {
  const FIRST = "Maximiliana-José Zoë 🤽🏽‍♀️",
    LAST = "Wolfeschlegelsteinhausenbergerdorff-Núñez";
  const longer = (key, value) => {
    if (key === "first_name") return FIRST;
    if (key === "last_name") return LAST;
    if (/email$/.test(key)) {
      return "maximiliana.wolfeschlegelsteinhausenbergerdorff@averylongdomainname.example.test";
    }
    if (/(^|_)name$/.test(key)) return value + " " + FIRST + " " + LAST;
    if (/(^|_)(title|address)$/.test(key)) {
      return value + " and Donaudampfschifffahrtsgesellschaft Natatorium";
    }
    if (/(^|_)notes?$/.test(key)) {
      return value + " " + "Überraschungsschwimmbadbesichtigung ".repeat(4);
    }
    return value;
  };
  window.__long = (data) => {
    if (!window.__LONG || data == null) return data;
    return JSON.parse(
      JSON.stringify(data),
      (key, value) =>
        typeof value === "string" && value ? longer(key, value) : value,
    );
  };
}

// Where every piece of text and every control on screen is.
const positions = (page) =>
  page.evaluate(() => {
    const seen = new Map(), at = [];
    for (const el of document.querySelectorAll("#app *, header.top *")) {
      const own = [...el.childNodes].some((n) =>
        n.nodeType === 3 && n.nodeValue.trim()
      );
      if (!own && !el.matches("button, input, select, textarea, img")) continue;
      const key = el.tagName + " " +
        (el.id || el.dataset.k ||
          el.textContent.replace(/\s+/g, " ").trim().slice(0, 60));
      const n = (seen.get(key) || 0) + 1;
      seen.set(key, n);
      const r = el.getBoundingClientRect();
      if (r.width && r.bottom > 0 && r.top < innerHeight) {
        at.push([key + " #" + n, r.top, r.left]);
      }
    }
    return at;
  });

// The page fetches and redraws when it comes back into view. Done once the calls that makes have stopped.
async function redraw(page) {
  await page.evaluate(async () => {
    const frame = () => new Promise((r) => requestAnimationFrame(r));
    Object.defineProperty(document, "visibilityState", {
      value: "visible",
      configurable: true,
    });
    document.dispatchEvent(new Event("visibilitychange"));
    for (let last = -1, still = 0; still < 5; await frame()) {
      still = window.__CALLS.length === last ? still + 1 : 0;
      last = window.__CALLS.length;
    }
  });
}

async function movedByRedraw(page) {
  // Let a smooth scroll the scenario started come to rest.
  await page.evaluate(async () => {
    for (
      let last = -1, still = 0;
      still < 5;
      await new Promise((r) => requestAnimationFrame(r))
    ) {
      still = scrollY === last ? still + 1 : 0;
      last = scrollY;
    }
  });
  await redraw(page); // takes in whatever the scenario changed last, so the next one has nothing new to show
  await page.evaluate(() =>
    scrollTo({
      top: document.documentElement.scrollHeight / 3,
      behavior: "instant",
    })
  );
  const before = new Map(
    (await positions(page)).map(([key, ...at]) => [key, at]),
  );
  await redraw(page);
  const moved = [];
  for (const [key, top, left] of await positions(page)) {
    const old = before.get(key);
    const by = old
      ? Math.max(Math.abs(old[0] - top), Math.abs(old[1] - left))
      : 0;
    if (by > TOLERANCE) moved.push(`${key} moved ${Math.round(by)}px`);
  }
  return moved.slice(0, 3);
}

// What is wrong with the screen as it is now: text off the screen, cut off or out of its box, controls on top of each
// other, or nothing at all.
const broken = (page) =>
  page.evaluate(() => {
    const found = new Set();
    const describe = (el) =>
      el.tagName.toLowerCase() + (el.id ? "#" + el.id : "") +
      [...el.classList].map((c) => "." + c).join("") + ' "' +
      (el.textContent || el.value || "").replace(/\s+/g, " ").trim().slice(
        0,
        40,
      ) + '"';
    const root = document.querySelector("#modal .back") || document.body;
    if (
      !root.innerText.trim() || !document.querySelector("#app").innerText.trim()
    ) found.add("blank screen");
    const shown = (el) =>
      el.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true });
    const skip = "script, style, .sr, #toast, #debug-panel";
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const el = node.parentElement;
      // The account button shortens a long name on purpose: its menu and the Account page give it in full.
      if (
        !node.nodeValue.trim() || el.closest(skip) || el.closest(".mebtn .n") ||
        !shown(el)
      ) continue;
      // Kept for screen readers only, the way .sr does it (a heading that repeats the name of its row on Account).
      if (getComputedStyle(el).clip === "rect(0px, 0px, 0px, 0px)") continue;
      const range = document.createRange();
      range.selectNodeContents(node);
      const box = range.getBoundingClientRect();
      if (!box.width) continue;
      const scrolls = el.closest(".scrollx");
      if (!scrolls && (box.right > innerWidth + 1 || box.left < -1)) {
        found.add("off the screen: " + describe(el));
      }
      for (let up = el; up && up !== document.body; up = up.parentElement) {
        const style = getComputedStyle(up), r = up.getBoundingClientRect();
        if (style.display === "inline") continue;
        // A chart places its labels around its bars, so they are held to the edges of the whole chart.
        if (up.parentElement.closest(".chart")) continue;
        if (style.overflowX === "auto" || style.overflowX === "scroll") break;
        const past = box.right > r.right + 1 || box.left < r.left - 1;
        const under = style.overflowY === "hidden" &&
          (box.bottom > r.bottom + 1 || box.top < r.top - 1);
        if (past || under) {
          found.add(
            (style.overflowX === "visible" ? "out of its box: " : "cut off: ") +
              describe(el),
          );
          break;
        }
      }
    }
    // A long label must not squeeze the tick box beside it.
    for (
      const box of root.querySelectorAll(
        "input[type=checkbox], input[type=radio]",
      )
    ) {
      const { width, height } = box.getBoundingClientRect();
      if (shown(box) && Math.abs(width - height) > 0.5) {
        found.add(
          `squeezed to ${Math.round(width)}x${Math.round(height)}: ${
            describe(box.closest("label") || box)
          }`,
        );
      }
    }
    for (const chart of root.querySelectorAll(".chart")) {
      const labels = [...chart.querySelectorAll(".xl span, .ytick")].filter((
        el,
      ) => el.textContent && shown(el)).map(
        (el) => {
          const range = document.createRange();
          range.selectNodeContents(el);
          return [el, range.getBoundingClientRect()];
        },
      );
      for (const [i, [el, a]] of labels.entries()) {
        for (const [other, b] of labels.slice(i + 1)) {
          if (
            Math.min(a.right, b.right) - Math.max(a.left, b.left) > 0 &&
            Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 2
          ) {
            found.add(
              `chart labels on top of each other: ${describe(el)} and ${
                describe(other)
              }`,
            );
          }
        }
      }
    }
    const controls = [
      ...root.querySelectorAll(
        "button, a[href], input, select, textarea, summary",
      ),
    ].filter((el) => {
      if (!shown(el) || el.closest(".btn.upload")) return false;
      for (let up = el; up; up = up.parentElement) {
        if (
          /fixed|sticky/.test(getComputedStyle(up).position) &&
          !up.matches("#modal .back")
        ) return false;
      }
      return true;
    });
    const rects = controls.map((el) => [...el.getClientRects()]);
    for (let i = 0; i < controls.length; i++) {
      for (let j = i + 1; j < controls.length; j++) {
        if (
          controls[i].contains(controls[j]) || controls[j].contains(controls[i])
        ) continue;
        const over = rects[i].some((a) =>
          rects[j].some((b) =>
            Math.min(a.right, b.right) - Math.max(a.left, b.left) > 2 &&
            Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 2
          )
        );
        if (over) {
          found.add(
            `on top of each other: ${describe(controls[i])} and ${
              describe(controls[j])
            }`,
          );
        }
      }
    }
    return [...found];
  });

// Every font size in the stylesheet, half as big again.
const largeText = (page) =>
  page.evaluate(() => {
    const visit = (rules) => {
      for (const rule of rules) {
        if (rule.cssRules?.length) visit(rule.cssRules);
        const size = rule.style?.fontSize;
        if (/px$/.test(size || "")) {
          rule.style.fontSize = parseFloat(size) * 1.5 + "px";
        }
      }
    };
    for (
      const sheet of document.styleSheets
    ) if (sheet.href?.startsWith(location.origin)) visit(sheet.cssRules);
  });

// Things that are meant to move, and why.
const MEANT = {
  // Paying takes a row of the "needs you" area above the list away.
  "removing-a-payment-banner-keeps-focus-on-the-same-remaining-signup": [
    "moves by itself",
  ],
  // Someone joins the waitlist, and with a wide font "2/2 · 1 waiting" needs a second line where "2/2" didn't.
  "a-practices-refresh-updates-availability-waitlist-and-roster-counts-together":
    ["moves by itself"],
};

const problems = new Map();
const add = (scenario, kind, items) => {
  if (MEANT[scenario]?.includes(kind)) return;
  for (const item of items) {
    const key = kind + ": " + item;
    if (!problems.has(key)) problems.set(key, new Set());
    problems.get(key).add(scenario);
  }
};

// The text between a section's heading and its content takes at most two lines on a phone. The rest
// goes behind "How this works" (explain() in site/view-helpers.js). Banners, the question a section asks (.ask), and what
// the app is for on the sign-in screen (#welcome) are content.
const longExplanations = (page) =>
  page.evaluate(() => {
    const found = [];
    for (
      const panel of document.querySelectorAll("#app .panel:not(#welcome)")
    ) {
      for (const el of panel.children) {
        if (el.matches("p:not(.banner, .ask, [aria-live])")) {
          const css = getComputedStyle(el),
            padding = parseFloat(css.paddingTop) +
              parseFloat(css.paddingBottom);
          const lines = Math.round(
            (el.getBoundingClientRect().height - padding) /
              parseFloat(css.lineHeight),
          );
          if (lines > 2) {
            found.push(`${lines} lines: "${el.textContent.slice(0, 70)}"`);
          }
        } else if (!el.matches("h2, h3, .more-info, .row:has(h2)")) break;
      }
    }
    return found;
  });

async function checkLayout(page, scenario) {
  add(scenario, "moves by itself", await page.evaluate(() => window.__shifts));
  add(scenario, "moves when the screen redraws", await movedByRedraw(page));
  await page.setViewportSize({ width: 375, height: 667 });
  add(scenario, "explanation before the content", await longExplanations(page));
  // The stand-in for supabase-js gives every name, title and address a long version from here on.
  await page.evaluate(() => {
    window.__LONG = true;
  });
  await page.setViewportSize({ width: 320, height: 640 });
  await redraw(page);
  add(scenario, "320 pixels wide, long names", await broken(page));
  await page.setViewportSize({ width: 390, height: 844 });
  await largeText(page);
  add(scenario, "large text, long names", await broken(page));
}

module.exports = {
  checkLayout,
  layoutProblems: problems,
  longAnswers,
  watchShifts,
};
