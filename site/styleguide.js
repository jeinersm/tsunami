// @ts-check
// The style guide (#styleguide): every color, size and part the app is built from, in light and dark, side by side on
// a wide screen. Nothing links to it; it is for whoever changes the look. It holds made-up names only and its buttons
// do nothing. The rules behind it are in docs/design-system.md.
import { playView } from "./plays.js?v=__BUILD__";
import { explain, h, loading, loadingPage, rowLinks } from "./view-helpers.js?v=__BUILD__";

const COLORS = [
  "bg",
  "card",
  "foam",
  "line",
  "text",
  "muted",
  "head",
  "wave",
  "primary",
  "buoy",
  "panel",
  "panel2",
  "good",
  "good-bg",
  "warn",
  "warn-bg",
  "bad",
  "bad-bg",
];
const TYPE = [
  ["1", "Labels and badges"],
  ["2", "Small print and small buttons"],
  ["3", "Reading text and fields"],
  ["4", "Names of practices"],
  ["5", "Headings and prices"],
  ["6", "Big moments"],
];
const SPACES = ["1", "2", "3", "4", "5", "6", "7", "8"];
const CORNERS = [["1", "Small parts"], ["2", "Buttons, fields, boxes"], ["3", "Cards"], ["pill", "Badges"]];

const size = (name) => getComputedStyle(document.documentElement).getPropertyValue(name).trim();
const part = (title, ...kids) => h("section", { class: "panel" }, h("h3", { text: title }), ...kids);
const button = (cls, text, more) => h("button", { type: "button", class: cls, text, ...more });

// Made up: the club's plays are never in this public code.
const EXAMPLE_PLAY = {
  title: "An example play",
  kind: "steps",
  body: {
    steps: [
      { say: "1 has the ball.", at: { 1: [120, 295], 2: [520, 255], X1: [180, 245] }, ball: [146, 305] },
      {
        say: "1 passes to 2, who shoots.",
        at: { 1: [200, 265], 2: [440, 195], X1: [240, 225] },
        ball: [226, 275],
        line: [[226, 275], [430, 215], [360, 45]],
        shooter: "2",
        jobs: { 2: "Shoot." },
      },
    ],
  },
};

