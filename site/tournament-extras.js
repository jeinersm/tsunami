// @ts-check
// Tournament extras: divisions, USA Water Polo Silver, volunteer shifts and travel.
// An admin enables extras in Setup, Features.
import { featureOn } from "./app-state.js?v=__BUILD__";
import { rpc } from "./supabase-client.js?v=__BUILD__";
import { h, plural } from "./view-helpers.js?v=__BUILD__";

const DIVISIONS = {
  competitive: "Competitive",
  intermediate: "Intermediate",
  rec: "Rec",
  wtnb: "Women, trans and nonbinary (WTNB)",
};
const WTNB_ABOUT = "If you're a woman, trans or nonbinary, the WTNB division is for you.";
const WTNB_GAME = "There might be a game for women, trans and nonbinary (WTNB) players.";
// How far away it is decides whether players are asked about rides, housing or both.
const asksRides = (x) => x.trip === "near" || x.trip === "drive";
const asksHousing = (x) => x.trip === "drive" || x.trip === "far";
const field = (label, input) => h("label", { class: "f" }, label, input);
// A menu for one of the player's choices. It writes the choice to mine, so it stays while the page redraws around a save.
const pick = (mine, key, options) =>
  h(
    "select",
    {
      onchange: (e) => {
        mine[key] = e.target.value;
      },
    },
    options.map(([v, text]) => h("option", { value: v, text, selected: v === (mine[key] || "") })),
  );
const stage = (answer, status) => status === "spot" ? "Tsunami spot" : answer === "maybe" ? "Interested" : "Waitlist";

// What the player sees and chooses, under their answer.
export function myExtras(tournament, x, act) {
  if (!x) return null;
  const { mine } = x, answered = ["in", "maybe"].includes(tournament.my_answer);
  const short = x.volunteer_shifts - (mine.shifts || 0);
  const notes = [
    x.note ? h("p", { text: x.note }) : null,
    x.divisions.length ? h("p", { text: "Divisions: " + x.divisions.map((d) => DIVISIONS[d]).join(", ") }) : null,
    x.divisions.includes("wtnb") ? h("p", { text: WTNB_ABOUT }) : null,
    x.divisions.length > 1
      ? h(
        "p",
        {},
        "Not sure which team is for you? ",
        featureOn("member_feedback") ? h("a", { href: "#feedback", text: "Ask us." }) : "Ask us.",
      )
      : null,
    x.wtnb_game ? h("p", { text: WTNB_GAME }) : null,
    x.silver_needed
      ? h("p", {
        text: "Needs a USA Water Polo Silver membership or higher. " +
          (mine.silver
            ? "Yours is on file."
            : mine.silver === false
            ? "The club's list shows a lower level for you, so upgrade before you register."
            : "The club's list doesn't show your level yet, so check it with USA Water Polo."),
      })
      : null,
    x.volunteer_shifts
      ? h("p", {
        text: "Players work " + plural(x.volunteer_shifts, "volunteer shift") + " this year. " +
          (short > 0 ? "You have " + short + " to go." : "You're done."),
      })
      : null,
  ].filter(Boolean);
  if (!answered || (!x.divisions.length && !x.trip && !x.wtnb_game)) return notes;
  const division = pick(mine, "division", [["", "No preference"], ...x.divisions.map((d) => [d, DIVISIONS[d]])]);
  const ride = pick(mine, "ride", [["", "I'm set"], ["need", "I need a ride"], ["offer", "I can drive others"]]);
  const housing = pick(mine, "housing", [
    ["", "I'm set"],
    ["need", "I need a place to stay"],
    ["offer", "I can host or share a room"],
  ]);
  const teamHousing = pick(mine, "team_housing", [["", "Not answered"], ["yes", "Yes"], ["maybe", "Maybe"], [
    "no",
    "No",
  ]]);
  const game = h("input", {
    type: "checkbox",
    checked: !!mine.wtnb_game,
    onchange: (e) => {
      mine.wtnb_game = e.target.checked;
    },
  });
  return [
    ...notes,
    h(
      "details",
      { class: "gaps", "data-k": "extras:" + tournament.id },
      h("summary", { text: x.wtnb_game ? "Your choices" : x.trip ? "Your division and travel" : "Your division" }),
      x.divisions.length ? field("Division", division) : null,
      x.wtnb_game
        ? h("label", { class: "check" }, game, h("span", { text: "I'd like to play in the WTNB game" }))
        : null,
      asksRides(x) ? field("Ride", ride) : null,
      asksHousing(x) ? [field("Interested in team housing?", teamHousing), field("Housing", housing)] : null,
      h(
        "div",
        { class: "row end" },
        h("button", {
          class: "btn",
          type: "button",
          text: "Save choices",
          "aria-label": "Save choices for " + tournament.name,
          onclick: () =>
            act(
              () =>
                rpc("save_my_tournament_extras", {
                  p_tournament: tournament.id,
                  p_division: x.divisions.length ? division.value || null : null,
                  p_ride: asksRides(x) ? ride.value || null : null,
                  p_housing: asksHousing(x) ? housing.value || null : null,
                  p_wtnb_game: !!x.wtnb_game && game.checked,
                  p_team_housing: asksHousing(x) ? teamHousing.value : null,
                }),
              "Choices saved.",
            ),
        }),
      ),
    ),
  ];
}

