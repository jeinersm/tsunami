// @ts-check
// The goalie guide (#goalie): for regular goalies, and for the night somebody asks who can go in goal. Fifteen chapters
// (five in goalie-more.js, two in goalie-practice.js), a tool that shows how much of the goal you cover, and a game of ten shots. Works signed
// out, and asks the database only which chapters have been checked.
import { yourPosition } from "./my-position.js?v=__BUILD__";
import { S } from "./app-state.js?v=__BUILD__";
import { newsChoice } from "./club-news.js?v=__BUILD__";
import { big, choose, confetti, drawing, guide, list, p, quiz, series, styled } from "./guide-parts.js?v=__BUILD__";
import { more } from "./goalie-more.js?v=__BUILD__";
import { practice } from "./goalie-practice.js?v=__BUILD__";
import { fromBooks } from "./guide-sources.js?v=__BUILD__";
import { goalkeeper, savesDemo, shotAt, still, ZONES } from "./guide-people.js?v=__BUILD__";
import { runClass } from "./home-class.js?v=__BUILD__";
import { classMinutes } from "./home-classes.js?v=__BUILD__";
import { ballNode, capNode, svg } from "./pool-svg.js?v=__BUILD__";
import { add, fill, h } from "./view-helpers.js?v=__BUILD__";
export { styled };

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

const cover = () => [
  h("h2", { class: "page-title", text: "Goalie guide" }),
  p('For regular goalies, and for the night somebody says "Can you go in goal?"', "guide-lead"),
  savesDemo([0, 5, 1, 3, 2], { wear: readBest().wear }).root,
];

