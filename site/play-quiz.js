// @ts-check
// Position quizzes: auto-generated from any saved play with zero extra coach work.
// Loaded only when a player taps "Quiz me" on a play. Keeps private scores locally (no leaderboard).
import { arrowNodes, ballNode, capNode, isDefense, place, poolSvg, svg } from "./pool-svg.js?v=__BUILD__";
import { add, fill, h, plural } from "./view-helpers.js?v=__BUILD__";

const STORAGE_KEY = "tsunami_quiz_scores";
const ROUND_SIZE = 5;
const TAP_RADIUS = 80; // ~11% of the 720px pool width
const norm = (text) => String(text || "").trim().toLowerCase().replace(/\.+$/, "");
const isHold = (text) => norm(text) === "hold";
const sameSide = (a, b) => isDefense(a) === isDefense(b);

function formationLabel(play) {
  if (play.formation === "6v5") return "6-on-5";
  if (play.formation === "6v6") return "6-on-6";
  if (play.formation === "transition") return "Transition";
  const title = (play.title || "").toLowerCase();
  if (/6[\s-]*on[\s-]*5|6v5|man[\s-]*(up|down)/.test(title)) return "6-on-5";
  if (/6[\s-]*on[\s-]*6|6v6|zone|drop|iso|pick|set/.test(title)) return "6-on-6";
  const hasX6 = play.body.steps.some((s) => s.at?.X6);
  if (hasX6) return "6-on-6";
  return null;
}

function readScores() {
  try {
    return JSON.parse(localStorage.getItem(STORAGE_KEY) || "{}");
  } catch (_) {
    return {};
  }
}

const scoreKey = (playId, spot, mode) => [playId, spot || "all", mode].join(":");

function saveScore(key, right, total) {
  try {
    const all = readScores();
    const prev = all[key] || { best: 0, total };
    all[key] = {
      last: right,
      total,
      best: Math.max(prev.best || 0, right),
    };
    localStorage.setItem(STORAGE_KEY, JSON.stringify(all));
  } catch (_) {
    // Private browsing or disabled storage: ignore cleanly.
  }
}

