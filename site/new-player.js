// New player path (D5, docs/gold-star-plan.md): 5 short cards readable in under 5 minutes before practice #1.
// Loaded only when opened (#new-player). Zero database calls and zero auto-loaded third-party embeds.
import { add, fill, h } from "./view-helpers.js?v=__BUILD__";

const COLORS = { 1: "#c9362c", 2: "#b85c00", 3: "#8a6d00", 4: "#2f7d1f", 5: "#1c6fb8", 6: "#8240a8", G: "#4a4a4a" };
const svg = (tag, attrs, ...kids) => {
  const e = document.createElementNS("http://www.w3.org/2000/svg", tag);
  for (const [k, v] of Object.entries(attrs)) if (v != null) e.setAttribute(k, v);
  return add(e, ...kids);
};

function poolBase(ariaLabel, ...extras) {
  return svg(
    "svg",
    { viewBox: "0 0 720 415", class: "pool", role: "img", "aria-label": ariaLabel },
    svg("path", { class: "marks", d: "M0 73H720M0 298H720" }),
    svg("path", { class: "goal", d: "M241 354v40h237v-40" }),
    svg("text", { class: "mark", x: 710, y: 55 }, "5m"),
    svg("text", { class: "mark", x: 710, y: 289 }, "2m"),
    ...extras,
  );
}

function capNode(spot, [x, y]) {
  const c = COLORS[spot] || COLORS.G, solid = spot === "G";
  return svg(
    "g",
    { transform: "translate(" + x + " " + y + ")" },
    solid
      ? svg("rect", { x: -24, y: -24, width: 48, height: 48, rx: 8, fill: c })
      : svg("circle", { r: 26, fill: "#ffffff", stroke: c, "stroke-width": 5 }),
    svg("text", { fill: solid ? "#ffffff" : c }, spot),
  );
}

function boxDiagram() {
  return poolBase(
    "Pool diagram showing the 6 m direct-shot line, the 5 m penalty mark, and the 2 m goal area",
    svg("path", { class: "marks", d: "M0 28H720" }),
    svg("text", { class: "mark", x: 710, y: 22 }, "6m"),
    svg("circle", { cx: 360, cy: 73, r: 6, fill: "#ffffff", stroke: "#111111", "stroke-width": 2 }),
    svg("rect", {
      x: 83,
      y: 298,
      width: 553,
      height: 56,
      fill: "#c9362c",
      "fill-opacity": "0.18",
      stroke: "#c9362c",
      "stroke-width": 3,
      "stroke-dasharray": "8 6",
    }),
    svg("text", { x: 360, y: 328, class: "small", fill: "#c9362c" }, "2m box"),
    capNode("1", [45, 326]),
    capNode("5", [675, 326]),
    capNode("G", [360, 354]),
  );
}

const FORMATIONS = {
  "6v6": {
    label: "6-on-6",
    note: "Standard US 6-on-6 numbering: 1–5 arc around the perimeter left to right, and 6 is hole set.",
    spots: [
      ["1", [110, 310], "Left wing"],
      ["2", [185, 165], "Left flat"],
      ["3", [360, 115], "Point"],
      ["4", [535, 165], "Right flat"],
      ["5", [610, 310], "Right wing"],
      ["6", [360, 250], "Hole set"],
      ["G", [360, 354], "Goalie"],
    ],
  },
  "6v5": {
    label: "6-on-5 (4-2)",
    note: "Standard US 6-on-5 numbering counts right-to-left on the 2 m line (1, 2, 3, 6) with 4 and 5 up top.",
    spots: [
      ["6", [115, 315], "Left wing"],
      ["3", [225, 290], "Left post"],
      ["2", [495, 290], "Right post"],
      ["1", [605, 315], "Right wing"],
      ["5", [245, 150], "Top left"],
      ["4", [475, 150], "Top right"],
      ["G", [360, 354], "Goalie"],
    ],
  },
};

