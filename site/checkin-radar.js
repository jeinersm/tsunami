// @ts-check
// Coach tools, attendance: players who stopped coming, so someone can send them a message. The database picks them
// (coach_checkin_radar).
import { rpc } from "./supabase-client.js?v=__BUILD__";
import { explain, h, plural, shortDate } from "./view-helpers.js?v=__BUILD__";

// Undefined when an admin has switched the list off, null when it couldn't be loaded.
export const readRadar = () => rpc("coach_checkin_radar").catch((e) => /is off/.test(e.message) ? undefined : null);

export function radarPanel(rows) {
  if (rows === undefined) return null;
  const day = (d) => shortDate(Date.parse(d + "T12:00:00Z"));
  const list = (title, reason, line) => {
    const people = rows.filter((r) => r.reason === reason);
    return [
      h("h3", { text: title + " (" + people.length + ")" }),
      people.length
        ? h(
          "div",
          { class: "list" },
          people.map((r) =>
            h("div", { class: "li" }, h("div", {}, h("b", { text: r.name }), h("small", { text: line(r) })))
          ),
        )
        : h("div", { class: "empty", text: "No one right now." }),
    ];
  };
  return h(
    "section",
    { class: "panel", id: "radar" },
    h("h2", { text: "Check-in radar" }),
    explain(
      "Players who stopped coming and might like a message.",
      "Regulars came at least 8 times in the 8 weeks up to their last practice, and have been away for 30 to 60 days. Newcomers came once, 7 to 60 days ago. Players with a spot coming up, on a break, or with a paused membership are left out. TeamUp practices count up to the last import.",
    ),
    rows
      ? [
        list(
          "Regulars",
          "regular",
          (r) => "Last came " + day(r.last_on) + " · " + plural(r.times, "practice") + " in the 8 weeks before",
        ),
        list("Newcomers", "newcomer", (r) => "Came once, on " + day(r.last_on)),
      ]
      : h("div", { class: "empty", text: "Couldn't load this list. Check your connection and reload the page." }),
  );
}
