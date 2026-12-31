// @ts-check
// The tournaments page: the calendar, each player's answer, and the coach's roster and teams. The database decides who
// has a spot (20261228120000). The calendar also supplies the Pacific date ranges for Golden Gate mode.
import { boardingPass, firstGamesForm, readFirstGames } from "./boarding-pass.js?v=__BUILD__";
import {
  ask,
  isAdmin,
  isStaff,
  leaveFor,
  notificationHelpButton,
  picture,
  refuseIfPaused,
  S,
  sectionTitle,
  whyNoNames,
} from "./app-state.js?v=__BUILD__";
import { newsChoice } from "./club-news.js?v=__BUILD__";
import { similarNote } from "./search-words.js?v=__BUILD__";
import { fn, rpc } from "./supabase-client.js?v=__BUILD__";
import { add, F, fill, h, money, pacificDate, plural } from "./view-helpers.js?v=__BUILD__";

const calendarDate = (day) =>
  F(new Date(day + "T12:00:00Z"), { weekday: "short", month: "short", day: "numeric", year: "numeric" });
const teamName = (n) => "Team " + "ABCD"[n - 1];
const positionName = (role) => (role === "goalie" ? "goalie" : "field player");

// Divisions and travel, while an admin has them switched on. They load alongside the calendar.
let extras = null, extrasPage = null;
export async function readExtras() {
  const firstGames = readFirstGames();
  extras = await rpc("tournament_extras_feed").catch(() => null);
  if (extras) extrasPage = await import("./tournament-extras.js?v=__BUILD__").catch(() => null);
  await firstGames;
}

// Back from Stripe: read the calendar again until the payment shows. The database decides whether it paid for the spot.
let confirming = null, reads = 0, nextRead;
export function paymentReturn(tournaments, refresh, toast) {
  const url = new URL(location.href), id = url.searchParams.get("tournament");
  clearTimeout(nextRead);
  if (!id) return;
  const tournament = tournaments.find((one) => one.id === id), payment = tournament?.my_payment;
  const waiting = payment === "due" || payment === "late";
  if (waiting && ++reads <= 20) {
    confirming = id;
    nextRead = setTimeout(refresh, 2000);
    return;
  }
  confirming = null;
  reads = 0;
  url.searchParams.delete("tournament");
  history.replaceState(null, "", url.pathname + url.search + url.hash);
  if (payment === "paid") toast("You're paid for " + tournament.name + ".");
  else if (waiting) toast("Still confirming your payment. Refresh in a minute; you won't be charged twice.", true);
  else if (payment) {
    toast("Your spot was gone by the time your payment arrived, so we're refunding you in full.", true);
  } else if (!tournament) {
    toast("Couldn't find that tournament on the calendar. Refresh in a minute if you just paid.", true);
  }
}

