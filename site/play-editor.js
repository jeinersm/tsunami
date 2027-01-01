// @ts-check
// Coach play editor: draw or change a play on a phone without touching JSON.
// Loaded only when a coach opens "New play" or "Edit" from site/plays.js.
// Every cap, the ball and the arrow work by touch, mouse or keyboard (Tab, arrow keys, Enter, Escape).
// Saves through coach_save_play, which runs the database's play_problem checks. A player's own play goes to the Player
// Development Committee instead (play-suggestions.js gives it `suggest`), with a note and a choice about their name.
import { ask, busy } from "./app-state.js?v=__BUILD__";
import { ABOUT_LIMIT, ABOUT_PARTS, cleanAbout } from "./play-about.js?v=__BUILD__";
import { arrowNodes, ballNode, capKey, capNode, isDefense, place, poolSvg, svg } from "./pool-svg.js?v=__BUILD__";
import { handCue, mirrorPlay } from "./play-mirror.js?v=__BUILD__";
import { rpc } from "./supabase-client.js?v=__BUILD__";
import { add, fill, h } from "./view-helpers.js?v=__BUILD__";

const ALL_SPOTS = ["1", "2", "3", "4", "5", "6", "X1", "X2", "X3", "X4", "X5", "X6", "G"];
const QUICK_JOBS = ["Hold.", "Curl up.", "Clear out.", "Shot block.", "Passing lane.", "Drop to set."];
const clamp = (n, lo, hi) => Math.max(lo, Math.min(hi, Math.round(n)));
const clone = (x) => JSON.parse(JSON.stringify(x));

// Standard US numbering templates (6-on-6: 1 LW, 2 LF, 3 Point, 4 RF, 5 RW, 6 Hole set; 6-on-5: 4-2).
const TEMPLATES = {
  "6v5": {
    label: "6-on-5 (4-2)",
    kind: "steps",
    steps: [{
      say: "Set up in 4-2.",
      at: {
        1: [55, 160],
        2: [243, 160],
        3: [479, 160],
        4: [242, 360],
        5: [479, 360],
        6: [666, 160],
        X1: [242, 105],
        X2: [360, 160],
        X3: [479, 105],
        X4: [242, 280],
        X5: [479, 280],
      },
      ball: [630, 175],
      jobs: {},
    }],
  },
  "6v6": {
    label: "6-on-6 (Umbrella)",
    kind: "steps",
    steps: [{
      say: "Standard 6-on-6 umbrella.",
      at: {
        1: [70, 165],
        2: [185, 305],
        3: [360, 360],
        4: [535, 305],
        5: [650, 165],
        6: [360, 140],
        X1: [115, 160],
        X2: [220, 265],
        X3: [360, 300],
        X4: [500, 265],
        X5: [605, 160],
        X6: [360, 100],
      },
      ball: [360, 330],
      jobs: {},
    }],
  },
  transition: {
    label: "Transition (3v2)",
    kind: "steps",
    steps: [{
      say: "Fill all three lanes.",
      at: {
        1: [110, 245],
        3: [360, 305],
        5: [610, 245],
        X2: [275, 175],
        X4: [445, 175],
        G: [360, 55],
      },
      ball: [360, 275],
      jobs: {},
    }],
  },
};

/** @typedef {[number, number]} PoolPoint */
/** @typedef {{ at: Record<string, PoolPoint>, say?: string, name?: string, ball?: PoolPoint,
 * line?: PoolPoint[], shooter?: string, jobs?: Record<string, string> }} DraftStep */

// Clean a draft step down to the exact shape play_problem() expects in Postgres.
/** @param {DraftStep[]} steps @param {string} kind */
function cleanSteps(steps, kind) {
  return steps.map((s) => {
    /** @type {DraftStep} */
    const out = { at: {} };
    for (const [spot, pt] of Object.entries(s.at || {})) {
      out.at[spot] = [clamp(pt[0], 0, 720), clamp(pt[1], 0, 415)];
    }
    const say = (s.say || "").trim();
    if (say) out.say = say.slice(0, 300);
    if (kind === "ball") {
      const name = (s.name || "").trim();
      if (name) out.name = name.slice(0, 300);
    }
    if (s.ball) out.ball = [clamp(s.ball[0], 0, 720), clamp(s.ball[1], 0, 415)];
    if (Array.isArray(s.line) && s.line.length >= 2) {
      out.line = s.line.slice(0, 6).map(([x, y]) => [clamp(x, 0, 720), clamp(y, 0, 415)]);
      if (s.shooter && out.at[s.shooter]) out.shooter = s.shooter;
    }
    /** @type {Record<string, string>} */
    const jobs = {};
    for (const [spot, text] of Object.entries(s.jobs || {})) {
      const t = (text || "").trim();
      if (t && out.at[spot]) jobs[spot] = t.slice(0, 300);
    }
    if (Object.keys(jobs).length) out.jobs = jobs;
    return out;
  });
}