function formationCard(mode, onMode) {
  const f = FORMATIONS[mode];
  return h(
    "div",
    { class: "np-body" },
    h(
      "div",
      { class: "row np-toggle", role: "group", "aria-label": "Formation numbering" },
      h("button", {
        class: "btn sm",
        text: "6-on-6",
        "aria-pressed": String(mode === "6v6"),
        onclick: () => onMode("6v6"),
      }),
      h("button", {
        class: "btn sm",
        text: "6-on-5 (4-2)",
        "aria-pressed": String(mode === "6v5"),
        onclick: () => onMode("6v5"),
      }),
    ),
    poolBase(
      f.label + " standard US position numbers",
      ...f.spots.map(([spot, pt]) => capNode(spot, pt)),
    ),
    h("p", { class: "muted", text: f.note }),
    h(
      "ul",
      { class: "plain np-list" },
      f.spots.filter(([s]) => s !== "G").map(([spot, , name]) => h("li", {}, h("b", { text: spot + " — " }), name)),
    ),
  );
}

const GLOSSARY = [
  [
    "Hole set (Set)",
    "The center forward posted right in front of the goal (spot 6 in 6-on-6), holding position with their back to the cage.",
  ],
  ["Hole D", "The defender guarding hole set, working to deny entry passes or steal the ball."],
  [
    "6-on-5 (Man-up)",
    "A power play after a defender is excluded. Count down the 20-second exclusion and watch for re-entry after a turnover.",
  ],
  [
    "Press vs. Drop / Zone",
    "Press means guarding tightly 1-on-1; drop (or zone) means sagging off a perimeter player to help double-team hole set.",
  ],
  ["Counter", "Fast break swimming the other way right after a turnover or save."],
  [
    "Ordinary foul vs. Exclusion",
    "An ordinary foul stops play briefly for a quick free pass. An exclusion (kickout) sends the defender to the re-entry corner for up to 20 seconds of play.",
  ],
  [
    "Shot clock",
    "USA Water Polo gives you 30 seconds on a new possession. A corner throw or a rebound your team recovers resets it to 20. A defensive exclusion gives you at least 20. Shoot before the horn.",
  ],
  [
    "Taking a free throw",
    "Restart promptly. Pass or let the ball visibly leave your hand onto the water in front of you, then pick it up or dribble. Put it in play before you fake a shot.",
  ],
  [
    "Dry pass vs. Wet pass",
    "A dry pass lands directly in your hand in the air; a wet pass lands on the water just in front of you to pick up.",
  ],
];

const WHISTLES = [
  ["1 short whistle", "Ordinary foul — player who was fouled gets a quick free pass."],
  [
    "Multiple short whistles",
    "Exclusion (kickout) — defender swims to the re-entry corner for up to 20 seconds (6-on-5).",
  ],
  ["1 long whistle", "Goal, 5 m penalty throw, or end of the quarter."],
  ["Ball under", "Turnover if you push or hold the ball underwater while a defender is guarding you."],
  ["Offensive foul", "Turnover for pushing off a defender with your free arm or swimming over them."],
];

const CARDS = [
  { short: "1. Practice", title: "What to expect at practice #1" },
  { short: "2. 2 m box", title: "Pool lines & the 2 m box" },
  { short: "3. Positions", title: "US position numbers" },
  { short: "4. Glossary", title: "Plain-English glossary" },
  { short: "5. Whistles", title: "Whistles & hand signals" },
];