// The one coach form that is open. The same element goes back in after each redraw, so what was typed survives a save
// that fails.
let editor = null;
addEventListener("hashchange", () => {
  editor = null;
  clearTimeout(nextRead);
  confirming = null;
  reads = 0;
});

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
    value: tournament.price_cents == null || tournament.team_fee_cents ? "" : (tournament.price_cents / 100).toFixed(2),
  });
  const teamFee = h("input", {
    type: "number",
    min: 1,
    max: 100000,
    step: 0.01,
    value: tournament.team_fee_cents ? (tournament.team_fee_cents / 100).toFixed(2) : "",
  });
  const split = h("input", { type: "checkbox", checked: !!tournament.team_fee_cents });
  const respond = h("input", { type: "date", value: tournament.response_due_on || "" });
  const pay = h("input", { type: "date", value: tournament.payment_due_on || "" });
  const refund = h("input", { type: "date", value: tournament.refund_until || "" });
  const spots = (value, max) => h("input", { type: "number", min: 0, max, step: 1, value: value ?? "" });
  const fieldCap = spots(tournament.field_cap, 200), goalieCap = spots(tournament.goalie_cap, 50);
  const teams = h(
    "select",
    {},
    [1, 2, 3, 4].map((n) => h("option", { value: n, text: n, selected: n === (tournament.team_count || 1) })),
  );
  const individualEntry = h("input", { type: "checkbox", checked: tournament.individual_entry });
  const big = h("input", { type: "checkbox", checked: tournament.is_big });
  const field = (label, input) => h("label", { class: "f" }, label, input);
  // One of the two: a price for each player, or what the host charges the club per team.
  const splitChoice = h("label", { class: "check" }, split, h("span", { text: "Split a team cost evenly" }));
  const setPrice = field("Player price in dollars (optional)", price);
  const teamCost = h(
    "div",
    {},
    field("Cost per team in dollars", teamFee),
    h("small", {
      class: "muted",
      text: "Players see an estimated share. When the roster is settled, set the share and they're asked to pay. " +
        "A player who drops out after paying gets their money back if another player takes the spot.",
    }),
  );
  const splitting = () => split.checked && !individualEntry.checked;
  const dates = h("div", { class: "grid2" }, field("Pay by (optional)", pay));
  const refundDate = field("Full refund until (optional)", refund);
  add(dates, refundDate);
  const setPriceNote = h("small", {
    class: "muted",
    text: "Players with a spot can pay once the price and both dates are set. After the refund date, a player who " +
      "drops out gets their money back if another player takes the spot.",
  });
  const showCost = () => {
    refundDate.hidden = setPriceNote.hidden = splitting();
    splitChoice.hidden = individualEntry.checked;
    setPrice.hidden = splitting();
    teamCost.hidden = !splitting();
    teamFee.required = splitting();
    teamFee.disabled = !splitting();
  };
  split.addEventListener("change", showCost);
  individualEntry.addEventListener("change", showCost);
  showCost();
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
            p_price_cents: price.value && !splitting() ? Math.round(price.valueAsNumber * 100) : null,
            p_team_fee_cents: splitting() ? Math.round(teamFee.valueAsNumber * 100) : 0,
            p_response_due_on: respond.value || null,
            p_payment_due_on: pay.value || null,
            p_is_big: big.checked,
            p_field_cap: fieldCap.value ? fieldCap.valueAsNumber : null,
            p_goalie_cap: goalieCap.value ? goalieCap.valueAsNumber : null,
            p_team_count: Number(teams.value),
            p_refund_until: splitting() ? null : refund.value || null,
            p_individual_entry: individualEntry.checked,
          });
          editor = null;
        }, () => "Tournament saved.");
      },
    },
    h("h3", { text: tournament.id ? "Edit tournament" : "Add tournament" }),
    field("Tournament name", name),
    h("div", { class: "grid2" }, field("Start date", starts), field("End date", ends)),
    field("Pool (optional)", pool),
    splitChoice,
    setPrice,
    teamCost,
    dates,
    setPriceNote,
    field("Reply by (optional)", respond),
    h("div", { class: "grid2" }, field("Field spots", fieldCap), field("Goalie spots", goalieCap)),
    h("small", {
      class: "muted",
      text: "Players can answer In, Maybe or Out once the reply date and both spot limits are set.",
    }),
    field("Number of teams", teams),
    h("label", { class: "check" }, individualEntry, h("span", { text: "Players register individually with the host" })),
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

// Give a spot to anyone with an account, whatever they answered.
function addPlayerForm(tournament, act, close) {
  let timer, version = 0, chosen = null;
  const results = h("div", { class: "list" });
  const picked = h("p", { class: "muted", text: "Search for a player by name." });
  const role = h(
    "select",
    {},
    tournament.field_cap ? h("option", { value: "field", text: "Field" }) : null,
    tournament.goalie_cap ? h("option", { value: "goalie", text: "Goalie" }) : null,
  );
  const save = h("button", { class: "btn primary", type: "submit", text: "Give spot", disabled: true });
  const search = h("input", { type: "search", autocomplete: "off", maxLength: 254 });
  search.addEventListener("input", () => {
    clearTimeout(timer);
    const mine = ++version, query = search.value.trim();
    chosen = null;
    save.disabled = true;
    fill(results);
    if (query.length < 2) return;
    timer = setTimeout(async () => {
      const found = await rpc("coach_find_tournament_players", { p_tournament: tournament.id, p_query: query })
        .catch(() => null);
      if (mine !== version || !results.isConnected) return;
      if (!found?.length) {
        const text = found ? "Nobody else matches. They need an account first." : "Couldn't search. Try again.";
        fill(results, h("small", { class: "muted", text }));
        return;
      }
      fill(
        results,
        similarNote(query, found),
        found.map((person) =>
          h(
            "button",
            {
              class: "li pick",
              type: "button",
              onclick: () => {
                chosen = person;
                save.disabled = false;
                fill(results);
                picked.textContent = person.name + (person.email ? " · " + person.email : "");
              },
            },
            h("b", { text: person.name }),
            person.email ? h("small", { text: " " + person.email }) : null,
          )
        ),
      );
    }, 180);
  });
  return h(
    "form",
    {
      class: "panel",
      onsubmit: (event) => {
        event.preventDefault();
        if (!chosen) return;
        act(async () => {
          await rpc("coach_give_tournament_spot", {
            p_tournament: tournament.id,
            p_user: chosen.id,
            p_role: role.value,
          });
          editor = null;
        }, () => chosen.name + " has a spot.");
      },
    },
    h("h3", { text: "Add a player" }),
    h("label", { class: "f" }, "Player", search),
    results,
    picked,
    h("label", { class: "f" }, "Position", role),
    h("small", { class: "muted", text: "This works even if the roster is full. They get an email." }),
    h("div", { class: "row" }, save, h("button", { class: "btn", type: "button", text: "Cancel", onclick: close })),
  );
}

