// Safety and conduct page (Wave 6, PR 18): where to report a safety or conduct concern. The club's own form is a link
// an admin sets in Setup; the app stores no reports. Turned off with the incident_reporting switch.
import { featureOn, S } from "./app-state.js?v=__BUILD__";
import { h } from "./view-helpers.js?v=__BUILD__";

const USAWP_URL = "https://usawaterpolo.org/safesport";
const CENTER_URL = "https://uscenterforsafesport.org/report-a-concern/";
const out = (href, text, cls = "btn") => h("a", { class: cls, href, target: "_blank", rel: "noopener", text });

export function safetyView() {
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
      club
        ? h("p", { text: "Use the club's form to report harassment, unsafe behavior or an injury at a team event." })
        : h("p", {
          text: S.session
            ? "Talk to a coach or board member you trust. The club's report form isn't linked here yet."
            : "Sign in to see the club's report form, or talk to a coach or board member you trust.",
        }),
      /^https:\/\//i.test(club || "") ? out(club, "Open the club's report form") : null,
    ),
    h(
      "section",
      { class: "panel" },
      h("h2", { text: "Report outside the club" }),
      h("p", {
        text:
          "The U.S. Center for SafeSport takes reports of sexual misconduct and other abuse in sport. You can report anonymously.",
      }),
      out(CENTER_URL, "Report to the Center for SafeSport"),
      h("p", { text: "USA Water Polo takes reports of other misconduct and explains who handles what." }),
      out(USAWP_URL, "USA Water Polo reporting options"),
    ),
  ];
}
