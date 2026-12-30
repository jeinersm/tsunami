// @ts-check
// The curtain: "Hide" in the menu bar turns the whole screen into a plain swim schedule, with no team, names or spots,
// for when someone nearby can see the phone. It stays down through a reload, on this device only, until they tap Back.
//
// It hides the page (.curtained in styles.css) and leaves it as it was, so nothing typed is lost. A few words of script
// in the head of index.html and offline.html hide a page opened with the curtain down before anything shows. The
// practices are the ones saved on this phone by saved-schedule.js. A plain script, so it works even if the app doesn't.
(() => {
  "use strict";
  const DOWN = "tsunami.curtain", SCHEDULE = "tsunami.schedule", SHOWN = 8, root = document.documentElement;
  // A calendar page, in place of the team's icon on a browser tab.
  const ICON = "data:image/svg+xml," + encodeURIComponent(
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"><rect x="3" y="5" width="26" height="24" rx="4" ' +
      'fill="#777"/><rect x="6" y="12" width="20" height="14" rx="1" fill="#fff"/></svg>',
  );
  const icons = /** @type {NodeListOf<HTMLLinkElement>} */ (document.querySelectorAll('link[rel="icon"]'));
  const title = root.dataset.title || document.title, usualIcons = [...icons].map((icon) => icon.href);
  // The phone's status bar: the first one that applies is used.
  const bar = document.createElement("meta");
  bar.name = "theme-color";
  bar.content = "#777777";
  let place = 0, opener = null;

  // Storage can be refused in private browsing. The curtain still works, until a reload.
  function stored(key) {
    try {
      return localStorage.getItem(key);
    } catch (_) {
      return null;
    }
  }
  function remember(down) {
    try {
      if (down) localStorage.setItem(DOWN, "1");
      else localStorage.removeItem(DOWN);
    } catch (_) { /* as above */ }
  }
  function saved() {
    try {
      return JSON.parse(stored(SCHEDULE) || "{}").list || [];
    } catch (_) {
      return [];
    }
  }

  const when = (at, options) =>
    new Intl.DateTimeFormat("en-US", Object.assign({ timeZone: "America/Los_Angeles" }, options)).format(new Date(at));
  const time = (at) => when(at, { hour: "numeric", minute: "2-digit" });
  function line(tag, text) {
    const el = document.createElement(tag);
    el.textContent = text;
    return el;
  }
  // Practices at a pool: never club events, or a pool whose name gives the team away.
  function draw() {
    const box = document.getElementById("curtain");
    if (!box) return;
    const swims = saved().filter((p) => p.pool && !p.cancelled && p.end > Date.now()).slice(0, SHOWN);
    const heading = line("h1", "Swim schedule");
    heading.tabIndex = -1;
    const list = document.createElement("ul");
    for (const p of swims) {
      const item = document.createElement("li");
      item.append(
        line("b", when(p.start, { weekday: "long", month: "long", day: "numeric" })),
        line("span", time(p.start) + " to " + time(p.end)),
        line("span", /tsunami|polo/i.test(p.pool) ? "Pool" : p.pool),
      );
      list.append(item);
    }
    // At the foot of the page, away from where "Hide" was, so a second tap in a hurry doesn't undo the first.
    const back = line("button", "Back");
    back.className = "btn";
    back.addEventListener("click", lift);
    box.replaceChildren(heading, swims.length ? list : line("p", "Nothing scheduled."), back);
    return heading;
  }
  function dress(down) {
    root.classList.toggle("curtained", down);
    document.title = down ? "Swim schedule" : title;
    icons.forEach((icon, i) => icon.href = down ? ICON : usualIcons[i]);
    if (down) document.head.prepend(bar);
    else bar.remove();
  }
  function drop() {
    place = scrollY;
    opener = document.activeElement === document.body ? null : document.activeElement;
    remember(true);
    const heading = draw();
    dress(true);
    scrollTo(0, 0);
    if (heading) heading.focus();
  }
  function lift() {
    remember(false);
    dress(false);
    scrollTo(0, place);
    const button = opener && opener.isConnected ? opener : document.querySelector('[data-k="curtain"]');
    if (button instanceof HTMLElement) button.focus({ preventScroll: true });
  }

  window.TSUNAMI_CURTAIN = { drop };
  if (stored(DOWN)) {
    dress(true);
    addEventListener("DOMContentLoaded", draw);
  }
})();
