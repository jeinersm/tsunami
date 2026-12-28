// Coach play editor (D2, docs/gold-star-plan.md): draw or change a play on a phone without touching JSON.
// Loaded only when a coach opens "New play" or "Edit" from site/plays.js.
// Saves through coach_save_play, which runs the database's play_problem checks.
import { ask, busy } from "./app-state.js?v=__BUILD__";
import { arrowNodes, ballNode, capNode, isDefense, place, poolSvg, svg } from "./pool-svg.js?v=__BUILD__";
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

// Clean a draft step down to the exact shape play_problem() expects in Postgres.
function cleanSteps(steps, kind) {
  return steps.map((s) => {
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

export function playEditor({ play, act, playView, loadQuiz, onClose }) {
  const isNew = !play;
  const state = {
    title: play?.title || "",
    kind: play?.kind || "steps",
    formation: play?.formation || (isNew ? "6v5" : "6v6"),
    steps: play?.body?.steps?.length ? clone(play.body.steps) : clone(TEMPLATES["6v5"].steps),
    leftyWing: play?.body?.lefty_wing === true,
    mirrored: false,
    index: 0,
    selected: "1",
    drawingArrow: false,
    preview: false,
    dirty: false,
    error: null,
    history: [],
  };
  const firstSpot = (step) => Object.keys(step.at)[0] || "1";
  state.selected = firstSpot(state.steps[0]);

  const root = h("section", { class: "panel play-editor", id: "play-editor" });
  const touch = () => {
    state.dirty = true;
    state.error = null;
  };
  const pushUndo = () => {
    state.history.push({
      steps: clone(state.steps),
      index: state.index,
      selected: state.selected,
      mirrored: state.mirrored,
    });
    if (state.history.length > 10) state.history.shift();
  };
  function undo() {
    const snap = state.history.pop();
    if (!snap) return;
    state.steps = snap.steps;
    state.index = snap.index;
    state.selected = snap.selected;
    state.mirrored = snap.mirrored;
    state.drawingArrow = false;
    touch();
    draw();
  }

  function svgPoint(pool, event) {
    const rect = pool.getBoundingClientRect();
    const x = ((event.clientX - rect.left) / rect.width) * 720;
    const y = ((event.clientY - rect.top) / rect.height) * 415;
    return [clamp(x, 12, 708), clamp(y, 12, 403)];
  }

  // Mirrored, a lefty wing's play is for a right-hander on the left wing, so the copy saved isn't tagged.
  const draftBody = (steps) => ({ steps, ...(state.leftyWing && !state.mirrored ? { lefty_wing: true } : {}) });

  async function save() {
    const title = state.title.trim();
    if (!title) {
      state.error = "Give the play a name first.";
      draw();
      return;
    }
    const shortArrow = state.steps.findIndex((s) => s.line?.length === 1);
    if (shortArrow !== -1) {
      state.error = "Step " + (shortArrow + 1) + " has a 1-point arrow — add a second point or clear it.";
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
        await rpc("coach_save_play", {
          p_title: title,
          p_kind: state.kind,
          p_body: draftBody(steps),
          p_formation: state.formation,
          p_id: play?.id || null,
          p_allow_replace: false,
        });
        state.dirty = false;
        saved = true;
      },
      "Play saved.",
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

  function buildPool(step) {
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
        ariaLabel: "Play pool canvas. Drag players or the ball to move them.",
        showBox: true,
      },
      boxWarn,
      lineGroup,
      draftDots,
    );

    let drag = null;
    const startDrag = (target, el) => (event) => {
      if (state.drawingArrow) return;
      event.preventDefault();
      event.stopPropagation();
      pushUndo();
      drag = { target, el };
      if (target !== "ball" && state.selected !== target) {
        state.selected = target;
        pool.querySelectorAll(".editor-cap").forEach((g) => g.classList.toggle("selected", g.dataset.spot === target));
      }
      el.setPointerCapture?.(event.pointerId);
    };

    for (const [spot, pt] of Object.entries(step.at)) {
      const g = capNode(spot, {
        class: "editor-cap" + (state.selected === spot ? " selected" : ""),
        "data-spot": spot,
      });
      g.setAttribute("style", place(pt));
      g.addEventListener("pointerdown", startDrag(spot, g));
      add(pool, g);
    }

    if (step.ball) {
      const ball = ballNode({ className: "editor-ball", r: 16 });
      ball.setAttribute("style", place(step.ball));
      ball.addEventListener("pointerdown", startDrag("ball", ball));
      add(pool, ball);
    }

    pool.addEventListener("pointermove", (event) => {
      if (!drag) return;
      const pt = svgPoint(pool, event);
      if (drag.target === "ball") step.ball = pt;
      else step.at[drag.target] = pt;
      drag.el.setAttribute("style", place(pt));
      boxWarn.setAttribute("opacity", offenseInBox(step) ? "1" : "0");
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
      touch();
      draw();
    });

    return pool;
  }

  function draw() {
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
          text: state.preview === "play" ? "Back to edit" : "Preview",
          onclick: () => {
            state.preview = state.preview === "play" ? false : "play";
            draw();
          },
        }),
        loadQuiz
          ? h("button", {
            class: "btn sm",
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
              }
            },
          })
          : null,
        h("button", { class: "btn primary sm", text: "Save play", onclick: save }),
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
            body: { steps: state.steps },
          });
          state.steps = flipped.body.steps;
          state.selected = swap(state.selected);
          state.mirrored = !state.mirrored;
          if (!state.steps[state.index].at[state.selected]) state.selected = firstSpot(state.steps[state.index]);
          touch();
          draw();
        },
      }),
      h("button", {
        class: "btn sm",
        text: state.drawingArrow ? "Done arrow" : "Draw arrow",
        "aria-pressed": String(state.drawingArrow),
        onclick: () => {
          state.drawingArrow = !state.drawingArrow;
          draw();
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
            delete step.line;
            delete step.shooter;
            touch();
            draw();
          },
        })
        : null,
      h("button", {
        class: "btn sm ghost",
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
        placeholder: "Short coaching note shown to players",
        oninput: (e) => {
          step.say = e.target.value;
          touch();
        },
      }),
    );

    const currentJob = step.jobs?.[state.selected] || "";
    const jobInput = h("input", {
      type: "text",
      maxLength: 300,
      value: currentJob,
      placeholder: "What " + state.selected + " does here",
      "aria-label": "Job for " + state.selected,
      oninput: (e) => {
        step.jobs = step.jobs || {};
        step.jobs[state.selected] = e.target.value;
        touch();
      },
    });
    const jobSection = h(
      "div",
      { class: "f editor-field" },
      h("span", { class: "eyebrow", text: "Job for " + state.selected + " (tap any cap on the pool)" }),
      jobInput,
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
            text: spot,
            "aria-pressed": String(Boolean(step.at[spot])),
            onclick: () => toggleSpot(spot),
          })
        ),
        h("button", {
          class: "btn sm",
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
        checked: state.leftyWing,
        onchange: (e) => {
          state.leftyWing = e.target.checked;
          touch();
          draw();
        },
      }),
      h("span", { text: "Best with a left-hander on the right wing" }),
    );
    const boxSpot = offenseInBox(step);
    const boxHint = boxSpot
      ? h("p", {
        class: "muted editor-hint",
        text: "Note: Player " + boxSpot + " is inside the 2m goal box. Check that they are behind the ball.",
      })
      : null;

    fill(
      root,
      topBar,
      h("h2", { text: isNew ? "New play" : "Edit play" }),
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
      buildPool(step),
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
    );
  }

  draw();
  return root;
}
