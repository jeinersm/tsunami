// The calendar also supplies the Pacific date ranges for Golden Gate mode.
import { isStaff, S } from "./app-state.js?v=__BUILD__";
import { rpc } from "./supabase-client.js?v=__BUILD__";
import { F, fill, h, money } from "./view-helpers.js?v=__BUILD__";

const calendarDate = (day) =>
  F(new Date(day + "T12:00:00Z"), { weekday: "short", month: "short", day: "numeric", year: "numeric" });

function tournamentForm(tournament, act, close) {
  const name = h("input", { type: "text", required: true, maxLength: 120, value: tournament.name || "" });
  const starts = h("input", { type: "date", required: true, value: tournament.starts_on || "" });
  const ends = h("input", { type: "date", required: true, value: tournament.ends_on || "" });
  const pool = h("input", { type: "text", maxLength: 120, value: tournament.pool_name || "" });
  const price = h("input", {
    type: "number",
    min: 0,
    max: 21474836.47,
    step: 0.01,
    value: tournament.price_cents == null ? "" : (tournament.price_cents / 100).toFixed(2),
  });
  const respond = h("input", { type: "date", value: tournament.response_due_on || "" });
  const pay = h("input", { type: "date", value: tournament.payment_due_on || "" });
  const big = h("input", { type: "checkbox", checked: tournament.is_big });
  const field = (label, input) => h("label", { class: "f" }, label, input);
  return h(
    "form",
    {
      class: "panel",
      onsubmit: (event) => {
        event.preventDefault();
        act(async () => {
          await rpc("coach_save_tournament", {
            p_name: name.value,
            p_starts_on: starts.value,
            p_ends_on: ends.value,
            p_id: tournament.id || null,
            p_pool_name: pool.value || null,
            p_price_cents: price.value ? Math.round(price.valueAsNumber * 100) : null,
            p_response_due_on: respond.value || null,
            p_payment_due_on: pay.value || null,
            p_is_big: big.checked,
          });
        }, () => "Tournament saved.");
      },
    },
    h("h3", { text: tournament.id ? "Edit tournament" : "Add tournament" }),
    field("Tournament name", name),
    h("div", { class: "grid2" }, field("Start date", starts), field("End date", ends)),
    field("Pool (optional)", pool),
    field("Player price in dollars (optional)", price),
    h(
      "div",
      { class: "grid2" },
      field("Reply by (optional)", respond),
      field("Pay by (optional)", pay),
    ),
    h("label", { class: "check" }, big, h("span", { text: "Big tournament" })),
    h("small", { class: "muted", text: "Turns on Golden Gate mode for tournament week." }),
    h(
      "div",
      { class: "row" },
      h("button", { class: "btn primary", type: "submit", text: "Save tournament" }),
      h("button", { class: "btn", type: "button", text: "Cancel", onclick: close }),
    ),
  );
}

export function tournamentsPage(tournaments, act) {
  const editor = h("div", { id: "tournament-editor" });
  const open = (tournament) => {
    fill(editor, tournamentForm(tournament, act, () => fill(editor)));
    editor.querySelector("input").focus();
  };
  return [
    h("a", { class: "link", href: "#practices", text: "← Practices" }),
    h("h2", { class: "page-title", text: "Tournaments" }),
    S.me?.cap_numbers?.length
      ? h(
        "div",
        { class: "cap-pill" },
        h("span", { text: "Your tournament cap picks: " + S.me.cap_numbers.join(", ") }),
        h("a", { class: "link", href: "#account", text: "Change" }),
      )
      : null,
    isStaff()
      ? h("div", { class: "row end" }, h("button", { class: "btn", text: "Add tournament", onclick: () => open({}) }))
      : null,
    editor,
    tournaments.length
      ? h(
        "div",
        { class: "play-list" },
        tournaments.map((tournament) => {
          const dates = calendarDate(tournament.starts_on) +
            (tournament.starts_on === tournament.ends_on ? "" : " to " + calendarDate(tournament.ends_on));
          return h(
            "article",
            { class: "panel" },
            h("h3", { text: tournament.name }),
            h("p", { text: dates }),
            tournament.pool_name ? h("p", { text: tournament.pool_name }) : null,
            tournament.price_cents != null ? h("p", { text: "Player price " + money(tournament.price_cents) }) : null,
            tournament.response_due_on
              ? h("p", { text: "Reply by " + calendarDate(tournament.response_due_on) })
              : null,
            tournament.payment_due_on ? h("p", { text: "Pay by " + calendarDate(tournament.payment_due_on) }) : null,
            isStaff()
              ? h(
                "div",
                { class: "row end" },
                h("button", {
                  class: "btn",
                  text: "Edit",
                  "aria-label": "Edit " + tournament.name,
                  onclick: () => open(tournament),
                }),
              )
              : null,
          );
        }),
      )
      : h("p", { class: "empty", text: "No upcoming tournaments." }),
    scoreDeskGuide(),
  ];
}

function scoreDeskGuide() {
  return h(
    "details",
    { class: "panel" },
    h("summary", { text: "Tournament game day & score desk guide" }),
    h(
      "ul",
      {},
      h(
        "li",
        {},
        h("strong", { text: "Game basics: " }),
        "4 quarters on a countdown clock starting with a mid-pool sprint; contrasting White vs. Dark caps " +
          "(goalie wears red cap #1, backup #1A); 3 personal fouls (E or P) = fouled out for the game.",
      ),
      h(
        "li",
        {},
        h("strong", { text: "Score desk lifeline: " }),
        "Three sections (Remarks, Player Tracking, Team Tracking). Grab TIME on the clock first, then CAP #, " +
          "TEAM (W/B), CODE, and W–B running score. If play moves fast, keep Remarks current — everything else " +
          "can be filled from it.",
      ),
      h(
        "li",
        {},
        h("strong", { text: "The 6 codes: " }),
        "G (normal goal), GE (6-on-5 goal), GP (penalty goal), E (exclusion), P (penalty foul), TO (timeout), " +
          "plus a squiggly line or X's at quarter end. Under Player Tracking, mark E1/P2 (foul + period — tell " +
          "the referee at 3 personal fouls) and I/E/P for goals by period.",
      ),
      h(
        "li",
        {},
        h("strong", { text: "What to skip: " }),
        "Do not log ordinary fouls, turnovers, steals, missed shots, goalie blocks, or cap changes.",
      ),
    ),
  );
}
