// @ts-check
// The goalie guide (#goalie): for regular goalies, and for the night somebody asks who can go in goal. Eight chapters, a
// tool that shows how much of the goal you cover, and a game of ten shots. Works signed out, and asks the database only
// which chapters have been checked.
import { big, choose, confetti, drawing, follow, guide, list, p, quiz, styled } from "./guide-parts.js?v=__BUILD__";
import { ballNode, svg } from "./pool-svg.js?v=__BUILD__";
import { fill, h } from "./view-helpers.js?v=__BUILD__";
export { styled };

const RED = "#c9362c", SKIN = "#8fd0b8", INK = "#161616", PINK = "#f07ab0", GOLD = "#f0cb4b";
const PRIDE = ["#e54a44", "#f28a37", "#f0cb4b", "#5aae6e", "#438bc9", "#8d61bd"];
const panel = (...kids) => h("section", { class: "panel" }, ...kids);

/* ---------- what the goalie wears, won in Ten shots ---------- */
const OUTFITS = [
  { id: "cap", name: "Just the cap", saves: 0 },
  { id: "boa", name: "Boa", saves: 4 },
  { id: "tiara", name: "Tiara", saves: 7 },
  { id: "cape", name: "Cape", saves: 10 },
];
const STORE = "tsunami.goalie";
function readBest() {
  try {
    const saved = JSON.parse(localStorage.getItem(STORE) || "null");
    const best = Math.min(10, Math.max(0, saved?.best | 0));
    return { best, wear: OUTFITS.find((o) => o.id === saved?.wear && o.saves <= best)?.id || "cap" };
  } catch (_) {
    return { best: 0, wear: "cap" };
  }
}
function keep(saved) {
  try {
    localStorage.setItem(STORE, JSON.stringify(saved));
  } catch (_) { /* no storage: it lasts until the page closes */ }
}

/** The goalie from the front, with the middle of the head at 0,0. @param {string} wear */
function goalie(wear) {
  const cape = wear === "cape" &&
    PRIDE.map((fill, i) =>
      svg("path", { fill, d: `M${-78 + i * 26} 106L${-30 + i * 10} 34H${-20 + i * 10}L${-52 + i * 26} 106Z` })
    );
  const boa = (wear === "boa" || wear === "cape") &&
    [-44, -30, -14, 2, 18, 34, 46].map((x, i) =>
      svg("circle", { cx: x, cy: 46 + (i % 2) * 7 - Math.abs(x) / 9, r: 13, fill: PINK })
    );
  const tiara = (wear === "tiara" || wear === "cape") && svg(
    "g",
    {},
    svg("path", {
      d: "M-28-32L-32-60L-15-46L0-70L15-46L32-60L28-32Q0-44-28-32Z",
      fill: GOLD,
      stroke: "#a87b10",
      "stroke-width": 2,
    }),
    svg("circle", { cy: -50, r: 5, fill: PINK }),
  );
  return [
    cape,
    svg("path", { d: "M-46 95q4-75 46-75t46 75z", fill: SKIN }),
    boa,
    svg("circle", { r: 38, fill: SKIN }),
    svg("path", { d: "M-40-2a40 40 0 0 1 80 0q-40-16-80 0z", fill: RED }),
    svg("circle", { cx: -39, cy: 4, r: 9, fill: RED }),
    svg("circle", { cx: 39, cy: 4, r: 9, fill: RED }),
    svg("text", { y: -23, fill: "#ffffff", class: "guide-small" }, "1"),
    svg("path", {
      d: "M-13 3v5M13 3v5M-9 18q9 9 18 0",
      stroke: INK,
      "stroke-width": 5,
      "stroke-linecap": "round",
      fill: "none",
    }),
    tiara,
  ].flat();
}
const net = (left, top, right, bottom) => {
  const down = [1, 2, 3, 4, 5, 6].map((i) => left + (right - left) * i / 7),
    over = [1, 2, 3].map((i) => top + (bottom - top) * i / 4);
  return svg(
    "g",
    {},
    svg("path", {
      d: `M${left} ${bottom}V${top}H${right}V${bottom}`,
      fill: "#ffffff88",
      stroke: "#ffffff",
      "stroke-width": 16,
    }),
    svg("path", {
      d: down.map((x) => `M${x} ${top}V${bottom}`).join("") + over.map((y) => `M${left} ${y}H${right}`).join(""),
      stroke: "#88aaaa",
      "stroke-width": 1.5,
      opacity: 0.6,
    }),
  );
};
const waves = (y, bottom) =>
  svg("path", { d: `M0 ${y}q35-14 70 0t70 0 70 0 70 0 70 0 70 0 70 0 70 0 70 0 70 0V${bottom}H0Z`, fill: "#2f8f9d" });
