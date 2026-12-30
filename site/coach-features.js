// @ts-check
// Coach tools, Setup, Features: turns optional parts of the app on and off.
import { featureOn } from "./app-state.js?v=__BUILD__";
import { rpc } from "./supabase-client.js?v=__BUILD__";
import { explain, h } from "./view-helpers.js?v=__BUILD__";

// The switches on the Features panel, in groups. A feature gets its entry here in the same change that builds it, so
// every switch shown does something. Its key is in FEATURE_DEFAULTS (app-state.js) and feature_defaults() (database).
export const FEATURES = [
  {
    key: "tiers",
    group: "Practice access",
    name: "Player tiers",
    on: "Admins can put players on a tier, limit an event to certain tiers, and give a tier early signups.",
    off: "The tier screens are hidden. Tiers and event limits set earlier still apply.",
  },
  {
    key: "practice_plans",
    group: "Coaching",
    name: "Practice plans",
    on: "Coaches can plan a practice, and players see the plan on its card.",
    off: "Plans are hidden from everyone. Plans made earlier are kept.",
  },
  {
    key: "incident_reporting",
    group: "Safety and money",
    name: "Safety and conduct page",
    on: "The menu and Account page link to the club's report form, the Center for SafeSport and USA Water Polo.",
    off: "The page and its links are hidden.",
  },
  {
    key: "financial_aid_signpost",
    group: "Safety and money",
    name: "Financial aid note",
    on: "The Account page tells players who to email about a scholarship or a reduced membership.",
    off: "The note is hidden. Discount codes and Complimentary still work.",
  },
  {
    key: "new_player_dropin_cap",
    group: "Safety and money",
    name: "New-player drop-in limit",
    on: "New players need a membership once they reach the drop-in limit set under Safety and new players.",
    off: "New players can book any number of drop-in practices.",
  },
  {
    key: "voting_standing",
    group: "Club administration",
    name: "Voting members",
    on: "Club records lists who can vote and the quorum, with a member register to download.",
    off: "The voting list and member register are hidden.",
  },
  {
    key: "compliance_tracker",
    group: "Club administration",
    name: "Club deadlines",
    on:
      "Club records tracks safety meetings, insurance and coach certifications, and Problems warns before they expire.",
    off: "The deadlines and their warnings are hidden. The dates are kept.",
  },
  {
    key: "club_notices",
    group: "Club administration",
    name: "Pinned announcements",
    on: "Coaches can pin a Team news announcement to the top of Practices.",
    off: "Announcements show on the Team news page only.",
  },
  {
    key: "attrition_radar",
    group: "Coaching",
    name: "Check-in radar",
    on: "The attendance report lists regulars who stopped coming and newcomers who came once.",
    off: "The list is hidden.",
  },
  {
    key: "referee_program",
    group: "Coaching",
    name: "Referee levels",
    on: "Coaches can mark who is learning to referee and who can mentor them, and work out equal quarters.",
    off: "The referee tools are hidden. The levels are kept.",
  },
  {
    key: "club_events",
    group: "Community",
    name: "Club events",
    on: "Members can see club events, say they're going, and take volunteer shifts.",
    off: "The events page is hidden. Events and answers are kept.",
  },
  {
    key: "volunteer_ledger",
    group: "Community",
    name: "Volunteer shifts",
    on: "Coaches record finished shifts. Members see their count on their Account page, and admins get a report.",
    off: "The counts and the report are hidden. The record is kept.",
  },
  {
    key: "off_stripe_ledger",
    group: "Club administration",
    name: "Outside payments",
    on: "Admins can record Zeffy, Venmo, cash and check totals in the Money report and its monthly file.",
    off: "The entries are hidden and left out of the monthly file. They are kept.",
  },
  {
    key: "self_service_pause",
    group: "Membership",
    name: "Membership pauses",
    on: "Members can pause their own membership, within the limits below.",
    off: "Admins pause memberships from Members. Pauses already saved stay.",
  },
  {
    key: "alumni_mode",
    group: "Membership",
    name: "Welcome back steps",
    on: "Players returning after 90 days or a break see what they need to play again in one list.",
    off: "The list is hidden. Players can still set their playing status.",
  },
  {
    key: "waitlist_intake",
    group: "Community",
    name: "New player introductions",
    on: "Players who haven't been to a practice can introduce themselves. Admins read it in Members.",
    off: "The form and the list are hidden. Introductions are kept.",
  },
  {
    key: "tournaments_igla",
    group: "Community",
    name: "Tournament extras",
    on: "Tournaments can have divisions, a USA Water Polo Silver check, volunteer shifts, rides and housing.",
    off: "The extras are hidden. Choices are kept.",
  },
  {
    key: "superlatives",
    group: "Community",
    name: "Season superlatives",
    on: "Coaches can start a vote for awards such as Best Speedo. Only players who say yes can be voted for.",
    off: "The vote and the results are hidden. They are kept.",
  },
  {
    key: "award_jar",
    group: "Community",
    name: "Award jar",
    on:
      "Players write down moments that deserve an award during the year. Admins can read the notes at any time, and coaches in December and January, to pick award names.",
    off: "Players and coaches can't open the award jar. Notes already in it are deleted after January 31.",
  },
];

export function featuresPanel(settings, act) {
  return h(
    "section",
    { class: "panel", id: "features" },
    h("h2", { text: "Features" }),
    explain(
      "Turn optional parts of the app on or off for the whole club.",
      "Turning a feature off hides its screens and stops new changes to it. Everything already saved is kept and comes back when you turn it on again. Each change is listed in Reports, under Activity.",
    ),
    [...new Set(FEATURES.map((f) => f.group))].map((group) => [
      h("h3", { text: group }),
      h(
        "div",
        { class: "list" },
        FEATURES.filter((f) => f.group === group).map((f) => {
          const on = featureOn(f.key, settings);
          return h(
            "div",
            { class: "li fixed" },
            h(
              "div",
              {},
              h(
                "div",
                { class: "row" },
                h("b", { text: f.name }),
                h("span", { class: "chip" + (on ? " good" : ""), text: on ? "On" : "Off" }),
              ),
              h("small", { text: on ? f.on : f.off }),
            ),
            h("button", {
              class: "btn sm",
              text: on ? "Turn off" : "Turn on",
              "aria-label": (on ? "Turn off " : "Turn on ") + f.name.toLowerCase(),
              onclick: () =>
                act(
                  () => rpc("coach_set_features", { p_features: { [f.key]: !on } }),
                  f.name + (on ? " turned off." : " turned on."),
                ),
            }),
          );
        }),
      ),
    ]),
  );
}
