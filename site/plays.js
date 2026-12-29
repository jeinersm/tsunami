// Plays (docs/superpowers/specs/2026-12-25-plays-design.md): the list, one play to step through or to follow by who has
// the ball, and the coaches' tools to add plays and attach them to a practice. Loaded when a play or the list opens.
// Plays come only from the database, never from this public code. It decides who may see them (my_plays) and refuses
// anything this file couldn't draw (play_problem).
import { ask, busy, isStaff, label, modal, S } from "./app-state.js?v=__BUILD__";
import { arrowNodes, ballNode, capKey, capNode, isDefense, place, poolSvg, svg } from "./pool-svg.js?v=__BUILD__";
import { rpc } from "./supabase-client.js?v=__BUILD__";
import { F, fill, h, plural } from "./view-helpers.js?v=__BUILD__";
import { videoClipsBlock } from "./video-clips.js?v=__BUILD__";

const STEP_MS = 2600;

// One play. It redraws itself on a tap, so players glide from place to place.
const seen = { id: null, step: 0, spot: null, mirrored: false };
export function playView(play, state = { step: 0, spot: null }) {
  const steps = play.body.steps, byBall = play.kind === "ball", last = steps.length - 1;
  const spots = [...new Set(steps.flatMap((s) => Object.keys(s.at)))].sort((a, b) =>
    isDefense(a) - isDefense(b) || a.localeCompare(b)
  );
  // A play by ball is a lesson for the side with jobs; the others are there to show where the ball is.
  const withJobs = spots.filter((spot) => steps.some((s) => s.jobs?.[spot]));
  const choices = byBall && withJobs.length ? withJobs : spots;
  if (state.step > last) state.step = 0;
  if (!choices.includes(state.spot)) state.spot = null;

  const movers = Object.fromEntries(spots.map((spot) => [spot, capNode(spot, { class: "mover" }, play.formation)]));
  const ball = ballNode();
  const line = svg("g", {});
  // Someone who joins later waits, unseen, where they will appear, instead of flying in from the corner.
  for (const spot of spots) movers[spot].setAttribute("style", place(steps.find((s) => s.at[spot]).at[spot]));
  const firstBall = steps.find((s) => s.ball);
  if (firstBall) ball.setAttribute("style", place(firstBall.ball));
  const pool = poolSvg({}, line, Object.values(movers), ball);
  const said = h("p"), job = h("p"), count = h("p", { class: "muted" });
  let timer = 0;
  const stop = () => {
    clearInterval(timer);
    timer = 0;
  };
  const go = (step) => {
    state.step = step;
    draw();
  };
  const button = (text, onclick, props) => h("button", { class: "btn", text, onclick, ...props });
  const back = button("Back", () => {
    stop();
    go(state.step - 1);
  });
  const next = button("Next", () => {
    stop();
    go(state.step + 1);
  });
  const run = button("Play", () => {
    if (timer) {
      stop();
      draw();
      return;
    }
    timer = setInterval(() => {
      if (!pool.isConnected) return stop();
      if (state.step + 1 >= last) stop();
      go(Math.min(state.step + 1, last));
    }, STEP_MS);
    go(state.step === last ? 0 : state.step);
  }, { class: "btn primary" });
  const pick = (name, items, chosen) =>
    h(
      "div",
      { class: "pick-row", role: "group", "aria-label": name },
      h("div", { class: "eyebrow", text: name }),
      h("div", { class: "spots" }, items.map(([key, text, onclick]) => button(text, onclick, { "data-pick": key }))),
      chosen,
    );
  const ballRow = byBall
    ? pick("Who has the ball?", steps.map((s, i) => [String(i), s.name || String(i + 1), () => go(i)]))
    : null;
  const spotRow = pick(
    "Follow my spot",
    choices.map((spot) => [spot, spot, () => {
      state.spot = state.spot === spot ? null : spot;
      draw();
    }]),
  );
  const press = (row, key) =>
    row?.querySelectorAll("button").forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.pick === key)));

  function draw() {
    const step = steps[state.step], me = state.spot;
    for (const [spot, mover] of Object.entries(movers)) {
      const at = step.at[spot];
      mover.classList.toggle("gone", !at);
      mover.classList.toggle("dim", !!me && spot !== me);
      if (at) mover.setAttribute("style", place(at));
    }
    ball.classList.toggle("gone", !step.ball);
    if (step.ball) ball.setAttribute("style", place(step.ball));
    fill(line, arrowNodes(step.line, step.shooter));
    const where = byBall ? step.name || "" : "Step " + (state.step + 1) + " of " + steps.length;
    pool.setAttribute("aria-label", [play.title, where, step.say].filter(Boolean).join(". "));
    count.textContent = where;
    count.hidden = byBall;
    said.textContent = step.say || "";
    fill(
      job,
      me ? h("b", { text: "You're " + me + ": " }) : "Pick your spot to follow it.",
      me ? step.jobs?.[me] || (step.at[me] ? "follow the drawing." : "not shown in this part.") : null,
    );
    press(ballRow, String(state.step));
    press(spotRow, me);
    back.disabled = state.step === 0;
    next.disabled = state.step === last;
    run.textContent = timer ? "Pause" : "Play";
  }
  draw();
  return h(
    "section",
    { class: "panel play" },
    h("h2", { text: play.title }),
    pool,
    h("p", { class: "muted pool-key", text: capKey(spots, play.formation) }),
    ballRow,
    spotRow,
    h("div", { class: "msg info", role: "status" }, count, said, job),
    byBall || !last ? null : h("div", { class: "play-steps" }, back, run, next),
  );
}