const sky = (bottom) => svg("rect", { width: 700, height: bottom, fill: "#cfe6f2" });

const cover = () => [
  h("h2", { class: "page-title", text: "Goalie guide" }),
  p('For regular goalies, and for the night somebody says "Can you go in goal?"', "guide-lead"),
  svg(
    "svg",
    { viewBox: "0 0 700 260", class: "guide-scene", "aria-hidden": "true" },
    sky(260),
    net(150, 34, 550, 230),
    svg("path", { d: "M318 196L236 98M382 196L464 98", stroke: SKIN, "stroke-width": 28, "stroke-linecap": "round" }),
    svg("circle", { cx: 236, cy: 92, r: 21, fill: SKIN }),
    svg("circle", { cx: 464, cy: 92, r: 21, fill: SKIN }),
    svg("g", { transform: "translate(350 146)" }, goalie(readBest().wear)),
    waves(222, 260),
  ),
];

/* ---------- where to stand ---------- */
const GX = 350, GY = 70, HALF = 75; // the goal from above, 3 meters wide, at 50 units a meter
function angle() {
  /** @type {number[]} */ let ball = [160, 250];
  let middle = false;
  const cone = svg("path", { fill: RED, opacity: 0.22 }), cover = svg("path", { fill: "#6aaa92", opacity: 0.75 });
  const number = svg("text", { fill: "#ffffff", class: "guide-small" }, "1");
  const keeper = svg(
    "g",
    {},
    svg("rect", { x: -32, y: -7, width: 64, height: 14, rx: 7, fill: "#f6a58f" }),
    svg("circle", { r: 19, fill: RED }),
    number,
  );
  const shot = ballNode({ r: 19, className: "" }), says = h("p", { class: "guide-lead guide-says", role: "status" });
  const label = (y, text) => svg("text", { x: 662, y, fill: "#4c6358", class: "guide-small" }, text);
  const view = svg(
    "svg",
    {
      viewBox: "0 0 700 400",
      class: "guide-scene guide-drag",
      role: "img",
      "aria-label": "The goal from above, with a shooter's ball and the goalie",
    },
    svg("rect", { width: 700, height: 400, fill: "#eaf4f0" }),
    svg("path", {
      d: "M0 170H700M0 320H700",
      stroke: "#4c6358",
      "stroke-width": 2,
      "stroke-dasharray": "12 9",
      opacity: 0.5,
    }),
    svg("path", { d: `M${GX - HALF} ${GY}v-45h150v45`, fill: "none", stroke: "#4c6358", "stroke-width": 7 }),
    label(150, "2 m"),
    label(300, "5 m"),
    cone,
    cover,
    keeper,
    shot,
  );
  function draw() {
    const [x, y] = ball;
    // The line that splits the angle between the posts, and a spot on it a little in front of the goal line.
    const mid = (Math.atan2(GY - y, GX - HALF - x) + Math.atan2(GY - y, GX + HALF - x)) / 2;
    const hit = x + (GY - y) / Math.tan(mid), out = Math.min(42, (y - GY) * 0.3);
    const at = middle ? [GX, GY + 34] : [hit - Math.cos(mid) * out, GY - Math.sin(mid) * out];
    const face = middle ? -Math.PI / 2 : mid, side = [-Math.sin(face) * 32, Math.cos(face) * 32];
    const reach = [-1, 1].map((s) => {
      const ex = at[0] + side[0] * s, ey = at[1] + side[1] * s;
      return Math.max(GX - HALF, Math.min(GX + HALF, x + (ex - x) * (GY - y) / (ey - y)));
    }).sort((a, b) => a - b);
    cone.setAttribute("d", `M${x} ${y}L${GX - HALF} ${GY}H${GX + HALF}Z`);
    cover.setAttribute("d", `M${x} ${y}L${reach[0]} ${GY}H${reach[1]}Z`);
    const turn = face * 180 / Math.PI + 90;
    keeper.setAttribute("transform", `translate(${at}) rotate(${turn})`);
    number.setAttribute("transform", `rotate(${-turn})`);
    shot.setAttribute("transform", `translate(${ball})`);
    const share = Math.round((reach[1] - reach[0]) / (HALF * 2) * 20) * 5;
    const much = share > 90 ? "almost all of it" : `about ${share}% of it`;
    says.textContent = middle
      ? `Staying in the middle of the goal covers ${much} from here.`
      : `Between the ball and the goal, you cover ${much} before you even reach.` +
        (Math.abs(x - GX) > 190 && y < 230 ? " From the wing, stay by the near post." : "");
  }
  const move = (e) => {
    const point = new DOMPoint(e.clientX, e.clientY).matrixTransform(view.getScreenCTM().inverse());
    ball = [Math.max(25, Math.min(675, point.x)), Math.max(130, Math.min(375, point.y))];
    draw();
  };
  view.addEventListener("pointerdown", (/** @type {PointerEvent} */ e) => {
    view.setPointerCapture(e.pointerId);
    move(e);
  });
  view.addEventListener(
    "pointermove",
    (/** @type {PointerEvent} */ e) => view.hasPointerCapture(e.pointerId) && move(e),
  );
  const picks = h("div");
  function toggle(focus = false) {
    fill(
      picks,
      choose("Where the goalie goes", [[false, "Move with the ball"], [true, "Stay in the middle"]], middle, (key) => {
        middle = key;
        toggle(true);
        draw();
      }),
    );
    if (focus) /** @type {HTMLElement} */ (picks.querySelector("[aria-pressed=true]")).focus();
  }
  toggle();
  draw();
  return panel(
    p("Drag the ball around, or pick a spot. Green is what you cover. Red is what the shooter still sees."),
    view,
    h(
      "div",
      { class: "choices" },
      [["1", [70, 175]], ["2", [170, 300]], ["3", [350, 350]], ["4", [530, 300]], ["5", [630, 175]]].map((
        /** @type {any[]} */ [spot, to],
      ) =>
        h("button", {
          class: "btn sm",
          text: "Ball at " + spot,
          onclick: () => {
            ball = to;
            draw();
          },
        })
      ),
    ),
    picks,
    says,
  );
}

