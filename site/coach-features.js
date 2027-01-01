// @ts-check
// Club tools, Setup, Features: turns optional parts of the app on and off.
import { featureOn } from "./app-state.js?v=__BUILD__";
import { rpc } from "./supabase-client.js?v=__BUILD__";
import { explain, h } from "./view-helpers.js?v=__BUILD__";

// The switches on the Features panel, in groups. A feature gets its entry here in the same change that builds it, so
// every switch shown does something. Its key is in FEATURE_DEFAULTS (app-state.js) and feature_defaults() (database).
// `about` says what the feature does, for someone who has never seen it. It reads the same whether the switch is on or
// off, so an admin can decide before turning it on.
/** @type {{ key: string, group: string, name: string, about: string }[]} */
export const FEATURES = [
  {
    key: "tiers",
    group: "Practice access",
    name: "Player tiers",
    about:
      "Put players in tiers, limit an event to certain tiers, and let some tiers sign up early. Tiers and limits you've already set still apply while this is off.",
  },
  {
    key: "practice_plans",
    group: "Practices",
    name: "Practice plans",
    about: "The PDC and admins write a plan for a practice, and players can read it on the practice.",
  },
  {
    key: "incident_reporting",
    group: "Safety and money",
    name: "Safety and conduct page",
    about:
      "A page with the club's report form and links to the Center for SafeSport and USA Water Polo. Players open it from the menu or their Account page.",
  },
  {
    key: "member_feedback",
    group: "Community",
    name: "Questions and concerns",
    about:
      "Members can send the board a question, comment or concern, with or without their name. Admins read the messages in Reports.",
  },
  {
    key: "financial_aid_signpost",
    group: "Safety and money",
    name: "Financial aid note",
    about: "A note on the Account page telling players who to email about a scholarship or a cheaper membership.",
  },
  {
    key: "new_player_dropin_cap",
    group: "Safety and money",
    name: "New-player drop-in limit",
    about:
      "New players can book a few drop-in practices, then need a membership. Set the number in the Safety and new players section.",
  },
  {
    key: "voting_standing",
    group: "Club administration",
    name: "Voting members",
    about:
      "Shows admins who can vote at a club meeting and how many people make a quorum. Admins can save the voting list for a meeting and download a list of members. Find it in Club records.",
  },
  {
    key: "compliance_tracker",
    group: "Club administration",
    name: "Club deadlines",
    about:
      "Keeps track of when safety meetings, insurance and coach certifications are due, and warns admins ahead of time. Find it in Club records.",
  },
  {
    key: "cases_to_claude",
    group: "Club administration",
    name: "Player problems to Claude",
    about:
      "Sends each new player problem to Claude, an AI service, to find the cause. The player's name and contact details are taken out first. It also needs a key, which whoever runs the app adds.",
  },
  {
    key: "club_notices",
    group: "Club administration",
    name: "Pinned announcements",
    about: "The PDC and admins can pin an announcement to the top of the Practices page.",
  },
  {
    key: "attrition_radar",
    group: "Practices",
    name: "Check-in radar",
    about:
      "Lists players who used to come often and stopped, and new players who came once, so someone can message them. People stay on the list for a year. Find it in the attendance report.",
  },
  {
    key: "referee_program",
    group: "Practices",
    name: "Referee levels",
    about:
      "The PDC and admins mark who is learning to referee and who can teach them. The app also works out how long each quarter should be so every team plays the same amount.",
  },
  {
    key: "club_events",
    group: "Community",
    name: "Team events",
    about:
      "A page of socials, trips and fundraisers. Members can say they're going, and sign up for shifts at fundraisers.",
  },
  {
    key: "volunteer_ledger",
    group: "Community",
    name: "Volunteer shifts",
    about:
      "The PDC and admins record the volunteer shifts each member has worked. Members see their own total, and admins get a report.",
  },
  {
    key: "off_stripe_ledger",
    group: "Club administration",
    name: "Outside payments",
    about:
      "Admins can add money that came in by Zeffy, Venmo, PayPal, cash or check, so it's counted in the Money report.",
  },
  {
    key: "self_service_pause",
    group: "Membership",
    name: "Membership pauses",
    about:
      "Members can pause their own membership, up to the limits set below. Admins can pause a membership for someone either way.",
  },
  {
    key: "alumni_mode",
    group: "Membership",
    name: "Welcome back steps",
    about: "Shows players coming back after 90 days or a break what they need to do before they play again.",
  },
  {
    key: "comeback_practice",
    group: "Membership",
    name: "Free practice for coming back",
    about:
      "Players who come back after a long break get one free practice. Set who qualifies below. Free practices players already have still work while this is off.",
  },
  {
    key: "waitlist_intake",
    group: "Community",
    name: "Approve new players",
    about:
      "New accounts wait until an admin approves them for practice or bootcamp. Until then they can only open the new player guide and a few other pages. Anyone who has been to a practice gets in without waiting. Find it on the Members page.",
  },
  {
    key: "tournaments_igla",
    group: "Community",
    name: "Tournament extras",
    about:
      "Adds divisions, volunteer shifts, rides, housing and a USA Water Polo Silver membership check to tournaments.",
  },
  {
    key: "board_page",
    group: "Community",
    name: "Meet the board",
    about:
      "A page that shows signed-in players who is on the board. New players also see the board's faces on Practices. Admins fill it in from Team, under Meet the board.",
  },
  {
    key: "superlatives",
    group: "Community",
    name: "Season superlatives",
    about:
      "The team votes on awards such as Best Speedo. The PDC or an admin starts the vote, and players choose whether they can be voted for.",
  },
  {
    key: "award_jar",
    group: "Community",
    name: "Award jar",
    about:
      "Players write down moments that deserve an award during the year, and the notes help pick the end-of-year awards.",
  },
  {
    key: "after_practice",
    group: "Community",
    name: "After practice",
    about:
      "Players with a spot, the PDC and admins can post where people are going after practice, and others can say they're in. Everyone else sees the place and how many are going before they book. Posts are deleted a week after the practice.",
  },
];

export function featuresPanel(settings, act) {
  return h(
    "section",
    { class: "panel", id: "features" },
    h("h2", { text: "Features" }),
    explain(
      "Turn parts of the app on or off for the whole club.",
      "When you turn a feature off, its screens disappear and what people saved is kept for when you turn it back on. Reports, under Activity, shows who turned something on or off.",
    ),
    [...new Set(FEATURES.map((f) => f.group))].map((group) =>
      h(
        "div",
        { class: "setup-part", "data-find": group },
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
                h("small", { text: f.about }),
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
      )
    ),
  );
}