/* ---------- the Plays page ---------- */
let mirrorTools = null; // play-mirror.js, loaded with the first play opened
export async function readPlays(id) {
  const plays = await rpc("my_plays");
  if (!id || !plays.allowed) return { plays, play: null };
  const [play, tools] = await Promise.all([
    rpc("play_details", { p_play: id }),
    import("./play-mirror.js?v=__BUILD__"),
  ]);
  mirrorTools = tools;
  return { plays, play };
}

const about = (p) => (p.kind === "ball" ? "By who has the ball" : plural(p.steps, "step"));
function canQuiz(play) {
  const seenJobs = new Set();
  for (const s of play.body?.steps || []) {
    for (const text of Object.values(s.jobs || {})) {
      const k = String(text || "").trim().toLowerCase().replace(/\.+$/, "");
      if (k) seenJobs.add(k);
      if (seenJobs.size >= 3) return true;
    }
  }
  return false;
}
const link = (href, text) => h("a", { href, class: "link", text });

// A play file holds one play, or several under "plays". The database checks each one before it is kept.
async function addPlays(file) {
  let all;
  try {
    const data = JSON.parse(await file.text());
    all = Array.isArray(data.plays) ? data.plays : [data];
  } catch (_) {
    throw new Error("Couldn't read that file. Choose a play file, which ends in .json.");
  }
  let saved = 0;
  for (const play of all) {
    try {
      const t = String(play?.title || "").toLowerCase();
      const formation = play?.formation ||
        (/6[\s-]*on[\s-]*5|6v5|man[\s-]*(up|down)/.test(t)
          ? "6v5"
          : /transition|counter|3[\s-]*on[\s-]*2|3v2|fast\s*break/.test(t)
          ? "transition"
          : "6v6");
      await rpc("coach_save_play", {
        p_title: play?.title,
        p_kind: play?.kind,
        p_body: { steps: play?.steps, ...(play?.lefty_wing === true ? { lefty_wing: true } : {}) },
        p_formation: formation,
        p_allow_replace: true,
      });
      saved++;
    } catch (e) {
      const which = play?.title ? '"' + play.title + '": ' : "";
      throw new Error(which + e.message + (saved ? " The " + plural(saved, "play") + " before it saved." : ""));
    }
  }
  return saved;
}

