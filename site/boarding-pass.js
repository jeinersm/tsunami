// @ts-check
// A tournament spot as a boarding pass: the player's team, cap number and first game, once a coach has set the first two
// and the team is published. Also the coach's form for each team's first game (20270106021000). tournaments.js loads it.
import { S } from "./app-state.js?v=__BUILD__";
import { rpc } from "./supabase-client.js?v=__BUILD__";
import { F, h } from "./view-helpers.js?v=__BUILD__";

const teamName = (n) => "Team " + "ABCD"[n - 1];

let games = {};
export async function readFirstGames() {
  games = (await rpc("tournament_first_games").catch(() => null)) || {};
}

// "2027-07-29T09:40" is what the clock says at that pool, so it is written out as it is, in no time zone.
const WALL = /** @type {const} */ ({
  timeZone: "UTC",
  weekday: "short",
  month: "short",
  day: "numeric",
  hour: "numeric",
  minute: "2-digit",
});

// Null until there is a team and a cap, and while a payment is due, since an unpaid spot can still go to someone else.
export function boardingPass(tournament) {
  const { my_status: status, my_team: team, my_cap: cap, my_payment: payment } = tournament;
  if (status !== "spot" || !team || !cap || payment === "due" || payment === "late") return null;
  const game = games[tournament.id]?.[team];
  const line = (name, value) => value ? h("div", {}, h("dt", { text: name }), h("dd", { text: value })) : null;
  return h(
    "section",
    { class: "pass", "aria-label": "Boarding pass for " + tournament.name },
    h(
      "div",
      { class: "pass-main" },
      h("div", { class: "eyebrow", text: "SF Tsunami boarding pass" }),
      h(
        "dl",
        {},
        line("Player", [S.me?.first_name, S.me?.last_name].filter(Boolean).join(" ")),
        line("Team", tournament.team_count > 1 ? teamName(team) : "Tsunami"),
        line("Position", tournament.my_role === "goalie" ? "Goalie" : "Field"),
        line("First game", game ? F(game.at + "Z", WALL) : "Time not set yet"),
        line("Pool", game?.place || tournament.pool_name),
      ),
      game ? h("small", { text: "Local time at the tournament" }) : null,
    ),
    h("div", { class: "pass-stub" }, h("div", { class: "eyebrow", text: "Cap" }), h("b", { text: cap })),
  );
}

export function firstGamesForm(tournament, act, close, saved) {
  const { starts_on: from, ends_on: to, team_count: count } = tournament;
  const field = (text, input) => h("label", { class: "f" }, text, input);
  const rows = Array.from({ length: count }, (_, i) => {
    const team = i + 1, [day, time] = games[tournament.id]?.[team]?.at.split("T") || [];
    return {
      team,
      day: h("input", { type: "date", min: from, max: to, value: day || from }),
      time: h("input", { type: "time", value: time || "" }),
      place: h("input", { type: "text", maxLength: 120, value: games[tournament.id]?.[team]?.place || "" }),
    };
  });
  return h(
    "form",
    {
      class: "panel",
      onsubmit: (event) => {
        event.preventDefault();
        const chosen = rows.filter((row) => row.time.value)
          .map((row) => ({ team: row.team, at: row.day.value + "T" + row.time.value, place: row.place.value }));
        act(async () => {
          await rpc("coach_save_first_games", { p_tournament: tournament.id, p_games: chosen });
          saved();
        }, "First games saved.");
      },
    },
    h("h3", { text: "First games" }),
    h("p", {
      class: "muted",
      text: "For the players' boarding passes. Use local time there.",
    }),
    rows.map((row) =>
      h(
        "fieldset",
        { class: "multi" },
        h("legend", { text: count > 1 ? teamName(row.team) : "Tsunami" }),
        h("div", { class: "grid2" }, field("Date", row.day), field("Start time", row.time)),
        field("Pool or field (optional)", row.place),
      )
    ),
    h("small", { class: "muted", text: "Leave the time empty if you don't know it yet." }),
    h(
      "div",
      { class: "row" },
      h("button", { class: "btn primary", type: "submit", text: "Save first games" }),
      h("button", { class: "btn", type: "button", text: "Cancel", onclick: close }),
    ),
  );
}
