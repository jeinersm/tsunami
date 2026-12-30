// @ts-check
// Safety and conduct page (Wave 6, PR 18): where to report a safety or conduct concern. The club's own form is a link
// an admin sets in Setup; the app stores no reports. Turned off with the incident_reporting switch.
import { featureOn, S } from "./app-state.js?v=__BUILD__";
import { fill, h } from "./view-helpers.js?v=__BUILD__";

const USAWP_URL = "https://usawaterpolo.org/safesport";
const CENTER_URL = "https://uscenterforsafesport.org/report-a-concern/";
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
      club ? h("p", { text: "Report harassment, unsafe behavior or a team injury on the club's form." }) : h("p", {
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