function teamsForm(tournament, roster, act, close) {
  const picks = roster.map((player) => {
    const select = h(
      "select",
      {},
      h("option", { value: "", text: "No team" }),
      Array.from(
        { length: tournament.team_count },
        (_, i) => h("option", { value: i + 1, text: teamName(i + 1), selected: player.team === i + 1 }),
      ),
    );
    return { player, select };
  });
  return h(
    "form",
    {
      class: "panel",
      onsubmit: (event) => {
        event.preventDefault();
        const teams = {};
        for (const { player, select } of picks) {
          const team = select.value ? Number(select.value) : null;
          if (team !== player.team) teams[player.user_id] = team;
        }
        act(async () => {
          if (Object.keys(teams).length) {
            await rpc("coach_set_tournament_teams", { p_tournament: tournament.id, p_teams: teams });
          }
          editor = null;
        }, "Teams saved.");
      },
    },
    h("h3", { text: "Sort teams" }),
    tournament.individual_entry && tournament.teams_published
      ? h("p", { class: "muted", text: "Saving team changes hides the roster until you publish it again." })
      : null,
    picks.map(({ player, select }) =>
      h("label", { class: "f" }, player.name + (player.role === "goalie" ? " (goalie)" : ""), select)
    ),
    h(
      "div",
      { class: "row" },
      h("button", { class: "btn primary", type: "submit", text: "Save teams" }),
      h("button", { class: "btn", type: "button", text: "Cancel", onclick: close }),
    ),
  );
}

// Suggest, change and save a cap number for each player with a spot. Each team has its own set.
function capsForm(tournament, roster, act, close) {
  const numbers = {
    field: Array.from({ length: 14 }, (_, i) => String(i + 2)),
    goalie: ["1", "1A", "13"],
  };
  const saved = (player) => {
    const picks = player.cap_numbers || [], place = picks.indexOf(player.cap);
    if (place >= 0) return ["1st", "2nd", "3rd"][place] + " choice";
    return picks.length ? "Picks: " + picks.join(", ") : "No picks";
  };
  const rows = roster.map((player) => {
    const note = h("small", { class: "muted", text: saved(player) });
    const select = h(
      "select",
      {},
      h("option", { value: "", text: "No number" }),
      numbers[player.role].map((n) => h("option", { value: n, text: n, selected: n === player.cap })),
    );
    select.addEventListener("change", () => (note.textContent = saved({ ...player, cap: select.value })));
    return { player, select, note };
  });
  const problem = h("p", { class: "msg bad", role: "alert", hidden: true });
  const suggest = h("button", { class: "btn", type: "button", text: "Suggest cap numbers" });
  suggest.addEventListener("click", async () => {
    suggest.disabled = true;
    problem.hidden = true;
    try {
      const given = await rpc("coach_suggest_tournament_caps", { p_tournament: tournament.id });
      for (const { player, select, note } of rows) {
        const cap = given[player.user_id]?.cap || "";
        select.value = cap;
        note.textContent = !cap
          ? "Needs review: no number left"
          : (given[player.user_id].choice ? "" : "Needs review: ") + saved({ ...player, cap });
      }
    } catch (error) {
      problem.textContent = error.message;
      problem.hidden = false;
    }
    suggest.disabled = false;
  });
  const teams = tournament.team_count > 1 ? [1, 2, 3, 4].slice(0, tournament.team_count).concat(null) : [null];
  return h(
    "form",
    {
      class: "panel",
      onsubmit: (event) => {
        event.preventDefault();
        const caps = Object.fromEntries(rows.map(({ player, select }) => [player.user_id, select.value || null]));
        act(async () => {
          await rpc("coach_save_tournament_caps", { p_tournament: tournament.id, p_caps: caps });
          editor = null;
        }, "Cap numbers saved.");
      },
    },
    h("h3", { text: "Cap numbers" }),
    h("p", {
      class: "muted",
      text: "Suggestions follow each player's saved picks. Change any number, then save. Players see their own.",
    }),
    h("div", { class: "row" }, suggest),
    problem,
    teams.flatMap((team) => {
      const mine = tournament.team_count > 1 ? rows.filter(({ player }) => (player.team || null) === team) : rows;
      return mine.length
        ? [
          tournament.team_count > 1 ? h("h4", { text: team ? teamName(team) : "No team" }) : null,
          ...mine.map(({ player, select, note }) =>
            h("label", { class: "f" }, player.name + (player.role === "goalie" ? " (goalie)" : ""), select, note)
          ),
        ]
        : [];
    }),
    h(
      "div",
      { class: "row" },
      h("button", { class: "btn primary", type: "submit", text: "Save cap numbers" }),
      h("button", { class: "btn", type: "button", text: "Cancel", onclick: close }),
    ),
  );
}

