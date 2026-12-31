// @ts-check
// Coach tools, attendance: players who stopped coming in the last year, so a teammate can write to them. The database
// picks them (coach_checkin_radar) and the app sends nothing.
import { modal, S } from "./app-state.js?v=__BUILD__";
import { rpc } from "./supabase-client.js?v=__BUILD__";
import { explain, h, pacificDate, plural, shortDate } from "./view-helpers.js?v=__BUILD__";

// Undefined when an admin has switched the list off, null when it couldn't be loaded.
export const readRadar = () => rpc("coach_checkin_radar").catch((e) => /is off/.test(e.message) ? undefined : null);

const noon = (d) => Date.parse(d + "T12:00:00Z");
const day = (d) => shortDate(noon(d));
const LATELY = 60 * 864e5;
const ANSWERS = { soon: "Coming back soon", not_season: "Not this season", injured: "Injured, but misses the team" };

// First lines to choose from. None of them mentions how long someone has been away.
const OPENERS = [
  "How have you been? I'd love to hear what's new with you.",
  "I was thinking of you today and wanted to say hi. How are things?",
  "There's always a cap for you at the pool. Want to get in the water with us sometime soon?",
];
// Picking a line opens the coach's own email with it filled in, and marks the player as contacted, so that the player
// can answer from the link and no other coach writes too.
function writeTo(r, contacted) {
  const url = (S.settings?.site_url || location.origin).replace(/\/$/, "") + "/#hello";
  const href = (line) =>
    "mailto:" + r.email + "?subject=" + encodeURIComponent("Hi from SF Tsunami") + "&body=" + encodeURIComponent(
      "Hi " + r.name.split(" ")[0] + ",\n\n" + line + "\n\nIf it's easier, you can answer with one tap: " + url +
        "\n\n" + (S.me?.first_name || ""),
    );
  const close = modal([
    h("h3", { text: "Write to " + r.name }),
    h("p", { class: "muted", text: "Choose a first line. You can change the email before you send it." }),
    h(
      "div",
      { class: "list picks" },
      OPENERS.map((line) =>
        h("a", {
          class: "pick",
          href: href(line),
          text: line,
          onclick: () => {
            close();
            contacted();
          },
        })
      ),
    ),
    h("p", { class: "muted", text: "This also marks them as contacted. You can undo that in the list." }),
    h("div", { class: "row end" }, h("button", { class: "btn ghost", text: "Close", onclick: () => close() })),
  ]);
}

export function radarPanel(rows, act, ask) {
  if (rows === undefined) return null;
  const button = (r, text, onclick) =>
    h("button", { class: "btn sm", text, "aria-label": text + ": " + r.name, onclick });
  const contacted = (r, yes) =>
    act(
      () => rpc("staff_mark_contacted", { p_user: r.user_id, p_contacted: yes }),
      yes ? r.name + " is marked as contacted." : r.name + " is marked as not contacted.",
    );
  const noContact = (r, yes) =>
    act(
      () => rpc("staff_set_no_check_ins", { p_user: r.user_id, p_no: yes }),
      yes ? r.name + " won't be suggested again." : r.name + " is back on the list.",
    );
  const asked = async (r) => {
    const sure = await ask(
      "Did " + r.name + " ask not to be contacted?",
      "Coaches will see them under Asked not to be contacted. Any coach can undo this.",
      "Don't contact them",
    );
    if (sure) noContact(r, true);
  };
  const line = (r) =>
    (r.reason === "regular"
      ? "Last came " + day(r.last_on) + " · " + plural(r.times, "practice") + " in the 8 weeks before"
      : "Came once, on " + day(r.last_on)) +
    (r.contacted_on && !r.no_contact
      ? " · Contacted " + (r.contacted_by ? "by " + r.contacted_by + " " : "") + "on " + day(r.contacted_on) +
        (r.answer ? " · Answered: " + ANSWERS[r.answer] : "") +
        (r.wants_socials ? " · Would like to come to socials" : "")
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
              r.email ? button(r, "Email", () => writeTo(r, () => contacted(r, true))) : null,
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
      "Message players who have stopped coming.",
      "Regulars came at least 8 times in the 8 weeks up to their last practice, and have been away for 30 days to a year. Newcomers came once, 7 days to a year ago. The app doesn't send anything. Email opens a message in your own mail with a first line you choose, and marks the player as contacted so another coach doesn't write too. The player can answer with one tap, and their answer shows here. The list leaves out players who have a spot coming up, are on a break, paused their membership or chose not to be contacted. Practices from TeamUp count up to the last import.",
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
