// @ts-check
// Safety and conduct page (Wave 6, PR 18): where to report a safety or conduct concern. The club's own form is a link
// an admin sets in Setup; the app stores no reports. Turned off with the incident_reporting switch.
import { backToTeam, featureOn, isWaiting, S } from "./app-state.js?v=__BUILD__";
import { cite } from "./sources.js?v=__BUILD__";
import { fill, h } from "./view-helpers.js?v=__BUILD__";

const USAWP_URL = "https://usawaterpolo.org/safesport";
const CENTER_URL = "https://uscenterforsafesport.org/report-a-concern/";
const REPORTS = [
  "Harassment or discrimination of any kind",
  "Unsafe behavior or an injury",
  "Misgendering someone on purpose",
  "Outing someone or sharing their HIV status",
];
// Names, numbers and hours as the city's Office of Transgender Initiatives lists them (read January 1, 2027).
const CITY_URL = "https://www.sf.gov/information--tgnci-emergency-helplines";
const LINES = [
  ["Trans Lifeline", "877-565-8860", "Peer support by and for trans people. Every day, 2 PM to 10 PM."],
  [
    "LGBTQ National Hotline",
    "888-843-4564",
    "LGBTQ peer support for all ages. Monday to Friday, 1 PM to 9 PM, and Saturday, 9 AM to 2 PM.",
  ],
  [
    "Trevor Lifeline",
    "866-488-7386",
    "Crisis support and suicide prevention for LGBTQ young people. Any time, day or night. You can also text START to 678-678.",
  ],
];
// The Center's own helpline, as USA Water Polo lists it (read January 1, 2027).
const HELPLINE = [
  "SafeSport Helpline",
  "866-200-0796",
  "Support after sexual misconduct or abuse. Any time, day or night, and confidential.",
];
/** @param {string[]} line */
const line = ([name, number, about]) =>
  h(
    "div",
    { class: "li" },
    h("div", {}, h("b", { text: name }), h("small", { text: about })),
    h("a", {
      class: "btn sm",
      href: "tel:+1" + number.replaceAll("-", ""),
      text: number,
      "aria-label": "Call " + name + ": " + number,
    }),
  );
const out = (href, text, cls = "btn") => h("a", { class: cls, href, target: "_blank", rel: "noopener", text });

function safetyView() {
  if (!featureOn("incident_reporting")) {
    return [
      backToTeam(),
      h("div", { class: "empty", id: "safety", text: "This page is turned off." }),
    ];
  }
  const club = S.settings?.incident_report_url;
  return [
    backToTeam(),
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
          ? "Talk to a board member you trust, or someone on the Player Development Committee."
          : "Sign in to see the club's report form, or talk to a board member.",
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
      h("p", {
        text:
          "Adults in USA Water Polo have to tell the Center about any sexual misconduct or child abuse they hear of.",
      }),
      cite("USA Water Polo, Mandatory Reporting", USAWP_URL),
      line(HELPLINE),
      h("p", { text: "For other misconduct, and to see who handles what." }),
      out(USAWP_URL, "USA Water Polo reporting options"),
    ),
    h(
      "section",
      { class: "panel", id: "support-lines" },
      h("h2", { text: "Talk to someone outside the club" }),
      h("p", { text: "The city of San Francisco lists these LGBTQ-friendly hotlines." }),
      LINES.map((x) => line(x)),
      out(CITY_URL, "See the city's list", "link"),
    ),
  ];
}

// Draws the page, unless what it shows is already there: a background refresh then leaves it alone.
let shown = null;
export function showSafety(app, above) {
  const now = JSON.stringify([
    !!S.session,
    isWaiting(),
    featureOn("incident_reporting"),
    featureOn("member_feedback"),
    S.settings?.incident_report_url,
  ]);
  if (document.getElementById("safety") && shown === now) return false;
  shown = now;
  fill(app, ...above.flat().filter(Boolean), ...safetyView());
  return true;
}