export function newPlayerView() {
  const state = { index: 0, formation: "6v6" };
  let startX = null, startY = null;
  const host = h("section", { class: "panel np-card", id: "new-player" });

  function go(next) {
    state.index = Math.max(0, Math.min(CARDS.length - 1, next));
    draw();
  }

  host.addEventListener("touchstart", (e) => {
    startX = e.touches[0]?.clientX ?? null;
    startY = e.touches[0]?.clientY ?? null;
  }, { passive: true });
  host.addEventListener("touchend", (e) => {
    if (startX === null || startY === null) return;
    const dx = (e.changedTouches[0]?.clientX ?? startX) - startX;
    const dy = (e.changedTouches[0]?.clientY ?? startY) - startY;
    startX = startY = null;
    if (Math.abs(dx) >= 48 && Math.abs(dx) > Math.abs(dy) * 1.5) go(state.index + (dx < 0 ? 1 : -1));
  }, { passive: true });

  function cardContent() {
    if (state.index === 0) {
      return h(
        "div",
        { class: "np-body" },
        h("p", { text: "Welcome to SF Tsunami! You don't need to know any plays before jumping in." }),
        h(
          "ul",
          { class: "plain np-list" },
          h(
            "li",
            {},
            h("b", { text: "What to bring: " }),
            "swimsuit, goggles, towel, and water. The club provides caps and balls.",
          ),
          h(
            "li",
            {},
            h("b", { text: "Typical flow: " }),
            "short swim warm-up, eggbeater & passing drills, then a balanced scrimmage.",
          ),
          h(
            "li",
            {},
            h("b", { text: "One hand on the ball: " }),
            "field players use only one hand at a time (goalies can use two).",
          ),
          h(
            "li",
            {},
            h("b", { text: "Plays unlock after #1: " }),
            "once you check in to your first practice, the team Plays tab opens up automatically.",
          ),
        ),
      );
    }
    if (state.index === 1) {
      return h(
        "div",
        { class: "np-body" },
        boxDiagram(),
        h(
          "ul",
          { class: "plain np-list" },
          h(
            "li",
            {},
            h("b", { text: "5 m line: " }),
            "take penalty throws from the center mark.",
          ),
          h(
            "li",
            {},
            h("b", { text: "6 m line: " }),
            "if the ball is outside 6 m when an ordinary foul is called, you can take an immediate shot from there.",
          ),
          h(
            "li",
            {},
            h("b", { text: "2 m box (shaded): " }),
            "stay behind the ball if you enter the box without it. Think of a post player coming in behind the ball for a tip-in.",
          ),
          h(
            "li",
            {},
            h("b", { text: "Wings inside 2 m: " }),
            "wings 1 and 5 show how you can swim inside 2 m while staying wide of the box.",
          ),
        ),
      );
    }
    if (state.index === 2) {
      return formationCard(state.formation, (m) => {
        state.formation = m;
        draw();
      });
    }
    if (state.index === 3) {
      return h(
        "dl",
        { class: "np-dl" },
        ...GLOSSARY.flatMap(([term, def]) => [h("dt", { text: term }), h("dd", { text: def })]),
      );
    }
    return h(
      "div",
      { class: "np-body" },
      h(
        "dl",
        { class: "np-dl" },
        ...WHISTLES.flatMap(([term, def]) => [h("dt", { text: term }), h("dd", { text: def })]),
      ),
      h(
        "p",
        { class: "muted" },
        "Want to see referee hand signals in motion? ",
        h("a", {
          href: "https://assets.nfhs.org/storyblok/f/1022696/x/82e4847e4e/2026-28-nfhs-water-polo-official-signals.pdf",
          target: "_blank",
          rel: "noopener noreferrer",
          text: "Official water polo hand signals chart",
        }),
        " or ",
        h("a", {
          href: "https://www.youtube.com/watch?v=uVnRwsBAwTo",
          target: "_blank",
          rel: "noopener noreferrer",
          text: "CWPA referee education video",
        }),
        " (opens in a new tab; requires a connection).",
      ),
    );
  }

  function draw() {
    const card = CARDS[state.index];
    fill(
      host,
      h(
        "nav",
        { class: "np-steps", "aria-label": "New player guide cards" },
        CARDS.map((c, i) =>
          h("button", {
            class: "btn sm",
            text: c.short,
            "aria-current": i === state.index ? "step" : null,
            "aria-pressed": String(i === state.index),
            onclick: () => go(i),
          })
        ),
      ),
      h("p", { class: "eyebrow", text: "Card " + (state.index + 1) + " of " + CARDS.length }),
      h("h2", { text: card.title }),
      cardContent(),
      h(
        "div",
        { class: "row np-nav" },
        h("button", { class: "btn", text: "Back", disabled: state.index === 0, onclick: () => go(state.index - 1) }),
        state.index < CARDS.length - 1
          ? h("button", { class: "btn primary", text: "Next", onclick: () => go(state.index + 1) })
          : h("a", { class: "btn primary", href: "#practices", text: "Back to practices" }),
      ),
    );
  }

  draw();
  return [
    h("a", { href: "#practices", class: "link", text: "← Practices" }),
    h("h2", { class: "page-title", text: "New player guide" }),
    host,
  ];
}