// What everyone sees of the money: a set price, or a team cost and each player's share of it.
function whatItCosts(tournament) {
  const { price_cents: price, team_fee_cents: fee, team_count: teams } = tournament;
  if (!fee) return null;
  const cost = "Team cost " + money(fee) + (teams > 1 ? " for each of " + teams + " teams" : "");
  if (price != null) return h("p", { text: cost + ". Each player's share is " + money(price) + "." });
  const players = (tournament.field_taken || 0) + (tournament.goalie_taken || 0);
  const full = (tournament.field_cap || 0) + (tournament.goalie_cap || 0);
  const shares = [
    players ? money(tournament.share_now_cents) + " with " + plural(players, "player") : null,
    full && full !== players ? money(tournament.share_full_cents) + " with " + full : null,
  ].filter(Boolean);
  return [
    h("p", { text: cost + ", split evenly between the players." }),
    shares.length ? h("p", { class: "muted", text: "Estimated share: " + shares.join(", ") + "." }) : null,
  ];
}

// For coaches: fix the share once the roster is settled, then see how much of the cost has come in.
function shareTools(tournament, players, act) {
  const { price_cents: price, team_fee_cents: fee, share_now_cents: now } = tournament;
  if (!fee) return null;
  const going = players.filter((player) => player.status === "spot").length;
  const paid = players.filter((player) => ["paid", "paid_outside", "dropped"].includes(player.payment)).length;
  const collected = price != null
    ? h("p", { text: money(paid * price) + " of " + money(fee * tournament.team_count) + " paid by players." })
    : null;
  if (paid || !going || price === now) return collected;
  if (!tournament.payment_due_on) {
    return h("p", { class: "muted", text: "Add the pay-by date, then you can set the share." });
  }
  const verb = price == null ? "Set share" : "Change share";
  const setShare = async () => {
    const sure = await ask(
      verb + " to " + money(now) + "?",
      plural(going, "player") + " will get an email asking them to pay. You can change the share until someone pays.",
      verb,
      false,
      "Not yet",
    );
    if (!sure) return;
    act(
      () => rpc("coach_set_tournament_share", { p_tournament: tournament.id, p_share_cents: now }),
      "Share set. Players can pay now.",
    );
  };
  return [
    collected,
    price != null
      ? h("p", { class: "muted", text: "The roster changed. An even share is now " + money(now) + "." })
      : null,
    h("button", {
      class: "btn",
      type: "button",
      text: verb + " to " + money(now),
      "aria-label": verb + " to " + money(now) + " for " + tournament.name,
      onclick: setShare,
    }),
  ];
}

