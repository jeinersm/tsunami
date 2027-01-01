// @ts-check
// Game lessons (#lessons): short lessons on how to play, in place of a page of notes. Each one moves the caps through a
// play, says what each player does, and ends with a call to make. The last lesson is keeping score at the desk. They work
// signed out; signed in, the lessons that go with the next practice's plan come first, and each has its skill's mark.
import { S } from "./app-state.js?v=__BUILD__";
import { choose, confetti, guide, p, quiz, readDone, saveDone, styled as styles } from "./guide-parts.js?v=__BUILD__";
import { fromBooks, LESSON_FROM } from "./guide-sources.js?v=__BUILD__";
import { DESK, LESSONS } from "./lessons.js?v=__BUILD__";
import { lane } from "./narwhal-lane.js?v=__BUILD__";
import { nextPlan } from "./next-plan.js?v=__BUILD__";
import { arrowNodes, ballNode, capKey, capNode, place, poolSvg, svg } from "./pool-svg.js?v=__BUILD__";
import { deskLesson } from "./score-desk.js?v=__BUILD__";
import { rpc } from "./supabase-client.js?v=__BUILD__";
import { fill, h } from "./view-helpers.js?v=__BUILD__";

/** @typedef {import("./lessons.js").Lesson} Lesson */

const PARTS = ["Extra player", "Defend", "Attack", "Counterattack"];
const BY_PART = PARTS.map((part) => ({ part, lessons: LESSONS.filter((l) => l.part === part) }));
const STORE = "tsunami.lessons";

/* ---------- what the page knows about the person ---------- */
/** @type {{ who: string, skills: any, next: { day: string, ids: string[] } | null }} */
let mine = { who: "", skills: null, next: null };
/** The styles, and what the page knows about the person before it's drawn. */
export const styled = () => Promise.all([styles(), load()]);
/** Their marks, and the lessons that go with the next practice's plan. The lessons don't wait long for either. The list reads
 * them again, and a lesson uses what the list had. */
async function load() {
  const who = S.session?.user.id || "";
  if (who === mine.who && location.hash.includes("/")) return;
  mine = { who, skills: null, next: null };
  if (!who) return;
  const soon = (/** @type {Promise<any>} */ work) =>
    Promise.race([work.catch(() => null), new Promise((done) => setTimeout(done, 1500, null))]);
  const [skills, plan] = await Promise.all([soon(rpc("my_skills")), nextPlan(LESSONS.map((l) => l.skill))]);
  if (mine.who !== who) return;
  mine.skills = skills;
  const ids = LESSONS.filter((l) => plan?.ids.includes(l.skill)).map((l) => l.id).slice(0, 2);
  mine.next = plan && { day: plan.day, ids };
}

/* ---------- one lesson ---------- */
/** The caps moving through a lesson, a step at a time. @param {Lesson} lesson */
function moving({ steps, formation }) {
  const spots = [...new Set(steps.flatMap((s) => Object.keys(s.at)))];
  const mover = (spot) => capNode(spot, { class: "mover" }, formation);
  const caps = Object.fromEntries(spots.map((spot) => [spot, mover(spot)]));
  const ball = ballNode(), line = svg("g", {}), words = h("div", { class: "guide-page" });
  const pool = poolSvg({ ariaLabel: "The pool from above" }, line, ...Object.values(caps), ball);
  let at = 0, me = "";
  function draw(focus = "") {
    const step = steps[at];
    for (const spot of spots) {
      const where = /** @type {[number, number]} */ (step.at[spot] || steps.find((s) => s.at[spot])?.at[spot] ||
        [0, 0]);
      caps[spot].setAttribute("style", place(where));
      caps[spot].setAttribute("class", "mover" + (!step.at[spot] ? " gone" : me && spot !== me ? " dim" : ""));
    }
    ball.setAttribute("class", "mover" + (step.ball ? "" : " gone"));
    if (step.ball) ball.setAttribute("style", place(/** @type {[number, number]} */ (step.ball)));
    fill(line, arrowNodes(step.line, step.from));
    const roles = spots.filter((spot) => steps.some((s) => s.jobs?.[spot]));
    const move = (by) => () => {
      at += by;
      draw(by > 0 ? "[data-k=next]" : "[data-k=back]");
    };
    fill(
      words,
      h(
        "div",
        { class: "guide-score" },
        h("span", { text: `Step ${at + 1} of ${steps.length}` }),
        step.clock ? h("span", { text: `Shot clock: ${step.clock}` }) : null,
      ),
      h("p", { class: "guide-lead guide-says", role: "status", text: step.say }),
      h(
        "div",
        { class: "play-steps" },
        h("button", { class: "btn", text: "Back", disabled: !at, "data-k": "back", onclick: move(-1) }),
        h("span"),
        h("button", {
          class: "btn primary",
          text: "Next",
          disabled: at === steps.length - 1,
          "data-k": "next",
          onclick: move(1),
        }),
      ),
      h("b", { text: "Pick a player to see their job" }),
      h(
        "div",
        { class: "choices", role: "group", "aria-label": "Player" },
        roles.map((spot) =>
          h("button", {
            class: "btn sm",
            text: spot === "G" ? "Goalie" : spot,
            "aria-pressed": String(spot === me),
            "data-k": "me" + spot,
            onclick: () => {
              me = me === spot ? "" : spot;
              draw(`[data-k=me${spot}]`);
            },
          })
        ),
      ),
      h(
        "p",
        { class: "guide-job", role: "status" },
        me ? step.jobs?.[me] || "Hold your spot, and watch what happens around you." : "X is the team on defense.",
      ),
    );
    if (focus) {
      const to = /** @type {HTMLButtonElement | null} */ (words.querySelector(focus));
      (to?.disabled
        ? /** @type {HTMLElement | null} */ (words.querySelector("[data-k=back],[data-k=next]:enabled"))
        : to)
        ?.focus({ preventScroll: true });
    }
  }
  draw();
  return h("section", { class: "panel" }, pool, h("p", { class: "muted", text: capKey(spots, formation) }), words);
}