/* ---------- ten shots ---------- */
const ZONES = [
  { at: [190, 130], name: "High left" },
  { at: [350, 105], name: "Lob" },
  { at: [510, 130], name: "High right" },
  { at: [200, 250], name: "Low left" },
  { at: [350, 215], name: "Middle" },
  { at: [500, 250], name: "Low right" },
];
const SAVED = [
  "Saved! Now look up the pool.",
  "Saved! Rude of you, really.",
  "Saved! They'll be thinking about that one in the shower.",
  "Saved! No notes.",
  "Saved! You read that like a horoscope.",
  "Saved! Someone's ex felt that.",
];
const EXCUSES = [
  "The sun was in your eyes. Indoors.",
  "Your cap slipped. It's a very slippery cap.",
  "That was the defense's fault. It always is.",
  "You were being a gracious host.",
  "Mercury is in retrograde, and it was in your goal.",
  "You were looking at the shooter's nails. They were very good nails.",
  "You don't do low corners before 7 PM.",
];
const RANKS = [
  [10, "Nothing gets in without your say", "Ten out of ten. Frame it."],
  [7, "Tonight's doorkeeper", "They can wait in line like everybody else."],
  [4, "Hard to get", "They'll have to buy you dinner first."],
  [0, "Everyone's invited", "Very welcoming. Try it again, and be a little less nice."],
];

