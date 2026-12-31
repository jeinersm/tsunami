// @ts-check
// Team (#team, The Current): what the team is doing beyond practice, and how to reach the people who run it. It opens
// from the bar on every page. Each part loads by itself, so one that fails only leaves its own row without a line.
import { featureOn, isAdmin, S, sectionTitle } from "./app-state.js?v=__BUILD__";
import { rpc } from "./supabase-client.js?v=__BUILD__";
import { F, h, ms, rowLinks, tm } from "./view-helpers.js?v=__BUILD__";

/** @param {any} settings */
export async function readTeam(settings) {
  const [events, news, chat] = await Promise.all([
    featureOn("club_events", settings) ? rpc("club_events_feed").catch(() => null) : null,
    rpc("team_news_feed").catch(() => null),
    rpc("my_team_chat_link").catch(() => null),
  ]);
  return { events: events || [], news: (news || []).filter((/** @type {any} */ n) => !n.starts_on), chat };
}

/** @param {any} e */
const when = (e) =>
  F(ms(e.starts_at), { weekday: "short", month: "short", day: "numeric" }) + ", " + tm(ms(e.starts_at));

/** @param {any} event */
function nextUp(event) {
  return h(
    "section",
    { class: "panel", id: "team-next", "aria-labelledby": "team-next-title" },
    h("div", { class: "eyebrow", text: "Next up" }),
    h("h3", { id: "team-next-title", text: event.title }),
    h("p", { text: [when(event), event.place].filter(Boolean).join(" · ") }),
    h(
      "div",
      { class: "row between" },
      h("span", {
        class: "muted",
        text: event.my_guests != null
          ? event.count + " going, you included"
          : event.count
          ? event.count + " going"
          : "No one yet",
      }),
      h("a", { class: "btn sm", href: "#events", text: event.my_guests != null ? "See details" : "Say you're going" }),
    ),
  );
}

export function teamPage() {
  const { events, news, chat } = S.team;
  const coming = events.filter((/** @type {any} */ e) => !e.cancelled && ms(e.ends_at) > S.now);
  const [next, after] = coming.filter((/** @type {any} */ e) => ms(e.starts_at) > S.now);
  return [
    sectionTitle("Team", "team"),
    next ? nextUp(next) : null,
    rowLinks("What's happening", [
      featureOn("club_events") && {
        href: "#events",
        title: "Team events",
        desc: after ? "After that: " + after.title + ", " + when(after) : "Socials, trips and fundraisers",
      },
      { href: "#news", title: "Team news", desc: news[0]?.title || "Announcements, and where to find us online" },
      featureOn("superlatives") && {
        href: "#superlatives",
        title: "Season superlatives",
        desc: "Vote for teammates, and see who won",
      },
      featureOn("award_jar") && {
        href: "#award-jar",
        title: "Award jar",
        desc: "Write down a moment that deserves an award",
      },
    ]),
    rowLinks("People", [
      (featureOn("board_page") || isAdmin()) && {
        href: "#board",
        title: "Meet the board",
        desc: "The volunteers who run Tsunami",
      },
      /^https:\/\/chat\.whatsapp\.com\//.test(chat || "") && {
        href: chat,
        title: "Team WhatsApp",
        desc: "Everyone in the chat can see your phone number",
      },
      featureOn("member_feedback") && {
        href: "#feedback",
        title: "Questions, comments and concerns",
        desc: "Write to the board",
      },
      featureOn("incident_reporting") && {
        href: "#safety",
        title: "Safety and conduct",
        desc: "Report something, or find someone to talk to",
      },
    ]),
  ].flat().filter(Boolean);
}
