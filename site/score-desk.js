// @ts-check
// Keeping score at a tournament or a scrimmage: a sample score sheet filled in one line at a time, then lines to choose.
// It's a game lesson, and the page shown with no signal has it too (offline-page.js), because that's how it is at a pool.
import { big, list, p, quiz } from "./guide-parts.js?v=__BUILD__";
import { fill, h } from "./view-helpers.js?v=__BUILD__";

const CODES = [
  ["G", "A goal"],
  ["GE", "A goal on a 6-on-5"],
  ["GP", "A goal from a penalty shot"],
  ["E", "An exclusion: up to 20 seconds out"],
  ["P", "A penalty foul"],
  ["TO", "A timeout"],
];
// What happens in a made-up first quarter, and the line it adds.
/** @type {{ happens: string, line: string[], why: string, side?: string }[]} */
const GAME = [
  {
    happens: "White 4 scores. The clock says 6:42.",
    line: ["6:42", "4", "W", "G", "1–0"],
    why: "Write the time first, because the clock keeps going. White's score always comes first.",
    side: "White 4: goals in period 1, one.",
  },
  {
    happens: "The referee excludes White 7.",
    line: ["5:58", "7", "W", "E", ""],
    why: "It's White's foul, so it's White's cap number. The score stays empty, because nobody scored.",
    side: "White 7: E1. That's an exclusion in period 1.",
  },
  {
    happens: "Dark 3 scores while White has only five.",
    line: ["5:45", "3", "B", "GE", "1–1"],
    why: "GE is a goal on a 6-on-5. B is the dark caps, even when they're blue.",
    side: "Dark 3: goals in period 1, one.",
  },
  {
    happens: "White takes a timeout.",
    line: ["3:20", "", "W", "TO", ""],
    why: "A timeout belongs to the team, so there is no cap number.",
    side: "Team tracking: White has used one timeout.",
  },
  {
    happens: "Dark 5 fouls a player who was about to score. The referee calls a penalty.",
    line: ["1:15", "5", "B", "P", ""],
    why: "The foul gets one line, and the shot gets the next.",
    side: "Dark 5: P1. That's a penalty foul in period 1.",
  },
  {
    happens: "White 9 takes the penalty shot and scores.",
    line: ["1:15", "9", "W", "GP", "2–1"],
    why: "The clock was stopped, so the time is the same.",
    side: "White 9: goals in period 1, one.",
  },
];
const QUESTIONS = [
  {
    q: "Dark 8 is excluded at 4:30. White is ahead 3–2. What do you write?",
    answers: ["4:30, 8, B, E", "4:30, 8, W, E", "4:30, 8, B, E, 3–2"],
    right: 0,
    why: "It's the cap and team of the player who fouled. The score only goes in when someone scores.",
  },
  {
    q: "White 2 has E1 and E3, and now gives away a penalty in period 4. What do you do?",
    answers: ["Write it down and say nothing", "Tell the referee right away", "Give them a stern look"],
    right: 1,
    why: "That's three personal fouls, so White 2 is out for the rest of the game. The desk is who notices.",
  },
  {
    q: "Three things happen at once and you've fallen behind. What do you keep up?",
    answers: ["The list of what happened, in order", "Each player's fouls", "Your composure"],
    right: 0,
    why: "Everything else can be filled in from that list later. Composure is a bonus.",
  },
  {
    q: "The goalie makes a spectacular save. What do you write?",
    answers: ["S", "Nothing", '"Wow"'],
    right: 1,
    why: "Saves, steals, missed shots and ordinary fouls stay off the sheet. You can still say wow.",
  },
];

function sheet() {
  let shown = 1;
  const host = h("section", { class: "panel", id: "score-sheet" });
  function draw(focus = false) {
    const now = GAME[shown - 1];
    fill(
      host,
      h("div", { class: "eyebrow", text: `${shown} of ${GAME.length}, period 1` }),
      h("p", { class: "guide-lead guide-says", role: "status", text: now.happens }),
      h(
        "table",
        { class: "score-table" },
        h("caption", { class: "sr", text: "Sample score sheet" }),
        h(
          "thead",
          {},
          h("tr", {}, ["Time", "Cap", "Team", "Code", "W–B"].map((text) => h("th", { scope: "col", text }))),
        ),
        h(
          "tbody",
          {},
          GAME.map((g, i) =>
            h(
              "tr",
              { class: i === shown - 1 ? "score-new" : "" },
              g.line.map((text) => h("td", { text: i < shown ? text : "" })),
            )
          ),
        ),
      ),
      p(now.why),
      now.side ? h("p", { class: "muted", text: "On the player and team parts of the sheet: " + now.side }) : null,
      h(
        "div",
        { class: "play-steps" },
        h("button", {
          class: "btn",
          text: "Back",
          disabled: shown === 1,
          onclick: () => {
            shown--;
            draw(true);
          },
        }),
        h("span"),
        h("button", {
          class: "btn primary",
          text: "Next",
          disabled: shown === GAME.length,
          onclick: () => {
            shown++;
            draw(true);
          },
        }),
      ),
    );
    if (focus) {
      const [back, next] = /** @type {NodeListOf<HTMLButtonElement>} */ (host.querySelectorAll("button"));
      (next.disabled ? back : next).focus({ preventScroll: true });
    }
  }
  draw();
  return host;
}

/** @param {() => void} [done] */
export const deskLesson = (done) =>
  h(
    "div",
    { class: "guide-page", id: "score-desk" },
    p("You need a pencil, the clock and a good view. You don't need to know water polo yet.", "guide-lead"),
    h(
      "section",
      { class: "panel" },
      big("The game"),
      list([
        "There are four quarters, and the clock counts down. Each one starts with a sprint for the ball.",
        "One team wears white caps, and the other wears dark. On the sheet they're W and B.",
        "Goalies wear red caps, number 1, and 13 for the backup. On college sheets the backup is 1A.",
        "A player with three personal fouls is out for the game. Exclusions and penalty fouls both count.",
      ]),
    ),
    h(
      "section",
      { class: "panel" },
      big("Six codes"),
      h(
        "dl",
        { class: "score-codes" },
        CODES.flatMap(([code, means]) => [h("dt", { text: code }), h("dd", { text: means })]),
      ),
    ),
    big("Follow a game"),
    sheet(),
    h(
      "section",
      { class: "panel" },
      big("When a quarter ends"),
      list([
        "Draw a wavy line under the last entry, so everyone can see where the quarter stopped.",
        "Check the score with the other person at the desk.",
        "Fill in the player and team parts from your list if you fell behind.",
      ]),
    ),
    quiz(
      QUESTIONS,
      (right) =>
        right === QUESTIONS.length
          ? "Perfect. We're putting you down for every tournament until 2040."
          : "That's enough to sit at the desk. Bring a friend for the first one.",
      (right) => {
        if (right >= QUESTIONS.length - 1) done?.();
      },
    ),
  );