// Where the player's payment stands, with a Pay button while it is due.
function myPayment(tournament, act) {
  const { my_payment: payment, my_pay_by: payBy } = tournament, amount = money(tournament.my_payment_cents);
  if (!payment) return null;
  if (confirming === tournament.id) return h("p", { role: "status", text: "Confirming your payment with Stripe…" });
  const text = {
    due: () => "Pay " + amount + " by " + calendarDate(payBy) + " to keep your spot.",
    late: () => "Your payment was due " + calendarDate(payBy) + ". Pay " + amount + " now to keep your spot.",
    paid: () => "You paid " + amount + ".",
    paid_outside: () => "You're marked as paid.",
    dropped: () => "You'll get your " + amount + " back if another player takes your spot.",
    refund: () => "Your " + amount + " refund is on its way.",
    refunded: () => "We refunded your " + amount + ".",
  }[payment]();
  return [
    h("p", { text }),
    tournament.team_fee_cents && ["due", "late", "paid"].includes(payment)
      ? h("p", {
        class: "muted",
        text: "Refunded only if another player takes your spot.",
      })
      : null,
    payment === "due" || payment === "late"
      ? h("button", {
        class: "btn primary",
        type: "button",
        text: "Pay " + amount,
        "aria-label": "Pay " + amount + " for " + tournament.name,
        onclick: () =>
          act(
            async () => {
              refuseIfPaused();
              return leaveFor((await fn("create-checkout", { tournament_id: tournament.id })).url);
            },
            null,
            { doing: "Opening secure checkout…" },
          ),
      })
      : null,
  ];
}

// What happens to the money when a player gives up a spot they paid for.
function moneyBack(tournament) {
  if (tournament.my_payment === "paid_outside") return "Contact the board about your payment. ";
  if (tournament.my_payment !== "paid") return "";
  const amount = money(tournament.my_payment_cents);
  return !tournament.team_fee_cents && !tournament.refund_until || tournament.refund_until >= pacificDate(S.now)
    ? "You'll get your " + amount + " back. "
    : "You'll get your " + amount + " back only if another player takes your spot. ";
}

// Where the player stands, and the buttons to answer.
function myAnswer(tournament, act) {
  const { my_answer: answer, my_status: status, my_role: role, individual_entry: individual } = tournament;
  const confirmedTeam = status === "spot" && individual && tournament.teams_published && tournament.my_team;
  const spotMessage = individual
    ? confirmedTeam
      ? "Your spot on Tsunami " + teamName(confirmedTeam) + " is confirmed."
      : "You're waiting for a team assignment."
    : "You have a Tsunami spot as a " + positionName(role) + ".";
  const answerIt = async (next, position) => {
    if (answer === "in" && next !== "in") {
      const spot = status === "spot";
      const pending = spot && individual && !confirmedTeam;
      const sure = await ask(
        pending ? "Withdraw your answer?" : spot ? "Give up your spot?" : "Leave the waitlist?",
        (spot
          ? (pending ? "The next player waiting can move up. " : "Your spot goes to the next player waiting. ") +
            moneyBack(tournament)
          : "") + "If you answer In again later, you go to the end of the line.",
        pending ? "Withdraw" : spot ? "Give up spot" : "Leave waitlist",
        true,
      );
      if (!sure) return;
    }
    act(
      () => rpc("answer_tournament", { p_tournament: tournament.id, p_answer: next, p_role: position || null }),
      (now) =>
        now.status === "spot"
          ? (individual ? "You're waiting for a team assignment." : "You have a Tsunami spot.")
          : now.status === "waitlist"
          ? "You're on the waitlist."
          : "Answer saved.",
    );
  };
  const choices = [];
  if (answer === "in") choices.push(["In", "in", role]);
  else if (tournament.answers_open) {
    const both = tournament.field_cap > 0 && tournament.goalie_cap > 0;
    if (tournament.field_cap > 0) choices.push([both ? "In as field" : "In", "in", "field"]);
    if (tournament.goalie_cap > 0) choices.push([both ? "In as goalie" : "In", "in", "goalie"]);
  }
  // Before a coach sets the reply date and the spots, players can only say whether they're interested.
  const early = !tournament.answers_open && tournament.starts_on > pacificDate(S.now) &&
    (!tournament.response_due_on ||
      (tournament.field_cap == null && tournament.response_due_on >= pacificDate(S.now)));
  if (tournament.answers_open || early) choices.push([early ? "I'm interested" : "Maybe", "maybe"]);
  if (tournament.answers_open || early || answer === "in") choices.push(["Out", "out"]);
  const standing = status === "spot"
    ? spotMessage
    : status === "waitlist"
    ? "You're number " + tournament.my_place + " on the " + role + " waitlist."
    : answer === "maybe" && early
    ? "You're interested. We'll tell you when spots open."
    : answer === "maybe"
    ? (individual
      ? "You answered Maybe. Answer In to wait for a team assignment or join the waitlist."
      : "You answered Maybe. Answer In to get a spot or a place on the waitlist.")
    : answer === "out"
    ? "You answered Out."
    : null;
  const pass = boardingPass(tournament);
  return [
    standing ? h("p", {}, h("b", { text: standing })) : null,
    confirmedTeam ? h("p", { text: "Register individually with the host." }) : null,
    pass,
    tournament.my_cap && !pass ? h("p", { text: "You're wearing cap " + tournament.my_cap + "." }) : null,
    myPayment(tournament, act),
    status === "spot" && !individual && !pass && tournament.teams_published
      ? h("p", {
        text: tournament.my_team ? "You're on " + teamName(tournament.my_team) + "." : "You're not on a team yet.",
      })
      : null,
    choices.length
      ? h(
        "div",
        { class: "seg", role: "group", "aria-label": "Your answer for " + tournament.name },
        choices.map(([text, next, position]) =>
          h("button", {
            type: "button",
            text,
            "aria-pressed": String(answer === next),
            onclick: () => answer === next || answerIt(next, position),
          })
        ),
      )
      : null,
  ];
}