function shuffleList(list) {
  const out = list.slice();
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

function uniqueJobs(list) {
  const seen = new Set();
  const out = [];
  for (const text of list) {
    const key = norm(text);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    out.push(text.trim());
  }
  return out;
}

function buildChoiceQuestions(play, spotFilter, shuffle = false) {
  const steps = play.body.steps || [];
  const byBall = play.kind === "ball";
  const namedBallSteps = byBall ? steps.filter((s) => norm(s.name) !== "set") : [];
  const everyJob = steps.flatMap((s) => Object.entries(s.jobs || {}));
  const items = [];

  for (let i = 0; i < steps.length; i++) {
    const step = steps[i];
    if (byBall && namedBallSteps.length >= 2 && norm(step.name) === "set") continue;
    for (const [spot, rawJob] of Object.entries(step.jobs || {})) {
      if (spotFilter && spot !== spotFilter) continue;
      const answer = String(rawJob || "").trim();
      if (!answer) continue;
      // Wrong answers come from the same spot in other steps, then that side in this step, then that side in the play.
      // The other side's jobs come last: an attacker's job is easy to rule out for a defender.
      const sameSpotOther = steps.filter((_, j) => j !== i).map((s) => s.jobs?.[spot]).filter(Boolean);
      const sameStepOther = Object.entries(step.jobs || {}).filter(([k]) => k !== spot && sameSide(k, spot))
        .map(([, v]) => v);
      const sideJobs = everyJob.filter(([k]) => sameSide(k, spot)).map(([, v]) => v);
      const pool = uniqueJobs([...sameSpotOther, ...sameStepOther, ...sideJobs, ...everyJob.map(([, v]) => v)])
        .filter((opt) => norm(opt) !== norm(answer))
        .slice(0, 3);
      if (!pool.length) continue;

      // Deterministic shuffle based on step + spot so choices aren't always in slot 0.
      const choices = [answer, ...pool];
      const shift = (i * 3 + spot.charCodeAt(spot.length - 1)) % choices.length;
      const ordered = choices.slice(shift).concat(choices.slice(0, shift));

      const prompt = byBall
        ? "Ball is at " + (step.name || ("spot " + (i + 1))) + ". What is " + spot + "'s job?"
        : "Step " + (i + 1) + " of " + steps.length + ": What does " + spot + " do?";

      items.push({
        mode: "choice",
        stepIndex: i,
        prevIndex: Math.max(0, i - 1),
        spot,
        prompt,
        answer,
        choices: ordered,
        hold: isHold(answer),
      });
    }
  }

  // Reverse questions on ball plays: ask which defender challenges/blocks the shot or drops to set.
  if (byBall && !spotFilter) {
    const allJobSpots = [...new Set(everyJob.map(([spot]) => spot))].filter((spot) => spot[0] === "X");
    for (let i = 0; i < steps.length; i++) {
      const step = steps[i];
      if (namedBallSteps.length >= 2 && norm(step.name) === "set") continue;
      const entries = Object.entries(step.jobs || {}).filter(([spot]) => spot[0] === "X");
      /** @type {[RegExp, string][]} */
      const rules = [
        [/\b(challenge|block|shot\s*block|press|close\s*out)\b/i, "Who challenges or blocks the shot?"],
        [/\b(drop|help|slough|crash)\b/i, "Who drops to set?"],
      ];
      for (const [pattern, question] of rules) {
        const matches = entries.filter(([, text]) => pattern.test(String(text || "")));
        if (matches.length !== 1) continue;
        const [answer] = matches[0];
        const distractors = allJobSpots.filter((s) => s !== answer).slice(0, 3);
        if (!distractors.length) continue;
        const choices = [answer, ...distractors];
        const shift = (i * 2 + answer.charCodeAt(answer.length - 1)) % choices.length;
        const orderedChoices = choices.slice(shift).concat(choices.slice(0, shift));
        items.push({
          mode: "choice",
          reverse: true,
          stepIndex: i,
          prevIndex: Math.max(0, i - 1),
          spot: answer,
          prompt: "Ball is at " + (step.name || ("spot " + (i + 1))) + ". " + question,
          answer,
          choices: orderedChoices,
          hold: false,
        });
      }
    }
  }

  // Put non-"Hold" questions first so rounds don't feel repetitive.
  const ordered = shuffle
    ? [...shuffleList(items.filter((x) => !x.hold)), ...shuffleList(items.filter((x) => x.hold))]
    : items.sort((a, b) => Number(a.hold) - Number(b.hold));
  return ordered.slice(0, ROUND_SIZE);
}

function buildTapQuestions(play, spotFilter, shuffle = false) {
  const steps = play.body.steps || [];
  if (play.kind !== "steps" || steps.length < 2) return [];
  const items = [];
  for (let i = 1; i < steps.length; i++) {
    const prev = steps[i - 1], cur = steps[i];
    for (const [spot, target] of Object.entries(cur.at || {})) {
      if (spotFilter && spot !== spotFilter) continue;
      const from = prev.at?.[spot];
      if (!from) continue;
      const dist = Math.hypot(target[0] - from[0], target[1] - from[1]);
      if (dist < 35) continue;
      items.push({
        mode: "tap",
        stepIndex: i,
        prevIndex: i - 1,
        spot,
        prompt: "Step " + (i + 1) + " of " + steps.length + ": Tap where " + spot + " moves next.",
        target,
        answer: cur.jobs?.[spot] || "Moves to the highlighted spot.",
      });
    }
  }
  return (shuffle ? shuffleList(items) : items).slice(0, ROUND_SIZE);
}

function quizPool(play, q, revealed, tapPoint, onTap) {
  const step = play.body.steps[q.stepIndex];
  const prev = play.body.steps[q.prevIndex];
  const showAt = revealed ? step : prev;
  // In ball plays, show the Set / previous defender positions before answering so the player doesn't see the answer yet.
  const drawStep = !revealed && play.kind === "ball" ? play.body.steps[0] : showAt;
  const ballPos = step.ball || drawStep.ball;
  const spots = Object.keys(drawStep.at || {});

  const lineGroup = svg("g", {});
  if (revealed && step.line) fill(lineGroup, arrowNodes(step.line, step.shooter));

  const pool = poolSvg(
    {
      className: "pool quiz-pool" + (!revealed && q.mode === "tap" ? " tapping" : ""),
      ariaLabel: q.prompt,
    },
    lineGroup,
  );

  for (const spot of spots) {
    const pt = revealed && step.at[spot] ? step.at[spot] : drawStep.at[spot];
    const dim = (!q.reverse || revealed) && spot !== q.spot;
    const g = capNode(spot, { class: "mover" + (dim ? " dim" : "") }, play.formation);
    g.setAttribute("style", place(pt));
    add(pool, g);
  }

  if (ballPos) {
    const ballDot = ballNode();
    ballDot.setAttribute("style", place(ballPos));
    add(pool, ballDot);
  }

  if (revealed && q.mode === "tap" && q.target) {
    add(
      pool,
      svg("circle", {
        cx: q.target[0],
        cy: q.target[1],
        r: 36,
        fill: "none",
        stroke: "#2f7d1f",
        "stroke-width": 4,
        "stroke-dasharray": "6 6",
      }),
    );
  }
  if (tapPoint) {
    add(
      pool,
      svg("circle", {
        cx: tapPoint[0],
        cy: tapPoint[1],
        r: 10,
        fill: "#111111",
        stroke: "#ffffff",
        "stroke-width": 3,
      }),
    );
  }

  if (!revealed && q.mode === "tap" && onTap) {
    pool.addEventListener("click", (event) => {
      const rect = pool.getBoundingClientRect();
      const x = Math.round(((event.clientX - rect.left) / rect.width) * 720);
      const y = Math.round(((event.clientY - rect.top) / rect.height) * 415);
      onTap([x, y]);
    });
  }

  return pool;
}

export function playQuiz(play, { onClose, recordScores = true }) {
  const steps = play.body.steps || [];
  const quizSpots = [...new Set(steps.flatMap((s) => Object.keys(s.jobs || {})))].sort((a, b) =>
    Number(isDefense(a)) - Number(isDefense(b)) || a.localeCompare(b)
  );
  const canTap = buildTapQuestions(play, null).length >= 1;
  const formation = formationLabel(play);

  const state = {
    spot: null,
    mode: "choice",
    questions: buildChoiceQuestions(play, null),
    index: 0,
    right: 0,
    picked: null,
    tapPoint: null,
    wasRight: null,
    done: false,
  };

  const root = h("section", { class: "panel play-quiz", id: "play-quiz" });

  function restart(nextSpot = state.spot, nextMode = state.mode, shuffle = false) {
    state.spot = nextSpot;
    state.mode = nextMode;
    state.questions = nextMode === "tap"
      ? buildTapQuestions(play, nextSpot, shuffle)
      : buildChoiceQuestions(play, nextSpot, shuffle);
    state.index = 0;
    state.right = 0;
    state.picked = null;
    state.tapPoint = null;
    state.wasRight = null;
    state.done = false;
    draw();
  }

  function answerChoice(option) {
    if (state.wasRight !== null) return;
    const q = state.questions[state.index];
    state.picked = option;
    state.wasRight = norm(option) === norm(q.answer);
    if (state.wasRight) state.right++;
    draw();
  }

  function answerTap(pt) {
    if (state.wasRight !== null) return;
    const q = state.questions[state.index];
    state.tapPoint = pt;
    const dist = Math.hypot(pt[0] - q.target[0], pt[1] - q.target[1]);
    state.wasRight = dist <= TAP_RADIUS;
    if (state.wasRight) state.right++;
    draw();
  }

  function nextQuestion() {
    if (state.index + 1 >= state.questions.length) {
      state.done = true;
      if (recordScores) saveScore(scoreKey(play.id, state.spot, state.mode), state.right, state.questions.length);
    } else {
      state.index++;
      state.picked = null;
      state.tapPoint = null;
      state.wasRight = null;
    }
    draw();
  }

  function draw() {
    const header = h(
      "div",
      { class: "row quiz-bar" },
      h("button", { class: "btn ghost sm", text: "← Back to play", onclick: onClose }),
      formation ? h("span", { class: "chip", text: formation }) : null,
    );

    const spotRow = quizSpots.length > 1
      ? h(
        "div",
        { class: "pick-row", role: "group", "aria-label": "Quiz spot" },
        h("div", { class: "eyebrow", text: "Quiz my spot" }),
        h(
          "div",
          { class: "spots" },
          h("button", {
            class: "btn sm",
            text: "All",
            "aria-pressed": String(state.spot === null),
            onclick: () => restart(null, state.mode),
          }),
          quizSpots.map((spot) =>
            h("button", {
              class: "btn sm",
              text: spot,
              "aria-pressed": String(state.spot === spot),
              onclick: () => restart(spot, state.mode),
            })
          ),
        ),
      )
      : null;

    const modeRow = canTap
      ? h(
        "div",
        { class: "row quiz-modes", role: "group", "aria-label": "Quiz mode" },
        h("button", {
          class: "btn sm",
          text: "Multiple choice",
          "aria-pressed": String(state.mode === "choice"),
          onclick: () => restart(state.spot, "choice"),
        }),
        h("button", {
          class: "btn sm",
          text: "Tap the pool",
          "aria-pressed": String(state.mode === "tap"),
          onclick: () => restart(state.spot, "tap"),
        }),
      )
      : null;

    if (!state.questions.length) {
      fill(
        root,
        header,
        h("h2", { text: "Quiz: " + play.title }),
        spotRow,
        modeRow,
        h("div", {
          class: "empty",
          text: state.spot
            ? "Not enough jobs for " + state.spot + " here. Try All spots."
            : "This play doesn't have enough spot jobs for a quiz yet.",
        }),
      );
      return;
    }

    if (state.done) {
      const saved = recordScores ? readScores()[scoreKey(play.id, state.spot, state.mode)] : null;
      const perfect = state.right === state.questions.length;
      const stamp = perfect
        ? h(
          "div",
          { class: "stamp" },
          svg(
            "svg",
            { viewBox: "0 0 28 28", width: 28, height: 28, "aria-hidden": "true" },
            svg("circle", { cx: 14, cy: 14, r: 12, fill: "currentColor", opacity: "0.15" }),
            svg("path", {
              d: "M8.5 14.5 12 18l7.5-8",
              fill: "none",
              stroke: "currentColor",
              "stroke-width": "2.4",
              "stroke-linecap": "round",
              "stroke-linejoin": "round",
            }),
          ),
          h("b", { text: "Perfect round!" }),
        )
        : null;
      fill(
        root,
        header,
        h("h2", { text: "Quiz complete" }),
        stamp,
        h(
          "div",
          { class: "msg info", role: "status" },
          h("p", {
            text: "You got " + state.right + " of " + state.questions.length + " right on " + play.title + ".",
          }),
          saved && saved.best > state.right
            ? h("p", { class: "muted", text: "Best on this device: " + saved.best + " of " + saved.total + "." })
            : null,
        ),
        h(
          "div",
          { class: "row" },
          h("button", {
            class: "btn primary",
            text: "Try again",
            onclick: () => restart(state.spot, state.mode, true),
          }),
          h("button", { class: "btn", text: "View full play", onclick: onClose }),
        ),
      );
      return;
    }

    const q = state.questions[state.index];
    const revealed = state.wasRight !== null;
    const step = steps[q.stepIndex];

    const choicesBox = q.mode === "choice"
      ? h(
        "div",
        { class: "quiz-choices" },
        q.choices.map((opt) => {
          const isRightOpt = norm(opt) === norm(q.answer);
          const isPicked = opt === state.picked;
          const cls = "btn quiz-opt" +
            (revealed && isRightOpt ? " good" : revealed && isPicked && !isRightOpt ? " bad" : "");
          return h("button", {
            class: cls,
            text: opt,
            disabled: revealed,
            onclick: () => answerChoice(opt),
          });
        }),
      )
      : null;

    const feedback = revealed
      ? h(
        "div",
        { class: "msg " + (state.wasRight ? "info" : "err"), role: "status" },
        h("p", {}, h("b", { text: state.wasRight ? "Right! " : "Not quite. " }), q.spot + ": " + q.answer),
        step.say ? h("p", { class: "muted", text: step.say }) : null,
      )
      : null;

    fill(
      root,
      header,
      h("h2", { text: "Quiz: " + play.title }),
      spotRow,
      modeRow,
      h("p", {
        class: "muted",
        text: "Question " + (state.index + 1) + " of " + state.questions.length + " (" + plural(state.right, "right") +
          ")",
      }),
      quizPool(play, q, revealed, state.tapPoint, answerTap),
      h("p", { class: "quiz-prompt", text: q.prompt }),
      q.mode === "tap"
        ? h("p", {
          class: "muted",
          text: "Using a keyboard or screen reader? Switch to Multiple choice above.",
        })
        : null,
      choicesBox,
      feedback,
      revealed
        ? h("button", {
          class: "btn primary",
          text: state.index + 1 >= state.questions.length ? "See score" : "Next question",
          onclick: nextQuestion,
        })
        : null,
    );
  }

  draw();
  return root;
}