function offenseInBox(step) {
  for (const [spot, pt] of Object.entries(step.at || {})) {
    if (spot.startsWith("X") || spot === "G") continue;
    if (pt && pt[0] > 241 && pt[0] < 478 && pt[1] > 61 && pt[1] < 117) return spot;
  }
  return null;
}

// Where a point is, in the words a coach uses: the lines are at 2, 5 and 6 meters, and the goal is at the top.
/** @param {PoolPoint} point */
function whereIs([x, y]) {
  const side = x < 241 ? "left" : x > 478 ? "right" : "center";
  const depth = y < 61
    ? "behind the goal line"
    : y < 117
    ? "inside 2 m"
    : y < 342
    ? "between 2 m and 5 m"
    : y < 391
    ? "between 5 m and 6 m"
    : "outside 6 m";
  return side + ", " + depth + " (" + x + ", " + y + ")";
}
const boxText = (spot) =>
  spot ? "Note: Player " + spot + " is inside the 2m goal box. Check that they are behind the ball." : "";
const spotName = (key) => (key === "ball" ? "Ball" : key === "G" ? "Goalie" : "Player " + key);
const NUDGES = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
const KEYS_HELP =
  "Keyboard: Tab to a player or the ball. Arrow keys move it, and Shift moves it farther. Enter starts an arrow there.";
const ARROW_KEYS_HELP =
  "Keyboard: arrow keys aim, and Enter adds a point. Tab to a player and press Enter to pass to them. Escape finishes.";