// The coach's list shows where players stand and what they need.
export function coachExtras(tournament, x) {
  if (!x?.players?.length) return null;
  const wants = (key, value) => x.players.filter((p) => p[key] === value).map((p) => p.name).join(", ");
  const playing = x.players.filter((p) => p.wtnb_game);
  const line = (title, names) => names ? h("p", {}, h("b", { text: title + ": " }), names) : null;
  return h(
    "details",
    { class: "fold", "data-k": "player-details:" + tournament.id },
    h("summary", { text: "Player details" }),
    h(
      "div",
      { class: "list" },
      x.players.map((p) => {
        const needs = [
          x.silver_needed && !p.silver ? (p.silver === false ? "Needs Silver" : "Silver not confirmed") : null,
          x.volunteer_shifts > (p.shifts || 0) ? p.shifts + " of " + plural(x.volunteer_shifts, "shift") : null,
        ].filter(Boolean);
        return h(
          "div",
          { class: "li" },
          h(
            "span",
            {},
            h("b", { text: p.name }),
            h("small", {
              text: [stage(p.answer, p.status), DIVISIONS[p.division], ...needs].filter(Boolean).join(
                " · ",
              ),
            }),
          ),
        );
      }),
    ),
    x.wtnb_game
      ? line(
        "Would play in a WTNB game (" + playing.length + ")",
        playing.map((p) => p.name).join(", ") || "Nobody yet",
      )
      : null,
    asksRides(x) ? [line("Need a ride", wants("ride", "need")), line("Can drive", wants("ride", "offer"))] : null,
    asksHousing(x)
      ? [
        line("Want team housing", wants("team_housing", "yes")),
        line("Might want team housing", wants("team_housing", "maybe")),
        line("Need housing", wants("housing", "need")),
        line("Can host or share", wants("housing", "offer")),
      ]
      : null,
  );
}

export function extrasForm(tournament, x, act, close, saved) {
  const has = x ||
    { divisions: [], silver_needed: false, volunteer_shifts: 0, trip: null, note: "", wtnb_game: false };
  const check = (text, checked) => {
    const input = h("input", { type: "checkbox", checked });
    return [input, h("label", { class: "check" }, input, h("span", { text }))];
  };
  const divisions = Object.entries(DIVISIONS).map(([k, text]) => [k, ...check(text, has.divisions.includes(k))]);
  const [game, gameRow] = check("Ask who would play in a WTNB game", has.wtnb_game);
  const [silver, silverRow] = check("Players need USA Water Polo Silver or higher", has.silver_needed);
  const trip = h(
    "select",
    {},
    [
      ["", "Don't ask about travel"],
      ["near", "Close by (rides)"],
      ["drive", "Long drive (rides, housing)"],
      ["far", "Too far to drive (housing)"],
    ].map(([v, text]) => h("option", { value: v, text, selected: v === (has.trip || "") })),
  );
  const shifts = h("input", { type: "number", min: 0, max: 10, step: 1, value: has.volunteer_shifts });
  const noteHelpId = "tournament-entry-help-" + tournament.id;
  const note = h("textarea", {
    "aria-describedby": noteHelpId,
    maxLength: 500,
    rows: 3,
    placeholder: "The Olympic Club enters teams by gender. Tell us which team you want to play on.",
  });
  note.value = has.note;
  return h(
    "form",
    {
      class: "panel",
      onsubmit: (event) => {
        event.preventDefault();
        act(async () => {
          await rpc("coach_save_tournament_extras", {
            p_tournament: tournament.id,
            p_divisions: divisions.filter(([, input]) => input.checked).map(([k]) => k),
            p_silver: silver.checked,
            p_shifts: shifts.valueAsNumber || 0,
            p_travel: !!trip.value,
            p_trip: trip.value || null,
            p_note: note.value,
            p_wtnb_game: game.checked,
          });
          saved();
        }, "Extras saved.");
      },
    },
    h("h3", { text: "Divisions and travel" }),
    divisions.map(([, , row]) => row),
    gameRow,
    silverRow,
    field("How far away is it?", trip),
    field("Volunteer shifts each player works this year", shifts),
    field("Note for players (optional)", note),
    h("small", {
      id: noteHelpId,
      class: "muted",
      text: "Say how players enter: on their own with the host, or as a Tsunami team.",
    }),
    h(
      "div",
      { class: "row" },
      h("button", { class: "btn primary", type: "submit", text: "Save extras" }),
      h("button", { class: "btn", type: "button", text: "Cancel", onclick: close }),
    ),
  );
}