function coachPanel(act, plays, onEdit) {
  const upload = h("input", {
    type: "file",
    accept: ".json,application/json",
    "aria-label": "Add plays from a file",
    onchange: () => {
      const file = upload.files[0];
      upload.value = "";
      if (file && !busy) act(() => addPlays(file), (n) => "Saved " + plural(n, "play") + ".");
    },
  });
  const remove = async (p) => {
    const sure = await ask("Remove this play?", p.title + " also leaves any practice plan it's in.", "Remove", true);
    if (sure) act(() => rpc("coach_remove_play", { p_play: p.id }), "Play removed.");
  };
  return h(
    "section",
    { class: "panel", id: "coach-plays" },
    h("h2", { text: "For coaches" }),
    h("p", {
      class: "sub",
      text: "To put plays on a practice, open its coach tools and tap Plan.",
    }),
    h(
      "div",
      { class: "row" },
      h("button", { class: "btn primary", text: "New play", onclick: () => onEdit(null) }),
      h("label", { class: "btn upload" }, "Add plays from a file", upload),
    ),
    plays.length
      ? h(
        "div",
        { class: "list" },
        plays.map((p) =>
          h(
            "div",
            { class: "li" },
            h("b", { text: p.title }),
            h(
              "div",
              { class: "row" },
              h("button", {
                class: "btn sm",
                text: "Edit",
                "aria-label": "Edit " + p.title,
                onclick: () => onEdit(p.id),
              }),
              h("button", {
                class: "btn sm",
                text: "Remove",
                "aria-label": "Remove " + p.title,
                onclick: () => remove(p),
              }),
            ),
          )
        ),
      )
      : null,
  );
}
let activeEditor = null;
let editorHost = null;
export function playsPage(act) {
  const { allowed, plays } = S.plays;
  if (!allowed) {
    activeEditor = null;
    editorHost = null;
    return [
      link("#training", "← Training"),
      h(
        "div",
        { class: "empty" },
        "Plays open up after your first practice. See you in the water. ",
        link("#new-player", "Read the new player guide"),
      ),
    ];
  }
  if (S.play) {
    activeEditor = null;
    editorHost = null;
    const current = S.play;
    if (seen.id !== current.id) Object.assign(seen, { id: current.id, step: 0, spot: null, mirrored: false });
    const host = h("div", { class: "play-host" });
    const openQuiz = async () => {
      const { playQuiz } = await import("./play-quiz.js?v=__BUILD__");
      // The mirrored play has its own answers, so its own best score.
      const id = seen.mirrored ? current.id + "-mirrored" : current.id;
      fill(host, playQuiz({ ...shown(), id }, { onClose: showPlay }));
    };
    const flipped = mirrorTools.mirrorPlay(current);
    const shown = () => (seen.mirrored ? flipped.play : current);
    const mirror = () => {
      seen.mirrored = !seen.mirrored;
      if (seen.spot) seen.spot = flipped.swap(seen.spot);
      showPlay();
      host.querySelector("[data-mirror]").focus();
    };
    const showPlay = () => {
      const top = h(
        "div",
        { class: "row play-top" },
        link("#plays", "← Plays"),
        h(
          "div",
          { class: "row" },
          h("button", {
            class: "btn sm",
            text: "Mirror",
            "aria-pressed": String(seen.mirrored),
            "data-mirror": "",
            onclick: mirror,
          }),
          canQuiz(current) ? h("button", { class: "btn sm", text: "Quiz me", onclick: openQuiz }) : null,
        ),
      );
      const cue = mirrorTools.handCue(shown(), seen.mirrored);
      const banner = cue
        ? h(
          "div",
          { id: "hand-cue", class: "msg info", role: "status" },
          h("b", { text: seen.mirrored ? "Mirrored" : "Lefty wing" }),
          cue,
        )
        : null;
      fill(host, top, banner, playView(shown(), seen), videoClipsBlock({ kind: "play", targetId: current.id, act }));
    };
    showPlay();
    return [host];
  }
  if (activeEditor && editorHost && isStaff()) return [editorHost];
  activeEditor = null;
  editorHost = null;
  const host = h("div", { class: "plays-host" });
  const renderList = () => {
    const list = S.plays?.plays || plays;
    fill(
      host,
      link("#training", "← Training"),
      h("h2", { class: "page-title", text: "Plays" }),
      list.length
        ? h("nav", { class: "play-list", "aria-label": "Plays" }, list.map((p) => playLink(p)))
        : h("div", { class: "empty", text: "No plays yet. Check back soon." }),
      isStaff() ? coachPanel(act, list, openEditor) : null,
    );
  };
  async function openEditor(playId) {
    if (busy) return;
    const [{ playEditor }, fullPlay] = await Promise.all([
      import("./play-editor.js?v=__BUILD__"),
      playId ? rpc("play_details", { p_play: playId }) : Promise.resolve(null),
    ]);
    editorHost = host;
    activeEditor = playEditor({
      play: fullPlay,
      act,
      playView,
      loadQuiz: () => import("./play-quiz.js?v=__BUILD__"),
      onClose: () => {
        activeEditor = null;
        editorHost = null;
        renderList();
      },
    });
    fill(host, activeEditor);
  }
  renderList();
  return [host];
}
const playLink = (p) =>
  h("a", { class: "play-link", href: "#plays/" + p.id }, h("b", { text: p.title }), h("small", { text: about(p) }));

/* ---------- a coach picks a practice's plays ---------- */
export async function choosePlan(p, act) {
  const { plays, plans } = await rpc("my_plays");
  const picked = (plans[p.id] || []).filter((id) => plays.some((x) => x.id === id));
  const rows = plays.map((x) => {
    const order = h("span", { class: "chip" });
    const box = h("input", {
      type: "checkbox",
      checked: picked.includes(x.id),
      onchange: () => {
        if (box.checked) picked.push(x.id);
        else picked.splice(picked.indexOf(x.id), 1);
        number();
      },
    });
    return { id: x.id, order, el: h("label", { class: "check" }, box, h("span", { text: x.title }), order) };
  });
  function number() {
    for (const row of rows) {
      const n = picked.indexOf(row.id) + 1;
      row.order.hidden = !n;
      row.order.textContent = n;
    }
  }
  number();
  const close = modal([
    h("h3", { text: "Plan" }),
    h("p", { class: "muted", text: label(p) + ", " + F(p.start, { weekday: "long", month: "short", day: "numeric" }) }),
    plays.length
      ? h("div", {}, h("p", { text: "Check the plays in the order you'll run them." }), rows.map((row) => row.el))
      : h("div", { class: "empty" }, "No plays yet. ", h("a", { href: "#plays", text: "Add some on the Plays page" })),
    h(
      "div",
      { class: "row end" },
      h("button", { class: "btn ghost", text: "Cancel", onclick: () => close() }),
      plays.length
        ? h("button", {
          class: "btn primary",
          text: "Save plan",
          onclick: async () => {
            await act(
              () => rpc("coach_set_plan", { p_practice: p.id, p_plays: picked }).then(() => close()),
              () => (picked.length ? "Plan saved. Players see it on the practice." : "Plan cleared."),
            );
          },
        })
        : null,
    ),
  ]);
}