/** @typedef {{ note: string, showName: boolean, send: (play: any) => Promise<void> }} Suggest */
/** @param {{ play: any, act: any, playView: any, loadQuiz: any, onClose: () => void, suggest?: Suggest }} options */
export function playEditor({ play, act, playView, loadQuiz, onClose, suggest }) {
  const isNew = !play;
  const state = {
    title: play?.title || "",
    kind: play?.kind || "steps",
    formation: play?.formation || (isNew ? "6v5" : "6v6"),
    steps: play?.body?.steps?.length ? clone(play.body.steps) : clone(TEMPLATES["6v5"].steps),
    leftyWing: play?.body?.lefty_wing === true,
    note: suggest?.note || "",
    showName: suggest?.showName !== false,
    about: clone(play?.body?.about || {}),
    mirrored: false,
    index: 0,
    selected: "1",
    drawingArrow: false,
    aim: null, // where the keyboard's next arrow point goes
    arrowFrom: null, // the cap or ball the keyboard started the arrow from
    nudging: null, // what the arrow keys are moving: one Undo takes back the whole move
    preview: /** @type {false | "play" | "quiz"} */ (false),
    dirty: false,
    error: null,
    history: [],
  };
  const firstSpot = (step) => Object.keys(step.at)[0] || "1";
  state.selected = firstSpot(state.steps[0]);

  // What a key press just did, for screen readers. It stays in place while the editor redraws, or it wouldn't be read.
  const said = h("p", { class: "sr", role: "status" });
  const root = h("div", { class: "play-editor" });
  const panel = h("section", { class: "panel", id: "play-editor" }, root, said);
  const touch = () => {
    state.dirty = true;
    state.error = null;
  };
  const pushUndo = () => {
    state.nudging = null;
    state.history.push({
      steps: clone(state.steps),
      about: clone(state.about),
      index: state.index,
      selected: state.selected,
      mirrored: state.mirrored,
      kind: state.kind,
      formation: state.formation,
    });
    if (state.history.length > 10) state.history.shift();
  };
  function undo() {
    const snap = state.history.pop();
    if (!snap) return;
    state.steps = snap.steps;
    state.about = snap.about;
    state.index = snap.index;
    state.selected = snap.selected;
    state.mirrored = snap.mirrored;
    state.kind = snap.kind;
    state.formation = snap.formation;
    state.drawingArrow = false;
    touch();
    draw();
  }

  /* ---------- drawing an arrow ---------- */
  const inRoot = (key) => [...root.querySelectorAll("[data-k]")].find((el) => el.dataset.k === key);
  function startArrow(from) {
    const step = state.steps[state.index];
    state.drawingArrow = true;
    state.arrowFrom = from;
    state.aim = clone(step.line?.at(-1) || step.ball || step.at[state.selected]);
  }
  function endArrow() {
    const step = state.steps[state.index], points = step.line?.length || 0;
    if (points === 1) {
      delete step.line;
      delete step.shooter;
    }
    state.drawingArrow = false;
    draw();
    (inRoot(state.arrowFrom) || inRoot("arrow"))?.focus();
    said.textContent = points > 1 ? "Arrow finished with " + points + " points." : "No arrow drawn.";
  }
  function addPoint(pt) {
    const step = state.steps[state.index], points = step.line?.length || 0;
    if (points >= 6) {
      said.textContent = "An arrow has at most 6 points. Press Escape to finish.";
      return;
    }
    step.line = [...(step.line || []), clone(pt)];
    state.aim = clone(pt);
    touch();
    draw();
    said.textContent = "Point " + (points + 1) + ": " + whereIs(pt) + ".";
  }

  /** @param {SVGSVGElement} pool @param {MouseEvent} event @returns {PoolPoint} */
  function svgPoint(pool, event) {
    const rect = pool.getBoundingClientRect();
    const x = ((event.clientX - rect.left) / rect.width) * 720;
    const y = ((event.clientY - rect.top) / rect.height) * 415;
    return [clamp(x, 12, 708), clamp(y, 12, 403)];
  }

  // Mirrored, a lefty wing's play is for a right-hander on the left wing, so the copy saved isn't tagged.
  const draftBody = (steps) => ({
    steps,
    ...(state.leftyWing && !state.mirrored ? { lefty_wing: true } : {}),
    ...cleanAbout(state.about),
  });

  async function save() {
    const title = state.title.trim();
    if (!title) {
      state.error = "Give the play a name first.";
      draw();
      return;
    }
    const shortArrow = state.steps.findIndex((s) => s.line?.length === 1);
    if (shortArrow !== -1) {
      state.error = "Step " + (shortArrow + 1) + " has an arrow with only one point. Add a second point or clear it.";
      draw();
      return;
    }
    const steps = cleanSteps(state.steps, state.kind);
    const bad = steps.findIndex((s) => !Object.keys(s.at).length);
    if (bad !== -1) {
      state.error = "Step " + (bad + 1) + " needs at least one player.";
      draw();
      return;
    }
    if (busy) return;
    let saved = false;
    await act(
      async () => {
        const fields = {
          p_title: title,
          p_kind: state.kind,
          p_body: draftBody(steps),
          p_formation: state.formation,
          p_id: play?.id || null,
        };
        if (suggest) await suggest.send({ ...fields, p_note: state.note.trim(), p_show_name: state.showName });
        else await rpc("coach_save_play", { ...fields, p_allow_replace: false });
        state.dirty = false;
        saved = true;
      },
      suggest ? "Sent. The Player Development Committee will take a look." : "Play saved.",
    );
    if (saved) onClose();
  }

  async function cancel() {
    if (state.dirty) {
      const ok = await ask("Leave play editor?", "Unsaved changes to this play will be lost.", "Leave", true);
      if (!ok) return;
    }
    onClose();
  }

  function applyTemplate(key) {
    pushUndo();
    const tpl = TEMPLATES[key];
    state.kind = tpl.kind;
    state.formation = key;
    state.mirrored = false;
    state.steps = clone(tpl.steps);
    state.index = 0;
    state.selected = firstSpot(state.steps[0]);
    state.drawingArrow = false;
    touch();
    draw();
  }

  function addStep() {
    if (state.steps.length >= 40) return;
    pushUndo();
    const prev = state.steps[state.index];
    /** @type {DraftStep} */
    const next = {
      at: clone(prev.at),
      ...(prev.ball ? { ball: clone(prev.ball) } : {}),
      say: "",
      jobs: {},
    };
    if (state.kind === "ball") next.name = String(state.steps.length + 1);
    state.steps.splice(state.index + 1, 0, next);
    state.index++;
    state.drawingArrow = false;
    touch();
    draw();
  }

  function deleteStep() {
    if (state.steps.length <= 1) return;
    pushUndo();
    state.steps.splice(state.index, 1);
    state.index = Math.min(state.index, state.steps.length - 1);
    if (!state.steps[state.index].at[state.selected]) state.selected = firstSpot(state.steps[state.index]);
    state.drawingArrow = false;
    touch();
    draw();
  }

  function toggleSpot(spot) {
    const step = state.steps[state.index];
    if (step.at[spot] && Object.keys(step.at).length <= 1) return;
    pushUndo();
    if (step.at[spot]) {
      if (Object.keys(step.at).length <= 1) return;
      delete step.at[spot];
      if (step.jobs) delete step.jobs[spot];
      if (step.shooter === spot) delete step.shooter;
      if (state.selected === spot) state.selected = firstSpot(step);
    } else {
      step.at[spot] = [360, spot === "G" ? 61 : isDefense(spot) ? 185 : 235];
      state.selected = spot;
    }
    touch();
    draw();
  }

  function toggleBall() {
    pushUndo();
    const step = state.steps[state.index];
    if (step.ball) delete step.ball;
    else step.ball = [360, 265];
    touch();
    draw();
  }

  function buildPool(step, boxHint, drawJob) {
    const boxWarn = svg("rect", {
      x: 241,
      y: 61,
      width: 237,
      height: 56,
      rx: 4,
      class: "editor-box-warn",
      opacity: offenseInBox(step) ? "1" : "0",
    });
    const lineGroup = svg("g", {});
    fill(lineGroup, arrowNodes(step.line, step.shooter));
    const draftDots = (step.line || []).map(([x, y]) =>
      svg("circle", { cx: x, cy: y, r: 6, fill: "#111111", opacity: state.drawingArrow ? "0.7" : "0" })
    );

    const pool = poolSvg(
      {
        className: "pool editor-pool" + (state.drawingArrow ? " drawing" : ""),
        ariaLabel: "Play pool",
        role: "application",
        showBox: true,
      },
      boxWarn,
      lineGroup,
      draftDots,
    );

    pool.setAttribute("aria-describedby", "editor-keys");

    const showBox = () => {
      const spot = offenseInBox(step);
      boxWarn.setAttribute("opacity", spot ? "1" : "0");
      boxHint.textContent = boxText(spot);
      boxHint.hidden = !spot;
      return spot;
    };
    const at = (key) => (key === "aim" ? state.aim : key === "ball" ? step.ball : step.at[key]);
    const select = (spot) => {
      if (spot === "ball" || state.selected === spot) return;
      state.selected = spot;
      pool.querySelectorAll(".editor-cap").forEach((g) => g.classList.toggle("selected", g.dataset.spot === spot));
      drawJob();
    };
    // Something the keyboard can reach: its name and place, and a ring that shows when it has focus.
    const reachable = (el, key) => {
      el.dataset.k = "pool:" + key;
      el.setAttribute("tabindex", "0");
      el.setAttribute("role", "button");
      const name = () =>
        el.setAttribute("aria-label", (key === "aim" ? "Next arrow point" : spotName(key)) + ", " + whereIs(at(key)));
      name();
      fill(el, svg("circle", { class: "focus-ring", r: 36 }), ...el.childNodes);
      el.addEventListener("focus", () => key !== "aim" && select(key));
      el.addEventListener("blur", () => {
        state.nudging = null;
      });
      el.addEventListener("keydown", (event) => {
        if (event.ctrlKey || event.metaKey || event.altKey) return;
        const by = NUDGES[event.key];
        if (event.key === "Escape" && state.drawingArrow) {
          event.preventDefault();
          endArrow();
        } else if (event.key === "Enter" || event.key === " ") {
          event.preventDefault();
          if (event.repeat) return;
          const from = clone(at(key));
          if (state.drawingArrow) {
            addPoint(from);
            return;
          }
          pushUndo();
          startArrow("pool:" + key);
          addPoint(from);
          inRoot("pool:aim")?.focus();
        } else if (by && (key === "aim" || !state.drawingArrow)) {
          event.preventDefault();
          if (key !== "aim" && state.nudging !== key) {
            pushUndo();
            state.nudging = key;
            inRoot("undo").disabled = false; // moving a cap doesn't redraw the buttons
          }
          const far = event.shiftKey ? 10 : 2, [x, y] = at(key);
          /** @type {PoolPoint} */
          const pt = [clamp(x + by[0] * far, 12, 708), clamp(y + by[1] * far, 12, 403)];
          if (key === "aim") state.aim = pt;
          else {
            if (key === "ball") step.ball = pt;
            else step.at[key] = pt;
            touch();
          }
          el.setAttribute("style", place(pt));
          name();
          const inBox = showBox();
          said.textContent = (key === "aim" ? "Aim" : spotName(key)) + ": " + whereIs(pt) + "." +
            (inBox && inBox === key ? " " + boxText(inBox) : "");
        }
      });
    };

    let drag = null;
    const startDrag = (target, el) => (event) => {
      if (state.drawingArrow) return;
      event.preventDefault();
      event.stopPropagation();
      drag = { target, el, moved: false };
      select(target);
      el.setPointerCapture?.(event.pointerId);
    };

    for (const [spot, pt] of Object.entries(step.at)) {
      const g = capNode(spot, {
        class: "editor-cap" + (state.selected === spot ? " selected" : ""),
        "data-spot": spot,
      }, state.formation);
      g.setAttribute("style", place(pt));
      reachable(g, spot);
      g.addEventListener("pointerdown", startDrag(spot, g));
      add(pool, g);
    }

    if (step.ball) {
      const ball = svg("g", { class: "editor-ball" }, ballNode({ className: null, r: 16 }));
      ball.setAttribute("style", place(step.ball));
      reachable(ball, "ball");
      ball.addEventListener("pointerdown", startDrag("ball", ball));
      add(pool, ball);
    }

    if (state.drawingArrow) {
      const aim = svg(
        "g",
        { class: "editor-aim" },
        svg("path", { class: "aim-back", d: "M-18 0H18M0-18V18" }),
        svg("path", { d: "M-18 0H18M0-18V18" }),
      );
      aim.setAttribute("style", place(state.aim));
      reachable(aim, "aim");
      add(pool, aim);
    }

    pool.addEventListener("pointermove", (event) => {
      if (!drag) return;
      const pt = svgPoint(pool, event);
      if (!drag.moved) pushUndo(); // a tap only picks the cap, so there is nothing to undo
      drag.moved = true;
      if (drag.target === "ball") step.ball = pt;
      else step.at[drag.target] = pt;
      drag.el.setAttribute("style", place(pt));
      showBox();
      touch();
    });
    const finishDrag = () => {
      if (!drag) return;
      drag = null;
      draw();
    };
    pool.addEventListener("pointerup", finishDrag);
    pool.addEventListener("pointercancel", finishDrag);

    pool.addEventListener("click", (event) => {
      if (!state.drawingArrow) return;
      const pt = svgPoint(pool, event);
      step.line = [...(step.line || []), pt].slice(0, 6);
      state.aim = clone(pt);
      touch();
      draw();
    });

    return pool;
  }

  // A redraw replaces every control, so focus goes to the new one that matches. If that one is gone or can't be used
  // now, focus goes to the step being edited.
  const focusKey = (el) => el.dataset.k || el.getAttribute("aria-label") || el.textContent.trim();
  function draw() {
    const active = document.activeElement;
    const key = active !== root && root.contains(active) ? focusKey(active) : null;
    redraw();
    if (key === null) return;
    const next = [...root.querySelectorAll("button, input, select, textarea, [tabindex]")]
      .find((el) => !el.disabled && focusKey(el) === key);
    (next || inRoot("step:" + state.index))?.focus({ preventScroll: true });
  }

  function redraw() {
    const step = state.steps[state.index];
    const topBar = h(
      "div",
      { class: "row editor-bar" },
      h("button", { class: "btn ghost sm", text: "← Plays", onclick: cancel }),
      h(
        "div",
        { class: "row" },
        h("button", {
          class: "btn sm",
          "data-k": "preview",
          text: state.preview === "play" ? "Back to edit" : "Preview",
          onclick: () => {
            state.preview = state.preview === "play" ? false : "play";
            draw();
          },
        }),
        loadQuiz
          ? h("button", {
            class: "btn sm",
            "data-k": "preview-quiz",
            text: state.preview === "quiz" ? "Back to edit" : "Preview quiz",
            onclick: async (event) => {
              if (state.preview === "quiz") {
                state.preview = false;
                draw();
                return;
              }
              state.preview = "quiz";
              event.currentTarget.textContent = "Back to edit";
              const { playQuiz } = await loadQuiz();
              const previewPlay = {
                id: play?.id || "draft",
                title: state.title.trim() || "Untitled play",
                kind: state.kind,
                formation: state.formation,
                body: draftBody(cleanSteps(state.steps, state.kind)),
              };
              if (state.preview === "quiz") {
                fill(
                  root,
                  topBar,
                  playQuiz(previewPlay, {
                    recordScores: false,
                    onClose: () => {
                      state.preview = false;
                      draw();
                    },
                  }),
                );
                inRoot("preview-quiz")?.focus({ preventScroll: true });
              }
            },
          })
          : null,
        h("button", { class: "btn primary sm", text: suggest ? "Send play" : "Save play", onclick: save }),
      ),
    );

    if (state.preview === "play") {
      const previewPlay = {
        id: play?.id || "draft",
        title: state.title.trim() || "Untitled play",
        kind: state.kind,
        formation: state.formation,
        body: draftBody(cleanSteps(state.steps, state.kind)),
      };
      fill(root, topBar, playView(previewPlay, { step: 0, spot: null }));
      return;
    }

    const titleInput = h("input", {
      type: "text",
      maxLength: 80,
      value: state.title,
      placeholder: "e.g., 6 on 5: 6 in",
      "aria-label": "Play name",
      oninput: (e) => {
        state.title = e.target.value;
        touch();
      },
    });

    const kindBtn = (value, text) =>
      h("button", {
        class: "btn sm",
        text,
        "aria-pressed": String(state.kind === value),
        onclick: () => {
          pushUndo();
          state.kind = value;
          touch();
          draw();
        },
      });

    const formationBtn = (value, text) =>
      h("button", {
        class: "btn sm",
        text,
        "aria-pressed": String(state.formation === value),
        onclick: () => {
          pushUndo();
          state.formation = value;
          touch();
          draw();
        },
      });

    const templateRow = h(
      "div",
      { class: "editor-chips" },
      h("span", { class: "eyebrow", text: "Starter layout" }),
      h(
        "div",
        { class: "row" },
        Object.entries(TEMPLATES).map(([key, tpl]) =>
          h("button", { class: "btn sm", text: tpl.label, onclick: () => applyTemplate(key) })
        ),
      ),
    );

    const stepPills = h(
      "div",
      { class: "editor-steps", role: "group", "aria-label": "Steps" },
      state.steps.map((s, i) =>
        h("button", {
          class: "btn sm",
          "data-k": "step:" + i,
          "aria-label": "Step " + (state.kind === "ball" && s.name ? s.name : i + 1),
          text: state.kind === "ball" ? s.name || String(i + 1) : String(i + 1),
          "aria-pressed": String(i === state.index),
          onclick: () => {
            state.index = i;
            if (!state.steps[i].at[state.selected]) state.selected = firstSpot(state.steps[i]);
            state.drawingArrow = false;
            draw();
          },
        })
      ),
    );

    const stepActions = h(
      "div",
      { class: "row editor-actions" },
      h("button", { class: "btn sm", text: "+ Step", disabled: state.steps.length >= 40, onclick: addStep }),
      h("button", {
        class: "btn sm",
        text: "Mirror L/R",
        onclick: () => {
          pushUndo();
          const { play: flipped, swap } = mirrorPlay({
            title: "",
            formation: state.formation,
            body: { steps: state.steps, about: state.about },
          });
          state.steps = flipped.body.steps;
          state.about = flipped.body.about;
          state.selected = swap(state.selected);
          state.mirrored = !state.mirrored;
          if (!state.steps[state.index].at[state.selected]) state.selected = firstSpot(state.steps[state.index]);
          touch();
          draw();
        },
      }),
      h("button", {
        class: "btn sm",
        "data-k": "arrow",
        text: state.drawingArrow ? "Done arrow" : "Draw arrow",
        "aria-pressed": String(state.drawingArrow),
        onclick: (event) => {
          if (state.drawingArrow) state.drawingArrow = false;
          else {
            pushUndo();
            startArrow("arrow");
          }
          draw();
          // Pressed with a key: go straight to aiming.
          if (state.drawingArrow && !event.detail) inRoot("pool:aim")?.focus();
        },
      }),
      step.line?.length > 1
        ? h("button", {
          class: "btn sm ghost",
          text: "Undo point",
          onclick: () => {
            step.line.pop();
            touch();
            draw();
          },
        })
        : null,
      step.line?.length
        ? h("button", {
          class: "btn sm ghost",
          text: "Clear arrow",
          onclick: () => {
            pushUndo();
            delete step.line;
            delete step.shooter;
            touch();
            draw();
          },
        })
        : null,
      h("button", {
        class: "btn sm ghost",
        "data-k": "undo",
        text: "Undo",
        disabled: !state.history.length,
        onclick: undo,
      }),
      h("button", {
        class: "btn sm ghost",
        text: "Delete step",
        disabled: state.steps.length <= 1,
        onclick: deleteStep,
      }),
    );

    const shooterSelect = step.line?.length >= 2
      ? h(
        "label",
        { class: "f editor-field" },
        h("span", { class: "eyebrow", text: "Arrow color (shooter)" }),
        h(
          "select",
          {
            "data-k": "shooter",
            value: step.shooter || "",
            onchange: (e) => {
              if (e.target.value) step.shooter = e.target.value;
              else delete step.shooter;
              touch();
              draw();
            },
          },
          h("option", { value: "", text: "Neutral" }),
          Object.keys(step.at).map((spot) => h("option", { value: spot, text: spot, selected: step.shooter === spot })),
        ),
      )
      : null;

    const spotNameField = state.kind === "ball"
      ? h(
        "label",
        { class: "f editor-field" },
        h("span", { class: "eyebrow", text: "Who has the ball? (button label)" }),
        h("input", {
          type: "text",
          maxLength: 30,
          value: step.name || "",
          placeholder: "e.g., Set, 6, 5, 4, 1",
          oninput: (e) => {
            step.name = e.target.value;
            touch();
          },
        }),
      )
      : null;

    const sayField = h(
      "label",
      { class: "f editor-field" },
      h("span", { class: "eyebrow", text: "What happens in this step" }),
      h("input", {
        type: "text",
        maxLength: 300,
        value: step.say || "",
        placeholder: "Short note shown to players",
        oninput: (e) => {
          step.say = e.target.value;
          touch();
        },
      }),
    );

    // Filled again by itself when another cap is picked, so a cap being moved keeps its focus.
    const jobSection = h("div", { class: "f editor-field" });
    const drawJob = () =>
      fill(
        jobSection,
        h("span", { class: "eyebrow", text: "Job for " + state.selected + " (tap any cap on the pool)" }),
        h("input", {
          type: "text",
          maxLength: 300,
          value: step.jobs?.[state.selected] || "",
          placeholder: "What " + state.selected + " does here",
          "aria-label": "Job for " + state.selected,
          oninput: (e) => {
            step.jobs = step.jobs || {};
            step.jobs[state.selected] = e.target.value;
            touch();
          },
        }),
        h(
          "div",
          { class: "row editor-quick" },
          QUICK_JOBS.map((text) =>
            h("button", {
              class: "btn sm",
              text,
              onclick: () => {
                step.jobs = step.jobs || {};
                step.jobs[state.selected] = text;
                touch();
                draw();
              },
            })
          ),
        ),
      );
    drawJob();

    const rosterChips = h(
      "div",
      { class: "f editor-field" },
      h("span", { class: "eyebrow", text: "Players in this step (tap to add or remove)" }),
      h(
        "div",
        { class: "spots" },
        ALL_SPOTS.map((spot) =>
          h("button", {
            class: "btn sm",
            "data-k": "spot:" + spot,
            text: spot,
            "aria-pressed": String(Boolean(step.at[spot])),
            onclick: () => toggleSpot(spot),
          })
        ),
        h("button", {
          class: "btn sm",
          "data-k": "spot:ball",
          text: "Ball",
          "aria-pressed": String(Boolean(step.ball)),
          onclick: toggleBall,
        }),
      ),
    );

    const cue = handCue(
      { kind: state.kind, body: { steps: state.steps, lefty_wing: state.leftyWing } },
      state.mirrored,
    );
    const leftyBox = state.mirrored ? null : h(
      "label",
      { class: "check" },
      h("input", {
        type: "checkbox",
        "data-k": "lefty",
        checked: state.leftyWing,
        onchange: (e) => {
          state.leftyWing = e.target.checked;
          touch();
          draw();
        },
      }),
      h("span", { text: "Best with a left-hander on the right wing" }),
    );
    const suggestFields = suggest
      ? [
        h(
          "label",
          { class: "f editor-field" },
          h("span", { class: "eyebrow", text: "When would you run it? (optional)" }),
          h("textarea", {
            "data-k": "note",
            rows: 2,
            maxLength: 500,
            value: state.note,
            oninput: (e) => {
              state.note = e.target.value;
              touch();
            },
          }),
        ),
        h(
          "label",
          { class: "check" },
          h("input", {
            type: "checkbox",
            "data-k": "show-name",
            checked: state.showName,
            onchange: (e) => {
              state.showName = e.target.checked;
              touch();
            },
          }),
          h("span", { text: "Show my first name and last initial with the play" }),
        ),
      ]
      : null;
    const aboutFields = h(
      "section",
      { class: "editor-about" },
      h("h3", { text: "Explain the play (optional)" }),
      h("p", { class: "muted editor-hint", text: "Start a new line for each point." }),
      ABOUT_PARTS.map(([key, title]) =>
        h(
          "label",
          { class: "f editor-field" },
          h("span", { class: "eyebrow", text: title }),
          h("textarea", {
            "data-k": "about:" + key,
            rows: 4,
            maxLength: ABOUT_LIMIT,
            value: state.about[key] || "",
            oninput: (e) => {
              state.about[key] = e.target.value;
              touch();
            },
          }),
        )
      ),
      state.about.sources?.length
        ? h(
          "div",
          { class: "f editor-field" },
          h("span", { class: "eyebrow", text: "Where it comes from" }),
          h(
            "div",
            { class: "list" },
            state.about.sources.map((source, i) =>
              h(
                "div",
                { class: "li" },
                h("span", { text: source.name }),
                h("button", {
                  class: "btn sm",
                  text: "Remove",
                  "aria-label": "Remove " + source.name,
                  onclick: () => {
                    pushUndo();
                    state.about.sources.splice(i, 1);
                    touch();
                    draw();
                  },
                }),
              )
            ),
          ),
        )
        : null,
    );
    const boxSpot = offenseInBox(step);
    const boxHint = h("p", { class: "muted editor-hint", hidden: !boxSpot, text: boxText(boxSpot) });

    fill(
      root,
      topBar,
      h("h2", { text: suggest ? isNew ? "Draw a play" : "Change your play" : isNew ? "New play" : "Edit play" }),
      state.error ? h("div", { class: "msg err", role: "alert", text: state.error }) : null,
      h("label", { class: "f editor-field" }, h("span", { class: "eyebrow", text: "Play name" }), titleInput),
      h(
        "div",
        { class: "row editor-kind", role: "group", "aria-label": "Play kind" },
        kindBtn("steps", "Steps"),
        kindBtn("ball", "By ball"),
      ),
      h(
        "div",
        { class: "row editor-kind", role: "group", "aria-label": "Formation" },
        formationBtn("6v5", "6-on-5"),
        formationBtn("6v6", "6-on-6"),
        formationBtn("transition", "Transition"),
      ),
      leftyBox,
      isNew ? templateRow : null,
      buildPool(step, boxHint, drawJob),
      h("p", { class: "muted pool-key", text: capKey(Object.keys(step.at), state.formation) }),
      h("p", {
        id: "editor-keys",
        class: "muted editor-hint editor-keys",
        text: state.drawingArrow ? ARROW_KEYS_HELP : KEYS_HELP,
      }),
      state.drawingArrow
        ? h("p", { class: "muted editor-hint", text: "Tap 2 to 6 points on the pool to draw the pass or shot arrow." })
        : null,
      boxHint,
      stepPills,
      stepActions,
      cue ? h("p", { id: "hand-cue", class: "msg info", role: "status", text: cue }) : null,
      shooterSelect,
      spotNameField,
      sayField,
      jobSection,
      rosterChips,
      suggestFields,
      aboutFields,
    );
  }

  draw();
  return panel;
}
