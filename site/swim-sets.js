// Swim sets and dryland (D6, docs/gold-star-plan.md): pool-deck cards readable at arm's length and cached offline.
// Zero database calls. Precached by sw.js so players can open sets on deck with no signal.
import { fill, h, isSunTheme, toggleSunTheme } from "./view-helpers.js?v=__BUILD__";

const DECK_KEY = "tsunami.deck_big";

const GROUPS = [
  {
    id: "rec",
    label: "Recreational Fundamentals",
    sets: [
      {
        title: "Pool warm-up & hip pivots",
        time: "15 min · 400 yd / m",
        steps: [
          "200 easy freestyle (every 4th length head-up polo swim)",
          "4 × 25 on :45 — start on back, hip-pivot to stomach at mid-pool",
          "4 × 25 on :45 — head-up dribble (or eyes-up freestyle) easy to strong",
          "4 × :30 eggbeater / :15 rest — hands at surface, focus on steady hips",
        ],
      },
      {
        title: "Eggbeater with a ball",
        time: "8 min · 1 ball per pair",
        steps: [
          "Pairs 3–4 m apart. Try 4 × :30 easy eggbeater / :15 rest, alternating the hand holding the ball.",
          "Then 4 × :30 passing / :15 rest. Catch dry with hips up and return the ball without dipping it.",
          "Finish with 2 × 25 easy head-up dribble, right hand out and left hand back.",
        ],
      },
      {
        title: "Base leg & short sprint set",
        time: "12 min · 250 yd / m",
        steps: [
          "6 × 25 on :45 — odd: fast first half into easy finish; even: easy out, fast last half",
          "3 rounds: :20 easy eggbeater → :10 hands-up high eggbeater → :20 rest",
          "100 easy cool-down",
        ],
      },
    ],
  },
  {
    id: "int",
    label: "Intermediate",
    sets: [
      {
        title: "Head-up transitions & turns",
        time: "20–22 min · 800 yd / m",
        steps: [
          "200 swim + 100 breaststroke/eggbeater kick warm-up",
          "8 × 25 on :35 — sprint head-up to mid-pool, stop into eggbeater for 3 s, sprint to wall",
          "6 × 50 on 1:05 — 25 polo freestyle + 25 back-to-stomach hip pivots every 5 strokes",
          "4 × :40 eggbeater / :20 rest — wrists out, 3 quick lunges on the last 10 s",
        ],
      },
      {
        title: "Counter-attack build set",
        time: "15 min · 550 yd / m",
        steps: [
          "3 rounds (30 s rest between rounds):",
          "↳ 2 × 50 on :55 — strong counter pace",
          "↳ 2 × 25 on :30 — all-out sprint, head up into the wall",
          "100 easy choice cool-down",
        ],
      },
    ],
  },
  {
    id: "comp",
    label: "Competitive",
    sets: [
      {
        title: "Explosive polo quickness",
        time: "22 min · 950 yd / m",
        steps: [
          "300 warm-up (mix free, back, head-up)",
          "8 × 25 on :30 — Bursts of 4: 4 explosive head-up strokes, 4 easy, repeat to wall",
          "6 × 25 on :35 — High Elbows: start in eggbeater, pop up and sprint past midpoint, hold 5 s",
          "6 × 50 on :55 — odd: fast length / controlled length; even: controlled length / fast length",
          "5 × :30 eggbeater / :15 rest — elbows out, 3 explosive jumps per round",
        ],
      },
      {
        title: "In-and-out conditioning",
        time: "12–15 min · 400 yd / m",
        steps: [
          "4 rounds (45 s rest between rounds):",
          "↳ 1 × 25 sprint from dead stop on :30",
          "↳ :20 hands-high eggbeater in deep end (or with ball)",
          "↳ 1 × 50 game-pace counter on :55",
          "100 easy swim down",
        ],
      },
    ],
  },
  {
    id: "goalie",
    label: "Goalie",
    sets: [
      {
        title: "Goalie legs & corner lunges",
        time: "10 min · 1 ball per pair",
        steps: [
          "2 × :30 relaxed eggbeater / :15 rest. Start square, hands at the surface.",
          "4 × :20 side-to-side across the cage / :20 rest. Stay square to a partner on the perimeter.",
          "4 × :20 alternating corner lunges / :25 rest. A partner points or feeds a catchable ball on each rep.",
          "Reset to center between reps. Start low, then progress to high corners when you can land balanced.",
        ],
      },
    ],
  },
  {
    id: "dryland",
    label: "Dryland",
    sets: [
      {
        title: "12-minute pool-deck AMRAP (no gear)",
        time: "12 min · bodyweight",
        steps: [
          "10 squat jumps (soft landing, chest up)",
          "10 push-ups (or incline push-ups on bench)",
          "20 Russian twists (or dead bugs for low-back friendly core)",
          "10 reverse lunges per leg",
          "30 s hollow body hold — repeat for 12 minutes, rest as needed",
        ],
      },
      {
        title: "5-minute shoulder warm-up (pre-practice)",
        time: "5 min · band or bodyweight",
        steps: [
          "15 arm circles forward + 15 backward (small to big)",
          "15 scapular push-ups (or wall slides)",
          "15 external rotations per arm (elbow pinned to ribs)",
          "10 inchworms into 20 s plank",
        ],
      },
      {
        title: "Hip mobility & upper-back rotation",
        time: "4 min · bodyweight",
        steps: [
          "6 side lunges each way. Sit back and shift gently until you feel the inner thigh open.",
          "6 slow 90/90 hip switches each way, using your hands for support as needed.",
          "6 standing upper-back rotations each way. Cross your arms and turn your ribs while keeping hips forward.",
        ],
      },
    ],
  },
  {
    id: "drills",
    label: "Drill bank",
    sets: [
      {
        title: "Passing & shooting warm-up drills",
        time: "Practice drill bank",
        steps: [
          "3s passing: 3 players in a line, 4–5 m apart. Pass through the middle; catch dry with hips up and elbow high.",
          "Monkey in the middle: 2 passers 5 m apart and 1 defender between them. Show one lane, pass through the other. Rotate on a steal.",
          "UCLA triangle: 3 players in a 4–5 m triangle, 1 ball. Pass around the triangle, then reverse on a call. Get your hips up before the catch.",
          "2-line shots with blockers: put one line at each flat with a blocker between the shooter and goalie. Alternate sides. Call who takes each corner.",
          "Post-to-post at 5 m: one feeder and two shooters across the face of goal. Skip the pass across the cage for a one-touch finish.",
        ],
      },
      {
        title: "Transition & game-IQ drills",
        time: "Practice drill bank",
        steps: [
          "Counter with a chaser: start at mid-pool with one attacker and add players until you have 3v2. Release the chaser a stroke behind. Keep the wings wide until a defender commits.",
          "Follow the whistle: line up across the pool. One whistle means sprint; two means hip-pivot; three means drop toward the ball. Keep your head up to see the next cue.",
        ],
      },
    ],
  },
];

