// @ts-check
// Safety and conduct page (Wave 6, PR 18): where to report a safety or conduct concern. The club's own form is a link
// an admin sets in Setup; the app stores no reports. Turned off with the incident_reporting switch.
import { featureOn, S } from "./app-state.js?v=__BUILD__";
import { fill, h } from "./view-helpers.js?v=__BUILD__";

const USAWP_URL = "https://usawaterpolo.org/safesport";
const CENTER_URL = "https://uscenterforsafesport.org/report-a-concern/";
const REPORTS = [
  "Harassment or unsafe behavior",
  "A team injury",
  "Telling other people that someone is gay, trans or living with HIV without their permission",
  "Using the wrong name or pronouns for someone on purpose",
];
// Both are run by LGBTQ people. Their hours change, so the page links to them instead of listing them.
const LINES = [
  ["Trans Lifeline", "+18775658860", "877-565-8860", "https://translifeline.org/hotline/"],
  ["LGBT National Hotline", "+18888434564", "888-843-4564", "https://lgbthotline.org/"],
];
const out = (href, text, cls = "btn") => h("a", { class: cls, href, target: "_blank", rel: "noopener", text });

function safetyView() {
  if (!featureOn("incident_reporting")) {
    return [
      h("a", { href: "#practices", class: "link", text: "← Practices" }),
      h("div", { class: "empty", id: "safety", text: "This page is turned off." }),
    ];
  }
  const club = S.settings?.incident_report_url;
  return [
    h("a", { href: "#practices", class: "link", text: "← Practices" }),
    h("h1", { class: "page-title", id: "safety", text: "Safety and conduct" }),
    h("p", { class: "banner bad", text: "In an emergency, call 911 first." }),
    h(
      "section",
      { class: "panel" },
      h("h2", { text: "Tell the club" }),
      h("p", { text: club ? "Use the club's form to report any of these:" : "You can report any of these:" }),
      h("ul", { class: "plain np-list" }, REPORTS.map((text) => h("li", { text }))),
      club ? null : h("p", {
        text: S.session
          ? "Talk to a coach or board member you trust."
          : "Sign in to see the club's report form, or talk to a coach.",
      }),
      /^https:\/\//i.test(club || "") ? out(club, "Open the club's report form") : null,
      featureOn("member_feedback")
        ? h(
          "p",
          {},
          "For anything else, send the board your ",
          h("a", { href: "#feedback", text: "questions, comments and concerns" }),
          ".",
        )
        : null,
    ),
    h(
      "section",
      { class: "panel" },
      h("h2", { text: "Report outside the club" }),
      h("p", {
        text: "For sexual misconduct and other abuse. You can report anonymously.",
      }),
      out(CENTER_URL, "Report to the Center for SafeSport"),
      h("p", { text: "For other misconduct, and to see who handles what." }),
      out(USAWP_URL, "USA Water Polo reporting options"),
    ),
    h(
      "section",
      { class: "panel", id: "support-lines" },
      h("h2", { text: "Talk to someone outside the club" }),
      h("p", { text: "These phone lines are free and answered by LGBTQ people." }),
      LINES.map(([name, tel, number, site]) =>
        h(
          "div",
          { class: "li" },
          h("b", { text: name }),
          h(
            "div",
            { class: "row" },
            h("a", { class: "btn sm", href: "tel:" + tel, text: number, "aria-label": "Call " + name + ": " + number }),
            h("a", {
              class: "btn sm",
              href: site,
              target: "_blank",
              rel: "noopener",
              text: "See hours",
              "aria-label": "See hours for " + name,
            }),
          ),
        )
      ),
    ),
  ];
}

// Draws the page, unless what it shows is already there: a background refresh then leaves it alone.
let shown = null;
export function showSafety(app, above) {
  const now = JSON.stringify([
    !!S.session,
    featureOn("incident_reporting"),
    featureOn("member_feedback"),
    S.settings?.incident_report_url,
  ]);
  if (document.getElementById("safety") && shown === now) return false;
  shown = now;
  fill(app, ...above.flat().filter(Boolean), ...safetyView());
  return true;
}