/** Their mark for the skill a lesson works on, the same one as in the skills checklist. @param {string} skill
 * @param {any} act */
function skillMark(skill, act) {
  const known = mine.skills?.skills.find((s) => s.id === skill);
  if (!known) return null;
  const host = h("section", { class: "panel", id: "lesson-skill" });
  function draw(focus = false) {
    fill(
      host,
      h("h3", { text: "How it's going" }),
      h(
        "p",
        {},
        "This lesson works on ",
        h("a", { href: "#skills/" + skill, text: known.title }),
        " in your skills checklist.",
      ),
      choose(
        "How it's going",
        [["not_yet", "Not yet"], ["working", "Working on it"], ["comfortable", "Comfortable"]],
        mine.skills.statuses[skill] || "not_yet",
        (status) =>
          act(async () => {
            await rpc("set_my_skill_status", { p_skill: skill, p_status: status });
            mine.skills.statuses[skill] = status;
            draw(true);
          }, "Saved to your skills checklist."),
      ),
    );
    if (focus) /** @type {HTMLElement} */ (host.querySelector("[aria-pressed=true]")).focus({ preventScroll: true });
  }
  draw();
  return host;
}

/** @param {string} id */
const sources = (id) => fromBooks(LESSON_FROM[id].from, LESSON_FROM[id].note);
/** @param {Lesson} lesson @param {any} act */
const lessonPage = (lesson, act) => [
  p(lesson.line + ".", "guide-lead"),
  moving(lesson),
  h(
    "section",
    { class: "panel guide-two" },
    h("div", {}, h("h3", { text: "What goes wrong" }), p(lesson.miss)),
    h("div", {}, h("h3", { text: "Try it" }), p(lesson.tryIt)),
  ),
  quiz([lesson], (right) => right ? "That's one lesson done." : "Watch it again, then have another go.", (right) => {
    if (right) saveDone(STORE, lesson.id);
  }),
  skillMark(lesson.skill, act),
  sources(lesson.id),
];

/** @param {any} act @returns {import("./guide-parts.js").Chapter[]} */
const chapters = (act) => [
  ...BY_PART.flatMap(({ lessons }) => lessons).map((lesson) => ({
    id: lesson.id,
    title: lesson.title,
    line: lesson.line,
    words: lesson,
    draw: () => lessonPage(lesson, act),
  })),
  {
    ...DESK,
    words: "",
    draw: () => [deskLesson(() => saveDone(STORE, DESK.id)), skillMark(DESK.skill, act), sources(DESK.id)],
  },
];

/* ---------- the list ---------- */
/** @param {Lesson} lesson */
const picture = ({ steps, formation }) =>
  poolSvg(
    { className: "pool lesson-pool" },
    ...Object.entries(steps[1].at).map(([spot, at]) =>
      capNode(spot, { transform: `translate(${at}) scale(1.3)` }, formation)
    ),
    arrowNodes(steps[1].line, steps[1].from),
  );
function list() {
  const done = readDone(STORE),
    all = [...LESSONS.map((l) => l.id), DESK.id],
    count = all.filter((id) => done.includes(id)).length;
  /** @param {{ id: string, title: string, line: string }} l @param {unknown} art */
  const row = (l, art) =>
    h(
      "a",
      { class: "play-link lesson-link", href: "#lessons/" + l.id },
      art,
      h(
        "span",
        {},
        h("b", { text: l.title }),
        h("small", { text: l.line }),
        done.includes(l.id) ? h("small", { class: "lesson-done", text: "✓ Done" }) : null,
      ),
    );
  const nextOnes = LESSONS.filter((l) => mine.next?.ids.includes(l.id));
  return [
    h("h2", { class: "page-title", text: "Game lessons" }),
    p("Watch the play move, find your spot, then make the call.", "guide-lead"),
    lane(count, all.length, `${count} of ${all.length} lessons done`),
    count === all.length
      ? h(
        "div",
        { class: "home-cheer" },
        confetti(),
        h("h3", { text: "All thirteen. The narwhal is so proud." }),
        p("You may now explain water polo at parties. Watch for people's eyes glazing over."),
      )
      : p(`${count} of ${all.length} done on this device. A lesson is done when you get its question right.`, "muted"),
    nextOnes.length
      ? h(
        "section",
        { class: "panel", id: "lesson-next" },
        h("h3", { text: `Before ${mine.next?.day}'s practice` }),
        p("These go with the practice plan."),
        h("div", { class: "play-list" }, nextOnes.map((l) => row(l, picture(l)))),
      )
      : null,
    BY_PART.map(({ part, lessons }) =>
      h(
        "section",
        { class: "lesson-part" },
        h("h3", { class: "guide-big", text: part }),
        h("div", { class: "play-list" }, lessons.map((l) => row(l, picture(l)))),
      )
    ),
    h(
      "section",
      { class: "lesson-part" },
      h("h3", { class: "guide-big", text: "At the desk" }),
      h(
        "div",
        { class: "play-list" },
        row(DESK, h("span", { class: "lesson-sheet", "aria-hidden": "true", text: "W–B" })),
      ),
    ),
  ];
}

/** @param {{ open: string, mark?: import("./coach-reads.js").Mark, act?: any }} options */
export const view = ({ open, mark, act }) =>
  guide({ id: "lessons", name: "Game lessons", cover: list, rows: false, chapters: chapters(act), open, mark });