function readBig() {
  try {
    return localStorage.getItem(DECK_KEY) === "1";
  } catch (_) {
    return false;
  }
}

function saveBig(on) {
  try {
    localStorage.setItem(DECK_KEY, on ? "1" : "0");
  } catch (_) { /* ignore when storage is disabled */ }
}

export function swimSetsView({ offline = false } = {}) {
  const state = { group: "rec", big: readBig() };
  const host = h("section", { class: "panel sets-panel", id: "swim-sets" });

  function draw() {
    host.classList.toggle("deck-big", state.big);
    const active = GROUPS.find((g) => g.id === state.group) || GROUPS[0];
    fill(
      host,
      h(
        "div",
        { class: "row sets-top" },
        h("span", { class: "chip", text: offline ? "Offline ready" : "Works offline" }),
        h("button", {
          class: "btn sm",
          text: "Large text",
          "aria-pressed": String(state.big),
          onclick: () => {
            state.big = !state.big;
            saveBig(state.big);
            draw();
          },
        }),
        h("button", {
          class: "btn sm",
          text: "Sun mode",
          "aria-pressed": String(isSunTheme()),
          onclick: () => {
            toggleSunTheme();
            draw();
          },
        }),
      ),
      h(
        "div",
        { class: "sets-tabs", role: "group", "aria-label": "Set level" },
        GROUPS.map((g) =>
          h("button", {
            class: "btn sm",
            text: g.label,
            "aria-pressed": String(g.id === active.id),
            onclick: () => {
              state.group = g.id;
              draw();
            },
          })
        ),
      ),
      ["rec", "int", "comp"].includes(active.id)
        ? h("p", {
          class: "muted",
          text: "25 is one length in a 25 yd or 25 m pool. Add rest if you need it to hold form.",
        })
        : null,
      ...active.sets.map((s) =>
        h(
          "article",
          { class: "set-card" },
          h(
            "div",
            { class: "row sets-head" },
            h("h3", { text: s.title }),
            h("span", { class: "muted", text: s.time }),
          ),
          h(
            "ul",
            { class: "set-steps" },
            s.steps.map((line) => h("li", { text: line })),
          ),
        )
      ),
    );
  }

  draw();
  return [
    offline ? null : h("a", { href: "#training", class: "link", text: "← Training" }),
    h("h2", { class: "page-title", text: "Swim sets & dryland" }),
    host,
  ];
}
