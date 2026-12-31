// @ts-check
// The skills in the plan for the next practice, for the game lessons and the skills checklist.
import { readPractices, S } from "./app-state.js?v=__BUILD__";
import { rpc } from "./supabase-client.js?v=__BUILD__";
import { F } from "./view-helpers.js?v=__BUILD__";

/** @typedef {{ day: string, ids: string[] } | null} Next */
/** The next practice whose plan has skills, or some of these, and which ones. Null when there isn't one. A page waits for
 * this before it's drawn, so an answer that takes long is left out. @param {string[]} [among] @returns {Promise<Next>} */
export const nextPlan = (among) =>
  Promise.race([read(among), new Promise((/** @type {(none: null) => void} */ done) => setTimeout(done, 1500, null))]);

/** @param {string[]} [among] @returns {Promise<Next>} */
async function read(among) {
  try {
    const [plays, practices] = await Promise.all([
      rpc("my_plays"),
      S.practices?.length ? S.practices : readPractices(),
    ]);
    const ahead = practices.filter((/** @type {any} */ x) =>
      !x.cancelled && x.end > Date.now() && plays?.sessions?.[x.id]
    )
      .sort((/** @type {any} */ a, /** @type {any} */ b) => a.start - b.start);
    for (const practice of ahead) {
      const ids = (plays.sessions[practice.id].skills || []).map((/** @type {any} */ s) => s.id)
        .filter((/** @type {string} */ id) => !among || among.includes(id));
      if (ids.length) return { day: F(practice.start, { weekday: "long" }), ids };
    }
  } catch (_) { /* no answer: the page is complete without it */ }
  return null;
}