const inPosition = (rows, role) => rows.filter((player) => player.role === role);
const names = (rows) => rows.map((player) => player.name).join(", ");

// What players see: who has a spot, by team once the teams are published.
function whoIsIn(tournament, roster) {
  const total = (tournament.field_taken || 0) + (tournament.goalie_taken || 0);
  if (total > roster.length && roster.length <= (tournament.my_status === "spot" ? 1 : 0)) {
    return h("p", { class: "muted", text: plural(total, "player") + " in. " + whyNoNames() });
  }
  if (!roster.length) return null;
  const group = (title, rows) =>
    rows.length
      ? h(
        "div",
        { class: "who-in" },
        h("b", { text: title }),
        h("ul", {}, rows.map((x) => h("li", { class: "who" }, picture(x.user_id, x.name, "av"), x.name))),
      )
      : null;
  const byTeam = tournament.teams_published;
  return h(
    "details",
    { class: "fold", "data-k": "in:" + tournament.id },
    h("summary", { text: "Who's in (" + roster.length + ")" }),
    byTeam
      ? [
        Array.from(
          { length: tournament.team_count },
          (_, i) => group(teamName(i + 1), roster.filter((player) => player.team === i + 1)),
        ),
        group("No team yet", roster.filter((player) => !player.team)),
      ]
      : [group("Field", inPosition(roster, "field")), group("Goalies", inPosition(roster, "goalie"))],
  );
}