/* ---------- where to stand ---------- */
const GX = 350, GY = 70, HALF = 75; // the goal from above, 3 meters wide, at 50 units a meter
/** @param {boolean} [down] a player down: the ball goes from one attacker to the next */
function angle(down = false) {
  /** @type {number[]} */ let ball = [160, 250];
  let middle = false;
  const cone = svg("path", { fill: "#c9362c", opacity: 0.22 }), cover = svg("path", { fill: "#6aaa92", opacity: 0.75 });
  const cap = svg("g", {}, capNode("G", { transform: "scale(.8)" }));
  const attackers = svg("g", {});
  const keeper = svg(
    "g",
    {},
    svg("rect", {
      x: -34,
      y: -7,
      width: 68,
      height: 14,
      rx: 7,
      fill: "#8fd0b8",
      stroke: "#1f2745",
      "stroke-width": 2,
    }),
    cap,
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
    attackers,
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
    cap.setAttribute("transform", `rotate(${-turn})`);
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
  if (down) {
    // The six attackers in a 4-2, with the numbers the plays use, and who the ball goes to next.
    const spots = [[90, 175], [270, 165], [430, 165], [235, 300], [465, 300], [610, 175]];
    const order = [0, 3, 4, 5, 4, 0, 3, 2];
    const others = spots.map(([x, y], i) =>
      svg("g", { transform: `translate(${x} ${y - 34}) scale(.7)` }, capNode(String(i + 1), {}, "6v5"))
    );
    fill(attackers, ...others);
    let turn = 0, /** @type {number} */ frame = 0;
    const pass = () => {
      const from = ball, to = spots[order[turn = (turn + 1) % order.length]], start = performance.now();
      cancelAnimationFrame(frame);
      const step = (/** @type {number} */ now) => {
        const t = still() ? 1 : Math.min(1, (now - start) / 450);
        ball = [0, 1].map((i) => from[i] + (to[i] - from[i]) * t);
        draw();
        if (t < 1 && view.isConnected) frame = requestAnimationFrame(step);
      };
      step(start);
    };
    ball = spots[0];
    draw();
    return panel(
      p("Pass the ball around, and see where you should be each time. Green is what you cover."),
      view,
      h("button", { class: "btn primary", text: "Pass it", onclick: pass }),
      says,
    );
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
  /** @type {{ zone: number, picked: number | null, from: number, skip: boolean, long: number, began: number, over: number,
   *   wet?: boolean } | null} */
  let live = null;
  const goal = goalkeeper({
    wear: saved.wear,
    onDraw(time, it) {
      if (!live) return;
      live.began ||= time;
      const t = (time - live.began) / live.long;
      if (t >= 1 && !live.over) landed(live, time);
      if (live.wet) return it.ball(null);
      const now = shotAt(live.zone, live.from, live.over ? 1 + (time - live.over) / 700 : t, live.skip, stopped(live));
      if (live.over && now[0][1] > 124) {
        live.wet = true;
        it.splash(now[0], now[1], time);
        return it.ball(null);
      }
      it.ball(...now);
    },
  });
  const stopped = (/** @type {any} */ one) => one.picked === one.zone;
  const score = h("div", { class: "guide-score" });
  const says = h("p", { class: "guide-lead guide-says", role: "status" });
  goal.over.setAttribute("role", "group");
  goal.over.setAttribute("aria-label", "The goal, seen by the shooter");
  fill(
    goal.over,
    ZONES.map((zone, i) => {
      const spot = svg("circle", {
        cx: zone.at[0],
        cy: zone.at[1],
        r: 17,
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
    if (!live || live.over || live.picked != null) return;
    live.picked = i;
    goal.reach(i);
  }
  function shoot() {
    shot++;
    board();
    goal.reach(null);
    const zone = Math.floor(Math.random() * ZONES.length), low = zone === 3 || zone === 5;
    live = {
      zone,
      picked: null,
      skip: low && Math.random() < 0.5,
      from: 35 + Math.random() * 130,
      long: slow ? 2100 : 1250 - shot * 50,
      began: 0,
      over: 0,
    };
    goal.hurry(true);
  }
  /** The ball gets to the goal. @param {NonNullable<typeof live>} one @param {number} time */
  function landed(one, time) {
    one.over = time;
    if (stopped(one)) got++;
    const tip = one.skip
      ? "It bounced off the water, so keep your hands low until it does."
      : one.zone === 1
      ? "On a lob, kick back first and reach late."
      : one.zone === 3 || one.zone === 5
      ? "Start with your hands at the surface and low shots are easier."
      : "Your legs get you up there, so kick before you reach.";
    says.textContent = stopped(one)
      ? SAVED[said++ % SAVED.length]
      : `Goal, ${ZONES[one.zone].name.toLowerCase()}. ${tip}`;
    board();
    setTimeout(() => {
      if (goal.root.isConnected) shot < 10 ? shoot() : finish();
    }, slow ? 1500 : 1000);
  }
  function finish() {
    const [, rank, line] = RANKS.find(([least]) => got >= Number(least)) || RANKS[3];
    const won = OUTFITS.filter((o) => o.saves > saved.best && o.saves <= got);
    if (got > saved.best) saved.best = got;
    if (won.length) saved.wear = won[won.length - 1].id;
    keep(saved);
    live = null;
    goal.ball(null);
    goal.dress(saved.wear);
    goal.reach(null);
    goal.hurry(false);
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
          goal.dress(saved.wear);
          drawWardrobe(true);
        })
        : null,
      next && p(`Save ${next.saves} of 10 to win the ${next.name.toLowerCase()}.`, "muted"),
    );
    if (focus) /** @type {HTMLElement} */ (wardrobe.querySelector("[aria-pressed=true]")).focus();
  }
  board();
  drawPace();
  drawWardrobe();
  says.textContent = "Tap where the shot is going before it gets there.";
  return panel(goal.root, score, says, ending, start, settings);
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
  "Keep your hands in front of your shoulders and scull. When the ball is past 6 meters they're just under the surface. " +
  "From 6 to 4 meters they're on it, and closer than that they're out of the water.",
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
      "Stay on the goal line until the whistle. Then spread wide and low, because most penalty shots go to the low corners. " +
      "Watch their throwing arm, and go when the ball does.",
    wrong:
      "Moving before you mean to. Good shooters wait for it. Some goalies do pick a side on purpose, and you can read " +
      "about that in One on one, and penalties.",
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
  "Get the ball under control first. Take a second before you throw.",
  "Look far, then near. The best pass goes to someone swimming away from their defender.",
  "Throw it onto the water about an arm's length ahead of them, so they can keep swimming. If nobody can reach them, throw " +
  "it to their hand.",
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
    seconds: 60,
    zones: [4],
  },
  {
    title: "Low corners",
    say: "Easy low shots, left and then right. Get set in the middle after each one.",
    seconds: 75,
    zones: [3, 5],
  },
  {
    title: "High corners",
    say: "Easy high shots, left and then right. Legs first, hand last.",
    seconds: 75,
    zones: [0, 2],
  },
  {
    title: "Skip shots",
    say: "Your partner bounces it off the water. Hands low until it comes up.",
    seconds: 60,
    zones: [3, 5],
  },
  { title: "Lobs", say: "Kick back to the far post and wait for the ball to drop.", seconds: 45, zones: [1] },
  {
    title: "Five jumps",
    say: "Hands to the crossbar, one every few seconds. Land with your legs going.",
    seconds: 30,
    zones: [1],
  },
  { title: "Game speed", say: "Your partner shoots anywhere, and means it.", seconds: 45, zones: [0, 1, 2, 3, 4, 5] },
];
/** The warm-up as a class on the same clock as the ones in Train at home. It's done in the water, so nothing is logged there.
 * @type {import("./home-classes.js").Timed} */
const WARM_UP_CLASS = {
  name: "Goalie warm-up",
  light: "blue",
  blocks: [{
    title: "In the water",
    stations: WARM_UP.map(({ title }) => title),
    work: 60,
    rest: 10,
    rounds: 1,
    together: true,
  }],
  own: Object.fromEntries(WARM_UP.map(({ title, say, seconds, zones }) => [title, {
    name: title,
    words: say,
    seconds,
    picture: (moving) =>
      (moving && zones.length ? savesDemo(zones, { skip: title === "Skip shots" }) : goalkeeper()).root,
  }])),
};
function warmUp() {
  const box = h("section", { class: "panel", id: "goalie-warm-up" });
  function start() {
    const away = (/** @type {() => void} */ then) => () => {
      room.remove();
      then();
    };
    const room = runClass({
      cls: WARM_UP_CLASS,
      onDone: away(() => {
        fill(
          box,
          h(
            "div",
            { class: "home-cheer" },
            confetti(),
            h("h3", { text: "You're warm.", tabindex: -1 }),
            p("Thank your partner, who has been throwing things at you for ten minutes."),
          ),
          h("button", { class: "btn", text: "Do it again", onclick: start }),
        );
        box.querySelector("h3")?.focus({ preventScroll: true });
      }),
      onStop: away(() => box.querySelector("button")?.focus({ preventScroll: true })),
    });
    add(box, room);
  }
  return fill(
    box,
    h("ol", { class: "set-steps" }, WARM_UP.map((s) => h("li", {}, h("b", { text: s.title + ". " }), s.say))),
    p(`${classMinutes(WARM_UP_CLASS)} minutes. It beeps when it's time to change.`, "muted"),
    h("button", { class: "btn primary", text: "Start the warm-up", onclick: start }),
  );
}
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
      fromBooks([
        ["rules", "WP 4.1 and 21.8", "The red cap, and two hands only within 6 meters of your own goal."],
        ["wilson", "", "Facing the ball, keeping your hands ready, and getting any part of you in front of it."],
      ], "An arm's length from the line is where we'd start. Move up as you get used to it."),
    ],
  },
  {
    id: "ready",
    title: "Get ready for the shot",
    line: "Your legs do most of the work",
    words: READY,
    draw: () => [
      p("It looks like goalies save with their hands, but your legs do most of it.", "guide-lead"),
      panel(list(READY)),
      panel(
        big("Practice it at home"),
        p("Corner reaches teach you to push off one leg and reach late."),
        drawing("cornerReach"),
        p("Eggs Benefit works on your eggbeater and ends with corner reaches."),
        series(["goalie", "eggs"]),
        p('Doing the 12 weeks in Train at home? Choose Goalie under "Make it yours", and you get blocks and corner reaches.'),
      ),
      panel(
        big("Practice it in the water"),
        p("Swim sets has six sets for goalies: legs, a warm-up swim, jumps, passes, lobs and coming out. Add a little more each week."),
        p("Sore muscles are fine. Stop if your knees or hips hurt."),
        h("a", { class: "btn", href: "#sets/goalie", text: "Open Swim sets" }),
      ),
      fromBooks([
        [
          "wilson",
          "",
          "How you hold yourself, where your hands go, letting your legs take over, and stopping when it hurts.",
        ],
        ["manual", "pages 65 to 67", "High knees, and pushing off your legs first."],
        ["elite", "", "In 15 players on Germany's national teams, a stronger eggbeater went with higher jumps."],
      ]),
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
      fromBooks(
        [
          ["wilson", "", "The line from the ball to the middle of the goal, and covering the near side first."],
        ],
        "The green and red are drawn from the size of the goal, which is 3 meters wide. They leave out your legs and the water.",
      ),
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
              savesDemo(shot.zones, { skip: shot.name === "Skip shot" }).root,
              p(shot.how),
              h("p", {}, h("b", { text: "What goes wrong: " }), shot.wrong),
            ),
          )
        ),
      ),
      fromBooks([
        ["wilson", "", "One hand or two, how to turn for a lob, and where penalty shots go."],
        ["rules", "WP 24.2", "Where you have to be before a penalty shot."],
      ]),
    ],
  },
  {
    id: "ten",
    title: "Ten shots",
    line: "A game. Save enough and your goalie gets a boa",
    words: "A game of ten shots, with a tip after each goal.",
    draw: () => [p("This game trains your eyes. For your legs, come to practice.", "guide-lead"), saves()],
  },
  {
    id: "shout",
    title: "What to shout",
    line: "What to tell your defenders, and when",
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
      fromBooks([
        ["wilson", "", "Short, positive words, names, and calling the shot clock."],
        ["snyder", "page 75", "Why your defenders wait to hear from you."],
      ], "The words themselves are the ones we use."),
    ],
  },
  {
    id: "after",
    title: "After the shot",
    line: "What to do with a save, and with a goal",
    words: [AFTER, LET_IN],
    draw: () => [
      p("After a save, you start your team's next attack.", "guide-lead"),
      panel(big("You stopped it"), list(AFTER)),
      panel(big("It went in"), list(LET_IN)),
      fromBooks([
        ["wilson", "", "Getting control first, looking far and then near, and what to do with a goal."],
      ]),
    ],
  },
  ...more({ pass: () => angle(true) }),
  {
    id: "warm-up",
    title: "Ten-minute warm-up",
    line: "With a partner and a timer",
    words: WARM_UP.map(({ title, say, seconds }) => [title, say, seconds]),
    draw: () => [
      p("Grab a partner and a few balls. Shots start easy and get harder.", "guide-lead"),
      warmUp(),
    ],
  },
  ...practice,
];

/** @param {{ open: string, mark?: import("./coach-reads.js").Mark, act?: any }} options */
export const view = ({ open, mark, act }) =>
  guide({
    id: "goalie",
    after: yourPosition("goalie"),
    name: "Goalie guide",
    cover: () => [
      ...cover(),
      S.me && act ? newsChoice("goalies", act, "Tell me when a practice needs a goalie") : null,
    ],
    chapters: CHAPTERS,
    open,
    mark,
  });
