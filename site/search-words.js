// @ts-check
// Searching by word, for every search box in the app. "6-on-5" and "6 on 5" are the same search, and so are "Días" and
// "dias". A search also finds other words for the same thing (SAME below). When nothing matches, it finds words that are
// spelled almost the same. For people's names it only does that last part (similarNote below, and findPeople
// in coach-members.js).

import { h } from "./view-helpers.js?v=__BUILD__";

// Words that mean the same thing, to the club. To add one, put it in its line, or start a new line.
const SAME = [
  // Where people play
  [
    "center forward",
    "center",
    "set",
    "2m",
    "2 m",
    "2 meter",
    "two meter",
    "hole",
    "hole set",
    "hole man",
    "2m offense",
  ],
  [
    "center back",
    "2m defense",
    "2m d",
    "2 meter defense",
    "hole d",
    "hole defense",
    "set defense",
    "set d",
    "defender",
  ],
  ["goalie", "goalkeeper", "keeper", "gk", "goaltender"],
  ["wing", "1 spot", "5 spot"],
  ["flat", "driver", "2 spot", "4 spot"],
  ["point", "3 spot", "top"],
  ["perimeter", "outside", "umbrella", "arc"],
  ["left hander", "left handed", "lefty"],
  // How a team plays
  ["6 on 5", "6v5", "6 v 5", "6x5", "man up", "manup", "power play", "extra man", "man advantage"],
  ["5 on 6", "5v6", "5 v 6", "5x6", "man down", "mandown", "penalty kill", "short handed", "five player defense"],
  ["6 on 6", "6v6", "6 v 6", "even strength", "half court", "front court"],
  ["counterattack", "counter attack", "counter", "fast break", "transition", "break"],
  ["press", "pressure", "man to man", "front", "fronting"],
  ["zone", "m drop", "drop", "help side"],
  ["pick", "screen"],
  ["drive", "cut"],
  ["offense", "attack"],
  ["defense", "defend", "defending"],
  ["exclusion", "ejection", "kick out", "kickout", "major foul"],
  ["foul", "free throw", "whistle"],
  ["penalty", "5 meter penalty", "penalty shot"],
  ["shot clock", "20 seconds", "possession", "clock"],
  ["steal", "interception", "turnover"],
  ["shot block", "field block", "shot blocking", "blockers", "block the shooting lane"],
  // What people practice
  ["shoot", "shot", "scoring", "finishing"],
  ["lob", "rainbow"],
  ["skip", "bounce"],
  ["shot fake", "fake", "pump"],
  ["pass", "catch"],
  ["dribble", "dribbling", "swim with the ball", "head up"],
  ["eggbeater", "egg beater", "treading", "treading water", "tread"],
  ["leg", "kick"],
  ["swim", "swimming", "conditioning", "cardio", "fitness", "endurance", "laps", "intervals"],
  ["sprint", "speed", "quickness", "fast"],
  ["warm up", "warmup"],
  ["stretch", "mobility", "flexibility"],
  ["dryland", "workout", "exercise", "gym", "strength"],
  ["scrimmage", "game", "match"],
  ["keep away", "monkey in the middle"],
  ["rules", "referee", "ref"],
  // The club
  ["new player", "beginner", "newbie", "rookie", "first timer"],
  ["tournament", "tourney"],
  ["party", "social", "happy hour", "picnic"],
  ["fundraiser", "donation", "donate"],
  ["bootcamp", "boot camp", "clinic"],
  ["price", "cost", "fee"],
  ["refund", "money back"],
  ["discount", "promo", "coupon"],
  ["membership", "dues", "subscription"],
  ["drop in", "dropin", "single practice"],
  ["waitlist", "waiting list", "wait list"],
  ["cancel", "canceled", "cancellation", "called off"],
  ["agreement", "waiver"],
  ["venue", "location", "pool"],
  ["notification", "alert", "reminder"],
  ["blocked", "banned", "suspended"],
  ["pause", "freeze", "on hold"],
  ["cohort", "group"],
  ["financial aid", "scholarship"],
].map((line) => line.map((phrase) => phrase.split(" ")));

/** @param {string} text */
export const searchWords = (text) =>
  text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean);

// "passing" and "passes" look for "pass". A word that would get too short stays as it is.
/** @param {string} word */
const stem = (word) => {
  const short = word.replace(/(ing|es|s|ed)$/, "");
  return short.length > 3 ? short : word;
};
// "Set" is also a swim set, and "drop" is also a drop-in, so a search for center or zone skips those.
const SWIM_SET = ["sprint", "swim", "build", "leg", "short"];
/** @param {string[]} words @param {number} at */
const otherMeaning = (words, at) =>
  words[at] === "set" && SWIM_SET.includes(words[at - 1]) || words[at] === "drop" && words[at + 1] === "in";