function coachRoster(tournament, players, act) {
  const spots = players.filter((player) => player.status === "spot");
  const waiting = players.filter((player) => player.status === "waitlist");
  const answered = (answer) => players.filter((player) => player.answer === answer);
  const give = (player, role) =>
    act(
      () => rpc("coach_give_tournament_spot", { p_tournament: tournament.id, p_user: player.user_id, p_role: role }),
      player.status === "spot" ? player.name + " is now a " + positionName(role) + "." : player.name + " has a spot.",
    );
  const remove = async (player) => {
    const spot = player.status === "spot";
    const sure = await ask(
      "Remove " + player.name + "?",
      (spot ? "If that leaves a spot free, it goes to the next player waiting. " : "") +
        (player.payment === "paid" ? "Their card refund follows this tournament's refund rules. " : "") +
        "The app doesn't tell them, so let them know.",
      "Remove",
      true,
    );
    if (!sure) return;
    act(
      () => rpc("coach_remove_tournament_player", { p_tournament: tournament.id, p_user: player.user_id }),
      player.name + " was removed.",
    );
  };
  const markPaid = (player, paid) =>
    act(
      () => rpc("coach_mark_tournament_paid", { p_tournament: tournament.id, p_user: player.user_id, p_paid: paid }),
      player.name + (paid ? " is marked as paid." : " is no longer marked as paid."),
    );
  const paymentNote = {
    due: (player) => "Unpaid, due " + calendarDate(player.pay_by),
    late: (player) => "Payment missed, was due " + calendarDate(player.pay_by),
    paid: () => "Paid",
    paid_outside: () => "Paid outside the app",
  };
  const missed = spots.filter((player) => player.payment === "late");
  const button = (text, player, onclick) =>
    h("button", { class: "btn sm", type: "button", text, "aria-label": text + ": " + player.name, onclick });
  const row = (player) => {
    const spot = player.status === "spot", other = player.role === "goalie" ? "field" : "goalie";
    const notes = [
      spot && tournament.team_count > 1 ? (player.team ? teamName(player.team) : "No team") : null,
      spot ? paymentNote[player.payment]?.(player) : null,
      spot && player.cap ? "Cap " + player.cap : null,
      player.cap_numbers?.length && !player.cap ? "Cap picks " + player.cap_numbers.join(", ") : null,
    ].filter(Boolean);
    return h(
      "div",
      { class: "li" },
      h("span", {}, h("b", { text: player.name }), notes.length ? h("small", { text: notes.join(" · ") }) : null),
      h(
        "span",
        { class: "row" },
        spot
          ? tournament[other + "_cap"] > 0
            ? button(other === "goalie" ? "Make goalie" : "Make field", player, () => give(player, other))
            : null
          : button("Give spot", player, () => give(player, player.role)),
        isAdmin() && ["due", "late"].includes(player.payment)
          ? button("Mark paid", player, () => markPaid(player, true))
          : null,
        isAdmin() && player.payment === "paid_outside"
          ? button("Undo paid", player, () => markPaid(player, false))
          : null,
        button("Remove", player, () => remove(player)),
      ),
    );
  };
  const group = (title, rows) =>
    rows.length ? [h("p", {}, h("b", { text: title })), h("div", { class: "list" }, rows.map(row))] : [];
  const others = (title, rows) =>
    rows.length ? h("p", {}, h("b", { text: title + " (" + rows.length + "): " }), names(rows)) : null;
  const refundNote = { dropped: " (refund if the spot is filled)", refund: " (refund on its way)" };
  const out = answered("out").map((player) => ({ ...player, name: player.name + (refundNote[player.payment] || "") }));
  const roster = h(
    "details",
    { class: "fold", "data-k": "roster:" + tournament.id },
    h("summary", {
      text: "Roster (" + spots.length + (waiting.length ? ", " + waiting.length + " waiting" : "") + ")",
    }),
    players.length ? null : h("p", { class: "muted", text: "Nobody has answered yet." }),
    group("Field", inPosition(spots, "field")),
    group("Goalies", inPosition(spots, "goalie")),
    group("Field waitlist", inPosition(waiting, "field")),
    group("Goalie waitlist", inPosition(waiting, "goalie")),
    others("Interested or Maybe", answered("maybe")),
    others("Out", out),
  );
  return [
    missed.length ? h("p", { class: "banner bad" }, h("b", { text: "Payment missed: " }), names(missed)) : null,
    roster,
  ];
}

