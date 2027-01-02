// @ts-check
// Two chapters of the goalie guide (goalie-guide.js) about training: 30 minutes for a goalie while the field players swim
// and drill, by who can help, and two tests to repeat. Results are kept on this device. The drills are from Jack Bowen's
// handbook, in our own words.
import { choose, list, p } from "./guide-parts.js?v=__BUILD__";
import { fromBooks } from "./guide-sources.js?v=__BUILD__";
import { keptAs } from "./kept-as.js?v=__BUILD__";
import { fill, h } from "./view-helpers.js?v=__BUILD__";

/** @typedef {{ name: string, minutes: number, how: string[] }} Step
 * @typedef {{ id: string, label: string, steps: Step[] }} Session */
const LINES = {
  name: "Walk the line",
  minutes: 5,
  how: [
    "Move from post to post in eggbeater, facing the pool the whole way.",
    "On every third trip, lift your hands and elbows out of the water.",
  ],
};
/** Each one is 30 minutes. @type {Session[]} */
export const SESSIONS = [
  {
    id: "alone",
    label: "Just me",
    steps: [
      {
        name: "Easy swim",
        minutes: 5,
        how: ["Swim 200 easy. Switch between freestyle and breaststroke kick on your back."],
      },
      LINES,
      {
        name: "Up and down the ladder",
        minutes: 5,
        how: [
          "Hold your elbows out of the water for 5 seconds, then rest for 5 with your hands on the surface.",
          "Do the same with 10, 15 and 20 seconds, then come back down to 5. Rest a minute and do it again.",
        ],
      },
      {
        name: "Sprint and lunge",
        minutes: 5,
        how: [
          "Sprint 10 yards with your head up, then stop and lunge three times. Do both again to finish the length.",
          "Swim four lengths like that, with 15 seconds of rest after each.",
        ],
      },
      {
        name: "Lunges facing the goal",
        minutes: 5,
        how: [
          "Turn around and face the net, so you can see if your hand gets to the corner. Stay far enough back to miss the post.",
          "Do 4, then 6, then 8, with 15 seconds of rest between. Get set in the middle before each one.",
        ],
      },
      {
        name: "Lobs without a ball",
        minutes: 5,
        how: [
          "Start by one post and go back toward the other. Push your hips that way first, and reach last.",
          "Your head should end up near the far post. Do five each way.",
        ],
      },
    ],
  },
  {
    id: "goalie",
    label: "Another goalie",
    steps: [
      LINES,
      {
        name: "Mirror",
        minutes: 4,
        how: [
          "Face each other, 2 meters apart. One moves sideways, jumps and lunges, and the other copies.",
          "Go for 30 seconds, rest for 30, then switch who leads.",
        ],
      },
      {
        name: "Passes you'd throw in a game",
        minutes: 8,
        how: [
          "Start 4 meters apart and work on backspin. Then move to half the pool.",
          "Before each pass, hold the ball up and move forward a few meters.",
          "Your partner shows you where they want it: over a shoulder, out to the side, or swimming away.",
          "After you let go, point to where the ball is going, so everyone else can find it.",
        ],
      },
      {
        name: "Lobs",
        minutes: 6,
        how: [
          "Your partner throws high and slow to the far top corner. Get your body there first, then reach.",
          "Go for every one, even if it's already over you. Do six to each side, then switch.",
        ],
      },
      {
        name: "Two saves in a row",
        minutes: 7,
        how: [
          "Your partner shoots from 5 meters, then shoots a second ball to the other side right away.",
          "Get set between them if you can. Do six pairs, then switch.",
        ],
      },
    ],
  },
  {
    id: "shooters",
    label: "Two shooters",
    steps: [
      LINES,
      {
        name: "Easy shots",
        minutes: 5,
        how: [
          "Catch easy shots at your hands, then low corners, then high corners.",
          "Get your head and body behind each one, as well as your hand.",
        ],
      },
      {
        name: "Lunge, turn, save",
        minutes: 7,
        how: [
          "Face the net and lunge four times. Turn around and stop four shots, one right after another.",
          "Rest for a minute. Do it four times.",
        ],
      },
      {
        name: "Come out for the ball",
        minutes: 7,
        how: [
          "One shooter is on the wing, and the other is at 7 meters. The wing throws a slow pass in.",
          "Swim out and get there first. Keep your body between them and the ball, and pass it back to the wing.",
          "Get back to your line. Now the player at 7 meters gets the ball and shoots. Do four on each side.",
        ],
      },
      {
        name: "Pass across, then shoot",
        minutes: 6,
        how: [
          "The shooters pass to each other from the 2 and 4 spots, and shoot whenever they like.",
          "Be set before the ball gets to the next hand. Stay on your legs through the fakes. Take ten shots.",
        ],
      },
    ],
  },
];

