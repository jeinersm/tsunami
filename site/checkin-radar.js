// @ts-check
// Coach tools, attendance: players who stopped coming in the last year, so a teammate can write to them. The database
// picks them (coach_checkin_radar) and the app sends nothing.
import { rpc } from "./supabase-client.js?v=__BUILD__";
import { explain, h, pacificDate, plural, shortDate } from "./view-helpers.js?v=__BUILD__";

// Undefined when an admin has switched the list off, null when it couldn't be loaded.
export const readRadar = () => rpc("coach_checkin_radar").catch((e) => /is off/.test(e.message) ? undefined : null);

const noon = (d) => Date.parse(d + "T12:00:00Z");
const day = (d) => shortDate(noon(d));
const LATELY = 60 * 864e5;

export function radarPanel(rows, act, ask) {
  if (rows === undefined) return null;
  const button = (r, text, onclick) =>
    h("button", { class: "btn sm", text, "aria-label": text + ": " + r.name, onclick });
  const contacted = (r, yes) =>
    act(
      () => rpc("staff_mark_contacted", { p_user: r.user_id, p_contacted: yes }),
      yes ? r.name + " is marked as contacted." : "Taken back.",
    );
  const noContact = (r, yes) =>
    act(
      () => rpc("staff_set_no_check_ins", { p_user: r.user_id, p_no: yes }),
      yes ? r.name + " won't be suggested again." : r.name + " is back on the list.",
    );
  const asked = async (r) => {
    const sure = await ask(
      "Did " + r.name + " ask not to be contacted?",
      "They move to Asked not to be contacted, and stay there until you or another coach changes it.",
      "Don't contact them",
    );
    if (sure) noContact(r, true);
  };
  const line = (r) =>
    (r.reason === "regular"
      ? "Last came " + day(r.last_on) + " · " + plural(r.times, "practice") + " in the 8 weeks before"
      : "Came once, on " + day(r.last_on)) +
    (r.contacted_on && !r.no_contact
      ? " · Contacted " + (r.contacted_by ? "by " + r.contacted_by + " " : "") + "on " + day(r.contacted_on)
      : "");
  const list = (people) =>
    h(
      "div",
      { class: "list" },
      people.map((r) =>
        h(
          "div",
          { class: "li" },
          h("div", {}, h("b", { text: r.name }), h("small", { text: line(r) })),
          h(
            "div",
            { class: "row" },
            r.no_contact ? button(r, "Undo", () => noContact(r, false)) : [
              r.email
                ? h("a", {
                  class: "btn sm",
                  href: "mailto:" + r.email,
                  text: "Email",
                  "aria-label": "Email: " + r.name,
                })
                : null,
              r.contacted_on
                ? button(r, "Undo contacted", () => contacted(r, false))
                : button(r, "Mark contacted", () => contacted(r, true)),
              button(r, "Don't contact", () => asked(r)),
            ],
          ),
        )
      ),
    );
  const folded = (key, title, people) =>
    people.length
      ? h(
        "details",
        { class: "more-info", "data-k": "radar-" + key },
        h("summary", { text: title + " (" + people.length + ")" }),
        list(people),
      )
      : null;
  const today = noon(pacificDate(Date.now()));
  const group = (title, reason) => {
    const people = rows.filter((r) => r.reason === reason && !r.no_contact);
    const waiting = people.filter((r) => !r.contacted_on);
    const lately = waiting.filter((r) => today - noon(r.last_on) <= LATELY);
    return [
      h("h3", { text: title + " (" + waiting.length + ")" }),
      lately.length
        ? list(lately)
        : h("div", { class: "empty", text: waiting.length ? "No one in the last two months." : "No one right now." }),
      folded(reason + "-longer", title + " away longer than two months", waiting.filter((r) => !lately.includes(r))),
      folded(reason + "-contacted", title + " already contacted", people.filter((r) => r.contacted_on)),
    ];
  };
  return h(
    "section",
    { class: "panel", id: "radar" },
    h("h2", { text: "Check-in radar" }),
    explain(
      "Players who stopped coming in the last year and might like a message from you.",
      "Regulars came at least 8 times in the 8 weeks up to their last practice, and have been away for 30 days or more. Newcomers came once, at least 7 days ago. Write the message yourself, then mark them as contacted so nobody writes twice. Players with a spot coming up, on a break, with a paused membership, or who chose not to be contacted are left out. TeamUp practices count up to the last import.",
    ),
    rows
      ? [
        group("Regulars", "regular"),
        group("Newcomers", "newcomer"),
        folded("no", "Asked not to be contacted", rows.filter((r) => r.no_contact)),
      ].flat()
      : h("div", { class: "empty", text: "Couldn't load this list. Check your connection and reload the page." }),
  );
}