export function tournamentsPage(tournaments, act) {
  const rosters = S.tournamentRosters || {};
  if (!isStaff()) editor = null;
  const slots = new Map();
  const slot = (key) => {
    const box = h("div", {});
    slots.set(key, box);
    if (editor?.key === key) add(box, editor.form);
    return box;
  };
  const close = () => {
    editor = null;
    for (const box of slots.values()) fill(box);
  };
  const open = (key, make) => {
    close();
    editor = { key, form: make(close) };
    fill(slots.get(key), editor.form);
    editor.form.querySelector("input, select").focus();
  };
  const coachTools = (tournament, players) => {
    const button = (text, onclick) =>
      h("button", { class: "btn", type: "button", text, "aria-label": text + " " + tournament.name, onclick });
    const roster = players.filter((player) => player.status === "spot");
    const multipleTeams = tournament.team_count > 1;
    const published = tournament.teams_published;
    const canPublish = roster.length && (!published || (!multipleTeams && roster.some((player) => !player.team)));
    const rosterLabel = multipleTeams ? "teams" : "roster";
    const publish = (show) =>
      act(
        () => rpc("coach_publish_tournament_teams", { p_tournament: tournament.id, p_published: show }),
        show ? "Players can see the teams." : "Teams are hidden from players.",
      );
    return [
      tournament.field_cap != null ? coachRoster(tournament, players, act) : null,
      shareTools(tournament, players, act),
      extras && extrasPage ? extrasPage.coachExtras(tournament, extras[tournament.id]) : null,
      h(
        "div",
        { class: "row end" },
        tournament.field_cap != null
          ? button("Add player", () => open(tournament.id, (done) => addPlayerForm(tournament, act, done)))
          : null,
        multipleTeams && roster.length
          ? button("Sort teams", () => open(tournament.id, (done) => teamsForm(tournament, roster, act, done)))
          : null,
        canPublish ? button("Publish " + rosterLabel, () => publish(true)) : null,
        published ? button("Hide " + rosterLabel, () => publish(false)) : null,
        roster.length
          ? button("Cap numbers", () => open(tournament.id, (done) => capsForm(tournament, roster, act, done)))
          : null,
        roster.length
          ? button("First games", () =>
            open(tournament.id, (done) =>
              firstGamesForm(tournament, act, done, () => {
                editor = null;
              })))
          : null,
        extras && extrasPage
          ? button(
            "Divisions and travel",
            () =>
              open(tournament.id, (done) =>
                extrasPage.extrasForm(tournament, extras[tournament.id], act, done, () => {
                  editor = null;
                })),
          )
          : null,
        button("Edit", () => open(tournament.id, (done) => tournamentForm(tournament, act, done))),
      ),
      slot(tournament.id),
    ];
  };
  return [
    S.me ? null : h("a", { class: "link", href: "#practices", text: "← Practices" }),
    sectionTitle("Tournaments", "tournaments"),
    S.me ? newsChoice("tournaments", act, "Tell me about new tournaments and when spots open") : null,
    S.me ? notificationHelpButton() : null,
    S.me?.cap_numbers?.length
      ? h(
        "div",
        { class: "cap-pill" },
        h("span", { text: "Your tournament cap picks: " + S.me.cap_numbers.join(", ") }),
        h("a", { class: "link", href: "#account", text: "Change" }),
      )
      : null,
    isStaff()
      ? [
        h(
          "div",
          { class: "row end" },
          h("button", {
            class: "btn",
            text: "Add tournament",
            onclick: () => open("new", (done) => tournamentForm({}, act, done)),
          }),
        ),
        slot("new"),
      ]
      : null,
    tournaments.length
      ? h(
        "div",
        { class: "play-list" },
        tournaments.map((tournament) => {
          const players = rosters[tournament.id] || [];
          const dates = calendarDate(tournament.starts_on) +
            (tournament.starts_on === tournament.ends_on ? "" : " to " + calendarDate(tournament.ends_on));
          const taken = (label, role) =>
            tournament[role + "_cap"] > 0
              ? label + " " + tournament[role + "_taken"] + " of " + tournament[role + "_cap"]
              : null;
          const facts = [
            ["Price", tournament.price_cents != null && money(tournament.price_cents)],
            ["Reply by", tournament.response_due_on && calendarDate(tournament.response_due_on)],
            [
              "Pay by",
              !tournament.individual_entry && tournament.payment_due_on && calendarDate(tournament.payment_due_on),
            ],
            [
              "Full refund until",
              tournament.refund_until && tournament.price_cents && calendarDate(tournament.refund_until),
            ],
            [
              "Spots taken",
              tournament.field_cap != null &&
              [taken("field", "field"), taken("goalie", "goalie")].filter(Boolean).join(", "),
            ],
          ].filter(([, value]) => value);
          return h(
            "article",
            { class: "panel" },
            h("h3", { text: tournament.name }),
            h("p", { class: "trip-when", text: dates }),
            tournament.pool_name ? h("p", { text: tournament.pool_name }) : null,
            whatItCosts(tournament),
            facts.length
              ? h(
                "div",
                { class: "kvs" },
                facts.map(([label, value]) =>
                  h("div", { class: "kv" }, h("span", { text: label }), h("b", { text: value }))
                ),
              )
              : null,
            myAnswer(tournament, act),
            extras && extrasPage ? extrasPage.myExtras(tournament, extras[tournament.id], act) : null,
            isStaff() ? coachTools(tournament, players) : whoIsIn(tournament, players),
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
        "Four quarters on a countdown clock. Each starts with a sprint for the ball at mid-pool. One team wears " +
          "white caps and the other dark. Goalies wear red caps, #1 and #1A for the backup. A player with 3 " +
          "personal fouls (E or P) is out for the game.",
      ),
      h(
        "li",
        {},
        h("strong", { text: "Score sheet: " }),
        "Three sections (Remarks, Player Tracking, Team Tracking). Grab TIME on the clock first, then CAP #, " +
          "TEAM (W/B), CODE, and W–B running score. If you fall behind, keep Remarks going and fill in the " +
          "rest from it later.",
      ),
      h(
        "li",
        {},
        h("strong", { text: "The 6 codes: " }),
        "G (normal goal), GE (6-on-5 goal), GP (penalty goal), E (exclusion), P (penalty foul), TO (timeout), " +
          "plus a squiggly line or X's at quarter end. Under Player Tracking, mark E1/P2 (foul + period, and tell " +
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