function parts() {
  const field = (label, control) => h("label", { class: "f" }, label, control);
  return [
    part(
      "Colors",
      h(
        "div",
        { class: "swatches" },
        COLORS.map((name) =>
          h(
            "div",
            {},
            h("span", { class: "swatch", style: "background:var(--" + name + ")" }),
            h("small", { text: name }),
          )
        ),
      ),
    ),
    part(
      "Text sizes",
      ...TYPE.map(([n, use]) =>
        h("p", { style: "font-size:var(--fs-" + n + ")", text: use + " · " + size("--fs-" + n) })
      ),
    ),
    part(
      "Spaces",
      ...SPACES.map((n) =>
        h(
          "div",
          { class: "row" },
          h("span", { class: "ruler", style: "width:var(--sp-" + n + ")" }),
          h("small", { text: "sp-" + n + " · " + size("--sp-" + n) }),
        )
      ),
    ),
    part(
      "Corners",
      h(
        "div",
        { class: "swatches" },
        CORNERS.map(([n, use]) =>
          h(
            "div",
            {},
            h("span", { class: "swatch", style: "border-radius:var(--r-" + n + ")" }),
            h("small", { text: use }),
          )
        ),
      ),
    ),
    part(
      "Buttons",
      h(
        "div",
        { class: "row" },
        button("btn primary", "Main button"),
        button("btn", "Plain"),
        button("btn ghost", "Quiet"),
        button("btn danger", "Can't be undone"),
      ),
      h(
        "div",
        { class: "row" },
        button("btn sm", "Small"),
        button("btn", "Chosen", { "aria-pressed": "true" }),
        button("btn", "Not now", { disabled: true }),
        button("linkish", "Link"),
      ),
      h("p", { class: "muted", text: "One main button to a screen, for the most urgent thing on it." }),
    ),
    part(
      "Badges",
      h(
        "div",
        { class: "tags" },
        h("span", { class: "chip", text: "Plain" }),
        h("span", { class: "chip good", text: "✓ You're in" }),
        h("span", { class: "chip warn", text: "Waitlist #2" }),
        h("span", { class: "chip bad", text: "Payment failed" }),
        h("span", { class: "chip blue", text: "Open" }),
      ),
      h(
        "div",
        { class: "filters" },
        button("fchip", "Chosen filter", { "aria-pressed": "true" }),
        button("fchip", "Filter", { "aria-pressed": "false" }),
      ),
    ),
    part(
      "Messages",
      h("div", { class: "banner", text: "Something to finish. Held until 11:00 AM." }),
      h("div", { class: "banner bad" }, h("span", { text: "Something went wrong, and what to do about it." })),
      h("div", { class: "banner ok", text: "It worked." }),
      h("div", { class: "banner info", text: "Good to know." }),
      h(
        "div",
        { class: "need" },
        h("div", {}, h("b", { text: "Action needed." }), " ", "What, and by when."),
        button("btn sm", "Do it"),
      ),
      h("div", { class: "toast", text: "Saved." }),
      h("div", { class: "empty", text: "Nothing here yet." }),
      explain("One line about what this is.", "The rest, for whoever wants it."),
    ),
    part(
      "Fields",
      field("Name", h("input", { value: "Robin Example" })),
      field("Email", h("input", { value: "robin@", "aria-invalid": "true", "aria-describedby": "guide-fault" })),
      h("div", { class: "fault banner bad", id: "guide-fault" }, h("span", { text: "Enter an email address." })),
      field("Position", h("select", {}, h("option", { text: "Field" }), h("option", { text: "Goalie" }))),
      h("label", { class: "check" }, h("input", { type: "checkbox", checked: true }), h("span", { text: "I agree" })),
    ),
    part("A play", playView(EXAMPLE_PLAY)),
    part(
      "Rows that open a page",
      ...rowLinks("In the water", [
        { href: "#styleguide", title: "What it is", desc: "What you find there, in a few words" },
        { href: "#styleguide", title: "Another page" },
      ]),
    ),
    part("Loading", loadingPage("Loading practices…", { rows: false }), loading("Loading members…")),
    part(
      "Numbers and lists",
      h(
        "div",
        { class: "stat" },
        [["36", "a week"], ["12", "a session"], ["92%", "full"]].map(([n, t]) =>
          h("div", {}, h("b", { text: n }), h("span", { text: t }))
        ),
      ),
      h(
        "div",
        { class: "list" },
        ["Robin E.", "Sam P."].map((name) =>
          h(
            "div",
            { class: "li" },
            h("div", {}, h("b", { text: name }), h("small", { text: "Field" })),
            button("btn sm", "Edit"),
          )
        ),
      ),
    ),
    h(
      "section",
      { class: "card" },
      h(
        "div",
        { class: "head" },
        h(
          "div",
          { class: "date" },
          h("span", { class: "d", text: "Thu" }),
          h("span", { class: "n", text: "14" }),
          h("span", { class: "d", text: "Jan" }),
        ),
        h(
          "div",
          {},
          h("h3", { text: "Example Pool" }),
          h("div", { class: "t", text: "6:45–8:30 PM" }),
          h("div", { class: "a", text: "1 Example Street" }),
        ),
        h("span", { class: "chip good", text: "✓ You're in" }),
      ),
      h(
        "div",
        { class: "spot" },
        h("div", { class: "eyebrow", text: "Your spot" }),
        h(
          "div",
          { class: "tiles" },
          [["Field", "tile you", "12/28"], ["Goalies", "tile", "2/4"]].map(([name, cls, count]) =>
            h(
              "div",
              { class: cls },
              h("span", { class: "l" }, name),
              h("b", { text: count }),
              h("span", { class: "bar" }, h("i", { style: "width:" + (name === "Field" ? 43 : 50) + "%" })),
            )
          ),
        ),
        h("div", { class: "acts" }, button("btn", "Plain"), button("btn out", "Cancel spot")),
      ),
    ),
    h(
      "section",
      { class: "card" },
      h(
        "details",
        { class: "fold" },
        h(
          "summary",
          {},
          h("span", {}, h("b", { text: "A row that opens" }), h("small", { text: "How things stand now" })),
        ),
        h("div", { class: "fold-body" }, h("p", { text: "What is inside." })),
      ),
    ),
  ];
}

export function styleguideView() {
  const side = (mode, title) =>
    h("div", { class: "guide-side", "data-theme": mode }, h("h2", { text: title }), ...parts());
  return [
    h("a", { href: "#practices", class: "link", text: "← Practices" }),
    h("div", { class: "guide" }, side("light", "Light"), side("dark", "Dark")),
  ];
}
