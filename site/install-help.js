// @ts-check
// How to add the app to the Home Screen by hand, for a phone whose browser can't offer it itself: every iPhone and iPad,
// and Android before Chrome has its install box ready. Loaded when "Install The Pod" is tapped (practices-view.js).
import { APP_NAME, copyText, isIOS, modal } from "./app-state.js?v=__BUILD__";
import { add, h } from "./view-helpers.js?v=__BUILD__";

// Apple's own symbols, as they look in Safari.
const DRAWN = {
  Share: [
    "M12 15V3",
    "M8 6.5 12 2.5l4 4",
    "M8.5 10H6.5A1.5 1.5 0 0 0 5 11.5v8A1.5 1.5 0 0 0 6.5 21h11a1.5 1.5 0 0 0 1.5-1.5v-8a1.5 1.5 0 0 0-1.5-1.5h-2",
  ],
  more: ["M5 12h.01", "M12 12h.01", "M19 12h.01"],
  page: ["M5 5h7v5H5Z", "M4 15h16", "M4 20h10"],
  windows: [
    "M8 16H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2v2",
    "M10 8h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2h-8a2 2 0 0 1-2-2v-8a2 2 0 0 1 2-2Z",
  ],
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
        text: "On an iPhone or iPad, " + APP_NAME + " is installed from Safari. Copy the link, then open it in Safari.",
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
    version >= 26 ? ". Don't see it? Tap " : ". Scroll down if you don't see it.",
    version >= 26 ? h("b", { text: "View More" }) : null,
    version >= 26 ? " first." : null,
  );
  const elsewhere = h("p", {
    class: "muted",
    text: "Came here from an email or another app? Copy the link and open it in Safari first.",
  });
  // Since iOS 26, Share is behind a menu: a page icon at the left of the address, or a ⋯ button at the right. It depends
  // on the version and on how someone has set Safari's tabs, and a page can't tell which, so the picture shows both.
  if (iPhone && version >= 26) {
    return [
      h(
        "ol",
        { class: "steps" },
        h(
          "li",
          {},
          "In Safari's bar, tap ",
          icon("page", "the page menu"),
          " left of the address, or ",
          icon("more", "the button with three dots"),
          " right of it.",
        ),
        h("li", {}, "Tap ", h("b", { text: "Share" }), " ", icon("Share"), "."),
        addStep,
        h("li", {}, "Leave ", h("b", { text: "Open as Web App" }), " on, then tap ", h("b", { text: "Add" }), "."),
      ),
      h(
        "div",
        { class: "safari-bar", "aria-hidden": "true" },
        h("span", { text: "‹" }),
        h("span", { class: "address" }, h("span", { class: "here" }, icon("page")), h("span", { text: "Address" })),
        h("span", {}, icon("windows")),
        h("b", { text: "or" }),
        h("span", { text: "‹" }),
        h("span", { text: "Address" }),
        h("span", { class: "here" }, icon("more")),
      ),
      h("p", { class: "muted" }, "See ", icon("Share", "Share"), " in the bar? Tap it, then go to step 3."),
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
    h("h3", { text: "Install " + APP_NAME }),
    ios ? iosSteps() : h("p", {
      text: /Android/.test(agent)
        ? "Open this page in Chrome. Open the ⋮ menu, choose Install and create shortcut or Add to Home screen, then tap Install."
        : "Open your browser’s menu and look for the option to install the app.",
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