function saves() {
  const saved = readBest();
  let slow = true, shot = 0, got = 0, said = Math.floor(Math.random() * SAVED.length);
  /** @type {{ zone: number, picked: number | null } | null} */ let live = null;
  const ball = svg(
    "g",
    { opacity: 0 },
    svg("circle", { r: 24, fill: GOLD, stroke: INK, "stroke-width": 2 }),
    svg("path", { d: "M-22-8q22 16 44 0M0-24v48", fill: "none", stroke: "#c99a1c", "stroke-width": 3 }),
  );
  const arms = svg("path", { fill: "none", stroke: SKIN, "stroke-width": 28, "stroke-linecap": "round" });
  const hands = svg("g", { fill: SKIN }), figure = svg("g", {});
  const body = svg("g", { class: "guide-glide" }, arms, hands, figure);
  const dress = () => fill(figure, goalie(saved.wear));
  /** Both hands to one part of the goal, or back to ready. @param {number[] | null} to */
  function reach(to) {
    const [x, y] = to ? [to[0] - 350, to[1] - 235] : [0, 0], center = Math.abs(x) < 20;
    body.setAttribute("style", `transform:translate(${350 + x * 0.35}px,${235 + Math.min(0, y) * 0.3}px)`);
    const hand = [x * 0.65, y < 0 ? y * 0.7 : y];
    const left = !to ? [-92, 48] : center ? [-14, hand[1] - 24] : x > 0 ? [-85, 55] : hand;
    const right = !to ? [92, 48] : center ? [14, hand[1] - 24] : x < 0 ? [85, 55] : hand;
    arms.setAttribute("d", `M-32 48L${left}M32 48L${right}`);
    fill(hands, [left, right].map(([cx, cy]) => svg("circle", { cx, cy, r: 19 })));
  }
  const score = h("div", { class: "guide-score" });
  const says = h("p", { class: "guide-lead guide-says", role: "status" });
  const view = svg(
    "svg",
    { viewBox: "0 0 700 390", class: "guide-scene", role: "group", "aria-label": "The goal, seen by the shooter" },
    sky(390),
    net(130, 70, 570, 290),
    body,
    waves(300, 390),
    ball,
    ZONES.map((zone, i) => {
      const spot = svg("circle", {
        cx: zone.at[0],
        cy: zone.at[1],
        r: 54,
        fill: "#ffffff",
        "fill-opacity": 0.001,
        role: "button",
        tabindex: 0,
        "aria-label": zone.name,
        class: "guide-spot",
      });
      spot.addEventListener("pointerdown", () => guess(i));
      spot.addEventListener("keydown", (/** @type {KeyboardEvent} */ e) => {
        if (e.key !== "Enter" && e.key !== " ") return;
        e.preventDefault();
        guess(i);
      });
      return spot;
    }),
  );
  const start = h("button", {
    class: "btn primary",
    text: "Start",
    onclick: () => {
      shot = got = 0;
      fill(ending);
      start.hidden = settings.hidden = true;
      says.hidden = false;
      says.textContent = "";
      shoot();
    },
  });
  const ending = h("div"),
    pace = h("div"),
    wardrobe = h("div"),
    settings = h("div", { class: "guide-page" }, pace, wardrobe);
  const board = () =>
    fill(
      score,
      h("span", { text: `Shot ${shot} of 10` }),
      h("span", { text: got + (got === 1 ? " save" : " saves") }),
      h("span", { text: `Your best: ${saved.best}` }),
    );
  function guess(i) {
    if (!live || live.picked != null) return;
    live.picked = i;
    reach(ZONES[i].at);
  }
  function shoot() {
    shot++;
    board();
    reach(null);
    const zone = Math.floor(Math.random() * ZONES.length), [zx, zy] = ZONES[zone].at;
    const low = zone === 3 || zone === 5, lob = zone === 1, skip = low && Math.random() < 0.5;
    const fx = 130 + Math.random() * 440, fy = 375, length = slow ? 2100 : 1250 - shot * 50, began = performance.now();
    live = { zone, picked: null };
    const frame = (now) => {
      if (!view.isConnected) return;
      const t = Math.min(1, (now - began) / length);
      const y = skip
        ? (t < 0.7 ? fy + (300 - fy) * t / 0.7 : 300 + (zy - 300) * (t - 0.7) / 0.3)
        : fy + (zy - fy) * t - Math.sin(t * Math.PI) * (lob ? 150 : 18);
      ball.setAttribute("opacity", "1");
      ball.setAttribute("transform", `translate(${fx + (zx - fx) * t},${y}) scale(${1.5 - t * 0.6})`);
      if (t < 1) return void requestAnimationFrame(frame);
      const stopped = live?.picked === zone;
      live = null;
      if (stopped) got++;
      const tip = skip
        ? "It bounced off the water, so keep your hands low until it does."
        : lob
        ? "On a lob, kick back first and reach late."
        : low
        ? "Start with your hands at the surface and low shots are easier."
        : "Your legs get you up there. Your arms only finish it.";
      says.textContent = stopped ? SAVED[said++ % SAVED.length] : `Goal, ${ZONES[zone].name.toLowerCase()}. ${tip}`;
      board();
      setTimeout(() => {
        ball.setAttribute("opacity", "0");
        if (view.isConnected) shot < 10 ? shoot() : finish();
      }, slow ? 1500 : 1000);
    };
    requestAnimationFrame(frame);
  }
  function finish() {
    const [, rank, line] = RANKS.find(([least]) => got >= Number(least)) || RANKS[3];
    const won = OUTFITS.filter((o) => o.saves > saved.best && o.saves <= got);
    if (got > saved.best) saved.best = got;
    if (won.length) saved.wear = won[won.length - 1].id;
    keep(saved);
    dress();
    reach(null);
    board();
    drawWardrobe();
    says.hidden = true;
    let blamed = Math.floor(Math.random() * EXCUSES.length);
    const excuse = h("p", { role: "status" });
    fill(
      ending,
      h(
        "div",
        { class: "home-cheer" },
        won.length || got === 10 ? confetti() : null,
        h("small", { text: `${got} of 10` }),
        h("h3", { text: rank, tabindex: -1 }),
        p(line),
        won.length ? p(`You won something to wear: ${won.map((o) => o.name.toLowerCase()).join(" and ")}.`) : null,
        excuse,
        got < 10
          ? h("button", {
            class: "btn",
            text: "I need an excuse",
            onclick: () => excuse.textContent = EXCUSES[blamed++ % EXCUSES.length],
          })
          : null,
      ),
    );
    start.textContent = "Ten more";
    start.hidden = settings.hidden = false;
    ending.querySelector("h3").focus({ preventScroll: true });
  }
  function drawPace(focus = false) {
    fill(
      pace,
      choose("Speed", [[true, "Slower"], [false, "Game speed"]], slow, (key) => {
        slow = key;
        drawPace(true);
      }),
    );
    if (focus) /** @type {HTMLElement} */ (pace.querySelector("[aria-pressed=true]")).focus();
  }
  function drawWardrobe(focus = false) {
    const mine = OUTFITS.filter((o) => o.saves <= saved.best), next = OUTFITS.find((o) => o.saves > saved.best);
    fill(
      wardrobe,
      h("h4", { text: "What your goalie wears" }),
      mine.length > 1
        ? choose("What your goalie wears", mine.map((o) => [o.id, o.name]), saved.wear, (key) => {
          saved.wear = key;
          keep(saved);
          dress();
          drawWardrobe(true);
        })
        : null,
      next && p(`Save ${next.saves} of 10 to win the ${next.name.toLowerCase()}.`, "muted"),
    );
    if (focus) /** @type {HTMLElement} */ (wardrobe.querySelector("[aria-pressed=true]")).focus();
  }
  dress();
  reach(null);
  board();
  drawPace();
  drawWardrobe();
  says.textContent = "Tap where the shot is going before it gets there.";
  return panel(view, score, says, ending, start, settings);
}

