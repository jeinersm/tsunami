// How to add Tsunami to the Home Screen by hand, for a phone whose browser can't offer it itself: every iPhone and iPad,
// and Android before Chrome has its install box ready. Loaded when "Install Tsunami" is tapped (practices-view.js).
import { copyText, isIOS, modal } from "./app-state.js?v=__BUILD__";
import { add, h } from "./view-helpers.js?v=__BUILD__";

// Apple's own symbols, as they look in Safari.
const DRAWN = {
  Share: [
    "M12 15V3",
    "M8 6.5 12 2.5l4 4",
    "M8.5 10H6.5A1.5 1.5 0 0 0 5 11.5v8A1.5 1.5 0 0 0 6.5 21h11a1.5 1.5 0 0 0 1.5-1.5v-8a1.5 1.5 0 0 0-1.5-1.5h-2",
  ],
  more: ["M5 12h.01", "M12 12h.01", "M19 12h.01"],
  add: ["M12 8v8", "M8 12h8", "M7 4h10a3 3 0 0 1 3 3v10a3 3 0 0 1-3 3H7a3 3 0 0 1-3-3V7a3 3 0 0 1 3-3Z"],
  down: ["M12 4v16", "M5 13l7 7 7-7"],
};
function icon(name, label) {
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("class", "ios-icon " + name);
  if (label) {
    svg.setAttribute("role", "img");
    svg.setAttribute("aria-label", label);
  } else svg.setAttribute("aria-hidden", "true");
  for (const d of DRAWN[name]) {
    const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
    path.setAttribute("d", d);
    add(svg, path);
  }
  return svg;
}

// Which Safari this is, or null in another browser or inside an app such as Instagram, where Share is somewhere else or
// missing. Safari's own version is the one to read: since iOS 26 the iPhone's is frozen at 18.
export function safariVersion(agent) {
  if (
    !/Safari\//.test(agent) ||
    /CriOS|FxiOS|EdgiOS|OPiOS|OPT\/|GSA\/|DuckDuckGo|Ddg\/|YaBrowser|FBA[NV]|Instagram/.test(agent)
  ) {
    return null;
  }
  return Number(agent.match(/Version\/(\d+)/)?.[1]) || null;
}
// Safari hides its bar as you scroll down. Then nothing sits under the arrow.
function barShowing() {
  const probe = h("div", { class: "bar-probe" });
  add(document.body, probe);
  const showing = innerHeight - probe.offsetHeight < 5;
  probe.remove();
  return showing;
}

function iosSteps() {
  const agent = navigator.userAgent, version = safariVersion(agent), iPhone = /iPhone|iPod/.test(agent);
  if (!version) {
    return [
      h("p", {
        text: "On an iPhone or iPad, Tsunami is installed from Safari. Copy the link, then open it in Safari.",
      }),
    ];
  }
  const addStep = h(
    "li",
    {},
    "Tap ",
    h("b", { text: "Add to Home Screen" }),
    " ",
    icon("add"),
    ". Scroll down if you don't see it.",
  );
  const elsewhere = h("p", {
    class: "muted",
    text: "Came here from an email or another app? Copy the link and open it in Safari first.",
  });
  // Since iOS 26, Share is behind a ⋯ button, unless someone has changed how Safari's tabs look. A page can't tell which.
  if (iPhone && version >= 26) {
    return [
      h(
        "ol",
        { class: "steps" },
        h("li", {}, "Tap ", icon("more", "the button with three dots"), " at the bottom right."),
        h("li", {}, "Tap ", h("b", { text: "Share" }), " ", icon("Share"), "."),
        addStep,
        h("li", {}, "Leave ", h("b", { text: "Open as Web App" }), " on, then tap ", h("b", { text: "Add" }), "."),
      ),
      h(
        "div",
        { class: "safari-bar", "aria-hidden": "true" },
        h("span", { text: "‹" }),
        h("span", { text: location.hostname }),
        h("span", { class: "here" }, icon("more")),
      ),
      h("p", { class: "muted" }, "No three dots? Tap ", icon("Share", "Share"), " in Safari's bar instead."),
      elsewhere,
    ];
  }
  return [
    h(
      "ol",
      { class: "steps" },
      h(
        "li",
        {},
        "Tap ",
        h("b", { text: "Share" }),
        " ",
        icon("Share"),
        iPhone ? " at the bottom of the screen." : " at the top of Safari.",
      ),
      addStep,
      h("li", {}, version >= 26 ? "Leave Open as Web App on, then tap " : "Tap ", h("b", { text: "Add" }), "."),
    ),
    elsewhere,
  ];
}

export function installHelp() {
  const ios = isIOS(), agent = navigator.userAgent;
  const pointing = ios && /iPhone|iPod/.test(agent) && safariVersion(agent) && safariVersion(agent) < 26 &&
    barShowing();
  const close = modal([
    h("h3", { text: "Install Tsunami" }),
    ios ? iosSteps() : h("p", {
      text: /Android/.test(agent)
        ? "Open this page in Chrome. Open the ⋮ menu, choose Install and create shortcut or Add to Home screen, then tap Install."
        : "Open your browser’s menu and look for the option to install this site as an app.",
    }),
    h(
      "div",
      { class: "row end" },
      ios
        ? h("button", {
          class: "btn ghost",
          text: "Copy link",
          onclick: () => copyText(location.origin + location.pathname, "Link copied. Paste it into Safari."),
        })
        : null,
      h("button", { class: "btn", text: "Close", onclick: () => close() }),
    ),
    // The dialog sits right above Safari's bar, whose middle button is Share.
    pointing ? h("div", { class: "share-arrow", "aria-hidden": "true" }, "Share is right here", icon("down")) : null,
  ]);
}
