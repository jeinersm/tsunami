// @ts-check
// Six weeks to one goal, in Level up (level-up.js): someone picks one thing to get better at, and each week has something to
// read or play, a swim, something on land, and one thing to try at practice. What to try comes from the guides, which say
// where it comes from. Kept on this device.
import { classById, classMinutes } from "./home-classes.js?v=__BUILD__";
import { big, choose, confetti, p } from "./guide-parts.js?v=__BUILD__";
import { keptAs } from "./kept-as.js?v=__BUILD__";
import { fill, h } from "./view-helpers.js?v=__BUILD__";

/** @typedef {{ name: string, read: [string, string], swim: string, land: string, attempt: string }} Week
 *   read is a page here and its name, swim is a set in "Swim on your own", and land is a class in Train at home
 * @typedef {{ id: string, name: string, line: string, ask: string, weeks: Week[] }} Goal */

/** @type {Goal[]} */
export const GOALS = [
  {
    id: "press",
    name: "Beat a press",
    line: "Get free when someone is right on top of you",
    ask: "When someone presses you, do you get free?",
    weeks: [
      {
        name: "Look at their hips",
        read: ["#flat/drive", "Drive"],
        swim: "Hip turns & head-up",
        land: "spin",
        attempt: "Every time your team has the ball, look at your defender's hips and say to yourself: up or down.",
      },
      {
        name: "Go when their hips are down",
        read: ["#two-seconds/outside", "Two seconds, from outside"],
        swim: "Sprint & recover",
        land: "chair",
        attempt: "Drive three times when their hips are down. It doesn't matter if you get the ball.",
      },
      {
        name: "Two strokes, then cross",
        read: ["#flat/drive", "Drive"],
        swim: "Harder, for flats: drive, stop, shoot",
        land: "moguls",
        attempt:
          "When their hips are up, take two hard strokes one way. When they turn to swim, cross behind their feet.",
      },
      {
        name: "Use a teammate",
        read: ["#flat/pick", "Set a pick"],
        swim: "Counterattack 50s",
        land: "stage",
        attempt: "Before practice, agree on one pick with the person next to you. Run it twice in the scrimmage.",
      },
      {
        name: "Finish it",
        read: ["#level-up/beat-the-goalie", "Beat the goalie"],
        swim: "Harder, for flats: drive, stop, shoot",
        land: "cannon",
        attempt: "When a drive gets you free, ask for the ball and shoot at the far corner.",
      },
      {
        name: "All of it, when you're tired",
        read: ["#two-seconds/outside", "Two seconds, at game speed"],
        swim: "Game pace",
        land: "diamond",
        attempt: "In the last ten minutes of the scrimmage, drive once every time your team has the ball.",
      },
    ],
  },
  {
    id: "center",
    name: "Hold center forward",
    line: "Win the spot, keep it, and do something with the ball",
    ask: "Do you keep your spot in front of the goal?",
    weeks: [
      {
        name: "Win the spot",
        read: ["#center-forward/spot", "Win the spot"],
        swim: "Easy laps & legs",
        land: "eggs",
        attempt: "Get to the 2 meter line first, and hold it for 10 seconds. Forget about the ball.",
      },
      {
        name: "Ask for the ball",
        read: ["#center-forward/ask", "Ask for the ball"],
        swim: "Harder, for center forward: hold and go",
        land: "chair",
        attempt: "Keep your near arm on your defender, and show the other hand to every passer.",
      },
      {
        name: "Know your shot",
        read: ["#center-forward/shots", "Three shots"],
        swim: "Steady 100s",
        land: "cannon",
        attempt: "Each time you get the ball, feel which shoulder they're on and take the shot that goes with it.",
      },
      {
        name: "Turn",
        read: ["#center-forward/turn", "Turn"],
        swim: "Harder, for center forward: hold and go",
        land: "stage",
        attempt: "Turn a quarter of the way at least twice, even when you end up passing.",
      },
      {
        name: "Pass it back out",
        read: ["#center-forward/pass-out", "Pass it back out"],
        swim: "Sprint & recover",
        land: "eggs",
        attempt: "When a second defender comes, find who they left. Try for two passes that lead to a shot.",
      },
      {
        name: "Put it together",
        read: ["#two-seconds/forward", "Two seconds, at center forward"],
        swim: "Game pace",
        land: "diamond",
        attempt: "Play center forward for the whole scrimmage, and come out for a break before you're worn out.",
      },
    ],
  },
  {
    id: "shoot",
    name: "Score more from outside",
    line: "Choose the shot, then make it",
    ask: "When you're open outside, do you score?",
    weeks: [
      {
        name: "Look at their hands",
        read: ["#shooting/goalie", "Read the goalie's hands"],
        swim: "Easy laps & legs",
        land: "cold",
        attempt: "Before every shot, look at the goalie's hands first. Then choose.",
      },
      {
        name: "Use the far corner",
        read: ["#shooting/where", "From where you are"],
        swim: "Hip turns & head-up",
        land: "cannon",
        attempt: "From the side, shoot only at the far corner for the whole practice.",
      },
      {
        name: "Shoot high",
        read: ["#level-up/beat-the-goalie", "Beat the goalie"],
        swim: "Sprint & recover",
        land: "eggs",
        attempt: "After an easy warm-up, take ten shots at the high corners. Only the high ones count.",
      },
      {
        name: "One good fake",
        read: ["#shooting/fakes", "Fakes"],
        swim: "Harder, for flats: drive, stop, shoot",
        land: "cold",
        attempt: "Fake once, look at what the goalie did, and then shoot or pass.",
      },
      {
        name: "Around a hand",
        read: ["#shooting/block", "Around the block"],
        swim: "Steady 100s",
        land: "stage",
        attempt: "Ask a teammate to hold up one hand and move it each time. Say what's open, then shoot there.",
      },
      {
        name: "In the game",
        read: ["#level-up/beat-the-goalie", "Beat the goalie, at game speed"],
        swim: "Game pace",
        land: "cannon",
        attempt: "Shoot every time you're open in the scrimmage, and count how many were on goal.",
      },
    ],
  },
  {
    id: "defend",
    name: "Stop who you're guarding",
    line: "Stay with a driver, and give away less",
    ask: "Do you stay with the person you're guarding?",
    weeks: [
      {
        name: "Hips up",
        read: ["#flat/stop", "Stop a driver"],
        swim: "Hip turns & head-up",
        land: "spin",
        attempt: "Keep your hips at the surface whenever you're on defense, even when your player is resting.",
      },
      {
        name: "Move on every pass",
        read: ["#flat/press", "Press"],
        swim: "Steady 100s",
        land: "chair",
        attempt: "Change where you are on every pass, even when your player stays still.",
      },
      {
        name: "Start on time",
        read: ["#flat/stop", "Stop a driver"],
        swim: "Harder, for center defender: get there first",
        land: "moguls",
        attempt: "Pick the fastest person there and guard them. Start swimming when they do.",
      },
      {
        name: "Guard center forward",
        read: ["#center-defender/body", "Hips up, hands light"],
        swim: "Sprint & recover",
        land: "stage",
        attempt: "Take a turn on the center forward. Push with your legs, and keep your hands light.",
      },
      {
        name: "Get back first",
        read: ["#point/back", "First one back"],
        swim: "Harder, for the point: first one back",
        land: "counter",
        attempt: "When your team shoots, be one of the first two people back. Point at who each person should take.",
      },
      {
        name: "A whole scrimmage",
        read: ["#two-seconds/defender", "Two seconds, at center defender"],
        swim: "Game pace",
        land: "diamond",
        attempt: "Ask to guard one of the strongest players for the whole scrimmage.",
      },
    ],
  },
  {
    id: "counter",
    name: "Win the counterattack",
    line: "Be first down the pool, and still have legs at the end",
    ask: "When the ball turns over, are you one of the first to go?",
    weeks: [
      {
        name: "Go right away",
        read: ["#flat/counter", "Counterattack"],
        swim: "Steady 100s",
        land: "bunny",
        attempt: "Every time the ball turns over, take three hard strokes before you look around.",
      },
      {
        name: "Your own lane",
        read: ["#flat/counter", "Counterattack"],
        swim: "Counterattack 50s",
        land: "chair",
        attempt: "Pick a lane with nobody in it, and stay in it all the way down.",
      },
      {
        name: "Swim with your head up",
        read: ["#two-seconds", "Two seconds"],
        swim: "Hip turns & head-up",
        land: "cold",
        attempt: "Look for the ball twice on the way down, and have a hand ready when you get there.",
      },
      {
        name: "Sprint again and again",
        read: ["#wing", "Wing guide"],
        swim: "Harder, for wings: the long swim",
        land: "counter",
        attempt: "Go on every counterattack for the first half of the scrimmage, with or without the ball.",
      },
      {
        name: "Finish it",
        read: ["#level-up/beat-the-goalie", "Beat the goalie"],
        swim: "Counterattack 50s",
        land: "eggs",
        attempt: "When you're alone with the goalie, get your legs under you before you shoot.",
      },
      {
        name: "Until the last whistle",
        read: ["#point/back", "First one back"],
        swim: "Harder, for wings: the long swim",
        land: "diamond",
        attempt: "Go on every counterattack for the last ten minutes, when everybody is tired.",
      },
    ],
  },
];
/** The things to do in a week. */
const PARTS = ["read", "swim", "land", "attempt"];
const RATES = [["no", "Not yet"], ["some", "Sometimes"], ["yes", "Most of the time"]];

