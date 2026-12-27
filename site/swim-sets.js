// Swim sets and dryland (D6, docs/gold-star-plan.md): pool-deck cards readable at arm's length and cached offline.
// Zero database calls. Precached by sw.js so players can open sets on deck with no signal.
import { isSunTheme, toggleSunTheme } from "./theme.js?v=__BUILD__";
import { fill, h } from "./view-helpers.js?v=__BUILD__";

const DECK_KEY = "tsunami.deck_big";

const GROUPS = [
  {
    id: "rec",
    label: "Recreational Fundamentals",
    sets: [
      {
        title: "Pool warm-up & hip pivots",
        time: "15 min · ~500 yd",
        steps: [
          "200 yd easy freestyle (every 4th length head-up polo swim)",
          "4 × 25 yd on :45 — start on back, hip-pivot to stomach at mid-pool",
          "4 × 25 yd on :45 — head-up dribble (or eyes-up freestyle) easy to strong",
          "4 × :30 eggbeater / :15 rest — hands at surface, focus on steady hips",
        ],
      },
      {
        title: "Base leg & short sprint set",
        time: "12 min · ~300 yd",
        steps: [
          "6 × 25 yd on :45 — odd: fast first 10 yd into easy finish; even: easy out, fast last 10 yd",
          "3 rounds: :20 easy eggbeater → :10 hands-up high eggbeater → :20 rest",
          "100 yd easy cool-down",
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
        time: "20 min · ~750 yd",
        steps: [
          "200 yd swim + 100 yd breaststroke/eggbeater kick warm-up",
          "8 × 25 yd on :35 — 10 yd sprint head-up, stop into eggbeater for 3 s, sprint to wall",
          "6 × 50 yd on 1:05 — 25 yd polo freestyle + 25 yd back-to-stomach hip pivots every 5 strokes",
          "4 × :40 eggbeater / :20 rest — wrists out, 3 quick lunges on the last 10 s",
        ],
      },
      {
        title: "Counter-attack build set",
        time: "15 min · ~600 yd",
        steps: [
          "3 rounds (30 s rest between rounds):",
          "↳ 2 × 50 yd on :55 — strong counter pace",
          "↳ 2 × 25 yd on :30 — all-out sprint, head up last 5 yd",
          "100 yd easy choice cool-down",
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
        time: "22 min · ~900 yd",
        steps: [
          "300 yd warm-up (mix free, back, head-up)",
          "8 × 25 yd on :30 — Bursts of 4: 4 explosive head-up strokes, 4 easy, repeat to wall",
          "6 × 25 yd on :35 — High Elbows: start in eggbeater, pop up and sprint 15 yd, hold 5 s at flags",
          "6 × 50 yd on :55 — odd: fast 25 / controlled 25; even: controlled 25 / fast 25",
          "5 × :30 eggbeater / :15 rest — elbows out, 3 explosive jumps per round",
        ],
      },
      {
        title: "In-and-out conditioning",
        time: "18 min · ~700 yd",
        steps: [
          "4 rounds (45 s rest between rounds):",
          "↳ 1 × 25 yd sprint from dead stop on :30",
          "↳ :20 hands-high eggbeater in deep end (or with ball)",
          "↳ 1 × 50 yd game-pace counter on :55",
          "100 yd easy swim down",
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
          "3s passing: groups of 3 in a line — catch dry, turn hips, deliver crisp pass under light pressure",
          "Monkey in the middle: 2 passers vs. 1 defender working passing lanes & fakes (swap on steal)",
          "UCLA triangle: 3-spot quick-release triangle emphasizing hips up before catching",
          "2-line shots with blockers: perimeter catch-and-shoot over an active 1-arm field block",
          "Post-to-post at 5 m: quick skip passes across the cage into one-timer finishes",
        ],
      },
      {
        title: "Transition & game-IQ drills",
        time: "Practice drill bank",
        steps: [
          "1v0 → 2v1 → 3v2 with chaser: attack downhill at game speed while trailing defender sprints back",
          "Follow the whistle: react immediately on whistle to sprint, hip-pivot, or drop to ball-side",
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
          text: "Arm's-length text",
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
