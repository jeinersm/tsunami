// @ts-check
// The challenges in Play it live (live.js). Each one is about one decision, so a good choice counts even when the goalie makes the save.
const gap = (g, s) =>
  Math.min(
    ...Object.keys(g.P).filter((x) => x[0] === "X" && x !== g.out).map((x) =>
      Math.hypot(g.P[x].at[0] - g.P[s].at[0], g.P[x].at[1] - g.P[s].at[1])
    ),
  );
const inFront = ([x, y]) => y < 235 && Math.abs(x - 360) < 150;
const far = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);

/** Says "done" when it's done, or a sentence when a try didn't count and the play goes on. `m` is a place to remember things. */
/** @type {any[]} */
export const CHALLENGES = [
  {
    id: "open",
    miss: "Swim in hard, then turn and come straight back out. That's when your defender is late.",
    title: "Get open",
    you: "2",
    defense: "press",
    speed: "0.45",
    goal: "Catch a pass with your defender well clear of you.",
    how: "Swim toward the goal until your defender comes with you. Then turn and come back for the ball.",
    done: "You caught it with room to shoot or pass.",
    check(g, e) {
      if (e?.kind === "catch" && e.to === "2") {
        return gap(g, "2") > 74 ? "done" : "Your defender was too close. Pass it back and try again.";
      }
    },
    hint: (g) => gap(g, "2") > 72 ? "You're open. Wait for the pass." : "Drag away from X2.",
  },
  {
    id: "extra",
    title: "Find the open player",
    you: "4",
    slip: true,
    defense: "down",
    speed: "0.45",
    goal: "With six against five, pass to the teammate who has the best shot.",
    how:
      "The defense has one player fewer, so they can't cover everyone. They leave someone different open each time. Look at all four teammates near the goal before you pass.",
    done: "That was the best pass you had.",
    from: "tactics",
    look(g, m) {
      if (g.ball.by === g.you) m.c = g.choices(g.you).filter((c) => c.to !== "shoot" && !c.lob);
    },
    check(g, e, m) {
      if (e?.kind !== "pass" || e.from !== g.you || !m.c) return;
      const c = m.c.find((x) => x.to === e.to), top = m.c[0];
      return c && c.worth > 0.2 && c.worth > top.worth * 0.85
        ? "done"
        : top.worth > 0.2
        ? `Number ${top.to} had the better shot. Get it back and look again.`
        : "Nobody had a good shot yet. Moving it was fine.";
    },
    hint: () => "Get ready. The ball is coming back.",
  },
  {
    id: "drop",
    miss: "Get closer while X4 is helping in front of the goal, then shoot right away.",
    title: "Make them pay for dropping",
    you: "4",
    defense: "d45",
    speed: "0.45",
    goal: "Move in while your defender is gone, and take a good shot.",
    how:
      "Your defender keeps leaving you to help in front of the goal. Swim in closer as they leave, catch the ball and shoot before they get back. A shot from where you started doesn't count.",
    done: "You shot while your defender was gone.",
    check(g, e) {
      if (e?.kind === "shot" && e.from === "4") return e.odds >= 0.36 && g.P["4"].at[1] < 262 ? "done" : null;
    },
    hint: (g) =>
      g.P["4"].at[1] > 300 && gap(g, "4") > 70
        ? "X4 has left you. Move in."
        : gap(g, "4") > 60
        ? "You're open. Wait for the pass."
        : "Drag to open water.",
  },
  {
    id: "drive",
    miss: "Get past your defender early, then stay between them and the ball.",
    title: "Drive to the goal",
    you: "2",
    defense: "press",
    speed: "0.45",
    goal: "Catch the ball in front of the goal, or earn a penalty shot.",
    how:
      "Swim past your defender all the way to the front of the goal, and stay on the side where the ball is. Go around your defender, not into them.",
    done: "You got in front of the goal and caught it there.",
    from: "driveIn",
    check(g, e) {
      if (g.over?.kind === "penalty" && g.over.from === "2") return "done";
      if (e?.kind === "catch" && e.to === "2") {
        return inFront(g.P["2"].at) ? "done" : "That was too far out. Pass it, then drive.";
      }
    },
    hint: (g) =>
      inFront(g.P["2"].at) ? "You're in front. Stay on the ball side." : "Swim past X2 to the front of the goal.",
  },
  {
    id: "side",
    miss: "When the ball moves, swim around X6 before the next pass comes.",
    title: "Win the ball side",
    you: "6",
    defense: "press",
    speed: "0.45",
    goal: "As center forward, catch the ball with your defender behind you.",
    how:
      "Stay between your defender and whoever has the ball. When the ball moves, move with it, before the next pass comes.",
    done: "Your defender couldn't reach the ball without going through you.",
    from: "entry",
    look(g, m) {
      const by = g.ball.by && g.P[g.ball.by].at;
      if (by) m.by = [...by];
    },
    check(g, e, m) {
      if (e?.kind === "catch" && e.to === "6" && m.by) {
        return far(g.P.X6.at, m.by) > far(g.P["6"].at, m.by) ? "done" : "You caught it, but X6 was on the ball side.";
      }
    },
    hint: (g) => {
      const by = g.P[g.ball.by || "3"].at;
      return far(g.P.X6.at, by) > far(g.P["6"].at, by) + 8
        ? "You have the ball side. Hold it."
        : "Get between X6 and the ball.";
    },
  },
  {
    id: "kickout",
    miss: "Get the ball on the ball side first. Then turn in toward the goal, and let it go while X6 is holding you.",
    title: "Draw a kickout",
    you: "6",
    defense: "press",
    speed: "0.45",
    more: true,
    goal: "Get your defender kicked out, or earn a penalty shot.",
    how:
      "Catch the ball, then turn and move toward the goal with your defender on you. Once you're closer than where you caught it, press Let it go. If they're still holding you, they're kicked out. Backing into them without turning doesn't earn a call.",
    done: "They held you, and the referee called it.",
    from: "forward",
    check(g, e) {
      if (e?.kind === "kickout" || g.over?.kind === "penalty" && g.over.from === "6") return "done";
    },
    hint: (g) => {
      const by = g.P[g.ball.by || "3"].at;
      return far(g.P.X6.at, by) > far(g.P["6"].at, by) + 8
        ? "You have the ball side. Hold it."
        : "Get between X6 and the ball.";
    },
    ball: (g) =>
      !g.turned() || !g.canLetGo()
        ? "Turn in toward the goal."
        : g.hold < 1.2
        ? "Keep hold of it a moment."
        : "Now press Let it go.",
  },
  {
    id: "lob",
    miss: "Swim away from X1 along the side of the pool. When there's space around you, turn on Lob and shoot.",
    title: "Lob from the wing",
    you: "1",
    by: "1",
    defense: "m",
    speed: "0.45",
    more: true,
    goal: "Lob it once the goalie has come to your side.",
    how:
      "When you have the ball out wide, the goalie comes over to the near post and leaves the far side open. Wait until they get there, turn on Lob, then shoot. Shoot too early and the goalie is still in the middle.",
    done: "You lobbed it from a good spot.",
    from: "lob",
    look(g, m) {
      m.gap = gap(g, "1");
      m.lean = g.lean(g.P["1"].at);
    },
    check(_g, e, m) {
      if (e?.kind === "shot" && e.from === "1") return e.lob && m.lean > 0.85 && m.gap > 50 ? "done" : null;
    },
    hint: (g) => gap(g, "1") > 60 ? "You're open. Wait for the pass." : "Get away from X1, but stay wide.",
    ball: (g) =>
      gap(g, "1") <= 50
        ? "Swim clear of X1."
        : g.lean(g.P["1"].at) < 0.85
        ? "Wait for the goalie to come over."
        : "Now lob it.",
  },
  {
    id: "guard",
    mover: "2",
    title: "Stay with your player",
    you: "X2",
    defense: "press",
    speed: "0.45",
    goal: "Be in the right place for 12 of the first 17 seconds.",
    how:
      "The dashed circle is where our High-Line Press wants you. It moves every time the ball or your player moves, so start swimming as soon as it does.",
    done: "You kept up with every pass.",
    from: "press",
    check(g, _e, m) {
      if (far(g.rightSpot("X2"), g.P.X2.at) < 44) m.t = (m.t || 0) + 1 / 30;
      m.swum = (m.swum || 0) + Math.hypot(...g.P.X2.v) / 30;
      // The play can also end early because of someone else, and then most of the time in place is enough.
      const early = g.over && g.t > 5 && m.t / g.t > 0.75, won = g.over?.kind === "intercepted" && g.over.by === "X2";
      if (m.swum > 150 && (m.t >= 12 || early || won)) return "done";
      if (g.t > 17) return "lost";
    },
    lost: "You were out of place too long.",
    left: (m) => Math.max(0, Math.ceil(12 - (m.t || 0))) + " seconds to go",
  },
  {
    id: "deny",
    feed: "6",
    title: "Keep it away from center",
    you: "X6",
    defense: "press",
    speed: "0.45",
    goal: "Don't let their center forward catch the ball for 18 seconds.",
    how:
      "Stay between number 6 and the ball. Every time the ball moves, swim around to the new side before the pass comes.",
    done: "They had to play without their center forward.",
    from: "defender",
    spot: (g) => {
      const a = g.P["6"].at, b = g.ball.at, d = far(a, b) || 1;
      return [a[0] + (b[0] - a[0]) / d * 46, a[1] + (b[1] - a[1]) / d * 46];
    },
    check(g, e, m) {
      if (e?.kind === "catch" && e.to === "6") return "lost";
      m.swum = (m.swum || 0) + Math.hypot(...g.P.X6.v) / 30;
      m.t = g.t;
      if (m.t >= 18 || m.swum > 60 && g.over?.kind === "intercepted" && g.over.by === "X6") return "done";
    },
    lost: "Number 6 caught it.",
    left: (m) => Math.max(0, Math.ceil(18 - (m.t || 0))) + " seconds to go",
  },
  {
    id: "foul",
    title: "Foul, then drop",
    you: "X2",
    feed: "6",
    defense: "press",
    speed: "0.45",
    goal: "Foul number 2 when they have the ball, then get in front of their center forward.",
    how:
      "A foul with the ball is only a free throw, and it gives you time. Foul number 2 from the goal side, then drop back between the ball and number 6 before the next pass. Don't foul someone who doesn't have the ball, because that's a kickout.",
    done: "The foul stopped the play, and you used the time to help.",
    from: "tactical",
    spot: (g, m) => m?.f ? g.P["6"].at.map((n, i) => n + (g.ball.at[i] - n) * 0.45) : g.rightSpot("X2"),
    check(g, e, m) {
      if (e?.kind === "foul" && e.from === "X2") m.f = g.t;
      if (e?.kind === "catch" && e.to === "6") return "lost";
      if (m.f && e?.kind === "catch") return m.f = 0, "The ball moved before you got there. Foul and drop right away.";
      if (m.f && g.ball.by && far(g.P.X2.at, this.spot(g, m)) < 48) return "done";
    },
    hint: (g) =>
      g.ball.by === "2"
        ? "Foul number 2 now."
        : g.ball.fly?.who === "2"
        ? "It's coming to 2. Get close."
        : "Stay close to 2, on the goal side.",
    lost: "Number 6 caught it.",
    after: "Get close to number 2 while the ball is in the air, so you can foul as soon as they have it.",
  },
  {
    id: "last",
    title: "Last play",
    defense: "press",
    speed: "1",
    clock: 12,
    free: true,
    goal: "You're down by one with 12 seconds left. Help your team score.",
    how: "This one is at game speed, in the position you picked in the setup. Any goal counts, by you or a teammate.",
    done: "You tied the game.",
    check(g) {
      if (g.over?.kind === "goal") return "done";
    },
  },
];
export { gap };
