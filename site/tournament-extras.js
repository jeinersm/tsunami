// @ts-check
// Tournament extras: divisions, USA Water Polo Silver, volunteer shifts, travel and host confirmation.
// The registration flag records the host's confirmation. An admin enables extras in Setup, Features.
import { rpc } from "./supabase-client.js?v=__BUILD__";
import { h, plural } from "./view-helpers.js?v=__BUILD__";

const DIVISIONS = { competitive: "Competitive", rec: "Rec", wtnb: "Women, trans and nonbinary (WTNB)" };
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
  if (!answered || (!x.divisions.length && !x.travel)) return notes;
  const division = pick(mine, "division", [["", "No preference"], ...x.divisions.map((d) => [d, DIVISIONS[d]])]);
  const ride = pick(mine, "ride", [["", "I'm set"], ["need", "I need a ride"], ["offer", "I can drive others"]]);
  const housing = pick(mine, "housing", [
    ["", "I'm set"],
    ["need", "I need a place to stay"],
    ["offer", "I can host or share a room"],
  ]);
  return [
    ...notes,
    h(
      "details",
      { class: "gaps", "data-k": "extras:" + tournament.id },
      h("summary", { text: x.travel ? "Your division and travel" : "Your division" }),
      x.divisions.length ? field("Division", division) : null,
      x.travel ? [field("Ride", ride), field("Housing", housing)] : null,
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
                  p_ride: x.travel ? ride.value || null : null,
                  p_housing: x.travel ? housing.value || null : null,
                }),
              "Choices saved.",
            ),
        }),
      ),
    ),
  ];
}

// The coach's list shows Tsunami spots and lets staff record a confirmation from the host.
export function coachExtras(tournament, x, act) {
  if (!x?.players?.length) return null;
  const wants = (key, value) => x.players.filter((p) => p[key] === value).map((p) => p.name).join(", ");
  const line = (title, names) => names ? h("p", {}, h("b", { text: title + ": " }), names) : null;
  const spots = x.players.filter((p) => p.status === "spot");
  const confirmed = spots.filter((p) => p.registered).length;
  return h(
    "details",
    { "data-k": "registration:" + tournament.id },
    h("summary", { text: "Host confirmations (" + confirmed + " of " + spots.length + ")" }),
    h("p", {
      class: "muted",
      text: "After the host confirms a player, select Mark host confirmed. Select Undo host confirmed to clear it.",
    }),
    h(
      "div",
      { class: "list" },
      x.players.map((p) => {
        const needs = [
          x.silver_needed && !p.silver ? (p.silver === false ? "Needs Silver" : "Silver not confirmed") : null,
          x.volunteer_shifts > (p.shifts || 0) ? p.shifts + " of " + plural(x.volunteer_shifts, "shift") : null,
        ].filter(Boolean);
        const confirmationAction = p.registered ? "Undo host confirmed" : "Mark host confirmed";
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
          p.status === "spot"
            ? h("button", {
              class: "btn sm" + (p.registered ? " host-confirmed" : ""),
              type: "button",
              text: confirmationAction,
              "aria-label": confirmationAction + " for " + p.name,
              onclick: () =>
                act(
                  () =>
                    rpc("coach_mark_registered", {
                      p_tournament: tournament.id,
                      p_user: p.user_id,
                      p_registered: !p.registered,
                    }),
                  p.registered ? "Host confirmation cleared." : "Host confirmation saved.",
                ),
            })
            : null,
        );
      }),
    ),
    x.travel
      ? [
        line("Need a ride", wants("ride", "need")),
        line("Can drive", wants("ride", "offer")),
        line("Need housing", wants("housing", "need")),
        line("Can host or share", wants("housing", "offer")),
      ]
      : null,
  );
}

export function extrasForm(tournament, x, act, close, saved) {
  const has = x || { divisions: [], silver_needed: false, volunteer_shifts: 0, travel: false, note: "" };
  const check = (text, checked) => {
    const input = h("input", { type: "checkbox", checked });
    return [input, h("label", { class: "check" }, input, h("span", { text }))];
  };
  const divisions = Object.entries(DIVISIONS).map(([k, text]) => [k, ...check(text, has.divisions.includes(k))]);
  const [silver, silverRow] = check("Players need USA Water Polo Silver or higher", has.silver_needed);
  const [travel, travelRow] = check("Ask about rides and housing", has.travel);
  const shifts = h("input", { type: "number", min: 0, max: 10, step: 1, value: has.volunteer_shifts });
  const note = h("textarea", {
    maxLength: 500,
    rows: 3,
    placeholder: "The Olympic Club enters teams by gender. Talk to a coach about which team fits you.",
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
            p_travel: travel.checked,
            p_note: note.value,
          });
          saved();
        }, "Extras saved.");
      },
    },
    h("h3", { text: "Divisions and travel" }),
    divisions.map(([, , row]) => row),
    silverRow,
    travelRow,
    field("Volunteer shifts each player works this year", shifts),
    field("Note for players (optional)", note),
    h(
      "div",
      { class: "row" },
      h("button", { class: "btn primary", type: "submit", text: "Save extras" }),
      h("button", { class: "btn", type: "button", text: "Cancel", onclick: close }),
    ),
  );
}