/** Whether these words are together somewhere in the text. The last one may be only started where it is what someone
 * typed or a long word ("shoot", "shooting"). Another way to say it has to be the whole word, or more than one of it.
 * @param {string[]} words @param {string[]} phrase @param {boolean} typed */
const has = (words, phrase, typed) =>
  words.some((_, at) =>
    phrase.every((w, i) => {
      const x = words[at + i];
      if (i < phrase.length - 1 || !x) return x === w;
      return typed || w.length > 4 ? x.startsWith(w) : x === w || x === w + "s";
    }) && (typed || phrase.length > 1 || !otherMeaning(words, at))
  );
// What was typed, in parts that each have to be found: a phrase from SAME and the other ways to say it, or one word.
/** @typedef {{ said: string[], ways: string[][] }} Part */
/** @param {string[]} typed @returns {Part[]} */
function parts(typed) {
  const out = [];
  for (let at = 0; at < typed.length;) {
    /** @type {Part} */
    let best = { said: [stem(typed[at])], ways: [] };
    let size = 0;
    for (const line of SAME) {
      for (const phrase of line) {
        if (phrase.length < Math.max(size, 1) || !phrase.every((w, i) => same(typed[at + i], w))) continue;
        // Words in two lines, such as "5v6", mean both.
        best = { said: phrase, ways: phrase.length > size ? line : [...best.ways, ...line] };
        size = phrase.length;
      }
    }
    out.push(best);
    at += size || 1;
  }
  return out;
}
/** @param {string | undefined} typed @param {string} word */
const same = (typed, word) => !!typed && (typed === word || typed === word + "s" || stem(typed) === word);
/** Whether a text has everything that was typed, or other words for it. @param {string} typed
 * @returns {(words: string[]) => boolean} */
export function means(typed) {
  const all = parts(searchWords(typed));
  return (words) =>
    all.every(({ said, ways }) => has(words, said, true) || ways.some((phrase) => has(words, phrase, false)));
}

// Whether a word is how another one starts, with a typo or two: a letter missing, added, wrong or swapped with the next.
// It fills the usual table of edits, a row for each letter typed, and takes the best place to stop in the other word.
/** @param {string} typed @param {string} word */
export function nearly(typed, word) {
  const most = typed.length < 4 || /\p{N}/u.test(typed) ? 0 : typed.length < 8 ? 1 : 2;
  if (!most) return word.startsWith(typed);
  /** @type {number[]} */
  let before = [];
  let last = Array.from({ length: word.length + 1 }, (_, j) => j);
  for (let i = 1; i <= typed.length; i++) {
    const row = [i];
    for (let j = 1; j <= word.length; j++) {
      row[j] = Math.min(last[j] + 1, row[j - 1] + 1, last[j - 1] + (typed[i - 1] === word[j - 1] ? 0 : 1));
      if (i > 1 && j > 1 && typed[i - 1] === word[j - 2] && typed[i - 2] === word[j - 1]) {
        row[j] = Math.min(row[j], before[j - 2] + 1);
      }
    }
    before = last;
    last = row;
  }
  return Math.min(...last) <= most;
}
/** Whether each word typed is spelled almost like one in the text, or like two of them together.
 * @param {string} typed @returns {(words: string[]) => boolean} */
export function almost(typed) {
  const all = searchWords(typed);
  return (words) => {
    const seen = new Set([...words, ...words.slice(1).map((w, i) => words[i] + w)]);
    return all.every((w) => [...seen].some((x) => nearly(w, x)));
  };
}

/** What a search finds in a list. Close is true when nothing matched and these are only spelled almost the same.
 * @template {{ words: string[] }} T @param {T[]} list @param {string} typed */
export function findByWords(list, typed) {
  const same = means(typed), found = list.filter((x) => same(x.words));
  if (found.length) return { found, close: false };
  const near = almost(typed), similar = list.filter((x) => near(x.words));
  return { found: similar, close: similar.length > 0 };
}

// Similar people are never shown as if they were the ones that were typed.
export const CLOSE = "No exact match. Showing similar words: ";
export const similarNames = () =>
  h("p", { class: "muted", text: "Nobody has exactly that name. These names are similar:" });
/** The same line for a search the database did, which finds similar names only when nobody matches (name_is_close).
 * @param {string} typed @param {{ name?: string, first_name?: string, last_name?: string, email?: string }[]} people */
export function similarNote(typed, people) {
  const text = typed.trim().toLowerCase();
  const exact = people.some((x) =>
    [x.name ?? [x.first_name, x.last_name].filter(Boolean).join(" "), x.email].some((v) =>
      v?.toLowerCase().includes(text)
    )
  );
  return !people.length || text.includes("@") || exact ? null : similarNames();
}