/* ---------- the chapters' words ---------- */
const FIRST = [
  "Put on a red cap. You can use two hands on the ball while you're within 6 meters of your own goal.",
  "Stay about an arm's length in front of the goal line, with your legs going and your hands at the surface.",
  "Face the ball. When it moves, you move.",
  "Get anything in front of the shot. A save off your forehead counts the same.",
  "Talk the whole time. You can see what nobody else can.",
];
const READY = [
  "Lean forward a little, with your hips high and behind you, so your legs can push you up or sideways.",
  "Keep your eggbeater wide and steady. Save the hard kicks for the shot.",
  "Rest your hands just under the surface, in front of your shoulders, and scull.",
  "When the shooter picks the ball up, get your weight onto your legs and let your hands go light.",
  "To reach a corner, push off the opposite leg. Your hand goes last.",
];
const SHOTS = [
  {
    name: "Power shot",
    line: "Hard and straight, from outside",
    zones: [0, 2],
    how:
      "Go up as their arm comes forward. Block with both hands when it's close to you, and with one when it's in the " +
      "corner. Keep your elbows in front of you so your arms don't get knocked back.",
    wrong: "Going up too early. You're on your way down when the ball arrives.",
  },
  {
    name: "Skip shot",
    line: "Bounces off the water in front of you",
    zones: [3, 5],
    how: "Keep your hands low and your chest over the water. Wait for the bounce, then follow it up.",
    wrong: "Lifting your hands early. The ball goes under them.",
  },
  {
    name: "Lob",
    line: "High and slow, to the far side",
    zones: [1],
    how:
      "Turn your hips and kick back toward the far post. Watch the ball all the way over, and reach when it starts to " +
      "drop.",
    wrong: "Jumping straight up from where you are. It's already past you.",
  },
  {
    name: "Close shot",
    line: "From the center forward, right in front",
    zones: [4, 3, 5],
    how:
      "Come out toward the ball with both arms up and get as big as you can. You're blocking a space, because there " +
      "isn't time to react.",
    wrong: "Staying back on the line. From there they can see the whole goal.",
  },
  {
    name: "Penalty shot",
    line: "From 5 meters, only you and them",
    zones: [0, 2, 3, 5],
    how:
      "Stay on the goal line until the whistle. Keep your hands wide, watch the shoulder of their throwing arm, and " +
      "go when the ball does.",
    wrong: "Guessing a corner before they shoot. Good shooters wait for you to move.",
  },
];
const CALLS = [
  ['"Four\'s open! Go, Dana!"', "Someone is free. Say the number, and who should take them."],
  ['"Drop!"', "You want help in front of the goal."],
  ['"Hand up, right side!"', "Tell the defender which side to block. You take the other one."],
  ['"Ten!"', "Ten seconds are left on the shot clock."],
  ['"Go! Left!"', "You have the ball, and your team should already be swimming."],
  ['"Nice!"', "Someone did what you asked. Tell them, and they'll do it again."],
];
const QUESTIONS = [
  {
    q: "Their 4 is alone on the right, and nobody has noticed. What do you shout?",
    answers: ['"Somebody get that!"', '"Four\'s open! Go, Dana!"', "Nothing. You sigh, loudly."],
    right: 1,
    why: 'Say a number and a name. Everybody thinks "somebody" is somebody else.',
  },
  {
    q: "Their center forward has your defender pinned right in front of you. What do you want?",
    answers: ['"Drop!"', '"Get a room!"', '"Ten!"'],
    right: 0,
    why: "It brings a teammate back to help. The second one is fair, but it won't stop the pass.",
  },
  {
    q: "You made the save. A teammate is swimming away down the left. What now?",
    answers: ["Hold the ball and enjoy the moment", "Pass to whoever is closest", '"Go! Left!" and pass ahead of them'],
    right: 2,
    why:
      "Put it on the water in front of them, on the side away from their defender. Enjoy the moment later, at length.",
  },
  {
    q: "The shooter is at 2 and your defender's arm is up on the right. Which side is yours?",
    answers: ["The left", "The right as well", "Whichever they leave you"],
    right: 0,
    why: "You split the goal between you. When you both cover the same side, the other one is empty.",
  },
];
const AFTER = [
  "Get the ball under control first. A calm second is worth more than a wild throw.",
  "Look far, then near. The best pass goes to someone swimming away from their defender.",
  "Throw it onto the water about an arm's length ahead of them, so they can keep swimming.",
  "Nobody free? Keep the ball, call for someone to come back, and let your team catch its breath.",
  "Swim out a few meters behind your team, and keep talking.",
];
const LET_IN = [
  "Take one breath. Splash your face if you like.",
  'Pick one thing to do differently, such as "hands lower."',
  "Say something out loud to your defense, so they know you're still in it.",
  "Then it's over. Very good goalies let in plenty, and they're insufferable about the ones they stop.",
];
const WARM_UP = [
  { title: "Easy legs", say: "Eggbeater with your hands sculling. Nothing fancy yet.", seconds: 60, zones: [] },
  {
    title: "Post to post",
    say: "Slide from one post to the other, facing your partner the whole way.",
    seconds: 60,
    zones: [],
  },
  {
    title: "Easy catches",
    say: "Your partner throws at your hands from 5 meters. Catch with both.",
    seconds: 90,
    zones: [4],
  },
  {
    title: "Low corners",
    say: "Easy low shots, left and then right. Get set in the middle after each one.",
    seconds: 90,
    zones: [3, 5],
  },
  {
    title: "High corners",
    say: "Easy high shots, left and then right. Legs first, hand last.",
    seconds: 90,
    zones: [0, 2],
  },
  {
    title: "Skip shots",
    say: "Your partner bounces it off the water. Hands low until it comes up.",
    seconds: 60,
    zones: [3, 5],
  },
  { title: "Lobs", say: "Kick back to the far post and wait for the ball to drop.", seconds: 60, zones: [1] },
  {
    title: "Five jumps",
    say: "Hands to the crossbar, one every few seconds. Land with your legs going.",
    seconds: 30,
    zones: [1],
  },
  { title: "Game speed", say: "Your partner shoots anywhere, and means it.", seconds: 60, zones: [0, 1, 2, 3, 4, 5] },
];
/** The goal, with the parts a shot goes to marked. @param {number[]} zones */
const target = (zones) =>
  svg(
    "svg",
    {
      viewBox: "80 40 540 290",
      class: "guide-scene",
      role: "img",
      "aria-label": zones.length
        ? "Where the ball goes: " + zones.map((z) => ZONES[z].name.toLowerCase()).join(", ")
        : "The goal",
    },
    sky(390),
    net(130, 70, 570, 290),
    zones.map((z) =>
      svg("circle", { cx: ZONES[z].at[0], cy: ZONES[z].at[1], r: 34, fill: GOLD, stroke: INK, "stroke-width": 4 })
    ),
    waves(300, 390),
  );

