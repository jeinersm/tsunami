// @ts-check
// The curtain: "Hide" in the menu bar turns the whole screen into a plain swim schedule, with no team, names or spots,
// for when someone nearby can see the phone. It stays down through a reload, on this device only, until they tap Back.
//
// It hides the page (.curtained in styles.css) and leaves it as it was, so nothing typed is lost. A few words of script
// in the head of index.html and offline.html hide a page opened with the curtain down before anything shows. The
// practices are the ones saved on this phone by saved-schedule.js.
import { savedSchedule } from "./saved-schedule.js?v=__BUILD__";
import { F, fill, h, tm } from "./view-helpers.js?v=__BUILD__";

const DOWN = "tsunami.curtain", SHOWN = 8, root = document.documentElement;
// A calendar page, in place of the team's icon on a browser tab.
const ICON = "data:image/svg+xml," + encodeURIComponent(
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"><rect x="3" y="5" width="26" height="24" rx="4" ' +
    'fill="#777"/><rect x="6" y="12" width="20" height="14" rx="1" fill="#fff"/></svg>',
);
const icons = /** @type {NodeListOf<HTMLLinkElement>} */ (document.querySelectorAll('link[rel="icon"]'));
const usualIcons = [...icons].map((icon) => icon.href), usualTitle = root.dataset.title || document.title;
// The phone's status bar: the first one that applies is used.
const bar = h("meta", { name: "theme-color", content: "#777777" });
let place = 0, opener = null;

// Storage can be refused in private browsing. The curtain still works, until a reload.
function remember(down) {
  try {
    if (down) localStorage.setItem(DOWN, "1");
    else localStorage.removeItem(DOWN);
  } catch (_) { /* as above */ }
}
// Practices at a pool: never club events, or a pool whose name gives the team away.
function draw() {
  const list = savedSchedule()?.list || [];
  const swims = list.filter((p) => p.pool && !p.cancelled && p.end > Date.now()).slice(0, SHOWN);
  const heading = h("h1", { tabIndex: -1, text: "Swim schedule" });
  fill(
    document.getElementById("curtain"),
    heading,
    swims.length
      ? h(
        "ul",
        {},
        swims.map((p) =>
          h(
            "li",
            {},
            h("b", { text: F(p.start, { weekday: "long", month: "long", day: "numeric" }) }),
            h("span", { text: tm(p.start) + " to " + tm(p.end) }),
            h("span", { text: /tsunami|polo/i.test(p.pool) ? "Pool" : p.pool }),
          )
        ),
      )
      : h("p", { text: "Nothing scheduled." }),
    // At the foot of the page, away from where "Hide" was, so a second tap in a hurry doesn't undo the first.
    h("button", { class: "btn", text: "Back", onclick: lift }),
  );
  return heading;
}
function dress(down) {
  root.classList.toggle("curtained", down);
  document.title = down ? "Swim schedule" : usualTitle;
  icons.forEach((icon, i) => icon.href = down ? ICON : usualIcons[i]);
  if (down) document.head.insertBefore(bar, document.head.firstChild);
  else bar.remove();
}
export function dropCurtain() {
  place = scrollY;
  opener = document.activeElement === document.body ? null : document.activeElement;
  remember(true);
  const heading = draw();
  dress(true);
  scrollTo(0, 0);
  heading.focus();
}
function lift() {
  remember(false);
  dress(false);
  scrollTo(0, place);
  const button = opener?.isConnected ? opener : document.querySelector('[data-k="curtain"]');
  if (button instanceof HTMLElement) button.focus({ preventScroll: true });
}
// The script in the head left the page hidden.
if (root.classList.contains("curtained")) {
  draw();
  dress(true);
}