const STORE = "six-weeks";
/** @typedef {{ goal: string, week: number, done: string[], rates: Record<string, string> }} Plan done has "0-read" and so on */
/** @returns {Plan | null} */
export function readPlan() {
  try {
    const s = JSON.parse(localStorage.getItem(keptAs(STORE)) || "null"), goal = GOALS.find((g) => g.id === s?.goal);
    if (!goal || !Array.isArray(s.done)) return null;
    const week = Math.min(5, Math.max(0, Math.floor(Number(s.week) || 0)));
    return { goal: goal.id, week, done: s.done, rates: s.rates && typeof s.rates === "object" ? s.rates : {} };
  } catch (_) {
    return null;
  }
}
/** @param {Plan | null} plan */
function keepPlan(plan) {
  try {
    const key = keptAs(STORE);
    plan ? localStorage.setItem(key, JSON.stringify(plan)) : localStorage.removeItem(key);
  } catch (_) { /* no storage: the plan lasts until the page closes */ }
}

export function sixWeeks() {
  let plan = readPlan(), sure = false;
  const root = h("div", { class: "guide-page", id: "six-weeks" });
  /** @param {string} [focus] */
  const save = (focus) => {
    keepPlan(plan);
    sure = false;
    draw(focus);
  };

  function pick() {
    fill(
      root,
      p("Pick one thing to get better at.", "guide-lead"),
      h(
        "div",
        { class: "play-list" },
        GOALS.map((g) =>
          h(
            "button",
            {
              class: "play-link six-goal",
              onclick: () => {
                plan = { goal: g.id, week: 0, done: [], rates: {} };
                save("h3");
              },
            },
            h("b", { text: g.name }),
            h("small", { text: g.line }),
          )
        ),
      ),
      p("Each week takes two or three short sessions on your own, and the practices you already go to.", "muted"),
    );
  }

  /** @param {Goal} goal @param {Plan} now */
  function week(goal, now) {
    const w = goal.weeks[now.week], c = classById(w.land);
    const rows = [
      [
        "read",
        w.read[0].includes("level-up") || w.read[0].includes("two-seconds") ? "Play" : "Read",
        w.read[1],
        w.read[0],
      ],
      ["swim", "Swim", w.swim, "#sets/solo-all"],
      ["land", "On land", c ? `${c.name}, ${classMinutes(c)} min` : "", "#at-home/" + w.land],
      ["attempt", "Try at practice", w.attempt, ""],
    ];
    const last = now.week === 5, rated = now.rates[now.week];
    fill(
      root,
      h("div", { class: "eyebrow", text: goal.name }),
      h("h3", { class: "guide-big", text: `Week ${now.week + 1}: ${w.name}`, tabindex: -1 }),
      h(
        "ol",
        { class: "six-bar", "aria-label": "Your six weeks" },
        goal.weeks.map((x, i) =>
          h(
            "li",
            {},
            h("button", {
              text: String(i + 1),
              "aria-label": `Week ${i + 1}: ${x.name}`,
              "aria-current": i === now.week ? "step" : undefined,
              "data-full": String(PARTS.every((part) => now.done.includes(i + "-" + part))),
              "data-k": "week" + i,
              onclick: () => {
                now.week = i;
                save(`[data-k=week${i}]`);
              },
            }),
          )
        ),
      ),
      h(
        "section",
        { class: "panel six-list" },
        rows.map(([part, label, text, href]) => {
          const id = now.week + "-" + part, on = now.done.includes(id);
          return h(
            "div",
            { class: "six-row" },
            h(
              "label",
              { class: "six-tick" },
              h("input", {
                type: "checkbox",
                checked: on,
                "data-k": part,
                "aria-label": `Done: ${label}, ${text}`,
                onchange: () => {
                  now.done = on ? now.done.filter((x) => x !== id) : [...now.done, id];
                  save(`[data-k=${part}]`);
                },
              }),
            ),
            h(
              "div",
              {},
              h("small", { class: "muted", text: label }),
              href ? h("a", { class: "link", href, text }) : h("b", { text }),
            ),
          );
        }),
      ),
      h(
        "section",
        { class: "panel" },
        h("b", { text: goal.ask }),
        choose(goal.ask, RATES, rated, (to) => {
          now.rates[now.week] = to;
          save(`[data-k="${goal.ask + to}"]`);
        }),
      ),
      last && rated ? ending(goal, now) : null,
      last ? null : h("button", {
        class: "btn primary",
        text: `Go to week ${now.week + 2}`,
        onclick: () => {
          now.week++;
          save("h3");
          scrollTo(0, 0);
        },
      }),
      sure
        ? h(
          "div",
          { class: "panel" },
          p("This takes away your ticks and your answers."),
          h("button", {
            class: "btn",
            text: "Pick another goal",
            onclick: () => {
              plan = null;
              save("button");
            },
          }),
          h("button", {
            class: "btn primary",
            text: "Keep this one",
            onclick: () => {
              sure = false;
              draw("[data-k=change]");
            },
          }),
        )
        : h("button", {
          class: "btn",
          text: "Change my goal",
          "data-k": "change",
          onclick: () => {
            sure = true;
            draw(".panel:last-of-type .primary");
          },
        }),
      p("A week can take longer than a week. Your plan is kept on this device.", "muted"),
    );
  }
  /** @param {Goal} goal @param {Plan} now */
  function ending(goal, now) {
    const first = Object.keys(now.rates).map(Number).sort((a, b) => a - b)[0],
      name = new Map(/** @type {any} */ (RATES));
    return h(
      "div",
      { class: "home-cheer" },
      confetti(),
      h("small", { text: "Six weeks" }),
      big(goal.name),
      p(
        first < 5
          ? `In week ${first + 1} you said "${name.get(now.rates[first]).toLowerCase()}". Now you say "${
            name.get(now.rates[5]).toLowerCase()
          }".`
          : "You got to the end. Tell a teammate, and let them be impressed.",
      ),
    );
  }
  /** @param {string} [focus] */
  function draw(focus) {
    const goal = plan && GOALS.find((g) => g.id === plan?.goal);
    if (plan && goal) week(goal, plan);
    else pick();
    if (focus) /** @type {HTMLElement | null} */ (root.querySelector(focus))?.focus({ preventScroll: true });
  }
  draw();
  return [
    root,
    p(
      "What to try comes from the guides, and each one says where it got it. The order of the weeks is ours. If something hurts, stop, and look it up in Body care.",
      "muted",
    ),
    h("a", { class: "link", href: "#body-care", text: "Open Body care" }),
  ];
}