/** @type {import("./guide-parts.js").Chapter[]} */
const CHAPTERS = [
  {
    id: "first",
    title: "First time in goal",
    line: "Five things that are enough for tonight",
    words: FIRST,
    draw: () => [
      p("Someone has to do it, and tonight it's you. These five things are enough.", "guide-lead"),
      panel(h("ol", { class: "set-steps" }, FIRST.map((text) => h("li", { text })))),
      h("div", {
        class: "guide-bubble",
        text: '"It\'s one night. How hard can it be?" Said by every goalie on this team.',
      }),
    ],
  },
  {
    id: "ready",
    title: "Get ready for the shot",
    line: "Your legs do most of the work",
    words: READY,
    draw: () => [
      p("Goalies look like they save with their hands. It's mostly legs.", "guide-lead"),
      panel(list(READY)),
      panel(
        big("Practice it at home"),
        p("Corner reaches teach you to push off one leg and reach late."),
        drawing("cornerReach"),
        h("a", { class: "btn", href: "#at-home", text: "Open Train at home" }),
      ),
      panel(
        big("Practice it in the water"),
        p("Swim sets has four sets for goalies: legs, a warm-up swim, jumps and passes. Add a little more each week."),
        h("a", { class: "btn", href: "#sets", text: "Open Swim sets" }),
      ),
    ],
  },
  {
    id: "stand",
    title: "Where to stand",
    line: "Drag the ball and see how much you cover",
    words:
      "Stay on the line from the ball to the middle of the goal, a little in front of it. From the wing, stay by the near post.",
    draw: () => [
      p("Stay on the line from the ball to the middle of the goal, a little in front of it.", "guide-lead"),
      angle(),
    ],
  },
  {
    id: "shots",
    title: "The five shots",
    line: "Power, skip, lob, close and penalty",
    words: SHOTS,
    draw: () => [
      p("Almost everything thrown at you is one of these.", "guide-lead"),
      panel(
        SHOTS.map((shot, i) =>
          h(
            "details",
            { class: "fold", open: !i },
            h("summary", {}, h("span", {}, shot.name, h("small", { text: shot.line }))),
            h(
              "div",
              { class: "fold-body" },
              target(shot.zones),
              p(shot.how),
              h("p", {}, h("b", { text: "What goes wrong: " }), shot.wrong),
            ),
          )
        ),
      ),
    ],
  },
  {
    id: "ten",
    title: "Ten shots",
    line: "A game. Save enough and your goalie gets a boa",
    words: "A game of ten shots, with a tip after each goal.",
    draw: () => [p("This one trains your eyes. Your legs will have to come to practice.", "guide-lead"), saves()],
  },
  {
    id: "shout",
    title: "What to shout",
    line: "You see everything, so say it",
    words: [CALLS, QUESTIONS],
    draw: () => [
      p("Say it early and say it loud. Use a name if you know it.", "guide-lead"),
      panel(
        h(
          "dl",
          { class: "np-dl" },
          CALLS.flatMap(([call, why]) => [h("dt", { class: "guide-shout", text: call }), h("dd", { text: why })]),
        ),
      ),
      quiz(
        QUESTIONS,
        (right) =>
          right === QUESTIONS.length
            ? "Perfect. You were born to tell people where to be."
            : right > 1
            ? "Good. Now say it louder."
            : "You're too polite for this. We can fix that.",
      ),
    ],
  },
  {
    id: "after",
    title: "After the shot",
    line: "What to do with a save, and with a goal",
    words: [AFTER, LET_IN],
    draw: () => [
      p("Your save is the start of your team's next attack.", "guide-lead"),
      panel(big("You stopped it"), list(AFTER)),
      panel(big("It went in"), list(LET_IN)),
    ],
  },
  {
    id: "warm-up",
    title: "Ten-minute warm-up",
    line: "With a partner and a timer",
    words: WARM_UP.map(({ title, say, seconds }) => [title, say, seconds]),
    draw: () => [
      p("Grab a partner and a few balls. Shots start easy and get harder.", "guide-lead"),
      follow({
        name: "Goalie warm-up",
        start: "Start the warm-up",
        done: "You're warm. Thank your partner, who has been throwing things at you for ten minutes.",
        steps: WARM_UP.map((s) => ({ ...s, show: s.zones.length ? () => target(s.zones) : undefined })),
      }),
    ],
  },
];

/** @param {{ open: string, mark?: import("./coach-reads.js").Mark }} options */
export const view = ({ open, mark }) =>
  guide({ id: "goalie", name: "Goalie guide", cover, chapters: CHAPTERS, open, mark });
