// @ts-check
// The two at-home exercises that go with the month's focus. Coaches choose skills for a month in the season plan, and
// each skill has exercises here, the best one first. With no skills chosen, the words of the focus pick the skills.
import { EXERCISES, PHASES } from "./home-exercises.js?v=__BUILD__";

// Skills with nothing to train at home have an empty list. tests/site/coach-reads.cjs checks that every skill is here.
export const FOR_SKILL = {
  "rec-eggbeater": ["seatedEgg", "hipSwitch"],
  "rec-ball-handling": ["ballFingers", "rotation", "plusPushUp"],
  "rec-free-throw": ["hipSwitch", "chop"],
  "rec-passing": ["ballWall", "rotation", "chop"],
  "rec-treading-pass": ["seatedEgg", "ballBack", "rotation"],
  "rec-shooting": ["chop", "wideHold"],
  "rec-defense": ["seatedEgg", "lateralLunge"],
  "rec-rules": [],
  "rec-desk": [],
  "int-dribbling": ["swimPull", "hipSwitch"],
  "int-contact-legs": ["wideHold", "seatedEgg"],
  "int-sprint": ["swimPull", "hollow"],
  "int-pressure-pass": ["sidePlank", "ballWall", "wideHold"],
  "int-off-hand": ["ballBack", "ballWall", "rotation", "chop"],
  "int-drives": ["skater", "swimPull"],
  "int-fakes": ["ballFakes", "chop", "wideHold"],
  "int-man-down": ["wideHold", "lateralLunge"],
  "int-drop-manup": ["lateralLunge", "wideHold"],
  "int-field-block": ["press", "sidePlank"],
  "int-counter-d": ["intervals", "sprawl"],
  "comp-release": ["hipSwitch", "splitSquat"],
  "comp-draw-exclusions": ["adductor", "sidePlank"],
  "comp-off-hand-shot": ["ballBack", "chop", "rotation"],
  "comp-set-od": ["adductor", "row"],
  "comp-6on5": ["ballFakes", "chop", "seatedEgg"],
  "comp-man-up-clock": [],
  "comp-6on6": ["lateralLunge", "seatedEgg"],
  "comp-counter-iq": ["intervals", "swimPull"],
  "comp-field-block": ["press", "sidePlank"],
  "goalie-base": ["wideHold", "seatedEgg"],
  "goalie-angles": ["lateralLunge", "cornerReach"],
  "goalie-lunges": ["cornerReach", "squatJump"],
  "goalie-outlets": ["ballBack", "chop", "rotation"],
};
/** @type {[RegExp, string][]} */
const WORDS = [
  [/6[ -]?(on|v)[ -]?5|man[ -]?up|power play/i, "comp-6on5"],
  [/5[ -]?(on|v)[ -]?6|man[ -]?down/i, "int-man-down"],
  [/counter|transition|sprint|condition|fitness|swim|speed/i, "int-counter-d"],
  [/goalie|goalkeep/i, "goalie-base"],
  [/shoot|shot/i, "rec-shooting"],
  [/pass/i, "rec-passing"],
  [/\bdriv/i, "int-drives"],
  [/hole|center forward|\bset (offense|defense|play)/i, "comp-set-od"],
  [/leg|eggbeater/i, "rec-eggbeater"],
  [/defen[sc]|\bpress/i, "rec-defense"],
];

/** Two exercises for a month, or none if nothing goes with its focus.
 * @param {{ focus: string, skills: string[] }} month @param {{ ball?: boolean, goalie?: boolean }} [player]
 * @returns {string[]} */
export function forFocus({ focus, skills }, { ball = true, goalie = false } = {}) {
  const known = skills.filter((id) => FOR_SKILL[id]?.length);
  const all = known.length ? known : WORDS.filter(([words]) => words.test(focus)).map(([, id]) => id);
  const mine = all.filter((id) => goalie || !id.startsWith("goalie-"));
  const lists = (mine.length ? mine : all).map((id) =>
    FOR_SKILL[id].filter((x) => ball || !EXERCISES[x].kit?.startsWith("Ball"))
  );
  // The best exercise for each skill, in the order the coach chose them, then the second best.
  const picked = [0, 1, 2].flatMap((n) => lists.map((list) => list[n])).filter(Boolean);
  return [...new Set(picked)].slice(0, 2);
}

/** How much to do: what the program asks for the first time it uses the exercise. @param {string} id */
export function amount(id) {
  for (const phase of PHASES) {
    for (const [name, much, sets] of [phase.a, phase.b, phase.c].flatMap((day) => [...day.main, day.ball])) {
      if (name === id) return sets === 1 ? much : "2 sets of " + much;
    }
  }
  return "2 sets of 1 minute";
}
