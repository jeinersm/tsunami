// @ts-check
// A look back on Team news: one picture from an old newsletter, a new one each week. It is from this month in an earlier
// year when there is one. The database gives newsletters only to people who have been to a practice (past_team_news).
import { S } from "./app-state.js?v=__BUILD__";
import { rpc } from "./supabase-client.js?v=__BUILD__";
import { F, h, pacificDate } from "./view-helpers.js?v=__BUILD__";

const WEEK = 7 * 864e5, YEAR = 365 * 864e5;

/** @param {any[]} posts @param {number} now */
export function pickPicture(posts, now) {
  const today = pacificDate(now);
  const all = posts.filter((n) => n.newsletter && !n.hidden && n.posted_on.slice(0, 7) < today.slice(0, 7))
    .flatMap((n) => n.pictures.map((p) => ({ ...p, day: n.posted_on })))
    .sort((a, b) => (a.day + a.id < b.day + b.id ? -1 : 1));
  const month = all.filter((p) => p.day.slice(5, 7) === today.slice(5, 7)), from = month.length ? month : all;
  return from[Math.floor(now / WEEK) % from.length];
}

/** The panel, or null when there is nothing to show. */
export async function lookBack() {
  const now = S.now, p = pickPicture(await rpc("past_team_news") || [], now);
  const data = p && await rpc("news_picture", { p_id: p.id });
  if (!data) return null;
  const at = Date.parse(p.day + "T12:00:00Z"), month = F(at, { month: "long" });
  const when = now - at < YEAR + 31 * 864e5 ? "Last " + month : month + " " + p.day.slice(0, 4);
  return h(
    "section",
    { class: "panel", id: "look-back", "aria-labelledby": "look-back-title" },
    h("h2", { id: "look-back-title", text: when }),
    h(
      "figure",
      null,
      h("img", { alt: p.about, width: p.width, height: p.height, src: "data:image/jpeg;base64," + data }),
    ),
    h("a", { class: "link", href: "#past-news", text: "See the " + month + " newsletter" }),
  );
}