function sessions() {
  const box = h("section", { class: "panel", id: "goalie-practice" });
  const draw = (/** @type {string} */ id, focus = false) => {
    const now = /** @type {Session} */ (SESSIONS.find((s) => s.id === id));
    fill(
      box,
      h("h3", { class: "guide-big", text: "Who can help you?" }),
      choose("Who can help you?", SESSIONS.map((s) => [s.id, s.label]), id, (key) => draw(key, true)),
      now.steps.map((s) =>
        h(
          "section",
          {},
          h("h4", {}, s.name, " ", h("small", { class: "muted", text: s.minutes + " min" })),
          list(s.how),
        )
      ),
    );
    if (focus) /** @type {HTMLElement} */ (box.querySelector('[aria-pressed="true"]')).focus({ preventScroll: true });
  };
  draw("alone");
  return box;
}

/* ---------- two tests ---------- */
/** parts is what to type in, and total makes the score from it.
 * @typedef {{ id: string, name: string, needs: string, how: string[], parts: string[], wrong: string,
 *   ok: (n: number[]) => boolean, total: (n: number[]) => number, say: (n: number) => string, less: boolean }} GoalieTest */
/** @type {GoalieTest[]} */
export const GOALIE_TESTS = [
  {
    id: "corners",
    name: "Ten corners",
    needs: "A teammate to time you, and two swim caps tied to the crossbar, a hand's width in from each post.",
    how: [
      "Start in the middle, in your ready position.",
      "Lunge and touch one cap, then the other, until you've touched each one five times.",
      "The clock stops on the tenth touch. Rest 3 minutes and try once more, then save your faster time.",
    ],
    parts: ["Your time, in seconds"],
    wrong: "Your time should be a number from 8 to 120.",
    ok: ([s]) => s >= 8 && s <= 120,
    total: ([s]) => s,
    say: (n) => n.toFixed(1) + " seconds",
    less: true,
  },
  {
    id: "passes",
    name: "Twenty passes",
    needs:
      "A teammate at half with a kickboard, held flat on the water at arm's length. Use the same distance each time.",
    how: [
      "Throw 20 passes at the board. Hold the ball up and move forward before each one, as you would in a game.",
      "A pass that lands on the board is 3 points. One that only hits it is 1 point.",
    ],
    parts: ["Landed on the board", "Only hit it"],
    wrong: "Use whole numbers that add up to 20 or less.",
    ok: (n) => n.every((x) => Number.isInteger(x) && x >= 0) && n[0] + n[1] <= 20,
    total: ([on, hit]) => 3 * on + hit,
    say: (n) => `${n} of 60 points`,
    less: false,
  },
];
const STORE = "goalie-tests";
/** @typedef {{ id: string, day: string, score: number }} Kept */
/** @returns {Kept[]} oldest first */
function read() {
  try {
    const all = JSON.parse(localStorage.getItem(keptAs(STORE)) || "[]");
    return all.filter((/** @type {Kept} */ r) =>
      GOALIE_TESTS.some((t) => t.id === r?.id) && /^\d{4}-\d\d-\d\d$/.test(r.day) && Number.isFinite(r.score)
    );
  } catch (_) {
    return [];
  }
}
const day = (/** @type {string} */ iso) =>
  new Date(iso + "T12:00:00").toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });

function tests() {
  let all = read();
  /** Changes what's kept now, which another tab may have added to. Returns whether the browser kept the change: if not,
   * the list stays as it was. @param {(kept: Kept[]) => Kept[]} change */
  const save = (change) => {
    const next = change(read());
    try {
      localStorage.setItem(keptAs(STORE), JSON.stringify(next));
    } catch (_) {
      return false;
    }
    all = next;
    return true;
  };
  return GOALIE_TESTS.map((t) => {
    const fields = t.parts.map(
      () => /** @type {HTMLInputElement} */ (h("input", { type: "text", inputmode: "decimal", autocomplete: "off" })),
    );
    const wrong = h("p", { class: "msg err", role: "alert", hidden: true });
    const said = h("p", { role: "status" }), results = h("div", {});
    const problem = (/** @type {string} */ text) => {
      wrong.textContent = text;
      wrong.hidden = !text;
    };
    const draw = () => {
      const mine = all.filter((r) => r.id === t.id);
      const scores = mine.map((r) => r.score), best = t.less ? Math.min(...scores) : Math.max(...scores);
      fill(
        results,
        mine.length ? h("b", { text: `Your best: ${t.say(best)}` }) : null,
        mine.length
          ? h(
            "ul",
            { class: "test-list" },
            [...mine].reverse().map((r) =>
              h(
                "li",
                {},
                h("span", { text: day(r.day) }),
                h("b", { text: t.say(r.score) }),
                h("button", {
                  class: "btn",
                  text: "Delete",
                  "aria-label": `Delete ${day(r.day)}, ${t.say(r.score)}`,
                  onclick: () => {
                    said.textContent = "";
                    const gone = save((kept) => {
                      const i = kept.findIndex((x) => x.id === r.id && x.day === r.day && x.score === r.score);
                      return kept.filter((_, n) => n !== i);
                    });
                    problem(gone ? "" : "This browser couldn't delete that. Nothing changed.");
                    if (!gone) return;
                    draw();
                    said.textContent = "Deleted.";
                    fields[0].focus({ preventScroll: true });
                  },
                }),
              )
            ),
          )
          : null,
      );
    };
    const keep = () => {
      const typed = fields.map((f) => f.value.trim().replace(",", "."));
      const n = typed.map(Number), good = typed.every(Boolean) && t.ok(n);
      problem(good ? "" : t.wrong);
      said.textContent = "";
      if (!good) return;
      const result = { id: t.id, day: new Date().toLocaleDateString("en-CA"), score: t.total(n) };
      if (!save((kept) => [...kept, result])) {
        return problem(`This browser couldn't save that, so write it down: ${t.say(t.total(n))}.`);
      }
      for (const f of fields) f.value = "";
      said.textContent = `Saved: ${t.say(t.total(n))}.`;
      draw();
    };
    draw();
    return h(
      "section",
      { class: "panel test-form", id: "goalie-test-" + t.id },
      h("h3", { class: "guide-big", text: t.name }),
      h("b", { text: "What you need" }),
      p(t.needs),
      h("b", { text: "How to do it" }),
      list(t.how),
      t.id === "corners" ? stopwatch(fields[0]) : null,
      fields.map((f, i) => h("label", {}, h("span", { text: t.parts[i] }), f)),
      wrong,
      h("button", { class: "btn", text: "Save", onclick: keep }),
      said,
      results,
    );
  });
}

/** For the teammate on the side. It fills in the time. @param {HTMLInputElement} field */
function stopwatch(field) {
  /** @type {ReturnType<typeof setInterval> | undefined} */
  let tick;
  let from = 0;
  const clock = h("div", { class: "test-clock", text: "0.0", role: "timer", "aria-live": "off" });
  const so = () => ((performance.now() - from) / 1000).toFixed(1);
  const button = h("button", {
    class: "btn",
    text: "Start the clock",
    onclick: () => {
      if (tick) {
        clearInterval(tick);
        tick = undefined;
        field.value = clock.textContent = so();
        button.textContent = "Start the clock";
        return;
      }
      from = performance.now();
      button.textContent = "Stop";
      tick = setInterval(() => clock.isConnected ? clock.textContent = so() : clearInterval(tick), 100);
    },
  });
  return h("div", { class: "test-go" }, clock, button);
}

/** @type {import("./guide-parts.js").Chapter[]} */
export const practice = [
  {
    id: "practice",
    title: "Thirty minutes for goalies",
    line: "What to do while everyone else swims and drills",
    words: SESSIONS,
    draw: () => [
      p("Do this before the scrimmage. Pick who can help, and start at the top.", "guide-lead"),
      sessions(),
      p("If you haven't been in goal for a while, do half. Stop if your knees hurt.", "muted"),
      h("a", { class: "btn", href: "#sets/goalie", text: "Shorter sets for goalies" }),
      fromBooks(
        [
          [
            "bowen",
            "",
            "Walking the line, the ladder, sprints with lunges, the mirror, lobs, passing as you would in a game, and coming out.",
          ],
        ],
        "The times, and how many of each, are our own. Bowen's workouts last an hour or more, and he wrote them for school and club goalies.",
      ),
    ],
  },
  {
    id: "test",
    title: "Test yourself in goal",
    line: "Time your lunges and score your passes",
    words: GOALIE_TESTS.map(({ name, needs, how }) => [name, needs, how]),
    draw: () => [
      p("Do these when you're fresh, and again in about six weeks.", "guide-lead"),
      tests(),
      p(
        "Scores go up and down a little from day to day, so look for a change that lasts. Your results are kept on this device.",
        "muted",
      ),
      h("a", { class: "link", href: "#level-up/test", text: "More tests, with sprints and a jump" }),
      fromBooks([
        ["bowen", "", "Both tests, and the points for passes."],
      ], "Throwing from half, and the second try at the corners, are our own."),
    ],
  },
];
